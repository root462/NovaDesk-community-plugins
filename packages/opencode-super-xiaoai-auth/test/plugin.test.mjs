import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { SuperXiaoaiPlugin } from "../index.mjs";

const SESSION = {
  userId: "u1",
  cUserId: "c1",
  passToken: "pass",
  serviceToken: "svc",
  deviceId: "pc_deadbeef",
  refreshedAt: Date.now(),
};

const asAuth = (key = JSON.stringify(SESSION)) => ({ type: "api", key });

const chunk = (delta, extra = {}) =>
  `data: ${JSON.stringify({
    id: "c1",
    object: "chat.completion.chunk",
    created: 1,
    model: "mimo-v2.6-pro",
    choices: [{ index: 0, delta, finish_reason: null }],
    ...extra,
  })}\n\n`;

let seen = [];
let upstream;

beforeAll(() => {
  upstream = Bun.serve({
    port: 0,
    async fetch(req) {
      const body = await req.text();
      seen.push({
        url: req.url,
        headers: Object.fromEntries(req.headers),
        body,
      });
      const wantStream = JSON.parse(body)?.stream === true;
      if (!wantStream) {
        return new Response(
          JSON.stringify({
            id: "c1",
            object: "chat.completion",
            created: 1,
            model: "mimo-v2.6-pro",
            choices: [
              {
                index: 0,
                message: { role: "assistant", content: "收到" },
                finish_reason: "stop",
              },
            ],
            usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 },
          }),
          { headers: { "content-type": "application/json" } },
        );
      }
      const sse = [
        chunk({ role: "assistant", reasoning_content: "想" }),
        chunk({
          tool_calls: [
            {
              index: 0,
              id: "call_1",
              type: "function",
              function: { name: "read_file", arguments: '{"pa' },
            },
          ],
        }),
        chunk({
          tool_calls: [{ index: 0, function: { arguments: 'th":"a"}' } }],
        }),
        chunk({ content: "收" }),
        chunk({ content: "到" }),
        `data: ${JSON.stringify({
          id: "c1",
          choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
          usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 },
        })}\n\n`,
        "data: [DONE]\n\n",
      ].join("");
      return new Response(sse, {
        headers: { "content-type": "text/event-stream" },
      });
    },
  });
});

afterAll(() => upstream.stop(true));

async function loaderFor(auth) {
  const hooks = await SuperXiaoaiPlugin({
    client: { auth: { set: async () => ({}) } },
    directory: "/tmp/novadesk-super-xiaoai-test",
  });
  return hooks.auth.loader(async () => auth);
}

const target = (path = "/chat/completions") =>
  `http://127.0.0.1:${upstream.port}${path}`;

describe("hooks", () => {
  test("declares the provider and its models", async () => {
    const hooks = await SuperXiaoaiPlugin({ client: {}, directory: "/tmp" });
    const cfg = { provider: {} };
    await hooks.config(cfg);
    const p = cfg.provider["super-xiaoai"];
    expect(p.npm).toBe("@ai-sdk/openai-compatible");
    expect(p.api).toBe("https://api.miclaw.xiaomi.net/osbot/pc/llm/v2");
    expect(Object.keys(p.models).length).toBe(13);
    expect(p.models["mimo-v2.6-pro-ultraspeed"].id).toBe(
      "xiaomi/mimo-v2.6-pro-ultraspeed",
    );
  });

  test("keeps models the user configured in plugins.json", async () => {
    const hooks = await SuperXiaoaiPlugin({ client: {}, directory: "/tmp" });
    const cfg = {
      provider: { "super-xiaoai": { models: { mine: { name: "Mine" } } } },
    };
    await hooks.config(cfg);
    expect(cfg.provider["super-xiaoai"].models.mine).toEqual({ name: "Mine" });
    expect(cfg.provider["super-xiaoai"].models["mimo-v2.6-pro"]).toBeDefined();
  });

  test("without an account the loader refuses instead of letting requests through", async () => {
    for (const auth of [undefined, { type: "oauth", access: "x" }]) {
      const loader = await loaderFor(auth);
      // Falling back to plain fetch would hit the default base URL with no
      // cookie; the caller must see "sign in first" instead.
      expect(loader.baseURL).toBe(
        "https://api.miclaw.xiaomi.net/osbot/pc/llm/v2",
      );
      const res = await loader.fetch("https://api.miclaw.xiaomi.net/x", {
        method: "POST",
      });
      expect(res.status).toBe(401);
      expect(res.headers.get("x-novadesk-sign-in")).toBe("expired");
      expect((await res.json()).error.message).toContain("尚未登录");
    }
  });
});

