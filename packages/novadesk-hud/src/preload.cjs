// 沙箱 preload 必须是 CommonJS（Electron sandbox 不支持 ESM preload）。
// 只通过 contextBridge 暴露白名单能力，渲染进程没有 Node 权限。

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('novadeskHud', {
  onSnapshot(callback) {
    ipcRenderer.on('snapshot', (_event, data) => callback(data));
  },
  onOpacity(callback) {
    ipcRenderer.on('opacity', (_event, value) => callback(value));
  },
  adjustOpacity(deltaPercent) {
    ipcRenderer.send('adjust-opacity', deltaPercent);
  },
  openTrayMenu() {
    ipcRenderer.send('open-tray-menu');
  },
  onSelftestSnapshot(callback) {
    ipcRenderer.on('selftest-snapshot', (_event, data) => callback(data));
  },
  reportSelftestDom(text) {
    ipcRenderer.send('selftest-dom', text);
  },
});
