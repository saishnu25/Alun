'use strict';
const { contextBridge, ipcRenderer } = require('electron');
// Only what the editor needs: a native "choose a file" dialog and the app-update controls.
contextBridge.exposeInMainWorld('alunNative', {
  pickFile: () => ipcRenderer.invoke('alun:pick-file'),
  updates: {
    get: () => ipcRenderer.invoke('alun:update-get'),
    check: () => ipcRenderer.invoke('alun:update-check'),
    install: () => ipcRenderer.invoke('alun:update-install'),
    onState: (cb) => { ipcRenderer.on('alun:update-state', (_e, s) => cb(s)); },
  },
});
