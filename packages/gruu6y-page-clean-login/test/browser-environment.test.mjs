// The browser installer's honest-status contract, exercised entirely through
// the manager's injected installers so CI performs no real download and never
// imports camoufox. The model installer is injected too: the default one would
// reach the network on a missing model.
import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  BROWSER_SHA256_ENV,
  BROWSER_URL_ENV,
  BROWSER_VERSION,
  DISK_MARGIN_BYTES,
  ENVIRONMENT_STATES,
  EXECUTABLE_ENV,
  EnvironmentError,
  GEOIP_MMDB_NAME,
  GEOIP_PROXY_ENV,
  GEOIP_URL_ENV,
  MODEL_DIR_NAME,
  MODEL_DOWNLOAD_BYTES,
  MODEL_EXTRACTED_BYTES,
  MODEL_STAMP_FILE,
  createEnvironmentManager,
  defaultGeoipInstaller,
  defaultInstaller,
  defaultModelInstaller,
  directoryBytes,
  findExecutable,
  geoipMmdbPath,
  isFingerprintModelInstalled,
  impitFailureMessage,
  platformAsset,
  requiredDiskBytes,
  resolveBrowserAsset,
  scrubSensitiveImpitText,
} from "../lib/browser-environment.mjs";
import { ImpitNativeError } from "../lib/impit-native.mjs";

const tempDirs = [];

