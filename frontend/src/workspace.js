"use strict";

export const icons = {
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m4 7 8 6 8-6"/>',
  search: '<circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 5 5"/>',
  refresh: '<path d="M20 10a8 8 0 1 0-1 7M20 5v5h-5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  inbox: '<path d="M4 15 7 5h10l3 10v4H4zM4 15h5l1 2h4l1-2h5"/>',
  user: '<circle cx="12" cy="8" r="3"/><path d="M5 20v-2a3 3 0 0 1 3-3h8a3 3 0 0 1 3 3v2"/>',
  send: '<path d="m3 11 17-7-6 17-3-7zM11 14l9-10"/>',
  trash: '<path d="M4 7h16m-13 0 1 13h8l1-13M9 7V4h6v3m-5 3v6m4-6v6"/>',
  archive: '<rect x="4" y="4" width="16" height="4" rx="1"/><path d="M6 8v12h12V8m-8 4h4"/>',
  tag: '<path d="M4 5h8l8 8-7 7-9-9z"/><circle cx="8" cy="9" r="1"/>',
  pin: '<path d="m9 3 7 2-2 6 2 4-9-2 4-3zM10 14l-2 7"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  file: '<path d="M6 3h8l4 4v14H6zM14 3v5h4"/>',
  reply: '<path d="m9 6-5 5 5 5M4 11c7 0 12-2 16 7"/>',
  forward: '<path d="m15 6 5 5-5 5M20 11c-7 0-12-2-16 7"/>',
};

const $ = selector => document.querySelector(selector);
const stored = (name, fallback) => {
  try { return JSON.parse(localStorage.getItem("multipost." + name)) ?? fallback; }
  catch { return fallback; }
};
const persist = (name, value) => localStorage.setItem("multipost." + name, JSON.stringify(value));
const preferences = stored("view", {theme:"dark", nav:true, preview:true, compact:true, navWidth:236, listWidth:360});
const expanded = stored("expanded", {});
let views;
const app = {
  data: null, address: "", scope: {name:"Входящие"}, query: "", rows: [], drafts: [],
  tabs: [{key:"inbox", name:"Входящие"}], active: "inbox", selected: null, preview: null,
  generation: 0, hasOlder: false, mobileReading: false, remote: "", loading: false, syncing: false,
};

function node(tag, klass, content) {
  const result = document.createElement(tag);
  if (klass) result.className = klass;
  if (content !== undefined) result.textContent = content;
  return result;
}

function glyph(name) {
  const span = node("span");
  span.dataset.icon = name;
  span.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (icons[name] || "") + '</svg>';
  return span;
}

function button(text, action, klass = "button", icon) {
  const b = node("button", klass);
  b.type = "button";
  if (icon) b.append(glyph(icon));
  if (text) b.append(node("span", "", text));
  b.addEventListener("click", action);
  return b;
}

function option(value, text) {
  const element = node("option", "", text);
  element.value = value;
  return element;
}

function status(text) {
  $("#status").textContent = text || "";
  $("#status").title = text || "";
}

async function request(action, payload, binary = false) {
  const options = payload === undefined ? {} : {
    method:"POST", headers:{"Content-Type":"application/json", "X-Multipost":app.data.csrf},
    body:JSON.stringify(payload),
  };
  const response = await fetch("/api/" + action, options);
  if (binary && response.ok) return response;
  const data = await response.json();
  if (!response.ok) throw Error(data.error || "Запрос не завершился.");
  return data;
}

function id(item) { return [item.address,item.folder,item.version,item.uid]; }
function key(item) { return JSON.stringify(id(item)); }
function parameters() { return {address:app.scope.address || app.address, folder:app.scope.folder, category:app.scope.category, query:app.query}; }
function shortDate(epoch) {
  if (!epoch) return "";
  const date = new Date(epoch * 1000);
  return new Intl.DateTimeFormat("ru-RU", date.toDateString() === new Date().toDateString()
    ? {hour:"2-digit",minute:"2-digit"} : {day:"2-digit",month:"short"}).format(date);
}
function longDate(epoch) {
  return epoch ? new Intl.DateTimeFormat("ru-RU", {day:"numeric",month:"long",year:"numeric",hour:"2-digit",minute:"2-digit"}).format(new Date(epoch * 1000)) : "";
}
function senderName(address) {
  return (address.includes("<") ? address.slice(0,address.lastIndexOf("<")).replace(/^"|"$/g,"").trim() : address) || "Неизвестный отправитель";
}
function initial(name) { return name.trim().split(/\s+/).slice(0,2).map(word => word[0]).join("").toUpperCase(); }

function saveView() { persist("view", preferences); }
function applyView() {
  document.documentElement.dataset.theme = preferences.theme;
  document.documentElement.style.setProperty("--nav-width", preferences.navWidth + "px");
  document.documentElement.style.setProperty("--list-width", preferences.listWidth + "px");
  $(".body").classList.toggle("nav-hidden", !preferences.nav);
  $(".panes").classList.toggle("preview-hidden", !preferences.preview && app.active === "inbox");
  $(".panes").classList.toggle("mobile-reader", app.mobileReading);
  document.documentElement.classList.toggle("roomy", !preferences.compact);
}

