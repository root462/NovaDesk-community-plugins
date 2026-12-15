// End-to-end coverage for the two-leg proxy probe. The real service runs on a
// loopback port with an injected probe seam, so the tests exercise the actual
// routes, validation, persistence and target catalogue without opening a
// socket to a provider (and without ever touching ~/.config/novadesk).

import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { normalizeProxyTargets, proxyForTarget } from "../ui/proxy-target.js";
import { statusView } from "../ui/proxy-state.js";

const tmp = mkdtempSync(join(tmpdir(), "clean-login-provider-probe-"));
const dataDir = join(tmp, "data");
const serverEnv = {
  ...process.env,
  NOVADESK_CONFIG_DIR: join(tmp, "novadesk-config"),
  NOVADESK_CLEAN_LOGIN_DATA: dataDir,
};

const PROVIDERS = [
  {
    id: "qoder-cn",
    name: "Qoder CN",
    api: "https://gateway.qoder.com.cn",
    package: "@novadesk-community/opencode-qoder-auth",
    methods: [],
  },
  { id: "plain", name: "Plain", api: "http://insecure.example.com", methods: [] },
  { id: "no-api", name: "No API", methods: [] },
];

let service;
let port;
let token;
let calls = [];
let probeOutcome = "ok";

const scanner = {
  get: () => ({
    available: true,
    providers: PROVIDERS,
    scanned: true,
    stale: false,
    scanning: false,
    error: null,
  }),
  warm: () => {},
};

// A fake probe that records every leg. The generic leg answers like ipinfo;
// the provider leg answers with a status code and a round-trip number. No
// network, no credentials, no chat request.
const proxyTester = async (_proxy, options) => {
  calls.push({ endpoint: options.endpoint, target: options.target || null, timeoutMs: options.timeoutMs });
  if (options.target?.kind === "provider") {
    if (probeOutcome === "fail") {
      return {
        ok: false,
        error: "The provider could not be reached through this proxy.",
        errorCode: "proxy_tunnel",
        latency: null,
        checkedAt: "2026-11-08T01:00:00.000Z",
      };
    }
    if (probeOutcome === "handshake") {
      // What a WAF looks like from here: the TLS handshake finished, the first
      // byte back was not HTTP, so the probe fell back to the handshake clock.
      return {
        ok: true,
        provider: options.target.provider,
        host: options.target.host,
        statusCode: 0,
        tlsOnly: true,
        latency: 187,
        checkedAt: "2026-11-08T01:00:00.000Z",
      };
    }
    return {
      ok: true,
      provider: options.target.provider,
      host: options.target.host,
      statusCode: 401,
      tlsOnly: false,
      latency: 233,
      checkedAt: "2026-11-08T01:00:00.000Z",
    };
  }
  if (probeOutcome === "fatal-exit") {
    return {
      ok: false,
      error: "Proxy authentication failed.",
      errorCode: "proxy_auth",
      latency: null,
      checkedAt: "2026-11-08T01:00:00.000Z",
    };
  }
  if (probeOutcome === "exit-fail") {
    return {
      ok: false,
      error: "The test endpoint could not be reached through this proxy.",
      errorCode: "proxy_tunnel",
      latency: null,
      checkedAt: "2026-11-08T01:00:00.000Z",
    };
  }
  return {
    ok: true,
    exitIp: "203.0.113.20",
    region: "Proxyland",
    latency: 41,
    checkedAt: "2026-11-08T01:00:00.000Z",
  };
};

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
        res.on("end", () => resolve({ status: res.statusCode, body: text }));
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

async function post(path, body) {
  const response = await raw(
    "POST",
    path,
    auth({ "content-type": "application/json" }),
    body === undefined ? undefined : JSON.stringify(body),
  );
  return { status: response.status, body: response.body, data: JSON.parse(response.body) };
}

// Proxy names are unique now, so each row gets its own suffix.
let proxyCounter = 0;

