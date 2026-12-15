import { afterAll, beforeAll, expect, test } from "bun:test";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const tmp = mkdtempSync(join(tmpdir(), "clean-login-proxies-"));
const dataDir = join(tmp, "data");
// Keep both the plugin data directory and novadesk's config directory inside the
// temp root, so the startup orphan sweep never reads or writes the real
// ~/.config/novadesk.
const serverEnv = {
  ...process.env,
  NOVADESK_CONFIG_DIR: join(tmp, "novadesk-config"),
  NOVADESK_CLEAN_LOGIN_DATA: dataDir,
};
let service;
let port;
let token;
let okProxy;
let authProxy;
let delayProxy;

function listen(server) {
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve(server.address().port));
  });
}

async function startProxy(handler) {
  const server = createServer(handler);
  const proxyPort = await listen(server);
  return {
    port: proxyPort,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      }),
  };
}

function raw(method, path, headers = {}, body) {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: "127.0.0.1",
        port,
        method,
        path,
        headers: { host: `127.0.0.1:${port}`, ...headers },
      },
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => (text += chunk));
        res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: text }));
      },
    );
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

function auth(extra = {}) {
  return { "x-clean-login-token": token, ...extra };
}

function jsonHeaders() {
  return auth({ "content-type": "application/json" });
}

async function refreshToken() {
  const page = await raw("GET", "/");
  token = /name="clean-login-token" content="([0-9a-f]+)"/.exec(page.body)?.[1];
  expect(token).toMatch(/^[0-9a-f]{64}$/);
}

async function createProxy(overrides = {}) {
  const response = await raw(
    "POST",
    "/api/proxies",
    jsonHeaders(),
    JSON.stringify({
      name: `Proxy ${Math.random().toString(16).slice(2)}`,
      type: "http",
      host: "127.0.0.1",
      port: okProxy.port,
      username: "alice",
      password: "s3cret",
      ...overrides,
    }),
  );
  expect(response.status).toBe(201);
  return JSON.parse(response.body).proxy;
}

beforeAll(async () => {
  okProxy = await startProxy((req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ip: "203.0.113.10", region: "Testland" }));
  });
  authProxy = await startProxy((_req, res) => {
    res.writeHead(407);
    res.end();
  });
  delayProxy = await startProxy((_req, res) => {
    setTimeout(() => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ip: "203.0.113.11", region: "Slowland" }));
    }, 300);
  });
  const { startServer } = await import("../lib/server.mjs");
  service = await startServer({
    port: 0,
    dataDir,
    env: serverEnv,
    proxyEndpoint: "http://127.0.0.1:1/ip",
  });
  port = service.port;
  await refreshToken();
});

afterAll(async () => {
  await service?.close();
  await okProxy?.close();
  await authProxy?.close();
  await delayProxy?.close();
  rmSync(tmp, { recursive: true, force: true });
});

test("starts with an empty persisted collection", async () => {
  const response = await raw("GET", "/api/proxies", auth());
  expect(response.status).toBe(200);
  expect(JSON.parse(response.body).proxies).toEqual([]);
  expect(existsSync(join(dataDir, "proxies.json"))).toBe(false);
});

test("creates, lists and redacts the password", async () => {
  const response = await raw(
    "POST",
    "/api/proxies",
    jsonHeaders(),
    JSON.stringify({
      name: "  Singapore  ",
      type: "HTTP",
      host: " 127.0.0.1 ",
      port: "8080",
      username: "alice",
      password: "s3cret",
      id: "client-supplied-id",
      status: "ok",
    }),
  );
  expect(response.status).toBe(201);
  const proxy = JSON.parse(response.body).proxy;
  expect(proxy.id).not.toBe("client-supplied-id");
  expect(proxy.id).toMatch(/^[0-9a-f-]{36}$/);
  expect(proxy.name).toBe("Singapore");
  expect(proxy.type).toBe("http");
  expect(proxy.host).toBe("127.0.0.1");
  expect(proxy.port).toBe(8080);
  expect(proxy.username).toBe("alice");
  expect(proxy.hasPassword).toBe(true);
  expect(proxy.status).toBe("untested");
  expect(proxy.region).toBe("");
  expect(response.body).not.toContain("s3cret");
  expect(response.body).not.toContain("password");

  const list = await raw("GET", "/api/proxies", auth());
  expect(list.status).toBe(200);
  const found = JSON.parse(list.body).proxies.find((item) => item.id === proxy.id);
  expect(found).toEqual(proxy);

  const stored = JSON.parse(readFileSync(join(dataDir, "proxies.json"), "utf8"));
  expect(stored.proxies.find((item) => item.id === proxy.id).password).toBe("s3cret");
});

