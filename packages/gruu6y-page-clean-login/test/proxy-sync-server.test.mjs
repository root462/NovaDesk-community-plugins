// Regression tests for server.mjs proxy-sync, fatal probe codes, DELETE /api/proxies/:id
// cleanup/score-cancel, and liveAccountKeySet() protection when both auth stores disappear.
// Driven completely inside isolated mkdtemp roots; never touches ~/.config/novadesk.

import { afterEach, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { accountDir, ensureIdentity, writeAccountMeta } from "../lib/account-identity.mjs";
import { PROXY_FATAL_ERRORS, TOKEN_HEADER, startServer } from "../lib/server.mjs";

const tempDirs = [];
const services = [];

async function makeTempEnv(prefix = "clean-login-proxy-sync-srv-") {
  const root = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(root);
  const configDir = join(root, "novadesk-config");
  const dataDir = join(root, "data");
  await mkdir(configDir, { recursive: true });
  await mkdir(dataDir, { recursive: true });
  return {
    root,
    configDir,
    dataDir,
    env: { ...process.env, NOVADESK_CONFIG_DIR: configDir, NOVADESK_CLEAN_LOGIN_DATA: dataDir },
  };
}

async function bootServer(env, options = {}) {
  const service = await startServer({
    port: 0,
    dataDir: env.NOVADESK_CLEAN_LOGIN_DATA,
    env,
    pluginScanner: options.pluginScanner ?? {
      get: () => ({ available: false, providers: [] }),
      warm: () => {},
    },
    ...options,
  });
  services.push(service);
  const html = await (await fetch(`http://127.0.0.1:${service.port}/`)).text();
  const token = /name="clean-login-token" content="([0-9a-f]+)"/.exec(html)?.[1];
  expect(token).toBeTruthy();
  const api = (method, path, body) =>
    fetch(`http://127.0.0.1:${service.port}${path}`, {
      method,
      headers: {
        [TOKEN_HEADER]: token,
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  return { service, api };
}

afterEach(async () => {
  await Promise.all(services.splice(0).map((service) => service.close()));
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

test("PROXY_FATAL_ERRORS covers all proxy-test fatal codes and short-circuits provider probes without a second leg", async () => {
  for (const code of [
    "timeout",
    "refused",
    "dns",
    "proxy_auth",
    "socks_auth",
    "socks_refused",
    "socks_general",
  ]) {
    expect(PROXY_FATAL_ERRORS.has(code)).toBe(true);
  }
  // Endpoint-specific errors remain non-fatal so the provider leg still runs.
  for (const code of ["proxy_tunnel", "socks_host", "reset", "tls", "endpoint_http", "unknown"]) {
    expect(PROXY_FATAL_ERRORS.has(code)).toBe(false);
  }

  const { env } = await makeTempEnv();
  let exitErrorCode = "refused";
  const calls = [];
  const { api } = await bootServer(env, {
    pluginScanner: {
      get: () => ({
        available: true,
        providers: [{ id: "codex", name: "Codex", api: "https://api.openai.com", package: "@x/codex", methods: [] }],
      }),
      warm: () => {},
    },
    proxyTester: async (_proxy, options) => {
      calls.push({ endpoint: options.endpoint, target: options.target ?? null });
      return {
        ok: false,
        error: `failed:${exitErrorCode}`,
        errorCode: exitErrorCode,
        latency: null,
        checkedAt: "2026-12-01T00:00:00.000Z",
      };
    },
  });

  const created = await (
    await api("POST", "/api/proxies", { name: "Dead", type: "http", host: "127.0.0.1", port: 19999 })
  ).json();

  for (const code of ["refused", "dns", "timeout", "socks_refused", "socks_general"]) {
    calls.length = 0;
    exitErrorCode = code;
    const res = await api("POST", `/api/proxies/${created.proxy.id}/test`, { provider: "codex" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.result.errorCode).toBe(code);
    // Only leg 1 (generic exit lookup) ran; leg 2 (provider probe) was skipped.
    expect(calls).toHaveLength(1);
    expect(calls[0].target).toBeNull();
  }
});

test("DELETE /api/proxies/:id cleans stale plaintext URLs from providers.json and cancels matching in-flight proxyScore", async () => {
  const { configDir, env } = await makeTempEnv();
  let currentScore = {
    job: { proxyId: "", state: "idle" },
    browserOpen: false,
  };
  let cancelCalls = 0;
  const fakeProxyScore = {
    status: () => currentScore,
    start: async () => currentScore.job,
    cancel: async () => {
      cancelCalls += 1;
      currentScore = {
        job: { ...currentScore.job, state: "cancelled", errorCode: "cancelled" },
        browserOpen: false,
      };
      return { cancelled: true, job: currentScore.job };
    },
    close: async () => {},
  };

  const { api } = await bootServer(env, { proxyScore: fakeProxyScore });

  const p1 = (
    await (
      await api("POST", "/api/proxies", {
        name: "ExitOne",
        type: "http",
        host: "127.0.0.1",
        port: 18081,
        username: "u1",
        password: "secret-password-1",
      })
    ).json()
  ).proxy;
  const p2 = (
    await (
      await api("POST", "/api/proxies", {
        name: "ExitTwo",
        type: "http",
        host: "127.0.0.1",
        port: 18082,
        username: "u2",
        password: "secret-password-2",
      })
    ).json()
  ).proxy;

  const providersPath = join(configDir, "providers.json");
  await writeFile(
    providersPath,
    `${JSON.stringify(
      {
        providers: [
          {
            id: "workbuddy",
            proxy: "http://u1:secret-password-1@127.0.0.1:18081",
            accountProxies: {
              alice: "http://u1:secret-password-1@127.0.0.1:18081",
              bob: "direct",
              carol: "http://u2:secret-password-2@127.0.0.1:18082",
            },
          },
        ],
      },
      null,
      2,
    )}\n`,
    "utf8",
  );

  // Deleting p1 while proxyScore is running for p2 must NOT cancel p2's score.
  currentScore = { job: { proxyId: p2.id, state: "measuring" }, browserOpen: true };
  const delP1 = await api("DELETE", `/api/proxies/${p1.id}`);
  expect(delP1.status).toBe(200);
  expect(cancelCalls).toBe(0);

  const afterDelP1 = JSON.parse(readFileSync(providersPath, "utf8"));
  expect(afterDelP1.providers[0].proxy).toBeUndefined();
  expect(afterDelP1.providers[0].accountProxies).toEqual({
    bob: "direct",
    carol: "http://u2:secret-password-2@127.0.0.1:18082",
  });
  expect(readFileSync(providersPath, "utf8")).not.toContain("secret-password-1");

  // Deleting p2 while proxyScore is running for p2 MUST cancel the in-flight score.
  const delP2 = await api("DELETE", `/api/proxies/${p2.id}`);
  expect(delP2.status).toBe(200);
  expect(cancelCalls).toBe(1);
  const afterDelP2 = JSON.parse(readFileSync(providersPath, "utf8"));
  expect(afterDelP2.providers[0].accountProxies).toEqual({ bob: "direct" });
  expect(readFileSync(providersPath, "utf8")).not.toContain("secret-password-2");
});

test("liveAccountKeySet protects pinned-on-disk accounts when both plugin-auth.json and logins.json disappear", async () => {
  const { configDir, env } = await makeTempEnv();
  const dir = accountDir(env, "workbuddy", "workbuddy");
  await ensureIdentity(dir, { generate: async () => ({ seed: 1 }) });
  await writeAccountMeta(dir, {
    version: 1,
    provider: "workbuddy",
    key: "workbuddy",
    accountId: "alice",
    uid: "u-alice",
    signedInAt: "2026-12-01T00:00:00.000Z",
  });
  // Neither plugin-auth.json nor logins.json exists on disk right now.
  const { api } = await bootServer(env);

  // DELETE must refuse with 503 auth_unreadable rather than wiping the pinned identity.
  const delRes = await api("DELETE", "/api/accounts/workbuddy/workbuddy");
  expect(delRes.status).toBe(503);
  expect((await delRes.json()).error).toBe("auth_unreadable");
  expect(existsSync(dir)).toBe(true);

  // POST /api/accounts/prune must skip rather than treat the pinned account as signed out.
  const pruneRes = await api("POST", "/api/accounts/prune", {});
  expect(pruneRes.status).toBe(200);
  const pruneBody = await pruneRes.json();
  expect(pruneBody.report.skipped).toBe("auth_missing");
  expect(existsSync(dir)).toBe(true);

  // Once novadesk's legitimate empty plugin-auth.json exists, a genuinely signed-out
  // pinned account CAN still be deleted.
  await writeFile(join(configDir, "plugin-auth.json"), "{}", "utf8");
  const delAllowed = await api("DELETE", "/api/accounts/workbuddy/workbuddy");
  expect(delAllowed.status).toBe(200);
  expect(existsSync(dir)).toBe(false);
});