function section(text) {
  const section = node("div","tree-section");
  section.append(node("div","section-title",text));
  return section;
}
function treeLine(text, symbol, click, selected = false) {
  const b = button(text,click,"tree-line",symbol);
  b.classList.toggle("selected",selected);
  b.title = text;
  return b;
}
function branch(title, name, ident, klass, normal = true, tone = "") {
  const details = node("details",klass);
  const summary = node("summary","tree-line");
  const caret = glyph("chevron");
  caret.className = "caret";
  const sign = glyph(name);
  if (tone) sign.className = tone;
  summary.append(caret,sign,node("span","",title));
  summary.title = title;
  const contents = node("div","tree-children");
  details.append(summary,contents);
  details.open = expanded[ident] ?? normal;
  details.addEventListener("toggle", () => {
    if (!details.isConnected) return;
    expanded[ident] = details.open;
    persist("expanded",expanded);
  });
  return {details,contents,summary};
}
function pinMenu(element,entry) {
  element.addEventListener("contextmenu",event => {
    event.preventDefault();
    showPinMenu(entry);
  });
  return element;
}

function showPinMenu(entry) {
  const isPinned = app.data.pinned.some(value => JSON.stringify(value) === JSON.stringify(entry));
  showPalette("Действия",() => [["Навигация",[
    {label:isPinned ? "Открепить" : "Закрепить",run:async () => {
      try { applyData(await request("pin",{entry})); }
      catch (error) { status(error.message); }
    }},
  ]]]);
}
function folderGlyph(folder) {
  if (folder.name === "INBOX") return "inbox";
  for (const [flag, icon] of [["\\sent","send"],["\\trash","trash"],["\\drafts","file"],["\\archive","archive"]]) {
    if (folder.flags.includes(flag)) return icon;
  }
  if (/^(archive|архив)$/i.test(folder.label)) return "archive";
  return "folder";
}

function folderTree(account, parent) {
  const root = {children:new Map()};
  for (const folder of account.folders) {
    const names = folder.delimiter ? folder.name.split(folder.delimiter) : [folder.name];
    const labels = folder.delimiter ? folder.label.split(folder.delimiter) : [folder.label];
    let current = root;
    names.forEach((name,index) => {
      if (!current.children.has(name)) current.children.set(name,{label:labels[index] || name,children:new Map()});
      current = current.children.get(name);
    });
    current.folder = folder;
  }
  function insert(children, view, prefix) {
    for (const [part, value] of children) {
      const full = prefix.concat(part);
      const folder = value.folder;
      const label = folder?.name === "INBOX" ? "Входящие" : value.label;
      const selected = folder && app.scope.address === account.address && app.scope.folder === folder.name;
      const go = () => changeScope({name:label,address:account.address,folder:folder.name});
      if (value.children.size) {
        const group = branch(label, folder ? folderGlyph(folder) : "folder",
          account.address + ":" + JSON.stringify(full),"folder-group",false);
        if (folder) group.summary.addEventListener("dblclick",go);
        if (folder) group.contents.append(pinMenu(treeLine("Открыть папку",folderGlyph(folder),go,selected),["folder",[account.address,folder.name]]));
        view.append(group.details);
        insert(value.children, group.contents, full);
      } else if (folder) {
        view.append(pinMenu(treeLine(label,folderGlyph(folder),go,selected),["folder",[account.address,folder.name]]));
      }
    }
  }
  insert(root.children,parent,[]);
}

function updateSidebar() {
  const sidebar = $("#sidebar");
  if (views) return views.sidebar(sidebar,{
    app, expanded, persist, changeScope, showPinMenu, folderGlyph, accountDialog, newCategory,
  });
  sidebar.replaceChildren();
  const pinned = section("Закреплённые");
  for (const entry of app.data.pinned || []) {
    const [kind,target] = entry;
    if (kind === "category" && app.data.categories.includes(target)) {
      pinned.append(pinMenu(treeLine(target,"tag",() => changeScope({name:target,category:target}),app.scope.category === target),entry));
    } else if (kind === "folder") {
      const [address,name] = target;
      const folder = app.data.accounts.find(account => account.address === address)?.folders.find(item => item.name === name);
      if (folder) pinned.append(pinMenu(treeLine(folder.label,"pin",() => changeScope({name:folder.label,address,folder:name}),
        app.scope.address === address && app.scope.folder === name),entry));
    }
  }
  if (pinned.childElementCount > 1) sidebar.append(pinned);
  const main = section("Почта");
  main.append(
    treeLine("Все входящие","inbox",() => {
      app.address = "";
      $("#accounts").value = "";
      changeScope({name:"Входящие"});
    },!app.address && !app.scope.folder && !app.scope.category && !app.scope.drafts),
    treeLine("Черновики","file",() => changeScope({name:"Черновики",drafts:true}),!!app.scope.drafts)
  );
  sidebar.append(main);
  const providers = section("Почтовые сервисы");
  for (const provider of app.data.providers) {
    const tone = provider === "Mail.ru" ? "mail-color" : provider === "Gmail" ? "google-color" : "yandex-color";
    const accounts = app.data.accounts.filter(account => account.provider === provider);
    const group = branch(provider,"mail","service:" + provider,"tree-provider",!!accounts.length,tone);
    providers.append(group.details);
    for (const account of accounts) {
      const accountNode = branch(account.address,"user","account:" + account.address,"tree-account",true);
      folderTree(account,accountNode.contents);
      group.contents.append(accountNode.details);
    }
    if (!accounts.length) group.contents.append(treeLine("Подключить ящик","plus",() => accountDialog(provider)));
  }
  sidebar.append(providers);
  const categories = section("Категории");
  for (const category of app.data.categories) {
    categories.append(pinMenu(treeLine(category,"tag",() => changeScope({name:category,category}),app.scope.category === category),["category",category]));
  }
  categories.append(treeLine("Новая категория","plus",newCategory));
  sidebar.append(categories);
}

