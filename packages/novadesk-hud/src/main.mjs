// Electron 主进程：创建透明悬浮窗、托盘、IPC 推送、设置与心跳。

import { app, BrowserWindow, Tray, Menu, ipcMain, nativeImage, screen } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { Collector } from './collect.mjs';
import { resolveGateway } from './gateway.mjs';
import { clampOpacity, loadSettings, resolveStartBounds, saveSettings } from './settings.mjs';
import { startHeartbeat, writeHeartbeat } from './heartbeat.mjs';
import { readControl, shouldApply } from './control.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const VERSION = '0.4.1';
const SELFTEST = process.env.NOVADESK_HUD_SELFTEST === '1';
const START_CHECK = process.env.NOVADESK_HUD_START_CHECK === '1';
const START_CHECK_MS = Number(process.env.NOVADESK_HUD_START_CHECK_MS) || 2000;
const SHOT_PATH = process.env.NOVADESK_HUD_SHOT || '';
const PUSH_INTERVAL_MS = 500;
const SELFTEST_RESULT_FILE = path.join(os.tmpdir(), 'novadesk-hud-selftest.json');

const SELFTEST_SNAPSHOT = {
  online: true,
  stale: false,
  running: 2,
  waiting: 1,
  realtime: 28.9,
  realtimeSampled: 2,
  avg5m: 36.7,
  tokensToday: 141_700_000,
  costToday: 6.89,
  unpriced: 3,
  cacheHitToday: 0.813,
  cacheHit7d: 0.79,
  rates: {
    views: {
      '5m': { value: 36.7, samples: 5 },
      '10m': { value: 35.2, samples: 9 },
      today: { value: 70.6, samples: 650 },
      '5req': { value: 36.7, samples: 5 },
      '10req': { value: 35.2, samples: 9 },
    },
    selected: { key: '5req', value: 36.7, samples: 5 },
  },
};

app.setName('novadesk-hud');

if (!SELFTEST && !app.requestSingleInstanceLock()) {
  app.quit();
}

let win = null;
let tray = null;
let collector = null;
let hb = null;
let quitting = false;
let lastControlSeq = 0;
let settings = { ...loadSettings(path.join(app.getPath('userData'), 'settings.json')) };

const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
const controlFile = () => path.join(app.getPath('userData'), 'control.json');

function persistSettings() {
  try {
    saveSettings(settingsFile(), settings);
  } catch {
    // 设置写入失败不阻断 UI
  }
}

function currentBounds() {
  if (!win || win.isDestroyed()) return null;
  return win.getBounds();
}

let persistTimer = null;
function schedulePersistBounds() {
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    const bounds = currentBounds();
    if (!bounds) return;
    settings = { ...settings, ...bounds };
    persistSettings();
  }, 500);
}

function sendOpacity() {
  if (win && !win.isDestroyed()) win.webContents.send('opacity', settings.opacity);
}

function setOpacity(value) {
  settings = { ...settings, opacity: clampOpacity(value) };
  persistSettings();
  sendOpacity();
}

function setAlwaysOnTop(value) {
  settings = { ...settings, alwaysOnTop: !!value };
  if (win && !win.isDestroyed()) win.setAlwaysOnTop(settings.alwaysOnTop);
  persistSettings();
  refreshTrayMenu();
}

function setClickThrough(value) {
  settings = { ...settings, clickThrough: !!value };
  if (win && !win.isDestroyed()) {
    win.setIgnoreMouseEvents(settings.clickThrough, { forward: true });
  }
  persistSettings();
  refreshTrayMenu();
}

function showWindow() {
  if (!win || win.isDestroyed()) return;
  win.show();
  win.focus();
  settings = { ...settings, windowHidden: false };
  persistSettings();
}

function hideWindow() {
  if (!win || win.isDestroyed()) return;
  win.hide();
  settings = { ...settings, windowHidden: true };
  persistSettings();
}

function toggleWindow() {
  if (!win || win.isDestroyed()) return;
  if (win.isVisible()) hideWindow();
  else showWindow();
}

