import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { hashSecret } from "./config.mjs";

export const T3_SOURCE_ID = "novadesk-quotas";
export const T3_CODEX_HTTP_SOURCE_ID = "novadesk-codex-quotas";
export const T3_CODEX_HTTP_PATH = "/v1/t3/codex-quotas";
export const T3_CODEX_LABEL = "Codex";
export const T3_CLAUDE_HTTP_SOURCE_ID = "novadesk-claude-quotas";
export const T3_CLAUDE_HTTP_PATH = "/v1/t3/claude-quotas";
export const T3_CLAUDE_LABEL = "Claude";
export const T3_ANTIGRAVITY_HTTP_SOURCE_ID = "novadesk-antigravity-quotas";
export const T3_ANTIGRAVITY_HTTP_PATH = "/v1/t3/antigravity-quotas";
export const T3_ANTIGRAVITY_LABEL = "Antigravity";
export const T3_GROK_HTTP_SOURCE_ID = "novadesk-grok-quotas";
export const T3_GROK_HTTP_PATH = "/v1/t3/grok-quotas";
export const T3_GROK_LABEL = "Grok";
export const T3_HTTP_SOURCE_ID = "novadesk-http-quotas";
export const T3_HTTP_PATH = "/v1/t3/http-quotas";
export const T3_DEFAULT_LABEL = "NovaDesk";

export const MANAGED_SOURCE_ORDER = [
  T3_SOURCE_ID,
  T3_CODEX_HTTP_SOURCE_ID,
  T3_CLAUDE_HTTP_SOURCE_ID,
  T3_ANTIGRAVITY_HTTP_SOURCE_ID,
  T3_GROK_HTTP_SOURCE_ID,
  T3_HTTP_SOURCE_ID,
];

// Exact marker T3 Code writes into settings.json after moving a literal secret
// into its encrypted ServerSecretStore (apps/server/src/settingsSecrets.ts).
export const T3_SECRET_REDACTED = "\u2022\u2022\u2022\u2022\u2022\u2022";

const CANONICAL_TO_T3_DRIVER = {
  codex: "codex",
  claude: "claudeAgent",
  antigravity: "antigravity",
  grok: "grok",
};

const DRIVER_DEFAULT_LABELS = {
  codex: "Codex",
  claudeAgent: "Claude",
  antigravity: "Antigravity",
  grok: "Grok",
  cursor: "Cursor",
  opencode: "OpenCode",
  pi: "Pi",
  muse: "Muse Code",
};

const GENERIC_INSTANCE_TOKENS = new Set([
  "antigravity",
  "agy",
  "claude",
  "claudeagent",
  "codex",
  "chatgpt",
  "grok",
  "xai",
  "bridge",
  "cli",
  "google",
  "account",
  "accounts",
  "default",
  "from",
  "ram",
  "pro",
  "ultra",
  "plus",
  "max",
  "team",
  "free",
  "gmail",
  "com",
  "net",
  "org",
  "cn",
  "io",
]);

export function isT3SecretReference(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value) && typeof value.provider === "string");
}

export function isT3ManagedSecret(value) {
  return value === T3_SECRET_REDACTED || isT3SecretReference(value);
}

/**
 * Resolve T3 Code's settings.json path identically to NovaDesk's internal/appdir/t3code.go:
 *   $T3CODE_HOME (expanding leading ~) else ~/.t3, then userdata/settings.json.
 */
export function resolveT3SettingsPath(env = process.env, home = os.homedir()) {
  const raw = String(env?.T3CODE_HOME || "").trim();
  let base;
  if (!raw) {
    base = path.join(home, ".t3");
  } else if (raw === "~") {
    base = home;
  } else if (raw.startsWith("~/") || raw.startsWith("~\\")) {
    base = path.join(home, raw.slice(2));
  } else {
    base = raw;
  }
  return path.join(base, "userdata", "settings.json");
}

export function readT3SettingsSnapshot(settingsPath) {
  return readSettingsObject(settingsPath);
}

