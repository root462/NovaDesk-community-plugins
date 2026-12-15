// The single door through which this process imports camoufox.
//
// Why this file exists: camoufox's paths.js computes INSTALL_DIR from
// LOCALAPPDATA (Windows), os.homedir()/Library/Caches (macOS) or
// XDG_CACHE_HOME (Linux) at module-evaluation time and freezes it. On macOS
// under Bun 1.4.x, os.homedir() honors HOME inherited at process spawn, NOT
// runtime process.env.HOME mutations inside an already-running process. A
// redirect that wraps the import with a try/finally env restore only works if
// the module has not been evaluated yet — any earlier import anywhere (the
// fingerprint loader in account-identity, the browser host in
// browser-launcher, a previous install) freezes INSTALL_DIR forever and the
// redirect silently becomes a no-op, so the browser install lands in the
// user's real shared cache.
//
// Routing every import through `loadCamoufoxSandboxed` makes the first
// evaluation deterministic: the redirect is applied BEFORE the import (and
// narrowed strictly to the `import("camoufox")` window) and the cached promise
// is shared by every caller, so there is exactly one INSTALL_DIR and it is
// always inside the plugin's own browser directory.

import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { ensureImpitNativeBinding } from "./impit-native.mjs";

// How each platform is steered into the sandbox. camoufox offers NO env var
// for the install root (paths.js picks it at module-eval), so the redirect
// has to hit whatever primitive paths.js reads:
//  - win32: LOCALAPPDATA — honored when absolute; INSTALL_DIR becomes
//    <LOCALAPPDATA>/camoufox/camoufox/Cache, so we pass `dir` itself.
//  - linux: XDG_CACHE_HOME — honored as-is.
//  - darwin: Bun's os.homedir() honors HOME inherited at process spawn, NOT
//    runtime process.env.HOME mutation inside an already-running process (such
//    as NovaDesk's plugin host). Instead, ensureDarwinInstallSymlink(dir) links
//    <homedir>/Library/Caches/camoufox -> <dir>/camoufox before
//    `import("camoufox")` evaluates paths.js; a pre-existing real directory is
//    migrated into the sandbox first so its bytes stay reachable through the
//    link.
//
// The persistent env-var half of the redirect for forked browser hosts.
// Forked hosts need LOCALAPPDATA / XDG_CACHE_HOME in their process env so
// runtime writes (fontconfig, camoufox's own cache) land under the same sandbox
// root. darwin deliberately returns {} so Firefox child processes keep the
// real $HOME (native CoreText/LaunchServices behavior); the install symlink
// handles INSTALL_DIR isolation there.
export function camoufoxCacheEnv(dir, platform = process.platform) {
  if (platform === "darwin") return {};
  if (platform === "win32") return { LOCALAPPDATA: dir };
  return { XDG_CACHE_HOME: dir };
}

function cacheRedirect(dir, platform, { fs, home, ensureDarwinSymlink = ensureDarwinInstallSymlink } = {}) {
  if (platform === "darwin") {
    ensureDarwinSymlink(dir, { fs, home });
    return null; // Bun's os.homedir() ignores runtime HOME mutation; the symlink does the work
  }
  const [key, value] = Object.entries(camoufoxCacheEnv(dir, platform))[0];
  return { key, value };
}

export class CamoufoxSandboxError extends Error {
  constructor(message) {
    super(message);
    this.name = "CamoufoxSandboxError";
  }
}

// ~/Library/Caches/camoufox -> <dir>/camoufox. Runs before camoufox's
// paths.js evaluates, so every write under INSTALL_DIR lands in the plugin
// data dir. A foreign symlink or an unmigratable real directory is reported
// instead of silently writing outside the sandbox.
// Exported for tests — production callers should go through
// loadCamoufoxSandboxed, which invokes this before the first camoufox import.
export function ensureDarwinInstallSymlink(dir, { fs, home } = {}) {
  const fsOps = fs ?? {
    cpSync,
    existsSync,
    lstatSync,
    mkdirSync,
    readlinkSync,
    renameSync,
    rmSync,
    symlinkSync,
    realpathSync,
  };
  const realInstall = join(home ?? homedir(), "Library", "Caches", "camoufox");
  const sandboxInstall = join(dir, "camoufox");
  const link = () => {
    // Create the target first: a dangling link is invisible to realpath, so
    // isInsideSandbox could never prove INSTALL_DIR stays in the sandbox.
    fsOps.mkdirSync(sandboxInstall, { recursive: true });
    fsOps.mkdirSync(dirname(realInstall), { recursive: true });
    fsOps.symlinkSync(sandboxInstall, realInstall, "dir");
  };
  let stat;
  try {
    stat = fsOps.lstatSync(realInstall);
  } catch (error) {
    if (error?.code === "ENOENT") {
      // Nothing at the real path yet — create the target dir and link it.
      link();
      return;
    }
    throw error;
  }

  if (stat.isSymbolicLink()) {
    if (canonical(realInstall) === canonical(sandboxInstall)) return;
    // Re-linkable debris is either a dead target (our plugin dir was
    // deleted) or one under os.tmpdir() — only this plugin's test sandboxes
    // live there, never a user's real install. Anything else is foreign.
    const target = fsOps.readlinkSync ? fsOps.readlinkSync(realInstall) : canonical(realInstall);
    if (!fsOps.existsSync(realInstall) || isInsideSandbox(target, tmpdir())) {
      fsOps.rmSync(realInstall);
      link();
      return;
    }
    throw new CamoufoxSandboxError(`${realInstall} is a symlink to somewhere else (target: ${target})`);
  }

  // A real directory from a pre-sandbox install: migrate its bytes into the
  // sandbox, then link so other camoufox consumers keep working.
  if (fsOps.existsSync(sandboxInstall)) {
    throw new CamoufoxSandboxError(`${sandboxInstall} already exists; cannot migrate ${realInstall}`);
  }
  fsOps.mkdirSync(dirname(sandboxInstall), { recursive: true });
  try {
    fsOps.renameSync(realInstall, sandboxInstall);
  } catch (renameError) {
    if (renameError?.code !== "EXDEV") throw renameError;
    try {
      fsOps.cpSync(realInstall, sandboxInstall, { recursive: true, verbatimSymlinks: true });
    } catch (copyError) {
      try {
        fsOps.rmSync(sandboxInstall, { recursive: true, force: true });
      } catch {
        // Best-effort cleanup of partial copy; preserve realInstall intact.
      }
      throw copyError;
    }
    fsOps.rmSync(realInstall, { recursive: true, force: true });
  }
  link();
}

