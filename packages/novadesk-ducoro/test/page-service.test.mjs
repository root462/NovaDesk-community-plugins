import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPageService } from '../lib/page-service.mjs';
import { DEFAULTS } from '../lib/defaults.mjs';
import { pluginVersion } from '../lib/version.mjs';
import { saveManagedState } from '../lib/state-store.mjs';
import { buildDiagnostics } from '../lib/diagnostics.mjs';
import { createCheckpoint } from '../lib/control-center.mjs';
import { detectCapabilities } from '../lib/sync-preview.mjs';

function sendRequest(urlString, path, { method = 'GET', headers = {}, body } = {}) {
  const url = new URL(path, urlString);
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: url.hostname,
        port: url.port,
        path: url.pathname + url.search,
        method,
        headers,
      },
      res => {
        const chunks = [];
        res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try { json = JSON.parse(text); } catch {}
          resolve({ status: res.statusCode, headers: res.headers, text, json });
        });
      },
    );
    req.on('error', reject);
    if (body !== undefined) req.write(typeof body === 'string' ? body : JSON.stringify(body));
    req.end();
  });
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(err => (err ? reject(err) : resolve(port)));
    });
  });
}

async function setupService(t, extraOptions = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'novadesk-ducoro-page-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const stateDir = join(dir, 'state');
  await mkdir(stateDir, { recursive: true });
  const paths = {
    bridge: join(dir, 'bridge.json'),
    library: join(dir, 'library.json'),
    mcp: join(dir, 'mcp.json'),
    skills: join(dir, 'skills'),
    librarySkills: join(dir, 'library-skills'),
    instructions: join(dir, 'instructions.md'),
    ducoroHome: join(dir, 'ducoro-home'),
  };
  await Promise.all([
    writeFile(paths.bridge, JSON.stringify({ gateway: { url: 'http://127.0.0.1:19999', key: 'k' }, model: 'baseline' })),
    writeFile(paths.library, JSON.stringify({ mcp: [], skills: [], subagents: [], instructions: null })),
    writeFile(paths.mcp, JSON.stringify({ mcpServers: {} })),
  ]);

  const servicePort = await freePort();
  const options = { ...DEFAULTS, servicePort, ...extraOptions };
  const triggers = [];
  const bots = [
    { id: 'agt-alpha', name: 'Alpha', modelPreference: { runtime: 'pi-agent', connectionSlug: options.connectionSlug, model: 'baseline' } },
  ];
  const run = async args => {
    const cmd = args.join(' ');
    if (cmd === 'agent list') return { ok: true, json: bots };
    if (cmd === 'connections list --with-status') {
      return { ok: true, json: [{ slug: options.connectionSlug, defaultModel: 'baseline', availableModelInfos: [{ id: 'baseline', name: 'Baseline' }] }] };
    }
    if (cmd === 'mcp catalog') return { ok: true, json: { connectorSource: 'ok', entries: [] } };
    if (cmd.startsWith('agent connector list ')) return { ok: true, json: [] };
    return { ok: true, json: {} };
  };

  const service = await createPageService({
    options,
    paths,
    stateDir,
    run,
    trigger: (reason, delay) => triggers.push({ reason, delay }),
    getReport: async () => buildDiagnostics(),
    getProgress: () => ({ current: null, history: [] }),
    getModelCatalog: async () => ({ entries: [], models: [] }),
  });
  t.after(() => service.close());

  const token = (await readFile(join(stateDir, 'page-token'), 'utf8')).trim();
  const host = new URL(service.url).host;
  return { dir, stateDir, paths, options, service, token, host, triggers };
}