async function newProxy() {
  proxyCounter += 1;
  const response = await post("/api/proxies", {
    name: `Exit A-${proxyCounter}`,
    type: "http",
    host: "127.0.0.1",
    port: 7890,
    password: "s3cret",
  });
  expect(response.status).toBe(201);
  return response.data.proxy;
}

beforeAll(async () => {
  const { startServer } = await import("../lib/server.mjs");
  service = await startServer({
    port: 0,
    dataDir,
    env: serverEnv,
    proxyEndpoint: "https://ipinfo.io/json",
    proxyTimeoutMs: 250,
    proxyTester,
    pluginScanner: scanner,
  });
  port = service.port;
  await service.prune();
  const page = await raw("GET", "/");
  token = /name="clean-login-token" content="([0-9a-f]+)"/.exec(page.body)?.[1];
  expect(token).toMatch(/^[0-9a-f]{64}$/);
});

afterAll(async () => {
  await service?.close();
  rmSync(tmp, { recursive: true, force: true });
});

test("GET /api/proxy-targets exposes only hosts, never accounts or credentials", async () => {
  const response = await raw("GET", "/api/proxy-targets", auth());
  expect(response.status).toBe(200);
  const data = JSON.parse(response.body);
  expect(data.generic).toEqual({ id: "", host: "ipinfo.io", url: "https://ipinfo.io/json" });
  expect(data.targets).toEqual([
    {
      id: "qoder-cn",
      name: "Qoder CN",
      host: "gateway.qoder.com.cn",
      url: "https://gateway.qoder.com.cn/",
    },
  ]);
  expect(data.available).toBe(true);
  expect(data.scanning).toBe(false);
  expect(response.body).not.toContain("account");
  expect(response.body).not.toContain("token");
  expect(response.body).not.toContain("insecure.example.com");
});

test("the unmodified request shape stays a single generic leg", async () => {
  calls = [];
  probeOutcome = "ok";
  const created = await newProxy();
  const response = await post(`/api/proxies/${encodeURIComponent(created.id)}/test`);
  expect(response.status).toBe(200);
  expect(response.data.ok).toBe(true);
  expect(response.data.result.exitIp).toBe("203.0.113.20");
  expect(response.data.result.region).toBe("Proxyland");
  expect(response.data.result.latency).toBe(41);
  expect(response.data.result.target).toBeUndefined();
  expect(calls).toEqual([
    { endpoint: "https://ipinfo.io/json", target: null, timeoutMs: 250 },
  ]);
  expect(response.data.proxy.latency).toBe(41);
  expect(response.data.proxy.latencyByProvider).toEqual({});
});

test("a named provider runs two legs and reports only the provider round trip", async () => {
  calls = [];
  probeOutcome = "ok";
  const created = await newProxy();
  const response = await post(`/api/proxies/${encodeURIComponent(created.id)}/test`, {
    provider: "qoder-cn",
  });
  expect(response.status).toBe(200);
  expect(response.data.ok).toBe(true);
  const result = response.data.result;
  expect(result.latency).toBe(233);
  expect(result.exitIp).toBe("203.0.113.20");
  expect(result.region).toBe("Proxyland");
  expect(result.provider).toBe("qoder-cn");
  expect(result.host).toBe("gateway.qoder.com.cn");
  expect(result.statusCode).toBe(401);
  expect(result.tlsOnly).toBe(false);
  expect(result.target).toEqual({ kind: "provider", provider: "qoder-cn", host: "gateway.qoder.com.cn" });
  // Sequential: the exit lookup first, then the provider's own origin.
  expect(calls.map((call) => call.endpoint)).toEqual([
    "https://ipinfo.io/json",
    "https://gateway.qoder.com.cn/",
  ]);
  expect(calls[1].timeoutMs).toBe(250);
  // Both legs receive the same proxy connection fields, and the credential
  // never appears in the response.
  expect(response.body).not.toContain("s3cret");
  expect(JSON.stringify(calls)).not.toContain("s3cret");
  // The row's own `latency` stays the generic exit measurement (41 ms); the
  // provider round trip (233 ms) lives only in latencyByProvider. Switching
  // the picker back to Generic therefore cannot show a provider's number.
  expect(response.data.persisted).toBe(true);
  expect(response.data.proxy.latency).toBe(41);
  expect(result.exitLatency).toBe(41);
  expect(response.data.proxy.latencyByProvider["qoder-cn"]).toMatchObject({
    ms: 233,
    host: "gateway.qoder.com.cn",
  });
  const stored = await raw("GET", "/api/proxies", auth());
  expect(JSON.parse(stored.body).proxies.find((p) => p.id === created.id).latencyByProvider["qoder-cn"].ms).toBe(233);
  // A real round trip is not a handshake, so it must not grow the caveat.
  expect(
    JSON.parse(stored.body).proxies.find((p) => p.id === created.id).latencyByProvider["qoder-cn"].handshake,
  ).toBeUndefined();
});

