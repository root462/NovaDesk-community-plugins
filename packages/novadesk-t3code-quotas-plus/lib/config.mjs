import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { normalizeLang, VALID_LANGUAGE_SETTINGS } from "./i18n.mjs";

export const DEFAULT_PORT = 3478;
export const DEFAULT_RESET_MERGE_WINDOW_SECS = 300;
export const DEFAULT_AUTO_POOL_THRESHOLD = 4;
export const SUPPORTED_T3_PROVIDERS = ["claude", "codex", "antigravity", "grok"];
export const VALID_MODES = ["auto", "per-account", "pooled", "active-only"];
export const VALID_SELECTION_MODES = ["all-except", "only-selected"];
export const VALID_POOLED_RESET_STRATEGIES = ["when-aligned", "none", "earliest", "latest", "average"];
// Times a merged row can show when its accounts reset at different moments.
export const VALID_POOLED_RESET_PICKS = ["latest", "earliest", "average"];
export const VALID_OTHER_PROVIDER_TARGETS = ["http", "grok", "claude", "antigravity", "off"];

export function generateManagementKey() {
  return `mgp_${crypto.randomBytes(18).toString("base64url")}`;
}

export function hashSecret(value) {
  return crypto.createHash("sha256").update(String(value || "")).digest("hex");
}

export function defaultConfig() {
  return {
    port: DEFAULT_PORT,
    managementKey: "",
    novadeskUrl: "",
    novadeskApiKey: "",
    keptOnly: true,
    autoWireT3Code: true,
    otherProvidersT3Target: "http",
    includeOtherProvidersInT3: true,
    showAccountNamesInT3: true,
    sidebarHttpSync: true,
    antigravityInstanceId: "auto",
    antigravityInstanceMap: {},
    instanceBindings: {},
    mode: "auto",
    autoPoolThreshold: DEFAULT_AUTO_POOL_THRESHOLD,
    pooledResetStrategy: "when-aligned",
    pooledResetPick: "latest",
    language: "auto",
    novadeskLang: "",
    resetMergeWindowSecs: DEFAULT_RESET_MERGE_WINDOW_SECS,
    selectionMode: "all-except",
    enabledProviders: {
      claude: true,
      codex: true,
      antigravity: true,
      grok: true,
    },
    selectedPlans: [],
    excludedPlans: [],
    selectedAccounts: [],
    excludedAccounts: [],
    lastWiredKeyHash: "",
  };
}

/**
 * Resolve NovaDesk's gateway base URL.
 * Prefers explicit config -> process.env.NOVADESK_ADDR (injected by NovaDesk's Bun host) -> 127.0.0.1:3425.
 */
