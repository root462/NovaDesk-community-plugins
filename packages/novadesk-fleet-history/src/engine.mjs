// Ties the roles together: one engine per process, a timer, and a guarded run().
import fs from "node:fs";
import path from "node:path";
import {
  normalizeOptions, resolveDataDir, resolveNovaDeskConfigDir, resolveIdentity, resolveGatewayBase,
  readToken, redact, isReporter, isAggregator, ensureDir, recordRole, adoptToken, readPagePrefs, writePagePrefs,
} from "./config.mjs";
import { withLock } from "./lock.mjs";
import { createGitHub } from "./github.mjs";
import { openReporterDb, runReporter, reporterSummary } from "./reporter.mjs";
import { openStore, kvGet as kvGetStore } from "./store.mjs";
import { runAggregator } from "./aggregator.mjs";

const LOG_MAX = 1024 * 1024;

export function createEngine({ options: rawOptions = {}, configDir, env = process.env, fetchImpl = fetch, apiBase, startDelayMs = 5000 } = {}) {
  const options = normalizeOptions(rawOptions);
  const cfgDir = configDir || resolveNovaDeskConfigDir(env);
  const dataDir = resolveDataDir(options.dataDir, env);
  ensureDir(dataDir);
  const identity = resolveIdentity({ configDir: cfgDir, dataDir, deviceName: options.deviceName });
  const base = resolveGatewayBase({ configDir: cfgDir, env });
  const logFile = path.join(dataDir, "plugin.log");
  let reporterDb = null;
  let store = null;
  let timer = null;
  let first = null;
  let running = false;
  let lastResult = null;
  let lastError = null;
  let lastRunAt = null;

  function log(msg) {
    try {
      const line = `${new Date().toISOString()} ${redact(msg)}\n`;
      try { if (fs.statSync(logFile).size > LOG_MAX) fs.renameSync(logFile, `${logFile}.1`); } catch {}
      fs.appendFileSync(logFile, line, { mode: 0o600 });
    } catch { /* logging never breaks a run */ }
  }

  let adopted = "";
  try { adopted = adoptToken(dataDir, rawOptions); } catch (e) { adopted = "failed"; log(`token not saved: ${e && e.message}`); }
  if (adopted === "saved") log("GitHub token from the setup screen saved to credentials.json");
  if (adopted === "invalid") log("GitHub token from the setup screen ignored: not a token");
  const role = recordRole(dataDir, options.role, log);
  const credentials = () => ({ file: path.join(dataDir, "credentials.json"), present: !!readToken(dataDir, env), adopted });

  const getReporterDb = () => (reporterDb ||= openReporterDb(dataDir));
  const getStore = () => (store ||= openStore(dataDir));

  function github() {
    if (!options.repo) return null;
    const token = readToken(dataDir, env);
    if (!token) throw new Error(`repo is set but no GitHub token: paste one in Settings, or write ${path.join(dataDir, "credentials.json")}`);
    return createGitHub({ repo: options.repo, branch: options.branch, token, fetchImpl, ...(apiBase ? { apiBase } : {}) });
  }

  async function run(reason = "timer") {
    const res = await withLock(dataDir, "sync", async () => {
      running = true;
      const out = { reason, reporter: null, aggregator: null, errors: [] };
      let gh = null;
      try { gh = github(); } catch (e) { out.errors.push(e.message); }
      if (isReporter(options)) {
        try {
          out.reporter = await runReporter({ db: getReporterDb(), base, gh, prefix: options.prefix, identity, fetchImpl, log });
        } catch (e) { out.errors.push(`reporter: ${e.message}`); }
      }
      if (isAggregator(options)) {
        try {
          out.aggregator = await runAggregator({ db: getStore(), gh, prefix: options.prefix, base, identity, fetchImpl, hostAliases: options.hostAliases, log });
          out.errors.push(...out.aggregator.errors);
        } catch (e) { out.errors.push(`aggregator: ${e.message}`); }
      }
      return out;
    }).finally(() => { running = false; });
    if (res.skipped) { log(`run(${reason}) skipped: ${res.reason}`); return res; }
    lastRunAt = Date.now();
    lastResult = res;
    lastError = res.errors.length ? redact(res.errors.join("; ")) : null;
    log(`run(${reason}) ${lastError ? `errors: ${lastError}` : "ok"} ${JSON.stringify({ reporter: res.reporter, archive: res.aggregator?.archive, feed: res.aggregator?.feed })}`);
    return res;
  }

  function trigger(reason) {
    run(reason).catch((e) => log(`run failed: ${e && e.message}`));
  }

  let prefs = null;
  return {
    options, dataDir, configDir: cfgDir, identity, base, role, credentials,
    run, trigger,
    start() {
      if (timer) return;
      first = setTimeout(() => trigger("startup"), startDelayMs);
      timer = setInterval(() => trigger("timer"), options.intervalMinutes * 60000);
      first.unref?.();
      timer.unref?.();
    },
    stop() {
      clearTimeout(first);
      clearInterval(timer);
      timer = null;
      try { reporterDb?.close(); } catch {}
      try { store?.close(); } catch {}
      reporterDb = null;
      store = null;
    },
    status() {
      return {
        running,
        lastRunAt: lastRunAt || (store ? Date.parse(kvGetStore(store, "lastRunAt")) || null : null),
        lastError,
        lastResult,
        reporter: isReporter(options) ? reporterSummary(getReporterDb()) : null,
      };
    },
    store: () => (isAggregator(options) ? getStore() : null),
    // Page choices kept across openings; held in memory, written only when one changes.
    prefs: () => (prefs ||= readPagePrefs(dataDir)),
    setPref(k, v) {
      const cur = (prefs ||= readPagePrefs(dataDir));
      if (cur[k] === v) return;
      prefs = { ...cur, [k]: v };
      try { writePagePrefs(dataDir, prefs); } catch (e) { log(`page choice not saved: ${e && e.message}`); }
    },
    log,
  };
}
