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

fn thread_ids(item:&Value) -> Vec<String> {
    let mut ids = mail::message_ids(text(item,"message_id"));
    for pointer in std::iter::once(text(item,"thread")).chain(item["references"].as_array().into_iter()
        .flatten().filter_map(Value::as_str)) {
        ids.extend(mail::message_ids(pointer));
    }
    ids
}

// Inspect the whole chain before narrowing it to search/filter matches.
fn mark_dialogues(items:&mut [Value]) {
    let mut index=HashMap::<Pair,Vec<usize>>::new();
    for (i,item) in items.iter().enumerate() {
        for token in thread_ids(item) {
            index.entry((text(item,"address").to_owned(),token)).or_default().push(i);
        }
    }
    let mut visited=vec![false;items.len()];
    for start in 0..items.len() {
        if visited[start] {continue;}
        let address=text(&items[start],"address").to_owned();
        let mut stack=vec![start];
        let mut group=Vec::new();
        let mut distinct=HashSet::new();
        while let Some(i)=stack.pop() {
            if visited[i] {continue;}
            visited[i]=true;
            group.push(i);
            distinct.insert(fingerprint(&items[i]));
            for token in thread_ids(&items[i]) {
                if let Some(others)=index.remove(&(address.clone(),token)) {stack.extend(others);}
            }
        }
        if distinct.len()>=2 {
            for i in group {items[i]["dialogue"]=json!(start);}
        }
    }
}

pub struct Mailbox {
    pub store: Store,
    pub demo: bool,
    pub csrf: String,
    oauth: OAuth,
    cursors: Mutex<HashMap<Pair, Option<i64>>>,
    copy_lock: Mutex<()>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dialogues_count_distinct_messages_not_senders() {
        let mut items=vec![
            json!({"address":"a","message_id":"<one@test>","sender":"same"}),
            json!({"address":"a","message_id":"<two@test>","sender":"same","references":["<one@test>"]}),
            json!({"address":"b","message_id":"<one@test>"}),
            json!({"address":"a","message_id":"<single@test>","thread":"<missing@test>"}),
            json!({"address":"a","message_id":"<single@test>","folder":"Sent"}),
        ];
        mark_dialogues(&mut items);
        assert_eq!(items[0]["dialogue"],0);
        assert_eq!(items[1]["dialogue"],0);
        assert!(items[2..].iter().all(|i|i["dialogue"].is_null()));
    }

