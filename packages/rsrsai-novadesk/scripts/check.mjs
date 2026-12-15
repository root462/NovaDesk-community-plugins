import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync, utimesSync, unlinkSync } from 'node:fs';
import { resolve, join, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createHmac } from 'node:crypto';
import { onRequest, onResponse, reset } from '../respire.hooks.mjs';
import { options, hasSecret } from '../runtime.mjs';
import { Store, digest, accountIdentity, decryptRecord } from '../state.mjs';
import { processJob, runQueue } from '../worker.mjs';
import { acquireLock } from '../lock.mjs';
import { enqueue, checkControl, controlSignature, CONTROL_LEASE_MS } from '../queue.mjs';
import { runtimeCall } from '../runtime.mjs';
import { RuntimeClient } from '../respire-runtime-client.mjs';
import { memoryTools } from '../memory-tools.mjs';
import { prepareArchiveContext, readEvidence, parseExtraction } from '../archive-context.mjs';
import { archiveTurn } from '../archive.mjs';
import { generate } from '../generation.mjs';
if (!process.env.RESPIRE_CHECK_HOME) {
  const isolated = mkdtempSync(join(tmpdir(), 'respire-home-'));
  try {
    execFileSync(process.execPath, [fileURLToPath(import.meta.url)], { cwd: fileURLToPath(new URL('..', import.meta.url)), stdio: 'inherit',
      env: { ...process.env, HOME: isolated, USERPROFILE: isolated, RSRS_DATA_DIR: join(isolated, '.rsrs'),
        RSRS_RPC_TOKEN: 'fixture-target', RESPIRE_NOVADESK_RUNTIME_TOKEN: 'fixture-target', RESPIRE_CHECK_HOME: isolated } });
  } finally { rmSync(isolated, { recursive: true }); }
  process.exit(0);
}
assert.equal(process.env.HOME, process.env.RESPIRE_CHECK_HOME);
assert.equal(process.env.USERPROFILE, process.env.RESPIRE_CHECK_HOME);
assert(resolve(process.env.RESPIRE_CHECK_HOME).startsWith(resolve(tmpdir()) + sep), 'Refusing a non-temporary HOME');
if (process.versions.bun) {
  // Runtime modules are parsed by the imports above; compile the browser script without executing it.
  new Function(readFileSync('page/settings.js', 'utf8'));
} else for (const file of [...readdirSync('.').filter(f => f.endsWith('.mjs')), 'page/settings.js']) execFileSync(process.execPath, ['--check', file]);
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
if (pkg.name.startsWith('@novadesk-community/')) {
  assert.equal(pkg.repository.url, 'git+https://github.com/novadesk-community/plugins.git');
  assert.equal(pkg.repository.directory, 'packages/respire-memory');
}
assert.equal(options().archive, true); assert.equal(pkg.novadesk.options.archive, true);
assert.equal(options().showMemoryStatus, false); assert.equal(pkg.novadesk.options.showMemoryStatus, false);
assert.deepEqual(Buffer.from(pkg.novadesk.icon.split(',')[1], 'base64'), readFileSync(pkg.novadesk.page.icon));
for (const path of pkg.files) assert(existsSync(path), path);
const readme = readFileSync('README.md', 'utf8');
assert(readme.split('## 安装')[1].split('## 配置')[0].includes('https://github.com/risense-ai/respire'));
assert(!readme.includes('仍保留部分历史安装与检查文案'));
assert(!readFileSync('docs/NPM-LIVE-0.3.10.md', 'utf8').includes('still contains some historical installation and status-check text'));
for (const runtimeUrl of ['http://example.com', 'http://u:x@127.0.0.1', 'http://127.0.0.1/path',
  'http://127.0.0.1:15169?query=value', 'http://[::1]:15169/#fragment']) assert.throws(() => options({ runtimeUrl }));
