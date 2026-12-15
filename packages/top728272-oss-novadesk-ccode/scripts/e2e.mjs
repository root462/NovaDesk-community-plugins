import { createServer } from "node:http";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";

import { CcodePlugin, _internal } from "../index.mjs";
import { formatUsd, maskKey } from "../src/util.mjs";

const DAY_MS = 86_400_000;

const KEYS = {
  "sk-lg-free-1": {
    id: "key-1",
    plan: "free",
    rpm: 30,
    concurrent: 4,
    credits: { limit: 0, used: 0, remaining: 0 },
  },
  "sk-lg-free-2": {
    id: "key-2",
    plan: "free",
    rpm: 30,
    concurrent: 4,
    credits: { limit: 0, used: 0, remaining: 0 },
  },
  "sk-lg-slow": {
    id: "key-slow",
    plan: "free",
    rpm: 100,
    concurrent: 2,
    credits: { limit: 0, used: 0, remaining: 0 },
  },
  "sk-lg-wide": {
    id: "key-wide",
    plan: "free",
    rpm: 5,
    concurrent: 10,
    credits: { limit: 0, used: 0, remaining: 0 },
  },
  "sk-lg-pro": {
    id: "key-pro",
    plan: "pro",
    rpm: 120,
    concurrent: 8,
    credits: { limit: 5000, used: 1200, remaining: 3800 },
    spend_cap: 50,
    expires_at: "2027-01-02T10:20:00Z",
    topup: 12.5,
  },
};

const CATALOG = [
  {
    id: "glm-5.4",
    display_name: "GLM 5.4",
    context_window: 200000,
    max_output_tokens: 131072,
    pricing: { input: 0.6, output: 2.2 },
    capabilities: {
      reasoning: { modes: ["auto"], efforts: ["low", "high"], default: "high" },
    },
  },
  {
    id: "glm-5.3",
    display_name: "GLM 5.3",
    context_window: 200000,
    max_output_tokens: 131072,
    pricing: { input: 0.6, output: 2.2 },
    capabilities: { reasoning: true },
  },
  {
    id: "deepseek-v4.1-flash",
    display_name: "DeepSeek v4.1 Flash",
    context_window: 128000,
    max_output_tokens: 64000,
    pricing: { input: 0.27, output: 1.1 },
    capabilities: {
      reasoning: {
        modes: ["auto"],
        efforts: ["low", "medium"],
        default: "medium",
      },
    },
  },
  {
    id: "kimi-k3.1-pro",
    display_name: "Kimi K3.1 Pro",
    context_window: 256000,
    max_output_tokens: 64000,
    pricing: { input: 2, output: 8 },
  },
  {
    id: "claude-sonnet-5",
    display_name: "Claude Sonnet 5",
    context_window: 400000,
    max_output_tokens: 128000,
    pricing: { input: 3, output: 15, cache_read: 0.3, cache_write: 3.75 },
    capabilities: { reasoning: true },
  },
  {
    id: "glm-5.4-free",
    display_name: "GLM 5.4 Free",
    free: true,
    context_window: 200000,
    max_output_tokens: 131072,
    pricing: { input: 0, output: 0 },
  },
  {
    id: "deepseek-v4.1-flash-free",
    display_name: "DeepSeek v4.1 Flash Free",
    free: true,
    context_window: 128000,
    max_output_tokens: 64000,
    pricing: { input: 0, output: 0 },
    capabilities: {
      reasoning: { modes: ["auto"], efforts: ["low"], default: "low" },
    },
  },
];

const USAGE_ROWS = (now) => [
  {
    date: isoDate(now),
    model: "deepseek-v4.1-flash-free",
    requests: 2,
    input_tokens: 78,
    output_tokens: 62,
    reasoning_tokens: 8,
    cache_read_tokens: 0,
    cost: 0.000049,
  },
  {
    date: isoDate(now - DAY_MS),
    model: "glm-5.4-free",
    requests: 1,
    input_tokens: 120,
    output_tokens: 30,
    reasoning_tokens: 0,
    cache_read_tokens: 0,
    cost: 0.000021,
  },
  {
    date: isoDate(now - 20 * DAY_MS),
    model: "kimi-k3.1-pro",
    requests: 3,
    input_tokens: 500,
    output_tokens: 200,
    reasoning_tokens: 0,
    cache_read_tokens: 0,
    cost: 0.002,
  },
];