test('page service enforces host, origin, token, CORS preflight, and static allowlist', async t => {
  const { service, token } = await setupService(t);

  const badHost = await sendRequest(service.url, '/api/lock', {
    headers: { Host: 'evil.example:3487', 'X-Ducoro-Token': token },
  });
  assert.equal(badHost.status, 403);

  const badOrigin = await sendRequest(service.url, '/api/lock', {
    headers: { Origin: 'https://evil.example', 'X-Ducoro-Token': token },
  });
  assert.equal(badOrigin.status, 403);

  const badToken = await sendRequest(service.url, '/api/lock', {
    headers: { 'X-Ducoro-Token': 'wrong-token' },
  });
  assert.equal(badToken.status, 403);

  const preflight = await sendRequest(service.url, '/api/lock', {
    method: 'OPTIONS',
    headers: { Origin: 'null' },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers['access-control-allow-origin'], 'null');

  const missingAsset = await sendRequest(service.url, '/package.json');
  assert.equal(missingAsset.status, 404);

  const nonGetStatic = await sendRequest(service.url, '/index.html', { method: 'POST' });
  assert.equal(nonGetStatic.status, 405);

  const html = await sendRequest(service.url, '/index.html');
  assert.equal(html.status, 200);
  assert.ok(html.text.includes(pluginVersion));
  assert.ok(html.text.includes(`<meta name="ducoro-token" content="${token}">`));
});

test('page service serves core inventory, preview, checkpoint, operation, draft, backup, and retry routes', async t => {
  const { stateDir, options, service, token, triggers } = await setupService(t);
  const auth = { 'X-Ducoro-Token': token, 'Content-Type': 'application/json' };

  const inv = await sendRequest(service.url, '/api/inventory', { headers: auth });
  assert.equal(inv.status, 200);
  assert.equal(inv.json.bots.length, 1);
  assert.ok(inv.json.inventoryToken);

  const validCheck = await sendRequest(service.url, '/api/validate', {
    method: 'POST',
    headers: auth,
    body: { connectionSlug: 'valid-slug' },
  });
  assert.equal(validCheck.status, 200);
  assert.equal(validCheck.json.valid, true);

  const invalidCheck = await sendRequest(service.url, '/api/validate', {
    method: 'POST',
    headers: auth,
    body: { mcpScope: 'invalid-scope' },
  });
  assert.equal(invalidCheck.status, 400);

  const preview = await sendRequest(service.url, '/api/preview', {
    method: 'POST',
    headers: { ...auth, 'X-Ducoro-Inventory': inv.json.inventoryToken },
    body: {},
  });
  assert.equal(preview.status, 200);
  assert.ok(Array.isArray(preview.json.rows));
  assert.ok(preview.json.updatedAt);

  const cpList = await sendRequest(service.url, '/api/checkpoints', { headers: auth });
  assert.equal(cpList.status, 200);
  assert.ok(cpList.json.revision);

  const cpMismatch = await sendRequest(service.url, '/api/checkpoints', {
    method: 'POST',
    headers: auth,
    body: { before: { ...options, connectionSlug: 'stale-slug' }, after: options },
  });
  assert.equal(cpMismatch.status, 409);

  const cpCreated = await sendRequest(service.url, '/api/checkpoints', {
    method: 'POST',
    headers: auth,
    body: { before: options, after: { ...options, connectionSlug: 'updated-slug' } },
  });
  assert.equal(cpCreated.status, 200);
  assert.ok(cpCreated.json.checkpoint.id);

  const opId = 'a'.repeat(64);
  await saveManagedState(join(stateDir, 'state.json'), {
    v: 2,
    connection: null,
    mcp: {},
    skills: {},
    operations: {
      [opId]: {
        feature: 'mcp',
        target: 'global',
        resource: 'glossary',
        revision: 'b'.repeat(64),
        dependencies: [],
        status: 'failed',
        failureClass: 'temporary',
        attempts: 1,
        updatedAt: '2026-11-28T00:00:00.000Z',
      },
    },
  });

  const opsList = await sendRequest(service.url, '/api/operations', { headers: auth });
  assert.equal(opsList.status, 200);
  assert.equal(opsList.json.summary.failed, 1);

  const badOp = await sendRequest(service.url, '/api/operations', {
    method: 'POST',
    headers: auth,
    body: { id: 'bad', action: 'retry' },
  });
  assert.equal(badOp.status, 422);

  const missingOp = await sendRequest(service.url, '/api/operations', {
    method: 'POST',
    headers: auth,
    body: { id: 'c'.repeat(64), action: 'retry' },
  });
  assert.equal(missingOp.status, 409);

  const retryOp = await sendRequest(service.url, '/api/operations', {
    method: 'POST',
    headers: auth,
    body: { id: opId, action: 'retry' },
  });
  assert.equal(retryOp.status, 200);
  assert.equal(retryOp.json.queued, true);

  const backups = await sendRequest(service.url, '/api/state-backups', { headers: auth });
  assert.equal(backups.status, 200);
  assert.ok(Array.isArray(backups.json.backups));

  const localRecs = await sendRequest(service.url, '/api/local-records', { headers: auth });
  assert.equal(localRecs.status, 200);

  const lockInfo = await sendRequest(service.url, '/api/lock', { headers: auth });
  assert.equal(lockInfo.status, 200);

  const draftGet = await sendRequest(service.url, '/api/draft', { headers: auth });
  assert.equal(draftGet.status, 200);
  const draftPost = await sendRequest(service.url, '/api/draft', {
    method: 'POST',
    headers: auth,
    body: { base: options, options: { ...options, syncMcp: false }, editor: null },
  });
  assert.equal(draftPost.status, 200);
  assert.equal(draftPost.json.saved, true);

  const retryOk = await sendRequest(service.url, '/api/retry', { method: 'POST', headers: auth, body: {} });
  assert.equal(retryOk.status, 200);
  assert.equal(retryOk.json.queued, true);
  assert.ok(triggers.some(item => item.reason === 'page-retry'));

  await writeFile(join(stateDir, 'restore-review.json'), JSON.stringify({ pending: true, at: new Date().toISOString() }));
  const retryBlocked = await sendRequest(service.url, '/api/retry', { method: 'POST', headers: auth, body: {} });
  assert.equal(retryBlocked.status, 409);
});

test('page service sets localhost CSP, enforces backup action limits, handles missing restore-review, and serves all index.html scripts', async t => {
  const { stateDir, service, token, host } = await setupService(t);
  const port = new URL(service.url).port;
  const localhostHost = `localhost:${port}`;
  const auth = { 'X-Ducoro-Token': token, 'Content-Type': 'application/json' };

  const localhostHtml = await sendRequest(service.url, '/index.html', {
    headers: { Host: localhostHost },
  });
  assert.equal(localhostHtml.status, 200);
  const csp = localhostHtml.headers['content-security-policy'];
  assert.ok(csp.includes(`script-src 'self' http://${localhostHost}`), csp);
  assert.ok(csp.includes(`connect-src 'self' http://${localhostHost}`), csp);
  assert.ok(!csp.includes(`http://${host}`), csp);

  const scriptMatches = [...localhostHtml.text.matchAll(/<script\s+src="([^"]+)"/g)].map(([, src]) => src);
  assert.ok(scriptMatches.length > 0);
  for (const src of scriptMatches) {
    const asset = await sendRequest(service.url, `/${src}`);
    assert.equal(asset.status, 200, `expected 200 for ${src}`);
  }

  await rm(join(stateDir, 'restore-review.json'), { force: true });
  const missingReview = await sendRequest(service.url, '/api/resume-reviewed', {
    method: 'POST',
    headers: auth,
    body: { token: 'x' },
  });
  assert.equal(missingReview.status, 409);

  const oversizedCreate = await sendRequest(service.url, '/api/backup-files/state/create', {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ pad: 'a'.repeat(70 * 1024) }),
  });
  assert.equal(oversizedCreate.status, 413);

  const largeImportPreview = await sendRequest(service.url, '/api/backup-files/state/import-preview', {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ content: JSON.stringify({ v: 2, mcp: {}, skills: {}, note: 'a'.repeat(70 * 1024) }) }),
  });
  assert.notEqual(largeImportPreview.status, 413);
});