export function resolveNovaDeskBaseUrl(novadeskUrlOption, env = process.env) {
  let raw = String(novadeskUrlOption || "").trim();
  if (!raw) {
    raw = String(env?.NOVADESK_ADDR || "").trim() || "127.0.0.1:3425";
  }
  if (!/^https?:\/\//i.test(raw)) {
    raw = `http://${raw}`;
  }
  try {
    const u = new URL(raw);
    if (
      u.hostname === "0.0.0.0" ||
      u.hostname === "::" ||
      u.hostname === "[::]" ||
      u.hostname === ""
    ) {
      u.hostname = "127.0.0.1";
    }
    return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, "")}`;
  } catch {
    return "http://127.0.0.1:3425";
  }
}

function normalizeStringList(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const s = String(item ?? "").trim();
    if (s && !seen.has(s)) {
      seen.add(s);
      out.push(s);
    }
  }
  return out;
}

function normalizeInstanceMap(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    const key = String(k ?? "").trim();
    const val = String(v ?? "").trim();
    if (!key || !val || val.toLowerCase() === "auto") continue;
    out[key] = val.toLowerCase() === "none" || val === "-" ? "none" : val;
  }
  return out;
}

export function parsePort(value) {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : null;
}

export function parseResetMergeWindowSecs(value) {
  if (value === "" || value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 && n <= 86400 ? n : null;
}

export function parseResetMergeWindowMins(value) {
  if (value === "" || value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 && n <= 1440 ? n : null;
}

export function parseAutoPoolThreshold(value) {
  if (value === "" || value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 50 ? n : null;
}

export function normalizeConfig(input, base = defaultConfig()) {
  const src = input && typeof input === "object" ? input : {};
  const port = parsePort(src.port) ?? base.port;

  let managementKey = base.managementKey;
  if (src.regenerateKey === true) {
    managementKey = generateManagementKey();
  } else if (typeof src.managementKey === "string") {
    const trimmed = src.managementKey.trim();
    managementKey = trimmed || generateManagementKey();
  } else if (typeof src.key === "string") {
    const trimmed = src.key.trim();
    managementKey = trimmed || generateManagementKey();
  }

  const novadeskUrl =
    typeof src.novadeskUrl === "string" ? src.novadeskUrl.trim() : base.novadeskUrl;

  let novadeskApiKey = base.novadeskApiKey;
  if (src.clearNovaDeskApiKey === true) {
    novadeskApiKey = "";
  } else if (typeof src.novadeskApiKey === "string" && src.novadeskApiKey.trim() !== "") {
    novadeskApiKey = src.novadeskApiKey.trim();
  }

  const keptOnly = typeof src.keptOnly === "boolean" ? src.keptOnly : base.keptOnly;
  const autoWireT3Code =
    typeof src.autoWireT3Code === "boolean" ? src.autoWireT3Code : base.autoWireT3Code;
  const baseTarget = VALID_OTHER_PROVIDER_TARGETS.includes(base.otherProvidersT3Target)
    ? base.otherProvidersT3Target
    : base.includeOtherProvidersInT3 === false
      ? "off"
      : "http";
  let otherProvidersT3Target = baseTarget;
  if (VALID_OTHER_PROVIDER_TARGETS.includes(src.otherProvidersT3Target)) {
    otherProvidersT3Target = src.otherProvidersT3Target;
  } else if (typeof src.includeOtherProvidersInT3 === "boolean") {
    otherProvidersT3Target = src.includeOtherProvidersInT3
      ? baseTarget === "off"
        ? "http"
        : baseTarget
      : "off";
  }
  const includeOtherProvidersInT3 = otherProvidersT3Target !== "off";
  const showAccountNamesInT3 =
    typeof src.showAccountNamesInT3 === "boolean"
      ? src.showAccountNamesInT3
      : base.showAccountNamesInT3 !== false;
  const sidebarHttpSync =
    typeof src.sidebarHttpSync === "boolean"
      ? src.sidebarHttpSync
      : base.sidebarHttpSync !== false;
  const antigravityInstanceId =
    typeof src.antigravityInstanceId === "string"
      ? src.antigravityInstanceId.trim() || "auto"
      : typeof base.antigravityInstanceId === "string" && base.antigravityInstanceId.trim()
        ? base.antigravityInstanceId.trim()
        : "auto";
  const mergedBaseBindings = normalizeInstanceMap({
    ...(base.antigravityInstanceMap || {}),
    ...(base.instanceBindings || {}),
  });
  let instanceBindings;
  if (src.instanceBindings !== undefined) {
    instanceBindings = normalizeInstanceMap(src.instanceBindings);
  } else if (src.antigravityInstanceMap !== undefined) {
    const nonAgy = Object.fromEntries(
      Object.entries(mergedBaseBindings).filter(([k]) => !k.startsWith("antigravity:")),
    );
    instanceBindings = normalizeInstanceMap({
      ...nonAgy,
      ...(src.antigravityInstanceMap && typeof src.antigravityInstanceMap === "object"
        ? src.antigravityInstanceMap
        : {}),
    });
  } else {
    instanceBindings = mergedBaseBindings;
  }
  const antigravityInstanceMap = { ...instanceBindings };
  const mode = VALID_MODES.includes(src.mode) ? src.mode : base.mode;
  const autoPoolThreshold =
    parseAutoPoolThreshold(src.autoPoolThreshold) ?? base.autoPoolThreshold;
  const pooledResetStrategy = VALID_POOLED_RESET_STRATEGIES.includes(src.pooledResetStrategy)
    ? src.pooledResetStrategy
    : base.pooledResetStrategy;
  // The pick is remembered while the "show reset time" switch is off, and
  // follows the strategy whenever the strategy itself is a pick.
  const pooledResetPick = VALID_POOLED_RESET_PICKS.includes(pooledResetStrategy)
    ? pooledResetStrategy
    : VALID_POOLED_RESET_PICKS.includes(src.pooledResetPick)
      ? src.pooledResetPick
      : VALID_POOLED_RESET_PICKS.includes(base.pooledResetPick)
        ? base.pooledResetPick
        : "latest";
  const language = VALID_LANGUAGE_SETTINGS.includes(src.language)
    ? src.language
    : VALID_LANGUAGE_SETTINGS.includes(base.language)
      ? base.language
      : "auto";
  const novadeskLang =
    typeof src.novadeskLang === "string" ? normalizeLang(src.novadeskLang) : base.novadeskLang || "";
  const parsedSecs = parseResetMergeWindowSecs(src.resetMergeWindowSecs);
  const parsedMins =
    parsedSecs === null && src.resetMergeWindowSecs === undefined
      ? parseResetMergeWindowMins(src.resetMergeWindowMins)
      : null;
  const resetMergeWindowSecs =
    parsedSecs !== null
      ? parsedSecs
      : parsedMins !== null
        ? parsedMins * 60
        : base.resetMergeWindowSecs;
  const selectionMode = VALID_SELECTION_MODES.includes(src.selectionMode)
    ? src.selectionMode
    : base.selectionMode;

  const enabledProviders = { ...base.enabledProviders };
  if (src.enabledProviders && typeof src.enabledProviders === "object") {
    for (const p of SUPPORTED_T3_PROVIDERS) {
      if (typeof src.enabledProviders[p] === "boolean") {
        enabledProviders[p] = src.enabledProviders[p];
      }
    }
  } else if (Array.isArray(src.providers)) {
    const allowed = new Set(src.providers.map((p) => String(p).trim().toLowerCase()));
    for (const p of SUPPORTED_T3_PROVIDERS) {
      enabledProviders[p] = allowed.has(p);
    }
  }

  const selectedPlans =
    src.selectedPlans !== undefined
      ? normalizeStringList(src.selectedPlans)
      : [...base.selectedPlans];
  const excludedPlans =
    src.excludedPlans !== undefined
      ? normalizeStringList(src.excludedPlans)
      : [...base.excludedPlans];
  const selectedAccounts =
    src.selectedAccounts !== undefined
      ? normalizeStringList(src.selectedAccounts)
      : [...base.selectedAccounts];
  const excludedAccounts =
    src.excludedAccounts !== undefined
      ? normalizeStringList(src.excludedAccounts)
      : [...base.excludedAccounts];
  const lastWiredKeyHash =
    typeof src.lastWiredKeyHash === "string" ? src.lastWiredKeyHash : base.lastWiredKeyHash;

  return {
    port,
    managementKey,
    novadeskUrl,
    novadeskApiKey,
    keptOnly,
    autoWireT3Code,
    otherProvidersT3Target,
    includeOtherProvidersInT3,
    showAccountNamesInT3,
    sidebarHttpSync,
    antigravityInstanceId,
    antigravityInstanceMap,
    instanceBindings,
    mode,
    autoPoolThreshold,
    pooledResetStrategy,
    pooledResetPick,
    language,
    novadeskLang,
    resetMergeWindowSecs,
    selectionMode,
    enabledProviders,
    selectedPlans,
    excludedPlans,
    selectedAccounts,
    excludedAccounts,
    lastWiredKeyHash,
  };
}

function readJsonSafe(filePath) {
  if (!filePath) return null;
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function writeJsonAtomic(filePath, data) {
  if (!filePath) return;
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", { mode: 0o600 });
  fs.renameSync(tmp, filePath);
}

/**
 * Sync this plugin's `options.port` inside NovaDesk's `plugins.json` (if present),
 * so NovaDesk's boot.js, `novadesk.page.service`, and future restarts all follow the new port.
 * Only touches this plugin's own entry and never alters other plugins.
 */
export function syncPluginPortInNovaDesk({ configDir, port }) {
  if (!configDir || !parsePort(port)) return { updated: false, reason: "no-config-dir" };
  const pluginsPath = path.join(configDir, "plugins.json");
  if (!fs.existsSync(pluginsPath)) return { updated: false, reason: "no-plugins-json" };
  try {
    const parsed = JSON.parse(fs.readFileSync(pluginsPath, "utf8"));
    if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.plugins)) {
      return { updated: false, reason: "invalid-plugins-json" };
    }
    let idx = parsed.plugins.findIndex((e) =>
      String(e?.spec || "").toLowerCase().includes("novadesk-t3code-quotas-plus"),
    );
    if (idx < 0) {
      idx = parsed.plugins.findIndex((e) =>
        String(e?.spec || "").toLowerCase().includes("novadesk-t3code-quotas"),
      );
    }
    if (idx < 0) return { updated: false, reason: "entry-not-found" };
    const entry = parsed.plugins[idx];
    const prevOpts = entry.options && typeof entry.options === "object" ? entry.options : {};
    if (Number(prevOpts.port) === port) {
      return { updated: false, reason: "up-to-date" };
    }
    parsed.plugins[idx] = {
      ...entry,
      options: { ...prevOpts, port },
    };
    writeJsonAtomic(pluginsPath, parsed);
    return { updated: true, reason: "saved" };
  } catch (err) {
    return { updated: false, reason: String(err?.message || err) };
  }
}

/**
 * Config store merging:
 *   defaultConfig -> hostOptions (NovaDesk plugins.json) -> local persisted overrides.
 * Ensures a high-entropy random managementKey is generated & persisted on first start
 * rather than shipping a shared hardcoded default.
 */
export function toPublicConfig(cfg) {
  const bindings = { ...(cfg?.antigravityInstanceMap || {}), ...(cfg?.instanceBindings || {}) };
  const c = {
    ...cfg,
    antigravityInstanceMap: { ...bindings },
    instanceBindings: { ...bindings },
    enabledProviders: { ...(cfg?.enabledProviders || {}) },
    selectedPlans: [...(cfg?.selectedPlans || [])],
    excludedPlans: [...(cfg?.excludedPlans || [])],
    selectedAccounts: [...(cfg?.selectedAccounts || [])],
    excludedAccounts: [...(cfg?.excludedAccounts || [])],
  };
  const hasNovaDeskApiKey = Boolean(c.novadeskApiKey);
  delete c.novadeskApiKey;
  return {
    ...c,
    hasNovaDeskApiKey,
  };
}

export function createConfigStore({ configDir, hostOptions = {} } = {}) {
  const filePath =
    configDir === null
      ? null
      : path.join(
          configDir || path.join(os.homedir(), ".config", "novadesk-t3code-quotas"),
          "t3code-quotas.json",
        );

  const fromHost = normalizeConfig(hostOptions, defaultConfig());
  const saved = readJsonSafe(filePath);
  const hostExplicitPort = parsePort(hostOptions?.port);

  let current = saved
    ? normalizeConfig(
        {
          ...saved,
          // When NovaDesk launches a short-lived CLI with an ephemeral port, honor hostOptions.port.
          ...(hostExplicitPort ? { port: hostExplicitPort } : {}),
        },
        fromHost,
      )
    : fromHost;

  let needsInitialSave = false;
  if (!current.managementKey) {
    current = { ...current, managementKey: generateManagementKey() };
    needsInitialSave = true;
  }

  if (needsInitialSave && filePath) {
    try {
      writeJsonAtomic(filePath, current);
    } catch {
      // Ignore write failures in read-only test environments.
    }
  }

  return {
    filePath,
    configDir: configDir || "",
    get() {
      const bindings = {
        ...(current.antigravityInstanceMap || {}),
        ...(current.instanceBindings || {}),
      };
      return {
        ...current,
        antigravityInstanceMap: { ...bindings },
        instanceBindings: { ...bindings },
        enabledProviders: { ...current.enabledProviders },
        selectedPlans: [...current.selectedPlans],
        excludedPlans: [...current.excludedPlans],
        selectedAccounts: [...current.selectedAccounts],
        excludedAccounts: [...current.excludedAccounts],
      };
    },
    getPublic() {
      return toPublicConfig(current);
    },
    update(patch, { allowPortChange = false } = {}) {
      const safePatch = { ...(patch && typeof patch === "object" ? patch : {}) };
      if (!allowPortChange) {
        delete safePatch.port;
      }
      current = normalizeConfig(safePatch, current);
      if (filePath) {
        writeJsonAtomic(filePath, current);
      }
      return this.get();
    },
  };
}