for (const runtimeUrl of ['https://127.0.0.1:15169/', 'http://[::1]:15170/']) assert.equal(options({ runtimeUrl }).url, runtimeUrl);
assert(hasSecret({ content: '{"api_key":"fixture-secret"}' }));
assert(hasSecret({ tool: { PGPASSWORD: 'fixture-secret' } }));
const id = '11111111-1111-4111-8111-111111111111';
let calls = 0;
let generationRound = 0, unknownWrite = false, writes = 0, updatedFrom = '', policyReady = true, emptyRecall = false, oversizedChain = false, brokenDiary = false, wholeDiaryReads = 0, fixturePolicy = 'Complete fixture policy', showMissingEntry = false;
const savedId = '22222222-2222-4222-8222-222222222222';
const diaryId = '33333333-3333-4333-8333-333333333333';
const commandLog = [];
const diaryLookups = [];
let ownerLease = '', handshakes = 0, generation = 1, denied = false;
let healthOverrides = {};
const ownerSecret = Buffer.alloc(48, 1);
const entries = new Map([[id, { id, title: 'Example', content: 'Historical evidence', project: '' }]]);
const server = createServer(async (req, res) => {
  assert(!/novadesk/i.test(req.headers['user-agent'] ?? ''));
  let body = ''; for await (const chunk of req) body += chunk;
  const r = body ? JSON.parse(body) : {}; calls++;
  if (req.url === '/v1/chat/completions') {
    assert(!body.includes('Other turn: private unrelated content'), 'Daily aggregate must never reach the model through remember or show');
    const actions = [ ['recall', ['project']], ['prompt', []], ['agent-config', []], ['show', [id]],
      ['remember', ['【前因】用户明确项目约定。【行为】实际采用规则。【后果】保留规则。', '--title', '项目已明确采用现有验证规则', '--importance', 'important', '--parent', id]], ['show', [savedId]],
      ['remember', ['助手在fixture主机完成项目规则验证。', '--importance', 'trivial']], ['show', [diaryId]] ];
    const action = actions[generationRound++];
    const message = action ? { role: 'assistant', content: null, tool_calls: [{ id: 'tool-' + generationRound, type: 'function', function: { name: 'respire_memory', arguments: JSON.stringify({ command: action[0], args: action[1] }) } }] }
      : { role: 'assistant', content: JSON.stringify({ result: 'stored', ids: [savedId] }) };
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ choices: [{ finish_reason: action ? 'tool_calls' : 'stop', message }] })); return;
  }
  if (denied) { res.writeHead(401).end(); return; }
  if (req.url === '/v1/auth/handshake') {
    assert.equal(req.headers.authorization, undefined);
    assert.deepEqual(r, { scopes: ['query-log:read'] });
    const proof = req.headers['x-respire-handshake-proof'];
    assert(/^rhp1_[a-f0-9]{146}$/.test(proof));
    const bytes = Buffer.from(proof.slice(5), 'hex'), payload = bytes.subarray(0, 41);
    assert.deepEqual(payload.subarray(0, 16), ownerSecret.subarray(32));
    assert.equal(payload[40], 8);
    assert.deepEqual(bytes.subarray(41), createHmac('sha256', ownerSecret.subarray(0, 32)).update('respire-local-owner-proof-v1\0').update(payload).digest());
    ownerLease = 'fixture-lease-' + ++handshakes;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ access_token: ownerLease, token_type: 'Bearer', expires_in: 120, scopes: ['query-log:read'] })); return;
  }
  const url = new URL(req.url, 'http://fixture');
  if (url.pathname === '/v1/query-log') {
    assert(ownerLease);
    assert.equal(req.headers.authorization, 'Bearer ' + ownerLease); ownerLease = '';
  } else assert.equal(req.headers.authorization, 'Bearer fixture-target');
  const path = url.pathname, q = url.searchParams;
  const target = path.match(/^\/v1\/memories\/([^/]+)(?:\/chain)?$/)?.[1];
  const command = path === '/v1/health' ? 'status' : path === '/v1/memories/recall' ? 'recall'
    : path === '/v1/memories' ? 'remember' : path.endsWith('/chain') ? 'chain'
    : target ? req.method === 'PATCH' ? 'update' : 'show'
    : path === '/v1/diary/search' ? 'diary-search' : path === '/v1/diary/fragment' ? 'diary-fragment'
    : path.slice('/v1/'.length);
  assert(path.startsWith('/v1/'), path);
  assert.equal(req.method, ['remember', 'recall'].includes(command) ? 'POST' : command === 'update' ? 'PATCH' : 'GET');
  commandLog.push(command);
  let result;
  if (command === 'status') result = { status: 'ready', account_id: 'fixture-account', instance_id: 'fixture-instance', generation: 1,
    active_space_id: 'fixture-space', data_dir: 'fixture', store_ready: true, workspace_mode: 'normal', capabilities: ['auth.handshake.v1'], ...healthOverrides };
  else if (command === 'agent-config') result = { readonly: false, memory_off: false, workspace_mode: 'normal' };
  else if (command === 'prompt') result = { instructions: policyReady ? fixturePolicy : '' };
  else if (command === 'query-log') result = { items: [], stats: { total: 0, with_adopted: 0, empty_candidates: 0, good_total: 0, bad_total: 0 } };
  else if (command === 'recall') {
    assert.equal(r.expected_scope, undefined);
    assert(Number.isInteger(r.top_k));
    result = { hits: emptyRecall ? [] : [{ memory: entries.get(id), score: 0.9 }] };
  } else if (command === 'chain') result = oversizedChain ? { content: 'x'.repeat(16000) } : { ancestors: [], entry: entries.get(target), descendants: [] };
  else if (command === 'show') {
    if (target === diaryId) wholeDiaryReads++;
    result = showMissingEntry ? {} : entries.get(target);
  } else if (command === 'diary-search' || command === 'diary-fragment') {
    const oldMatch = 'Earlier write with the same marker: ' + (entries.get(diaryId)?.content.split('【来源】回合 ')[1] ?? '');
    const text = command === 'diary-fragment' && (brokenDiary || q.get('fragment_id') === 'old-fragment') ? oldMatch : entries.get(diaryId)?.content ?? '';
    assert.equal(q.get('max_chars'), '4000');
    result = { items: [{ source_id: diaryId, fragment_id: command === 'diary-fragment' ? q.get('fragment_id') : 'fixture-fragment', source_version: 'fixture-version',
      text, start: 0, end: Array.from(text).length, truncated: false }], semantic_ready: false, pending_fragments: 0, truncated: false, max_chars: 4000, offset_unit: 'unicode_scalar' };
    if (command === 'diary-fragment') {
      assert.equal(q.get('source_id'), diaryId);
      const chars = Array.from(text), split = Math.floor(chars.length / 2);
      result.items = [
        { ...result.items[0], fragment_id: 'fixture-neighbor', text: chars.slice(0, split + 8).join(''), end: split + 8 },
        { ...result.items[0], text: chars.slice(split).join(''), start: split }
      ];
    } else {
      const sourceLookup = /^[a-f0-9]{64}$/.test(q.get('query')), mode = q.get('mode');
      diaryLookups.push({ sourceLookup, mode });
      if (sourceLookup) result.items.unshift({ ...result.items[0], fragment_id: 'old-fragment', text: oldMatch, end: Array.from(oldMatch).length });
      if ((sourceLookup || q.get('query') === 'over-budget historical fixture') && mode === 'hybrid') {
        const unrelated = { ...result.items[0], source_id: '44444444-4444-4444-8444-444444444444', text: '' };
        result.items.push(unrelated);
        unrelated.text = 'x'.repeat(Math.max(0, 4033 - Array.from(JSON.stringify(result)).length));
        result.semantic_ready = true;
      }
    }
  } else if (command === 'remember' || command === 'update') {
    assert.deepEqual(r.expected_scope, { account_id: 'fixture-account', instance_id: 'fixture-instance', generation: 1, data_dir: 'fixture', space_id: 'fixture-space' });
    if (r.content === 'pending-fixture-content') { res.writeHead(409).end(); return; }
    if (command === 'update') {
      if (!entries.has(target)) { res.writeHead(404).end(); return; }
      const previous = entries.get(target); updatedFrom = previous.content;
      entries.set(target, { ...previous, ...r });
      result = entries.get(target);
    } else {
      const writtenId = r.importance === 'trivial' ? diaryId : savedId;
      result = { id: writtenId, title: r.title ?? 'Saved', content: r.importance === 'trivial' ? 'Other turn: private unrelated content.\n' + r.content : r.content,
        project: r.project ?? '', importance: r.importance ?? 'important' };
      entries.set(writtenId, result);
    }
    writes++;
    if (unknownWrite) { res.destroy(); return; }
  } else assert.fail('Unexpected route: ' + path);
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(result));
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const scratch = mkdtempSync(join(tmpdir(), 'respire-check-'));
try {
  const stateDir = join(scratch, 'state');
  mkdirSync(stateDir, { recursive: true });
  // Keep every local discovery path on the fixture, including the port fallback.
  process.env.RSRS_RPC_PORT = String(server.address().port);
  const runtimeDir = join(process.env.RSRS_DATA_DIR, 'runtime');
  mkdirSync(join(runtimeDir, '.owner-credentials-fixture-instance'), { recursive: true, mode: 0o700 });
  writeFileSync(join(runtimeDir, '.owner-credentials-fixture-instance', 'secret'), ownerSecret, { mode: 0o600 });
  writeFileSync(join(runtimeDir, 'endpoint.json'), JSON.stringify({ url: `http://127.0.0.1:${server.address().port}`, instance_id: 'fixture-instance' }));
  assert(pkg.files.includes('respire-runtime-client.mjs'));
  assert.equal(options().url, ''); assert.equal(pkg.novadesk.options.runtimeUrl, '');
  const localCall = runtimeCall(options());
  assert.equal(await accountIdentity(options(), localCall), digest('', 'fixture-account', 'fixture-instance', 1, 'fixture', 'fixture-space'));
  assert.deepEqual((await localCall(['query-log'])).details.items, []);
  await localCall(['query-log', '--limit', '1']);
  assert.equal(handshakes, 2, 'Each query-log request needs a fresh owner lease');
  await assert.rejects(() => runtimeCall(options({ runtimeUrl: `http://127.0.0.1:${server.address().port}` }))(['query-log']), error => error.code === 'owner_required');
  assert.equal(handshakes, 2, 'Explicit targets must never read local owner credentials');
  for (const runtimeUrl of ['http://127.0.0.1:15169', 'http://[::1]:15169'].flatMap(url =>
    ['', '/', '?', '#', '/?', '/#', '?#', '/?#'].map(suffix => url + suffix))) {
    const upgraded = options({ runtimeUrl });
    assert.equal(upgraded.url, '', 'Legacy defaults must use local discovery');
    const upgradedCall = runtimeCall(upgraded), beforeHandshake = handshakes;
    assert.equal(await accountIdentity(upgraded, upgradedCall), await accountIdentity(options(), localCall));
    assert.deepEqual((await upgradedCall(['query-log'])).details.items, []);
    assert.equal(handshakes, beforeHandshake + 1, 'Upgraded defaults must retain owner handshake access');
  }
  for (const workspace_mode of ['normal', 'readonly', 'read_only']) {
    healthOverrides = { workspace_mode };
    assert.equal((await localCall(['status'])).summary.workspace_mode, workspace_mode);
    assert.equal(await accountIdentity(options(), localCall), digest('', 'fixture-account', 'fixture-instance', 1, 'fixture', 'fixture-space'));
  }
  healthOverrides = { workspace_mode: 'unknown' };
  await assert.rejects(() => accountIdentity(options(), localCall), /runtime-not-ready/);
  healthOverrides = {};
  const healthAt = commandLog.length;
  const initialHealth = (await localCall(['status'])).summary;
  healthOverrides = { status: 'degraded', store_ready: false, workspace_mode: 'read_only' };
  const freshHealth = (await localCall(['status'])).summary;
  assert.equal(freshHealth.status, 'degraded');
  assert.equal(freshHealth.store_ready, false);
  assert.equal(freshHealth.workspace_mode, 'read_only');
  assert.deepEqual(commandLog.slice(healthAt), ['status', 'status'], 'A connected caller must fetch health on every status call');
  healthOverrides = { generation: 2 };
  await assert.rejects(() => localCall(['status']), error => error.code === 'scope_mismatch');
  healthOverrides = {};
  denied = true;
  try { await assert.rejects(() => localCall(['status']), error => error.status === 401); }
  finally { denied = false; }
  assert.equal((await localCall(['status'])).summary.status, 'ready');
  const alreadyAborted = new AbortController();
  alreadyAborted.abort(new Error('already-cancelled'));
  const beforeAbort = calls;
  await assert.rejects(() => runtimeCall(options(), alreadyAborted.signal)(['status']), error => error === alreadyAborted.signal.reason);
  assert.equal(calls, beforeAbort, 'An already-cancelled caller must send no requests');
  for (const phase of ['connect', 'status', 'recall', 'write-preflight', 'body', 'timeout']) {
    const requests = [];
    let reached;
    const stalled = new Promise(resolve => { reached = resolve; });
    const cancellationServer = createServer((req, res) => {
      req.resume();
      const path = new URL(req.url, 'http://fixture').pathname;
      requests.push(path);
      const block = ['connect', 'timeout'].includes(phase) ||
        ['status', 'write-preflight'].includes(phase) && requests.length === 2 ||
        ['recall', 'body'].includes(phase) && path === '/v1/memories/recall';
      if (block) {
        if (phase === 'body') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.write('{"hits":[');
        }
        reached();
        return;
      }
      assert.equal(path, '/v1/health');
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(initialHealth));
    });
    await new Promise(resolve => cancellationServer.listen(0, '127.0.0.1', resolve));
    try {
      const controller = new AbortController();
      const cancelledCall = runtimeCall(options({ runtimeUrl: `http://127.0.0.1:${cancellationServer.address().port}`,
        requestTimeoutMs: phase === 'timeout' ? 100 : 1000 }), controller.signal);
      const args = phase === 'write-preflight' ? ['remember', 'Cancellation must prevent submission']
        : ['recall', 'body'].includes(phase) ? ['recall', 'project'] : ['status'];
      const rejected = assert.rejects(() => cancelledCall(args), error => phase === 'timeout'
        ? error.code === 'timeout' : error === controller.signal.reason);
      await stalled;
      if (phase !== 'timeout') controller.abort(new Error('caller-cancelled-' + phase));
      await rejected;
      assert.deepEqual(requests, ['connect', 'timeout'].includes(phase) ? ['/v1/health']
        : ['status', 'write-preflight'].includes(phase) ? ['/v1/health', '/v1/health']
        : ['/v1/health', '/v1/memories/recall'], phase);
      assert.equal(controller.signal.aborted, phase !== 'timeout');
      assert(!requests.includes('/v1/memories'), 'Cancellation during the scope check must prevent writes');
    } finally {
      // Bun 1.3.6 does not emit response 'close' on fetch abort; explicitly close stalled connections.
      await new Promise((resolve, reject) => {
        cancellationServer.close(error => error ? reject(error) : resolve());
        cancellationServer.closeAllConnections();
      });
    }
  }
  const secretCalls = [];
  const preflight = memoryTools(async args => {
    secretCalls.push(args);
    return { status: 'ok', summary: args[0] === 'prompt' ? { instructions: 'policy' } : { id } };
  }, { source: digest('secret-preflight') });
  for (const command of ['recall', 'prompt', 'show']) await preflight.run({ command, args: command === 'show' ? [id] : [] });
  const beforeSecrets = secretCalls.length;
  const sensitive = 'password=' + 'fixture-only';
  assert(hasSecret(sensitive));
  const beforeReads = commandLog.length;
  for (const args of [
    ['recall', sensitive],
    ['diary-search', sensitive, '--max-chars', '4000'],
    ['diary-fragment', diaryId, sensitive, '--max-chars', '4000']
  ]) assert.equal((await localCall(args)).status, 'ok');
  assert.deepEqual(commandLog.slice(beforeReads), ['recall', 'diary-search', 'diary-fragment']);
  const beforeRuntimeSecrets = calls;
  const directClient = new RuntimeClient({ url: `http://127.0.0.1:${server.address().port}` });
  for (const [method, path] of [['POST', '/v1/memories'], ['PATCH', `/v1/memories/${id}`]]) {
    await assert.rejects(() => directClient.request(method, path, { content: sensitive }), error => error.code === 'contains_secret');
    assert.equal(calls, beforeRuntimeSecrets, 'The shared client must still reject secret writes before connecting');
  }
  for (const input of [
    { command: 'remember', args: [sensitive, '--title', 'safe title', '--parent', id] },
    { command: 'update', args: [id, '--content', sensitive, '--title', 'safe title'] },
    { command: 'remember', args: ['safe content', '--title', sensitive, '--parent', id] },
    { command: 'update', args: [id, '--title', sensitive] },
    { command: 'remember', args: [sensitive, '--importance', 'trivial'] }
  ]) {
    await assert.rejects(() => localCall([input.command, ...input.args]), error => error.code === 'secret-content');
    assert.equal(calls, beforeRuntimeSecrets, 'Secret writes must be rejected before any HTTP request');
    for (let attempt = 0; attempt < 2; attempt++) {
      await assert.rejects(() => preflight.run(input), /secret-content/);
      assert.equal(preflight.uncertain, false, 'A pre-flight rejection must remain correctable');
      assert.equal(secretCalls.length, beforeSecrets, 'Rejected content must never reach the runtime');
      assert.equal(preflight.commands.length, beforeSecrets);
      assert.equal(preflight.written.size, 0);
    }
  }
  const corrected = { command: 'remember', args: ['safe content', '--title', 'safe title', '--parent', id] };
  await preflight.run(corrected);
  assert.equal(preflight.uncertain, false);
  assert.equal(secretCalls.length, beforeSecrets + 1, 'A corrected write must succeed on the same tool instance');
  await assert.rejects(() => preflight.run(corrected), /duplicate-write/);
  assert.equal(secretCalls.length, beforeSecrets + 1);
  console.log('Runtime review regressions passed: correctable secret rejection, fresh status, caller cancellation, response-body cancellation, timeout and cancelled-write prevention.');
  const deadPid = Number(execFileSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' }));
  const stalePath = join(stateDir, 'stale.lock');
  mkdirSync(stalePath); writeFileSync(join(stalePath, `${deadPid}-abcdef.owner`), 'fixture');
  await (await acquireLock(stalePath))(); assert(!existsSync(stalePath));
  writeFileSync(stalePath, String(deadPid)); await (await acquireLock(stalePath))();
  const held = await acquireLock(stalePath); const waiter = acquireLock(stalePath);
  setTimeout(() => held(), 100); await (await waiter)();
  writeFileSync(stalePath, String(deadPid));
  const sharedCounter = join(scratch, 'shared-counter'); writeFileSync(sharedCounter, '0');
  const lockScript = `(async()=>{const {acquireLock}=await import(${JSON.stringify(new URL('../lock.mjs', import.meta.url).href)});const fs=await import('node:fs/promises');const release=await acquireLock(${JSON.stringify(stalePath)});const n=Number(await fs.readFile(${JSON.stringify(sharedCounter)},'utf8'));await new Promise(r=>setTimeout(r,10));await fs.writeFile(${JSON.stringify(sharedCounter)},String(n+1));await release()})().catch(e=>{console.error(e);process.exitCode=1})`;
  const lockChildren = await Promise.allSettled(Array.from({ length: 4 }, () => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['-e', lockScript], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true }); let error = '';
    child.stderr.on('data', data => { error += data; }); child.on('error', reject);
    child.on('close', code => code === 0 ? resolve() : reject(Error(error || 'lock-child-failed')));
  })));
  assert(lockChildren.every(r => r.status === 'fulfilled'), lockChildren.filter(r => r.status === 'rejected').map(r => String(r.reason)).join('\n'));
  assert.equal(readFileSync(sharedCounter, 'utf8'), '4');
  const concurrent = new Store(stateDir), counterKey = 'session-' + digest('lock-counter');
  for (let round = 0; round < 8; round++) {
    await Promise.all(Array.from({ length: 8 }, () => concurrent.change(counterKey, async (v = {}, save) => save({ count: (v.count ?? 0) + 1 }))));
  }
  assert.equal((await concurrent.get(counterKey)).count, 64);
  for (const protocol of ['chat', 'responses', 'anthropic', 'gemini']) {
    reset(); const ctx = { protocol, origin: 'local', session: 'check', state: {}, signal: AbortSignal.timeout(5000), options: { runtimeUrl: `http://127.0.0.1:${server.address().port}`, stateDir, maxBytes: 32768, capture: false } };
    const body = protocol === 'gemini' ? { contents: [{ role: 'user', parts: [{ text: 'project question' }] }] } : protocol === 'responses' ? { input: 'project question' } : { messages: [{ role: 'user', content: 'project question' }] };
    const before = structuredClone(body); const result = await onRequest(body, ctx);
    assert(JSON.stringify(result).includes('Historical evidence')); assert.deepEqual(body, before);
    assert.equal(ctx.state.respire, undefined, 'Unconfigured archival must not capture a raw turn for queuing');
    const count = calls, at = commandLog.length;
    await onRequest(body, ctx);
    assert.equal(calls, count + 2, 'A cached turn still connects and fetches fresh account health');
    assert.deepEqual(commandLog.slice(at), ['status', 'status'], 'A cached turn must only check account health');
    assert.equal(await onRequest(body, { ...ctx, origin: 'gateway-key' }), undefined);
  }
  for (const readOnly of [false, true]) {
    const at = commandLog.length, beforeWrites = writes;
    const body = { messages: [{ role: 'user', content: sensitive }] };
    const ctx = { protocol: 'chat', origin: 'local', session: 'secret-query-' + readOnly, state: {},
      options: { runtimeUrl: `http://127.0.0.1:${server.address().port}`, stateDir, readOnly, capture: true } };
    const output = await onRequest(body, ctx);
    assert(JSON.stringify(output).includes('Historical evidence'), 'Secret-shaped queries must still receive recalled evidence');
    assert(JSON.stringify(output).includes('Complete fixture policy'), 'Secret-shaped queries must still receive the full policy');
    assert.deepEqual(commandLog.slice(at), ['status', 'status', 'recall', 'prompt', 'show']);
    assert.equal(writes, beforeWrites, 'Read-only recall must not write memories');
    assert.equal(ctx.state.respire, undefined, 'Secret-shaped queries must not be captured for archival');
    assert.equal(body.messages[0].content, sensitive, 'Recall must leave the original query unchanged');
  }
  oversizedChain = true;
  entries.get(id).category = 'decision';
  const bounded = await onRequest({ messages: [{ role: 'user', content: 'Oversized chain must not hide its matching record' }] },
    { protocol: 'chat', origin: 'local', session: 'chain-budget', options: { runtimeUrl: `http://127.0.0.1:${server.address().port}`, stateDir, maxBytes: 1024 } });
  assert(JSON.stringify(bounded).includes('Historical evidence'));
  assert(JSON.stringify(bounded).includes('causalChainOmitted'));
  oversizedChain = false; delete entries.get(id).category;
  emptyRecall = true;
  for (const protocol of ['chat', 'responses', 'anthropic', 'gemini']) {
    const ctx = { protocol, origin: 'local', session: 'empty-policy', state: {}, signal: AbortSignal.timeout(5000),
      options: { runtimeUrl: `http://127.0.0.1:${server.address().port}`, stateDir, showMemoryStatus: false } };
    const body = protocol === 'gemini' ? { contents: [{ role: 'user', parts: [{ text: 'no matching history' }] }] }
      : protocol === 'responses' ? { input: 'no matching history' } : { messages: [{ role: 'user', content: 'no matching history' }] };
    const at = commandLog.length;
    const output = JSON.stringify(await onRequest(body, ctx));
    assert(output.includes('Complete fixture policy'), 'Empty recall must retain the complete policy');
    assert(!output.includes('Memory:') && !output.includes('Historical evidence'));
    assert.deepEqual(commandLog.slice(at, at + 4), ['status', 'status', 'recall', 'prompt']);
  }
  emptyRecall = false;
  const policyCtx = { protocol: 'chat', origin: 'local', session: 'policy-each-turn', state: {}, signal: AbortSignal.timeout(10000),
    options: { runtimeUrl: `http://127.0.0.1:${server.address().port}`, stateDir, archive: false, maxBytes: 1024 } };
  for (const content of ['第一轮项目问题', '第二轮项目问题', '记住：项目需要逐轮验证', '解释字面量 <respire-reference>', '解释字面量 [Respire background archive]']) {
    const at = commandLog.length;
    const output = await onRequest({ messages: [{ role: 'user', content }] }, policyCtx);
    assert(JSON.stringify(output).includes('Complete fixture policy'));
    assert.deepEqual(commandLog.slice(at, at + 4), ['status', 'status', 'recall', 'prompt']);
    assert(!commandLog.slice(at).includes('remember'), 'Explicit storage must not bypass policy and candidate classification');
  }
  const internalAt = commandLog.length;
  assert.equal(await onRequest({ messages: [{ role: 'system', content: '[Respire background archive]\ninternal worker' }, { role: 'user', content: 'fixture' }] }, policyCtx), undefined);
  assert.equal(commandLog.length, internalAt);
  policyReady = false;
  const unavailable = await onRequest({ messages: [{ role: 'user', content: '缺失政策的回合' }] }, policyCtx);
  assert.equal(unavailable, undefined, 'Failed reads must leave the latest turn unchanged');
  policyReady = true;
  for (const protocol of ['chat', 'responses', 'anthropic', 'gemini']) {
    const ctx = { ...policyCtx, protocol, session: 'policy-dedup-' + protocol };
    const messages = [];
    const wrap = list => protocol === 'gemini' ? { contents: list } : protocol === 'responses' ? { input: list } : { messages: list };
    const item = (role, text) => protocol === 'gemini' ? { role: role === 'assistant' ? 'model' : role, parts: [{ text }] }
      : { role, content: text };
    const listOf = result => result.contents ?? result.input ?? result.messages;
    let previous;
    for (let turn = 0; turn < 5; turn++) {
      messages.push(item('user', 'Policy growth probe ' + turn));
      const at = commandLog.length;
      reset();
      const result = await onRequest(wrap(messages), ctx);
      assert.equal(JSON.stringify(result).split('<respire-policy>').length - 1, 1, 'Same policy must occur once across five turns and restarts');
      assert.equal(commandLog.slice(at).filter(c => c === 'prompt').length, 1, 'Every new turn must still read the full policy');
      assert.equal(commandLog.slice(at).filter(c => c === 'recall').length, 1);
      if (previous) assert.deepEqual(listOf(result).slice(0, -2), previous, 'Every historical prefix must stay byte-identical');
      previous = listOf(result);
      messages.push(item('assistant', 'probe complete'));
    }
    fixturePolicy = 'Changed complete fixture policy';
    messages.push(item('user', 'Policy changed'));
    const changed = await onRequest(wrap(messages), ctx);
    assert.equal(JSON.stringify(changed).split('<respire-policy>').length - 1, 2);
    assert.deepEqual(listOf(changed).slice(0, -2), previous);
    previous = listOf(changed);
    messages.push(item('assistant', 'changed policy read'), item('user', 'Policy unchanged again'));
    reset();
    const same = await onRequest(wrap(messages), ctx);
    assert.equal(JSON.stringify(same).split('<respire-policy>').length - 1, 2);
    assert.deepEqual(listOf(same).slice(0, -2), previous);
    fixturePolicy = 'Complete fixture policy';
    messages.push(item('assistant', 'same policy read'), item('user', 'Policy reverted'));
    const reverted = await onRequest(wrap(messages), ctx);
    assert.equal(JSON.stringify(reverted).split('<respire-policy>').length - 1, 3, 'Returning to a previous policy must inject the new current version');
  }
  const originalCtx = { ...policyCtx, session: 'history-restoration' };
  const original = await onRequest({ messages: [{ role: 'user', content: '第一回合稳定历史' }] }, originalCtx);
  const controlKey = 'control-' + digest(await accountIdentity(options(policyCtx.options), args => runtimeCall(options(policyCtx.options))(args)), options(policyCtx.options).url, '');
  const controlBefore = readFileSync(concurrent.path(controlKey));
  const hotAt = commandLog.length;
  for (let i = 0; i < 30; i++) await onRequest({ messages: [{ role: 'user', content: '第一回合稳定历史' }] }, originalCtx);
  assert.equal(commandLog.slice(hotAt).filter(command => command === 'status').length, 60, 'Each caller connects and fetches fresh account health');
  assert.equal(commandLog.slice(hotAt).filter(command => command === 'recall').length, 0);
  assert.deepEqual(readFileSync(concurrent.path(controlKey)), controlBefore);
  reset();
  const restored = await onRequest({ messages: [{ role: 'user', content: '第一回合稳定历史' }, { role: 'assistant', content: '已处理' }, { role: 'user', content: '新的第二回合' }] },
    { ...originalCtx, options: { ...originalCtx.options, readOnly: true, generationModel: 'changed-setting' } });
  assert.equal(restored.messages[0].content, original.messages[0].content, 'History prefix must survive restart and non-recall options');
  reset();
  const continuation = await onRequest({ messages: [{ role: 'user', content: '第一回合稳定历史' }, { role: 'assistant', content: '工具已完成' }] }, originalCtx);
  assert.equal(continuation.messages[0].content, original.messages[0].content, 'Tool continuation must restore the durable block after restart');
  const o = options({ stateDir, runtimeUrl: `http://127.0.0.1:${server.address().port}`, archive: true,
    generationBaseUrl: `http://127.0.0.1:${server.address().port}/v1`, generationModel: 'fixture', authorizationEnv: 'RESPIRE_NOVADESK_FIXTURE_KEY' });
  const store = new Store(stateDir), call = runtimeCall(o);
  const account = await accountIdentity(o, call);
  const acceptedAt = Date.now();
  await store.put('control-' + digest(account, o.url, o.project), { readOnly: false, archive: true, capture: false, updatedAt: acceptedAt, signature: controlSignature(o) });
  const makeJob = source => ({ source, sessionKey: digest('session', source), account, o, status: 'queued', writeAttempted: false,
    createdAt: new Date(acceptedAt).toISOString(), messages: [{ role: 'user', content: '项目已采用验证规则' }, { role: 'assistant', content: '已实施并验证。' }] });
  const source = digest('archive-success'); await store.put('job-' + source, makeJob(source));
  const startupAt = commandLog.length;
  await processJob(store, 'job-' + source);
  assert.deepEqual(commandLog.slice(startupAt, startupAt + 5), ['status', 'status', 'recall', 'prompt', 'agent-config']);
  const done = await store.get('job-' + source);
  assert.equal(done.status, 'completed', JSON.stringify({ error: done.error, progress: done.progress }));
  assert(done.result.checkedRecords.includes(savedId)); assert(done.result.checkedRecords.includes(diaryId)); assert.equal(writes, 2); assert(entries.get(savedId).content.includes(source));
  assert(!readFileSync(store.path('job-' + source), 'utf8').includes('项目已采用验证规则'));
  generationRound = 0; unknownWrite = true;
  const uncertain = digest('archive-uncertain'); await store.put('job-' + uncertain, makeJob(uncertain));
  await processJob(store, 'job-' + uncertain);
  assert.equal((await store.get('job-' + uncertain)).status, 'unconfirmed');
  assert.equal((await store.get('job-' + uncertain)).error, 'transport_error');
  const count = writes; await processJob(store, 'job-' + uncertain); assert.equal(writes, count);
  unknownWrite = false;
  const readOnlySource = digest('read-only'); const readonly = makeJob(readOnlySource); readonly.o = { ...o, readOnly: true };
  await store.put('job-' + readOnlySource, readonly); await processJob(store, 'job-' + readOnlySource); assert.equal(writes, count);
  const guarded = memoryTools(call);
  await guarded.run({ command: 'diary-search', args: ['historical project topic'] });
  assert.equal(diaryLookups.at(-1).mode, 'hybrid', 'Ordinary history lookup must retain its hybrid default');
  await assert.rejects(() => guarded.run({ command: 'diary-search', args: ['over-budget historical fixture'] }), /diary-output-too-large/);
  await assert.rejects(() => guarded.run({ command: 'remember', args: ['text', '--force'] }));
  await assert.rejects(() => guarded.run({ command: 'remember', args: ['text', '--importance', 'important', '--title', 'title', '--parent', id] }));
  await assert.rejects(() => guarded.run({ command: 'agent-config', args: ['--set', 'readonly=false'] }));
  await assert.rejects(() => guarded.run({ command: 'show', args: [diaryId.slice(0,8)] }), /full-id-required/);
  const placementCalls = [];
  const placement = memoryTools(async args => {
    placementCalls.push(args);
    return { status: 'ok', summary: args[0] === 'prompt' ? { instructions: 'policy' } : { id } };
  });
  for (const command of ['recall', 'prompt', 'show']) await placement.run({ command, args: command === 'show' ? [id] : [] });
  const placementBaseline = placementCalls.length;
  const unshownParent = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  for (const suffix of [['--importance', 'important'], ['--importance=important'], ['--importance', 'trivial'], ['--clear-parent'], ['--clear-parent=true'], ['--parent', unshownParent], ['--parent=' + unshownParent], ['--parent', ''], ['--parent='], ['--force=true'], ['--merge-ids=' + id]]) {
    await assert.rejects(() => placement.run({ command: 'update', args: [id, '--title', 'kept title', ...suffix] }), /forbidden-memory-option|shown-parent-required|importance-update-forbidden/);
  }
  assert.equal(placementCalls.length, placementBaseline);
  await placement.run({ command: 'update', args: [id, '--title', 'kept title', '--parent=' + id] });
  await placement.run({ command: 'show', args: [id] });
  await placement.run({ command: 'update', args: [id, '--title', 'ordinary update'] });
  const diaryGuard = memoryTools(call, { source: digest('strict-diary-readback') });
  await diaryGuard.run({ command: 'recall', args: ['project'] }); await diaryGuard.run({ command: 'prompt', args: [] });
  const diaryWrite = await diaryGuard.run({ command: 'remember', args: ['Current turn complete diary.', '--importance', 'trivial'] });
  assert(!JSON.stringify(diaryWrite).includes('Other turn:'));
  await assert.rejects(() => diaryGuard.run({ command: 'remember', args: ['Do not overwrite unverified daily write.', '--importance', 'trivial'] }), /diary-readback-required/);
  await diaryGuard.run({ command: 'show', args: [diaryId] });
  assert(diaryGuard.shown.has(diaryId), 'A verified diary read is still not permission to promote it');
  const beforePromotion = writes;
  for (const args of [[diaryId, '--title', 'blocked promotion', '--importance', 'important'], [diaryId, '--title', 'blocked promotion', '--importance=important']]) {
    await assert.rejects(() => diaryGuard.run({ command: 'update', args }), /importance-update-forbidden/);
  }
  assert.equal(writes, beforePromotion);
  brokenDiary = true;
  await assert.rejects(() => diaryGuard.run({ command: 'show', args: [diaryId] }), /diary-readback-unconfirmed/);
  assert(diaryGuard.uncertain);
  await assert.rejects(() => diaryGuard.run({ command: 'remember', args: ['No replay after incomplete readback.', '--importance', 'trivial'] }), /read-before-write/);
  brokenDiary = false;
  const large = prepareArchiveContext([{ type: 'userMessage', content: [{ text: 'a'.repeat(270000) }] }]);
  assert(large.chunks.length > 1); assert.equal(readEvidence(large.fragments, [large.userSources[0]])[0].text.length, 6000);
  assert.throws(() => parseExtraction(JSON.stringify({ facts: [{ text: 'x', status: 'confirmed', sources: ['invented'] }], constraints: [] }), large.fragments));
  const emptyFinish = memoryTools(call);
  await emptyFinish.run({ command: 'recall', args: ['project'] }); await emptyFinish.run({ command: 'prompt', args: [] });
  assert.throws(() => emptyFinish.finish('{"result":"nothing-to-store","ids":[]}'), /turn-diary-required/);
  let extractionCount = 0, finalRound = 0, userAt = 0, diaryRound = 0;
  const largeJob = makeJob(digest('large-turn')); largeJob.messages[0].content = 'a'.repeat(270000);
  const segmented = await archiveTurn(largeJob, { call, signal: AbortSignal.timeout(20000), model: async (_o, messages, tools) => {
    if (!tools.length) { extractionCount++; return { role: 'assistant', content: '{"facts":[],"constraints":[]}' }; }
    const input = JSON.parse(messages[1].content); let command;
    if (finalRound++ === 0) command = { name: 'respire_memory', arguments: JSON.stringify({ command: 'recall', args: ['project'] }) };
    else if (finalRound === 2) command = { name: 'respire_memory', arguments: JSON.stringify({ command: 'prompt', args: [] }) };
    else if (userAt < input.userSources.length) { command = { name: 'respire_turn_evidence', arguments: JSON.stringify({ sources: input.userSources.slice(userAt, userAt += 4) }) }; }
    else if (diaryRound++ === 0) command = { name: 'respire_memory', arguments: JSON.stringify({ command: 'remember', args: ['助手在fixture主机核对分段回合原文。', '--importance', 'trivial'] }) };
    else if (diaryRound === 2) command = { name: 'respire_memory', arguments: JSON.stringify({ command: 'show', args: [diaryId] }) };
    else return { role: 'assistant', content: JSON.stringify({ result: 'stored', ids: [diaryId] }) };
    return { role: 'assistant', content: null, tool_calls: [{ id: 'large-' + finalRound, type: 'function', function: command }] };
  } });
  assert(extractionCount > 1); assert.equal(segmented.result, 'stored'); assert(segmented.checkedRecords.includes(diaryId));
  assert.equal(wholeDiaryReads, 0, 'Known current-turn diaries must use fragment readback, never whole-source show');
  generationRound = 0;
  const queuedCtx = { protocol: 'chat', origin: 'local', session: 'detached-worker', state: {}, signal: AbortSignal.timeout(20000),
    options: { ...o, runtimeUrl: o.url, maxBytes: 32768 } };
  reset();
  await onRequest({ messages: [{ role: 'user', content: '完成项目规则记录' }] }, queuedCtx);
  await onResponse({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '已执行并验证' } }] }, { ...queuedCtx, success: true });
  const queuedName = 'job-' + queuedCtx.state.respire.key;
  let queued;
  for (let i = 0; i < 100; i++) { queued = await store.get(queuedName); if (['completed', 'unconfirmed'].includes(queued?.status)) break; await new Promise(r => setTimeout(r, 100)); }
  assert.equal(queued?.status, 'completed', JSON.stringify({ status: queued?.status, error: queued?.error, progress: queued?.progress, generationRound, commands: commandLog.slice(-15) }));
  // Completion precedes session notification and queue drain; wait before creating another job.
  await (await acquireLock(join(stateDir, 'worker.lock')))();
  const scopedName = 'job-' + digest('scope-check');
  const scoped = makeJob(digest('scope-check')); scoped.o = { ...o, project: 'fixture-project' };
  await store.put('control-' + digest(account, o.url, scoped.o.project), { readOnly: false, archive: true, capture: false, updatedAt: acceptedAt, signature: controlSignature(scoped.o) });
  await store.put(scopedName, scoped);
  let scopeRound = 0;
  await processJob(store, scopedName, { model: async (_o, messages) => {
    const round = scopeRound++; let input;
    if (round === 0) input = { command: 'recall', args: ['project', '--project', 'other-project'] };
    else if (round === 1) {
      assert.equal(JSON.parse(messages.at(-1).content).error, 'project-override');
      input = { command: 'recall', args: ['project', '--project', 'fixture-project'] };
    } else if (round === 2) input = { command: 'remember', args: ['助手在fixture主机验证项目范围。', '--importance', 'trivial', '--project', 'fixture-project'] };
    else if (round === 3) input = { command: 'show', args: [diaryId] };
    else return { role: 'assistant', content: JSON.stringify({ result: 'stored', ids: [diaryId] }) };
    return { role: 'assistant', content: null, tool_calls: [{ id: 'scope-' + round, type: 'function', function: { name: 'respire_memory', arguments: JSON.stringify(input) } }] };
  } });
  assert.equal((await store.get(scopedName)).status, 'completed');
  generationRound = 0;
  // MG-05: an update must persist an ENCRYPTED backup of the replaced body before overwriting it
  const updateSource = digest('update-backup'); const updateName = 'job-' + updateSource;
  await store.put(updateName, makeJob(updateSource));
  let updateRound = 0; let updateWrites = 0;
  await processJob(store, updateName, { model: async (_o, messages) => {
    const round = updateRound++; let input;
    if (round === 0) input = { command: 'recall', args: ['project'] };
    else if (round === 1) input = { command: 'prompt', args: [] };
    else if (round === 2) input = { command: 'show', args: [savedId] };
    else if (round === 3) input = { command: 'update', args: [savedId, '--content', '【前因】规则更新。【行为】补充验证。【后果】新版本生效。', '--title', '项目验证规则已更新'] };
    else if (round === 4) input = { command: 'show', args: [savedId] };
    else if (round === 5) input = { command: 'remember', args: ['助手在fixture主机完成规则更新。', '--importance', 'trivial'] };
    else if (round === 6) input = { command: 'show', args: [diaryId] };
    else return { role: 'assistant', content: JSON.stringify({ result: 'stored', ids: [savedId] }) };
    return { role: 'assistant', content: null, tool_calls: [{ id: 'upd-' + round, type: 'function', function: { name: 'respire_memory', arguments: JSON.stringify(input) } }] };
  }, call: async args => { if (args[0] === 'update') updateWrites++; return runtimeCall(o)(args) } });
  const updatedJob = await store.get(updateName);
  assert.equal(updatedJob.status, 'completed', JSON.stringify({ error: updatedJob.error }));
  assert.equal(updateWrites, 1);
  const backupsDir = join(stateDir, 'backups');
  const backupFiles = readdirSync(backupsDir).filter(name => name.startsWith(savedId));
  assert.equal(backupFiles.length, 1, 'exactly one backup per update');
  const backupBytes = readFileSync(join(backupsDir, backupFiles[0]));
  assert(!backupBytes.includes('【前因】用户明确项目约定。') && !backupBytes.includes(savedId),
    'the backup file on disk must not contain any plaintext of the old body');
  const backupDoc = decryptRecord(await store.key(), backupFiles[0], backupBytes.toString('utf8'));
  assert(backupDoc.content.includes('【前因】用户明确项目约定。'), 'the backup must decrypt back to the OLD body: ' + backupDoc.content.slice(0, 40));
  assert.equal(backupDoc.id, savedId); assert.equal(backupDoc.source, updateSource);
  assert.deepEqual(await store.getBackup(backupFiles[0]), backupDoc);
  // Fail-closed gate: an invalid show receipt or an unusable backups directory must yield zero updates
  const writesBaseline = writes;
  const failClosed = async (label, target) => {
    const name = 'job-' + digest('update-fail', label);
    await store.put(name, makeJob(digest('update-fail', label)));
    let round = 0, attempted = 0;
    await processJob(store, name, { model: async () => {
      const input = round++ === 0 ? { command: 'show', args: [target] }
        : { command: 'update', args: [target, '--content', '绝不能无备份覆盖。', '--title', '必须失败关闭'] };
      return { role: 'assistant', content: null, tool_calls: [{ id: 'neg-' + label, type: 'function', function: { name: 'respire_memory', arguments: JSON.stringify(input) } }] };
    }, call: async args => { if (args[0] === 'update') attempted++; return runtimeCall(o)(args); } });
    const job = await store.get(name);
    assert.equal(job.status, 'unconfirmed', label + ': ' + JSON.stringify({ error: job.error }));
    assert.equal(attempted, 0, label + ': the update must never reach the runtime');
  };
  rmSync(backupsDir, { recursive: true });
  writeFileSync(backupsDir, 'blocked'); // a file in the way: the backups directory cannot be created
  await failClosed('unwritable-backups', savedId);
  rmSync(backupsDir);
  showMissingEntry = true;
  await failClosed('missing-entry', '55555555-5555-4555-8555-555555555555');
  showMissingEntry = false;
  await failClosed('wrong-id', '66666666-6666-4666-8666-666666666666');
  entries.set('77777777-7777-4777-8777-777777777777', { id: '77777777-7777-4777-8777-777777777777', title: '空正文', content: '', project: '' });
  await failClosed('empty-content', '77777777-7777-4777-8777-777777777777');
  assert.equal(writes, writesBaseline, 'failed backups must leave the store untouched');
  assert(!existsSync(backupsDir) || readdirSync(backupsDir).length === 0, 'failed updates must not leave backups behind');
  generationRound = 0;
  const collision = makeJob(digest('session-collision')), collisionName = 'job-' + collision.source;
  await store.put(collisionName, collision);
  const releaseSession = await acquireLock(store.path('session-' + collision.sessionKey) + '.lock');
  let sessionReleased;
  await processJob(store, collisionName, { model: async (...args) => {
    const reply = await generate(...args);
    if (!reply.tool_calls?.length) sessionReleased = new Promise(resolve => setTimeout(async () => { await releaseSession(); resolve(); }, 100));
    return reply;
  } });
  await sessionReleased;
  assert.equal((await store.get(collisionName)).status, 'completed');
  generationRound = 0;
  const failedNotice = makeJob(digest('notification-failed')), failedNoticeName = 'job-' + failedNotice.source;
  class FailedNotificationStore extends Store {
    async change(name, fn) { if (name === 'session-' + failedNotice.sessionKey) throw Error('lock-busy'); return super.change(name, fn); }
  }
  const noticeStore = new FailedNotificationStore(stateDir); await noticeStore.put(failedNoticeName, failedNotice);
  await processJob(noticeStore, failedNoticeName);
  assert.equal((await noticeStore.get(failedNoticeName)).status, 'completed');
  assert.equal((await noticeStore.get(failedNoticeName)).notificationError, 'session-lock-busy');
  const expired = makeJob(digest('expired-control')); expired.createdAt = new Date(Date.now() - CONTROL_LEASE_MS - 1000).toISOString();
  const expiredName = 'job-' + expired.source; await store.put(expiredName, expired); let expiredCalls = 0;
  await processJob(store, expiredName, { model: async () => { expiredCalls++; throw Error('must-not-run'); } });
  assert.equal(expiredCalls, 0); assert.equal((await store.get(expiredName)).error, 'control-expired');
  assert.throws(() => checkControl(makeJob(digest('old-control')), { updatedAt: acceptedAt - 1, archive: true }), /control-expired/);
  assert.throws(() => checkControl(makeJob(digest('changed-config')), { updatedAt: Date.now(), archive: true, signature: 'different-configuration' }), /job-disabled/);
  const disabled = makeJob(digest('disabled-between-generations')), disabledName = 'job-' + disabled.source; await store.put(disabledName, disabled);
  let disabledCalls = 0;
  await processJob(store, disabledName, { model: async () => {
    disabledCalls++;
    await store.put('control-' + digest(account, o.url, o.project), { archive: false, capture: false, readOnly: false, updatedAt: Date.now(), signature: controlSignature({ ...o, archive: false }) });
    return { role: 'assistant', content: null, tool_calls: [{ id: 'disable-test', type: 'function', function: { name: 'respire_memory', arguments: JSON.stringify({ command: 'recall', args: ['project'] }) } }] };
  } });
  assert.equal(disabledCalls, 1); assert.equal((await store.get(disabledName)).error, 'job-disabled');
  await store.put('control-' + digest(account, o.url, o.project), { archive: true, capture: false, readOnly: false, updatedAt: Date.now(), signature: controlSignature(o) });
  const retention = new Store(join(scratch, 'retention')); const oldTime = new Date(Date.now() - 9 * 86400000);
  const oldTurn = 'turn-' + digest('expired-turn'), oldJob = 'job-' + digest('old-completed'), unknownJob = 'job-' + digest('old-unknown');
  for (const [name, value] of [[oldTurn, { phase: 'done', text: 'private turn' }], [oldJob, { status: 'completed', messages: ['private body'] }], [unknownJob, { status: 'unconfirmed', messages: ['private body'], writeAttempted: true }]]) {
    await retention.put(name, value); utimesSync(retention.path(name), oldTime, oldTime);
  }
  await retention.prune(); assert.equal(await retention.get(oldTurn), undefined); assert.equal(await retention.get(oldJob), undefined);
  assert.equal((await retention.get(unknownJob)).messages, undefined); assert.equal((await retention.get(unknownJob)).writeAttempted, true);
  const midJob = 'job-' + digest('two-day-receipt'), uncertainTurn = 'turn-' + digest('uncertain-turn');
  const twoDaysAgo = new Date(Date.now() - 2 * 86400000);
  await retention.put(midJob, { status: 'completed', finishedAt: twoDaysAgo.toISOString(), messages: ['private evidence'] }); utimesSync(retention.path(midJob), twoDaysAgo, twoDaysAgo);
  await retention.put(uncertainTurn, { phase: 'done', text: 'private recalled body', storage: { status: 'uncertain' } }); utimesSync(retention.path(uncertainTurn), oldTime, oldTime);
  await retention.prune(); assert.equal((await retention.get(midJob)).messages, undefined);
  assert.equal((await retention.get(uncertainTurn)).text, undefined); assert.equal((await retention.get(uncertainTurn)).storage.status, 'uncertain');
  await retention.prune(Date.now() + 6 * 86400000); assert.equal(await retention.get(midJob), undefined);
  const backupStore = new Store(join(scratch, 'backup-retention')); await backupStore.key();
  const backupName = (id, at) => `${id}-${new Date(at).toISOString().replaceAll(':', '')}.bin`;
  const staleBackup = backupName('11111111-1111-4111-8111-111111111111', Date.now() - 8 * 86400000);
  const freshBackup = backupName('22222222-2222-4222-8222-222222222222', Date.now());
  await backupStore.putBackup(staleBackup, { id: '11111111-1111-4111-8111-111111111111', content: 'old body' });
  await backupStore.putBackup(freshBackup, { id: '22222222-2222-4222-8222-222222222222', content: 'fresh body' });
  const backupDir = join(backupStore.dir, 'backups');
  utimesSync(join(backupDir, staleBackup), oldTime, oldTime);
  writeFileSync(join(backupDir, 'operator-notes.txt'), 'keep me');
  await backupStore.pruneBackups();
  assert(!existsSync(join(backupDir, staleBackup)), 'encrypted backups older than seven days are pruned');
  assert(existsSync(join(backupDir, freshBackup)), 'recent backups survive pruning');
  assert(existsSync(join(backupDir, 'operator-notes.txt')), 'unknown files in backups/ are left alone');
  assert.equal((await backupStore.getBackup(freshBackup)).content, 'fresh body');
  const recoveredDir = join(scratch, 'recovery'); const recoveredStore = new Store(recoveredDir); await recoveredStore.key();
  writeFileSync(join(recoveredDir, 'worker.lock'), String(deadPid)); await runQueue(recoveredDir); assert(!existsSync(join(recoveredDir, 'worker.lock')));
  const capacity = new Store(join(scratch, 'capacity')); await capacity.key();
  const holdCapacity = await acquireLock(join(capacity.dir, 'worker.lock'));
  const capacityJob = makeJob(digest('capacity-next')); capacityJob.o = { ...o, stateDir: capacity.dir };
  await capacity.put('control-' + digest(account, o.url, o.project), { readOnly: false, archive: true, capture: false, updatedAt: Date.now(), signature: controlSignature(capacityJob.o) });
  for (let i = 0; i < 512; i++) await capacity.put('job-' + digest('completed', i), { status: 'completed' });
  const capacityChild = await enqueue(capacityJob); assert.equal((await capacity.get('job-' + capacityJob.source)).status, 'queued');
  if (capacityChild.exitCode === null) await new Promise(resolve => capacityChild.once('close', resolve));
  assert.equal(capacityChild.exitCode, 0);
  for (const key of await capacity.jobs()) if (key !== 'job-' + capacityJob.source) await capacity.put(key, { status: 'queued' });
  await assert.rejects(() => enqueue({ ...capacityJob, source: digest('capacity-overflow') }), /queue-capacity/);
  for (const key of await capacity.jobs()) unlinkSync(capacity.path(key));
  await holdCapacity();
  await assert.rejects(() => call(['remember', 'pending-fixture-content']), error => error.status === 409);
  const captureOptions = { ...o, archive: false, capture: true };
  for (const [label, text, expected] of [['short', '短回合🙂', 'completed'], ['large', 'x'.repeat(5000), 'unconfirmed']]) {
    const captureAcceptedAt = Date.now();
    await store.put('control-' + digest(account, o.url, ''), { readOnly: false, archive: false, capture: true, updatedAt: captureAcceptedAt, signature: controlSignature(captureOptions) });
    const captureSource = digest('strict-raw-capture', label), name = 'job-' + captureSource;
    await store.put(name, { ...makeJob(captureSource), o: captureOptions, createdAt: new Date(captureAcceptedAt).toISOString(), messages: [{ role: 'user', content: text }, { role: 'assistant', content: '收到' }] });
    await processJob(store, name);
    assert.equal((await store.get(name)).status, expected);
    const beforeReplay = writes; await processJob(store, name); assert.equal(writes, beforeReplay);
  }
  assert.equal(wholeDiaryReads, 0);
  assert(diaryLookups.filter(x => x.sourceLookup).every(x => x.mode === 'lexical'), 'Current-turn source hashes require exact lexical lookup');
  console.log('Detached worker check passed: gateway completion -> encrypted queue -> child process -> model tools -> readback.');
  console.log('Archive checks passed: real HTTP model tool loop, readback, encrypted persistence, unknown-write no-retry, read-only, tool restrictions, source-checked segmentation, encrypted update backups with fail-closed validation and seven-day retention.');
  console.log('Review regressions passed: stale/live locks, receipts, capacity, retention, leases, stable history, four-protocol policy dedup/change/revert and neutral user agents.');
} finally {
  await new Promise(resolve => server.close(resolve));
  for (let i = 0; i < 100 && existsSync(join(scratch, 'state', 'worker.lock')); i++) await new Promise(r => setTimeout(r, 25));
  rmSync(scratch, { recursive: true, maxRetries: 2, retryDelay: 25 });
}
console.log('Package checks passed: protocol recall, cache, caller boundary, URL and icon assets.');
