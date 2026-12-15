import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { startServer } from '../lib/server.mjs';
import { HistoryScope } from '../lib/history.mjs';
import { fixtures, rawResult } from './fixtures.mjs';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

test('HistoryScope reports scan progress from the existing local scan', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'melete-novadesk-progress-scan-'));
  try {
    const range = await fixtures(root, 'dsh');
    const events = [];
    const scope = new HistoryScope({
      source: 'dsh', root, since: range.since, until: range.until,
      onAccess: event => events.push(event),
    });
    await scope.prepare();
    const scans = events.filter(event => event.kind === 'scan');
    assert.deepEqual(scans[0], { kind: 'scan', done: 0, total: 2 });
    assert.deepEqual(scans.at(-1), { kind: 'scan', done: 2, total: 2 });
    assert.equal(scans.length, 3);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('NovaDesk job shows scan progress, then per-source reading counts, with no extra model call', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'melete-novadesk-progress-job-'));
  let app;
  let openScan;
  let openRead;
  const scanGate = new Promise(resolve => { openScan = resolve; });
  const readGate = new Promise(resolve => { openRead = resolve; });
  let scanReached;
  const scanReady = new Promise(resolve => { scanReached = resolve; });
  let runnerCalls = 0;
  try {
    const history = path.join(root, 'history');
    const range = await fixtures(history, 'dsh');
    app = await startServer({
      port: 0,
      dataDir: path.join(root, 'data'),
      writeBootstrap: false,
      agents: () => [{ id: 'dsh', available: true, applied: true }],
      providers: () => ({ providers: [], gateway: null }),
      scopeFactory: options => {
        const scope = new HistoryScope({ ...options, root: history });
        const prepare = scope.prepare.bind(scope);
        scope.prepare = async signal => {
          await prepare(signal);
          scanReached();
          await scanGate;
        };
        return scope;
      },
      runners: {
        dsh: async ({ scope }) => {
          runnerCalls++;
          const list = scope.list();
          scope.read({ sessionId: list.sessions[0].id });
          await readGate;
          return { text: JSON.stringify(rawResult(scope)), runtime: 'test', sessionId: 'fixture-run' };
        },
      },
    });
    const base = 'http://127.0.0.1:' + app.port;
    const call = (route, method = 'GET', body) => fetch(base + '/api/' + route, {
      method,
      headers: { 'x-melete-token': app.token, 'content-type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const created = await (await call('jobs', 'POST', {
      sources: ['dsh'], highlightsAndMaxims: false, ...range,
    })).json();
    const jobOf = async () => (await call('job?id=' + created.id)).json();
    await scanReady;
    let job = await jobOf();
    assert.equal(job.reading.phase, 'scanning');
    assert.equal(job.reading.done, 2);
    assert.equal(job.reading.total, 2);
    assert.equal(runnerCalls, 0);

    openScan();
    let reading = null;
    for (let i = 0; i < 200; i++) {
      job = await jobOf();
      if (job.reading?.phase === 'reading' && job.reading.done >= 1) { reading = job.reading; break; }
      await delay(5);
    }
    assert.ok(reading, 'reading progress appears while the source agent is reading');
    assert.equal(reading.done, 1);
    assert.equal(reading.total, 2);
    assert.deepEqual(reading.sources, [{ source: 'dsh', done: 1, total: 2 }]);
    assert.equal(runnerCalls, 1);

    const bridge = await fs.readFile(new URL('../ui/shared-bridge.js', import.meta.url), 'utf8');
    const window = { fetch: (url, init) => fetch(base + url, init) };
    runInNewContext(bridge, {
      window, Response, URL, URLSearchParams,
      location: { hash: '#token=' + app.token + '&lang=en', href: base + '/app' },
      document: { body: { removeAttribute() {} } },
    });
    const shared = await (await window.fetch('/melete/state')).json();
    assert.equal(shared.job.reading.phase, 'reading');
    assert.deepEqual(shared.job.reading.sources, [{ source: 'dsh', done: 1, total: 2 }]);
    assert.equal(shared.job.stage, 'stage1');
    assert.equal(shared.job.sourcesStatus.dsh.stage, 'reviewing');

    openRead();
    for (let i = 0; i < 300; i++) {
      job = await jobOf();
      if (job.state !== 'running') break;
      await delay(5);
    }
    assert.equal(job.state, 'completed');
    assert.equal(job.stage, 'completed');
    assert.equal(job.reading, null);
    assert.equal(runnerCalls, 1);
  } finally {
    openScan?.();
    openRead?.();
    await app?.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});
