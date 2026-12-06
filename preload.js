'use strict';
const { contextBridge, ipcRenderer } = require('electron');
// Only what the editor needs: a native "choose a file" dialog and the app-update controls.
contextBridge.exposeInMainWorld('sinusNative', {
  pickFile: () => ipcRenderer.invoke('sinus:pick-file'),
  updates: {
    get: () => ipcRenderer.invoke('sinus:update-get'),
    check: () => ipcRenderer.invoke('sinus:update-check'),
    install: () => ipcRenderer.invoke('sinus:update-install'),
    onState: (cb) => { ipcRenderer.on('sinus:update-state', (_e, s) => cb(s)); },
  },
});