// Point camoufox's cache root at `dir` for the duration of `work`, restoring
// env vars afterwards on win32/linux or ensuring the darwin install symlink
// beforehand without mutating HOME. The redirect only matters on the first
// import; keeping env mutation narrow ensures other code (including Firefox
// child processes) still sees the real user environment.
export async function withCamoufoxCacheDir(
  dir,
  work,
  {
    env = process.env,
    platform = process.platform,
    fs,
    home,
    ensureDarwinSymlink = ensureDarwinInstallSymlink,
  } = {},
) {
  const redirect = cacheRedirect(dir, platform, { fs, home, ensureDarwinSymlink });
  if (!redirect) return await work(); // darwin: the symlink redirect is already done
  const { key, value } = redirect;
  const previous = env[key];
  env[key] = value;
  try {
    return await work();
  } finally {
    if (previous === undefined) delete env[key];
    else env[key] = previous;
  }
}

// Factory exported for unit tests so loader caching, env scoping, and heal
// ordering can be exercised in isolation without poisoning the process-wide
// singleton cache.
export function createCamoufoxLoader({
  ensureImpit = ensureImpitNativeBinding,
  importCamoufox = () => import("camoufox"),
  ensureDarwinSymlink = ensureDarwinInstallSymlink,
} = {}) {
  let cached = null;

  // Import camoufox with its install root pinned inside `dir`. The promise is
  // cached: once camoufox has evaluated, the redirect is pointless anyway, so
  // every later call hands back the same module. `dir` is the plugin's sandbox
  // browser directory (browserEnvironmentRoot).
  //
  // Before the very first import, impit's native binding is healed if missing:
  // camoufox's ip.js statically imports `impit`, whose prebuilt binding is an
  // optional dependency that a reinstall can drop (issue #134). The heal runs
  // BEFORE `withCamoufoxCacheDir` so neither process.env (LOCALAPPDATA /
  // XDG_CACHE_HOME) nor the darwin install symlink is touched while fetching
  // npm tarballs over the network — only `import("camoufox")` itself runs
  // inside the redirect.
  //
  // A failed load must NOT poison the cache: the rejection is dropped from the
  // cache slot so the next caller re-runs the heal instead of reusing the dead
  // promise forever.
  return function loadCamoufoxSandboxed(
    dir,
    {
      env = process.env,
      platform = process.platform,
      processEnv = process.env,
      fs,
      home,
      ensureDarwinSymlink: callEnsureDarwinSymlink = ensureDarwinSymlink,
    } = {},
  ) {
    if (!cached) {
      cached = (async () => {
        await ensureImpit({ env, platform });
        return withCamoufoxCacheDir(dir, importCamoufox, {
          env: processEnv,
          platform,
          fs,
          home,
          ensureDarwinSymlink: callEnsureDarwinSymlink,
        });
      })();
      // A rejection here means either the heal failed or camoufox genuinely
      // cannot load; either way the next attempt must re-run the heal instead
      // of reusing the dead promise forever.
      const attempt = cached;
      attempt.catch(() => {
        if (cached === attempt) cached = null;
      });
    }
    return cached;
  };
}

export const loadCamoufoxSandboxed = createCamoufoxLoader();

// Safety net for the install path: after loading (and after any install that
// was already imported by someone else), verify the directory camoufox will
// actually write to sits inside the sandbox. Callers map a false return to
// EnvironmentError("install_dir_mismatch") — better to refuse than to fill the
// user's real cache with a second browser.
export function camoufoxInstallDir(camoufox) {
  return camoufox?.INSTALL_DIR ?? null;
}

function canonical(path) {
  // The sandbox lives under os.tmpdir(), which macOS symlinks (/var ->
  // /private/var); camoufox resolves INSTALL_DIR through the real path, so
  // the comparison must follow links too. The install dir itself does not
  // exist yet (and on macOS sits several nonexistent levels deep, under
  // Library/Caches), so realpath the deepest ancestor that does exist and
  // reattach the missing tail.
  let candidate = resolve(path);
  const tail = [];
  for (;;) {
    try {
      return join(realpathSync(candidate), ...tail.reverse());
    } catch {
      const parent = dirname(candidate);
      if (parent === candidate) return resolve(path);
      tail.push(basename(candidate));
      candidate = parent;
    }
  }
}

export function isInsideSandbox(installDir, sandboxDir) {
  if (!installDir || !sandboxDir) return false;
  const root = canonical(sandboxDir);
  const target = canonical(installDir);
  if (target === root) return true;
  return target.startsWith(root.endsWith(sep) ? root : `${root}${sep}`);
}
