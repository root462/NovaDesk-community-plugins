// One-time, plugin-owned Camoufox browser preparation.
//
// The plugin installs a self-hosted "slim" Camoufox archive (~153-176 MB
// depending on the platform) rather
// than the full upstream build, from a pinned release asset whose sha256 is
// verified before unpacking. camoufox@0.5.9, left alone, would download the
// larger build into a user-shared cache (%LOCALAPPDATA%\camoufox on Windows);
// this module keeps the browser in a plugin-owned directory, reports honest
// status, and runs the install as a single cancellable background job. Provider
// sign-in (a later step) launches this browser; this step only prepares it.
//
// camoufox and playwright-core are imported lazily inside defaultInstaller so
// the tests and the repository check never need node_modules.

import { randomUUID } from "node:crypto";
import { once } from "node:events";
import {
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  statfs,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import {
  camoufoxInstallDir,
  isInsideSandbox,
  loadCamoufoxSandboxed,
} from "./camoufox-loader.mjs";

export const BROWSER_VERSION = "159.0-beta.43";

// One pinned slim archive per supported platform. Sizes are measured from the
// built assets (win/linux: clean-login build host and WSL; mac: Devin macOS
// 26.6.2 Apple Silicon VM, including Rosetta x86_64 smoke). Keeping the whole
// platform set in one map is the merge contract the platform lines share.
const RELEASE_TAG = `browser-v${BROWSER_VERSION}-slim.1`;
const RELEASE_BASE = `https://github.com/Gruu6y/clean-login-browser/releases/download/${RELEASE_TAG}`;
const PLATFORM_ASSETS = Object.freeze({
  "win32:x64": Object.freeze({
    url: `${RELEASE_BASE}/camoufox-slim-win-x86_64-${BROWSER_VERSION}.zip`,
    sha256: "ba612e6b2889c0e8088ba4a63e102637ae4c8e72c0d0166dfb84ca0c99526a80",
    downloadBytes: 184_019_364,
    extractedBytes: 444_409_549,
  }),
  "darwin:arm64": Object.freeze({
    url: `${RELEASE_BASE}/camoufox-slim-mac-arm64-${BROWSER_VERSION}.zip`,
    sha256: "81ed3128b3f2211e2bd429a6343ee2d44017dd1d632d61ce42f5a37844f42ce4",
    downloadBytes: 163_358_865,
    extractedBytes: 385_962_048,
  }),
  // Node reports arch "x64" under Rosetta on Apple Silicon as well as on a
  // real Intel Mac; the x86_64 archive is the right match for both.
  "darwin:x64": Object.freeze({
    url: `${RELEASE_BASE}/camoufox-slim-mac-x86_64-${BROWSER_VERSION}.zip`,
    sha256: "bff9dcf5a9b3f71372abefa93abfa88549ff50f76d407b7f52bd509e7f49a0e6",
    downloadBytes: 174_550_505,
    extractedBytes: 408_889_058,
  }),
  "linux:x64": Object.freeze({
    url: `${RELEASE_BASE}/camoufox-slim-lin-x86_64-${BROWSER_VERSION}.zip`,
    sha256: "39af85e84e6328c836841c92237c8e6017b787dda83f9834e42f73e5a24a28bd",
    downloadBytes: 168_463_397,
    extractedBytes: 410_919_159,
  }),
  "linux:arm64": Object.freeze({
    url: `${RELEASE_BASE}/camoufox-slim-lin-arm64-${BROWSER_VERSION}.zip`,
    sha256: "7e598cfc8eccf41863cb298faf4f61ace3b5094c4c719270359c133308a29075",
    downloadBytes: 160_957_804,
    extractedBytes: 385_584_895,
  }),
});

// The pinned asset for one platform/arch pair, or null when the platform has
// no slim build. `arch` defaults to process.arch, where Node reports arm64
// Linux as "arm64" and a Rosetta process on Apple Silicon as "x64" -- the
// same spellings the asset names use.
export function platformAsset(platform = process.platform, arch = process.arch) {
  return PLATFORM_ASSETS[`${platform}:${arch}`] ?? null;
}

// The archive this host would download, or null on an unsupported platform.
export function browserAssetForHost(env = process.env, platform = process.platform, arch = process.arch) {
  const override = env[BROWSER_URL_ENV];
  if (override) {
    const sha256 =
      typeof env[BROWSER_SHA256_ENV] === "string"
        ? env[BROWSER_SHA256_ENV].trim().toLowerCase()
        : "";
    return { url: override, sha256: sha256 || null, source: "override" };
  }
  const asset = platformAsset(platform, arch);
  if (!asset) return null;
  return { url: asset.url, sha256: asset.sha256, source: "default" };
}

// Back-compat name: tests and earlier code resolved the asset without naming
// the platform. On an unsupported host it now resolves to null instead of the
// Windows asset, which is the honest answer.
export function resolveBrowserAsset(env = process.env, platform = process.platform, arch = process.arch) {
  return browserAssetForHost(env, platform, arch);
}

// Per-host sizes used for progress reporting and the disk-space check. They
// read the pinned table, so they are correct for the asset the install will
// actually fetch; on an unsupported platform they are 0, and prepare() fails
// earlier with unsupported_platform.
function assetDownloadBytes(asset) {
  return asset?.downloadBytes ?? 0;
}
function assetExtractedBytes(asset) {
  return asset?.extractedBytes ?? 0;
}

// The fpgen fingerprint model, installed into the plugin's own directory beside
// the browser. MODEL_DIR_NAME is the model subdirectory under the environment
// root; MODEL_STAMP_FILE is the stamp fpgen-js writes last, after every pinned
// member has passed its sha256.
export const MODEL_DIR_NAME = "fpgen";
export const MODEL_STAMP_FILE = ".pinned-model";

// The model download is fpgen-js@1.3.0's pinned asset (pin.js MODEL_PIN.size,
// tag model-2/2026). It is a literal, not an import, because fpgen-js is loaded
// lazily (see defaultModelInstaller) and this module must evaluate with no
// node_modules; the environment test cross-checks the literal against the
// installed MODEL_PIN.size.
export const MODEL_DOWNLOAD_BYTES = 1_564_571;

// The model directory after install, measured 2026-11-03 in this machine's
// shared camoufox cache (203.2 MiB, "~204 MB"): values.dat 211,540,141 bytes +
// values.dat.zst 1,286,988 + values.json.zst 60,675 +
// fingerprint-network.json.zst 216,954 + stamp 65 = 213,104,823 bytes.
// values.dat is the decompressed bulk; the compressed members are kept beside
// it, which is why the installed size is the download plus values.dat.
export const MODEL_EXTRACTED_BYTES = 213_104_823;

export const DISK_MARGIN_BYTES = 256 * 1024 * 1024;

// Free space a prepare must see before it starts, for one platform. Includes
// the archive, the unpacked runtime, the fingerprint model, and headroom.
export function requiredDiskBytes(platform = process.platform, arch = process.arch) {
  const asset = platformAsset(platform, arch);
  return (
    assetDownloadBytes(asset) +
    assetExtractedBytes(asset) +
    MODEL_DOWNLOAD_BYTES +
    MODEL_EXTRACTED_BYTES +
    DISK_MARGIN_BYTES
  );
}

export const INSTALL_RECORD_NAME = "install.json";
export const BROWSER_DIR_ENV = "NOVADESK_CLEAN_LOGIN_BROWSER_DIR";
export const BROWSER_URL_ENV = "NOVADESK_CLEAN_LOGIN_BROWSER_URL";
export const BROWSER_SHA256_ENV = "NOVADESK_CLEAN_LOGIN_BROWSER_SHA256";
export const GEOIP_URL_ENV = "NOVADESK_CLEAN_LOGIN_GEOIP_URL";
export const GEOIP_PROXY_ENV = "NOVADESK_CLEAN_LOGIN_GEOIP_PROXY";
export const EXECUTABLE_ENV = "CAMOUFOX_EXECUTABLE_PATH";

export const GEOIP_DEFAULT_URL =
  "https://github.com/daijro/geoip-all-in-one/releases/latest/download/geoip-aio-all.mmdb.zip";
export const GEOIP_MMDB_NAME = "geoip aio by daijro-combined.mmdb";
export const GEOIP_CONFIG_NAME = "config.yml";
const GEOIP_RECHECK_MS = 24 * 60 * 60 * 1000;
const GEOIP_UPDATE_DAYS = 8;

export const ENVIRONMENT_STATES = Object.freeze([
  "missing",
  "preparing",
  "ready",
  "error",
  "cancelled",
]);

const SAFE_ERROR_MESSAGES = Object.freeze({
  insufficient_disk: "Not enough free disk space to install the login browser.",
  installer_unavailable: "The browser runtime is not available in this installation.",
  download_failed: "The browser download failed.",
  asset_not_found: "The browser archive was not found at its download address.",
  rate_limited: "The browser host rate-limited the download.",
  extract_failed: "The browser archive could not be unpacked.",
  checksum_mismatch: "The browser archive did not match its checksum.",
  install_failed: "The browser was installed but its executable could not be located.",
  model_download_failed: "The fingerprint model download failed.",
  model_checksum_mismatch: "The fingerprint model did not match its checksum.",
  model_install_failed: "The fingerprint model could not be installed.",
  unsupported_platform: "The login browser is not published for this platform.",
  unknown: "The browser setup failed.",
});

export function isImpitErrorCode(code) {
  return typeof code === "string" && code.startsWith("impit_");
}

export function isImpitError(error) {
  return error?.name === "ImpitNativeError" || isImpitErrorCode(error?.code);
}

export function impitErrorCode(error) {
  return isImpitErrorCode(error?.code) ? error.code : "impit_missing";
}

// Strips embedded URL credentials and local filesystem paths so impit error
// diagnostics remain actionable without leaking proxy secrets or machine paths.
export function scrubSensitiveImpitText(raw) {
  if (typeof raw !== "string") return "";
  let cleaned = raw.replace(/[\u0000-\u001f\u007f]+/g, " ").trim();
  if (!cleaned) return "";
  cleaned = cleaned.replace(/\b([a-z][a-z0-9+.-]*:\/\/)([^/\s]+)@/gi, "$1");
  cleaned = cleaned.replace(/(['"`])[a-zA-Z]:[\\/][^'"`]*\1/g, "[path]");
  cleaned = cleaned.replace(/(['"`])\\\\[^'"`]*\1/g, "[path]");
  cleaned = cleaned.replace(/\b[a-zA-Z]:[\\/][^\s'"`,;)]*/g, "[path]");
  cleaned = cleaned.replace(/\\\\[^\s'"`,;)]+/g, "[path]");
  cleaned = cleaned.replace(/(['"`])\/(?:[^'"`]*\/)+[^'"`]*\1/g, "[path]");
  cleaned = cleaned.replace(/(^|[\s(=,])\/(?:[^\s'"`,;)]*\/)+[^\s'"`,;)]*/g, "$1[path]");
  return cleaned.replace(/\s+/g, " ").trim();
}

function sanitizeImpitDetail(raw) {
  const cleaned = scrubSensitiveImpitText(raw);
  if (!cleaned) return null;
  return cleaned.length > 200 ? `${cleaned.slice(0, 197)}...` : cleaned;
}

// User-facing explanation for an impit native-binding failure. Every branch
// names the actual cause and the next step — the raw impit error ("couldn't
// load native bindings") never reaches the UI, because it lists four
// possibilities without saying which one applies (issue #134).
export function impitFailureMessage(error) {
  const detail = sanitizeImpitDetail(error?.message);
  switch (error?.code) {
    case "impit_package_missing":
    case "impit_missing":
      return "The browser networking runtime (impit) is missing from the plugin's dependencies. Reinstall or update the Clean Login plugin to repair it.";
    case "impit_platform_unsupported":
      return `The browser networking runtime has no prebuilt binding for this platform (${process.platform}-${process.arch}), so the login browser cannot run here.`;
    case "impit_registry_unreachable":
      return `The browser networking runtime's native component is missing and could not be downloaded automatically (${detail ?? "the npm registry is unreachable"}). Check the network connection or proxy, or set CLEAN_LOGIN_IMPIT_REGISTRY, then press Prepare again — the repair retries automatically.`;
    case "impit_integrity_mismatch":
    case "impit_checksum_mismatch":
      return "The browser networking runtime's native component downloaded but failed its integrity check, so it was not installed. Press Prepare to retry; if it keeps failing, check whether a proxy or mirror is rewriting downloads.";
    case "impit_download_failed":
      return `The browser networking runtime's native component is missing and the download failed (${detail ?? "network error"}). Check the network or set CLEAN_LOGIN_IMPIT_REGISTRY, then press Prepare to retry the automatic repair.`;
    case "impit_install_failed":
    case "impit_heal_failed":
      return `The browser networking runtime's native component could not be repaired automatically (${detail ?? "unknown error"}). Check directory permissions or reinstall/update the Clean Login plugin to repair it.`;
    default:
      return `The browser networking runtime failed to load (${detail ?? "unknown error"}). Press Prepare to retry the automatic repair.`;
  }
}

export class EnvironmentError extends Error {
  constructor(code, message, status = 500) {
    super(message);
    this.name = "EnvironmentError";
    this.code = code;
    this.status = status;
  }
}

function cancelledError() {
  return new EnvironmentError("cancelled", "The preparation was cancelled.", 409);
}

function safeError(error) {
  if (isImpitError(error)) {
    const code = impitErrorCode(error);
    const message =
      error instanceof EnvironmentError
        ? scrubSensitiveImpitText(error.message) || impitFailureMessage({ code })
        : impitFailureMessage(error);
    return { code, message };
  }
  if (error instanceof EnvironmentError) {
    return { code: error.code, message: error.message };
  }
  const code =
    typeof error?.code === "string" &&
    error.code in SAFE_ERROR_MESSAGES &&
    error.code !== "unknown"
      ? error.code
      : "unknown";
  return { code, message: SAFE_ERROR_MESSAGES[code] };
}

// The plugin owns its browser cache. On Windows that is under the user's local
// app data; elsewhere the XDG cache or the home cache. Tests and operators can
// point NOVADESK_CLEAN_LOGIN_BROWSER_DIR anywhere.
export function browserEnvironmentRoot(
  env = process.env,
  platform = process.platform,
  home = homedir(),
) {
  const override = env[BROWSER_DIR_ENV];
  if (override) return resolve(override);
  const base =
    platform === "win32"
      ? env.LOCALAPPDATA || join(home, "AppData", "Local")
      : platform === "darwin"
        ? join(home, "Library", "Caches")
        : env.XDG_CACHE_HOME || join(home, ".cache");
  return join(base, "novadesk-clean-login", "camoufox");
}

// The plugin-owned fpgen model directory: beside the browser, never in the
// user-shared camoufox cache.
export function fingerprintModelDir(
  env = process.env,
  platform = process.platform,
  home = homedir(),
) {
  return join(browserEnvironmentRoot(env, platform, home), MODEL_DIR_NAME);
}

function executableNames(platform = process.platform) {
  return platform === "win32" ? ["camoufox.exe"] : ["camoufox", "camoufox-bin"];
}

// A shallow-first search for the launcher's executable. The exact nested
// layout is camoufox's business; the plugin only needs a real file it can stat.
export async function findExecutable(dir, platform = process.platform) {
  const found = await collectExecutables(dir, platform);
  return found[0] ?? null;
}

// Every launcher executable under `dir`, in the same shallow-first order
// findExecutable uses. The multiversion layout keeps old builds beside new
// ones (browsers/<repo>/<version>-<build>-<sha8>), so after an upgrade there
// is more than one hit and the first is not necessarily the current build.
async function collectExecutables(dir, platform = process.platform) {
  const names = new Set(executableNames(platform));
  const found = [];
  let frontier = [dir];
  for (let depth = 0; depth < 12 && frontier.length; depth += 1) {
    const next = [];
    for (const current of frontier) {
      let entries;
      try {
        entries = await readdir(current, { withFileTypes: true });
      } catch {
        continue;
      }
      const directories = [];
      for (const entry of entries) {
        if (entry.isDirectory()) {
          directories.push(join(current, entry.name));
        } else if (entry.isFile() && names.has(entry.name)) {
          found.push(join(current, entry.name));
        }
      }
      directories.sort();
      next.push(...directories);
    }
    frontier = next;
  }
  return found;
}

// The executable camoufox just installed, or null when none can be proven to
// be it. With a pinned digest the proof is the recorded sha256 in the
// install's version.json: a plain first-hit search would happily rediscover a
// stale build that survived the upgrade (version folder names sort 158 before
// 159) and hand it back mislabelled as the current version. An override
// without a digest cannot be told apart that way, so it keeps the shallow-first
// answer — acceptable because an override without a digest never triggers a
// reinstall over a pre-existing install anyway.
async function findInstalledExecutable(dir, platform, expectedSha256) {
  const found = await collectExecutables(dir, platform);
  if (!found.length) return null;
  if (!expectedSha256) return found[0];
  const wanted = expectedSha256.toLowerCase();
  for (const candidate of found) {
    if ((await readRecordedSha256(candidate)) === wanted) return candidate;
  }
  return null;
}

export async function directoryBytes(dir, { maxEntries = 500_000 } = {}) {
  let total = 0;
  let seen = 0;
  const stack = [dir];
  while (stack.length && seen <= maxEntries) {
    const current = stack.pop();
    let entries;
    try {
      entries = await readdir(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (seen >= maxEntries) break;
      seen += 1;
      const full = join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        try {
          total += (await stat(full)).size;
        } catch {
          // A vanishing file should not fail the whole status read.
        }
      }
    }
  }
  return total;
}

// fpgen-js@1.3.0's `exports` map exposes only its package root, and the root
// does not re-export `isModelInstalled` even though `dist/model.js` declares
// it. This rebuilds that test from the public MODEL_PIN contract: fpgen writes
// the stamp last, after every pinned member passed its sha256, so a matching
// stamp plus every pinned member present means an installed model.
export async function isFingerprintModelInstalled(dir, pin) {
  if (!dir || !pin || !Array.isArray(pin.files)) return false;
  let stamp;
  try {
    stamp = (await readFile(join(dir, MODEL_STAMP_FILE), "utf8")).trim();
  } catch {
    return false;
  }
  if (stamp !== pin.sha256) return false;
  for (const name of pin.files) {
    try {
      if (!(await stat(join(dir, name))).isFile()) return false;
    } catch {
      return false;
    }
  }
  return true;
}

async function freeSpace(dir) {
  let target = dir;
  for (let depth = 0; depth < 32; depth += 1) {
    try {
      const info = await statfs(target);
      return Number(info.bavail ?? info.bfree ?? 0) * Number(info.bsize ?? 1);
    } catch (error) {
      if (error?.code !== "ENOENT") return null;
      const parent = dirname(target);
      if (!parent || parent === target) return null;
      target = parent;
    }
  }
  return null;
}

// --- the lazy real installer ------------------------------------------------

let fpgenLoader = null;

function loadFpgen() {
  fpgenLoader ??= import("fpgen-js");
  return fpgenLoader;
}

function downloadError(status) {
  if (status === 404) {
    return new EnvironmentError("asset_not_found", SAFE_ERROR_MESSAGES.asset_not_found, 404);
  }
  if (status === 429 || status === 403) {
    return new EnvironmentError("rate_limited", SAFE_ERROR_MESSAGES.rate_limited, 429);
  }
  return new EnvironmentError("download_failed", SAFE_ERROR_MESSAGES.download_failed, 502);
}

// The selected version handed to camoufox's own installer. camoufox only reads
// the fields it needs (version/build/fullString, url, sha256, sha8, interface,
// assetCreatedAt, toMetadata), so a plain object is enough and the plugin never
// has to discover releases through the rate-limited GitHub API. A truthy sha256
// makes camoufox run verifySha256() before unpacking; an absent one makes it
// skip verification, which defaultInstaller reports honestly.
function makeSelectedVersion(asset) {
  const dash = BROWSER_VERSION.indexOf("-");
  const version = {
    version: dash === -1 ? BROWSER_VERSION : BROWSER_VERSION.slice(0, dash),
    build: dash === -1 ? "release" : BROWSER_VERSION.slice(dash + 1),
    fullString: BROWSER_VERSION,
  };
  const assetCreatedAt = new Date().toISOString();
  return {
    version,
    url: asset.url,
    isPrerelease: true,
    sha256: asset.sha256 ?? undefined,
    interface: 1,
    assetCreatedAt,
    sha8: asset.sha256 ? asset.sha256.slice(0, 8) : "",
    toMetadata() {
      return {
        version: version.version,
        build: version.build,
        prerelease: true,
        asset_id: null,
        asset_size: null,
        asset_updated_at: null,
        sha256: asset.sha256 ?? null,
        created_at: assetCreatedAt,
        interface: 1,
      };
    },
  };
}

// camoufox@0.5.9 stores the digest of the asset it installed in version.json; a
// reused install is only reported as verified when that recorded digest matches
// the pinned one. Missing metadata means unverified, never assumed.
async function readRecordedSha256(executablePath) {
  let dir = dirname(executablePath);
  for (let depth = 0; depth < 6; depth += 1) {
    try {
      const parsed = JSON.parse(await readFile(join(dir, "version.json"), "utf8"));
      if (parsed && typeof parsed === "object" && typeof parsed.sha256 === "string") {
        return parsed.sha256.toLowerCase();
      }
    } catch {
      // Keep walking up; the metadata may sit at the install root.
    }
    const parent = dirname(dir);
    if (!parent || parent === dir) break;
    dir = parent;
  }
  return null;
}

async function runCamoufoxInstall(camoufox, { env, platform, arch, onProgress, signal }) {
  const Fetcher = camoufox.CamoufoxFetcher;
  const RepoConfig = camoufox.RepoConfig;
  if (typeof Fetcher !== "function" || typeof RepoConfig !== "function") {
    throw new EnvironmentError(
      "installer_unavailable",
      "This Camoufox build does not expose its installer.",
      503,
    );
  }

  const asset = resolveBrowserAsset(env, platform, arch);
  if (!asset) {
    throw new EnvironmentError(
      "unsupported_platform",
      SAFE_ERROR_MESSAGES.unsupported_platform,
      422,
    );
  }
  // The repo config only fixes the install directory name now; release
  // discovery is bypassed because selectedVersion pins the exact asset.
  const repoConfig = new RepoConfig({
    repos: ["Gruu6y/clean-login-browser"],
    name: "Clean Login",
    pattern: "{name}-{version}-{build}-{os}-{arch}",
    stableMin: null,
    stableMax: null,
    prereleaseMin: null,
    prereleaseMax: null,
  });

  // camoufox drives the download through the static hook
  // fetcher.constructor.downloadFile(fileStream, url), which cannot see
  // instance state. Park the job's progress callback and AbortSignal on the
  // subclass itself. Only one install job runs at a time (the manager
  // serialises them) and `this` inside the hook is always this subclass, so no
  // other job can see or clobber this handoff.
  class PluginCamoufoxFetcher extends Fetcher {
    static downloadHook = null;

    static async downloadFile(file, url) {
      const hook = this.downloadHook ?? {};
      const requestSignal = hook.signal;
      const report = hook.onProgress;
      // No credentials: the release assets are public, and sending a token to
      // the redirect target would leak it.
      const response = await fetch(
        url,
        requestSignal ? { signal: requestSignal, redirect: "follow" } : { redirect: "follow" },
      );
      if (!response.ok) throw downloadError(response.status);
      const header = Number(response.headers.get("content-length"));
      const totalBytes = Number.isFinite(header) && header > 0 ? header : undefined;
      let receivedBytes = 0;
      report?.({ receivedBytes, totalBytes });
      if (response.body) {
        for await (const chunk of response.body) {
          if (requestSignal?.aborted) throw cancelledError();
          // A sink that already failed (disk full) never drains; surface its
          // error instead of waiting on it.
          if (file.errored) throw file.errored;
          if (!file.write(chunk)) await once(file, "drain");
          receivedBytes += chunk.length;
          report?.({ receivedBytes, totalBytes });
        }
      }
      return receivedBytes;
    }
  }
  PluginCamoufoxFetcher.downloadHook = { onProgress, signal };

  try {
    // replace=true: reaching install() means no executable on disk records
    // the pinned digest (the reuse scan runs first), so any existing version
    // folder is at best a broken leftover — a partial folder would otherwise
    // make install(false) return early forever and never heal. Only a pinned
    // asset whose executable went missing pays the re-download, and that is
    // precisely the repair it needs.
    const fetcher = new PluginCamoufoxFetcher(repoConfig, makeSelectedVersion(asset));
    const installed = await fetcher.install(true);
    // install() returns false when the build was already present; that path
    // never reached verifySha256, so it must not claim verification.
    return { checksumVerified: installed === true && Boolean(asset.sha256) };
  } catch (error) {
    if (error?.name === "CorruptedDownload") {
      throw new EnvironmentError(
        "checksum_mismatch",
        SAFE_ERROR_MESSAGES.checksum_mismatch,
        502,
      );
    }
    throw error;
  } finally {
    PluginCamoufoxFetcher.downloadHook = null;
  }
}

// The browser's own on-disk bytes, excluding the model directory: the model is
// reported and counted separately, and on a re-prepare it already sits under
// the same root.
async function browserDirBytes(dir) {
  const total = await directoryBytes(dir);
  const model = await directoryBytes(join(dir, MODEL_DIR_NAME));
  return Math.max(0, total - model);
}

// The default installer is the only place that imports camoufox. Tests inject a
// fake installer into the manager instead, so nothing here runs in CI.
export async function defaultInstaller({
  dir,
  env = process.env,
  platform = process.platform,
  arch = process.arch,
  onProgress,
  signal,
  log = () => {},
  loadCamoufox = loadCamoufoxSandboxed,
} = {}) {
  if (signal?.aborted) throw cancelledError();
  {
    let camoufox;
    try {
      // camoufox's INSTALL_DIR freezes at module-evaluation time, so the
      // cache redirect must be applied before the import and every import
      // must go through the sandboxed loader — a bare import anywhere else
      // would freeze INSTALL_DIR to the user's real cache and silently undo
      // this.
      camoufox = await loadCamoufox(dir, { env, platform });
    } catch (loadError) {
      // A missing or unrepairable impit native binding is diagnosable and
      // actionable: preserve its structured impit_* code and sanitized message
      // instead of collapsing it to installer_unavailable. The loader clears a
      // failed attempt from its cache, so Prepare can retry the repair after
      // the network path or platform is corrected.
      if (isImpitError(loadError)) {
        throw new EnvironmentError(impitErrorCode(loadError), impitFailureMessage(loadError), 503);
      }
      throw new EnvironmentError(
        "installer_unavailable",
        "The Camoufox runtime is not installed. Install the plugin's dependencies and try again.",
        503,
      );
    }
    // Fail loudly if camoufox was already evaluated elsewhere with the real
    // user cache: the loader cannot rewrite a frozen INSTALL_DIR, but the
    // installer can refuse to write through the sandbox.
    if (!isInsideSandbox(camoufoxInstallDir(camoufox), dir)) {
      throw new EnvironmentError(
        "install_dir_mismatch",
        "The login browser was imported before its sandbox path was applied; restart the plugin to install it safely.",
        500,
      );
    }
    if (signal?.aborted) throw cancelledError();

    const asset = resolveBrowserAsset(env, platform, arch);
    const executables = await collectExecutables(dir, platform);
    if (executables.length) {
      // Reuse is honest about provenance — and about staleness. The
      // multiversion layout keeps every build side by side, so several
      // executables can be present and the shallow-first hit is not
      // necessarily the pinned one (version folders sort 158 before 159).
      // With a pinned digest the only reusable executable is the one whose
      // version.json records exactly that digest; anything else belongs to
      // an older build and must not be mislabelled as BROWSER_VERSION. When
      // nothing matches, the install falls through and fetches the pinned
      // asset. Overrides are the exception: the operator's URL is the pin,
      // so whatever is present stays reusable (verified only when its
      // recorded digest matches an override-supplied one), exactly as
      // before.
      const expected = asset?.sha256 ? asset.sha256.toLowerCase() : null;
      let reusable = null;
      if (asset?.source === "override" || expected === null) {
        reusable = executables[0];
      } else {
        // Prefer the exact pinned match; an executable recording a DIFFERENT
        // digest is a stale leftover and never reusable. One recording no
        // digest at all cannot be proven either way, so it keeps the legacy
        // unverified reuse rather than forcing a re-download.
        let unrecorded = null;
        for (const candidate of executables) {
          const recorded = await readRecordedSha256(candidate);
          if (recorded === expected) {
            reusable = candidate;
            break;
          }
          if (recorded === null && unrecorded === null) unrecorded = candidate;
        }
        reusable ??= unrecorded;
      }
      if (reusable) {
        const recorded = await readRecordedSha256(reusable);
        const checksumVerified = expected !== null && recorded === expected;
        return {
          version: BROWSER_VERSION,
          executablePath: reusable,
          bytes: await browserDirBytes(dir),
          checksumVerified,
        };
      }
    }

    const result = await runCamoufoxInstall(camoufox, { env, platform, arch, onProgress, signal });
    if (signal?.aborted) throw cancelledError();
    const executablePath = await findInstalledExecutable(
      dir,
      platform,
      asset?.sha256 ?? null,
    );
    if (!executablePath) {
      throw new EnvironmentError(
        "install_failed",
        SAFE_ERROR_MESSAGES.install_failed,
        500,
      );
    }
    return {
      version: BROWSER_VERSION,
      executablePath,
      bytes: await browserDirBytes(dir),
      checksumVerified: result.checksumVerified,
    };
  }
}

// Wrap fetch so the manager can report the model download's bytes. fpgen's
// ensureModel passes its own 120 s timeout; combine it with the job's signal so
// a cancel still stops the download.
function modelProgressFetch(onProgress, signal) {
  return async (url, init = {}) => {
    const timeout = init.signal ?? AbortSignal.timeout(120_000);
    const combined = signal ? AbortSignal.any([timeout, signal]) : timeout;
    const response = await fetch(url, { ...init, signal: combined });
    if (!response.ok || !response.body) return response;
    const header = Number(response.headers.get("content-length"));
    const totalBytes =
      Number.isFinite(header) && header > 0 ? header : MODEL_DOWNLOAD_BYTES;
    let receivedBytes = 0;
    onProgress?.({ phase: "model", receivedBytes, totalBytes });
    const reader = response.body.getReader();
    const body = new ReadableStream({
      async pull(controller) {
        const { done, value } = await reader.read();
        if (done) {
          controller.close();
          return;
        }
        receivedBytes += value.byteLength;
        onProgress?.({ phase: "model", receivedBytes, totalBytes });
        controller.enqueue(value);
      },
      cancel(reason) {
        return reader.cancel(reason);
      },
    });
    return new Response(body, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  };
}

async function loadFpgenOrFail() {
  try {
    return await loadFpgen();
  } catch {
    throw new EnvironmentError(
      "model_install_failed",
      SAFE_ERROR_MESSAGES.model_install_failed,
      503,
    );
  }
}

// Install the pinned fpgen model into the plugin's own directory. `fpgen` is
// injectable so tests exercise the missing/present/failed paths without a
// network.
//
// Why setModelDir explicitly: fpgen-js resolves its model directory as
// `configuredDir || FPGEN_DATA_DIR || userCacheDir("fpgen")`, and there is one
// module-level `configuredDir`. camoufox's paths.js calls setModelDir(...) while
// it is being evaluated, pointing it at its own shared cache (or at a
// camoufox-specific override when one is present), and <INSTALL_DIR> is computed
// from the real LOCALAPPDATA (or the XDG/home cache) at that same moment. So an
// environment variable alone is not enough: whatever camoufox sets at import
// wins over FPGEN_DATA_DIR, and importing camoufox inside the install's
// LOCALAPPDATA redirect and importing it outside it would resolve to two
// different directories. Setting it explicitly, immediately before
// ensureModel(), makes the install target deterministic. FPGEN_DATA_DIR is also
// set here, under its real name, as a fallback for code that reads modelDir()
// before setModelDir runs; on its own it would not beat camoufox. The forked
// browser host is handled separately: it is handed the directory as launch input
// and calls setModelDir after importing camoufox (see openSignInBrowser), so
// nothing depends on this variable surviving to the fork.
export async function defaultModelInstaller({
  dir,
  env = process.env,
  onProgress,
  signal,
  fpgen,
} = {}) {
  if (signal?.aborted) throw cancelledError();
  const model = fpgen ?? (await loadFpgenOrFail());
  const modelDir = join(dir, MODEL_DIR_NAME);
  model.setModelDir(modelDir);
  env.FPGEN_DATA_DIR = modelDir;
  const pin = model.MODEL_PIN;

  if (await isFingerprintModelInstalled(modelDir, pin)) {
    onProgress?.({
      phase: "model",
      receivedBytes: MODEL_DOWNLOAD_BYTES,
      totalBytes: MODEL_DOWNLOAD_BYTES,
    });
    return {
      modelDir,
      modelBytes: await directoryBytes(modelDir),
      modelVerified: true,
      downloaded: false,
    };
  }

  if (signal?.aborted) throw cancelledError();
  onProgress?.({ phase: "model", receivedBytes: 0, totalBytes: MODEL_DOWNLOAD_BYTES });
  try {
    await model.ensureModel({ dir: modelDir, fetchImpl: modelProgressFetch(onProgress, signal) });
  } catch (error) {
    if (signal?.aborted || error?.name === "AbortError") throw cancelledError();
    if (error?.name === "ModelVerificationError") {
      throw new EnvironmentError(
        "model_checksum_mismatch",
        SAFE_ERROR_MESSAGES.model_checksum_mismatch,
        502,
      );
    }
    throw new EnvironmentError(
      "model_download_failed",
      SAFE_ERROR_MESSAGES.model_download_failed,
      502,
    );
  }
  if (signal?.aborted) throw cancelledError();
  if (!(await isFingerprintModelInstalled(modelDir, pin))) {
    throw new EnvironmentError(
      "model_install_failed",
      SAFE_ERROR_MESSAGES.model_install_failed,
      500,
    );
  }
  onProgress?.({
    phase: "model",
    receivedBytes: MODEL_DOWNLOAD_BYTES,
    totalBytes: MODEL_DOWNLOAD_BYTES,
  });
  return {
    modelDir,
    modelBytes: await directoryBytes(modelDir),
    modelVerified: true,
    downloaded: true,
  };
}

function sandboxCamoufoxInstallDir(dir, platform = process.platform) {
  const base = resolve(dir);
  if (platform === "win32") return join(base, "camoufox", "camoufox", "Cache");
  return join(base, "camoufox");
}

export function geoipDir(dir, platform = process.platform) {
  return join(sandboxCamoufoxInstallDir(dir, platform), "geoip");
}

export function geoipMmdbPath(dir, platform = process.platform) {
  return join(geoipDir(dir, platform), "mmdb", GEOIP_MMDB_NAME);
}

function resolveGeoipProxyUrl(proxy, env = process.env) {
  if (typeof proxy === "string" && proxy.trim()) return proxy.trim();
  if (proxy && typeof proxy === "object") {
    try {
      let base = "";
      if (typeof proxy.server === "string" && proxy.server.trim()) {
        base = proxy.server.trim();
      } else if (typeof proxy.host === "string" && proxy.host.trim() && Number(proxy.port) > 0) {
        const scheme = proxy.type === "socks" ? "socks5" : proxy.type || "http";
        const host = proxy.host.includes(":") && !proxy.host.startsWith("[")
          ? `[${proxy.host}]`
          : proxy.host;
        base = `${scheme}://${host}:${Number(proxy.port)}`;
      }
      if (base) {
        const parsed = new URL(base);
        if (proxy.username && !parsed.username) parsed.username = String(proxy.username);
        if (proxy.password && !parsed.password) parsed.password = String(proxy.password);
        return parsed.toString();
      }
    } catch {
      // Ignore malformed proxy object and fall back to env.
    }
  }
  const fromEnv =
    env?.[GEOIP_PROXY_ENV] ||
    env?.HTTPS_PROXY ||
    env?.https_proxy ||
    env?.HTTP_PROXY ||
    env?.http_proxy ||
    "";
  return typeof fromEnv === "string" && fromEnv.trim() ? fromEnv.trim() : null;
}

export async function verifyGeoipDatabase(mmdbPath, { openDatabase } = {}) {
  let info;
  try {
    info = await stat(mmdbPath);
  } catch {
    return { verified: false, bytes: 0, error: "geoip_missing" };
  }
  if (!info.isFile() || info.size <= 0) {
    return { verified: false, bytes: 0, error: "geoip_empty" };
  }
  let reader = null;
  try {
    if (typeof openDatabase === "function") {
      reader = await openDatabase(mmdbPath);
    } else {
      const { Reader } = await import("maxmind");
      const buffer = await readFile(mmdbPath);
      reader = new Reader(buffer);
    }
    const buildEpoch = reader?.metadata?.buildEpoch;
    const buildAt =
      buildEpoch instanceof Date && !Number.isNaN(buildEpoch.getTime())
        ? buildEpoch.toISOString()
        : null;
    const buildAgeDays =
      buildEpoch instanceof Date && !Number.isNaN(buildEpoch.getTime())
        ? (Date.now() - buildEpoch.getTime()) / GEOIP_RECHECK_MS
        : null;
    return {
      verified: true,
      bytes: info.size,
      mtimeMs: info.mtimeMs,
      buildAt,
      buildAgeDays,
    };
  } catch (error) {
    return {
      verified: false,
      bytes: info.size,
      error: scrubSensitiveImpitText(String(error?.message ?? error)) || "geoip_invalid",
    };
  } finally {
    try {
      reader?.close?.();
    } catch {}
  }
}

async function fetchGeoipBuffer(url, { proxyUrl, signal, fetchImpl, onProgress } = {}) {
  const init = signal ? { signal, redirect: "follow" } : { redirect: "follow" };
  if (typeof fetchImpl === "function") {
    const response = await fetchImpl(url, proxyUrl ? { ...init, proxy: proxyUrl } : init);
    if (!response?.ok) {
      throw new Error(`GeoIP download failed (${response?.status ?? "unknown"})`);
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    onProgress?.({ phase: "geoip", receivedBytes: bytes.byteLength, totalBytes: bytes.byteLength });
    return Buffer.from(bytes);
  }

  let response;
  if (proxyUrl) {
    try {
      response = await fetch(url, { ...init, proxy: proxyUrl });
    } catch (error) {
      if (signal?.aborted) throw cancelledError();
      const { Impit } = await import("impit");
      const client = new Impit({ proxyUrl });
      response = await client.fetch(url, init);
      void error;
    }
  } else {
    response = await fetch(url, init);
  }
  if (!response?.ok) {
    throw new Error(`GeoIP download failed (${response?.status ?? "unknown"})`);
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  onProgress?.({ phase: "geoip", receivedBytes: bytes.byteLength, totalBytes: bytes.byteLength });
  return Buffer.from(bytes);
}

async function extractMmdbBuffer(buffer, url) {
  const looksZip =
    String(url).toLowerCase().endsWith(".zip") ||
    (buffer.length >= 4 &&
      buffer[0] === 0x50 &&
      buffer[1] === 0x4b &&
      buffer[2] === 0x03 &&
      buffer[3] === 0x04);
  if (!looksZip) return buffer;
  const { default: AdmZip } = await import("adm-zip");
  const zip = new AdmZip(buffer);
  const entry = zip
    .getEntries()
    .find((item) => !item.isDirectory && item.entryName.toLowerCase().endsWith(".mmdb"));
  if (!entry) {
    throw new Error("No .mmdb file found in GeoIP archive");
  }
  return entry.getData();
}

export async function defaultGeoipInstaller({
  dir,
  env = process.env,
  platform = process.platform,
  proxy,
  onProgress,
  signal,
  fetchImpl,
  verify = verifyGeoipDatabase,
} = {}) {
  if (signal?.aborted) throw cancelledError();
  const targetPath = geoipMmdbPath(dir, platform);
  const targetGeoipDir = geoipDir(dir, platform);
  const existing = await verify(targetPath);
  if (existing.verified) {
    const checkedFresh =
      Number.isFinite(existing.mtimeMs) && Date.now() - existing.mtimeMs < GEOIP_RECHECK_MS;
    const buildFresh =
      Number.isFinite(existing.buildAgeDays) && existing.buildAgeDays <= GEOIP_UPDATE_DAYS;
    if (checkedFresh || buildFresh) {
      return {
        geoipInstalled: true,
        geoipVerified: true,
        geoipPath: targetPath,
        geoipBytes: existing.bytes,
        geoipStatus: "ready",
        geoipError: null,
        downloaded: false,
      };
    }
  }

  const url =
    typeof env?.[GEOIP_URL_ENV] === "string" && env[GEOIP_URL_ENV].trim()
      ? env[GEOIP_URL_ENV].trim()
      : GEOIP_DEFAULT_URL;
  const proxyUrl = resolveGeoipProxyUrl(proxy, env);
  const rawBuffer = await fetchGeoipBuffer(url, { proxyUrl, signal, fetchImpl, onProgress });
  if (signal?.aborted) throw cancelledError();
  const mmdbBuffer = await extractMmdbBuffer(rawBuffer, url);

  await mkdir(dirname(targetPath), { recursive: true, mode: 0o700 });
  const tempPath = `${targetPath}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await writeFile(tempPath, mmdbBuffer, { mode: 0o600 });
    const checked = await verify(tempPath);
    if (!checked.verified) {
      throw new Error(checked.error || "GeoIP database verification failed");
    }
    await rename(tempPath, targetPath);
    await mkdir(targetGeoipDir, { recursive: true, mode: 0o700 });
    await writeFile(join(targetGeoipDir, GEOIP_CONFIG_NAME), "name: GeoIP AIO by daijro\n", {
      mode: 0o600,
    });
    return {
      geoipInstalled: true,
      geoipVerified: true,
      geoipPath: targetPath,
      geoipBytes: checked.bytes,
      geoipStatus: "ready",
      geoipError: null,
      downloaded: true,
    };
  } catch (error) {
    await rm(tempPath, { force: true }).catch(() => {});
    throw error;
  }
}

// --- the manager ------------------------------------------------------------

export function createEnvironmentManager({
  env = process.env,
  platform = process.platform,
  arch = process.arch,
  root,
  installer = defaultInstaller,
  modelInstaller = defaultModelInstaller,
  geoipInstaller,
  proxy,
  freeBytes,
  now = () => new Date().toISOString(),
  idFactory = () => randomUUID(),
} = {}) {
  const dir = root ? resolve(root) : browserEnvironmentRoot(env, platform);
  const modelDir = join(dir, MODEL_DIR_NAME);
  const recordFile = join(dir, INSTALL_RECORD_NAME);
  const resolvedGeoipPath = geoipMmdbPath(dir, platform);
  const effectiveGeoipInstaller =
    typeof geoipInstaller === "function"
      ? geoipInstaller
      : installer === defaultInstaller
        ? defaultGeoipInstaller
        : async ({ dir: installRoot, platform: plat }) => {
            const path = geoipMmdbPath(installRoot, plat);
            const checked = await verifyGeoipDatabase(path);
            return checked.verified
              ? {
                  geoipInstalled: true,
                  geoipVerified: true,
                  geoipPath: path,
                  geoipBytes: checked.bytes,
                  geoipStatus: "ready",
                  geoipError: null,
                  downloaded: false,
                }
              : {
                  geoipInstalled: false,
                  geoipVerified: false,
                  geoipPath: null,
                  geoipBytes: 0,
                  geoipStatus: "skipped",
                  geoipError: null,
                  downloaded: false,
                };
          };

  let job = null;
  let active = null;
  let lastRun = Promise.resolve();

  async function readRecord() {
    let parsed;
    try {
      parsed = JSON.parse(await readFile(recordFile, "utf8"));
    } catch {
      return null;
    }
    if (!parsed || typeof parsed !== "object") return null;
    const executablePath =
      typeof parsed.executablePath === "string" && isAbsolute(parsed.executablePath)
        ? parsed.executablePath
        : null;
    if (!executablePath) return null;
    let info;
    try {
      info = await stat(executablePath);
    } catch {
      return null;
    }
    if (!info.isFile()) return null;
    return {
      version: typeof parsed.version === "string" ? parsed.version : null,
      executablePath,
      bytes:
        Number.isFinite(parsed.bytes) && parsed.bytes >= 0 ? Math.round(parsed.bytes) : null,
      installedAt: typeof parsed.installedAt === "string" ? parsed.installedAt : null,
      checksumVerified: parsed.checksumVerified === true,
      modelDir:
        typeof parsed.modelDir === "string" && isAbsolute(parsed.modelDir)
          ? parsed.modelDir
          : null,
      modelBytes:
        Number.isFinite(parsed.modelBytes) && parsed.modelBytes >= 0
          ? Math.round(parsed.modelBytes)
          : null,
      modelVerified: parsed.modelVerified === true,
      geoipInstalled: parsed.geoipInstalled === true,
      geoipVerified: parsed.geoipVerified === true,
      geoipPath:
        typeof parsed.geoipPath === "string" && isAbsolute(parsed.geoipPath)
          ? parsed.geoipPath
          : null,
      geoipStatus: typeof parsed.geoipStatus === "string" ? parsed.geoipStatus : "missing",
      geoipError: typeof parsed.geoipError === "string" ? parsed.geoipError : null,
    };
  }

  async function writeRecord(result) {
    const payload = {
      version: result?.version || BROWSER_VERSION,
      executablePath: result.executablePath,
      bytes:
        Number.isFinite(result?.bytes) && result.bytes >= 0 ? Math.round(result.bytes) : null,
      installedAt: now(),
      checksumVerified: result?.checksumVerified === true,
      modelDir: result?.modelDir || null,
      modelBytes:
        Number.isFinite(result?.modelBytes) && result.modelBytes >= 0
          ? Math.round(result.modelBytes)
          : null,
      modelVerified: result?.modelVerified === true,
      ...(result?.geoipInstalled === true ? { geoipInstalled: true } : {}),
      ...(result?.geoipVerified === true ? { geoipVerified: true } : {}),
      ...(result?.geoipPath ? { geoipPath: result.geoipPath } : {}),
      ...(result?.geoipStatus ? { geoipStatus: result.geoipStatus } : {}),
      ...(result?.geoipError ? { geoipError: result.geoipError } : {}),
    };
    // The installer's byte total was measured before this record existed, so
    // the stored count must add the record's own size — otherwise the
    // reported installedBytes sits ~350 B short of what is actually on disk.
    // An older record being replaced was part of that measurement and has to
    // come back out. The file grows with the digit count of `bytes`, so the
    // corrected value is solved to a fixed point in a couple of render rounds.
    if (payload.bytes !== null) {
      let previousSize = 0;
      try {
        previousSize = (await stat(recordFile)).size;
      } catch {
        // No record on disk yet: nothing was counted twice.
      }
      const base = payload.bytes - previousSize;
      let bytes = base;
      for (let round = 0; round < 3; round += 1) {
        payload.bytes = bytes;
        const size = Buffer.byteLength(`${JSON.stringify(payload, null, 2)}\n`);
        if (base + size === bytes) break;
        bytes = base + size;
      }
      payload.bytes = bytes;
    }
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const temp = join(dir, `.${INSTALL_RECORD_NAME}.${process.pid}.${randomUUID()}.tmp`);
    await writeFile(temp, `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600 });
    await rename(temp, recordFile);
  }

  function removeRecord() {
    return rm(recordFile, { force: true }).catch(() => {});
  }

  function stateOf(installed, modelInstalled) {
    if (active) return "preparing";
    if (installed && modelInstalled) return "ready";
    if (job?.state === "error") return "error";
    if (job?.state === "cancelled") return "cancelled";
    return "missing";
  }

  function publicJob() {
    if (!job) return null;
    return {
      id: job.id,
      state: job.state,
      attempt: job.attempt,
      startedAt: job.startedAt,
      finishedAt: job.finishedAt,
      progress: { ...job.progress },
      ...(job.geoip ? { geoip: { ...job.geoip } } : {}),
      error: job.error ? { ...job.error } : null,
    };
  }

  async function status() {
    let record = await readRecord();
    // A recorded executable whose install digest is pinned but differs from
    // the asset this plugin build would install is a leftover of the previous
    // pinned build, not a current install: the upgrade left it behind because
    // the multiversion layout never removes old versions. Reporting it as
    // installed would make the environment read ready and the UI would never
    // offer Prepare again, so the stale record reads as absent here. The
    // install.json record itself is not deleted — defaultInstaller reaches
    // the same conclusion from version.json and reinstalls. Overrides carry
    // no comparable pin, so they keep whatever the record says.
    if (record) {
      const asset = browserAssetForHost(env, platform, arch);
      const expected = asset?.sha256 ? asset.sha256.toLowerCase() : null;
      if (asset?.source !== "override" && expected !== null) {
        const recorded = await readRecordedSha256(record.executablePath);
        // Only a recorded digest that differs proves staleness. An install
        // with no recorded digest cannot be proven either way and keeps its
        // legacy unverified standing, matching the installer's reuse scan.
        if (recorded !== null && recorded !== expected) record = null;
      }
    }
    const installed = Boolean(record);
    let installedBytes = record?.bytes ?? null;
    // A record written before bytes were tracked falls back to measuring the
    // browser directory alone: `directoryBytes(dir)` would count the model
    // directory too, and the model's bytes are added separately below, so
    // every model byte would be reported twice.
    if (installed && installedBytes === null) installedBytes = await browserDirBytes(dir);
    // The record only exists while the executable does; the model directory is
    // checked on disk too, so a deleted model reads as not-ready. The full
    // pinned sha256 check happens at install time and in the identity path.
    let modelInstalled = false;
    let modelBytes = 0;
    if (record?.modelDir) {
      try {
        modelInstalled = (await stat(record.modelDir)).isDirectory();
      } catch {
        modelInstalled = false;
      }
      if (modelInstalled) modelBytes = await directoryBytes(record.modelDir);
    }
    const free = freeBytes !== undefined ? freeBytes : await freeSpace(dir);
    const asset = platformAsset(platform, arch);
    let geoipFileInfo = null;
    try {
      const candidate = await stat(resolvedGeoipPath);
      if (candidate.isFile() && candidate.size > 0) geoipFileInfo = candidate;
    } catch {
      geoipFileInfo = null;
    }
    const geoipInstalled = Boolean(geoipFileInfo);
    const geoipVerified = geoipInstalled ? record?.geoipVerified === true : false;
    const geoipStatus = geoipInstalled
      ? geoipVerified
        ? "ready"
        : "installed"
      : record?.geoipStatus === "unavailable"
        ? "unavailable"
        : "missing";
    return {
      state: stateOf(installed, modelInstalled),
      ready: installed && modelInstalled,
      installed,
      modelInstalled,
      geoipInstalled,
      geoipVerified,
      geoipPath: geoipInstalled ? resolvedGeoipPath : null,
      geoipExpectedPath: resolvedGeoipPath,
      geoipBytes: geoipFileInfo ? geoipFileInfo.size : 0,
      geoipStatus,
      geoipError: geoipInstalled ? null : record?.geoipError || null,
      target: BROWSER_VERSION,
      version: record?.version || null,
      executablePath: record?.executablePath || null,
      installDir: dir,
      modelDir: record?.modelDir || modelDir,
      downloadBytes: assetDownloadBytes(asset) + MODEL_DOWNLOAD_BYTES,
      extractedBytes: assetExtractedBytes(asset) + MODEL_EXTRACTED_BYTES,
      modelDownloadBytes: MODEL_DOWNLOAD_BYTES,
      modelExtractedBytes: MODEL_EXTRACTED_BYTES,
      requiredDiskBytes: requiredDiskBytes(platform, arch),
      installedBytes: (installedBytes ?? 0) + modelBytes,
      modelBytes,
      freeBytes: free === undefined ? null : free,
      checksumVerified: installed ? Boolean(record.checksumVerified) : false,
      checksumStatus: installed && record.checksumVerified ? "verified" : "unavailable",
      modelVerified: installed && modelInstalled ? Boolean(record.modelVerified) : false,
      assetOverride: Boolean(env[BROWSER_URL_ENV]),
      assetSupported: Boolean(asset),
      githubToken: Boolean(env.GITHUB_TOKEN),
      platform,
      arch,
    };
  }

  async function prepare({ proxy: prepareProxy } = {}) {
    if (active) return { started: false, job: publicJob() };

    // No pinned build for this platform/arch (e.g. win32:arm64): fail before
    // any disk check so the error names the real cause. An operator-provided
    // NOVADESK_CLEAN_LOGIN_BROWSER_URL still gets its shot in the installer.
    const asset = platformAsset(platform, arch);
    if (!asset && !env[BROWSER_URL_ENV]) {
      throw new EnvironmentError(
        "unsupported_platform",
        SAFE_ERROR_MESSAGES.unsupported_platform,
        422,
      );
    }

    const controller = new AbortController();
    active = { controller, job: null, starting: true };
    try {
      const free = freeBytes !== undefined ? freeBytes : await freeSpace(dir);
      if (
        free !== null &&
        Number.isFinite(free) &&
        free < requiredDiskBytes(platform, arch)
      ) {
        throw new EnvironmentError(
          "insufficient_disk",
          SAFE_ERROR_MESSAGES.insufficient_disk,
          507,
        );
      }
    } catch (error) {
      active = null;
      throw error;
    }

    const thisJob = {
      id: idFactory(),
      state: "preparing",
      attempt: (job?.attempt || 0) + 1,
      startedAt: now(),
      finishedAt: null,
      progress: {
        phase: "browser",
        receivedBytes: 0,
        totalBytes: assetDownloadBytes(asset),
        percent: 0,
      },
      error: null,
    };
    job = thisJob;
    active = { controller, job: thisJob, starting: false };

    const onProgress = (progress) => {
      if (job !== thisJob || controller.signal.aborted) return;
      const phase = progress?.phase === "model" ? "model" : "browser";
      const fallbackTotal =
        phase === "model" ? MODEL_DOWNLOAD_BYTES : assetDownloadBytes(asset);
      const received = Number(progress?.receivedBytes) || 0;
      const total = Number(progress?.totalBytes) || fallbackTotal;
      thisJob.progress = {
        phase,
        receivedBytes: received,
        totalBytes: total,
        percent: total ? Math.max(0, Math.min(100, Math.round((received / total) * 100))) : 0,
      };
    };

    const run = (async () => {
      // Set once the browser's executable has been validated. A model failure
      // after that must not discard a working browser install record; a
      // browser failure before it leaves no half-written record behind.
      let browserValidated = false;
      try {
        const result = await installer({
          dir,
          env,
          platform,
          arch,
          onProgress,
          signal: controller.signal,
          log: () => {},
        });
        if (controller.signal.aborted) throw cancelledError();
        if (!result?.executablePath) {
          throw new EnvironmentError("install_failed", SAFE_ERROR_MESSAGES.install_failed, 500);
        }
        let info;
        try {
          info = await stat(result.executablePath);
        } catch {
          info = null;
        }
        if (!info?.isFile()) {
          throw new EnvironmentError("install_failed", SAFE_ERROR_MESSAGES.install_failed, 500);
        }
        browserValidated = true;

        // The model is a second stage of the same one-time preparation. Its
        // failure is classified under its own codes, never as a browser
        // download failure.
        const model = await modelInstaller({
          dir,
          env,
          platform,
          arch,
          onProgress,
          signal: controller.signal,
          log: () => {},
        });
        if (controller.signal.aborted) throw cancelledError();
        if (!model?.modelDir) {
          throw new EnvironmentError(
            "model_install_failed",
            SAFE_ERROR_MESSAGES.model_install_failed,
            500,
          );
        }
        let modelInfo;
        try {
          modelInfo = await stat(model.modelDir);
        } catch {
          modelInfo = null;
        }
        if (!modelInfo?.isDirectory()) {
          throw new EnvironmentError(
            "model_install_failed",
            SAFE_ERROR_MESSAGES.model_install_failed,
            500,
          );
        }

        if (job !== thisJob) return;
        let geoipResult = {
          geoipInstalled: false,
          geoipVerified: false,
          geoipPath: null,
          geoipBytes: 0,
          geoipStatus: "missing",
          geoipError: null,
          downloaded: false,
        };
        try {
          const provisioned = await effectiveGeoipInstaller({
            dir,
            env,
            platform,
            arch,
            proxy: prepareProxy ?? proxy,
            onProgress: (progress) => {
              if (job !== thisJob || controller.signal.aborted) return;
              // Preserve the model phase in job.progress so existing UI/tests
              // keep seeing model completion as the final required stage, while
              // updating job.geoip for pre-provision telemetry.
              thisJob.geoip = {
                status: "downloading",
                receivedBytes: Number(progress?.receivedBytes) || 0,
                totalBytes: Number(progress?.totalBytes) || 0,
              };
            },
            signal: controller.signal,
            log: () => {},
          });
          if (controller.signal.aborted) throw cancelledError();
          if (provisioned && typeof provisioned === "object") {
            geoipResult = {
              geoipInstalled: provisioned.geoipInstalled === true,
              geoipVerified: provisioned.geoipVerified === true,
              geoipPath: provisioned.geoipPath ?? null,
              geoipBytes: Number(provisioned.geoipBytes) || 0,
              geoipStatus:
                provisioned.geoipStatus ||
                (provisioned.geoipInstalled ? "ready" : "missing"),
              geoipError: provisioned.geoipError ?? null,
              downloaded: provisioned.downloaded === true,
            };
          }
        } catch (geoipError) {
          if (
            controller.signal.aborted ||
            geoipError?.code === "cancelled" ||
            geoipError?.name === "AbortError"
          ) {
            throw geoipError;
          }
          geoipResult = {
            geoipInstalled: false,
            geoipVerified: false,
            geoipPath: null,
            geoipBytes: 0,
            geoipStatus: "unavailable",
            geoipError:
              scrubSensitiveImpitText(String(geoipError?.message ?? geoipError)) ||
              "GeoIP database download failed.",
            downloaded: false,
          };
        }
        thisJob.geoip = {
          status: geoipResult.geoipStatus,
          installed: geoipResult.geoipInstalled,
          verified: geoipResult.geoipVerified,
          error: geoipResult.geoipError,
        };

        const adjustedBytes =
          Number.isFinite(result?.bytes) && result.bytes >= 0
            ? result.bytes + (geoipResult.downloaded ? geoipResult.geoipBytes : 0)
            : result?.bytes;

        await writeRecord({
          ...result,
          bytes: adjustedBytes,
          modelDir: model.modelDir,
          modelBytes: model.modelBytes,
          modelVerified: model.modelVerified === true,
          geoipInstalled: geoipResult.geoipInstalled,
          geoipVerified: geoipResult.geoipVerified,
          geoipPath: geoipResult.geoipPath,
          geoipStatus: geoipResult.geoipStatus,
          geoipError: geoipResult.geoipError,
        });
        thisJob.state = "ready";
        thisJob.error = null;
        env[EXECUTABLE_ENV] = result.executablePath;
      } catch (error) {
        const cancelled =
          controller.signal.aborted ||
          error?.code === "cancelled" ||
          error?.name === "AbortError";
        if (job === thisJob) {
          if (!browserValidated) await removeRecord();
          thisJob.state = cancelled ? "cancelled" : "error";
          thisJob.error = cancelled ? null : safeError(error);
        }
      } finally {
        if (job === thisJob) thisJob.finishedAt = now();
        if (active?.controller === controller) active = null;
      }
    })();
    lastRun = run;
    active.promise = run;
    return { started: true, job: publicJob() };
  }

  function cancel() {
    if (!active) return { cancelled: false, job: publicJob() };
    // The `starting` window is the disk/free-space check before the job
    // object exists. Aborting the controller there still stops the prepare:
    // the run checks the signal before the first byte is written.
    const { controller, job: running } = active;
    if (active.starting) {
      controller.abort();
      active = null;
      return { cancelled: true, job: publicJob() };
    }
    controller.abort();
    if (running) {
      running.state = "cancelled";
      running.finishedAt = now();
      running.error = null;
    }
    active = null;
    return { cancelled: true, job: publicJob() };
  }

  return {
    dir,
    status,
    job: publicJob,
    prepare,
    cancel,
    // Waits for the most recent prepare run. Used by tests; harmless in prod.
    whenSettled: () => lastRun,
  };
}
