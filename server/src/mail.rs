use std::{
    cell::Cell,
    net::{TcpStream, ToSocketAddrs},
    time::Duration,
};

use anyhow::{Context, Result, anyhow, ensure, bail};
use base64::{Engine, engine::general_purpose::STANDARD};
use imap::{
    Authenticator, Session,
    types::{Flag, NameAttribute},
};
use imap_proto::{BodyParams, BodyStructure, ContentEncoding, SectionPath};
use lettre::{
    Message, SmtpTransport, Transport,
    message::{Attachment, MultiPart, SinglePart, header},
    transport::smtp::authentication::{Credentials, Mechanism},
};
use mailparse::{DispositionType, MailHeaderMap, ParsedMail};
use native_tls::{TlsConnector, TlsStream};
use serde_json::{Value, json};

use crate::store::{now, text};

pub const PROVIDERS: [&str; 3] = ["Mail.ru", "Яндекс.Почта", "Gmail"];
pub const PAGE: usize = 40;
type Imap = Session<TlsStream<TcpStream>>;
const TIMEOUT: Duration = Duration::from_secs(14);

struct MimePart {
    path: Vec<u32>,
    media: String,
    charset: String,
    encoding: &'static str,
    attachment: Option<String>,
    cid: Option<String>,
}

fn parameter<'a>(values: &'a BodyParams<'a>, name: &str) -> Option<&'a str> {
    values
        .as_ref()?
        .iter()
        .find(|(key, _)| key.eq_ignore_ascii_case(name))
        .map(|(_, value)| *value)
}

fn mime_parts(layout: &BodyStructure<'_>, path: Vec<u32>, output: &mut Vec<MimePart>) {
    let (common, other) = match layout {
        BodyStructure::Multipart { bodies, .. } => {
            for (index, subpart) in bodies.iter().enumerate() {
                let mut child = path.clone();
                child.push(index as u32 + 1);
                mime_parts(subpart, child, output);
            }
            return;
        }
        BodyStructure::Basic { common, other, .. }
        | BodyStructure::Text { common, other, .. }
        | BodyStructure::Message { common, other, .. } => (common, other),
    };
    let path = if path.is_empty() { vec![1] } else { path };
    let filename = common
        .disposition
        .as_ref()
        .and_then(|disposition| parameter(&disposition.params, "filename"))
        .or_else(|| parameter(&common.ty.params, "name"));
    let attached = common
        .disposition
        .as_ref()
        .is_some_and(|disposition| disposition.ty.eq_ignore_ascii_case("attachment"));
    let attachment = filename.map(str::to_owned).or_else(|| {
        (attached || other.id.is_some() && common.ty.ty.eq_ignore_ascii_case("image"))
            .then(|| format!("Изображение.{}", common.ty.subtype.to_ascii_lowercase()))
    });
    let encoding = match other.transfer_encoding {
        ContentEncoding::Base64 => "base64",
        ContentEncoding::QuotedPrintable => "quoted-printable",
        _ => "8bit",
    };
    let media = [common.ty.ty, common.ty.subtype]
        .join("/")
        .to_ascii_lowercase();
    let charset = parameter(&common.ty.params, "charset")
        .filter(|value| {
            value
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.'))
        })
        .unwrap_or("us-ascii")
        .into();
    output.push(MimePart {
        path,
        media,
        charset,
        encoding,
        attachment,
        cid: other.id.map(|value| value.replace(['\r', '\n'], "")),
    });
}

fn part_number(path: &[u32]) -> String {
    path.iter()
        .map(u32::to_string)
        .collect::<Vec<_>>()
        .join(".")
}

fn fetch_part(session: &mut Imap, uid: &str, path: Vec<u32>) -> Result<Vec<u8>> {
    let query = format!("(BODY.PEEK[{}])", part_number(&path));
    let section = SectionPath::Part(path, None);
    let values = session.uid_fetch(uid, query)?;
    let data = values
        .iter()
        .find_map(|message| message.section(&section))
        .context("Часть письма отсутствует на сервере.")?;
    Ok(data.to_vec())
}

fn encode_parameter(name: &str) -> String {
    use std::fmt::Write;
    let mut encoded = String::new();
    for byte in name.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'-' | b'_') {
            encoded.push(char::from(byte));
        } else {
            let _ = write!(encoded, "%{byte:02X}");
        }
    }
    encoded
}

