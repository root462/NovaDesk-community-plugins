import { spawn } from 'node:child_process';

/** Only a plain http(s) URL reaches the system opener: no spaces, quotes or shell characters. */
const SAFE_URL = /^https?:\/\/[^\s"'`&|<>^]+$/i;

/** The command each platform uses to open a URL in the user's default browser. */
export function openerCommand(url, platform = process.platform) {
  if (!SAFE_URL.test(String(url))) return null;
  if (platform === 'win32') return { command: 'cmd', args: ['/c', 'start', '', url] };
  if (platform === 'darwin') return { command: 'open', args: [url] };
  return { command: 'xdg-open', args: [url] };
}

/** Open a page in the default browser. Returns whether the opener was started; never throws. */
export function openInBrowser(url, { platform = process.platform, spawnFn = spawn } = {}) {
  const spec = openerCommand(url, platform);
  if (!spec) return false;
  try {
    const child = spawnFn(spec.command, spec.args, { detached: true, stdio: 'ignore' });
    child?.unref?.();
    return true;
  } catch {
    return false;
  }
}
