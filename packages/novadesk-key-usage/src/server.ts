// The page's local service. NovaDesk's plugin page is a sandboxed frame with
// `connect-src 'none'`, so the launcher (page/boot.js) navigates the frame
// here, and this service serves the React page (dist/ui) and its data.
//
// It listens on 127.0.0.1 only and hands data only to a page carrying the
// token it rendered into that page. Through `novadesk web` the page reaches it
// by way of NovaDesk's own proxy, which may pass on the browser's Host: such a
// request comes from 127.0.0.1 and says so with X-Forwarded-For.

import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { homedir } from "node:os";
import { dirname, extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { aggregate, earliestStart } from "./aggregate";
import { digestText, digestTime, platformOf, sendDigest, validWebhook } from "./digest";
import { live, liveStart, year, yearStart } from "./fun";
import { parseRange } from "./range";
import { csvCell } from "./csv";
import { readNovaDeskSettings, resolveDisplay, type DisplayOptions } from "./settings";
import type { Dim, DigestStatus, Filter, LiveInfo, Prefs, RangeSpec, Usage, YearInfo } from "./shared/types";
import { dayKey, wall } from "./shared/zone";
import { DIMS, RANGE_PRESETS, WINDOWS } from "./shared/types";
import { totalTokens } from "./shared/metrics";
import { loadCalls, type Call, type SourceInfo } from "./source";
import { VERSION } from "./version";

export const PLUGIN_NAME = "novadesk-key-usage";
const CACHE_MS = 30_000;
const YEAR_MS = 10 * 60_000;

// dist/plugin.js sits beside dist/ui; while testing from src/, ../dist/ui.
function uiDir(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  for (const p of [join(here, "ui"), join(here, "..", "dist", "ui")]) if (existsSync(join(p, "index.html"))) return p;
  return join(here, "ui");
}

export interface ServerOptions extends DisplayOptions {
  port?: number;
  allowHosts?: string;
  trustProxy?: boolean;
  prefsFile?: string;
  uiDir?: string;
  // the daily digest: a chat webhook (https) and the time to post, HH:MM
  digestWebhook?: string;
  digestTime?: string;
  // tests: calls without running novadesk, and settings
  load?: (since: number | "all") => Promise<{ calls: Call[]; source: SourceInfo }>;
  settings?: () => Promise<{ raw: Record<string, unknown>; from: "cli" | "file" | "none" }>;
  now?: () => number;
}

// ---- prefs ------------------------------------------------------------------

export function prefsFile(options: ServerOptions = {}): string {
  return options.prefsFile || join(homedir(), ".cache", "novadesk", "key-usage", "prefs.json");
}

const ok = {
  dim: (v: unknown) => (DIMS as readonly unknown[]).includes(v),
  metric: (v: unknown) => ["total", "io", "calls", "cost"].includes(v as string),
  sortWin: (v: unknown) => ([...WINDOWS, "range"] as readonly unknown[]).includes(v),
  range: (v: unknown) => (RANGE_PRESETS as readonly unknown[]).includes(v),
  rangeFrom: (v: unknown) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v),
  rangeTo: (v: unknown) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v),
  trendBy: (v: unknown) => ["total", "parts", ...DIMS].includes(v as string),
  trendCum: (v: unknown) => typeof v === "boolean",
  units: (v: unknown) => ["auto", "zh", "en"].includes(v as string),
  live: (v: unknown) => typeof v === "boolean",
  boardBy: (v: unknown) => ["total", "calls", "cost", "errors"].includes(v as string),
  healthBy: (v: unknown) => ["upstream", "model"].includes(v as string),
  boardNoKey: (v: unknown) => typeof v === "boolean",
};

// { tokens?, cost? }, positive numbers only; null for nothing left
function cleanBudget(raw: unknown): { tokens?: number; cost?: number } | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const b: Record<string, number> = {};
  for (const m of ["tokens", "cost"]) {
    const n = Number((raw as Record<string, unknown>)[m]);
    if (Number.isFinite(n) && n > 0) b[m] = n;
  }
  return b;
}