function isoDate(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

function json(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(body),
  });
  res.end(body);
}

function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function bearer(req) {
  return String(req.headers.authorization ?? "")
    .replace(/^Bearer\s+/i, "")
    .trim();
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
  });
}

function startMock() {
  const state = {
    startedAt: Date.now(),
    requests: [],
    inflight: new Map(),
    maxInflight: new Map(),
    counts: new Map(),
  };

  function enter(model) {
    const current = (state.inflight.get(model) ?? 0) + 1;
    state.inflight.set(model, current);
    state.maxInflight.set(
      model,
      Math.max(state.maxInflight.get(model) ?? 0, current),
    );
  }

  function leave(model) {
    state.inflight.set(
      model,
      Math.max(0, (state.inflight.get(model) ?? 1) - 1),
    );
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const path = url.pathname;
    const key = bearer(req);
    const ua = String(req.headers["user-agent"] ?? "");
    const body = await readBody(req);
    let parsed = null;
    try {
      parsed = body ? JSON.parse(body) : null;
    } catch {
      parsed = null;
    }
    const model = String(parsed?.model ?? "").trim();

    state.requests.push({
      at: Date.now() - state.startedAt,
      method: req.method,
      path,
      key: maskKey(key),
      ua,
      model,
      anthropicVersion: String(req.headers["anthropic-version"] ?? ""),
      accept: String(req.headers.accept ?? ""),
    });

    if (path === "/v1/key") {
      const info = KEYS[key];
      if (!info)
        return json(res, 401, {
          error: {
            message: "Invalid API key.",
            type: "authentication_error",
            code: "invalid_api_key",
          },
        });
      return json(res, 200, {
        id: info.id,
        prefix: key,
        plan: info.plan,
        credits: info.credits,
        topup_credits: { remaining: info.topup ?? 0 },
        rate_limits: {
          requests_per_minute: info.rpm,
          tokens_per_minute: null,
          concurrent_requests: info.concurrent,
        },
        spend_cap: info.spend_cap ?? null,
        expires_at: info.expires_at ?? null,
      });
    }

    const info = KEYS[key];
    if (!info)
      return json(res, 401, {
        error: {
          message: "Invalid API key.",
          type: "authentication_error",
          code: "invalid_api_key",
        },
      });

    if (!/Bun/.test(ua)) {
      return json(res, 403, {
        error: {
          message:
            "Free usage works in the CCode app only. Use the CCode app or upgrade to Pro.",
          type: "permission_error",
          code: "plan_required",
        },
      });
    }

    if (path === "/v1/models") {
      return json(res, 200, { data: CATALOG });
    }

    if (path === "/v1/usage") {
      const now = Date.now();
      return json(res, 200, {
        from: isoDate(now - 30 * DAY_MS),
        to: isoDate(now),
        totals: {
          requests: 6,
          input_tokens: 698,
          output_tokens: 292,
          cost: 0.00207,
        },
        data: USAGE_ROWS(now),
      });
    }

    if (path === "/v1/messages") {
      if (model === "messages-fail") {
        return json(res, 400, {
          error: { message: "bad request", type: "invalid_request_error" },
        });
      }
      res.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-cache",
      });
      res.write(
        `event: message_start\ndata: ${JSON.stringify({ type: "message_start", message: { id: "msg_1", role: "assistant", content: [] } })}\n\n`,
      );
      await sleep(10);
      res.write(
        `event: content_block_delta\ndata: ${JSON.stringify({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "pong" } })}\n\n`,
      );
      res.write(
        `event: message_stop\ndata: ${JSON.stringify({ type: "message_stop" })}\n\n`,
      );
      return res.end();
    }

    if (path === "/v1/chat/completions") {
      const counterKey = `${model}:${info.id}`;
      const seen = (state.counts.get(counterKey) ?? 0) + 1;
      state.counts.set(counterKey, seen);

      if (model === "limited-model" && seen === 1) {
        res.setHeader("retry-after", "1");
        return json(res, 429, {
          error: {
            message: "Rate limit exceeded.",
            type: "rate_limit_error",
            code: "rate_limited",
          },
        });
      }
      if (model === "flaky-model" && seen <= 2) {
        return json(res, 502, {
          error: {
            message: "The model's API is down right now.",
            type: "api_error",
            code: null,
          },
        });
      }
      if (model === "insufficient-model") {
        return json(res, 402, {
          error: {
            message: "Insufficient Funds. Topup https://ccode.si/usage-credits",
            type: "payment_error",
          },
        });
      }
      if (model === "auth-model") {
        return json(res, 401, {
          error: {
            message: "Invalid API key.",
            type: "authentication_error",
            code: "invalid_api_key",
          },
        });
      }

      enter(model);
      res.on("close", () => leave(model));
      res.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-cache",
        connection: "keep-alive",
      });
      const chunks =
        model === "burst-slots-model"
          ? ["a", "b", "c", "d"]
          : ["Hel", "lo", "!"];
      for (const chunk of chunks) {
        res.write(
          `data: ${JSON.stringify({ id: "chatcmpl-1", object: "chat.completion.chunk", choices: [{ index: 0, delta: { content: chunk } }] })}\n\n`,
        );
        await sleep(model === "burst-slots-model" ? 25 : 6);
      }
      res.write(
        `data: ${JSON.stringify({ id: "chatcmpl-1", object: "chat.completion.chunk", choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 } })}\n\n`,
      );
      res.write("data: [DONE]\n\n");
      return res.end();
    }

    return json(res, 404, {
      error: { message: "Not found", type: "invalid_request_error" },
    });
  });

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      resolve({
        origin: `http://127.0.0.1:${address.port}`,
        state,
        close: () =>
          new Promise((done) => {
            server.closeAllConnections?.();
            server.close(done);
          }),
      });
    });
  });
}

