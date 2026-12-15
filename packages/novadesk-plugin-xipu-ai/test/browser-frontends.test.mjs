import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const [catalogSource, pageSource] = await Promise.all(["../catalog.js", "../browser/page.js"].map(file =>
  readFile(new URL(file, import.meta.url), "utf8")));
const host = "xipuai.xjtlu.edu.cn";
const baseName = "XIPU AI (NovaDesk)";
const userKey = btoa("__XP_JM_USER__");
const langKey = btoa("__XP_JM_LANG__");
const fixtures = [
  {
    frontend: "v3", path: "/v3/chat", catalogPath: "/jmapi/api/chat/config", sendPath: "/jmapi/api/chat/completions",
    token: "fixture-v3", state: { user: { token: "fixture-v3" } }, sessionID: 17, name: "XIPU AI (NovaDesk v3)",
    catalog: list => ({ code: 0, data: { models: list } }), row: { model: "model-b", alias: "Model B", multimodal: 1 },
  },
  {
    frontend: "modern", path: "/chat", catalogPath: "/jmapi/api/v2/chat/configV3", sendPath: "/jmapi/api/v2/chat/response",
    token: "fixture-modern", state: { [userKey]: { data: { token: "fixture-modern" } } }, sessionID: "m-17", name: baseName,
    catalog: list => ({ code: "0", data: { model: { chat: { list } } } }), row: { value: "model-b", label: "Model B", multimodal: true },
  },
];

function browser(fixture, fetch, { state = fixture.state, stored = null, location = {}, timer = setTimeout } = {}) {
  const page = {
    location: { protocol: "https:", host, pathname: fixture.path, ...location },
    document: { querySelector: selector => selector === "#app" && ({
      __vue_app__: { config: { globalProperties: { $pinia: { state: { value: state } } } } },
    }) },
    localStorage: { getItem: key => key === userKey ? stored : key === langKey ? "en" : null },
    URL, crypto, AbortController, TextDecoder, btoa, atob, FormData, File, setTimeout: timer,
    window: { fetch },
  };
  const ctx = vm.createContext(page);
  const catalog = vm.runInContext(catalogSource, ctx);
  const factory = vm.runInContext(pageSource, ctx);
  const job = (op = "chat", payload = {}) => {
    const events = [];
    const { promise, resolve } = Promise.withResolvers();
    const dispatch = factory({ emit: event => {
      events.push(structuredClone(event));
      if (event.kind === "done") resolve(events);
    } });
    dispatch({ type: "req", job: "fixture", op, payload: { session_name: baseName, model: "model-b", text: "hello", ...payload } });
    return { done: promise, cancel: () => dispatch({ type: "cancel", job: "fixture" }) };
  };
  return { catalog, job };
}

const ok = data => Response.json({ code: 0, data });
const session = (fixture, overrides = {}) => ({
  id: fixture.sessionID, name: fixture.name, model: "model-a", prompt: "", contextCount: 0, ...overrides,
});
const clean = value => JSON.parse(JSON.stringify(value));
const sse = data => new Response("data: " + JSON.stringify(data) + "\n\ndata: [DONE]\n\n", {
  headers: { "Content-Type": "text/event-stream" },
});
const wrong = () => { throw new Error("Unexpected fetch"); };

const listPath = "/jmapi/api/chat/session";
const savePath = "/jmapi/api/chat/saveSession";

function sessionRoutes(f, rows, defaults = { model: "model-b", prompt: "" }) {
  return (path, opts) => {
    if (path === f.catalogPath) return Response.json(f.catalog([f.row]));
    if (path === listPath) return ok(rows);
    if (path !== savePath) return;
    const body = JSON.parse(opts.body);
    if (f.frontend === "modern" && (Object.hasOwn(body, "contextCount") || Object.hasOwn(body, "prompt"))) {
      return Response.json({ code: 1, msg: "Conversation defaults are read-only" });
    }
    if (body.id === undefined) {
      const row = { ...(f.frontend === "v3" ? { contextCount: 0 } : {}), ...defaults, name: body.name, id: "new-" + (rows.length + 1) };
      rows.push(row);
      return ok({ id: row.id, name: row.name });
    }
    const row = rows.find(item => item.id === body.id);
    Object.assign(row, body);
    return ok({});
  };
}

test("evaluating either browser resource only returns its entry point", () => {
  for (const source of [catalogSource, pageSource]) assert.equal(typeof vm.runInNewContext(source, {}), "function");
});

