import { SenderAvatar } from "./avatars.jsx";
import { MailBody } from "./mail-body.jsx";
import React, { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { icons } from "./workspace.js";

const roots = new WeakMap();

function render(host, component) {
  let root = roots.get(host);
  if (!root) {
    host.replaceChildren();
    root = createRoot(host);
    roots.set(host, root);
  }
  flushSync(() => root.render(component));
}

function Icon({ name, className }) {
  return <span data-icon={name} className={className}><svg viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
    dangerouslySetInnerHTML={{ __html: icons[name] || "" }} /></span>;
}

function TreeLine({ name, icon, selected, open, pin, hooks }) {
  return <button type="button" className={"tree-line" + (selected ? " selected" : "")} title={name}
    onClick={open} onContextMenu={pin ? event => {
      event.preventDefault();
      hooks.showPinMenu(pin);
    } : undefined}><Icon name={icon} /><span>{name}</span></button>;
}

function Section({ title, children,action }) {
  return <div className="tree-section"><div className="section-title">{title}{action}</div>{children}</div>;
}

function TreeAction({ icon, label, name, onClick }) {
  return <button type="button" className="tree-action" title={label} aria-label={label + " «" + name + "»"} onClick={onClick}>
    <Icon name={icon}/>
  </button>;
}

function providerCode(account) {
  const domain = account.address.split("@").pop().split(".")[0].toLowerCase();
  return ({"Яндекс.Почта":"YDX",Gmail:"GM","Mail.ru":"MR"})[account.provider]
    || ({outlook:"OUT",hotmail:"HOT",icloud:"IC",yahoo:"YH"})[domain]
    || domain.slice(0,3).toUpperCase() || "IM";
}

function Branch({ name, symbol, nodeKey, className, initiallyOpen, children, hooks, account }) {
  const ref = useRef(null);
  const animation = useRef(null);
  const finishTimer = useRef(null);
  const targetOpen = useRef(hooks.expanded[nodeKey] ?? initiallyOpen);
  useEffect(() => () => { animation.current?.cancel(); clearTimeout(finishTimer.current); },[]);
  function toggle(event) {
    event.preventDefault();
    const details = ref.current;
    const start = details.getBoundingClientRect().height;
    targetOpen.current = !targetOpen.current;
    const opening = targetOpen.current;
    animation.current?.cancel();
    clearTimeout(finishTimer.current);
    details.open = true;
    const summary = details.querySelector("summary");
    const content = details.querySelector(".tree-children");
    const end = opening ? summary.offsetHeight + content.scrollHeight : summary.offsetHeight;
    details.dataset.expanded = String(opening);
    hooks.expanded[nodeKey] = opening;
    hooks.persist("expanded",hooks.expanded);
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      details.open = opening;
      return;
    }
    details.style.overflow = "hidden";
    animation.current = details.animate([{height:start+"px"},{height:end+"px"}],{
      duration:260,easing:"cubic-bezier(.2,.8,.2,1)"
    });
    const finish = () => {
      clearTimeout(finishTimer.current);
      details.open = opening;
      details.style.overflow = "";
      animation.current?.cancel();
      animation.current = null;
    };
    animation.current.onfinish = finish;
    finishTimer.current = setTimeout(finish,300);
  }
  return <details ref={ref} className={className} open={hooks.expanded[nodeKey] ?? initiallyOpen}
    data-expanded={hooks.expanded[nodeKey] ?? initiallyOpen}>
    <summary className="tree-line" title={account ? account.provider+" — "+account.address : name} onClick={toggle} onContextMenu={account ? event=>{
      event.preventDefault();
      hooks.accountMenu(account);
    } : undefined}>
      <Icon name="chevron" className="caret" />
      {account ? <small className="provider-code" aria-label={account.provider}>[{providerCode(account)}]</small> : <Icon name={symbol}/>}
      <span>{name}</span>
      {account && <small className="account-count" title={account.sync?.error || ("Непрочитанных среди загруженных: "+account.unread)}>{account.sync?.error ? "⚠" : account.unread || ""}</small>}
    </summary>
    <div className="tree-children">{children}</div>
  </details>;
}

