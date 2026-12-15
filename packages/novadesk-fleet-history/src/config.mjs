// Paths, options, credentials, identity and log redaction.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

export const PLUGIN_ID = "novadesk-fleet-history";
// The version lives only in package.json.
export const VERSION = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
export const DATA_DIR_ENV = "NOVADESK_FLEET_HISTORY_DATA_DIR";
export const TOKEN_ENV = "NOVADESK_FLEET_HISTORY_GITHUB_TOKEN";

export const DEFAULTS = Object.freeze({
  role: "reporter", // "reporter" | "aggregator" | "both"
  repo: "", // "owner/name"; empty = keep everything local only
  branch: "main",
  prefix: "archive",
  deviceName: "",
  intervalMinutes: 10,
  staleHours: 6,
  port: 18795,
  timeZone: "", // IANA zone for day buckets on the page; "" = host zone
  dataDir: "",
  // Gateway client host name -> device name, for machines whose forwarded calls carry a
  // host name that differs from their deviceName. Unmatched hosts are listed as colleagues.
  hostAliases: {},
  // Set by the page's setup screen once someone has picked a role there.
  setupDone: false,
  // Page language: "" follows novadesk's, or "en" | "zh" | "zh-TW".
  language: "",
});

const REPO_RE = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
const BRANCH_RE = /^[A-Za-z0-9._/-]{1,128}$/;
const SEGMENT_RE = /^[A-Za-z0-9._-]+$/;
export const DEVICE_ID_RE = /^[0-9a-f]{8,64}$/;

export function normalizeOptions(raw = {}) {
  const o = { ...DEFAULTS };
  const src = raw && typeof raw === "object" ? raw : {};
  if (["reporter", "aggregator", "both"].includes(src.role)) o.role = src.role;
  if (typeof src.repo === "string" && REPO_RE.test(src.repo.trim())) o.repo = src.repo.trim();
  if (typeof src.branch === "string" && BRANCH_RE.test(src.branch.trim())) o.branch = src.branch.trim();
  if (typeof src.prefix === "string") {
    const p = src.prefix.trim().replace(/^\/+|\/+$/g, "");
    if (p && p.split("/").every((s) => SEGMENT_RE.test(s) && s !== "." && s !== "..")) o.prefix = p;
  }
  if (typeof src.deviceName === "string") o.deviceName = src.deviceName.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 64);
  const iv = Number(src.intervalMinutes);
  if (Number.isFinite(iv) && iv >= 1 && iv <= 1440) o.intervalMinutes = iv;
  const st = Number(src.staleHours);
  if (Number.isFinite(st) && st > 0 && st <= 24 * 90) o.staleHours = st;
  const port = Number(src.port);
  if (Number.isInteger(port) && port >= 1024 && port <= 65535) o.port = port;
  if (typeof src.timeZone === "string" && src.timeZone.trim()) {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: src.timeZone.trim() });
      o.timeZone = src.timeZone.trim();
    } catch { /* invalid zone: keep host zone */ }
  }
  if (typeof src.dataDir === "string") o.dataDir = src.dataDir.trim();
  o.setupDone = src.setupDone === true;
  if (["en", "zh", "zh-TW"].includes(src.language)) o.language = src.language;
  o.hostAliases = {};
  if (src.hostAliases && typeof src.hostAliases === "object" && !Array.isArray(src.hostAliases)) {
    const clean = (v) => String(v).replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 64);
    for (const [k, v] of Object.entries(src.hostAliases).slice(0, 100)) {
      if (typeof v === "string" && clean(k) && clean(v)) o.hostAliases[clean(k).toLowerCase()] = clean(v);
    }
  }
  return o;
}

export const isReporter = (o) => o.role === "reporter" || o.role === "both";
export const isAggregator = (o) => o.role === "aggregator" || o.role === "both";

/**
 * Remember the role this machine runs in (<dataDir>/role.json) and log each change,
 * so a switch made on the page leaves a trace. Returns { role, since, history }.
 */
export function recordRole(dataDir, role, log = () => {}, now = () => new Date()) {
  const file = path.join(dataDir, "role.json");
  const saved = readJson(file);
  if (saved && saved.role === role && typeof saved.since === "string") return saved;
  const from = saved && typeof saved.role === "string" ? saved.role : null;
  const at = now().toISOString();
  const history = (Array.isArray(saved?.history) ? saved.history : []).slice(-19);
  const out = { role, since: at, history: [...history, { at, from, to: role }] };
  try {
    ensureDir(dataDir);
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(out, null, 1) + "\n");
    fs.renameSync(tmp, file);
  } catch { /* a read-only data dir only loses the record */ }
  log(from ? `role ${from} -> ${role}` : `role set to ${role}`);
  return out;
}

export function resolveNovaDeskConfigDir(env = process.env, home = os.homedir()) {
  if (env.NOVADESK_CONFIG_DIR && env.NOVADESK_CONFIG_DIR.trim()) return path.resolve(env.NOVADESK_CONFIG_DIR.trim());
  if (env.XDG_CONFIG_HOME && env.XDG_CONFIG_HOME.trim()) return path.resolve(env.XDG_CONFIG_HOME.trim(), "novadesk");
  return path.resolve(home, ".config", "novadesk");
}

