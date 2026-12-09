mod credentials;
mod mail;
mod mailbox;
mod oauth;
mod store;

use std::{path::PathBuf, sync::Arc};

use anyhow::{Context, Result, bail};
use axum::{
    Json, Router,
    body::Body,
    extract::{DefaultBodyLimit, Path, Request, State},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use serde_json::{Value, json};
use tower_http::{compression::CompressionLayer, services::ServeDir};

use mailbox::Mailbox;
use store::Store;

#[derive(Clone)]
struct StateData {
    mailbox: Arc<Mailbox>,
    port: u16,
    dev: bool,
}

struct Args {
    assets: PathBuf,
    data_dir: PathBuf,
    port: u16,
    demo: bool,
    open: bool,
    dev: bool,
}

fn profile_dir() -> PathBuf {
    #[cfg(windows)]
    let path = std::env::var_os("LOCALAPPDATA").map(PathBuf::from);
    #[cfg(not(windows))]
    let path = std::env::var_os("XDG_DATA_HOME")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".local/share")));
    path.unwrap_or_else(|| PathBuf::from(".multipost"))
        .join("Multipost")
        .join("Мультипочта")
}

fn parameters() -> Result<Args> {
    let mut args = std::env::args().skip(1);
    let here = std::env::current_dir()?;
    let sibling = here.join("../frontend/dist");
    let mut result = Args {
        assets: if sibling.is_dir() {
            sibling
        } else {
            here.join("frontend/dist")
        },
        data_dir: profile_dir(),
        port: 8780,
        demo: true,
        open: false,
        dev: false,
    };
    while let Some(flag) = args.next() {
        match flag.as_str() {
            "--assets" => {
                result.assets = PathBuf::from(args.next().context("Укажите путь к сборке React.")?)
            }
            "--data-dir" => {
                result.data_dir = PathBuf::from(args.next().context("Укажите каталог данных.")?)
            }
            "--port" => result.port = args.next().context("Укажите локальный порт.")?.parse()?,
            "--real" => result.demo = false,
            "--open" => result.open = true,
            "--dev" => result.dev = true,
            "--help" | "-h" => {
                println!(
                    "multipost [--real] [--open] [--port 8780] [--data-dir PATH] [--assets PATH] [--dev]"
                );
                std::process::exit(0);
            }
            _ => bail!("Неизвестный параметр: {flag}"),
        }
    }
    Ok(result)
}

async fn restrict_local(State(state): State<StateData>, request: Request, next: Next) -> Response {
    let host = request
        .headers()
        .get(header::HOST)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("");
    let legitimate =
        host == format!("127.0.0.1:{}", state.port) || host == format!("localhost:{}", state.port);
    if !legitimate {
        return failure(
            StatusCode::FORBIDDEN,
            "Откройте приложение через localhost.",
        );
    }
    let same_origin = format!("http://{host}");
    if let Some(origin) = request.headers().get(header::ORIGIN) {
        let valid_dev =
            state.dev && (origin == "http://127.0.0.1:5173" || origin == "http://localhost:5173");
        if origin != same_origin.as_str() && !valid_dev {
            return failure(
                StatusCode::FORBIDDEN,
                "Откройте приложение на своём локальном адресе.",
            );
        }
    }
    let mut response = next.run(request).await;
    let headers = response.headers_mut();
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    headers.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    headers.insert(header::CONTENT_SECURITY_POLICY, HeaderValue::from_static(
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https: http:; frame-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    ));
    response
}

fn failure(status: StatusCode, message: &str) -> Response {
    (
        status,
        [(header::CACHE_CONTROL, "no-store")],
        Json(json!({"error":message})),
    )
        .into_response()
}

fn success(payload: Value) -> Response {
    ([(header::CACHE_CONTROL, "no-store")], Json(payload)).into_response()
}