test('page service imports checkpoint backups and releases sync lock before delete reply', async t => {
  const { stateDir, options, service, token } = await setupService(t);
  const auth = { 'X-Ducoro-Token': token, 'Content-Type': 'application/json' };

  const checkpointPayload = JSON.stringify({
    version: 1,
    id: '11111111-1111-4111-8111-111111111111',
    createdAt: '2026-11-28T00:00:00.000Z',
    stage: 'after-save',
    snapshot: true,
    before: options,
    after: { ...options, connectionSlug: 'imported-slug' },
    changes: [{ key: 'connectionSlug', before: options.connectionSlug, after: 'imported-slug' }],
  });
  const previewRes = await sendRequest(service.url, '/api/backup-files/checkpoints/import-preview', {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ content: checkpointPayload }),
  });
  assert.equal(previewRes.status, 200);
  const importRes = await sendRequest(service.url, '/api/backup-files/checkpoints/import', {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ content: checkpointPayload, token: previewRes.json.token }),
  });
  assert.equal(importRes.status, 200);
  assert.equal(importRes.json.imported, true);
  assert.match(importRes.json.id, /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
  assert.notEqual(importRes.json.id, '11111111-1111-4111-8111-111111111111');
  await access(join(stateDir, 'configuration-checkpoints', `${importRes.json.id}.json`));

  const createdBackup = await sendRequest(service.url, '/api/backup-files/state/create', {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({}),
  });
  assert.equal(createdBackup.status, 200);
  const backupId = createdBackup.json.id;

  const deletedBackup = await sendRequest(service.url, '/api/state-backups/delete', {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ id: backupId, checksum: backupId }),
  });
  assert.equal(deletedBackup.status, 200);
  assert.equal(deletedBackup.json.deleted, true);

  const immediateBackup = await sendRequest(service.url, '/api/backup-files/state/create', {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({}),
  });
  assert.equal(immediateBackup.status, 200);
});