// The number a WAF produces is the TLS handshake clock, not a request time.
// Shipping it unlabeled was the one honesty gap left after the first version:
// the flag has to reach the stored row, because that is all the page reads.
test("a handshake-only provider leg stores the caveat with the number", async () => {
  calls = [];
  probeOutcome = "handshake";
  const created = await newProxy();
  const response = await post(`/api/proxies/${encodeURIComponent(created.id)}/test`, {
    provider: "qoder-cn",
  });
  expect(response.status).toBe(200);
  expect(response.data.ok).toBe(true);
  expect(response.data.result.tlsOnly).toBe(true);
  expect(response.data.result.statusCode).toBe(0);
  expect(response.data.result.latency).toBe(187);
  // The exit leg still measured the real thing, so the row keeps 41 ms.
  expect(response.data.proxy.latency).toBe(41);
  expect(response.data.proxy.latencyByProvider["qoder-cn"]).toEqual({
    ms: 187,
    host: "gateway.qoder.com.cn",
    at: "2026-11-08T01:00:00.000Z",
    handshake: true,
  });

  const stored = await raw("GET", "/api/proxies", auth());
  const row = JSON.parse(stored.body).proxies.find((p) => p.id === created.id);
  expect(row.latencyByProvider["qoder-cn"].handshake).toBe(true);
  expect(row.latency).toBe(41);

  // The page renders exactly that shape, so the marker follows the flag. The
  // catalogue comes from the service itself, which also proves the target list
  // the picker reads is the one the row's provider id has to match.
  const catalogueResponse = await raw("GET", "/api/proxy-targets", auth());
  const catalogue = normalizeProxyTargets(JSON.parse(catalogueResponse.body));
  const labels = { statusOk: "可用" };
  expect(proxyForTarget(row, "qoder-cn", catalogue).latency).toBe(187);
  expect(statusView(proxyForTarget(row, "qoder-cn", catalogue), labels).detail).toBe("~187 ms");
  expect(statusView(proxyForTarget(row, "", catalogue), labels).detail).toBe("41 ms");
  probeOutcome = "ok";
});

test("the draft route takes the same target without creating a row", async () => {
  calls = [];
  const response = await post("/api/proxies/test", {
    name: "Draft",
    type: "http",
    host: "127.0.0.1",
    port: 7891,
    provider: "qoder-cn",
  });
  expect(response.status).toBe(200);
  expect(response.data.result.latency).toBe(233);
  expect(calls.map((call) => call.endpoint)).toEqual([
    "https://ipinfo.io/json",
    "https://gateway.qoder.com.cn/",
  ]);
});

test("an unknown target is a 400 and runs no probe at all", async () => {
  calls = [];
  const created = await newProxy();
  const response = await post(`/api/proxies/${encodeURIComponent(created.id)}/test`, {
    provider: "uninstalled",
  });
  expect(response.status).toBe(400);
  expect(response.data.error).toBeTruthy();
  expect(calls).toEqual([]);
});

