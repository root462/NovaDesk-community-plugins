import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { access, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { HOST_PATH, hostProof } from '../lib/host-sessions.mjs';
import { fakeGateway, temporary, waitFor } from './helpers.mjs';

async function freePort() {
  for (let attempt = 0; attempt < 16; attempt++) {
    const probe = createServer((_req, res) => res.end('fixture'));
    await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
    const port = probe.address().port;
    try { await (await fetch(`http://127.0.0.1:${port}/`)).text(); return port; }
    catch (error) { if (error.cause?.message !== 'bad port') throw error; }
    finally { probe.closeAllConnections(); await new Promise(resolve => probe.close(resolve)); }
  }
  throw new Error('No browser-compatible fixture port');
}

function host(t, dir, port, gateway) {
  const entry = new URL('../index.mjs', import.meta.url).href;
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    import readline from 'node:readline';
    readline.createInterface({ input: process.stdin, terminal: false }).on('close', () => process.exit(0));
    const plugin = (await import(${JSON.stringify(entry)})).default;
    try {
      await plugin.server({ directory: process.argv[1] }, { port: Number(process.argv[2]) });
      console.log('fixture ready');
    } catch (error) { console.error('fixture failed: ' + error.message); process.exit(1); }
  `, dir, String(port)], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, NOVADESK_ADDR: gateway, NOVADESK_GATEWAY_KEY: 'fixture-only', NOVADESK_PELICAN_BANK_SOURCE: '' } });
  let output = '', errors = '';
  child.stdout.on('data', bytes => { output += bytes; });
  child.stderr.on('data', bytes => { errors += bytes; });
  const exited = new Promise((resolve, reject) => { child.once('exit', resolve); child.once('error', reject); });
  const ready = (ms = 10000) => waitFor(() => {
    assert.equal(child.exitCode, null, errors);
    return output.includes('fixture ready');
  }, ms);
  const stop = async () => { child.stdin.end(); return exited; };
  t.after(async () => {
    child.stdin.end();
    if (child.exitCode === null) await Promise.race([exited, new Promise(resolve => setTimeout(resolve, 3000))]);
    if (child.exitCode === null) { child.kill(); await exited; }
  });
  return { child, ready, stop, exited, errors: () => errors };
}

const owner = dir => readFile(join(dir, 'novadesk-pelican-bench', 'runs', '.data-owner', 'owner.json'), 'utf8').then(JSON.parse);

test('two NovaDesk hosts share one writer; exiting the creator keeps the other host and active generation alive', { timeout: 30000 }, async t => {
  const dir = await temporary(t), port = await freePort(t), url = `http://127.0.0.1:${port}/`;
  const gateway = await fakeGateway(t, ({ res, chunk }) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    chunk({ choices: [{ delta: { content: 'retained shared-service reply' } }] });
  });
  const first = host(t, dir, port, gateway.url);
  await first.ready();
  const firstOwner = await owner(dir);
  const second = host(t, dir, port, gateway.url);
  await second.ready(5000);
  assert.equal((await owner(dir)).token, firstOwner.token, 'a second host must not open another history writer');
  const page = await (await fetch(url)).text(), token = page.match(/name="pelican-token" content="([^"]+)"/)[1];
  const headers = { 'content-type': 'application/json', 'x-pelican-token': token };
  const created = await fetch(url + 'api/runs', { method: 'POST', headers,
    body: JSON.stringify({ kind: 'candy', models: [{ id: 'fixture/one' }], timeoutMs: 0 }) });
  assert.equal(created.status, 201);
  const { runs } = await created.json(), id = runs[0].id;
  await waitFor(async () => (await (await fetch(url + 'api/runs/' + id, { headers })).json()).content === 'retained shared-service reply');
  assert.equal(await first.stop(), 0, first.errors());
  assert.equal((await owner(dir)).token, firstOwner.token);
  assert.equal((await fetch(url)).status, 200);
  assert.equal(gateway.seen.aborted, 0, 'closing the creating host must not interrupt another host\'s generation');
  assert.equal(await second.stop(), 0, second.errors());
  await waitFor(() => access(join(dir, 'novadesk-pelican-bench', 'runs', '.data-owner')).then(() => false, () => true));
  const saved = JSON.parse(await readFile(join(dir, 'novadesk-pelican-bench', 'runs', id, 'run.json'), 'utf8'));
  assert.equal(saved.status, 'interrupted');
  assert.equal(saved.content, 'retained shared-service reply');
  assert.equal(gateway.seen.requests.length, 1);
  const restarted = host(t, dir, port, gateway.url);
  await restarted.ready();
  assert.notEqual((await owner(dir)).token, firstOwner.token);
  assert.equal(await restarted.stop(), 0);
});

