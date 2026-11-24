use crate::{
    credentials,
    mail::{self, MailClient, PAGE, PROVIDERS},
    oauth::OAuth,
    store::{Store, fingerprint, id, text},
};
use anyhow::{Context, Result, anyhow, bail, ensure};
use mailparse::MailHeaderMap;
use serde_json::{Value, json};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    sync::Mutex,
};

const SERVICE: &str = "Multipost.Mail";
type Pair = (String, String);

pub struct Mailbox {
    pub store: Store,
    pub demo: bool,
    pub csrf: String,
    oauth: OAuth,
    cursors: Mutex<HashMap<Pair, Option<i64>>>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn demo_keeps_mail_actions_and_drafts_in_rust() -> Result<()> {
        let directory =
            std::env::temp_dir().join(format!("multipost-test-{}", uuid::Uuid::new_v4()));
        let run = || -> Result<()> {
            let app = Mailbox::new(Store::open(&directory.join("demo.sqlite3"))?, true)?;
            assert_eq!(app.state()?["accounts"].as_array().unwrap().len(), 3);
            let inbox = app.execute("messages", &json!({}))?;
            let rows = inbox["items"].as_array().context("Expected inbox rows")?;
            assert_eq!(rows.len(), 6);
            let key = id(&rows[0]);
            let letter = app.execute("letter", &json!({"id":key}))?;
            assert_eq!(letter["suggestion"], "Учёба");
            assert!(text(&letter, "body").contains("аудитории 314"));
            let (filename, bytes) = app.file(&key, 0)?;
            assert_eq!(filename, "Расписание.txt");
            assert!(String::from_utf8(bytes)?.contains("аудитория 314"));
            let search = app.execute("search", &json!({"query":"договор"}))?;
            assert_eq!(search["items"].as_array().unwrap().len(), 1);
            let form = json!({"subject":"Черновик","body":"Сохранён","address":"student@ya.ru","recipient":"reader@example.org"});
            let draft = app.execute("draft", &json!({"draft":form}))?;
            assert_eq!(
                app.execute("drafts", &json!({}))?["drafts"][0][0],
                draft["key"]
            );
            assert!(
                app.execute("send", &json!({"draft":form,"key":draft["key"]}))?["message"]
                    .as_str()
                    .unwrap()
                    .contains("Демо")
            );
            assert!(
                app.execute("drafts", &json!({}))?["drafts"]
                    .as_array()
                    .unwrap()
                    .is_empty()
            );
            app.execute("tag", &json!({"id":key,"category":"Учёба","always":true}))?;
            assert_eq!(
                app.execute("messages", &json!({"category":"Учёба"}))?["items"]
                    .as_array()
                    .unwrap()
                    .len(),
                1
            );
            Ok(())
        };
        let result = run();
        for name in ["demo.sqlite3", "demo.sqlite3-wal", "demo.sqlite3-shm"] {
            let _ = std::fs::remove_file(directory.join(name));
        }
        let _ = std::fs::remove_dir(directory);
        result
    }
}

impl Mailbox {
    pub fn new(store: Store, demo: bool) -> Result<Self> {
        if demo && store.accounts()?.is_empty() {
            mail::seed(&store)?;
        }
        Ok(Self {
            store,
            demo,
            csrf: uuid::Uuid::new_v4().to_string(),
            oauth: OAuth::new(),
            cursors: Mutex::new(HashMap::new()),
        })
    }

    pub fn state(&self) -> Result<Value> {
        let mut accounts = Vec::new();
        for (address, provider) in self.store.accounts()? {
            accounts.push(json!({"address":address,"provider":provider,"folders":self.store.folders(&address)?}));
        }
        Ok(
            json!({"accounts":accounts,"providers":PROVIDERS,"categories":self.store.categories()?,
            "pinned":self.store.setting("pinned",json!([]))?,"csrf":self.csrf,"demo":self.demo,
            "rules":self.store.rules()?,"cacheSize":self.store.cache_size()?,
            "cacheLimit":self.store.setting("cache_limit_mb",json!(256))?,"yandexOAuth":self.oauth.available()}),
        )
    }

