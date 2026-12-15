import { createPluginUpdates } from './plugin-updates.mjs';
import { isStaticHtml } from './static-html.mjs';
import http from 'node:http';
import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { HistoryScope } from './history.mjs';
import { DATA, initData, atomic, atomicText, listReviews, getReview, saveReview, deleteReview, settings, exportHtml, defaultAnnualYear } from './store.mjs';
import { probeAgents, probeProviders, runDsh, runCodex, runViaNovaDeskGateway } from './runtime.mjs';
import {
  buildSourcePrompt,
  parseSourceReview,
  finalizeSingleReview,
  buildSynthesisPrompt,
  parseJointReview,
  buildPolishPrompt,
  applyPolish,
  toMarkdown,
  loadLensVersion,
  DIMENSION_LABELS,
  DIRECTION_METHODS,
} from './review.mjs';

export function resolveJobRange(b, now = Date.now()) {
  const ref = new Date(now);
  const curYear = ref.getFullYear();
  const isJanFeb = ref.getMonth() < 2;
  if (b?.rangeKind === 'year') {
    const year = Number(b.year || defaultAnnualYear(ref));
    if (!Number.isInteger(year) || year < 2020 || year > curYear) return null;
    const since = new Date(`${year}-01-01T00:00:00`).getTime();
    const until = Math.min(new Date(`${year}-12-31T23:59:59.999`).getTime(), now);
    const includeRecent = Boolean(b.includeRecentYtd && isJanFeb && year === curYear - 1);
    const label = year === curYear
      ? `${year} 年度（截至今天）`
      : includeRecent
      ? `${year} 年度（附 ${curYear} 近况）`
      : `${year} 年度`;
    const recentRange = includeRecent ? {
      kind: 'recent_ytd',
      year: curYear,
      since: new Date(`${curYear}-01-01T00:00:00`).getTime(),
      until: now,
      label: `${curYear} 年以来近况`,
    } : null;
    return { since, until, rangeKind: 'year', year, rangeLabel: label, recentRange };
  }
  if (b?.rangeKind === 'all') {
    return { since: 0, until: now, rangeKind: 'all', year: null, rangeLabel: '全部记录', recentRange: null };
  }
  if (b?.rangeKind === 'days') {
    const n = Number(b.days);
    if (![7, 30, 90, 365].includes(n)) return null;
    return { since: now - n * 86400_000, until: now, rangeKind: 'days', year: null, rangeLabel: n === 365 ? '近 1 年' : `最近 ${n} 天`, recentRange: null };
  }
  if (b?.rangeKind === 'custom' && (!Number.isFinite(b.since) || !Number.isFinite(b.until))) return null;
  const until = Math.min(Number(b?.until) || now, now);
  const since = Number(b?.since) || 0;
  if (!Number.isFinite(since) || since < 0 || since > until) return null;
  return {
    since,
    until,
    rangeKind: b?.rangeKind === 'custom' ? 'custom' : (since === 0 ? 'all' : 'custom'),
    year: null,
    rangeLabel: typeof b?.rangeLabel === 'string' ? b.rangeLabel.slice(0, 60) : '',
    recentRange: null,
  };
}

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const updates = createPluginUpdates(ROOT, 'npm');
const same = (a, b) => typeof a === 'string' && Buffer.byteLength(a) === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const errorCodes = new Set([
  'agent-not-installed',
  'agent-authentication',
  'agent-model-unavailable',
  'agent-run-failed',
  'agent-timeout',
  'agent-process-closed',
  'cancelled',
  'invalid-agent-output',
  'no-verified-evidence',
  'empty-agent-output',
  'no-history',
]);

const SAFE_DIAG_CODES = new Set([
  ...errorCodes, 'NETWORK_ERROR', 'UPSTREAM_UNAVAILABLE', 'RATE_LIMIT_EXCEEDED', 'EACCES', 'ENOSPC',
]);
const SAFE_DIAG_STAGE = /^(?:connecting|stage1|synthesizing|organizing|saving|source(?::dsh|:codex)?)$/;

function formatFailureDetail(err, { stage = '' } = {}) {
  const rawStage = typeof err?.stage === 'string' && err.stage.trim() ? err.stage.trim() : String(stage || '').trim();
  const resolvedStage = SAFE_DIAG_STAGE.test(rawStage) ? rawStage : '';
  const rawStatus = err?.httpStatus ?? err?.status ?? err?.failure?.status;
  const httpStatus = Number.isInteger(rawStatus) && rawStatus >= 100 && rawStatus <= 599 ? rawStatus : null;
  const candidates = [err?.diagCode, err?.failure?.code, err?.code];
  const code = candidates.find(value => SAFE_DIAG_CODES.has(value)) || '';
  const parts = [];
  if (resolvedStage) parts.push(`stage: ${resolvedStage}`);
  if (httpStatus) parts.push(`HTTP ${httpStatus}`);
  if (code) parts.push(code);
  return parts.join(' · ');
}

