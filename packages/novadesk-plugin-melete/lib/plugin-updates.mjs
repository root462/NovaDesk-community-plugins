import { existsSync, readFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';

const day = 24 * 60 * 60 * 1000;
const stableVersion = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/;

function isNewer(current, latest) {
  const oldParts = current.split('.').map(Number);
  const newParts = latest.split('.').map(Number);
  for (const [index, part] of newParts.entries()) {
    if (part !== oldParts[index]) return part > oldParts[index];
  }
  return false;
}

export function createPluginUpdates(root, source, { request = fetch, now = Date.now } = {}) {
  let pkg;
  try {
    pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  } catch {
    pkg = {};
  }
  if (!pkg || !/^[-a-z0-9]+-plugin-melete$/.test(pkg.name) || !stableVersion.test(pkg.version)) {
    return { version: '', channel: 'local', key: null, check: async () => ({ status: 'local' }) };
  }
  const installedNpm = source === 'npm' && resolve(root).split(sep).includes('node_modules');
  const installedRelease = source === 'github' && pkg.meleteRelease === 'github' && !existsSync(join(root, '.git'));
  const channel = installedNpm ? 'npm' : installedRelease ? 'github' : 'local';
  const repository = `https://github.com/yancanny/${pkg.name}`;
  const key = `${pkg.name}:${channel}:${pkg.version}`;
  let lastAttempt = null;
  let pending;

  async function check(mode) {
    if (channel === 'local' || !stableVersion.test(pkg.version)) return { status: 'local' };
    if (pending) return pending;
    if (mode === 'auto' && lastAttempt && now() - lastAttempt.checkedAt < day) return lastAttempt;

    pending = (async () => {
      const checkedAt = now();
      try {
        const response = await request(channel === 'npm'
          ? `https://registry.npmjs.org/${pkg.name}/latest`
          : `https://api.github.com/repos/yancanny/${pkg.name}/releases/latest`,
        {
          signal: AbortSignal.timeout(5000),
          redirect: 'error',
          credentials: 'omit',
          headers: { Accept: 'application/json' },
        });
        if (response.status === 404 && channel === 'github') return { status: 'unavailable', checkedAt };
        if (!response.ok) throw new Error('update-source-unavailable');
        const result = await response.json();
        const tag = channel === 'github' ? result.tag_name : '';
        const latest = channel === 'npm' ? result.version : typeof tag === 'string' ? tag.replace(/^v/, '') : '';
        if (!stableVersion.test(latest) ||
          (channel === 'npm' && result.name !== pkg.name) ||
          (channel === 'github' && (result.prerelease || result.draft))) {
          return { status: 'unavailable', checkedAt };
        }
        return isNewer(pkg.version, latest) ? {
          status: 'available', current: pkg.version, latest, checkedAt,
          url: channel === 'npm' ? `${repository}/releases` : `${repository}/releases/tag/${tag}`,
        } : { status: 'current', checkedAt };
      } catch {
        return { status: 'unavailable', checkedAt };
      }
    })();
    try {
      lastAttempt = await pending;
      return lastAttempt;
    } finally {
      pending = undefined;
    }
  }

  return { version: pkg.version, channel, key, check };
}