test("bootstrap includes persisted proxies without secrets", async () => {
  const created = await createProxy({ name: "Bootstrap proxy" });
  const response = await raw("GET", "/api/bootstrap", auth());
  expect(response.status).toBe(200);
  const body = JSON.parse(response.body);
  expect(Array.isArray(body.providers)).toBe(true);
  expect(body.providers.length).toBeGreaterThan(0);
  const found = body.proxies.find((item) => item.id === created.id);
  expect(found).toBeTruthy();
  expect(found.hasPassword).toBe(true);
  expect(response.body).not.toContain("s3cret");
  expect(response.body).not.toContain("password");
});

test("PATCH keeps an omitted password and redacts an updated one", async () => {
  const created = await createProxy({ name: "Patch proxy", password: "first-secret" });
  const renamed = await raw(
    "PATCH",
    `/api/proxies/${created.id}`,
    jsonHeaders(),
    JSON.stringify({ name: "Patch proxy renamed" }),
  );
  expect(renamed.status).toBe(200);
  expect(JSON.parse(renamed.body).proxy.name).toBe("Patch proxy renamed");
  expect(JSON.parse(renamed.body).proxy.hasPassword).toBe(true);
  let stored = JSON.parse(readFileSync(join(dataDir, "proxies.json"), "utf8"));
  expect(stored.proxies.find((item) => item.id === created.id).password).toBe("first-secret");

  const changed = await raw(
    "PATCH",
    `/api/proxies/${created.id}`,
    jsonHeaders(),
    JSON.stringify({ password: "second-secret" }),
  );
  expect(changed.status).toBe(200);
  expect(changed.body).not.toContain("second-secret");
  expect(changed.body).not.toContain("first-secret");
  stored = JSON.parse(readFileSync(join(dataDir, "proxies.json"), "utf8"));
  expect(stored.proxies.find((item) => item.id === created.id).password).toBe("second-secret");
});

test("changing the connection resets an old test result", async () => {
  const created = await createProxy({ name: "Reset proxy" });
  const tested = await raw("POST", `/api/proxies/${created.id}/test`, auth());
  expect(tested.status).toBe(200);
  expect(JSON.parse(tested.body).proxy.status).toBe("ok");
  const changed = await raw(
    "PATCH",
    `/api/proxies/${created.id}`,
    jsonHeaders(),
    JSON.stringify({ port: okProxy.port + 1 }),
  );
  expect(changed.status).toBe(200);
  const proxy = JSON.parse(changed.body).proxy;
  expect(proxy.status).toBe("untested");
  expect(proxy.region).toBe("");
  expect(proxy.latency).toBe(null);
  expect(proxy.lastCheckedAt).toBe(null);
});

test("a connection change also clears the per-provider latency map", async () => {
  const created = await createProxy({ name: "Provider latency proxy" });
  const applied = await service.store.applyTestResult(
    created.id,
    {
      ok: true,
      latency: 42,
      exitLatency: 50,
      region: "Testland",
      exitIp: "203.0.113.10",
      checkedAt: "2026-01-02T03:04:05.000Z",
      target: { kind: "provider", provider: "workbuddy", host: "api.workbuddy.test" },
    },
    created.updatedAt,
  );
  expect(applied.latencyByProvider.workbuddy.ms).toBe(42);

  const changed = await raw(
    "PATCH",
    `/api/proxies/${created.id}`,
    jsonHeaders(),
    JSON.stringify({ port: okProxy.port + 1 }),
  );
  expect(changed.status).toBe(200);
  const proxy = JSON.parse(changed.body).proxy;
  // The old connection's per-provider numbers must not survive on the new
  // connection: they were measured through a different exit.
  expect(proxy.latencyByProvider).toEqual({});
});

test("proxy names must be unique and must not carry markup", async () => {
  const named = await createProxy({ name: "Taken name" });

  // A second proxy with the same name is refused instead of creating a pair
  // the list cannot tell apart.
  const dup = await raw(
    "POST",
    "/api/proxies",
    jsonHeaders(),
    JSON.stringify({ name: "Taken name", type: "http", host: "127.0.0.1", port: 8080 }),
  );
  expect(dup.status).toBe(409);
  expect(JSON.parse(dup.body).error).toBe("name_taken");

  const other = await createProxy({ name: "Free name" });
  const renamed = await raw(
    "PATCH",
    `/api/proxies/${other.id}`,
    jsonHeaders(),
    JSON.stringify({ name: "Taken name" }),
  );
  expect(renamed.status).toBe(409);
  expect(JSON.parse(renamed.body).error).toBe("name_taken");
  // Renaming to the name it already has is not a clash.
  const same = await raw(
    "PATCH",
    `/api/proxies/${named.id}`,
    jsonHeaders(),
    JSON.stringify({ name: "Taken name" }),
  );
  expect(same.status).toBe(200);

  // Names are stored and rendered as text; markup is refused at the door.
  for (const name of ["<script>alert(1)</script>", "a<b"]) {
    const created = await raw(
      "POST",
      "/api/proxies",
      jsonHeaders(),
      JSON.stringify({ name, type: "http", host: "127.0.0.1", port: 8080 }),
    );
    expect(created.status).toBe(400);
    expect(JSON.parse(created.body).error).toBe("invalid_name");
    const patched = await raw(
      "PATCH",
      `/api/proxies/${other.id}`,
      jsonHeaders(),
      JSON.stringify({ name }),
    );
    expect(patched.status).toBe(400);
    expect(JSON.parse(patched.body).error).toBe("invalid_name");
  }
});

