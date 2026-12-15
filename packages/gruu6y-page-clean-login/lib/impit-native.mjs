// Self-healing for impit's native binding.
//
// Why this file exists: camoufox@0.5.9's ip.js statically imports `impit` at
// module-evaluation time, so ANY camoufox import evaluates impit too. impit's
// prebuilt napi-rs binding is an OPTIONAL dependency (impit-win32-x64-msvc
// etc.), and a host that reinstalls the plugin's node_modules while skipping
// optional dependencies — or an install that was pruned or corrupted — leaves
// impit importable in name only: the import throws "impit couldn't load
// native bindings", camoufox can never load, and every browser sign-in fails
// before it starts (issue #134).
//
// The host's package manager is outside this plugin's control, so the fix is
// runtime self-healing: before camoufox is imported, verify the binding for
// this platform is present, and when it is missing download the exact tarball
// from the npm registry (integrity-checked against the registry's sha512) and
// place it where impit's own loader looks for it. Both target locations are
// part of impit's documented resolution order:
//   1. node_modules/impit/impit-node.<platform>-<arch>[.msvc].node  (colocated)
//   2. node_modules/impit-<platform>-<arch>[-msvc]/ as a package
// We write BOTH sides: the platform package directory (what impit actually
// requires second) and the colocated file (impit's first, fastest lookup).
// Writes are atomic (temp file + rename) so a concurrent or interrupted heal
// never leaves a half-written .node that loads as garbage.

import { createHash } from "node:crypto";
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

export class ImpitNativeError extends Error {
  constructor(code, message, { cause, retryable = false } = {}) {
    super(message, cause ? { cause } : undefined);
    this.name = "ImpitNativeError";
    this.code = code;
    if (retryable) this.retryable = true;
  }
}

export const DEFAULT_IMPIT_TIMEOUT_MS = 15_000;
export const DEFAULT_IMPIT_REGISTRIES = Object.freeze([
  "https://registry.npmjs.org",
  "https://registry.npmmirror.com",
]);

// Single-flight coalescing keyed by the resolved target binding path so
// concurrent callers in the same process share one in-flight heal instead of
// racing to overwrite `.node` (which causes Windows EBUSY/EPERM).
const healingPromises = new Map();

// The npm registry base. An override exists for tests (a local tarball
// server) and for operators behind a mirror; it is the ONLY part of the
// download path that is configurable, so the integrity model never depends
// on unpinned third-party bytes.
export function impitRegistryBase(env = process.env) {
  const override = env?.CLEAN_LOGIN_IMPIT_REGISTRY;
  return (typeof override === "string" && override.trim()) || DEFAULT_IMPIT_REGISTRIES[0];
}

// Ordered list of registries to try. When CLEAN_LOGIN_IMPIT_REGISTRY is set
// explicitly, strictly respect only that registry; otherwise try npmjs first
// and automatically fall back to npmmirror on network/timeout/5xx errors.
export function impitRegistryBases(env = process.env) {
  const override = env?.CLEAN_LOGIN_IMPIT_REGISTRY;
  if (typeof override === "string" && override.trim()) {
    return [override.trim()];
  }
  return [...DEFAULT_IMPIT_REGISTRIES];
}

function requestSignal(signal, timeoutMs = DEFAULT_IMPIT_TIMEOUT_MS) {
  const ms = Number(timeoutMs);
  const timeout = Number.isFinite(ms) && ms > 0 ? AbortSignal.timeout(Math.floor(ms)) : null;
  if (signal && timeout) return AbortSignal.any([signal, timeout]);
  return signal ?? timeout ?? undefined;
}

// impit pins its binding packages to its own version. The version of the
// installed impit package is authoritative; the fallback matches the version
// camoufox@0.5.9 depends on (^0.14.1 → 0.14.9 at pin time) and exists so a
// half-installed tree (impit directory present but package.json unreadable)
// still heals something coherent.
const FALLBACK_IMPIT_VERSION = "0.14.9";

