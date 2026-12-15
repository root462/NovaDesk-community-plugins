import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";

const name = "novadesk-workbuddy-plus";
const registry = "https://registry.npmjs.org";
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const integrityPattern = /^sha512-[A-Za-z0-9+/]{86}==$/;
const registryOptions = () => ({ redirect: "error", signal: AbortSignal.timeout(15_000) });

class RetryableRegistryError extends Error {}
const transientStatus = new Set([408, 429, 500, 502, 503, 504]);
const transientCodes = new Set(["EAI_AGAIN", "ENOTFOUND", "ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "EPIPE", "ENETUNREACH", "EHOSTUNREACH",
  "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT", "UND_ERR_SOCKET"]);
const retryable = error => error instanceof RetryableRegistryError || error?.name === "TimeoutError"
  || (error instanceof TypeError && transientCodes.has(error.cause?.code));

async function registryFailure(response, label) {
  await response.body?.cancel();
  const message = `${label} returned HTTP ${response.status}`;
  if (transientStatus.has(response.status)) throw new RetryableRegistryError(message);
  throw new Error(message);
}

function validateRelease(version, integrity) {
  if (!versionPattern.test(version) || !integrityPattern.test(integrity)) throw new Error("invalid release version or integrity");
}

async function readReleaseManifest(version, integrity, fetcher, fresh = false) {
  validateRelease(version, integrity);
  const base = registry + "/" + name;
  const manifest = await fetcher(base + "/" + version, { ...registryOptions(), ...(fresh ? { cache: "no-store" } : {}) });
  if (manifest.status === 404) { await manifest.body?.cancel(); return null; }
  if (!manifest.ok) await registryFailure(manifest, "npm manifest");
  const data = await manifest.json(), url = base + "/-/" + name + "-" + version + ".tgz";
  if (data.name !== name || data.version !== version || data.dist?.tarball !== url) {
    throw new Error("npm reported an unexpected package or canonical tarball URL");
  }
  if (data.dist.integrity !== integrity) throw new Error("npm package differs from the release archive");
  return url;
}

export async function checkNpmArtifact(version, integrity, fetcher = fetch) {
  const url = await readReleaseManifest(version, integrity, fetcher);
  if (!url) return "pending";
  const pkg = await fetcher(url, registryOptions());
  if (pkg.status === 404) { await pkg.body?.cancel(); return "pending"; }
  if (!pkg.ok) await registryFailure(pkg, "canonical npm tarball");
  if (!pkg.body) throw new Error("canonical npm tarball has no body");
  const hash = createHash("sha512");
  for await (const chunk of pkg.body) hash.update(chunk);
  if ("sha512-" + hash.digest("base64") !== integrity) throw new Error("npm tarball integrity mismatch");
  return "verified";
}

export async function waitForNpmInstall(version, integrity, { fetcher = fetch, install, sleep = delay, attempts = 32 }) {
  let lastError;
  for (let i = 0; i < attempts; i++) {
    let verified = false;
    try { verified = await checkNpmArtifact(version, integrity, fetcher) === "verified"; }
    catch (error) {
      if (!retryable(error)) throw error;
      lastError = error;
    }
    if (verified && await install(version)) return;
    if (i + 1 < attempts) await sleep(15_000);
  }
  throw new Error(`npm ${version} is still not normally installable; keeping latest unchanged`, { cause: lastError });
}

// Recovery checks the immutable version's metadata, not its CDN tarball availability.
// The independent install gate must still verify canonical bytes before promotion.
export async function publishNpmPending(version, integrity, { fetcher = fetch, publish, sleep = delay, attempts = 12 }) {
  validateRelease(version, integrity);
  if (!Number.isSafeInteger(attempts) || attempts < 1) throw new Error("invalid publish attempt budget");
  for (let i = 0; i < attempts; i++) {
    try {
      if (await readReleaseManifest(version, integrity, fetcher, true)) return "existing";
      break; // Only an explicit 404 permits the initial publish attempt.
    } catch (error) {
      if (!retryable(error) || i + 1 === attempts) throw error;
      await sleep(15_000);
    }
  }
  try {
    await publish();
    return "published";
  } catch (error) {
    // A failed CLI call can still have uploaded the package. Never retry the write.
    for (let i = 0; i < attempts; i++) {
      try {
        if (await readReleaseManifest(version, integrity, fetcher, true)) return "existing";
      } catch (readError) {
        if (!retryable(readError)) throw readError;
      }
      if (i + 1 < attempts) await sleep(15_000);
    }
    throw error;
  }
}