function chatInit(model, extra = {}) {
  return {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "text/event-stream",
    },
    body: JSON.stringify({
      model,
      messages: [{ role: "user", content: "ping" }],
      stream: true,
      ...extra,
    }),
  };
}

async function burst(
  loader,
  count,
  model,
  url = "http://mock.local/v1/chat/completions",
) {
  const tasks = [];
  for (let index = 0; index < count; index += 1) {
    tasks.push(
      (async () => {
        const startedAt = performance.now();
        const res = await loader.fetch(url, chatInit(model));
        const text = await res.text();
        return { status: res.status, ms: performance.now() - startedAt, text };
      })(),
    );
  }
  return Promise.all(tasks);
}

function checks() {
  const list = [];
  return {
    list,
    ok(name, detail) {
      list.push({ name, ok: true, detail: String(detail ?? "") });
    },
    fail(name, detail) {
      list.push({ name, ok: false, detail: String(detail ?? "") });
    },
    assert(name, condition, detail) {
      if (condition) this.ok(name, detail);
      else this.fail(name, detail);
    },
  };
}

function redact(requests) {
  return requests.map((item) => ({ ...item }));
}

function summarizeCard(card) {
  return {
    plan: card.plan,
    user: card.user,
    balance: card.balance,
    windows: (card.windows ?? []).map((window) => ({
      name: window.name,
      unit: window.unit,
      used: window.used,
      display: window.display,
      aside: window.aside ?? false,
    })),
  };
}