    #[test]
    fn local_copy_survives_until_sent_sync() -> Result<()> {
        let path=std::env::temp_dir().join(format!("xmail-{}.sqlite3",uuid::Uuid::new_v4()));
        let app=Mailbox::new(Store::open(&path)?,true)?;
        let address="work@example.test";
        let inbox=app.execute("messages",&json!({"address":address}))?;
        let parent=&inbox["items"][0];
        let raw=mail::outgoing(address,&json!({"recipient":"anna@example.test","subject":"Re: Тест","body":"Ответ сохранён"}),vec![])?.formatted();
        let item=json!({"address":address,"folder":"Sent","date":crate::store::now(),"sender":address,"recipient":"anna@example.test",
            "subject":"Re: Тест","message_id":"<local-copy@example.test>","thread":parent["message_id"],"unread":false});
        app.store.local_sent(item.clone(),&raw)?;
        let scope=json!({"sent":true,"address":address});
        let list=app.execute("messages",&scope)?;
        let copy=&list["items"][0];
        assert_eq!(copy["localSent"],true);
        assert!(copy["uid"].as_i64().unwrap().abs() < (1_i64<<53));
        assert!(app.conversation(&json!({"id":id(parent)}))?["items"].as_array().unwrap().iter().any(|r|r["localSent"]==true));
        app.store.trim(None)?;
        assert!(app.letter(&json!({"id":id(copy)}))?["body"].as_str().unwrap().contains("Ответ сохранён"));
        let mut confirmed=item;
        confirmed["version"]=json!(12);
        confirmed["uid"]=json!(42);
        app.store.remember(address,"Sent",12,&[confirmed])?;
        let synced=app.execute("messages",&scope)?;
        assert_eq!(synced["items"].as_array().unwrap().len(),1);
        assert_eq!(synced["items"][0]["uid"],42);
        std::fs::remove_file(path)?;
        Ok(())
    }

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
            let dialogues=app.execute("messages",&json!({"dialogues":true}))?;
            assert_eq!(dialogues["items"].as_array().unwrap().len(),2);
            assert_eq!(dialogues["items"][0]["dialogue"],dialogues["items"][1]["dialogue"]);
            assert_eq!(app.execute("messages",&json!({"spam":true}))?["items"].as_array().unwrap().len(),2);
            assert_eq!(app.execute("messages",&json!({"spam":true,"address":"personal@example.test"}))?["items"][0]["folder"],"Junk");
            assert_eq!(app.execute("search",&json!({"spam":true,"query":"опросе"}))?["items"].as_array().unwrap().len(),1);
            assert_eq!(app.execute("search",&json!({"spam":true,"query":"макета"}))?["items"],json!([]));
            let folders=[json!({"name":"[Gmail]/Спам"}),json!({"name":"Filtrés","flags":["\\Junk"]})];
            assert_eq!(mail::spam_folder(&folders),Some(&folders[1]));
            assert_eq!(mail::spam_folder(&folders[..1]),Some(&folders[0]));
            assert_eq!(app.execute("messages",&json!({"sent":true}))?["items"].as_array().unwrap().len(),2);
            assert_eq!(app.execute("messages",&json!({"sent":true,"address":"personal@example.test"}))?["items"].as_array().unwrap().len(),1);
            app.execute("category",&json!({"name":"Люди","people":["Анна <ANNA@example.test>","lera@example.test"]}))?;
            let people = app.execute("messages",&json!({"category":"Люди"}))?;
            assert_eq!(people["items"].as_array().unwrap().len(),2);
            assert!(app.execute("letter",&json!({"id":id(&people["items"][0])}))?["tags"].as_array().unwrap().contains(&json!("Люди")));
            app.execute("category",&json!({"name":"Люди","people":[]}))?;
            app.execute("category",&json!({"name":"Люди","address":"work@example.test","people":["anna@example.test","lera@example.test"]}))?;
            assert_eq!(app.execute("messages",&json!({"category":"Люди"}))?["items"].as_array().unwrap().len(),1);
            let backup=app.execute("export",&json!({}))?;
            app.execute("delete-category",&json!({"name":"Люди"}))?;
            assert_eq!(app.execute("messages",&json!({"category":"Люди"}))?["items"],json!([]));
            app.execute("import",&backup)?;
            assert_eq!(app.execute("messages",&json!({"category":"Люди"}))?["items"].as_array().unwrap().len(),1);
            app.execute("rename-account",&json!({"address":"work@example.test","label":"Студия"}))?;
            assert!(app.state()?["accounts"].as_array().unwrap().iter().any(|a|a["address"]=="work@example.test" && a["label"]=="Студия"));
            app.execute("category",&json!({"name":"Ревью","address":"work@example.test","words":["макет"]}))?;
            let scoped=app.execute("messages",&json!({"category":"Ревью"}))?;
            let scoped = scoped["items"].as_array().unwrap();
            assert_eq!(scoped.len(),2);
            assert!(scoped.iter().all(|item| item["address"]=="work@example.test"));
            app.execute("pin",&json!({"entry":["category","Ревью"]}))?;
            assert_eq!(app.execute("delete-category",&json!({"name":"Ревью"}))?["pinned"],json!([]));
            assert_eq!(app.execute("messages",&json!({"category":"Ревью"}))?["items"],json!([]));
            let phrase = text(&rows[0],"subject").to_uppercase();
            app.execute("category",&json!({"name":"По теме","words":[phrase,"клиника"]}))?;
            let matching = app.execute("messages",&json!({"category":"По теме"}))?;
            assert!(matching["items"].as_array().unwrap().iter().any(|message| id(message)==id(&rows[0])));
            assert!(app.execute("letter",&json!({"id":id(&rows[0])}))?["tags"].as_array().unwrap().contains(&json!("По теме")));
            app.execute("category",&json!({"name":"По теме","words":[]}))?;
            assert_eq!(app.execute("messages",&json!({"category":"По теме"}))?["items"],json!([]));
            let key = id(&rows[0]);
            let letter = app.execute("letter", &json!({"id":key}))?;
            assert!(text(&letter, "body").contains("пятничный показ"));
            let (filename, bytes) = app.file(&key, 0)?;
            assert_eq!(filename, "Правки после ревью.txt");
            assert!(String::from_utf8(bytes)?.contains("подпись ящика"));
            let search = app.execute("search", &json!({"query":"договор"}))?;
            assert_eq!(search["items"].as_array().unwrap().len(), 1);
            app.execute("queue",&json!({"id":key,"flagged":true}))?;
            let moved=app.execute("move",&json!({"id":key,"destination":"Archive"}))?;
            app.execute("move",&json!({"id":moved["movedId"],"destination":"INBOX"}))?;
            let restored=app.execute("messages",&json!({"queue":true,"address":"work@example.test"}))?;
            let key=id(&restored["items"][0]);
            let form = json!({"subject":"Черновик","body":"Сохранён","address":"work@example.test","recipient":"anna@example.test","reply_account":"work@example.test","reply_ref":letter["replyRef"],"reply_to":rows[0]["message_id"]});
            let draft = app.execute("draft", &json!({"draft":form}))?;
            assert_eq!(
                app.execute("drafts", &json!({}))?["drafts"][0][0],
                draft["key"]
            );
            app.execute("demo-connection",&json!({"address":"work@example.test","offline":true}))?;
            assert!(app.execute("send",&json!({"draft":form,"key":draft["key"]})).is_err());
            app.execute("demo-connection",&json!({"address":"work@example.test","offline":false}))?;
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
            let chain = app.execute("conversation",&json!({"id":key}))?;
            let chain = chain["items"].as_array().unwrap();
            assert_eq!(chain.len(),3);
            assert_eq!(chain[0]["folder"],"Sent");
            let reply = chain.iter().find(|item|item["subject"]=="Черновик").unwrap();
            assert_eq!(app.execute("letter",&json!({"id":id(reply)}))?["replyTo"],"anna@example.test");
            assert_eq!(app.execute("conversation",&json!({"id":id(reply)}))?["items"].as_array().unwrap().len(),3);
            app.execute("tag", &json!({"id":key,"category":"Учёба","always":true}))?;
            assert_eq!(app.execute("messages",&json!({"queue":true,"address":"work@example.test"}))?["items"],json!([]));
            assert_eq!(
                app.execute("messages", &json!({"category":"Учёба"}))?["items"]
                    .as_array()
                    .unwrap()
                    .len(),
                1
            );
            for (provider, suffix) in [("Gmail", "gmail.com"), ("Яндекс.Почта", "yandex.ru")]
            {
                let first = format!("first@{suffix}");
                let second = format!("second@{suffix}");
                app.store.account(&first, provider, &[], "oauth")?;
                app.store.account(&second, provider, &[], "oauth")?;
                assert_eq!(app.store.accounts()?[&first], provider);
                assert_eq!(app.store.accounts()?[&second], provider);
                app.execute("disconnect", &json!({"address":first}))?;
                assert!(!app.store.accounts()?.contains_key(&first));
                assert_eq!(app.store.accounts()?[&second], provider);
            }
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
            copy_lock: Mutex::new(()),
        })
    }

    pub fn state(&self) -> Result<Value> {
        let mut accounts = Vec::new();
        for (address, provider) in self.store.accounts()? {
            accounts.push(json!({"address":address,"provider":provider,"label":self.store.setting(&format!("label:{address}"),json!(""))?,"unread":self.store.unread_inbox(&address)?,"folders":self.store.folders(&address)?,"sync":self.store.setting(&format!("sync:{address}"),json!({}))?}));
        }
        Ok(
            json!({"accounts":accounts,"providers":PROVIDERS,"categories":self.store.categories()?,
            "pinned":self.store.setting("pinned",json!([]))?,"csrf":self.csrf,"demo":self.demo,
            "rules":self.store.rules()?,"subjectRules":self.subject_rules()?,"scopedSubjectRules":self.store.scoped_subject_rules()?,"peopleRules":self.store.people_rules(None)?,"cacheSize":self.store.cache_size()?,
            "cacheLimit":self.store.setting("cache_limit_mb",json!(256))?,"yandexOAuth":self.oauth.available(),"googleOAuth":self.oauth.google_available()}),
        )
    }

    fn client(&self, address: &str) -> Result<MailClient> {
        let accounts = self.store.accounts()?;
        let name = accounts.get(address).context("Ящик не подключён.")?;
        let auth = self.store.setting(&format!("auth:{address}"), json!("password"))?;
        if name == mail::CUSTOM {
            MailClient::custom(address, credentials::get(SERVICE, address)?, &auth)
        } else if auth == "oauth" {
            MailClient::new(name, address, self.oauth.access(address)?, true)
        } else {
            MailClient::new(name, address, credentials::get(SERVICE, address)?, false)
        }
    }

    fn connect(&self, params: &Value) -> Result<Value> {
        let address = text(params, "address").trim().to_lowercase();
        let offered = text(params, "provider");
        let name = if offered.is_empty() {
            mail::provider(&address).unwrap_or_default()
        } else {
            offered
        };
        let label = text(params,"label").trim();
        ensure!(label.chars().count()<=48,"Название должно быть короче 49 символов.");
        ensure!(!self.store.accounts()?.contains_key(&address) || (!self.demo && params["reconnect"]==true),"Этот ящик уже подключён.");
        if self.demo {
            ensure!(address.split_once('@').is_some_and(|(local,domain)|!local.is_empty() && domain=="example.test"),"Для демо используйте адрес на example.test.");
            ensure!(PROVIDERS.contains(&name),"Выберите сервис.");
            self.store.account(&address,name,&mail::demo_folders(),"password")?;
            self.store.set(&format!("label:{address}"),&json!(label))?;
            self.store.set(&format!("sync:{address}"),&json!({"lastSuccess":crate::store::now()}))?;
            return self.state();
        }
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
        let config = if name == mail::CUSTOM { params["servers"].clone() } else { json!("password") };
        let client = if name == mail::CUSTOM {
            MailClient::custom(&address, secret.clone(), &config)?
        } else { MailClient::new(name, &address, secret.clone(), false)? };
        let folders = client.verify()?;
        credentials::set(SERVICE, &address, &secret)?;
        self.store.account_config(&address, name, &folders, &config)?;
        if !label.is_empty() { self.store.set(&format!("label:{address}"),&json!(label))?; }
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
            if scope["spam"]==true {
                if let Some(spam) = mail::spam_folder(&folders) {
                    pairs.push((address.clone(),text(spam,"name").to_owned()));
                }
            } else if scope["sent"]==true || scope["dialogues"]==true {
                if scope["dialogues"]==true { pairs.push((address.clone(),"INBOX".into())); }
                if let Some(sent) = folders.iter().find(|folder|folder["flags"].as_array().is_some_and(|flags|flags.iter().any(|flag|flag=="\\sent")))
                    .or_else(||folders.iter().find(|folder|mail::is_sent_folder(folder))) {
                    pairs.push((address.clone(),text(sent,"name").to_owned()));
                }
            } else if !folder.is_empty() {
                if folders
                    .iter()
                    .any(|candidate| text(candidate, "name") == folder)
                {
                    pairs.push((address.clone(), folder.into()));
                }
            } else if scope["queue"]==true || search || !text(scope, "category").is_empty() {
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
        let mut pairs = self.pairs(scope, !query.is_empty())?;
        if scope["sent"]==true || scope["dialogues"]==true {
            for address in self.store.accounts()?.keys().filter(|a|text(scope,"address").is_empty() || *a==text(scope,"address")) {
                pairs.push((address.clone(),String::new()));
            }
        }
        let words = if category.is_empty() { Vec::new() } else { self.subject_words(category)? };
        let scoped = if category.is_empty() { None } else { self.store.scoped_subject_rules()?.remove(category) };
        let people = if category.is_empty() { None } else { self.store.people_rules(Some(category))?.remove(category) };
        let tagged: HashSet<_> = self
            .store
            .tags()?
            .into_iter()
            .filter(|(_, _, group)| group == category)
            .map(|(address, message, _)| (address, message))
            .collect();
        let mut result = Vec::new();
        let mut seen = HashSet::new();
        let queue = self.store.queued()?;
        let mut items=self.store.messages(&pairs)?;
        if scope["dialogues"]==true {
            mark_dialogues(&mut items);
            items.retain(|item|item["dialogue"].is_number());
        }
        for mut item in items {
            let key = (text(&item, "address").to_owned(), fingerprint(&item));
            let flagged = queue.contains(&key);
            if scope["queue"]==true && !flagged { continue; }
            item["queued"] = json!(flagged);
            if (!category.is_empty() && !tagged.contains(&key) && !Self::matches_subject(&item,&words)
                && !scoped.as_ref().and_then(|rules|rules.get(&key.0)).is_some_and(|words|Self::matches_subject(&item,words))
                && !people.as_ref().is_some_and(|rules|Self::matches_person(&item,rules))) || seen.contains(&key) {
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
                .any(|pair| !pair.1.is_empty() && cursors.get(pair).is_none_or(Option::is_some));
        Ok(json!({"items":result,"more":more}))
    }

    fn sync(&self, scope: &Value) -> Result<Value> {
        let mut errors = Vec::new();
        let mut checked = HashSet::new();
        let mut new_counts = BTreeMap::new();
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
                checked.insert(address.clone());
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
                        if folder.eq_ignore_ascii_case("INBOX") && !older {
                            let name = format!("inbox-high:{address}");
                            let last = self.store.setting(&name,json!(null))?;
                            if let Some(high) = items.iter().filter_map(|m|m["uid"].as_i64()).max() {
                                let previous = last[1].as_i64().unwrap_or(high);
                                if last[0] == version {
                                    new_counts.insert(address.clone(),items.iter().filter(|m|m["uid"].as_i64().unwrap_or(0)>previous && m["unread"]==true).count());
                                }
                                self.store.set(&name,&json!([version,if last[0]==version {high.max(previous)} else {high}]))?;
                            }
                        }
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
        for address in checked {
            let name = format!("sync:{address}");
            let mut sync = self.store.setting(&name,json!({}))?;
            sync["error"] = json!(errors.iter().find_map(|e|e.strip_prefix(&format!("{address}: "))));
            if sync["error"].is_null() { sync["lastSuccess"] = json!(crate::store::now()); }
            self.store.set(&name,&sync)?;
        }
        let mut result = self.messages(scope, &HashSet::new())?;
        result["newCounts"] = json!(new_counts);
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

    fn raw(&self, item: &Value) -> Result<(Vec<u8>,bool)> {
        let key = id(item);
        if let Some(raw) = self.store.raw(&key)? {
            if self.demo || item["localSent"]==true || raw.starts_with(b"X-Multipost-Preview: 2\r\n") {
                return Ok((raw,true));
            }
        }
        ensure!(!self.demo, "Демонстрационная копия письма была очищена.");
        let raw = self.client(text(item, "address"))?.raw(item)?;
        self.store.save_raw(&key, &raw)?;
        Ok((raw,false))
    }

    fn letter(&self, params: &Value) -> Result<Value> {
        let item = self.store.message(&params["id"])?;
        let (raw,cached) = self.raw(&item)?;
        let parsed = mailparse::parse_mail(&raw)?;
        let from = mail::sender(text(&item,"sender"));
        let reply = if from == text(&item,"address") {
            text(&item,"recipient").to_owned()
        } else {mail::sender(
            &parsed
                .headers
                .get_first_value("Reply-To")
                .unwrap_or_else(|| text(&item, "sender").into()),
        )};
        let references = mail::thread_references(&parsed.headers);
        let signature = fingerprint(&item);
        let mut tags: Vec<_> = self
            .store
            .tags()?
            .into_iter()
            .filter(|(address, key, _)| address == text(&item, "address") && key == &signature)
            .map(|(_, _, tag)| tag)
            .collect();
        let subject = text(&item, "subject").to_lowercase();
        for (category,words) in self.subject_rules()? {
            if Self::matches_subject(&item,&words) && !tags.contains(&category) { tags.push(category); }
        }
        for (category,rules) in self.store.scoped_subject_rules()? {
            if rules.get(text(&item,"address")).is_some_and(|words|Self::matches_subject(&item,words)) && !tags.contains(&category) {
                tags.push(category);
            }
        }
        for (category,rules) in self.store.people_rules(None)? {
            if Self::matches_person(&item,&rules) && !tags.contains(&category) {tags.push(category);}
        }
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
        let attachments: Vec<_> = mail::parts(&parsed).iter().map(|(name, part)| json!({"name":name,"mime":part.ctype.mimetype,"cid":part.headers.get_first_value("Content-ID").unwrap_or_default().trim_matches(['<','>'])})).collect();
        let files: Vec<_> = mail::parts(&parsed)
            .into_iter()
            .map(|(name, _)| name)
            .collect();
        Ok(
            json!({"replyRef":fingerprint(&item),"references":references,"queued":self.store.queued()?.contains(&(text(&item,"address").into(),fingerprint(&item))),"cached":cached,"body":mail::plain(&raw)?,"html":mail::html(&parsed)?,"attachments":attachments,"files":files,"replyTo":reply,"tags":tags,"suggestion":suggestion}),
        )
    }

    fn conversation(&self, params: &Value) -> Result<Value> {
        let selected = self.store.message(&params["id"])?;
        let address = text(&selected,"address");
        let mut errors = Vec::new();
        if !self.demo && params["refresh"]==true {
            match self.client(address) {
                Ok(client) => {
                    for folder in self.store.folders(address)?.into_iter().filter(|folder|
                        text(folder,"name").eq_ignore_ascii_case("INBOX") || mail::is_sent_folder(folder)
                    ) {
                        let name=text(&folder,"name");
                        match client.page(name,None) {
                            Ok((version,items))=>self.remember(address,name,version,&items)?,
                            Err(error)=>errors.push(format!("{}: {error}",text(&folder,"label"))),
                        }
                    }
                }
                Err(error)=>errors.push(error.to_string()),
            }
        }
        let entries = self.store.account_messages(address)?;
        let ids = thread_ids;
        let mut by_id = HashMap::<String,Vec<usize>>::new();
        for (index,item) in entries.iter().enumerate() {
            for id in ids(item) { by_id.entry(id).or_default().push(index); }
        }
        let mut candidates=ids(&selected);
        if let Some(raw)=self.store.raw(&id(&selected))? {
            if let Ok((headers,_))=mailparse::parse_headers(&raw) {
                candidates.extend(mail::thread_references(&headers));
            }
        }
        let mut linked=HashSet::new();
        while let Some(candidate)=candidates.pop() {
            if let Some(indices)=by_id.remove(&candidate) {
                for index in indices {
                    if linked.insert(index) { candidates.extend(ids(&entries[index])); }
                }
            }
        }
        let mut seen=HashSet::from([fingerprint(&selected)]);
        let mut messages=vec![selected];
        for index in 0..entries.len() {
            if linked.contains(&index) && seen.insert(fingerprint(&entries[index])) {
                messages.push(entries[index].clone());
            }
        }
        messages.sort_by_key(|item|(item["date"].as_i64().unwrap_or_default(),item["uid"].as_i64().unwrap_or_default()));
        Ok(json!({"items":messages,"errors":errors}))
    }

    pub fn file(&self, key: &Value, index: usize) -> Result<(String, Vec<u8>)> {
        let item = self.store.message(key)?;
        let (raw,_) = self.raw(&item)?;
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
        if self.demo {
            ensure!(self.store.setting(&format!("sync:{address}"),json!({}))?["error"].is_null(),"Ящик отключён в демо. Восстановите соединение в состоянии ящиков. Черновик сохранён.");
        }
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
            let attachment=!files.is_empty();
            let raw=mail::outgoing(address, draft, files)?.formatted();
            let (headers,_)=mailparse::parse_headers(&raw)?;
            let references=mail::thread_references(&headers);
            self.store.demo_sent(json!({"address":address,"folder":"Sent","version":1,"date":crate::store::now(),
                "sender":address,"recipient":text(draft,"recipient"),"subject":text(draft,"subject"),
                "message_id":headers.get_first_value("Message-ID"),"thread":references.first(),"references":references,"unread":false,"attachment":attachment}),&raw)?;
            "Демо: письмо сохранено в «Отправленных».".to_string()
        } else {
            let client = self.client(address)?;
            let attachment=!files.is_empty();
            let outgoing=mail::outgoing(address,draft,files)?;
            let raw=outgoing.formatted();
            let (headers,_)=mailparse::parse_headers(&raw)?;
            let references=mail::thread_references(&headers);
            let folder=self.pairs(&json!({"address":address,"sent":true}),false)?.into_iter().next().map(|p|p.1).unwrap_or_default();
            let message_id=headers.get_first_value("Message-ID").context("Отсутствует идентификатор письма.")?;
            let item=json!({"address":address,"folder":folder,"date":crate::store::now(),
                "sender":address,"recipient":text(draft,"recipient"),"subject":text(draft,"subject"),
                "message_id":message_id,"thread":references.first(),"references":references,"unread":false,"attachment":attachment});
            if let Some(token) = draft["send_token"].as_str() { self.store.reserve_send(uuid::Uuid::parse_str(token)?)?; }
            client.deliver(&outgoing).context("Доставка не подтверждена. Перед повтором проверьте папку «Отправленные»")?;
            let _guard=self.copy_lock.lock().unwrap_or_else(|e|e.into_inner());
            let local=self.store.local_sent(item,&raw);
            let remote=client.save_sent_copy(&folder,&raw,&message_id,false);
            if local.is_err() && remote.is_err() {
                return Ok(json!({"message":"Письмо отправлено. Копии сохранить не удалось. Черновик оставлен для восстановления. Не отправляйте его повторно."}));
            }
            match remote {
                Ok(())=>"Письмо отправлено.".to_owned(),
                Err(error)=>format!("Письмо отправлено. Копия сохранена локально в «Отправленных». {error}"),
            }
        };
        if let Some(key) = params["key"].as_i64() {
            self.store.remove_draft(key)?;
        }
        if !text(draft,"reply_ref").is_empty() {
            self.store.set_queued(text(draft,"reply_account"),text(draft,"reply_ref"),false)?;
        }
        Ok(json!({"message":message}))
    }

    fn retry_sent_copy(&self, params:&Value) -> Result<Value> {
        let _guard=self.copy_lock.lock().map_err(|_|anyhow!("Сохранение недоступно."))?;
        let item=self.store.message(&params["id"])?;
        ensure!(item["localSent"]==true && !self.demo,"Локальная копия не найдена.");
        let address=text(&item,"address");
        let raw=self.store.raw(&id(&item))?.context("Нет локальной копии письма.")?;
        let client=self.client(address)?;
        let folder=self.pairs(&json!({"address":address,"sent":true}),false)?
            .into_iter().next().context("Обновите список папок ящика.")?.1;
        client.save_sent_copy(&folder,&raw,text(&item,"message_id"),true)?;
        if let Ok((version,items))=client.page(&folder,None) {
            self.remember(address,&folder,version,&items)?;
            if items.iter().any(|entry|entry["message_id"]==item["message_id"]) {
                self.store.forget(&id(&item))?;
            }
        }
        Ok(json!({"message":"Копия сохранена на сервере. Письмо повторно не отправлялось."}))
    }

    fn edit_letter(&self, action: &str, params: &Value) -> Result<Option<Value>> {
        let item = self.store.message(&params["id"])?;
        ensure!(item["localSent"]!=true || !matches!(action,"seen"|"move"),"Сначала синхронизируйте копию в «Отправленных».");
        let address = text(&item, "address");
        match action {
            "queue" => self.store.set_queued(address,&fingerprint(&item),params["flagged"]==true)?,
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
                    return Ok(Some(self.store.move_demo(&item, target)?));
                } else {
                    self.client(address)?.move_to(&item, target)?;
                    self.store.forget(&id(&item))?;
                }
            }
            _ => bail!("Действие не найдено."),
        }
        Ok(None)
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

    fn subject_words(&self, category: &str) -> Result<Vec<String>> {
        Ok(serde_json::from_value(self.store.setting(&format!("subject:{category}"),json!([]))?)?)
    }

    fn subject_rules(&self) -> Result<BTreeMap<String,Vec<String>>> {
        let mut rules = BTreeMap::new();
        for category in self.store.categories()? {
            let words = self.subject_words(&category)?;
            if !words.is_empty() { rules.insert(category,words); }
        }
        Ok(rules)
    }

    fn matches_subject(item: &Value, words: &[String]) -> bool {
        if words.is_empty() { return false; }
        let subject = text(item,"subject").to_lowercase().replace('ё',"е");
        words.iter().any(|word| subject.contains(word))
    }

    fn matches_person(item: &Value, rules: &BTreeMap<String,Vec<String>>) -> bool {
        let sender = mail::sender(text(item,"sender"));
        rules.get("").into_iter().chain(rules.get(text(item,"address"))).any(|addresses| addresses.contains(&sender))
    }

    fn normalized_people(value: &Value) -> Result<Vec<String>> {
        let people: Vec<String> = serde_json::from_value(value.clone()).context("Укажите адреса отправителей.")?;
        let mut result = Vec::new();
        for person in people {
            let address = mail::sender(person.trim());
            ensure!(address.split_once('@').is_some_and(|(local,domain)|!local.is_empty() && !domain.is_empty() && !domain.contains('@')),
                "Укажите полный адрес отправителя: {person}");
            if !result.contains(&address) { result.push(address); }
        }
        Ok(result)
    }

    fn normalized_words(value: &Value) -> Result<Vec<String>> {
        let words: Vec<String> = serde_json::from_value(value.clone()).context("Введите список слов для темы письма.")?;
        let mut result = Vec::new();
        for word in words {
            let term = word.trim().to_lowercase().replace('ё',"е");
            if !term.is_empty() && !result.contains(&term) { result.push(term); }
        }
        Ok(result)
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
        let mut subject_rules = BTreeMap::new();
        if let Some(value) = params.get("subjectRules") {
            for (category,words) in value.as_object().context("Неверные правила по теме.")? {
                ensure!(labels.contains(&category.as_str()),"Неизвестная категория в правиле.");
                subject_rules.insert(category,Self::normalized_words(words)?);
            }
        }
        let mut scoped_rules=Vec::new();
        if let Some(value)=params.get("scopedSubjectRules") {
            let accounts=self.store.accounts()?;
            for (category,entries) in value.as_object().context("Неверные фильтры по ящикам.")? {
                ensure!(labels.contains(&category.as_str()),"Неизвестная категория в фильтре.");
                for (address,words) in entries.as_object().context("Неверные фильтры по ящикам.")? {
                    ensure!(accounts.contains_key(address),"Сначала подключите {address} для импорта его фильтров.");
                    scoped_rules.push((category,address,Self::normalized_words(words)?));
                }
            }
        }
        let mut people_rules = Vec::new();
        if let Some(value) = params.get("peopleRules") {
            let accounts = self.store.accounts()?;
            for (category,entries) in value.as_object().context("Неверные фильтры по людям.")? {
                ensure!(labels.contains(&category.as_str()),"Неизвестная категория в фильтре.");
                for (mailbox,people) in entries.as_object().context("Неверные фильтры по людям.")? {
                    ensure!(mailbox.is_empty() || accounts.contains_key(mailbox),"Сначала подключите {mailbox} для импорта его фильтров.");
                    people_rules.push((category,mailbox,Self::normalized_people(people)?));
                }
            }
        }
        for label in labels {
            self.store.add_category(label)?;
        }
        for (category,words) in subject_rules { self.store.set(&format!("subject:{category}"),&json!(words))?; }
        for (category,address,words) in scoped_rules { self.store.save_scoped_subject_rule(category,address,&words)?; }
        for (category,mailbox,people) in people_rules { self.store.save_people_rule(category,mailbox,&people)?; }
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
            "conversation" => return self.conversation(params),
            "retry-sent-copy" => return self.retry_sent_copy(params),
            "connect" => return self.connect(params),
            "demo-reset" if self.demo => self.store.reset_demo()?,
            "demo-connection" if self.demo => {
                let address = text(params,"address");
                ensure!(self.store.accounts()?.contains_key(address),"Ящик не найден.");
                let error = if params["offline"]==true {Some("Соединение прервано в демо.")} else {None};
                let name=format!("sync:{address}");
                let mut sync=self.store.setting(&name,json!({}))?;
                if error.is_none() {sync["lastSuccess"]=json!(crate::store::now());}
                sync["error"]=json!(error);
                self.store.set(&name,&sync)?;
            }
            "disconnect" => {
                let address = text(params, "address");
                if self.store.accounts()?.contains_key(address) {
                    if !self.demo {
                        credentials::remove(SERVICE, address)?;
                        credentials::remove(crate::oauth::SERVICE, address)?;
                    }
                    self.store.remove_account(address)?;
                }
                return self.state();
            }
            "oauth-start" => {
                ensure!(
                    !self.demo,
                    "Откройте обычный режим для подключения своего ящика."
                );
                return self.oauth.start(
                    self.store.clone(),
                    text(params, "address"),
                    text(params, "provider"),
                );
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
            "backup" => return Ok(json!({"path":self.store.backup()?})),
            "send" => return self.send(params),
            "category" => {
                let name = text(params,"name").trim();
                let address=text(params,"address");
                ensure!(address.is_empty() || self.store.accounts()?.contains_key(address),"Ящик не найден.");
                let words = params.get("words").map(Self::normalized_words).transpose()?;
                let people = params.get("people").map(Self::normalized_people).transpose()?;
                self.store.add_category(name)?;
                if let Some(words) = words {
                    if address.is_empty() {self.store.set(&format!("subject:{name}"),&json!(words))?;}
                    else {self.store.save_scoped_subject_rule(name,address,&words)?;}
                }
                if let Some(people) = people { self.store.save_people_rule(name,address,&people)?; }
            }
            "delete-category" => self.store.delete_category(text(params,"name"))?,
            "rename-account" => {
                let address=text(params,"address");
                let label=text(params,"label").trim();
                ensure!(self.store.accounts()?.contains_key(address),"Ящик не найден.");
                ensure!(label.chars().count()<=48,"Название должно быть короче 49 символов.");
                self.store.set(&format!("label:{address}"),&json!(label))?;
            }
            "pin" => self.toggle_pin(&params["entry"])?,
            "tag" | "dismiss" | "seen" | "move" | "queue" => {
                let moved = self.edit_letter(action, params)?;
                let mut state = self.state()?;
                state["movedId"] = json!(moved);
                return Ok(state);
            }
            "cache" => self.store.trim(params["limit"].as_i64())?,
            "export" => {
                return Ok(json!({"version":1,"categories":self.store.categories()?,
                "rules":self.store.rules()?,"subjectRules":self.subject_rules()?,"scopedSubjectRules":self.store.scoped_subject_rules()?,"peopleRules":self.store.people_rules(None)?,"pinned":self.store.setting("pinned",json!([]))?}));
            }
            "import" => self.import(params)?,
            "delete-rule" => self.store.delete_rule(text(params, "sender"))?,
            _ => bail!("Действие не найдено."),
        }
        self.state()
    }
}