test("a new proxy starts with empty score fields", async () => {
  const created = await createProxy({ name: "Unscored proxy" });
  expect(created.score).toBe(null);
  expect(created.scoreLabel).toBe("");
  expect(created.scoreIp).toBe("");
  expect(created.scoreCheckedAt).toBe(null);
  expect(created.scoreError).toBe("");
  expect(created.scoreErrorCode).toBe("");
});

test("a stored score is returned by the list and by bootstrap", async () => {
  const created = await createProxy({ name: "Scored proxy" });
  const applied = await service.store.applyScoreResult(
    created.id,
    { ok: true, score: 92, label: "优异", ip: "203.0.113.20", checkedAt: "2026-01-02T03:04:05.000Z" },
    created.updatedAt,
  );
  expect(applied.score).toBe(92);
  expect(applied.scoreLabel).toBe("优异");
  expect(applied.scoreIp).toBe("203.0.113.20");

  const list = await raw("GET", "/api/proxies", auth());
  const found = JSON.parse(list.body).proxies.find((item) => item.id === created.id);
  expect(found.score).toBe(92);
  expect(found.scoreLabel).toBe("优异");
  expect(found.scoreIp).toBe("203.0.113.20");
  expect(found.scoreCheckedAt).toBe("2026-01-02T03:04:05.000Z");
  expect(found.scoreError).toBe("");
  expect(found.scoreErrorCode).toBe("");

  const bootstrap = await raw("GET", "/api/bootstrap", auth());
  const inBootstrap = JSON.parse(bootstrap.body).proxies.find((item) => item.id === created.id);
  expect(inBootstrap.score).toBe(92);
  expect(inBootstrap.scoreLabel).toBe("优异");
});

test("changing the connection clears the stored score", async () => {
  const created = await createProxy({ name: "Rescored proxy" });
  await service.store.applyScoreResult(
    created.id,
    { ok: true, score: 92, label: "优异", ip: "203.0.113.20", checkedAt: "2026-01-02T03:04:05.000Z" },
    created.updatedAt,
  );
  const changed = await raw(
    "PATCH",
    `/api/proxies/${created.id}`,
    jsonHeaders(),
    JSON.stringify({ port: okProxy.port + 1 }),
  );
  expect(changed.status).toBe(200);
  const proxy = JSON.parse(changed.body).proxy;
  expect(proxy.score).toBe(null);
  expect(proxy.scoreLabel).toBe("");
  expect(proxy.scoreIp).toBe("");
  expect(proxy.scoreCheckedAt).toBe(null);
  expect(proxy.scoreError).toBe("");
  expect(proxy.scoreErrorCode).toBe("");
});

test("a failed score records its error and never keeps a number", async () => {
  const created = await createProxy({ name: "Failed score proxy" });
  await service.store.applyScoreResult(
    created.id,
    { ok: true, score: 92, label: "优异", ip: "203.0.113.20", checkedAt: "2026-01-02T03:04:05.000Z" },
    created.updatedAt,
  );
  const applied = await service.store.applyScoreResult(
    created.id,
    { ok: false, error: "The trust score page did not return a score in time.", errorCode: "page_timeout" },
    null,
  );
  expect(applied.score).toBe(null);
  expect(applied.scoreLabel).toBe("");
  expect(applied.scoreIp).toBe("");
  expect(applied.scoreError).toBe("The trust score page did not return a score in time.");
  expect(applied.scoreErrorCode).toBe("page_timeout");
  expect(applied.scoreCheckedAt).toBeTruthy();
});

test("an impossible score is refused instead of being stored", async () => {
  const created = await createProxy({ name: "Impossible score proxy" });
  const applied = await service.store.applyScoreResult(
    created.id,
    { ok: true, score: 250, label: "溢出", ip: "", checkedAt: "2026-01-02T03:04:05.000Z" },
    created.updatedAt,
  );
  expect(applied.score).toBe(null);
  expect(applied.scoreErrorCode).toBeTruthy();
});

test("a score measured on an older revision is not applied", async () => {
  const created = await createProxy({ name: "Stale score proxy" });
  const applied = await service.store.applyScoreResult(
    created.id,
    { ok: true, score: 92, label: "优异", ip: "", checkedAt: "2026-01-02T03:04:05.000Z" },
    "1999-01-01T00:00:00.000Z",
  );
  expect(applied).toBe(null);
  const list = await raw("GET", "/api/proxies", auth());
  const found = JSON.parse(list.body).proxies.find((item) => item.id === created.id);
  expect(found.score).toBe(null);
});

