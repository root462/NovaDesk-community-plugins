// Regression tests for issue #134: after a reinstall/upgrade that skips
// optional dependencies, impit's prebuilt native binding is gone and every
// camoufox import fails with "impit couldn't load native bindings". The
// self-healer must detect the missing binding, download the exact tarball,
// verify its sha512, install it atomically — and refuse to install bytes that
// do not match the registry's integrity digest. All tests use tmpdirs and a
// local HTTP server; nothing touches the real plugin data or the network.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  DEFAULT_IMPIT_REGISTRIES,
  DEFAULT_IMPIT_TIMEOUT_MS,
  ImpitNativeError,
  ensureImpitNativeBinding,
  impitBindingStatus,
  impitBindingTarget,
  impitRegistryBase,
  impitRegistryBases,
  installImpitBinding,
} from "../lib/impit-native.mjs";

import { makeHarness, makeBrokenTree as harnessBrokenTree } from "./fixtures/impit-heal-harness.mjs";

const REPO = join(import.meta.dir, "..");
const IMPIT_SOURCE = join(REPO, "node_modules", "impit");

let harness;
function makeWorkdir() { return harness.makeWorkdir(); }
function serveBinding(opts) { return harness.serveBinding(opts); }
function makeBrokenTree(opts) { return harnessBrokenTree(harness, IMPIT_SOURCE, opts); }

beforeEach(() => {
  harness = makeHarness();
});

afterEach(() => {
  harness.cleanup();
});

// --- Target / registry helpers -------------------------------------------

test("binding target mirrors impit's published napi-rs targets", () => {
  expect(impitBindingTarget("win32", "x64")).toEqual({ suffix: "win32-x64-msvc", pkg: "impit-win32-x64-msvc" });
  expect(impitBindingTarget("win32", "arm64").pkg).toBe("impit-win32-arm64-msvc");
  expect(impitBindingTarget("darwin", "arm64").pkg).toBe("impit-darwin-arm64");
  expect(impitBindingTarget("darwin", "x64").pkg).toBe("impit-darwin-x64");
  expect(impitBindingTarget("linux", "x64", "glibc").pkg).toBe("impit-linux-x64-gnu");
  expect(impitBindingTarget("linux", "x64", "musl").pkg).toBe("impit-linux-x64-musl");
  expect(impitBindingTarget("linux", "arm64", "glibc").pkg).toBe("impit-linux-arm64-gnu");
  expect(impitBindingTarget("linux", "arm64", "musl").pkg).toBe("impit-linux-arm64-musl");
  // Anything else is refused, not healed into garbage.
  expect(impitBindingTarget("win32", "ia32")).toBeNull();
  expect(impitBindingTarget("freebsd", "x64")).toBeNull();
  expect(impitBindingTarget("linux", "riscv64")).toBeNull();
});

test("registry base defaults to npm and honors the mirror override", () => {
  expect(impitRegistryBase({})).toBe("https://registry.npmjs.org");
  expect(impitRegistryBase({ CLEAN_LOGIN_IMPIT_REGISTRY: "http://localhost:4873/" })).toBe("http://localhost:4873/");
  expect(impitRegistryBase({ CLEAN_LOGIN_IMPIT_REGISTRY: "  " })).toBe("https://registry.npmjs.org");
});

// --- Presence detection ---------------------------------------------------

test("binding status reports present for both of impit's lookup locations", () => {
  const { impitRoot } = makeBrokenTree();
  const target = impitBindingTarget("win32", "x64");
  expect(impitBindingStatus({ impitRoot, target }).present).toBe(false);

  // Form 1: colocated inside node_modules/impit (impit's first lookup).
  const colocated = join(impitRoot, "impit-node.win32-x64-msvc.node");
  writeFileSync(colocated, "binary");
  const status = impitBindingStatus({ impitRoot, target });
  expect(status.present).toBe(true);
  expect(status.location).toBe(colocated);
});

test("binding status finds the platform package form via module resolution", () => {
  const { root, impitRoot } = makeBrokenTree();
  const target = impitBindingTarget("win32", "x64");
  const pkgDir = join(root, "node_modules", target.pkg);
  mkdirSync(pkgDir, { recursive: true });
  writeFileSync(join(pkgDir, "package.json"), JSON.stringify({ name: target.pkg, main: `impit-node.${target.suffix}.node` }));
  writeFileSync(join(pkgDir, `impit-node.${target.suffix}.node`), "binary");
  expect(impitBindingStatus({ impitRoot, target }).present).toBe(true);
});