async function tempRoot() {
  const dir = await mkdtemp(join(tmpdir(), "clean-login-env-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

async function captureRejection(fn) {
  try {
    await fn();
  } catch (error) {
    return error;
  }
  throw new Error("expected a rejection");
}

// A model installer that touches no network: it creates the model directory
// with a 7-byte marker so status() has a real size to report.
async function fakeModelInstaller({ dir, onProgress } = {}) {
  const modelDir = join(dir, MODEL_DIR_NAME);
  await mkdir(modelDir, { recursive: true });
  await writeFile(join(modelDir, "model.bin"), "1234567");
  onProgress?.({
    phase: "model",
    receivedBytes: MODEL_DOWNLOAD_BYTES,
    totalBytes: MODEL_DOWNLOAD_BYTES,
  });
  return { modelDir, modelBytes: 7, modelVerified: true, downloaded: true };
}

test("pins one slim asset per platform and derives the disk requirement", () => {
  const win = platformAsset("win32", "x64");
  expect(win.downloadBytes).toBe(184_019_364);
  expect(win.extractedBytes).toBe(444_409_549);
  expect(win.url.endsWith("camoufox-slim-win-x86_64-159.0-beta.43.zip")).toBe(true);
  expect(win.sha256).toBe("ba612e6b2889c0e8088ba4a63e102637ae4c8e72c0d0166dfb84ca0c99526a80");

  const lin64 = platformAsset("linux", "x64");
  expect(lin64.downloadBytes).toBe(168_463_397);
  expect(lin64.extractedBytes).toBe(410_919_159);
  expect(lin64.url.endsWith("camoufox-slim-lin-x86_64-159.0-beta.43.zip")).toBe(true);
  expect(lin64.sha256).toBe("39af85e84e6328c836841c92237c8e6017b787dda83f9834e42f73e5a24a28bd");

  const linArm = platformAsset("linux", "arm64");
  expect(linArm.downloadBytes).toBe(160_957_804);
  expect(linArm.extractedBytes).toBe(385_584_895);
  expect(linArm.url.endsWith("camoufox-slim-lin-arm64-159.0-beta.43.zip")).toBe(true);
  expect(linArm.sha256).toBe("7e598cfc8eccf41863cb298faf4f61ace3b5094c4c719270359c133308a29075");

  const macArm = platformAsset("darwin", "arm64");
  expect(macArm.downloadBytes).toBe(163_358_865);
  expect(macArm.extractedBytes).toBe(385_962_048);
  expect(macArm.url.endsWith("camoufox-slim-mac-arm64-159.0-beta.43.zip")).toBe(true);
  expect(macArm.sha256).toBe("81ed3128b3f2211e2bd429a6343ee2d44017dd1d632d61ce42f5a37844f42ce4");

  const macX64 = platformAsset("darwin", "x64");
  expect(macX64.downloadBytes).toBe(174_550_505);
  expect(macX64.extractedBytes).toBe(408_889_058);
  expect(macX64.url.endsWith("camoufox-slim-mac-x86_64-159.0-beta.43.zip")).toBe(true);
  expect(macX64.sha256).toBe("bff9dcf5a9b3f71372abefa93abfa88549ff50f76d407b7f52bd509e7f49a0e6");

  for (const asset of [win, lin64, linArm, macArm, macX64]) expect(asset.sha256).toMatch(/^[0-9a-f]{64}$/);
  expect(platformAsset("win32", "arm64")).toBeNull();

  expect(MODEL_DOWNLOAD_BYTES).toBe(1_564_571);
  expect(MODEL_EXTRACTED_BYTES).toBe(213_104_823);
  expect(DISK_MARGIN_BYTES).toBe(256 * 1024 * 1024);
  expect(requiredDiskBytes("linux", "x64")).toBe(
    168_463_397 + 410_919_159 + MODEL_DOWNLOAD_BYTES + MODEL_EXTRACTED_BYTES + DISK_MARGIN_BYTES,
  );
  expect(requiredDiskBytes("darwin", "arm64")).toBe(
    163_358_865 + 385_962_048 + MODEL_DOWNLOAD_BYTES + MODEL_EXTRACTED_BYTES + DISK_MARGIN_BYTES,
  );
  expect(requiredDiskBytes("win32", "x64")).toBe(
    184_019_364 + 444_409_549 + MODEL_DOWNLOAD_BYTES + MODEL_EXTRACTED_BYTES + DISK_MARGIN_BYTES,
  );
  expect(requiredDiskBytes("win32", "x64")).toBe(1_111_533_763);
  // An unsupported platform prices the asset at zero; prepare() still refuses
  // with unsupported_platform before the disk check is consulted.
  expect(requiredDiskBytes("win32", "arm64")).toBe(
    MODEL_DOWNLOAD_BYTES + MODEL_EXTRACTED_BYTES + DISK_MARGIN_BYTES,
  );
  expect(ENVIRONMENT_STATES).toContain("cancelled");
});

// macOS slim assets measured on a Devin macOS 26.6.2 Apple Silicon VM from the
// upstream camoufox-159.0-beta.43 zips; digests recorded in the release's
// per-platform inventory JSON files. The (platform, arch) -> asset contract is covered by the
// per-platform table test above; this test covers the resolver behaviour.
test("resolveBrowserAsset selects per platform and resolves null unsupported", () => {
  const mac = resolveBrowserAsset({}, "darwin", "arm64");
  const macAsset = platformAsset("darwin", "arm64");
  expect(mac.url).toBe(macAsset.url);
  expect(mac.sha256).toBe(macAsset.sha256);
  expect(mac.source).toBe("default");

  // An env override always wins, whatever the platform.
  const overridden = resolveBrowserAsset(
    { [BROWSER_URL_ENV]: "https://example.test/browser.zip" },
    "win32",
    "arm64",
  );
  expect(overridden.source).toBe("override");

  // An explicitly unsupported platform resolves to null instead of guessing.
  expect(resolveBrowserAsset({}, "win32", "arm64")).toBeNull();
});

test("the model constants match the installed fpgen-js pin", async () => {
  const { MODEL_PIN } = await import("fpgen-js");
  expect(MODEL_PIN.tag).toBe("model-2/2026");
  expect(MODEL_DOWNLOAD_BYTES).toBe(MODEL_PIN.size);
  expect(MODEL_STAMP_FILE).toBe(".pinned-model");
});

test("isFingerprintModelInstalled follows the pin's stamp and members", async () => {
  const { MODEL_PIN } = await import("fpgen-js");
  const dir = await tempRoot();
  expect(await isFingerprintModelInstalled(dir, MODEL_PIN)).toBe(false);
  await writeFile(join(dir, MODEL_STAMP_FILE), `${MODEL_PIN.sha256}\n`);
  for (const name of MODEL_PIN.files) await writeFile(join(dir, name), "x");
  expect(await isFingerprintModelInstalled(dir, MODEL_PIN)).toBe(true);
  await rm(join(dir, MODEL_PIN.files[0]));
  expect(await isFingerprintModelInstalled(dir, MODEL_PIN)).toBe(false);
});

test("default asset carries its digest; an override without one does not", () => {
  const hostAsset = platformAsset();
  const fallback = resolveBrowserAsset({});
  expect(hostAsset).not.toBeNull();
  expect(fallback.url).toBe(hostAsset.url);
  expect(fallback.url.endsWith(hostAsset.url.split("/").pop())).toBe(true);
  expect(fallback.sha256).toBe(hostAsset.sha256);
  expect(fallback.source).toBe("default");
  expect(resolveBrowserAsset({})).toEqual(resolveBrowserAsset({}));

  // An explicitly unsupported platform resolves to null instead of guessing.
  expect(resolveBrowserAsset({}, "win32", "arm64")).toBeNull();

  const overridden = resolveBrowserAsset({
    [BROWSER_URL_ENV]: "https://example.test/browser.zip",
  });
  expect(overridden.url).toBe("https://example.test/browser.zip");
  expect(overridden.sha256).toBeNull();
  expect(overridden.source).toBe("override");

  const pinned = resolveBrowserAsset({
    [BROWSER_URL_ENV]: "https://example.test/browser.zip",
    [BROWSER_SHA256_ENV]: "AB".repeat(32),
  });
  expect(pinned.sha256).toBe("ab".repeat(32));
});

test("defaultModelInstaller skips an installed model and never downloads", async () => {
  const { MODEL_PIN } = await import("fpgen-js");
  const dir = await tempRoot();
  const modelDir = join(dir, MODEL_DIR_NAME);
  await mkdir(modelDir, { recursive: true });
  await writeFile(join(modelDir, MODEL_STAMP_FILE), `${MODEL_PIN.sha256}\n`);
  for (const name of MODEL_PIN.files) await writeFile(join(modelDir, name), "x");

  const calls = { setModelDir: [], ensureModel: 0 };
  const env = {};
  const result = await defaultModelInstaller({
    dir,
    env,
    fpgen: {
      MODEL_PIN,
      setModelDir: (value) => calls.setModelDir.push(value),
      ensureModel: async () => {
        calls.ensureModel += 1;
      },
    },
  });

  expect(calls.ensureModel).toBe(0);
  expect(calls.setModelDir).toEqual([modelDir]);
  expect(env.FPGEN_DATA_DIR).toBe(modelDir);
  expect(env.CAMOUFOX_FPGEN_DATA).toBeUndefined();
  expect(result.downloaded).toBe(false);
  expect(result.modelDir).toBe(modelDir);
});

test("defaultModelInstaller installs a missing model and reports the model phase", async () => {
  const { MODEL_PIN } = await import("fpgen-js");
  const dir = await tempRoot();
  const modelDir = join(dir, MODEL_DIR_NAME);
  const phases = [];
  const setModelDir = [];

  const result = await defaultModelInstaller({
    dir,
    env: {},
    onProgress: (progress) => phases.push(progress.phase),
    fpgen: {
      MODEL_PIN,
      setModelDir: (value) => setModelDir.push(value),
      ensureModel: async ({ dir: target }) => {
        await mkdir(target, { recursive: true });
        await writeFile(join(target, MODEL_STAMP_FILE), `${MODEL_PIN.sha256}\n`);
        for (const name of MODEL_PIN.files) await writeFile(join(target, name), "x");
      },
    },
  });

  expect(setModelDir).toEqual([modelDir]);
  expect(result.downloaded).toBe(true);
  expect(result.modelDir).toBe(modelDir);
  expect(result.modelVerified).toBe(true);
  expect(phases).toContain("model");
});

test("defaultModelInstaller maps model failures to model codes", async () => {
  const { MODEL_PIN } = await import("fpgen-js");
  const dir = await tempRoot();
  const base = (ensureModel) => ({
    dir,
    env: {},
    fpgen: { MODEL_PIN, setModelDir() {}, ensureModel },
  });

  const download = await captureRejection(() =>
    defaultModelInstaller(base(async () => {
      throw new Error("fpgen model download failed: HTTP 500");
    })),
  );
  expect(download).toBeInstanceOf(EnvironmentError);
  expect(download.code).toBe("model_download_failed");

  const verify = await captureRejection(() =>
    defaultModelInstaller(base(async () => {
      const error = new Error("size mismatch");
      error.name = "ModelVerificationError";
      throw error;
    })),
  );
  expect(verify.code).toBe("model_checksum_mismatch");
});

test("status() reports honest defaults for a missing install", async () => {
  const root = await tempRoot();
  const asset = platformAsset();
  const manager = createEnvironmentManager({
    root,
    env: {},
    freeBytes: requiredDiskBytes() + 1,
    now: () => "2026-01-01T00:00:00.000Z",
    idFactory: () => "job-1",
  });

  const status = await manager.status();
  expect(status.state).toBe("missing");
  expect(status.ready).toBe(false);
  expect(status.installed).toBe(false);
  expect(status.modelInstalled).toBe(false);
  expect(status.modelBytes).toBe(0);
  expect(status.modelDir).toBe(join(root, MODEL_DIR_NAME));
  expect(status.target).toBe(BROWSER_VERSION);
  expect(status.version).toBeNull();
  expect(status.executablePath).toBeNull();
  expect(status.installDir).toBe(root);
  expect(status.downloadBytes).toBe(asset.downloadBytes + MODEL_DOWNLOAD_BYTES);
  expect(status.extractedBytes).toBe(asset.extractedBytes + MODEL_EXTRACTED_BYTES);
  expect(status.modelDownloadBytes).toBe(MODEL_DOWNLOAD_BYTES);
  expect(status.modelExtractedBytes).toBe(MODEL_EXTRACTED_BYTES);
  expect(status.requiredDiskBytes).toBe(requiredDiskBytes());
  expect(status.installedBytes).toBe(0);
  expect(status.freeBytes).toBe(requiredDiskBytes() + 1);
  expect(status.checksumVerified).toBe(false);
  expect(status.checksumStatus).toBe("unavailable");
  expect(status.assetOverride).toBe(false);
});

test("a verified install writes the record and exports the executable path", async () => {
  const root = await tempRoot();
  const exe = join(root, "camoufox.exe");
  await writeFile(exe, "exe");
  const env = {};
  const manager = createEnvironmentManager({
    root,
    env,
    freeBytes: requiredDiskBytes() + 1,
    installer: async () => ({
      version: BROWSER_VERSION,
      executablePath: exe,
      bytes: platformAsset().extractedBytes,
      checksumVerified: true,
    }),
    modelInstaller: fakeModelInstaller,
    now: () => "2026-01-01T00:00:00.000Z",
  });

  const started = await manager.prepare();
  expect(started.started).toBe(true);
  await manager.whenSettled();

  const status = await manager.status();
  expect(status.state).toBe("ready");
  expect(status.ready).toBe(true);
  expect(status.installed).toBe(true);
  expect(status.modelInstalled).toBe(true);
  expect(status.checksumVerified).toBe(true);
  expect(status.checksumStatus).toBe("verified");
  // The recorded browser bytes include the install.json record itself (F-9):
  // the installer measured the directory before the record existed.
  const { size: recordSize } = await stat(join(root, "install.json"));
  expect(status.installedBytes).toBe(platformAsset().extractedBytes + recordSize + 7);
  expect(status.modelBytes).toBe(7);
  expect(status.executablePath).toBe(exe);
  expect(env[EXECUTABLE_ENV]).toBe(exe);
  // The last progress stage is the model, so the user sees what is being
  // downloaded after the browser.
  expect(manager.job().progress.phase).toBe("model");

  const record = JSON.parse(await readFile(join(root, "install.json"), "utf8"));
  expect(record.checksumVerified).toBe(true);
  expect(record.modelDir).toBe(join(root, MODEL_DIR_NAME));
  expect(record.modelVerified).toBe(true);
});

test("an override without a digest is never reported as verified", async () => {
  const root = await tempRoot();
  const exe = join(root, "camoufox.exe");
  await writeFile(exe, "exe");
  const env = { [BROWSER_URL_ENV]: "https://example.test/browser.zip" };
  const manager = createEnvironmentManager({
    root,
    env,
    freeBytes: requiredDiskBytes() + 1,
    installer: async () => ({
      version: BROWSER_VERSION,
      executablePath: exe,
      bytes: 1,
      checksumVerified: false,
    }),
    modelInstaller: fakeModelInstaller,
  });

  await manager.prepare();
  await manager.whenSettled();

  const status = await manager.status();
  expect(status.installed).toBe(true);
  expect(status.assetOverride).toBe(true);
  expect(status.checksumVerified).toBe(false);
  expect(status.checksumStatus).toBe("unavailable");
});

test("a model failure is classified apart from a browser failure", async () => {
  const root = await tempRoot();
  const exe = join(root, "camoufox.exe");
  await writeFile(exe, "exe");
  const modelManager = createEnvironmentManager({
    root,
    env: {},
    freeBytes: requiredDiskBytes() + 1,
    installer: async () => ({
      version: BROWSER_VERSION,
      executablePath: exe,
      bytes: 1,
      checksumVerified: true,
    }),
    modelInstaller: async () => {
      throw new EnvironmentError("model_download_failed", "model", 502);
    },
  });
  await modelManager.prepare();
  await modelManager.whenSettled();
  expect(modelManager.job().error.code).toBe("model_download_failed");
  expect((await modelManager.status()).state).toBe("error");

  const browserManager = createEnvironmentManager({
    root: await tempRoot(),
    env: {},
    freeBytes: requiredDiskBytes() + 1,
    installer: async () => {
      throw new EnvironmentError("download_failed", "browser", 502);
    },
    modelInstaller: async () => {
      throw new Error("the model must not run after a browser failure");
    },
  });
  await browserManager.prepare();
  await browserManager.whenSettled();
  expect(browserManager.job().error.code).toBe("download_failed");
  expect(browserManager.job().error.code).not.toBe(modelManager.job().error.code);
});

test("a model failure keeps a previously written browser record", async () => {
  const root = await tempRoot();
  const exe = join(root, "camoufox.exe");
  await writeFile(exe, "exe");
  const browserInstaller = async () => ({
    version: BROWSER_VERSION,
    executablePath: exe,
    bytes: 1,
    checksumVerified: true,
  });

  const good = createEnvironmentManager({
    root,
    env: {},
    freeBytes: requiredDiskBytes() + 1,
    installer: browserInstaller,
    modelInstaller: fakeModelInstaller,
  });
  await good.prepare();
  await good.whenSettled();
  expect((await good.status()).installed).toBe(true);

  // Remove the model so the second attempt has something to fail on while the
  // browser record is still on disk.
  await rm(join(root, MODEL_DIR_NAME), { recursive: true, force: true });

  const failing = createEnvironmentManager({
    root,
    env: {},
    freeBytes: requiredDiskBytes() + 1,
    installer: browserInstaller,
    modelInstaller: async () => {
      throw new EnvironmentError("model_download_failed", "model", 502);
    },
  });
  await failing.prepare();
  await failing.whenSettled();

  const status = await failing.status();
  expect(status.installed).toBe(true);
  expect(status.state).toBe("error");
  expect(failing.job().error.code).toBe("model_download_failed");
  // The browser record on disk is still readable, so a retry can reuse it.
  const record = JSON.parse(await readFile(join(root, "install.json"), "utf8"));
  expect(record.executablePath).toBe(exe);
});

test("prepare refuses when free space is below the requirement", async () => {
  const root = await tempRoot();
  const manager = createEnvironmentManager({
    root,
    env: {},
    freeBytes: requiredDiskBytes() - 1,
  });

  let error;
  try {
    await manager.prepare();
  } catch (caught) {
    error = caught;
  }
  expect(error).toBeInstanceOf(EnvironmentError);
  expect(error.code).toBe("insufficient_disk");
  expect(error.status).toBe(507);
  expect((await manager.status()).state).toBe("missing");
});

test("cancel moves the job to cancelled", async () => {
  const root = await tempRoot();
  const manager = createEnvironmentManager({
    root,
    env: {},
    freeBytes: requiredDiskBytes() + 1,
    installer: ({ signal }) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener(
          "abort",
          () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })),
          { once: true },
        );
      }),
    modelInstaller: fakeModelInstaller,
  });

  const started = await manager.prepare();
  expect(started.started).toBe(true);
  const cancelled = manager.cancel();
  expect(cancelled.cancelled).toBe(true);
  await manager.whenSettled();

  const status = await manager.status();
  expect(status.state).toBe("cancelled");
  expect(status.installed).toBe(false);
  expect(manager.job().state).toBe("cancelled");
});