test('regression: bot-inspection skips mcp catalog, tolerates invalid botPlans, and returns 4xx for backup errors', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'novadesk-ducoro-page-reg-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const stateDir = join(dir, 'state');
  await mkdir(stateDir, { recursive: true });
  const paths = {
    bridge: join(dir, 'bridge.json'),
    library: join(dir, 'library.json'),
    mcp: join(dir, 'mcp.json'),
    skills: join(dir, 'skills'),
    librarySkills: join(dir, 'library-skills'),
    instructions: join(dir, 'instructions.md'),
    ducoroHome: join(dir, 'ducoro-home'),
  };
  await Promise.all([
    writeFile(paths.bridge, JSON.stringify({ gateway: { url: 'http://127.0.0.1:19999', key: 'k' }, model: 'baseline' })),
    writeFile(paths.library, JSON.stringify({ mcp: [], skills: [], subagents: [], instructions: null })),
    writeFile(paths.mcp, JSON.stringify({ mcpServers: {} })),
  ]);
  const servicePort = await freePort();
  const calls = [];
  const service = await createPageService({
    options: { ...DEFAULTS, servicePort, botPlans: { 'agt-alpha': 'missing-plan' } },
    paths,
    stateDir,
    run: async args => {
      const cmd = args.join(' ');
      calls.push(cmd);
      if (cmd === 'agent list') return { ok: true, json: [{ id: 'agt-alpha', name: 'Alpha', modelPreference: { runtime: 'pi-agent', connectionSlug: DEFAULTS.connectionSlug, model: 'baseline' } }] };
      if (cmd === 'connections list --with-status') return { ok: true, json: [{ slug: DEFAULTS.connectionSlug, defaultModel: 'baseline', availableModelInfos: [{ id: 'baseline', name: 'Baseline' }] }] };
      if (cmd === 'mcp catalog') throw Error('mcp catalog should not be called by bot-inspection');
      return { ok: true, json: {} };
    },
    trigger: () => {},
    getReport: async () => buildDiagnostics(),
    getModelCatalog: async () => ({ entries: [], models: [] }),
  });
  t.after(() => service.close());

  const token = (await readFile(join(stateDir, 'page-token'), 'utf8')).trim();
  const auth = { 'X-Ducoro-Token': token, 'Content-Type': 'application/json' };

  const inspect = await sendRequest(service.url, '/api/bot-inspection', { headers: auth });
  assert.equal(inspect.status, 200);
  assert.equal(calls.includes('mcp catalog'), false);

  const previewBroken = await sendRequest(service.url, '/api/preview', {
    method: 'POST',
    headers: auth,
    body: { botPlans: {} },
  });
  assert.equal(previewBroken.status, 200);

  const missingExport = await sendRequest(service.url, '/api/backup-files/state/export', {
    method: 'POST',
    headers: auth,
    body: { id: 'a'.repeat(64) },
  });
  assert.equal(missingExport.status, 404);

  const badRollback = await sendRequest(service.url, '/api/rollback-preview', {
    method: 'POST',
    headers: auth,
    body: { id: '11111111-1111-4111-8111-111111111111', selections: [0] },
  });
  assert.equal(badRollback.status, 404);
});

test('H25: draft preview preserves resumePreview token and multi-slot inventorySnapshots do not overwrite each other', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'novadesk-ducoro-h25-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const stateDir = join(dir, 'state');
  await mkdir(stateDir, { recursive: true });
  const paths = {
    bridge: join(dir, 'bridge.json'),
    library: join(dir, 'library.json'),
    mcp: join(dir, 'mcp.json'),
    skills: join(dir, 'skills'),
    librarySkills: join(dir, 'library-skills'),
    instructions: join(dir, 'instructions.md'),
    ducoroHome: join(dir, 'ducoro-home'),
  };
  await Promise.all([
    writeFile(paths.bridge, JSON.stringify({ gateway: { url: 'http://127.0.0.1:19999', key: 'k' }, model: 'baseline' })),
    writeFile(paths.library, JSON.stringify({ mcp: [], skills: [], subagents: [], instructions: null })),
    writeFile(paths.mcp, JSON.stringify({ mcpServers: {} })),
  ]);

  const servicePort = await freePort();
  const options = { ...DEFAULTS, servicePort };
  const triggers = [];
  let currentBots = [
    { id: 'agt-alpha', name: 'Alpha', modelPreference: { runtime: 'pi-agent', connectionSlug: options.connectionSlug, model: 'baseline' } },
  ];
  let agentListCalls = 0;
  const service = await createPageService({
    options,
    paths,
    stateDir,
    run: async args => {
      const cmd = args.join(' ');
      if (cmd === 'agent list') {
        agentListCalls += 1;
        return { ok: true, json: currentBots };
      }
      if (cmd === 'connections list --with-status') {
        return { ok: true, json: [{ slug: options.connectionSlug, defaultModel: 'baseline', availableModelInfos: [{ id: 'baseline', name: 'Baseline' }] }] };
      }
      if (cmd === 'mcp catalog') return { ok: true, json: { connectorSource: 'ok', entries: [] } };
      return { ok: true, json: {} };
    },
    trigger: (reason, delay) => triggers.push({ reason, delay }),
    getReport: async () => buildDiagnostics(),
    getModelCatalog: async () => ({ entries: [], models: [] }),
  });
  t.after(() => service.close());

  const token = (await readFile(join(stateDir, 'page-token'), 'utf8')).trim();
  const auth = { 'X-Ducoro-Token': token, 'Content-Type': 'application/json' };

  await writeFile(join(stateDir, 'restore-review.json'), JSON.stringify({ pending: true, at: '2026-12-06T00:00:00.000Z' }));

  const savedPreview = await sendRequest(service.url, '/api/preview', {
    method: 'POST',
    headers: auth,
    body: {},
  });
  assert.equal(savedPreview.status, 200);
  assert.ok(savedPreview.json.resumeToken);

  const draftPreview = await sendRequest(service.url, '/api/preview', {
    method: 'POST',
    headers: auth,
    body: { syncMcp: false },
  });
  assert.equal(draftPreview.status, 200);
  assert.equal(draftPreview.json.resumeToken, undefined);

  const resumed = await sendRequest(service.url, '/api/resume-reviewed', {
    method: 'POST',
    headers: auth,
    body: { token: savedPreview.json.resumeToken },
  });
  assert.equal(resumed.status, 200);
  assert.equal(resumed.json.queued, true);
  assert.ok(triggers.some(item => item.reason === 'page-resume-reviewed'));

  const invAlpha = await sendRequest(service.url, '/api/inventory', { headers: auth });
  assert.equal(invAlpha.status, 200);
  assert.ok(invAlpha.json.inventoryToken);

  currentBots = [
    { id: 'agt-beta', name: 'Beta', modelPreference: { runtime: 'pi-agent', connectionSlug: options.connectionSlug, model: 'baseline' } },
  ];
  const invBeta = await sendRequest(service.url, '/api/inventory', { headers: auth });
  assert.equal(invBeta.status, 200);
  assert.ok(invBeta.json.inventoryToken);
  assert.notEqual(invAlpha.json.inventoryToken, invBeta.json.inventoryToken);

  agentListCalls = 0;
  const previewAlpha = await sendRequest(service.url, '/api/preview', {
    method: 'POST',
    headers: { ...auth, 'X-Ducoro-Inventory': invAlpha.json.inventoryToken },
    body: {},
  });
  assert.equal(previewAlpha.status, 200);
  assert.deepEqual(previewAlpha.json.rows.map(r => r.id), ['agt-alpha']);

  const previewBeta = await sendRequest(service.url, '/api/preview', {
    method: 'POST',
    headers: { ...auth, 'X-Ducoro-Inventory': invBeta.json.inventoryToken },
    body: {},
  });
  assert.equal(previewBeta.status, 200);
  assert.deepEqual(previewBeta.json.rows.map(r => r.id), ['agt-beta']);
  assert.equal(agentListCalls, 0);
});