pub fn provider(address: &str) -> Option<&'static str> {
    match address.rsplit_once('@')?.1.to_ascii_lowercase().as_str() {
        "mail.ru" | "list.ru" | "inbox.ru" | "bk.ru" | "internet.ru" | "xmail.ru" => {
            Some(PROVIDERS[0])
        }
        "ya.ru" | "yandex.ru" | "yandex.com" | "yandex.by" | "yandex.kz" | "yandex.uz" => {
            Some(PROVIDERS[1])
        }
        "gmail.com" | "googlemail.com" => Some(PROVIDERS[2]),
        _ => None,
    }
}

pub fn sender(header: &str) -> String {
    mailparse::addrparse(header)
        .ok()
        .and_then(|addresses| addresses.extract_single_info())
        .map(|address| address.addr.to_lowercase())
        .unwrap_or_default()
}

pub fn spam_folder(folders: &[Value]) -> Option<&Value> {
    folders.iter().find(|folder| {
        folder["flags"].as_array().is_some_and(|flags| flags.iter().any(|flag| {
            let flag = flag.as_str().unwrap_or_default().trim_start_matches('\\');
            flag.eq_ignore_ascii_case("junk") || flag.eq_ignore_ascii_case("spam")
        }))
    }).or_else(|| folders.iter().find(|folder| {
        let delimiter = text(folder, "delimiter");
        [text(folder,"label"),text(folder,"name")].into_iter().any(|value| {
            let leaf = if delimiter.is_empty() {
                value.rsplit(['/', '\\']).next().unwrap_or(value)
            } else {
                value.rsplit(delimiter).next().unwrap_or(value)
            };
            matches!(leaf.trim().to_lowercase().as_str(),
                "спам" | "нежелательная почта" | "нежелательные" | "spam" | "junk" |
                "junk mail" | "junk email" | "junk e-mail" | "bulk mail" | "bulk")
        })
    }))
}

pub fn is_sent_folder(folder: &Value) -> bool {
    folder["flags"].as_array().is_some_and(|flags| flags.iter().any(|flag| flag == "\\sent"))
        || [text(folder,"label"),text(folder,"name")].into_iter().any(|value|{
            let leaf = value.rsplit(['/', '\\']).next().unwrap_or(value).trim().to_lowercase();
            matches!(leaf.as_str(),"sent" | "sent mail" | "sent items" | "отправленные")
        })
}

pub fn message_ids(header: &str) -> Vec<String> {
    let mut ids = Vec::new();
    for candidate in header.split('>').filter_map(|part| part.rsplit_once('<').map(|(_,id)|id)) {
        if candidate.len() <= 250 && candidate.contains('@')
            && candidate.bytes().all(|c|c.is_ascii_graphic() && c!=b'<' && c!=b'>')
        {
            let id = format!("<{candidate}>");
            if !ids.contains(&id) { ids.push(id); }
            if ids.len() == 100 { break; }
        }
    }
    ids
}