// The platform triple impit's napi-rs loader keys on, mirrored from impit's
// own index.js. `libc` only matters on linux: glibc hosts use `-gnu`, musl
// hosts `-musl`. Anything outside the eight published targets is reported as
// unsupported instead of healing garbage.
export function impitBindingTarget(platform = process.platform, arch = process.arch, libc = detectLibc()) {
  if (platform === "darwin") {
    if (arch === "arm64") return { suffix: "darwin-arm64", pkg: "impit-darwin-arm64" };
    if (arch === "x64") return { suffix: "darwin-x64", pkg: "impit-darwin-x64" };
  }
  if (platform === "win32") {
    if (arch === "x64") return { suffix: "win32-x64-msvc", pkg: "impit-win32-x64-msvc" };
    if (arch === "arm64") return { suffix: "win32-arm64-msvc", pkg: "impit-win32-arm64-msvc" };
  }
  if (platform === "linux") {
    const lib = libc === "musl" ? "musl" : "gnu";
    if (arch === "x64") return { suffix: `linux-x64-${lib}`, pkg: `impit-linux-x64-${lib}` };
    if (arch === "arm64") return { suffix: `linux-arm64-${lib}`, pkg: `impit-linux-arm64-${lib}` };
  }
  return null;
}

// glibc vs musl. impit's own loader tries /usr/bin/ldd, then the process
// report, then `ldd --version`; filesystem + report cover every host this
// plugin supports without spawning anything, so the child-process fallback
// is deliberately dropped.
export function detectLibc(platform = process.platform) {
  if (platform !== "linux") return null;
  try {
    const ldd = readFileSync("/usr/bin/ldd", "utf8");
    if (ldd.includes("musl")) return "musl";
    if (ldd.includes("GLIBC") || ldd.includes("glibc")) return "glibc";
  } catch {
    // no ldd — fall through to the report
  }
  try {
    const report = process.report?.getReport?.();
    if (report?.header?.glibcVersionRuntime) return "glibc";
    if (Array.isArray(report?.sharedObjects) && report.sharedObjects.some((f) => /libc\.musl-|ld-musl-/.test(f))) {
      return "musl";
    }
  } catch {
    // older runtimes: assume glibc, the far more common case
  }
  return "glibc";
}

function requireFrom(entryFile) {
  return createRequire(entryFile);
}

// Where `import "impit"` resolves to from this module. A plugin installed by
// a package manager has impit in node_modules; anything else (a partial
// install, a test sandbox) resolves to null and the caller treats impit as
// entirely absent.
export function resolveImpitRoot(fromFile = new URL(import.meta.url)) {
  try {
    const req = requireFrom(fromFile);
    const entry = req.resolve("impit");
    // entry is .../node_modules/impit/index.wrapper.js
    return join(entry, "..");
  } catch {
    return null;
  }
}

// The version of the installed impit package, or null when it cannot be read.
export function installedImpitVersion(impitRoot) {
  try {
    const pkg = JSON.parse(readFileSync(join(impitRoot, "package.json"), "utf8"));
    return typeof pkg.version === "string" && pkg.version ? pkg.version : null;
  } catch {
    return null;
  }
}

// A binding counts as usable when impit's loader would find it: either the
// colocated .node file inside the impit package or the platform package in
// node_modules. Size is checked because a zero-byte leftover from an
// interrupted write must not count as present — impit would dlopen it and
// crash with a far worse error than the missing-binding one.
export function impitBindingStatus({ impitRoot, target, requireResolve }) {
  if (!impitRoot || !target) return { present: false, location: null };
  const colocated = join(impitRoot, `impit-node.${target.suffix}.node`);
  if (isNonEmptyFile(colocated)) return { present: true, location: colocated };
  try {
    const resolved = (requireResolve ?? requireFrom(join(impitRoot, "index.wrapper.js")).resolve)(target.pkg);
    if (resolved) {
      if (resolved.endsWith(".node")) {
        if (isNonEmptyFile(resolved)) return { present: true, location: resolved };
      } else {
        // The package has no root .node main; resolution landed on a JS file
        // or directory and the binary sits beside it under its platform name.
        const dir = resolved.endsWith(".js") || resolved.endsWith(".json") ? join(resolved, "..") : resolved;
        const candidate = join(dir, `impit-node.${target.suffix}.node`);
        if (isNonEmptyFile(candidate)) return { present: true, location: candidate };
      }
    }
  } catch {
    // not resolvable — absent
  }
  return { present: false, location: null };
}

function isNonEmptyFile(path) {
  try {
    const stat = statSync(path);
    return stat.isFile() && stat.size > 0;
  } catch {
    return false;
  }
}