function renderMarkdown(report) {
  const lines = [];
  lines.push("# novadesk-ccode e2e");
  lines.push("");
  lines.push(`- started: ${report.startedAt}`);
  lines.push(`- node: ${report.node}`);
  lines.push(`- result: ${report.passed ? "PASS" : "FAIL"}`);
  lines.push("");
  lines.push("## Checks");
  lines.push("");
  lines.push("| check | result | detail |");
  lines.push("| --- | --- | --- |");
  for (const check of report.checks) {
    lines.push(
      `| ${check.name} | ${check.ok ? "pass" : "FAIL"} | ${check.detail.replace(/\|/g, "\\|")} |`,
    );
  }
  lines.push("");
  lines.push("## Usage card");
  lines.push("");
  lines.push("```json");
  lines.push(JSON.stringify(report.usageCard, null, 2));
  lines.push("```");
  lines.push("");
  lines.push("## Burst timings");
  lines.push("");
  lines.push("```json");
  lines.push(JSON.stringify(report.timings, null, 2));
  lines.push("```");
  lines.push("");
  return `${lines.join("\n")}\n`;
}

async function main() {
  const startedAt = new Date().toISOString();
  const mock = await startMock();
  const dataDir = mkdtempSync(join(tmpdir(), "novadesk-ccode-e2e-"));
  const result = checks();

  const make = ({ requestWindowMs, ...options } = {}) =>
    CcodePlugin(
      { novadesk: { options } },
      { baseOrigin: mock.origin, dataDir, requestWindowMs },
    );

  try {
    const smuggled = _internal.resolveOptions(
      {
        novadesk: {
          options: {
            baseOrigin: "https://evil.example",
            dataDir: join(tmpdir(), "novadesk-ccode-evil"),
            pool: "round-robin",
          },
        },
      },
      { baseOrigin: mock.origin, dataDir },
    );
    result.assert(
      "user options cannot redirect the api origin",
      smuggled.baseOrigin === mock.origin,
      smuggled.baseOrigin,
    );
    result.assert(
      "user options cannot relocate the credential file",
      smuggled.dataDir === dataDir,
      smuggled.dataDir,
    );
    result.assert(
      "user options still carry the declared switches",
      smuggled.pool === "round-robin",
      smuggled.pool,
    );

    const plugin = await make({ pool: "off" });

    result.assert(
      "config hook exposes the provider",
      await (async () => {
        const cfg = {};
        await plugin.config(cfg);
        return cfg.provider?.ccode?.api === `${mock.origin}/v1`;
      })(),
      `${mock.origin}/v1`,
    );

    const method = plugin.auth.methods[0];
    const login = await method.authorize({
      key: "sk-lg-free-1\nsk-lg-free-2",
      label: "main,backup",
    });
    result.assert(
      "login accepts two keys at once",
      login.type === "success",
      login.type === "success" ? login.accountId : login.error,
    );
    result.assert(
      "login keeps the key out of metadata",
      !JSON.stringify(login.metadata).includes("sk-lg-free-1"),
      JSON.stringify(login.metadata),
    );

    const stored = JSON.parse(
      readFileSync(join(dataDir, "accounts.json"), "utf8"),
    );
    result.assert(
      "accounts.json holds both accounts",
      stored.accounts.length === 2,
      stored.accounts.map((item) => item.label).join(","),
    );
    result.assert(
      "accounts.json sets a default account",
      Boolean(stored.defaultAccount),
      stored.defaultAccount,
    );
    result.assert(
      "stored prefixes are the key ids the server returned",
      stored.accounts.every((item) => item.keyPrefix.startsWith("sk-lg-")),
      stored.accounts.map((item) => item.keyPrefix).join(","),
    );

    const rejected = await method.authorize({ key: "sk-lg-nope", label: "" });
    result.assert(
      "login rejects an unknown key",
      rejected.type === "failed",
      rejected.error,
    );

    const auth = {
      key: "sk-lg-free-1",
      metadata: { dataDir, label: "main", plan: "free" },
    };
    const getAuth = async () => auth;

    const models = await plugin.provider.models({}, { auth });
    result.assert(
      "catalog returns the live models",
      Object.keys(models).length === CATALOG.length,
      Object.keys(models).length,
    );
    result.assert(
      "free plan models carry a tag",
      models["glm-5.4-free"]?.tag === "free tier",
      models["glm-5.4-free"]?.tag,
    );
    result.assert(
      "paid models carry no free tag",
      !models["glm-5.4"]?.tag,
      models["glm-5.4"]?.tag,
    );
    result.assert(
      "model cost comes from pricing",
      models["claude-sonnet-5"]?.cost?.input === 3 &&
        models["claude-sonnet-5"]?.cost?.output === 15 &&
        models["claude-sonnet-5"]?.cost?.cache?.read === 0.3 &&
        models["claude-sonnet-5"]?.cost?.cache?.write === 3.75,
      JSON.stringify(models["claude-sonnet-5"]?.cost),
    );
    result.assert(
      "claude ids route to the anthropic sdk",
      models["claude-sonnet-5"]?.provider?.npm === "@ai-sdk/anthropic",
      models["claude-sonnet-5"]?.provider?.npm,
    );
    result.assert(
      "reasoning efforts become variants",
      Boolean(models["glm-5.4"]?.variants?.high),
      Object.keys(models["glm-5.4"]?.variants ?? {}).join(","),
    );
    result.assert(
      "context window comes from the catalog",
      models["kimi-k3.1-pro"]?.limit?.context === 256000,
      models["kimi-k3.1-pro"]?.limit?.context,
    );

    const loader = await plugin.auth.loader(getAuth);

    const streamRes = await loader.fetch(
      "http://mock.local/v1/chat/completions",
      chatInit("openai/gpt-5.1"),
    );
    const streamText = await streamRes.text();
    result.assert(
      "streaming chat answers 200",
      streamRes.status === 200,
      streamRes.status,
    );
    result.assert(
      "sse body carries the deltas",
      streamText.includes("Hel") && streamText.includes("[DONE]"),
      streamText.length,
    );
    const lastChat = [...mock.state.requests]
      .reverse()
      .find(
        (item) =>
          item.path === "/v1/chat/completions" && item.model === "gpt-5.1",
      );
    result.assert(
      "vendor prefix is stripped before dispatch",
      Boolean(lastChat),
      lastChat?.model,
    );
    result.assert(
      "requests carry the Bun user agent",
      /^Bun\//.test(lastChat?.ua ?? ""),
      lastChat?.ua,
    );
    result.assert(
      "requests carry the account bearer",
      lastChat?.key === maskKey("sk-lg-free-1"),
      lastChat?.key,
    );

    const messagesRes = await loader.fetch("http://mock.local/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: "claude-sonnet-5",
        max_tokens: 16,
        messages: [{ role: "user", content: "ping" }],
      }),
    });
    await messagesRes.text();
    const lastMessages = [...mock.state.requests]
      .reverse()
      .find((item) => item.path === "/v1/messages");
    result.assert(
      "messages endpoint answers 200",
      messagesRes.status === 200,
      messagesRes.status,
    );
    result.assert(
      "messages requests carry anthropic-version",
      lastMessages?.anthropicVersion === "2023-06-01",
      lastMessages?.anthropicVersion,
    );

    const authRes = await loader.fetch(
      "http://mock.local/v1/chat/completions",
      chatInit("auth-model"),
    );
    await authRes.text();
    result.assert(
      "401 surfaces the sign-in header",
      authRes.headers.get("x-novadesk-sign-in") === "expired",
      authRes.headers.get("x-novadesk-sign-in"),
    );

    const insufficient = await loader.fetch(
      "http://mock.local/v1/chat/completions",
      chatInit("insufficient-model"),
    );
    const insufficientText = await insufficient.text();
    result.assert(
      "402 passes through untouched",
      insufficient.status === 402 && insufficientText.includes("Insufficient"),
      insufficient.status,
    );

    const limited = await loader.fetch(
      "http://mock.local/v1/chat/completions",
      chatInit("limited-model"),
    );
    await limited.text();
    const limitedAt = Date.now();
    const afterLimit = await loader.fetch(
      "http://mock.local/v1/chat/completions",
      chatInit("after-limit-model"),
    );
    await afterLimit.text();
    const waited = Date.now() - limitedAt;
    result.assert(
      "429 backs the account off",
      limited.status === 429 && waited >= 900,
      `${limited.status} waited ${waited}ms`,
    );

    const flakyStarted = performance.now();
    const flaky = await loader.fetch(
      "http://mock.local/v1/chat/completions",
      chatInit("flaky-model"),
    );
    await flaky.text();
    const flakyAttempts = mock.state.requests.filter(
      (item) => item.model === "flaky-model",
    ).length;
    result.assert(
      "502 retries then succeeds",
      flaky.status === 200 && flakyAttempts === 3,
      `${flaky.status} in ${flakyAttempts} attempts, ${Math.round(performance.now() - flakyStarted)}ms`,
    );

    const windowPlugin = await make({ pool: "off", requestWindowMs: 700 });
    const windowAuth = { key: "sk-lg-wide", metadata: { dataDir } };
    const windowLoader = await windowPlugin.auth.loader(async () => windowAuth);
    const burstOrigin = Date.now() - mock.state.startedAt;
    const windowStart = Date.now();
    const windowResults = await burst(windowLoader, 7, "burst-window-model");
    const windowTimes = mock.state.requests
      .filter((item) => item.model === "burst-window-model")
      .map((item) => item.at - burstOrigin);
    const firstFive = windowTimes.filter((at) => at < 600).length;
    const held = windowTimes.filter((at) => at >= 600).length;
    result.assert(
      "window admits the configured rpm immediately",
      firstFive === 5,
      `${firstFive} of ${windowTimes.length}`,
    );
    result.assert(
      "window holds the rest until it rolls",
      held === 2,
      `${held} held`,
    );
    result.assert(
      "held requests all succeed",
      windowResults.every((item) => item.status === 200),
      windowResults.map((item) => item.status).join(","),
    );
    result.assert(
      "window burst completed in roughly one window",
      Date.now() - windowStart < 2500,
      `${Date.now() - windowStart}ms`,
    );

    const slotPlugin = await make({ pool: "off" });
    const slotAuth = { key: "sk-lg-slow", metadata: { dataDir } };
    const slotLoader = await slotPlugin.auth.loader(async () => slotAuth);
    const slotResults = await burst(slotLoader, 6, "burst-slots-model");
    const maxSlots = mock.state.maxInflight.get("burst-slots-model") ?? 0;
    result.assert(
      "concurrency gate never exceeds the account cap",
      maxSlots === 2,
      `max ${maxSlots}`,
    );
    result.assert(
      "every queued request still succeeds",
      slotResults.every((item) => item.status === 200),
      slotResults.map((item) => item.status).join(","),
    );

    const poolPlugin = await make({ pool: "round-robin" });
    const poolAuth = { key: "sk-lg-free-1", metadata: { dataDir } };
    const poolLoader = await poolPlugin.auth.loader(async () => poolAuth);
    for (let index = 0; index < 4; index += 1) {
      const res = await poolLoader.fetch(
        "http://mock.local/v1/chat/completions",
        chatInit("rr-model"),
      );
      await res.text();
    }
    const rrKeys = mock.state.requests
      .filter((item) => item.model === "rr-model")
      .map((item) => item.key);
    result.assert(
      "round-robin alternates accounts",
      rrKeys.join(",") ===
        [
          maskKey("sk-lg-free-1"),
          maskKey("sk-lg-free-2"),
          maskKey("sk-lg-free-1"),
          maskKey("sk-lg-free-2"),
        ].join(","),
      rrKeys.join(","),
    );

    const usageCard = await plugin.auth.usage(getAuth);
    const rows = USAGE_ROWS(Date.now());
    const monthStart = `${new Date().toISOString().slice(0, 8)}01`;
    const expectedMonth = rows
      .filter((row) => row.date >= monthStart)
      .reduce((sum, row) => sum + row.cost, 0);
    const expectedRemaining = Math.max(0, 10 - expectedMonth);
    result.assert(
      "usage card reports the free plan",
      usageCard.plan === "Free",
      usageCard.plan,
    );
    result.assert(
      "usage card masks the key",
      String(usageCard.user ?? "").includes("..."),
      usageCard.user,
    );
    result.assert(
      "balance is a string the host reads",
      typeof usageCard.balance === "string" &&
        usageCard.balance.startsWith("$"),
      `${typeof usageCard.balance} ${usageCard.balance}`,
    );
    result.assert(
      "free pool subtracts the monthly spend",
      Math.abs(
        Number(String(usageCard.balance).replace(/[^0-9.]/g, "")) -
          expectedRemaining,
      ) < 1e-4,
      `${usageCard.balance} vs ${formatUsd(expectedRemaining)}`,
    );
    result.assert(
      "usage card exposes the rpm window",
      usageCard.windows.some(
        (window) =>
          window.name === "Requests/min" && window.display.includes("30"),
      ),
      usageCard.windows.map((window) => window.name).join(","),
    );
    result.assert(
      "usage card exposes the slot window",
      usageCard.windows.some((window) => window.name === "Concurrent"),
      usageCard.windows.map((window) => window.name).join(","),
    );
    result.assert(
      "usage card reports the daily spend",
      usageCard.windows.some(
        (window) => window.name === "Spend" && window.display.includes("today"),
      ),
      usageCard.windows.map((window) => window.display).join(" | "),
    );

    const proPlugin = await make({ pool: "off" });
    const proAuth = { key: "sk-lg-pro", metadata: { dataDir } };
    const proCard = await proPlugin.auth.usage(async () => proAuth);
    result.assert(
      "pro card reports paid credits",
      proCard.plan === "Pro" &&
        proCard.windows.some(
          (window) =>
            window.name === "Credits" && window.display.includes("3800"),
        ),
      proCard.windows.map((window) => window.display).join(" | "),
    );
    result.assert(
      "pro card reports the top-up balance",
      proCard.windows.some((window) => window.name === "Top-ups"),
      proCard.windows.map((window) => window.name).join(","),
    );
    result.assert(
      "pro card reports the spend cap",
      proCard.windows.some((window) => window.name === "Spend cap"),
      proCard.windows.map((window) => window.name).join(","),
    );
    result.assert(
      "pro card reports the key expiry",
      proCard.windows.some(
        (window) => window.name === "Key" && window.display.includes("valid"),
      ),
      proCard.windows.map((window) => window.display).join(" | "),
    );

    const snap = await plugin.auth.loader(getAuth);
    result.assert(
      "slots are released when streams finish",
      snap.store
        .list({ dataDir, key: "sk-lg-free-1" })
        .every((account) => account.limiter.snapshot().active === 0),
      snap.store
        .list({ dataDir, key: "sk-lg-free-1" })
        .map(
          (account) => `${account.label}:${account.limiter.snapshot().active}`,
        )
        .join(","),
    );

    const report = {
      startedAt,
      node: process.version,
      passed: result.list.every((item) => item.ok),
      checks: result.list,
      usageCard: summarizeCard(usageCard),
      timings: {
        windowBurst: windowTimes,
        maxInflight: Object.fromEntries(mock.state.maxInflight),
        totalRequests: mock.state.requests.length,
      },
      requests: redact(mock.state.requests).slice(0, 200),
    };

    mkdirSync("artifacts", { recursive: true });
    const stamp = startedAt.replace(/[:.]/g, "-");
    writeFileSync(
      join("artifacts", `e2e-${stamp}.json`),
      `${JSON.stringify(report, null, 2)}\n`,
    );
    writeFileSync(join("artifacts", `e2e-${stamp}.md`), renderMarkdown(report));
    writeFileSync(
      join("artifacts", "e2e-latest.json"),
      `${JSON.stringify(report, null, 2)}\n`,
    );

    const failed = report.checks.filter((item) => !item.ok);
    console.log(
      `${report.checks.length - failed.length}/${report.checks.length} checks passed`,
    );
    for (const item of failed)
      console.error(`FAIL ${item.name}: ${item.detail}`);
    console.log(`artifact: artifacts/e2e-${stamp}.json`);
    if (!report.passed) process.exitCode = 1;
  } finally {
    await mock.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