for (const f of fixtures) {
  test(f.frontend + " login and discovery use the same catalog, token, and aliases", async () => {
    const calls = [];
    const page = browser(f, async (input, opts) => {
      calls.push({ url: new URL(input), headers: { ...opts.headers }, method: opts.method, cache: opts.cache, redirect: opts.redirect });
      return Response.json(f.catalog([{ ...f.row, internal: "private" }, "plain", { id: "alternate", name: "Alternate", multimodal: "1" },
        { name: "disabled", multimodal: false }, { name: "zero", multimodal: 0 }, {}, null]));
    }, { location: { host: "xipuai-xjtlu-edu-cn-s.xjtlu.edu.cn", pathname: f.path + "/" } });
    assert.deepEqual(clean(await page.catalog()), { models: [
      { id: "model-b", name: "Model B", multimodal: true }, { id: "plain", name: "plain" }, { id: "alternate", name: "Alternate" },
      { id: "disabled", name: "disabled" }, { id: "zero", name: "zero" },
    ] });
    const events = await page.job("models").done;
    assert.deepEqual(events.map(e => e.kind), ["result", "done"]);
    assert.deepEqual(events[0].result.data.models, [
      { value: "model-b", label: "Model B", multimodal: true }, { value: "plain", label: "plain" }, { value: "alternate", label: "Alternate" },
      { value: "disabled", label: "disabled" }, { value: "zero", label: "zero" },
    ]);
    assert.equal(calls.length, 2);
    for (const call of calls) {
      assert.equal(call.url.origin, "https://" + host);
      assert.equal(call.url.pathname, f.catalogPath);
      assert.equal(call.url.searchParams.get("lang"), "en");
      assert.equal(call.cache, "no-store");
      assert.equal(call.redirect, "manual");
      assert.equal(call.method, undefined);
      assert.deepEqual(call.headers, f.frontend === "modern"
        ? { "Jm-Token": f.token, "x-lang": "en", "x-platform": "web" } : { "Jm-Token": f.token });
    }
  });

  test(f.frontend + " rejects conflicting duplicate model IDs on refresh and before upload", async () => {
    const calls = [];
    const page = browser(f, async input => {
      const path = new URL(input).pathname;
      calls.push(path);
      if (path !== f.catalogPath) wrong();
      return Response.json(f.catalog([f.row, { id: "model-b", multimodal: false }]));
    });
    for (const op of ["models", "chat"]) {
      const events = await page.job(op, { images: [{ name: "fixture.png", mime: "image/png", data: "iVBORw0KGgo=" }] }).done;
      assert.equal(events.at(-1).code, "school_invalid_response");
      assert.equal(events.at(-1).stage, "model_catalog");
    }
    assert.deepEqual(calls, [f.catalogPath, f.catalogPath]);
  });

  test(f.frontend + " waits for its own login and refuses a different origin or a login route", async () => {
    for (const opts of [
      { state: fixtures.find(other => other !== f).state },
      { state: {}, stored: "invalid" },
      { location: { host: "elsewhere.invalid" } },
      { location: { protocol: "http:" } },
      { location: { pathname: "/v3/chat/settings" } },
      { location: { hash: "#/login?next=chat" } },
    ]) {
      let calls = 0;
      const page = browser(f, () => { calls++; wrong(); }, opts);
      assert.equal(await page.catalog(), null);
      assert.equal((await page.job().done).at(-1).code, "school_auth_required");
      assert.equal(calls, 0);
    }
  });

  test(f.frontend + " verifies the selected model, then posts one frontend-specific completion", async () => {
    const untouched = session(fixtures.find(other => other !== f));
    const rows = [untouched, session(f)];
    const modern = f.frontend === "modern", routes = sessionRoutes(f, rows, { model: "model-a", prompt: "" });
    const requests = [];
    const page = browser(f, async (input, opts) => {
      const path = new URL(input).pathname, body = opts.body && JSON.parse(opts.body);
      requests.push({ path, method: opts.method || "GET", body, redirect: opts.redirect });
      if (path === f.sendPath) return sse({ code: 0, type: "string", data: "fixture answer" });
      return routes(path, opts) ?? wrong();
    });
    const events = await page.job().done;
    assert.deepEqual(events.map(e => e.kind), ["lifecycle", "event", "done"]);
    const id = "new-3";
    assert.equal(events[0].result.id, id);
    assert.equal(events[1].event.data, "fixture answer");
    assert.deepEqual(requests.map(r => [r.path, r.method]), [
      ...(modern ? [] : [[listPath, "GET"]]),
      [f.catalogPath, "GET"], [listPath, "GET"], [savePath, "POST"], [listPath, "GET"],
      [savePath, "POST"], [listPath, "GET"], [f.sendPath, "POST"],
    ]);
    assert.deepEqual(rows.slice(0, 2), [session(fixtures.find(other => other !== f)), session(f)]);
    if (modern) {
      assert.deepEqual(requests[2].body, { name: rows[2].name, model: "model-b", lang: "en" });
      assert.deepEqual(requests[4].body, { id, name: rows[2].name, model: "model-b", lang: "en" });
    } else {
      assert.deepEqual(requests[3].body, { name: rows[2].name, lang: "en" });
      assert.deepEqual(requests[5].body, { ...session(f), id, name: rows[2].name, model: "model-b", lang: "en" });
    }
    assert.deepEqual(requests.at(-1).body, {
      text: "hello", online: 0, thinking: "minimal", sessionId: id, responseId: null,
      ...(modern ? { intent: "chat", attachments: [], options: null } : { files: [], lang: "en" }),
    });
    assert.ok(requests.every(request => request.redirect === "manual"));
  });

  test(f.frontend + " recognizes revoked credentials before sending and inside a completion stream", async () => {
    for (const makeReply of [
      () => new Response(null, { status: 401 }),
      () => Response.json({ code: "401" }),
      () => ({ status: 200, redirected: true, url: "https://uim.xjtlu.edu.cn/login" }),
      () => new Response('<title>统一身份认证</title><input type="password">', { headers: { "content-type": "text/html" } }),
    ]) {
      const paths = [];
      const page = browser(f, async input => { paths.push(new URL(input).pathname); return makeReply(); });
      assert.equal((await page.catalog()).expired, true);
      assert.equal((await page.job().done).at(-1).code, "school_auth_required");
      assert.deepEqual(paths, [f.catalogPath, f.frontend === "modern" ? f.catalogPath : listPath]);
    }
    for (const [reply, code] of [
      [() => sse({ code: 401 }), "school_auth_required"],
      [() => new Response(null, { status: 503 }), "school_http_error"],
      [() => new Response(null, { status: 307, headers: { location: "https://untrusted.invalid/other" } }), "school_http_error"],
      [() => ({ type: "opaqueredirect", status: 0, ok: false }), "school_http_error"],
      [() => { throw new Error("fixture disconnect"); }, "school_network_error"],
    ]) {
      let sends = 0;
      const routes = sessionRoutes(f, [session(f, { model: "model-b" })]);
      const page = browser(f, async (input, opts) => {
        const path = new URL(input).pathname;
        if (path === f.sendPath) { sends++; return reply(); }
        return routes(path, opts) ?? wrong();
      });
      assert.equal((await page.job().done).at(-1).code, code);
      assert.equal(sends, 1);
    }
  });
}