// npm tarball integrity: the registry metadata carries the tarball's sha512
// in subresource-integrity form. The download is only trusted when the bytes
// hash to exactly that value — a mirror, proxy or registry override can swap
// the tarball but cannot forge the digest the official metadata published.
// With a registry override the metadata comes from the same override, so the
// check still binds bytes to what THAT registry advertised.
async function fetchJson(url, { signal, timeoutMs = DEFAULT_IMPIT_TIMEOUT_MS, fetchImpl = fetch } = {}) {
  let response;
  try {
    response = await fetchImpl(url, {
      signal: requestSignal(signal, timeoutMs),
      headers: { accept: "application/json" },
    });
  } catch (error) {
    throw new ImpitNativeError(
      "impit_registry_unreachable",
      `The npm registry could not be reached: ${error?.message ?? error}`,
      { cause: error, retryable: !signal?.aborted },
    );
  }
  if (!response.ok) {
    throw new ImpitNativeError(
      "impit_registry_unreachable",
      `The npm registry answered ${response.status} for the impit binding metadata.`,
      { retryable: response.status >= 500 && response.status < 600 },
    );
  }
  try {
    return await response.json();
  } catch (error) {
    throw new ImpitNativeError(
      "impit_registry_unreachable",
      `The npm registry returned invalid metadata: ${error?.message ?? error}`,
      { cause: error, retryable: !signal?.aborted },
    );
  }
}

async function fetchTarball(
  url,
  expectedIntegrity,
  { signal, timeoutMs = DEFAULT_IMPIT_TIMEOUT_MS, fetchImpl = fetch } = {},
) {
  let response;
  try {
    response = await fetchImpl(url, { signal: requestSignal(signal, timeoutMs) });
  } catch (error) {
    throw new ImpitNativeError(
      "impit_download_failed",
      `The impit binding tarball could not be downloaded: ${error?.message ?? error}`,
      { cause: error, retryable: !signal?.aborted },
    );
  }
  if (!response.ok || !response.body) {
    throw new ImpitNativeError(
      "impit_download_failed",
      `The impit binding tarball could not be downloaded (HTTP ${response.status}).`,
      { retryable: response.status >= 500 && response.status < 600 },
    );
  }
  let bytes;
  try {
    bytes = new Uint8Array(await response.arrayBuffer());
  } catch (error) {
    throw new ImpitNativeError(
      "impit_download_failed",
      `The impit binding tarball download was interrupted: ${error?.message ?? error}`,
      { cause: error, retryable: !signal?.aborted },
    );
  }
  const actual = `sha512-${createHash("sha512").update(bytes).digest("base64")}`;
  if (expectedIntegrity && actual !== expectedIntegrity) {
    throw new ImpitNativeError(
      "impit_integrity_mismatch",
      "The downloaded impit binding does not match the npm registry's sha512; refusing to install it.",
    );
  }
  return bytes;
}

// Minimal, dependency-free untar for exactly one purpose: extracting the
// binding package's files from its npm tarball. npm tarballs are gzipped
// ustar archives whose entries are regular files under `package/…`; anything
// else (hardlinks, devices, absolute paths, `..` escapes) is skipped, so a
// hostile or malformed archive cannot write outside the target directory.
async function extractNpmTarball(tgzBytes, targetDir, fsOps = { mkdirSync, writeFileSync }) {
  const { gunzipSync } = await import("node:zlib");
  const tar = gunzipSync(Buffer.from(tgzBytes));
  const extracted = [];
  let offset = 0;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((b) => b === 0)) break;
    const name = readTarString(header, 0, 100);
    const prefix = readTarString(header, 345, 155);
    const fullName = prefix ? `${prefix}/${name}` : name;
    const size = parseTarOctal(header, 124, 12);
    const type = String.fromCharCode(header[156]);
    const bodyStart = offset + 512;
    if (type === "0" || type === "\0" || type === "") {
      const rel = fullName.startsWith("package/") ? fullName.slice("package/".length) : null;
      if (rel && !rel.startsWith("/") && !rel.split("/").includes("..") && rel.length > 0) {
        const dest = join(targetDir, ...rel.split("/"));
        fsOps.mkdirSync(join(dest, ".."), { recursive: true });
        fsOps.writeFileSync(dest, tar.subarray(bodyStart, bodyStart + size));
        extracted.push(dest);
      }
    }
    offset = bodyStart + Math.ceil(size / 512) * 512;
  }
  return extracted;
}