test('H26: corrupt or non-object restore-review.json reports corrupt and returns 409 on resume-reviewed and preview', async t => {
  const { stateDir, service, token } = await setupService(t);
  const auth = { 'X-Ducoro-Token': token, 'Content-Type': 'application/json' };

  for (const content of ['{not-json', '[]', JSON.stringify({ pending: true })]) {
    await writeFile(join(stateDir, 'restore-review.json'), content);

    const status = await sendRequest(service.url, '/api/state-status', { headers: auth });
    assert.equal(status.status, 200);
    assert.equal(status.json.pending, true);
    assert.equal(status.json.corrupt, true);
    assert.equal(status.json.at, null);

    const resume = await sendRequest(service.url, '/api/resume-reviewed', {
      method: 'POST',
      headers: auth,
      body: { token: 'any' },
    });
    assert.equal(resume.status, 409);
    assert.equal(resume.json.errorCode, 'STATE_CORRUPT');

    const preview = await sendRequest(service.url, '/api/preview', {
      method: 'POST',
      headers: auth,
      body: {},
    });
    assert.equal(preview.status, 409);
    assert.equal(preview.json.errorCode, 'STATE_CORRUPT');
  }

  for (let i = 0; i < 40; i++) {
    const lockLeft = await Promise.all([
      access(join(stateDir, 'sync.lock')).then(() => true, () => false),
      access(join(stateDir, 'sync.lock.gate')).then(() => true, () => false),
    ]);
    if (!lockLeft[0] && !lockLeft[1]) break;
    await new Promise(r => setTimeout(r, 10));
  }
});

