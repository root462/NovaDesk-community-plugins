// Zero-dependency local HTTP server for the Antigravity Usage Monitor NovaDesk page plugin.
// Binds strictly to 127.0.0.1, serves /api/* and page/board.html + static assets,
// coalesces concurrent quota syncs, and supports safe port reuse across NovaDesk host reloads.

import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, get as httpGet } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { aggregateUsage } from "./lib/aggregator.mjs";
import { detectRunningAgents } from "./lib/agents.mjs";
import { createPrefsStore } from "./lib/config.mjs";
import { createQuotaEstimator } from "./lib/estimator.mjs";
import {
  createStatusLineBridge,
  defaultBridgeSnapshotPath,
  defaultCachedSnapshotPath,
  evaluateQuotaSnapshot,
  loadMergedBestSnapshot,
  readAccountMeta,
  resolveAgyBinary,
  runAgyUsageCli,
  saveSnapshotFile,
} from "./lib/quota.mjs";
import { createTranscriptIndex } from "./lib/transcript.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PAGE_DIR = path.join(HERE, "page");
const SERVICE_NAME = "novadesk-antigravity-usage";
const VERSION = "0.1.0";
export const DEFAULT_PORT = 3496;
const HOST = "127.0.0.1";
const BIND_BUDGET_MS = 8000;
const REBIND_STEP_MS = 400;
const WATCH_MS = 1000;
const DASHBOARD_CACHE_MS = 2500;
const SYNC_ERROR_BACKOFF_MS = 60_000;
const MAX_BODY_BYTES = 64 * 1024;
const ALLOWED_HOSTS = (process.env.ALLOWED_HOSTS || "")
  .split(",")
  .map((item) => item.trim().toLowerCase())
  .filter(Boolean);
const KEY_HEADER = "x-plugin-key";
const KEY_META_NAME = "ag-usage-key";

const STATIC_FILES = new Map([
  ["/", { file: "board.html", type: "text/html; charset=utf-8" }],
  ["/board.html", { file: "board.html", type: "text/html; charset=utf-8" }],
  ["/app.js", { file: "app.js", type: "text/javascript; charset=utf-8" }],
  ["/style.css", { file: "style.css", type: "text/css; charset=utf-8" }],
  ["/icon.svg", { file: "icon.svg", type: "image/svg+xml" }],
  ["/favicon.ico", { file: "icon.svg", type: "image/svg+xml" }],
]);

function hostAllowed(req) {
  const host = String(req.headers.host || "").toLowerCase();
  if (!host) return false;
  const match = host.match(/^(\[[^\]]+\]|[^:]+)(?::\d+)?$/);
  const name = match?.[1] || "";
  return name === "127.0.0.1" || name === "localhost" || name === "[::1]" || ALLOWED_HOSTS.includes(name) || ALLOWED_HOSTS.includes(host);
}

function loopbackOrigin(origin, boundPort) {
  if (!boundPort) return false;
  return (
    origin === `http://127.0.0.1:${boundPort}` ||
    origin === `http://localhost:${boundPort}` ||
    origin === `http://[::1]:${boundPort}`
  );
}

function applyCors(req, res, boundPort) {
  const origin = req.headers.origin;
  if (origin === undefined || origin === "null") {
    res.setHeader("Access-Control-Allow-Origin", "null");
    res.setHeader("Vary", "Origin");
    return true;
  }
  if (loopbackOrigin(origin, boundPort)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    return true;
  }
  return false;
}

function pageOriginAllowed(req, boundPort) {
  const origin = req.headers.origin;
  if (origin === undefined || origin === "null") return true;
  return loopbackOrigin(origin, boundPort);
}

function sameSecret(given, expected) {
  if (typeof given !== "string" || typeof expected !== "string" || !expected) return false;
  const givenBuf = Buffer.from(given);
  const expectedBuf = Buffer.from(expected);
  if (givenBuf.length !== expectedBuf.length) return false;
  return timingSafeEqual(givenBuf, expectedBuf);
}