test("a zero-byte binding counts as missing (interrupted write)", () => {
  const { impitRoot } = makeBrokenTree();
  const target = impitBindingTarget("win32", "x64");
  writeFileSync(join(impitRoot, "impit-node.win32-x64-msvc.node"), "");
  expect(impitBindingStatus({ impitRoot, target }).present).toBe(false);
});

test("no heal work when the binding is already present", async () => {
  const { entryFile, impitRoot } = makeBrokenTree();
  const target = impitBindingTarget("win32", "x64");
  writeFileSync(join(impitRoot, `impit-node.${target.suffix}.node`), "binary");
  const result = await ensureImpitNativeBinding({ platform: "win32", arch: "x64", fromFile: entryFile, registryBase: "http://localhost:1" });
  expect(result.state).toBe("present");
});

// --- Healing --------------------------------------------------------------

test("heals a missing binding: downloads, verifies, installs both lookup forms", async () => {
  const { root, entryFile, impitRoot } = makeBrokenTree();
  const target = impitBindingTarget("win32", "x64");
  const binaryName = `impit-node.${target.suffix}.node`;
  const registry = serveBinding({ pkg: target.pkg, binaryName });

  const result = await ensureImpitNativeBinding({ platform: "win32", arch: "x64", fromFile: entryFile, registryBase: registry.base });
  expect(result.state).toBe("healed");
  expect(result.version).toBe("0.14.9");

  // Form 2: the platform package impit requires as a fallback.
  const pkgBinary = join(root, "node_modules", target.pkg, binaryName);
  expect(existsSync(pkgBinary)).toBe(true);
  expect(readFileSync(pkgBinary, "utf8")).toBe("native-bytes");
  // The package.json must be there too, or module resolution cannot find it.
  expect(JSON.parse(readFileSync(join(root, "node_modules", target.pkg, "package.json"), "utf8")).name).toBe(target.pkg);
  // Form 1: colocated inside impit.
  expect(readFileSync(join(impitRoot, binaryName), "utf8")).toBe("native-bytes");
  // Detection now agrees the binding is present.
  expect(impitBindingStatus({ impitRoot, target }).present).toBe(true);
  // No staging debris is left behind.
  const leftovers = readdirSync(join(root, "node_modules")).filter((n) => n.startsWith(".cl-heal") || n.startsWith(".cl-retired"));
  expect(leftovers).toEqual([]);
});

test("a heal is idempotent: the second call downloads nothing", async () => {
  const { entryFile } = makeBrokenTree();
  const target = impitBindingTarget("win32", "x64");
  const registry = serveBinding({ pkg: target.pkg, binaryName: `impit-node.${target.suffix}.node` });
  await ensureImpitNativeBinding({ platform: "win32", arch: "x64", fromFile: entryFile, registryBase: registry.base });
  registry.tarball = null; // server would now 500 if it were asked again — it is not
  const second = await ensureImpitNativeBinding({ platform: "win32", arch: "x64", fromFile: entryFile, registryBase: registry.base });
  expect(second.state).toBe("present");
});

test("replaces a zero-byte binding left by an interrupted install", async () => {
  const { entryFile, impitRoot } = makeBrokenTree();
  const target = impitBindingTarget("win32", "x64");
  const binaryName = `impit-node.${target.suffix}.node`;
  writeFileSync(join(impitRoot, binaryName), "");
  const registry = serveBinding({ pkg: target.pkg, binaryName });
  const result = await ensureImpitNativeBinding({ platform: "win32", arch: "x64", fromFile: entryFile, registryBase: registry.base });
  expect(result.state).toBe("healed");
  expect(readFileSync(join(impitRoot, binaryName), "utf8")).toBe("native-bytes");
});

test("an unreadable impit package.json falls back to the pinned version", async () => {
  const { root, entryFile } = makeBrokenTree({ withPackageJson: false });
  const target = impitBindingTarget("win32", "x64");
  const registry = serveBinding({ pkg: target.pkg, binaryName: `impit-node.${target.suffix}.node` });
  const result = await ensureImpitNativeBinding({ platform: "win32", arch: "x64", fromFile: entryFile, registryBase: registry.base });
  expect(result.state).toBe("healed");
  expect(result.version).toBe("0.14.9");
  expect(existsSync(join(root, "node_modules", target.pkg, `impit-node.${target.suffix}.node`))).toBe(true);
});

