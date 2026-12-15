import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import http from "node:http";
import { PassThrough, Readable } from "node:stream";
import test from "node:test";
import plugin from "./index.mjs";

const script = await readFile(new URL("./catalog.js", import.meta.url), "utf8");

test("NovaDesk can display the bundled provider icon offline", async () => {
  const pkg = JSON.parse(await readFile(new URL("./package.json", import.meta.url), "utf8"));
  const svg = await readFile(new URL("./assets/xipu-ai.svg", import.meta.url), "utf8");
  assert.equal(pkg.novadesk.icon, "data:image/svg+xml;base64," + Buffer.from(svg.replaceAll("\r\n", "\n")).toString("base64"));
});

function catalog(host, token, fetch) {
  const state = { [btoa("__XP_JM_USER__")]: { data: { token } } };
  return vm.runInNewContext(script + "()", {
    location: { protocol: "https:", host, pathname: "/chat" },
    document: { querySelector: () => ({ __vue_app__: { config: { globalProperties: { $pinia: { state: { value: state } } } } } }) },
    btoa, URL, localStorage: { getItem: () => null }, window: { fetch }
  });
}

test("waits for a signed-in XIPU page before making a request", async () => {
  assert.equal(await catalog("example.org", "fixture", assert.fail), null);
  assert.equal(await catalog("xipuai.xjtlu.edu.cn", "", assert.fail), null);
});

test("reads the current catalog and returns only model identifiers and names", async () => {
  const output = await catalog("xipuai-xjtlu-edu-cn-s.xjtlu.edu.cn", "fixture", async (url, options) => {
    assert.equal(new URL(url).pathname, "/jmapi/api/v2/chat/configV3");
    assert.equal(options.cache, "no-store");
    assert.equal(options.headers["Jm-Token"], "fixture");
    return Response.json({ code: 0, data: { model: { chat: { list: ["one", { value: "two", label: "Two", private: true }] } } } });
  });
  assert.deepEqual(JSON.parse(JSON.stringify(output)), { models: [{ id: "one", name: "one" }, { id: "two", name: "Two" }] });
  const rejected = await catalog("xipuai.xjtlu.edu.cn", "fixture", async () => Response.json({ code: 401 }));
  assert.ok(rejected.error);
});

const endpoint = "https://xipu.invalid/v1/chat/completions";
const active = { type: "api", key: "141baa58-2855-4aed-a6ba-3a2a8f34b41b", metadata: { signedInAt: String(Date.now()) } };

test("expired and pre-upgrade profiles require sign-in before sending", async () => {
  const hooks = await plugin({});
  for (const metadata of [{}, { signedInAt: String(Date.now() - 12 * 3600_000) }]) {
    const { fetch } = await hooks.auth.loader(() => ({ ...active, metadata }));
    for (const [path, method] of [["chat/completions", "POST"], ["responses", "POST"], ["models", "GET"]]) {
      const response = await fetch("https://xipu.invalid/v1/" + path, { method });
      assert.equal(response.status, 401);
      assert.equal(response.headers.get("x-novadesk-sign-in"), "expired");
    }
  }
  assert.deepEqual(await hooks.provider.models({}, {}), {});
});

test("loader rejects unknown destinations and method mismatches before looking up the profile", async () => {
  const hooks = await plugin({});
  const { fetch } = await hooks.auth.loader(assert.fail);
  for (const [url, method] of [
    ["https://elsewhere.invalid/v1/responses", "POST"], ["https://xipu.invalid/v1/responses", "GET"],
    ["https://xipu.invalid/v1/models", "POST"], ["https://xipu.invalid/retire", "POST"]
  ]) {
    assert.equal((await fetch(url, { method })).status, 400);
  }
});