    fn client(&self, address: &str) -> Result<MailClient> {
        let accounts = self.store.accounts()?;
        let name = accounts.get(address).context("Ящик не подключён.")?;
        if self
            .store
            .setting(&format!("auth:{address}"), json!("password"))?
            == "oauth"
        {
            MailClient::new(name, address, self.oauth.access(address)?, true)
        } else {
            MailClient::new(name, address, credentials::get(SERVICE, address)?, false)
        }
    }

    fn connect(&self, params: &Value) -> Result<Value> {
        ensure!(
            !self.demo,
            "Откройте обычный режим для подключения своего ящика."
        );
        let address = text(params, "address").trim().to_lowercase();
        let offered = text(params, "provider");
        let name = if offered.is_empty() {
            mail::provider(&address).unwrap_or_default()
        } else {
            offered
        };
        let mut secret = text(params, "password").trim().to_owned();
        if name == "Gmail" {
            secret.retain(|c| !c.is_whitespace());
        }
        ensure!(
            address.matches('@').count() == 1
                && address.split('@').all(|part| !part.is_empty())
                && !address.chars().any(char::is_whitespace)
                && !secret.is_empty(),
            "Укажите полный адрес и пароль приложения."
        );
        let folders = MailClient::new(name, &address, secret.clone(), false)?.verify()?;
        credentials::set(SERVICE, &address, &secret)?;
        self.store.account(&address, name, &folders, "password")?;
        self.state()
    }

    fn pairs(&self, scope: &Value, search: bool) -> Result<Vec<Pair>> {
        let selected = text(scope, "address");
        let folder = text(scope, "folder");
        let mut pairs = Vec::new();
        for address in self
            .store
            .accounts()?
            .keys()
            .filter(|address| selected.is_empty() || *address == selected)
        {
            let folders = self.store.folders(address)?;
            if !folder.is_empty() {
                if folders
                    .iter()
                    .any(|candidate| text(candidate, "name") == folder)
                {
                    pairs.push((address.clone(), folder.into()));
                }
            } else if search || !text(scope, "category").is_empty() {
                pairs.extend(
                    folders
                        .iter()
                        .map(|item| (address.clone(), text(item, "name").into())),
                );
            } else {
                pairs.push((address.clone(), "INBOX".into()));
            }
        }
        Ok(pairs)
    }

    fn remember(&self, address: &str, folder: &str, version: i64, items: &[Value]) -> Result<()> {
        self.store.remember(address, folder, version, items)?;
        let rules = self.store.rules()?;
        for item in items {
            if let Some(category) = rules.get(&mail::sender(text(item, "sender"))) {
                self.store.tag(item, category, None)?;
            }
        }
        Ok(())
    }

    fn messages(&self, scope: &Value, remote: &HashSet<String>) -> Result<Value> {
        let query = text(scope, "query").trim().to_lowercase();
        let category = text(scope, "category");
        let pairs = self.pairs(scope, !query.is_empty())?;
        let tagged: HashSet<_> = self
            .store
            .tags()?
            .into_iter()
            .filter(|(_, _, group)| group == category)
            .map(|(address, message, _)| (address, message))
            .collect();
        let mut result = Vec::new();
        let mut seen = HashSet::new();
        for item in self.store.messages(&pairs)? {
            let key = (text(&item, "address").to_owned(), fingerprint(&item));
            if (!category.is_empty() && !tagged.contains(&key)) || seen.contains(&key) {
                continue;
            }
            if !query.is_empty() {
                let headers = ["subject", "sender", "recipient"]
                    .map(|field| text(&item, field))
                    .join(" ")
                    .to_lowercase();
                let identity = id(&item);
                if !headers.contains(&query) && !remote.contains(&identity.to_string()) {
                    let local = self
                        .store
                        .raw(&identity)?
                        .and_then(|raw| mail::plain(&raw).ok());
                    if !local.is_some_and(|body| body.to_lowercase().contains(&query)) {
                        continue;
                    }
                }
            }
            seen.insert(key);
            result.push(item);
        }
        let cursors = self
            .cursors
            .lock()
            .map_err(|_| anyhow!("Синхронизация недоступна."))?;
        let more = !self.demo
            && pairs
                .iter()
                .any(|pair| cursors.get(pair).is_none_or(Option::is_some));
        Ok(json!({"items":result,"more":more}))
    }