function applyData(data) {
  app.data = data;
  const select = $("#accounts");
  select.replaceChildren(option("","Все ящики"));
  for (const account of data.accounts) select.append(option(account.address,account.address));
  select.value = app.address;
  $("#mode-label").textContent = data.demo ? "Демо · локально" : "Локальный режим";
  updateSidebar();
}

async function changeScope(scope) {
  $("#app .body").classList.remove("mobile-nav");
  if (scope.address) {
    app.address = scope.address;
    $("#accounts").value = scope.address;
  } else if (scope.category) {
    app.address = "";
    $("#accounts").value = "";
  }
  app.scope = scope;
  app.query = "";
  app.active = "inbox";
  app.mobileReading = false;
  app.selected = app.preview = null;
  updateSidebar();
  renderTabs();
  renderReader();
  await loadList();
  if (!app.data.demo && !scope.drafts && !scope.category) await syncMessages(false,false);
}

function filtered() {
  const unread = $("#unread").getAttribute("aria-pressed") === "true";
  const files = $("#with-files").getAttribute("aria-pressed") === "true";
  const days = Number($("#period").value);
  const oldest = days ? Date.now() / 1000 - days * 86400 : 0;
  return app.rows.filter(item => (!unread || item.unread) && (!files || item.attachment) && (!oldest || item.date >= oldest));
}

function updateList() {
  const list = $("#message-list");
  $("#scope-title").textContent = app.query ? "Результаты поиска" : app.scope.name;
  const info = $("#search-state");
  info.hidden = !app.query;
  info.textContent = app.query + (app.remote ? " · " + app.remote : "");
  $("#more").hidden = !app.hasOlder || !!app.query || !!app.scope.drafts;
  if (views) {
    const rows = app.scope.drafts ? app.drafts : filtered();
    $("#message-count").textContent = rows.length;
    return views.messages(list,{app,rows,messageKey:key,shortDate,senderName,preview,openLetter,compose});
  }
  list.replaceChildren();
  if (app.scope.drafts) {
    $("#message-count").textContent = app.drafts.length;
    for (const [draftId,draft] of app.drafts) {
      const row = button("",() => compose(draft,draftId),"message-row");
      row.append(node("span","message-subject",draft.subject || "Без темы"),node("span","message-date",""),
        node("span","message-from",draft.recipient || "Получатель не указан"));
      list.append(row);
    }
    if (!app.drafts.length) list.append(node("p","empty","Черновиков пока нет."));
    return;
  }
  const rows = filtered();
  $("#message-count").textContent = rows.length;
  if (!rows.length) {
    list.append(node("p","empty",app.loading ? "Загрузка писем…" : "В этом списке пока нет писем."));
    return;
  }
  for (const item of rows) {
    const row = button("",() => preview(item),"message-row");
    row.classList.toggle("active",app.selected === key(item));
    row.classList.toggle("unread",item.unread);
    row.append(node("span","message-subject",item.subject),node("span","message-date",shortDate(item.date)),
      node("span","message-from",senderName(item.sender)),node("span","message-account",item.address));
    row.addEventListener("dblclick",() => openLetter(item));
    list.append(row);
  }
}

async function loadList(autoPreview = false) {
  const generation = ++app.generation;
  app.loading = true;
  app.remote = app.query ? "локальные копии" : "";
  try {
    if (app.scope.drafts) {
      const response = await request("drafts",{});
      if (generation !== app.generation) return;
      app.drafts = response.drafts;
      app.rows = [];
    } else {
      const response = await request("messages",parameters());
      if (generation !== app.generation) return;
      app.rows = response.items;
      app.hasOlder = response.more;
    }
    app.loading = false;
    updateList();
    if (autoPreview && app.rows.length && !matchMedia("(max-width:670px)").matches) preview(app.rows[0],false);
    if (app.query && !app.data.demo && !app.scope.drafts) {
      const response = await request("search",parameters());
      if (generation !== app.generation) return;
      app.rows = response.items;
      app.remote = response.errors.length ? "поиск выполнен частично" : "включая сервер";
      if (response.errors.length) status(response.errors[0]);
      updateList();
    }
  } catch (error) {
    if (generation === app.generation) status(error.message);
  } finally {
    if (generation === app.generation) app.loading = false;
  }
}

async function syncMessages(older = false, catalog = true) {
  if (app.scope.drafts || app.query) return loadList();
  if (app.syncing) return;
  app.syncing = true;
  const generation = app.generation;
  status("Обновляю почту…");
  try {
    const response = await request("sync",{...parameters(),older,catalog});
    if (generation !== app.generation) return;
    if (response.state) applyData(response.state);
    app.rows = response.items;
    app.hasOlder = response.more;
    updateList();
    status(response.errors?.[0] || "Почта обновлена");
  } catch (error) { status(error.message); }
  finally { app.syncing = false; }
}

function renderTabs() {
  const strip = $("#tabs");
  if (views) return views.tabs(strip,{app,activate,closeTab,refresh:renderTabs});
  strip.replaceChildren();
  for (const tab of app.tabs) {
    const shell = node("div","tab");
    shell.setAttribute("role","tab");
    shell.setAttribute("aria-selected",String(app.active === tab.key));
    const open = button(tab.name,() => activate(tab.key),"tab-name");
    open.title = tab.name;
    shell.append(open);
    if (tab.key !== "inbox") {
      shell.draggable = true;
      shell.addEventListener("dragstart",event => event.dataTransfer.setData("text/plain",tab.key));
      shell.addEventListener("dragover",event => event.preventDefault());
      shell.addEventListener("drop",event => {
        event.preventDefault();
        const moving = app.tabs.findIndex(item => item.key === event.dataTransfer.getData("text/plain"));
        const destination = app.tabs.indexOf(tab);
        if (moving < 1 || moving === destination) return;
        app.tabs.splice(destination,0,app.tabs.splice(moving,1)[0]);
        renderTabs();
      });
      const close = button("",() => closeTab(tab.key),"tab-close","close");
      close.setAttribute("aria-label","Закрыть " + tab.name);
      shell.append(close);
    }
    strip.append(shell);
  }
}

