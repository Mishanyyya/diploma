const { app, BrowserWindow, shell, ipcMain, systemPreferences } = require("electron");
const { spawn } = require("node:child_process");
const { join } = require("node:path");
const { existsSync, statSync } = require("node:fs");
const { createInterface } = require("node:readline");

const root = join(__dirname, "..");
if (process.platform === "win32") app.setAppUserModelId(process.execPath);
const demo = process.argv.includes("--demo");
const port = demo ? 8794 : 8793;
const url = `http://127.0.0.1:${port}/`;
const release = join(root, "server", "target", "release", process.platform === "win32" ? "multipost.exe" : "multipost");
const windowsBuild = join(root, "dist", "local-rust");
const packaged = process.platform === "win32" && existsSync(join(windowsBuild, "Multipost.exe"));
const assets = join(root, "frontend", "dist");
let child;
let interfaceVersion;

function startServer() {
  const executable = packaged ? join(windowsBuild, "Multipost.exe") : release;
  const staticFiles = packaged ? join(windowsBuild, "web-assets") : assets;
  interfaceVersion = Math.trunc(statSync(join(staticFiles, "index.html")).mtimeMs);
  const config = join(app.getPath("appData"), "Multipost", "google-oauth.json");
  const args = ["--assets", staticFiles, "--port", String(port)];
  if (!demo) args.push("--real");
  if (process.env.MULTIPOST_DATA_DIR) args.push("--data-dir", process.env.MULTIPOST_DATA_DIR);
  child = spawn(executable, args, {
    cwd: root,
    windowsHide: true,
    env: { ...process.env, MULTIPOST_GOOGLE_CLIENT_FILE: process.env.MULTIPOST_GOOGLE_CLIENT_FILE ?? config },
    stdio: ["ignore", "pipe", "inherit"],
  });
  return new Promise((resolve, reject) => {
    const lines = createInterface({ input: child.stdout });
    child.once("error", reject);
    child.once("exit", code => {
      reject(Error(`Почтовый сервер завершился с кодом ${code}.`));
      app.quit();
    });
    lines.on("line", line => { if (line.trim() === url) resolve(); });
  });
}

function openExternal(raw) {
  const target = new URL(raw);
  if (target.protocol === "https:") void shell.openExternal(target.href);
}

async function start() {
  await startServer();
  const window = new BrowserWindow({
    title: "xMail",
    width: 1340,
    height: 850,
    minWidth: 800,
    minHeight: 540,
    backgroundColor: "#17191d",
    frame: false,
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, preload: join(__dirname, "preload.cjs") },
  });
  window.setMenu(null);
  let saving = false;
  window.on("close",async event=>{
    if (window.webContents.isCrashed()) return;
    event.preventDefault();
    if (saving) return;
    saving=true;
    try {
      if (await window.webContents.executeJavaScript("window.saveDraftsBeforeClose ? window.saveDraftsBeforeClose() : true")) window.destroy();
    } finally { saving=false; }
  });
  window.webContents.on("before-input-event",(event,input)=>{
    if ((input.control || input.meta) && !input.shift && input.code === "KeyW") {
      event.preventDefault();
      if (input.type !== "keyUp" && !input.isAutoRepeat) window.webContents.send("close-tab");
    }
  });
  window.webContents.setWindowOpenHandler(({ url: target }) => {
    openExternal(target);
    return { action: "deny" };
  });
  window.webContents.on("will-navigate", (event, target) => {
    if (new URL(target).origin !== new URL(url).origin) {
      event.preventDefault();
      openExternal(target);
    }
  });
  await window.loadURL(url + "?desktop=1&build=" + interfaceVersion);
}

ipcMain.handle("notification-settings", event => {
  if (process.platform !== "win32" || event.senderFrame !== event.sender.mainFrame ||
      new URL(event.senderFrame.url).origin !== new URL(url).origin) return;
  return shell.openExternal("ms-settings:notifications");
});

ipcMain.handle("system-accent", event => {
  if (new URL(event.senderFrame.url).origin !== new URL(url).origin) return null;
  try { return "#" + systemPreferences.getAccentColor().slice(0,6); } catch { return null; }
});

ipcMain.on("window-control", (event, action) => {
  if (new URL(event.senderFrame.url).origin !== new URL(url).origin) return;
  const window = BrowserWindow.fromWebContents(event.sender);
  if (!window) return;
  if (action === "minimize") window.minimize();
  if (action === "maximize") {
    if (window.isMaximized()) window.unmaximize();
    else window.maximize();
  }
  if (action === "close") window.close();
});

ipcMain.handle("open-consent", (event, raw) => {
  const target = new URL(raw);
  if (new URL(event.senderFrame.url).origin !== new URL(url).origin ||
      !["https://accounts.google.com", "https://oauth.yandex.ru"].includes(target.origin)) {
    throw Error("Адрес страницы входа не поддерживается.");
  }
  return shell.openExternal(target.href);
});

app.on("window-all-closed", () => app.quit());
app.on("will-quit", () => child?.kill());
app.whenReady().then(start).catch(error => {
  require("electron").dialog.showErrorBox("xMail", error.message);
  app.quit();
});