test("only v3 reads the legacy persisted token, including its wrapped state", async () => {
  for (const stored of [{ token: "fixture-stored" }, { state: { token: "fixture-stored" } }]) {
    for (const f of fixtures) {
      const tokens = [];
      const page = browser(f, async (_url, opts) => {
        tokens.push(opts.headers["Jm-Token"]);
        return Response.json(f.catalog(["one"]));
      }, { state: {}, stored: JSON.stringify(stored) });
      const login = await page.catalog();
      const result = await page.job("models").done;
      if (f.frontend === "v3") {
        assert.equal(login.models[0].id, "one");
        assert.equal(result[0].kind, "result");
        assert.deepEqual(tokens, ["fixture-stored", "fixture-stored"]);
      } else {
        assert.equal(login, null);
        assert.equal(result.at(-1).code, "school_auth_required");
        assert.deepEqual(tokens, []);
      }
    }
  }
});


for (const f of fixtures) {
  test(f.frontend + " uses the page fetch on the gateway and refuses unverified redirects", async () => {
    for (const [reply, expired] of [
      [() => ({ type: "opaqueredirect", status: 0, ok: false }), false],
      [() => new Response(null, { status: 307, headers: { location: "https://untrusted.invalid/login" } }), false],
      [() => new Response(null, { status: 302, headers: { location: "https://uim.xjtlu.edu.cn/login" } }), true],
      [() => new Response(null, { status: 302, headers: { location: "/v3/login" } }), true],
      [() => Response.json({ code: -1, msg: "登录状态已失效，请重新登录" }), true],
      [() => Response.json({ code: 403, msg: "Model access denied" }, { status: 403 }), false],
      [() => new Response("<title>Maintenance</title>", { headers: { "content-type": "text/html" } }), false],
    ]) {
      const calls = [];
      const gatewayFetch = function (input, options) {
        calls.push({ usesPageFetch: this.fetch === gatewayFetch, input, redirect: options.redirect, token: options.headers["Jm-Token"] });
        return reply();
      };
      const page = browser(f, gatewayFetch, { location: { host: "xipuai-xjtlu-edu-cn-s.xjtlu.edu.cn" } });
      const startup = await page.catalog(), job = (await page.job().done).at(-1);
      assert.ok(startup.error);
      assert.equal(startup.expired === true, expired);
      assert.equal(job.code === "school_auth_required", expired);
      assert.equal(job.kind, "done");
      assert.deepEqual(calls.map(call => new URL(call.input).pathname), [f.catalogPath, f.frontend === "modern" ? f.catalogPath : listPath]);
      for (const call of calls) {
        assert.equal(call.usesPageFetch, true);
        assert.equal(new URL(call.input).origin, "https://" + host);
        assert.equal(call.redirect, "manual");
        assert.equal(call.token, f.token);
      }
    }
  });

  test(f.frontend + " retries discovery once only for transient HTTP responses", async () => {
    for (const op of ["login", "models"]) {
      for (const [statuses, expectedCalls, success] of [
        [[503, 200], 2, true], [[502, 504, 200], 2, false], [[429, 200], 1, false], [[403, 200], 1, false],
      ]) {
        let calls = 0;
        const page = browser(f, async (input, opts) => {
          assert.equal(new URL(input).pathname, f.catalogPath);
          assert.equal(opts.method, undefined);
          assert.equal(opts.redirect, "manual");
          const status = statuses[calls++];
          return status === 200 ? Response.json(f.catalog([f.row])) : new Response(null, { status });
        });
        if (op === "login") assert.equal(Array.isArray((await page.catalog()).models), success);
        else assert.equal((await page.job("models").done)[0].kind === "result", success);
        assert.equal(calls, expectedCalls);
      }
    }
  });
}

