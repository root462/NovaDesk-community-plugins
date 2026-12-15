import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import plugin from "./index.mjs";

const quotaScope = "https://www.googleapis.com/auth/generative-language.peruserquota";
const client = {
  clientId: "test.apps.googleusercontent.com",
  clientSecret: "test-oauth-secret",
  userAgent: "test-app/0.1.0",
};
const googleUser = { email: "tester@example.test", email_verified: true, sub: "google-test-subject" };
const userInfoUrl = "https://openidconnect.googleapis.com/v1/userinfo";
const fixtureFetch = globalThis.fetch;
const originalClientFile = process.env.GOOGLE_AI_PLAN_CLIENT_FILE;
const originalUserAgent = process.env.GOOGLE_AI_PLAN_USER_AGENT;
let directory;
let provider;

beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), "novadesk-google-ai-plan-"));
  process.env.GOOGLE_AI_PLAN_CLIENT_FILE = join(directory, "client.json");
  process.env.GOOGLE_AI_PLAN_USER_AGENT = client.userAgent;
  provider = await plugin();
});

afterEach(() => {
  globalThis.fetch = fixtureFetch;
  if (originalClientFile === undefined) delete process.env.GOOGLE_AI_PLAN_CLIENT_FILE;
  else process.env.GOOGLE_AI_PLAN_CLIENT_FILE = originalClientFile;
  if (originalUserAgent === undefined) delete process.env.GOOGLE_AI_PLAN_USER_AGENT;
  else process.env.GOOGLE_AI_PLAN_USER_AGENT = originalUserAgent;
  rmSync(directory, { recursive: true, force: true });
});

test("registers the full catalog and two OAuth prompts with a masked secret", async () => {
  const config = {};
  provider.config(config);
  expect(provider.auth.provider).toBe("google-ai-plan");
  expect(Object.keys(config.provider["google-ai-plan"].models)).toEqual([
    "gemini-4-hydrogen", "gemini-4-neon", "gemini-4-carbon", "gemini-3.5-flash-lite",
  ]);
  const [method] = provider.auth.methods;
  expect(method.prompts.map(({ key, type }) => ({ key, type }))).toEqual([
    { key: "clientId", type: "text" },
    { key: "clientSecret", type: "password" },
  ]);
  await expect(method.authorize({ clientId: "not-a-client-id" })).rejects.toThrow("Client ID");
  await expect(method.authorize({ clientId: client.clientId })).rejects.toThrow("Client Secret");
});

test("exchanges an authorization code and refreshes with the client saved to its account", async () => {
  let authorization;
  let exchangeJwk;
  let refreshAttempts = 0;
  globalThis.fetch = async (url, { headers, body, redirect }) => {
    if (url === userInfoUrl) {
      expect(headers.Authorization).toBe("Bearer test-access");
      expect(redirect).toBe("error");
      return Response.json(googleUser);
    }
    expect(url).toBe("https://oauth2.googleapis.com/token");
    expect(body.get("client_id")).toBe(client.clientId);
    expect(body.get("client_secret")).toBe(client.clientSecret);
    const [header, payload] = headers.DPoP.split(".").slice(0, 2)
      .map((part) => JSON.parse(Buffer.from(part, "base64url").toString()));
    expect(payload).toMatchObject({ htu: url, htm: "POST" });
    if (body.get("grant_type") === "authorization_code") {
      exchangeJwk = header.jwk;
      expect(body.get("code_verifier")).toBeTruthy();
      expect(body.get("redirect_uri")).toBe(authorization.searchParams.get("redirect_uri"));
      const claims = Buffer.from(JSON.stringify({
        iss: "https://accounts.google.com",
        aud: client.clientId,
        exp: Math.floor(Date.now() / 1000) + 600,
        nonce: authorization.searchParams.get("nonce"),
      })).toString("base64url");
      return Response.json({
        access_token: "test-access",
        refresh_token: "test-refresh",
        scope: quotaScope,
        id_token: `header.${claims}.signature`,
      });
    }
    expect(body.get("grant_type")).toBe("refresh_token");
    expect(body.get("refresh_token")).toBe("test-refresh");
    expect(header.jwk).toEqual(exchangeJwk);
    refreshAttempts++;
    if (refreshAttempts === 1) {
      return Response.json({ error: "use_dpop_nonce" }, { status: 400, headers: { "DPoP-Nonce": "test-nonce" } });
    }
    expect(payload.nonce).toBe("test-nonce");
    return Response.json({ access_token: "test-next-access" });
  };

  const signIn = await provider.auth.methods[0].authorize({
    clientId: ` ${client.clientId} `,
    clientSecret: ` ${client.clientSecret} `,
  }, { signal: AbortSignal.timeout(3000) });
  expect(signIn.method).toBe("auto");
  authorization = new URL(signIn.url);
  expect(authorization.origin).toBe("https://accounts.google.com");
  expect(authorization.searchParams.get("scope")).toContain(quotaScope);
  expect(authorization.searchParams.get("code_challenge_method")).toBe("S256");
  expect(authorization.searchParams.has("client_secret")).toBe(false);
  const callback = new URL(authorization.searchParams.get("redirect_uri"));
  expect(callback.hostname).toBe("127.0.0.1");
  callback.searchParams.set("state", authorization.searchParams.get("state"));
  callback.searchParams.set("code", "test-code");
  const browser = await fixtureFetch(callback, { signal: AbortSignal.timeout(3000) });
  expect(browser.ok).toBe(true);
  const credentials = await signIn.callback();
  expect(credentials.type).toBe("success");
  expect(credentials.accountId).toBe(googleUser.email);
  expect(credentials.uid).toBe(googleUser.sub);
  expect(credentials.googleClient).toEqual(client);
  expect(credentials.dpopKey.d).toEqual(expect.any(String));
  const restarted = await plugin();
  const refreshed = await restarted.auth.refresh({ ...JSON.parse(JSON.stringify(credentials)), type: "oauth" });
  expect(refreshAttempts).toBe(2);
  expect(refreshed).toMatchObject({
    access: "test-next-access", refresh: "test-refresh", dpopKey: credentials.dpopKey, dpopNonce: "test-nonce", googleClient: client,
    accountId: googleUser.email, uid: googleUser.sub,
  });
  const page = await browser.text();
  expect(page).toContain("<title>novadesk · You&#x27;re signed in</title>");
  expect(page).toContain("Google AI Plan is authorized.");
  expect(browser.headers.get("cache-control")).toBe("no-store");
  expect(signIn.instructions).toContain("Google may log and review prompts and responses");
  expect(signIn.instructions).toContain("https://ai.google.dev/gemini-api/terms#unpaid-services");
});