test("validates every field with clear JSON errors", async () => {
  const cases = [
    [{ name: "", type: "http", host: "127.0.0.1", port: 8080 }, "invalid_name"],
    [{ name: "x".repeat(81), type: "http", host: "127.0.0.1", port: 8080 }, "invalid_name"],
    [{ name: "ok", type: "ftp", host: "127.0.0.1", port: 8080 }, "invalid_type"],
    [{ name: "ok", type: "http", host: "", port: 8080 }, "invalid_host"],
    [{ name: "ok", type: "http", host: "bad\u0000host", port: 8080 }, "invalid_host"],
    [{ name: "ok", type: "http", host: "bad host", port: 8080 }, "invalid_host"],
    [{ name: "ok", type: "http", host: "h".repeat(256), port: 8080 }, "invalid_host"],
    [{ name: "ok", type: "http", host: "127.0.0.1", port: 0 }, "invalid_port"],
    [{ name: "ok", type: "http", host: "127.0.0.1", port: 65536 }, "invalid_port"],
    [{ name: "ok", type: "http", host: "127.0.0.1", port: "80x" }, "invalid_port"],
    [{ name: "ok", type: "http", host: "127.0.0.1", port: 8080, username: "u".repeat(256) }, "invalid_username"],
    [{ name: "ok", type: "http", host: "127.0.0.1", port: 8080, password: "p".repeat(256) }, "invalid_password"],
  ];
  for (const [payload, code] of cases) {
    const response = await raw("POST", "/api/proxies", jsonHeaders(), JSON.stringify(payload));
    expect(response.status).toBe(400);
    expect(JSON.parse(response.body).error).toBe(code);
  }
  const malformed = await raw("POST", "/api/proxies", jsonHeaders(), "{");
  expect(malformed.status).toBe(400);
  expect(JSON.parse(malformed.body).error).toBe("invalid_json");
  const existing = await createProxy({ name: "Validation target" });
  const noFields = await raw("PATCH", `/api/proxies/${existing.id}`, jsonHeaders(), "{}");
  expect(noFields.status).toBe(400);
  expect(JSON.parse(noFields.body).error).toBe("invalid_body");
});

test("generates unique ids even when the client sends one", async () => {
  const first = await createProxy({ name: "Unique one", id: "same" });
  const second = await createProxy({ name: "Unique two", id: "same" });
  expect(first.id).not.toBe(second.id);
});

test("deletes a proxy and returns 404 afterwards", async () => {
  const created = await createProxy({ name: "Delete me" });
  const response = await raw("DELETE", `/api/proxies/${created.id}`, auth());
  expect(response.status).toBe(200);
  expect(JSON.parse(response.body)).toEqual({ ok: true, id: created.id });
  const list = await raw("GET", "/api/proxies", auth());
  expect(JSON.parse(list.body).proxies.some((item) => item.id === created.id)).toBe(false);
  const again = await raw("DELETE", `/api/proxies/${created.id}`, auth());
  expect(again.status).toBe(404);
});

test("protects the new routes with token, Host and Origin", async () => {
  const noToken = await raw("GET", "/api/proxies");
  expect(noToken.status).toBe(403);
  expect(JSON.parse(noToken.body).reload).toBe(true);
  const evilOrigin = await raw("POST", "/api/proxies", {
    origin: "https://evil.example",
    ...jsonHeaders(),
  }, JSON.stringify({ name: "x", type: "http", host: "h", port: 1 }));
  expect(evilOrigin.status).toBe(403);
  const badHost = await raw("GET", "/api/proxies", {
    host: "evil.example",
    ...auth(),
  });
  expect(badHost.status).toBe(403);
});

test("tests a real HTTP proxy and stores the exit IP, region and latency", async () => {
  const created = await createProxy({ name: "Working proxy" });
  const response = await raw("POST", `/api/proxies/${created.id}/test`, auth());
  expect(response.status).toBe(200);
  const body = JSON.parse(response.body);
  expect(body.ok).toBe(true);
  expect(body.result.exitIp).toBe("203.0.113.10");
  expect(body.result.region).toBe("Testland");
  expect(body.result.latency).toBeGreaterThanOrEqual(0);
  expect(body.proxy.status).toBe("ok");
  expect(body.proxy.exitIp).toBe("203.0.113.10");
  expect(body.proxy.region).toBe("Testland");
  expect(body.proxy.hasPassword).toBe(true);
  expect(response.body).not.toContain("s3cret");
  expect(response.body).not.toContain("password");

  const list = await raw("GET", "/api/proxies", auth());
  const stored = JSON.parse(list.body).proxies.find((item) => item.id === created.id);
  expect(stored.status).toBe("ok");
  expect(stored.lastCheckedAt).toBeTruthy();
});

test("a failing proxy stores an honest, safe error", async () => {
  const created = await createProxy({ name: "Failing proxy", port: authProxy.port });
  const response = await raw("POST", `/api/proxies/${created.id}/test`, auth());
  expect(response.status).toBe(200);
  const body = JSON.parse(response.body);
  expect(body.ok).toBe(false);
  expect(body.result.errorCode).toBe("proxy_auth");
  expect(body.result.error).toBe("Proxy authentication failed.");
  expect(body.proxy.status).toBe("error");
  expect(body.proxy.error).toBe("Proxy authentication failed.");
  expect(body.proxy.latency).toBe(null);
  expect(body.proxy.exitIp).toBe("");
  expect(response.body).not.toContain("s3cret");
  expect(response.body).not.toContain("password");
});