function folderNodes(account) {
  const root = new Map();
  for (const folder of account.folders) {
    const keys = folder.delimiter ? folder.name.split(folder.delimiter) : [folder.name];
    const names = folder.delimiter ? folder.label.split(folder.delimiter) : [folder.label];
    let branch = root;
    keys.forEach((part, depth) => {
      if (!branch.has(part)) branch.set(part, { name: names[depth] || part, children: new Map() });
      const entry = branch.get(part);
      if (depth === keys.length - 1) entry.folder = folder;
      branch = entry.children;
    });
  }
  return root;
}

function FolderRows({ nodes, account, prefix = [], hooks }) {
  return [...nodes.entries()].map(([part, entry]) => {
    const { folder, children } = entry;
    const path = [...prefix, part];
    const identifier = account.address + ":" + JSON.stringify(path);
    const name = folder?.name === "INBOX" ? "Входящие" : entry.name;
    const scope = hooks.app.scope;
    const props = folder && {
      icon: hooks.folderGlyph(folder), selected: scope.address === account.address && scope.folder === folder.name,
      pin: ["folder", [account.address, folder.name]], hooks,
      open: () => hooks.changeScope({ name, address: account.address, folder: folder.name }),
    };
    if (!prefix.length && /^\[(gmail|google mail)\]$/i.test(part) && children.size) {
      return <FolderRows key={identifier} nodes={children} account={account} prefix={path} hooks={hooks}/>;
    }
    if (children.size) {
      return <Branch key={identifier} name={name} symbol={props?.icon || "folder"} nodeKey={identifier}
        className="folder-group" initiallyOpen={false} hooks={hooks}>
        {props && <TreeLine name="Открыть папку" {...props} />}
        <FolderRows nodes={children} account={account} prefix={path} hooks={hooks} />
      </Branch>;
    }
    return props && <TreeLine key={identifier} name={name} {...props} />;
  });
}

