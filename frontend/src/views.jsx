import { SenderAvatar } from "./avatars.jsx";
import { MailBody } from "./mail-body.jsx";
import React, { useEffect, useRef } from "react";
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

function Section({ title, children }) {
  return <div className="tree-section"><div className="section-title">{title}</div>{children}</div>;
}

function Branch({ name, symbol, nodeKey, className, initiallyOpen, children, hooks, color,account }) {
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
    <summary className="tree-line" title={name} onClick={toggle} onContextMenu={className === "tree-provider" ? event=>{event.preventDefault();hooks.serviceMenu(name);} : undefined}>
      <Icon name="chevron" className="caret" />{symbol === "user" ? <SenderAvatar sender={name}/> : <Icon name={symbol} className={color} />}<span>{name}</span>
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
  const pinned = (app.data.pinned || []).map(([kind, value]) => {
    if (kind === "category" && app.data.categories.includes(value)) {
      return <TreeLine key={"category:" + value} name={value} icon="tag" selected={scope.category === value}
        open={() => changeScope({ name: value, category: value })} pin={[kind,value]} hooks={hooks} />;
    }
    if (kind === "folder") {
      const [address, name] = value;
      const folder = accounts.find(account => account.address === address)?.folders.find(item => item.name === name);
      if (folder) return <TreeLine key={JSON.stringify(value)} name={folder.label} icon="pin" pin={[kind,value]} hooks={hooks}
        selected={scope.address === address && scope.folder === name}
        open={() => changeScope({ name: folder.label, address, folder: name })} />;
    }
    return null;
  }).filter(Boolean);
  return <>
    {pinned.length > 0 && <Section title="Закреплённые">{pinned}</Section>}
    <Section title="Почта">
      <TreeLine name="Все входящие" icon="inbox" selected={!app.address && !scope.folder && !scope.category && !scope.drafts}
        open={() => { app.address = ""; changeScope({ name: "Входящие" }); }} />
      <TreeLine name="Черновики" icon="file" selected={!!scope.drafts}
        open={() => changeScope({ name: "Черновики", drafts: true })} />
    </Section>
    <Section title="Почтовые сервисы">
      {[...new Set([...app.data.providers,...accounts.map(account=>account.provider)])].filter(provider=>!hooks.hiddenServices.has(provider)).map(provider => {
        const providers = accounts.filter(account => account.provider === provider);
        const tone = { "Mail.ru": "mail-color", "Яндекс.Почта": "yandex-color", Gmail: "google-color" }[provider];
        return <Branch key={provider} name={provider} symbol="mail" nodeKey={"service:" + provider}
          className="tree-provider" color={tone} initiallyOpen={!!providers.length} hooks={hooks}>
          {!providers.length && <TreeLine name="Подключить ящик" icon="plus" open={() => hooks.accountDialog(provider)} />}
          {providers.map(account => <Branch key={account.address} account={account} name={account.address} symbol="user"
            nodeKey={"account:" + account.address} className="tree-account" initiallyOpen hooks={hooks}>
            <FolderRows nodes={folderNodes(account)} account={account} hooks={hooks} />
          </Branch>)}
        </Branch>;
      })}
    </Section>
    <Section title="Категории">
      {app.data.categories.map(category => <TreeLine key={category} name={category} icon="tag"
        selected={scope.category === category} pin={["category",category]} hooks={hooks}
        open={() => changeScope({ name: category, category })} />)}
      <TreeLine name="Новая категория" icon="plus" open={hooks.newCategory} />
    </Section>
  </>;
}

function Messages({ app, rows, messageKey, shortDate, senderName, preview, openLetter, compose, threads,selectedRows,toggle }) {
  if (!rows.length) return <p className="empty">{app.scope.drafts ? "Черновиков пока нет." : "В этом списке пока нет писем."}</p>;
  if (app.scope.drafts) return rows.map(([id, draft]) =>
    <button key={id} type="button" className="message-row" onClick={() => compose(draft,id)}>
      <span className="message-subject">{draft.subject || "Без темы"}</span><span className="message-date" />
      <span className="message-from">{draft.recipient || "Получатель не указан"}</span>
    </button>);
  function row(item) {
    const id = messageKey(item);
    return <button key={id} type="button" className={"message-row" + (app.selected === id ? " active" : "") + (item.unread ? " unread" : "")}
      aria-pressed={app.bulk ? selectedRows.has(id) : undefined}
      onClick={() => app.bulk ? toggle(item) : preview(item)} onDoubleClick={() => !app.bulk && openLetter(item)}>
      <SenderAvatar sender={item.sender}/><span className="message-subject">{item.subject}</span><span className="message-date">{shortDate(item.date)}</span>
      <span className="message-from">{senderName(item.sender)}</span><span className="message-account"><i className="account-dot" style={{backgroundColor:"hsl("+([...item.address].reduce((n,c)=>(n*31+c.charCodeAt(0))>>>0,0)%360)+" 48% 56%)"}}/>{item.attachment && <span className="attachment-indicator" title="Есть вложения"><Icon name="file"/></span>}{item.address}</span>
    </button>;
  }
  if (!threads) return rows.map(row);
  const groups=new Map();
  for(const item of rows){
    const k=JSON.stringify([item.address,item.thread || item.message_id || messageKey(item)]);
    if(!groups.has(k))groups.set(k,[]);groups.get(k).push(item);
  }
  return [...groups].map(([k,items])=>items.length===1 ? row(items[0]) : <details key={k} className="thread-group"><summary>{items[0].subject} · {items.length}</summary>{items.map(row)}</details>);
}