// --- Failure paths --------------------------------------------------------

test("an integrity mismatch refuses to install anything", async () => {
  const { root, entryFile, impitRoot } = makeBrokenTree();
  const target = impitBindingTarget("win32", "x64");
  const binaryName = `impit-node.${target.suffix}.node`;
  const registry = serveBinding({ pkg: target.pkg, binaryName, tamper: true });
  await expect(
    ensureImpitNativeBinding({ platform: "win32", arch: "x64", fromFile: entryFile, registryBase: registry.base }),
  ).rejects.toMatchObject({ name: "ImpitNativeError", code: "impit_integrity_mismatch" });
  expect(existsSync(join(root, "node_modules", target.pkg))).toBe(false);
  expect(existsSync(join(impitRoot, binaryName))).toBe(false);
});

test("an unreachable registry reports a diagnosable error and writes nothing", async () => {
  const { root, entryFile } = makeBrokenTree();
  const target = impitBindingTarget("win32", "x64");
  const registry = serveBinding({ pkg: target.pkg, binaryName: "x.node" });
  registry.base = registry.base.replace(/localhost:\d+/, "localhost:1");
  await expect(
    ensureImpitNativeBinding({ platform: "win32", arch: "x64", fromFile: entryFile, registryBase: registry.base }),
  ).rejects.toMatchObject({ code: "impit_registry_unreachable" });
  expect(existsSync(join(root, "node_modules", target.pkg))).toBe(false);
});

test("a tarball network failure is named and writes nothing", async () => {
  const { root, entryFile } = makeBrokenTree();
  const target = impitBindingTarget("win32", "x64");
  const registry = serveBinding({
    pkg: target.pkg,
    binaryName: `impit-node.${target.suffix}.node`,
    tarballBase: "http://localhost:1",
  });
  await expect(
    ensureImpitNativeBinding({ platform: "win32", arch: "x64", fromFile: entryFile, registryBase: registry.base }),
  ).rejects.toMatchObject({ name: "ImpitNativeError", code: "impit_download_failed" });
  expect(existsSync(join(root, "node_modules", target.pkg))).toBe(false);
});

test("a tarball without the binary fails cleanly and leaves no debris", async () => {
  const { root, entryFile } = makeBrokenTree();
  const target = impitBindingTarget("win32", "x64");
  const registry = serveBinding({ pkg: target.pkg, binaryName: "x.node", dropBinary: true });
  await expect(
    ensureImpitNativeBinding({ platform: "win32", arch: "x64", fromFile: entryFile, registryBase: registry.base }),
  ).rejects.toMatchObject({ code: "impit_heal_failed" });
  const leftovers = readdirSync(join(root, "node_modules")).filter((n) => n.startsWith(".cl-heal") || n.startsWith(".cl-retired"));
  expect(leftovers).toEqual([]);
});

test("a path-traversal tarball cannot write outside the install tree", async () => {
  const { root, entryFile } = makeBrokenTree();
  const target = impitBindingTarget("win32", "x64");
  const binaryName = `impit-node.${target.suffix}.node`;
  const registry = serveBinding({
    pkg: target.pkg,
    binaryName,
    extraFiles: { "../evil.txt": "escape", "/absolute.txt": "escape" },
  });
  await ensureImpitNativeBinding({ platform: "win32", arch: "x64", fromFile: entryFile, registryBase: registry.base });
  expect(existsSync(join(root, "node_modules", "evil.txt"))).toBe(false);
  expect(existsSync(join(root, "evil.txt"))).toBe(false);
  // The legitimate binary still landed.
  expect(existsSync(join(root, "node_modules", target.pkg, binaryName))).toBe(true);
});

test("an unsupported platform is refused before any network access", async () => {
  const { entryFile } = makeBrokenTree();
  await expect(
    ensureImpitNativeBinding({ platform: "freebsd", arch: "x64", fromFile: entryFile, registryBase: "http://localhost:1" }),
  ).rejects.toMatchObject({ code: "impit_platform_unsupported" });
});