async fn state(State(state): State<StateData>) -> Response {
    match tokio::task::spawn_blocking(move || state.mailbox.state()).await {
        Ok(Ok(payload)) => success(payload),
        Ok(Err(error)) => failure(StatusCode::INTERNAL_SERVER_ERROR, &error.to_string()),
        Err(_) => failure(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Не удалось загрузить состояние приложения.",
        ),
    }
}

fn encoded_filename(name: &str) -> String {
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

async fn action(
    State(state): State<StateData>,
    Path(action): Path<String>,
    headers: HeaderMap,
    body: axum::body::Bytes,
) -> Response {
    if headers
        .get("x-multipost")
        .and_then(|value| value.to_str().ok())
        != Some(&state.mailbox.csrf)
    {
        return failure(
            StatusCode::FORBIDDEN,
            "Обновите локальную страницу приложения.",
        );
    }
    let Ok(payload) = serde_json::from_slice::<Value>(&body) else {
        return failure(StatusCode::BAD_REQUEST, "Неверный формат запроса.");
    };
    if !payload.is_object() {
        return failure(StatusCode::BAD_REQUEST, "Неверный формат запроса.");
    }
    if action == "attachment" {
        let index = payload["index"].as_u64().unwrap_or(u64::MAX) as usize;
        return match tokio::task::spawn_blocking(move || state.mailbox.file(&payload["id"], index))
            .await
        {
            Ok(Ok((name, data))) => Response::builder()
                .header(header::CONTENT_TYPE, "application/octet-stream")
                .header(header::CACHE_CONTROL, "no-store")
                .header(
                    header::CONTENT_DISPOSITION,
                    format!("attachment; filename*=UTF-8''{}", encoded_filename(&name)),
                )
                .body(Body::from(data))
                .expect("valid attachment response"),
            Ok(Err(error)) => failure(StatusCode::BAD_REQUEST, &error.to_string()),
            Err(_) => failure(StatusCode::INTERNAL_SERVER_ERROR, "Вложение недоступно."),
        };
    }
    match tokio::task::spawn_blocking(move || state.mailbox.execute(&action, &payload)).await {
        Ok(Ok(payload)) => success(payload),
        Ok(Err(error)) => failure(StatusCode::BAD_REQUEST, &error.to_string()),
        Err(_) => failure(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Локальному серверу не удалось выполнить запрос.",
        ),
    }
}

fn launch_browser(url: &str) {
    #[cfg(windows)]
    let command = "explorer.exe";
    #[cfg(target_os = "macos")]
    let command = "open";
    #[cfg(all(not(windows), not(target_os = "macos")))]
    let command = "xdg-open";
    if let Err(error) = std::process::Command::new(command).arg(url).spawn() {
        eprintln!("Откройте {url} вручную: {error}");
    }
}

#[tokio::main]
async fn main() -> Result<()> {
    let args = parameters()?;
    if !args.dev && !args.assets.join("index.html").is_file() {
        bail!("Нет сборки React. Выполните npm --prefix frontend run build.");
    }
    let database = args.data_dir.join(if args.demo {
        "x-mail-demo.sqlite3"
    } else {
        "mail.sqlite3"
    });
    let mailbox = Arc::new(Mailbox::new(Store::open(&database)?, args.demo)?);
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", args.port))
        .await
        .with_context(|| format!("Не удалось открыть локальный порт {}.", args.port))?;
    let port = listener.local_addr()?.port();
    let url = format!("http://127.0.0.1:{port}/");
    let shared = StateData {
        mailbox,
        port,
        dev: args.dev,
    };
    let router = Router::new()
        .route("/api/state", get(state))
        .route("/api/{action}", post(action))
        .fallback_service(ServeDir::new(args.assets))
        .layer(DefaultBodyLimit::max(27 * 1024 * 1024))
        .layer(CompressionLayer::new())
        .layer(middleware::from_fn_with_state(
            shared.clone(),
            restrict_local,
        ))
        .with_state(shared);
    println!("{url}");
    if args.open {
        launch_browser(&url);
    }
    axum::serve(listener, router)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await?;
    Ok(())
}