function readTarString(buf, offset, length) {
  const slice = buf.subarray(offset, offset + length);
  const end = slice.indexOf(0);
  return slice.toString("utf8", 0, end === -1 ? length : end);
}

function parseTarOctal(buf, offset, length) {
  const raw = readTarString(buf, offset, length).trim();
  return raw ? parseInt(raw, 8) : 0;
}

// Download and install the binding for `target` at version `version` into
// node_modules beside the impit package. Both write targets impit's loader
// checks are populated:
//   <node_modules>/<pkg>/impit-node.<suffix>.node  (the package form)
//   <impitRoot>/impit-node.<suffix>.node           (the colocated form)
// Every write goes through a temp file in the same directory followed by a
// rename; an interrupted heal therefore leaves either the old state or the
// new one, never a partial binary.
export async function installImpitBinding({
  impitRoot,
  target,
  version,
  env = process.env,
  registryBase,
  registryBases,
  timeoutMs = DEFAULT_IMPIT_TIMEOUT_MS,
  signal,
  fetchImpl = fetch,
  fs = {},
} = {}) {
  const fsOps = {
    copyFileSync: fs.copyFileSync ?? copyFileSync,
    mkdirSync: fs.mkdirSync ?? mkdirSync,
    renameSync: fs.renameSync ?? renameSync,
    rmSync: fs.rmSync ?? rmSync,
    writeFileSync: fs.writeFileSync ?? writeFileSync,
  };
  const nodeModules = join(impitRoot, "..");
  const bases =
    Array.isArray(registryBases) && registryBases.length > 0
      ? registryBases
      : typeof registryBase === "string" && registryBase.trim()
        ? [registryBase.trim()]
        : impitRegistryBases(env);

  let tgz;
  let lastError = null;
  for (let i = 0; i < bases.length; i += 1) {
    const base = bases[i];
    const metadataUrl = `${base.replace(/\/+$/, "")}/${target.pkg}/${version}`;
    try {
      const metadata = await fetchJson(metadataUrl, { signal, timeoutMs, fetchImpl });
      const dist = metadata?.dist ?? {};
      if (!dist.tarball || !dist.integrity) {
        throw new ImpitNativeError(
          "impit_registry_unreachable",
          `The npm registry has no tarball metadata for ${target.pkg}@${version}.`,
        );
      }
      tgz = await fetchTarball(dist.tarball, dist.integrity, { signal, timeoutMs, fetchImpl });
      lastError = null;
      break;
    } catch (error) {
      const wrapped =
        error instanceof ImpitNativeError
          ? error
          : new ImpitNativeError(
              "impit_registry_unreachable",
              `The npm registry could not be reached: ${error?.message ?? error}`,
              { cause: error, retryable: !signal?.aborted },
            );
      lastError = wrapped;
      const hasNext = i + 1 < bases.length;
      if (!hasNext || !wrapped.retryable || signal?.aborted) {
        throw wrapped;
      }
    }
  }
  if (lastError) throw lastError;

  const staging = join(nodeModules, `.cl-heal-${target.pkg}-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);
  try {
    fsOps.rmSync(staging, { recursive: true, force: true });
    fsOps.mkdirSync(staging, { recursive: true });
    const extracted = await extractNpmTarball(tgz, staging, fsOps);
    const binaryName = `impit-node.${target.suffix}.node`;
    const binary = join(staging, binaryName);
    if (!isNonEmptyFile(binary)) {
      // The tarball layout changed upstream; nothing was committed, so the
      // user is no worse off than before the heal.
      throw new ImpitNativeError(
        "impit_heal_failed",
        `The ${target.pkg} tarball did not contain ${binaryName}; the binding cannot be repaired automatically.`,
      );
    }
    // Commit the platform package atomically: move any previous copy aside,
    // rename the staged tree into place, then drop the leftover. Directory
    // renames are atomic on every supported platform for same-volume moves,
    // and staging is created inside node_modules precisely so the volume is
    // the same.
    const pkgDir = join(nodeModules, target.pkg);
    const retired = join(nodeModules, `.cl-retired-${target.pkg}-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);
    fsOps.rmSync(retired, { recursive: true, force: true });
    let hadPrevious = false;
    try {
      fsOps.renameSync(pkgDir, retired);
      hadPrevious = true;
    } catch {
      // no previous package — fine
    }
    try {
      fsOps.renameSync(staging, pkgDir);
    } catch (error) {
      // Restore the previous copy so a failed commit never downgrades a
      // working (or at least no worse) install.
      if (hadPrevious) {
        try { fsOps.renameSync(retired, pkgDir); } catch { /* best effort */ }
      }
      throw new ImpitNativeError("impit_heal_failed", `The impit binding could not be installed: ${error?.message ?? error}`, { cause: error });
    }
    fsOps.rmSync(retired, { recursive: true, force: true });
    // The colocated copy inside node_modules/impit is impit's first lookup
    // and costs one small file copy; write it atomically as well.
    const colocated = join(impitRoot, binaryName);
    const tempColocated = join(impitRoot, `.cl-heal-${binaryName}-${process.pid}-${Math.random().toString(36).slice(2, 10)}`);
    try {
      fsOps.copyFileSync(join(pkgDir, binaryName), tempColocated);
      fsOps.renameSync(tempColocated, colocated);
    } catch {
      // A read-only impit package directory must not fail the heal: the
      // platform package form alone already satisfies impit's loader.
      try {
        fsOps.rmSync(tempColocated, { force: true });
      } catch {
        // Best effort cleanup.
      }
    }
    return { binary: join(pkgDir, binaryName), colocated: isNonEmptyFile(colocated) ? colocated : null, extracted: extracted.length };
  } catch (error) {
    if (error instanceof ImpitNativeError) throw error;
    throw new ImpitNativeError(
      "impit_install_failed",
      `The impit binding could not be installed: ${error?.message ?? error}`,
      { cause: error },
    );
  } finally {
    try {
      fsOps.rmSync(staging, { recursive: true, force: true });
    } catch {
      // Best-effort cleanup; a read-only directory must not mask the original error.
    }
  }
}

