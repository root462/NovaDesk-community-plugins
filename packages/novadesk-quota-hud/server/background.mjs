// The host may retire after any CLI or plugin reload. Serve the panel in its
// own process group so the service and its window share a durable lifetime.
import { spawn } from 'node:child_process';
import { closeSync, mkdirSync, openSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stateDir } from './paths.mjs';

export function startBackground(options = {}, env = process.env) {
  const dir = stateDir(env);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const fd = openSync(join(dir, 'service.log'), 'a', 0o600);
  try {
    const child = spawn(process.execPath, [fileURLToPath(new URL('./main.mjs', import.meta.url)), '--background',
      '--host-pid', String(process.pid), '--host-options', JSON.stringify(options)], {
      env, detached: true, stdio: ['ignore', fd, fd],
    });
    child.on('error', error => console.error('[quota-hud]', error.message));
    child.unref();
    return child.pid;
  } finally { closeSync(fd); }
}