function Sidebar(hooks) {
  const { app, changeScope } = hooks;
  const scope = app.scope;
  const accounts = app.data.accounts;
  const pinnedFolders = app.data.pinned.flatMap(([kind,value])=>{
    if(kind!=="folder") return [];
    const [address,name]=value;
    const folder=accounts.find(a=>a.address===address)?.folders.find(f=>f.name===name);
    return folder ? [{address,folder}] : [];
  });
  const pinnedCategories = new Set(app.data.pinned.filter(([kind])=>kind==="category").map(([,value])=>value));
  const showingMail=app.active==="inbox" && !scope.dialogues;
  const categories=[...app.data.categories].sort((a,b)=>Number(pinnedCategories.has(b))-Number(pinnedCategories.has(a)));
  return <>
    <Section title="Почта">
      <TreeLine name="Входящие" icon="inbox" selected={showingMail && (!scope.folder || scope.folder==="INBOX") && !scope.sent && !scope.spam && !scope.queue && !scope.category && !scope.drafts}
        open={() => changeScope({ name: "Входящие" })} />
      <TreeLine name="Отправленные" icon="send" selected={showingMail && !!scope.sent}
        open={()=>changeScope({name:"Отправленные",sent:true,address:""})}/>
      <TreeLine name="На ответ" icon="flag" selected={showingMail && !!scope.queue}
        open={() => changeScope({ name: "На ответ", queue:true,address:"" })} />
      <TreeLine name="Черновики" icon="file" selected={showingMail && !!scope.drafts}
        open={() => changeScope({ name: "Черновики", drafts: true })} />
      <TreeLine name="Спам" icon="spam" selected={showingMail && !!scope.spam}
        open={()=>changeScope({name:"Спам",spam:true,address:""})}/>
      {pinnedFolders.map(({address,folder})=><TreeLine key={address+folder.name} name={folder.label} icon="pin"
        selected={showingMail && scope.address===address && scope.folder===folder.name} pin={["folder",[address,folder.name]]} hooks={hooks}
        open={()=>changeScope({name:folder.label,address,folder:folder.name})}/>)}
    </Section>
    <Section title="Организация">
      <Branch name="Категории" symbol="tag" nodeKey="xmail:categories" className="folder-group" initiallyOpen={false} hooks={hooks}>
        {categories.map(category=><div key={category} className="tree-entry">
          <TreeLine name={category} icon={pinnedCategories.has(category) ? "pin" : "tag"}
            selected={showingMail && scope.category===category} pin={["category",category]} hooks={hooks}
            open={()=>changeScope({name:category,category})}/>
          <TreeAction icon="trash" label="Удалить категорию" name={category} onClick={()=>hooks.deleteCategory(category)}/>
        </div>)}
        <TreeLine name="Новая категория" icon="plus" open={hooks.newCategory}/>
        <TreeLine name="Правила сортировки" icon="settings" open={hooks.openRules}/>
      </Branch>
    </Section>
    <Section title="Ящики" action={<button className="add-mailbox" type="button" aria-label="Подключить ящик" title="Подключить ящик" onClick={()=>hooks.accountDialog()}><Icon name="plus"/></button>}>
      {accounts.filter(account=>!hooks.hiddenServices.has(account.provider)).map(account=><div key={account.address} className="tree-entry account-entry">
            <Branch account={account} name={account.label || account.address}
              nodeKey={"account:" + account.address} className="tree-account" initiallyOpen={app.address===account.address} hooks={hooks}>
              {!account.folders.some(folder=>folder.name==="INBOX") && <TreeLine name="Открыть ящик" icon="inbox"
                open={()=>hooks.selectAccount(account.address)}/>}
              <FolderRows nodes={folderNodes(account)} account={account} hooks={hooks} />
            </Branch>
            <TreeAction icon="pencil" label="Переименовать ящик" name={account.label || account.address} onClick={()=>hooks.renameAccount(account)}/>
          </div>)}
      {!accounts.length && <TreeLine name="Подключить ящик" icon="plus" open={()=>hooks.accountDialog()}/>}
      {accounts.some(a=>hooks.hiddenServices.has(a.provider)) && <TreeLine name="Скрытые ящики" icon="settings" open={hooks.accountSettings}/>}
    </Section>
  </>;
}

