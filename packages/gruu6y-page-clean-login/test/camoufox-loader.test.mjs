// H-5: camoufox freezes INSTALL_DIR at module-evaluation time, so the sandbox
// redirect must be in place BEFORE the first import. These tests verify the
// contract both ways: the pure path/symlink helpers, and a real subprocess
// whose first camoufox import goes through the sandboxed loader (the parent
// process may already have camoufox evaluated, so the load-path proof needs a
// clean module cache).
import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { restoreDarwinCacheDir, verifySystemFontProbe } from "../scripts/macos-e2e.mjs";
import {
  CamoufoxSandboxError,
  camoufoxCacheEnv,
  createCamoufoxLoader,
  ensureDarwinInstallSymlink,
  isInsideSandbox,
  withCamoufoxCacheDir,
} from "../lib/camoufox-loader.mjs";

function safeRealpath(target) {
  try {
    return realpathSync(target);
  } catch {
    return null;
  }
}

function darwinHostDiagnostics(sandbox) {
  const home = homedir();
  const tmp = tmpdir();
  const cachePath = join(home, "Library", "Caches", "camoufox");
  const cacheLink = {
    path: cachePath,
    exists: false,
    isSymbolicLink: false,
    readlinkTarget: null,
    realpath: null,
    error: null,
  };
  try {
    const lst = lstatSync(cachePath);
    cacheLink.isSymbolicLink = lst.isSymbolicLink();
    cacheLink.exists = existsSync(cachePath);
    if (cacheLink.isSymbolicLink) {
      cacheLink.readlinkTarget = readlinkSync(cachePath);
    }
    cacheLink.realpath = safeRealpath(cachePath);
  } catch (error) {
    if (error?.code !== "ENOENT") {
      cacheLink.error = String(error?.message ?? error);
    }
  }
  return {
    platform: process.platform,
    arch: process.arch,
    homedir: home,
    tmpdir: tmp,
    realTmpdir: safeRealpath(tmp),
    sandbox,
    realSandbox: safeRealpath(sandbox),
    cacheLink,
  };
}

// In-memory fs mock so symlink and EXDEV migration paths are verified
// deterministically on every OS without ever touching a real home directory.
function fakeFs(entries = {}, overrides = {}) {
  // entries: path -> "dir" | {link: target} ; anything else throws ENOENT
  const calls = [];
  const enoent = (p) => Object.assign(new Error(`ENOENT ${p}`), { code: "ENOENT" });
  const base = {
    calls,
    lstatSync(p) {
      const e = entries[p];
      if (e === "dir") return { isSymbolicLink: () => false };
      if (e && typeof e === "object" && "link" in e) return { isSymbolicLink: () => true };
      throw enoent(p);
    },
    // existsSync follows symlinks (a dangling link reports false).
    existsSync: (p) => {
      const e = entries[p];
      if (e && typeof e === "object" && "link" in e) return e.link in entries;
      return p in entries;
    },
    rmSync: (p, opts) => {
      calls.push(opts ? ["rm", p, opts] : ["rm", p]);
      delete entries[p];
    },
    readlinkSync: (p) => entries[p].link,
    realpathSync: (p) => (entries[p] && entries[p].link) ?? p,
    mkdirSync: (p) => {
      calls.push(["mkdir", p]);
      if (!(p in entries)) entries[p] = "dir";
    },
    renameSync: (from, to) => {
      calls.push(["rename", from, to]);
      entries[to] = entries[from];
      delete entries[from];
    },
    cpSync: (from, to, opts) => {
      calls.push(["cp", from, to, opts]);
      entries[to] = entries[from];
    },
    symlinkSync: (to, at) => {
      calls.push(["symlink", to, at]);
      entries[at] = { link: to };
    },
  };
  return Object.assign(base, overrides);
}

const HOME = process.platform === "win32" ? "C:\\home" : "/home/user";
const REAL = join(HOME, "Library", "Caches", "camoufox");
const DIR = process.platform === "win32" ? "C:\\sandbox" : "/sandbox";
const SANDBOX_INSTALL = join(DIR, "camoufox");

