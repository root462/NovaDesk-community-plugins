import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  APP_DIR_NAME,
  findAgyBinary,
  getAgySettingsFile,
  getCacheDir,
  getCacheFile,
  getHookDir,
  getWrapperStateFile,
  isWsl,
} from "./paths.mjs";
import { acquireLocalLock, atomicWriteJson, prepareQuotaCache, readCache, stripBom } from "./cache.mjs";
import { messages } from "./i18n.mjs";
import { WEBDAV_HOOK_FILE } from "./webdav.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const TEE_SCRIPT_PATH = path.resolve(__dirname, "..", "bin", "statusline-tee.mjs");
const LEGACY_WINDOWS_COMMAND = "powershell.exe -NoLogo -NoProfile -NonInteractive -EncodedCommand ";
const WINDOWS_LAUNCHER = "statusline-tee.cmd";
class SetupError extends Error {
  constructor(key, detail) {
    super(key);
    this.detail = detail;
  }
}

function setupMessage(err, locale) {
  if (err.code === "INVALID_QUOTA_CACHE") return messages(locale).invalidQuotaCache;
  return err instanceof SetupError
    ? [messages(locale)[err.message], err.detail].filter(Boolean).join(" ")
    : err.message;
}

function resolveTargetFile(filePath) {
  return fs.lstatSync(filePath, { throwIfNoEntry: false })?.isSymbolicLink()
    ? fs.realpathSync(filePath)
    : path.resolve(filePath);
}

function windowsLauncher(cacheDir) {
  return path.join(cacheDir, WINDOWS_LAUNCHER);
}

function escapeCmdDirectory(directory) {
  // PUSHD accepts spaces with command extensions and needs no literal quotes.
  if (!/^[a-z]:[\\/]/i.test(directory) || /[%!"\r\n]/.test(directory)) {
    throw new SetupError("unsupportedWindowsPath");
  }
  return directory.replace(/[&()^]/g, "^$&");
}

function quoteShell(value) {
  return "'" + value.replace(/'/g, "'\\''") + "'";
}

function quotePowerShell(value) {
  return `'${value.replace(/'/g, "''")}'`;
}

function isOurCommand(command, { cacheDir, saved, target }) {
  if (typeof command !== "string") return false;
  if (saved?.settingsFile === target && saved.installedCommand === command) return true;
  const launcher = windowsLauncher(cacheDir).replace(/\\/g, "/");
  const suffixes = [
    ` ${quoteShell(path.join(cacheDir, "bin", "statusline-tee.mjs"))} --managed`,
    ` ${quoteShell(TEE_SCRIPT_PATH)}`,
  ];
  const launchPrefix = `call "${launcher}"`;
  const encoded = command.startsWith(LEGACY_WINDOWS_COMMAND) ? command.slice(LEGACY_WINDOWS_COMMAND.length) : "";
  const windowsScript = /^[A-Za-z0-9+/]+={0,2}$/.test(encoded)
    ? Buffer.from(encoded, "base64").toString("utf16le")
    : "";
  const windowsSuffix = ` ${quotePowerShell(path.join(cacheDir, "bin", "statusline-tee.mjs"))} --managed; exit $LASTEXITCODE`;
  const launchSuffix = /^[a-z]:[\\/]/i.test(cacheDir) && !/[%!"\r\n]/.test(cacheDir)
    ? `&&pushd ${escapeCmdDirectory(cacheDir)}&&.\\${WINDOWS_LAUNCHER} `
    : "";
  const launchParts = launchSuffix ? command.split(launchSuffix) : [];
  return command === launcher || command === launchPrefix ||
    (command.startsWith(`${launchPrefix} `) && /^"[^"\r\n]+"$/.test(command.slice(launchPrefix.length + 1))) ||
    (launchParts.length === 2 && launchParts[0].startsWith("pushd ") &&
      /^[a-z0-9_.-]+\.exe$/i.test(launchParts[1])) ||
    (windowsScript.endsWith(windowsSuffix) &&
      /^& '(?:[^']|'')+'$/.test(windowsScript.slice(0, -windowsSuffix.length))) ||
    suffixes.some((suffix) => command.endsWith(suffix) &&
      /^'(?:[^']|'\\'')*'$/.test(command.slice(0, -suffix.length)));
}

function readWrapperState(file, target) {
  try {
    const saved = JSON.parse(fs.readFileSync(file, "utf8"));
    if (saved && Object.hasOwn(saved, "originalStatusLine") &&
        (!saved.settingsFile || saved.settingsFile === target)) return saved;
  } catch {
    // A missing or malformed backup cannot be restored safely.
  }
  return null;
}

function readSettings(target) {
  if (!fs.lstatSync(target).isFile()) throw new SetupError("regularSettings");
  const raw = fs.readFileSync(target, "utf8");
  let settings;
  try {
    settings = JSON.parse(stripBom(raw));
  } catch {
    throw new SetupError("invalidSettings");
  }
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) {
    throw new SetupError("invalidSettings");
  }
  return { raw, settings };
}