function Messages({ app, rows, messageKey, shortDate, senderName, preview, openLetter, compose, threads,selectedRows,toggle }) {
  if (!rows.length && app.scope.dialogues && !app.query) return <p className="empty">Среди выбранных писем нет переписок из двух и более сообщений.</p>;
  if (!rows.length) return <p className="empty">{app.query ? "Ничего не найдено. Измените запрос, ящик или папку." : app.scope.drafts ? "Черновиков пока нет." : app.scope.queue ? "Здесь появятся письма, которые вы отметите «На ответ»." : app.scope.category ? "Среди загруженных писем нет совпадений. Проверьте ящик и слова в теме письма." : "В этой папке нет писем с выбранными фильтрами."}</p>;
  if (app.scope.drafts) return rows.map(([id, draft]) =>
    <button key={id} type="button" className="message-row" onClick={() => compose(draft,id)}>
      <span className="message-subject">{draft.subject || "Без темы"}</span><span className="message-date" />
      <span className="message-from">{draft.recipient || "Получатель не указан"}</span>
    </button>);
  function row(item) {
    const id = messageKey(item);
    const account=app.data.accounts.find(a=>a.address===item.address);
    const correspondent=app.scope.sent ? item.recipient : item.sender;
    return <button key={id} type="button" className={"message-row" + (app.selected === id ? " active" : "") + (item.unread ? " unread" : "")}
      aria-pressed={app.bulk ? selectedRows.has(id) : undefined}
      onClick={() => app.bulk ? toggle(item) : preview(item)} onDoubleClick={() => !app.bulk && openLetter(item)}>
      <SenderAvatar sender={correspondent || item.sender}/><span className="message-subject">{item.subject || "Без темы"}</span><span className="message-date">{new Date(item.date*1000).toLocaleTimeString("ru",{hour:"2-digit",minute:"2-digit"})}</span>
      <span className="message-from">{app.scope.sent ? "Кому: "+(correspondent || "Получатель не указан") : senderName(correspondent)}</span><span className="message-account" title={item.address}><i className="account-dot" style={{backgroundColor:"hsl("+([...item.address].reduce((n,c)=>(n*31+c.charCodeAt(0))>>>0,0)%360)+" 48% 48%)"}}/>{account?.label || item.address}</span>
      <span className="row-signals">{item.unread && <span className="unread-label">Новое</span>}{item.queued && <span title="На ответ"><Icon name="flag"/></span>}{item.attachment && <span title="Есть вложения"><Icon name="clip"/></span>}</span>
    </button>;
  }
  if (!threads) {
    const days=new Map();
    const today=new Date(), yesterday=new Date(); yesterday.setDate(today.getDate()-1);
    for (const item of rows) {
      const date=new Date(item.date*1000),key=date.toDateString();
      if (!days.has(key)) days.set(key,{label:key===today.toDateString() ? "Сегодня" : key===yesterday.toDateString() ? "Вчера" : date.toLocaleDateString("ru",{month:"long",day:"numeric",...(date.getFullYear()!==today.getFullYear() ? {year:"numeric"} : {})}),items:[]});
      days.get(key).items.push(item);
    }
    return [...days].map(([key,{label,items}])=><section className="mail-day" key={key}><h2>{label}</h2>{items.map(row)}</section>);
  }
  const groups=new Map();
  for(const item of rows){
    const k=JSON.stringify([item.address,item.thread || item.message_id || messageKey(item)]);
    if(!groups.has(k))groups.set(k,[]);groups.get(k).push(item);
  }
  return [...groups].map(([k,items])=>items.length===1 ? row(items[0]) : <details key={k} className="thread-group"><summary>{items[0].subject} — {items.length}</summary>{items.map(row)}</details>);
}

function Tabs({ app, activate, closeTab, tabDetail }) {
  return app.tabs.map(tab => <div key={tab.key} data-key={tab.key} className="tab" role="tab"
    aria-selected={app.active === tab.key} tabIndex={-1}
    onAuxClick={event=>{if(event.button===1 && tab.key!=="inbox") closeTab(tab.key);}}>
    <button type="button" className="tab-name" title={[tab.name || "Без темы",tabDetail(tab)].filter(Boolean).join("\n")} onClick={() => activate(tab.key)}><Icon name={({inbox:"inbox",settings:"settings",calendar:"calendar"})[tab.key] || "mail"}/><span>{tab.name || "Без темы"}</span></button>
    {tab.key !== "inbox" && <button type="button" className="tab-close" aria-label={"Закрыть " + tab.name} onClick={() => closeTab(tab.key)}><Icon name="close" /></button>}
  </div>);
}

function Attachments({ view, downloadAttachment }) {
  return view.data.files.length > 0 && <div className="attachments"><strong>Вложения</strong>{view.data.files.map((name,index)=>
    <button key={index} type="button" className="button" onClick={()=>downloadAttachment(view,index,name)}><Icon name="file"/>{name}</button>)}</div>;
}

const conversationKey = item => JSON.stringify([item.address,item.folder,item.version,item.uid]);
const senderAddress = sender => (sender.match(/<([^>]+)>/)?.[1] || sender).trim();

function SentCopy({item,retryCopy}) {
  const [busy,setBusy]=useState(false);
  const [result,setResult]=useState("");
  const [done,setDone]=useState(false);
  if(!item.localSent) return null;
  return <div className="sent-copy">
    <span role="status">{result || "Письмо отправлено. В xMail хранится локальная копия."}</span>
    {!done && <button type="button" className="button" disabled={busy} onClick={async()=>{
      setBusy(true);
      try {setResult(await retryCopy(item));setDone(true);}
      catch(error){setResult("Копия осталась на устройстве. "+error.message);}
      finally{setBusy(false);}
    }}>{busy ? "Проверка копии…" : "Сохранить на сервере"}</button>}
  </div>;
}

