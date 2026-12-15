import { spawn } from 'node:child_process';
import { lstat, mkdir, mkdtemp, open, readFile, realpath, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { createLifecycle } from './lifecycle.mjs';
import {
  serializeThemePreferences,
  validateThemePreferences,
} from '../vendor/dreamskin/assets/theme-preferences.mjs';

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_ARCHIVE_BYTES = 32 * 1024 * 1024;
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const rootDefault = () => path.join(
  process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
  'CodexDreamSkin',
);
const packageRoot = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const adapterPath = path.join(packageRoot, 'scripts', 'adapter.ps1');
const startPath = path.join(packageRoot, 'vendor', 'dreamskin', 'scripts', 'start-dream-skin.ps1');
const enablePath = path.join(packageRoot, 'scripts', 'enable.ps1');
const ensureNodePath = path.join(packageRoot, 'scripts', 'ensure-node.ps1');
const connectionPath = path.join(packageRoot, 'scripts', 'connection.ps1');
const windowsPowerShell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const startMessages = new Map([
  ['cdp-launch-failed', 'Windows 无法以 DreamSkin 所需的方式启动 Codex。'],
  ['cdp-direct-access-denied', '此 Codex Store 版本的安装权限阻止了 DreamSkin 启动。'],
  ['cdp-endpoint-unavailable', 'Codex 启动后未开放可验证的本机调试接口。此客户端版本可能不支持实时换肤。'],
  ['port-unavailable', 'DreamSkin 需要的本机端口 9335 已被占用。'],
  ['state-reconciliation-failed', 'DreamSkin 无法安全恢复上次的运行状态。'],
  ['injector-start-failed', 'DreamSkin 注入器启动失败。'],
  ['renderer-verification-failed', 'DreamSkin 未能验证 Codex 窗口中的皮肤。'],
  ['superseded', '启动操作已被较新的 DreamSkin 操作取代。'],
]);
const preferencesName = 'theme-preferences.json';

function error(message, status = 400) {
  return Object.assign(new Error(message), { status });
}
function requireString(value, message) {
  if (typeof value !== 'string' || !value) throw error(message);
  return value;
}
function inside(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative === '' || (relative && !relative.startsWith('..') && !path.isAbsolute(relative));
}
async function assertNoReparse(root, target = root) {
  const absoluteRoot = path.resolve(root);
  const absoluteTarget = path.resolve(target);
  if (!inside(absoluteRoot, absoluteTarget)) throw error('路径超出 DreamSkin 数据目录。', 400);
  let current = absoluteTarget;
  while (true) {
    try {
      const item = await lstat(current);
      if (item.isSymbolicLink()) throw error('DreamSkin 数据路径不能包含符号链接或联接点。', 400);
    } catch (cause) {
      if (cause?.code !== 'ENOENT') throw cause;
    }
    if (current.toLowerCase() === absoluteRoot.toLowerCase()) break;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
}
async function assertNoReparsePath(target) {
  let current = path.resolve(target);
  while (true) {
    try {
      const item = await lstat(current);
      if (item.isSymbolicLink()) throw error('外部文件路径不能包含符号链接或联接点。', 400);
    } catch (cause) {
      if (cause?.code !== 'ENOENT') throw cause;
    }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
}
async function ensureRoot(root) {
  await mkdir(root, { recursive: true });
  await assertNoReparse(root);
  const item = await lstat(root);
  if (!item.isDirectory()) throw error('DreamSkin 数据目录不是文件夹。', 500);
}
async function atomicWrite(root, target, content) {
  await ensureRoot(root);
  await assertNoReparse(root, target);
  const temporary = path.join(root, `.${path.basename(target)}-${randomBytes(12).toString('hex')}.tmp`);
  await writeFile(temporary, content, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
  try {
    await assertNoReparse(root, temporary);
    await rename(temporary, target);
  } catch (cause) {
    await unlink(temporary).catch(() => {});
    throw cause;
  }
}
async function readPreferences(root) {
  const file = path.join(root, preferencesName);
  await assertNoReparse(root, file);
  try {
    const bytes = await readFile(file);
    if (bytes.length > 256 * 1024) throw new Error('too large');
    const data = JSON.parse(bytes.toString('utf8'));
    return validateThemePreferences(data);
  } catch (cause) {
    if (cause?.code === 'ENOENT') return { schemaVersion: 1, themes: {} };
    if (cause?.message === 'too large') throw error('主题偏好文件过大。', 500);
    throw error('主题偏好文件无效，拒绝覆盖。', 500);
  }
}
async function writePreferences(root, data) {
  const serialized = serializeThemePreferences(data);
  await atomicWrite(root, path.join(root, preferencesName), serialized);
}
async function getThemePreferences(root, id) {
  const data = await readPreferences(root);
  return Object.hasOwn(data.themes, id) ? data.themes[id] : {};
}
function replacePreferences(data, id, value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw error('主题偏好格式无效。');
  if (Object.keys(value).length) {
    Object.defineProperty(data.themes, id, { value, enumerable: true, writable: true, configurable: true });
  } else {
    delete data.themes[id];
  }
  try { return validateThemePreferences(data); }
  catch { throw error('主题偏好中有无效的设置。'); }
}
function imageExtension(extension) {
  if (typeof extension !== 'string') throw error('背景图片格式无效。');
  const normalized = extension.toLowerCase();
  if (!IMAGE_EXTENSIONS.has(normalized)) throw error('不支持的背景图片格式。');
  return normalized;
}
function imageData(data) {
  if (typeof data !== 'string' || !data || data.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) {
    throw error('背景图片编码无效。');
  }
  let bytes;
  try { bytes = Buffer.from(data, 'base64'); } catch { throw error('背景图片编码无效。'); }
  if (!bytes.length || bytes.length > MAX_IMAGE_BYTES) throw error('背景图片大小必须在 1 到 10 MiB 之间。');
  return bytes;
}
function archiveMetadata(metadata, size) {
  if (!metadata) return {};
  const expectedBytes = metadata.packageBytes;
  const expectedSha = metadata.packageSha256;
  if (!Number.isSafeInteger(expectedBytes) || expectedBytes !== size ||
      typeof expectedSha !== 'string' || !/^[a-f0-9]{64}$/i.test(expectedSha)) {
    throw error('主题包元数据与文件不匹配。');
  }
  return { packageBytes: expectedBytes, packageSha256: expectedSha.toLowerCase() };
}
function parseNativeOutput(value) {
  const text = Buffer.isBuffer(value) ? value.toString('utf8') : String(value ?? '');
  const trimmed = text.replace(/^\uFEFF/, '').trim();
  if (!trimmed) throw error('DreamSkin 操作没有返回结果。', 502);
  try { return JSON.parse(trimmed); } catch {
    const lines = trimmed.split(/\r?\n/).filter(Boolean);
    try { return JSON.parse(lines.at(-1)); } catch { throw error(trimmed.slice(-1000), 502); }
  }
}
async function defaultExecute({ file, args, input, timeout }) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'dreamskin-native-'));
  try {
    const stdoutPath = path.join(directory, 'stdout');
    const stderrPath = path.join(directory, 'stderr');
    const stdout = await open(stdoutPath, 'wx');
    let stderr;
    let result;
    try {
      stderr = await open(stderrPath, 'wx');
      result = await new Promise((resolve, reject) => {
        // Codex and the watcher can outlive PowerShell and inherit its output handles.
        const child = spawn(file, args, { windowsHide: true, stdio: ['pipe', stdout.fd, stderr.fd], timeout });
        child.once('error', cause => reject(cause.code === 'ENOENT'
          ? error('找不到 Windows PowerShell 5.1。请检查 Windows PowerShell 是否可用。', 503)
          : cause));
        child.once('exit', (code, signal) => resolve({ code, signal }));
        child.stdin.on('error', cause => { if (cause.code !== 'EPIPE') reject(cause); });
        child.stdin.end(input || '');
      });
    } finally {
      await Promise.all([stdout.close(), stderr?.close()]);
    }
    if (result.code === 0) return await readFile(stdoutPath, 'utf8');
    const detail = (await readFile(stderrPath, 'utf8')).trim();
    if (/PSSecurityException|AuthorizationManagerCheckFailed/.test(detail)) {
      throw error('PowerShell 执行策略阻止了插件脚本。请按插件 README 的「PowerShell 权限」操作。', 403);
    }
    if (result.signal) throw error('PowerShell 操作超时或被终止。请刷新状态后再试。', 504);
    throw error(detail || (await readFile(stdoutPath, 'utf8')).trim() || `PowerShell 操作失败（${result.code}）。`, 502);
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
}
async function liveProbe() {
  if (process.platform !== 'win32') return { connected: false, message: 'DreamSkin Windows 运行时只能在 Windows 上启用。' };
  try {
    const response = await fetch('http://127.0.0.1:9335/json/list', { redirect: 'error', signal: AbortSignal.timeout(1200) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const targets = await response.json();
    const target = Array.isArray(targets) && targets.find((item) => item?.type === 'page' && item?.url?.startsWith('app://'));
    if (!target) return { connected: false, message: 'Codex 未提供可验证的 DreamSkin 页面目标。' };
    const socket = String(target.webSocketDebuggerUrl || '');
    if (!/^ws:\/\/127\.0\.0\.1:9335\/devtools\/page\/[A-Za-z0-9._-]+$/.test(socket)) {
      return { connected: false, message: 'Codex 调试目标不是固定的本机页面。' };
    }
    return { connected: true, message: 'Codex 本机调试接口可用。' };
  } catch {
    return { connected: false, message: 'DreamSkin 尚未连接到 Codex（固定端口 9335）。' };
  }
}

export async function createLocalService({ root = rootDefault(), execute } = {}) {
  const requestedRoot = path.resolve(root);
  await ensureRoot(requestedRoot);
  const stateRoot = await realpath(requestedRoot);
  const run = execute || defaultExecute;
  let mutation = Promise.resolve();
  let restartConfirmation;
  let themeSnapshot;
  let themeRead;
  let themeGeneration = 0;
  const defaultStateRoot = path.resolve(rootDefault());
  const isDefaultRoot = stateRoot.toLowerCase() === defaultStateRoot.toLowerCase();
  const settingsRoot = isDefaultRoot ? path.join(path.dirname(defaultStateRoot), 'NovaDeskDreamSkin') : undefined;
  const lifecycle = createLifecycle({
    supported: process.platform === 'win32',
    recoveryAllowed: process.platform === 'win32' && isDefaultRoot && !inside(path.resolve(os.tmpdir()), stateRoot),
    settingsRoot,
    readNative: async () => parseNativeOutput(await run({ file: windowsPowerShell,
      args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'RemoteSigned', '-File', connectionPath, '-StateRoot', stateRoot],
      input: '', timeout: 15_000 })),
    saveSettings: async (settings) => {
      await assertNoReparsePath(settingsRoot);
      await atomicWrite(settingsRoot, path.join(settingsRoot, 'skin-settings.json'), JSON.stringify(settings));
    },
    serialize: operation => mutate(operation),
    recover: async () => {
      const result = parseNativeOutput(await run({ file: windowsPowerShell,
        args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'RemoteSigned', '-File', enablePath, '-RecoverExisting'],
        input: '', timeout: 30_000 }));
      if (result.outcome !== 'success' || result.category !== 'none') {
        throw error(result.detail || 'Codex 当前连接已改变，无法自动恢复皮肤。', 502);
      }
    },
  });
  function invalidateThemes() {
    themeGeneration++;
    themeSnapshot = undefined;
    themeRead = undefined;
  }
  const mutate = (operation) => {
    const next = mutation.then(async () => {
      invalidateThemes();
      lifecycle.invalidate();
      try { return await operation(); }
      finally { invalidateThemes(); lifecycle.invalidate(); }
    });
    mutation = next.catch(() => {});
    return next;
  };
  async function powershell(operation, payload = {}, timeout = 300_000) {
    const result = await run({
      file: windowsPowerShell,
      args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'RemoteSigned', '-File', adapterPath, '-Operation', operation, '-StateRoot', stateRoot],
      input: JSON.stringify(payload),
      timeout,
    });
    return parseNativeOutput(result);
  }
  async function readThemes({ forImage = false } = {}) {
    if (forImage && themeSnapshot && Date.now() - themeSnapshot.time < 2000) return themeSnapshot.value;
    if (themeRead) return themeRead;
    const generation = themeGeneration;
    const pending = (async () => {
      const value = process.platform === 'win32' ? await powershell('status') : { active: null, themes: [] };
      if (generation === themeGeneration) themeSnapshot = { time: Date.now(), value };
      return value;
    })();
    themeRead = pending;
    try { return await pending; }
    finally { if (themeRead === pending) themeRead = undefined; }
  }
  async function internalStatus() {
    const [raw, runtimeInstalled, live] = await Promise.all([readThemes(), runtimeAvailable(), liveProbe()]);
    const active = raw.active ? {
      id: String(raw.active.Id),
      name: String(raw.active.Name),
      image: 'api/image?theme=active',
      theme: raw.active.Theme,
      preferences: await getThemePreferences(stateRoot, String(raw.active.Id)),
      _imagePath: raw.active.ImagePath,
    } : null;
    const themes = Array.isArray(raw.themes) ? raw.themes.map((item) => ({
      id: String(item.Id), name: String(item.Name), _path: item.Path, _imagePath: item.ImagePath,
    })) : [];
    return { platform: process.platform, root: stateRoot, active, themes, runtimeInstalled: process.platform === 'win32' && runtimeInstalled, live };
  }
  async function runtimeAvailable() {
    try { await stat(startPath); await stat(enablePath); return true; } catch { return false; }
  }
  return {
    connection: lifecycle.connection,
    startRecovery: lifecycle.startRecovery,
    stopRecovery: lifecycle.stopRecovery,
    async status() {
      const current = await internalStatus();
      return { platform: current.platform, root: current.root, active: current.active && (({ _imagePath, ...publicActive }) => publicActive)(current.active), themes: current.themes.map(({ _path, _imagePath, ...theme }) => theme), runtimeInstalled: current.runtimeInstalled, live: current.live };
    },
    preferences({ themeId, preferences }) {
      return mutate(async () => {
        const id = requireString(themeId, '主题 ID 无效。');
        const data = await readPreferences(stateRoot);
        await writePreferences(stateRoot, replacePreferences(data, id, preferences));
        return { message: '主题偏好已保存。' };
      });
    },
    use({ id }) {
      return mutate(async () => {
        requireString(id, '主题 ID 无效。');
        if (process.platform !== 'win32') throw error('本地主题切换需要 Windows。', 501);
        const result = await powershell('use', { id });
        return { message: `已切换到「${result.Name}」。` };
      });
    },
    prepareRuntime() {
      return mutate(async () => {
        if (process.platform !== 'win32' || process.arch !== 'x64') throw error('运行时自动准备目前仅支持 Windows x64。', 501);
        const result = parseNativeOutput(await run({ file: windowsPowerShell,
          args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'RemoteSigned', '-File', ensureNodePath],
          input: '', timeout: 300_000 }));
        return { version: result.version, message: result.installed ? `Node.js ${result.version} 已下载并通过校验。` : `Node.js ${result.version} 已通过校验，可以使用。` };
      });
    },
    enable({ restartToken } = {}) {
      return mutate(async () => {
        if (process.platform !== 'win32') throw error('DreamSkin 运行时只能在 Windows 上启用。', 501);
        if (stateRoot.toLowerCase() !== (await realpath(rootDefault())).toLowerCase()) {
          throw error('启用 DreamSkin 需要使用默认的 CodexDreamSkin 数据目录。', 409);
        }
        const restart = restartToken !== undefined;
        if (restart && (typeof restartToken !== 'string' || restartToken !== restartConfirmation?.token || Date.now() >= restartConfirmation.expires)) {
          throw error('重启确认已失效，请重新点击「在 Codex 中启用」。', 409);
        }
        restartConfirmation = undefined;
        // Production preflight avoids a slow failed startup just to discover missing CDP.
        // Existing injected executors retain the original one-command enable contract.
        if (!restart && !execute) {
          const current = await lifecycle.connection({ fresh: true });
          if (current.restartRequired) {
            restartConfirmation = { token: randomBytes(16).toString('hex'), expires: Date.now() + 5 * 60_000 };
            return { outcome: 'restart-required', restartToken: restartConfirmation.token };
          }
        }
        const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'RemoteSigned', '-File', enablePath];
        if (restart) args.push('-RestartExisting');
        const result = parseNativeOutput(await run({ file: windowsPowerShell, args, input: '', timeout: 300_000 }));
        if (result.outcome === 'success' && result.category === 'none') {
          await lifecycle.markEnabled();
          return { outcome: 'enabled', message: 'DreamSkin 已启用，Codex 窗口中的皮肤已通过验证。' };
        }
        if (!restart && result.category === 'restart-required') {
          restartConfirmation = { token: randomBytes(16).toString('hex'), expires: Date.now() + 5 * 60_000 };
          return { outcome: 'restart-required', restartToken: restartConfirmation.token };
        }
        const detail = typeof result.detail === 'string' ? result.detail.trim().slice(0, 900) : '';
        let message = startMessages.get(result.category) || 'DreamSkin 无法启用。';
        if (result.category === 'internal-start-failure' && /Node\.js|node\.exe|Authenticode/i.test(detail)) {
          message = 'Node.js 运行时准备失败。请按 README 的「运行时安装」步骤重试或使用 Windows 离线包。';
        } else if (detail.includes('official OpenAI.Codex Store package')) {
          message = '需要安装可验证的官方 Codex Windows Store 版。';
        }
        throw error(detail ? `${message} ${detail}` : message, 502);
      });
    },
    background({ name, data, extension }) {
      return mutate(async () => {
        const bytes = imageData(data);
        const ext = imageExtension(extension);
        if (process.platform !== 'win32') throw error('背景图片设置需要 Windows。', 501);
        const result = await powershell('background', { name: typeof name === 'string' ? name : '', data: bytes.toString('base64'), extension: ext });
        const newId = String(result.Id);
        return { message: '背景图片已更新。', id: newId, name: String(result.Name) };
      });
    },
    importArchive(archivePath, metadata) {
      return mutate(async () => {
        const archive = path.resolve(requireString(archivePath, '主题包路径无效。'));
        await assertNoReparsePath(archive);
        const archiveStat = await stat(archive);
        if (!archiveStat.isFile() || archiveStat.size < 1 || archiveStat.size > MAX_ARCHIVE_BYTES) throw error('主题 ZIP 大小无效。');
        const checked = archiveMetadata(metadata, archiveStat.size);
        if (process.platform !== 'win32') throw error('主题包导入需要 Windows。', 501);
        const result = await powershell('import', { archivePath: archive, ...checked });
        return { message: result.Status === 'Duplicate' ? '主题已经存在。' : '主题已导入。', imported: result };
      });
    },
    save({ name }) {
      return mutate(async () => {
        if (process.platform !== 'win32') throw error('保存主题需要 Windows。', 501);
        const before = await internalStatus();
        if (!before.active) throw error('当前没有可保存的活动主题。');
        const previousPreferences = before.active.preferences;
        const result = await powershell('save', { name });
        const savedId = String(result.Id);
        if (Object.keys(previousPreferences).length) {
          const prefs = await readPreferences(stateRoot);
          await writePreferences(stateRoot, replacePreferences(prefs, savedId, previousPreferences));
        }
        return { message: `主题「${result.Name}」已保存。`, id: savedId, name: String(result.Name) };
      });
    },
    async image(theme = 'active') {
      const current = await readThemes({ forImage: true });
      let imagePath = current.active?.ImagePath;
      if (theme !== 'active') {
        const id = requireString(theme, '主题 ID 无效。');
        if (current.active && id === String(current.active.Id)) imagePath = current.active.ImagePath;
        else imagePath = current.themes.find((item) => String(item.Id) === id)?.ImagePath;
      }
      if (!imagePath) throw error('找不到主题背景图片。', 404);
      imagePath = path.resolve(imagePath);
      await assertNoReparse(stateRoot, imagePath);
      if (!inside(stateRoot, imagePath)) throw error('主题背景图片路径无效。', 500);
      const item = await stat(imagePath);
      if (!item.isFile() || item.size > MAX_IMAGE_BYTES) throw error('背景图片大小无效。', 500);
      const ext = path.extname(imagePath).toLowerCase();
      const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
      return { path: imagePath, mime };
    },
  };
}
