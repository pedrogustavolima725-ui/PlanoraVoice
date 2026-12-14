// Ponte mínima e segura entre a página e o processo principal.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('planora', {
  isElectron: true,
  platform: process.platform,
  micSetup: () => ipcRenderer.invoke('planora:mic-setup'),
  installVBCable: () => ipcRenderer.invoke('planora:install-vbcable'),
});
