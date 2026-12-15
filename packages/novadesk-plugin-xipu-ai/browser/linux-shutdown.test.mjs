import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const companion = fileURLToPath(new URL('../.build/bin/companion', import.meta.url));
const fixture = new URL('./fixtures/chromium-stalled-close.mjs', import.meta.url);
const skip = process.platform !== 'linux' || !process.env.XIPU_CHROMIUM_EXECUTABLE_PATH || !existsSync(companion);

for (const prelogin of [true, false]) {
  test('Linux reaps stalled Chromium ' + (prelogin ? 'during' : 'after') + ' sign-in', { skip, timeout: 20000 }, async t => {
    const root = mkdtempSync(join(tmpdir(), 'xi-'));
    const temp = join(root, 'tmp'), marker = join(root, 'stalled');
    mkdirSync(temp);
    writeFileSync(join(temp, 'unrelated'), '');
    const sibling = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
    const siblingExit = once(sibling, 'exit');
    t.after(async () => { sibling.kill(); await siblingExit; });
    const owner = spawn(companion, [randomUUID(), 'modern'], {
      stdio: ['ignore', 'pipe', 'inherit'],
      env: { ...process.env, HOME: root, XDG_CACHE_HOME: root, NOVADESK_XIPU_CONFIG_DIR: join(root, 'settings'),
        TMPDIR: temp, NODE_OPTIONS: '--import=' + fixture.href, NOVADESK_XIPU_NODE: process.execPath,
        XIPU_TEST_STALLED: marker, XIPU_TEST_PRELOGIN: prelogin ? '1' : '0' }
    });
    const exit = once(owner, 'exit');
    t.signal.addEventListener('abort', () => owner.kill('SIGTERM'), { once: true });
    t.after(async () => {
      owner.kill('SIGTERM');
      const fallback = setTimeout(() => owner.kill('SIGKILL'), 8000);
      try { await exit; } finally { clearTimeout(fallback); }
      if (existsSync(marker)) {
        const { pid, profile } = JSON.parse(readFileSync(marker));
        // Release the suspended fixture if a regression leaves it alive.
        try {
          if (readFileSync('/proc/' + pid + '/cmdline', 'utf8').split('\0').includes('--user-data-dir=' + profile)) {
            process.kill(pid, 'SIGKILL');
          }
        } catch (error) {
          if (!['ENOENT', 'ESRCH'].includes(error.code)) throw error;
        }
      }
      rmSync(root, { recursive: true, force: true });
    });
    const lines = createInterface({ input: owner.stdout })[Symbol.asyncIterator]();
    if (prelogin) {
      while (!existsSync(marker + '.open')) {
        assert.equal(owner.exitCode, null, 'companion exited before the browser opened');
        await delay(20, undefined, { signal: t.signal });
      }
    } else {
      const reply = JSON.parse((await lines.next()).value);
      assert.equal(reply.ready, true, reply.error);
    }
    owner.kill('SIGTERM');
    assert.deepEqual(await exit, [prelogin ? 1 : 0, null]);
    const { browserGroup, workerGroup, processes, profile } = JSON.parse(readFileSync(marker));
    assert.notEqual(browserGroup, workerGroup);
    const remaining = processes.filter(id => existsSync('/proc/' + id));
    assert.deepEqual({ remaining, profileExists: existsSync(profile) }, { remaining: [], profileExists: false });
    assert.deepEqual(readdirSync(temp), ['unrelated']);
    assert.doesNotThrow(() => process.kill(sibling.pid, 0));
    t.diagnostic('Reaped ' + processes.length + ' browser-reported PIDs across the group boundary and removed session files.');
  });
}