test('H28: detectCapabilities maps outcomeUnknown and ETIMEDOUT to unknown with short 30s cache TTL', async t => {
  const directCaps = await detectCapabilities(async args => {
    const cmd = args.join(' ');
    if (cmd === 'connections catalog --help') return { ok: false, outcomeUnknown: true };
    if (cmd === 'agent update --help') return { ok: false, errorCode: 'ETIMEDOUT' };
    if (cmd === 'agent connector list --help') throw Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' });
    if (cmd === 'agent connector add --help') return { ok: false, code: 1 };
    return { ok: true };
  });
  assert.deepEqual(directCaps, {
    modelCatalog: 'unknown',
    botModelWrite: 'unknown',
    accountPolicy: 'unknown',
    accountAdd: 'unavailable',
    accountUpdate: 'available',
    accountRemove: 'available',
    botMcp: 'available',
    botSkills: 'available',
  });

  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  t.after(() => t.mock.timers.reset());

  const dir = await mkdtemp(join(tmpdir(), 'novadesk-ducoro-h28-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const stateDir = join(dir, 'state');
  await mkdir(stateDir, { recursive: true });
  const paths = {
    bridge: join(dir, 'bridge.json'),
    library: join(dir, 'library.json'),
    mcp: join(dir, 'mcp.json'),
    skills: join(dir, 'skills'),
    librarySkills: join(dir, 'library-skills'),
    instructions: join(dir, 'instructions.md'),
    ducoroHome: join(dir, 'ducoro-home'),
  };
  await Promise.all([
    writeFile(paths.bridge, JSON.stringify({ gateway: { url: 'http://127.0.0.1:19999', key: 'k' }, model: 'baseline' })),
    writeFile(paths.library, JSON.stringify({ mcp: [], skills: [], subagents: [], instructions: null })),
    writeFile(paths.mcp, JSON.stringify({ mcpServers: {} })),
  ]);

  const servicePort = await freePort();
  const options = { ...DEFAULTS, servicePort };
  let catalogHelpCalls = 0;
  let catalogHelpResult = { ok: false, outcomeUnknown: true, errorCode: 'ETIMEDOUT' };
  const service = await createPageService({
    options,
    paths,
    stateDir,
    run: async args => {
      const cmd = args.join(' ');
      if (cmd === 'connections catalog --help') {
        catalogHelpCalls += 1;
        return catalogHelpResult;
      }
      if (cmd.endsWith('--help')) return { ok: true };
      if (cmd === 'agent list') return { ok: true, json: [] };
      if (cmd === 'connections list --with-status') return { ok: true, json: [] };
      if (cmd === 'mcp catalog') return { ok: true, json: { connectorSource: 'ok', entries: [] } };
      return { ok: true, json: {} };
    },
    trigger: () => {},
    getReport: async () => buildDiagnostics(),
    getModelCatalog: async () => ({ entries: [], models: [] }),
  });
  t.after(() => service.close());

  const token = (await readFile(join(stateDir, 'page-token'), 'utf8')).trim();
  const auth = { 'X-Ducoro-Token': token };

  const inv1 = await sendRequest(service.url, '/api/inventory', { headers: auth });
  assert.equal(inv1.status, 200);
  assert.equal(inv1.json.capabilities.modelCatalog, 'unknown');
  assert.equal(catalogHelpCalls, 1);

  t.mock.timers.tick(20_000);
  const inv2 = await sendRequest(service.url, '/api/inventory', { headers: auth });
  assert.equal(inv2.status, 200);
  assert.equal(inv2.json.capabilities.modelCatalog, 'unknown');
  assert.equal(catalogHelpCalls, 1);

  catalogHelpResult = { ok: true };
  t.mock.timers.tick(11_000);
  const inv3 = await sendRequest(service.url, '/api/inventory', { headers: auth });
  assert.equal(inv3.status, 200);
  assert.equal(inv3.json.capabilities.modelCatalog, 'available');
  assert.equal(catalogHelpCalls, 2);

  t.mock.timers.tick(120_000);
  const inv4 = await sendRequest(service.url, '/api/inventory', { headers: auth });
  assert.equal(inv4.status, 200);
  assert.equal(inv4.json.capabilities.modelCatalog, 'available');
  assert.equal(catalogHelpCalls, 2);
});

test('H29: verification-start restarts after lastSyncedAt advances, rejects stale startedAt overwrites, and backup restore clears lastVerification', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'novadesk-ducoro-h29-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const stateDir = join(dir, 'state');
  await mkdir(stateDir, { recursive: true });
  const paths = {
    bridge: join(dir, 'bridge.json'),
    library: join(dir, 'library.json'),
    mcp: join(dir, 'mcp.json'),
    skills: join(dir, 'skills'),
    librarySkills: join(dir, 'library-skills'),
    instructions: join(dir, 'instructions.md'),
    ducoroHome: join(dir, 'ducoro-home'),
  };
  await Promise.all([
    writeFile(paths.bridge, JSON.stringify({ gateway: { url: 'http://127.0.0.1:19999', key: 'k' }, model: 'baseline' })),
    writeFile(paths.library, JSON.stringify({ mcp: [], skills: [], subagents: [], instructions: null })),
    writeFile(paths.mcp, JSON.stringify({ mcpServers: {} })),
  ]);

  const servicePort = await freePort();
  const options = { ...DEFAULTS, servicePort };
  let lastSyncedAt = '2026-12-06T00:00:00.000Z';
  let releaseFirstVerify;
  const firstVerifyGate = new Promise(resolve => { releaseFirstVerify = resolve; });
  let firstVerifyParked = false;
  let verifyAgentListCount = 0;

  const service = await createPageService({
    options,
    paths,
    stateDir,
    run: async args => {
      const cmd = args.join(' ');
      if (cmd === 'agent list') {
        verifyAgentListCount += 1;
        if (verifyAgentListCount === 1) {
          firstVerifyParked = true;
          await firstVerifyGate;
          return { ok: false };
        }
        return { ok: true, json: [{ id: 'agt-alpha', name: 'Alpha', modelPreference: { runtime: 'pi-agent', connectionSlug: options.connectionSlug, model: 'baseline' } }] };
      }
      if (cmd === 'connections list --with-status') {
        return { ok: true, json: [{ slug: options.connectionSlug, defaultModel: 'baseline', availableModelInfos: [{ id: 'baseline', name: 'Baseline' }] }] };
      }
      if (cmd === 'mcp catalog') return { ok: true, json: { connectorSource: 'ok', entries: [] } };
      return { ok: true, json: {} };
    },
    trigger: () => {},
    getReport: async () => ({ ...buildDiagnostics(), lastSyncedAt }),
    getModelCatalog: async () => ({ entries: [], models: [] }),
  });
  t.after(() => {
    releaseFirstVerify();
    return service.close();
  });

  const token = (await readFile(join(stateDir, 'page-token'), 'utf8')).trim();
  const auth = { 'X-Ducoro-Token': token, 'Content-Type': 'application/json' };

  const job1 = await sendRequest(service.url, '/api/verification-start', { method: 'POST', headers: auth, body: {} });
  assert.equal(job1.status, 200);
  assert.equal(job1.json.running, true);
  assert.equal(job1.json.syncedAt, '2026-12-06T00:00:00.000Z');

  for (let i = 0; i < 40 && !firstVerifyParked; i++) {
    await new Promise(r => setTimeout(r, 10));
  }
  assert.equal(firstVerifyParked, true);

  const job1Repeat = await sendRequest(service.url, '/api/verification-start', { method: 'POST', headers: auth, body: {} });
  assert.equal(job1Repeat.status, 200);
  assert.equal(job1Repeat.json.startedAt, job1.json.startedAt);

  await new Promise(r => setTimeout(r, 15));
  lastSyncedAt = new Date(Date.now() + 60_000).toISOString();

  const job2 = await sendRequest(service.url, '/api/verification-start', { method: 'POST', headers: auth, body: {} });
  assert.equal(job2.status, 200);
  assert.equal(job2.json.running, true);
  assert.equal(job2.json.syncedAt, lastSyncedAt);
  assert.notEqual(job2.json.startedAt, job1.json.startedAt);

  let progress;
  for (let i = 0; i < 50; i++) {
    progress = await sendRequest(service.url, '/api/verification-progress', { headers: auth });
    if (!progress.json.running) break;
    await new Promise(r => setTimeout(r, 15));
  }
  assert.equal(progress.json.running, false);

  // Release the older pre-sync job so its late completion attempts setLastVerification(result1).
  releaseFirstVerify();
  await new Promise(r => setTimeout(r, 30));

  // Reset lastSyncedAt so bot-inspection accepts lastVerification (startedAt >= lastSyncedAt).
  lastSyncedAt = job2.json.startedAt;
  const inspectAfter = await sendRequest(service.url, '/api/bot-inspection', { headers: auth });
  assert.equal(inspectAfter.status, 200);
  assert.equal(inspectAfter.json.evidenceAt, progress.json.updatedAt);
  assert.equal(inspectAfter.json.bots[0].modelEvidence.verified, 'verified');

  const created = await sendRequest(service.url, '/api/backup-files/state/create', {
    method: 'POST',
    headers: auth,
    body: {},
  });
  assert.equal(created.status, 200);

  const restored = await sendRequest(service.url, '/api/state-backups/restore', {
    method: 'POST',
    headers: auth,
    body: { id: created.json.id, checksum: created.json.id },
  });
  assert.equal(restored.status, 200);
  assert.equal(restored.json.restored, true);

  const inspectCleared = await sendRequest(service.url, '/api/bot-inspection', { headers: auth });
  assert.equal(inspectCleared.status, 200);
  assert.equal(inspectCleared.json.evidenceAt, null);
  assert.equal(inspectCleared.json.bots[0].modelEvidence, null);
});

test('H30 & M14: malformed URL returns 400, array IDs return 422, and model-catalog redacts GATEWAY_SUPERSEDED', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'novadesk-ducoro-h30-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const stateDir = join(dir, 'state');
  await mkdir(stateDir, { recursive: true });
  const paths = {
    bridge: join(dir, 'bridge.json'),
    library: join(dir, 'library.json'),
    mcp: join(dir, 'mcp.json'),
    skills: join(dir, 'skills'),
    librarySkills: join(dir, 'library-skills'),
    instructions: join(dir, 'instructions.md'),
    ducoroHome: join(dir, 'ducoro-home'),
  };
  await Promise.all([
    writeFile(paths.bridge, JSON.stringify({ gateway: { url: 'http://127.0.0.1:19999', key: 'k' }, model: 'baseline' })),
    writeFile(paths.library, JSON.stringify({ mcp: [], skills: [], subagents: [], instructions: null })),
    writeFile(paths.mcp, JSON.stringify({ mcpServers: {} })),
  ]);

  const servicePort = await freePort();
  const options = { ...DEFAULTS, servicePort };
  const service = await createPageService({
    options,
    paths,
    stateDir,
    run: async () => ({ ok: true, json: {} }),
    trigger: () => {},
    getReport: async () => buildDiagnostics(),
    getModelCatalog: async () => {
      throw Object.assign(Error('model sync superseded by a gateway change'), {
        name: 'AbortError',
        code: 'GATEWAY_SUPERSEDED',
      });
    },
  });
  t.after(() => service.close());

  const token = (await readFile(join(stateDir, 'page-token'), 'utf8')).trim();
  const auth = { 'X-Ducoro-Token': token, 'Content-Type': 'application/json' };
  const { hostname, port, host } = new URL(service.url);

  const malformed = await new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname,
        port,
        path: 'http://[invalid',
        method: 'GET',
        headers: { Host: host, 'X-Ducoro-Token': token },
      },
      res => {
        const chunks = [];
        res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
      },
    );
    req.on('error', reject);
    req.end();
  });
  assert.equal(malformed.status, 400);

  for (const [route, id] of [
    ['/api/operations', ['a'.repeat(64)]],
    ['/api/state-backups/preview', ['a'.repeat(64)]],
    ['/api/backup-files/state/export', ['a'.repeat(64)]],
    ['/api/rollback-preview', ['11111111-1111-4111-8111-111111111111']],
  ]) {
    const res = await sendRequest(service.url, route, {
      method: 'POST',
      headers: auth,
      body: { id, action: 'retry', selections: [0] },
    });
    assert.equal(res.status, 422, `expected 422 for array id on ${route}`);
  }

  for (const method of ['GET', 'POST']) {
    const cat = await sendRequest(service.url, '/api/model-catalog', { method, headers: auth, body: method === 'POST' ? {} : undefined });
    assert.equal(cat.status, 503);
    assert.equal(cat.json.errorCode, 'SERVICE_UNAVAILABLE');
    assert.doesNotMatch(cat.json.error, /superseded|GATEWAY_SUPERSEDED/i);
  }
});

