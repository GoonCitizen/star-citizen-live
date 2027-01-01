'use strict';

/**
 * Preload for a popped-out card window: pin and close, nothing else. The
 * identity and file-picker bridges stay with the main window (`preload.js`).
 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cardAPI', {
  get: () => ipcRenderer.invoke('card:get'),
  setPinned: (pinned) => ipcRenderer.invoke('card:set-pinned', pinned === true),
  close: () => ipcRenderer.invoke('card:close')
});