{
  const f = fixtures[0];
  test(f.frontend + " creates and verifies only its own dedicated conversation", async () => {
    const other = session(fixtures.find(other => other !== f));
    let selected, sends = 0;
    const writes = [], timer = callback => queueMicrotask(callback);
    const page = browser(f, async (input, opts) => {
      const path = new URL(input).pathname;
      if (path === f.catalogPath) return Response.json(f.catalog([f.row]));
      if (path === "/jmapi/api/chat/session") return ok(selected ? [other, selected] : [other]);
      if (path === f.sendPath) { sends++; return sse({ code: 0, type: "string", data: "ok" }); }
      if (path === "/jmapi/api/chat/saveSession") {
        const body = JSON.parse(opts.body);
        assert.equal(opts.redirect, "manual");
        writes.push(body);
        if (Object.hasOwn(body, "id")) selected = body;
        else selected = session(f, { name: body.name, model: "", contextCount: 4, prompt: "initial prompt" });
        return ok({ id: selected.id, name: selected.name });
      }
      wrong();
    }, { timer });
    assert.equal((await page.job().done).at(-1).message, undefined);
    assert.equal(writes.length, 2);
    assert.match(selected.name, /^XIPU AI \(NovaDesk v3\) [0-9a-f-]{36}$/);
    assert.deepEqual(writes[0], { name: selected.name, lang: "en" });
    assert.deepEqual(writes[1], { ...session(f), name: selected.name, model: "model-b", lang: "en" });
    assert.equal(sends, 1);
  });

  test(f.frontend + " preserves unsafe, ambiguous, and unconfirmed sessions without sending", async () => {
    for (const [changes, code] of [
      [[], "school_session_unsafe"], [[{ id: 98 }], "school_session_unsafe"],
      [[{ contextCount: 2 }], "school_session_unsafe"], [[{ prompt: "existing prompt" }], "school_session_unsafe"],
      [[{ prompt: null }], "school_session_unsafe"], [[{ prompt: undefined, contextCount: undefined }], "school_session_unsafe"],
      [[{}, { id: 98 }], "school_session_ambiguous"], [[{}, { name: "unrelated" }], "school_session_ambiguous"],
      [[{ id: null }], "school_invalid_response"],
    ]) {
      const rows = [], paths = [], routes = sessionRoutes(f, rows);
      const page = browser(f, async (input, opts) => {
        const path = new URL(input).pathname;
        paths.push(path);
        return path === f.sendPath ? sse({}) : routes(path, opts);
      });
      assert.equal((await page.job().done).at(-1).message, undefined);
      rows.splice(0, 1, ...changes.map(change => ({ ...rows[0], ...change })));
      paths.length = 0;
      assert.equal((await page.job().done).at(-1).code, code);
      assert.deepEqual(paths, ["/jmapi/api/chat/session"]);
    }
    const rows = [], posts = [], routes = sessionRoutes(f, rows, { model: "model-a", prompt: "" });
    const page = browser(f, async (input, opts) => {
      const path = new URL(input).pathname;
      if (opts.method === "POST") posts.push(path);
      const response = routes(path, opts);
      if (posts.length === 2) rows[0].id = 99;
      return response;
    });
    assert.equal((await page.job().done).at(-1).code, "school_session_update_failed");
    assert.equal((await page.job().done).at(-1).code, "school_session_unsafe");
    assert.deepEqual(posts, [savePath, savePath]);
  });

  test(f.frontend + " does not repeat an ambiguous create or configure an interrupted conversation", async () => {
    let visible = false, creates = 0, name;
    const ops = [];
    const page = browser(f, async (input, opts) => {
      const path = new URL(input).pathname;
      if (path === f.catalogPath) return Response.json(f.catalog([f.row]));
      if (path === "/jmapi/api/chat/session") return ok(visible ? [session(f, { name, model: "model-b" })] : []);
      ops.push(path);
      if (path === "/jmapi/api/chat/saveSession") {
        assert.equal(opts.method, "POST");
        name = JSON.parse(opts.body).name;
        creates++;
        throw new Error("fixture lost create acknowledgement");
      }
      wrong();
    });
    assert.equal((await page.job().done).at(-1).code, "school_network_error");
    assert.equal((await page.job().done).at(-1).code, "school_session_unsafe");
    visible = true;
    assert.equal((await page.job().done).at(-1).code, "school_session_unsafe");
    assert.deepEqual(ops, ["/jmapi/api/chat/saveSession"]);
    assert.equal(creates, 1);
  });
}

