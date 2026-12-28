const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("tapalong", {
  send: (what, data) => ipcRenderer.invoke("card", what, data),
  on: (f) => ipcRenderer.on("view", (_e, v) => f(v)),
});