export async function readNpmLatest(fetcher = fetch) {
  const response = await fetcher(registry + "/-/package/" + name + "/dist-tags", registryOptions());
  if (!response.ok) throw new Error(`npm dist-tags returned HTTP ${response.status}`);
  const { latest } = await response.json();
  if (!versionPattern.test(latest)) throw new Error("npm latest is not a stable version");
  return latest;
}

export async function promoteNpmLatest(version, { latest = readNpmLatest, setLatest, sleep = delay, attempts = 12 }) {
  if (!versionPattern.test(version)) throw new Error("invalid stable release version");
  const candidate = version.split(".").map(BigInt);
  const check = current => {
    if (!versionPattern.test(current)) throw new Error("npm latest is not a stable version");
    const stable = current.split(".").map(BigInt);
    const i = stable.findIndex((part, j) => part !== candidate[j]);
    if (i !== -1 && stable[i] > candidate[i]) throw new Error(`npm latest ${current} is already newer than ${version}`);
    return current === version;
  };
  if (check(await latest())) return;
  await setLatest(version);
  for (let i = 0; i < attempts; i++) {
    if (check(await latest())) return;
    if (i + 1 < attempts) await sleep(10_000);
  }
  throw new Error(`npm latest has not confirmed ${version}; do not republish`);
}

function installWithBun(bun, version) {
  const dir = mkdtempSync(join(tmpdir(), "wbplus-npm-install-"));
  try {
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "wbplus-install-check", private: true }));
    try {
      execFileSync(bun, ["add", name + "@" + version, "--registry", registry, "--ignore-scripts"], {
        cwd: dir, env: { ...process.env, BUN_INSTALL_CACHE_DIR: join(dir, "cache") },
        timeout: 40_000, stdio: ["ignore", "inherit", "inherit"]
      });
    } catch { return false; }
    const pkg = JSON.parse(readFileSync(join(dir, "node_modules", name, "package.json"), "utf8"));
    if (pkg.name !== name || pkg.version !== version) throw new Error("Bun installed a different package");
    return true;
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [mode, tag, integrity, bun, ...extra] = process.argv.slice(2), version = tag?.slice(1);
  if (tag !== "v" + version || !versionPattern.test(version) || extra.length) throw new Error("expected a stable vX.Y.Z release tag");
  if (mode === "verify" && bun) {
    await waitForNpmInstall(version, integrity, { install: v => installWithBun(bun, v) });
    console.log(`Verified canonical tarball and normal Bun install of ${name}@${version}`);
  } else if (mode === "publish" && process.env.GITHUB_ACTIONS === "true" && bun?.startsWith("./")) {
    validateRelease(version, integrity);
    if ("sha512-" + createHash("sha512").update(readFileSync(bun)).digest("base64") !== integrity) {
      throw new Error("local npm archive integrity mismatch");
    }
    const result = await publishNpmPending(version, integrity, { publish: () => execFileSync("npm", [
      "publish", bun, "--access", "public", "--tag", "pending", "--ignore-scripts", "--registry", registry
    ], { stdio: "inherit", timeout: 120_000 }) });
    console.log(`npm ${name}@${version}: ${result}; awaiting public install gate`);
  } else if (mode === "promote" && process.env.GITHUB_ACTIONS === "true" && !integrity) {
    await promoteNpmLatest(version, { setLatest: v => execFileSync("npm", [
      "dist-tag", "add", name + "@" + v, "latest", "--registry", registry
    ], { stdio: "inherit", timeout: 45_000 }) });
    console.log(`Verified npm latest=${version}`);
  } else {
    throw new Error("usage: npm-release-gate.mjs verify TAG INTEGRITY BUN; publish TAG INTEGRITY ./TARBALL and promote TAG run only in GitHub Actions");
  }
}
