use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Write},
    net::{TcpListener, TcpStream},
    path::Path,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

use anyhow::{Context, Result, anyhow, bail, ensure};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use native_tls::TlsConnector;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use url::Url;
use uuid::Uuid;

use crate::{
    credentials,
    mail::MailClient,
    store::{Store, now, text},
};

pub const SERVICE: &str = "Multipost.Mail.OAuth";
const CALLBACK: &str = "http://127.0.0.1:8765/oauth/yandex";
const AUTHORIZE: &str = "https://oauth.yandex.ru/authorize";
const TOKEN: &str = "https://oauth.yandex.ru/token";

struct Job {
    status: Value,
    cancel: Arc<AtomicBool>,
}

pub struct OAuth {
    client_id: Option<String>,
    jobs: Arc<Mutex<HashMap<String, Job>>>,
    refresh_lock: Mutex<()>,
}

fn id_string() -> String {
    Uuid::new_v4().simple().to_string()
}

fn agent() -> Result<ureq::Agent> {
    Ok(ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(15))
        .tls_connector(Arc::new(TlsConnector::new()?))
        .try_proxy_from_env(true)
        .build())
}

fn token(id: &str, parameters: &[(&str, &str)]) -> Result<Value> {
    let mut form = vec![("client_id", id)];
    form.extend_from_slice(parameters);
    let response = agent()?.post(TOKEN).send_form(&form).map_err(|_| {
        anyhow!("Яндекс отклонил запрос токена. Проверьте регистрацию и разрешения приложения.")
    })?;
    let mut data: Value = response.into_json()?;
    let lifetime = data["expires_in"]
        .as_i64()
        .filter(|value| *value > 0)
        .context("Яндекс не вернул срок действия доступа.")?;
    ensure!(
        !text(&data, "access_token").is_empty(),
        "Яндекс не вернул токен доступа."
    );
    data["expires_at"] = json!(now() + lifetime);
    data["client_id"] = json!(id);
    Ok(data)
}

fn callback(stream: &mut TcpStream, nonce: &str) -> Result<Option<String>> {
    stream.set_read_timeout(Some(Duration::from_secs(2)))?;
    let mut incoming = String::new();
    {
        use std::io::Read;
        BufReader::new(&mut *stream)
            .take(4096)
            .read_line(&mut incoming)?;
    }
    let path = incoming.split_whitespace().nth(1).unwrap_or_default();
    let result = Url::parse(&format!("http://127.0.0.1{path}"))
        .ok()
        .filter(|uri| uri.path() == "/oauth/yandex");
    let Some(callback) = result else {
        respond(stream, "404 Not Found", "Эта страница не используется.")?;
        return Ok(None);
    };
    let params: HashMap<_, _> = callback.query_pairs().into_owned().collect();
    if params.get("state").map(String::as_str) != Some(nonce) {
        respond(
            stream,
            "400 Bad Request",
            "Сеанс входа не совпадает с запущенным в приложении.",
        )?;
        return Ok(None);
    }
    if let Some(code) = params.get("code").filter(|code| !code.is_empty()) {
        respond(
            stream,
            "200 OK",
            "Вернитесь в «Мультипочту», чтобы завершить подключение.",
        )?;
        Ok(Some(code.into()))
    } else {
        respond(stream, "200 OK", "Вход отменён. Вернитесь в «Мультипочту».")?;
        bail!("Вход через Яндекс отменён.")
    }
}

fn respond(stream: &mut TcpStream, status: &str, message: &str) -> Result<()> {
    let html =
        format!("<!doctype html><meta charset=utf-8><title>Мультипочта</title><p>{message}</p>");
    write!(
        stream,
        "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n\r\n{html}",
        html.len()
    )?;
    Ok(())
}

impl OAuth {
    pub fn new() -> Self {
        let file = std::env::current_exe().ok().and_then(|exe| {
            exe.parent()
                .map(|folder| folder.join("yandex-client-id.txt"))
        });
        let client_id = std::env::var("MULTIPOST_YANDEX_CLIENT_ID")
            .ok()
            .or_else(|| std::fs::read_to_string(Path::new("yandex-client-id.txt")).ok())
            .or_else(|| file.and_then(|file| std::fs::read_to_string(file).ok()))
            .map(|id| id.trim().trim_start_matches('\u{feff}').to_owned())
            .filter(|id| {
                (12..=128).contains(&id.len())
                    && id
                        .bytes()
                        .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
            });
        Self {
            client_id,
            jobs: Arc::new(Mutex::new(HashMap::new())),
            refresh_lock: Mutex::new(()),
        }
    }

    pub fn available(&self) -> bool {
        self.client_id.is_some()
    }