test("draft tests do not create a proxy", async () => {
  const before = JSON.parse((await raw("GET", "/api/proxies", auth())).body).proxies.length;
  const response = await raw(
    "POST",
    "/api/proxies/test",
    jsonHeaders(),
    JSON.stringify({
      name: "Draft",
      type: "http",
      host: "127.0.0.1",
      port: okProxy.port,
      username: "alice",
      password: "s3cret",
    }),
  );
  expect(response.status).toBe(200);
  expect(JSON.parse(response.body).ok).toBe(true);
  expect(response.body).not.toContain("s3cret");
  const after = JSON.parse((await raw("GET", "/api/proxies", auth())).body).proxies.length;
  expect(after).toBe(before);
});

test("an edit during a test cannot apply the stale result", async () => {
  const created = await createProxy({ name: "Stale edit", port: delayProxy.port });
  const testing = raw("POST", `/api/proxies/${created.id}/test`, auth());
  await new Promise((resolve) => setTimeout(resolve, 50));
  const edited = await raw(
    "PATCH",
    `/api/proxies/${created.id}`,
    jsonHeaders(),
    JSON.stringify({ port: okProxy.port }),
  );
  expect(edited.status).toBe(200);
  const result = JSON.parse((await testing).body);
  expect(result.persisted).toBe(false);
  const list = await raw("GET", "/api/proxies", auth());
  const stored = JSON.parse(list.body).proxies.find((item) => item.id === created.id);
  expect(stored.status).toBe("untested");
  expect(stored.region).toBe("");
});

test("a delete during a test cannot resurrect the row", async () => {
  const created = await createProxy({ name: "Stale delete", port: delayProxy.port });
  const testing = raw("POST", `/api/proxies/${created.id}/test`, auth());
  await new Promise((resolve) => setTimeout(resolve, 50));
  const deleted = await raw("DELETE", `/api/proxies/${created.id}`, auth());
  expect(deleted.status).toBe(200);
  const result = JSON.parse((await testing).body);
  expect(result.persisted).toBe(false);
  const list = await raw("GET", "/api/proxies", auth());
  expect(JSON.parse(list.body).proxies.some((item) => item.id === created.id)).toBe(false);
});

test("writes atomically with private modes and no temp files", async () => {
  await createProxy({ name: "Modes proxy" });
  const files = readdirSync(dataDir);
  expect(files).toContain("proxies.json");
  expect(files.filter((file) => file.endsWith(".tmp"))).toEqual([]);
  if (process.platform !== "win32") {
    expect(statSync(dataDir).mode & 0o777).toBe(0o700);
    expect(statSync(join(dataDir, "proxies.json")).mode & 0o777).toBe(0o600);
  }
});

test("persists across a server restart and still redacts the password", async () => {
  const created = await createProxy({ name: "Restart proxy", password: "restart-secret" });
  await service.close();
  const { startServer } = await import("../lib/server.mjs");
  service = await startServer({
    port: 0,
    dataDir,
    env: serverEnv,
    proxyEndpoint: "http://127.0.0.1:1/ip",
  });
  port = service.port;
  await refreshToken();

  const list = await raw("GET", "/api/proxies", auth());
  expect(list.status).toBe(200);
  const found = JSON.parse(list.body).proxies.find((item) => item.id === created.id);
  expect(found).toBeTruthy();
  expect(found.hasPassword).toBe(true);
  expect(found.name).toBe("Restart proxy");
  expect(list.body).not.toContain("restart-secret");
  expect(list.body).not.toContain("password");

  const bootstrap = await raw("GET", "/api/bootstrap", auth());
  expect(JSON.parse(bootstrap.body).proxies.some((item) => item.id === created.id)).toBe(true);
  const stored = JSON.parse(readFileSync(join(dataDir, "proxies.json"), "utf8"));
  expect(stored.proxies.find((item) => item.id === created.id).password).toBe("restart-secret");
});

test("the package directory is not used for data", () => {
  expect(existsSync(join(root, "proxies.json"))).toBe(false);
  expect(dataDir.startsWith(root)).toBe(false);
});

