'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('doormanDesktop', {
  adminToken: () => ipcRenderer.invoke('doorman:admin-token'),
  openPluginsFolder: () => ipcRenderer.invoke('doorman:open-plugins-folder')
});
