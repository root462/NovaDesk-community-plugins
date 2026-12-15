import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { isIPv4 } from "node:net";
import { atomicWriteJson } from "./cache.mjs";
import { getCacheDir, getHookDir } from "./paths.mjs";

export const WEBDAV_KEY = "webdav";
const AUTH_PREFIX = `${WEBDAV_KEY}:`;
export const WEBDAV_HOOK_FILE = "webdav-upload.json";
const MAX_BYTES = 256 * 1024;
export const DEFAULT_CHECK_MINUTES = 2;

export function parseCheckMinutes(value) {
  const input = String(value ?? "").trim();
  if (!input) return DEFAULT_CHECK_MINUTES;
  const minutes = Number(input);
  const delay = Math.round(minutes * 60_000);
  // setInterval uses a signed 32-bit delay in milliseconds.
  return /^(?:\d+(?:\.\d+)?|\.\d+)$/.test(input) && delay >= 1000 && delay <= 2_147_483_647
    ? minutes : null;
}

function httpAccessError(url, allowed) {
  if (url.protocol === "https:") return null;
  if (url.protocol !== "http:") return "webDavInvalid";
  if (["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return null;
  if (!isIPv4(url.hostname) || !/^(?:10\.|172\.(?:1[6-9]|2\d|3[01])\.|192\.168\.)/.test(url.hostname)) {
    return "webDavHttpPrivateOnly";
  }
  return allowed ? null : "webDavHttpApprovalRequired";
}

export function webDavAddressError(folder, allowPrivateHttp) {
  try {
    return httpAccessError(new URL(folder), allowPrivateHttp === true);
  } catch {
    return "webDavInvalid";
  }
}

export function parseWebDavConfig(value) {
  try {
    const { folder, username, password } = value;
    // The previous default was 90 seconds. Preserve other explicitly saved intervals.
    const legacySeconds = Number(value.checkSeconds);
    const legacyMinutes = legacySeconds > 0 && legacySeconds !== 90 ? legacySeconds / 60 : undefined;
    const checkMinutes = parseCheckMinutes(value.checkMinutes ?? legacyMinutes);
    const url = new URL(folder);
    const allowPrivateHttp = value.allowPrivateHttp === true;
    if (httpAccessError(url, allowPrivateHttp) ||
        url.username || url.password || url.search || url.hash ||
        typeof username !== "string" || !username.trim() || username.includes(":") ||
        typeof password !== "string" || !password || checkMinutes === null) return null;
    url.pathname = url.pathname.replace(/\/*$/, "/");
    return { folder: url.href, username: username.trim(), password, checkMinutes, ...(allowPrivateHttp && url.protocol === "http:" ? { allowPrivateHttp } : {}) };
  } catch {
    return null;
  }
}

export function isWebDavAuth(auth) {
  return typeof auth?.key === "string" && auth.key.startsWith(AUTH_PREFIX);
}

export function webDavCredentials({ folder, username, password, checkMinutes = DEFAULT_CHECK_MINUTES, allowPrivateHttp }) {
  return { key: AUTH_PREFIX + password, metadata: {
    webDavFolder: folder, webDavUsername: username, webDavCheckMinutes: String(checkMinutes),
    ...(allowPrivateHttp ? { webDavAllowPrivateHttp: "true" } : {}),
  } };
}

export function webDavConfigFromAuth(auth) {
  if (!isWebDavAuth(auth)) return null;
  return parseWebDavConfig({
    folder: auth.metadata?.webDavFolder,
    username: auth.metadata?.webDavUsername,
    password: auth.key.slice(AUTH_PREFIX.length),
    checkMinutes: auth.metadata?.webDavCheckMinutes,
    checkSeconds: auth.metadata?.webDavCheckSeconds,
    allowPrivateHttp: auth.metadata?.webDavAllowPrivateHttp === "true",
  });
}

export function writeHookWebDav(config, hookDir = getHookDir()) {
  const file = path.join(hookDir, WEBDAV_HOOK_FILE);
  if (config) {
    if (!fs.lstatSync(hookDir).isDirectory()) throw new Error("Invalid hook directory");
    // Existing v0.2.1 launchers expect a mode in their private upload file.
    atomicWriteJson(file, { ...config, mode: "cli", linkedAt: new Date().toISOString() });
  } else {
    const directory = fs.lstatSync(hookDir, { throwIfNoEntry: false });
    if (directory?.isDirectory()) fs.rmSync(file, { force: true });
  }
}

export function readHookWebDav(file = path.join(getHookDir(), WEBDAV_HOOK_FILE)) {
  try {
    if (!fs.lstatSync(file).isFile()) return null;
    const stateFile = path.join(path.dirname(file), "wrapper-state.json");
    if (fs.existsSync(stateFile) && JSON.parse(fs.readFileSync(stateFile, "utf8")).captureDisabled === true) return null;
    const saved = JSON.parse(fs.readFileSync(file, "utf8"));
    const config = parseWebDavConfig(saved);
    return config && { ...config, linkedAt: isoDate(saved.linkedAt) };
  } catch {
    return null;
  }
}

export function webDavCacheFile(config, cacheDir = getCacheDir(), desktop = false) {
  const scope = createHash("sha256").update(JSON.stringify([config.folder, config.username])).digest("hex");
  return path.join(cacheDir, `webdav-${scope}${desktop ? "-desktop" : ""}.json`);
}

export function sameWebDavConfig(a, b) {
  return a?.folder === b?.folder && a?.username === b?.username && a?.password === b?.password;
}

function isoDate(value) {
  const ms = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

// The shared file contains quota only. Never copy session data, arbitrary labels or account IDs.
export function quotaForSync(snapshot) {
  const updatedAt = isoDate(snapshot?.updatedAt);
  if (!updatedAt || !snapshot.buckets || typeof snapshot.buckets !== "object" ||
      Array.isArray(snapshot.buckets)) return null;
  const buckets = Object.create(null);
  for (const [id, bucket] of Object.entries(snapshot.buckets)) {
    if (!/^[a-z0-9][a-z0-9_.-]{0,119}$/i.test(id) || !bucket || typeof bucket !== "object") continue;
    const { remainingFraction, remainingAmount, windowSeconds } = bucket;
    const fraction = Number.isFinite(remainingFraction) && remainingFraction >= 0 && remainingFraction <= 1
      ? remainingFraction : null;
    const amount = Number.isFinite(remainingAmount) && remainingAmount >= 0 ? remainingAmount : null;
    const disabled = bucket.disabled === true;
    if (fraction === null && amount === null && !disabled) continue;
    buckets[id] = {
      id, remainingFraction: fraction, remainingAmount: amount, disabled,
      capturedAt: isoDate(bucket.capturedAt) ?? updatedAt,
      resetTime: isoDate(bucket.resetTime),
      unused: bucket.unused === true,
      windowSeconds: Number.isSafeInteger(windowSeconds) && windowSeconds > 0 ? windowSeconds : null,
    };
  }
  return Object.keys(buckets).length ? { updatedAt, buckets } : null;
}

async function readResponse(response) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Empty WebDAV response");
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BYTES) throw new Error("WebDAV snapshot too large");
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function requestFor(config, signal) {
  const authorization = `Basic ${Buffer.from(`${config.username}:${config.password}`).toString("base64")}`;
  return (method, url, headers, body) => fetch(url, {
    method, headers: { authorization, "cache-control": "no-cache", ...headers }, body,
    signal, redirect: "error",
  });
}

function webDavError(key) {
  return Object.assign(new Error(key), { webDavMessage: key });
}

function checkAccess(status) {
  if (status === 401) throw webDavError("webDavUnauthorized");
  if (status === 403) throw webDavError("webDavForbidden");
}

export function webDavSetupError(error) {
  if (error?.webDavMessage) return error.webDavMessage;
  const code = error?.cause?.code ?? error?.code ?? "";
  if (/CERT|SSL|TLS|UNABLE_TO_VERIFY/.test(code)) return "webDavTlsFailed";
  return "webDavConnectFailed";
}

export async function prepareWebDavFolder(config, { previous, signal } = {}) {
  const base = new URL(config.folder);
  const folder = previous?.folder === base.href || base.pathname.endsWith("/antigravity-quota/")
    ? base : new URL("antigravity-quota/", base);
  const request = requestFor(config, signal
    ? AbortSignal.any([signal, AbortSignal.timeout(8000)]) : AbortSignal.timeout(8000));
  const check = async () => {
    const result = await request("PROPFIND", folder, { depth: "0" });
    await result.body?.cancel();
    checkAccess(result.status);
    return result.status;
  };
  const status = await check();
  if (status === 404) {
    const result = await request("MKCOL", folder);
    await result.body?.cancel();
    checkAccess(result.status);
    // Another device can create the directory between PROPFIND and MKCOL.
    if (result.status !== 201 && !(result.status === 405 && await check() === 207)) {
      throw webDavError(result.status === 409 ? "webDavParentMissing" : "webDavCreateFailed");
    }
  } else if (status !== 207) {
    throw webDavError(status === 404 ? "webDavParentMissing" : "webDavFolderFailed");
  }
  const ready = { ...config, folder: folder.href };
  await syncWebDav(ready, null, { signal });
  return ready;
}

// Conditional writes keep a delayed machine from overwriting a newer observation.
export async function syncWebDav(config, candidate, { signal, timeoutMs = 2500 } = {}) {
  const timeout = AbortSignal.timeout(timeoutMs);
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const url = new URL("novadesk-antigravity-quota.json", config.folder);
  const request = requestFor(config, requestSignal);
  const local = quotaForSync(candidate);
  let remote = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const response = await request("GET", url);
    const etag = response.headers.get("etag");
    remote = null;
    if (response.status === 200) {
      const payload = await readResponse(response).catch(error => {
        if (requestSignal.aborted) throw error;
        throw webDavError("webDavSnapshotInvalid");
      });
      remote = payload?.schemaVersion === 1 ? quotaForSync(payload.lastGood) : null;
      if (!remote) throw webDavError("webDavSnapshotInvalid");
    } else {
      await response.body?.cancel();
      checkAccess(response.status);
      if (response.status !== 404) throw webDavError("webDavFolderFailed");
    }
    if (!local || (remote && remote.updatedAt >= local.updatedAt)) return { snapshot: remote };
    try {
      if (remote && !/^"[^"]*"$/.test(etag ?? "")) throw new Error("WebDAV requires a strong ETag");
      const body = JSON.stringify({ schemaVersion: 1, lastGood: local });
      if (Buffer.byteLength(body) > MAX_BYTES) throw new Error("WebDAV snapshot too large");
      const result = await request("PUT", url, {
        "content-type": "application/json",
        ...(remote ? { "if-match": etag } : { "if-none-match": "*" }),
      }, body);
      await result.body?.cancel();
      if (result.ok) return { snapshot: local };
      if (result.status !== 412) throw new Error("WebDAV PUT failed");
    } catch (error) {
      if (remote) return { snapshot: remote, uploadFailed: true };
      throw error;
    }
  }
  if (remote) return { snapshot: remote, uploadFailed: true };
  throw new Error("WebDAV snapshot changed during upload");
}