test("independent v3 logins retain their own model at submission during an interleaved upload", async () => {
  const f = fixtures[0], rows = [session(f)], routes = sessionRoutes(f, rows);
  const uploading = Promise.withResolvers(), resume = Promise.withResolvers(), submissions = [];
  const fetch = async (input, opts) => {
    const path = new URL(input).pathname;
    if (path === f.catalogPath) return Response.json(f.catalog([f.row, "model-a"]));
    if (path === "/jmapi/api/common/upload") {
      uploading.resolve();
      await resume.promise;
      return ok({ url: "https://assets.example/fixture.png" });
    }
    if (path === f.sendPath) {
      const { sessionId, text } = JSON.parse(opts.body);
      submissions.push([text, sessionId, rows.find(row => row.id === sessionId).model]);
      return sse({});
    }
    return routes(path, opts) ?? wrong();
  };
  const a = browser(f, fetch), b = browser(f, fetch);
  const paused = b.job("chat", { text: "B", images: [{ name: "b.png", mime: "image/png", data: "iVBORw0KGgo=" }] });
  assert.equal(await Promise.race([uploading.promise, paused.done]), undefined);
  const first = await a.job("chat", { text: "A", model: "model-a" }).done;
  resume.resolve();
  const second = await paused.done;
  const third = await b.job("chat", { text: "B again", model: "model-a" }).done;
  for (const events of [first, second, third]) assert.equal(events.at(-1).message, undefined);
  const aID = first[0].result.id, bID = second[0].result.id;
  assert.notEqual(aID, bID);
  assert.deepEqual(submissions, [["A", aID, "model-a"], ["B", bID, "model-b"], ["B again", bID, "model-a"]]);
  assert.equal(rows.length, 3);
  assert.equal(new Set(rows.map(row => row.name)).size, 3);
  assert.deepEqual(rows[0], session(f));
});

test("a refused v3 create can be retried by a later job, while ambiguous replies block another write", async () => {
  const f = fixtures[0];
  for (const [response, code, refused] of [
    [Response.json({ code: 429 }, { status: 429 }), "school_rate_limited", true],
    [Response.json({ code: "429" }), "school_rejected", true],
    [Response.json({ code: 500 }), "school_rejected", false],
    [new Response(null, { status: 503 }), "school_http_error", false],
    [new Response("{"), "school_invalid_response", false],
    [ok({}), "school_invalid_response", false],
  ]) {
    const rows = [], routes = sessionRoutes(f, rows), writes = [];
    const page = browser(f, async (input, opts) => {
      const path = new URL(input).pathname;
      if (opts.method === "POST") writes.push(path);
      if (path === savePath && writes.length === 1) return response;
      return path === f.sendPath ? sse({}) : routes(path, opts);
    });
    assert.equal((await page.job().done).at(-1).code, code);
    assert.deepEqual(writes, [savePath]);
    const retry = (await page.job().done).at(-1);
    assert.equal(retry.code, refused ? undefined : "school_session_unsafe");
    assert.deepEqual(writes, refused ? [savePath, savePath, f.sendPath] : [savePath]);
  }
});

