'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('floatball', {
  setRemaining: value => ipcRenderer.invoke('quota:remaining', value),
  getPlans: () => ipcRenderer.invoke('plans:get'),
  savePlans: (rotation, summary) => ipcRenderer.invoke('plans:save', rotation, summary),
  setTheme: (id) => ipcRenderer.invoke('theme:set', id),
  watchRoutes: (on) => ipcRenderer.send('routes:watch', on),
  onPanelCursor: (cb) => ipcRenderer.on('panel:cursor', (_, point, tracking) => cb(point, tracking)),
  onRoutes: (cb) => ipcRenderer.on('routes:data', (_, data) => cb(data)),
  getSnapshot: () => ipcRenderer.invoke('snapshot:get'),
  onSnapshot: (cb) => {
    const handler = (_event, snap) => cb(snap);
    ipcRenderer.on('snapshot', handler);
    return () => ipcRenderer.removeListener('snapshot', handler);
  },
  dragStart: () => ipcRenderer.send('ball:drag-start'),
  dragMove: () => ipcRenderer.send('ball:drag-move'),
  dragEnd: () => ipcRenderer.send('ball:drag-end'),
  dragCancel: () => ipcRenderer.send('ball:drag-cancel'),
  step: direction => ipcRenderer.send('ball:step', direction),
  menu: () => ipcRenderer.send('ball:menu'),
  showPanel: () => ipcRenderer.send('panel:show'),
  refresh: () => ipcRenderer.send('panel:refresh'),
  openMain: () => ipcRenderer.send('panel:main'),
  closePanel: () => ipcRenderer.send('panel:close'),
  rendered: (height, compact) => ipcRenderer.send('panel:rendered', height, compact),
});