test("a missing impit package reports reinstall, not a silent heal", async () => {
  const root = makeWorkdir();
  mkdirSync(join(root, "lib"), { recursive: true });
  const entryFile = join(root, "lib", "healer.mjs");
  writeFileSync(entryFile, "export {};\n");
  await expect(
    ensureImpitNativeBinding({ platform: "win32", arch: "x64", fromFile: entryFile, registryBase: "http://localhost:1" }),
  ).rejects.toMatchObject({ code: "impit_package_missing" });
});

test("installImpitBinding uses the version it is given, not the fallback", async () => {
  const { root, impitRoot } = makeBrokenTree();
  const target = impitBindingTarget("win32", "x64");
  const binaryName = `impit-node.${target.suffix}.node`;
  const registry = serveBinding({ pkg: target.pkg, version: "9.9.9", binaryName });
  // The metadata endpoint only answers 9.9.9, so any other requested version
  // would 404 and fail this test.
  const installed = await installImpitBinding({ impitRoot, target, version: "9.9.9", registryBase: registry.base });
  expect(existsSync(installed.binary)).toBe(true);
  expect(statSync(installed.binary).size).toBeGreaterThan(0);
  expect(existsSync(join(root, "node_modules", target.pkg, binaryName))).toBe(true);
});

// --- Hardening: timeouts, mirror fallback, single-flight, EACCES wrapping ---

test("registry bases fall back from npmjs to npmmirror by default and strictly honor CLEAN_LOGIN_IMPIT_REGISTRY", () => {
  expect(DEFAULT_IMPIT_TIMEOUT_MS).toBe(15_000);
  expect(DEFAULT_IMPIT_REGISTRIES).toEqual([
    "https://registry.npmjs.org",
    "https://registry.npmmirror.com",
  ]);
  expect(impitRegistryBases({})).toEqual([
    "https://registry.npmjs.org",
    "https://registry.npmmirror.com",
  ]);
  expect(impitRegistryBases({ CLEAN_LOGIN_IMPIT_REGISTRY: "   " })).toEqual([
    "https://registry.npmjs.org",
    "https://registry.npmmirror.com",
  ]);
  expect(impitRegistryBases({ CLEAN_LOGIN_IMPIT_REGISTRY: "http://localhost:4873/" })).toEqual([
    "http://localhost:4873/",
  ]);
});

test("per-request timeout aborts stalled metadata and tarball fetches cleanly", async () => {
  const target = impitBindingTarget("win32", "x64");
  const binaryName = `impit-node.${target.suffix}.node`;

  const stalledFetch = (_url, init = {}) =>
    new Promise((_resolve, reject) => {
      if (init.signal?.aborted) {
        reject(init.signal.reason ?? new Error("aborted"));
        return;
      }
      init.signal?.addEventListener(
        "abort",
        () => reject(init.signal.reason ?? new Error("timeout aborted")),
        { once: true },
      );
    });

  // 1. Metadata fetch stalls -> aborts within timeoutMs as impit_registry_unreachable.
  const tree1 = makeBrokenTree();
  await expect(
    ensureImpitNativeBinding({
      platform: "win32",
      arch: "x64",
      fromFile: tree1.entryFile,
      registryBase: "https://slow-registry.example",
      timeoutMs: 40,
      fetchImpl: stalledFetch,
    }),
  ).rejects.toMatchObject({ name: "ImpitNativeError", code: "impit_registry_unreachable" });

  // 2. Metadata succeeds, tarball fetch stalls -> aborts as impit_download_failed.
  const tree2 = makeBrokenTree();
  const registry = serveBinding({ pkg: target.pkg, binaryName });
  await expect(
    ensureImpitNativeBinding({
      platform: "win32",
      arch: "x64",
      fromFile: tree2.entryFile,
      registryBase: registry.base,
      timeoutMs: 40,
      fetchImpl: (url, init) => {
        if (String(url).endsWith(".tgz")) return stalledFetch(url, init);
        return fetch(url, init);
      },
    }),
  ).rejects.toMatchObject({ name: "ImpitNativeError", code: "impit_download_failed" });
});