function Tabs({ app, activate, closeTab }) {
  return app.tabs.map(tab => <div key={tab.key} data-key={tab.key} className="tab" role="tab"
    aria-selected={app.active === tab.key} tabIndex={-1}>
    <button type="button" className="tab-name" title={tab.name} onClick={() => activate(tab.key)}><Icon name={({inbox:"inbox",settings:"settings",calendar:"calendar"})[tab.key] || "mail"}/><span>{tab.name}</span></button>
    {tab.key !== "inbox" && <button type="button" className="tab-close" aria-label={"Закрыть " + tab.name} onClick={() => closeTab(tab.key)}><Icon name="close" /></button>}
  </div>);
}

function Letter({ view, senderName, initial, longDate, respond, letterActions, letterAction, confirmAction, downloadAttachment, fetchAttachment }) {
  const { item, data } = view;
  return <article className="letter" key={item.uid}>
    <h2>{item.subject}</h2>
    {data.cached && <small className="mail-meta">Локальная копия</small>}
    <div className="letter-meta">
      <SenderAvatar sender={item.sender} interactive/>
      <div><div className="correspondent">{senderName(item.sender)}</div>
        <div className="mail-meta letter-addresses"><span>{item.sender.match(/<([^>]+)>/)?.[1] || item.sender}</span><span>Кому: {item.address}</span></div></div>
      <time className="letter-date">{longDate(item.date)}</time>
    </div>
    <div className="actions">
      <button type="button" className="button quiet" onClick={() => respond(view, false)}><Icon name="reply" />Ответить</button>
      <button type="button" className="button quiet" onClick={() => respond(view, true)}><Icon name="forward" />Переслать</button>
      <button type="button" className="button quiet" onClick={() => letterAction(view,"move",{trash:true})}><Icon name="trash"/>В корзину</button>
      <button type="button" className="button quiet" onClick={() => letterAction(view,"seen",{read:view.item.unread})}><Icon name="mail"/>{view.item.unread ? "Отметить прочитанным" : "Отметить непрочитанным"}</button>
      <button type="button" className="button quiet" onClick={() => letterActions(view)}><Icon name="chevron" />Действия</button>
    </div>
    {data.suggestion ? <div className="suggestion">
      <span>Добавить в «{data.suggestion}»?</span>
      <button type="button" className="button quiet" onClick={() => letterAction(view,"tag",{category:data.suggestion})}>Добавить</button>
      <button type="button" className="button quiet" onClick={() => confirmAction("Сохранить правило?",
        "Новые письма этого отправителя будут добавляться в «" + data.suggestion + "».",
        () => letterAction(view,"tag",{category:data.suggestion,always:true}))}>Всегда так делать</button>
      <button type="button" className="button quiet" onClick={() => letterAction(view,"dismiss")}>Скрыть</button>
    </div> : data.tags.length > 0 && <p className="mail-meta">{data.tags.join(" · ")}</p>}
    <MailBody key={JSON.stringify([item.address,item.folder,item.version,item.uid])} view={view} fetchAttachment={fetchAttachment}/>
    {data.files.length > 0 && <div className="attachments"><strong>Вложения</strong>{data.files.map((name, index) =>
      <button key={index} type="button" className="button" onClick={() => downloadAttachment(view,index,name)}><Icon name="file" />{name}</button>)}</div>}
  </article>;
}

export const views = {
  sidebar: (host, props) => render(host, <Sidebar {...props} />),
  messages: (host, props) => render(host, <Messages {...props} />),
  tabs: (host, props) => render(host, <Tabs {...props} />),
  letter: (host, props) => render(host, <Letter {...props} />),
  clear(host) {
    const root = roots.get(host);
    if (root) {
      flushSync(() => root.unmount());
      roots.delete(host);
    }
  },
};
