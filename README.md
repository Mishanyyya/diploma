# Мультипочта

Локальный почтовый клиент. Интерфейс собран на React и Vite. Сервер на Rust с Axum обслуживает интерфейс, выполняет IMAP/SMTP-запросы и хранит локальные данные в SQLite. В Windows пароли и токены сохраняются в «Диспетчере учётных данных».

## Запуск на Windows

Готовая версия находится в `dist/local-rust`:

- `Web-Demo.cmd` открывает демонстрационные ящики.
- `Web-Mail.cmd` открывает обычный режим для подключения своих ящиков.

Оба режима открывают локальный адрес в браузере. Демо по умолчанию использует `http://127.0.0.1:8780/`, обычный режим — `http://127.0.0.1:8781/`. Сборка включает сервер и статические файлы. При переносе сохраняйте каталог целиком.

Из исходников:

```powershell
npm.cmd --prefix frontend ci
npm.cmd --prefix frontend run build
cargo build --release --locked --manifest-path server/Cargo.toml
.\Start-Multipost.cmd
.\Start-Multipost.cmd --real --port 8781
```

Для сборки нужны Node.js, Rust и линкер для выбранной Windows-цели. Локальный запуск на этом компьютере использует 64-битный MinGW из MSYS2. Если установлен другой совместимый линкер, можно задать `CC` и `CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER` перед сборкой. Готовая версия запускается без Python, Node.js и Rustup.

При разработке UI запустите сервер с `--dev` на порту 8780 и `npm.cmd --prefix frontend run dev`. Vite передаст запросы к локальному API.

## Почта

Кнопка «Подключить ящик» открывает форму с автоматическим определением сервиса по адресу. Для пароля приложения используйте инструкции [Mail.ru](https://help.mail.ru/mail/login/mailer/), [Яндекса](https://yandex.ru/support/yandex-360/customers/mail/ru/mail-clients/others) или [Gmail](https://support.google.com/accounts/answer/185833?hl=ru).

Для подключения Яндекса через браузер один раз [зарегистрируйте приложение в Яндекс OAuth](https://yandex.ru/support/yandex-360/business/mail/ru/web/security/oauth), укажите адрес возврата `http://127.0.0.1:8765/oauth/yandex` и разрешения `mail:imap_full`, `mail:smtp`, `login:email`. Публичный Client ID можно задать в `MULTIPOST_YANDEX_CLIENT_ID` или положить в `yandex-client-id.txt` рядом с программой.

Данные обычного режима лежат в `%LOCALAPPDATA%\Multipost\Мультипочта\mail.sqlite3`, демо использует отдельную базу. Существующая база предыдущей версии подходит для Rust-сервера. Каталог можно переопределить аргументом `--data-dir`.

## Управление

- `Ctrl+K` открывает поиск и палитру команд.
- Двойной клик открывает письмо во вкладке. Крестик или `Alt+W` закрывает вкладку приложения.
- Правый клик по папке или категории открывает действие закрепления.