    fn sync(&self, scope: &Value) -> Result<Value> {
        let mut errors = Vec::new();
        if !self.demo {
            if scope["catalog"] == true {
                for address in self.store.accounts()?.keys() {
                    match self.client(address).and_then(|client| client.folders()) {
                        Ok(folders) => self.store.save_folders(address, &folders)?,
                        Err(error) => errors.push(format!("{address}: {error}")),
                    }
                }
            }
            for (address, folder) in self.pairs(scope, false)? {
                let key = (address.clone(), folder.clone());
                let cursor = self
                    .cursors
                    .lock()
                    .map_err(|_| anyhow!("Синхронизация недоступна."))?
                    .get(&key)
                    .copied();
                let older = scope["older"] == true;
                if older && cursor == Some(None) {
                    continue;
                }
                let before = if older { cursor.flatten() } else { None };
                match self
                    .client(&address)
                    .and_then(|client| client.page(&folder, before))
                {
                    Ok((version, items)) => {
                        self.remember(&address, &folder, version, &items)?;
                        if older || cursor.is_none() {
                            let next = if items.len() < PAGE {
                                None
                            } else {
                                items.iter().filter_map(|item| item["uid"].as_i64()).min()
                            };
                            self.cursors
                                .lock()
                                .map_err(|_| anyhow!("Синхронизация недоступна."))?
                                .insert(key, next);
                        }
                    }
                    Err(error) => errors.push(format!("{address}: {error}")),
                }
            }
        }
        let mut result = self.messages(scope, &HashSet::new())?;
        result["errors"] = json!(errors);
        result["state"] = self.state()?;
        Ok(result)
    }

    fn search(&self, scope: &Value) -> Result<Value> {
        let mut remote = HashSet::new();
        let mut errors = Vec::new();
        if !self.demo && !text(scope, "query").trim().is_empty() {
            let mut groups: BTreeMap<String, Vec<String>> = BTreeMap::new();
            for (address, folder) in self.pairs(scope, true)? {
                groups.entry(address).or_default().push(folder);
            }
            for (address, folders) in groups {
                match self
                    .client(&address)
                    .and_then(|client| client.search(text(scope, "query"), &folders))
                {
                    Ok((items, failures)) => {
                        for item in items {
                            self.remember(
                                &address,
                                text(&item, "folder"),
                                item["version"].as_i64().unwrap_or_default(),
                                std::slice::from_ref(&item),
                            )?;
                            remote.insert(id(&item).to_string());
                        }
                        errors.extend(failures);
                    }
                    Err(error) => errors.push(format!("{address}: {error}")),
                }
            }
        }
        let mut result = self.messages(scope, &remote)?;
        result["errors"] = json!(errors);
        Ok(result)
    }

    fn raw(&self, item: &Value) -> Result<Vec<u8>> {
        let key = id(item);
        if let Some(raw) = self.store.raw(&key)? {
            return Ok(raw);
        }
        ensure!(!self.demo, "Демонстрационная копия письма была очищена.");
        let raw = self.client(text(item, "address"))?.raw(item)?;
        self.store.save_raw(&key, &raw)?;
        Ok(raw)
    }

    fn letter(&self, params: &Value) -> Result<Value> {
        let item = self.store.message(&params["id"])?;
        let raw = self.raw(&item)?;
        let parsed = mailparse::parse_mail(&raw)?;
        let reply = mail::sender(
            &parsed
                .headers
                .get_first_value("Reply-To")
                .unwrap_or_else(|| text(&item, "sender").into()),
        );
        let signature = fingerprint(&item);
        let tags: Vec<_> = self
            .store
            .tags()?
            .into_iter()
            .filter(|(address, key, _)| address == text(&item, "address") && key == &signature)
            .map(|(_, _, tag)| tag)
            .collect();
        let subject = text(&item, "subject").to_lowercase();
        let suggestion = if tags.is_empty() && !self.store.dismissed(&item)? {
            let categories = self.store.categories()?;
            [
                ("Учёба", ["расписан", "консультац", "диплом", "экзамен"]),
                ("Покупки", ["заказ", "чек", "доставк", "оплат"]),
            ]
            .into_iter()
            .find(|(label, words)| {
                categories.iter().any(|name| name == label)
                    && words.iter().any(|word| subject.contains(word))
            })
            .map(|(label, _)| label)
        } else {
            None
        };
        let files: Vec<_> = mail::parts(&parsed)
            .into_iter()
            .map(|(name, _)| name)
            .collect();
        Ok(
            json!({"body":mail::plain(&raw)?,"files":files,"replyTo":reply,"tags":tags,"suggestion":suggestion}),
        )
    }