test("v3 recovers a pinned create or confirmed settings after a missing read-back without replaying the write", async () => {
  const f = fixtures[0];
  for (const failure of ["unlisted create", "lost create read", "lost settings read", "lost settings acknowledgement"]) {
    const rows = [], writes = [], routes = sessionRoutes(f, rows, { model: "model-a", prompt: "default", contextCount: 4 });
    let interrupted = false;
    const page = browser(f, async (input, opts) => {
      const path = new URL(input).pathname;
      if (path === listPath && interrupted) {
        if (failure === "unlisted create") return ok([]);
        throw Error("fixture list unavailable");
      }
      if (path === f.sendPath) return sse({});
      const result = routes(path, opts);
      if (path === savePath) {
        const body = JSON.parse(opts.body);
        writes.push(body);
        if (writes.length === (failure.includes("create") ? 1 : 2)) {
          interrupted = true;
          if (failure === "lost settings acknowledgement") throw Error("fixture lost save reply");
        }
      }
      return result;
    }, { timer: queueMicrotask });
    const stopped = await page.job().done;
    assert.equal(stopped.at(-1).code, failure === "unlisted create" ? "school_session_unsafe" : "school_network_error", failure);
    assert.deepEqual(stopped.map(event => event.kind), ["done"]);
    interrupted = false;
    const resumed = await page.job().done;
    assert.deepEqual(resumed.map(event => event.kind), ["lifecycle", "event", "done"], failure);
    assert.equal(resumed[0].result.id, rows[0].id);
    assert.deepEqual(writes.map(body => body.id), [undefined, rows[0].id]);
  }
});

for (const f of fixtures) {
  test(f.frontend + " reports a named SSE error after partial text and ignores subsequent frames", async () => {
    const routes = sessionRoutes(f, []);
    let detail, sends = 0;
    const page = browser(f, async (input, opts) => {
      const path = new URL(input).pathname;
      if (path !== f.sendPath) return routes(path, opts);
      sends++;
      return new Response('event: message\ndata: {"type":"string","data":"part"}\n\n'
        + 'event:error\r\ndata: ' + JSON.stringify(detail) + '\r\n\r\n'
        + 'data: {"type":"string","data":"later"}\n\ndata: [DONE]\n\n', { headers: { "Content-Type": "text/event-stream" } });
    });
    for (const [body, code, stage] of [
      [{ message: "private upstream detail" }, "school_stream_error", "stream"],
      [{ code: 401 }, "school_auth_required", "authentication"],
      [{ code: 123, msg: "Model unavailable" }, "school_rejected", "generation"],
    ]) {
      detail = body;
      const events = await page.job().done;
      assert.deepEqual(events.map(event => event.kind), ["lifecycle", "event", "done"]);
      assert.equal(events[1].event.data, "part");
      assert.equal(events[2].code, code);
      assert.equal(events[2].stage, stage);
      assert.doesNotMatch(JSON.stringify(events), /private upstream detail/);
      if (code === "school_rejected") assert.equal(events[2].school_code, body.code);
    }
    assert.equal(sends, 3);
  });

  test(f.frontend + " preserves split UTF-8 and rejects corrupt SSE text", async () => {
    for (const byte of [0xa9, 0xff]) {
      const routes = sessionRoutes(f, []);
      const page = browser(f, async (input, opts) => {
        const path = new URL(input).pathname;
        if (path !== f.sendPath) return routes(path, opts);
        return new Response(new ReadableStream({ start(controller) {
          controller.enqueue(Buffer.concat([Buffer.from('data: {"type":"string","data":"'), Buffer.of(0xc3)]));
          controller.enqueue(Buffer.concat([Buffer.of(byte), Buffer.from('"}\n\ndata: [DONE]\n\n')]));
          controller.close();
        } }), { headers: { "Content-Type": "text/event-stream" } });
      });
      const events = await page.job().done;
      if (byte === 0xa9) {
        assert.equal(events[1].event.data, "é");
        assert.equal(events.at(-1).message, undefined);
      } else {
        assert.equal(events.at(-1).code, "school_stream_error");
        assert.ok(!events.some(event => event.kind === "event"));
      }
    }
  });

  test(f.frontend + " blocks generation if the dedicated conversation changes during upload", async () => {
    for (const change of [{ model: "model-a" }, { id: "replacement" }, ...(f.frontend === "v3" ? [{ contextCount: 1 }] : [])]) {
      const rows = [], routes = sessionRoutes(f, rows);
      let sends = 0;
      const page = browser(f, async (input, opts) => {
        const path = new URL(input).pathname;
        if (path === "/jmapi/api/common/upload") {
          Object.assign(rows[0], change);
          return ok({ file_url: "https://assets.example/fixture.png" });
        }
        if (path === f.sendPath) { sends++; return sse({}); }
        return routes(path, opts) ?? wrong();
      });
      const events = await page.job("chat", { images: [{ name: "fixture.png", mime: "image/png", data: "iVBORw0KGgo=" }] }).done;
      assert.equal(sends, 0);
      assert.equal(events.at(-1).code, "school_session_unsafe");
      for (const [key, value] of Object.entries(change)) assert.equal(rows[0][key], value);
    }
  });

  test(f.frontend + " stops before sending when the signed-in identity changes after a read", async () => {
    const state = structuredClone(f.state);
    const user = f.frontend === "v3" ? state.user : state[userKey].data;
    const paths = [];
    const page = browser(f, async input => {
      paths.push(new URL(input).pathname);
      user.token = "fixture-replaced";
      if (paths.at(-1) === f.catalogPath) return Response.json(f.catalog([f.row]));
      return ok([session(f, { model: "model-b" })]);
    }, { state });
    assert.equal((await page.job().done).at(-1).code, "school_auth_required");
    assert.deepEqual(paths, [f.frontend === "modern" ? f.catalogPath : listPath]);
  });

  test(f.frontend + " forwards the same attachment URL as its school composer", async () => {
    const primary = "https://assets.example/file", legacy = "https://assets.example/legacy";
    const modern = f.frontend === "modern";
    for (const [uploaded, expected] of [
      [{ file_url: primary, url: legacy }, modern ? primary : legacy],
      [{ file_url: primary }, primary], [{ url: legacy }, modern ? null : legacy],
    ]) {
      const routes = sessionRoutes(f, [session(f, { model: "model-b" })]);
      const sent = [];
      const page = browser(f, async (input, opts) => {
        const path = new URL(input).pathname;
        if (path === "/jmapi/api/common/upload") return ok(uploaded);
        if (path === f.sendPath) {
          const body = JSON.parse(opts.body);
          sent.push(...(modern ? body.attachments : body.files));
          return sse({ code: 0, type: "string", data: "ok" });
        }
        return routes(path, opts) ?? wrong();
      });
      const result = await page.job("chat", { images: [{ name: "fixture.png", mime: "image/png", data: "iVBORw0KGgo=" }] }).done;
      assert.deepEqual(sent, expected ? [expected] : []);
      assert.equal(result.at(-1).code, expected ? undefined : "attachment_upload_failed");
    }
  });

  test(f.frontend + " refuses a redirected upload without forwarding credentials or generating", async () => {
    const paths = [], routes = sessionRoutes(f, [session(f, { model: "model-b" })]);
    const page = browser(f, async (input, opts) => {
      const path = new URL(input).pathname;
      paths.push(path);
      assert.equal(opts.redirect, "manual");
      if (path === "/jmapi/api/common/upload") {
        assert.equal(opts.method, "POST");
        return { type: "opaqueredirect", status: 0 };
      }
      return routes(path, opts) ?? wrong();
    });
    const evt = (await page.job("chat", { images: [{ name: "fixture.png", mime: "image/png", data: "iVBORw0KGgo=" }] }).done).at(-1);
    assert.equal(evt.code, "attachment_upload_failed");
    assert.deepEqual(paths, [f.catalogPath, listPath, ...(f.frontend === "modern" ? [] : [listPath]), savePath, listPath, "/jmapi/api/common/upload"]);
  });
}

