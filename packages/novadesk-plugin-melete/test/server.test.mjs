import http from 'node:http';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../lib/server.mjs';
import { HistoryScope } from '../lib/history.mjs';
import { fixtures, rawResult } from './fixtures.mjs';

const delay = ms => new Promise(r => setTimeout(r, ms));

test('authenticated API, idempotent single jobs, highlights toggle, export and isolated deletion', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'melete-server-'));
  let app;
  try {
    const range = await fixtures(path.join(root, 'history'));
    let stage1Runs = 0, polishRuns = 0;
    const runner = async ({ scope, allowHistoryTools }) => {
      if (allowHistoryTools) {
        stage1Runs++;
        await delay(40);
        return { text: JSON.stringify(rawResult(scope)), runtime: 'test', sessionId: 'fixture-run' };
      }
      polishRuns++;
      return {
        text: JSON.stringify({
          title: '润色标题', summary: '润色总评', question: '收束？',
          annotations: [{ id: 'H1', highlight: '把核对边界立起来', maximId: 'm10' }],
        }),
        runtime: 'test',
      };
    };
    app = await startServer({
      port: 0,
      dataDir: path.join(root, 'data'),
      writeBootstrap: false,
      agents: () => [{ id: 'dsh', available: true }],
      scopeFactory: o => new HistoryScope({ ...o, root: path.join(root, 'history') }),
      runners: { dsh: runner },
    });
    const url = 'http://127.0.0.1:' + app.port;
    const call = (p, method = 'GET', b) => fetch(url + '/api/' + p, {
      method,
      headers: { 'x-melete-token': app.token, 'content-type': 'application/json' },
      ...(b ? { body: JSON.stringify(b) } : {}),
    });

    assert.equal((await fetch(url + '/api/state')).status, 403);
    assert.equal((await fetch(url + '/api/state', { headers: { 'x-melete-token': app.token, origin: 'https://evil.invalid' } })).status, 403);
    assert.equal(await new Promise((resolve, reject) => {
      const q = http.get(url + '/api/state', { headers: { 'x-melete-token': app.token, host: 'evil.invalid' } }, res => { res.resume(); resolve(res.statusCode); });
      q.on('error', reject);
    }), 421);

    const request = { sources: ['dsh'], highlightsAndMaxims: true, ...range };
    const a = await (await call('jobs', 'POST', request)).json();
    const b = await (await call('jobs', 'POST', request)).json();
    assert.equal(a.id, b.id);

    let j;
    for (let n = 0; n < 100; n++) {
      j = await (await call('job?id=' + a.id)).json();
      if (j.state !== 'running') break;
      await delay(20);
    }
    assert.equal(j.state, 'completed');
    assert.equal(stage1Runs, 1);
    assert.equal(polishRuns, 1);

    const r = await (await call('review?id=' + j.reviewId)).json();
    assert.equal(r.mirrors[0].evidence[0].verified, true);
    assert.equal(r.mirrors[0].highlight, '把核对边界立起来');
    assert.equal(r.mirrors[0].maxim.from, 'Melete · V1');

    const ex = await (await call('export?id=' + j.reviewId)).json();
    assert(ex.html.includes('Melete'));
    assert(!ex.html.includes('dsh-fixture-1'));
    assert(ex.html.includes('你在意信息是否站得住'));
    const exNoSelf = await (await call(`export?id=${j.reviewId}&includeSelf=0`)).json();
    assert(!exNoSelf.html.includes('你在意信息是否站得住'));
    assert.equal((await call('context', 'POST', { id: j.reviewId, sessionId: 'another', seq: 1 })).status, 403);

    // Verify dual JSON + MD files exist on disk, and export supports hideProjects=1
    const filesBeforeDelete = await fs.readdir(path.join(root, 'data/reviews'));
    assert(filesBeforeDelete.includes(`${j.reviewId}.json`));
    assert(filesBeforeDelete.includes(`${j.reviewId}.md`));
    const exHidden = await (await call(`export?id=${j.reviewId}&hideProjects=1`)).json();
    assert(exHidden.html.includes('Melete'));

    await call('review?id=' + j.reviewId, 'DELETE');
    assert.equal((await call('review?id=' + j.reviewId)).status, 404);
    const filesAfterDelete = await fs.readdir(path.join(root, 'data/reviews'));
    assert.equal(filesAfterDelete.filter(f => f.startsWith(j.reviewId)).length, 0);
  } finally {
    if (app) await app.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('joint multi-select runs isolated Stage 1, tool-less Stage 2, and routes /api/context per source', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'melete-joint-'));
  let app;
  try {
    const dshRoot = path.join(root, 'dsh-hist');
    const codexRoot = path.join(root, 'codex-hist');
    const r1 = await fixtures(dshRoot, 'dsh');
    const r2 = await fixtures(codexRoot, 'codex');
    const range = { since: Math.min(r1.since, r2.since), until: Math.max(r1.until, r2.until) };

    const seenScopes = [];
    const seenSynthPrompts = [];
    const dshRunner = async ({ scope, allowHistoryTools, prompt }) => {
      seenScopes.push({ runner: 'dsh', allowHistoryTools, scopeSource: scope?.source || null });
      if (allowHistoryTools) return { text: JSON.stringify(rawResult(scope)), runtime: 'dsh-headless' };
      throw new Error('dsh should not synthesize when codex is synthesizer');
    };
    const codexRunner = async ({ scope, allowHistoryTools, prompt }) => {
      seenScopes.push({ runner: 'codex', allowHistoryTools, scopeSource: scope?.source || null });
      if (allowHistoryTools) return { text: JSON.stringify(rawResult(scope)), runtime: 'codex-app-server' };
      seenSynthPrompts.push(prompt);
      const marker = '阶段一已校验结构化输入：\n';
      const parsed = JSON.parse(prompt.slice(prompt.indexOf(marker) + marker.length));
      const d = parsed.dsh, c = parsed.codex;
      return {
        text: JSON.stringify({
          title: 'DSH 与 Codex 联合复盘',
          prelude: '两个 Agent 各自在源头核对了协作轨迹。',
          mirrors: [{
            ...d.mirrors[0],
            evidence: [...d.mirrors[0].evidence, ...c.mirrors[0].evidence],
          }],
          ai_side: {
            mirrors: [d.ai_side.mirrors[0], c.ai_side.mirrors[0]],
            notesBySource: { dsh: 'DSH 纠偏', codex: 'Codex 纠偏' },
          },
          society: [],
          self: [{ ...d.self[0], evidence: [...d.self[0].evidence, ...c.self[0].evidence] }],
          advice: { H: d.advice.H, A: [...d.advice.A, ...c.advice.A], S: [], I: d.advice.I },
          question: '两家分工接下来怎么调整？',
        }),
        runtime: 'codex-app-server',
      };
    };

    app = await startServer({
      port: 0,
      dataDir: path.join(root, 'data'),
      writeBootstrap: false,
      agents: () => [{ id: 'dsh', available: true }, { id: 'codex', available: true }],
      scopeFactory: o => new HistoryScope({ ...o, root: o.source === 'dsh' ? dshRoot : codexRoot }),
      runners: { dsh: dshRunner, codex: codexRunner },
    });
    const call = (p, method = 'GET', b) => fetch('http://127.0.0.1:' + app.port + '/api/' + p, {
      method,
      headers: { 'x-melete-token': app.token, 'content-type': 'application/json' },
      ...(b ? { body: JSON.stringify(b) } : {}),
    });

    const jobRes = await (await call('jobs', 'POST', {
      sources: ['dsh', 'codex'],
      synthesizer: 'codex',
      highlightsAndMaxims: false,
      isolateSelfObservation: false,
      ...range,
    })).json();
    assert.equal(jobRes.mode, 'joint');

    let j;
    for (let n = 0; n < 100; n++) {
      j = await (await call('job?id=' + jobRes.id)).json();
      if (j.state !== 'running') break;
      await delay(20);
    }
    assert.equal(j.state, 'completed');
    assert.ok(seenScopes.some(x => x.runner === 'dsh' && x.allowHistoryTools === true && x.scopeSource === 'dsh'));
    assert.ok(seenScopes.some(x => x.runner === 'codex' && x.allowHistoryTools === true && x.scopeSource === 'codex'));
    assert.ok(seenScopes.some(x => x.runner === 'codex' && x.allowHistoryTools === false && x.scopeSource === null));
    assert.equal(seenSynthPrompts.length, 1);

    const rev = await (await call('review?id=' + j.reviewId)).json();
    assert.equal(rev.meta.mode, 'joint');
    assert.deepEqual(rev.meta.sources, ['dsh', 'codex']);
    assert.deepEqual(rev.mirrors[0].sources, ['dsh', 'codex']);
    assert.deepEqual(rev.ai_side.mirrors[0].sources, ['dsh']);
    assert.deepEqual(rev.ai_side.mirrors[1].sources, ['codex']);

    // Context routes strictly to the matching source scope
    const dshEv = rev.mirrors[0].evidence.find(e => e.source === 'dsh');
    const codexEv = rev.mirrors[0].evidence.find(e => e.source === 'codex');
    assert.ok(dshEv && codexEv);
    const ctxDsh = await (await call('context', 'POST', { id: j.reviewId, source: 'dsh', sessionId: dshEv.sessionId, seq: dshEv.seq })).json();
    assert(ctxDsh.items[0].text.includes('DSH_MARKER_'));
    const ctxCodex = await (await call('context', 'POST', { id: j.reviewId, source: 'codex', sessionId: codexEv.sessionId, seq: codexEv.seq })).json();
    assert(ctxCodex.items[0].text.includes('CODEX_MARKER_'));
    // Cross-source session lookup rejected
    assert.equal((await call('context', 'POST', { id: j.reviewId, source: 'codex', sessionId: dshEv.sessionId, seq: dshEv.seq })).status, 403);
  } finally {
    if (app) await app.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('joint partial failure pauses and allows keeping succeeded source or aborting', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'melete-partial-'));
  let app;
  try {
    const dshRoot = path.join(root, 'dsh-hist');
    const codexRoot = path.join(root, 'codex-hist');
    const range = await fixtures(dshRoot, 'dsh');
    await fs.mkdir(codexRoot, { recursive: true }); // empty codex history -> no-history

    app = await startServer({
      port: 0,
      dataDir: path.join(root, 'data'),
      writeBootstrap: false,
      agents: () => [{ id: 'dsh', available: true }, { id: 'codex', available: true }],
      scopeFactory: o => new HistoryScope({ ...o, root: o.source === 'dsh' ? dshRoot : codexRoot }),
      runners: {
        dsh: async ({ scope }) => ({ text: JSON.stringify(rawResult(scope)), runtime: 'test' }),
        codex: async ({ scope }) => ({ text: JSON.stringify(rawResult(scope)), runtime: 'test' }),
      },
    });
    const call = (p, method = 'GET', b) => fetch('http://127.0.0.1:' + app.port + '/api/' + p, {
      method,
      headers: { 'x-melete-token': app.token, 'content-type': 'application/json' },
      ...(b ? { body: JSON.stringify(b) } : {}),
    });

    const j1 = await (await call('jobs', 'POST', { sources: ['dsh', 'codex'], highlightsAndMaxims: false, ...range })).json();
    let polled;
    for (let n = 0; n < 100; n++) {
      polled = await (await call('job?id=' + j1.id)).json();
      if (polled.state !== 'running') break;
      await delay(20);
    }
    assert.equal(polled.state, 'partial_failed');
    assert.deepEqual(polled.succeededSources, ['dsh']);
    assert.equal(polled.failedSources[0].source, 'codex');

    const resolved = await (await call('job/resolve', 'POST', { id: j1.id, action: 'continue_single' })).json();
    assert.equal(resolved.state, 'completed');
    const rev = await (await call('review?id=' + resolved.reviewId)).json();
    assert.equal(rev.meta.mode, 'single');
    assert.deepEqual(rev.meta.sources, ['dsh']);
    assert.ok(rev.limitations.some(l => l.includes('Codex')));
  } finally {
    if (app) await app.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('cancel, clear, and timeout behave safely', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'melete-cancel-'));
  let app;
  try {
    const range = await fixtures(path.join(root, 'history'));
    let finished, runs = 0;
    const finish = new Promise(r => (finished = r));
    app = await startServer({
      port: 0,
      dataDir: path.join(root, 'data'),
      writeBootstrap: false,
      jobTimeoutMs: 80,
      agents: () => [{ id: 'dsh', available: true }],
      scopeFactory: o => new HistoryScope({ ...o, root: path.join(root, 'history') }),
      runners: { dsh: async ({ scope }) => { runs++; const raw = rawResult(scope); if (runs === 1) { await finish; } else { await new Promise(() => {}); } return { text: JSON.stringify(raw), runtime: 'test' }; } },
    });
    const call = async (p, b) => (await fetch('http://127.0.0.1:' + app.port + '/api/' + p, {
      method: b ? 'POST' : 'GET',
      headers: { 'x-melete-token': app.token, 'content-type': 'application/json' },
      ...(b ? { body: JSON.stringify(b) } : {}),
    })).json();

    const j = await call('jobs', { sources: ['dsh'], ...range });
    await delay(25);
    await call('cancel', { id: j.id });
    await call('data/clear', { confirm: 'DELETE_MELETE_NOVADESK' });
    finished();
    await delay(60);
    assert.equal((await call('state')).reviews.length, 0);
    assert.equal((await call('job?id=' + j.id)).state, 'cancelled');

    const j2 = await call('jobs', { sources: ['dsh'], ...range });
    await delay(140);
    const timed = await call('job?id=' + j2.id);
    assert.equal(timed.state, 'failed');
    assert.equal(timed.error, 'agent-timeout');
    assert.equal((await call('state')).job, null);
  } finally {
    if (app) await app.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('shared panel preserves the selected range and source through an offline summary provider', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'melete-bridge-'));
  let app;
  try {
    const history = path.join(root, 'history');
    const range = await fixtures(history, 'dsh', new Date(2026, 11, 31, 12).getTime());
    const recent = path.join(root, 'recent');
    await fixtures(recent, 'dsh', new Date(2027, 0, 2, 12).getTime());
    await fs.cp(path.join(recent, 'project'), path.join(history, 'recent'), { recursive: true });
    const provider = 'fixture-provider';
    const calls = [];
    let gatewayCalls = 0;
    app = await startServer({
      port: 0, dataDir: path.join(root, 'data'), writeBootstrap: false,
      currentTime: () => new Date(2027, 0, 15, 12).getTime(),
      agents: () => [{ id: 'dsh', available: true, applied: true }, { id: 'codex', available: false, applied: true }],
      providers: () => ({ providers: [{ id: provider, name: 'Fixture' }], gateway: '127.0.0.1:12345' }),
      scopeFactory: options => { calls.push(options); return new HistoryScope({ ...options, root: history }); },
      runners: { dsh: async ({ scope }) => ({ text: JSON.stringify(rawResult(scope)), runtime: 'fixture' }) },
      gatewayRunner: async ({ provider: selected, prompt }) => {
        gatewayCalls++;
        assert.equal(selected, provider);
        assert.match(prompt, /MELETE_POLISH/);
        assert.doesNotMatch(prompt, /sessionId|readSessionIds|evidence"/);
        throw new Error('novadesk-gateway-unavailable');
      },
    });
    const base = 'http://127.0.0.1:' + app.port;
    const bridge = await fs.readFile(new URL('../ui/shared-bridge.js', import.meta.url), 'utf8');
    const window = { fetch: (url, init) => fetch(base + url, init) };
    runInNewContext(bridge, {
      window, Response, URL, URLSearchParams,
      location: { hash: '#token=' + app.token + '&lang=fr', href: base + '/app' },
      document: { body: { removeAttribute() {} } },
    });
    const request = async (route, payload) => {
      const res = await window.fetch('/melete/' + route, payload === undefined ? {} : {
        method: 'POST', body: JSON.stringify(payload),
      });
      assert.ok(res.ok, await res.clone().text());
      return res.json();
    };
    assert.deepEqual((await request('state')).selectedAgents, ['dsh']);
    assert.match((await request('state')).lensVersion, /^\d+\.\d+\.\d+$/);
    await request('settings', { agents: ['dsh', 'codex'], provider });
    assert.deepEqual((await request('state')).selectedAgents, ['dsh', 'codex']);
    await request('review', { range: { kind: 'year', year: new Date(range.since).getFullYear(), includeRecentYtd: true }, lang: 'fr', highlightsAndMaxims: false });
    let job;
    for (let i = 0; i < 100; i++) {
      job = await request('job');
      if (job.state === 'partial_failed') break;
      await delay(10);
    }
    assert.equal(job.state, 'partial_failed');
    assert.equal(new Date(calls[0].since).getMonth(), 0);
    assert.equal(new Date(calls[0].since).getDate(), 1);
    assert.deepEqual(job.failedSources.map(item => item.source), ['codex']);
    assert.deepEqual(job.progress, { done: 2, total: 2 });
    assert.equal(job.stats.withUserInput, 2);
    assert.ok(job.stats.userMessages > 0);
    assert.ok(job.stats.rhythmDetail.monthly_intensity[11] > 0);
    const finished = await request('job/resolve', { action: 'continue_single' });
    assert.equal(finished.state, 'done');
    const review = await request('review?id=' + finished.reviewId);
    assert.deepEqual(review.meta.requestedSources, ['dsh', 'codex']);
    assert.deepEqual(review.meta.sources, ['dsh']);
    assert.equal(review.meta.summaryProviderUnavailable, true);
    assert.equal(review.meta.stats.shareStats.withUserInput, 2);
    assert.equal(review.recentUpdate.year, 2027);
    assert.equal(review.recentUpdate.stats.withUserInput, 2);
    assert.equal(gatewayCalls, 1);
    const evidence = review.mirrors[0].evidence[0];
    const context = await request('context?id=' + finished.reviewId + '&where=' + encodeURIComponent(evidence.where));
    assert.ok(context.items.some(item => item.seq === evidence.seq));
  } finally {
    await app?.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('app html loads CSP-safe theme-init before scripts, persists token across restarts, and includes CORS on 403', async () => {
  const html = await fs.readFile(new URL('../ui/index.html', import.meta.url), 'utf8');
  const scriptIdx = html.indexOf('<script src="/ui/react-runtime.js">');
  assert.ok(scriptIdx > 0);
  const headPart = html.slice(0, scriptIdx);
  assert.match(headPart, /<script src="\/ui\/theme-init\.js"><\/script>/);
  assert.match(headPart, /--dsw-alias-bg-base:\s*#141518/);
  assert.match(headPart, /--dsw-alias-surface-panel:\s*#1d1f24/);
  assert.match(headPart, /--dsw-alias-danger:\s*#ffb4ab/);
  assert.match(headPart, /color-scheme:\s*dark/);

  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'melete-token-persist-'));
  let app1, app2;
  try {
    const start = () => startServer({ port: 0, dataDir: root, writeBootstrap: false, agents: () => [], providers: () => ({ providers: [], gateway: null }) });
    [app1, app2] = await Promise.all([start(), start()]);
    const token1 = app1.token;
    assert.equal(app2.token, token1);
    assert.equal((await fs.stat(path.join(root, '.auth-token'))).mode & 0o777, 0o600);
    await app2.close();
    app2 = null;
    const themeScript = await fetch(`http://127.0.0.1:${app1.port}/ui/theme-init.js`);
    assert.equal(themeScript.status, 200);
    assert.match(await themeScript.text(), /__meleteApplyNovaDeskTheme/);
    const unauth = await fetch(`http://127.0.0.1:${app1.port}/api/state`, {
      headers: { Origin: 'null', 'x-melete-token': '0'.repeat(64) },
    });
    assert.equal(unauth.status, 403);
    assert.equal(unauth.headers.get('access-control-allow-origin'), 'null');
    const saved = await fetch(`http://127.0.0.1:${app1.port}/api/settings`, {
      method: 'POST',
      headers: { Origin: 'null', 'x-melete-token': token1, 'content-type': 'application/json' },
      body: JSON.stringify({ style: 'maya', occasionalSwitch: false, defaultDays: 0 }),
    });
    assert.equal(saved.status, 200);
    const savedJson = await saved.json();
    assert.equal(savedJson.style, 'maya');
    assert.equal(savedJson.occasionalSwitch, false);
    await app1.close();
    app1 = null;

    app2 = await start();
    assert.equal(app2.token, token1);
    const afterRestart = await fetch(`http://127.0.0.1:${app2.port}/api/state`, {
      headers: { Origin: 'null', 'x-melete-token': token1 },
    });
    assert.equal(afterRestart.status, 200);
    const { settings } = await afterRestart.json();
    assert.equal(settings.style, 'maya');
    assert.equal(settings.occasionalSwitch, false);
    assert.equal(settings.defaultDays, 0);
  } finally {
    await app1?.close();
    await app2?.close();
    await fs.rm(root, { recursive: true, force: true });
  }

  const bridge = await fs.readFile(new URL('../ui/shared-bridge.js', import.meta.url), 'utf8');
  const attrs = new Map();
  const rootAttrs = new Map();
  const rendered = [];
  const React = {
    createElement(type, props, ...children) {
      const element = { type, props: { ...props, children: children.length === 1 ? children[0] : children } };
      rendered.push(element);
      return element;
    },
    cloneElement: (element, props, children) => ({ ...element, props: { ...element.props, ...props, children } }),
  };
  const window = {
    fetch: async () => new Response('{}'),
    MeleteReactRuntime: { React, createRoot: () => ({ render: () => {} }) },
  };
  runInNewContext(bridge, {
    window, Response, URL, URLSearchParams,
    location: { hash: '#token=test-tok&theme=dark&lang=zh', href: 'http://127.0.0.1/app' },
    document: {
      documentElement: { setAttribute: (k, v) => rootAttrs.set(k, v), removeAttribute: k => rootAttrs.delete(k) },
      body: { setAttribute: (k, v) => attrs.set(k, v), removeAttribute: k => attrs.delete(k) },
      getElementById: () => ({}),
    },
  });
  assert.equal(attrs.get('data-ds-dark-theme'), 'true');
  assert.equal(rootAttrs.get('data-ds-dark-theme'), 'true');
  window.__ModuleLoader__.load({
    factory: req => {
      const h = req().createElement;
      const text = '替换邮箱、电话和密钥后，由 DSH 当前模型（Codex）处理。';
      h('div', { className: 'mel-note' }, h('svg'), h('span', null, text));
      h('p', { className: 'mel-err' }, '这次没有保存上。完全退出 DSH（⌘Q）再打开，新风格就能用了。');
      h('p', { className: 'mel-err' }, 'Não foi salvo. Feche o DSH por completo (⌘Q), abra de novo e tente outra vez.');
      h('span', null, text);
      return { apply: () => {} };
    },
  });
  assert.equal(rendered[2].props.children[1].props.children, '替换邮箱、电话和密钥后，由 NovaDesk 当前模型（Codex）处理。');
  assert.equal(rendered[3].props.children, '这次没有保存上，请点右上角刷新按钮重试。');
  assert.match(rendered[4].props.children, /Atualize a aba do Melete/);
  assert.equal(rendered[5].props.children, '替换邮箱、电话和密钥后，由 DSH 当前模型（Codex）处理。');
});

test('plugin entrypoint falls back to an ephemeral port when preferred port is occupied', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'melete-fallback-'));
  const blocker = await new Promise((resolve, reject) => {
    const srv = http.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
  const occupiedPort = blocker.address().port;
  const previousDataDir = process.env.MELETE_DATA_DIR;
  let plugin;
  try {
    process.env.MELETE_DATA_DIR = path.join(root, 'data');
    await fs.mkdir(path.join(root, 'page'));
    for (const entry of ['index.mjs', 'lib']) {
      await fs.cp(new URL(`../${entry}`, import.meta.url), path.join(root, entry), { recursive: true });
    }
    ({ default: plugin } = await import(path.join(root, 'index.mjs')));
    const t0 = Date.now();
    await plugin.server({}, { port: occupiedPort });
    assert.ok(Date.now() - t0 < 3000, 'fallback should not wait on EADDRINUSE');
    const nextSession = await fs.readFile(path.join(root, 'page/session.js'), 'utf8');
    const m = /"port":(\d+)/.exec(nextSession);
    assert.ok(m && Number(m[1]) > 0 && Number(m[1]) !== occupiedPort);
  } finally {
    await plugin?.close?.();
    await new Promise(resolve => blocker.close(resolve));
    if (previousDataDir === undefined) delete process.env.MELETE_DATA_DIR;
    else process.env.MELETE_DATA_DIR = previousDataDir;
    await fs.rm(root, { recursive: true, force: true });
  }
});
