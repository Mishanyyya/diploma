import { installTabMotion } from "./tab-motion.js";
import { createNotices } from "./notices.js";
import { extensions } from "./extensions.js";
import { cachedImage, clearImages, imageBytes } from "./image-cache.js";
import { calendarView, scheduleMail, focusDate, watchCalendar } from "./calendar.js";
import { applyAppearance, appearanceEditor } from "./appearance.js";
"use strict";

export const icons = {
  spam:'<path d="M8 3h8l5 5v8l-5 5H8l-5-5V8zM12 7v6M12 16v1"/>',
  threads:'<path d="M5 4h12v10H9l-5 4V5zM10 17h6l4 4V8"/>',
  clock:'<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>',
  extensions:'<path d="M3 4h7v7H3zM3 14h7v7H3zM13 14h7v7h-7zM17 2l5 5-5 5-5-5z"/>',
  bell:'<path d="M5 10a7 7 0 0 1 14 0c0 5 2 6 2 7H3c0-1 2-2 2-7M10 21h4"/>',
  flag:'<path d="M5 21V4m0 1c5-4 9 4 14 0v10c-5 4-9-4-14 0"/>',
  filter:'<path d="M4 6h16M7 12h10m-7 6h4"/><circle cx="7" cy="6" r="1"/><circle cx="15" cy="12" r="1"/>',
  clip:'<path d="m8 13 6-6a3 3 0 0 1 4 4l-8 8a4 4 0 0 1-6-6l8-8"/><path d="m8 13-1 1a1 1 0 0 0 2 2l7-7"/>',
  pencil:'<path d="m4 20 4-1L20 7l-4-4L4 15zM13 6l4 4"/>',
  select:'<rect x="4" y="4" width="16" height="16" rx="3"/><path d="m8 12 3 3 5-6"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18m-14 4h3m3 0h3"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m4 7 8 6 8-6"/>',
  search: '<circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 5 5"/>',
  refresh: '<path d="M20 10a8 8 0 1 0-1 7M20 5v5h-5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  settings: '<path d="m9 3-.7 2.2-2 .9-2.1-.5-2 3.4 1.5 1.7v2.6L2.2 15l2 3.4 2.1-.5 2 .9L9 21h4l.7-2.2 2-.9 2.1.5 2-3.4-1.5-1.7v-2.6L19.8 9l-2-3.4-2.1.5-2-.9L13 3z"/><circle cx="11" cy="12" r="3"/>',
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
const preferences = stored("view", {theme:"light", nav:true, preview:true, compact:false, navWidth:236, listWidth:370});
if (!stored("design-v2",false)) {
  preferences.theme = "light";
  preferences.compact = false;
  persist("view",preferences);
  persist("design-v2",true);
}
const expanded = stored("expanded", {});
let views;
let notices;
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
  if (!navigator.onLine && ["send","sync","search","connect","move","seen"].includes(action)) throw Error("Нет сети. Действие не выполнено. Повторите после подключения.");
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
function parameters() { return {address:app.address, folder:app.scope.folder, sent:app.scope.sent, dialogues:app.scope.dialogues, spam:app.scope.spam, category:app.scope.category, queue:app.scope.queue, query:app.query}; }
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
const modules=extensions(preferences,async(id,enabled)=>{
  saveView();
  if(id==="images" && !enabled) await clearImages();
  if(id==="threads" && !enabled && app.scope.dialogues) app.scope={name:"Входящие",address:app.address};
  applyView();
  updateList();
  updateSidebar();
});
function applyView() {
  $("#threads").hidden=!modules.enabled("threads");
  $("#threads").setAttribute("aria-pressed",String(app.active==="inbox" && !!app.scope.dialogues));
  $("#extensions").setAttribute("aria-pressed",String(app.active==="settings" && settingsSection==="extensions"));
  document.documentElement.dataset.theme = preferences.theme;
  applyAppearance();
  document.documentElement.style.setProperty("--nav-width", preferences.navWidth + "px");
  document.documentElement.style.setProperty("--list-width", preferences.listWidth + "px");
  $(".body").classList.toggle("nav-hidden", !preferences.nav);
  $(".panes").classList.toggle("preview-hidden", !preferences.preview && app.active === "inbox");
  $(".panes").classList.toggle("mobile-reader", app.mobileReading);
  document.documentElement.classList.toggle("roomy", !preferences.compact);
  document.documentElement.dataset.messageStyle = preferences.messageStyle || "cards";
  document.documentElement.dataset.messageLines = preferences.messageLines || "3";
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
    ...(entry[0] === "category" ? [
      {label:"Настроить фильтр и теги",run:()=>newCategory(entry[1])},
      {label:"Удалить категорию",run:()=>deleteCategory(entry[1])}
    ] : []),
    {label:isPinned ? "Открепить" : "Закрепить",run:async () => {
      try { applyData(await request("pin",{entry})); }
      catch (error) { status(error.message); }
    }},
  ]]]);
}
function folderGlyph(folder) {
  if (folder.name === "INBOX") return "inbox";
  if (folder.flags.some(flag=>/^\\?(junk|spam)$/i.test(flag)) || /(^|[/\\.])(спам|spam|junk|junk e-?mail|нежелательная почта)$/i.test(folder.label)) return "spam";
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

const hiddenServices = new Set(stored("hidden-services",[]));
function setServiceVisible(provider,visible) {
  if (visible) hiddenServices.delete(provider); else hiddenServices.add(provider);
  persist("hidden-services",[...hiddenServices]);
  updateSidebar();
  if (settingsSection === "accounts" && app.active === "settings") renderReader();
}
function accountMenu(account) {
  showPalette(account.label || account.address,()=>[["Ящик",[
    {label:"Переименовать ящик",run:()=>renameAccount(account)},
    {label:"Фильтры этого ящика",run:()=>accountRules(account.address)},
    {label:"Скрыть все ящики сервиса «"+account.provider+"»",run:()=>setServiceVisible(account.provider,false)},
    {label:"Настройки почтовых ящиков",run:()=>settingsTab("accounts")}
  ]]]);
}
function updateSidebar() {
  const sidebar = $("#sidebar");
  if (views) return views.sidebar(sidebar,{
    app, expanded, persist, changeScope, selectAccount, showPinMenu, folderGlyph, accountDialog, newCategory, hiddenServices,accountMenu,
    renameAccount,deleteCategory,openRules:()=>settingsTab("rules"), accountSettings:()=>settingsTab("accounts"),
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

function selectAccount(address) {
  if(app.scope.drafts) return changeScope({name:"Входящие",address},true);
  const active = app.data.accounts.find(a=>a.address===address);
  const sameFolder = !app.scope.folder || (active ? active.folders.some(f=>f.name===app.scope.folder) : app.scope.folder==="INBOX");
  return changeScope(sameFolder ? {...app.scope,address} : {name:"Входящие",address},true);
}
function updateAccountSwitch() {
  const menu = $("#account-menu");
  const trigger = $("#accounts");
  const label = app.address || "Все ящики";
  $("#account-label").textContent = app.data.accounts.find(a=>a.address===app.address)?.label || label;
  trigger.title = label;
  trigger.setAttribute("aria-label","Выбор ящика: " + label);
  menu.replaceChildren();
  for (const account of [{address:"",provider:"Все ящики"},...app.data.accounts]) {
    const active = app.address === account.address;
    const row = button("",() => {
      menu.hidePopover();
      trigger.focus();
      selectAccount(account.address);
    },"account-choice",account.address ? "mail" : "inbox");
    const caption = node("span","account-caption");
    caption.append(node("strong","",account.label || account.address || "Все ящики"));
    if (account.address) caption.append(node("small","",account.label ? account.address : account.provider));
    row.setAttribute("aria-pressed",String(active));
    row.append(caption);
    if (active) row.append(node("span","account-check","✓"));
    menu.append(row);
  }
  menu.append(button("Подключить ящик",() => { menu.hidePopover(); accountDialog(); },"account-add","plus"));
}
function applyData(data) {
  app.data = data;
  updateAccountSwitch();
  $("#demo-scenarios").hidden = !data.demo;
  const failures = data.accounts.filter(a=>a.sync?.error).length;
  $("#sync-state").dataset.error = String(failures>0);
  $("#mode-label").textContent = failures ? "Сбой ящиков: "+failures : "Состояние ящиков";
  updateSidebar();
  if (app.active === "settings" && settingsSection === "accounts") renderReader();
}

async function changeScope(scope, preserveSearch = false) {
  $("#app .body").classList.remove("mobile-nav");
  if (scope.address !== undefined) {
    app.address = scope.address;
  } else if (scope.category) {
    app.address = "";
  }
  app.scope = scope;
  updateAccountSwitch();
  if (!preserveSearch) {
    app.query = "";
    for (const selector of ["#unread","#with-files"]) $(selector).setAttribute("aria-pressed","false");
    $("#period").value="0";
    for(const k of ["sender","recipient","folder","after","before"]) listFilter[k]="";
  }
  selectedRows.clear();
  app.active = "inbox";
  app.mobileReading = false;
  app.selected = app.preview = null;
  applyView();
  updateSidebar();
  renderTabs();
  renderReader();
  await loadList();
  if (!app.data.demo && app.scope === scope && !scope.drafts && !scope.queue && !app.query && navigator.onLine) {
    await syncMessages(false,false,Boolean(scope.category));
  }
}

const selectedRows = new Set();
const listFilter = {sender:"",recipient:"",folder:"",after:"",before:"",threads:false};
function listOptions() {
  const form=node("form");
  const inputs = {};
  for (const [k,label] of [["sender","Отправитель"],["recipient","Получатель"],["folder","Папка (имя IMAP)"],["after","С даты"],["before","По дату"]]) {
    const input=newInput(listFilter[k]); if(k==="after"||k==="before") input.type="date";
    inputs[k]=input;form.append(field(label,input));
  }
  const threads=newInput();threads.type="checkbox";threads.checked=listFilter.threads;
  const period=$("#period").cloneNode(true);
  period.removeAttribute("id");period.hidden=false;period.value=$("#period").value;
  const submit=node("button","button primary","Применить");submit.type="submit";
  form.append(field("Период",period),field("Группировать ответы в переписки",threads),node("p","dialog-note","Фильтры применяются к загруженному списку или результатам поиска. Область поиска выбирается в меню ящиков."),submit,button("Сбросить",()=>{
    for (const k of Object.keys(inputs)) inputs[k].value="";threads.checked=false;period.value="0";form.requestSubmit();
  }));
  form.onsubmit=e=>{e.preventDefault();for(const [k,input] of Object.entries(inputs)) listFilter[k]=input.value.trim().toLowerCase();listFilter.threads=threads.checked;$("#period").value=period.value;modal.close();updateList();};
  dialog([node("h2","","Отбор и вид писем"),form],true);
}
function filtered() {
  const unread = $("#unread").getAttribute("aria-pressed") === "true";
  const files = $("#with-files").getAttribute("aria-pressed") === "true";
  const days = Number($("#period").value);
  const oldest = days ? Date.now() / 1000 - days * 86400 : 0;
  const rows=app.rows.filter(item => {
    const date=new Date(item.date*1000).toLocaleDateString("sv-SE");
    return (!unread || item.unread) && (!files || item.attachment) && (!oldest || item.date >= oldest)
      && ["sender","recipient","folder"].every(k=>(item[k] || "").toLowerCase().includes(listFilter[k]))
      && (!listFilter.after || date>=listFilter.after) && (!listFilter.before || date<=listFilter.before);
  });
  if (!app.scope.dialogues) return rows;
  const groups=new Map();
  for (const item of rows) {
    if (item.dialogue==null) continue;
    const previous=groups.get(item.dialogue);
    if (!previous || (previous.folder!=="INBOX" && item.folder==="INBOX")) groups.set(item.dialogue,item);
  }
  return [...groups.values()];
}

let bulkBusy=false;
function bulkTools(rows) {
  const host=$("#bulk-tools");
  host.hidden=!app.bulk || app.scope.drafts;
  const items=rows.filter(m=>selectedRows.has(key(m)));
  const choose=button("Все",()=>{for(const m of rows)selectedRows.add(key(m));updateList();},"chip");
  const run=async(action,fields)=>{
    if(bulkBusy)return;
    bulkBusy=true;updateList();
    const failures=[];
    try {
      for (const item of items) {
        try {await request(action,{id:id(item),...fields});selectedRows.delete(key(item));}
        catch(error){failures.push(error.message);}
      }
      if(action==="move" && app.preview && items.some(m=>key(m)===key(app.preview.item))) app.preview=null;
      await loadList();renderReader();status(failures.length ? "Ошибок: "+failures.length+" — "+failures[0] : "Обработано писем: "+items.length);
    } finally {bulkBusy=false;updateList();}
  };
  host.replaceChildren(node("span","mail-meta",String(items.length)),choose,
    button("Прочитано",()=>run("seen",{read:true}),"chip"),
    button("В корзину",()=>confirmAction("Переместить в корзину?", "Выбрано писем: "+items.length,()=>run("move",{trash:true})),"chip"),
    button("В папку",()=>{
      const accounts=app.data.accounts.filter(a=>items.some(i=>i.address===a.address));
      const folders=(accounts[0]?.folders || []).filter(f=>accounts.every(a=>a.folders.some(x=>x.name===f.name)) && items.every(i=>i.folder!==f.name));
      showPalette("Общая папка назначения",q=>[["Папки",folders.filter(f=>matches(f.label,q)).map(f=>({label:f.label,run:()=>run("move",{destination:f.name})}))]]);
    },"chip"));
  for(const b of host.querySelectorAll("button")) b.disabled=bulkBusy || (b!==choose && !items.length);
}

function updateList() {
  const list = $("#message-list");
  $("#bulk-mode").hidden = !!app.scope.drafts;
  const account = app.data?.accounts.find(a=>a.address===app.address);
  const scopeLabel = account?.label || account?.address || "Все ящики";
  $("#scope-description").textContent = scopeLabel;
  $("#search-label").textContent = app.query || "Поиск — " + scopeLabel;
  $("#scope-title").textContent = app.query ? "Результаты поиска" : app.scope.name;
  const info = $("#search-state");
  const failures = (app.data?.accounts || []).filter(a=>a.sync?.error && (!app.address || app.address===a.address));
  info.textContent = [app.query,app.query && app.remote,!navigator.onLine && "Офлайн — локальные письма",failures.length && "Список неполный: "+failures.map(a=>a.address).join(", ")].filter(Boolean).join(" — ");
  info.title = failures.map(a=>a.sync.error).join("\n");
  info.hidden = !info.textContent;
  $("#more").hidden = !app.hasOlder || !!app.query || !!app.scope.drafts;
  if (views) {
    const rows = app.scope.drafts ? app.drafts : filtered();
    $("#message-count").textContent = rows.length;
    bulkTools(rows);
    return views.messages(list,{app,rows,messageKey:key,shortDate,senderName,preview,openLetter,compose,threads:listFilter.threads && !app.scope.dialogues,selectedRows,toggle:item=>{
      const k=key(item);if(selectedRows.has(k))selectedRows.delete(k);else selectedRows.add(k);updateList();
    }});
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
      app.remote = response.errors.length ? "неполный поиск — "+response.errors.join(" — ") : "включая сервер";
      if (response.errors.length) status(response.errors[0]);
      updateList();
    }
  } catch (error) {
    if (generation === app.generation) status(error.message);
  } finally {
    if (generation === app.generation) app.loading = false;
  }
}

async function syncMessages(older = false, catalog = true, background = false) {
  if (!background && (app.scope.drafts || app.query)) return loadList();
  if (app.syncing) return;
  app.syncing = true;
  const generation = app.generation;
  status("Почта обновляется…");
  try {
    const response = await request("sync",{...(background ? {} : parameters()),older,catalog});
    if (response.state) applyData(response.state);
    for (const [address,count] of Object.entries(response.newCounts || {})) {
      if (count && preferences.inAppAlerts?.[address]!==false)
        notices.add("inbox","Новых непрочитанных писем: "+count,address,preferences.notifications?.[address]);
    }
    for (const message of response.errors || []) {
      const account=app.data.accounts.find(a=>message.startsWith(a.address+": "));
      notices.add("sync",account ? message.slice(account.address.length+2) : message,account?.address);
    }
    const sameScope = generation === app.generation &&
      (!background || !(app.scope.dialogues || app.scope.folder || app.scope.sent || app.scope.spam || app.address || app.scope.category || app.scope.queue || app.scope.drafts || app.query));
    if (sameScope) {
      app.rows = response.items;
      app.hasOlder = response.more;
      updateList();
    } else if (!app.scope.drafts && !app.query) {
      // Sync may have filled the cache while another folder or category was open.
      await loadList();
    } else {
      updateList();
    }
    status(response.errors?.[0] || "Почта обновлена");
  } catch (error) { status(error.message);notices.add("sync",error.message); }
  finally { app.syncing = false; }
}

function tabDetail(tab) {
  const item = tab.item;
  return item ? [item.sender,item.address,longDate(item.date)].join(" — ") : "";
}
function pickTab() {
  showPalette("Найти вкладку по теме, отправителю или ящику",query=>[["Открытые вкладки",
    app.tabs.map(tab=>({
      label:(tab.key===app.active ? "✓ " : "")+(tab.name || "Без темы"),
      detail:tabDetail(tab),run:()=>activate(tab.key),tabChoice:true
    })).filter(choice=>matches(choice.label+" "+choice.detail,query))
  ]]);
}
function revealTab() {
  const strip = $("#tabs");
  const active = strip.querySelector('[aria-selected="true"]');
  if (!active || strip.querySelector(".tab-dragging")) return;
  const left = active.offsetLeft, right = left+active.offsetWidth;
  if (left<strip.scrollLeft) strip.scrollTo({left,behavior:"instant"});
  else if (right>strip.scrollLeft+strip.clientWidth) strip.scrollTo({left:right-strip.clientWidth,behavior:"instant"});
}
function renderTabs() {
  const strip = $("#tabs");
  $("#calendar").setAttribute("aria-pressed",String(app.active==="calendar"));
  $("#tab-picker").hidden = app.tabs.length<2;
  if (views) {
    views.tabs(strip,{app,activate,closeTab,tabDetail});
    revealTab();
    return;
  }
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
  const tab = app.tabs.find(tab=>tab.key===tabKey);
  if (!tab) return;
  app.active = tabKey;
  if (app.data) updateSidebar();
  app.mobileReading = tabKey !== "inbox";
  $(".panes").classList.toggle("settings-open",["settings","calendar"].includes(tabKey));
  renderTabs();
  renderReader();
  applyView();
}

async function closeTab(tabKey) {
  if (tabKey === "inbox") return;
  const index = app.tabs.findIndex(tab => tab.key === tabKey);
  if (index < 0) return;
  const tab = app.tabs[index];
  if (tab.type === "draft" && tab.sendPending) {status("Дождитесь результата или отмените отправку в редакторе.");return;}
  if (tab.type === "draft") {
    try { await saveDraft(tab); }
    catch (error) { status(error.message); return; }
  }
  if (tab.inlineView?.inlineDraft===tab) tab.inlineView.inlineDraft=null;
  app.tabs.splice(index,1);
  if (app.active === tabKey) activate(app.tabs.slice(0,index).at(-1)?.key || "inbox");
  else { renderTabs(); renderReader(); }
}

async function preview(item, mobile = true) {
  app.selected = key(item);

  app.preview = {item,loading:true,showConversation:!!app.scope.dialogues};
  activate("inbox");
  app.mobileReading = mobile;
  applyView();
  updateList();
  await loadLetter(app.preview);
}

async function openLetter(item) {
  const tabKey = key(item);
  const existing = app.tabs.find(tab => tab.key === tabKey);
  if (existing) {
    if(app.scope.dialogues) existing.showConversation=true;
    return activate(tabKey);
  }
  const tab = {key:tabKey,name:item.subject,type:"mail",item,loading:true,showConversation:!!app.scope.dialogues};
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
  $(".panes").classList.toggle("settings-open",["settings","calendar"].includes(app.active));
  renderTab($("#reader"),app.tabs.find(tab=>tab.key===app.active));
}

function renderTab(reader,tab) {
  const view = tab.type === "mail" ? tab : app.preview;
  if (views && (tab.type === "calendar" || tab.type === "settings" || tab.type === "draft" || !view || view.loading || view.error)) views.clear(reader);
  if (tab.type === "calendar") return calendarView(reader,{node,button,field,dialog,modal,download,status,confirmAction,openSource});
  if (tab.type === "settings") return showSettings(reader);
  if (tab.type === "draft") return drawEditor(reader,tab);
  if (!view) return reader.replaceChildren(node("p","empty","Выберите письмо"));
  if (view.loading || view.error) return reader.replaceChildren(node("p","empty",view.loading ? "Загрузка письма…" : view.error));
  drawLetter(reader,view);
}

function planEvent(view) {
  scheduleMail(view,{node,button,field,dialog,modal,status,calendarTab});
}

function openSource(source) {
  if (!app.data.accounts.some(account=>account.address===source.address)) {
    status("Для просмотра письма подключите ящик "+source.address);
    return;
  }
  openLetter(app.rows.find(item=>key(item)===key(source)) || {...source});
}

function drawLetter(reader,view) {
  if (views) return views.letter(reader,{
    retryCopy:async item=>{
      const result=await request("retry-sent-copy",{id:id(item)});
      status(result.message);
      await loadList();
      const replacement=app.rows.find(row=>row.address===item.address && row.message_id===item.message_id && !row.localSent);
      if(replacement && view.item===item) view.item=replacement;
      view.threadRevision=(view.threadRevision || 0)+1;
      renderReader();
      return result.message;
    },
    readingTime:modules.enabled("reading"),
    view,senderName,initial,longDate,respond,planEvent,letterActions,letterAction,archiveLetter,downloadAttachment,fetchAttachment,
    account:app.data.accounts.find(a=>a.address===view.item.address),
    openLetter,loadConversation,loadConversationLetter,startInlineReply,mountInlineReply,closeTab,activate,demo:app.data.demo,
  });
  const {item,data} = view;
  const article = node("article","letter");
  const title = node("h2","",item.subject);
  const meta = node("div","letter-meta");
  const avatar = node("span","avatar",initial(senderName(item.sender)));
  const contact = node("div");
  contact.append(node("div","correspondent",senderName(item.sender)),
    node("div","mail-meta",(data.replyTo || item.sender) + " — " + item.address));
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
    article.append(node("p","mail-meta",data.tags.join(" — ")));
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

async function fetchAttachment(view,index) {
  const identity=id(view.item);
  const load=async()=> (await request("attachment",{id:identity,index},true)).blob();
  return modules.enabled("images") ? cachedImage([...identity,index],Math.min(48,app.data.cacheLimit),load) : load();
}

async function downloadAttachment(view,index,name) {
  try {
    const response = await request("attachment",{id:id(view.item),index},true);
    if (app.data.demo && /\.txt$/i.test(name)) {
      dialog([node("h2","",name),node("pre","demo-attachment",await response.text()),button("Закрыть",()=>modal.close())],true);
    } else download(await response.blob(),name);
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

function archiveLetter(view) {
  const folders = app.data.accounts.find(a=>a.address===view.item.address)?.folders || [];
  const archive = folders.find(f=>f.flags?.includes("\\archive") || /^(archive|архив)$/i.test(f.label));
  if (!archive || archive.name===view.item.folder) return status(archive ? "Письмо уже в архиве." : "У этого ящика нет папки «Архив».");
  return letterAction(view,"move",{destination:archive.name,archive:true});
}
async function letterAction(view,action,fields = {}) {
  try {
    const state = await request(action,{id:id(view.item),...fields});
    applyData(state);
    if (action === "move") {
      if (app.preview === view) app.preview = null;
      if (view.key) closeTab(view.key);
      renderReader();
    } else {
      if (action === "seen") view.item.unread = !fields.read;
      await loadLetter(view);
    }
    await loadList();
    if (fields.archive) {
      status(state.movedId ? "Письмо в архиве" : "Письмо в архиве. Его можно переместить обратно из папки «Архив».");
      if (state.movedId) {
        const undo = button("Отменить",async()=>{
          undo.disabled=true;
          try { applyData(await request("move",{id:state.movedId,destination:view.item.folder}));await loadList();status("Письмо возвращено");undo.remove(); }
          catch(error){status(error.message);undo.disabled=false;}
        },"status-link");
        $("#status-action").replaceChildren(undo);
      }
    }
  } catch (error) { status(error.message); }
}

function letterActions(view) {
  showPalette("Действия с письмом", () => [["Действия",[
    {label:"Переслать",run:()=>respond(view,true)},
    {label:"Создать событие из письма",run:()=>planEvent(view)},
    {label:view.item.unread ? "Отметить прочитанным" : "Отметить непрочитанным",run:() => letterAction(view,"seen",{read:view.item.unread})},
    {label:"Переместить в папку",run:() => showPalette("Выбрать папку",query => [["Папки",
      app.data.accounts.find(account => account.address === view.item.address).folders
        .filter(folder => folder.name !== view.item.folder && matches(folder.label,query))
        .map(folder => ({label:folder.label,run:() => letterAction(view,"move",{destination:folder.name})}))]])},
    {label:"Добавить в категорию",run:() => showPalette("Выбрать категорию",query => [["Категории",
      app.data.categories.filter(category => matches(category,query)).map(category => ({label:category,run:() => letterAction(view,"tag",{category})}))]])},
    {label:"Переместить в корзину",run:() => letterAction(view,"move",{trash:true})},
    ...(view.data.suggestion ? [
      {label:"Рекомендуемая категория: "+view.data.suggestion,run:()=>letterAction(view,"tag",{category:view.data.suggestion})},
      {label:"Скрыть рекомендацию",run:()=>letterAction(view,"dismiss")}
    ] : []),
    {label:"Всегда добавлять письма отправителя в категорию",run:() => showPalette("Категория для этого отправителя",query => [["Категории",
      app.data.categories.filter(category=>matches(category,query)).map(category=>({label:category,run:()=>letterAction(view,"tag",{category,always:true})}))]])},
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
        if (choice.tabChoice) row.classList.add("tab-choice");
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
    {label:"Открыть календарь",run:calendarTab},
    {label:"Настроить правила сортировки",run:()=>settingsTab("rules")},
    {label:"Открыть настройки",run:() => settingsTab()},
    {label:"Управление почтовыми ящиками",run:() => settingsTab("accounts")},
    {label:"Подключить ящик",run:() => accountDialog()},
    {label:"Обновить почту",detail:"F5",run:() => syncMessages()},
    {label:"Открыть входящие",run:() => changeScope({name:"Входящие",folder:"INBOX"})},
    {label:"Открыть отправленные",run:() => changeScope({name:"Отправленные",sent:true,address:""})},
    {label:"Открыть спам всех ящиков",run:() => changeScope({name:"Спам",spam:true,address:""})},
    {label:"На ответ",run:() => changeScope({name:"На ответ",queue:true})},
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
    return [["Поиск",[mail.pop()]],["Письма в текущем списке",mail],["Команды",commandResults],["Переход",navigation]];
  },app.query);
}

function connectionStatus() {
  const rows=app.data.accounts.map(account=>{
    const row=node("div","connection-row");
    row.append(node("strong","",account.label || account.address));
    if(account.label) row.append(node("span","mail-meta",account.address));
    const latest=account.sync?.lastSuccess;
    row.append(node("small","mail-meta",latest ? "Последнее обновление: "+longDate(latest) : "Ещё не синхронизирован"));
    if(account.sync?.error) row.append(node("p","dialog-error",account.sync.error));
    if(app.data.demo) row.append(button(account.sync?.error ? "Восстановить соединение" : "Сымитировать сбой",async()=>{
      try { applyData(await request("demo-connection",{address:account.address,offline:!account.sync?.error}));updateList();connectionStatus(); }
      catch(error){status(error.message);}
    }));
    return row;
  });
  const actions=node("div","controls");
  actions.append(button("Обновить все ящики",()=>{modal.close();syncMessages(false,true,true);}),button("Закрыть",()=>modal.close(),"button quiet"));
  dialog([node("h2","","Состояние ящиков"),...rows,actions],true);
}
function demoScenarios() {
  const steps=node("ol","demo-steps");
  for (const step of [
    "Найдите «макет» через Ctrl+K. У писем Анны и Леры одинаковая тема. Сравните ящики.",
    "Отметьте письмо Анны «На ответ», начните ответ и проверьте адрес «От». Отмените демо-отправку или откройте черновик позже.",
    "В состоянии ящиков сымитируйте сбой «Работы». Откройте сохранённый ответ. После восстановления повторите отправку вручную.",
    "Найдите «ревью», включите «С вложениями» и смените область поиска на «Работа». Откройте текстовое вложение.",
  ]) steps.append(node("li","",step));
  const actions=node("div","controls");
  actions.append(button("Состояние ящиков",connectionStatus),button("Сбросить демо",()=>confirmAction("Сбросить демо?","Добавленные демо-ящики, черновики и отметки будут удалены.",async()=>{
    try {
      if(app.tabs.some(tab=>tab.sendPending)){status("Завершите или отмените демо-отправку.");return;}
      for(const tab of app.tabs)clearTimeout(tab.saveTimer);
      await Promise.all(app.tabs.map(tab=>tab.saving).filter(Boolean));
      const data=await request("demo-reset",{});
      app.tabs.splice(1);$("#status-action").replaceChildren();applyData(data);
      await changeScope({name:"Входящие",address:""});status("Демо — вымышленные письма");
    }
    catch(error){status(error.message);}
  },"Сбросить")));
  dialog([node("h2","","Сценарии демо"),steps,actions],true);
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
function renameAccount(account) {
  const form=node("form");
  const label=newInput(account.label || "");
  label.maxLength=48;label.placeholder=account.address;
  const feedback=node("p","dialog-error");
  const submit=node("button","button primary","Сохранить");submit.type="submit";
  form.append(node("p","dialog-note",account.address),field("Название ящика",label),node("p","dialog-note","Если оставить поле пустым, будет отображаться адрес."),feedback,submit);
  form.onsubmit=async event=>{
    event.preventDefault();submit.disabled=true;
    try {applyData(await request("rename-account",{address:account.address,label:label.value}));modal.close();updateList();if(app.active!=="settings")renderReader();}
    catch(error){feedback.textContent=error.message;}finally{submit.disabled=false;}
  };
  dialog([node("h2","","Переименовать ящик"),form],true);label.focus();label.select();
}

function deleteCategory(name) {
  confirmAction("Удалить категорию?", "«"+name+"» и её правила исчезнут из xMail. Письма останутся в папках.",async()=>{
    try {applyData(await request("delete-category",{name}));if(app.scope.category===name)await changeScope({name:"Входящие",address:""});else renderReader();}
    catch(error){status(error.message);}
  },"Удалить");
}

let rulesAddress="";
function accountRules(address) {
  rulesAddress=address;
  settingsTab("rules");
}

function newCategory(existing, initialAddress = "") {
  const editing = typeof existing === "string";
  const input = newInput(editing ? existing : "");
  input.readOnly = editing;
  const scope=node("select");
  scope.append(option("","Все ящики"),...app.data.accounts.map(a=>option(a.address,a.label ? a.label+" — "+a.address : a.address)));
  scope.value=initialAddress;
  const terms = newInput();
  const people = newInput();
  people.placeholder="anna@example.org, ivan@example.org";
  people.inputMode="email";
  const known = node("datalist");
  known.id="rule-senders";
  const senders=new Map();
  for (const item of app.rows) {
    const header = item.sender || "";
    const address = (header.match(/<([^>]+)>/)?.[1] || header).trim().toLowerCase();
    if (address.includes("@")) senders.set(address,senderName(header));
  }
  for (const [address,name] of senders) known.append(option(address,name));
  people.setAttribute("list",known.id);
  function tokenField(control, readScope) {
    const tags=node("div","rule-tags");
    let tokens;
    function draw() {
      tags.replaceChildren();
      for (const token of tokens) {
        const chip=button(token,()=>{tokens.delete(token);draw();control.focus();},"button rule-tag","close");
        chip.setAttribute("aria-label","Убрать "+token);
        tags.append(chip);
      }
    }
    const reset=()=>{tokens=new Set(editing ? readScope() || [] : []);control.value="";draw();};
    const collect=()=>{
      for (const value of control.value.split(/[,;\n]+/).map(piece=>piece.trim().toLowerCase()).filter(Boolean)) tokens.add(value);
      control.value="";draw();return [...tokens];
    };
    control.onkeydown=event=>{
      if (!event.isComposing && (event.key==="," || event.key==="Enter") && control.value.trim()) {
        event.preventDefault();collect();
      }
    };
    reset();
    return {tags,reset,collect};
  }
  const subjectTokens=tokenField(terms,()=>scope.value ? app.data.scopedSubjectRules?.[existing]?.[scope.value] : app.data.subjectRules?.[existing]);
  const senderTokens=tokenField(people,()=>app.data.peopleRules?.[existing]?.[scope.value]);
  scope.onchange=()=>{subjectTokens.reset();senderTokens.reset();};
  terms.placeholder = "клиника, анализы, приём врача";
  input.required = true;
  input.maxLength = 68;
  const form = node("form");
  const feedback = node("p","dialog-error");
  const buttons = node("div","controls");
  const save = node("button","button primary",editing ? "Сохранить" : "Создать");
  save.type = "submit";
  buttons.append(button("Отмена",() => modal.close(),"button quiet"),save);
  form.append(field("Название",input),field("Область фильтра",scope),field("Слова в теме",terms),subjectTokens.tags,
    field("Отправители",people),known,senderTokens.tags,
    node("p","dialog-note","Введите слова или полные адреса через запятую. Для отбора достаточно совпадения по теме или отправителю."),feedback,buttons);
  form.addEventListener("submit",async event => {
    event.preventDefault();
    save.disabled=true;
    try {
      const name=input.value.trim();
      applyData(await request("category",{name,address:scope.value,words:subjectTokens.collect(),people:senderTokens.collect()}));
      modal.close();
      if (app.active === "settings" && settingsSection === "rules") {
        renderReader();
        if (app.scope.category===name && !app.query) await loadList();
      } else {
        await changeScope({name,category:name,address:scope.value});
      }
    }
    catch (error) { feedback.textContent = error.message; }
    finally {save.disabled=false;}
  });
  dialog([node("h2","",editing ? "Правило категории" : "Новая категория"),form],true);
  (editing ? terms : input).focus();
}

const domains = {
  "Mail.ru":["mail.ru","inbox.ru","list.ru","bk.ru","internet.ru","xmail.ru"],
  "Яндекс.Почта":["yandex.ru","ya.ru","yandex.com","yandex.kz","yandex.by","yandex.uz"],
  "Gmail":["gmail.com","googlemail.com"],
};
const passwordPages = {"Mail.ru":"https://account.mail.ru/user/2-step-auth/passwords/",
  "Яндекс.Почта":"https://id.yandex.ru/security/app-passwords","Gmail":"https://myaccount.google.com/apppasswords"};
function accountDialog(preferred = "", reconnect = null) {
  if (app.data.demo) {
    const form=node("form");
    const label=newInput("Проекты"), email=newInput("projects@example.test"), service=node("select");
    email.type="email";email.required=label.required=true;label.maxLength=48;
    for (const name of app.data.providers) service.append(option(name,name));
    service.value=preferred || app.data.providers[0];
    const feedback=node("p","dialog-error");
    const submit=node("button","button primary","Добавить ящик");submit.type="submit";
    form.append(field("Сервис",service),field("Адрес",email),field("Название",label),node("p","dialog-note","Демо-адрес на example.test. Пароль не нужен."),feedback,submit);
    form.onsubmit=async event=>{
      event.preventDefault();submit.disabled=true;
      try { applyData(await request("connect",{address:email.value,provider:service.value,label:label.value}));modal.close();await changeScope({name:"Входящие",address:email.value.toLowerCase()}); }
      catch(error){feedback.textContent=error.message;}finally{submit.disabled=false;}
    };
    dialog([node("h2","","Добавить демо-ящик"),form],true);
    label.focus();
    return;
  }
  const form = node("form");
  const email = newInput();
  const label = newInput(reconnect?.label);label.maxLength=48;label.placeholder="Например, Работа";
  if(reconnect){email.value=reconnect.address;email.readOnly=true;}
  email.type = "email"; email.required = true; email.placeholder = preferred === "Яндекс.Почта" ? "name@yandex.ru" : "name@example.ru"; email.autocomplete = "username";
  const provider = node("select");
  provider.required = true;
  provider.append(option("","Выбрать сервис"),...app.data.providers.map(name => option(name,name)));
  provider.value = preferred;
  provider.append(option("Другой сервис","Другой сервис (IMAP / SMTP)"));
  const servers = node("fieldset","server-fields");
  servers.append(node("legend","","Серверы провайдера"));
  const hostInputs = {};
  for (const [key,label,value] of [["imap","Сервер IMAP (TLS)",""],["imap_port","Порт IMAP","993"],["smtp","Сервер SMTP",""],["smtp_port","Порт SMTP","465"]]) {
    const input = newInput(value);
    if (key.endsWith("port")) Object.assign(input,{type:"number",min:"1",max:"65535"});
    else input.placeholder = key + ".example.org";
    input.required = true;
    hostInputs[key] = input;
    servers.append(field(label,input));
  }
  const security = node("select");
  security.append(option("tls","TLS"),option("starttls","STARTTLS"));
  security.onchange = () => { hostInputs.smtp_port.value = security.value === "tls" ? "465" : "587"; };
  servers.append(field("Защита SMTP",security));
  const password = newInput();
  password.required = true; password.type = "password"; password.autocomplete = "off";
  const note = node("p","dialog-note","Настройки серверов заполняются автоматически.");
  const setup = node("section","mail-setup");
  const steps = node("ol","mail-setup-steps");
  const step = (title,description,label,url) => {
    const row = node("li");
    row.append(node("strong","",title),node("p","",description));
    const link = node("a","button",label);
    link.href = url; link.target = "_blank"; link.rel = "noreferrer";
    row.append(link);
    return row;
  };
  steps.append(
    step("Разрешите доступ к почте","Включите IMAP и способ входа «Пароли приложений и OAuth-токены».","Открыть настройки почты","https://mail.yandex.ru/?dpda=yes"),
    step("Создайте пароль для xMail","Выберите тип «Почта» и название «xMail». Скопируйте выданный пароль.","Создать пароль в Яндексе",passwordPages["Яндекс.Почта"]),
    step("Подключите ящик","Введите полный адрес и вставьте созданный пароль в поле ниже.","Инструкция Яндекса","https://yandex.ru/support/yandex-360/customers/mail/ru/mail-clients/others")
  );
  setup.append(node("h3","","Подключение Яндекс Почты"),steps);
  const error = node("p","dialog-error");
  const buttons = node("div","controls");
  const getPassword = node("a","button quiet","Создать пароль");
  getPassword.target = "_blank"; getPassword.rel = "noreferrer";
  const submit = node("button","button primary","Подключить");
  submit.type = "submit";
  buttons.append(getPassword,button("Отмена",() => modal.close(),"button quiet"),submit);
  const reveal = button("Показать",() => {
    const hidden = password.type === "password";
    password.type = hidden ? "text" : "password";
    reveal.textContent = hidden ? "Скрыть" : "Показать";
    reveal.setAttribute("aria-pressed",String(hidden));
  },"button quiet");
  const passwordInput = node("div","password-input");
  passwordInput.append(password,reveal);
  form.append(field("Сервис",provider),field("Адрес",email),field("Название ящика",label),servers,setup,field("Пароль",passwordInput),note,error,buttons);
  function updateHelp() {
    servers.disabled = servers.hidden = provider.value !== "Другой сервис";
    setup.hidden = provider.value !== "Яндекс.Почта";
    getPassword.hidden = !passwordPages[provider.value] || provider.value === "Яндекс.Почта";
    if (passwordPages[provider.value]) getPassword.href = passwordPages[provider.value];

    if (provider.value === "Яндекс.Почта") note.textContent = "Используйте отдельный пароль приложения типа «Почта». Серверы и защищённое соединение настроятся автоматически.";
    else if (provider.value === "Mail.ru") note.textContent = "Для пароля приложения выберите «Полный доступ к Почте».";
    else if (provider.value === "Gmail") note.textContent = "Для Gmail создайте пароль приложения в аккаунте Google с включённой двухэтапной аутентификацией.";
    else note.textContent = servers.hidden ? "Настройки серверов заполняются автоматически." : "Укажите серверы вашего провайдера. Для входа используется полный адрес почты и пароль или пароль приложения.";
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
    submit.textContent = "Проверка подключения…";
    error.textContent = "";
    try {
      const endpoints = Object.fromEntries(Object.entries(hostInputs).map(([k,input])=>[k,k.endsWith("port") ? Number(input.value) : input.value.trim()]));
      applyData(await request("connect",{address:email.value,label:label.value,provider:provider.value,reconnect:!!reconnect,password:password.value,
        servers:servers.disabled ? undefined : {...endpoints,starttls:security.value === "starttls"}}));
      password.value = "";
      modal.close();
      await changeScope({name:"Входящие",address:email.value.trim().toLowerCase()});
    } catch (failure) { error.textContent = failure.message; }
    finally { submit.disabled = false; submit.textContent = "Подключить"; }
  });
  updateHelp();
  dialog([node("h2","","Подключить ящик"),form],true);
  email.focus();
}

let draftSequence = 0;
let refreshTimer;
function scheduleUpdates() {
  clearInterval(refreshTimer);
  const minutes = preferences.refreshMinutes ?? 3;
  if (minutes && !app.data?.demo) refreshTimer = setInterval(()=>{if(navigator.onLine && app.data?.accounts.length) syncMessages(false,false,true);},minutes*60000);
}
function compose(draft = {},draftId = null,inlineView = null) {
  if (!app.data.accounts.length) return accountDialog();
  const existing = draftId === null ? null : app.tabs.find(tab => tab.draftId === draftId);
  if (existing) return activate(existing.key);
  const tab = {key:"compose-" + ++draftSequence,name:draft.subject || "Новое письмо",type:"draft",draftId,
    inlineView,draft:{address:app.address,recipient:"",subject:"",body:"",files:[],send_token:crypto.randomUUID(),...draft}};
  app.tabs.push(tab);
  if (!inlineView) activate(tab.key);
  return tab;
}

function respond(view,forward,inlineView = null) {
  const {item,data} = view;
  const prefix = forward ? "Fwd: " : "Re: ";
  const subject = item.subject.toLowerCase().startsWith(prefix.toLowerCase()) ? item.subject : prefix + item.subject;
  const references = [...new Set([item.thread,...(item.references || []),...(data.references || [])].filter(Boolean))].join(" ");
  return compose({address:item.address,recipient:forward ? "" : data.replyTo,
    reply_account:forward ? "" : item.address,reply_ref:forward ? "" : data.replyRef,
    subject,body:inlineView ? "" : "\n\n" + item.sender + ":\n" + data.body.split("\n").map(line => "> " + line).join("\n"),
    reply_to:forward ? "" : item.message_id,references:forward ? "" : references,forward:forward ? id(item) : null,
    forwardNames:forward ? data.files : [],forwardFiles:forward ? data.files.map((_,index) => index) : []},null,inlineView);
}

function loadConversation(view,refresh) {
  return request("conversation",{id:id(view.item),refresh});
}
async function loadConversationLetter(item) {
  return {item,data:await request("letter",{id:id(item)})};
}
function startInlineReply(parent,target) {
  if(parent.inlineDraft?.sendPending) return;
  const existing=app.tabs.find(tab=>tab.type==="draft" && tab.draft.reply_ref===target.data.replyRef && tab.draft.reply_account===target.item.address);
  const draft=existing || respond(target,false,parent);
  if(!draft) return;
  draft.inlineView=parent;
  parent.inlineDraft=draft;
  renderTabs();
  renderReader();
}
function mountInlineReply(host,tab) {
  drawEditor(host,tab,true);
  host.parentElement.scrollIntoView({block:"nearest"});
}

async function saveDraft(tab,forDelivery = false) {
  clearTimeout(tab.saveTimer);
  if (tab.sendPending && !forDelivery) return;
  const cached = tab.draft;
  if (!tab.draftId && !cached.recipient && !cached.subject && !cached.body && !cached.files.length && !cached.forwardFiles?.length) return;
  tab.saving = (tab.saving || Promise.resolve()).catch(() => {}).then(async () => {
    const result = await request("draft",{key:tab.draftId,draft:cached});
    tab.draftId = result.key;
  });
  await tab.saving;
  if (tab.key === app.active) status("Черновик сохранён на этом устройстве");
}
function queueSave(tab) {
  status("Черновик сохраняется…");
  clearTimeout(tab.saveTimer);
  tab.saveTimer = setTimeout(() => saveDraft(tab).catch(error => status(error.message)),700);
}

function drawEditor(reader,tab,inline=false) {
  const article = node("article",inline ? "editor inline-reply" : "editor");
  const form = node("form");
  form.inert = Boolean(tab.sendPending);
  const sender = node("select");
  sender.required=true;
  const placeholder=option("","Выберите адрес отправителя");placeholder.disabled=true;
  sender.append(placeholder);
  sender.append(...app.data.accounts.map(account => option(account.address,account.label ? account.label+" — "+account.address : account.address)));
  sender.value = app.data.accounts.some(a=>a.address===tab.draft.address) ? tab.draft.address : "";
  const recipient = newInput(tab.draft.recipient);
  const cc = newInput(tab.draft.cc), bcc = newInput(tab.draft.bcc);
  const contacts = node("datalist"); contacts.id = "compose-contacts";
  const addresses = new Set(stored("contacts",[]));
  for (const item of app.rows) {
    const address = item.sender?.match(/[\w.+%-]+@[\w.-]+\.[a-z]{2,}/i)?.[0];
    if (address) addresses.add(address);
  }
  for (const address of addresses) contacts.append(option(address,address));
  for (const control of [recipient,cc,bcc]) control.setAttribute("list",contacts.id);
  recipient.required = true;
  const subject = newInput(tab.draft.subject);
  const body = node("textarea");
  recipient.placeholder = "Адрес получателя";
  subject.placeholder = "Тема письма";
  body.placeholder = "Напишите сообщение…";
  body.value = tab.draft.body;
  body.rows = 10;
  for (const [control,name] of [[sender,"address"],[recipient,"recipient"],[cc,"cc"],[bcc,"bcc"],[subject,"subject"],[body,"body"]]) {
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
  const senderNote=node("p","sender-warning");
  function updateSenderNote(){
    const changed=tab.draft.reply_account && sender.value!==tab.draft.reply_account;
    senderNote.hidden=!changed;
    senderNote.textContent=changed ? "Ответ уйдёт с другого адреса. Исходный ящик: "+tab.draft.reply_account : "";
  }
  sender.addEventListener("input",updateSenderNote);
  updateSenderNote();
  feedback.setAttribute("role","status");
  function renderFiles() {
    files.replaceChildren();
    function chip(name,remove) {
      const item = node("span","attachment-chip");
      const cross = button("",() => { remove(); renderFiles(); queueSave(tab); },"chip-remove","close");
      cross.setAttribute("aria-label","Убрать вложение " + name);
      item.append(glyph("file"),node("span","",name),cross);
      files.append(item);
    }
    tab.draft.files.forEach(([name],i) => chip(name,() => tab.draft.files.splice(i,1)));
    tab.draft.forwardNames?.forEach((name,i) => chip(name,() => {
      tab.draft.forwardNames.splice(i,1); tab.draft.forwardFiles.splice(i,1);
    }));
  }
  renderFiles();
  fileInput.addEventListener("change",async () => {
    const filesToAdd = [...fileInput.files];
    fileInput.value = "";
    if (tab.draft.files.reduce((sum,file) => sum + file[1].length * 0.75,0) + filesToAdd.reduce((sum,file) => sum + file.size,0) > 18 * 1024 * 1024) {
      feedback.textContent = "Общий размер вложений превышает 18 МБ.";
      return;
    }
    send.disabled = fileInput.disabled = true;
    feedback.textContent = "";
    try {
    const added = [];
    for (const file of filesToAdd) {
      const encoded = await new Promise((resolve,reject) => {
        const reader = new FileReader();
        reader.addEventListener("load",() => resolve(reader.result.split(",")[1]));
        reader.addEventListener("error",reject);
        reader.readAsDataURL(file);
      });
      added.push([file.name,encoded]);
    }
    tab.draft.files.push(...added);
    renderFiles();
    queueSave(tab);
    } catch { feedback.textContent = "Не удалось прочитать вложение. Попробуйте выбрать файл ещё раз."; }
    finally { send.disabled = fileInput.disabled = false; }
  });
  const controls = node("div","controls");
  const send = node("button","button primary","Отправить");
  send.type = "submit";
  send.prepend(glyph("send"));
  send.title = "Отправить (Ctrl + Enter)";
  controls.append(send,button("Прикрепить файл",() => fileInput.click(),"button quiet","file"),
    button("Удалить черновик",() => confirmAction("Удалить черновик?", "Черновик будет удалён с этого компьютера.",
      async () => {
        clearTimeout(tab.saveTimer);
        await tab.saving;
        if (tab.draftId) await request("draft",{key:tab.draftId,remove:true,draft:{}});
        tab.type = "";
        await closeTab(tab.key);
        if (app.scope.drafts) loadList();
      },"Удалить"),"button quiet discard-draft","trash"));
  const headers = node("div","compose-headers");
  headers.append(field("От",sender),senderNote,field("Кому",recipient),field("Тема",subject));
  const copies = node("details","compose-copies");
  copies.open = !!(cc.value || bcc.value);
  copies.append(node("summary","","Копия и скрытая копия"),field("Копия",cc),field("Скрытая",bcc));
  headers.append(copies,contacts);
  body.setAttribute("aria-label","Текст письма");
  form.append(headers,body,fileInput,files,feedback,controls);
  form.addEventListener("keydown",event => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      if (!send.disabled) form.requestSubmit(send);
    }
  });
  form.addEventListener("submit", event => {
    event.preventDefault();
    if (send.disabled || tab.sendPending) return;
    if (!app.data.demo && !navigator.onLine) { feedback.textContent="Для отправки нужна сеть. Письмо останется в черновиках.";return; }
    const changed = tab.draft.reply_account && sender.value!==tab.draft.reply_account;
    const missing = !tab.draft.files.length && !tab.draft.forwardFiles?.length && /во вложении|прикрепляю|прикладываю/i.test(body.value);
    if (app.data.demo || changed || missing) {
      const actions=node("div","controls");
      actions.append(button("Вернуться к письму",()=>modal.close(),"button quiet"),button("Отправить",()=>{modal.close();deliver();},"button primary"));
      dialog([node("h2","","Проверьте адреса"),node("p","send-review","От: "+sender.value),node("p","send-review","Кому: "+recipient.value),
        ...(changed ? [node("p","sender-warning","У ответа изменён исходный адрес.")] : []),
        ...(missing ? [node("p","sender-warning","В письме упоминается вложение. Файл не добавлен.")] : []),actions],true);
    } else deliver();
  });
  async function deliver(){
    if (tab.sendPending) return;
    send.disabled = true;feedback.textContent = "Письмо отправляется…";
    form.inert = true;
    const signature = preferences.signatures?.[sender.value] || "";
    const outgoing = {...tab.draft,body:tab.draft.body+(signature ? "\n\n"+signature : "")};
    tab.sendPending = true;
    try {
      await saveDraft(tab,true);
      if (app.data.demo && !app.data.accounts.find(a=>a.address===sender.value)?.sync?.error) {
        const proceed=await new Promise(resolve=>{
          const box=node("div","controls");
          const timer=setTimeout(()=>{box.remove();resolve(true);},5000);
          const cancel=button("Отменить отправку",()=>{clearTimeout(timer);box.remove();$("#status-action").replaceChildren();resolve(false);});
          $("#status-action").replaceChildren(button("Отменить демо-отправку",()=>cancel.click(),"status-link"));
          box.append(node("span","","Демо — отправка через 5 секунд"),cancel);
          article.append(box);
        });
        $("#status-action").replaceChildren();
        if (!proceed) {feedback.textContent="Отправка отменена. Черновик сохранён.";status(feedback.textContent);return;}
      }
      const response = await request("send",{key:tab.draftId,draft:outgoing});
      notices.add("sent",response.message,sender.value);
      for(const target of new Set([tab.inlineView,app.preview,...app.tabs.filter(t=>t.type==="mail")])) {
        if(target?.item?.address!==outgoing.address) continue;
        target.threadRevision=(target.threadRevision || 0)+1;
        target.threadRefresh=false;
      }
      const saved = new Set(stored("contacts",[]));
      for (const value of [recipient.value,cc.value,bcc.value]) for(const address of value.match(/[\w.+%-]+@[\w.-]+\.[a-z]{2,}/gi) || []) saved.add(address);
      try { persist("contacts",[...saved].slice(-1500)); } catch { /* SMTP already accepted the message. */ }
      tab.type = "";
      await closeTab(tab.key);
      status(response.message);
      await loadList();
    } catch (error) { feedback.textContent = error.message;notices.add("draft",error.message,sender.value); }
    finally {
      tab.sendPending = false;send.disabled = false;form.inert=false;
      if (!form.isConnected && (app.active===tab.key || tab.inlineView?.inlineDraft===tab) && tab.type==="draft") { const message=feedback.textContent;renderReader();status(message); }
    }
  }
  article.append(node("h2","",inline ? "Ответ в переписке" : "Новое письмо"),form);
  reader.replaceChildren(article);
  if(inline && !tab.sendPending) body.focus({preventScroll:true});
}

let settingsSection = "appearance";
function calendarTab() {
  if (!app.tabs.some(tab => tab.key === "calendar")) app.tabs.push({key:"calendar",name:"Календарь",type:"calendar"});
  activate("calendar");
}
function settingsTab(section = "appearance") {
  settingsSection = section;
  if (!app.tabs.some(tab => tab.key === "settings")) app.tabs.push({key:"settings",name:"Настройки",type:"settings"});
  activate("settings");
}
function showSettings(reader) {
  const article = node("article","settings");
  const nav = node("nav","settings-nav");
  nav.setAttribute("aria-label","Разделы настроек");
  const sections = [["general","Основные"],["appearance","Внешний вид"],["accounts","Почтовые ящики"],["rules","Правила сортировки"],["advanced","Хранилище"],["extensions","Расширения"]];
  const symbols = {general:"settings",appearance:"settings",accounts:"mail",advanced:"folder",rules:"tag"};
  symbols.extensions="extensions";
  sections.splice(3,0,["notifications","Уведомления"]);
  symbols.notifications="bell";
  const search = newInput();
  search.type = "search";
  search.placeholder = "Поиск в настройках";
  search.setAttribute("aria-label","Поиск в настройках");
  const content = node("div","settings-content");
  const searchResults = node("div","settings-search-results");
  const header = node("div","settings-search-header");
  header.append(search);
  article.classList.add("settings-layout");
  const page = node("div","settings-page");
  page.append(header,searchResults,content);
  article.append(nav,page);
  search.oninput = () => {
    const query = search.value.trim().toLocaleLowerCase("ru");
    searchResults.replaceChildren();
    content.hidden = Boolean(query);
    if (!query) return;
    const index = [
      ["general","Основные","плотность список папки панель чтения тема светлая темная"],
      ["appearance","Внешний вид","палитра цвет шрифт текст компоновка дизайн импорт экспорт css"],
      ["accounts","Почтовые ящики","подключить отключить gmail яндекс mail пароль"],
      ["advanced","Хранилище","кэш лимит очистить изображения"],["rules","Правила сортировки","теги категории тема отправитель слова импорт экспорт"],
      ["extensions","Расширения","плагины модули переписки напоминания чтение"],
      ["notifications","Уведомления","оповещения windows виндовс системные баннеры фон"],
    ];
    for (const [section,title,keywords] of index) {
      if (!(title+" "+keywords).toLocaleLowerCase("ru").includes(query)) continue;
      searchResults.append(button(title,() => settingsTab(section),"settings-search-result"));
    }
    if (!searchResults.childElementCount) searchResults.append(node("p","dialog-note","Настройки не найдены."));
  };
  for (const [key,label] of sections) {
    const link = button(label,() => settingsTab(key),"button quiet",symbols[key]);
    link.setAttribute("aria-current",String(settingsSection === key));
    nav.append(link);
  }
  nav.prepend(node("h2","","Настройки"));
  content.append(node("h2","",sections.find(([key]) => key === settingsSection)?.[1] || "Настройки"));
  reader.replaceChildren(article);
  if(settingsSection==="extensions") return modules.render(content,{node,glyph});
  if(settingsSection==="notifications"){
    const feedback=node("p","dialog-note");
    feedback.setAttribute("role","status");
    const controls=node("div","controls");
    const test=button("Проверить уведомление",async()=>{
      try {
        if(await window.Notification?.requestPermission()!=="granted"){
          feedback.textContent="Показ уведомлений запрещён. Проверьте разрешения системы.";
          return;
        }
        const notice=new Notification("xMail",{body:"Проверка уведомлений о новых письмах",tag:"xmail-test"});
        feedback.textContent="Запрос передан системе. Если баннер не появился, проверьте режим «Не беспокоить».";
        notice.onerror=()=>{feedback.textContent="Не удалось показать уведомление. Проверьте параметры системы.";};
      } catch { feedback.textContent="Системные уведомления недоступны."; }
    },"button","bell");
    controls.append(test);
    if(window.multipostDesktop?.notificationSettings) controls.append(button("Параметры Windows",async()=>{
      try{await window.multipostDesktop.notificationSettings();}
      catch{feedback.textContent="Откройте «Параметры → Система → Уведомления» в Windows.";}
    }));
    const interval=node("select","chip");
    for(const n of [0,1,3,5,15,30]) interval.append(option(n,n ? n+" мин" : "Вручную"));
    interval.value=preferences.refreshMinutes ?? 3;
    interval.onchange=()=>{preferences.refreshMinutes=Number(interval.value);saveView();scheduleUpdates();};
    content.append(node("h3","","Новые письма"),node("p","dialog-note","Баннеры Windows появляются при обновлении входящих, когда xMail свёрнут или другое окно активно. После выхода из приложения проверка почты прекращается."),
      field("Проверять почту",interval),controls,feedback);
    for(const account of app.data.accounts){
      const row=node("div","notice-account");
      row.append(node("strong","",account.address));
      notificationOptions(row,account.address);
      content.append(row);
    }
    if(!app.data.accounts.length) content.append(button("Подключить ящик",()=>accountDialog()));
    return;
  }
  if (settingsSection === "accounts") {
    content.append(node("h3","","Сервисы в боковой панели"));
    for (const provider of new Set([...app.data.providers,...app.data.accounts.map(account=>account.provider),...hiddenServices])) {
      const check = newInput(); check.type = "checkbox"; check.checked = !hiddenServices.has(provider);
      check.onchange = () => setServiceVisible(provider,check.checked);
      const row = field(provider,check); row.className = "settings-row";
      content.append(row);
    }
    const heading = node("div","settings-heading");
    heading.append(node("h3","","Подключённые ящики"),button("Подключить ящик",() => accountDialog(),"button primary","plus"));
    const quick = node("div","controls");
    quick.append(button("Подключить Яндекс",() => accountDialog("Яндекс.Почта"),"button","mail"));
    content.append(quick);
    content.append(heading);
    for (const account of app.data.accounts) {
      const row = node("div","settings-row account-setting");
      const identity = node("div","account-identity");
      identity.append(node("strong","",account.label || account.address),node("small","",account.label ? account.address+" — "+account.provider : account.provider));
      identity.append(node("small","","Непрочитанных среди загруженных входящих: "+(account.unread || 0)));
      identity.append(node("small","",account.sync?.lastSuccess ? "Обновлён "+new Date(account.sync.lastSuccess*1000).toLocaleString("ru") : "Синхронизации ещё не было"));
      if (account.sync?.error) identity.append(node("small","dialog-error",account.sync.error));
      notificationOptions(identity,account.address);
      const signature = node("textarea"); signature.rows=2;signature.value=preferences.signatures?.[account.address] || "";
      signature.oninput=()=>{preferences.signatures ??= {};preferences.signatures[account.address]=signature.value;saveView();};
      identity.append(field("Подпись при отправке",signature));
      identity.append(button("Переименовать",()=>renameAccount(account)),button("Фильтры",()=>accountRules(account.address)));
      if(!app.data.demo) identity.append(button("Обновить пароль",()=>accountDialog(account.provider,account)));
      row.append(identity,button("Отключить",() => confirmAction("Отключить ящик?",
        account.address + " будет отключён. Локальный кэш ящика удалится, черновики сохранятся.",
        () => disconnectAccount(account.address).catch(error => status(error.message)),"Отключить"),"button disconnect"));
      content.append(row);
    }
    if (!app.data.accounts.length) content.append(node("p","dialog-note","Подключённых ящиков пока нет."));
    return;
  }
  if (settingsSection === "general") {
    content.append(node("h3","","Рабочая область"));
    const controls = node("div","settings-grid");
    const interval = node("select","chip");
    for(const n of [0,1,3,5,15,30]) interval.append(option(n,n ? n+" мин" : "Вручную"));
    interval.value=preferences.refreshMinutes ?? 3;
    interval.onchange=()=>{preferences.refreshMinutes=Number(interval.value);saveView();scheduleUpdates();};
    controls.append(field("Обновлять входящие всех ящиков",interval));
    const avatars = newInput();
    avatars.type = "checkbox"; avatars.checked = stored("remote-avatars",false);
    avatars.onchange = () => { persist("remote-avatars",avatars.checked); window.dispatchEvent(new Event("avatar-preference")); };
    const avatarRow = field("Загружать фото отправителей из Gravatar",avatars);
    avatarRow.className = "settings-row";
    controls.append(avatarRow,node("p","dialog-note","Для поиска фотографии Gravatar получает хеш адреса отправителя. Ваши локальные фото имеют приоритет."));
    for (const [label,name] of [["Тёмная тема","theme"],["Показывать папки","nav"],["Панель чтения","preview"],["Плотный список писем","compact"]]) {
      const check = newInput(); check.type = "checkbox";
      check.checked = name === "theme" ? preferences.theme === "dark" : preferences[name];
      check.addEventListener("change",() => {
        preferences[name] = name === "theme" ? (check.checked ? "dark" : "light") : check.checked;
        saveView();applyView();
      });
      const row = node("label","settings-row");
      const caption = node("span","setting-caption");
      const descriptions = {theme:"Переключает базовый режим. Палитры выбираются в разделе «Внешний вид».",nav:"Дерево ящиков, папок и категорий слева или справа.",preview:"Показывает выбранное письмо рядом со списком.",compact:"Уменьшает отступы между письмами."};
      caption.append(node("strong","",label),node("small","",descriptions[name]));
      row.append(caption,check);
      controls.append(row);
    }
    content.append(controls,node("p","dialog-note","Изменения применяются сразу и сохраняются для следующих запусков."));
    return;
  }
  if (settingsSection === "appearance") {
    content.append(node("p","dialog-note","Выберите палитру и настройте расположение панелей. Изменения применяются сразу."),
      appearanceEditor({node,field,button,option,persist,download,preferences,updateView:() => { saveView(); applyView(); renderReader(); }}));
    return;
  }
  if (settingsSection === "advanced") {
    content.append(button("Создать резервную копию базы",async()=>{
      try {const result=await request("backup",{});dialog([node("h2","","Копия сохранена"),node("p","mail-meta",result.path),button("Закрыть",()=>modal.close())],true);}
      catch(error){status(error.message);}
    }));
    content.append(node("h3","","Локальные данные"));
    const images=newInput();images.type="checkbox";images.checked=modules.enabled("images");
    const imageSize=node("small","mail-meta");
    const refreshSize=async()=>{imageSize.textContent="Кэш изображений: "+((await imageBytes())/1048576).toFixed(2)+" МБ из "+Math.min(48,app.data.cacheLimit)+" МБ. Хранится отдельно от писем.";};
    images.onchange=async()=>{await modules.toggle("images",images.checked);refreshSize();};
    content.append(field("Сохранять изображения вложений для повторного просмотра",images),imageSize,button("Очистить изображения",()=>clearImages().then(refreshSize)));
    refreshSize();
    const size = node("div","settings-row");
    size.append(node("span","","Размер кэша"),node("span","mail-meta",(app.data.cacheSize / 1048576).toFixed(2) + " МБ"));
    const limit = newInput(app.data.cacheLimit);limit.type = "number";limit.min = "1";limit.max = "32768";
    const cache = node("div","settings-row");
    cache.append(field("Лимит кэша, МБ",limit),button("Применить",() => updateCache(Number(limit.value))));
    content.append(size,cache,button("Очистить кэш",() => confirmAction("Очистить кэш?",
      "Локальные копии писем будут удалены. Черновики и категории сохранятся.",() => updateCache(null),"Очистить")));
    return;
  }
  const ruleScope=node("select","chip");
  ruleScope.append(option("","Все ящики"),...app.data.accounts.map(a=>option(a.address,a.label || a.address)));
  ruleScope.value=rulesAddress;
  ruleScope.onchange=()=>accountRules(ruleScope.value);
  content.append(field("Область фильтров",ruleScope),node("h3","","По теме и отправителям"),button("Новая категория",()=>newCategory(undefined,rulesAddress),"button","plus"));
  for (const category of app.data.categories) {
    const row = node("div","settings-row");
    const caption = node("span","setting-caption");
    const words=(rulesAddress ? app.data.scopedSubjectRules?.[category]?.[rulesAddress] : app.data.subjectRules?.[category]) || [];
    const people=app.data.peopleRules?.[category]?.[rulesAddress] || [];
    const hasFilter=Boolean(words.length || people.length);
    caption.append(node("strong","",category));
    if(words.length)caption.append(node("small","","Тема: "+words.join(", ")));
    if(people.length)caption.append(node("small","","Отправители: "+people.join(", ")));
    if(!hasFilter)caption.append(node("small","","Фильтр не задан"));
    const controls=node("div","controls");
    controls.append(button(hasFilter ? "Изменить фильтр" : "Добавить фильтр",()=>newCategory(category,rulesAddress)));
    if(hasFilter)controls.append(button("Удалить фильтр",()=>confirmAction("Удалить фильтр для «"+category+"»?","Категория и ручные метки сохранятся.",async()=>{
      try { applyData(await request("category",{name:category,address:rulesAddress,words:[],people:[]}));renderReader();if(app.scope.category===category && !app.query) await loadList(); }
      catch(error){status(error.message);}
    },"Удалить"),"button quiet"));
    const removeCategory=button("",()=>deleteCategory(category),"button quiet","trash");
    removeCategory.title="Удалить категорию";
    removeCategory.setAttribute("aria-label","Удалить категорию «"+category+"»");
    controls.append(removeCategory);
    row.append(caption,controls);
    content.append(row);
  }
  const rows = node("div","settings-grid");
  for (const [sender, category] of Object.entries(app.data.rules)) {
    const row = node("div","settings-row");
    row.append(node("span","",sender + " → " + category),button("Удалить",async () => {
      applyData(await request("delete-rule",{sender}));renderReader();
    },"button quiet"));
    rows.append(row);
  }
  if (!rows.childElementCount) rows.append(node("p","dialog-note","Правил по отправителю пока нет."));
  const actions = node("div","controls");
  actions.append(button("Экспорт категорий и правил",async () => {
    try { download(new Blob([JSON.stringify(await request("export",{}),null,2)],{type:"application/json"}),"multipost-rules.json"); }
    catch (error) { status(error.message); }
  }),button("Импорт",() => $("#import-file").click()));
  content.append(node("h3","","По отправителю"),rows,actions);
}

function notificationOptions(host,address){
  const alerts=newInput();alerts.type="checkbox";alerts.checked=!!preferences.notifications?.[address];
  const inApp=newInput();inApp.type="checkbox";inApp.checked=preferences.inAppAlerts?.[address]!==false;
  alerts.disabled=!inApp.checked;
  inApp.onchange=()=>{
    preferences.inAppAlerts ??= {};
    preferences.inAppAlerts[address]=inApp.checked;
    alerts.disabled=!inApp.checked;
    saveView();
  };
  alerts.onchange=async()=>{
    if(alerts.checked && await window.Notification?.requestPermission()!=="granted"){
      alerts.checked=false;status("Уведомления отключены в системе");
    }
    preferences.notifications ??= {};
    preferences.notifications[address]=alerts.checked;
    saveView();
  };
  host.append(field("В xMail",inApp),field("Баннеры Windows",alerts));
}

async function disconnectAccount(address) {
  const data = await request("disconnect",{address});
  notices.remove(address);
  await clearImages();
  if (app.address === address) app.address = "";
  if (app.scope.address === address) app.scope = {name:"Входящие"};
  if (app.preview?.item.address === address) app.preview = app.selected = null;
  app.tabs = app.tabs.filter(tab => tab.item?.address !== address);
  applyData(data);
  settingsTab("accounts");
  await loadList();
  status("Ящик отключён");
}

async function updateCache(limit) {
  try {
    applyData(await request("cache",{limit}));
    await clearImages();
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
      preferences[preference] = Math.min(max,Math.max(min,startWidth + (current.clientX - start) * (document.documentElement.dataset[preference === "navWidth" ? "folderSide" : "readerSide"] === (preference === "navWidth" ? "right" : "left") ? -1 : 1)));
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
$("#tab-picker").onclick = pickTab;
new ResizeObserver(revealTab).observe($("#tabs"));
installTabMotion($("#tabs"),{
  tabs:()=>app.tabs.map(tab=>tab.key),
  reorder:(from,to)=>{
    if(from<0 || to<0 || from===to) return;
    app.tabs.splice(to,0,app.tabs.splice(from,1)[0]);
    renderTabs();
  },
  menu:key => showPalette("Вкладка",() => [["Действия",[
    {label:"Настройки",run:()=>settingsTab()},
    ...(key === "inbox" ? [] : [{label:"Закрыть вкладку",run:() => closeTab(key)}])
  ]]])
});
$("#tabs").addEventListener("wheel",event => {
  if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
    event.preventDefault(); $("#tabs").scrollLeft += event.deltaY;
  }
},{passive:false});
modal = $("#overlay");
modalBody = $("#dialog-content");
notices=createNotices({node,button,modal,dialog,stored,persist,settings:()=>settingsTab("notifications"),open:({kind,address,date})=>{
  if(kind==="calendar") {focusDate(date);return calendarTab();}
  if(kind==="sync") return connectionStatus();
  if(kind==="draft") return changeScope({name:"Черновики",drafts:true,address:""});
  if(kind==="sent") return changeScope({name:"Отправленные",sent:true,address});
  return changeScope({name:"Входящие",address});
}});
watchCalendar((text,date)=>notices.add("calendar",text,"",true,date),()=>modules.enabled("reminders"));
document.querySelectorAll("[data-icon]").forEach(element => element.append(glyph(element.dataset.icon).firstElementChild));
modal.addEventListener("click",event => {
  if (event.target === modal) modal.close();
});
$("#command-trigger").onclick = commandPalette;
$("#calendar").onclick = calendarTab;
$("#threads").onclick=()=>changeScope({name:"Переписки",dialogues:true,address:app.address});
$("#extensions").onclick=()=>settingsTab("extensions");
$("#sync-state").onclick = ()=>app.data && connectionStatus();
$("#demo-scenarios").onclick = ()=>app.data?.demo && demoScenarios();
$("#message-list").addEventListener("keydown",event=>{
  if(!["ArrowUp","ArrowDown","Home","End"].includes(event.key))return;
  const rows=[...event.currentTarget.querySelectorAll(".message-row")].filter(row=>row.offsetParent);
  if (!rows.length) return;
  event.preventDefault();
  const from=rows.indexOf(document.activeElement);
  const next=event.key==="Home" ? 0 : event.key==="End" ? rows.length-1 : Math.max(0,Math.min(rows.length-1,from+(event.key==="ArrowUp" ? -1 : 1)));
  rows[next].focus();
});
$("#compose").onclick = () => compose();
$("#settings").onclick = () => settingsTab();
$("#sync").onclick = () => syncMessages();
$("#list-options").onclick=listOptions;
$("#bulk-mode").onclick=e=>{app.bulk=!app.bulk;selectedRows.clear();e.currentTarget.setAttribute("aria-pressed",String(app.bulk));updateList();};
for(const name of ["online","offline"]) window.addEventListener(name,()=>{if(app.data)updateList();});
$("#more").onclick = () => syncMessages(true,false);
$("#account-menu").addEventListener("keydown",event => {
  const rows = [...event.currentTarget.querySelectorAll("button")];
  if (!["ArrowDown","ArrowUp","Home","End"].includes(event.key)) return;
  event.preventDefault();
  const index = rows.indexOf(document.activeElement);
  rows[event.key === "Home" ? 0 : event.key === "End" ? rows.length-1 :
    (index + (event.key === "ArrowUp" ? -1 : 1) + rows.length) % rows.length]?.focus();
});
$("#account-menu").addEventListener("toggle",event => {
  if (event.newState === "open") event.currentTarget.querySelector('[aria-pressed="true"]')?.focus();
});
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
function closeFocusedTab() {
  if (!modal.open) closeTab(app.active);
}
window.multipostDesktop?.onCloseTab?.(closeFocusedTab);
window.saveDraftsBeforeClose = async () => {
  try {
    if (app.tabs.some(t=>t.sendPending)) {status("Дождитесь результата отправки перед закрытием");return false;}
    await Promise.all(app.tabs.filter(t=>t.type==="draft").map(tab=>saveDraft(tab)));
    return true;
  } catch(error) {status("Не удалось сохранить черновик: "+error.message);return false;}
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
  } else if (((event.altKey || event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "w") && !modal.open) {
    event.preventDefault();
    closeFocusedTab();
  } else if (!modal.open && !event.target.closest("input,textarea,select,[contenteditable=true]")) {
    const tab = app.tabs.find(tab => tab.key === app.active);
    const view = tab?.type === "mail" ? tab : app.active === "inbox" ? app.preview : null;
    if (view?.data && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "r") {
      event.preventDefault(); respond(view,false);
    } else if (view?.data && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "l") {
      event.preventDefault(); respond(view,true);
    } else if (view?.data && event.key === "Delete") {
      event.preventDefault(); letterAction(view,"move",{trash:true});
    } else if (view?.data && event.key.toLowerCase() === "m" && !event.ctrlKey && !event.altKey && !event.metaKey) {
      event.preventDefault(); letterAction(view,"seen",{read:view.item.unread});
    } else if (event.key === "Escape" && app.mobileReading) activate("inbox");
  } else if (event.key === "Escape" && !modal.open && app.mobileReading) activate("inbox");
});
connectSplitter("#nav-split","navWidth");
connectSplitter("#read-split","listWidth");
applyView();
renderTabs();
renderReader();
request("state").then(async data => {
  applyData(data);
  status(data.demo ? "Демо — вымышленные письма" : "Готово");
  await loadList(true);
  if (!data.demo && data.accounts.length) {
    syncMessages();
  }
  scheduleUpdates();
}).catch(error => status(error.message));
}