test("backfills the stored account email and uses Google's stable subject for matching", async () => {
  const legacy = { type: "oauth", access: "test-access", refresh: "test-refresh", expires: 123456 };
  let stored = legacy;
  let userInfoCalls = 0;
  const hooks = await plugin({ client: { auth: {
    lock: async (_options, use) => use(stored),
    async set({ path, body }) {
      expect(path.id).toBe("google-ai-plan");
      stored = body;
    },
  }} });
  const providerInfo = { models: { "gemini-4-hydrogen": {} } };
  globalThis.fetch = async (url, { headers }) => {
    expect(url).toBe(userInfoUrl);
    expect(headers.Authorization).toBe("Bearer test-access");
    userInfoCalls++;
    return Response.json(googleUser);
  };
  expect(await hooks.provider.models(providerInfo, { auth: legacy })).toEqual(providerInfo.models);
  expect(stored).toEqual({ ...legacy, accountId: googleUser.email, uid: googleUser.sub });
  await hooks.provider.models(providerInfo, { auth: stored });
  expect(userInfoCalls).toBe(1);
  expect(hooks.auth.same(stored, { ...stored, accountId: "renamed@example.test" })).toBe(true);
  expect(hooks.auth.same(stored, { ...stored, uid: "different-subject" })).toBe(false);

  stored = { ...legacy, access: "new-account-access" };
  await hooks.provider.models(providerInfo, { auth: legacy });
  expect(stored).toEqual({ ...legacy, access: "new-account-access" });

  stored = legacy;
  globalThis.fetch = async () => new Response(null, { status: 403 });
  expect(await hooks.provider.models(providerInfo, { auth: legacy })).toEqual(providerInfo.models);
  expect(stored).toBe(legacy);
});

test("shows NovaDesk's failure page and escapes the OAuth error", async () => {
  const signIn = await provider.auth.methods[0].authorize(client, { signal: AbortSignal.timeout(3000) });
  const authorization = new URL(signIn.url);
  const callback = new URL(authorization.searchParams.get("redirect_uri"));
  callback.searchParams.set("state", authorization.searchParams.get("state"));
  callback.searchParams.set("error", "access_denied");
  callback.searchParams.set("error_description", "<b>Declined</b>");
  const browser = await fixtureFetch(callback, { signal: AbortSignal.timeout(3000) });
  expect((await signIn.callback()).type).toBe("failed");
  expect(browser.status).toBe(400);
  const page = await browser.text();
  expect(page).toContain("<title>novadesk · Sign-in didn&#x27;t finish</title>");
  expect(page).toContain("Google AI Plan authorization failed.");
  expect(page).toContain("&lt;b&gt;Declined&lt;/b&gt;");
  expect(page).not.toContain("<b>Declined</b>");
});

test("cancelled login closes the loopback callback", async () => {
  const signIn = await provider.auth.methods[0].authorize(client);
  const signal = AbortSignal.abort();
  const result = await signIn.callback(undefined, { signal });
  expect(result.type).toBe("failed");
  const callback = new URL(signIn.url).searchParams.get("redirect_uri");
  await expect(fixtureFetch(callback, { signal: AbortSignal.timeout(1000) })).rejects.toThrow();
});

