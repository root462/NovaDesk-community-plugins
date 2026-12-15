import { randomUUID } from "node:crypto";
// Bounded work and in-flight reads; writes are never cached or replayed.
export async function mapLimit(items, limit, work, { signal } = {}) {
  if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError('Concurrency limit must be a positive integer');
  const results = new Array(items.length); let next = 0, failed = false, failure;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (!failed && !signal?.aborted) {
      const index = next++; if (index >= items.length) break;
      try { results[index] = await work(items[index], index); }
      catch (error) { if (!failed) { failed = true; failure = error; } }
    }
  }));
  // Keep the caller's mutation lock until every already-started worker settles.
  if (failed) throw failure;
  if (signal?.aborted) throw abortError();
  return results;
}
const abortError = () => Object.assign(new Error('request cancelled'), { name: 'AbortError' });
export function createReadCoordinator(run) {
  const flights = new Map();
  const roundCache = new Map();
  let generation = 0, activeWrites = 0, roundActive = false;
  const metrics = { calls: 0, shared: 0, durationMs: 0 };
  const isRead = args =>
    args.includes('--help') ||
    args[0] === 'info' ||
    (args[0] === 'credentials' && args[1] === 'list') ||
    (args[0] === 'agent' && args[1] === 'subagents') ||
    (['list', 'get', 'show', 'catalog'].includes(args[1]) && ['agent', 'connections', 'mcp', 'skill'].includes(args[0])) ||
    (args[0] === 'agent' && ['connector', 'mcp', 'skill'].includes(args[1]) && ['list', 'show'].includes(args[2]));
  const execute = async (args, options) => { metrics.calls++; const start = performance.now(); try { return await run(args, options); } finally { metrics.durationMs += performance.now() - start; } };
  const coordinated = (args, options = {}) => {
    if (options.signal?.aborted) return Promise.reject(abortError());
    const { bypassCache, ...runOptions } = options;
    if (!isRead(args)) {
      generation++;
      flights.clear();
      roundCache.clear();
      activeWrites++;
      return execute(args, runOptions).finally(() => {
        activeWrites--;
        generation++;
        flights.clear();
        roundCache.clear();
      });
    }
    if (runOptions.timeoutMs !== undefined && (!Number.isFinite(runOptions.timeoutMs) || runOptions.timeoutMs <= 0)) {
      return Promise.reject(new RangeError('Invalid command timeout'));
    }
    // Unknown execution options or bypassCache must not accidentally share a different read.
    if (bypassCache || activeWrites > 0 || runOptions.stdin !== undefined || Object.keys(runOptions).some(k => !['signal','timeoutMs','maxOutputBytes'].includes(k))) return execute(args, runOptions);
    const timeoutBucket = runOptions.timeoutMs !== undefined && (runOptions.timeoutMs < 5000 || runOptions.timeoutMs > 90_000) ? runOptions.timeoutMs : 'default';
    const key = JSON.stringify([generation,args,timeoutBucket,runOptions.maxOutputBytes === undefined ? 8 * 1024 * 1024 : runOptions.maxOutputBytes]);
    if (roundActive && roundCache.has(key)) {
      metrics.shared++;
      return Promise.resolve(structuredClone(roundCache.get(key)));
    }
    let flight = flights.get(key);
    if (flight) metrics.shared++;
    else {
      const flightGen = generation;
      flight = { controller: new AbortController(), subscribers: 0 };
      flights.set(key, flight);
      const active = flight;
      const execOptions = timeoutBucket === 'default'
        ? { ...runOptions, timeoutMs: Math.max(runOptions.timeoutMs ?? 90_000, 90_000), signal: active.controller.signal }
        : { ...runOptions, signal: active.controller.signal };
      active.pending = Promise.resolve().then(() => execute(args, execOptions)).then((value) => {
        if (roundActive && activeWrites === 0 && flightGen === generation && value?.ok === true) {
          roundCache.set(key, structuredClone(value));
        }
        return value;
      }).finally(() => {
        if (flights.get(key) === active) flights.delete(key);
      });
    }
    const active = flight;
    active.subscribers++;
    return new Promise((resolve, reject) => {
      let settled = false;
      let subTimer = null;
      const finish = (error, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(subTimer);
        options.signal?.removeEventListener('abort', cancel);
        if (--active.subscribers === 0) {
          if (flights.get(key) === active) flights.delete(key);
          active.controller.abort();
        }
        if (error) reject(error);
        else { try { resolve(structuredClone(value)); } catch (e) { reject(e); } }
      };
      const cancel = () => finish(abortError());
      if (options.timeoutMs !== undefined && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0) {
        subTimer = setTimeout(() => {
          finish(null, {
            ok: false,
            code: -1,
            stdout: '',
            stderr: `timed out after ${options.timeoutMs} ms\n`,
            json: null,
            errorCode: 'ETIMEDOUT',
            outcomeUnknown: true,
          });
        }, options.timeoutMs);
        subTimer.unref?.();
      }
      active.pending.then(value => finish(null, value), error => finish(error));
      options.signal?.addEventListener('abort', cancel, { once: true });
      if (options.signal?.aborted) cancel();
    });
  };
  coordinated.beginRound = () => { generation++; roundActive = true; flights.clear(); roundCache.clear(); };
  coordinated.endRound = () => { roundActive = false; roundCache.clear(); };
  coordinated.metrics = () => ({ ...metrics });
  return coordinated;
}
export function createProgress() {
  let current = null; let startedPerf = 0; const history = [];
  return {
    begin(reason, metrics) { startedPerf = performance.now(); current = { id: randomUUID(), reason, startedAt: new Date().toISOString(), running: true, steps: [], initialMetrics: metrics }; },
    async step(name, work) {
      if (!current) return work();
      const row = { name, status: 'running', startedAt: new Date().toISOString() }; current.steps.push(row); const start = performance.now();
      try { const value = await work(); if(row.status==='running')row.status = 'completed'; return value; }
      catch (e) { row.status = 'failed'; throw e; }
      finally { row.durationMs = Math.round(performance.now() - start); }
    },
    fail() { const step=current?.steps.findLast(x=>x.status==='running'); if(step)step.status='pending'; },
    end(metrics) { if (!current?.running) return; current.running = false; current.finishedAt = new Date().toISOString(); current.durationMs = Math.max(0, Math.round(performance.now() - startedPerf)); current.metrics = Object.fromEntries(Object.keys(metrics).map(k => [k, Math.round(metrics[k] - (current.initialMetrics?.[k] ?? 0))])); delete current.initialMetrics; history.unshift(structuredClone(current)); history.splice(20); },
    read() { const value = current ? structuredClone(current) : null; if(value)delete value.initialMetrics; return { current: value, history: structuredClone(history) }; }
  };
}