    pub fn file(&self, key: &Value, index: usize) -> Result<(String, Vec<u8>)> {
        let item = self.store.message(key)?;
        let raw = self.raw(&item)?;
        let parsed = mailparse::parse_mail(&raw)?;
        let parts = mail::parts(&parsed);
        let (name, part) = parts.get(index).context("Вложение не найдено.")?;
        let content = if let Some(number) = part.headers.get_first_value("X-Multipost-Part") {
            let encoding = part
                .headers
                .get_first_value("X-Multipost-Encoding")
                .unwrap_or("8bit".into());
            self.client(text(&item, "address"))?
                .attachment(&item, &number, &encoding)?
        } else {
            part.get_body_raw()?
        };
        Ok((
            name.rsplit(['\\', '/']).next().unwrap_or("Вложение").into(),
            content,
        ))
    }

    fn send(&self, params: &Value) -> Result<Value> {
        let draft = &params["draft"];
        let address = text(draft, "address");
        ensure!(
            self.store.accounts()?.contains_key(address),
            "Проверьте адрес отправителя."
        );
        let mut files = Vec::new();
        if let Some(entries) = draft["files"].as_array() {
            for entry in entries {
                let name = entry[0].as_str().context("У вложения отсутствует имя.")?;
                let data = entry[1]
                    .as_str()
                    .context("Не удалось прочитать вложение.")?;
                files.push((name.into(), mail::decode_file(data)?));
            }
        }
        if let Some(indices) = draft["forwardFiles"].as_array() {
            for index in indices {
                files.push(self.file(
                    &draft["forward"],
                    index.as_u64().context("Вложение не найдено.")? as usize,
                )?);
            }
        }
        let message = if self.demo {
            mail::outgoing(address, draft, files)?;
            "Демо: письмо принято к отправке."
        } else {
            self.client(address)?.send(draft, files)?
        };
        if let Some(key) = params["key"].as_i64() {
            self.store.remove_draft(key)?;
        }
        Ok(json!({"message":message}))
    }

    fn edit_letter(&self, action: &str, params: &Value) -> Result<()> {
        let item = self.store.message(&params["id"])?;
        let address = text(&item, "address");
        match action {
            "tag" => {
                let category = text(params, "category");
                ensure!(
                    self.store
                        .categories()?
                        .iter()
                        .any(|label| label == category),
                    "Категория не найдена."
                );
                let sender =
                    (params["always"] == true).then(|| mail::sender(text(&item, "sender")));
                self.store.tag(&item, category, sender.as_deref())?;
            }
            "dismiss" => self.store.dismiss(&item)?,
            "seen" => {
                let read = params["read"] == true;
                if !self.demo {
                    self.client(address)?.seen(&item, read)?;
                }
                let mut updated = item.clone();
                updated["unread"] = json!(!read);
                self.store.remember(
                    address,
                    text(&item, "folder"),
                    item["version"].as_i64().unwrap_or_default(),
                    &[updated],
                )?;
            }
            "move" => {
                let folders = self.store.folders(address)?;
                let target = if params["trash"] == true {
                    folders
                        .iter()
                        .find(|folder| {
                            text(folder, "name").eq_ignore_ascii_case("trash")
                                || folder["flags"]
                                    .as_array()
                                    .is_some_and(|flags| flags.iter().any(|flag| flag == "\\trash"))
                        })
                        .map(|folder| text(folder, "name"))
                        .unwrap_or_default()
                } else {
                    text(params, "destination")
                };
                ensure!(
                    !target.is_empty()
                        && target != text(&item, "folder")
                        && folders.iter().any(|folder| text(folder, "name") == target),
                    "Выберите другую папку этого ящика."
                );
                if self.demo {
                    self.store.move_demo(&item, target)?;
                } else {
                    self.client(address)?.move_to(&item, target)?;
                    self.store.forget(&id(&item))?;
                }
            }
            _ => bail!("Действие не найдено."),
        }
        Ok(())
    }

