import assert from "node:assert/strict";
import test from "node:test";

/** 构造浏览器最小运行环境，验证页面 HTTP 客户端的瞬时重试逻辑。 */
function prepareBrowser({ fetch }) {
  const originalFetch = globalThis.fetch;
  globalThis.location = { pathname: "/app/" };
  globalThis.fetch = fetch;
  globalThis.origin = "http://127.0.0.1";
  return async path => {
    const module = await import(`../${path}?test=${Date.now()}`);
    return module;
  };
}

/** POST 请求显式开启 retry 时，网络错误应短暂重试后成功。 */
test("连接请求在瞬时网络错误后重试", async () => {
  let attempts = 0;
  const restore = prepareBrowser({
    fetch: async () => {
      attempts += 1;
      if (attempts === 1) { throw new TypeError("Load failed"); }
      return { status: 200, ok: true, text: async () => "" };
    },
  });
  try {
    const { api } = await restore("web/src/api.js");
    await api("/connections/c1/connect", { method: "POST", retry: true });
    assert.equal(attempts, 2);
  } finally {
    delete globalThis.fetch;
    delete globalThis.location;
    delete globalThis.origin;
  }
});

/** GET 请求默认具备同一能力，避免 daemon 启动竞态污染页面加载。 */
test("只读请求默认重试瞬时网络错误", async () => {
  let attempts = 0;
  const originalFetch = globalThis.fetch;
  const restore = prepareBrowser({
    fetch: async () => {
      attempts += 1;
      if (attempts === 1) { throw new TypeError("Load failed"); }
      return { status: 200, ok: true, text: async () => "{}" };
    },
  });
  try {
    const { api } = await restore("web/src/api.js");
    const data = await api("/connections");
    assert.deepEqual(data, {});
    assert.equal(attempts, 2);
  } finally {
    globalThis.fetch = originalFetch;
    delete globalThis.location;
  }
});

/** 写请求默认不重试，避免保存、导入等副作用重复执行。 */
test("写请求默认不重试网络错误", async () => {
  let attempts = 0;
  const originalFetch = globalThis.fetch;
  const restore = prepareBrowser({
    fetch: async () => {
      attempts += 1;
      throw new TypeError("Load failed");
    },
  });
  try {
    const { api } = await restore("web/src/api.js");
    await assert.rejects(api("/saved", { method: "POST", body: {} }), TypeError);
    assert.equal(attempts, 1);
  } finally {
    globalThis.fetch = originalFetch;
    delete globalThis.location;
  }
});