test("installedBytes matches the real on-disk total once the record is written (F-9)", async () => {
  // The installer measures the directory before writeRecord drops
  // install.json into it. The stored bytes must include the record's own
  // size, or the reported total sits ~350 B short of reality.
  const root = await tempRoot();
  const exe = join(root, "camoufox.exe");
  await writeFile(exe, "browser-bytes");
  const manager = createEnvironmentManager({
    root,
    env: {},
    freeBytes: requiredDiskBytes() + 1,
    installer: async ({ dir }) => ({
      version: BROWSER_VERSION,
      executablePath: exe,
      // Measure exactly like defaultInstaller: install.json does not exist
      // at this point, so this number cannot include it on its own.
      bytes: await directoryBytes(dir),
      checksumVerified: true,
    }),
    modelInstaller: fakeModelInstaller,
  });

  await manager.prepare();
  await manager.whenSettled();

  const status = await manager.status();
  const record = JSON.parse(await readFile(join(root, "install.json"), "utf8"));
  const total = await directoryBytes(root);
  // record.bytes is the browser share: everything in the directory, including
  // the record file itself, minus the model which is counted separately.
  expect(status.modelBytes).toBe(7);
  expect(record.bytes).toBe(total - 7);
  expect(status.installedBytes).toBe(total);
});