for (const [label, defaults] of [
  ["missing prompt and context count", { model: "model-b" }],
  ["null prompt and missing context count", { model: "default", prompt: null }],
  ["immutable prompt and context count", { model: "model-b", prompt: "platform default", contextCount: 12 }],
  ["immutable defaults during a model change", { model: "default", prompt: "platform default", contextCount: 12 }],
]) {
  test("modern isolates alternating agent turns with " + label, async () => {
    const f = fixtures[1], existing = session(f, { prompt: "user instructions", contextCount: 12 });
    const original = structuredClone(existing);
    const rows = [existing], history = new Map([[existing.id, ["unrelated conversation"]]]);
    const routes = sessionRoutes(f, rows, defaults), writes = [];
    const page = browser(f, async (input, opts) => {
      const path = new URL(input).pathname;
      if (path === savePath) writes.push(JSON.parse(opts.body));
      if (path !== f.sendPath) return routes(path, opts) ?? wrong();
      const { sessionId, text } = JSON.parse(opts.body);
      const row = rows.find(item => item.id === sessionId);
      assert.equal(row.model, "model-b");
      assert.equal(row.prompt, defaults.prompt);
      assert.equal(row.contextCount, defaults.contextCount);
      const messages = [...(history.get(sessionId) ?? []), text];
      history.set(sessionId, messages);
      return sse({ code: 0, type: "string", data: messages.join("\n") });
    });
    const ids = new Set();
    for (const text of [
      "[system]\nagent A\n\n[user]\nalpha",
      "[system]\nagent B\n\n[user]\nbeta",
      "[system]\nagent A\n\n[user]\nalpha\n\n[assistant]\nred\n\n[user]\ncontinue A",
      "[system]\nagent B\n\n[user]\nbeta\n\n[assistant]\nblue\n\n[user]\ncontinue B",
    ]) {
      const events = await page.job("chat", { text }).done;
      assert.deepEqual(events.map(event => event.kind), ["lifecycle", "event", "done"]);
      assert.equal(events[1].event.data, text);
      ids.add(events[0].result.id);
    }
    assert.equal(writes.length, defaults.model === "model-b" ? 4 : 8);
    assert.equal(ids.size, 4);
    assert.equal(new Set(rows.map(row => row.name)).size, 5);
    assert.deepEqual(existing, original);
    assert.deepEqual(history.get(existing.id), ["unrelated conversation"]);
  });
}