test("forwards one request and delivers the first SSE event before the upstream finishes", async t => {
  let count = 0;
  const incoming = new PassThrough();
  Object.assign(incoming, { statusCode: 200, headers: { "content-type": "text/event-stream" } });
  t.mock.method(http, "request", (options, start) => {
    count++;
    assert.equal(options.headers.authorization, "Bearer " + active.key);
    assert.equal(options.headers["x-novadesk-account"], undefined);
    assert.equal(options.path, "/v1/chat/completions");
    const request = new PassThrough();
    request.once("data", payload => assert.equal(payload.toString(), '{"stream":true}'));
    queueMicrotask(() => start(incoming));
    return request;
  });
  const hooks = await plugin({});
  const { fetch } = await hooks.auth.loader(() => active);
  const response = await fetch(endpoint, { method: "POST", body: '{"stream":true}', headers: { "x-novadesk-account": "fixture" } });
  const reader = response.body.getReader();
  incoming.write("data: first\n\n");
  assert.equal(new TextDecoder().decode((await reader.read()).value), "data: first\n\n");
  incoming.end("data: [DONE]\n\n");
  assert.equal(new TextDecoder().decode((await reader.read()).value), "data: [DONE]\n\n");
  assert.equal((await reader.read()).done, true);
  assert.equal(count, 1);
});

test("upstream auth rejection marks sign-in expired; ordinary catalog failure can use the saved list", async t => {
  const hooks = await plugin({});
  const model = { id: "fixture-model", name: "Fixture", multimodal: true };
  let code = "school_auth_required";
  t.mock.method(http, "request", (_options, start) => {
    const incoming = Readable.from([Buffer.from(JSON.stringify({ error: { code } }))], { objectMode: false });
    Object.assign(incoming, { statusCode: 502, headers: { "content-type": "application/json" } });
    queueMicrotask(() => start(incoming));
    return new PassThrough();
  });
  const { fetch } = await hooks.auth.loader(() => active);
  assert.equal((await fetch(endpoint, { method: "POST" })).status, 401);
  await assert.rejects(hooks.provider.models({}, { auth: active }), { signIn: "expired" });
  code = "school_network_error";
  const auth = { ...active, metadata: { ...active.metadata, catalog: JSON.stringify([model]), frontend: "modern" } };
  const saved = await hooks.provider.models({}, { auth });
  assert.equal(saved[model.id].name, model.name);
  assert.deepEqual(saved[model.id].capabilities.input, { text: true, image: true, pdf: true });
  assert.deepEqual(saved[model.id].also, ["@ai-sdk/openai"]);
  assert.equal(saved[Symbol.for("novadesk.fellBack")], true);
  code = "school_auth_required";
  await assert.rejects(hooks.provider.models({}, { auth }), { signIn: "expired" });
  code = "school_invalid_response";
  await assert.rejects(hooks.provider.models({}, { auth }), /catalog is unavailable/);
});

test("WebKit checks authentication before sending and distinguishes ordinary HTML errors", async () => {
  const source = await readFile(new URL("./browser/page.js", import.meta.url), "utf8");
  let requests = 0;
  let response;
  const state = { [btoa("__XP_JM_USER__")]: { data: { token: "fixture" } } };
  const factory = vm.runInNewContext(source, {
    AbortController, URL, btoa, location: new URL("https://xipuai.xjtlu.edu.cn/chat"), localStorage: { getItem: () => null },
    document: { querySelector: () => ({ __vue_app__: { config: { globalProperties: { $pinia: { state: { value: state } } } } } }) },
    window: { fetch: async (_url, options) => {
      requests++;
      assert.equal(options.method, undefined);
      return response;
    } }
  });
  const html = value => new Response(value, { headers: { "Content-Type": "text/html" } });
  for (const [reply, expected] of [
    [{ status: 200, redirected: true, url: "https://uim.xjtlu.edu.cn/login" }, "school_auth_required"],
    [html('<title>统一身份认证</title><form><input type="password"></form>'), "school_auth_required"],
    [html("<title>Maintenance</title>"), "school_invalid_response"]
  ]) {
    response = reply;
    const done = Promise.withResolvers();
    const dispatch = factory({ emit: done.resolve });
    dispatch({ type: "req", op: "chat", job: "fixture", payload: { text: "test", session_name: "test", model: "test" } });
    const event = await done.promise;
    assert.equal(event.code, expected);
    assert.equal(event.kind, "done");
  }
  assert.equal(requests, 3);
});
