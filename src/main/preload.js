'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('api', {
  invoke: (channel, ...args) => ipcRenderer.invoke('app', channel, ...args),
  on: (cb) => { ipcRenderer.on('push', (_e, type, payload) => cb(type, payload)); },
});