function readSettingsIfPresent(target) {
  try {
    return readSettings(target);
  } catch (err) {
    if (err.code !== "ENOENT") throw err;
    return { raw: undefined, settings: {} };
  }
}

function checkSettingsUnchanged(target, raw) {
  if (readSettingsIfPresent(target).raw !== raw) {
    throw new SetupError("settingsChanged");
  }
}

function writeSettings(target, raw, settings) {
  checkSettingsUnchanged(target, raw);
  atomicWriteJson(target, settings);
}

function lockStatusLine(cacheDir) {
  const release = acquireLocalLock(path.join(cacheDir, "statusline-setup.lock"));
  if (!release) throw new SetupError("statusLineBusy");
  return release;
}

const hookFiles = ["bin/statusline-tee.mjs", "lib/cache.mjs", "lib/paths.mjs", "lib/i18n.mjs", "lib/webdav.mjs"];

function stageHook(hookDir) {
  for (const dir of [hookDir, path.join(hookDir, "bin"), path.join(hookDir, "lib")]) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (!fs.lstatSync(dir).isDirectory()) throw new SetupError("linkDirectory");
  }
  for (const name of hookFiles) {
    const target = path.join(hookDir, name);
    const existing = fs.lstatSync(target, { throwIfNoEntry: false });
    if (!existing) {
      fs.copyFileSync(new URL(`../${name}`, import.meta.url), target, fs.constants.COPYFILE_EXCL);
    } else if (!existing.isFile() ||
        !fs.readFileSync(target).equals(fs.readFileSync(new URL(`../${name}`, import.meta.url)))) {
      throw new SetupError("differentHook");
    }
  }
}

