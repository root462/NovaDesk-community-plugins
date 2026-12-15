import { lstat, readFile } from 'node:fs/promises';
import path from 'node:path';

// Kept independent of themes: the connection path never scans the theme store.
export function createLifecycle({ supported, recoveryAllowed, settingsRoot, readNative, saveSettings,
  recover, serialize, now = Date.now, schedule = setTimeout, cancel = clearTimeout }) {
  let snapshot;
  let pending;
  let monitorTask;
  let timer;
  let monitoring = false;
  let recovering = false;
  let lastError = null;
  let nextAttemptAt = 0;
  let failures = 0;
  let enabledAfterSuccess = false;
  let generation = 0;

  async function optedIn(native) {
    if (enabledAfterSuccess) return true;
    if (settingsRoot) {
      const file = path.join(settingsRoot, 'skin-settings.json');
      try {
        // Never follow a settings file supplied by a junction or symlink.
        for (let current = settingsRoot; ; current = path.dirname(current)) {
          if ((await lstat(current)).isSymbolicLink()) throw new Error('DreamSkin 设置路径无效。');
          if (path.dirname(current) === current) break;
        }
        const item = await lstat(file);
        if (item.isSymbolicLink() || !item.isFile()) throw new Error('DreamSkin 设置路径无效。');
        const settings = JSON.parse(await readFile(file, 'utf8'));
        if (settings.schemaVersion !== 1 || typeof settings.enabled !== 'boolean') throw new Error('DreamSkin 启用设置无效。');
        return settings.enabled;
      } catch (cause) {
        if (cause.code !== 'ENOENT') throw cause;
      }
    }
    return native.historicalEnabled === true;
  }

  function invalidate() { generation++; snapshot = undefined; }
  async function connection({ fresh = false } = {}) {
    if (!fresh && snapshot && now() - snapshot.at < 2000) return decorate(snapshot.value);
    if (pending) return decorate(await pending);
    const currentGeneration = generation;
    pending = (async () => {
      const value = { supported: false, processRunning: false, cdpReady: false, watcherRunning: false,
        enabled: false, phase: 'unsupported', message: 'DreamSkin 需要 Windows 上可验证的官方 Codex Store 版。', restartRequired: false };
      if (!supported) return value;
      try {
        const native = await readNative();
        value.supported = native.supported === true;
        value.processRunning = native.processRunning === true;
        value.cdpReady = value.processRunning && native.cdpReady === true;
        value.watcherRunning = native.watcherRunning === true;
        value.enabled = await optedIn(native);
        if (native.error) {
          value.phase = 'error'; value.message = String(native.error);
        } else if (!value.supported) {
          value.message = native.message || value.message;
        } else if (!value.processRunning) {
          value.phase = 'stopped'; value.message = value.enabled ? 'Codex 未运行；通过 NovaDesk 启动器启动可自动恢复皮肤。' : 'Codex 未运行。';
        } else if (!value.cdpReady) {
          value.phase = 'restart-required'; value.restartRequired = true;
          value.message = 'Codex 已运行，但没有可验证的调试接口。确认重启后可启用皮肤；下次请通过 NovaDesk 启动器启动。';
        } else if (native.applied === true) {
          value.phase = 'applied'; value.message = value.watcherRunning ? 'Codex 正在运行，皮肤已验证并持续保持。' : '皮肤已验证；持续恢复进程尚未运行。';
          if (value.watcherRunning) { lastError = null; failures = 0; nextAttemptAt = 0; }
        } else {
          value.phase = 'connecting'; value.message = 'Codex 调试接口已验证，正在等待皮肤应用。';
        }
      } catch (cause) {
        value.phase = 'error'; value.message = cause.message || String(cause);
      }
      return value;
    })();
    try {
      const value = await pending;
      if (generation === currentGeneration) snapshot = { at: now(), value };
      return decorate(value);
    } finally { pending = undefined; }
  }
  function decorate(value) {
    const result = { ...value, autoRestore: { enabled: Boolean(value.enabled && recoveryAllowed),
      monitoring, recovering, lastError, nextAttemptAt: nextAttemptAt || null } };
    if (lastError && value.processRunning && value.cdpReady && !recovering && value.phase !== 'applied') {
      result.phase = 'error'; result.message = `皮肤自动恢复失败：${lastError}`;
    }
    return result;
  }
  async function markEnabled() {
    // Write only after the explicit enable/verified recovery succeeded.
    if (settingsRoot) await saveSettings({ schemaVersion: 1, enabled: true });
    enabledAfterSuccess = true;
    lastError = null; failures = 0; nextAttemptAt = 0; invalidate();
  }
  async function tick(runGeneration) {
    try {
      const current = await connection({ fresh: true });
      if (!monitoring || runGeneration !== monitorGeneration || !current.enabled || !current.supported || !current.processRunning || !current.cdpReady ||
        (current.phase === 'error' && !lastError) || current.watcherRunning || now() < nextAttemptAt) return;
      await serialize(async () => {
        // Check again after queued user mutations, and let the native script recheck under its operation lock.
        if (!monitoring || runGeneration !== monitorGeneration) return;
        invalidate();
        const latest = await connection({ fresh: true });
        if (!latest.enabled || !latest.supported || !latest.processRunning || !latest.cdpReady || (latest.phase === 'error' && !lastError) || latest.watcherRunning) return;
        recovering = true;
        nextAttemptAt = now() + 60_000;
        try {
          await recover();
          lastError = null; failures = 0;
        } catch (cause) {
          lastError = cause.message || String(cause);
          failures++;
          nextAttemptAt = now() + Math.min(15 * 60_000, 60_000 * 2 ** Math.min(failures - 1, 4));
        } finally { recovering = false; invalidate(); }
      });
    } catch (cause) {
      lastError = cause.message || String(cause);
      nextAttemptAt = now() + 60_000;
    } finally {
      if (monitoring && runGeneration === monitorGeneration) scheduleTick(15_000);
    }
  }
  let monitorGeneration = 0;
  function scheduleTick(delay) {
    const runGeneration = monitorGeneration;
    timer = schedule(async () => {
      if (monitorTask) await monitorTask;
      if (!monitoring || runGeneration !== monitorGeneration) return;
      const task = tick(runGeneration);
      monitorTask = task;
      try { await task; } finally { if (monitorTask === task) monitorTask = undefined; }
    }, delay);
    timer?.unref?.();
  }
  return {
    connection, invalidate, markEnabled,
    startRecovery() {
      if (!recoveryAllowed || monitoring) return;
      monitoring = true; monitorGeneration++;
      scheduleTick(0);
    },
    stopRecovery() {
      monitoring = false; monitorGeneration++;
      if (timer !== undefined) cancel(timer);
      timer = undefined;
    },
  };
}
