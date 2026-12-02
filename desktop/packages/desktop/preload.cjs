const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('dhaDesktop', { connect: () => ipcRenderer.invoke('dha-local-token') });