test("installedBytes never counts the model twice when the record has no bytes", async () => {
  // Records written before bytes were tracked have `bytes: null`; the status
  // fallback must measure only the browser part of the directory, because
  // the model's bytes are reported (and added) separately.
  const root = await tempRoot();
  const exe = join(root, "camoufox.exe");
  await writeFile(exe, "12345");
  const env = {};
  const manager = createEnvironmentManager({
    root,
    env,
    freeBytes: requiredDiskBytes() + 1,
    installer: async () => ({
      version: BROWSER_VERSION,
      executablePath: exe,
      bytes: null,
      checksumVerified: false,
    }),
    modelInstaller: fakeModelInstaller,
  });
  await manager.prepare();
  await manager.whenSettled();

  const status = await manager.status();
  expect(status.modelBytes).toBe(7);
  // The real on-disk total is the answer: executable + install.json + model.
  // The old fallback counted the model a second time on top of it.
  expect(status.installedBytes).toBe(await directoryBytes(root));
});

test("cancel during the starting window aborts the prepare it just missed", async () => {
  // With no injected freeBytes the disk check awaits a real filesystem read,
  // so a synchronous cancel() lands inside the `starting` window. The abort
  // must still reach the controller the job is about to run with.
  const root = await tempRoot();
  const exe = join(root, "camoufox.exe");
  let installerRan = false;
  const manager = createEnvironmentManager({
    root,
    env: {},
    installer: ({ signal }) => {
      installerRan = true;
      return new Promise((_resolve, reject) => {
        const aborted = Object.assign(new Error("aborted"), { name: "AbortError" });
        // The signal may already be aborted by the time the installer runs;
        // the listener alone would never fire then.
        if (signal.aborted) return reject(aborted);
        signal.addEventListener("abort", () => reject(aborted), { once: true });
      });
    },
    modelInstaller: fakeModelInstaller,
  });

  const preparing = manager.prepare();
  const cancelled = manager.cancel();
  expect(cancelled.cancelled).toBe(true);
  await writeFile(exe, "exe"); // let the installer settle without stat errors
  await preparing;
  await manager.whenSettled();
  expect(installerRan).toBe(true);
  expect(manager.job().state).toBe("cancelled");
  const status = await manager.status();
  expect(status.state).toBe("cancelled");
});