test("automatic npmmirror fallback recovers on network/timeout/5xx errors and respects explicit CLEAN_LOGIN_IMPIT_REGISTRY", async () => {
  const target = impitBindingTarget("win32", "x64");
  const binaryName = `impit-node.${target.suffix}.node`;
  const healthy = serveBinding({ pkg: target.pkg, binaryName });

  // 1. Default env (no CLEAN_LOGIN_IMPIT_REGISTRY): npmjs returns 503 -> falls back to npmmirror.
  const treeDefault = makeBrokenTree();
  const seenHosts = [];
  const resDefault = await ensureImpitNativeBinding({
    platform: "win32",
    arch: "x64",
    fromFile: treeDefault.entryFile,
    env: {},
    fetchImpl: (url, init) => {
      const s = String(url);
      seenHosts.push(new URL(s).host);
      if (s.startsWith("https://registry.npmjs.org/")) {
        return Promise.resolve(new Response("upstream unavailable", { status: 503 }));
      }
      if (s.startsWith("https://registry.npmmirror.com/")) {
        return fetch(s.replace("https://registry.npmmirror.com", healthy.base), init);
      }
      return fetch(url, init);
    },
  });
  expect(resDefault.state).toBe("healed");
  expect(seenHosts[0]).toBe("registry.npmjs.org");
  expect(seenHosts).toContain("registry.npmmirror.com");
  expect(readFileSync(join(treeDefault.impitRoot, binaryName), "utf8")).toBe("native-bytes");

  // 2. Primary timeout on metadata -> falls back to secondary and succeeds.
  const treeTimeout = makeBrokenTree();
  const resTimeout = await ensureImpitNativeBinding({
    platform: "win32",
    arch: "x64",
    fromFile: treeTimeout.entryFile,
    registryBases: ["https://primary-slow.example", healthy.base],
    timeoutMs: 40,
    fetchImpl: (url, init) => {
      if (String(url).startsWith("https://primary-slow.example")) {
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal.reason), { once: true });
        });
      }
      return fetch(url, init);
    },
  });
  expect(resTimeout.state).toBe("healed");

  // 3. Primary tarball returns 502 -> falls back to secondary and succeeds.
  const treeTarball502 = makeBrokenTree();
  const brokenTarballPrimary = serveBinding({ pkg: target.pkg, binaryName });
  const resTarball502 = await ensureImpitNativeBinding({
    platform: "win32",
    arch: "x64",
    fromFile: treeTarball502.entryFile,
    registryBases: [brokenTarballPrimary.base, healthy.base],
    fetchImpl: (url, init) => {
      const s = String(url);
      if (s.startsWith(brokenTarballPrimary.base) && s.endsWith(".tgz")) {
        return Promise.resolve(new Response("bad gateway", { status: 502 }));
      }
      return fetch(url, init);
    },
  });
  expect(resTarball502.state).toBe("healed");

  // 4. Explicit CLEAN_LOGIN_IMPIT_REGISTRY is strictly respected (never falls back to npmmirror).
  const treeExplicit = makeBrokenTree();
  const explicitUrls = [];
  await expect(
    ensureImpitNativeBinding({
      platform: "win32",
      arch: "x64",
      fromFile: treeExplicit.entryFile,
      env: { CLEAN_LOGIN_IMPIT_REGISTRY: "https://custom-only.example" },
      fetchImpl: (url) => {
        explicitUrls.push(String(url));
        return Promise.resolve(new Response("down", { status: 503 }));
      },
    }),
  ).rejects.toMatchObject({ name: "ImpitNativeError", code: "impit_registry_unreachable" });
  expect(explicitUrls.every((u) => u.startsWith("https://custom-only.example"))).toBe(true);
  expect(explicitUrls.some((u) => u.includes("npmmirror"))).toBe(false);

  // 5. Primary 404 or integrity mismatch does NOT silently fall back to secondary.
  const tree404 = makeBrokenTree();
  let secondaryHits = 0;
  await expect(
    ensureImpitNativeBinding({
      platform: "win32",
      arch: "x64",
      fromFile: tree404.entryFile,
      registryBases: ["https://primary-404.example", healthy.base],
      fetchImpl: (url, init) => {
        if (String(url).startsWith("https://primary-404.example")) {
          return Promise.resolve(new Response("not found", { status: 404 }));
        }
        secondaryHits += 1;
        return fetch(url, init);
      },
    }),
  ).rejects.toMatchObject({ name: "ImpitNativeError", code: "impit_registry_unreachable" });
  expect(secondaryHits).toBe(0);

  const treeTamper = makeBrokenTree();
  const tampered = serveBinding({ pkg: target.pkg, binaryName, tamper: true });
  await expect(
    ensureImpitNativeBinding({
      platform: "win32",
      arch: "x64",
      fromFile: treeTamper.entryFile,
      registryBases: [tampered.base, healthy.base],
      fetchImpl: (url, init) => {
        if (String(url).startsWith(healthy.base)) secondaryHits += 1;
        return fetch(url, init);
      },
    }),
  ).rejects.toMatchObject({ name: "ImpitNativeError", code: "impit_integrity_mismatch" });
  expect(secondaryHits).toBe(0);
});

