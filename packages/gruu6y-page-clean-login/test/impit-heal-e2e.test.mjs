// End-to-end reproduction of issue #134 and its repair.
//
// The reported failure chain is:
//   novadesk reinstalls node_modules without optional dependencies
//     → impit-win32-x64-msvc (or the platform equivalent) is missing
//     → camoufox's ip.js statically imports impit at module-evaluation time
//     → the import throws "impit couldn't load native bindings"
//     → every browser sign-in fails with signin_failed.
//
// This test rebuilds that exact state in a tmpdir: a REAL copy of the impit
// package with its optional binding absent, a camoufox package that statically
// imports impit, and the plugin's own loader + healer lib files. Two clean Bun
// subprocesses then prove both halves of the fix:
//   1. without healing, importing camoufox reproduces the reported error;
//   2. going through loadCamoufoxSandboxed heals the binding (downloaded from
//      a local registry serving the real binary) and the same import succeeds.
//
// The registry serves the actual platform binary taken from this repository's
// own node_modules (fetched from npm once if it is absent), so step 2's
// successful import loads a genuine native module — not a stub. Nothing
// touches the real plugin data or the user's shared caches.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";
import { impitBindingTarget } from "../lib/impit-native.mjs";
import { makeBrokenTree, makeHarness, resolveImpitSource } from "./fixtures/impit-heal-harness.mjs";

const REPO = join(import.meta.dir, "..");
const TARGET = impitBindingTarget();
const BINARY_NAME = TARGET ? `impit-node.${TARGET.suffix}.node` : null;

// The fixture registry lives in this test process. A synchronous spawn would
// block its event loop and deadlock the child's metadata request, so keep the
// subprocess asynchronous and enforce our own timeout.
function runBun(args, { cwd, env, timeout }) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    const timer = setTimeout(() => child.kill(), timeout);
    child.on("error", (error) => { clearTimeout(timer); reject(error); });
    child.on("close", (status, signal) => { clearTimeout(timer); resolve({ status, signal, stdout, stderr }); });
  });
}

let harness;
beforeEach(() => {
  harness = makeHarness();
});
afterEach(() => {
  harness.cleanup();
});

// Locate the genuine binary for this platform: prefer the installed optional
// package, else fall back to a one-time npm download (with the same sha512
// check the healer performs). Returns null only when the network is
// unavailable, in which case the test skips with a named reason.
async function realBindingBytes() {
  const impitDir = resolveImpitSource();
  const candidates = [
    join(impitDir, "..", TARGET.pkg, BINARY_NAME),
    join(impitDir, BINARY_NAME),
    join(REPO, "node_modules", TARGET.pkg, BINARY_NAME),
    join(REPO, "node_modules", "impit", BINARY_NAME),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      const bytes = readFileSync(candidate);
      if (bytes.length > 0) return bytes;
    }
  }
  const { createHash } = await import("node:crypto");
  const metaUrl = `https://registry.npmjs.org/${TARGET.pkg}/0.14.9`;
  const metaRes = await fetch(metaUrl, { signal: AbortSignal.timeout(30_000) }).catch(() => null);
  if (!metaRes?.ok) return null;
  const meta = await metaRes.json();
  const tgzRes = await fetch(meta.dist.tarball, { signal: AbortSignal.timeout(60_000) }).catch(() => null);
  if (!tgzRes?.ok) return null;
  const tgz = new Uint8Array(await tgzRes.arrayBuffer());
  const actual = `sha512-${createHash("sha512").update(tgz).digest("base64")}`;
  if (actual !== meta.dist.integrity) throw new Error("downloaded binding failed its own integrity check");
  return extractBinary(tgz, BINARY_NAME);
}

function extractBinary(tgz, binaryName) {
  const tar = gunzipSync(Buffer.from(tgz));
  let offset = 0;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((b) => b === 0)) break;
    const name = header.toString("utf8", 0, 100).replace(/\0.*$/, "");
    const size = parseInt(header.toString("utf8", 124, 136).replace(/\0.*$/, "").trim() || "0", 8);
    const bodyStart = offset + 512;
    if (name === `package/${binaryName}`) return tar.subarray(bodyStart, bodyStart + size);
    offset = bodyStart + Math.ceil(size / 512) * 512;
  }
  throw new Error(`${binaryName} not found in the downloaded tarball`);
}