function ConversationMessage({ item, planEvent, retryCopy, selected, longDate, senderName, loadConversationLetter, startInlineReply, openLetter, fetchAttachment, downloadAttachment }) {
  const [expanded,setExpanded] = useState(Boolean(selected));
  const [letter,setLetter] = useState(null);
  const [error,setError] = useState("");
  const current=selected || letter;
  const outgoing=senderAddress(item.sender).toLowerCase()===item.address.toLowerCase();
  async function toggle() {
    setExpanded(!expanded);
    if (expanded || current || error==="Загрузка…") return;
    setError("Загрузка…");
    try { setLetter(await loadConversationLetter(item));setError(""); }
    catch(failure){setError(failure.message);}
  }
  return <li className={"conversation-message"+(selected ? " selected" : "")}>
    <button type="button" className="conversation-summary" aria-expanded={expanded} onClick={toggle}>
      <SenderAvatar sender={item.sender}/>
      <span className="conversation-from"><strong>{outgoing ? "Вы" : senderName(item.sender)}</strong><small>{outgoing ? item.recipient : senderAddress(item.sender)}</small></span>
      {item.attachment && <Icon name="clip"/>}
      <time>{longDate(item.date)}</time><Icon name="chevron"/>
    </button>
    {expanded && <div className="conversation-message-body">
      {current ? <>
        <p className="conversation-addresses">{outgoing ? "От: " + item.address : "Кому: " + (item.recipient || item.address)}</p>
        <SentCopy item={item} retryCopy={retryCopy}/>
        <MailBody conversation view={current} fetchAttachment={fetchAttachment}/>
        <Attachments view={current} downloadAttachment={downloadAttachment}/>
        <div className="conversation-actions">
          <button type="button" className="button quiet" onClick={()=>startInlineReply(current)}><Icon name="reply"/>{outgoing ? "Продолжить переписку" : "Ответить здесь"}</button>
          <button type="button" className="button quiet" onClick={()=>planEvent(current)}><Icon name="calendar"/>В календарь</button>
          {!selected && <button type="button" className="button quiet" onClick={()=>openLetter(item)}>Открыть во вкладке</button>}
        </div>
      </> : <p className="mail-meta" role="status">{error}</p>}
    </div>}
  </li>;
}

function InlineReply({tab,mountInlineReply,activate,closeTab}) {
  const host=useRef(null);
  useEffect(()=>{
    mountInlineReply(host.current,tab);
  },[tab,mountInlineReply]);
  return <section className="conversation-reply" aria-label="Редактор ответа">
    <div className="conversation-reply-actions">
      <button type="button" className="button quiet" onClick={()=>activate(tab.key)}>Открыть редактор во вкладке</button>
      <button type="button" className="button quiet" onClick={()=>closeTab(tab.key)}>В черновики</button>
    </div>
    <div ref={host}/>
  </section>;
}

function Conversation({view,loadConversation,loadConversationLetter,startInlineReply,demo,mountInlineReply,activate,closeTab,...messageProps}) {
  const [items,setItems] = useState([view.item]);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const latest = useRef(0);
  async function refresh(fromServer) {
    const revision = ++latest.current;
    setBusy(true);setError("");
    try {
      const result = await loadConversation(view,fromServer);
      if(latest.current===revision) {setItems(result.items);setError(result.errors.join(" — "));}
    } catch (failure) {if(latest.current===revision)setError(failure.message);}
    finally {if(latest.current===revision)setBusy(false);}
  }
  useEffect(()=>{
    const fromServer=view.threadRefresh;
    view.threadRefresh=false;
    refresh(Boolean(fromServer));
    return ()=>{latest.current++;};
  },[view,view.threadRevision]);
  const selected=conversationKey(view.item);
  return <section className="conversation" aria-label="Переписка">
    <header className="conversation-header">
      <p className="mail-meta" role="status">{error || (busy ? "Переписка обновляется…" : "Загружено писем: "+items.length)}</p>
      {!demo && <button type="button" className="button quiet" disabled={busy} onClick={()=>refresh(true)}><Icon name="refresh"/>Обновить переписку</button>}
    </header>
    <ol className="conversation-list">{items.map(item=><ConversationMessage key={conversationKey(item)} item={item}
      selected={conversationKey(item)===selected ? view : null} loadConversationLetter={loadConversationLetter}
      startInlineReply={target=>startInlineReply(view,target)} {...messageProps}/>)}</ol>
    {view.inlineDraft && <InlineReply tab={view.inlineDraft} mountInlineReply={mountInlineReply} activate={activate} closeTab={closeTab}/>}
  </section>;
}