test("camoufoxCacheEnv mirrors the persistent cache redirect for forked hosts", () => {
  // win32 paths.js reads LOCALAPPDATA; linux reads XDG_CACHE_HOME (which also
  // redirects fontconfig's cache). darwin returns {} so Firefox child processes
  // keep the real $HOME (native CoreText/LaunchServices); the install symlink
  // handles INSTALL_DIR isolation there.
  expect(camoufoxCacheEnv("/box", "win32")).toEqual({ LOCALAPPDATA: "/box" });
  expect(camoufoxCacheEnv("/box", "linux")).toEqual({ XDG_CACHE_HOME: "/box" });
  expect(camoufoxCacheEnv("/box", "darwin")).toEqual({});
});

test("withCamoufoxCacheDir uses darwin symlink helper without mutating HOME", async () => {
  const fs = fakeFs();
  const env = { HOME, OTHER: "keep" };
  const events = [];

  const result = await withCamoufoxCacheDir(
    DIR,
    async () => {
      events.push({ phase: "work", home: env.HOME, linked: fs.calls.some(([op]) => op === "symlink") });
      return "ok";
    },
    {
      env,
      platform: "darwin",
      fs,
      home: HOME,
      ensureDarwinSymlink: (targetDir, opts) => {
        events.push({ phase: "symlink", targetDir, home: opts.home, envHome: env.HOME });
        ensureDarwinInstallSymlink(targetDir, opts);
      },
    },
  );

  expect(result).toBe("ok");
  expect(events).toEqual([
    { phase: "symlink", targetDir: DIR, home: HOME, envHome: HOME },
    { phase: "work", home: HOME, linked: true },
  ]);
  expect(env.HOME).toBe(HOME);
  expect(env.OTHER).toBe("keep");
  expect(fs.calls).toContainEqual(["symlink", SANDBOX_INSTALL, REAL]);

  // Never injects HOME when originally unset, and propagates work errors cleanly.
  const unsetEnv = {};
  let symlinkCalls = 0;
  await expect(
    withCamoufoxCacheDir(
      DIR,
      async () => {
        expect("HOME" in unsetEnv).toBe(false);
        throw new Error("boom");
      },
      {
        env: unsetEnv,
        platform: "darwin",
        ensureDarwinSymlink: () => {
          symlinkCalls += 1;
        },
      },
    ),
  ).rejects.toThrow("boom");
  expect(symlinkCalls).toBe(1);
  expect("HOME" in unsetEnv).toBe(false);
});

test("withCamoufoxCacheDir redirects and restores LOCALAPPDATA on win32 and XDG_CACHE_HOME on linux", async () => {
  const winEnv = { LOCALAPPDATA: "C:\\real\\local" };
  let winSeen = null;
  await withCamoufoxCacheDir("C:\\sandbox", async () => { winSeen = winEnv.LOCALAPPDATA; }, { env: winEnv, platform: "win32" });
  expect(winSeen).toBe("C:\\sandbox");
  expect(winEnv.LOCALAPPDATA).toBe("C:\\real\\local");

  const linEnv = { XDG_CACHE_HOME: "/real/cache" };
  let linSeen = null;
  await withCamoufoxCacheDir("/sandbox", async () => { linSeen = linEnv.XDG_CACHE_HOME; }, { env: linEnv, platform: "linux" });
  expect(linSeen).toBe("/sandbox");
  expect(linEnv.XDG_CACHE_HOME).toBe("/real/cache");

  // Restores on throw and deletes key when it was originally unset.
  const unsetWin = {};
  let seenUnset = null;
  await expect(
    withCamoufoxCacheDir(
      "C:\\sandbox",
      async () => {
        seenUnset = unsetWin.LOCALAPPDATA;
        throw new Error("boom");
      },
      { env: unsetWin, platform: "win32" },
    ),
  ).rejects.toThrow("boom");
  expect(seenUnset).toBe("C:\\sandbox");
  expect("LOCALAPPDATA" in unsetWin).toBe(false);
});