test("a binding-less install reproduces the impit error and the sandboxed loader heals it", async () => {
  if (!TARGET) {
    console.log(`skip: no prebuilt impit binding for ${process.platform}-${process.arch}`);
    return;
  }
  const binary = await realBindingBytes();
  if (!binary) {
    console.log("skip: binding binary unavailable locally and the npm registry is unreachable");
    return;
  }

  const root = harness.makeWorkdir("cl-impit-e2e-");
  const lib = join(root, "lib");
  const modules = join(root, "node_modules");
  mkdirSync(lib, { recursive: true });
  mkdirSync(modules, { recursive: true });

  // The real loader and healer, verbatim from this repository.
  for (const file of ["camoufox-loader.mjs", "impit-native.mjs"]) {
    cpSync(join(REPO, "lib", file), join(lib, file));
  }
  // The real impit package, WITHOUT its optional binding — the post-upgrade
  // state the issue reports. Any pre-existing platform binding directory is
  // deliberately absent too.
  cpSync(resolveImpitSource(), join(modules, "impit"), { recursive: true });
  // A minimal camoufox whose index statically imports impit, exactly like
  // camoufox@0.5.9's ip.js does at module-evaluation time.
  mkdirSync(join(modules, "camoufox"), { recursive: true });
  writeFileSync(
    join(modules, "camoufox", "package.json"),
    JSON.stringify({ name: "camoufox", version: "0.5.9", type: "module", main: "index.js" }),
  );
  writeFileSync(
    join(modules, "camoufox", "index.js"),
    `import { Impit } from "impit";
export const impitLoaded = typeof Impit === "function";
export const INSTALL_DIR = "sandbox";
`,
  );
  const loaderUrl = pathToFileURL(join(lib, "camoufox-loader.mjs")).href;
  const sandbox = join(root, "cache");
  mkdirSync(sandbox, { recursive: true });

  // Step 1: without healing, importing camoufox must fail the way the issue
  // describes. This is the reproduction: if this ever stops failing, the test
  // is no longer exercising the missing-binding state.
  const bare = await runBun(
    ["-e", `import(${JSON.stringify(pathToFileURL(join(modules, "camoufox", "index.js")).href)}).then(() => console.log("UNEXPECTED-OK")).catch((e) => { console.log("IMPORT-FAILED"); console.log(e.message.split("\\n")[1]?.trim() ?? e.message); process.exit(3); });`],
    { cwd: root, timeout: 60_000, env: { ...process.env, HOME: sandbox, CLEAN_LOGIN_IMPIT_REGISTRY: "" } },
  );
  expect(bare.stdout).toContain("IMPORT-FAILED");
  expect(bare.stdout).toContain("impit couldn't load native bindings");
  expect(bare.status).toBe(3);

  // Step 2: the sandboxed loader heals the binding first, then the very same
  // camoufox import succeeds. The registry serves the genuine binary so this
  // import really loads a native module.
  const registry = harness.serveBinding({ pkg: TARGET.pkg, binaryName: BINARY_NAME, binary });
  const healed = await runBun(
    [
      "-e",
      `import(${JSON.stringify(loaderUrl)}).then(async ({ loadCamoufoxSandboxed }) => {
         try {
           const camoufox = await loadCamoufoxSandboxed(${JSON.stringify(sandbox)});
           console.log(JSON.stringify({ impitLoaded: camoufox.impitLoaded === true }));
         } catch (e) {
           console.error("LOAD-FAILED", e.name, e.message);
           process.exit(4);
         }
       });`,
    ],
    {
      cwd: root,
      timeout: 90_000,
      env: { ...process.env, HOME: sandbox, CLEAN_LOGIN_IMPIT_REGISTRY: registry.base, LOCALAPPDATA: sandbox, XDG_CACHE_HOME: sandbox },
    },
  );
  if (healed.status !== 0) console.log(`heal subprocess stderr: ${healed.stderr}`);
  expect(healed.status).toBe(0);
  const report = JSON.parse(healed.stdout.trim().split("\n").pop());
  expect(report.impitLoaded).toBe(true);

  // The binding landed in the places impit's loader looks, inside the tmpdir.
  expect(existsSync(join(modules, TARGET.pkg, BINARY_NAME))).toBe(true);
  expect(existsSync(join(modules, "impit", BINARY_NAME))).toBe(true);
  expect(readFileSync(join(modules, TARGET.pkg, BINARY_NAME)).equals(binary)).toBe(true);
}, 120_000);

