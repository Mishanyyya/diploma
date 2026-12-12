use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use anyhow::{Context, Result};
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Value, json};

#[derive(Clone)]
pub struct Store(PathBuf);

pub fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
}

pub fn text<'a>(value: &'a Value, field: &str) -> &'a str {
    value[field].as_str().unwrap_or_default()
}

pub fn id(item: &Value) -> Value {
    json!([
        item["address"],
        item["folder"],
        item["version"],
        item["uid"]
    ])
}

pub fn fingerprint(item: &Value) -> String {
    let id_header = text(item, "message_id");
    if id_header.is_empty() {
        id(item).to_string()
    } else {
        id_header.into()
    }
}

fn keys(key: &Value) -> Result<(&str, &str, i64, i64)> {
    let values = key
        .as_array()
        .filter(|values| values.len() == 4)
        .context("Выберите письмо.")?;
    Ok((
        values[0].as_str().context("Неверный адрес ящика.")?,
        values[1].as_str().context("Неверная папка.")?,
        values[2].as_i64().context("Неверная версия папки.")?,
        values[3].as_i64().context("Неверный номер письма.")?,
    ))
}

fn read_json(raw: String) -> Result<Value> {
    Ok(serde_json::from_str(&raw)?)
}

impl Store {
    pub fn open(path: &Path) -> Result<Self> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let store = Self(path.to_path_buf());
        let db = store.db()?;
        db.execute_batch("
            PRAGMA journal_mode=WAL;
            CREATE TABLE IF NOT EXISTS accounts(address TEXT PRIMARY KEY, provider TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS folders(address TEXT PRIMARY KEY, data TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS settings(name TEXT PRIMARY KEY, value TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS drafts(id INTEGER PRIMARY KEY, data TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS messages(address TEXT, folder TEXT, version INTEGER, uid INTEGER, date INTEGER,
                header TEXT NOT NULL, raw BLOB, access INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(address,folder,version,uid));
            CREATE INDEX IF NOT EXISTS messages_date ON messages(date DESC);
            CREATE TABLE IF NOT EXISTS categories(name TEXT PRIMARY KEY);
            CREATE TABLE IF NOT EXISTS tags(address TEXT, message_id TEXT, category TEXT REFERENCES categories(name) ON DELETE CASCADE,
                PRIMARY KEY(address,message_id,category));
            CREATE TABLE IF NOT EXISTS rules(sender TEXT PRIMARY KEY,category TEXT REFERENCES categories(name) ON DELETE CASCADE);
            CREATE TABLE IF NOT EXISTS dismissed(address TEXT,message_id TEXT,PRIMARY KEY(address,message_id));
            CREATE TABLE IF NOT EXISTS reply_queue(address TEXT,message_id TEXT,PRIMARY KEY(address,message_id));
            CREATE TABLE IF NOT EXISTS scoped_subject_rules(
                category TEXT REFERENCES categories(name) ON DELETE CASCADE,
                address TEXT REFERENCES accounts(address) ON DELETE CASCADE,
                words TEXT NOT NULL, PRIMARY KEY(category,address)
            );
            CREATE TABLE IF NOT EXISTS category_people(
                category TEXT NOT NULL REFERENCES categories(name) ON DELETE CASCADE,
                mailbox TEXT NOT NULL, sender TEXT NOT NULL, PRIMARY KEY(category,mailbox,sender)
            );
        ")?;
        db.execute_batch("BEGIN IMMEDIATE;
            INSERT OR IGNORE INTO categories SELECT 'Учёба' WHERE NOT EXISTS (SELECT 1 FROM settings WHERE name='categories_initialized');
            INSERT OR IGNORE INTO categories SELECT 'Покупки' WHERE NOT EXISTS (SELECT 1 FROM settings WHERE name='categories_initialized');
            INSERT OR IGNORE INTO settings VALUES ('categories_initialized','true');
            COMMIT;")?;
        Ok(store)
    }

    fn db(&self) -> Result<Connection> {
        let connection = Connection::open(&self.0)?;
        connection.busy_timeout(Duration::from_secs(5))?;
        connection.execute_batch("PRAGMA foreign_keys=ON; PRAGMA secure_delete=ON;")?;
        Ok(connection)
    }

    pub fn backup(&self) -> Result<PathBuf> {
        let directory = self.0.with_extension("backups");
        std::fs::create_dir_all(&directory)?;
        let path = directory.join(format!("{}-{}.sqlite3",now(),uuid::Uuid::new_v4()));
        self.db()?.execute("VACUUM INTO ?",[path.to_string_lossy().as_ref()])?;
        Ok(path)
    }

    pub fn unread_inbox(&self,address:&str) -> Result<i64> {
        Ok(self.db()?.query_row("SELECT COUNT(*) FROM messages WHERE address=? AND folder='INBOX' AND json_extract(header,'$.unread')=1",[address],|r|r.get(0))?)
    }

    pub fn accounts(&self) -> Result<BTreeMap<String, String>> {
        let db = self.db()?;
        let mut statement = db.prepare("SELECT address,provider FROM accounts ORDER BY address")?;
        Ok(statement
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
            .collect::<rusqlite::Result<_>>()?)
    }

    pub fn account(
        &self,
        address: &str,
        provider: &str,
        folders: &[Value],
        auth: &str,
    ) -> Result<()> {
        self.account_config(address, provider, folders, &json!(auth))
    }

    pub fn account_config(&self, address: &str, provider: &str, folders: &[Value], auth: &Value) -> Result<()> {
        let mut db = self.db()?;
        let tx = db.transaction()?;
        tx.execute(
            "INSERT INTO accounts VALUES (?,?) ON CONFLICT(address) DO UPDATE SET provider=excluded.provider",
            params![address, provider],
        )?;
        tx.execute(
            "INSERT OR REPLACE INTO folders VALUES (?,?)",
            params![address, pack_folders(folders)],
        )?;
        tx.execute(
            "INSERT OR REPLACE INTO settings VALUES (?,?)",
            params![format!("auth:{address}"), auth.to_string()],
        )?;
        tx.commit()?;
        Ok(())
    }

    pub fn remove_account(&self, address: &str) -> Result<()> {
        let mut db = self.db()?;
        let tx = db.transaction()?;
        tx.execute("DELETE FROM accounts WHERE address=?", [address])?;
        tx.execute("DELETE FROM folders WHERE address=?", [address])?;
        tx.execute("DELETE FROM messages WHERE address=?", [address])?;
        tx.execute("DELETE FROM tags WHERE address=?", [address])?;
        tx.execute("DELETE FROM dismissed WHERE address=?", [address])?;
        tx.execute("DELETE FROM reply_queue WHERE address=?", [address])?;
        tx.execute("DELETE FROM category_people WHERE mailbox=?", [address])?;
        tx.execute(
            "DELETE FROM settings WHERE name=?",
            [format!("auth:{address}")],
        )?;
        let pins = tx
            .query_row(
                "SELECT value FROM settings WHERE name='pinned'",
                [],
                |row| row.get::<_, String>(0),
            )
            .optional()?;
        if let Some(raw) = pins {
            let mut pins: Vec<Value> = serde_json::from_str(&raw)?;
            pins.retain(|pin| text(pin, "address") != address);
            tx.execute(
                "UPDATE settings SET value=? WHERE name='pinned'",
                [json!(pins).to_string()],
            )?;
        }
        tx.commit()?;
        Ok(())
    }

    pub fn save_folders(&self, address: &str, folders: &[Value]) -> Result<()> {
        self.db()?.execute(
            "INSERT OR REPLACE INTO folders VALUES (?,?)",
            params![address, pack_folders(folders)],
        )?;
        Ok(())
    }

    pub fn folders(&self, address: &str) -> Result<Vec<Value>> {
        let raw = self
            .db()?
            .query_row("SELECT data FROM folders WHERE address=?", [address], |r| {
                r.get::<_, String>(0)
            })
            .optional()?;
        let values: Vec<Value> = serde_json::from_str(raw.as_deref().unwrap_or("[]"))?;
        Ok(values.into_iter().map(|item| match item {
            Value::Array(parts) => json!({"name":parts.first(), "label":parts.get(1), "flags":parts.get(2), "delimiter":parts.get(3).cloned().unwrap_or(json!("/"))}),
            object => object,
        }).collect())
    }

    pub fn setting(&self, name: &str, fallback: Value) -> Result<Value> {
        let data = self
            .db()?
            .query_row("SELECT value FROM settings WHERE name=?", [name], |r| {
                r.get::<_, String>(0)
            })
            .optional()?;
        data.map(read_json).unwrap_or(Ok(fallback))
    }

    pub fn set(&self, name: &str, value: &Value) -> Result<()> {
        self.db()?.execute(
            "INSERT OR REPLACE INTO settings VALUES (?,?)",
            params![name, value.to_string()],
        )?;
        Ok(())
    }

    pub fn reserve_send(&self, draft: uuid::Uuid) -> Result<()> {
        let changed = self.db()?.execute("INSERT OR IGNORE INTO settings(name,value) VALUES(?, 'true')",[format!("send-attempt:{draft}")])?;
        anyhow::ensure!(changed == 1,"Отправка уже предпринималась. Проверьте папку «Отправленные» перед созданием нового письма.");
        Ok(())
    }

    pub fn remember(
        &self,
        address: &str,
        folder: &str,
        version: i64,
        items: &[Value],
    ) -> Result<()> {
        let mut db = self.db()?;
        let tx = db.transaction()?;
        tx.execute(
            "DELETE FROM messages WHERE address=? AND folder=? AND version<>? AND uid>0",
            params![address, folder, version],
        )?;
        {
            let mut put = tx.prepare("INSERT INTO messages(address,folder,version,uid,date,header) VALUES(?,?,?,?,?,?)
                ON CONFLICT(address,folder,version,uid) DO UPDATE SET date=excluded.date,header=excluded.header")?;
            for item in items {
                if !text(item,"message_id").is_empty() && folder!="" {
                    tx.execute("DELETE FROM messages WHERE address=? AND folder=? AND uid<0 AND json_extract(header,'$.message_id')=?",
                        params![address,folder,text(item,"message_id")])?;
                }
                put.execute(params![
                    address,
                    folder,
                    version,
                    item["uid"].as_i64(),
                    item["date"].as_i64(),
                    item.to_string()
                ])?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    pub fn messages(&self, pairs: &[(String, String)]) -> Result<Vec<Value>> {
        let db = self.db()?;
        let mut statement =
            db.prepare("SELECT header FROM messages WHERE address=? AND folder=?")?;
        let mut records = Vec::new();
        for (address, folder) in pairs {
            let rows =
                statement.query_map(params![address, folder], |row| row.get::<_, String>(0))?;
            for row in rows {
                records.push(read_json(row?)?);
            }
        }
        records.sort_unstable_by_key(|value| {
            (
                std::cmp::Reverse(value["date"].as_i64()),
                std::cmp::Reverse(value["uid"].as_i64()),
            )
        });
        Ok(records)
    }

    pub fn message(&self, key: &Value) -> Result<Value> {
        let (address, folder, version, uid) = keys(key)?;
        let raw = self
            .db()?
            .query_row(
                "SELECT header FROM messages WHERE address=? AND folder=? AND version=? AND uid=?",
                params![address, folder, version, uid],
                |row| row.get(0),
            )
            .optional()?
            .context("Письмо нужно снова загрузить из папки.")?;
        read_json(raw)
    }

    pub fn account_messages(&self, address: &str) -> Result<Vec<Value>> {
        let db = self.db()?;
        let mut statement = db.prepare("SELECT header FROM messages WHERE address=? ORDER BY date,uid")?;
        let rows = statement.query_map([address],|row|row.get::<_,String>(0))?;
        rows.map(|row|read_json(row?)).collect()
    }

    pub fn raw(&self, key: &Value) -> Result<Option<Vec<u8>>> {
        let (address, folder, version, uid) = keys(key)?;
        let db = self.db()?;
        let raw = db
            .query_row(
                "SELECT raw FROM messages WHERE address=? AND folder=? AND version=? AND uid=?",
                params![address, folder, version, uid],
                |row| row.get::<_, Option<Vec<u8>>>(0),
            )
            .optional()?
            .flatten();
        if raw.is_some() {
            db.execute(
                "UPDATE messages SET access=? WHERE address=? AND folder=? AND version=? AND uid=?",
                params![
                    now().saturating_mul(1_000_000_000),
                    address,
                    folder,
                    version,
                    uid
                ],
            )?;
        }
        Ok(raw)
    }

    pub fn save_raw(&self, key: &Value, raw: &[u8]) -> Result<()> {
        let cap = self
            .setting("cache_limit_mb", json!(256))?
            .as_i64()
            .unwrap_or(256)
            * 1024
            * 1024;
        if raw.len() as i64 <= cap {
            let (address, folder, version, uid) = keys(key)?;
            self.db()?.execute("UPDATE messages SET raw=?,access=? WHERE address=? AND folder=? AND version=? AND uid=?",
                               params![raw,now().saturating_mul(1_000_000_000),address,folder,version,uid])?;
            self.enforce_limit(cap)?;
        }
        Ok(())
    }

    pub fn forget(&self, key: &Value) -> Result<()> {
        let (address, folder, version, uid) = keys(key)?;
        self.db()?.execute(
            "DELETE FROM messages WHERE address=? AND folder=? AND version=? AND uid=?",
            params![address, folder, version, uid],
        )?;
        Ok(())
    }

    pub fn queued(&self) -> Result<std::collections::HashSet<(String,String)>> {
        let db = self.db()?;
        let mut query = db.prepare("SELECT address,message_id FROM reply_queue")?;
        Ok(query.query_map([],|r|Ok((r.get(0)?,r.get(1)?)))?.collect::<rusqlite::Result<_>>()?)
    }

    // IMAP UIDs are positive. Negative IDs keep unconfirmed sent copies separate.
    pub fn local_sent(&self, mut item: Value, raw: &[u8]) -> Result<()> {
        let mut db=self.db()?;
        let tx=db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        // Keep the synthetic ID exact across JSON and JavaScript.
        let uid=-1-((uuid::Uuid::new_v4().as_u128() as i64) & ((1_i64<<52)-1));
        item["uid"]=json!(uid);
        item["version"]=json!(0);
        item["localSent"]=json!(true);
        tx.execute("INSERT INTO messages(address,folder,version,uid,date,header,raw) VALUES(?,?,0,?,?,?,?)",
            params![text(&item,"address"),text(&item,"folder"),uid,item["date"].as_i64().unwrap_or_else(now),item.to_string(),raw])?;
        tx.commit()?;
        Ok(())
    }

    pub fn demo_sent(&self, mut item: Value, raw: &[u8]) -> Result<()> {
        let mut db=self.db()?;
        let tx=db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let address=text(&item,"address").to_owned();
        let uid=tx.query_row("SELECT COALESCE(MAX(uid),0)+1 FROM messages WHERE address=? AND folder='Sent'",[&address],|r|r.get::<_,i64>(0))?;
        item["uid"]=json!(uid);
        tx.execute("INSERT INTO messages(address,folder,version,uid,date,header,raw) VALUES(?,'Sent',1,?,?,?,?)",params![address,uid,item["date"].as_i64().unwrap_or_else(now),item.to_string(),raw])?;
        tx.commit()?;
        Ok(())
    }

    pub fn set_queued(&self,address:&str,message:&str,value:bool) -> Result<()> {
        self.db()?.execute(if value {"INSERT OR IGNORE INTO reply_queue VALUES (?,?)"} else {"DELETE FROM reply_queue WHERE address=? AND message_id=?"},params![address,message])?;
        Ok(())
    }

    pub fn reset_demo(&self) -> Result<()> {
        self.db()?.execute_batch("BEGIN IMMEDIATE;
            DELETE FROM accounts; DELETE FROM folders; DELETE FROM messages; DELETE FROM drafts;
            DELETE FROM reply_queue; DELETE FROM dismissed; DELETE FROM settings;
            DELETE FROM categories; INSERT INTO categories VALUES ('Учёба'),('Покупки');
            COMMIT;")?;
        crate::mail::seed(self)
    }

    pub fn move_demo(&self, item: &Value, target: &str) -> Result<Value> {
        let address = text(item, "address");
        let mut db = self.db()?;
        let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let new_uid = tx.query_row(
            "SELECT COALESCE(MAX(uid),0)+1 FROM messages WHERE address=? AND folder=?",
            params![address, target],
            |r| r.get::<_, i64>(0),
        )?;
        let mut moved = item.clone();
        moved["folder"] = json!(target);
        moved["uid"] = json!(new_uid);
        moved["version"] = json!(1);
        let changed = tx.execute("UPDATE messages SET folder=?, version=1, uid=?, header=? WHERE address=? AND folder=? AND version=? AND uid=?",
            params![target,new_uid,moved.to_string(),address,text(item,"folder"),item["version"].as_i64(),item["uid"].as_i64()])?;
        anyhow::ensure!(changed == 1,"Письмо уже перемещено.");
        tx.commit()?;
        Ok(id(&moved))
    }

    pub fn drafts(&self) -> Result<Vec<Value>> {
        let db = self.db()?;
        let mut statement = db.prepare("SELECT id,data FROM drafts ORDER BY id DESC")?;
        let rows = statement.query_map([], |row| {
            Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?))
        })?;
        rows.map(|row| {
            let (id, data) = row?;
            Ok(json!([id, read_json(data)?]))
        })
        .collect()
    }

    pub fn draft(&self, key: Option<i64>, data: &Value) -> Result<i64> {
        let db = self.db()?;
        if let Some(key) = key {
            db.execute(
                "UPDATE drafts SET data=? WHERE id=?",
                params![data.to_string(), key],
            )?;
            Ok(key)
        } else {
            db.execute("INSERT INTO drafts(data) VALUES(?)", [data.to_string()])?;
            Ok(db.last_insert_rowid())
        }
    }

    pub fn remove_draft(&self, key: i64) -> Result<()> {
        self.db()?.execute("DELETE FROM drafts WHERE id=?", [key])?;
        Ok(())
    }

    pub fn categories(&self) -> Result<Vec<String>> {
        let db = self.db()?;
        let mut statement = db.prepare("SELECT name FROM categories ORDER BY name")?;
        Ok(statement
            .query_map([], |row| row.get(0))?
            .collect::<rusqlite::Result<_>>()?)
    }

    pub fn add_category(&self, name: &str) -> Result<()> {
        anyhow::ensure!(
            (1..=68).contains(&name.chars().count()),
            "Введите название категории длиной до 68 символов."
        );
        self.db()?
            .execute("INSERT OR IGNORE INTO categories VALUES(?)", [name])?;
        Ok(())
    }

    pub fn delete_category(&self, name: &str) -> Result<()> {
        let mut db=self.db()?;
        let tx=db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        tx.execute("DELETE FROM categories WHERE name=?",[name])?;
        tx.execute("DELETE FROM settings WHERE name=?",[format!("subject:{name}")])?;
        tx.execute("UPDATE settings SET value=(SELECT json_group_array(json(value)) FROM json_each(settings.value)
            WHERE NOT (json_extract(value,'$[0]')='category' AND json_extract(value,'$[1]')=?)) WHERE name='pinned'",[name])?;
        tx.commit()?;
        Ok(())
    }

    pub fn scoped_subject_rules(&self) -> Result<BTreeMap<String,BTreeMap<String,Vec<String>>>> {
        let db=self.db()?;
        let mut stmt=db.prepare("SELECT category,address,words FROM scoped_subject_rules")?;
        let mut rules=BTreeMap::<String,BTreeMap<String,Vec<String>>>::new();
        for row in stmt.query_map([],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?)))? {
            let (category,address,words)=row?;
            rules.entry(category).or_default().insert(address,serde_json::from_str(&words)?);
        }
        Ok(rules)
    }

    pub fn save_scoped_subject_rule(&self,category:&str,address:&str,words:&[String]) -> Result<()> {
        let db=self.db()?;
        if words.is_empty() {
            db.execute("DELETE FROM scoped_subject_rules WHERE category=? AND address=?",params![category,address])?;
        } else {
            db.execute("INSERT OR REPLACE INTO scoped_subject_rules VALUES (?,?,?)",params![category,address,json!(words).to_string()])?;
        }
        Ok(())
    }

    pub fn people_rules(&self, category: Option<&str>) -> Result<BTreeMap<String,BTreeMap<String,Vec<String>>>> {
        let db = self.db()?;
        let mut stmt = db.prepare("SELECT category,mailbox,sender FROM category_people WHERE ?1 IS NULL OR category=?1 ORDER BY sender")?;
        let mut rules = BTreeMap::<String,BTreeMap<String,Vec<String>>>::new();
        for row in stmt.query_map([category], |r| Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?)))? {
            let (category,mailbox,sender) = row?;
            rules.entry(category).or_default().entry(mailbox).or_default().push(sender);
        }
        Ok(rules)
    }

    pub fn save_people_rule(&self, category: &str, mailbox: &str, senders: &[String]) -> Result<()> {
        let mut db = self.db()?;
        let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        tx.execute("DELETE FROM category_people WHERE category=? AND mailbox=?",params![category,mailbox])?;
        for sender in senders {
            tx.execute("INSERT INTO category_people VALUES (?,?,?)",params![category,mailbox,sender])?;
        }
        tx.commit()?;
        Ok(())
    }

    pub fn tags(&self) -> Result<Vec<(String, String, String)>> {
        let db = self.db()?;
        let mut statement = db.prepare("SELECT address,message_id,category FROM tags")?;
        Ok(statement
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))?
            .collect::<rusqlite::Result<_>>()?)
    }

    pub fn tag(&self, item: &Value, category: &str, sender: Option<&str>) -> Result<()> {
        let mut db = self.db()?;
        let tx = db.transaction()?;
        tx.execute(
            "INSERT OR IGNORE INTO tags VALUES(?,?,?)",
            params![text(item, "address"), fingerprint(item), category],
        )?;
        if let Some(sender) = sender.filter(|name| !name.is_empty()) {
            tx.execute(
                "INSERT OR REPLACE INTO rules VALUES(?,?)",
                params![sender, category],
            )?;
        }
        tx.commit()?;
        Ok(())
    }

    pub fn dismissed(&self, item: &Value) -> Result<bool> {
        Ok(self.db()?.query_row(
            "SELECT EXISTS(SELECT 1 FROM dismissed WHERE address=? AND message_id=?)",
            params![text(item, "address"), fingerprint(item)],
            |r| r.get(0),
        )?)
    }

    pub fn dismiss(&self, item: &Value) -> Result<()> {
        self.db()?.execute(
            "INSERT OR IGNORE INTO dismissed VALUES(?,?)",
            params![text(item, "address"), fingerprint(item)],
        )?;
        Ok(())
    }

    pub fn rules(&self) -> Result<BTreeMap<String, String>> {
        let db = self.db()?;
        let mut statement = db.prepare("SELECT sender,category FROM rules")?;
        Ok(statement
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
            .collect::<rusqlite::Result<_>>()?)
    }

    pub fn delete_rule(&self, sender: &str) -> Result<()> {
        self.db()?
            .execute("DELETE FROM rules WHERE sender=?", [sender])?;
        Ok(())
    }

    pub fn save_rule(&self, sender: &str, category: &str) -> Result<()> {
        self.db()?.execute(
            "INSERT OR REPLACE INTO rules VALUES (?,?)",
            params![sender, category],
        )?;
        Ok(())
    }

    pub fn cache_size(&self) -> Result<i64> {
        Ok(self.db()?.query_row("SELECT COALESCE(SUM(LENGTH(CAST(header AS BLOB))+COALESCE(LENGTH(raw),0)),0) FROM messages WHERE uid>0",
                                [],|row| row.get(0))?)
    }

    pub fn trim(&self, limit: Option<i64>) -> Result<()> {
        if let Some(limit) = limit {
            anyhow::ensure!(
                (1..=32768).contains(&limit),
                "Укажите лимит от 1 до 32768 МБ."
            );
            self.set("cache_limit_mb", &json!(limit))?;
            self.enforce_limit(limit * 1048576)?;
        } else {
            self.db()?.execute("DELETE FROM messages WHERE uid>0", [])?;
        }
        self.db()?
            .execute_batch("PRAGMA wal_checkpoint(TRUNCATE); VACUUM;")?;
        Ok(())
    }

    fn enforce_limit(&self, limit: i64) -> Result<()> {
        let mut total = self.cache_size()?;
        if total <= limit {
            return Ok(());
        }
        let mut db = self.db()?;
        let tx = db.transaction()?;
        for (query, command) in [
            (
                "SELECT rowid,LENGTH(raw) FROM messages WHERE uid>0 AND raw IS NOT NULL ORDER BY access",
                "UPDATE messages SET raw=NULL WHERE rowid=?",
            ),
            (
                "SELECT rowid,LENGTH(CAST(header AS BLOB)) FROM messages WHERE uid>0 ORDER BY date,uid",
                "DELETE FROM messages WHERE rowid=?",
            ),
        ] {
            let mut rows = tx.prepare(query)?;
            let ordered: Vec<(i64, i64)> = rows
                .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
                .collect::<rusqlite::Result<_>>()?;
            for (row, size) in ordered {
                if total <= limit {
                    break;
                }
                tx.execute(command, [row])?;
                total -= size;
            }
            if total <= limit {
                break;
            }
        }
        tx.commit()?;
        Ok(())
    }
}

fn pack_folders(folders: &[Value]) -> String {
    let packed: Vec<_> = folders
        .iter()
        .map(|item| {
            json!([
                item["name"],
                item["label"],
                item["flags"],
                item["delimiter"]
            ])
        })
        .collect();
    json!(packed).to_string()
}
