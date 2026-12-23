const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', Object.freeze({
  saveFile: (data, name, filters) => ipcRenderer.invoke('save-file', { data, defaultName: name, filters }),
  openFile: filters => ipcRenderer.invoke('open-file', { filters }),
  isElectron: true,
  // Optional — used by notice board / expiry banners when available
  showNotification: (title, body, opts = {}) =>
    ipcRenderer.invoke('show-notification', {
      title, body, silent: opts.silent, level: opts.level, route: opts.route
    })
}));