pub fn thread_references(headers: &[mailparse::MailHeader<'_>]) -> Vec<String> {
    message_ids(&format!("{} {}",headers.get_first_value("References").unwrap_or_default(),
        headers.get_first_value("In-Reply-To").unwrap_or_default()))
}

fn decode_name(name: &str) -> String {
    let mut chunks = name.split('&');
    let mut decoded = chunks.next().unwrap_or_default().to_owned();
    for chunk in chunks {
        if let Some((encoded, suffix)) = chunk.split_once('-') {
            if encoded.is_empty() {
                decoded.push('&');
            } else if let Ok(bytes) =
                base64::engine::general_purpose::STANDARD_NO_PAD.decode(encoded.replace(',', "/"))
            {
                let words: Vec<_> = bytes
                    .chunks_exact(2)
                    .map(|part| u16::from_be_bytes([part[0], part[1]]))
                    .collect();
                decoded.push_str(&String::from_utf16_lossy(&words));
            } else {
                decoded.push('&');
                decoded.push_str(encoded);
                decoded.push('-');
            }
            decoded.push_str(suffix);
        } else {
            decoded.push('&');
            decoded.push_str(chunk);
        }
    }
    decoded
}

fn name_for_flag(flag: &NameAttribute<'_>) -> String {
    match flag {
        NameAttribute::Custom(value) => value.to_ascii_lowercase(),
        _ => format!("\\{}", format!("{flag:?}").to_ascii_lowercase()),
    }
}

fn connect_tcp(host: &str, port: u16) -> Result<TcpStream> {
    let mut last = None;
    for address in (host, port).to_socket_addrs()?.take(4) {
        match TcpStream::connect_timeout(&address, TIMEOUT) {
            Ok(stream) => {
                stream.set_read_timeout(Some(TIMEOUT))?;
                stream.set_write_timeout(Some(TIMEOUT))?;
                return Ok(stream);
            }
            Err(error) => last = Some(error),
        }
    }
    Err(anyhow!(
        "Не удалось подключиться к {host}: {}",
        last.map(|error| error.to_string()).unwrap_or_default()
    ))
}

struct Xoauth {
    payload: String,
    sent: Cell<bool>,
}
impl Authenticator for Xoauth {
    type Response = String;
    fn process(&self, _: &[u8]) -> Self::Response {
        if self.sent.replace(true) {
            return String::new();
        }
        self.payload.clone()
    }
}

#[derive(Clone, serde::Serialize, serde::Deserialize)]
pub struct Servers {
    imap: String,
    smtp: String,
    imap_port: u16,
    smtp_port: u16,
    starttls: bool,
}

pub const CUSTOM: &str = "Другой сервис";
pub struct MailClient {
    servers: Option<Servers>,
    pub address: String,
    pub name: String,
    secret: String,
    bearer: bool,
}

impl MailClient {
    pub fn new(name: &str, address: &str, secret: String, bearer: bool) -> Result<Self> {
        ensure!(PROVIDERS.contains(&name), "Выберите почтовый сервис.");
        Ok(Self {
            servers: None,
            name: name.into(),
            address: address.into(),
            secret,
            bearer,
        })
    }

    pub fn custom(address: &str, secret: String, config: &Value) -> Result<Self> {
        let servers: Servers = serde_json::from_value(config.clone()).context("Проверьте адреса и порты серверов.")?;
        for host in [&servers.imap, &servers.smtp] {
            ensure!(!host.is_empty() && host.len() <= 253 && host.split('.').all(|label|
                !label.is_empty() && label.len() <= 63 && !label.starts_with('-') && !label.ends_with('-') &&
                label.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')), "Введите имя сервера без протокола и пути.");
        }
        ensure!(servers.imap_port != 0 && servers.smtp_port != 0, "Порт должен быть от 1 до 65535.");
        Ok(Self { address:address.into(), name:CUSTOM.into(), secret, bearer:false, servers:Some(servers) })
    }

    fn hosts(&self) -> (&str, &str) {
        if let Some(s) = &self.servers { return (&s.imap, &s.smtp); }
        match self.name.as_str() {
            "Mail.ru" => ("imap.mail.ru", "smtp.mail.ru"),
            "Яндекс.Почта" if self.bearer => ("imap.yandex.com", "smtp.yandex.com"),
            "Яндекс.Почта" => ("imap.yandex.ru", "smtp.yandex.ru"),
            _ => ("imap.gmail.com", "smtp.gmail.com"),
        }
    }

    fn imap(&self) -> Result<Imap> {
        let (host, _) = self.hosts();
        let stream = TlsConnector::new()?
            .connect(host, connect_tcp(host, self.servers.as_ref().map_or(993, |s| s.imap_port))?)
            .map_err(|_| anyhow!("Не удалось установить TLS с {host}."))?;
        let mut client = imap::Client::new(stream);
        client.read_greeting()?;
        if self.bearer {
            let payload = format!(
                "user={}\x01auth=Bearer {}\x01\x01",
                self.address, self.secret
            );
            return client
                .authenticate(
                    "XOAUTH2",
                    &Xoauth {
                        payload,
                        sent: Cell::new(false),
                    },
                )
                .map_err(|_| {
                    anyhow!("Сервис отклонил OAuth. Подключите ящик через браузер заново.")
                });
        }
        match client.login(&self.address,&self.secret) {
            Ok(session) => Ok(session),
            Err((_,client)) if self.name == "Яндекс.Почта" && self.address.ends_with("@yandex.ru") => {
                client.login(self.address.split('@').next().unwrap_or_default(),&self.secret)
                    .map_err(|_| anyhow!("Сервер IMAP отклонил вход. Проверьте доступ по IMAP и пароль приложения."))
            },
            Err(_) => Err(anyhow!("Сервер IMAP отклонил вход. Проверьте адрес и пароль приложения.")),
        }
    }

    fn smtp(&self) -> Result<SmtpTransport> {
        let (_, host) = self.hosts();
        let mechanisms = if self.bearer {
            vec![Mechanism::Xoauth2]
        } else {
            vec![Mechanism::Plain, Mechanism::Login]
        };
        let transport = if self.servers.as_ref().is_some_and(|s| s.starttls) {
            SmtpTransport::starttls_relay(host)?
        } else { SmtpTransport::relay(host)? };
        Ok(transport.port(self.servers.as_ref().map_or(465, |s| s.smtp_port))
            .timeout(Some(TIMEOUT))
            .authentication(mechanisms)
            .credentials(Credentials::new(self.address.clone(), self.secret.clone()))
            .build())
    }

    pub fn verify(&self) -> Result<Vec<Value>> {
        let folders = self.folders()?;
        ensure!(
            self.smtp()?.test_connection().unwrap_or(false),
            "IMAP работает, но SMTP отклонил подключение. Проверьте разрешение на отправку."
        );
        Ok(folders)
    }

    pub fn folders(&self) -> Result<Vec<Value>> {
        let mut session = self.imap()?;
        let mut result = Vec::new();
        for item in session.list(Some(""), Some("*"))?.iter() {
            if item.attributes().contains(&NameAttribute::NoSelect) {
                continue;
            }
            let name = item.name();
            let flags: Vec<_> = item.attributes().iter().map(name_for_flag).collect();
            if flags
                .iter()
                .any(|value| matches!(value.as_str(), "\\nonexistent" | "\\noselect"))
            {
                continue;
            }
            result.push(json!({"name":name, "label":if name.eq_ignore_ascii_case("INBOX") {"Входящие".into()} else {decode_name(name)},
                "flags":flags,"delimiter":item.delimiter()}));
        }
        Ok(result)
    }

    fn version(session: &mut Imap, folder: &str) -> Result<i64> {
        Ok(i64::from(
            session
                .examine(folder)?
                .uid_validity
                .context("Сервер не сообщил версию папки.")?,
        ))
    }

    fn check(session: &mut Imap, item: &Value, writable: bool) -> Result<()> {
        let folder = text(item, "folder");
        let current = if writable {
            session.select(folder)?.uid_validity.map(i64::from)
        } else {
            Some(Self::version(session, folder)?)
        };
        ensure!(
            current.is_some() && current == item["version"].as_i64(),
            "Папка изменилась на сервере. Обновите почту."
        );
        Ok(())
    }

    fn headers(
        &self,
        session: &mut Imap,
        folder: &str,
        version: i64,
        mut uids: Vec<u32>,
    ) -> Result<Vec<Value>> {
        uids.sort_unstable();
        if uids.len() > PAGE {
            uids.drain(..uids.len() - PAGE);
        }
        if uids.is_empty() {
            return Ok(Vec::new());
        }
        let ranges = uids
            .iter()
            .map(u32::to_string)
            .collect::<Vec<_>>()
            .join(",");
        let response = session.uid_fetch(
            ranges,
            "(UID FLAGS INTERNALDATE BODYSTRUCTURE BODY.PEEK[HEADER])",
        )?;
        let mut items = Vec::new();
        for record in response.iter() {
            let (Some(uid), Some(headers)) = (record.uid, record.header()) else {
                continue;
            };
            let Ok((headers, _)) = mailparse::parse_headers(headers) else {
                continue;
            };
            let subject = headers
                .get_first_value("Subject")
                .filter(|value| !value.is_empty())
                .unwrap_or("(Без темы)".into());
            let date = headers
                .get_first_value("Date")
                .and_then(|value| mailparse::dateparse(&value).ok())
                .or_else(|| record.internal_date().map(|date| date.timestamp()))
                .unwrap_or(0);
            let mut descriptors = Vec::new();
            if let Some(layout) = record.bodystructure() {
                mime_parts(layout, Vec::new(), &mut descriptors);
            }
            let references = thread_references(&headers);
            items.push(json!({"address":self.address,"folder":folder,"version":version,"uid":uid,
                "date":date,"subject":subject,"sender":headers.get_first_value("From").unwrap_or_default(),
                "recipient":headers.get_first_value("To").unwrap_or_default(),
                "message_id":headers.get_first_value("Message-ID").unwrap_or_default(),
                "thread":references.first(),"references":references,
                "unread":!record.flags().contains(&Flag::Seen),
                "attachment":descriptors.iter().any(|part|part.attachment.is_some())}));
        }
        Ok(items)
    }

    pub fn page(&self, folder: &str, before: Option<i64>) -> Result<(i64, Vec<Value>)> {
        let mut session = self.imap()?;
        let version = Self::version(&mut session, folder)?;
        if before.is_some_and(|value| value <= 1) {
            return Ok((version, Vec::new()));
        }
        let query = before
            .map(|upper| format!("UID 1:{}", upper - 1))
            .unwrap_or("ALL".into());
        let uids = session.uid_search(query)?.into_iter().collect();
        Ok((version, self.headers(&mut session, folder, version, uids)?))
    }

    pub fn search(&self, query: &str, folders: &[String]) -> Result<(Vec<Value>, Vec<String>)> {
        ensure!(
            !query.contains(['\r', '\n', '\0']),
            "Некорректный поисковый запрос."
        );
        let mut session = self.imap()?;
        let term = query.replace('\\', "\\\\").replace('"', "\\\"");
        let criteria = format!(
            "{}TEXT \"{term}\"",
            if query.is_ascii() {
                ""
            } else {
                "CHARSET UTF-8 "
            }
        );
        let mut result = Vec::new();
        let mut errors = Vec::new();
        for folder in folders {
            let found = (|| {
                let version = Self::version(&mut session, folder)?;
                let uids = session.uid_search(&criteria)?.into_iter().collect();
                self.headers(&mut session, folder, version, uids)
            })();
            match found {
                Ok(items) => result.extend(items),
                Err(_) => errors.push(format!(
                    "{}: сервер не завершил поиск.",
                    decode_name(folder)
                )),
            }
        }
        Ok((result, errors))
    }

    pub fn raw(&self, item: &Value) -> Result<Vec<u8>> {
        let mut session = self.imap()?;
        Self::check(&mut session, item, false)?;
        let uid = item["uid"].to_string();
        let descriptions = session.uid_fetch(&uid, "(BODYSTRUCTURE BODY.PEEK[HEADER])")?;
        if let Some(message) = descriptions.iter().next() {
            if let (Some(layout), Some(headers)) = (message.bodystructure(), message.header()) {
                let mut descriptors = Vec::new();
                mime_parts(layout, Vec::new(), &mut descriptors);
                let text_parts: Vec<_> = ["text/plain", "text/html"]
                    .iter()
                    .filter_map(|media| {
                        descriptors
                            .iter()
                            .find(|part| part.media == *media && part.attachment.is_none())
                    })
                    .collect();
                let mut preview = Vec::new();
                if let Ok((headers, _)) = mailparse::parse_headers(headers) {
                    for header in headers.iter().filter(|header| {
                        ["Reply-To", "From", "To", "Subject", "Message-ID", "References", "In-Reply-To"]
                            .iter()
                            .any(|name| header.get_key_ref().eq_ignore_ascii_case(name))
                    }) {
                        let key = header.get_key();
                        let value = header.get_value().replace(['\r', '\n'], " ");
                        preview.extend_from_slice(format!("{key}: {value}\r\n").as_bytes());
                    }
                }
                let boundary = uuid::Uuid::new_v4().simple().to_string();
                preview.extend_from_slice(format!("X-Multipost-Preview: 2\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=\"{boundary}\"\r\n\r\n").as_bytes());
                for part in text_parts {
                    let body = fetch_part(&mut session, &uid, part.path.clone())?;
                    preview.extend_from_slice(format!("--{boundary}\r\nContent-Type: {}; charset={}\r\nContent-Transfer-Encoding: {}\r\n\r\n",
                                                      part.media,part.charset,part.encoding).as_bytes());
                    preview.extend_from_slice(&body);
                    preview.extend_from_slice(b"\r\n");
                }
                for part in descriptors.iter().filter(|part| part.attachment.is_some()) {
                    let name = encode_parameter(part.attachment.as_deref().unwrap_or("attachment"));
                    preview.extend_from_slice(format!(
                        "--{boundary}\r\nContent-Type: {}\r\nContent-ID: {}\r\nContent-Disposition: attachment; filename*=UTF-8''{name}\r\nX-Multipost-Part: {}\r\nX-Multipost-Encoding: {}\r\n\r\n\r\n",
                        part.media,part.cid.as_deref().unwrap_or(""),part_number(&part.path),part.encoding).as_bytes());
                }
                preview.extend_from_slice(format!("--{boundary}--\r\n").as_bytes());
                return Ok(preview);
            }
        }
        let data = session.uid_fetch(&uid, "(BODY.PEEK[])")?;
        let mut complete = b"X-Multipost-Preview: 2\r\n".to_vec();
        complete.extend_from_slice(
            data.iter()
                .find_map(|message| message.body().map(<[u8]>::to_vec))
                .context("Письмо больше недоступно.")?
                .as_slice(),
        );
        Ok(complete)
    }

    pub fn attachment(&self, item: &Value, number: &str, encoding: &str) -> Result<Vec<u8>> {
        let path: Vec<u32> = number
            .split('.')
            .map(str::parse)
            .collect::<std::result::Result<_, _>>()?;
        ensure!(
            !path.is_empty() && path.len() <= 32 && path.iter().all(|part| *part > 0),
            "Неверный номер вложения."
        );
        ensure!(
            ["base64", "quoted-printable", "8bit", "7bit", "binary"].contains(&encoding),
            "Неизвестная кодировка вложения."
        );
        let mut session = self.imap()?;
        Self::check(&mut session, item, false)?;
        let bytes = fetch_part(&mut session, &item["uid"].to_string(), path)?;
        let mut raw = format!("Content-Type: application/octet-stream\r\nContent-Transfer-Encoding: {encoding}\r\n\r\n").into_bytes();
        raw.extend_from_slice(&bytes);
        Ok(mailparse::parse_mail(&raw)?.get_body_raw()?)
    }

    pub fn seen(&self, item: &Value, read: bool) -> Result<()> {
        let mut session = self.imap()?;
        Self::check(&mut session, item, true)?;
        session.uid_store(
            item["uid"].to_string(),
            if read {
                "+FLAGS.SILENT (\\Seen)"
            } else {
                "-FLAGS.SILENT (\\Seen)"
            },
        )?;
        Ok(())
    }

    pub fn move_to(&self, item: &Value, destination: &str) -> Result<()> {
        let mut session = self.imap()?;
        Self::check(&mut session, item, true)?;
        let uid = item["uid"].to_string();
        let capabilities = session.capabilities()?;
        if capabilities.has_str("MOVE") {
            session.uid_mv(uid, destination)?;
        } else {
            ensure!(
                capabilities.has_str("UIDPLUS"),
                "Сервер не поддерживает безопасное перемещение отдельного письма."
            );
            session.uid_copy(&uid, destination)?;
            session.uid_store(&uid, "+FLAGS.SILENT (\\Deleted)")?;
            session.uid_expunge(&uid)?;
        }
        Ok(())
    }

    pub fn deliver(&self, message: &Message) -> Result<()> {
        self.smtp()?.send(message)?;
        Ok(())
    }

    pub fn save_sent_copy(&self, folder:&str, raw:&[u8], message_id:&str, retry:bool) -> Result<()> {
        if self.name=="Gmail" && !retry { return Ok(()); }
        ensure!(!folder.is_empty(),"Папка «Отправленные» не найдена.");
        ensure!(!folder.contains(['\r','\n','"','\\']),"Некорректное имя папки.");
        let mut session=self.imap()?;
        if retry {
            ensure!(!message_id.is_empty() && !message_id.contains(['\r','\n','"','\\']),"Не удалось проверить идентификатор письма.");
            session.examine(folder)?;
            let query=format!("HEADER Message-ID \"{message_id}\"");
            if !session.uid_search(query)?.is_empty() {return Ok(());}
        }
        session.append_with_flags(folder,raw,&[Flag::Seen])
            .context("Сервер IMAP не подтвердил запись в «Отправленные».")?;
        Ok(())
    }
}

pub fn outgoing(address: &str, draft: &Value, files: Vec<(String, Vec<u8>)>) -> Result<Message> {
    let mut message = Message::builder()
        .from(address.parse()?)
        .subject(text(draft, "subject"))
        .message_id(None)
        .date(std::time::SystemTime::now().into());
    let recipients = mailparse::addrparse(text(draft, "recipient"))?;
    let list: Vec<_> = recipients
        .iter()
        .flat_map(|entry| match entry {
            mailparse::MailAddr::Single(single) => vec![single],
            mailparse::MailAddr::Group(group) => group.addrs.iter().collect(),
        })
        .collect();
    ensure!(!list.is_empty(), "Введите адрес получателя.");
    for recipient in list {
        message = message.to(lettre::message::Mailbox::new(
            recipient.display_name.clone(),
            recipient.addr.parse()?,
        ));
    }
    if let Some(reply) = message_ids(text(draft, "reply_to")).into_iter().next() {
        let mut references = message_ids(text(draft,"references"));
        references.retain(|id| id != &reply);
        if references.len() == 100 { references.remove(1); }
        references.push(reply.clone());
        message = message.in_reply_to(reply).references(references.join(" "));
    }
    for field in ["cc","bcc"] {
        let value = text(draft,field).trim();
        if value.is_empty() { continue; }
        for entry in mailparse::addrparse(value)?.iter() {
            let mailparse::MailAddr::Single(person) = entry else { bail!("Укажите отдельные адреса в поле копии."); };
            let mailbox = lettre::message::Mailbox::new(person.display_name.clone(),person.addr.parse()?);
            message = if field == "cc" {message.cc(mailbox)} else {message.bcc(mailbox)};
        }
    }
    let body = text(draft, "body").to_owned();
    if files.is_empty() {
        return Ok(message.header(header::ContentType::TEXT_PLAIN).body(body)?);
    }
    let mut mixed = MultiPart::mixed().singlepart(SinglePart::plain(body));
    for (filename, bytes) in files {
        mixed = mixed.singlepart(Attachment::new(filename).body(
            bytes,
            header::ContentType::parse("application/octet-stream")?,
        ));
    }
    Ok(message.multipart(mixed)?)
}

pub fn parts<'a>(mail: &'a ParsedMail<'a>) -> Vec<(String, &'a ParsedMail<'a>)> {
    fn walk<'a>(mail: &'a ParsedMail<'a>, output: &mut Vec<(String, &'a ParsedMail<'a>)>) {
        let disposition = mail.get_content_disposition();
        let name = disposition
            .params
            .get("filename")
            .or_else(|| mail.ctype.params.get("name"));
        if name.is_some()
            || disposition.disposition == DispositionType::Attachment
            || mail.ctype.mimetype.starts_with("image/")
        {
            output.push((
                name.cloned()
                    .unwrap_or_else(|| format!("Вложение {}", output.len() + 1)),
                mail,
            ));
        } else {
            for part in &mail.subparts {
                walk(part, output);
            }
        }
    }
    let mut output = Vec::new();
    walk(mail, &mut output);
    output
}

pub fn html(mail: &ParsedMail<'_>) -> Result<Option<String>> {
    let disposition = mail.get_content_disposition();
    if disposition.disposition == DispositionType::Attachment
        || disposition.params.contains_key("filename")
    {
        return Ok(None);
    }
    if mail.ctype.mimetype == "text/html" {
        return Ok(Some(mail.get_body()?));
    }
    for part in &mail.subparts {
        if let Some(html) = html(part)? {
            return Ok(Some(html));
        }
    }
    Ok(None)
}

pub fn plain(raw: &[u8]) -> Result<String> {
    fn first<'a>(mail: &'a ParsedMail<'a>, content: &str) -> Option<&'a ParsedMail<'a>> {
        let info = mail.get_content_disposition();
        if info.disposition == DispositionType::Attachment || info.params.contains_key("filename") {
            return None;
        }
        if mail.ctype.mimetype == content {
            return Some(mail);
        }
        mail.subparts.iter().find_map(|part| first(part, content))
    }
    let mail = mailparse::parse_mail(raw)?;
    if let Some(body) = first(&mail, "text/plain") {
        return Ok(body.get_body()?);
    }
    if let Some(body) = first(&mail, "text/html") {
        let rendered = body.get_body()?;
        return Ok(html2text::from_read(rendered.as_bytes(), 120)?
            .trim()
            .to_owned());
    }
    Ok(String::new())
}