test("loadCamoufoxSandboxed runs ensureImpitNativeBinding BEFORE cache redirect on win32, linux, and darwin", async () => {
  const envCases = [
    { platform: "win32", key: "LOCALAPPDATA", real: "C:\\real\\local", sandbox: "C:\\sandbox" },
    { platform: "linux", key: "XDG_CACHE_HOME", real: "/real/cache", sandbox: "/sandbox" },
  ];

  for (const { platform, key, real, sandbox } of envCases) {
    const processEnv = { [key]: real };
    const callerEnv = { CLEAN_LOGIN_IMPIT_REGISTRY: "http://mirror.local" };
    const events = [];

    const load = createCamoufoxLoader({
      ensureImpit: async ({ env, platform: p }) => {
        events.push({
          phase: "heal",
          platform: p,
          registry: env.CLEAN_LOGIN_IMPIT_REGISTRY,
          processEnvValue: processEnv[key],
        });
      },
      importCamoufox: async () => {
        events.push({
          phase: "import",
          processEnvValue: processEnv[key],
        });
        return { INSTALL_DIR: join(sandbox, "camoufox") };
      },
    });

    const mod = await load(sandbox, { env: callerEnv, platform, processEnv });
    expect(mod.INSTALL_DIR).toBeTruthy();
    expect(events).toEqual([
      {
        phase: "heal",
        platform,
        registry: "http://mirror.local",
        // Env must NOT be mutated while healing/fetching npm tarballs!
        processEnvValue: real,
      },
      {
        phase: "import",
        // Env IS redirected during import("camoufox") even when callerEnv is a clone!
        processEnvValue: sandbox,
      },
    ]);
    // Env is restored immediately after import("camoufox") finishes.
    expect(processEnv[key]).toBe(real);
  }

  // On darwin: ensureImpit runs BEFORE ensureDarwinSymlink, HOME is never mutated.
  const darwinProcessEnv = { HOME };
  const darwinCallerEnv = { CLEAN_LOGIN_IMPIT_REGISTRY: "http://mirror.local" };
  const darwinEvents = [];

  const loadDarwin = createCamoufoxLoader({
    ensureImpit: async ({ env, platform: p }) => {
      darwinEvents.push({
        phase: "heal",
        platform: p,
        registry: env.CLEAN_LOGIN_IMPIT_REGISTRY,
        home: darwinProcessEnv.HOME,
      });
    },
    ensureDarwinSymlink: (targetDir, opts) => {
      darwinEvents.push({
        phase: "symlink",
        targetDir,
        homeOption: opts.home,
        home: darwinProcessEnv.HOME,
      });
    },
    importCamoufox: async () => {
      darwinEvents.push({
        phase: "import",
        home: darwinProcessEnv.HOME,
      });
      return { INSTALL_DIR: REAL };
    },
  });

  const darwinMod = await loadDarwin(DIR, {
    env: darwinCallerEnv,
    platform: "darwin",
    processEnv: darwinProcessEnv,
    home: HOME,
  });
  expect(darwinMod.INSTALL_DIR).toBe(REAL);
  expect(darwinEvents).toEqual([
    { phase: "heal", platform: "darwin", registry: "http://mirror.local", home: HOME },
    { phase: "symlink", targetDir: DIR, homeOption: HOME, home: HOME },
    { phase: "import", home: HOME },
  ]);
  expect(darwinProcessEnv.HOME).toBe(HOME);
});

test("loadCamoufoxSandboxed clears cache slot on failed heal, symlink, or import without leaking env", async () => {
  const processEnv = { HOME };
  let healAttempts = 0;
  let symlinkAttempts = 0;
  let importAttempts = 0;

  const load = createCamoufoxLoader({
    ensureImpit: async () => {
      healAttempts += 1;
      expect(processEnv.HOME).toBe(HOME);
      if (healAttempts === 1) throw new Error("registry down");
    },
    ensureDarwinSymlink: () => {
      symlinkAttempts += 1;
      expect(processEnv.HOME).toBe(HOME);
      if (symlinkAttempts === 1) throw new Error("symlink blocked");
    },
    importCamoufox: async () => {
      importAttempts += 1;
      expect(processEnv.HOME).toBe(HOME);
      if (importAttempts === 1) throw new Error("transient import error");
      return { INSTALL_DIR: REAL };
    },
  });

  // Attempt 1: heal fails -> cache cleared, symlink & import never called.
  await expect(load(DIR, { platform: "darwin", processEnv, home: HOME })).rejects.toThrow("registry down");
  expect(processEnv.HOME).toBe(HOME);
  expect(symlinkAttempts).toBe(0);
  expect(importAttempts).toBe(0);

  // Attempt 2: heal succeeds, symlink fails -> cache cleared, import never called.
  await expect(load(DIR, { platform: "darwin", processEnv, home: HOME })).rejects.toThrow("symlink blocked");
  expect(processEnv.HOME).toBe(HOME);
  expect(importAttempts).toBe(0);

  // Attempt 3: heal & symlink succeed, import fails -> cache cleared.
  await expect(load(DIR, { platform: "darwin", processEnv, home: HOME })).rejects.toThrow("transient import error");
  expect(processEnv.HOME).toBe(HOME);

  // Attempt 4: succeeds and caches result for subsequent calls.
  const first = await load(DIR, { platform: "darwin", processEnv, home: HOME });
  const second = await load(DIR, { platform: "darwin", processEnv, home: HOME });
  expect(first).toBe(second);
  expect(processEnv.HOME).toBe(HOME);
  expect(healAttempts).toBe(4);
  expect(symlinkAttempts).toBe(3);
  expect(importAttempts).toBe(2);
});