// A corrupt proxies.json must not 500 every proxy API forever: the store
// quarantines the file, starts empty and reports the recovery (M-9).
test("a corrupt proxies.json is quarantined and the store recovers empty", async () => {
  const bad = mkdtempSync(join(tmpdir(), "clean-login-proxies-corrupt-"));
  const file = join(bad, "proxies.json");
  writeFileSync(file, "{ this is not json !!!");
  const { createProxyStore } = await import("../lib/proxies.mjs");
  const store = createProxyStore({ dataDir: bad });
  const list = await store.list();
  expect(list).toEqual([]);
  const recovered = store.recovered();
  expect(recovered).toBeTruthy();
  expect(recovered.corruptFile).toMatch(/^proxies\.json\.corrupt-/);
  // The corrupt bytes are kept on disk for manual salvage, under the new name.
  expect(existsSync(join(bad, recovered.corruptFile))).toBe(true);
  expect(readFileSync(join(bad, recovered.corruptFile), "utf8")).toBe("{ this is not json !!!");
  // And the store stays usable afterwards.
  const created = await store.create({ name: "post-recovery", type: "http", host: "127.0.0.1", port: 8080 });
  expect((await store.list()).some((item) => item.id === created.id)).toBe(true);
  rmSync(bad, { recursive: true, force: true });
});

test("PATCH clearPassword clears the stored password and resets connectionUpdatedAt", async () => {
  const created = await createProxy({ name: "Clear pass proxy", password: "old-secret" });
  expect(created.hasPassword).toBe(true);
  const tested = await raw("POST", `/api/proxies/${created.id}/test`, auth());
  expect(JSON.parse(tested.body).proxy.status).toBe("ok");

  const cleared = await raw(
    "PATCH",
    `/api/proxies/${created.id}`,
    jsonHeaders(),
    JSON.stringify({ clearPassword: true }),
  );
  expect(cleared.status).toBe(200);
  const proxy = JSON.parse(cleared.body).proxy;
  expect(proxy.hasPassword).toBe(false);
  expect(proxy.status).toBe("untested");
  expect(proxy.connectionUpdatedAt).not.toBe(created.connectionUpdatedAt);
  const stored = JSON.parse(readFileSync(join(dataDir, "proxies.json"), "utf8"));
  expect(stored.proxies.find((item) => item.id === created.id).password).toBe("");
});

test("name-only rename keeps connectionUpdatedAt so in-flight results still apply and provider failures preserve exitStatus", async () => {
  const created = await createProxy({ name: "Stable connection" });
  const initialConnTs = created.connectionUpdatedAt;
  const okExit = await service.store.applyTestResult(
    created.id,
    { ok: true, latency: 25, exitIp: "203.0.113.5", region: "SG" },
    initialConnTs,
  );
  expect(okExit.exitStatus).toBe("ok");

  const renamed = await service.store.update(created.id, { name: "Stable connection renamed" });
  expect(renamed.connectionUpdatedAt).toBe(initialConnTs);

  const failedProbe = await service.store.applyTestResult(
    created.id,
    {
      ok: false,
      exitOk: true,
      exitLatency: 30,
      exitIp: "203.0.113.5",
      region: "SG",
      errorCode: "proxy_tunnel",
      error: "Provider unreachable.",
      target: { kind: "provider", provider: "qoder-cn", host: "api.qoder.test" },
    },
    initialConnTs,
  );
  expect(failedProbe).not.toBeNull();
  expect(failedProbe.status).toBe("error");
  expect(failedProbe.exitStatus).toBe("ok");
  expect(failedProbe.probeByProvider["qoder-cn"]).toMatchObject({
    ok: false,
    ms: null,
    errorCode: "proxy_tunnel",
  });

  // Explicit connection change rejects old connectionUpdatedAt.
  await service.store.update(created.id, { host: "127.0.0.2" });
  const stale = await service.store.applyTestResult(
    created.id,
    { ok: true, latency: 10 },
    initialConnTs,
  );
  expect(stale).toBeNull();
});

test("POST /api/proxies/bulk imports mixed lines, deduplicates connections, and validates limits and methods", async () => {
  const wrongMethod = await raw("GET", "/api/proxies/bulk", auth());
  expect(wrongMethod.status).toBe(405);
  expect(wrongMethod.headers.get?.("allow") ?? wrongMethod.headers.allow).toBe("POST");

  const missingText = await raw("POST", "/api/proxies/bulk", jsonHeaders(), JSON.stringify({}));
  expect(missingText.status).toBe(400);
  expect(JSON.parse(missingText.body).error).toBe("invalid_body");

  const tooLarge = await raw(
    "POST",
    "/api/proxies/bulk",
    jsonHeaders(),
    JSON.stringify({ text: "a".repeat(100 * 1024 + 1) }),
  );
  expect(tooLarge.status).toBe(400);
  expect(JSON.parse(tooLarge.body).error).toBe("bulk_too_large");

  const dupSeed = await createProxy({
    name: "Existing Seed",
    type: "http",
    host: "127.0.0.1",
    port: okProxy.port,
    username: "dupuser",
    password: "secret",
  });

  const bulkPortA = okProxy.port + 2;
  const bulkPortB = okProxy.port + 3;
  const text = [
    "# comment",
    `http://dupuser:secret@127.0.0.1:${okProxy.port}#ShouldSkip`,
    `BulkHome|http://user1:pass1@127.0.0.1:${bulkPortA}`,
    `127.0.0.1:${bulkPortB}:alice:secret2`,
    "not-a-valid-proxy",
  ].join("\n");

  const res = await raw(
    "POST",
    "/api/proxies/bulk",
    jsonHeaders(),
    JSON.stringify({ text, defaultType: "socks5", prefix: "Node" }),
  );
  expect(res.status).toBe(200);
  expect(res.body).not.toContain("pass1");
  expect(res.body).not.toContain("secret2");
  const body = JSON.parse(res.body);
  expect(body.created).toHaveLength(2);
  expect(body.created[0]).toMatchObject({
    name: "Node BulkHome",
    type: "http",
    host: "127.0.0.1",
    port: bulkPortA,
    hasPassword: true,
  });
  expect(body.created[1]).toMatchObject({
    name: `Node-127.0.0.1:${bulkPortB}`,
    type: "socks5",
    host: "127.0.0.1",
    port: bulkPortB,
    hasPassword: true,
  });
  expect(body.skipped).toEqual([{ line: 2, reason: "duplicate" }]);
  expect(body.errors).toEqual([{ line: 5, reason: "invalid_port" }]);
  expect(body.truncated).toBe(false);

  for (const id of [dupSeed.id, ...body.created.map((p) => p.id)]) {
    await raw("DELETE", `/api/proxies/${id}`, auth());
  }
});

