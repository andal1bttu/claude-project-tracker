const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('tracker', {
  getState: () => ipcRenderer.invoke('state:get'),
  chooseFolder: () => ipcRenderer.invoke('setup:chooseFolder'),
  saveSetup: input => ipcRenderer.invoke('setup:save', input),
  update: () => ipcRenderer.invoke('update:run'),
  clearMachine: () => ipcRenderer.invoke('data:clearMachine'),
  saveColors: colors => ipcRenderer.invoke('colors:save', colors),
  openDataFolder: () => ipcRenderer.invoke('shell:openDataFolder'),
  exportPng: () => ipcRenderer.invoke('export:png'),
  exportXlsx: sheets => ipcRenderer.invoke('export:xlsx', sheets),
  showFile: file => ipcRenderer.invoke('shell:showFile', file),
});
