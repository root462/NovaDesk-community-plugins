// src/plugin/index.ts
import { spawn } from "node:child_process";
import http from "node:http";
import { fileURLToPath } from "node:url";

// src/shared/i18n.ts
function msg(text) {
  return text;
}

// src/shared/constants.ts
var SERVICE_PORT = 4311;
var DIM_NAMES = {
  callerKey: msg("Gateway key"),
  model: msg("Model"),
  provider: msg("Provider"),
  account: msg("Upstream account"),
  agent: msg("Agent"),
  effort: msg("Reasoning effort"),
  status: msg("Status code"),
  access: msg("Access method"),
  endpoint: msg("Endpoint"),
  stop: msg("Stop reason"),
  session: msg("Session"),
  folder: msg("Project folder"),
  requested: msg("Requested model"),
  purpose: msg("Purpose"),
  subagent: msg("Subagent"),
  tier: msg("Served tier"),
  upstreamKey: msg("Upstream key"),
  errorType: msg("Error type"),
  source: msg("Source"),
  day: msg("Date"),
  week: msg("Week"),
  hour: msg("Hour"),
  hourOfDay: msg("Time of day"),
  weekday: msg("Day of week")
};
var PERIODS = [
  ["tonight", msg("Tonight")],
  ["today", msg("Today")],
  ["24h", msg("24h")],
  ["yesterday", msg("Yesterday")],
  ["7d", msg("7d")],
  ["30d", msg("30d")],
  ["all", msg("All")]
];
var PERIOD_NAMES = Object.fromEntries(PERIODS);
var VIEWS = [
  ["overview", msg("Overview")],
  ["usage", msg("Usage")],
  ["analysis", msg("Analysis")],
  ["requests", msg("Requests & sessions")],
  ["accounts", msg("Accounts & limits")],
  ["anomalies", msg("Failures & retries")],
  ["ai", msg("AI assistant")]
];
var VIEW_IDS = VIEWS.map(([id]) => id);
var DEFAULT_VIEW = VIEWS[0][0];
var KIND_LABELS = {
  rejected: msg("Local rejection"),
  error: msg("Upstream failure"),
  canceled: msg("Client cancellation"),
  retried: msg("Retry"),
  ok: msg("Success")
};
var METRIC_NAMES = {
  cost: msg("Estimated cost"),
  calls: msg("Requests"),
  tokens: msg("Total tokens"),
  input: msg("Input tokens"),
  output: msg("Output tokens"),
  cacheRead: msg("Cache read tokens"),
  cacheWrite: msg("Cache write tokens"),
  reasoning: msg("Reasoning tokens"),
  errors: msg("Failed"),
  rejected: msg("Local rejection"),
  failureRate: msg("Failure rate"),
  hitRate: msg("Cache hit rate"),
  avgCost: msg("Avg cost per request"),
  costPerMTok: msg("Cost per 1M tokens"),
  avgContext: msg("Avg context"),
  avgQueue: msg("Avg queue wait"),
  avgTtft: msg("TTFT"),
  p50Ttft: msg("TTFT p50"),
  p95Ttft: msg("TTFT p95"),
  avgMs: msg("Avg duration"),
  p50Ms: msg("Duration p50"),
  p95Ms: msg("Duration p95"),
  tps: msg("Output speed"),
  readWrite: msg("Cache read/write ratio"),
  avgOutput: msg("Avg output per request")
};
var METRIC_GROUPS = [
  {
    name: msg("Cost & usage"),
    metrics: [
      "cost",
      "calls",
      "avgCost",
      "tokens",
      "costPerMTok",
      "avgOutput",
      "input",
      "output",
      "reasoning",
      "avgContext"
    ],
    columns: ["cost", "calls", "avgCost", "tokens", "costPerMTok", "avgOutput"]
  },
  {
    name: msg("Cache"),
    metrics: ["hitRate", "cacheRead", "cacheWrite", "readWrite"],
    columns: ["hitRate", "cacheRead", "cacheWrite", "readWrite", "cost"]
  },
  {
    name: msg("Latency"),
    metrics: ["avgTtft", "p50Ttft", "p95Ttft", "avgMs", "p50Ms", "p95Ms", "tps", "avgQueue"],
    columns: ["avgTtft", "p95Ttft", "avgMs", "p95Ms", "tps"]
  },
  {
    name: msg("Reliability"),
    metrics: ["errors", "failureRate", "rejected"],
    columns: ["errors", "failureRate", "rejected", "calls", "cost"]
  }
];
var EFFICIENCY = [
  ["cost", msg("Estimated cost")],
  ["calls", msg("Requests")],
  ["avgCost", msg("Avg cost per request")],
  ["tokens", msg("Total tokens")],
  ["hitRate", msg("Cache hit")],
  ["readWrite", msg("Cache read/write ratio")],
  ["avgOutput", msg("Avg output per request")],
  ["avgTtft", msg("TTFT")],
  ["p95Ttft", msg("TTFT p95")],
  ["tps", msg("Output speed")],
  ["errors", msg("Failed requests")]
];
var VISUAL_KINDS = ["kpis", "bar", "donut", "trend", "progress"];
var PANEL_KINDS = [...VISUAL_KINDS, "stack", "heatmap", "table", "stat", "note"];

