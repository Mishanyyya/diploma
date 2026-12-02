import React from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import "./style.css";
import { startWorkspace } from "./workspace.js";
import { views } from "./views.jsx";

const windowControls = [
  ["minimize", "Свернуть окно", "M3 8h10"],
  ["maximize", "Развернуть или восстановить окно", "M3.5 3.5h9v9h-9z"],
  ["close", "Закрыть окно", "m4 4 8 8m0-8-8 8"],
];

function Workspace() {
  return (
    <>
      <div className={window.multipostDesktop ? "app desktop" : "app"} id="app">
        <header className="topbar">
          <div className="brand"><span className="brand-mark" data-icon="mail"></span><strong>Конверт</strong></div>
          <div className="account-switch">
            <button type="button" id="accounts" popoverTarget="account-menu" aria-label="Выбор ящика"><span id="account-label">Все ящики</span><span data-icon="chevron"/></button>
            <div id="account-menu" popover="auto" aria-label="Почтовые ящики"/>
          </div>
          <button type="button" className="command-trigger glass" id="command-trigger" aria-label="Поиск и команды">
            <span data-icon="search"></span><span className="trigger-label">Поиск писем и команд</span><kbd>Ctrl K</kbd>
          </button>
          <button className="button primary compose-trigger" id="compose" type="button"><span data-icon="plus"></span><span>Написать</span></button>
          {window.multipostDesktop && <div className="window-controls" aria-label="Управление окном">
            {windowControls.map(([action,label,path]) => <button key={action} type="button" className={action}
              title={label} aria-label={label} onClick={() => window.multipostDesktop.windowControl(action)}>
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor"><path d={path} /></svg>
            </button>)}
          </div>}
        </header>
        <div className="body">
          <aside className="rail" aria-label="Инструменты">
            <button className="icon-btn active" id="nav-toggle" title="Папки" aria-label="Папки" data-icon="mail"></button>
            <button className="icon-btn" id="rail-search" title="Поиск и команды" aria-label="Поиск и команды" data-icon="search"></button>
            <button className="icon-btn" id="sync" title="Обновить письма" aria-label="Обновить письма" data-icon="refresh"></button>
            <button className="icon-btn" id="calendar" title="Календарь" aria-label="Календарь"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 2v6m10-6v6M3 11h18"/></svg></button>
            <span className="rail-spacer"></span>
            <button className="icon-btn" id="settings" title="Настройки" aria-label="Настройки" data-icon="settings"></button>
          </aside>
          <aside className="sidebar" id="sidebar" aria-label="Ящики и папки"></aside>
          <div className="splitter" id="nav-split" aria-hidden="true"></div>
          <main className="workspace">
            <div className="tabs" id="tabs" role="tablist" aria-label="Вкладки рабочего пространства"></div>
            <div className="panes">
              <section className="message-pane" aria-label="Список писем">
                <div className="pane-header">
                  <div className="pane-title"><h1 id="scope-title">Входящие</h1><span id="message-count"></span></div>
                  <div className="filter-row" aria-label="Фильтры">
                    <button className="chip" type="button" id="list-options">Отбор и вид</button>
                    <button className="chip" type="button" id="bulk-mode" aria-pressed="false">Выбрать</button>
                    <button className="chip" type="button" id="unread" aria-pressed="false">Непрочитанные</button>
                    <button className="chip" type="button" id="with-files" aria-pressed="false">С вложениями</button>
                    <select className="chip" id="period" aria-label="Период">
                      <option value="0">Весь период</option><option value="7">7 дней</option>
                      <option value="30">30 дней</option><option value="365">Год</option>
                    </select>
                  </div>
                  <div id="search-state" className="search-state" hidden></div>
                  <div id="bulk-tools" className="filter-row" hidden/>
                </div>
                <div className="message-list" id="message-list"></div>
                <button type="button" className="button more" id="more" hidden>Загрузить более старые</button>
              </section>
              <div className="splitter reading-split" id="read-split" aria-hidden="true"></div>
              <section className="reader" id="reader" aria-label="Панель чтения" tabIndex="-1"></section>
            </div>
          </main>
        </div>
        <footer className="statusbar"><span id="status" role="status"></span><span className="local-state"><span className="status-dot"></span><span id="mode-label">Локальный режим</span></span></footer>
      </div>
      <dialog id="overlay" className="overlay"><div className="dialog-content" id="dialog-content"></div></dialog>
      <input type="file" id="import-file" accept=".json,application/json" hidden />
    </>
  );
}

const root = createRoot(document.getElementById("react-root"));
flushSync(() => root.render(<Workspace />));
startWorkspace(views);