// ?key=…&model=…: one gateway key and/or one model, ids as the rows have them.
export function parseFilter(q: URLSearchParams): Filter | undefined {
  const pick = (n: string) => {
    const v = q.get(n);
    return v && v.length <= 400 ? v : undefined;
  };
  const key = pick("key");
  const model = pick("model");
  return key || model ? { ...(key ? { key } : {}), ...(model ? { model } : {}) } : undefined;
}

export function cleanPrefs(raw: unknown): Prefs {
  const out: Record<string, unknown> = {};
  if (!raw || typeof raw !== "object") return out;
  const r = raw as Record<string, unknown>;
  for (const [k, test] of Object.entries(ok)) if (k in r && test(r[k])) out[k] = r[k];
  const b = cleanBudget(r.budget);
  if (b) out.budget = b;
  if (r.keyBudgets && typeof r.keyBudgets === "object" && !Array.isArray(r.keyBudgets)) {
    const kb: Record<string, { tokens?: number; cost?: number }> = {};
    for (const [id, v] of Object.entries(r.keyBudgets as Record<string, unknown>).slice(0, 500)) {
      const one = cleanBudget(v);
      if (id && id.length <= 400 && one && Object.keys(one).length) kb[id] = one;
    }
    out.keyBudgets = kb;
  }
  if (r.keyExpiry && typeof r.keyExpiry === "object" && !Array.isArray(r.keyExpiry)) {
    const ke: Record<string, string> = {};
    for (const [id, v] of Object.entries(r.keyExpiry as Record<string, unknown>).slice(0, 500)) {
      if (id && id.length <= 400 && typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) ke[id] = v;
    }
    out.keyExpiry = ke;
  }
  return out as Prefs;
}

// ---- CSV export -------------------------------------------------------------

export function tableCSV(data: Usage, dim: Dim): string {
  const rows = data.dimensions[dim] || [];
  const head = ["window", "level", "id", "name", "parent", "calls", "errors", "total_tokens", "input", "output", "cache_read", "cache_write", "cost_usd", "unpriced"];
  const out = [head.join(",")];
  const label = (w: string) => (w === "range" ? `${data.range.fromDay}..${data.range.toDay}` : w);
  for (const w of [...WINDOWS, "range"] as const) {
    for (const r of rows) {
      const line = (level: string, x: (typeof rows)[number], parent: string) => {
        const t = x.windows[w];
        if (!t.calls && !totalTokens(t)) return;
        out.push([label(w), level, x.id, x.label, parent, t.calls, t.errors, totalTokens(t), t.input, t.output, t.cacheRead, t.cacheWrite, t.cost.toFixed(6), t.unpriced].map(csvCell).join(","));
      };
      line(dim, r, "");
      for (const c of r.children || []) line("child", c, r.id);
    }
  }
  return "\uFEFF" + out.join("\n") + "\n";
}

// ---- http helpers -----------------------------------------------------------

function json(res: ServerResponse, status: number, value: unknown): void {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(body);
}

function loopbackHost(host: string, port: number): boolean {
  const v = host.toLowerCase();
  return v === `127.0.0.1:${port}` || v === `localhost:${port}`;
}

export function hostOK(req: IncomingMessage, port: number, options: ServerOptions): boolean {
  const host = String(req.headers.host || "").toLowerCase();
  if (loopbackHost(host, port)) return true;
  const extra = String(options.allowHosts || "").toLowerCase().split(/[\s,]+/).filter(Boolean);
  if (extra.includes("*") || extra.includes(host)) return true;
  const local = /^(127\.|::1$|::ffff:127\.)/.test(String(req.socket?.remoteAddress || ""));
  return local && options.trustProxy !== false && Boolean(req.headers["x-forwarded-for"]);
}

// The origin the browser sees the page at, for its CSP and Origin checks.
function publicOrigin(req: IncomingMessage): string {
  const fwd = String(req.headers["x-forwarded-host"] || "").split(",")[0].trim();
  const host = fwd || String(req.headers.host || "");
  if (!/^[\w.\-[\]:]+$/.test(host)) return "";
  const proto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase() === "https" ? "https" : "http";
  return `${proto}://${host}`;
}