test("name-only rename during /test still persists result via connectionUpdatedAt", async () => {
  const created = await createProxy({ name: "Rename race", port: delayProxy.port });
  const testing = raw("POST", `/api/proxies/${created.id}/test`, auth());
  await new Promise((resolve) => setTimeout(resolve, 40));
  const renamed = await raw(
    "PATCH",
    `/api/proxies/${created.id}`,
    jsonHeaders(),
    JSON.stringify({ name: "Rename race finished" }),
  );
  expect(renamed.status).toBe(200);
  const testBody = JSON.parse((await testing).body);
  expect(testBody.persisted).toBe(true);
  const list = await raw("GET", "/api/proxies", auth());
  const stored = JSON.parse(list.body).proxies.find((item) => item.id === created.id);
  expect(stored.name).toBe("Rename race finished");
  expect(stored.status).not.toBe("untested");
  await raw("DELETE", `/api/proxies/${created.id}`, auth());
});

test("PATCH /api/proxies/:id calls syncProxyUpdate only when connection or password changes", async () => {
  const syncRoot = mkdtempSync(join(tmpdir(), "clean-login-proxy-sync-"));
  const syncData = join(syncRoot, "data");
  const updates = [];
  let syncService;
  try {
    const { startServer } = await import("../lib/server.mjs");
    syncService = await startServer({
      port: 0,
      dataDir: syncData,
      env: {
        ...process.env,
        NODE_ENV: "test",
        NOVADESK_CONFIG_DIR: join(syncRoot, "novadesk-config"),
        NOVADESK_CLEAN_LOGIN_DATA: syncData,
      },
      pluginScanner: { get: () => ({ available: false, providers: [] }), warm: () => {} },
      accountProxySync: {
        backfill: async () => ({ changed: [] }),
        syncSignIn: async () => ({}),
        syncProxyUpdate: async ({ proxyId, previousUrl } = {}) => {
          updates.push({ proxyId, previousUrl });
          return { changed: [] };
        },
        clearAccountProxy: async () => ({}),
      },
    });
    const base = `http://127.0.0.1:${syncService.port}`;
    const pageHtml = await (await fetch(`${base}/`)).text();
    const syncToken = /name="clean-login-token" content="([0-9a-f]+)"/.exec(pageHtml)?.[1];
    const headers = { "x-clean-login-token": syncToken, "content-type": "application/json" };

    const createdRes = await fetch(`${base}/api/proxies`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        name: "Sync proxy",
        type: "http",
        host: "127.0.0.1",
        port: okProxy.port,
        username: "u1",
        password: "p1",
      }),
    });
    expect(createdRes.status).toBe(201);
    const { proxy } = await createdRes.json();

    const renameRes = await fetch(`${base}/api/proxies/${proxy.id}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ name: "Sync proxy renamed" }),
    });
    expect(renameRes.status).toBe(200);
    expect(updates).toEqual([]);

    const pwRes = await fetch(`${base}/api/proxies/${proxy.id}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ clearPassword: true }),
    });
    expect(pwRes.status).toBe(200);
    expect(updates).toHaveLength(1);
    expect(updates[0]).toEqual({
      proxyId: proxy.id,
      previousUrl: `http://u1:p1@127.0.0.1:${okProxy.port}`,
    });
  } finally {
    await syncService?.close();
    rmSync(syncRoot, { recursive: true, force: true });
  }
});