function activate(tabKey) {
  app.active = tabKey;
  app.mobileReading = tabKey !== "inbox";
  renderTabs();
  renderReader();
  applyView();
}

async function closeTab(tabKey) {
  if (tabKey === "inbox") return;
  const index = app.tabs.findIndex(tab => tab.key === tabKey);
  if (index < 0) return;
  const tab = app.tabs[index];
  if (tab.type === "draft") {
    try { await saveDraft(tab); }
    catch (error) { status(error.message); return; }
  }
  app.tabs.splice(index,1);
  if (app.active === tabKey) activate(app.tabs[Math.max(0,index - 1)].key);
  else renderTabs();
}

async function preview(item, mobile = true) {
  app.selected = key(item);
  app.preview = {item,loading:true};
  activate("inbox");
  app.mobileReading = mobile;
  applyView();
  updateList();
  await loadLetter(app.preview);
}

async function openLetter(item) {
  const tabKey = key(item);
  if (app.tabs.some(tab => tab.key === tabKey)) return activate(tabKey);
  const tab = {key:tabKey,name:item.subject,type:"mail",item,loading:true};
  app.tabs.push(tab);
  activate(tabKey);
  await loadLetter(tab);
}

async function loadLetter(view) {
  try {
    view.data = await request("letter",{id:id(view.item)});
    view.error = "";
  } catch (error) { view.error = error.message; }
  view.loading = false;
  if (app.active === view.key || app.active === "inbox" && app.preview === view) renderReader();
}

function renderReader() {
  const reader = $("#reader");
  const tab = app.tabs.find(item => item.key === app.active);
  const view = tab.type === "mail" ? tab : app.preview;
  if (views && (tab.type === "settings" || tab.type === "draft" || !view || view.loading || view.error)) views.clear(reader);
  if (tab.type === "settings") return showSettings(reader);
  if (tab.type === "draft") return drawEditor(reader,tab);
  if (!view) return reader.replaceChildren(node("p","empty","Выберите письмо"));
  if (view.loading || view.error) return reader.replaceChildren(node("p","empty",view.loading ? "Загрузка письма…" : view.error));
  drawLetter(reader,view);
}

function drawLetter(reader,view) {
  if (views) return views.letter(reader,{
    view,senderName,initial,longDate,respond,letterActions,letterAction,confirmAction,downloadAttachment,
  });
  const {item,data} = view;
  const article = node("article","letter");
  const title = node("h2","",item.subject);
  const meta = node("div","letter-meta");
  const avatar = node("span","avatar",initial(senderName(item.sender)));
  const contact = node("div");
  contact.append(node("div","correspondent",senderName(item.sender)),
    node("div","mail-meta",(data.replyTo || item.sender) + "  ·  " + item.address));
  meta.append(avatar,contact,node("time","letter-date",longDate(item.date)));
  const controls = node("div","actions");
  controls.append(button("Ответить",() => respond(view,false),"button quiet","reply"),
    button("Переслать",() => respond(view,true),"button quiet","forward"),
    button("Действия",() => letterActions(view),"button quiet","chevron"));
  article.append(title,meta,controls);
  if (data.suggestion) {
    const prompt = node("div","suggestion");
    prompt.append(node("span","","Добавить в «" + data.suggestion + "»?"),
      button("Добавить",() => letterAction(view,"tag",{category:data.suggestion}),"button quiet"),
      button("Всегда так делать",() => confirmAction("Сохранить правило?", "Новые письма этого отправителя будут добавляться в «" + data.suggestion + "».",
        () => letterAction(view,"tag",{category:data.suggestion,always:true})),"button quiet"),
      button("Скрыть",() => letterAction(view,"dismiss"),"button quiet"));
    article.append(prompt);
  } else if (data.tags.length) {
    article.append(node("p","mail-meta",data.tags.join(" · ")));
  }
  article.append(node("div","letter-body",data.body || "Письмо без текста"));
  if (data.files.length) {
    const files = node("div","attachments");
    files.append(node("strong","","Вложения"));
    data.files.forEach((name,index) => files.append(button(name,() => downloadAttachment(view,index,name),"button","file")));
    article.append(files);
  }
  reader.replaceChildren(article);
}

async function downloadAttachment(view,index,name) {
  try {
    const response = await request("attachment",{id:id(view.item),index},true);
    download(await response.blob(),name);
  } catch (error) { status(error.message); }
}