function originOK(req: IncomingMessage, port: number): boolean {
  const origin = req.headers.origin;
  if (!origin || origin === "null") return true;
  if (origin === `http://127.0.0.1:${port}` || origin === `http://localhost:${port}`) return true;
  return origin === publicOrigin(req);
}

// A sandboxed frame's requests carry Origin "null", and the token header
// makes them preflighted: let that frame read the answer.
function cors(req: IncomingMessage, res: ServerResponse): void {
  if (req.headers.origin === "null") {
    res.setHeader("Access-Control-Allow-Origin", "null");
    res.setHeader("Access-Control-Allow-Methods", "GET, PUT, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "x-key-usage-token, content-type");
    res.setHeader("Access-Control-Max-Age", "600");
    res.setHeader("Vary", "Origin");
  }
}

function readBody(req: IncomingMessage, limit = 16 * 1024): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let n = 0;
    req.on("data", (c: Buffer) => {
      n += c.length;
      if (n > limit) {
        reject(new Error("body too large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

const esc = (v: string) => v.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

function parseTokens(raw: string | null): Record<string, string> {
  if (!raw) return {};
  try {
    const value = JSON.parse(Buffer.from(raw, "base64").toString("utf8"));
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(value || {})) {
      if (/^[a-z0-9-]{1,40}$/i.test(k) && typeof v === "string" && v.length <= 160 && !/[;{}<>]/.test(v)) out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

const TYPES: Record<string, string> = {
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".json": "application/json",
};

// The page's side of NovaDesk's bridge after the launcher navigated away: the
// window keeps posting theme changes to this frame, and still answers the
// calls a page may make — image.copy and image.save put a PNG on the
// clipboard or in Downloads, which a sandboxed frame can't do itself. The
// message shape is the one NovaDesk's own _novadesk/bridge.js uses.
const BRIDGE = `(() => {
  const themed = [];
  const waiting = new Map();
  let next = 1;
  const inFrame = parent !== window;
  function call(method, params) {
    if (!inFrame) return Promise.reject(new Error("not in NovaDesk"));
    const id = ++next;
    return new Promise((resolve, reject) => {
      waiting.set(id, { resolve, reject });
      parent.postMessage({ novadesk: 1, id, method, params }, "*");
      setTimeout(() => {
        if (waiting.delete(id)) reject(new Error("NovaDesk did not answer"));
      }, 8000);
    });
  }
  addEventListener("message", (e) => {
    const m = e.data;
    if (!m || m.novadesk !== 1 || e.source !== parent) return;
    if (m.event === "theme") {
      for (const fn of themed) { try { fn(m.data); } catch {} }
      return;
    }
    const w = waiting.get(m.id);
    if (!w) return;
    waiting.delete(m.id);
    if (m.error) w.reject(new Error(m.error));
    else w.resolve(m.result);
  });
  window.novadesk = {
    inFrame,
    onTheme(fn) { themed.push(fn); },
    image: {
      copy: (png) => call("image.copy", { png }),
      save: (png, name) => call("image.save", { png, name }),
    },
  };
  if (inFrame) parent.postMessage({ novadesk: 1, id: 1, method: "hello" }, "*");
})();`;

let cachedBuild = "";
export function buildId(dir = uiDir()): string {
  if (cachedBuild) return cachedBuild;
  try {
    const h = createHash("sha256");
    h.update(VERSION);
    for (const f of ["index.html", "assets/app.js", "assets/style.css"]) {
      const p = join(dir, f);
      if (existsSync(p)) h.update(readFileSync(p));
    }
    cachedBuild = h.digest("hex").slice(0, 16);
  } catch {
    cachedBuild = `v${VERSION}`;
  }
  return cachedBuild;
}

async function probe(port: number): Promise<{ name?: string; build?: string } | null> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(1200) });
    if (!res.ok) return null;
    const body = (await res.json()) as { name?: string; build?: string };
    return body?.name === PLUGIN_NAME ? body : null;
  } catch {
    return null;
  }
}

// ---- the service ------------------------------------------------------------

export interface Started {
  port: number;
  token: string;
  reused?: boolean;
  close: () => Promise<void>;
}

export async function startServer(options: ServerOptions = {}): Promise<Started> {
  const wanted = Number(options.port);
  const requestedPort = Number.isInteger(wanted) && wanted >= 0 && wanted < 65536 ? wanted : 3517;
  const token = randomBytes(24).toString("base64url");
  const dir = options.uiDir || uiDir();
  const load = options.load || ((since: number | "all") => loadCalls(since, options));
  const settings = options.settings || (() => readNovaDeskSettings(options));
  const clock = options.now || (() => Date.now());
  const prefsPath = prefsFile(options);
  let boundPort = requestedPort;
  // The calls are read once per refresh for the widest span asked lately;
  // each range's answer is aggregated from them and cached apart.
  let firstDay: string | undefined;
  const cache = new Map<string, { at: number; data: Usage | null; pending: Promise<Usage> | null; error: string }>();
  const keyOf = (spec: RangeSpec, filter?: Filter) =>
    `${spec.preset === "custom" ? `custom:${spec.from}:${spec.to}` : spec.preset}${filter ? `|${filter.key ?? ""}|${filter.model ?? ""}` : ""}`;

  async function refresh(spec: RangeSpec, filter?: Filter): Promise<Usage> {
    const k = keyOf(spec, filter);
    const hit = cache.get(k) ?? { at: 0, data: null, pending: null, error: "" };
    if (hit.pending) return hit.pending;
    const pending = (async () => {
      const st = await settings();
      const display = resolveDisplay(st.raw as never, options, st.from);
      const now = clock();
      const since = spec.preset === "all" ? ("all" as const) : earliestStart(now, display.timeZone, spec, firstDay);
      const got = await load(since);
      // "all" reads every call, so it learns the ledger's first day itself
      const data = aggregate(got.calls, { now, timeZone: display.timeZone, range: spec, firstDay: spec.preset === "all" ? undefined : firstDay, filter });
      if (spec.preset === "all" && data.firstDay && !filter) firstDay = data.firstDay;
      return { ...data, source: got.source, display, version: VERSION } as Usage;
    })()
      .then((data) => {
        cache.set(k, { at: Date.now(), data, pending: null, error: "" });
        return data;
      })
      .catch((e: Error) => {
        const cur = cache.get(k) ?? hit;
        cache.set(k, { ...cur, pending: null, error: e?.message || String(e) });
        if (cur.data) return cur.data;
        throw e;
      });
    cache.set(k, { ...hit, pending });
    // keep the cache small: the last few ranges
    if (cache.size > 12) cache.delete(cache.keys().next().value as string);
    return pending;
  }

  async function data(spec: RangeSpec, fresh: boolean, filter?: Filter): Promise<Usage> {
    const hit = cache.get(keyOf(spec, filter));
    if (!fresh && hit?.data) {
      const stale = Date.now() - hit.at >= CACHE_MS;
      if (stale) void refresh(spec, filter).catch(() => {});
      return { ...hit.data, stale, refreshError: hit.error };
    }
    const d = await refresh(spec, filter);
    return { ...d, stale: false, refreshError: cache.get(keyOf(spec, filter))?.error || "" };
  }

  // A year of days, read again every 10 minutes at most.
  let yearHit: { at: number; data: YearInfo | null; pending: Promise<YearInfo> | null } = { at: 0, data: null, pending: null };
  async function yearData(fresh: boolean): Promise<YearInfo> {
    if (yearHit.pending) return yearHit.pending;
    if (!fresh && yearHit.data && Date.now() - yearHit.at < YEAR_MS) return yearHit.data;
    const pending = (async () => {
      const st = await settings();
      const zone = resolveDisplay(st.raw as never, options, st.from).timeZone;
      const now = clock();
      const got = await load(yearStart(now, zone));
      return year(got.calls, now, zone);
    })()
      .then((d) => {
        yearHit = { at: Date.now(), data: d, pending: null };
        return d;
      })
      .catch((e) => {
        yearHit = { ...yearHit, pending: null };
        if (yearHit.data) return yearHit.data;
        throw e;
      });
    yearHit = { ...yearHit, pending };
    return pending;
  }

  // Today as it happens: read each time, one read at a time.
  let livePending: Promise<LiveInfo> | null = null;
  function liveData(): Promise<LiveInfo> {
    livePending ??= (async () => {
      const st = await settings();
      const zone = resolveDisplay(st.raw as never, options, st.from).timeZone;
      const now = clock();
      const got = await load(liveStart(now, zone));
      return live(got.calls, now, zone);
    })().finally(() => {
      livePending = null;
    });
    return livePending;
  }

  // ---- the daily digest: yesterday, once a day after digestTime ----
  const hook = validWebhook(options.digestWebhook) ? (options.digestWebhook as string) : "";
  const postAt = digestTime(options.digestTime);
  const digestFile = join(dirname(prefsPath), "digest.json");
  let digest = { lastSent: "", lastError: "", retryAt: 0 };
  try {
    digest = { ...digest, ...JSON.parse(readFileSync(digestFile, "utf8")) };
  } catch {
    // never sent
  }

  async function digestNow(): Promise<{ title: string; text: string }> {
    const st = await settings();
    const display = resolveDisplay(st.raw as never, options, st.from);
    const now = clock();
    const spec: RangeSpec = { preset: "yesterday" };
    const got = await load(earliestStart(now, display.timeZone, spec));
    const u = { ...aggregate(got.calls, { now, timeZone: display.timeZone, range: spec }), source: got.source, display, version: VERSION } as Usage;
    return digestText(u, display, await readPrefs());
  }

  async function postDigest(): Promise<void> {
    const { title, text } = await digestNow();
    await sendDigest(hook, title, text);
  }

  async function saveDigest() {
    await mkdir(dirname(digestFile), { recursive: true }).catch(() => {});
    await writeFile(digestFile, JSON.stringify({ lastSent: digest.lastSent, lastError: digest.lastError }), { mode: 0o600 }).catch(() => {});
  }

  let digestBusy = false;
  async function digestTick() {
    if (!hook || digestBusy) return;
    const st = await settings();
    const zone = resolveDisplay(st.raw as never, options, st.from).timeZone;
    const now = clock();
    const w = wall(now, zone);
    const hm = `${String(w.h).padStart(2, "0")}:${String(w.min).padStart(2, "0")}`;
    const today = dayKey(now, zone);
    if (hm < postAt || digest.lastSent === today || now < digest.retryAt) return;
    digestBusy = true;
    try {
      await postDigest();
      digest = { lastSent: today, lastError: "", retryAt: 0 };
    } catch (e) {
      // try again in 15 minutes; the reason shows on the page
      digest = { ...digest, lastError: (e as Error)?.message || String(e), retryAt: now + 15 * 60_000 };
      console.error(`[key-usage] daily digest failed: ${digest.lastError}`);
    } finally {
      digestBusy = false;
      await saveDigest();
    }
  }
  const digestTimer = hook ? setInterval(() => void digestTick().catch(() => {}), 60_000) : null;
  digestTimer?.unref?.();
  if (hook) setTimeout(() => void digestTick().catch(() => {}), 5_000).unref?.();

  const digestStatus = (): DigestStatus => ({ configured: Boolean(hook), platform: hook ? platformOf(hook) : "", time: postAt, lastSent: digest.lastSent, lastError: digest.lastError });

  async function readPrefs(): Promise<Prefs> {
    try {
      return cleanPrefs(JSON.parse(await readFile(prefsPath, "utf8")));
    } catch {
      return {};
    }
  }

  async function writePrefs(next: unknown): Promise<Prefs> {
    const merged = cleanPrefs({ ...(await readPrefs()), ...cleanPrefs(next) });
    await mkdir(dirname(prefsPath), { recursive: true });
    const tmp = `${prefsPath}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(merged, null, 2), { mode: 0o600 });
    await rename(tmp, prefsPath);
    return merged;
  }

  async function page(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const lang = String(url.searchParams.get("lang") || "en").slice(0, 12);
    const theme = url.searchParams.get("theme") === "dark" ? "dark" : "light";
    const vars = Object.entries(parseTokens(url.searchParams.get("tokens")))
      .map(([k, v]) => `--novadesk-${k}:${v}`)
      .join(";");
    let html = await readFile(join(dir, "index.html"), "utf8");
    html = html
      .replace(/<html lang="[^"]*"/, `<html lang="${esc(lang.toLowerCase().startsWith("zh") ? "zh-CN" : "en")}"`)
      .replace("<html", `<html data-theme="${theme}" class="${theme === "dark" ? "dark" : ""}" style="${esc(vars)}"`)
      .replace("<head>", `<head>\n<meta name="key-usage-token" content="${esc(token)}">\n<meta name="key-usage-lang" content="${esc(lang)}">\n<script src="./bridge.js"></script>`);
    const pub = publicOrigin(req);
    const own = `http://127.0.0.1:${boundPort} http://localhost:${boundPort}${pub && !pub.endsWith(`:${boundPort}`) ? ` ${pub}` : ""}`;
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy": `default-src 'self' ${own}; script-src 'self' ${own}; style-src 'self' 'unsafe-inline' ${own}; img-src 'self' data: ${own}; font-src 'self' data: ${own}; connect-src 'self' ${own}; base-uri 'none'; form-action 'none'`,
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    });
    res.end(req.method === "HEAD" ? undefined : html);
  }

  const handler = async (req: IncomingMessage, res: ServerResponse) => {
    try {
      if (!hostOK(req, boundPort, options)) {
        console.error(`[key-usage] refused Host ${JSON.stringify(req.headers.host)}; add it to the plugin's "allowHosts" option if it is yours`);
        return json(res, 403, { error: `invalid host ${req.headers.host}: add it to this plugin's "allowHosts" option` });
      }
      const url = new URL(req.url || "/", "http://127.0.0.1");
      const api = url.pathname.startsWith("/api/");
      if (api) cors(req, res);
      if (req.method === "OPTIONS" && api) {
        res.writeHead(204, { "Cache-Control": "no-store" });
        return res.end();
      }
      const writable = (req.method === "PUT" && url.pathname === "/api/prefs") || (req.method === "POST" && url.pathname === "/api/digest/test");
      if (req.method !== "GET" && req.method !== "HEAD" && !writable) return json(res, 405, { error: "method not allowed" });

      if (url.pathname === "/healthz") return json(res, 200, { ok: true, name: PLUGIN_NAME, version: VERSION, build: buildId(dir) });
      if (url.pathname === "/" || url.pathname === "/index.html") {
        if (!originOK(req, boundPort)) return json(res, 403, { error: "invalid origin" });
        return await page(req, res, url);
      }
      if (url.pathname === "/bridge.js") {
        res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-cache" });
        return res.end(req.method === "HEAD" ? undefined : BRIDGE);
      }

      if (api) {
        if (!originOK(req, boundPort)) return json(res, 403, { error: "invalid origin" });
        const given = req.headers["x-key-usage-token"] || url.searchParams.get("token");
        if (given !== token) return json(res, 401, { error: "missing or invalid token" });
        const spec = parseRange({ range: url.searchParams.get("range"), from: url.searchParams.get("from"), to: url.searchParams.get("to") });
        const fresh = url.searchParams.get("fresh") === "1";
        if (url.pathname === "/api/usage") return json(res, 200, await data(spec, fresh, parseFilter(url.searchParams)));
        if (url.pathname === "/api/year") return json(res, 200, await yearData(fresh));
        if (url.pathname === "/api/digest") return json(res, 200, digestStatus());
        if (url.pathname === "/api/digest/preview") return json(res, 200, await digestNow());
        if (url.pathname === "/api/digest/test") {
          if (!hook) return json(res, 400, { ok: false, error: "no digestWebhook option" });
          try {
            await postDigest();
            digest = { ...digest, lastError: "" };
            return json(res, 200, { ok: true });
          } catch (e) {
            digest = { ...digest, lastError: (e as Error)?.message || String(e) };
            return json(res, 200, { ok: false, error: digest.lastError });
          } finally {
            await saveDigest();
          }
        }
        if (url.pathname === "/api/live") return json(res, 200, await liveData());
        if (url.pathname === "/api/prefs") {
          if (req.method === "PUT") {
            let body: unknown;
            try {
              body = JSON.parse(await readBody(req));
            } catch {
              return json(res, 400, { error: "invalid JSON" });
            }
            return json(res, 200, await writePrefs(body));
          }
          return json(res, 200, await readPrefs());
        }
        if (url.pathname === "/api/export.csv") {
          const q = url.searchParams.get("dim") as Dim;
          const dim: Dim = (DIMS as readonly string[]).includes(q) ? q : "key";
          const body = tableCSV(await data(spec, false, parseFilter(url.searchParams)), dim);
          res.writeHead(200, {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": `attachment; filename="novadesk-key-usage-${dim}-${new Date().toISOString().slice(0, 10)}.csv"`,
            "Cache-Control": "no-store",
          });
          return res.end(body);
        }
        return json(res, 404, { error: "not found" });
      }

      // the built page's own files
      const rel = normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, "");
      const file = join(dir, rel);
      if (!rel || rel.includes("..") || !file.startsWith(dir + sep) || !existsSync(file)) return json(res, 404, { error: "not found" });
      const body = await readFile(file);
      // A module script is always fetched in CORS mode, and the page in
      // NovaDesk's sandboxed frame has an opaque origin ("null"): let it load
      // the page's own built files, which hold no data.
      if (req.headers.origin === "null") {
        res.setHeader("Access-Control-Allow-Origin", "null");
        res.setHeader("Vary", "Origin");
      }
      res.writeHead(200, {
        "Content-Type": TYPES[extname(file)] || "application/octet-stream",
        "Content-Length": body.length,
        "Cache-Control": "no-cache",
        "X-Content-Type-Options": "nosniff",
      });
      return res.end(req.method === "HEAD" ? undefined : body);
    } catch (e) {
      return json(res, 500, { error: (e as Error)?.message || "key usage failed" });
    }
  };

  const bind = () =>
    new Promise<Server>((resolve, reject) => {
      const s = createServer(handler);
      s.once("error", reject);
      s.once("listening", () => {
        s.off("error", reject);
        resolve(s);
      });
      s.listen(requestedPort, "127.0.0.1");
    });

  const stop = (s: Server) =>
    new Promise<void>((resolve) => {
      s.close(() => resolve());
      s.closeIdleConnections?.();
    });

  // A host on its way out (NovaDesk's rolling update) can hold the port for a
  // moment. Wait for it; a live copy of this very build is good enough, but
  // keep trying to take the port over so the page survives that copy leaving.
  let server: Server | null = null;
  for (let attempt = 0; attempt < 16 && !server; attempt += 1) {
    try {
      server = await bind();
    } catch (e) {
      if ((e as NodeJS.ErrnoException)?.code !== "EADDRINUSE") throw e;
      const running = await probe(requestedPort);
      if (running && running.build === buildId(dir)) {
        let stopped = false;
        let taken: Server | null = null;
        void (async () => {
          while (!stopped && !taken) {
            await new Promise((r) => setTimeout(r, 1000));
            try {
              taken = await bind();
              if (stopped) await stop(taken);
            } catch (err) {
              if ((err as NodeJS.ErrnoException)?.code !== "EADDRINUSE") return;
            }
          }
        })();
        return { port: requestedPort, token: "", reused: true, close: async () => { stopped = true; if (taken) await stop(taken); } };
      }
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  if (!server) throw new Error(`port ${requestedPort} is in use by something else; set this plugin's "port" option`);
  const addr = server.address();
  boundPort = typeof addr === "object" && addr ? addr.port : requestedPort;
  if (!options.load) void refresh({ preset: "today" }).catch(() => {});
  const s = server;
  return {
    port: boundPort,
    token,
    close: () => {
      if (digestTimer) clearInterval(digestTimer);
      return stop(s);
    },
  };
}