describe("fetch", () => {
  test("forces streaming upstream and folds it back for a non-streaming caller", async () => {
    const loader = await loaderFor(asAuth());
    const res = await loader.fetch(target(), {
      method: "POST",
      headers: {
        authorization: "Bearer ignored",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: "xiaomi/mimo-v2.6-pro",
        stream: false,
        messages: [],
      }),
    });
    const body = await res.json();
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(body.object).toBe("chat.completion");
    expect(body.choices[0].message.content).toBe("收到");
    expect(body.choices[0].message.reasoning_content).toBe("想");
    expect(body.choices[0].finish_reason).toBe("stop");
    expect(body.usage.total_tokens).toBe(5);
    // The tool call was split across three frames and must come back whole.
    expect(body.choices[0].message.tool_calls[0]).toEqual({
      id: "call_1",
      type: "function",
      function: { name: "read_file", arguments: '{"path":"a"}' },
    });
    expect(JSON.parse(seen.at(-1).body).stream).toBe(true);
  });

  test("passes a streaming answer through", async () => {
    const loader = await loaderFor(asAuth());
    const res = await loader.fetch(target(), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "m", stream: true, messages: [] }),
    });
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const frames = (await res.text())
      .split("\n\n")
      .filter((f) => f.startsWith("data:"));
    expect(frames.at(-1)).toBe("data: [DONE]");
  });

  test("authenticates by cookie and drops the gateway's bearer header", async () => {
    const loader = await loaderFor(asAuth());
    await loader.fetch(target(), {
      method: "POST",
      headers: {
        authorization: "Bearer gateway-key",
        "content-type": "application/json",
      },
      body: JSON.stringify({ model: "m", stream: true, messages: [] }),
    });
    const last = seen.at(-1);
    expect(last.headers.authorization).toBeUndefined();
    expect(last.headers.cookie).toBe("cUserId=c1; userId=u1; serviceToken=svc");
    expect(last.headers["user-agent"]).toBe("node");
    const url = new URL(last.url);
    expect(url.searchParams.get("bizId")).toBe("xiaoai_pc");
    expect(url.searchParams.get("isFirstQuery")).toBe("false");
  });

  test("adds the billing query to the /responses path too", async () => {
    const loader = await loaderFor(asAuth());
    await loader.fetch(target("/responses"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "m", stream: true, input: "hi" }),
    });
    const url = new URL(seen.at(-1).url);
    expect(url.pathname).toBe("/responses");
    expect(url.searchParams.get("bizId")).toBe("xiaoai_pc");
  });

  test("marks the account when a 401 survives a re-mint", async () => {
    // Always-rejecting server, and a session with no passToken, so the re-mint
    // cannot rescue it either.
    const denial = Bun.serve({
      port: 0,
      fetch: () => new Response("no", { status: 401 }),
    });
    try {
      const loader = await loaderFor(
        asAuth(JSON.stringify({ ...SESSION, passToken: "", refreshedAt: 0 })),
      );
      const res = await loader.fetch(
        `http://127.0.0.1:${denial.port}/chat/completions`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ model: "m", stream: true, messages: [] }),
        },
      );
      expect(res.status).toBe(401);
      expect(res.headers.get("x-novadesk-sign-in")).toBe("expired");
    } finally {
      denial.stop(true);
    }
  });
});