function download(blob,name) {
  const url = URL.createObjectURL(blob);
  const a = node("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url),2000);
}

async function letterAction(view,action,fields = {}) {
  try {
    applyData(await request(action,{id:id(view.item),...fields}));
    if (action === "move") {
      if (app.preview === view) app.preview = null;
      if (view.key) closeTab(view.key);
      renderReader();
    } else {
      if (action === "seen") view.item.unread = !fields.read;
      await loadLetter(view);
    }
    await loadList();
  } catch (error) { status(error.message); }
}

function letterActions(view) {
  showPalette("Действия с письмом", () => [["Действия",[
    {label:view.item.unread ? "Отметить прочитанным" : "Отметить непрочитанным",run:() => letterAction(view,"seen",{read:view.item.unread})},
    {label:"Переместить в папку",run:() => showPalette("Выбрать папку",query => [["Папки",
      app.data.accounts.find(account => account.address === view.item.address).folders
        .filter(folder => folder.name !== view.item.folder && matches(folder.label,query))
        .map(folder => ({label:folder.label,run:() => letterAction(view,"move",{destination:folder.name})}))]])},
    {label:"Добавить в категорию",run:() => showPalette("Выбрать категорию",query => [["Категории",
      app.data.categories.filter(category => matches(category,query)).map(category => ({label:category,run:() => letterAction(view,"tag",{category})}))]])},
    {label:"Переместить в корзину",run:() => letterAction(view,"move",{trash:true})},
  ]]]);
}

const matches = (source,query) => source.toLocaleLowerCase("ru").includes(query.toLocaleLowerCase("ru"));
let modal;
let modalBody;
function dialog(content, form = false) {
  if (modal.open) modal.close();
  modal.classList.toggle("form-overlay",form);
  modalBody.replaceChildren(...content);
  modal.showModal();
}

function showPalette(placeholder,populate,initialText = "") {
  const input = node("input","palette-input");
  input.placeholder = placeholder;
  input.setAttribute("aria-label",placeholder);
  input.value = initialText;
  const list = node("div","palette-results");
  const hint = node("div","palette-hint","↑ ↓  Выбрать     Enter  Открыть     Esc  Закрыть");
  let choices = [];
  let selected = 0;
  function choose(index) {
    if (!choices[index]) return;
    const run = choices[index].run;
    modal.close();
    run();
  }
  function highlight(next) {
    if (!choices.length) return;
    selected = (next + choices.length) % choices.length;
    const rows = [...list.querySelectorAll(".palette-choice")];
    rows.forEach((element,index) => element.classList.toggle("active",index === selected));
    rows[selected]?.scrollIntoView({block:"nearest"});
  }
  function update() {
    choices = [];
    list.replaceChildren();
    for (const [group,items] of populate(input.value.trim())) {
      if (!items.length) continue;
      list.append(node("div","palette-group",group));
      for (const choice of items) {
        const index = choices.push(choice) - 1;
        const row = button(choice.label,() => choose(index),"palette-choice");
        if (choice.detail) row.append(node("small","",choice.detail));
        list.append(row);
      }
    }
    if (!choices.length) list.append(node("p","empty","Совпадений нет."));
    highlight(0);
  }
  input.addEventListener("input",update);
  input.addEventListener("keydown",event => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      highlight(selected + (event.key === "ArrowDown" ? 1 : -1));
    } else if (event.key === "Enter") {
      event.preventDefault();
      choose(selected);
    }
  });
  dialog([input,list,hint]);
  update();
  input.focus();
  input.select();
}

function commandPalette() {
  const commands = [
    {label:"Написать письмо",detail:"Ctrl+N",run:() => compose()},
    {label:"Открыть настройки",run:settingsTab},
    {label:"Подключить ящик",run:() => accountDialog()},
    {label:"Обновить почту",detail:"F5",run:() => syncMessages()},
    {label:"Открыть входящие",run:() => changeScope({name:"Входящие"})},
    {label:"Открыть черновики",run:() => changeScope({name:"Черновики",drafts:true})},
  ];
  showPalette("Письма, папки и команды",query => {
    const onlyCommands = query.startsWith(">");
    const needle = onlyCommands ? query.slice(1).trim() : query;
    const commandResults = commands.filter(command => matches(command.label,needle));
    if (onlyCommands) return [["Команды",commandResults]];
    const folders = app.data.accounts.flatMap(account => account.folders.filter(folder => folder.name !== "INBOX").map(folder => ({
      label:folder.label,detail:account.address,run:() => changeScope({name:folder.label,address:account.address,folder:folder.name}),
    })));
    const navigation = [
      ...app.data.categories.map(category => ({label:category,detail:"Категория",run:() => changeScope({name:category,category})})),
      ...folders,
    ].filter(entry => matches(entry.label + " " + entry.detail,needle)).slice(0,7);
    if (!query) return [["Команды",commandResults],["Переход",navigation]];
    const mail = app.rows.filter(item => matches(item.subject + " " + item.sender,query)).slice(0,5)
      .map(item => ({label:item.subject,detail:senderName(item.sender),run:() => openLetter(item)}));
    mail.push({label:"Искать «" + query + "» в письмах",run:() => {
      app.query = query;
      activate("inbox");
      loadList();
    }});
    return [["Письма",mail],["Команды",commandResults],["Переход",navigation]];
  },app.query);
}

function field(label,control) {
  const wrapper = node("label","field");
  wrapper.append(node("span","",label),control);
  return wrapper;
}
function newInput(value = "") {
  const input = node("input");
  input.value = value;
  return input;
}
function confirmAction(title,description,run,verb = "Подтвердить") {
  const buttons = node("div","controls");
  buttons.append(button("Отмена",() => modal.close(),"button quiet"),button(verb,() => {
    modal.close();
    run();
  },"button primary"));
  dialog([node("h2","",title),node("p","dialog-note",description),buttons],true);
}
function newCategory() {
  const input = newInput();
  input.required = true;
  input.maxLength = 68;
  const form = node("form");
  const feedback = node("p","dialog-error");
  const buttons = node("div","controls");
  const save = node("button","button primary","Создать");
  save.type = "submit";
  buttons.append(button("Отмена",() => modal.close(),"button quiet"),save);
  form.append(field("Название",input),feedback,buttons);
  form.addEventListener("submit",async event => {
    event.preventDefault();
    try { applyData(await request("category",{name:input.value})); modal.close(); }
    catch (error) { feedback.textContent = error.message; }
  });
  dialog([node("h2","","Новая категория"),form],true);
  input.focus();
}

