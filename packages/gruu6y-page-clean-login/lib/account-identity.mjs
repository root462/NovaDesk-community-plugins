// Account <-> browser profile <-> fingerprint pin, one to one and persistent.
//
// This is a hard invariant, not a convenience. A provider's risk control
// links the credential to the machine it signs in from. If the same
// credential is presented from several different fingerprints, it looks like
// the credential is being copied between machines and the account is likely to
// be challenged or restricted. Therefore:
//
//   * every account gets its own directory under the plugin's data directory;
//   * the profile directory and the pinned `identity.json` live inside it;
//   * `ensureIdentity` generates the pin exactly once, on first use, and from
//     then on returns the stored one byte for byte -- it never regenerates, and
//     a caller cannot make it draw a second fingerprint for the same account;
//   * the one exception is `rotateIdentity`, an explicit user action that
//     re-draws the pin and drops the profile together, because the pair is what
//     makes a machine. Nothing incidental reaches it: it is not a flag on
//     `ensureIdentity`, so an ordinary sign-in cannot rotate by accident;
//   * the directory is removed only when the account itself is removed, so the
//     pin is born with the account and dies with it.
//
// camoufox and fpgen are imported lazily, so loading this module (and therefore
// the server) never pulls the browser stack into the process.

import { randomInt, randomUUID } from "node:crypto";
import { access, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { browserEnvironmentRoot, fingerprintModelDir, isFingerprintModelInstalled } from "./browser-environment.mjs";
import { loadCamoufoxSandboxed } from "./camoufox-loader.mjs";
import { pluginDataDir } from "./paths.mjs";

export const IDENTITY_FILE = "identity.json";
export const PROFILE_DIR_NAME = "profile";
export const DEFAULT_SCREEN_CONSTRAINTS = Object.freeze({ maxWidth: 1920, maxHeight: 1080 });
// Written by the sign-in flow into the pre-allocated account directory while a
// login is in flight, so the startup orphan sweep can tell a directory whose
// key has not been written yet from a directory that has been abandoned.
export const SIGNIN_FLOW_MARKER = ".signin-flow.json";

// One account = one directory. The provider and the account key are encoded
// into a single filesystem-safe segment each, so a key like `workbuddy#ab12`
// and a provider like `workbuddy-ai` cannot collide or escape the root.
export function accountDir(env = process.env, provider, key) {
  return join(pluginDataDir(env), "accounts", safeSegment(provider), safeSegment(key));
}

// The accounts root inside the plugin's data directory.
export function accountsRootDir(env = process.env) {
  return join(pluginDataDir(env), "accounts");
}

export function accountProfileDir(dir) {
  return join(dir, PROFILE_DIR_NAME);
}

export function safeSegment(value) {
  const encoded = String(value ?? "").replace(
    /[^A-Za-z0-9._-]/g,
    (character) => "%" + character.codePointAt(0).toString(16).padStart(2, "0"),
  );
  // A raw `.` or `..` is in the safe alphabet, so it survives the escape pass
  // -- and then path resolution treats it as a traversal segment. A URL route
  // decodes the caller's key before it reaches here, so the dot-only names
  // must be escaped even though nothing else ever produces them.
  if (encoded === ".") return "%2e";
  if (encoded === "..") return "%2e%2e";
  return encoded;
}

// One character of the safe alphabet, or a run of hex digits after a `%`.
const SAFE_SEGMENT_CHAR = /^[A-Za-z0-9._-]$/;
const SEGMENT_HEX_DIGIT = /[0-9a-fA-F]/;

// Walks a segment and returns the text it encodes, or null when the segment
// was not produced by `safeSegment` (a stray unsafe character, a `%` with
// fewer than two hex digits, or no possible code point).
//
// `safeSegment` is not injective: `%23ab` is both `#ab` and `\u023a` + `b`,
// because an escape has no length prefix. The common novadesk key shape makes
// the ambiguity real -- `<provider>#<base36 slot>` encodes to something like
// `workbuddy%23d6jtgo`, and reading the hex run greedily would turn `%23d6`
// into one foreign character. The inverse therefore takes the shortest escape
// whose code point is a character `safeSegment` would actually have escaped
// (an unsafe one), then parses the rest. Multi-digit escapes (non-ASCII code
// points above U+00FF) can still be read as an earlier, shorter escape; that
// is a property of the encoding, not of this parser. Callers that must decide
// whether a directory belongs to a known key compare `safeSegment(key)` to the
// raw segment (see account-prune.mjs) rather than trusting the decode.
function parseSegment(text, index) {
  if (index >= text.length) return "";
  const character = text[index];
  if (character !== "%") {
    if (!SAFE_SEGMENT_CHAR.test(character)) return null;
    const rest = parseSegment(text, index + 1);
    return rest === null ? null : character + rest;
  }
  let end = index + 1;
  while (end < text.length && SEGMENT_HEX_DIGIT.test(text[end])) end += 1;
  const run = text.slice(index + 1, end);
  if (run.length < 2) return null;
  for (let length = 2; length <= run.length; length += 1) {
    const codePoint = Number.parseInt(run.slice(0, length), 16);
    if (!Number.isInteger(codePoint) || codePoint > 0x10ffff) continue;
    const decoded = String.fromCodePoint(codePoint);
    // The encoder never escapes a safe character, so such a parse cannot be
    // what `safeSegment` produced.
    if (SAFE_SEGMENT_CHAR.test(decoded)) continue;
    const rest = parseSegment(text, index + 1 + length);
    if (rest !== null) return decoded + rest;
  }
  return null;
}

// The inverse of `safeSegment` on its image: `decodeSegment(safeSegment(v))`
// returns `v`, except for the code points the encoding cannot tell apart (see
// `parseSegment`). Returns null for anything that is not a valid segment.
export function decodeSegment(value) {
  if (typeof value !== "string") return null;
  return parseSegment(value, 0);
}

// Every account directory on disk, as `{ provider, key, dir, keySegment }`.
// `provider` and `key` are decoded best-effort; a segment that is not a valid
// `safeSegment` is skipped. `keySegment` is the raw on-disk segment, which is
// what the orphan sweep compares against an encoded auth key. Non-directory
// entries and unreadable levels are skipped. `readdir` is injectable so tests
// never touch a real config directory.
export async function listAccountDirs(env = process.env, { readdir: readdirImpl = readdir } = {}) {
  const root = accountsRootDir(env);
  let providers;
  try {
    providers = await readdirImpl(root, { withFileTypes: true });
  } catch {
    return [];
  }
  const found = [];
  for (const providerEntry of providers) {
    if (!providerEntry.isDirectory()) continue;
    const provider = decodeSegment(providerEntry.name);
    if (provider === null) continue;
    const providerDir = join(root, providerEntry.name);
    let keys;
    try {
      keys = await readdirImpl(providerDir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const keyEntry of keys) {
      if (!keyEntry.isDirectory()) continue;
      const key = decodeSegment(keyEntry.name);
      if (key === null) continue;
      found.push({
        provider,
        key,
        dir: join(providerDir, keyEntry.name),
        keySegment: keyEntry.name,
      });
    }
  }
  return found;
}

// The ownership ledger. A directory that carries one was written by a
// completed sign-in, so the account it belongs to is known even while the
// credential is absent (signed out). That is what tells a retired identity --
// keep the pin, it may sign in again as the same machine -- from a directory
// pre-allocated for a sign-in that never finished.
//
// It is written after a successful write-back, before `reconcileAccountDir`
// renames the directory onto the account's real key, so it travels with the
// directory instead of being copied.
export const ACCOUNT_META_FILE = "account.json";

// Atomic write: a temporary file in the same directory plus a rename, so a
// reader never sees a half-written ledger. Modes match `ensureIdentity`.
export async function writeAccountMeta(dir, meta) {
  if (!dir) throw new Error("writeAccountMeta: an account directory is required");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const temp = join(dir, `.${ACCOUNT_META_FILE}.${process.pid}.${randomUUID()}.tmp`);
  await writeFile(temp, `${JSON.stringify(meta, null, 2)}\n`, { mode: 0o600 });
  await rename(temp, join(dir, ACCOUNT_META_FILE));
}

// The ledger, or null. A missing, unreadable or malformed file is treated as
// "no ledger" and never throws: callers must not mistake a broken file for
// proof that a directory is safe to delete.
export async function readAccountMeta(dir) {
  try {
    const parsed = JSON.parse(await readFile(join(dir, ACCOUNT_META_FILE), "utf8"));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
  } catch {
    // No ledger.
  }
  return null;
}

// Every account directory paired with its ledger (or null). Built on
// `listAccountDirs` so the `safeSegment`/`decodeSegment` handling stays in one
// place. Both dependencies are injectable for tests.
export async function listAccountDirsWithMeta(
  env = process.env,
  { list = listAccountDirs, readMeta = readAccountMeta } = {},
) {
  const accounts = await list(env);
  const found = [];
  for (const account of accounts) {
    found.push({ ...account, meta: await readMeta(account.dir) });
  }
  return found;
}

// The OS name camoufox's fingerprint generator expects. Anything that is not
// Windows or macOS is presented as Linux; the generator accepts exactly those
// three names.
export function camoufoxOs(platform = process.platform) {
  if (platform === "win32") return "windows";
  if (platform === "darwin") return "macos";
  return "linux";
}

// All camoufox imports go through the sandboxed loader so the first module
// evaluation (which freezes INSTALL_DIR) happens inside the plugin's own
// browser directory, not the user's shared cache.
function loadCamoufox() {
  return loadCamoufoxSandboxed(browserEnvironmentRoot());
}

// `generateFingerprint` is exported by camoufox's fingerprints module but, in
// camoufox@0.5.9, not re-exported from the package index. Try the package
// first (what the task asked for and what a future version may export) and
// fall back to the subpath, which is reachable because the package declares no
// `exports` map.
export async function loadFingerprintGenerator() {
  const camoufox = await loadCamoufox();
  if (typeof camoufox.generateFingerprint === "function") return camoufox.generateFingerprint;
  const fingerprints = await import("camoufox/dist/fingerprints.js");
  if (typeof fingerprints.generateFingerprint === "function") return fingerprints.generateFingerprint;
  throw new Error("camoufox does not expose generateFingerprint");
}

export async function loadFingerprintScreen() {
  const camoufox = await loadCamoufox();
  if (typeof camoufox.Screen === "function") return camoufox.Screen;
  const fingerprints = await import("camoufox/dist/fingerprints.js");
  if (typeof fingerprints.Screen === "function") return fingerprints.Screen;
  throw new Error("camoufox does not expose Screen");
}

// `sampleWebglForScreen` lives in camoufox/dist/webgl.js and uses fpgen-js's
// trace data, so `loadCamoufox()` + `requireFingerprintModel()` must run
// before sampling to keep cache/model resolution inside the plugin's sandbox.
export async function loadWebglSampler() {
  await loadCamoufox();
  const webgl = await import("camoufox/dist/webgl.js");
  if (typeof webgl.sampleWebglForScreen !== "function") {
    throw new Error("camoufox does not expose sampleWebglForScreen");
  }
  return async ({ targetOs, width, height, seed, cores } = {}) => {
    await requireFingerprintModel();
    const sampled = await webgl.sampleWebglForScreen(targetOs, width, height, seed, cores);
    return normalizeWebglConfig(sampled);
  };
}

export function webglTargetOs(identity, fallbackOs = camoufoxOs()) {
  const platform = String(identity?.navigator?.platform ?? "").toLowerCase();
  if (platform.includes("win")) return "win";
  if (platform.includes("linux") || platform === "lin") return "lin";
  if (platform.includes("mac") || platform.includes("darwin")) return "mac";
  if (fallbackOs === "windows" || fallbackOs === "win") return "win";
  if (fallbackOs === "macos" || fallbackOs === "mac") return "mac";
  return "lin";
}

export function normalizeWebglConfig(value) {
  if (!value) return null;
  if (Array.isArray(value) && value.length >= 2) {
    const vendor = typeof value[0] === "string" ? value[0].trim() : "";
    const renderer = typeof value[1] === "string" ? value[1].trim() : "";
    return vendor && renderer ? { vendor, renderer } : null;
  }
  if (typeof value === "object") {
    const rawVendor = value.vendor ?? value["webGl:vendor"];
    const rawRenderer = value.renderer ?? value["webGl:renderer"];
    const vendor = typeof rawVendor === "string" ? rawVendor.trim() : "";
    const renderer = typeof rawRenderer === "string" ? rawRenderer.trim() : "";
    return vendor && renderer ? { vendor, renderer } : null;
  }
  return null;
}

async function defaultGenerate({ os, screen } = {}) {
  const generateFingerprint = await loadFingerprintGenerator();
  await requireFingerprintModel();
  let screenConstraint = screen;
  if (!screenConstraint) {
    const Screen = await loadFingerprintScreen();
    screenConstraint = new Screen(DEFAULT_SCREEN_CONSTRAINTS);
  }
  return generateFingerprint({ ...(os ? { os } : {}), screen: screenConstraint });
}

let fpgenLoader = null;

function loadFpgen() {
  fpgenLoader ??= import("fpgen-js");
  return fpgenLoader;
}

// The model must be installed before a fingerprint can be drawn. fpgen-js's
// own error names internal functions; this one names the step the user missed.
// setModelDir is explicit for the same reason browser-environment sets it:
// camoufox's paths.js calls setModelDir(<INSTALL_DIR>/fpgen) at module
// evaluation, and INSTALL_DIR is fixed from LOCALAPPDATA then, so the model
// directory otherwise depends on import order. Pointing fpgen here after
// camoufox is loaded makes generation read the plugin's own copy.
// `fpgen` is injectable so tests never import the browser stack.
export async function requireFingerprintModel({
  fpgen,
  env = process.env,
  platform = process.platform,
  home = homedir(),
  dir,
} = {}) {
  const lib = fpgen ?? (await loadFpgen());
  const modelPath = dir ? resolve(dir) : fingerprintModelDir(env, platform, home);
  lib.setModelDir(modelPath);
  if (!(await isFingerprintModelInstalled(modelPath, lib.MODEL_PIN))) {
    const tag = lib.MODEL_PIN?.tag ?? "fpgen";
    throw new Error(
      `The fingerprint model (${tag}) is not installed in ${modelPath}. ` +
        "Run the Prepare browser step on the Providers page " +
        "(POST /api/environment/prepare) before signing in; that step installs " +
        "the browser and its fingerprint model together.",
    );
  }
  return modelPath;
}

async function readStoredIdentity(file) {
  try {
    const parsed = JSON.parse(await readFile(file, "utf8"));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
  } catch {
    // A missing or unreadable pin is treated as "no pin"; the caller must not
    // act on a partial identity.
  }
  return null;
}

async function writeStoredIdentity(dir, identity, { pendingFile } = {}) {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const file = pendingFile ?? join(dir, IDENTITY_FILE);
  const temp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  await writeFile(temp, `${JSON.stringify(identity, null, 2)}\n`, { mode: 0o600 });
  await rename(temp, file);
  return identity;
}

async function sampleIdentityWebgl(identity, { sampleWebgl, ignoreDefaultModelError = false } = {}) {
  const width = Number(identity?.screen?.width) > 0 ? Number(identity.screen.width) : DEFAULT_SCREEN_CONSTRAINTS.maxWidth;
  const height = Number(identity?.screen?.height) > 0 ? Number(identity.screen.height) : DEFAULT_SCREEN_CONSTRAINTS.maxHeight;
  const cores =
    Number(identity?.navigator?.hardwareConcurrency) > 0
      ? Number(identity.navigator.hardwareConcurrency)
      : 8;
  const targetOs = webglTargetOs(identity);
  const seed = randomInt(0, 0x7fffffff);
  try {
    const sampler = typeof sampleWebgl === "function" ? sampleWebgl : await loadWebglSampler();
    return normalizeWebglConfig(
      await sampler({ targetOs, width, height, seed, cores, identity }),
    );
  } catch (error) {
    if (ignoreDefaultModelError && typeof sampleWebgl !== "function") {
      return null;
    }
    throw error;
  }
}

async function backfillStoredIdentity(
  dir,
  stored,
  { sampleWebgl, useDefaultSampler = false } = {},
) {
  const existingWebgl = normalizeWebglConfig(stored.webgl_config);
  let nextWebgl = existingWebgl;
  if (!nextWebgl) {
    try {
      nextWebgl = await sampleIdentityWebgl(stored, {
        sampleWebgl,
        ignoreDefaultModelError: useDefaultSampler && typeof sampleWebgl !== "function",
      });
    } catch (error) {
      if (typeof sampleWebgl !== "function") return stored;
      throw error;
    }
  }
  const needsCanvas = stored.canvas_noise === undefined;
  const needsWebglWrite = !existingWebgl && Boolean(nextWebgl);
  if (!needsWebglWrite && (!needsCanvas || !nextWebgl)) {
    return stored;
  }
  const updated = {
    ...stored,
    ...(nextWebgl ? { webgl_config: nextWebgl } : {}),
    canvas_noise: stored.canvas_noise ?? true,
  };
  await writeStoredIdentity(dir, updated);
  return updated;
}

// Read-only by default: returns the account's stored pin, or null when it is
// missing or broken. Unlike `ensureIdentity`, this NEVER draws a new
// fingerprint. When `backfill: true` or `sampleWebgl` is explicitly supplied
// for a legacy pin lacking `webgl_config`, it lazily backfills & persists
// `webgl_config` + `canvas_noise` without rotating the main fingerprint.
export async function readIdentity(dir, { sampleWebgl, backfill = false } = {}) {
  if (!dir) return null;
  const stored = await readStoredIdentity(join(dir, IDENTITY_FILE));
  if (!stored) return null;
  if (backfill || typeof sampleWebgl === "function") {
    return backfillStoredIdentity(dir, stored, {
      sampleWebgl,
      useDefaultSampler: backfill && typeof sampleWebgl !== "function",
    });
  }
  return stored;
}

// Draw a fingerprint and store it as the account's pin, replacing whatever was
// there. Shared by `ensureIdentity` (first draw only) and `rotateIdentity`
// (an explicit new draw), so both get the same OS-then-agnostic generator
// fallback and the same atomic write. `pendingFile` redirects the commit
// target: rotateIdentity stages the new pin next to the old one and swaps it
// in only after the profile swap succeeds.
async function drawIdentity(
  dir,
  generate,
  { pendingFile, sampleWebgl, useDefaultSampler = false, forceWebglSample = false } = {},
) {
  let identity;
  try {
    identity = await generate({ os: camoufoxOs() });
  } catch {
    identity = await generate({});
  }
  if (!identity || typeof identity !== "object" || Array.isArray(identity)) {
    throw new Error("the fingerprint generator returned no identity");
  }

  if (typeof sampleWebgl === "function" || useDefaultSampler) {
    const existingWebgl = forceWebglSample ? null : normalizeWebglConfig(identity.webgl_config);
    const webglConfig =
      existingWebgl ?? (await sampleIdentityWebgl(identity, { sampleWebgl }));
    identity = {
      ...identity,
      ...(webglConfig ? { webgl_config: webglConfig } : {}),
      canvas_noise: forceWebglSample ? true : (identity.canvas_noise ?? true),
    };
  }

  return writeStoredIdentity(dir, identity, { pendingFile });
}

// Generates and stores the account's identity exactly once. On every later
// call the stored pin is returned untouched unless a pre-v0.3.0 pin lacks
// `webgl_config`/`canvas_noise` (in which case it is lazily backfilled once
// without rotating the main fingerprint).
//
// `generate` and `sampleWebgl` are injectable so tests never import camoufox.
export async function ensureIdentity(
  dir,
  { generate = defaultGenerate, sampleWebgl } = {},
) {
  if (!dir) throw new Error("ensureIdentity: an account directory is required");
  const useDefaultSampler = generate === defaultGenerate;
  const stored = await readStoredIdentity(join(dir, IDENTITY_FILE));
  if (stored) {
    if (typeof sampleWebgl === "function" || useDefaultSampler) {
      const updated = await backfillStoredIdentity(dir, stored, {
        sampleWebgl,
        useDefaultSampler,
      });
      return { identity: updated, created: false };
    }
    return { identity: stored, created: false };
  }
  return {
    identity: await drawIdentity(dir, generate, {
      sampleWebgl,
      useDefaultSampler,
    }),
    created: true,
  };
}

// The one door through which an account gets a SECOND fingerprint.
//
// `ensureIdentity` cannot be asked to redraw -- that is the point of the pin --
// so a user who genuinely wants a new machine for a credential they already
// hold had no way to ask for one: the "clear identity" action refuses while
// novadesk still holds the credential, and signing in as a "new account" instead
// has its fresh pin thrown away by `reconcileAccountDir` the moment the
// write-back recognises the credential (see that function).
//
// Rotating therefore happens in place, on the key the account already owns,
// and takes the profile with it: a new fingerprint that still carries the old
// session's cookies is the one combination that looks most like a copied
// credential, so a half rotation is worse than none and a profile that cannot
// be cleared fails the whole call.
export async function rotateIdentity(
  dir,
  { generate = defaultGenerate, remove = rm, sampleWebgl } = {},
) {
  if (!dir) throw new Error("rotateIdentity: an account directory is required");
  const useDefaultSampler = generate === defaultGenerate;
  const profile = accountProfileDir(dir);
  // Draw the new pin into a pending file FIRST: the old pin and the old
  // profile stay intact until both replacements are ready, so a generator
  // failure leaves a fully working account instead of the old
  // "pin kept, profile gone" half state.
  const pendingFile = join(dir, `.${IDENTITY_FILE}.pending-${randomUUID()}`);
  // The staged pin is swept with the real `rm`, not the injectable `remove`:
  // an injected remove that fails on purpose must not strand the staging file.
  const sweep = () => rm(pendingFile, { force: true }).catch(() => {});
  let identity;
  try {
    identity = await drawIdentity(dir, generate, {
      pendingFile,
      sampleWebgl,
      useDefaultSampler,
      forceWebglSample: true,
    });
  } catch (error) {
    await sweep();
    throw error;
  }
  // The profile must go with the fingerprint (see above). If clearing it
  // fails, drop the staged pin and keep the account exactly as it was.
  try {
    await remove(profile, { recursive: true, force: true });
  } catch (error) {
    await sweep();
    throw error;
  }
  await rm(join(dir, "check-profile"), { recursive: true, force: true }).catch(() => {});
  await rename(pendingFile, join(dir, IDENTITY_FILE));
  return { identity, clearedProfile: true };
}

// Deletes the account's profile, pin and ledger together. Wired to the
// "clear identity" action for an account that is not signed in.
export async function removeAccountDir(dir) {
  await rm(dir, { recursive: true, force: true });
}

// Best-effort move of a provisionally keyed account directory onto the key the
// write-back actually chose. A sign-in is pre-allocated a key before the
// account is known; when the account turns out to already exist, `writeBack`
// reuses the existing key instead. This keeps the pin beside the key the
// account really lives under. Failures are swallowed: a profile that could not
// be moved must not fail an otherwise completed sign-in.
//
// When the account already owns a directory, that directory's pin wins and the
// provisional one is deleted -- `discarded: true`. That is the invariant
// holding, not a bug: a sign-in that landed on an existing credential must not
// leave it with two machines. It is nonetheless something the caller has to be
// able to SEE, because a user who asked to sign in as "a new account (new
// fingerprint)" and got the old pin back would otherwise be told nothing. The
// deliberate way to ask for a second fingerprint is `rotateIdentity`.
//
// Anything other than "the target does not exist" leaves both directories
// alone. A target that cannot be read (permissions, a failing disk) is not
// evidence of an existing account, and treating it as such would destroy a
// freshly drawn pin on a transient error.
export async function reconcileAccountDir(
  env,
  provider,
  fromKey,
  toKey,
  { probe = access } = {},
) {
  const none = { moved: false, removed: false, discarded: false };
  if (!fromKey || !toKey || fromKey === toKey) return none;
  const from = accountDir(env, provider, fromKey);
  const to = accountDir(env, provider, toKey);
  let exists;
  try {
    await probe(to);
    exists = true;
  } catch (error) {
    // ENOENT is the one answer that means the account has no directory yet,
    // which is exactly the case a move is for. Every other failure is an
    // unanswered question, not a "no".
    if (error?.code !== "ENOENT") return { ...none, error: "target_unreadable" };
    exists = false;
  }
  if (exists) {
    await rm(from, { recursive: true, force: true });
    return { moved: false, removed: true, discarded: true };
  }
  try {
    await mkdir(dirname(to), { recursive: true });
    await rename(from, to);
    return { moved: true, removed: false, discarded: false };
  } catch {
    return { ...none, error: "move_failed" };
  }
}