test("a failed provider leg keeps the row's exit IP and region", async () => {
  calls = [];
  probeOutcome = "fail";
  const created = await newProxy();
  const first = await post(`/api/proxies/${encodeURIComponent(created.id)}/test`);
  expect(first.data.result.exitIp).toBe("203.0.113.20");
  const failed = await post(`/api/proxies/${encodeURIComponent(created.id)}/test`, {
    provider: "qoder-cn",
  });
  expect(failed.status).toBe(200);
  expect(failed.data.ok).toBe(false);
  expect(failed.data.result.errorCode).toBe("proxy_tunnel");
  expect(failed.data.result.latency).toBeNull();
  expect(failed.data.proxy.status).toBe("error");
  // A two-leg test must not erase a good exit IP just because the provider leg
  // failed: the exit lookup still succeeded and returned the same address.
  expect(failed.data.proxy.exitIp).toBe("203.0.113.20");
  expect(failed.data.proxy.region).toBe("Proxyland");
  probeOutcome = "ok";
});

test("a failed exit leg never writes the provider round trip into the row", async () => {
  calls = [];
  probeOutcome = "exit-fail";
  const created = await newProxy();
  const response = await post(`/api/proxies/${encodeURIComponent(created.id)}/test`, {
    provider: "qoder-cn",
  });
  expect(response.status).toBe(200);
  // The provider leg answered, so the card is usable and the provider number
  // is recorded against that provider.
  expect(response.data.ok).toBe(true);
  expect(response.data.result.latency).toBe(233);
  expect(response.data.result.exitLatency).toBeNull();
  expect(response.data.result.exitIp).toBe("");
  // The row's own `latency` keeps its historical meaning: it is the exit
  // measurement, and this test produced none. Borrowing 233 would show a
  // provider number as the exit number the moment the picker goes back to
  // Generic.
  expect(response.data.proxy.latency).toBeNull();
  expect(response.data.proxy.latencyByProvider["qoder-cn"].ms).toBe(233);
  probeOutcome = "ok";
});

test("a fresh proxy keeps the exit IP when only the provider leg fails", async () => {
  calls = [];
  probeOutcome = "fail";
  const created = await newProxy();
  const response = await post(`/api/proxies/${encodeURIComponent(created.id)}/test`, {
    provider: "qoder-cn",
  });
  expect(response.status).toBe(200);
  expect(response.data.ok).toBe(false);
  expect(response.data.proxy.status).toBe("error");
  // The exit leg succeeded on a row that had no exit IP yet. That answer is
  // still worth keeping, even though the provider leg is the one that failed.
  expect(response.data.proxy.exitIp).toBe("203.0.113.20");
  expect(response.data.proxy.region).toBe("Proxyland");
  probeOutcome = "ok";
});

test("a fatal exit-leg error short-circuits the provider probe", async () => {
  calls = [];
  probeOutcome = "fatal-exit";
  const created = await newProxy();
  const response = await post(`/api/proxies/${encodeURIComponent(created.id)}/test`, {
    provider: "qoder-cn",
  });
  expect(response.status).toBe(200);
  expect(response.data.ok).toBe(false);
  expect(response.data.result.errorCode).toBe("proxy_auth");
  expect(calls.map((call) => call.endpoint)).toEqual(["https://ipinfo.io/json"]);
  probeOutcome = "ok";
});

test("a failed provider leg keeps exitStatus ok and records failure in probeByProvider", async () => {
  calls = [];
  probeOutcome = "fail";
  const created = await newProxy();
  const response = await post(`/api/proxies/${encodeURIComponent(created.id)}/test`, {
    provider: "qoder-cn",
  });
  expect(response.status).toBe(200);
  expect(response.data.ok).toBe(false);
  expect(response.data.proxy.exitStatus).toBe("ok");
  expect(response.data.proxy.probeByProvider["qoder-cn"]).toMatchObject({
    ok: false,
    ms: null,
    errorCode: "proxy_tunnel",
  });
  probeOutcome = "ok";
});
