// End-to-end tests for dynamic port discovery (`service.json`), safe shutdown
// removal without clobbering a newer instance, non-fatal write errors, and
// `index.mjs` in-process hot-reload instance cleanup.
import { expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { createServer, request } from "node:http";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SERVICE_FILE_NAME, startServer } from "../lib/server.mjs";
import { resolveBase, runCli } from "../lib/agent-cli.mjs";

const root = join(import.meta.dir, "..");
const pkgVersion = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
const INSTANCE_KEY = Symbol.for("clean-login.instance");

const silentScanner = {
  get: () => ({
    available: false,
    providers: [],
    scanned: false,
    stale: false,
    scanning: false,
    error: null,
  }),
  warm() {},
};

function isolatedEnv(tmp) {
  const dataDir = join(tmp, "data");
  const env = {
    ...process.env,
    NOVADESK_CONFIG_DIR: join(tmp, "novadesk-config"),
    NOVADESK_CLEAN_LOGIN_DATA: dataDir,
    NOVADESK_CACHE_DIR: join(tmp, "novadesk-cache"),
  };
  delete env.CLEAN_LOGIN_URL;
  delete env.CLEAN_LOGIN_PORT;
  return { dataDir, env };
}

function spawnCli(args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [join(root, "bin", "clean-login.mjs"), ...args], {
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    const timer = setTimeout(() => child.kill(), 15_000);
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (status) => {
      clearTimeout(timer);
      resolve({ status, stdout, stderr });
    });
  });
}

function reserveFreePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.on("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

function holdPort() {
  return new Promise((resolve, reject) => {
    const server = createServer((_, res) => res.end("held"));
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port }));
  });
}

function releasePort(server) {
  return new Promise((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections?.();
  });
}

function statusOf(port, path = "/") {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, method: "GET", path }, (res) => {
      res.resume();
      res.on("end", () => resolve(res.statusCode));
    });
    req.on("error", reject);
    req.end();
  });
}