test("a missing executable maps to install_failed", async () => {
  const root = await tempRoot();
  const manager = createEnvironmentManager({
    root,
    env: {},
    freeBytes: requiredDiskBytes() + 1,
    installer: async () => ({
      version: BROWSER_VERSION,
      executablePath: join(root, "nope.exe"),
      bytes: 1,
      checksumVerified: true,
    }),
    modelInstaller: fakeModelInstaller,
  });

  await manager.prepare();
  await manager.whenSettled();

  expect((await manager.status()).state).toBe("error");
  const job = manager.job();
  expect(job.state).toBe("error");
  expect(job.error.code).toBe("install_failed");
});

test("distinguishes asset_not_found and rate_limited from download_failed", async () => {
  for (const [code, status] of [
    ["asset_not_found", 404],
    ["rate_limited", 429],
  ]) {
    const root = await tempRoot();
    const manager = createEnvironmentManager({
      root,
      env: {},
      freeBytes: requiredDiskBytes() + 1,
      installer: async () => {
        throw new EnvironmentError(code, "boom", status);
      },
      modelInstaller: fakeModelInstaller,
    });

    await manager.prepare();
    await manager.whenSettled();

    const job = manager.job();
    expect(job.state).toBe("error");
    expect(job.error.code).toBe(code);
  }
});

test("findExecutable finds the launcher and directoryBytes sums it", async () => {
  const root = await tempRoot();
  const nested = join(root, "a", "b");
  await mkdir(nested, { recursive: true });
  const exe = join(nested, "camoufox.exe");
  await writeFile(exe, "12345");

  expect(await findExecutable(root, "win32")).toBe(exe);
  expect(await directoryBytes(root)).toBe(5);
});

test("findExecutable finds the linux launcher at the extracted root", async () => {
  const root = await tempRoot();
  // The slim linux zip puts both launcher names at the archive root; the
  // shallow-first search must see them without descending.
  const exe = join(root, "camoufox-bin");
  await writeFile(exe, "bin");
  expect(await findExecutable(root, "linux")).toBe(exe);
  await writeFile(join(root, "camoufox"), "sh");
  // Either root-level name is a valid hit; it must not descend or miss them.
  const found = await findExecutable(root, "linux");
  expect([join(root, "camoufox"), exe]).toContain(found);
});

test("impit repair failures explain the cause and the next action", () => {
  expect(impitFailureMessage({ code: "impit_package_missing" })).toContain("Reinstall or update");
  expect(impitFailureMessage({ code: "impit_registry_unreachable", message: "offline" })).toContain("press Prepare again");
  expect(impitFailureMessage({ code: "impit_integrity_mismatch" })).toContain("failed its integrity check");
  expect(impitFailureMessage({ code: "impit_platform_unsupported" })).toContain(process.platform);
  expect(impitFailureMessage({ code: "impit_download_failed", message: "connection reset" })).toContain("connection reset");
});

test("prepare refuses an unsupported platform before the disk check", async () => {
  const root = await tempRoot();
  const manager = createEnvironmentManager({
    root,
    env: {},
    platform: "win32",
    arch: "arm64",
    // Zero free bytes would trip insufficient_disk if the platform check did
    // not run first; the installer must never be reached either way.
    freeBytes: 0,
    installer: async () => {
      throw new Error("the installer must not run on an unsupported platform");
    },
  });

  const error = await captureRejection(() => manager.prepare());
  expect(error).toBeInstanceOf(EnvironmentError);
  expect(error.code).toBe("unsupported_platform");
  expect(error.status).toBe(422);
  expect(manager.job()).toBeNull();

  const status = await manager.status();
  expect(status.state).toBe("missing");
  expect(status.downloadBytes).toBe(MODEL_DOWNLOAD_BYTES);
  expect(status.extractedBytes).toBe(MODEL_EXTRACTED_BYTES);
  expect(status.requiredDiskBytes).toBe(requiredDiskBytes("win32", "arm64"));
});

test("defaultInstaller preserves structured ImpitNativeError codes and sanitizes details", async () => {
  const root = await tempRoot();
  const cases = [
    "impit_missing",
    "impit_package_missing",
    "impit_registry_unreachable",
    "impit_download_failed",
    "impit_install_failed",
    "impit_integrity_mismatch",
    "impit_checksum_mismatch",
    "impit_platform_unsupported",
  ];

  for (const code of cases) {
    const err = await captureRejection(() =>
      defaultInstaller({
        dir: root,
        env: {},
        platform: "win32",
        arch: "x64",
        loadCamoufox: async () => {
          throw new ImpitNativeError(
            code,
            `GET https://alice:top-secret-pw@registry.example/pkg failed in C:\\Users\\Alice\\plugin\\node_modules`,
          );
        },
      }),
    );
    expect(err).toBeInstanceOf(EnvironmentError);
    expect(err.code).toBe(code);
    expect(err.code).not.toBe("installer_unavailable");
    expect(err.status).toBe(503);
    expect(err.message).not.toContain("top-secret-pw");
    expect(err.message).not.toContain("alice:top-secret-pw");
    expect(err.message).not.toContain("C:\\Users\\Alice");
  }

  expect(
    scrubSensitiveImpitText(
      "failed http://u:p@10.0.0.1:8080/x at '/home/alice/secret/file' and C:\\Secret\\file.node",
    ),
  ).toBe("failed http://10.0.0.1:8080/x at [path] and [path]");
});