test('M3, M29, M30: snapshot rollback requires revision, non-model rollback skips inspectDrift, and pending restore-review blocks retry-failed and operations', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'novadesk-ducoro-m3-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const stateDir = join(dir, 'state');
  await mkdir(stateDir, { recursive: true });
  const paths = {
    bridge: join(dir, 'bridge.json'),
    library: join(dir, 'library.json'),
    mcp: join(dir, 'mcp.json'),
    skills: join(dir, 'skills'),
    librarySkills: join(dir, 'library-skills'),
    instructions: join(dir, 'instructions.md'),
    ducoroHome: join(dir, 'ducoro-home'),
  };
  await Promise.all([
    writeFile(paths.bridge, JSON.stringify({ gateway: { url: 'http://127.0.0.1:19999', key: 'k' }, model: 'baseline' })),
    writeFile(paths.library, JSON.stringify({ mcp: [], skills: [], subagents: [], instructions: null })),
    writeFile(paths.mcp, JSON.stringify({ mcpServers: {} })),
  ]);

  const servicePort = await freePort();
  const options = { ...DEFAULTS, servicePort };
  const runCalls = [];
  const triggers = [];
  const service = await createPageService({
    options,
    paths,
    stateDir,
    run: async args => {
      runCalls.push(args.join(' '));
      return { ok: true, json: {} };
    },
    trigger: (reason, delay) => triggers.push({ reason, delay }),
    getReport: async () => buildDiagnostics(),
    getModelCatalog: async () => ({ entries: [], models: [] }),
  });
  t.after(() => service.close());

  const token = (await readFile(join(stateDir, 'page-token'), 'utf8')).trim();
  const auth = { 'X-Ducoro-Token': token, 'Content-Type': 'application/json' };

  const snapshotCp = await createCheckpoint(stateDir, { ...options, syncMcp: false }, options, true);
  assert.ok(snapshotCp?.id);

  const missingRev = await sendRequest(service.url, '/api/rollback-preview', {
    method: 'POST',
    headers: auth,
    body: { id: snapshotCp.id, selections: [0] },
  });
  assert.equal(missingRev.status, 409);

  const staleRev = await sendRequest(service.url, '/api/rollback-preview', {
    method: 'POST',
    headers: auth,
    body: { id: snapshotCp.id, selections: [0], revision: 'stale-revision' },
  });
  assert.equal(staleRev.status, 409);

  const cpList = await sendRequest(service.url, '/api/checkpoints', { headers: auth });
  assert.equal(cpList.status, 200);

  runCalls.length = 0;
  const nonModelRollback = await sendRequest(service.url, '/api/rollback-preview', {
    method: 'POST',
    headers: auth,
    body: { id: snapshotCp.id, selections: [0], revision: cpList.json.revision },
  });
  assert.equal(nonModelRollback.status, 200);
  assert.equal(nonModelRollback.json.options.syncMcp, false);
  assert.equal(runCalls.some(c => c.includes('agent list') || c.includes('connections list')), false);

  const opId = 'd'.repeat(64);
  await saveManagedState(join(stateDir, 'state.json'), {
    v: 2,
    connection: null,
    mcp: {},
    skills: {},
    operations: {
      [opId]: {
        feature: 'mcp',
        target: 'global',
        resource: 'glossary',
        revision: 'e'.repeat(64),
        dependencies: [],
        status: 'failed',
        failureClass: 'temporary',
        attempts: 1,
        updatedAt: '2026-12-06T00:00:00.000Z',
      },
    },
  });
  await writeFile(join(stateDir, 'restore-review.json'), JSON.stringify({ pending: true, at: '2026-12-06T00:00:00.000Z' }));

  const retryFailedBlocked = await sendRequest(service.url, '/api/retry-failed', {
    method: 'POST',
    headers: auth,
    body: {},
  });
  assert.equal(retryFailedBlocked.status, 409);

  const opBlocked = await sendRequest(service.url, '/api/operations', {
    method: 'POST',
    headers: auth,
    body: { id: opId, action: 'retry' },
  });
  assert.equal(opBlocked.status, 409);
  assert.equal(triggers.length, 0);
});