// 外部（插件页面/工具）把设置写进 settings.json 后发来 apply-settings：
// 重新读盘并整体应用一次，窗口不必重启。
function applySettingsFromDisk({ resetPosition = false } = {}) {
  settings = { ...loadSettings(settingsFile()) };
  collector?.setRateView(settings.rateView);
  if (win && !win.isDestroyed()) {
    win.setAlwaysOnTop(settings.alwaysOnTop);
    win.setIgnoreMouseEvents(settings.clickThrough, { forward: true });
    const displays = screen.getAllDisplays();
    const primary = screen.getPrimaryDisplay();
    const source = resetPosition ? { ...settings, x: null, y: null } : settings;
    const bounds = resolveStartBounds(source, displays, primary);
    win.setBounds(bounds);
    if (settings.windowHidden) win.hide();
    else {
      win.show();
      sendOpacity();
    }
  }
  persistSettings();
  refreshTrayMenu();
}

function handleControl(control) {
  if (!control) return;
  if (control.action === 'quit') {
    quitApp();
  } else if (control.action === 'show') {
    showWindow();
  } else if (control.action === 'hide') {
    hideWindow();
  } else if (control.action === 'toggle') {
    toggleWindow();
  } else if (control.action === 'apply-settings') {
    applySettingsFromDisk();
  } else if (control.action === 'reset-position') {
    applySettingsFromDisk({ resetPosition: true });
  }
}

function startControlWatch() {
  // 以启动时已有的 seq 为基线：早于本次启动的指令不再执行。
  lastControlSeq = readControl(controlFile())?.seq ?? 0;
  setInterval(() => {
    const control = readControl(controlFile());
    if (!shouldApply(lastControlSeq, control)) return;
    lastControlSeq = control.seq;
    try {
      handleControl(control);
    } catch {
      // 单条指令失败不影响轮询
    }
  }, 500);
}

function quitApp() {
  quitting = true;
  try {
    writeHeartbeat(app.getPath('userData'), {
      pid: process.pid,
      ts: Date.now(),
      version: VERSION,
      quitByUser: true,
    });
  } catch {
    // 心跳失败不影响退出
  }
  hb?.stop();
  app.quit();
}

function buildTrayMenu() {
  return Menu.buildFromTemplate([
    { label: win?.isVisible() ? '隐藏' : '显示', click: toggleWindow },
    { type: 'separator' },
    {
      label: '鼠标穿透',
      type: 'checkbox',
      checked: settings.clickThrough,
      click: (item) => setClickThrough(item.checked),
    },
    {
      label: '置顶',
      type: 'checkbox',
      checked: settings.alwaysOnTop,
      click: (item) => setAlwaysOnTop(item.checked),
    },
    { label: '透明度重置', click: () => setOpacity(0.9) },
    { type: 'separator' },
    { label: '退出', click: quitApp },
  ]);
}

function refreshTrayMenu() {
  if (!tray) return;
  tray.setContextMenu(buildTrayMenu());
}