function readSettingsObject(settingsPath) {
  if (!settingsPath || !fs.existsSync(settingsPath)) {
    return { exists: false, data: null, error: "" };
  }
  try {
    const raw = fs.readFileSync(settingsPath, "utf8");
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { exists: true, data: null, error: "T3 Code settings.json 格式异常（非 JSON 对象）" };
    }
    return { exists: true, data: parsed, error: "" };
  } catch (err) {
    return { exists: true, data: null, error: `解析 T3 Code settings.json 失败：${err?.message || err}` };
  }
}

function writeSettingsAtomic(settingsPath, data) {
  let mode = 0o600;
  try {
    mode = fs.statSync(settingsPath).mode & 0o777;
  } catch { /* default 0600 */ }
  fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
  const tmp = `${settingsPath}.novadesk-quotas.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", { mode });
  fs.renameSync(tmp, settingsPath);
}

/**
 * Detect whether NovaDesk's short-lived CLI (`ServePages(false)`) moved our plugin
 * onto a temporary ephemeral port so it wouldn't collide with the main NovaDesk app.
 */
export function isEphemeralCliPort({ configDir, runningPort, defaultPort = 3478 }) {
  if (!configDir || !Number.isInteger(runningPort) || runningPort <= 0) return false;
  const pluginsPath = path.join(configDir, "plugins.json");
  if (!fs.existsSync(pluginsPath)) return false;
  try {
    const parsed = JSON.parse(fs.readFileSync(pluginsPath, "utf8"));
    const list = Array.isArray(parsed?.plugins) ? parsed.plugins : [];
    const entry =
      list.find((e) => String(e?.spec || "").toLowerCase().includes("novadesk-t3code-quotas-plus")) ||
      list.find((e) => String(e?.spec || "").toLowerCase().includes("novadesk-t3code-quotas"));
    if (!entry) return false;
    const savedPortRaw = Number(entry?.options?.port);
    const expectedPort =
      Number.isInteger(savedPortRaw) && savedPortRaw >= 1 && savedPortRaw <= 65535
        ? savedPortRaw
        : defaultPort;
    return runningPort !== expectedPort;
  } catch {
    return false;
  }
}

function keyMatchesEntry(entry, managementKey, lastWiredKeyHash) {
  if (!entry || typeof entry !== "object") return false;
  if (entry.managementKey === managementKey) return true;
  if (isT3ManagedSecret(entry.managementKey)) {
    if (!lastWiredKeyHash) return true;
    return lastWiredKeyHash === hashSecret(managementKey);
  }
  return false;
}

/**
 * List all `providerInstances` configured in T3 Code's settings.json,
 * with enabled instances sorted first and friendly fallback display names.
 */
export function listT3ProviderInstances({ settingsPath } = {}) {
  if (!settingsPath) return [];
  const { exists, data } = readSettingsObject(settingsPath);
  if (!exists || !data || !data.providerInstances || typeof data.providerInstances !== "object") {
    return [];
  }
  const enabled = [];
  const disabled = [];
  for (const [id, inst] of Object.entries(data.providerInstances)) {
    if (!inst || typeof inst !== "object" || typeof inst.driver !== "string") continue;
    const custom = typeof inst.displayName === "string" && inst.displayName.trim() ? inst.displayName.trim() : "";
    const displayName = custom || DRIVER_DEFAULT_LABELS[inst.driver] || id;
    const usageAccess = typeof inst.usageAccess === "string" ? inst.usageAccess.trim() : "";
    const entry = {
      id,
      driver: inst.driver,
      displayName,
      hasCustomName: Boolean(custom && custom !== id),
      enabled: inst.enabled !== false,
      usageAccess,
      // T3 Code v0.1.16+ natively reads Antigravity quotas (including macOS Keychain sign-ins)
      // via `agy usage --json` whenever usageAccess is allowed.
      nativeUsageEnabled:
        inst.driver === "antigravity" && inst.enabled !== false && usageAccess === "allowed",
    };
    if (entry.enabled) enabled.push(entry);
    else disabled.push(entry);
  }
  return [...enabled, ...disabled];
}

/**
 * List all Antigravity `providerInstances` configured in T3 Code's settings.json.
 */
export function listAntigravityInstances({ settingsPath } = {}) {
  return listT3ProviderInstances({ settingsPath }).filter((i) => i.driver === "antigravity");
}

function extractTokens(text) {
  return String(text || "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3 && !GENERIC_INSTANCE_TOKENS.has(t) && !/^\d+$/.test(t));
}

function extractAccountMatchTokens(item) {
  const primary = [];
  const secondary = [];
  const pushFrom = (raw) => {
    const s = String(raw || "").trim();
    if (!s) return;
    const at = s.indexOf("@");
    if (at > 0) {
      primary.push(...extractTokens(s.slice(0, at)));
      secondary.push(...extractTokens(s.slice(at + 1)));
    } else {
      primary.push(...extractTokens(s));
    }
  };
  pushFrom(item?.quota?.user);
  pushFrom(item?.quota?.alias);
  pushFrom(item?.displayLabel);
  return {
    primary: [...new Set(primary)],
    secondary: [...new Set(secondary)],
  };
}

function instanceMatchesToken(inst, token) {
  // Prefer custom displayName alone when set: T3 Code keeps the initial `instanceId`
  // slug forever even after the user renames the instance or logs into a different account.
  const customName =
    typeof inst.displayName === "string" &&
    inst.displayName.trim() &&
    inst.displayName !== inst.id &&
    inst.displayName !== DRIVER_DEFAULT_LABELS[inst.driver]
      ? inst.displayName.trim()
      : inst.id;
  const haystack = String(customName || "").toLowerCase();
  const parts = haystack.split(/[^a-z0-9]+/).filter(Boolean);
  if (parts.includes(token)) return true;
  if (token.length >= 4 && haystack.includes(token)) return true;
  return false;
}

/**
 * Resolve which T3 Code `providerInstanceId` a T3-canonical quota account (`codex`, `claude`,
 * `antigravity`, `grok`) should bind to for Thread Details top-right quota bars.
 */
export function resolveProviderAccountInstanceId({
  item,
  canonical = item?.canonical || "",
  instances = [],
  configuredInstanceId = "auto",
  instanceBindings = {},
} = {}) {
  const map = instanceBindings && typeof instanceBindings === "object" ? instanceBindings : {};
  const candidateKeys = [
    ...(item?.key ? [item.key] : []),
    ...(Array.isArray(item?.memberKeys) ? item.memberKeys : []),
    ...(canonical ? [`provider:${canonical}`] : []),
  ];
  const explicitChoices = [];
  for (const k of candidateKeys) {
    const v = typeof map[k] === "string" ? map[k].trim() : "";
    if (!v || v.toLowerCase() === "auto") continue;
    explicitChoices.push(v);
  }
  if (explicitChoices.length > 0) {
    const unique = [...new Set(explicitChoices)];
    if (unique.length === 1) {
      const chosen = unique[0];
      return chosen.toLowerCase() === "none" || chosen === "-" ? "" : chosen;
    }
    return "";
  }

  if (canonical === "antigravity") {
    const rawGlobal = String(configuredInstanceId ?? "auto").trim();
    const lowerGlobal = rawGlobal.toLowerCase();
    if (lowerGlobal === "none" || rawGlobal === "-") return "";
    if (rawGlobal && lowerGlobal !== "auto") return rawGlobal;
  }

  const expectedDriver = CANONICAL_TO_T3_DRIVER[canonical];
  const list = (Array.isArray(instances) ? instances : []).filter(
    (i) => i && (!expectedDriver || !i.driver || i.driver === expectedDriver),
  );
  const enabled = list.filter((i) => i.enabled !== false);
  // Avoid duplicating T3 Code v0.1.16+'s native Antigravity Thread Details section in auto mode
  // when the instance already has native usage reading enabled (explicit manual bindings still work).
  const autoCandidates =
    canonical === "antigravity" ? enabled.filter((i) => !i.nativeUsageEnabled) : enabled;
  const pool =
    autoCandidates.length > 0
      ? autoCandidates
      : canonical === "antigravity" && enabled.length === 0
        ? list
        : [];
  if (pool.length === 0) return "";
  if (pool.length === 1) return pool[0].id;

  const { primary, secondary } = extractAccountMatchTokens(item);
  for (const tokens of [primary, secondary]) {
    if (tokens.length === 0) continue;
    const matched = pool.filter((inst) => tokens.some((tok) => instanceMatchesToken(inst, tok)));
    if (matched.length === 1) {
      return matched[0].id;
    }
  }
  return "";
}

/**
 * Backward-compatible wrapper for Antigravity account instance resolution.
 */
export function resolveAccountAntigravityInstanceId({
  item,
  instances = [],
  configuredInstanceId = "auto",
  instanceMap = {},
} = {}) {
  return resolveProviderAccountInstanceId({
    item,
    canonical: "antigravity",
    instances,
    configuredInstanceId,
    instanceBindings: instanceMap,
  });
}

/**
 * Resolve `providerInstanceId` for a non-native NovaDesk provider/account (e.g. `ram/devin` -> `claudeAgent`).
 */
export function resolveOtherProviderInstanceId({
  providerId = "",
  accountKey = "",
  instanceBindings = {},
} = {}) {
  const map = instanceBindings && typeof instanceBindings === "object" ? instanceBindings : {};
  const provKey = `other-provider:${String(providerId || "").trim().toLowerCase()}`;
  for (const k of [accountKey, provKey]) {
    if (!k) continue;
    const raw = typeof map[k] === "string" ? map[k].trim() : "";
    if (!raw || raw.toLowerCase() === "auto") continue;
    if (raw.toLowerCase() === "none" || raw === "-") return "";
    return raw;
  }
  return "";
}

/**
 * Legacy helper returning the primary/default Antigravity `providerInstanceId`.
 */
export function resolveAntigravityInstanceId({ settingsPath, configuredInstanceId = "auto" } = {}) {
  const raw = String(configuredInstanceId ?? "auto").trim();
  const lower = raw.toLowerCase();
  if (lower === "none" || raw === "-") return "";
  if (raw && lower !== "auto") return raw;
  const instances = listAntigravityInstances({ settingsPath });
  return instances[0]?.id || "";
}

function buildActiveSourceSpecs({
  url,
  label = T3_DEFAULT_LABEL,
  codexLabel = T3_CODEX_LABEL,
  claudeLabel = T3_CLAUDE_LABEL,
  antigravityLabel = T3_ANTIGRAVITY_LABEL,
  grokLabel = T3_GROK_LABEL,
  enableCliproxy = true,
  enableCodexHttp = false,
  enableClaudeHttp = false,
  enableAntigravityHttp = true,
  enableGrokHttp = false,
  enableOtherHttp = true,
}) {
  return [
    {
      id: T3_SOURCE_ID,
      enabledByPlugin: Boolean(enableCliproxy),
      kind: "cliproxy",
      url,
      defaultLabel: label,
    },
    {
      id: T3_CODEX_HTTP_SOURCE_ID,
      enabledByPlugin: Boolean(enableCodexHttp),
      kind: "http",
      url: `${url}${T3_CODEX_HTTP_PATH}`,
      defaultLabel: codexLabel,
    },
    {
      id: T3_CLAUDE_HTTP_SOURCE_ID,
      enabledByPlugin: Boolean(enableClaudeHttp),
      kind: "http",
      url: `${url}${T3_CLAUDE_HTTP_PATH}`,
      defaultLabel: claudeLabel,
    },
    {
      id: T3_ANTIGRAVITY_HTTP_SOURCE_ID,
      enabledByPlugin: Boolean(enableAntigravityHttp),
      kind: "http",
      url: `${url}${T3_ANTIGRAVITY_HTTP_PATH}`,
      defaultLabel: antigravityLabel,
    },
    {
      id: T3_GROK_HTTP_SOURCE_ID,
      enabledByPlugin: Boolean(enableGrokHttp),
      kind: "http",
      url: `${url}${T3_GROK_HTTP_PATH}`,
      defaultLabel: grokLabel,
    },
    {
      id: T3_HTTP_SOURCE_ID,
      enabledByPlugin: Boolean(enableOtherHttp),
      kind: "http",
      url: `${url}${T3_HTTP_PATH}`,
      defaultLabel: label,
    },
  ];
}

function checkCanonicalOrder(sources, activeIds) {
  if (!sources || activeIds.length <= 1) return true;
  const keys = Object.keys(sources);
  let prevIdx = -1;
  for (const id of activeIds) {
    const idx = keys.indexOf(id);
    if (idx === -1) return false;
    if (idx < prevIdx) return false;
    prevIdx = idx;
  }
  return true;
}

/**
 * Inspect whether T3 Code's settings.json contains this plugin's managed quota sources
 * and distinguish: connected, disabled, URL/key/order drift, or absent.
 */
export function inspectT3CodeHub({
  settingsPath,
  url,
  managementKey,
  lastWiredKeyHash = "",
  enableCliproxy = true,
  enableCodexHttp = false,
  enableClaudeHttp = false,
  enableAntigravityHttp = true,
  enableGrokHttp = false,
  enableOtherHttp = true,
}) {
  const empty = {
    settingsPath: settingsPath || "",
    exists: false,
    wired: false,
    upToDate: false,
    disabledInT3: false,
    secretManagedByT3: false,
    urlMatches: false,
    keyMatches: false,
    agyHttpWired: false,
    agyHttpUpToDate: false,
    agyHttpDisabledInT3: false,
    httpWired: false,
    httpUpToDate: false,
    httpDisabledInT3: false,
    httpUrlMatches: false,
    httpKeyMatches: false,
    detectedAntigravityInstanceId: "",
    error: "",
  };
  if (!settingsPath) return empty;
  const { exists, data, error } = readSettingsObject(settingsPath);
  if (!exists || !data) {
    return { ...empty, settingsPath, exists, error };
  }

  const detectedAntigravityInstanceId = resolveAntigravityInstanceId({
    settingsPath,
    configuredInstanceId: "auto",
  });
  const sources = data.usageLimitSources;
  const hasSources = Boolean(sources && typeof sources === "object" && !Array.isArray(sources));
  const specs = buildActiveSourceSpecs({
    url,
    enableCliproxy,
    enableCodexHttp,
    enableClaudeHttp,
    enableAntigravityHttp,
    enableGrokHttp,
    enableOtherHttp,
  });

  const statuses = specs.map((spec) => {
    const entry = hasSources && sources[spec.id] && typeof sources[spec.id] === "object" ? sources[spec.id] : null;
    const present = Boolean(entry);
    const disabled = present ? entry.enabled === false : false;
    const urlOk = present ? entry.kind === spec.kind && entry.url === spec.url : false;
    const keyOk = present ? keyMatchesEntry(entry, managementKey, lastWiredKeyHash) : false;
    const managed = present && isT3ManagedSecret(entry.managementKey);
    const ok = spec.enabledByPlugin ? present && urlOk && keyOk && !disabled : !present;
    return { ...spec, entry, present, disabled, urlOk, keyOk, managed, ok };
  });

  const anyWired = statuses.some((s) => s.present);
  if (!anyWired) {
    return { ...empty, settingsPath, exists: true, detectedAntigravityInstanceId };
  }

  const activeSpecs = statuses.filter((s) => s.enabledByPlugin);
  const orderOk = checkCanonicalOrder(
    sources,
    activeSpecs.map((s) => s.id),
  );
  const byId = Object.fromEntries(statuses.map((s) => [s.id, s]));
  const agy = byId[T3_ANTIGRAVITY_HTTP_SOURCE_ID];
  const oth = byId[T3_HTTP_SOURCE_ID];
  const cli = byId[T3_SOURCE_ID];

  return {
    settingsPath,
    exists: true,
    wired: true,
    upToDate: statuses.every((s) => s.ok) && orderOk,
    disabledInT3: activeSpecs.some((s) => s.disabled),
    secretManagedByT3: statuses.some((s) => s.managed),
    urlMatches: activeSpecs.length > 0 && activeSpecs.every((s) => s.urlOk),
    keyMatches: activeSpecs.length > 0 && activeSpecs.every((s) => s.keyOk),
    agyHttpWired: agy.present,
    agyHttpUpToDate: agy.ok,
    agyHttpDisabledInT3: agy.disabled,
    httpWired: oth.present,
    httpUpToDate: oth.ok,
    httpDisabledInT3: oth.disabled,
    httpUrlMatches: oth.urlOk,
    httpKeyMatches: oth.keyOk,
    detectedAntigravityInstanceId,
    label: cli.present && typeof cli.entry.label === "string" ? cli.entry.label : T3_DEFAULT_LABEL,
    error: "",
  };
}

function buildSyncedSourceEntry({
  prev,
  kind,
  url,
  managementKey,
  lastWiredKeyHash,
  forceKey,
  forceEnable,
  defaultLabel,
}) {
  const keptLabel =
    prev && typeof prev.label === "string" && prev.label.trim()
      ? prev.label.trim()
      : defaultLabel;
  const enabled = forceEnable
    ? true
    : prev && typeof prev.enabled === "boolean"
      ? prev.enabled
      : true;
  const prevHasManagedSecret = prev ? isT3ManagedSecret(prev.managementKey) : false;
  const keyAlreadySynced = prev ? keyMatchesEntry(prev, managementKey, lastWiredKeyHash) : false;
  const nextKeyValue =
    !forceKey && prevHasManagedSecret && keyAlreadySynced ? prev.managementKey : managementKey;

  const nextEntry = {
    kind,
    label: keptLabel,
    url,
    managementKey: nextKeyValue,
    enabled,
  };

  const same = Boolean(
    prev &&
      prev.kind === nextEntry.kind &&
      prev.label === nextEntry.label &&
      prev.url === nextEntry.url &&
      prev.enabled === nextEntry.enabled &&
      JSON.stringify(prev.managementKey) === JSON.stringify(nextEntry.managementKey),
  );

  return { nextEntry, same, enabled, keyAlreadySynced };
}

/**
 * Register, reorder, or prune managed quota sources in T3 Code's settings.json.
 * Canonical top-to-bottom order: Codex -> Claude -> Antigravity -> Grok -> NovaDesk.
 */
export function syncT3CodeHub({
  settingsPath,
  url,
  managementKey,
  lastWiredKeyHash = "",
  forceKey = false,
  forceEnable = false,
  label = T3_DEFAULT_LABEL,
  codexLabel = T3_CODEX_LABEL,
  claudeLabel = T3_CLAUDE_LABEL,
  antigravityLabel = T3_ANTIGRAVITY_LABEL,
  grokLabel = T3_GROK_LABEL,
  enableCliproxy = true,
  enableCodexHttp = false,
  enableClaudeHttp = false,
  enableAntigravityHttp = true,
  enableGrokHttp = false,
  enableOtherHttp = true,
}) {
  if (!settingsPath) {
    return { changed: false, wired: false, status: "disabled", wiredKeyHash: "", error: "" };
  }
  const { exists, data, error } = readSettingsObject(settingsPath);
  if (!exists) {
    return { changed: false, wired: false, status: "t3-not-found", wiredKeyHash: "", error: "" };
  }
  if (error || !data) {
    return { changed: false, wired: false, status: "invalid-settings", wiredKeyHash: "", error };
  }

  const sources =
    data.usageLimitSources &&
    typeof data.usageLimitSources === "object" &&
    !Array.isArray(data.usageLimitSources)
      ? { ...data.usageLimitSources }
      : {};

  const currentKeyHash = hashSecret(managementKey);
  // If ANY of our managed sources already has T3's encrypted placeholder ("••••••") and matches
  // our key hash, keep literal key on newly added sources while preserving existing "••••••".
  const specs = buildActiveSourceSpecs({
    url,
    label,
    codexLabel,
    claudeLabel,
    antigravityLabel,
    grokLabel,
    enableCliproxy,
    enableCodexHttp,
    enableClaudeHttp,
    enableAntigravityHttp,
    enableGrokHttp,
    enableOtherHttp,
  });

  const computed = specs.map((spec) => {
    const prev = sources[spec.id] && typeof sources[spec.id] === "object" ? sources[spec.id] : null;
    if (!spec.enabledByPlugin) {
      return {
        ...spec,
        same: prev === null,
        enabled: true,
        keyAlreadySynced: true,
        nextEntry: null,
      };
    }
    const synced = buildSyncedSourceEntry({
      prev,
      kind: spec.kind,
      url: spec.url,
      managementKey,
      lastWiredKeyHash,
      forceKey,
      forceEnable,
      defaultLabel: spec.defaultLabel,
    });
    return { ...spec, ...synced };
  });

  const activeIds = computed.filter((c) => c.enabledByPlugin).map((c) => c.id);
  const orderOk = checkCanonicalOrder(sources, activeIds);

  if (computed.every((c) => c.same) && orderOk) {
    const allEnabled = computed.every((c) => c.enabled);
    const allSynced = computed.every((c) => c.keyAlreadySynced);
    return {
      changed: false,
      wired: activeIds.length > 0,
      status: allEnabled ? "up-to-date" : "disabled-in-t3",
      wiredKeyHash: allSynced ? currentKeyHash : "",
      error: "",
    };
  }

  const managedSet = new Set(MANAGED_SOURCE_ORDER);
  const nextSources = {};
  for (const [k, v] of Object.entries(sources)) {
    if (!managedSet.has(k)) nextSources[k] = v;
  }
  for (const c of computed) {
    if (c.enabledByPlugin && c.nextEntry) {
      nextSources[c.id] = c.nextEntry;
    }
  }

  const nextData = { ...data };
  if (Object.keys(nextSources).length === 0) {
    delete nextData.usageLimitSources;
  } else {
    nextData.usageLimitSources = nextSources;
  }
  writeSettingsAtomic(settingsPath, nextData);
  return {
    changed: true,
    wired: activeIds.length > 0,
    status: "updated",
    wiredKeyHash: currentKeyHash,
    error: "",
  };
}

/**
 * Remove all managed `usageLimitSources` entries from T3 Code's settings.json
 * without touching any other user-configured sources.
 */
export function removeT3CodeHub({ settingsPath }) {
  if (!settingsPath) {
    return { changed: false, wired: false, status: "disabled", error: "" };
  }
  const { exists, data, error } = readSettingsObject(settingsPath);
  if (!exists) {
    return { changed: false, wired: false, status: "t3-not-found", error: "" };
  }
  if (error || !data) {
    return { changed: false, wired: false, status: "invalid-settings", error };
  }

  const sources = data.usageLimitSources;
  const hasAny =
    sources &&
    typeof sources === "object" &&
    !Array.isArray(sources) &&
    MANAGED_SOURCE_ORDER.some((id) => id in sources);
  if (!hasAny) {
    return { changed: false, wired: false, status: "not-present", error: "" };
  }

  const managedSet = new Set(MANAGED_SOURCE_ORDER);
  const nextSources = {};
  for (const [k, v] of Object.entries(sources)) {
    if (!managedSet.has(k)) nextSources[k] = v;
  }
  const nextData = { ...data };
  if (Object.keys(nextSources).length === 0) {
    delete nextData.usageLimitSources;
  } else {
    nextData.usageLimitSources = nextSources;
  }
  writeSettingsAtomic(settingsPath, nextData);
  return { changed: true, wired: false, status: "removed", error: "" };
}