test("converts Anthropic messages using the stored identity and passes through upstream errors", async () => {
  const model = "gemini-4-hydrogen";
  const stored = { type: "oauth", access: "test-access", googleClient: client };
  const loader = await provider.auth.loader(async () => stored);
  const body = {
    model, system: "Be brief.", messages: [{ role: "user", content: "Read a.py" }],
    thinking: { type: "adaptive" }, output_config: { effort: "minimal" },
    tools: [{ name: "read", input_schema: { type: "object", properties: { path: { type: "string" } } } }],
  };
  const frames = [
    { event_type: "step.start", index: 0, step: { type: "thought" } },
    { event_type: "step.delta", index: 0, delta: { type: "thought_signature", signature: "c2ln" } },
    { event_type: "step.stop", index: 0 },
    { event_type: "step.start", index: 1, step: { type: "model_output" } },
    { event_type: "step.delta", index: 1, delta: { type: "text", text: "Reading." } },
    { event_type: "step.stop", index: 1 },
    { event_type: "step.start", index: 2, step: { type: "function_call", id: "call_1", name: "read", arguments: {} } },
    { event_type: "step.delta", index: 2, delta: { type: "arguments_delta", arguments: '{"path":"a.py"}' } },
    { event_type: "step.stop", index: 2 },
    { event_type: "interaction.completed", interaction: { status: "requires_action" } },
  ];
  globalThis.fetch = async (url, init) => {
    expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/interactions:createPerUserQuota");
    expect(new Headers(init.headers).get("user-agent")).toBe(client.userAgent);
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer test-access");
    expect(JSON.parse(init.body)).toMatchObject({
      model, store: false, stream: true, system_instruction: "Be brief.",
      generation_config: { thinking_level: "low" },
      tools: [{ type: "function", name: "read" }],
    });
    return new Response(frames.map((event) => `event: ${event.event_type}\ndata: ${JSON.stringify(event)}\n\n`).join(""));
  };
  const response = await loader.fetch(`${loader.baseURL}/messages`, { body: JSON.stringify(body) });
  expect(response.headers.get("content-type")).toBe("text/event-stream");
  const stream = await response.text();
  expect(stream).toContain('"signature":"c2ln"');
  expect(stream).toContain('"text":"Reading."');
  expect(stream).toContain('"id":"call_1","name":"read"');
  expect(stream).toContain('"stop_reason":"tool_use"');

  writeFileSync(process.env.GOOGLE_AI_PLAN_CLIENT_FILE, JSON.stringify(client), { mode: 0o600 });
  const legacyLoader = await provider.auth.loader(async () => ({ type: "oauth", access: "test-access" }));
  const complete = await legacyLoader.fetch(`${loader.baseURL}/messages`, { body: JSON.stringify({ ...body, stream: false }) });
  expect(await complete.json()).toMatchObject({
    stop_reason: "tool_use",
    content: [
      { type: "thinking", signature: "c2ln" },
      { type: "text", text: "Reading." },
      { type: "tool_use", id: "call_1", name: "read", input: { path: "a.py" } },
    ],
  });
  globalThis.fetch = async () => Response.json({ error: { message: "Permission denied." } }, { status: 403 });
  const failed = await loader.fetch(`${loader.baseURL}/messages`, { body: JSON.stringify(body) });
  expect(failed.status).toBe(403);
});

test.each([
  {
    name: "monthly allowance and reset",
    message: "Rate limit exceeded (limit: 1000000 tokens per month)",
    retryAfter: "7200",
    hint: /Monthly Google AI Ultra allowance reached \(resets in 2h 0m\)/,
  },
  {
    name: "monthly allowance with a short retry delay",
    message: "You've reached your monthly Google AI Ultra allowance in third-party apps.",
    retryAfter: "30",
    hint: /Learn more: https:\/\/ai\.dev\/connect$/,
  },
  {
    name: "model with zero quota",
    message: "Rate limit exceeded (limit: 0 requests per month)",
    retryAfter: null,
    hint: /gemini-4-hydrogen is not available on the Google AI Ultra plan/,
  },
  {
    name: "per-minute rate limit",
    message: "Rate limit exceeded (limit: 60 requests per minute)",
    retryAfter: "30",
    hint: /^429 Rate limit exceeded \(limit: 60 requests per minute\)$/,
  },
])("reports $name as an HTTP 429", async ({ message, retryAfter, hint }) => {
  const loader = await provider.auth.loader(async () => ({ type: "oauth", access: "test-access" }));
  let attempts = 0;
  globalThis.fetch = async () => {
    attempts++;
    return Response.json({ error: { message } }, {
      status: 429,
      headers: retryAfter === null ? {} : { "Retry-After": retryAfter },
    });
  };
  const response = await loader.fetch(`${loader.baseURL}/messages`, {
    body: JSON.stringify({ model: "gemini-4-hydrogen", messages: [{ role: "user", content: "Hi" }] }),
  });
  expect(attempts).toBe(1);
  expect(response.status).toBe(429);
  expect(response.headers.get("retry-after")).toBe(retryAfter);
  const { error } = await response.json();
  expect(error.message).toContain(message);
  expect(error.message).toMatch(hint);
  if (retryAfter === "30") expect(error.message).not.toMatch(/resets in/i);
});