pub fn demo_folders() -> Vec<Value> {
    vec![
            json!({"name":"INBOX","label":"Входящие","flags":[],"delimiter":"/"}),
            json!({"name":"Sent","label":"Отправленные","flags":["\\sent"],"delimiter":"/"}),
            json!({"name":"Junk","label":"Спам","flags":["\\junk"],"delimiter":"/"}),
            json!({"name":"Trash","label":"Корзина","flags":["\\trash"],"delimiter":"/"}),
            json!({"name":"Archive","label":"Архив","flags":["\\archive"],"delimiter":"/"}),
        ]
}

pub fn seed(store: &crate::store::Store) -> Result<()> {
    for (address, provider,label) in [
        ("work@example.test", PROVIDERS[0],"Работа"),
        ("study@example.test", PROVIDERS[1],"Учёба"),
        ("personal@example.test", PROVIDERS[2],"Личное"),
    ] {
        store.account(address,provider,&demo_folders(),"password")?;
        store.set(&format!("label:{address}"),&json!(label))?;
        store.set(&format!("sync:{address}"),&json!({"lastSuccess":now()}))?;
    }
    let first = json!({"recipient":"anna@example.test","subject":"Согласование макета",
        "body":"Анна, привет! Посмотри, пожалуйста, первый экран и настройки. Соберём замечания до пятницы."});
    let raw = outgoing("work@example.test",&first,Vec::new())?.formatted();
    let (headers,_) = mailparse::parse_headers(&raw)?;
    let first_id = headers.get_first_value("Message-ID").unwrap_or_default();
    store.demo_sent(json!({"address":"work@example.test","folder":"Sent","version":1,"date":now()-7200,
        "sender":"work@example.test","recipient":"anna@example.test","subject":"Согласование макета",
        "message_id":first_id,"unread":false,"attachment":false}),&raw)?;
    let personal = json!({"recipient":"lera@example.test","subject":"Встреча в субботу","body":"Лера, буду к одиннадцати."});
    let raw = outgoing("personal@example.test",&personal,Vec::new())?.formatted();
    let (headers,_) = mailparse::parse_headers(&raw)?;
    store.demo_sent(json!({"address":"personal@example.test","folder":"Sent","version":1,"date":now()-8500,
        "sender":"personal@example.test","recipient":"lera@example.test","subject":"Встреча в субботу",
        "message_id":headers.get_first_value("Message-ID"),"unread":false,"attachment":false}),&raw)?;
    let examples = [
        (
            "work@example.test",
            "Анна Белова",
            "anna@example.test",
            "Согласование макета",
            "Привет!\n\nСобрала замечания после ревью. В приложении список правок для первого экрана и страницы настроек.\n\nПодтверди, пожалуйста, что берём этот вариант на пятничный показ. Если что-то поменяется, напиши до 16:00.\n\nАнна",
        ),
        (
            "personal@example.test",
            "Лера Миронова",
            "lera@example.test",
            "Согласование макета",
            "Посмотри приглашение к субботе. Если места хватит, добавлю адрес внизу.",
        ),
        (
            "study@example.test",
            "Мария",
            "maria@example.org",
            "Материалы к встрече",
            "Проверьте дипломный договор перед встречей.",
        ),
        (
            "personal@example.test",
            "Служба доставки",
            "orders@example.org",
            "Заказ поступил в пункт выдачи",
            "Срок хранения — семь дней.",
        ),
        (
            "study@example.test",
            "Руководитель",
            "advisor@example.org",
            "Замечания к дипломному проекту",
            "Добавьте сценарий поиска письма по двум ящикам.",
        ),
        (
            "personal@example.test",
            "Фотоклуб",
            "club@example.org",
            "Встреча в субботу",
            "Встречаемся на набережной в 11:00.",
        ),
    ];
    for (index, (address, name, from, subject, body)) in examples.into_iter().enumerate() {
        let sender = format!("{name} <{from}>");
        let uid = 100 - index as i64;
        let message_id = format!("<demo-{index}@multipost.example>");
        let draft = json!({"recipient":address,"subject":subject,"body":body,"reply_to":if index==0 {first_id.as_str()} else {""}});
        let files = if index == 0 {
            vec![(
                "Правки после ревью.txt".into(),
                "Первый экран: уточнить подпись ящика. Настройки: добавить подсказку к подключению.".as_bytes().to_vec(),
            )]
        } else {
            Vec::new()
        };
        let raw = outgoing(&sender, &draft, files)?.formatted();
        let item = json!({"address":address,"folder":"INBOX","version":1,"uid":uid,"date":now() - [0,1500,3300,90000,92000,178000][index],
            "sender":sender,"recipient":address,"subject":subject,"message_id":message_id,"thread":draft["reply_to"],"unread":index < 2,"attachment":index == 0});
        store.remember(address, "INBOX", 1, &[item.clone()])?;
        store.save_raw(&crate::store::id(&item), &raw)?;
        if index==4 {store.set_queued(address,&crate::store::fingerprint(&item),true)?;}
    }
    for (address,subject) in [("work@example.test","Предложение для бизнеса"),("personal@example.test","Приз за участие в опросе")] {
        let sender="promo@example.test";
        let raw=outgoing(sender,&json!({"recipient":address,"subject":subject,"body":"Демонстрационное нежелательное письмо."}),vec![])?.formatted();
        let item=json!({"address":address,"folder":"Junk","version":1,"uid":1,"date":now()-3600,
            "sender":sender,"recipient":address,"subject":subject,"message_id":format!("spam-{address}"),"unread":true,"attachment":false});
        store.remember(address,"Junk",1,std::slice::from_ref(&item))?;
        store.save_raw(&crate::store::id(&item),&raw)?;
    }
    Ok(())
}

pub fn decode_file(content: &str) -> Result<Vec<u8>> {
    Ok(STANDARD.decode(content)?)
}