// The entry point the camoufox loader calls before importing camoufox.
// Returns a small report; never throws for the "nothing to do" case. A failed
// heal throws ImpitNativeError with a code the caller maps to an honest,
// actionable error instead of camoufox's raw "couldn't load native bindings".
export async function ensureImpitNativeBinding({
  env = process.env,
  platform = process.platform,
  arch = process.arch,
  fromFile = new URL(import.meta.url),
  registryBase,
  registryBases,
  timeoutMs = DEFAULT_IMPIT_TIMEOUT_MS,
  signal,
  fetchImpl = fetch,
  fs,
} = {}) {
  const impitRoot = resolveImpitRoot(fromFile);
  const target = impitBindingTarget(platform, arch);
  if (!target) {
    throw new ImpitNativeError(
      "impit_platform_unsupported",
      `This platform (${platform}-${arch}) has no prebuilt impit binding; the login browser cannot run here.`,
    );
  }
  if (!impitRoot) {
    // impit itself is missing entirely — the dependency tree is broken beyond
    // a single file, and reinstalling one piece by hand would paper over a
    // much bigger problem.
    throw new ImpitNativeError(
      "impit_package_missing",
      "The impit package is missing from the plugin's dependencies; reinstall the plugin.",
    );
  }
  const binaryName = `impit-node.${target.suffix}.node`;
  const resolvedTarget = resolve(impitRoot, "..", target.pkg, binaryName);
  const bindingKey = process.platform === "win32" ? resolvedTarget.toLowerCase() : resolvedTarget;
  const inflight = healingPromises.get(bindingKey);
  if (inflight) {
    return inflight;
  }

  const status = impitBindingStatus({ impitRoot, target });
  if (status.present) {
    return { state: "present", location: status.location };
  }
  const version = installedImpitVersion(impitRoot) ?? FALLBACK_IMPIT_VERSION;
  const run = Promise.resolve().then(async () => {
    try {
      const installed = await installImpitBinding({
        impitRoot,
        target,
        version,
        env,
        registryBase,
        registryBases,
        timeoutMs,
        signal,
        fetchImpl,
        fs,
      });
      return { state: "healed", location: installed.binary, version };
    } finally {
      if (healingPromises.get(bindingKey) === run) {
        healingPromises.delete(bindingKey);
      }
    }
  });
  healingPromises.set(bindingKey, run);
  return run;
}
