// RYP: exercise the installed Windows NovaDesk host with synthetic data and a local gateway.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, readFile, writeFile, access, cp, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: { novadesk: { type: 'string' }, bun: { type: 'string' }, output: { type: 'string' } } });
assert.equal(process.platform, 'win32', 'This acceptance checks Windows job-object teardown');
assert.ok(values.novadesk && values.bun && values.output, 'Pass --novadesk, --bun and --output');
const output = resolve(values.output); await mkdir(output, { recursive: true });
const root = await mkdtemp(join(output, 'isolated-'));
const configHome = join(root, 'config'), cacheHome = join(root, 'cache'), config = join(configHome, 'novadesk');
const fixture = join(root, 'plugin'), data = join(config, 'novadesk-pelican-bench', 'runs');
await mkdir(config, { recursive: true }); await mkdir(cacheHome); await mkdir(fixture);
const exists = path => access(path).then(() => true, error => { if (error.code === 'ENOENT') return false; throw error; });
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, timeout = 12000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { const value = await check(); if (value) return value; await delay(20); }
  throw new Error('Real NovaDesk did not reach the expected state before the deadline');
}
async function listen(server) {
  for (let attempt = 0; attempt < 16; attempt++) {
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    const port = server.address().port;
    try { await (await fetch(`http://127.0.0.1:${port}/`)).text(); return port; }
    catch (error) { if (error.cause?.message !== 'bad port') throw error; }
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  }
  throw new Error('No browser-compatible isolated port');
}
let requests = 0;
const gateway = createServer(async (req, res) => {
  if (req.url === '/v1/models') { res.setHeader('content-type', 'application/json'); res.end('{"data":[{"id":"fixture/one"}]}'); return; }
  if (req.url === '/v1/chat/completions' && req.method === 'POST') {
    for await (const bytes of req) { /* Only synthetic requests reach this local listener. */ }
    requests++; res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: 'retained real-host reply' } }] }) + '\n\n'); return;
  }
  res.end('local fixture');
});
const gatewayPort = await listen(gateway), reservation = createServer((_req, res) => res.end('fixture'));
const port = await listen(reservation); await new Promise(resolve => reservation.close(resolve));
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/KEY|TOKEN|SECRET|PASSWORD/i.test(name) && !name.startsWith('NOVADESK_') && !name.startsWith('XDG_')));
Object.assign(env, { XDG_CONFIG_HOME: configHome, XDG_CACHE_HOME: cacheHome, NOVADESK_BUN: resolve(values.bun),
  NOVADESK_ADDR: `127.0.0.1:${gatewayPort}`, NOVADESK_GATEWAY_KEY: 'synthetic-host-only', NOVADESK_PELICAN_BANK_SOURCE: '' });