export function resolveDataDir(optionDir = "", env = process.env, home = os.homedir(), platform = process.platform) {
  if (env[DATA_DIR_ENV] && env[DATA_DIR_ENV].trim()) return path.resolve(env[DATA_DIR_ENV].trim());
  if (optionDir) return path.resolve(optionDir);
  if (platform === "win32") {
    const base = env.LOCALAPPDATA && env.LOCALAPPDATA.trim() ? env.LOCALAPPDATA.trim() : path.join(home, "AppData", "Local");
    return path.resolve(base, PLUGIN_ID);
  }
  if (env.XDG_DATA_HOME && env.XDG_DATA_HOME.trim()) return path.resolve(env.XDG_DATA_HOME.trim(), PLUGIN_ID);
  return path.resolve(home, ".local", "share", PLUGIN_ID);
}

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

/**
 * novadesk's own look settings from its settings.json: "noBird" keeps the bird off loading
 * skeletons, "reduceMotion" stills animations, "chineseUnits" shortens counts to 万 and 亿.
 * Read per page so a change shows on the next click.
 */
export function readLook(configDir) {
  const s = configDir ? readJson(path.join(configDir, "settings.json")) : null;
  return { noBird: !!(s && s.noBird === true), reduceMotion: !!(s && s.reduceMotion === true), chineseUnits: !!(s && s.chineseUnits === true) };
}

/** GitHub token from env or or <dataDir>/credentials.json ({"githubToken": "..."}). Never from options. */
export function readToken(dataDir, env = process.env) {
  if (env[TOKEN_ENV] && env[TOKEN_ENV].trim()) return env[TOKEN_ENV].trim();
  const c = readJson(path.join(dataDir, "credentials.json"));
  const t = c && typeof c.githubToken === "string" ? c.githubToken.trim() : "";
  return t;
}

// A GitHub token is one word of 20 to 255 printable characters.
export const TOKEN_RE = /^[\x21-\x7e]{20,255}$/;

/**
 * The setup screen can only reach the plugin through its options, so a token pasted there
 * arrives as options.githubToken. Move it into credentials.json at once; the setup screen
 * then saves the options again without it. Returns "saved", "invalid" or "" (none given).
 */
export function adoptToken(dataDir, rawOptions) {
  const v = rawOptions && typeof rawOptions.githubToken === "string" ? rawOptions.githubToken.trim() : "";
  if (!v) return "";
  if (!TOKEN_RE.test(v)) return "invalid";
  writeToken(dataDir, v);
  return "saved";
}

/** Write credentials with owner-only permissions (POSIX). Used by the setup screen (via adoptToken), the CLI helper and tests. */
/** Choices made on the page that should outlast it (e.g. { tokenCache: true }), in <dataDir>/page.json. */
export function readPagePrefs(dataDir) {
  const s = readJson(path.join(dataDir, "page.json"));
  // units: only there when picked to differ from novadesk's own "Number units" setting.
  return { tokenCache: !!(s && s.tokenCache === true), ...(s && ["zh", "en"].includes(s.units) ? { units: s.units } : {}) };
}

export function writePagePrefs(dataDir, prefs) {
  ensureDir(dataDir);
  const file = path.join(dataDir, "page.json");
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(prefs) + "\n");
  fs.renameSync(tmp, file);
}

export function writeToken(dataDir, token) {
  ensureDir(dataDir);
  const file = path.join(dataDir, "credentials.json");
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ githubToken: token }) + "\n", { mode: 0o600 });
  fs.renameSync(tmp, file);
  if (process.platform !== "win32") fs.chmodSync(file, 0o600);
}

/**
 * This machine's novadesk computer id and name, read-only from usage-computer.json.
 * Falls back to a random id persisted in the plugin's own data dir.
 */
export function resolveIdentity({ configDir, dataDir, deviceName = "" }) {
  const c = readJson(path.join(configDir, "usage-computer.json"));
  let id = c && typeof c.id === "string" ? c.id.trim().toLowerCase() : "";
  let name = c && typeof c.name === "string" ? c.name.trim() : "";
  let source = "novadesk";
  if (!DEVICE_ID_RE.test(id)) {
    source = "fallback";
    const f = path.join(dataDir, "identity.json");
    const saved = readJson(f);
    id = saved && DEVICE_ID_RE.test(saved.id || "") ? saved.id : crypto.randomBytes(8).toString("hex");
    if (!saved) {
      ensureDir(dataDir);
      fs.writeFileSync(f, JSON.stringify({ id }) + "\n");
    }
  }
  if (!name) name = os.hostname();
  return { id, name: deviceName || name, source };
}

export function resolveGatewayBase({ configDir, env = process.env }) {
  const loop = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);
  const raw = env.NOVADESK_ADDR && env.NOVADESK_ADDR.trim();
  if (raw) {
    try {
      const u = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `http://${raw}`);
      if (u.hostname === "0.0.0.0" || u.hostname === "[::]") u.hostname = "127.0.0.1";
      if (loop.has(u.hostname)) return u.origin;
    } catch { /* fall through */ }
  }
  const s = readJson(path.join(configDir, "settings.json"));
  const port = s && Number(s.port);
  if (Number.isInteger(port) && port > 0 && port < 65536) return `http://127.0.0.1:${port}`;
  return "http://127.0.0.1:3425";
}

const SECRET_RE = /\b(github_pat_[A-Za-z0-9_]+|gh[pousr]_[A-Za-z0-9]{20,})\b/g;
export function redact(text) {
  return String(text ?? "").replace(SECRET_RE, "***");
}
