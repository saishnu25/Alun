'use strict';
const { contextBridge, ipcRenderer } = require('electron');
// Only what the editor needs: a native "choose a file" dialog.
contextBridge.exposeInMainWorld('sinusNative', {
  pickFile: () => ipcRenderer.invoke('sinus:pick-file'),
});
