const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('dhaPet', { open: () => ipcRenderer.send('dha-open-chat'), onState: callback => ipcRenderer.on('dha-pet-state', (_, state) => callback(state)) });
