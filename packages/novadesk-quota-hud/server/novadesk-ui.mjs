import { execFile, execFileSync } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { join } from 'node:path';
import { home } from './paths.mjs';

function executable(env) {
  const candidates = [join(home(env), '.local/bin/novadesk'), '/Applications/novadesk.app/Contents/MacOS/novadesk'];
  for (const path of candidates) {
    try { accessSync(path, constants.X_OK); return path; } catch { /* next known install */ }
  }
  throw new Error('找不到 NovaDesk 应用，请直接点击 NovaDesk 菜单栏图标。');
}
// The app's own window cannot be asked to change page while it is running:
// on macOS a second launch only shows the window (internal/gui/instance_darwin.go),
// so `novadesk gui <page>` opens the page only on a cold start. Our settings
// page is self-contained, so settings opens in the default browser instead.
function novadeskRunning() {
  try { execFileSync('/usr/bin/pgrep', ['-x', 'novadesk'], { stdio: 'ignore' }); return true; }
  catch { return false; }
}

// What "打开 NovaDesk" runs: a running novadesk cannot be asked to change page
// (on macOS a second launch only shows its window), so it is brought forward;
// a cold novadesk starts on our plugin page.
export function commandFor(action, env = process.env, url = '', running = false) {
  if (!['panel', 'settings'].includes(action)) throw new Error('无效的 NovaDesk 窗口操作');
  if (action === 'settings') {
    return running
      ? { file: '/usr/bin/open', args: ['-b', 'com.yetone.novadesk'] }
      : { file: executable(env), args: ['gui', 'plugin-novadesk-quota-hud'] };
  }
  return { file: executable(env), args: ['panel'] };
}
export function novadeskUI(action, env = process.env, url = '') {
  const running = action === 'settings' ? novadeskRunning() : false;
  const { file, args } = commandFor(action, env, url, running);
  return new Promise((resolve, reject) => {
    execFile(file, args, { env, timeout: 5000, maxBuffer: 64 * 1024 }, error => {
      if (!error) return resolve();
      reject(new Error(action === 'settings' ? '未能打开 NovaDesk。' : 'NovaDesk 未能打开面板，请直接点击菜单栏图标。'));
    });
  });
}

// The settings page's Star button. A local `gh` CLI stars the repository
// directly; without one (or when it is not signed in) the project page opens
// in the browser instead. Both paths use the fixed repository only.
export const REPO_URL = 'https://github.com/biedongbin/novadesk-quota-hud';
export const REPO = 'biedongbin/novadesk-quota-hud';
export function starCommand(platform = process.platform) {
  if (platform === 'darwin') return { file: '/usr/bin/open', args: [REPO_URL] };
  if (platform === 'win32') return { file: 'cmd', args: ['/c', 'start', '', REPO_URL] };
  return { file: 'xdg-open', args: [REPO_URL] };
}
export function ghCandidates(env = process.env) {
  const list = [env.GH_PATH, join(home(env), '.local/bin/gh'), '/opt/homebrew/bin/gh', '/usr/local/bin/gh'];
  return list.filter(Boolean);
}
function ghPath(env) {
  for (const path of ghCandidates(env)) {
    try { accessSync(path, constants.X_OK); return path; } catch { /* next */ }
  }
  return '';
}
function run(file, args, env, timeout) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { env, timeout }, error => error ? reject(error) : resolve());
  });
}
export async function openStar(env = process.env, platform = process.platform) {
  const gh = ghPath(env);
  if (gh) {
    try {
      await run(gh, ['api', '-X', 'PUT', `/user/starred/${REPO}`], env, 10000);
      return { starred: true, via: 'gh' };
    } catch { /* no gh login, no network, or no permission: the page below */ }
  }
  const { file, args } = starCommand(platform);
  await run(file, args, env, 5000);
  return { starred: false, via: 'browser' };
}