function abortable(promise, signal) {
  return new Promise((resolve, reject) => {
    const abort = () => reject(new Error('cancelled'));
    if (signal.aborted) { promise.catch(() => {}); return abort(); }
    signal.addEventListener('abort', abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

async function loadAuthToken(dataDir) {
  const file = path.join(dataDir, '.auth-token');
  let handle;
  try {
    handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const token = crypto.randomBytes(32).toString('hex');
    try {
      // Publish a complete token once even when two hosts start together.
      await atomicText(file, token + '\n', { replace: false });
      return token;
    } catch (createError) {
      if (createError.code !== 'EEXIST') throw createError;
      handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    }
  }
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > 65) throw new Error('Invalid Melete auth token file');
    if ((info.mode & 0o777) !== 0o600) await handle.chmod(0o600);
    const token = (await handle.readFile('utf8')).trim();
    if (!/^[a-f0-9]{64}$/.test(token)) throw new Error('Invalid Melete auth token file');
    return token;
  } finally {
    await handle.close();
  }
}

export async function startServer({
  port = 3497,
  dataDir = DATA,
  writeBootstrap = true,
  runners = { dsh: runDsh, codex: runCodex },
  scopeFactory = o => new HistoryScope(o),
  agents = probeAgents,
  providers = probeProviders,
  gatewayRunner = runViaNovaDeskGateway,
  jobTimeoutMs = 8 * 60 * 1000,
  currentTime = Date.now,
  saveReviewFn = saveReview,
} = {}) {
  await initData(dataDir);
  const gate = crypto.randomBytes(32).toString('hex');
  // Persist the local auth token in dataDir (0600) so an open NovaDesk tab stays
  // connected even when NovaDesk's plugin host restarts the background bun process.
  const token = await loadAuthToken(dataDir);
  const jobs = new Map();
  let active = null, generation = 0;

  const reply = (res, status, value) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.end(JSON.stringify(value));
  };
  const body = async (req, max = 32768) => {
    let b = '';
    for await (const chunk of req) {
      b += chunk;
      if (b.length > max) throw new Error('body-too-large');
    }
    return b ? JSON.parse(b) : {};
  };
  const publicJob = j => ({
    id: j.id,
    source: j.sources[0],
    sources: j.sources,
    mode: j.mode,
    synthesizer: j.synthesizer,
    highlightsAndMaxims: j.highlightsAndMaxims,
    isolateSelfObservation: j.isolateSelfObservation,
    state: j.state,
    stage: j.stage,
    sourcesStatus: j.sourcesStatus,
    succeededSources: j.succeededSources || [],
    failedSources: j.failedSources || [],
    createdAt: j.createdAt,
    updatedAt: j.updatedAt,
    reviewId: j.reviewId || null,
    error: j.error || null,
    detail: j.detail || '',
    readSessions: j.readSessions || 0,
    stats: j.stats || null,
    reading: readingOf(j),
    progress: {
      done: Object.values(j.sourcesStatus).filter(source => source.state !== 'running').length,
      total: j.sources.length,
    },
  });

  // Read progress only reflects work already done locally; no model calls or estimates.
  function readingOf(j) {
    if (j.state !== 'running' || !['connecting', 'discovering', 'reviewing', 'stage1'].includes(j.stage)) return null;
    if (j.sources.some(src => j.sourcesStatus?.[src]?.stage === 'discovering')) {
      let done = 0;
      let total = 0;
      let seen = false;
      for (const src of j.sources) {
        const scan = j.scanProgress?.[src];
        if (!scan) continue;
        seen = true;
        done += scan.done || 0;
        total += scan.total || 0;
      }
      return seen && total > 0 ? { phase: 'scanning', done, total } : null;
    }
    if (!j.sources.some(src => ['connecting', 'reviewing'].includes(j.sourcesStatus?.[src]?.stage))) return null;
    const sources = j.sources.map(src => ({
      source: src,
      done: j.sourcesStatus?.[src]?.readSessions || 0,
      total: j.scopes?.[src]?.sessions?.length || 0,
    }));
    const total = sources.reduce((sum, item) => sum + item.total, 0);
    return total > 0 ? { phase: 'reading', done: j.readSessions || 0, total, sources } : null;
  }
  const persist = j => {
    const snapshot = publicJob(j);
    j.persistQueue = (j.persistQueue || Promise.resolve()).catch(() => {}).then(() => atomic(path.join(dataDir, 'jobs', j.id + '.json'), snapshot));
    return j.persistQueue;
  };
  const stage = (j, s) => { j.stage = s; j.updatedAt = Date.now(); persist(j).catch(() => {}); };
  const updateReadCount = j => {
    j.readSessions = Object.values(j.scopes || {}).reduce((n, s) => n + s.accessed.size, 0);
  };

  async function maybePolish(review, j, request) {
    if (!request.provider && !j.highlightsAndMaxims) return review;
    const hasPublic = (review.mirrors?.length || 0) + (review.ai_side?.mirrors?.length || 0) + (review.society?.length || 0) > 0;
    if (!hasPublic) return review;
    stage(j, 'polishing');
    const polishWorkdir = path.join(dataDir, 'private', j.id, '_polish');
    await fs.mkdir(polishWorkdir, { recursive: true, mode: 0o700 });
    const { prompt, quotes, inputCards } = buildPolishPrompt({ review, language: request.language, enabled: j.highlightsAndMaxims });
    try {
      const runner = runners[j.synthesizer] || runners[review.meta.synthesizer];
      const signal = j.controller.signal;
      const finished = request.provider
        ? gatewayRunner({ provider: request.provider, prompt, signal })
        : runner({ scope: null, workdir: polishWorkdir, prompt, signal, allowHistoryTools: false });
      const res = await abortable(finished, signal);
      return applyPolish(review, res.text, { enabled: j.highlightsAndMaxims, language: request.language, quotes, inputCards });
    } catch (e) {
      if (j.controller.signal.aborted) throw e;
      if (request.provider) review.meta.summaryProviderUnavailable = true;
      return review;
    }
  }

  async function finishAndSave(j, review) {
    if (j.controller.signal.aborted || generation !== j.jobGeneration) throw new Error('cancelled');
    review.meta.requestedSources = j.sources;
    review.meta.failedSources = j.failedSources;
    if (j.recentRange) {
      const { year, since, until } = j.recentRange;
      const stats = { withUserInput: 0, userMessages: 0 };
      let available = 0;
      for (const source of j.succeededSources) {
        const scope = scopeFactory({ source, since, until });
        if (typeof scope.stats !== 'function') continue;
        await scope.prepare?.(j.controller.signal);
        const totals = scope.stats()?.shareStats;
        if (!totals) continue;
        available++;
        stats.withUserInput += totals.withUserInput || 0;
        stats.userMessages += totals.userMessages || 0;
      }
      if (j.controller.signal.aborted || generation !== j.jobGeneration) throw new Error('cancelled');
      const localDay = ms => new Date(ms).toLocaleDateString('sv-SE');
      const isZh = (review.meta.lang || 'zh').startsWith('zh');
      review.recentUpdate = {
        year,
        isolated: true,
        range: `${localDay(since)} ~ ${localDay(until)}`,
        stats: available ? stats : null,
        summary: available < j.succeededSources.length
          ? (isZh ? '部分来源的近况统计不可用。' : 'Recent statistics were unavailable for some sources.')
          : '',
      };
    }
    stage(j, 'saving');
    if (j.controller.signal.aborted || generation !== j.jobGeneration) throw new Error('cancelled');
    try {
      await saveReviewFn(review, toMarkdown(review), dataDir);
    } finally {
      if (j.controller.signal.aborted || generation !== j.jobGeneration) {
        await deleteReview(review.meta.id, dataDir).catch(() => {});
      }
    }
    if (j.controller.signal.aborted || generation !== j.jobGeneration) throw new Error('cancelled');
    j.reviewId = review.meta.id;
    j.state = 'completed';
    stage(j, 'completed');
  }

  async function runSingleSource(j, src, request) {
    const sState = j.sourcesStatus[src];
    if (!j.availableSources.has(src)) throw new Error('agent-not-installed');
    sState.stage = 'discovering';
    j.updatedAt = Date.now();
    const scope = scopeFactory({
      source: src,
      since: request.since,
      until: request.until,
      maxSessions: 24,
      onAccess: e => {
        if (e.kind === 'scan') {
          j.scanProgress ??= {};
          j.scanProgress[src] = { done: e.done || 0, total: e.total || 0 };
        }
        if (e.kind === 'read') {
          sState.stage = 'reviewing';
          sState.readSessions = scope.accessed.size;
          updateReadCount(j);
          persist(j).catch(() => {});
        }
      },
    });
    j.scopes[src] = scope;
    await scope.prepare?.(j.controller.signal);
    const manifest = scope.list();
    if (!manifest.included) throw new Error('no-history');
    const totals = scope.stats?.();
    if (totals?.shareStats) {
      const stats = j.stats ??= {
        withUserInput: 0,
        userMessages: 0,
        rhythmDetail: { monthly_intensity: Array(12).fill(0) },
      };
      stats.withUserInput += totals.shareStats.withUserInput || 0;
      stats.userMessages += totals.shareStats.userMessages || 0;
      totals.rhythmDetail?.monthly_intensity?.forEach((count, month) => {
        stats.rhythmDetail.monthly_intensity[month] += count;
      });
    }
    const workdir = path.join(dataDir, 'private', j.id, src);
    await fs.mkdir(workdir, { recursive: true, mode: 0o700 });
    sState.stage = 'connecting';
    const prompt = buildSourcePrompt({
      source: src,
      range: scope.range,
      intention: request.intention,
      language: request.language,
      forJoint: j.mode === 'joint',
    });
    const result = await abortable(runners[src]({
      scope,
      workdir,
      prompt,
      signal: j.controller.signal,
      allowHistoryTools: true,
      onEvent: e => {
        if (e.type === 'tool' || e.type === 'history-read') {
          sState.stage = 'reviewing';
          sState.readSessions = scope.accessed.size;
          updateReadCount(j);
        }
      },
    }), j.controller.signal);
    if (j.controller.signal.aborted || generation !== j.jobGeneration) throw new Error('cancelled');
    sState.stage = 'verified';
    sState.readSessions = scope.accessed.size;
    updateReadCount(j);
    const parsed = parseSourceReview(result.text, scope, {
      intention: request.intention,
      language: request.language,
      runtime: result.runtime,
      runtimeSession: result.sessionId,
      model: result.model || null,
    });
    sState.stage = 'done';
    sState.state = 'completed';
    return parsed;
  }

  async function execute(j, request) {
    j.jobGeneration = generation;
    let timedOut = false;
    const timer = setTimeout(() => {
      if (j.controller.signal.aborted) return;
      timedOut = true;
      j.controller.abort();
    }, jobTimeoutMs);
    timer.unref();
    j.scopes = {};
    try {
      stage(j, 'stage1');
      const settled = await Promise.allSettled(j.sources.map(async src => {
        try {
          const out = await runSingleSource(j, src, request);
          return { src, out };
        } catch (err) {
          const code = timedOut ? 'agent-timeout' : errorCodes.has(err.message) ? err.message : 'agent-run-failed';
          j.sourcesStatus[src].state = 'failed';
          j.sourcesStatus[src].stage = 'failed';
          j.sourcesStatus[src].error = code;
          const wrapped = Object.assign(new Error(code), { src, stage: ['dsh', 'codex'].includes(src) ? `source:${src}` : 'source' });
          if (Number.isInteger(err?.httpStatus ?? err?.status)) wrapped.httpStatus = err.httpStatus ?? err.status;
          const diagCode = err?.diagCode || err?.code || code;
          if (typeof diagCode === 'string' && diagCode) wrapped.diagCode = diagCode;
          throw wrapped;
        }
      }));
      if (j.controller.signal.aborted || generation !== j.jobGeneration) throw new Error(timedOut ? 'agent-timeout' : 'cancelled');

      const succeeded = [];
      const failed = [];
      for (const [idx, res] of settled.entries()) {
        const src = j.sources[idx];
        if (res.status === 'fulfilled') succeeded.push(res.value);
        else failed.push({ source: src, error: res.reason?.message || 'agent-run-failed', reason: res.reason });
      }
      j.succeededSources = succeeded.map(x => x.src);
      j.failedSources = failed.map(({ source, error }) => ({ source, error }));

      if (!succeeded.length) {
        throw failed[0]?.reason || new Error(failed[0]?.error || 'agent-run-failed');
      }

      if (j.mode === 'joint' && failed.length > 0) {
        // Pause and let the user decide whether to keep the succeeded source or abort.
        clearTimeout(timer);
        j.pendingSucceeded = Object.fromEntries(succeeded.map(x => [x.src, x.out]));
        j.pendingRequest = request;
        j.state = 'partial_failed';
        stage(j, 'partial_failed');
        return;
      }

      if (j.mode === 'single') {
        const single = succeeded[0].out;
        stage(j, 'organizing');
        let review = finalizeSingleReview(single, {
          id: crypto.randomUUID(),
          createdAt: Date.now(),
          range: j.scopes[single.source].range,
          rangeKind: request.rangeKind,
          year: request.year,
          rangeLabel: request.rangeLabel,
          intention: request.intention,
          language: request.language,
          highlightsAndMaxims: j.highlightsAndMaxims,
          runtime: single.runtime,
          runtimeSession: single.runtimeSession,
          model: single.model,
        });
        review = await maybePolish(review, j, request);
        await finishAndSave(j, review);
        return;
      }

      // Joint Stage 2 synthesis (no history tools on synthesizer).
      stage(j, 'synthesizing');
      const stage1BySource = Object.fromEntries(succeeded.map(x => [x.src, x.out]));
      const synthWorkdir = path.join(dataDir, 'private', j.id, '_synthesis');
      await fs.mkdir(synthWorkdir, { recursive: true, mode: 0o700 });
      const synthPrompt = buildSynthesisPrompt({
        stage1BySource,
        synthesizer: j.synthesizer,
        intention: request.intention,
        language: request.language,
        isolateSelfObservation: j.isolateSelfObservation,
      });
      const synthRes = await abortable(runners[j.synthesizer]({
        scope: null,
        workdir: synthWorkdir,
        prompt: synthPrompt,
        signal: j.controller.signal,
        allowHistoryTools: false,
      }), j.controller.signal);
      if (j.controller.signal.aborted || generation !== j.jobGeneration) throw new Error('cancelled');
      stage(j, 'organizing');
      let review = parseJointReview(synthRes.text, stage1BySource, {
        id: crypto.randomUUID(),
        createdAt: Date.now(),
        range: { since: request.since, until: request.until },
        rangeKind: request.rangeKind,
        year: request.year,
        rangeLabel: request.rangeLabel,
        intention: request.intention,
        language: request.language,
        synthesizer: j.synthesizer,
        isolateSelfObservation: j.isolateSelfObservation,
        highlightsAndMaxims: j.highlightsAndMaxims,
        runtime: synthRes.runtime,
        runtimeSession: synthRes.sessionId,
        model: synthRes.model || null,
      });
      review = await maybePolish(review, j, request);
      await finishAndSave(j, review);
    } catch (e) {
      if (j.state === 'cancelled' || (!timedOut && j.controller.signal.aborted)) {
        j.state = 'cancelled';
        j.error = '';
        j.detail = '';
        j.reviewId = null;
        stage(j, 'cancelled');
      } else {
        const prevStage = j.stage;
        j.state = 'failed';
        j.error = timedOut ? 'agent-timeout' : errorCodes.has(e.message) ? e.message : 'agent-run-failed';
        j.detail = j.error === 'no-history' ? '' : formatFailureDetail(e, { stage: e?.stage || prevStage });
        stage(j, 'failed');
      }
    } finally {
      clearTimeout(timer);
      if (j.state !== 'partial_failed' && active === j) active = null;
      await persist(j);
    }
  }

  const server = http.createServer(async (req, res) => {
    try {
      const actualPort = server.address()?.port;
      const host = req.headers.host;
      if (![`127.0.0.1:${actualPort}`, `localhost:${actualPort}`].includes(host)) return reply(res, 421, { error: 'invalid-host' });
      const origin = req.headers.origin;
      const own = [`http://127.0.0.1:${actualPort}`, `http://localhost:${actualPort}`];
      if (origin && origin !== 'null' && !own.includes(origin)) return reply(res, 403, { error: 'invalid-origin' });
      const url = new URL(req.url, 'http://127.0.0.1');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('X-Content-Type-Options', 'nosniff');

      if (req.method === 'OPTIONS') {
        if (!url.pathname.startsWith('/api/')) return reply(res, 403, { error: 'forbidden' });
        res.writeHead(204, {
          'Access-Control-Allow-Origin': origin || 'null',
          'Access-Control-Allow-Methods': 'GET,POST,DELETE',
          'Access-Control-Allow-Headers': 'content-type,x-melete-token',
          'Access-Control-Max-Age': '600',
          'Vary': 'Origin',
        });
        return res.end();
      }

      if (url.pathname === '/open' && req.method === 'GET') {
        if (origin || !same(url.searchParams.get('key'), gate)) return reply(res, 403, { error: 'forbidden' });
        const theme = ['light', 'dark'].includes(url.searchParams.get('theme')) ? url.searchParams.get('theme') : 'auto';
        const lang = ['en', 'ja', 'ko', 'es', 'fr', 'de', 'ru', 'pt'].find(code => code === url.searchParams.get('lang')) || 'zh';
        res.writeHead(302, { Location: `/app#token=${token}&theme=${theme}&lang=${lang}`, 'Cache-Control': 'no-store' });
        return res.end();
      }

      if (req.method === 'GET' && url.pathname.startsWith('/melete/asset/')) {
        const file = path.basename(url.pathname);
        if (!/^xinjiang-0[1-4]-[a-z-]+\.jpg$/.test(file)) return reply(res, 404, { error: 'not-found' });
        res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=3600' });
        return res.end(await fs.readFile(path.join(ROOT, 'assets', file)));
      }

      if (req.method === 'GET' && ['/app', '/ui/app.js', '/ui/style.css', '/ui/icon.svg', '/ui/theme-init.js', '/ui/shared-bridge.js', '/ui/react-runtime.js', '/ui/client.js'].includes(url.pathname)) {
        const name = url.pathname === '/app' ? 'index.html' : path.basename(url.pathname);
        const files = {
          'index.html': ['ui', 'text/html; charset=utf-8'],
          'app.js': ['ui', 'text/javascript; charset=utf-8'],
          'theme-init.js': ['ui', 'text/javascript; charset=utf-8'],
          'shared-bridge.js': ['ui', 'text/javascript; charset=utf-8'],
          'style.css': ['ui', 'text/css; charset=utf-8'],
          'icon.svg': ['ui', 'image/svg+xml'],
          'react-runtime.js': ['dist', 'text/javascript; charset=utf-8'],
          'client.js': ['dist', 'text/javascript; charset=utf-8'],
        };
        const [dir, ctype] = files[name];
        res.writeHead(200, {
          'Content-Type': ctype,
          'Cache-Control': 'no-store',
          'Content-Security-Policy': `default-src 'none'; script-src http://127.0.0.1:${actualPort} http://localhost:${actualPort}; style-src 'unsafe-inline' http://127.0.0.1:${actualPort} http://localhost:${actualPort}; img-src data: blob: http://127.0.0.1:${actualPort} http://localhost:${actualPort}; connect-src http://127.0.0.1:${actualPort} http://localhost:${actualPort}; sandbox allow-scripts allow-modals; frame-ancestors 'self' http://127.0.0.1:* http://localhost:* http://wails.localhost:* wails://localhost wails:; base-uri 'none'; form-action 'none'`,
        });
        return res.end(await fs.readFile(path.join(ROOT, dir, name)));
      }

      if (url.pathname.startsWith('/api/')) {
        res.setHeader('Vary', 'Origin');
        if (origin) res.setHeader('Access-Control-Allow-Origin', origin);
      }
      if (!url.pathname.startsWith('/api/') || !same(req.headers['x-melete-token'], token)) {
        return reply(res, 403, { error: 'unauthorized' });
      }

      if (url.pathname === '/api/state' && req.method === 'GET') {
        const prov = providers();
        const lensVersion = loadLensVersion();
        const pkgRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
        const changelogs = {};
        try {
          changelogs.en = (await fs.readFile(path.join(pkgRoot, 'CHANGELOG.md'), 'utf8')).trim();
        } catch {}
        for (const code of ['zh', 'ja', 'ko', 'es', 'fr', 'de', 'ru', 'pt']) {
          try {
            changelogs[code] = (await fs.readFile(path.join(pkgRoot, 'changelog', `${code}.md`), 'utf8')).trim();
          } catch {}
        }
        const changelog = changelogs.en || '';
        return reply(res, 200, {
          version: updates.version,
          release: '2026.12.12 · Kairos Pro',
          packageName: 'novadesk-plugin-melete',
          platform: process.platform,
          updateChannel: updates.channel,
          updateKey: updates.key,
          lensVersion,
          framework: { id: 'melete-lens', name: { zh: '照见图谱', en: 'Lens', ko: '조견 도표' }, version: lensVersion },
          changelog,
          changelogs,
          agents: agents(),
          providers: prov.providers,
          gatewayConfigured: Boolean(prov.gateway),
          settings: await settings(null, dataDir),
          reviews: await listReviews(dataDir),
          job: active ? publicJob(active) : null,
          lensMeta: { labels: DIMENSION_LABELS, methods: DIRECTION_METHODS },
        });
      }

      if (url.pathname === '/api/check-update' && req.method === 'POST') {
        const mode = (await body(req))?.mode;
        if (mode !== 'manual' && mode !== 'auto') return reply(res, 400, { error: 'bad-update-mode' });
        if (mode === 'auto' && (await settings(null, dataDir)).checkUpdatesOnOpen !== true) {
          return reply(res, 200, { status: 'disabled' });
        }
        return reply(res, 200, await updates.check(mode));
      }

      if (url.pathname === '/api/settings' && req.method === 'POST') {
        return reply(res, 200, await settings(await body(req), dataDir));
      }

      if (url.pathname === '/api/exports/open' && req.method === 'POST') {
        const folder = path.join(dataDir, 'exports');
        await fs.mkdir(folder, { recursive: true });
        const command = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer.exe' : 'xdg-open';
        const args = process.platform === 'win32' ? [path.win32.normalize(folder)] : [folder];
        await new Promise((resolve, reject) => execFile(command, args, error => (error && !(process.platform === 'win32' && error.code === 1)) ? reject(error) : resolve()));
        return reply(res, 200, { ok: true });
      }

      if (url.pathname === '/api/review' && req.method === 'GET') {
        return reply(res, 200, await getReview(url.searchParams.get('id'), dataDir));
      }

      if (url.pathname === '/api/review' && req.method === 'DELETE') {
        await deleteReview(url.searchParams.get('id'), dataDir);
        return reply(res, 200, { ok: true });
      }

      if (url.pathname === '/api/jobs' && req.method === 'POST') {
        if (active) return reply(res, 200, publicJob(active));
        const b = await body(req);
        const rawSources = Array.isArray(b.sources) ? b.sources : (b.source ? [b.source] : []);
        const avail = agents();
        const availIds = new Set(avail.filter(a => a.available).map(a => a.id));
        const sources = [...new Set(rawSources.filter(s => typeof s === 'string' && (['dsh', 'codex'].includes(s) || availIds.has(s))))];
        if (!sources.length) return reply(res, 400, { error: 'invalid-source' });
        if (!sources.some(s => availIds.has(s))) return reply(res, 400, { error: 'agent-not-installed' });
        const synthesizer = sources.includes(b.synthesizer) ? b.synthesizer : sources[0];
        const provider = typeof b.provider === 'string' ? b.provider.trim() : '';
        const now = currentTime();
        const resolved = resolveJobRange(b, now);
        if (!resolved) return reply(res, 400, { error: 'invalid-range' });
        const { since, until, rangeKind, year, rangeLabel } = resolved;
        const mode = sources.length > 1 ? 'joint' : 'single';
        const highlightsAndMaxims = typeof b.highlightsAndMaxims === 'boolean' ? b.highlightsAndMaxims : true;
        const isolateSelfObservation = typeof b.isolateSelfObservation === 'boolean' ? b.isolateSelfObservation : false;
        const j = {
          id: crypto.randomUUID(),
          sources,
          availableSources: availIds,
          recentRange: resolved.recentRange,
          mode,
          synthesizer,
          highlightsAndMaxims,
          isolateSelfObservation,
          state: 'running',
          stage: 'connecting',
          sourcesStatus: Object.fromEntries(sources.map(s => [s, { state: 'running', stage: 'connecting', readSessions: 0, error: null }])),
          succeededSources: [],
          failedSources: [],
          createdAt: now,
          updatedAt: now,
          controller: new AbortController(),
        };
        jobs.set(j.id, j);
        active = j;
        await persist(j);
        reply(res, 202, publicJob(j));
        j.done = new Promise(resolve => setImmediate(resolve)).then(() => execute(j, {
          since,
          until,
          rangeKind,
          year,
          rangeLabel,
          intention: typeof b.intention === 'string' ? b.intention.slice(0, 4000) : '',
          language: ['zh', 'en', 'ja', 'ko', 'es', 'fr', 'de', 'ru', 'pt'].includes(b.language) ? b.language : 'zh',
          provider,
        }));
        j.done.catch(() => {});
        return;
      }

      if (url.pathname === '/api/job' && req.method === 'GET') {
        const id = url.searchParams.get('id');
        if (!/^[a-f0-9-]{36}$/.test(id || '')) return reply(res, 400, { error: 'invalid-id' });
        const j = jobs.get(id);
        if (j) return reply(res, 200, publicJob(j));
        const saved = JSON.parse(await fs.readFile(path.join(dataDir, 'jobs', id + '.json'), 'utf8'));
        if (saved.state === 'running' || saved.state === 'partial_failed') {
          saved.state = 'interrupted';
          saved.stage = 'interrupted';
        }
        return reply(res, 200, saved);
      }

      if (url.pathname === '/api/job/resolve' && req.method === 'POST') {
        const b = await body(req);
        const j = jobs.get(b.id);
        if (!j || j.state !== 'partial_failed') return reply(res, 400, { error: 'invalid-job-state' });
        if (b.action === 'abort') {
          j.state = 'cancelled';
          j.error = 'cancelled';
          stage(j, 'cancelled');
          if (active === j) active = null;
          await persist(j);
          return reply(res, 200, publicJob(j));
        }
        if (b.action === 'continue_single') {
          const single = Object.values(j.pendingSucceeded || {})[0];
          if (!single) return reply(res, 400, { error: 'no-succeeded-source' });
          const reqOpts = j.pendingRequest;
          j.state = 'running';
          j.synthesizer = single.source;
          stage(j, 'organizing');
          const failNote = (j.failedSources || []).map(f =>
            reqOpts.language === 'en'
              ? `${f.source === 'dsh' ? 'DSH' : 'Codex'} did not finish (${f.error}); this debrief kept only ${single.source === 'dsh' ? 'DSH' : 'Codex'}.`
              : `${f.source === 'dsh' ? 'DSH' : 'Codex'} 未能完成（${f.error}），本次保留已成功的 ${single.source === 'dsh' ? 'DSH' : 'Codex'} 单源复盘。`
          );
          let review = finalizeSingleReview(single, {
            id: crypto.randomUUID(),
            createdAt: Date.now(),
            range: j.scopes[single.source].range,
            rangeKind: reqOpts.rangeKind,
            year: reqOpts.year,
            rangeLabel: reqOpts.rangeLabel,
            intention: reqOpts.intention,
            language: reqOpts.language,
            highlightsAndMaxims: j.highlightsAndMaxims,
            failedSources: j.failedSources,
            runtime: single.runtime,
            runtimeSession: single.runtimeSession,
            model: single.model,
          });
          review.limitations = [...(review.limitations || []), ...failNote];
          review.meta.partial = true;
          try {
            review = await maybePolish(review, j, reqOpts);
            await finishAndSave(j, review);
          } finally {
            if (active === j) active = null;
            await persist(j);
          }
          return reply(res, 200, publicJob(j));
        }
        return reply(res, 400, { error: 'invalid-action' });
      }

      if (url.pathname === '/api/cancel' && req.method === 'POST') {
        const b = await body(req);
        const j = (b.id ? jobs.get(b.id) : active) || null;
        if (!j || (j.state !== 'running' && j.state !== 'partial_failed')) {
          return reply(res, 409, { error: 'not-running' });
        }
        j.controller.abort();
        j.state = 'cancelled';
        j.error = '';
        j.detail = '';
        j.reviewId = null;
        stage(j, 'cancelled');
        if (active === j) active = null;
        await persist(j);
        return reply(res, 200, { ok: true });
      }

      if (url.pathname === '/api/export' && req.method === 'GET') {
        const r = await getReview(url.searchParams.get('id'), dataDir);
        const hideProjects = url.searchParams.get('hideProjects') === '1';
        const includeSelf = url.searchParams.get('includeSelf') !== '0';
        const style = url.searchParams.get('style') || '';
        const html = exportHtml(r, { hideProjects, showVerifiedSources: url.searchParams.get('showVerifiedSources') === '1', includeSelf, style });
        const file = `Melete-${new Date(r.meta.createdAt).toISOString().slice(0, 10)}-${r.meta.id.slice(0, 8)}.html`;
        await atomicText(path.join(dataDir, 'exports', file), html);
        return reply(res, 200, { filename: file, html, includeSelf });
      }

      if (url.pathname === '/api/methods' && req.method === 'GET') {
        try {
          const methodsFile = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'lens', 'methods.json');
          const raw = await fs.readFile(methodsFile, 'utf8');
          return reply(res, 200, { methods: JSON.parse(raw) });
        } catch {
          return reply(res, 200, { methods: [] });
        }
      }

      if (url.pathname === '/api/share/save' && req.method === 'POST') {
        const b = await body(req, 12_000_000);
        const filename = typeof b.filename === 'string' ? b.filename : '';
        if (!/^(?!.*\.\.)[\p{L}\p{N}_.-]{1,140}$/u.test(filename) || typeof b.data !== 'string' ||
            !(b.isBase64 === true && /\.png$/i.test(filename) && /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/=]+$/.test(b.data) ||
              b.isBase64 === false && /\.html$/i.test(filename) && isStaticHtml(b.data))) {
          return reply(res, 400, { error: 'bad-args' });
        }
        const payload = b.isBase64 ? Buffer.from(b.data.replace(/^data:image\/png;base64,/, ''), 'base64') : b.data;
        await atomicText(path.join(dataDir, 'exports', filename), payload);
        return reply(res, 200, { ok: true, filename });
      }

      if (url.pathname === '/api/share/reveal' && req.method === 'POST') {
        const b = await body(req);
        const filename = typeof b.filename === 'string' ? b.filename : '';
        if (filename && !/^(?!.*\.\.)[\p{L}\p{N}_.-]{1,140}$/u.test(filename)) return reply(res, 400, { error: 'bad-filename' });
        const exportsDir = path.join(dataDir, 'exports');
        await fs.mkdir(exportsDir, { recursive: true });
        const target = filename ? path.join(exportsDir, filename) : exportsDir;
        const hasFile = Boolean(filename) && await fs.stat(target).then(s => s.isFile()).catch(() => false);
        const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer.exe' : 'xdg-open';
        const args = process.platform === 'darwin'
          ? (hasFile ? ['-R', target] : [exportsDir])
          : process.platform === 'win32'
          ? (hasFile ? [`/select,${path.win32.normalize(target)}`] : [path.win32.normalize(exportsDir)])
          : [exportsDir];
        await new Promise((resolve, reject) => execFile(cmd, args, err => (err && !(process.platform === 'win32' && err.code === 1)) ? reject(err) : resolve()));
        return reply(res, 200, { ok: true });
      }

      if (url.pathname === '/api/export/png' && req.method === 'POST') {
        const b = await body(req, 12_000_000);
        await getReview(b.id, dataDir);
        const data = Buffer.from(b.png || '', 'base64');
        if (data.length > 8_000_000 || !data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
          return reply(res, 400, { error: 'invalid-image' });
        }
        const safeName = typeof b.filename === 'string' && /^(?!.*\.\.)[\p{L}\p{N}_.-]{1,140}\.png$/u.test(b.filename)
          ? b.filename
          : `Melete-${b.id.slice(0, 8)}.png`;
        await atomicText(path.join(dataDir, 'exports', safeName), data);
        return reply(res, 200, { filename: safeName, saved: true });
      }

      if (url.pathname === '/api/context' && req.method === 'POST') {
        const b = await body(req);
        const r = await getReview(b.id, dataDir);
        const all = [
          ...(r.mirrors || []),
          ...(r.ai_side?.mirrors || []),
          ...(r.society || []),
          ...(r.self || []),
          ...Object.values(r.tooling || {}).filter(Boolean),
        ];
        let matchedEvidence = null;
        for (const m of all) {
          for (const e of m.evidence || []) {
            const evSrc = e.source || r.meta.source;
            if (e.verified && e.sessionId === b.sessionId && e.seq === b.seq && (!b.source || evSrc === b.source)) {
              matchedEvidence = { ...e, source: evSrc };
              break;
            }
          }
          if (matchedEvidence) break;
        }
        if (!matchedEvidence) return reply(res, 403, { error: 'evidence-outside-review' });
        const scope = scopeFactory({ source: matchedEvidence.source, ...r.meta.range });
        return reply(res, 200, { source: matchedEvidence.source, items: scope.context(b.sessionId, b.seq) });
      }

      if (url.pathname === '/api/data/clear' && req.method === 'POST') {
        const b = await body(req);
        if (b.confirm !== 'DELETE_MELETE_NOVADESK') return reply(res, 400, { error: 'confirmation-required' });
        generation++;
        active?.controller.abort();
        active = null;
        for (const d of ['reviews', 'exports']) {
          await fs.rm(path.join(dataDir, d), { recursive: true, force: true });
          await fs.mkdir(path.join(dataDir, d), { mode: 0o700 });
        }
        return reply(res, 200, { ok: true });
      }

      return reply(res, 404, { error: 'not-found' });
    } catch (e) {
      return reply(res, e.code === 'ENOENT' ? 404 : 400, { error: e.code === 'ENOENT' ? 'not-found' : 'request-failed' });
    }
  });

  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  const actualPort = server.address().port;
  if (writeBootstrap) {
    try {
      await atomicText(path.join(ROOT, 'page/session.js'), `globalThis.MeleteSession=${JSON.stringify({ port: actualPort, key: gate })};\n`);
    } catch (error) {
      await new Promise(resolve => server.close(resolve));
      throw error;
    }
  }
  return {
    server,
    port: actualPort,
    gate,
    token,
    close: async () => {
      generation++;
      for (const j of jobs.values()) j.controller.abort();
      await new Promise(resolve => server.close(resolve));
      await Promise.allSettled([...jobs.values()].map(j => j.done));
    },
  };
}