test("prepare() preserves ImpitNativeError code and actionable message in job().error", async () => {
  const root = await tempRoot();
  const manager1 = createEnvironmentManager({
    root,
    env: {},
    platform: "win32",
    arch: "x64",
    freeBytes: 10 * 1024 * 1024 * 1024,
    installer: async (opts) =>
      defaultInstaller({
        ...opts,
        loadCamoufox: async () => {
          throw new ImpitNativeError(
            "impit_registry_unreachable",
            "timeout reaching https://u:pw-env@registry.npmjs.org/impit-win32-x64-msvc",
          );
        },
      }),
    modelInstaller: async () => ({ installed: true }),
  });

  await manager1.prepare();
  await manager1.whenSettled();
  const job1 = manager1.job();
  expect(job1.state).toBe("error");
  expect(job1.error.code).toBe("impit_registry_unreachable");
  expect(job1.error.message).toContain("CLEAN_LOGIN_IMPIT_REGISTRY");
  expect(job1.error.message).not.toContain("pw-env");

  const manager2 = createEnvironmentManager({
    root: await tempRoot(),
    env: {},
    platform: "win32",
    arch: "x64",
    freeBytes: 10 * 1024 * 1024 * 1024,
    installer: async () => {
      throw new ImpitNativeError(
        "impit_install_failed",
        "EACCES: permission denied, mkdir '/private/users/bob/node_modules/.cl-heal'",
      );
    },
    modelInstaller: async () => ({ installed: true }),
  });

  await manager2.prepare();
  await manager2.whenSettled();
  const job2 = manager2.job();
  expect(job2.state).toBe("error");
  expect(job2.error.code).toBe("impit_install_failed");
  expect(job2.error.message).toContain("EACCES");
  expect(job2.error.message).not.toContain("/private/users/bob");
});

test("geoipMmdbPath targets the sandboxed camoufox geoip/mmdb path per platform", async () => {
  const root = await tempRoot();
  expect(geoipMmdbPath(root, "win32")).toBe(
    join(root, "camoufox", "camoufox", "Cache", "geoip", "mmdb", GEOIP_MMDB_NAME),
  );
  expect(geoipMmdbPath(root, "linux")).toBe(
    join(root, "camoufox", "geoip", "mmdb", GEOIP_MMDB_NAME),
  );
  expect(geoipMmdbPath(root, "darwin")).toBe(
    join(root, "camoufox", "geoip", "mmdb", GEOIP_MMDB_NAME),
  );
});

test("defaultGeoipInstaller pre-provisions and verifies zipped MMDB with optional proxy", async () => {
  const root = await tempRoot();
  const { default: AdmZip } = await import("adm-zip");
  const zip = new AdmZip();
  const fakeMmdb = Buffer.from("fake-mmdb-binary-payload-v1");
  zip.addFile("nested/GeoLite2-City.mmdb", fakeMmdb);
  const zipBuffer = zip.toBuffer();

  const fetchCalls = [];
  const result = await defaultGeoipInstaller({
    dir: root,
    platform: "linux",
    env: {
      [GEOIP_URL_ENV]: "https://mirror.example.test/geoip.zip",
      [GEOIP_PROXY_ENV]: "http://127.0.0.1:8080",
    },
    fetchImpl: async (url, init) => {
      fetchCalls.push({ url, init });
      return new Response(zipBuffer, { status: 200 });
    },
    verify: async (mmdbPath) => {
      let content;
      try {
        content = await readFile(mmdbPath);
      } catch {
        return { verified: false, bytes: 0, error: "geoip_missing" };
      }
      return content.equals(fakeMmdb)
        ? { verified: true, bytes: content.length, mtimeMs: Date.now(), buildAgeDays: 1 }
        : { verified: false, bytes: content.length, error: "mismatch" };
    },
  });

  const expectedPath = geoipMmdbPath(root, "linux");
  expect(fetchCalls).toHaveLength(1);
  expect(fetchCalls[0].url).toBe("https://mirror.example.test/geoip.zip");
  expect(fetchCalls[0].init.proxy).toBe("http://127.0.0.1:8080");
  expect(result).toEqual({
    geoipInstalled: true,
    geoipVerified: true,
    geoipPath: expectedPath,
    geoipBytes: fakeMmdb.length,
    geoipStatus: "ready",
    geoipError: null,
    downloaded: true,
  });
  expect(await readFile(expectedPath)).toEqual(fakeMmdb);

  // Repeat call sees fresh verified MMDB on disk and skips downloading again.
  const cached = await defaultGeoipInstaller({
    dir: root,
    platform: "linux",
    fetchImpl: async () => {
      throw new Error("should not re-download fresh MMDB");
    },
    verify: async (mmdbPath) => {
      const content = await readFile(mmdbPath);
      return { verified: true, bytes: content.length, mtimeMs: Date.now(), buildAgeDays: 1 };
    },
  });
  expect(cached.downloaded).toBe(false);
  expect(cached.geoipVerified).toBe(true);
});