const children = [], report = { at: new Date().toISOString(), root, novadesk: resolve(values.novadesk), bun: resolve(values.bun), port, cases: [] };
function start(args, tag) {
  const child = spawn(resolve(values.novadesk), args, { env: { ...env, MODEL_LAB_FIXTURE_HOST: tag }, cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = '', failure;
  child.stdout.on('data', bytes => { out += bytes; }); child.stderr.on('data', bytes => { err += bytes; });
  const exited = new Promise(resolve => { child.once('exit', resolve); child.once('error', error => { failure = error; resolve(-1); }); });
  const host = { child, exited, tag, async saveLog() { await writeFile(join(output, tag + '.log'), out + err); }, async result() {
    const code = await exited;
    await writeFile(join(output, tag + '.log'), out + err);
    if (failure) throw failure;
    assert.equal(code, 0, err || out);
    return out;
  } };
  children.push(host); return host;
}
const marker = () => readFile(join(data, '.data-owner', 'owner.json'), 'utf8').then(JSON.parse);
const release = host => writeFile(join(config, 'release-' + host.tag), 'release');
async function ready(host) {
  return until(async () => {
    if ((host.child.exitCode ?? host.child.signalCode) !== null) { await host.saveLog(); throw new Error('The isolated host exited before attachment; see ' + host.tag + '.log'); }
    const path = join(config, 'ready-' + host.tag);
    return await exists(path) && JSON.parse(await readFile(path, 'utf8'));
  });
}
try {
  const paths = await start(['data'], 'data-paths').result();
  assert.ok(paths.replaceAll('/', '\\').toLowerCase().includes(config.toLowerCase()), 'NovaDesk did not honor isolated XDG_CONFIG_HOME');
  await cp(new URL('../package.json', import.meta.url), join(fixture, 'package.json'));
  // Hold only the test wrapper so two real CLI hosts overlap; production code
  // launches the real service, owns the sessions and performs all shutdown work.
  await writeFile(join(fixture, 'index.mjs'), `
    import plugin from ${JSON.stringify(new URL('../index.mjs', import.meta.url).href)};
    import { writeFile, access } from 'node:fs/promises';
    import { join } from 'node:path';
    export default { ...plugin, async server(input, options) {
      const result = await plugin.server(input, options), tag = process.env.MODEL_LAB_FIXTURE_HOST;
      await writeFile(join(input.directory, 'ready-' + tag), JSON.stringify({ hostPid: process.pid }));
      while (!(await access(join(input.directory, 'release-' + tag)).then(() => true, () => false))) await new Promise(resolve => setTimeout(resolve, 20));
      return result;
    } };
  `);
  await writeFile(join(config, 'providers.json'), '{"providers":[],"noAutoGroups":true}');
  await writeFile(join(config, 'plugins.yml'), 'preset: essentials\nsettled: 1\nplugins: []\n');
  await writeFile(join(config, 'plugins.json'), JSON.stringify({ plugins: [{ spec: fixture, options: { port } }] }));
  for (const abrupt of [false, true]) {
    // NovaDesk may answer a later CLI list from its cached load report without
    // starting Bun; remove only this fixture's report to require a fresh host.
    await unlink(join(config, 'plugin-loaded.json')).catch(error => { if (error.code !== 'ENOENT') throw error; });
    const mode = abrupt ? 'forced' : 'normal', began = Date.now();
    const first = start(['plugin', 'list', '--json'], mode + '-creator'), firstReady = await ready(first), original = await marker();
    const second = start(['plugin', 'list', '--json'], mode + '-second'), secondReady = await ready(second);
    assert.equal((await marker()).token, original.token, 'Both real hosts must share one writer');
    const url = `http://127.0.0.1:${port}/`, page = await (await fetch(url)).text();
    const token = page.match(/name="pelican-token" content="([^"]+)"/)[1], headers = { 'x-pelican-token': token, 'content-type': 'application/json' };
    const response = await fetch(url + 'api/runs', { method: 'POST', headers, body: JSON.stringify({ kind: 'candy', models: [{ id: 'fixture/one' }], timeoutMs: 0 }) });
    assert.equal(response.status, 201); const id = (await response.json()).runs[0].id;
    await until(async () => (await (await fetch(url + 'api/runs/' + id, { headers })).json()).content === 'retained real-host reply');
    if (abrupt) { first.child.kill(); await first.exited; }
    else { await release(first); const result = JSON.parse(await first.result()); assert.ok(result.loaded?.some(item => item.spec === fixture && !item.error)); }
    assert.equal((await marker()).token, original.token);
    assert.equal((await fetch(url)).status, 200, 'The shared service must survive the creating NovaDesk Windows job');
    const active = await (await fetch(url + 'api/runs/' + id, { headers })).json();
    assert.equal(active.status, 'running'); assert.equal(active.content, 'retained real-host reply');
    if (abrupt) { second.child.kill(); await second.exited; }
    else { await release(second); const result = JSON.parse(await second.result()); assert.ok(result.loaded?.some(item => item.spec === fixture && !item.error)); }
    await until(async () => !await exists(join(data, '.data-owner')), 5000);
    const saved = JSON.parse(await readFile(join(data, id, 'run.json'), 'utf8'));
    assert.equal(saved.status, 'interrupted'); assert.equal(saved.content, 'retained real-host reply');
    const favorites = JSON.parse(await readFile(join(data, '.favorites', 'state.json'), 'utf8'));
    assert.equal(favorites.schema, 3);
    report.cases.push({ mode, creatorPid: first.child.pid, secondPid: second.child.pid, firstHostPid: firstReady.hostPid, secondHostPid: secondReady.hostPid,
      backendPid: original.pid, oneWriter: true, survivedCreatorJob: true, finalReplySaved: true, ownerReleased: true, elapsedMs: Date.now() - began });
  }
  assert.equal(requests, 2);
  report.syntheticGenerationRequests = requests;
  console.log('PASS real Windows NovaDesk: two concurrent hosts, creator job exit, forced host exits, final reply persistence and writer release');
} catch (error) {
  report.error = error.stack; process.exitCode = 1; console.error(error.stack);
} finally {
  for (const host of children) if (host.child.exitCode === null && host.child.signalCode === null) { host.child.kill(); await host.exited; }
  for (const host of children) await host.saveLog();
  await until(async () => !await exists(join(data, '.data-owner')), 5000).catch(() => {});
  gateway.closeAllConnections(); await new Promise(resolve => gateway.close(resolve));
  await writeFile(join(output, 'real-host-lifecycle.json'), JSON.stringify(report, null, 2));
}