test("a failed heal surfaces as a named ImpitNativeError and does not poison the loader cache", async () => {
  if (!TARGET) {
    console.log(`skip: no prebuilt impit binding for ${process.platform}-${process.arch}`);
    return;
  }
  const root = harness.makeWorkdir("cl-impit-retry-");
  const lib = join(root, "lib");
  const modules = join(root, "node_modules");
  mkdirSync(lib, { recursive: true });
  mkdirSync(modules, { recursive: true });
  for (const file of ["camoufox-loader.mjs", "impit-native.mjs"]) {
    cpSync(join(REPO, "lib", file), join(lib, file));
  }
  cpSync(resolveImpitSource(), join(modules, "impit"), { recursive: true });
  mkdirSync(join(modules, "camoufox"), { recursive: true });
  writeFileSync(join(modules, "camoufox", "package.json"), JSON.stringify({ name: "camoufox", version: "0.5.9", type: "module", main: "index.js" }));
  writeFileSync(join(modules, "camoufox", "index.js"), `import { Impit } from "impit"; export const ok = true;`);

  const binary = await realBindingBytes();
  if (!binary) {
    console.log("skip: binding binary unavailable locally and the npm registry is unreachable");
    return;
  }
  const registry = harness.serveBinding({ pkg: TARGET.pkg, binaryName: BINARY_NAME, binary });

  // First attempt points at a dead registry → impit_registry_unreachable.
  // Second attempt points at the live registry → the SAME loader instance
  // must retry the heal and succeed, proving the cache slot was cleared.
  const loaderUrl = pathToFileURL(join(lib, "camoufox-loader.mjs")).href;
  const sandbox = join(root, "cache");
  mkdirSync(sandbox, { recursive: true });
  const script = `
    const { loadCamoufoxSandboxed } = await import(${JSON.stringify(loaderUrl)});
    const dir = ${JSON.stringify(sandbox)};
    try {
      await loadCamoufoxSandboxed(dir, { env: { CLEAN_LOGIN_IMPIT_REGISTRY: "http://localhost:1" } });
      console.log("FIRST-UNEXPECTED-OK");
      process.exit(5);
    } catch (e) {
      console.log("FIRST-FAILED", e.name, e.code);
    }
    const second = await loadCamoufoxSandboxed(dir, { env: { CLEAN_LOGIN_IMPIT_REGISTRY: ${JSON.stringify(registry.base)} } });
    console.log("SECOND-OK", second.ok === true);
  `;
  const result = await runBun(["-e", script], {
    cwd: root,
    timeout: 90_000,
    env: { ...process.env, HOME: sandbox, LOCALAPPDATA: sandbox, XDG_CACHE_HOME: sandbox },
  });
  if (result.status !== 0) console.log(`retry subprocess stderr: ${result.stderr}`);
  expect(result.status).toBe(0);
  expect(result.stdout).toContain("FIRST-FAILED ImpitNativeError impit_registry_unreachable");
  expect(result.stdout).toContain("SECOND-OK true");
}, 120_000);

test("impit-heal-harness resolves impit via module resolution even without a local worktree node_modules path", () => {
  const missingLocal = join(harness.makeWorkdir("cl-no-nm-"), "node_modules", "impit");
  const resolved = resolveImpitSource(missingLocal);
  expect(existsSync(join(resolved, "package.json"))).toBe(true);
  const { impitRoot } = makeBrokenTree(harness, missingLocal);
  expect(existsSync(join(impitRoot, "package.json"))).toBe(true);
});