test("prepare() reports verified GeoIP status on success and stays non-fatal if GeoIP download fails", async () => {
  const rootOk = await tempRoot();
  const exeOk = join(rootOk, "camoufox.exe");
  await writeFile(exeOk, "exe");
  const modelDirOk = join(rootOk, MODEL_DIR_NAME);
  await mkdir(modelDirOk, { recursive: true });
  await writeFile(join(modelDirOk, "values.dat.zst"), "model");
  const mmdbOk = geoipMmdbPath(rootOk, "win32");

  const okManager = createEnvironmentManager({
    root: rootOk,
    env: {},
    platform: "win32",
    arch: "x64",
    freeBytes: requiredDiskBytes("win32", "x64") + 1,
    installer: async () => ({
      version: BROWSER_VERSION,
      executablePath: exeOk,
      bytes: 100,
      checksumVerified: true,
    }),
    modelInstaller: async () => ({
      modelDir: modelDirOk,
      modelBytes: 5,
      modelVerified: true,
    }),
    geoipInstaller: async ({ onProgress }) => {
      onProgress?.({ phase: "geoip", receivedBytes: 12, totalBytes: 12 });
      await mkdir(join(mmdbOk, ".."), { recursive: true });
      await writeFile(mmdbOk, "valid-mmdb");
      return {
        geoipInstalled: true,
        geoipVerified: true,
        geoipPath: mmdbOk,
        geoipBytes: 10,
        geoipStatus: "ready",
        geoipError: null,
        downloaded: true,
      };
    },
  });
  await okManager.prepare();
  await okManager.whenSettled();
  const okStatus = await okManager.status();
  expect(okStatus.ready).toBe(true);
  expect(okStatus.geoipInstalled).toBe(true);
  expect(okStatus.geoipVerified).toBe(true);
  expect(okStatus.geoipPath).toBe(mmdbOk);
  expect(okStatus.geoipStatus).toBe("ready");
  expect(okStatus.geoipError).toBeNull();
  expect(okManager.job().geoip).toEqual({
    status: "ready",
    installed: true,
    verified: true,
    error: null,
  });

  // Offline / failing GeoIP pre-provision must NOT fail prepare(): browser+model stay ready.
  const rootOffline = await tempRoot();
  const exeOff = join(rootOffline, "camoufox.exe");
  await writeFile(exeOff, "exe");
  const modelDirOff = join(rootOffline, MODEL_DIR_NAME);
  await mkdir(modelDirOff, { recursive: true });
  await writeFile(join(modelDirOff, "values.dat.zst"), "model");

  const offlineManager = createEnvironmentManager({
    root: rootOffline,
    env: {},
    platform: "win32",
    arch: "x64",
    freeBytes: requiredDiskBytes("win32", "x64") + 1,
    installer: async () => ({
      version: BROWSER_VERSION,
      executablePath: exeOff,
      bytes: 100,
      checksumVerified: true,
    }),
    modelInstaller: async () => ({
      modelDir: modelDirOff,
      modelBytes: 5,
      modelVerified: true,
    }),
    geoipInstaller: async () => {
      throw new Error("network down via https://u:secret@proxy.example:8080");
    },
  });
  await offlineManager.prepare();
  await offlineManager.whenSettled();
  expect(offlineManager.job().state).toBe("ready");
  const offStatus = await offlineManager.status();
  expect(offStatus.ready).toBe(true);
  expect(offStatus.geoipInstalled).toBe(false);
  expect(offStatus.geoipVerified).toBe(false);
  expect(offStatus.geoipStatus).toBe("unavailable");
  expect(offStatus.geoipError).not.toContain("secret");
});

// --- existing-install upgrade (PR #154) ------------------------------------
//
// camoufox's multiversion layout keeps builds side by side, so the shallow-
// first executable scan finds the 158 folder before the 159 one. The old
// defaultInstaller reused that hit whatever its recorded digest said, so an
// upgrade silently kept the old binary while install.json was rewritten to
// claim BROWSER_VERSION. These tests run the REAL defaultInstaller with only
// the camoufox module faked: the fetcher performs an actual filesystem install
// with real version.json metadata, and no network is touched.

// Mirrors camoufox's own fetcher contract: install() unpacks into
// browsers/<repo>/<version>-<build>-<sha8> and writes version.json from the
// selected version's metadata.
function fakeCamoufoxModule(root) {
  const installDir = join(root, "camoufox", "camoufox", "Cache");
  const calls = { installs: 0, replace: [] };
  class RepoConfig {}
  class CamoufoxFetcher {
    constructor(repoConfig, selectedVersion) {
      this.repoConfig = repoConfig;
      this.selectedVersion = selectedVersion;
    }
    async install(replace) {
      calls.installs += 1;
      calls.replace.push(replace);
      const version = this.selectedVersion;
      const fullString = version.version.fullString;
      const folder = join(
        installDir,
        "browsers",
        "clean-login",
        `${fullString}-${version.sha8}`,
      );
      await mkdir(folder, { recursive: true });
      await writeFile(join(folder, "camoufox.exe"), `runtime-${fullString}`);
      await writeFile(join(folder, "version.json"), JSON.stringify(version.toMetadata()));
      return true;
    }
  }
  return { camoufox: { INSTALL_DIR: installDir, CamoufoxFetcher, RepoConfig }, installDir, calls };
}

// The previous pinned build, exactly as the 158-era installer left it: a
// versioned folder with its own executable and version.json sha256.
async function seedOldRuntime(root, { sha256 = "aa".repeat(32) } = {}) {
  const folder = join(
    root,
    "camoufox",
    "camoufox",
    "Cache",
    "browsers",
    "clean-login",
    "158.0-beta.22-aaaaaaaa",
  );
  await mkdir(folder, { recursive: true });
  const executablePath = join(folder, "camoufox.exe");
  await writeFile(executablePath, "runtime-158.0-beta.22");
  await writeFile(join(folder, "version.json"), JSON.stringify({ sha256 }));
  return executablePath;
}

test("defaultInstaller upgrades a stale 158 install to the pinned 159 executable", async () => {
  const root = await tempRoot();
  const oldExe = await seedOldRuntime(root);
  // Precondition: the shallow-first scan still finds the OLD build first, so
  // this test really exercises the upgrade hazard instead of a lucky layout.
  expect(await findExecutable(root, "win32")).toBe(oldExe);

  const fake = fakeCamoufoxModule(root);
  const loadCamoufox = async () => fake.camoufox;
  const options = { dir: root, env: {}, platform: "win32", arch: "x64", loadCamoufox };

  const result = await defaultInstaller(options);
  expect(fake.calls.installs).toBe(1);
  expect(result.version).toBe(BROWSER_VERSION);
  expect(result.executablePath).not.toBe(oldExe);
  // The returned executable is the CURRENT pinned runtime, not a relabelled
  // old binary: it carries the new bytes and records the pinned digest.
  expect(await readFile(result.executablePath, "utf8")).toBe(`runtime-${BROWSER_VERSION}`);
  expect(result.checksumVerified).toBe(true);
  const recorded = JSON.parse(
    await readFile(join(result.executablePath, "..", "version.json"), "utf8"),
  );
  expect(recorded.sha256).toBe(platformAsset("win32", "x64").sha256);

  // Reuse is preserved for the now-matching verified install: no re-install
  // even though the stale 158 executable is still the shallow-first hit.
  const reused = await defaultInstaller(options);
  expect(fake.calls.installs).toBe(1);
  expect(reused.executablePath).toBe(result.executablePath);
  expect(reused.checksumVerified).toBe(true);
  // The stale build is left on disk untouched; only the record moves on.
  expect(await readFile(oldExe, "utf8")).toBe("runtime-158.0-beta.22");
});