test("PATCH /api/proxies/:id truly syncs updated port and password into providers.json via real accountProxySync", async () => {
  const realRoot = mkdtempSync(join(tmpdir(), "clean-login-proxy-sync-real-"));
  const realConfig = join(realRoot, "novadesk-config");
  const realData = join(realRoot, "data");
  let realService;
  try {
    const { mkdir } = await import("node:fs/promises");
    const { startServer } = await import("../lib/server.mjs");
    const { accountDir, writeAccountMeta } = await import("../lib/account-identity.mjs");
    await mkdir(realConfig, { recursive: true });
    await mkdir(realData, { recursive: true });

    const realEnv = {
      ...process.env,
      NODE_ENV: "test",
      NOVADESK_CONFIG_DIR: realConfig,
      NOVADESK_CLEAN_LOGIN_DATA: realData,
    };

    const providersPath = join(realConfig, "providers.json");
    const oldUrl = `http://olduser:oldpass@127.0.0.1:${okProxy.port}`;
    writeFileSync(
      providersPath,
      `${JSON.stringify(
        {
          providers: [
            {
              id: "workbuddy",
              proxy: "http://127.0.0.1:9999",
              accountProxies: {
                // Bound directly in novadesk without clean-login ledger proxyId
                "novadesk-only@example.com": oldUrl,
                "direct-acct@example.com": "direct",
              },
            },
          ],
          groups: [],
        },
        null,
        2,
      )}\n`,
      "utf8",
    );

    await writeAccountMeta(accountDir(realEnv, "workbuddy", "workbuddy#cl"), {
      version: 1,
      provider: "workbuddy",
      key: "workbuddy#cl",
      accountId: "cl-bound@example.com",
      uid: "u-cl",
      signedInAt: "2026-11-03T10:00:00.000Z",
    });

    // No fake accountProxySync injected: exercises the real server -> createAccountProxySync wiring.
    realService = await startServer({
      port: 0,
      dataDir: realData,
      env: realEnv,
      pluginScanner: { get: () => ({ available: false, providers: [] }), warm: () => {} },
    });

    const base = `http://127.0.0.1:${realService.port}`;
    const pageHtml = await (await fetch(`${base}/`)).text();
    const realToken = /name="clean-login-token" content="([0-9a-f]+)"/.exec(pageHtml)?.[1];
    const headers = { "x-clean-login-token": realToken, "content-type": "application/json" };

    const createdRes = await fetch(`${base}/api/proxies`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        name: "Real Sync Node",
        type: "http",
        host: "127.0.0.1",
        port: okProxy.port,
        username: "olduser",
        password: "oldpass",
      }),
    });
    expect(createdRes.status).toBe(201);
    const { proxy } = await createdRes.json();

    // Bind cl-bound@example.com through clean-login PATCH /exit.
    const bindRes = await fetch(
      `${base}/api/accounts/workbuddy/${encodeURIComponent("workbuddy#cl")}/exit`,
      {
        method: "PATCH",
        headers,
        body: JSON.stringify({ mode: "custom", proxyId: proxy.id }),
      },
    );
    expect(bindRes.status).toBe(200);

    // Update proxy port + password via PATCH /api/proxies/:id.
    const newPort = okProxy.port + 1;
    const patchRes = await fetch(`${base}/api/proxies/${proxy.id}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ port: newPort, password: "new:secret@pw" }),
    });
    expect(patchRes.status).toBe(200);
    const patchBody = await patchRes.json();
    expect(JSON.stringify(patchBody)).not.toContain("new:secret@pw");

    const updatedDoc = JSON.parse(readFileSync(providersPath, "utf8"));
    const wb = updatedDoc.providers.find((p) => p.id === "workbuddy");
    const expectedNewUrl = `http://olduser:new%3Asecret%40pw@127.0.0.1:${newPort}`;
    // Both clean-login-bound and novadesk-only-bound accounts updated; direct & inherit untouched.
    expect(wb.accountProxies).toEqual({
      "cl-bound@example.com": expectedNewUrl,
      "novadesk-only@example.com": expectedNewUrl,
      "direct-acct@example.com": "direct",
    });
    expect(wb.proxy).toBe("http://127.0.0.1:9999");
  } finally {
    await realService?.close();
    rmSync(realRoot, { recursive: true, force: true });
  }
});

test("concurrent proxy store updates persist atomically without ENOENT gaps or leftover temp files", async () => {
  const dir = mkdtempSync(join(tmpdir(), "clean-login-proxies-atomic-"));
  try {
    const { createProxyStore } = await import("../lib/proxies.mjs");
    const store = createProxyStore({ dataDir: dir });
    const created = await store.create({
      name: "Concurrent node",
      type: "http",
      host: "127.0.0.1",
      port: okProxy.port,
    });
    expect(existsSync(store.file)).toBe(true);

    // Concurrent updates serialize cleanly and leave proxies.json continuously valid.
    await Promise.all(
      Array.from({ length: 10 }, (_, idx) =>
        store.update(created.id, { name: `Concurrent node ${idx}` }).then(() => {
          expect(existsSync(store.file)).toBe(true);
          const parsed = JSON.parse(readFileSync(store.file, "utf8"));
          expect(parsed.proxies).toHaveLength(1);
        }),
      ),
    );
    expect(readdirSync(dir).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