    fn valid_pin(&self, pin: &Value) -> Result<bool> {
        Ok(match pin[0].as_str() {
            Some("category") => self
                .store
                .categories()?
                .iter()
                .any(|name| Some(name.as_str()) == pin[1].as_str()),
            Some("folder") => match (pin[1][0].as_str(), pin[1][1].as_str()) {
                (Some(address), Some(name)) => self
                    .store
                    .folders(address)?
                    .iter()
                    .any(|folder| text(folder, "name") == name),
                _ => false,
            },
            _ => false,
        })
    }

    fn toggle_pin(&self, pin: &Value) -> Result<()> {
        ensure!(
            self.valid_pin(pin)?,
            "Папка или категория больше недоступна."
        );
        let mut pins = self
            .store
            .setting("pinned", json!([]))?
            .as_array()
            .cloned()
            .unwrap_or_default();
        if let Some(index) = pins.iter().position(|value| value == pin) {
            pins.remove(index);
        } else {
            pins.push(pin.clone());
        }
        self.store.set("pinned", &json!(pins))
    }

    fn import(&self, params: &Value) -> Result<()> {
        ensure!(params["version"] == 1, "Неподдерживаемый формат правил.");
        let categories = params["categories"]
            .as_array()
            .context("Файл не содержит категории.")?;
        let rules = params["rules"]
            .as_object()
            .context("Файл не содержит правила.")?;
        let labels: Vec<_> = categories
            .iter()
            .map(|category| {
                category
                    .as_str()
                    .filter(|name| (1..=68).contains(&name.trim().chars().count()))
            })
            .collect::<Option<_>>()
            .context("В файле неверное название категории.")?;
        ensure!(
            rules.iter().all(|(sender, label)| !sender.is_empty()
                && labels.iter().any(|value| Some(*value) == label.as_str())),
            "В файле неверное правило сортировки."
        );
        for label in labels {
            self.store.add_category(label)?;
        }
        for (sender, category) in rules {
            self.store
                .save_rule(sender, category.as_str().unwrap_or_default())?;
        }
        if let Some(entries) = params["pinned"].as_array() {
            let mut pins = Vec::new();
            for pin in entries {
                if self.valid_pin(pin)? {
                    pins.push(pin.clone());
                }
            }
            self.store.set("pinned", &json!(pins))?;
        }
        Ok(())
    }

    pub fn execute(&self, action: &str, params: &Value) -> Result<Value> {
        match action {
            "messages" => return self.messages(params, &HashSet::new()),
            "search" => return self.search(params),
            "sync" => return self.sync(params),
            "letter" => return self.letter(params),
            "connect" => return self.connect(params),
            "oauth-start" => {
                ensure!(
                    !self.demo,
                    "Откройте обычный режим для подключения своего ящика."
                );
                return self
                    .oauth
                    .start(self.store.clone(), text(params, "address"));
            }
            "oauth-status" | "oauth-cancel" => {
                return self
                    .oauth
                    .status(text(params, "job"), action == "oauth-cancel");
            }
            "drafts" => return Ok(json!({"drafts":self.store.drafts()?})),
            "draft" => {
                let id = params["key"].as_i64();
                if params["remove"] == true {
                    if let Some(id) = id {
                        self.store.remove_draft(id)?;
                    }
                    return Ok(json!({}));
                }
                return Ok(json!({"key":self.store.draft(id,&params["draft"])?}));
            }
            "send" => return self.send(params),
            "category" => self.store.add_category(text(params, "name").trim())?,
            "pin" => self.toggle_pin(&params["entry"])?,
            "tag" | "dismiss" | "seen" | "move" => self.edit_letter(action, params)?,
            "cache" => self.store.trim(params["limit"].as_i64())?,
            "export" => {
                return Ok(json!({"version":1,"categories":self.store.categories()?,
                "rules":self.store.rules()?,"pinned":self.store.setting("pinned",json!([]))?}));
            }
            "import" => self.import(params)?,
            "delete-rule" => self.store.delete_rule(text(params, "sender"))?,
            _ => bail!("Действие не найдено."),
        }
        self.state()
    }
}