const domains = {
  "Mail.ru":["mail.ru","inbox.ru","list.ru","bk.ru","internet.ru","xmail.ru"],
  "Яндекс.Почта":["yandex.ru","ya.ru","yandex.com","yandex.kz","yandex.by","yandex.uz"],
  "Gmail":["gmail.com","googlemail.com"],
};
const passwordPages = {"Mail.ru":"https://account.mail.ru/user/2-step-auth/passwords/",
  "Яндекс.Почта":"https://id.yandex.ru/security/app-passwords","Gmail":"https://myaccount.google.com/apppasswords"};
function accountDialog(preferred = "") {
  if (app.data.demo) {
    const body = node("p","dialog-note","Эта вкладка использует демонстрационные письма. Для реального ящика запусти локальный сервер с параметром --real.");
    dialog([node("h2","","Подключить свой ящик"),body,button("Закрыть",() => modal.close())],true);
    return;
  }
  const form = node("form");
  const email = newInput();
  email.type = "email"; email.required = true; email.placeholder = "name@mail.ru"; email.autocomplete = "username";
  const provider = node("select");
  provider.required = true;
  provider.append(option("","Выбрать сервис"),...app.data.providers.map(name => option(name,name)));
  provider.value = preferred;
  const password = newInput();
  password.required = true; password.type = "password"; password.autocomplete = "off";
  const note = node("p","dialog-note","Настройки серверов заполняются автоматически.");
  const error = node("p","dialog-error");
  const buttons = node("div","controls");
  const getPassword = node("a","button quiet","Создать пароль");
  getPassword.target = "_blank"; getPassword.rel = "noreferrer";
  const imap = node("a","button quiet","Настройки IMAP");
  imap.href = "https://mail.yandex.ru/?dpda=yes"; imap.target = "_blank"; imap.rel = "noreferrer";
  const submit = node("button","button primary","Подключить");
  submit.type = "submit";
  const oauth = button("Войти через Яндекс",() => connectYandex(email.value,error),"button");
  buttons.append(getPassword,imap,oauth,button("Отмена",() => modal.close(),"button quiet"),submit);
  form.append(field("Адрес",email),field("Сервис",provider),field("Пароль приложения",password),note,error,buttons);
  function updateHelp() {
    getPassword.hidden = !passwordPages[provider.value];
    if (passwordPages[provider.value]) getPassword.href = passwordPages[provider.value];
    imap.hidden = provider.value !== "Яндекс.Почта";
    oauth.hidden = !app.data.yandexOAuth || (provider.value && provider.value !== "Яндекс.Почта");
    if (provider.value === "Яндекс.Почта") note.textContent = "Для входа по паролю разрешите IMAP и создайте пароль типа «Почта».";
    else if (provider.value === "Mail.ru") note.textContent = "Для пароля приложения выберите «Полный доступ к Почте».";
    else if (provider.value === "Gmail") note.textContent = "Пароли приложения доступны при включённой двухэтапной аутентификации.";
    else note.textContent = "Настройки серверов заполняются автоматически.";
  }
  email.addEventListener("input",() => {
    const domain = email.value.split("@").at(-1).trim().toLowerCase();
    const match = Object.entries(domains).find(([,list]) => list.includes(domain));
    if (match) provider.value = match[0];
    updateHelp();
  });
  provider.addEventListener("change",updateHelp);
  form.addEventListener("submit",async event => {
    event.preventDefault();
    submit.disabled = true;
    submit.textContent = "Проверяю…";
    error.textContent = "";
    try {
      applyData(await request("connect",{address:email.value,provider:provider.value,password:password.value}));
      password.value = "";
      modal.close();
      await syncMessages();
    } catch (failure) { error.textContent = failure.message; }
    finally { submit.disabled = false; submit.textContent = "Подключить"; }
  });
  updateHelp();
  dialog([node("h2","","Подключить ящик"),form],true);
  email.focus();
}

async function connectYandex(address,error) {
  const browser = window.open("about:blank","_blank","width=820,height=740");
  if (!browser) { error.textContent = "Разрешите открыть окно входа в браузере."; return; }
  browser.opener = null;
  try {
    const start = await request("oauth-start",{address});
    browser.location.replace(start.url);
    error.textContent = "Подтвердите доступ в браузере.";
    while (modal.open && error.isConnected) {
      await new Promise(resolve => setTimeout(resolve,1000));
      const result = await request("oauth-status",{job:start.job});
      if (result.error) throw Error(result.error);
      if (result.address) {
        applyData(await request("state"));
        modal.close();
        return syncMessages();
      }
    }
    await request("oauth-cancel",{job:start.job});
  } catch (failure) { error.textContent = failure.message; }
}

let draftSequence = 0;
function compose(draft = {},draftId = null) {
  if (!app.data.accounts.length) return accountDialog();
  const existing = draftId === null ? null : app.tabs.find(tab => tab.draftId === draftId);
  if (existing) return activate(existing.key);
  const tab = {key:"compose-" + ++draftSequence,name:draft.subject || "Новое письмо",type:"draft",draftId,
    draft:{address:app.address || app.data.accounts[0].address,recipient:"",subject:"",body:"",files:[],...draft}};
  app.tabs.push(tab);
  activate(tab.key);
}