function upgradeManagedHook(hookDir) {
  for (const dir of [hookDir, path.join(hookDir, "bin"), path.join(hookDir, "lib")]) {
    if (!fs.lstatSync(dir).isDirectory()) throw new SetupError("linkDirectory");
  }
  // Only replace files matching published versions. Update dependencies before the entrypoint.
  const previous = {
    "lib/webdav.mjs": [
      "434321660b8b7b4b95e498f34e5b7bcb86f76a7d7730f0c9661f2459d6eb6a7a",
      "23644aaccd469d36c87e2a47e3dd1e38bf26000109168ee8d017b66c969d1241",
      "0cc99e53657c0abd071f988df4b98e9f5eddce24853aa24370ae5a4a7c1f1727",
      "18fb20cefd33f378201e09347aaab1dc031216a342937b5216ca446a49012be1",
    ],
    "lib/cache.mjs": [
      "dd942ce2fa1928b38ca1b0d301ea2e3b400a92f8032cc314f0d1bfdcd2c5814b",
      "3454afe6cfdc9ec6f2c33aa0a08727ff23bc7d56a2687b284fbb762e2366b8d9",
      "004ab708013c47eb8b66561aa63e321e1592c1842c1bd7d8af2ac4ed5f159574",
    ],
    "bin/statusline-tee.mjs": [
      "8656599498c15ab8521d86169551f653ab68bbd3c2fe042cb91723cd054d4d80",
      "eb0b3609db388d83a01e0c521d42a3dcfa7f4ed00e1f0954682f92c88552d913",
      "036b2bb528dc5e9739be4557b13f30765b18e01a45840e5f6820f624df31eaf8",
    ],
  };
  const changes = [];
  for (const [file, known] of Object.entries(previous)) {
    const target = path.join(hookDir, file);
    const next = fs.readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
    const entry = fs.lstatSync(target, { throwIfNoEntry: false });
    if (!entry && file === "lib/webdav.mjs") {
      changes.push({ target, next, create: true });
      continue;
    }
    if (!entry?.isFile()) throw new SetupError("differentHook");
    const current = fs.readFileSync(target, "utf8").replaceAll("\r\n", "\n");
    if (current === next.replaceAll("\r\n", "\n")) continue;
    if (!known.includes(createHash("sha256").update(current).digest("hex"))) throw new SetupError("differentHook");
    changes.push({ target, next });
  }
  for (const { target, next, create } of changes) {
    if (create) {
      fs.writeFileSync(target, next, { flag: "wx", mode: 0o600 });
      continue;
    }
    const temporary = `${target}.${randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temporary, next, { flag: "wx", mode: 0o600 });
      fs.renameSync(temporary, target);
    } finally {
      fs.rmSync(temporary, { force: true });
    }
  }
}

function buildPlatformCommand({ platform, execPath, hookDir }) {
  if (platform === "win32") {
    const runtime = path.basename(execPath);
    if (!/^[a-z0-9_.-]+\.exe$/i.test(runtime)) throw new SetupError("unsupportedWindowsPath");
    return `pushd ${escapeCmdDirectory(path.dirname(execPath))}&&pushd ${escapeCmdDirectory(hookDir)}&&.\\${WINDOWS_LAUNCHER} ${runtime}`;
  }

  if (isWsl(process.env, platform) && execPath.startsWith("/mnt/")) {
    throw new SetupError("windowsInWsl", execPath);
  }
  return `${quoteShell(execPath)} ${quoteShell(path.join(hookDir, hookFiles[0]))} --managed`;
}

function stageWindowsLauncher(hookDir) {
  // Restore the original working directory before running the collector and chained HUD.
  const launcher = windowsLauncher(hookDir);
  const body = [
    "@echo off",
    "setlocal DisableDelayedExpansion",
    'set "NOVADESK_HOOK=%~dp0bin\\statusline-tee.mjs"',
    "popd",
    'set "NOVADESK_RUNTIME=%~f1"',
    "popd",
    '"%NOVADESK_RUNTIME%" "%NOVADESK_HOOK%" --managed',
    "exit /b %errorlevel%",
    "",
  ].join("\r\n");
  try {
    fs.writeFileSync(launcher, body, { flag: "wx" });
  } catch (err) {
    if (err.code !== "EEXIST" || !fs.lstatSync(launcher).isFile() ||
        fs.readFileSync(launcher, "ascii") !== body) throw err;
  }
}

function verifyHook(command, platform) {
  const windows = platform === "win32";
  const probe = spawnSync(windows ? "cmd.exe" : "/bin/sh", windows ? ["/d", "/c", command] : ["-c", command], {
    input: '{"probe":"statusline"}',
    encoding: "utf8",
    timeout: 4000,
    windowsHide: true,
    env: {
      ...process.env,
      NOVADESK_ANTIGRAVITY_QUOTA_HOOK_CHECK: "1",
      NOVADESK_ANTIGRAVITY_QUOTA_READONLY_NESTED: "0",
    },
  });
  if (probe.status !== 0 || probe.stdout?.trim() !== "novadesk-statusline-ok") {
    throw new SetupError("launcherFailed");
  }
}

function readHookState(hookDir, legacyFile, target) {
  const hook = fs.lstatSync(hookDir, { throwIfNoEntry: false });
  if (hook && !hook.isDirectory()) throw new SetupError("linkDirectory");
  const stateFile = path.join(hookDir, "wrapper-state.json");
  const record = fs.lstatSync(stateFile, { throwIfNoEntry: false });
  if (record) {
    if (!record.isFile()) throw new SetupError("regularRecord");
    const saved = readWrapperState(stateFile, target);
    if (!saved?.installedStatusLine || saved.installedCommand !== saved.installedStatusLine.command ||
        typeof saved.hadStatusLine !== "boolean" || saved.settingsFile !== target) {
      throw new SetupError("invalidRecord");
    }
    return { stateFile, saved };
  }
  return { stateFile, saved: readWrapperState(legacyFile, target), legacy: true };
}

function referencesHook(command, hookDir) {
  const normalize = value => process.platform === "win32" ? value.replace(/\\/g, "/").toLowerCase() : value;
  return typeof command === "string" && normalize(command).includes(normalize(hookDir));
}

export function getStatusLineState({
  locale,
  settingsFile = getAgySettingsFile(),
  wrapperStateFile = getWrapperStateFile(),
  cacheDir = path.dirname(wrapperStateFile),
  hookDir = wrapperStateFile === getWrapperStateFile() ? getHookDir() : path.join(cacheDir, "hook"),
} = {}) {
  try {
    const target = resolveTargetFile(settingsFile);
    const { saved } = readHookState(hookDir, wrapperStateFile, target);
    const { settings } = readSettingsIfPresent(target);
    if (saved?.installedStatusLine) {
      if (saved.captureDisabled) {
        const current = settings.statusLine;
        const owned = isOurCommand(current?.command, { cacheDir: hookDir, saved, target });
        return {
          canRestore: true, retained: true,
          matchesInstalled: sameStatusLine(current, saved.installedStatusLine),
          canCleanup: !owned && !referencesHook(current?.command, hookDir),
          cacheFile: saved.customCache === true ? saved.cacheFile : undefined,
        };
      }
      let capture = "notInvoked";
      if (settings.statusLine?.command !== saved.installedCommand || settings.statusLine.enabled === false) {
        capture = "notActive";
      } else {
        try {
          const status = JSON.parse(fs.readFileSync(path.join(hookDir, "capture-status.json"), "utf8")).status;
          if (["saved", "noQuota", "invalidInput", "writeFailed"].includes(status)) capture = status;
        } catch {
          // No capture result yet.
        }
      }
      return { canRestore: true, capture, cacheFile: saved.customCache === true ? saved.cacheFile : undefined };
    }
    if (saved || isOurCommand(settings.statusLine?.command, { cacheDir, target }) ||
        isOurCommand(settings.statusLine?.command, { cacheDir: hookDir, target })) {
      return { canRestore: true };
    }
    return { canRestore: false };
  } catch (err) {
    return { error: setupMessage(err, locale) };
  }
}

export function diagnose({
  settingsFile = getAgySettingsFile(),
  cacheFile = getCacheFile(),
  cacheDir = getCacheDir(),
  wrapperStateFile = getWrapperStateFile(),
  hookDir = wrapperStateFile === getWrapperStateFile() ? getHookDir() : path.join(cacheDir, "hook"),
  platform = process.platform,
} = {}) {
  const agyPath = findAgyBinary();

  let settingsStatus = "missing";
  let currentCommand = null;
  let modelProvider = null;
  if (fs.existsSync(settingsFile)) {
    try {
      const target = resolveTargetFile(settingsFile);
      const { settings: parsed } = readSettings(target);
      modelProvider = typeof parsed.modelProvider === "string" ? parsed.modelProvider : null;
      const sl = parsed.statusLine;
      if (!sl || typeof sl !== "object" || !sl.command) {
        settingsStatus = "unconfigured";
      } else {
        currentCommand = sl.command;
        const { saved } = readHookState(hookDir, wrapperStateFile, target);
        settingsStatus = isOurCommand(sl.command, { cacheDir, saved, target }) ||
          isOurCommand(sl.command, { cacheDir: hookDir, target })
          ? "installed" : "chained-candidate";
      }
    } catch {
      settingsStatus = "invalid-json";
    }
  }

  const cache = readCache(cacheFile);
  return {
    platform,
    agyPath,
    modelProvider,
    settingsFile,
    settingsStatus,
    currentCommand,
    cacheFile,
    hasCachedSnapshot: Boolean(cache.lastGood),
    lastUpdatedAt: cache.lastGood?.updatedAt || null,
  };
}

export function installStatusLine({
  locale,
  webDav = false,
  existingOnly = false,
  settingsFile = getAgySettingsFile(),
  wrapperStateFile = getWrapperStateFile(),
  cacheDir = path.dirname(wrapperStateFile),
  cacheFile,
  hookDir = wrapperStateFile === getWrapperStateFile() ? getHookDir() : path.join(cacheDir, "hook"),
  platform = process.platform,
  execPath = process.execPath,
} = {}) {
  let release;
  try {
    release = lockStatusLine(cacheDir);
    const target = resolveTargetFile(settingsFile);
    const { stateFile, saved } = readHookState(hookDir, wrapperStateFile, target);
    if (cacheFile && [target, stateFile, wrapperStateFile].some(file => path.relative(file, cacheFile) === "")) {
      throw new SetupError("chooseLocal");
    }
    if (existingOnly && (!saved?.installedStatusLine || saved.captureDisabled)) return { ok: true, skipped: true };
    const { raw, settings } = readSettingsIfPresent(target);
    const current = settings.statusLine;
    const defaultCache = path.join(cacheDir, "quota-cache.json");
    if (existingOnly && (current?.enabled === false ||
        !sameStatusLine(current, saved.installedStatusLine))) return { ok: true, skipped: true };
    const installed = isOurCommand(current?.command, { cacheDir, saved, target }) ||
      isOurCommand(current?.command, { cacheDir: hookDir, target });
    if (installed && !saved) {
      throw new SetupError("missingRecord");
    }
    if (saved?.installedStatusLine) {
      if (sameStatusLine(current, saved.installedStatusLine)) {
        if (webDav || cacheFile || saved.captureDisabled) upgradeManagedHook(hookDir);
        if (cacheFile !== undefined || saved.captureDisabled) {
          const next = cacheFile === undefined ? saved.cacheFile : cacheFile ?? defaultCache;
          const customCache = cacheFile === undefined ? Boolean(saved.customCache) : Boolean(cacheFile);
          if (cacheFile) prepareQuotaCache(next);
          if (saved.cacheFile !== next || Boolean(saved.customCache) !== customCache || saved.captureDisabled) {
            checkSettingsUnchanged(target, raw);
            atomicWriteJson(stateFile, { ...saved, cacheFile: next, customCache, captureDisabled: false });
          }
        }
        return { ok: true, chained: Boolean(saved.chainedCommand), command: saved.installedCommand, settingsFile: target };
      }
      throw new SetupError("restoreFirst");
    }

    if (installed) {
      if (webDav || cacheFile) throw new SetupError("restoreFirst");
      return { ok: true, chained: Boolean(saved.chainedCommand), command: current.command, settingsFile: target };
    }

    const originalStatusLine = current ?? null;
    const hadStatusLine = Object.hasOwn(settings, "statusLine");
    const chainedCommand = typeof originalStatusLine?.command === "string" &&
      originalStatusLine.command.trim() && originalStatusLine.enabled !== false
      ? originalStatusLine.command : null;
    const command = buildPlatformCommand({ platform, execPath, hookDir });
    if (cacheFile) prepareQuotaCache(cacheFile);
    stageHook(hookDir);
    if (platform === "win32") stageWindowsLauncher(hookDir);
    const installedStatusLine = {
      ...(chainedCommand ? originalStatusLine : {}),
      type: "command",
      command,
      enabled: true,
      stack_with_default: chainedCommand ? originalStatusLine.stack_with_default ?? false : true,
    };
    const record = {
      chainedCommand,
      originalStatusLine,
      hadStatusLine,
      hadSettingsFile: raw !== undefined,
      settingsFile: target,
      installedCommand: command,
      installedStatusLine,
      cacheFile: cacheFile ?? defaultCache,
      customCache: Boolean(cacheFile),
    };
    fs.writeFileSync(stateFile, JSON.stringify(record, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    try {
      verifyHook(command, platform);
      settings.statusLine = installedStatusLine;
      writeSettings(target, raw, settings);
    } catch (err) {
      removeHookFiles(hookDir, stateFile);
      throw err;
    }
    return { ok: true, chained: Boolean(chainedCommand), command, settingsFile: target };
  } catch (err) {
    return { ok: false, error: setupMessage(err, locale) };
  } finally {
    release?.();
  }
}

function sameStatusLine(actual, expected) {
  const defaults = { type: "command", enabled: true, padding: 0, stack_with_default: false };
  return actual && typeof actual === "object" && isDeepStrictEqual(
    { ...defaults, ...actual }, { ...defaults, ...expected },
  );
}

function removeHookFiles(hookDir, stateFile) {
  for (const dir of [hookDir, path.join(hookDir, "bin"), path.join(hookDir, "lib")]) {
    const entry = fs.lstatSync(dir, { throwIfNoEntry: false });
    if (entry && !entry.isDirectory()) throw new SetupError("linkDirectory");
  }
  for (const file of [...hookFiles, "statusline-tee.cmd", "capture-status.json", WEBDAV_HOOK_FILE]) {
    try {
      fs.unlinkSync(path.join(hookDir, file));
    } catch (err) {
      if (err.code !== "ENOENT") throw err;
    }
  }
  for (const dir of ["bin", "lib"]) {
    try {
      fs.rmdirSync(path.join(hookDir, dir));
    } catch (err) {
      if (!["ENOENT", "ENOTEMPTY", "EEXIST"].includes(err.code)) throw err;
    }
  }
  fs.unlinkSync(stateFile);
  try {
    fs.rmdirSync(hookDir);
  } catch (err) {
    if (!["ENOENT", "ENOTEMPTY", "EEXIST"].includes(err.code)) throw err;
  }
}

export function uninstallStatusLine({
  locale,
  settingsFile = getAgySettingsFile(),
  wrapperStateFile = getWrapperStateFile(),
  cacheDir = path.dirname(wrapperStateFile),
  hookDir = wrapperStateFile === getWrapperStateFile() ? getHookDir() : path.join(cacheDir, "hook"),
  cleanupRetained = false,
} = {}) {
  let release;
  try {
    release = lockStatusLine(cacheDir);
    const target = resolveTargetFile(settingsFile);
    const { raw, settings } = readSettingsIfPresent(target);
    const { stateFile, saved, legacy } = readHookState(hookDir, wrapperStateFile, target);
    const current = settings.statusLine;
    const owned = isOurCommand(current?.command, { cacheDir, saved, target }) ||
      isOurCommand(current?.command, { cacheDir: hookDir, target });
    if (!saved) {
      if (!owned) return { ok: true, restored: "untouched" };
      throw new SetupError("missingRecord");
    }

    const hadStatusLine = saved.hadStatusLine ?? (saved.originalStatusLine !== null);
    const expected = saved.installedStatusLine ?? {
      ...(saved.installedCommand && saved.chainedCommand ? saved.originalStatusLine : {}),
      type: "command",
      command: current?.command,
      enabled: true,
      stack_with_default: saved.chainedCommand ? saved.originalStatusLine?.stack_with_default ?? false : true,
    };
    const exact = owned && sameStatusLine(current, expected);
    if (cleanupRetained) {
      if (!saved.captureDisabled || legacy || owned || referencesHook(current?.command, hookDir)) {
        throw new SetupError("hookStillInUse");
      }
    } else if (!exact && (owned || (typeof current?.command === "string" && current.command.trim()))) {
      // A foreign command may call us indirectly. Leave its settings and launcher intact.
      if (legacy) throw new SetupError("statusLineChanged");
      if (!saved.captureDisabled) {
        upgradeManagedHook(hookDir);
        checkSettingsUnchanged(target, raw);
        atomicWriteJson(stateFile, { ...saved, captureDisabled: true });
      }
      fs.rmSync(path.join(hookDir, WEBDAV_HOOK_FILE), { force: true });
      return { ok: true, restored: "retained" };
    }

    if (exact) {
      if (hadStatusLine) settings.statusLine = saved.originalStatusLine;
      else delete settings.statusLine;
      if (saved.hadSettingsFile === false && Object.keys(settings).length === 0 &&
          !fs.lstatSync(settingsFile).isSymbolicLink()) {
        checkSettingsUnchanged(target, raw);
        fs.unlinkSync(target);
      } else {
        writeSettings(target, raw, settings);
      }
    } else {
      checkSettingsUnchanged(target, raw);
    }
    if (legacy) fs.unlinkSync(wrapperStateFile);
    else removeHookFiles(hookDir, stateFile);
    return { ok: true, restored: exact ? (hadStatusLine ? "previous" : "removed") : "untouched" };
  } catch (err) {
    return { ok: false, error: setupMessage(err, locale) };
  } finally {
    release?.();
  }
}