test("status() never reads a stale pinned install as ready, and prepare() upgrades it", async () => {
  const root = await tempRoot();
  const oldExe = await seedOldRuntime(root);
  const modelDir = join(root, MODEL_DIR_NAME);
  await mkdir(modelDir, { recursive: true });
  await writeFile(join(modelDir, "model.bin"), "model");
  // A record exactly as the 158-era manager wrote it: version 158, verified
  // against the old pin, model present. Before the fix this read as ready.
  await writeFile(
    join(root, "install.json"),
    `${JSON.stringify({
      version: "158.0-beta.22",
      executablePath: oldExe,
      bytes: 4,
      installedAt: "2026-01-01T00:00:00.000Z",
      checksumVerified: true,
      modelDir,
      modelBytes: 5,
      modelVerified: true,
    })}\n`,
  );

  const fake = fakeCamoufoxModule(root);
  const env = {};
  const manager = createEnvironmentManager({
    root,
    env,
    platform: "win32",
    arch: "x64",
    freeBytes: requiredDiskBytes("win32", "x64") + 1,
    installer: (opts) =>
      defaultInstaller({ ...opts, loadCamoufox: async () => fake.camoufox }),
    modelInstaller: fakeModelInstaller,
  });

  const stale = await manager.status();
  expect(stale.state).toBe("missing");
  expect(stale.ready).toBe(false);
  expect(stale.installed).toBe(false);
  expect(stale.checksumVerified).toBe(false);
  // The stale executable is no longer advertised as the environment's own.
  expect(stale.executablePath).toBeNull();
  expect(stale.version).toBeNull();

  await manager.prepare();
  await manager.whenSettled();
  expect(manager.job().state).toBe("ready");
  expect(fake.calls.installs).toBe(1);

  const upgraded = await manager.status();
  expect(upgraded.state).toBe("ready");
  expect(upgraded.ready).toBe(true);
  expect(upgraded.version).toBe(BROWSER_VERSION);
  expect(upgraded.executablePath).not.toBe(oldExe);
  expect(upgraded.checksumVerified).toBe(true);
  expect(upgraded.checksumStatus).toBe("verified");
  expect(env[EXECUTABLE_ENV]).toBe(upgraded.executablePath);

  const record = JSON.parse(await readFile(join(root, "install.json"), "utf8"));
  expect(record.version).toBe(BROWSER_VERSION);
  expect(record.executablePath).toBe(upgraded.executablePath);
  expect(await readFile(record.executablePath, "utf8")).toBe(`runtime-${BROWSER_VERSION}`);

  // A later prepare reuses the matching 159 install instead of reinstalling.
  await manager.prepare();
  await manager.whenSettled();
  expect(fake.calls.installs).toBe(1);
  expect((await manager.status()).ready).toBe(true);
});

test("a matching pinned install stays ready and reusable without reinstalling", async () => {
  const root = await tempRoot();
  const fake = fakeCamoufoxModule(root);
  const options = {
    dir: root,
    env: {},
    platform: "win32",
    arch: "x64",
    loadCamoufox: async () => fake.camoufox,
  };
  const installed = await defaultInstaller(options);
  expect(fake.calls.installs).toBe(1);

  const manager = createEnvironmentManager({
    root,
    env: {},
    platform: "win32",
    arch: "x64",
    installer: (opts) =>
      defaultInstaller({ ...opts, loadCamoufox: async () => fake.camoufox }),
    modelInstaller: fakeModelInstaller,
  });
  await manager.prepare();
  await manager.whenSettled();
  expect(manager.job().state).toBe("ready");
  expect(fake.calls.installs).toBe(1);
  const status = await manager.status();
  expect(status.ready).toBe(true);
  expect(status.installed).toBe(true);
  expect(status.executablePath).toBe(installed.executablePath);
  expect(status.checksumVerified).toBe(true);
});

test("override installs keep their reuse semantics even with a different recorded digest", async () => {
  const root = await tempRoot();
  const oldExe = await seedOldRuntime(root);
  const fake = fakeCamoufoxModule(root);
  // No override digest: the operator's URL is the pin, so whatever is already
  // installed stays reusable and unverified, exactly as before the upgrade
  // guard existed.
  const result = await defaultInstaller({
    dir: root,
    env: { [BROWSER_URL_ENV]: "https://example.test/browser.zip" },
    platform: "win32",
    arch: "x64",
    loadCamoufox: async () => fake.camoufox,
  });
  expect(fake.calls.installs).toBe(0);
  expect(result.executablePath).toBe(oldExe);
  expect(result.checksumVerified).toBe(false);

  const manager = createEnvironmentManager({
    root,
    env: { [BROWSER_URL_ENV]: "https://example.test/browser.zip" },
    platform: "win32",
    arch: "x64",
    installer: (opts) =>
      defaultInstaller({ ...opts, loadCamoufox: async () => fake.camoufox }),
    modelInstaller: fakeModelInstaller,
  });
  await manager.prepare();
  await manager.whenSettled();
  expect(manager.job().state).toBe("ready");
  expect(fake.calls.installs).toBe(0);
  const status = await manager.status();
  expect(status.ready).toBe(true);
  expect(status.installed).toBe(true);
  expect(status.executablePath).toBe(oldExe);
  expect(status.checksumVerified).toBe(false);
});