test("modern creates with the requested model and sends after read-back without a second save", async () => {
  const f = fixtures[1], rows = [];
  let saves = 0, sends = 0;
  const page = browser(f, async (input, opts) => {
    const path = new URL(input).pathname;
    if (path === f.catalogPath) return Response.json(f.catalog([f.row]));
    if (path === listPath) return ok(rows);
    if (path === savePath) {
      assert.equal(++saves, 1);
      const { name, model, id } = JSON.parse(opts.body);
      assert.equal(id, undefined);
      rows.push({ id: "new", name, model: model ?? "school-default" });
      return ok({ id: "new", name });
    }
    assert.equal(path, f.sendPath);
    assert.equal(JSON.parse(opts.body).sessionId, "new");
    sends++;
    return sse({ code: 0, type: "string", data: "ok" });
  });
  const events = await page.job().done;
  assert.deepEqual(events.map(event => event.kind), ["lifecycle", "event", "done"]);
  assert.equal(sends, 1);
});

test("modern refuses ambiguous creation, ownership changes and unconfirmed settings before sending", async () => {
  const f = fixtures[1];
  for (const [failure, expected, saves] of [
    ["lost create", "school_network_error", 1], ["old ID", "school_invalid_response", 1],
    ["wrong name", "school_invalid_response", 1], ["duplicate name", "school_session_ambiguous", 1],
    ["duplicate ID", "school_session_ambiguous", 1], ["unlisted", "school_session_unsafe", 1],
    ["replaced", "school_session_unsafe", 1], ["lost update", "school_network_error", 2],
    ["wrong model", "school_session_update_failed", 2],
    ["swapped after update", "school_session_update_failed", 2],
  ]) {
    const rows = [session(f)], mutations = [];
    const page = browser(f, async (input, opts) => {
      const path = new URL(input).pathname;
      if (path === f.catalogPath) return Response.json(f.catalog([f.row]));
      if (path === listPath) return ok(rows);
      mutations.push(path);
      if (path !== savePath) wrong();
      const body = JSON.parse(opts.body);
      if (body.id === undefined) {
        const row = { name: body.name, id: "new", model: "other", prompt: "" };
        if (failure !== "unlisted") rows.push(row);
        if (failure === "lost create") throw Error("lost create acknowledgement");
        if (failure === "duplicate name") rows.push({ ...row, id: "second" });
        if (failure === "duplicate ID") rows.push({ ...row, name: "other" });
        if (failure === "replaced") row.id = "replacement";
        return ok({ id: failure === "old ID" ? f.sessionID : "new", name: failure === "wrong name" ? baseName : body.name });
      }
      assert.equal(body.id, "new");
      if (failure === "lost update") throw Error("lost update acknowledgement");
      rows[1] = { ...body, id: failure === "swapped after update" ? "replacement" : body.id,
        model: failure === "wrong model" ? "other" : body.model };
      return ok({});
    }, { timer: queueMicrotask });
    assert.equal((await page.job().done).at(-1).code, expected, failure);
    assert.deepEqual(mutations, Array(saves).fill(savePath), failure);
  }
});

test("a later modern generation cannot adopt a create whose acknowledgement was lost", async () => {
  const f = fixtures[1], rows = [], routes = sessionRoutes(f, rows);
  const writes = [];
  const page = browser(f, async (input, opts) => {
    const path = new URL(input).pathname;
    if (opts.method === "POST") writes.push(JSON.parse(opts.body));
    if (path === f.sendPath) return sse({ code: 0, type: "string", data: "ok" });
    const result = routes(path, opts);
    if (path === savePath && writes.length === 1) throw Error("lost acknowledgement");
    return result ?? wrong();
  });
  assert.equal((await page.job().done).at(-1).code, "school_network_error");
  assert.equal((await page.job().done).at(-1).message, undefined);
  assert.equal(writes.length, 3);
  assert.deepEqual(writes.slice(0, 2).map(body => body.name), rows.map(row => row.name));
  assert.notEqual(rows[0].name, rows[1].name);
  assert.equal(writes[2].sessionId, rows[1].id);
});