    pub fn access(&self, address: &str) -> Result<String> {
        let _guard = self
            .refresh_lock
            .lock()
            .map_err(|_| anyhow!("Хранилище OAuth занято."))?;
        let raw = credentials::get(SERVICE, address)?;
        let old: Value = serde_json::from_str(&raw)?;
        if old["expires_at"]
            .as_f64()
            .is_some_and(|value| value > now() as f64 + 45.0)
        {
            return Ok(text(&old, "access_token").into());
        }
        let client_id = self
            .client_id
            .as_deref()
            .context("Настройте Client ID Яндекса и повторите вход.")?;
        let refresh = text(&old, "refresh_token");
        ensure!(
            !refresh.is_empty() && text(&old, "client_id") == client_id,
            "Повторите вход в Яндекс через браузер."
        );
        let mut new = token(
            client_id,
            &[("grant_type", "refresh_token"), ("refresh_token", refresh)],
        )
        .context("Повторите вход в Яндекс через браузер.")?;
        if text(&new, "refresh_token").is_empty() {
            new["refresh_token"] = json!(refresh);
        }
        credentials::set(SERVICE, address, &new.to_string())?;
        Ok(text(&new, "access_token").into())
    }

    pub fn start(&self, store: Store, hint: &str) -> Result<Value> {
        let client_id = self
            .client_id
            .clone()
            .context("Добавьте Client ID для входа через Яндекс.")?;
        let listener =
            TcpListener::bind(("127.0.0.1", 8765)).context("Порт входа через Яндекс занят.")?;
        listener.set_nonblocking(true)?;
        let nonce = id_string();
        let verifier = format!("{}{}", id_string(), id_string());
        let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
        let mut auth = Url::parse(AUTHORIZE)?;
        auth.query_pairs_mut().extend_pairs([
            ("response_type", "code"),
            ("client_id", &client_id),
            ("redirect_uri", CALLBACK),
            ("scope", "mail:imap_full mail:smtp login:email"),
            ("state", &nonce),
            ("code_challenge", &challenge),
            ("code_challenge_method", "S256"),
            ("force_confirm", "yes"),
        ]);
        if !hint.is_empty() {
            auth.query_pairs_mut().append_pair("login_hint", hint);
        }
        let id = id_string();
        let worker_id = id.clone();
        let cancellation = Arc::new(AtomicBool::new(false));
        {
            let mut jobs = self
                .jobs
                .lock()
                .map_err(|_| anyhow!("Очередь входа недоступна."))?;
            jobs.retain(|_, job| job.status["pending"] == true);
            jobs.insert(
                id.clone(),
                Job {
                    status: json!({"pending":true}),
                    cancel: cancellation.clone(),
                },
            );
        }
        let jobs = self.jobs.clone();
        thread::spawn(move || {
            let run = || -> Result<String> {
                let deadline = Instant::now() + Duration::from_secs(180);
                let code = loop {
                    ensure!(!cancellation.load(Ordering::Relaxed), "Вход отменён.");
                    ensure!(
                        Instant::now() < deadline,
                        "Время ожидания входа через Яндекс истекло."
                    );
                    match listener.accept() {
                        Ok((mut stream, _)) => {
                            if let Some(code) = callback(&mut stream, &nonce)? {
                                break code;
                            }
                        }
                        Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                            thread::sleep(Duration::from_millis(150))
                        }
                        Err(error) => return Err(error.into()),
                    }
                };
                let credentials = token(
                    &client_id,
                    &[
                        ("grant_type", "authorization_code"),
                        ("code", &code),
                        ("code_verifier", &verifier),
                    ],
                )?;
                let access = text(&credentials, "access_token");
                let profile: Value = agent()?
                    .get("https://login.yandex.ru/info?format=json")
                    .set("Authorization", &format!("OAuth {access}"))
                    .call()?
                    .into_json()?;
                let address = text(&profile, "default_email").to_lowercase();
                ensure!(
                    address.matches('@').count() == 1 && !address.chars().any(char::is_whitespace),
                    "Яндекс не передал адрес почты."
                );
                let folders =
                    MailClient::new("Яндекс.Почта", &address, access.into(), true)?.verify()?;
                ensure!(!cancellation.load(Ordering::Relaxed), "Вход отменён.");
                credentials::set(SERVICE, &address, &credentials.to_string())?;
                store.account(&address, "Яндекс.Почта", &folders, "oauth")?;
                Ok(address)
            };
            let result = run();
            if let Ok(mut jobs) = jobs.lock() {
                if let Some(job) = jobs.get_mut(&worker_id) {
                    job.status = match result {
                        Ok(address) => json!({"address":address}),
                        Err(error) => json!({"error":error.to_string()}),
                    };
                }
            }
        });
        Ok(json!({"job":id,"url":auth.as_str()}))
    }

    pub fn status(&self, id: &str, cancel: bool) -> Result<Value> {
        let jobs = self
            .jobs
            .lock()
            .map_err(|_| anyhow!("Очередь входа недоступна."))?;
        let job = jobs.get(id).context("Сеанс входа завершён.")?;
        if cancel {
            job.cancel.store(true, Ordering::Relaxed);
        }
        Ok(job.status.clone())
    }
}