function Letter({ view, account, longDate, senderName, respond, letterActions, letterAction, archiveLetter, downloadAttachment, fetchAttachment,...conversationProps }) {
  const { item, data } = view;
  const [dialogue,setDialogue] = useState(Boolean(view.showConversation));
  return <article className="letter" key={item.uid}>
    <div className="letter-context"><span><Icon name="inbox"/>{account?.label || "Почтовый ящик"}</span>{data.cached && <small>Локальная копия</small>}
      {conversationProps.readingTime && data.body?.trim() && <small>Чтение ≈ {Math.ceil(data.body.trim().split(/\s+/).length/200)} мин</small>}
    </div>
    <h2>{item.subject || "Без темы"}</h2>
    <div className="reading-modes" role="group" aria-label="Режим чтения">
      <button type="button" aria-pressed={!dialogue} onClick={()=>{view.showConversation=false;setDialogue(false);}}>Письмо</button>
      <button type="button" aria-pressed={dialogue} onClick={()=>{view.showConversation=true;setDialogue(true);}}>Переписка</button>
    </div>
    {dialogue ? <Conversation view={view} longDate={longDate} senderName={senderName} fetchAttachment={fetchAttachment}
      downloadAttachment={downloadAttachment} {...conversationProps}/> : <>
    <div className="letter-meta">
      <SenderAvatar sender={item.sender} interactive/>
      <div><div className="correspondent">{senderName(item.sender)}</div>
        <div className="mail-meta letter-addresses"><span>{senderAddress(item.sender)}</span><span>Кому: {item.recipient || item.address}</span></div></div>
      <time className="letter-date">{longDate(item.date)}</time>
    </div>
    <div className="actions">
      <button type="button" className="button quiet" onClick={() => respond(view, false)}><Icon name="reply" />Ответить</button>
      <button type="button" className="button quiet flag-action" aria-pressed={data.queued} onClick={() => letterAction(view,"queue",{flagged:!data.queued})}><Icon name="flag"/>{data.queued ? "На ответ" : "Пометить «На ответ»"}</button>
      <button type="button" className="button quiet" onClick={() => archiveLetter(view)}><Icon name="archive"/>В архив</button>
      <button type="button" className="button quiet" onClick={()=>conversationProps.planEvent(view)}><Icon name="calendar"/>В календарь</button>
      <button type="button" className="button quiet" onClick={() => letterActions(view)}><Icon name="chevron" />Действия</button>
    </div>
    <SentCopy key={conversationKey(item)} item={item} retryCopy={conversationProps.retryCopy}/>
    <MailBody key={JSON.stringify([item.address,item.folder,item.version,item.uid])} view={view} fetchAttachment={fetchAttachment}/>
    {data.tags?.length>0 && <p className="letter-tags" aria-label="Категории">{data.tags.map(tag=><span key={tag}><Icon name="tag"/>{tag}</span>)}</p>}
    <Attachments view={view} downloadAttachment={downloadAttachment}/>
    </>}
  </article>;
}

export const views = {
  sidebar: (host, props) => render(host, <Sidebar {...props} />),
  messages: (host, props) => render(host, <Messages {...props} />),
  tabs: (host, props) => render(host, <Tabs {...props} />),
  letter: (host, props) => render(host, <Letter key={conversationKey(props.view.item)} {...props} />),
  clear(host) {
    const root = roots.get(host);
    if (root) {
      flushSync(() => root.unmount());
      roots.delete(host);
    }
  },
};
