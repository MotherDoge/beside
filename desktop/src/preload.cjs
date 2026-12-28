const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("beside", {
  send: (what, data) => ipcRenderer.invoke("card", what, data),
  on: (f) => ipcRenderer.on("view", (_e, v) => f(v)),
});
