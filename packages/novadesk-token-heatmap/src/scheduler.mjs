import fs from "node:fs";
import path from "node:path";
import { computeDataHash, createDayAccumulator, makeDateFormatter } from "./aggregator.mjs";
import { collectUsage, findNovaDeskBinary } from "./collector.mjs";
import {
  appendLog,
  atomicWriteFileSync,
  buildMarkdownSnippet,
  getFileMtimeMs,
  getStorePaths,
  loadConfig,
  loadState,
  readJsonSafe,
  redactSecrets,
  saveConfig,
  saveState,
  validateConfigForPublish,
} from "./config.mjs";
import { getAuthStatus, peekAuthStatus, publishBundle } from "./publisher.mjs";
import { renderArtifactBundle, renderHeatmapSvg, svgFilename } from "./renderer.mjs";

const GLOBAL_KEY = "__novadeskTokenHeatmapRuntime";
const CACHE_SCHEMA_VERSION = 2; // v2 adds topModels7d (last 7 days top 3 models)
const MEMORY_CACHE_TTL_MS = 30 * 60_000; // 30 min in-memory preview cache
const DAILY_CHECK_INTERVAL_MS = 30 * 60_000; // lightweight date check every 30 min (no subprocess until day changes)
const STARTUP_DELAY_MS = 30_000; // calm startup delay

function cacheKeyFor(cfg) {
  return `${cfg.weeks}|${cfg.includeCache}|${cfg.timezone}|${cfg.novadeskBin}`;
}

function getSyncedDate(state, timezone) {
  if (state.lastSyncDate) return state.lastSyncDate;
  if (!state.lastSyncAt) return "";
  const d = new Date(state.lastSyncAt);
  if (!Number.isFinite(d.getTime())) return "";
  return makeDateFormatter(timezone)(d);
}

