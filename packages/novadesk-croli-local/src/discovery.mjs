import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  connectionFromAuth,
  isLoopbackURL,
  makeConnection,
} from "./connection.mjs";

const LOOPBACK_ROUTE = /https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):\d+\/r\/[A-Za-z0-9_-]+\/v1/gi;
const KEY_NEAR_ROUTE =
  /(?:openai_api_key|croli_free_codex_key|croli_free_device_key|api[_-]?key|bearer)[^A-Za-z0-9._-]{0,24}([A-Za-z0-9._-]{16,256})/i;

function safeReadJSON(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function candidate(baseURL, apiKey, source) {
  try {
    return makeConnection(baseURL, apiKey, source);
  } catch {
    return null;
  }
}

export function dedupeCandidates(candidates) {
  const seen = new Set();
  const out = [];
  for (const item of candidates) {
    if (!item?.baseURL || !item?.apiKey) continue;
    const key = `${item.baseURL}\n${item.apiKey}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

export function readProviderCandidates(configDir) {
  if (!configDir) return [];
  const data = safeReadJSON(path.join(configDir, "providers.json"));
  if (!Array.isArray(data?.providers)) return [];

  const out = [];
  for (const provider of data.providers) {
    if (!provider || provider.off === true) continue;
    const baseURL = provider.chat ?? provider.responses ?? provider.api;
    if (!baseURL) continue;
    const key =
      provider.key ||
      provider.apiKey ||
      provider.keys?.find((item) => item && item.off !== true)?.key;
    const item = candidate(baseURL, key, `novadesk:${provider.id ?? provider.name ?? "provider"}`);
    if (item) out.push(item);
  }
  return out;
}

export function readEnvironmentCandidates(env = process.env) {
  const pairs = [
    ["OPENAI_BASE_URL", "OPENAI_API_KEY"],
    ["OPENAI_BASE_URL", "CROLI_FREE_CODEX_KEY"],
    ["CROLI_FREE_RESOURCE_ENDPOINT", "OPENAI_API_KEY"],
    ["CROLI_FREE_RESOURCE_ENDPOINT", "CROLI_FREE_CODEX_KEY"],
    ["CROLI_FREE_DEVICE_ENDPOINT", "CROLI_FREE_DEVICE_KEY"],
    ["CROLI_FREE_DEVICE_ENDPOINT", "OPENAI_API_KEY"],
    ["CROLI_LOCAL_BASE_URL", "CROLI_LOCAL_API_KEY"],
  ];

  const out = [];
  const seenBase = new Set();
  for (const [baseName, keyName] of pairs) {
    const item = candidate(env[baseName], env[keyName], `env:${baseName}`);
    if (item && !seenBase.has(item.baseURL)) {
      seenBase.add(item.baseURL);
      out.push(item);
    }
  }
  return out;
}

export function readLogCandidates(dataDir) {
  if (!dataDir) return [];
  const logDir = path.join(dataDir, "logs");
  let files = [];
  try {
    files = fs
      .readdirSync(logDir, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => {
        const file = path.join(logDir, entry.name);
        return { file, mtime: fs.statSync(file).mtimeMs };
      })
      .sort((a, b) => b.mtime - a.mtime)
      .slice(0, 8);
  } catch {
    return [];
  }

  const out = [];
  for (const { file } of files) {
    let text = "";
    try {
      const stat = fs.statSync(file);
      const start = Math.max(0, stat.size - 4 * 1024 * 1024);
      const fd = fs.openSync(file, "r");
      const buffer = Buffer.alloc(stat.size - start);
      fs.readSync(fd, buffer, 0, buffer.length, start);
      fs.closeSync(fd);
      text = buffer.toString("utf8");
    } catch {
      continue;
    }

    for (const match of text.matchAll(LOOPBACK_ROUTE)) {
      const at = match.index ?? 0;
      const context = text.slice(Math.max(0, at - 1600), Math.min(text.length, at + match[0].length + 1600));
      const keyMatch = KEY_NEAR_ROUTE.exec(context);
      const item = candidate(match[0], keyMatch?.[1], `croli-log:${path.basename(file)}`);
      if (item) out.push(item);
    }
  }
  return out;
}

export async function readCroliDatabaseCandidates(dataDir) {
  if (!dataDir) return [];
  const databasePath = path.join(dataDir, "croli.db");
  if (!fs.existsSync(databasePath)) return [];

  let Database;
  try {
    ({ Database } = await import("bun:sqlite"));
  } catch {
    return [];
  }

  let db;
  try {
    db = new Database(databasePath, { readonly: true });
    const out = [];

    for (const row of db.query("select api_url, api_key from model_provider").all()) {
      const item = candidate(row.api_url, row.api_key, "croli-db:model_provider");
      if (item) out.push(item);
    }

    for (const row of db.query("select env_json from agent_setting where env_json is not null").all()) {
      let env;
      try {
        env = JSON.parse(row.env_json);
      } catch {
        continue;
      }
      const baseURL =
        env.OPENAI_BASE_URL ??
        env.CROLI_FREE_RESOURCE_ENDPOINT ??
        env.CROLI_FREE_DEVICE_ENDPOINT ??
        env.ANTHROPIC_BASE_URL;
      const apiKey =
        env.OPENAI_API_KEY ??
        env.CROLI_FREE_CODEX_KEY ??
        env.CROLI_FREE_DEVICE_KEY ??
        env.ANTHROPIC_AUTH_TOKEN;
      const item = candidate(baseURL, apiKey, "croli-db:agent_setting");
      if (item) out.push(item);
    }
    return out;
  } catch {
    return [];
  } finally {
    try {
      db?.close();
    } catch {
      void 0;
    }
  }
}

function defaultNovaDeskDirs(options) {
  return [
    options.novadeskConfigDir,
    process.env.NOVADESK_CONFIG_DIR,
    path.join(os.homedir(), ".config", "novadesk"),
  ].filter(Boolean);
}

function defaultCroliDirs(options) {
  const dirs = [options.croliDataDir, process.env.CROLI_DATA_DIR];
  if (process.env.APPDATA) dirs.push(path.join(process.env.APPDATA, "Croli"));
  if (process.env.LOCALAPPDATA) dirs.push(path.join(process.env.LOCALAPPDATA, "app.croli"));
  dirs.push(path.join(os.homedir(), ".config", "Croli"));
  if (process.platform === "darwin") {
    dirs.push(path.join(os.homedir(), "Library", "Application Support", "Croli"));
  }
  return [...new Set(dirs.filter(Boolean))];
}

export async function discoverCandidates(options = {}) {
  const out = [];
  for (const dir of defaultNovaDeskDirs(options)) {
    out.push(...readProviderCandidates(dir));
  }
  out.push(...readEnvironmentCandidates(options.env ?? process.env));

  for (const dir of defaultCroliDirs(options)) {
    if (!fs.existsSync(dir)) continue;
    out.push(...readLogCandidates(dir));
    out.push(...(await readCroliDatabaseCandidates(dir)));
  }

  if (options.auth) {
    const fromAuth = connectionFromAuth(options.auth, options.defaultBaseURL);
    if (fromAuth) out.unshift(fromAuth);
  }
  if (options.extraConnections) out.unshift(...options.extraConnections);
  return dedupeCandidates(out);
}

export async function probeConnection(connection, options = {}) {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== "function" || !isLoopbackURL(connection.baseURL)) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 4000);
  try {
    const response = await fetchImpl(`${connection.baseURL}/models`, {
      method: "GET",
      headers: {
        authorization: `Bearer ${connection.apiKey}`,
        accept: "application/json",
      },
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const data = await response.json();
    const models = Array.isArray(data?.data)
      ? data.data
      : Array.isArray(data?.models)
        ? data.models
        : Array.isArray(data)
          ? data
          : [];
    return { ...connection, models };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function resolveConnection(options = {}) {
  const candidates = await discoverCandidates(options);
  for (const connection of candidates) {
    const live = await probeConnection(connection, options);
    if (live) return live;
  }
  return null;
}