function respond(view,forward) {
  const {item,data} = view;
  const prefix = forward ? "Fwd: " : "Re: ";
  const subject = item.subject.toLowerCase().startsWith(prefix.toLowerCase()) ? item.subject : prefix + item.subject;
  compose({address:item.address,recipient:forward ? "" : data.replyTo,
    subject,body:"\n\n" + item.sender + ":\n" + data.body.split("\n").map(line => "> " + line).join("\n"),
    reply_to:forward ? "" : item.message_id,forward:forward ? id(item) : null,
    forwardNames:forward ? data.files : [],forwardFiles:forward ? data.files.map((_,index) => index) : []});
}

async function saveDraft(tab) {
  clearTimeout(tab.saveTimer);
  if (tab.sendPending) return;
  const cached = tab.draft;
  if (!tab.draftId && !cached.recipient && !cached.subject && !cached.body && !cached.files.length && !cached.forwardFiles?.length) return;
  tab.saving = (tab.saving || Promise.resolve()).catch(() => {}).then(async () => {
    const result = await request("draft",{key:tab.draftId,draft:cached});
    tab.draftId = result.key;
  });
  await tab.saving;
}
function queueSave(tab) {
  clearTimeout(tab.saveTimer);
  tab.saveTimer = setTimeout(() => saveDraft(tab).catch(error => status(error.message)),700);
}

function drawEditor(reader,tab) {
  const article = node("article","editor");
  const form = node("form");
  const sender = node("select");
  sender.append(...app.data.accounts.map(account => option(account.address,account.address)));
  sender.value = tab.draft.address;
  const recipient = newInput(tab.draft.recipient);
  recipient.required = true;
  const subject = newInput(tab.draft.subject);
  const body = node("textarea");
  body.value = tab.draft.body;
  body.rows = 10;
  for (const [control,name] of [[sender,"address"],[recipient,"recipient"],[subject,"subject"],[body,"body"]]) {
    control.addEventListener("input",() => {
      tab.draft[name] = control.value;
      if (name === "subject") { tab.name = control.value || "Новое письмо"; renderTabs(); }
      queueSave(tab);
    });
  }
  const files = node("div","editor-files");
  const fileInput = node("input");
  fileInput.type = "file"; fileInput.multiple = true; fileInput.hidden = true;
  const feedback = node("p","dialog-error");
  function renderFiles() {
    files.textContent = [...tab.draft.files.map(file => file[0]),...(tab.draft.forwardNames || [])].join(" · ");
  }
  renderFiles();
  fileInput.addEventListener("change",async () => {
    const filesToAdd = [...fileInput.files];
    if (tab.draft.files.reduce((sum,file) => sum + file[1].length * 0.75,0) + filesToAdd.reduce((sum,file) => sum + file.size,0) > 18 * 1024 * 1024) {
      feedback.textContent = "Общий размер вложений превышает 18 МБ.";
      return;
    }
    for (const file of filesToAdd) {
      const encoded = await new Promise((resolve,reject) => {
        const reader = new FileReader();
        reader.addEventListener("load",() => resolve(reader.result.split(",")[1]));
        reader.addEventListener("error",reject);
        reader.readAsDataURL(file);
      });
      tab.draft.files.push([file.name,encoded]);
    }
    renderFiles();
    queueSave(tab);
  });
  const controls = node("div","controls");
  const send = node("button","button primary","Отправить");
  send.type = "submit";
  controls.append(send,button("Прикрепить",() => fileInput.click(),"button","file"),
    button("Убрать вложения",() => {
      tab.draft.files = [];tab.draft.forwardNames = [];tab.draft.forwardFiles = [];fileInput.value = "";
      renderFiles();queueSave(tab);
    },"button quiet"),
    button("Удалить черновик",() => confirmAction("Удалить черновик?", "Черновик будет удалён с этого компьютера.",
      async () => {
        clearTimeout(tab.saveTimer);
        await tab.saving;
        if (tab.draftId) await request("draft",{key:tab.draftId,remove:true,draft:{}});
        tab.type = "";
        await closeTab(tab.key);
        if (app.scope.drafts) loadList();
      },"Удалить"),"button quiet"));
  form.append(field("От",sender),field("Кому",recipient),field("Тема",subject),field("Текст письма",body),
    fileInput,files,feedback,controls);
  form.addEventListener("submit",async event => {
    event.preventDefault();send.disabled = true;feedback.textContent = "";
    try {
      await saveDraft(tab);
      tab.sendPending = true;
      const response = await request("send",{key:tab.draftId,draft:tab.draft});
      tab.type = "";
      await closeTab(tab.key);
      status(response.message);
      if (app.scope.drafts) loadList();
    } catch (error) { feedback.textContent = error.message; }
    finally { tab.sendPending = false;send.disabled = false; }
  });
  article.append(node("h2","",tab.name),form);
  reader.replaceChildren(article);
}