test('simultaneous NovaDesk startup elects one service and both loads finish within the host deadline', { timeout: 30000 }, async t => {
  const dir = await temporary(t), port = await freePort(t), gateway = await fakeGateway(t);
  const first = host(t, dir, port, gateway.url), second = host(t, dir, port, gateway.url);
  await Promise.all([first.ready(14000), second.ready(14000)]);
  const writing = await owner(dir);
  assert.ok(writing.pid > 0);
  assert.equal(await second.stop(), 0);
  assert.equal((await owner(dir)).token, writing.token);
  assert.equal(await first.stop(), 0);
  assert.equal(gateway.seen.requests.length, 0);
});

test('a foreign listener gives a specific port error before NovaDesk gives up and is never stopped', { timeout: 22000 }, async t => {
  const dir = await temporary(t), gateway = await fakeGateway(t);
  const foreign = createServer((_req, res) => res.end('foreign application'));
  await new Promise(resolve => foreign.listen(0, '127.0.0.1', resolve));
  t.after(() => { foreign.closeAllConnections(); return new Promise(resolve => foreign.close(resolve)); });
  const port = foreign.address().port, started = Date.now(), contender = host(t, dir, port, gateway.url);
  const code = await Promise.race([contender.exited, new Promise(resolve => setTimeout(() => resolve('missed host deadline'), 17000))]);
  assert.equal(code, 1, contender.errors());
  assert.match(contender.errors(), /端口.*占用/);
  assert.ok(Date.now() - started < 17000);
  assert.equal(await (await fetch(`http://127.0.0.1:${port}/`)).text(), 'foreign application');
  await assert.rejects(owner(dir), error => error.code === 'ENOENT');
});

test('abruptly ending either host preserves the remaining connection and the last disconnect releases the writer', { timeout: 20000 }, async t => {
  const dir = await temporary(t), port = await freePort(), gateway = await fakeGateway(t);
  const first = host(t, dir, port, gateway.url); await first.ready();
  const writing = await owner(dir), second = host(t, dir, port, gateway.url); await second.ready();
  first.child.kill(); await first.exited;
  assert.equal((await fetch(`http://127.0.0.1:${port}/`)).status, 200);
  assert.equal((await owner(dir)).token, writing.token);
  second.child.kill(); await second.exited;
  await waitFor(() => access(join(dir, 'novadesk-pelican-bench', 'runs', '.data-owner')).then(() => false, () => true));
  assert.equal(gateway.seen.requests.length, 0);
});

test('host control refuses browser credentials, invalid proofs and cross-origin requests without stopping the service', { timeout: 15000 }, async t => {
  const dir = await temporary(t), port = await freePort(), gateway = await fakeGateway(t);
  const first = host(t, dir, port, gateway.url); await first.ready();
  const writing = await owner(dir), url = `http://127.0.0.1:${port}`;
  const page = await (await fetch(url)).text(), token = page.match(/name="pelican-token" content="([^"]+)"/)[1];
  for (const path of [HOST_PATH, HOST_PATH + '/release']) {
    const nonce = randomBytes(16).toString('hex');
    for (const headers of [
      { 'x-pelican-token': token },
      { 'x-model-lab-nonce': nonce, 'x-model-lab-proof': '0'.repeat(64) },
      { origin: 'https://foreign.invalid', 'x-model-lab-nonce': nonce, 'x-model-lab-proof': hostProof(writing.token, path.endsWith('/release') ? 'release' : 'attach', nonce) },
    ]) {
      const response = await fetch(url + path, { method: 'POST', headers });
      assert.equal(response.status, 403);
      const text = await response.text(); assert.ok(!text.includes(writing.token)); assert.ok(!text.includes('fixture-only'));
      assert.equal(response.headers.get('access-control-allow-origin'), null);
    }
  }
  assert.equal((await owner(dir)).token, writing.token);
  assert.equal((await fetch(url)).status, 200);
  assert.equal(await first.stop(), 0);
});

test('changing the port cannot open a second writer in the same data directory', { timeout: 20000 }, async t => {
  const dir = await temporary(t), port = await freePort(), otherPort = await freePort(), gateway = await fakeGateway(t);
  const first = host(t, dir, port, gateway.url); await first.ready();
  const writing = await owner(dir), contender = host(t, dir, otherPort, gateway.url);
  const code = await Promise.race([contender.exited, new Promise(resolve => setTimeout(() => resolve('deadline'), 3000))]);
  assert.equal(code, 1, contender.errors());
  assert.match(contender.errors(), /数据目录|结果目录/);
  assert.equal((await owner(dir)).token, writing.token);
  assert.equal((await fetch(`http://127.0.0.1:${port}/`)).status, 200);
  assert.equal(gateway.seen.requests.length, 0);
});
