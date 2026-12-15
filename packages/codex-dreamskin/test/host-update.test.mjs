import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import net from 'node:net';
import { cp, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

async function launch(directory, environment, port) {
  const script = `import plugin from ${JSON.stringify(pathToFileURL(join(directory, 'index.mjs')).href)}; await plugin({}, {port:${port}}); console.log('READY'); setInterval(()=>{},1000);`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', script], { env: environment, stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk; });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { child.kill(); reject(new Error('Host startup timed out: ' + stderr)); }, 8000);
    child.once('exit', code => { clearTimeout(timer); reject(new Error(`Host exited ${code}: ${stderr}`)); });
    child.stdout.on('data', chunk => { if (chunk.toString().includes('READY')) { clearTimeout(timer); resolve(); } });
  });
  return child;
}
async function stop(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, 'exit');
  child.kill();
  await exited;
}

test('a replacement plugin host republishes its page and takes over when the old host exits', { timeout: 20000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'dreamskin-host-update-'));
  let oldHost, newHost;
  try {
    const source = new URL('../', import.meta.url);
    const oldDirectory = join(root, 'old');
    const newDirectory = join(root, 'new');
    for (const directory of [oldDirectory, newDirectory]) {
      await mkdir(join(directory, 'page'), { recursive: true });
      for (const file of ['index.mjs', 'package.json', 'src']) await cp(new URL(file, source), join(directory, file), { recursive: true });
      await mkdir(join(directory, 'vendor', 'dreamskin', 'assets'), { recursive: true });
      await cp(new URL('vendor/dreamskin/assets/theme-preferences.mjs', source), join(directory, 'vendor/dreamskin/assets/theme-preferences.mjs'));
      await mkdir(join(directory, 'scripts'), { recursive: true });
      await cp(new URL('scripts/node-runtime.json', source), join(directory, 'scripts/node-runtime.json'));
    }
    const probe = net.createServer();
    await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
    const port = probe.address().port;
    await new Promise(resolve => probe.close(resolve));
    const environment = { ...process.env, LOCALAPPDATA: join(root, 'user-data') };
    oldHost = await launch(oldDirectory, environment, port);
    const original = await readFile(join(oldDirectory, 'page/connection.js'), 'utf8');
    const url = JSON.parse(original.match(/= (".*");/)[1]);
    newHost = await launch(newDirectory, environment, port);
    assert.equal(await readFile(join(newDirectory, 'page/connection.js'), 'utf8'), original);
    assert.equal((await fetch(new URL('api/identity', url))).status, 200);
    await stop(oldHost);
    await rm(oldDirectory, { recursive: true, force: true });
    await new Promise((resolve, reject) => {
      const deadline = Date.now() + 8000;
      const check = async () => {
        try { if ((await fetch(new URL('api/identity', url), { signal: AbortSignal.timeout(500) })).ok) return resolve(); } catch {}
        if (Date.now() >= deadline) return reject(new Error('Replacement did not take over'));
        setTimeout(check, 100);
      };
      check();
    });
    assert.equal(await readFile(join(newDirectory, 'page/connection.js'), 'utf8'), original);
  } finally {
    await stop(oldHost); await stop(newHost);
    await rm(root, { recursive: true, force: true });
  }
});