function injectPageKey(htmlBuffer, pageKey) {
  const html = htmlBuffer.toString("utf8");
  const escapedKey = String(pageKey).replace(/[&"<>]/g, "");
  const metaTag = `<meta name="${KEY_META_NAME}" content="${escapedKey}">`;
  const headCloseIdx = html.indexOf("</head>");
  if (headCloseIdx === -1) {
    return Buffer.from(`${metaTag}\n${html}`, "utf8");
  }
  return Buffer.from(
    `${html.slice(0, headCloseIdx)}  ${metaTag}\n${html.slice(headCloseIdx)}`,
    "utf8",
  );
}

function guardHeaders(res) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let bytes = 0;
    req.on("data", (chunk) => {
      bytes += chunk.length;
      if (bytes > MAX_BODY_BYTES) {
        reject(new Error("Request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8").trim();
      if (!text) return resolve({});
      try {
        resolve(JSON.parse(text));
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function probeHealth(port) {
  return new Promise((resolve) => {
    const req = httpGet(
      { host: HOST, port, path: "/api/healthz", timeout: 800 },
      (res) => {
        let body = "";
        res.on("data", (c) => { body += c; });
        res.on("end", () => {
          try {
            const data = JSON.parse(body);
            resolve(data?.ok === true && data?.service === SERVICE_NAME ? data : null);
          } catch {
            resolve(null);
          }
        });
      },
    );
    req.on("timeout", () => {
      req.destroy();
      resolve(null);
    });
    req.on("error", () => resolve(null));
  });
}

export function resolvePort(portValue) {
  const n = Number(portValue);
  return Number.isInteger(n) && n > 0 && n < 65536 ? n : DEFAULT_PORT;
}

/**
 * Creates the domain controller + HTTP request handler (also testable without binding a socket).
 */
export function createMonitorApp(options = {}) {
  const transcriptIndex =
    options.transcriptIndex ??
    createTranscriptIndex({
      brainDirs: options.brainDirs,
      ledgerPath: options.ledgerPath,
    });
  const estimator =
    options.estimator ??
    createQuotaEstimator({
      filePath: options.calibrationPath,
    });
  const prefsStore =
    options.prefsStore ??
    createPrefsStore({
      filePath: options.prefsPath,
      initialOptions: options,
    });
  const bridge =
    options.bridge ??
    createStatusLineBridge(options.cliConfigDir);
  const bridgeSnapshotPath = options.bridgeSnapshotPath ?? defaultBridgeSnapshotPath();
  const cachedSnapshotPath = options.cachedSnapshotPath ?? defaultCachedSnapshotPath();
  const resolveBinary = options.resolveBinary ?? resolveAgyBinary;
  const runCli = options.runCli ?? runAgyUsageCli;
  const readMeta = options.readMeta ?? readAccountMeta;
  const detectAgents = options.detectAgents ?? detectRunningAgents;
  const nowFn = options.now ?? (() => Date.now());
  const pageKey =
    typeof options.pageKey === "string" && options.pageKey.trim()
      ? options.pageKey.trim()
      : (process.env.PAGE_KEY || "").trim() || randomBytes(24).toString("hex");

  const syncState = {
    syncing: false,
    lastAttemptAt: null,
    lastSuccessAt: null,
    lastError: null,
    lastErrorEn: null,
    lastErrorCode: null,
    backoffUntilMs: 0,
  };

  let inflightSync = null;
  let dashboardCache = null; // { atMs, payload }
  let boundPort = resolvePort(options.port);

  async function syncOfficialQuota({ force = false } = {}) {
    if (inflightSync) return inflightSync;
    const nowMs = nowFn();
    if (!force && syncState.backoffUntilMs > nowMs) {
      return {
        ok: false,
        skipped: true,
        code: syncState.lastErrorCode || "backoff",
        error: syncState.lastError,
        errorEn: syncState.lastErrorEn,
      };
    }

    const bin = resolveBinary();
    if (!bin) {
      syncState.lastAttemptAt = new Date(nowMs).toISOString();
      syncState.lastErrorCode = "cli_not_found";
      syncState.lastError = "未找到本机 Antigravity CLI（agy-real / agy），请先安装后再同步官方额度。";
      syncState.lastErrorEn = "Antigravity CLI (agy-real / agy) not found on this machine.";
      syncState.backoffUntilMs = nowMs + SYNC_ERROR_BACKOFF_MS;
      return {
        ok: false,
        code: "cli_not_found",
        error: syncState.lastError,
        errorEn: syncState.lastErrorEn,
      };
    }

    syncState.syncing = true;
    syncState.lastAttemptAt = new Date(nowMs).toISOString();

    inflightSync = (async () => {
      try {
        const snapshot = await runCli(bin, { accountMeta: readMeta() });
        saveSnapshotFile(cachedSnapshotPath, snapshot);
        syncState.lastSuccessAt = new Date(nowFn()).toISOString();
        syncState.lastError = null;
        syncState.lastErrorEn = null;
        syncState.lastErrorCode = null;
        syncState.backoffUntilMs = 0;
        dashboardCache = null;
        return { ok: true, snapshot };
      } catch (err) {
        const classified = err?.classified || {
          code: "failed",
          message: err?.message || "官方额度同步失败，请稍后重试。",
          messageEn: err?.message || "Official quota sync failed.",
        };
        syncState.lastErrorCode = classified.code;
        syncState.lastError = classified.message;
        syncState.lastErrorEn = classified.messageEn || classified.message;
        syncState.backoffUntilMs = nowFn() + SYNC_ERROR_BACKOFF_MS;
        dashboardCache = null;
        return {
          ok: false,
          code: classified.code,
          error: syncState.lastError,
          errorEn: syncState.lastErrorEn,
        };
      } finally {
        syncState.syncing = false;
        inflightSync = null;
      }
    })();

    return inflightSync;
  }

  function maybeTriggerBackgroundSync(official, prefs, nowMs) {
    if (!prefs.autoSyncQuota || syncState.syncing) return;
    if (syncState.backoffUntilMs > nowMs) return;
    const refreshMs = (prefs.quotaRefreshSeconds || 180) * 1000;
    const ageMs = official.hasSnapshot ? (official.staleAgeSeconds ?? Infinity) * 1000 : Infinity;
    if (!official.hasSnapshot || ageMs >= refreshMs) {
      // Fire and forget; errors are captured into syncState
      syncOfficialQuota({ force: false }).catch(() => {});
    }
  }

  async function buildDashboard({ force = false, triggerSync = true } = {}) {
    const nowMs = nowFn();
    if (!force && dashboardCache && nowMs - dashboardCache.atMs < DASHBOARD_CACHE_MS) {
      return dashboardCache.payload;
    }

    const prefs = prefsStore.load();
    const accountMeta = readMeta();
    const snapshot = loadMergedBestSnapshot({
      bridgeSnapshotPath,
      cachedSnapshotPath,
      accountMeta,
    });
    const official = evaluateQuotaSnapshot(snapshot, nowMs);

    if (triggerSync) {
      maybeTriggerBackgroundSync(official, prefs, nowMs);
    }

    const transcriptData = transcriptIndex.refresh();
    const local = aggregateUsage({
      records: transcriptData.records,
      conversationCount: transcriptData.conversationCount,
      sourceCounts: transcriptData.sourceCounts,
      nowMs,
      officialFiveHourResetMs: official.primaryFiveHour?.resetTimeMs ?? null,
      officialWeeklyResetMs: official.primaryWeekly?.resetTimeMs ?? null,
      billingDay: prefs.billingDay > 0 ? prefs.billingDay : null,
    });

    let weeklyCapacityEstimate = null;
    if (official.primaryWeekly && !official.primaryWeekly.isResetElapsed) {
      const isGeminiBucket = official.primaryWeekly.bucketId.toLowerCase().includes("gemini");
      const weekScope = isGeminiBucket ? local.weekGemini : local.week;
      weeklyCapacityEstimate = estimator.observeAndEstimateWeekly({
        accountKey: official.email || accountMeta.email || "default",
        resetTimeMs: official.primaryWeekly.resetTimeMs,
        usedFraction: official.primaryWeekly.usedFraction,
        spentCostUSD: weekScope.estimatedCostUSD,
        spentTokens: weekScope.totalTokens,
        requestCount: weekScope.requestCount,
        recordObservation: !official.isStale,
      });
    }

    const runningAgents = await detectAgents({ nowMs });
    const cliBinary = resolveBinary();

    const payload = {
      ok: true,
      version: VERSION,
      generatedAt: new Date(nowMs).toISOString(),
      cliBinaryFound: Boolean(cliBinary),
      cliBinaryPath: cliBinary,
      official,
      local,
      weeklyCapacityEstimate,
      runningAgents,
      bridge: bridge.status(),
      prefs,
      syncState: {
        syncing: syncState.syncing,
        lastAttemptAt: syncState.lastAttemptAt,
        lastSuccessAt: syncState.lastSuccessAt,
        lastError: syncState.lastError,
        lastErrorEn: syncState.lastErrorEn,
        lastErrorCode: syncState.lastErrorCode,
      },
    };

    dashboardCache = { atMs: nowMs, payload };
    return payload;
  }

  async function handleRequest(req, res) {
    guardHeaders(res);

    if (!hostAllowed(req)) {
      sendJson(res, 403, { ok: false, error: "Forbidden host" });
      return;
    }

    const url = new URL(req.url || "/", `http://${HOST}:${boundPort}`);
    const pathname = url.pathname;

    if (pathname.startsWith("/api/") || pathname === "/health") {
      const corsOk = applyCors(req, res, boundPort);
      if (req.method === "OPTIONS") {
        if (!corsOk) {
          res.writeHead(403);
          res.end();
          return;
        }
        res.writeHead(204, {
          "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, X-Plugin-Key",
          "Access-Control-Max-Age": "86400",
        });
        res.end();
        return;
      }

      if (!corsOk) {
        sendJson(res, 403, { ok: false, error: "Forbidden origin" });
        return;
      }

      if (req.method === "GET" && (pathname === "/api/healthz" || pathname === "/health")) {
        sendJson(res, 200, {
          ok: true,
          service: SERVICE_NAME,
          version: VERSION,
          pid: process.pid,
          port: boundPort,
        });
        return;
      }

      const providedKey = String(req.headers[KEY_HEADER] || "");
      if (!sameSecret(providedKey, pageKey)) {
        sendJson(res, 401, { ok: false, error: "Unauthorized" });
        return;
      }
    }

    if (req.method === "GET" && pathname === "/api/dashboard") {
      try {
        const force = url.searchParams.get("force") === "1";
        const payload = await buildDashboard({ force, triggerSync: true });
        sendJson(res, 200, payload);
      } catch (err) {
        sendJson(res, 500, { ok: false, error: err?.message || "Failed to build dashboard" });
      }
      return;
    }

    if (req.method === "POST" && pathname === "/api/sync-quota") {
      const result = await syncOfficialQuota({ force: true });
      const dashboard = await buildDashboard({ force: true, triggerSync: false });
      sendJson(res, result.ok ? 200 : 502, {
        ...result,
        dashboard,
      });
      return;
    }

    if (req.method === "GET" && pathname === "/api/prefs") {
      sendJson(res, 200, { ok: true, prefs: prefsStore.load() });
      return;
    }

    if (req.method === "POST" && pathname === "/api/prefs") {
      try {
        const body = await readJsonBody(req);
        const prefs = prefsStore.save(body);
        dashboardCache = null;
        sendJson(res, 200, { ok: true, prefs });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err?.message || "Invalid preferences" });
      }
      return;
    }

    if (req.method === "POST" && pathname === "/api/bridge/install") {
      try {
        const status = bridge.install();
        dashboardCache = null;
        sendJson(res, 200, { ok: true, bridge: status });
      } catch (err) {
        sendJson(res, 500, { ok: false, error: err?.message || "Bridge install failed" });
      }
      return;
    }

    if (req.method === "POST" && pathname === "/api/bridge/uninstall") {
      try {
        const status = bridge.uninstall();
        dashboardCache = null;
        sendJson(res, 200, { ok: true, bridge: status });
      } catch (err) {
        sendJson(res, 500, { ok: false, error: err?.message || "Bridge uninstall failed" });
      }
      return;
    }

    if (req.method === "GET" && STATIC_FILES.has(pathname)) {
      if (!pageOriginAllowed(req, boundPort)) {
        sendJson(res, 403, { ok: false, error: "Forbidden origin" });
        return;
      }
      const asset = STATIC_FILES.get(pathname);
      try {
        const rawContent = await readFile(path.join(PAGE_DIR, asset.file));
        const isBoardHtml = pathname === "/" || pathname === "/board.html";
        const content = isBoardHtml ? injectPageKey(rawContent, pageKey) : rawContent;
        res.writeHead(200, {
          "Content-Type": asset.type,
          "Cache-Control": isBoardHtml ? "no-store" : "no-cache",
          "Content-Length": content.length,
        });
        res.end(content);
      } catch {
        sendJson(res, 404, { ok: false, error: "Asset not found" });
      }
      return;
    }

    sendJson(res, 404, { ok: false, error: "Not found" });
  }

  return {
    handleRequest,
    buildDashboard,
    syncOfficialQuota,
    pageKey,
    setBoundPort(p) {
      boundPort = p;
    },
    flushLedger() {
      transcriptIndex.flushLedger();
    },
  };
}

function tryListen(server, port) {
  return new Promise((resolve) => {
    const onError = (err) => {
      server.off("listening", onListening);
      resolve({ ok: false, code: err?.code, error: err });
    };
    const onListening = () => {
      server.off("error", onError);
      resolve({ ok: true, port });
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, HOST);
  });
}

export async function startServer(options = {}) {
  const port = resolvePort(options.port);
  const app = createMonitorApp(options);
  app.setBoundPort(port);

  const server = createServer((req, res) => {
    app.handleRequest(req, res).catch((err) => {
      if (!res.headersSent) {
        sendJson(res, 500, { ok: false, error: err?.message || "Internal error" });
      }
    });
  });

  const deadline = Date.now() + BIND_BUDGET_MS;
  while (true) {
    const attempt = await tryListen(server, port);
    if (attempt.ok) {
      // Warm up initial transcript scan & optional background quota sync shortly after bind
      setTimeout(() => {
        app.buildDashboard({ force: true, triggerSync: true }).catch(() => {});
      }, 150).unref?.();
      return {
        ok: true,
        port,
        pageKey: app.pageKey,
        owning: true,
        server,
        app,
        close: () =>
          new Promise((resolve) => {
            app.flushLedger();
            server.close(() => resolve());
          }),
      };
    }

    if (attempt.code === "EADDRINUSE") {
      const peer = await probeHealth(port);
      if (peer) {
        // Another instance of our own service is already listening on this port.
        // Watch the port so if the old host exits during a reload/upgrade, we seamlessly take over.
        let watchTimer = null;
        const watchPort = async () => {
          const alive = await probeHealth(port);
          if (alive) {
            watchTimer = setTimeout(watchPort, WATCH_MS);
            watchTimer.unref?.();
            return;
          }
          const takeover = await tryListen(server, port);
          if (!takeover.ok) {
            watchTimer = setTimeout(watchPort, WATCH_MS);
            watchTimer.unref?.();
          }
        };
        watchTimer = setTimeout(watchPort, WATCH_MS);
        watchTimer.unref?.();
        return {
          ok: true,
          port,
          pageKey: app.pageKey,
          owning: false,
          reused: true,
          server,
          app,
          close: () => {
            if (watchTimer) clearTimeout(watchTimer);
            return Promise.resolve();
          },
        };
      }
    }

    if (Date.now() >= deadline) {
      throw attempt.error || new Error(`Could not bind ${HOST}:${port}`);
    }
    await new Promise((r) => setTimeout(r, REBIND_STEP_MS));
  }
}
