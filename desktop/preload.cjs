const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("multipostDesktop", {
  onCloseTab: callback => ipcRenderer.on("close-tab",()=>callback()),
  systemAccent: () => ipcRenderer.invoke("system-accent"),
  windowControl: action => ipcRenderer.send("window-control", action),
  openConsent: url => ipcRenderer.invoke("open-consent", url),
});