// src/plugin/index.ts
var FIRST_DELAY_MS = 5e3;
var MAX_DELAY_MS = 5 * 6e4;
var HEALTHY_MS = 6e4;
function restartDelay(lastDelayMs, ranMs) {
  if (!lastDelayMs || ranMs >= HEALTHY_MS) return FIRST_DELAY_MS;
  return Math.min(lastDelayMs * 2, MAX_DELAY_MS);
}
var LIVENESS = { everyMs: 3e4, timeoutMs: 5e3, misses: 3 };
function answers(port, timeoutMs) {
  return new Promise((resolve) => {
    const req = http.get(
      { host: "127.0.0.1", port, path: "/?format=ping", timeout: timeoutMs, agent: false },
      (res) => {
        res.resume();
        resolve(res.statusCode !== 503);
      }
    );
    req.on("timeout", () => req.destroy());
    req.on("error", () => resolve(false));
  });
}
var option = (v) => typeof v === "string" ? v : "";
var portOption = (v) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 && n < 65536 ? n : SERVICE_PORT;
};
function serviceProcess(script, wait = (restart, ms) => {
  setTimeout(restart, ms).unref?.();
}, liveness = LIVENESS) {
  let child = null;
  let stopped = false;
  let lastDelay = 0;
  function start(options) {
    stopped = false;
    const port = portOption(options?.port);
    const env = {
      ...process.env,
      NOVADESK_INSIGHTS_PORT: String(port),
      NOVADESK_INSIGHTS_URL: option(options?.url),
      NOVADESK_INSIGHTS_KEY: option(options?.key),
      NOVADESK_INSIGHTS_AI_MODEL: option(options?.aiModel),
      NOVADESK_INSIGHTS_CONVERSATION: options?.showConversation === false || options?.showConversation === "off" ? "off" : "",
      NOVADESK_INSIGHTS_COMPACT: options?.autoCompact === false || options?.autoCompact === "off" ? "off" : "",
      NOVADESK_INSIGHTS_WEB_TOOLS: options?.webTools === true || options?.webTools === "on" ? "on" : "",
      NOVADESK_INSIGHTS_SAVED_AT: option(options?.savedAt),
      NOVADESK_INSIGHTS_KEY_SAVED_AT: option(options?.keySavedAt)
    };
    const proc = spawn(process.execPath, [script], { stdio: ["pipe", "ignore", "inherit"], env });
    child = proc;
    const startedAt = Date.now();
    let retried = false;
    const retry = () => {
      if (child === proc) child = null;
      if (stopped || retried) return;
      retried = true;
      lastDelay = restartDelay(lastDelay, Date.now() - startedAt);
      wait(() => {
        if (!child && !stopped) start(options);
      }, lastDelay);
    };
    let missed = 0;
    let asking = false;
    const check = setInterval(async () => {
      if (asking) return;
      asking = true;
      const ok = await answers(port, liveness.timeoutMs);
      asking = false;
      if (child !== proc || stopped) return;
      missed = ok ? 0 : missed + 1;
      if (missed < liveness.misses) return;
      console.error(`[novadesk-insights] the service did not answer ${missed} checks in a row; restarting it`);
      clearInterval(check);
      proc.kill("SIGKILL");
    }, liveness.everyMs);
    check.unref?.();
    proc.on("error", (err) => {
      clearInterval(check);
      console.error(`[novadesk-insights] spawn failed: ${err?.message || err}`);
      retry();
    });
    proc.on("exit", (code) => {
      clearInterval(check);
      if (code !== 0) retry();
      else if (child === proc) child = null;
    });
  }
  function stop() {
    stopped = true;
    lastDelay = 0;
    const proc = child;
    child = null;
    if (proc && proc.exitCode === null) proc.kill("SIGTERM");
  }
  return { start, stop, running: () => child !== null };
}
var service = serviceProcess(fileURLToPath(new URL("./server.mjs", import.meta.url)));
var index_default = {
  id: "novadesk-insights",
  // `options` is the JSON saved on the plugin page; after a change novadesk restarts the host and calls this again.
  server: async (_input, options) => {
    if (!service.running()) service.start(options);
    return {};
  }
};
export {
  index_default as default,
  restartDelay,
  serviceProcess
};
