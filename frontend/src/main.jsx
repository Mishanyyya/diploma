import React from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import "./style.css";
import { startWorkspace } from "./workspace.js";
import { views } from "./views.jsx";

function Workspace() {
  return (
    <>
      <div className="app" id="app">
        <header className="topbar">
          <div className="brand"><span className="brand-mark" data-icon="mail"></span><strong>Мультипочта</strong></div>
          <div className="account-switch"><select id="accounts" aria-label="Почтовый ящик"><option value="">Все ящики</option></select><span data-icon="chevron"></span></div>
          <button type="button" className="command-trigger glass" id="command-trigger" aria-label="Поиск и команды">
            <span data-icon="search"></span><span className="trigger-label">Поиск писем и команд</span><kbd>Ctrl K</kbd>
          </button>
          <button className="button primary compose-trigger" id="compose" type="button"><span data-icon="plus"></span><span>Написать</span></button>
        </header>
        <div className="body">
          <aside className="rail" aria-label="Инструменты">
            <button className="icon-btn active" id="nav-toggle" title="Папки" aria-label="Папки" data-icon="mail"></button>
            <button className="icon-btn" id="rail-search" title="Поиск и команды" aria-label="Поиск и команды" data-icon="search"></button>
            <button className="icon-btn" id="sync" title="Обновить письма" aria-label="Обновить письма" data-icon="refresh"></button>
            <button className="icon-btn" id="add-account" title="Подключить ящик" aria-label="Подключить ящик" data-icon="plus"></button>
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
                    <button className="chip" type="button" id="unread" aria-pressed="false">Непрочитанные</button>
                    <button className="chip" type="button" id="with-files" aria-pressed="false">С вложениями</button>
                    <select className="chip" id="period" aria-label="Период">
                      <option value="0">Весь период</option><option value="7">7 дней</option>
                      <option value="30">30 дней</option><option value="365">Год</option>
                    </select>
                  </div>
                  <div id="search-state" className="search-state" hidden></div>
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
