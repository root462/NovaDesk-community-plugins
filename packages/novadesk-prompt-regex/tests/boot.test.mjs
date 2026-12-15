// boot.js 测试：报到必须重发、窗口回话后停止、postMessage 抛错不能卡死。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const src = readFileSync(new URL("../page/boot.js", import.meta.url), "utf8");

function runBoot(opts = {}) {
  const sent = [];
  const listeners = [];
  const parent = {
    postMessage(msg) {
      if (opts.throwOnPost) throw new Error("跨域了");
      sent.push(msg);
    },
  };
  const timers = [];
  const rootAttrs = {};
  const root = {
    setAttribute(k, v) {
      rootAttrs[k] = v;
    },
    getAttribute(k) {
      return Object.prototype.hasOwnProperty.call(rootAttrs, k) ? rootAttrs[k] : null;
    },
  };
  const sandbox = {
    parent,
    globalThis: null,
    document: { documentElement: root },
    setInterval(fn, ms) {
      timers.push({ fn, ms, cleared: false });
      return timers.length;
    },
    clearInterval() {},
    setTimeout(fn, ms) {
      timers.push({ fn, ms, cleared: false });
      return timers.length;
    },
    clearTimeout() {},
    addEventListener(t, fn) {
      if (t === "message") listeners.push(fn);
    },
  };
  sandbox.globalThis = sandbox;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(src, ctx, { filename: "boot.js" });
  return { sent, listeners, sandbox, timers };
}

test("加载后立刻报到一次", () => {
  const { sent } = runBoot();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].method, "hello");
  assert.equal(sent[0].novadesk, 1);
  assert.ok(sent[0].id);
});

test("窗口没回话时继续重发", () => {
  const { sent, timers } = runBoot();
  const heartbeat = timers.find((t) => t.ms === 400);
  assert.ok(heartbeat);
  heartbeat.fn();
  heartbeat.fn();
  assert.equal(sent.length, 3);
});

test("重发间隔与停止时间都在 NovaDesk 的 10 秒时限内", () => {
  const { timers } = runBoot();
  const heartbeat = timers.find((t) => t.ms === 400);
  const stop = timers.find((t) => t.ms === 9000);
  assert.ok(heartbeat && stop);
  assert.ok(heartbeat.ms < 1000);
  assert.ok(stop.ms < 10000);
});

test("窗口回话后停止重发并记录 hello 结果", () => {
  const b = runBoot();
  const first = b.sent[0];
  b.listeners.forEach((fn) =>
    fn({ source: b.sandbox.parent, data: { novadesk: 1, id: first.id, result: { theme: "dark" } } }),
  );
  const heartbeat = b.timers.find((t) => t.ms === 400);
  heartbeat.fn();
  assert.equal(b.sent.length, 1);
  assert.equal(b.sandbox.__novadeskHello.theme, "dark");
});

test("来自非父窗口或非 novadesk 协议的消息被忽略", () => {
  const b = runBoot();
  b.listeners.forEach((fn) => fn({ source: { name: "别处" }, data: { novadesk: 1, id: b.sent[0].id } }));
  b.listeners.forEach((fn) => fn({ source: b.sandbox.parent, data: { hello: "world" } }));
  const heartbeat = b.timers.find((t) => t.ms === 400);
  heartbeat.fn();
  assert.equal(b.sent.length, 2);
});

test("postMessage 抛错时不卡死，下一次心跳继续报", () => {
  const b = runBoot({ throwOnPost: true });
  assert.equal(b.sent.length, 0);
  const heartbeat = b.timers.find((t) => t.ms === 400);
  assert.doesNotThrow(() => heartbeat.fn());
});

test("深色/浅色主题写到根元素，认不出的主题不乱设", () => {
  for (const [theme, expected] of [
    ["dark", "dark"],
    ["light", "light"],
    ["蓝色", null],
  ]) {
    const b = runBoot();
    const first = b.sent[0];
    b.listeners.forEach((fn) =>
      fn({ source: b.sandbox.parent, data: { novadesk: 1, id: first.id, result: { theme } } }),
    );
    assert.equal(b.sandbox.document.documentElement.getAttribute("data-theme"), expected, theme);
  }
});

test("没有主题信息时不报错", () => {
  const b = runBoot();
  const first = b.sent[0];
  assert.doesNotThrow(() => {
    b.listeners.forEach((fn) =>
      fn({ source: b.sandbox.parent, data: { novadesk: 1, id: first.id, result: {} } }),
    );
  });
});