describe("foldSSE edge cases", () => {
  const session = { ...SESSION };

  async function foldWith(sseBody) {
    const server = Bun.serve({
      port: 0,
      fetch: () =>
        new Response(sseBody, {
          headers: { "content-type": "text/event-stream" },
        }),
    });
    try {
      const hooks = await SuperXiaoaiPlugin({
        client: { auth: { set: async () => ({}) } },
        directory: "/tmp/novadesk-super-xiaoai-fold",
      });
      const loader = await hooks.auth.loader(async () => ({
        type: "api",
        key: JSON.stringify(session),
      }));
      const res = await loader.fetch(
        `http://127.0.0.1:${server.port}/chat/completions`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ model: "m", stream: false, messages: [] }),
        },
      );
      return await res.json();
    } finally {
      server.stop(true);
    }
  }

  // A stream that closes without the trailing blank line still carries its
  // final frame; dropping it truncated the reply and lost the usage.
  test("keeps the last frame when the stream ends without a blank line", async () => {
    const body =
      `data: ${JSON.stringify({ id: "c", choices: [{ index: 0, delta: { content: "A" } }] })}\n\n` +
      `data: ${JSON.stringify({ id: "c", choices: [{ index: 0, delta: { content: "B" }, finish_reason: "stop" }], usage: { total_tokens: 2 } })}`;
    const json = await foldWith(body);
    expect(json.choices[0].message.content).toBe("AB");
    expect(json.usage.total_tokens).toBe(2);
  });

  test("carries delta keys the folder does not handle by hand", async () => {
    const body =
      `data: ${JSON.stringify({ id: "c", choices: [{ index: 0, delta: { refusal: "no", function_call: { name: "f", arguments: "{}" } } }] })}\n\n` +
      "data: [DONE]\n\n";
    const json = await foldWith(body);
    expect(json.choices[0].message.refusal).toBe("no");
    expect(json.choices[0].message.function_call.name).toBe("f");
  });
});

describe("Request input", () => {
  // AI SDK builds a Request and passes it alone; losing its method/body would
  // send an empty GET upstream.
  test("takes method and body from a Request", async () => {
    let seen;
    const server = Bun.serve({
      port: 0,
      async fetch(req) {
        seen = { method: req.method, body: await req.text() };
        return new Response(
          `data: ${JSON.stringify({ id: "c", choices: [{ index: 0, delta: { content: "ok" }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`,
          { headers: { "content-type": "text/event-stream" } },
        );
      },
    });
    try {
      const hooks = await SuperXiaoaiPlugin({
        client: { auth: { set: async () => ({}) } },
        directory: "/tmp/novadesk-super-xiaoai-req",
      });
      const loader = await hooks.auth.loader(async () => ({
        type: "api",
        key: JSON.stringify(SESSION),
      }));
      const req = new Request(
        `http://127.0.0.1:${server.port}/chat/completions`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ model: "m", stream: false, messages: [] }),
        },
      );
      const res = await loader.fetch(req);
      expect(JSON.parse(await res.text()).choices[0].message.content).toBe(
        "ok",
      );
      expect(seen.method).toBe("POST");
      expect(seen.body).toContain('"model":"m"');
    } finally {
      server.stop(true);
    }
  });
});

describe("model alias canonicalization", () => {
  test("rewrites short model keys to provider-qualified ids before sending upstream", async () => {
    let seenBody;
    const server = Bun.serve({
      port: 0,
      async fetch(req) {
        seenBody = JSON.parse(await req.text());
        return new Response(
          `data: ${JSON.stringify({ id: "c", choices: [{ index: 0, delta: { content: "ok" }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`,
          { headers: { "content-type": "text/event-stream" } },
        );
      },
    });
    try {
      const hooks = await SuperXiaoaiPlugin({
        client: { auth: { set: async () => ({}) } },
        directory: "/tmp/novadesk-super-xiaoai-canon",
      });
      const loader = await hooks.auth.loader(async () => ({
        type: "api",
        key: JSON.stringify(SESSION),
      }));
      const res = await loader.fetch(
        `http://127.0.0.1:${server.port}/chat/completions`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            model: "mimo-v2.6-pro",
            stream: false,
            messages: [],
          }),
        },
      );
      expect(res.status).toBe(200);
      expect(seenBody.model).toBe("xiaomi/mimo-v2.6-pro");
    } finally {
      server.stop(true);
    }
  });
});