function settingsTab() {
  if (!app.tabs.some(tab => tab.key === "settings")) app.tabs.push({key:"settings",name:"Настройки",type:"settings"});
  activate("settings");
}
function showSettings(reader) {
  const article = node("article","settings");
  article.append(node("h2","","Настройки"),node("h3","","Рабочая область"));
  const controls = node("div","settings-grid");
  for (const [label,name] of [["Тёмная тема","theme"],["Показывать папки","nav"],["Панель чтения","preview"],["Плотный список писем","compact"]]) {
    const check = newInput(); check.type = "checkbox";
    check.checked = name === "theme" ? preferences.theme === "dark" : preferences[name];
    check.addEventListener("change",() => {
      preferences[name] = name === "theme" ? (check.checked ? "dark" : "light") : check.checked;
      saveView();applyView();
    });
    const row = node("label","settings-row");
    row.append(node("span","",label),check);
    controls.append(row);
  }
  article.append(controls,node("h3","","Локальные данные"));
  const size = node("div","settings-row");
  size.append(node("span","","Размер кэша"),node("span","mail-meta",(app.data.cacheSize / 1048576).toFixed(2) + " МБ"));
  const limit = newInput(app.data.cacheLimit);limit.type = "number";limit.min = "1";limit.max = "32768";
  const cache = node("div","settings-row");
  cache.append(field("Лимит кэша, МБ",limit),button("Применить",() => updateCache(Number(limit.value))));
  article.append(size,cache,button("Очистить кэш",() => confirmAction("Очистить кэш?",
    "Локальные копии писем будут удалены. Черновики и категории сохранятся.",() => updateCache(null),"Очистить")));
  article.append(node("h3","","Правила сортировки"));
  const rows = node("div","settings-grid");
  for (const [sender, category] of Object.entries(app.data.rules)) {
    const row = node("div","settings-row");
    row.append(node("span","",sender + " → " + category),button("Удалить",async () => {
      applyData(await request("delete-rule",{sender}));renderReader();
    },"button quiet"));
    rows.append(row);
  }
  if (!rows.childElementCount) rows.append(node("p","dialog-note","Сохранённых правил пока нет."));
  const actions = node("div","controls");
  actions.append(button("Экспорт категорий и правил",async () => {
    try { download(new Blob([JSON.stringify(await request("export",{}),null,2)],{type:"application/json"}),"multipost-rules.json"); }
    catch (error) { status(error.message); }
  }),button("Импорт",() => $("#import-file").click()));
  article.append(rows,actions);
  reader.replaceChildren(article);
}

async function updateCache(limit) {
  try {
    applyData(await request("cache",{limit}));
    if (limit === null) app.preview = app.selected = null;
    renderReader();
    await loadList();
    status("Кэш обновлён");
  } catch (error) { status(error.message); }
}

function connectSplitter(selector,preference) {
  const splitter = $(selector);
  splitter.addEventListener("pointerdown",event => {
    splitter.setPointerCapture(event.pointerId);
    splitter.classList.add("dragging");
    const start = event.clientX, startWidth = preferences[preference];
    function move(current) {
      const min = preference === "navWidth" ? 155 : 260;
      const max = preference === "navWidth" ? 340 : Math.min(570,innerWidth - 360);
      preferences[preference] = Math.min(max,Math.max(min,startWidth + current.clientX - start));
      applyView();
    }
    function end() {
      splitter.classList.remove("dragging");
      splitter.removeEventListener("pointermove",move);
      splitter.removeEventListener("lostpointercapture",end);
      saveView();
    }
    splitter.addEventListener("pointermove",move);
    splitter.addEventListener("lostpointercapture",end);
  });
}

export function startWorkspace(renderer) {
views = renderer;
modal = $("#overlay");
modalBody = $("#dialog-content");
document.querySelectorAll("[data-icon]").forEach(element => element.append(glyph(element.dataset.icon).firstElementChild));
modal.addEventListener("click",event => {
  if (event.target === modal) modal.close();
});
$("#command-trigger").onclick = $("#rail-search").onclick = commandPalette;
$("#compose").onclick = () => compose();
$("#settings").onclick = settingsTab;
$("#add-account").onclick = () => accountDialog();
$("#sync").onclick = () => syncMessages();
$("#more").onclick = () => syncMessages(true,false);
$("#accounts").onchange = event => {
  app.address = event.target.value;
  changeScope({name:"Входящие"});
};
$("#nav-toggle").onclick = () => {
  if (matchMedia("(max-width:670px)").matches) return $(".body").classList.toggle("mobile-nav");
  preferences.nav = !preferences.nav;
  saveView();
  applyView();
};
for (const selector of ["#unread","#with-files"]) {
  $(selector).onclick = event => {
    const button = event.currentTarget;
    button.setAttribute("aria-pressed",String(button.getAttribute("aria-pressed") !== "true"));
    updateList();
  };
}
$("#period").onchange = updateList;
$("#import-file").onchange = async event => {
  const file = event.target.files[0];
  if (file) {
    try {
      applyData(await request("import",JSON.parse(await file.text())));
      renderReader();
      status("Настройки импортированы");
    } catch (error) { status(error.message); }
    event.target.value = "";
  }
};
document.addEventListener("keydown",event => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    if (app.data) commandPalette();
  } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "n" && !modal.open) {
    event.preventDefault();
    if (app.data) compose();
  } else if (event.key === "F5" && !modal.open && app.data) {
    event.preventDefault();
    syncMessages();
  } else if (event.altKey && event.key.toLowerCase() === "w" && !modal.open) {
    event.preventDefault();
    closeTab(app.active);
  } else if (event.key === "Escape" && !modal.open && app.mobileReading) activate("inbox");
});
connectSplitter("#nav-split","navWidth");
connectSplitter("#read-split","listWidth");
applyView();
renderTabs();
renderReader();
request("state").then(async data => {
  applyData(data);
  status(data.demo ? "Демонстрационные ящики" : "Готово");
  await loadList(true);
  if (!data.demo && data.accounts.length) {
    syncMessages();
    setInterval(() => syncMessages(false,false),180000);
  }
}).catch(error => status(error.message));
}