test("isInsideSandbox accepts the sandbox itself and its children only", () => {
  const sandbox = join(tmpdir(), "cl-sandbox-x");
  expect(isInsideSandbox(sandbox, sandbox)).toBe(true);
  expect(isInsideSandbox(join(sandbox, "camoufox"), sandbox)).toBe(true);
  expect(isInsideSandbox(join(sandbox, "camoufox", "bin"), sandbox)).toBe(true);
  expect(isInsideSandbox(join(sandbox, "Library", "Caches", "camoufox"), sandbox)).toBe(true);
  expect(isInsideSandbox(`${sandbox}-evil`, sandbox)).toBe(false);
  expect(isInsideSandbox(join(sandbox, "..", "outside"), sandbox)).toBe(false);
  expect(isInsideSandbox(null, sandbox)).toBe(false);
  expect(isInsideSandbox("/anywhere", null)).toBe(false);
});

// A clean Bun process: no test in this file (or a sibling file that Bun may
// run first) can have evaluated camoufox yet. Spawning with HOME=fakeHome
// isolates darwin's os.homedir() cleanly (Bun honors HOME inherited at spawn)
// so real ~/Library/Caches/camoufox is never touched while verifying that
// INSTALL_DIR resolves inside the sandbox directory.
test("loadCamoufoxSandboxed pins INSTALL_DIR inside the sandbox (fresh process)", () => {
  const sandbox = mkdtempSync(join(tmpdir(), "cl-camoufox-loader-"));
  const fakeHome = mkdtempSync(join(tmpdir(), "cl-camoufox-home-"));
  try {
    const result = spawnSync(
      process.execPath,
      [
        "-e",
        `import { loadCamoufoxSandboxed } from ${JSON.stringify(join(import.meta.dir, "..", "lib", "camoufox-loader.mjs").replace(/\\/g, "/"))};
         const dir = ${JSON.stringify(sandbox.replace(/\\/g, "/"))};
         const camoufox = await loadCamoufoxSandboxed(dir, { env: { ...process.env } });
         console.log(JSON.stringify({ installDir: camoufox.INSTALL_DIR ?? null, homeAfter: process.env.HOME ?? null }));`,
      ],
      {
        cwd: join(import.meta.dir, ".."),
        env: { ...process.env, HOME: fakeHome },
        encoding: "utf8",
        timeout: 30_000,
      },
    );
    if (result.error?.code === "ENOENT" || (result.status === null && /not found/i.test(result.stderr ?? ""))) {
      // camoufox not installed in this environment: skip with a named reason.
      console.log("skip: camoufox package not available in test environment");
      return;
    }
    if (result.status !== 0) {
      console.log(`subprocess failed: ${result.stderr ?? result.stdout}`);
      console.log(`hostDiagnostics=${JSON.stringify(darwinHostDiagnostics(sandbox))}`);
    }
    expect(result.status).toBe(0);
    const { installDir, homeAfter } = JSON.parse(result.stdout.trim().split("\n").pop());
    if (!isInsideSandbox(installDir, sandbox)) {
      // Diagnose before asserting: which of the two paths escaped the sandbox?
      console.log(`installDir=${installDir} homeAfter=${homeAfter} sandbox=${sandbox}`);
      console.log(`hostDiagnostics=${JSON.stringify(darwinHostDiagnostics(sandbox))}`);
    }
    expect(installDir).toBeTruthy();
    expect(isInsideSandbox(installDir, sandbox)).toBe(true);
    expect(homeAfter).toBe(fakeHome);

    const fakeHomeCache = join(fakeHome, "Library", "Caches", "camoufox");
    if (process.platform === "darwin") {
      expect(lstatSync(fakeHomeCache).isSymbolicLink()).toBe(true);
      expect(realpathSync(installDir)).toBe(realpathSync(join(sandbox, "camoufox")));
    } else {
      expect(existsSync(fakeHomeCache)).toBe(false);
      expect(() => lstatSync(fakeHomeCache)).toThrow();
    }
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test("darwin loader links a fresh cache path into the sandbox", () => {
  const fs = fakeFs();
  ensureDarwinInstallSymlink(DIR, { fs, home: HOME });
  expect(fs.calls).toContainEqual(["symlink", SANDBOX_INSTALL, REAL]);
  expect(fs.calls.filter(([op]) => op === "rename")).toEqual([]);
});

test("darwin loader migrates a pre-existing real install before linking", () => {
  const fs = fakeFs({ [REAL]: "dir" });
  ensureDarwinInstallSymlink(DIR, { fs, home: HOME });
  expect(fs.calls).toContainEqual(["rename", REAL, SANDBOX_INSTALL]);
  expect(fs.calls).toContainEqual(["symlink", SANDBOX_INSTALL, REAL]);
});

test("darwin loader handles EXDEV cross-device migration via cpSync and removes source before linking", () => {
  const entries = { [REAL]: "dir" };
  const fs = fakeFs(entries, {
    renameSync(from, to) {
      fs.calls.push(["rename-exdev", from, to]);
      throw Object.assign(new Error("cross-device link not permitted"), { code: "EXDEV" });
    },
  });

  ensureDarwinInstallSymlink(DIR, { fs, home: HOME });

  const cpIndex = fs.calls.findIndex(
    ([op, from, to, opts]) =>
      op === "cp" &&
      from === REAL &&
      to === SANDBOX_INSTALL &&
      opts?.recursive === true &&
      opts?.verbatimSymlinks === true,
  );
  const rmIndex = fs.calls.findIndex(
    ([op, target, opts]) => op === "rm" && target === REAL && opts?.recursive === true && opts?.force === true,
  );
  const linkIndex = fs.calls.findIndex(
    ([op, to, at]) => op === "symlink" && to === SANDBOX_INSTALL && at === REAL,
  );
  expect(cpIndex).toBeGreaterThan(-1);
  expect(rmIndex).toBeGreaterThan(cpIndex);
  expect(linkIndex).toBeGreaterThan(rmIndex);
  expect(entries[SANDBOX_INSTALL]).toBe("dir");
  expect(entries[REAL]).toEqual({ link: SANDBOX_INSTALL });
});

test("darwin loader rolls back partial EXDEV cpSync on error and preserves realInstall", () => {
  const entries = { [REAL]: "dir" };
  const fs = fakeFs(entries, {
    renameSync() {
      throw Object.assign(new Error("EXDEV"), { code: "EXDEV" });
    },
    cpSync(from, to, opts) {
      fs.calls.push(["cp-fail", from, to, opts]);
      entries[to] = "dir"; // simulate partial copy written before disk full
      throw Object.assign(new Error("no space left on device"), { code: "ENOSPC" });
    },
  });

  expect(() => ensureDarwinInstallSymlink(DIR, { fs, home: HOME })).toThrow("no space left on device");
  // Partial destination cleaned up, original realInstall completely untouched, no symlink created.
  expect(fs.calls).toContainEqual(["rm", SANDBOX_INSTALL, { recursive: true, force: true }]);
  expect(fs.calls.some(([op, target]) => op === "rm" && target === REAL)).toBe(false);
  expect(fs.calls.some(([op]) => op === "symlink")).toBe(false);
  expect(entries[REAL]).toBe("dir");
  expect(SANDBOX_INSTALL in entries).toBe(false);
});

test("darwin loader rethrows non-EXDEV renameSync errors without copying or deleting", () => {
  const entries = { [REAL]: "dir" };
  const fs = fakeFs(entries, {
    renameSync() {
      throw Object.assign(new Error("permission denied"), { code: "EACCES" });
    },
  });

  expect(() => ensureDarwinInstallSymlink(DIR, { fs, home: HOME })).toThrow("permission denied");
  expect(fs.calls.some(([op]) => op === "cp" || op === "rm" || op === "symlink")).toBe(false);
  expect(entries[REAL]).toBe("dir");
});

test("darwin loader repairs a dangling link it left behind", () => {
  // The plugin data dir was deleted after an earlier run: our symlink now
  // dangles. Relink instead of refusing — the debris is ours.
  const gone = join(HOME, "deleted-plugin-dir");
  const fs = fakeFs({ [REAL]: { link: gone }, [join(DIR, "parent")]: undefined });
  ensureDarwinInstallSymlink(DIR, { fs, home: HOME });
  expect(fs.calls).toContainEqual(["rm", REAL]);
  expect(fs.calls).toContainEqual(["symlink", SANDBOX_INSTALL, REAL]);
});

test("darwin loader refuses a foreign symlink and an occupied sandbox", () => {
  const elsewhere = join(HOME, "elsewhere");
  const foreign = fakeFs({ [REAL]: { link: elsewhere }, [elsewhere]: "dir" });
  expect(() => ensureDarwinInstallSymlink(DIR, { fs: foreign, home: HOME })).toThrow(CamoufoxSandboxError);

  // real dir exists AND the sandbox target is already occupied: no rename.
  const occupied = fakeFs({ [REAL]: "dir", [SANDBOX_INSTALL]: "dir" });
  expect(() => ensureDarwinInstallSymlink(DIR, { fs: occupied, home: HOME })).toThrow(CamoufoxSandboxError);
  expect(occupied.calls.filter(([op]) => op === "rename" || op === "symlink")).toEqual([]);
});

test("restoreDarwinCacheDir cleans fresh-host symlinks inside sandboxRoot and ignores foreign links", () => {
  const sandboxRoot = join(HOME, "tmp-sandbox");
  const browserDir = join(sandboxRoot, "browser");
  const migratedDir = join(browserDir, "camoufox");

  // Fresh host: symlink into sandboxRoot is removed.
  const entriesFresh = { [migratedDir]: "dir", [REAL]: { link: migratedDir } };
  const fsFresh = fakeFs(entriesFresh);
  const freshRes = restoreDarwinCacheDir({
    preExistingCacheLink: { exists: false, isSymbolicLink: false },
    realCachePath: REAL,
    sandboxRoot,
    browserDir,
    fs: fsFresh,
  });
  expect(freshRes.action).toBe("removed-symlink");
  expect(REAL in entriesFresh).toBe(false);
  expect(fsFresh.calls).toContainEqual(["rm", REAL, { force: true }]);

  // Fresh host: foreign symlink outside sandboxRoot is untouched.
  const foreignTarget = join(HOME, "other-cache");
  const entriesForeign = { [foreignTarget]: "dir", [REAL]: { link: foreignTarget } };
  const fsForeign = fakeFs(entriesForeign);
  const foreignRes = restoreDarwinCacheDir({
    preExistingCacheLink: { exists: false, isSymbolicLink: false },
    realCachePath: REAL,
    sandboxRoot,
    browserDir,
    fs: fsForeign,
  });
  expect(foreignRes).toEqual({ action: "noop" });
  expect(entriesForeign[REAL]).toEqual({ link: foreignTarget });
  expect(fsForeign.calls).toEqual([]);
});

test("restoreDarwinCacheDir restores pre-existing real user cache before rmSync(sandboxRoot), including EXDEV fallback", () => {
  const sandboxRoot = join(HOME, "tmp-sandbox");
  const browserDir = join(sandboxRoot, "browser");
  const migratedDir = join(browserDir, "camoufox");

  // Case 1: Normal rename restoration.
  const entriesRename = { [migratedDir]: "dir", [REAL]: { link: migratedDir } };
  const fsRename = fakeFs(entriesRename);
  const resRename = restoreDarwinCacheDir({
    preExistingCacheLink: { exists: true, isSymbolicLink: false },
    realCachePath: REAL,
    sandboxRoot,
    browserDir,
    fs: fsRename,
  });
  expect(resRename).toEqual({ action: "restored-real-dir", from: migratedDir, to: REAL });
  expect(entriesRename[REAL]).toBe("dir");
  expect(migratedDir in entriesRename).toBe(false);

  // Case 2: Cross-device EXDEV fallback restores via cpSync + rmSync(migratedDir).
  const entriesExdev = { [migratedDir]: "dir", [REAL]: { link: migratedDir } };
  const fsExdev = fakeFs(entriesExdev, {
    renameSync() {
      throw Object.assign(new Error("EXDEV"), { code: "EXDEV" });
    },
  });
  const resExdev = restoreDarwinCacheDir({
    preExistingCacheLink: { exists: true, isSymbolicLink: false },
    realCachePath: REAL,
    sandboxRoot,
    browserDir,
    fs: fsExdev,
  });
  expect(resExdev).toEqual({ action: "restored-real-dir", from: migratedDir, to: REAL });
  expect(fsExdev.calls).toContainEqual(["cp", migratedDir, REAL, { recursive: true, verbatimSymlinks: true }]);
  expect(fsExdev.calls).toContainEqual(["rm", migratedDir, { recursive: true, force: true }]);
  expect(entriesExdev[REAL]).toBe("dir");
  expect(migratedDir in entriesExdev).toBe(false);

  // Case 3: EXDEV cpSync failure cleans partial copy and keeps migratedDir intact so caller does not delete sandboxRoot.
  const entriesFail = { [migratedDir]: "dir", [REAL]: { link: migratedDir } };
  const fsFail = fakeFs(entriesFail, {
    renameSync() {
      throw Object.assign(new Error("EXDEV"), { code: "EXDEV" });
    },
    cpSync(from, to) {
      entriesFail[to] = "dir";
      throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
    },
  });
  expect(() =>
    restoreDarwinCacheDir({
      preExistingCacheLink: { exists: true, isSymbolicLink: false },
      realCachePath: REAL,
      sandboxRoot,
      browserDir,
      fs: fsFail,
    }),
  ).toThrow("disk full");
  expect(entriesFail[migratedDir]).toBe("dir");
  expect(REAL in entriesFail).toBe(false);

  // Case 4: Real-filesystem verification proving user files survive rmSync(sandboxRoot).
  const tmpBase = mkdtempSync(join(tmpdir(), "cl-restore-real-"));
  try {
    const fakeUserHome = join(tmpBase, "home");
    const realCachePath = join(fakeUserHome, "Library", "Caches", "camoufox");
    const realSandboxRoot = join(tmpBase, "sandbox");
    const realBrowserDir = join(realSandboxRoot, "browser");
    const realMigrated = join(realBrowserDir, "camoufox");
    mkdirSync(join(fakeUserHome, "Library", "Caches"), { recursive: true });
    mkdirSync(realMigrated, { recursive: true });
    writeFileSync(join(realMigrated, "user-sentinel.txt"), "precious-user-cache\n", "utf8");
    symlinkSync(realMigrated, realCachePath, process.platform === "win32" ? "junction" : "dir");

    const restored = restoreDarwinCacheDir({
      preExistingCacheLink: { exists: true, isSymbolicLink: false },
      realCachePath,
      sandboxRoot: realSandboxRoot,
      browserDir: realBrowserDir,
    });
    expect(restored.action).toBe("restored-real-dir");

    // Now delete sandboxRoot just like macos-e2e's finally block does.
    rmSync(realSandboxRoot, { recursive: true, force: true });
    expect(lstatSync(realCachePath).isSymbolicLink()).toBe(false);
    expect(readFileSync(join(realCachePath, "user-sentinel.txt"), "utf8")).toBe("precious-user-cache\n");
  } finally {
    rmSync(tmpBase, { recursive: true, force: true });
  }
});

test("macos-e2e verifies real system fonts and restores ~/Library/Caches/camoufox before deleting sandboxRoot", () => {
  expect(verifySystemFontProbe({ latinDetected: true, cjkDetected: true })).toEqual({ ok: true });
  expect(() => verifySystemFontProbe({ latinDetected: false, cjkDetected: true })).toThrow(/Latin/);
  expect(() => verifySystemFontProbe({ latinDetected: true, cjkDetected: false })).toThrow(/CJK/);
  expect(() => verifySystemFontProbe(null)).toThrow(/object/);

  const source = readFileSync(join(import.meta.dir, "..", "scripts", "macos-e2e.mjs"), "utf8");
  expect(source).not.toContain("fontsCount:");
  expect(source).toContain("measureText");
  expect(source).toContain("restoreDarwinCacheDir(");
  const restoreIdx = source.lastIndexOf("restoreDarwinCacheDir(");
  const rmSandboxIdx = source.lastIndexOf("rmSync(sandboxRoot");
  expect(restoreIdx).toBeGreaterThan(-1);
  expect(rmSandboxIdx).toBeGreaterThan(restoreIdx);
});