export function createScheduler(opts = {}) {
  const collectFn = opts.collectUsage || collectUsage;
  const publishFn = opts.publishBundle || publishBundle;
  const nowFn = opts.now || (() => new Date());
  const hostOptions = opts.hostOptions || null;

  const resolvePaths = (explicitBin = "") => {
    const bin = opts.novadeskConfigDir ? "" : findNovaDeskBinary(explicitBin);
    return getStorePaths({
      novadeskConfigDir: opts.novadeskConfigDir,
      stateDir: opts.stateDir,
      novadeskBin: bin || undefined,
    });
  };

  let paths = resolvePaths(hostOptions?.novadeskBin || "");
  let config = loadConfig(paths, hostOptions);
  if (config.novadeskBin && !opts.novadeskConfigDir) {
    paths = resolvePaths(config.novadeskBin);
  }
  let configMtimeMs = getFileMtimeMs(paths.configPath);
  let state = loadState(paths);

  let runningPromise = null;
  let collectInFlight = null;
  let collectInFlightKey = "";
  let startupTimer = null;
  let dailyTimer = null;
  let started = false;
  let serverInfo = { port: null, requestedPort: config.port, fallback: false };
  let previewCache = { heatmap: null, meta: null, key: "", expiresAt: 0 };

  const syncConfigFromDiskIfChanged = () => {
    const mtime = getFileMtimeMs(paths.configPath);
    if (mtime > 0 && mtime !== configMtimeMs) {
      const memPort = config.port;
      config = loadConfig(paths, null);
      if (hostOptions && Number(hostOptions.port) > 0) {
        config = { ...config, port: memPort };
      }
      configMtimeMs = mtime;
    }
  };

  const persistState = () => {
    state = saveState(paths, state);
  };

  const readDiskHeatmapCache = (key) => {
    const raw = readJsonSafe(paths.cachePath, null);
    if (
      !raw ||
      raw.v !== CACHE_SCHEMA_VERSION ||
      raw.key !== key ||
      !raw.heatmap ||
      !Array.isArray(raw.heatmap.days) ||
      !raw.heatmap.topModels7d ||
      !Array.isArray(raw.heatmap.topModels7d.models)
    ) {
      return null;
    }
    return {
      heatmap: raw.heatmap,
      meta: raw.meta || { sourceMode: "disk-cache", acceptedRows: 0, skippedRows: 0, cliError: null },
      savedAt: raw.savedAt || 0,
    };
  };

  const writeDiskHeatmapCache = (key, heatmap, meta) => {
    try {
      atomicWriteFileSync(
        paths.cachePath,
        JSON.stringify({ v: CACHE_SCHEMA_VERSION, key, savedAt: Date.now(), heatmap, meta })
      );
    } catch {
      // best-effort preview cache
    }
  };

  const stopTimers = () => {
    if (startupTimer) {
      clearTimeout(startupTimer);
      startupTimer = null;
    }
    if (dailyTimer) {
      clearInterval(dailyTimer);
      dailyTimer = null;
    }
  };

  const isDailySyncDue = (now = nowFn()) => {
    if (config.syncMode !== "daily" || !config.repo) return false;
    state = loadState(paths);
    const todayIso = makeDateFormatter(config.timezone)(now);
    const lastDate = getSyncedDate(state, config.timezone);
    return lastDate !== todayIso;
  };

  const maybeRunDailySync = (reason) => {
    syncConfigFromDiskIfChanged();
    if (!isDailySyncDue()) return false;
    void sync({ reason, force: false });
    return true;
  };

  const restartDailyTimer = () => {
    if (dailyTimer) {
      clearInterval(dailyTimer);
      dailyTimer = null;
    }
    if (!started || config.syncMode !== "daily") return;
    dailyTimer = setInterval(() => {
      maybeRunDailySync("daily");
    }, DAILY_CHECK_INTERVAL_MS);
    dailyTimer.unref?.();
  };

  /**
   * Collect and aggregate usage records with:
   * 1. Instant memory cache (`MEMORY_CACHE_TTL_MS`)
   * 2. Instant disk cache (`heatmap-cache.json`) across NovaDesk restarts
   * 3. Single-flight in-flight promise coalescing (dark + light requests share ONE CLI spawn)
   */
  const collectAndAggregate = async (overrideCfg = null, options = {}) => {
    const cfg = overrideCfg || config;
    const now = nowFn();
    const key = cacheKeyFor(cfg);

    if (options.useCache) {
      if (previewCache.heatmap && previewCache.key === key && now.getTime() < previewCache.expiresAt) {
        return { heatmap: previewCache.heatmap, meta: previewCache.meta, cached: true };
      }
      const disk = readDiskHeatmapCache(key);
      if (disk) {
        previewCache = {
          heatmap: disk.heatmap,
          meta: disk.meta,
          key,
          expiresAt: now.getTime() + MEMORY_CACHE_TTL_MS,
        };
        return { heatmap: disk.heatmap, meta: disk.meta, cached: true, fromDisk: true };
      }
    }

    // Coalesce concurrent CLI runs for the same aggregation parameters
    if (collectInFlight && collectInFlightKey === key) {
      return collectInFlight;
    }

    const job = (async () => {
      const acc = createDayAccumulator({
        weeks: cfg.weeks,
        includeCache: cfg.includeCache,
        timezone: cfg.timezone,
        now: nowFn(),
      });

      const meta = await collectFn(acc.add, {
        novadeskBin: cfg.novadeskBin,
        novadeskConfigDir: paths.novadeskConfigDir,
        usageJsonlPath: paths.usageJsonlPath,
        onReset: acc.reset,
      });
      const heatmap = acc.finalize();

      previewCache = {
        heatmap,
        meta,
        key,
        expiresAt: nowFn().getTime() + MEMORY_CACHE_TTL_MS,
      };
      writeDiskHeatmapCache(key, heatmap, meta);

      return { heatmap, meta, cached: false };
    })();

    collectInFlight = job;
    collectInFlightKey = key;
    try {
      return await job;
    } finally {
      if (collectInFlight === job) {
        collectInFlight = null;
        collectInFlightKey = "";
      }
    }
  };

  const writeLocalArtifacts = (bundle, outDir = paths.outDir) => {
    fs.mkdirSync(outDir, { recursive: true });
    const written = [];
    for (const [relPath, content] of bundle.entries()) {
      const dest = path.join(outDir, ...relPath.split("/"));
      atomicWriteFileSync(dest, content);
      written.push(dest);
    }
    return written;
  };

  const renderLocal = async (options = {}) => {
    syncConfigFromDiskIfChanged();
    const cfg = options.config || config;
    const { heatmap, meta } = await collectAndAggregate(cfg, { useCache: false });
    const bundle = renderArtifactBundle(heatmap, cfg);
    const outDir = options.outDir || paths.outDir;
    const written = options.writeFiles === false ? [] : writeLocalArtifacts(bundle, outDir);
    const dataHash = computeDataHash(heatmap, cfg);
    return { heatmap, meta, bundle, written, dataHash };
  };

  const renderPreviewSvg = async (params = {}) => {
    syncConfigFromDiskIfChanged();
    const theme = params.theme === "light" ? "light" : "dark";
    const metric =
      params.metric === "calls" || params.metric === "cost" ? params.metric : "tokens";
    const preset =
      params.preset === "novadesk" || params.preset === "bento" ? params.preset : config.preset;
    const lang = params.lang === "en" || params.lang === "zh" ? params.lang : config.lang;
    const showSummary =
      params.showSummary !== undefined ? Boolean(params.showSummary) : config.showSummary;
    const showUpdated =
      params.showUpdated !== undefined ? Boolean(params.showUpdated) : config.showUpdated;
    const showLegend =
      params.showLegend !== undefined ? Boolean(params.showLegend) : config.showLegend;
    const showTopModels =
      params.showTopModels !== undefined
        ? Boolean(params.showTopModels)
        : Boolean(config.showTopModels);

    const { heatmap, meta, cached } = await collectAndAggregate(config, {
      useCache: !params.refresh,
    });
    const svg = renderHeatmapSvg(heatmap, {
      preset,
      theme,
      lang,
      metric,
      title: config.metrics.length === 1 ? config.title : "",
      subtitle: config.metrics.length === 1 ? config.subtitle : "",
      showSummary,
      showUpdated,
      showLegend,
      showTopModels,
    });
    return { svg, heatmap, meta, cached, filename: svgFilename(metric, theme) };
  };

  const runSyncInternal = async (syncOpts = {}) => {
    syncConfigFromDiskIfChanged();
    const reason = syncOpts.reason || "manual";
    const force = Boolean(syncOpts.force);
    const allowFallback = Boolean(syncOpts.allowFallback || config.allowFallbackPublish);
    const now = nowFn();
    const nowMs = now.getTime();
    const nowIso = now.toISOString();
    const todayIso = makeDateFormatter(config.timezone)(now);

    state = loadState(paths);
    const configErrors = validateConfigForPublish(config);
    if (configErrors.length > 0) {
      const msg = configErrors.join(" ");
      state.lastAttemptAt = nowIso;
      state.lastAttemptMs = nowMs;
      state.lastStatus = config.repo ? "error" : "unconfigured";
      state.lastError = msg;
      if (force || config.repo) {
        appendLog(state, config.repo ? "error" : "warn", `[${reason}] ${msg}`);
      }
      persistState();
      return { ok: false, skipped: !config.repo, status: state.lastStatus, error: msg };
    }

    state.lastAttemptAt = nowIso;
    state.lastAttemptMs = nowMs;
    state.lastStatus = "syncing";
    state.lastError = null;
    persistState();

    try {
      const { heatmap, meta } = await collectAndAggregate(config, { useCache: false });
      const dataHash = computeDataHash(heatmap, config);
      const tokenStats = heatmap.statsByMetric.tokens;
      state.lastSourceMode = meta.sourceMode;
      state.lastSummary = {
        from: heatmap.from,
        to: heatmap.to,
        totalTokens: tokenStats.total,
        totalCalls: heatmap.statsByMetric.calls.total,
        activeDays: tokenStats.activeDays,
        peakTokens: tokenStats.peakValue,
        peakDate: tokenStats.peakDate,
        currentStreak: tokenStats.currentStreak,
        longestStreak: tokenStats.longestStreak,
        acceptedRows: meta.acceptedRows,
        skippedRows: meta.skippedRows,
      };

      const bundle = renderArtifactBundle(heatmap, config);
      writeLocalArtifacts(bundle, paths.outDir);

      if (meta.sourceMode === "jsonl-fallback" && !allowFallback) {
        const msg = `Aborted publish on degraded jsonl-fallback (CLI error: ${meta.cliError || "unavailable"}).`;
        state.lastStatus = "degraded-skipped";
        state.lastError = msg;
        appendLog(state, "warn", `[${reason}] ${msg}`);
        persistState();
        return {
          ok: false,
          skipped: true,
          status: "degraded-skipped",
          sourceMode: meta.sourceMode,
          error: msg,
        };
      }

      if (!force && state.lastDataHash && state.lastDataHash === dataHash) {
        state.lastSyncDate = todayIso;
        state.lastStatus = "unchanged";
        state.lastError = null;
        appendLog(state, "info", `[${reason}] No change detected; skipped push.`);
        persistState();
        return {
          ok: true,
          skipped: true,
          status: "unchanged",
          dataHash,
          sourceMode: meta.sourceMode,
          summary: state.lastSummary,
        };
      }

      const pubRes = await publishFn(config, bundle, paths, {
        token: syncOpts.token,
        commitMessage: syncOpts.commitMessage,
      });

      const doneAt = nowFn();
      state.lastSyncAt = doneAt.toISOString();
      state.lastSyncDate = makeDateFormatter(config.timezone)(doneAt);
      state.lastCommitSha = pubRes.commitSha;
      state.lastDataHash = dataHash;
      state.lastStatus = "synced";
      state.lastError = null;
      state.lastFiles = pubRes.files;
      appendLog(
        state,
        "info",
        `[${reason}] Synced ${pubRes.files.length} file(s) to ${config.repo}@${config.branch} (${pubRes.commitSha.slice(0, 7)}, ${pubRes.authSource}).`
      );
      persistState();

      return {
        ok: true,
        skipped: false,
        status: "synced",
        commitSha: pubRes.commitSha,
        branchCreated: pubRes.branchCreated,
        mode: pubRes.mode,
        authSource: pubRes.authSource,
        sourceMode: meta.sourceMode,
        dataHash,
        files: pubRes.files,
        summary: state.lastSummary,
      };
    } catch (err) {
      const msg = redactSecrets(err instanceof Error ? err.message : String(err));
      state.lastStatus = "error";
      state.lastError = msg;
      appendLog(state, "error", `[${reason}] ${msg}`);
      persistState();
      return { ok: false, skipped: false, status: "error", error: msg };
    }
  };

  const sync = (syncOpts = {}) => {
    if (runningPromise) {
      return runningPromise;
    }
    const p = (async () => {
      try {
        return await runSyncInternal(syncOpts);
      } finally {
        runningPromise = null;
      }
    })();
    runningPromise = p;
    return p;
  };

  // Kept for backwards compatibility if hooks.mjs is imported directly: only checks daily rollover
  const notifyActivity = () => {
    if (config.syncMode !== "daily" || !config.repo) return false;
    return maybeRunDailySync("daily");
  };

  const start = (startOpts = {}) => {
    if (started) return;
    started = true;
    restartDailyTimer();

    // Warm local auth probe asynchronously without blocking host or page startup
    void getAuthStatus(paths, opts).catch(() => {});

    const startupDelayMs =
      typeof startOpts.startupDelayMs === "number" ? startOpts.startupDelayMs : STARTUP_DELAY_MS;
    if (config.syncMode === "daily" && config.repo && startupDelayMs >= 0) {
      startupTimer = setTimeout(() => {
        startupTimer = null;
        maybeRunDailySync("daily");
      }, startupDelayMs);
      startupTimer.unref?.();
    }
  };

  const stop = () => {
    started = false;
    stopTimers();
  };

  const getConfig = () => {
    syncConfigFromDiskIfChanged();
    return { ...config, metrics: [...config.metrics] };
  };

  const updateConfig = (patch) => {
    syncConfigFromDiskIfChanged();
    const prevBin = config.novadeskBin;
    const prevKey = cacheKeyFor(config);
    const memPort = config.port;
    const saved = saveConfig(paths, { ...config, ...patch });
    config =
      hostOptions && Number(hostOptions.port) > 0 && patch.port === undefined
        ? { ...saved, port: memPort }
        : saved;
    configMtimeMs = getFileMtimeMs(paths.configPath);

    if (config.novadeskBin !== prevBin && !opts.novadeskConfigDir) {
      paths = resolvePaths(config.novadeskBin);
      state = loadState(paths);
      configMtimeMs = getFileMtimeMs(paths.configPath);
    }
    if (cacheKeyFor(config) !== prevKey) {
      previewCache.expiresAt = 0;
    }
    restartDailyTimer();
    return { ...config, metrics: [...config.metrics] };
  };

  const setServerInfo = (info) => {
    serverInfo = { ...serverInfo, ...info };
  };

  const buildStatusPayload = (auth) => {
    const snippets = {};
    for (const m of config.metrics) {
      snippets[m] = buildMarkdownSnippet(config, m);
    }
    return {
      running: Boolean(runningPromise),
      hasCache: Boolean(previewCache.heatmap || fs.existsSync(paths.cachePath)),
      auth,
      server: serverInfo,
      configDir: paths.novadeskConfigDir,
      stateDir: paths.stateDir,
      outDir: paths.outDir,
      snippets,
      state,
      config: { ...config, metrics: [...config.metrics] },
    };
  };

  /**
   * Synchronous zero-subprocess status snapshot used to hydrate `GET /` HTML instantly.
   */
  const getStatusFast = () => {
    syncConfigFromDiskIfChanged();
    state = loadState(paths);
    const auth = peekAuthStatus(paths, opts);
    if (auth.pending) {
      void getAuthStatus(paths, opts).catch(() => {});
    }
    return buildStatusPayload(auth);
  };

  const getStatus = async (statusOpts = {}) => {
    syncConfigFromDiskIfChanged();
    state = loadState(paths);
    const auth = statusOpts.fast
      ? peekAuthStatus(paths, opts)
      : await getAuthStatus(paths, opts);
    if (auth.pending) {
      void getAuthStatus(paths, opts).catch(() => {});
    }
    return buildStatusPayload(auth);
  };

  return {
    paths: () => paths,
    getConfig,
    updateConfig,
    getStatus,
    getStatusFast,
    setServerInfo,
    isDailySyncDue,
    notifyActivity,
    sync,
    renderLocal,
    renderPreviewSvg,
    start,
    stop,
    isRunning: () => Boolean(runningPromise),
  };
}

export function getSharedRuntime(hostOptions = null) {
  let rt = globalThis[GLOBAL_KEY];
  if (!rt) {
    const scheduler = createScheduler({ hostOptions });
    rt = { scheduler, server: null };
    globalThis[GLOBAL_KEY] = rt;
  } else if (hostOptions && typeof hostOptions === "object") {
    const { port: _ephemeralPort, ...nonPort } = hostOptions;
    if (Object.keys(nonPort).length > 0) {
      const prev = rt.scheduler.getConfig();
      const loaded = loadConfig(rt.scheduler.paths(), nonPort);
      const { port: _p1, ...prevRest } = prev;
      const { port: _p2, ...nextRest } = loaded;
      if (JSON.stringify(prevRest) !== JSON.stringify(nextRest)) {
        rt.scheduler.updateConfig(nextRest);
      }
    }
  }
  return rt;
}

export function resetSharedRuntime() {
  const rt = globalThis[GLOBAL_KEY];
  if (rt) {
    rt.scheduler?.stop?.();
    rt.server?.close?.();
    delete globalThis[GLOBAL_KEY];
  }
}