function createWindow() {
  const displays = screen.getAllDisplays();
  const primary = screen.getPrimaryDisplay();
  const bounds = resolveStartBounds(settings, displays, primary);

  win = new BrowserWindow({
    ...bounds,
    minWidth: 320,
    minHeight: 120,
    frame: false,
    transparent: true,
    alwaysOnTop: settings.alwaysOnTop,
    skipTaskbar: true,
    resizable: true,
    show: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  win.once('ready-to-show', () => {
    console.log(
      `WINDOW_READY pid=${process.pid} bounds=${JSON.stringify(win.getBounds())} url=${win.webContents.getURL()}`,
    );
    if (!settings.windowHidden) {
      win.show();
      win.webContents.send('opacity', settings.opacity);
    }
    if (START_CHECK) {
      setTimeout(() => quitApp(), START_CHECK_MS);
    }
  });

  win.on('move', schedulePersistBounds);
  win.on('resize', schedulePersistBounds);

  win.on('close', (event) => {
    if (quitting) return;
    event.preventDefault();
    hideWindow();
  });

  win.on('closed', () => {
    win = null;
  });

  if (settings.clickThrough) {
    win.setIgnoreMouseEvents(true, { forward: true });
  }

  return win;
}

function pickSnapshot(snapshot) {
  return {
    online: snapshot.online,
    stale: snapshot.stale,
    running: snapshot.concurrency?.running ?? 0,
    waiting: snapshot.concurrency?.waiting ?? 0,
    realtime: snapshot.realtime?.total ?? null,
    realtimeSampled: snapshot.realtime?.sampled ?? 0,
    avg5m: snapshot.avg5m ?? null,
    tokensToday: snapshot.today?.tokens ?? null,
    costToday: snapshot.today?.cost ?? null,
    unpriced: snapshot.today?.unpriced ?? 0,
    cacheHitToday: snapshot.today?.cacheHit ?? null,
    cacheHit7d: snapshot.cache7d ?? null,
    rates: snapshot.rates ?? null,
  };
}

function startDataPush() {
  let lastPush = 0;
  setInterval(() => {
    if (!collector?.snapshot) return;
    const now = Date.now();
    if (now - lastPush < PUSH_INTERVAL_MS) return;
    lastPush = now;
    if (win && !win.isDestroyed()) {
      win.webContents.send('snapshot', pickSnapshot(collector.snapshot));
    }
  }, 250);
}

function runSelftest() {
  const checks = {};
  const finish = (pass, detail) => {
    const report = { pass, checks, domText: detail?.domText ?? null, ts: Date.now() };
    try {
      fs.writeFileSync(SELFTEST_RESULT_FILE, JSON.stringify(report, null, 2), 'utf8');
    } catch {
      // 结果文件写失败时仍以退出码为准
    }
    console.log(pass ? 'SELFTEST_PASS' : 'SELFTEST_FAIL', JSON.stringify(checks));
    app.exit(pass ? 0 : 1);
  };

  ipcMain.on('selftest-dom', (_event, text) => {
    const domText = String(text ?? '');
    checks.realtime = domText.includes('29');
    checks.avg5m = domText.includes('36.7');
    checks.rateView = domText.includes('近 5 轮');
    checks.tokens = domText.includes('141.7M');
    checks.cost = domText.includes('$6.89');
    checks.unpriced = domText.includes('3 次未定价');
    checks.cacheHit = domText.includes('81.3%');
    checks.running = domText.includes('运行中 2');
    checks.waiting = domText.includes('等待 1');
    finish(Object.values(checks).every(Boolean), { domText });
  });

  win.webContents.once('did-finish-load', () => {
    setTimeout(() => {
      win.webContents.send('selftest-snapshot', SELFTEST_SNAPSHOT);
    }, 150);
  });

  setTimeout(() => {
    checks.timeout = false;
    finish(false, { domText: null });
  }, 20_000);
}

app.whenReady().then(() => {
  win = createWindow();

  if (SELFTEST) {
    runSelftest();
    return;
  }

  ipcMain.on('adjust-opacity', (_event, deltaPercent) => {
    const delta = Number(deltaPercent) || 0;
    setOpacity(settings.opacity + delta / 100);
  });

  ipcMain.on('open-tray-menu', () => {
    tray?.popUpContextMenu(buildTrayMenu());
  });

  const icon = nativeImage.createFromPath(path.join(ROOT, 'assets', 'icon.png'));
  tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon.resize({ width: 16, height: 16 }));
  tray.setToolTip('NovaDesk HUD');
  tray.setContextMenu(buildTrayMenu());
  tray.on('click', toggleWindow);
  startControlWatch();

  const { base, key } = resolveGateway(process.env);
  collector = new Collector({ base, key });
  collector.setRateView(settings.rateView);
  collector.start();
  startDataPush();

  if (SHOT_PATH) {
    // 截图模式：等首批实时快照 + 1.5s 稳定后抓图，然后优雅退出。
    const startedAt = Date.now();
    const waitForSnapshot = () => {
      const firstOk = collector.snapshot != null;
      if (firstOk) {
        setTimeout(async () => {
          try {
            const image = await win.webContents.capturePage();
            fs.mkdirSync(path.dirname(SHOT_PATH), { recursive: true });
            fs.writeFileSync(SHOT_PATH, image.toPNG());
            console.log(`SHOT_SAVED ${SHOT_PATH}`);
          } catch (err) {
            console.error('截图失败:', err);
          }
          quitApp();
        }, 1500);
        return;
      }
      if (Date.now() - startedAt > 30_000) {
        console.error('截图等待快照超时');
        quitApp();
        return;
      }
      setTimeout(waitForSnapshot, 250);
    };
    waitForSnapshot();
  }

  hb = startHeartbeat(app.getPath('userData'), VERSION);

  app.on('second-instance', () => {
    showWindow();
  });

  app.on('before-quit', () => {
    quitting = true;
  });

  app.on('window-all-closed', (event) => {
    event.preventDefault?.();
  });
});