test("concurrent ensureImpitNativeBinding calls coalesce into one heal and clear the slot on failure", async () => {
  const target = impitBindingTarget("win32", "x64");
  const binaryName = `impit-node.${target.suffix}.node`;
  const registry = serveBinding({ pkg: target.pkg, binaryName });
  const { root, entryFile, impitRoot } = makeBrokenTree();

  let releaseTarball;
  const tarballGate = new Promise((resolve) => {
    releaseTarball = resolve;
  });
  let markTarballStarted;
  const tarballStarted = new Promise((resolve) => {
    markTarballStarted = resolve;
  });
  let metadataRequests = 0;
  let tarballRequests = 0;

  const gatedFetch = async (url, init) => {
    if (String(url).endsWith(".tgz")) {
      tarballRequests += 1;
      markTarballStarted();
      await tarballGate;
    } else {
      metadataRequests += 1;
    }
    return fetch(url, init);
  };

  const p1 = ensureImpitNativeBinding({
    platform: "win32",
    arch: "x64",
    fromFile: entryFile,
    registryBase: registry.base,
    fetchImpl: gatedFetch,
  });
  await tarballStarted;
  const p2 = ensureImpitNativeBinding({
    platform: "win32",
    arch: "x64",
    fromFile: entryFile,
    registryBase: registry.base,
    fetchImpl: gatedFetch,
  });
  const p3 = ensureImpitNativeBinding({
    platform: "win32",
    arch: "x64",
    fromFile: entryFile,
    registryBase: registry.base,
    fetchImpl: gatedFetch,
  });

  releaseTarball();
  const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
  expect([r1.state, r2.state, r3.state]).toEqual(["healed", "healed", "healed"]);
  expect(metadataRequests).toBe(1);
  expect(tarballRequests).toBe(1);
  expect(readFileSync(join(root, "node_modules", target.pkg, binaryName), "utf8")).toBe("native-bytes");
  expect(readFileSync(join(impitRoot, binaryName), "utf8")).toBe("native-bytes");

  // Failed in-flight heal clears its single-flight slot so a retry can succeed.
  const retryTree = makeBrokenTree();
  let failOnce = true;
  let retryCalls = 0;
  const flakyFetch = async (url, init) => {
    retryCalls += 1;
    if (failOnce) {
      return new Response("temporary outage", { status: 503 });
    }
    return fetch(url, init);
  };
  await expect(
    ensureImpitNativeBinding({
      platform: "win32",
      arch: "x64",
      fromFile: retryTree.entryFile,
      registryBase: registry.base,
      fetchImpl: flakyFetch,
    }),
  ).rejects.toMatchObject({ name: "ImpitNativeError", code: "impit_registry_unreachable" });
  expect(retryCalls).toBe(1);

  failOnce = false;
  const retried = await ensureImpitNativeBinding({
    platform: "win32",
    arch: "x64",
    fromFile: retryTree.entryFile,
    registryBase: registry.base,
    fetchImpl: flakyFetch,
  });
  expect(retried.state).toBe("healed");
});

test("mkdirSync EACCES during staging is wrapped as ImpitNativeError(impit_install_failed)", async () => {
  const { entryFile } = makeBrokenTree();
  const target = impitBindingTarget("win32", "x64");
  const binaryName = `impit-node.${target.suffix}.node`;
  const registry = serveBinding({ pkg: target.pkg, binaryName });

  let caught;
  try {
    await ensureImpitNativeBinding({
      platform: "win32",
      arch: "x64",
      fromFile: entryFile,
      registryBase: registry.base,
      fs: {
        mkdirSync() {
          const err = new Error("EACCES: permission denied, mkdir '/readonly/node_modules/.cl-heal'");
          err.code = "EACCES";
          throw err;
        },
        rmSync() {
          const err = new Error("EACCES: permission denied, rmdir '/readonly/node_modules/.cl-heal'");
          err.code = "EACCES";
          throw err;
        },
      },
    });
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(ImpitNativeError);
  expect(caught.code).toBe("impit_install_failed");
  expect(caught.message).toContain("EACCES");
});