test("startServer writes secret-free service.json, CLI auto-discovers dynamic port, and close removes it", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "clean-login-discovery-"));
  const { dataDir, env } = isolatedEnv(tmp);
  const serviceFile = join(dataDir, SERVICE_FILE_NAME);
  let service;
  try {
    service = await startServer({
      port: 0,
      dataDir,
      env,
      pluginScanner: silentScanner,
    });
    await service.prune();

    expect(existsSync(serviceFile)).toBe(true);
    const raw = readFileSync(serviceFile, "utf8");
    const record = JSON.parse(raw);

    expect(Object.keys(record).sort()).toEqual(["host", "pid", "port", "startedAt", "version"]);
    expect(record.port).toBe(service.port);
    expect(record.host).toBe("127.0.0.1");
    expect(record.pid).toBe(process.pid);
    expect(record.version).toBe(pkgVersion);
    expect(Number.isFinite(Date.parse(record.startedAt))).toBe(true);

    // Security invariant: service.json must NEVER carry the page token.
    const pageHtml = await (await fetch(`http://127.0.0.1:${service.port}/`)).text();
    const token = /name="clean-login-token" content="([0-9a-f]{64})"/.exec(pageHtml)?.[1];
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(record.token).toBeUndefined();
    expect(raw).not.toContain(token);

    if (process.platform !== "win32") {
      expect(statSync(serviceFile).mode & 0o777).toBe(0o600);
    }

    // resolveBase and in-process runCli discover the dynamic port without --port.
    expect(resolveBase({}, env)).toBe(`http://127.0.0.1:${service.port}`);
    const out = [];
    const err = [];
    const code = await runCli(["status", "--raw"], {
      env,
      write: (chunk) => out.push(chunk),
      writeError: (chunk) => err.push(chunk),
    });
    expect(code).toBe(0);
    expect(err).toEqual([]);
    const statusBody = JSON.parse(out.join("").trim());
    expect(statusBody.ok).toBe(true);
    expect(statusBody.version).toBe(pkgVersion);

    // Shipped binary also discovers the dynamic port without --port.
    const bin = await spawnCli(["status", "--raw"], env);
    expect(bin.status).toBe(0);
    expect(bin.stderr).toBe("");
    expect(JSON.parse(bin.stdout.trim()).ok).toBe(true);

    // Closing removes service.json because it still belongs to this pid+port.
    await service.close();
    service = null;
    expect(existsSync(serviceFile)).toBe(false);
  } finally {
    await service?.close();
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("close() does not remove service.json overwritten by a newer pid, different port, or corrupt bytes", async () => {
  const cases = [
    {
      label: "newer pid on same port",
      mutate: (svc) =>
        JSON.stringify({
          port: svc.port,
          host: "127.0.0.1",
          pid: process.pid + 99999,
          version: pkgVersion,
          startedAt: new Date().toISOString(),
        }),
      verify: (raw, svc) => {
        const parsed = JSON.parse(raw);
        expect(parsed.pid).toBe(process.pid + 99999);
        expect(parsed.port).toBe(svc.port);
      },
    },
    {
      label: "same pid on newer port",
      mutate: (svc) =>
        JSON.stringify({
          port: svc.port === 65535 ? 65534 : svc.port + 1,
          host: "127.0.0.1",
          pid: process.pid,
          version: pkgVersion,
          startedAt: new Date().toISOString(),
        }),
      verify: (raw, svc) => {
        const parsed = JSON.parse(raw);
        expect(parsed.pid).toBe(process.pid);
        expect(parsed.port).toBe(svc.port === 65535 ? 65534 : svc.port + 1);
      },
    },
    {
      label: "corrupt contents",
      mutate: () => "{not-json",
      verify: (raw) => {
        expect(raw).toBe("{not-json");
      },
    },
  ];

  for (const entry of cases) {
    const tmp = mkdtempSync(join(tmpdir(), "clean-login-discovery-guard-"));
    const { dataDir, env } = isolatedEnv(tmp);
    const serviceFile = join(dataDir, SERVICE_FILE_NAME);
    let service;
    try {
      service = await startServer({
        port: 0,
        dataDir,
        env,
        pluginScanner: silentScanner,
      });
      await service.prune();
      writeFileSync(serviceFile, entry.mutate(service), "utf8");
      await service.close();
      expect(existsSync(serviceFile)).toBe(true);
      entry.verify(readFileSync(serviceFile, "utf8"), service);
      service = null;
    } finally {
      await service?.close();
      rmSync(tmp, { recursive: true, force: true });
    }
  }
});

test("service.json write failure is non-fatal and logs a warning without aborting startup", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "clean-login-discovery-warn-"));
  const blockerFile = join(tmp, "not-a-directory");
  writeFileSync(blockerFile, "file", "utf8");
  const unwritableDataDir = join(blockerFile, "nested");
  const env = {
    ...process.env,
    NOVADESK_CONFIG_DIR: join(tmp, "novadesk-config"),
    NOVADESK_CLEAN_LOGIN_DATA: unwritableDataDir,
    NOVADESK_CACHE_DIR: join(tmp, "novadesk-cache"),
  };
  const warnings = [];
  const origWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(" "));
  let service;
  try {
    service = await startServer({
      port: 0,
      dataDir: unwritableDataDir,
      env,
      pluginScanner: silentScanner,
    });
    expect(service.port).toBeGreaterThan(0);
    expect(warnings.some((line) => line.includes(SERVICE_FILE_NAME))).toBe(true);
    const res = await fetch(`http://127.0.0.1:${service.port}/`);
    expect(res.status).toBe(200);
  } finally {
    console.warn = origWarn;
    await service?.close();
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("index.mjs tracks active instance on globalThis and cleanly replaces prior instance on hot reload", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "clean-login-index-reload-"));
  const { dataDir, env } = isolatedEnv(tmp);
  const serviceFile = join(dataDir, SERVICE_FILE_NAME);
  const prevEnv = {
    NOVADESK_CONFIG_DIR: process.env.NOVADESK_CONFIG_DIR,
    NOVADESK_CLEAN_LOGIN_DATA: process.env.NOVADESK_CLEAN_LOGIN_DATA,
    NOVADESK_CACHE_DIR: process.env.NOVADESK_CACHE_DIR,
  };
  const prevGlobal = globalThis[INSTANCE_KEY];

  process.env.NOVADESK_CONFIG_DIR = env.NOVADESK_CONFIG_DIR;
  process.env.NOVADESK_CLEAN_LOGIN_DATA = env.NOVADESK_CLEAN_LOGIN_DATA;
  process.env.NOVADESK_CACHE_DIR = env.NOVADESK_CACHE_DIR;
  delete globalThis[INSTANCE_KEY];

  const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  let mod1;
  let mod2;
  let mod3;
  let held;
  try {
    const portA = await reserveFreePort();
    const portB = await reserveFreePort();

    // Load 1: binds portA and registers on globalThis[Symbol.for("clean-login.instance")].
    mod1 = await import(`../index.mjs?reload1=${stamp}`);
    expect(mod1.default.id).toBe("novadesk-clean-login");
    expect(await mod1.default.server({}, { port: portA })).toEqual({});
    expect(globalThis[INSTANCE_KEY]).toBeDefined();
    const s1 = await mod1.__testing.starting;
    expect(s1).not.toBeNull();
    expect(s1.port).toBe(portA);
    expect(globalThis[INSTANCE_KEY].service).toBe(s1);
    expect(await statusOf(portA, "/")).toBe(200);
    expect(JSON.parse(readFileSync(serviceFile, "utf8")).port).toBe(portA);

    // Load 2 (hot reload on SAME port): closes s1 cleanly before binding portA,
    // so there is no EADDRINUSE deadlock and service.json points to s2.
    mod2 = await import(`../index.mjs?reload2=${stamp}`);
    expect(await mod2.default.server({}, { port: portA })).toEqual({});
    const s2 = await mod2.__testing.starting;
    expect(s2).not.toBeNull();
    expect(s2).not.toBe(s1);
    expect(s2.port).toBe(portA);
    expect(globalThis[INSTANCE_KEY].service).toBe(s2);
    expect(await statusOf(portA, "/")).toBe(200);
    expect(JSON.parse(readFileSync(serviceFile, "utf8")).port).toBe(portA);

    // Load 3 (hot reload onto a DIFFERENT port): closes s2 so portA stops
    // listening, binds portB, and updates service.json to portB.
    mod3 = await import(`../index.mjs?reload3=${stamp}`);
    expect(await mod3.default.server({}, { port: portB })).toEqual({});
    const s3 = await mod3.__testing.starting;
    expect(s3).not.toBeNull();
    expect(s3.port).toBe(portB);
    expect(globalThis[INSTANCE_KEY].service).toBe(s3);
    expect(await statusOf(portB, "/")).toBe(200);
    await expect(statusOf(portA, "/")).rejects.toThrow();
    expect(JSON.parse(readFileSync(serviceFile, "utf8")).port).toBe(portB);

    await s3.close();
    mod3.__testing.reset();

    // Load 4 -> Load 5 while Load 4 is still retrying an occupied port:
    // Load 5 aborts Load 4's retry cleanly and binds a free port immediately.
    held = await holdPort();
    const portC = await reserveFreePort();
    const mod4 = await import(`../index.mjs?reload4=${stamp}`);
    const mod5 = await import(`../index.mjs?reload5=${stamp}`);
    expect(await mod4.default.server({}, { port: held.port })).toEqual({});
    const pending4 = mod4.__testing.starting;
    expect(await mod5.default.server({}, { port: portC })).toEqual({});
    const [res4, res5] = await Promise.all([pending4, mod5.__testing.starting]);
    expect(res4).toBeNull();
    expect(res5).not.toBeNull();
    expect(res5.port).toBe(portC);
    expect(await statusOf(portC, "/")).toBe(200);
    await res5.close();
    mod5.__testing.reset();
  } finally {
    if (held) await releasePort(held.server).catch(() => {});
    await globalThis[INSTANCE_KEY]?.close?.().catch(() => {});
    mod1?.__testing.reset();
    mod2?.__testing.reset();
    mod3?.__testing.reset();
    if (prevGlobal === undefined) delete globalThis[INSTANCE_KEY];
    else globalThis[INSTANCE_KEY] = prevGlobal;
    for (const [key, value] of Object.entries(prevEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(tmp, { recursive: true, force: true });
  }
});
