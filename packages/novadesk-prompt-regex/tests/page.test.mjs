// 页面逻辑测试：用一个最小 DOM 桩跑 page.js，验证选项回填、规则编辑、
// 保存校验、供应商列表、预览与未保存修改保护。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

// ---------------------------------------------------------------------------
// 最小 DOM 桩
// ---------------------------------------------------------------------------

function makeEl(tag) {
  const el = {
    tagName: (tag || "div").toUpperCase(),
    children: [],
    parent: null,
    style: {},
    dataset: {},
    className: "",
    textContent: "",
    value: "",
    checked: false,
    disabled: false,
    hidden: false,
    type: "",
    rows: 0,
    placeholder: "",
    spellcheck: true,
    id: "",
    title: "",
    _attrs: {},
    _listeners: {},
    appendChild(c) {
      this.children.push(c);
      c.parent = this;
      return c;
    },
    removeChild(c) {
      const i = this.children.indexOf(c);
      if (i >= 0) this.children.splice(i, 1);
      c.parent = null;
      return c;
    },
    replaceChildren(...cs) {
      for (const c of this.children) c.parent = null;
      this.children = [];
      for (const c of cs) this.appendChild(c);
    },
    remove() {
      if (this.parent) this.parent.removeChild(this);
    },
    addEventListener(t, fn) {
      (this._listeners[t] = this._listeners[t] || []).push(fn);
    },
    fire(t, ev) {
      for (const fn of this._listeners[t] || []) fn(ev || { preventDefault() {} });
    },
    setAttribute(k, v) {
      this._attrs[k] = String(v);
    },
    getAttribute(k) {
      return Object.prototype.hasOwnProperty.call(this._attrs, k) ? this._attrs[k] : null;
    },
    removeAttribute(k) {
      delete this._attrs[k];
    },
  };
  el.classList = {
    add(...cs) {
      for (const c of cs) {
        if (!el.classList.contains(c)) el.className = (el.className + " " + c).trim();
      }
    },
    remove(...cs) {
      el.className = el.className
        .split(/\s+/)
        .filter((x) => x && !cs.includes(x))
        .join(" ");
    },
    toggle(c, force) {
      const has = el.classList.contains(c);
      const on = force === undefined ? !has : !!force;
      if (on) el.classList.add(c);
      else el.classList.remove(c);
      return on;
    },
    contains(c) {
      return el.className.split(/\s+/).includes(c);
    },
  };
  return el;
}

function makeDoc(ids) {
  const els = new Map();
  for (const id of ids) {
    const e = makeEl("div");
    e.id = id;
    els.set(id, e);
  }
  return {
    _els: els,
    body: makeEl("body"),
    head: makeEl("head"),
    documentElement: makeEl("html"),
    getElementById: (id) => els.get(id) || null,
    createElement: (tag) => makeEl(tag),
    createTextNode: (text) => ({ nodeType: 3, textContent: String(text) }),
    addEventListener() {},
    querySelectorAll() {
      return [];
    },
  };
}

const IDS = [
  "boot-hint",
  "rules",
  "empty",
  "add-rule",
  "provider-list",
  "provider-hint",
  "sample",
  "test-provider",
  "test-model",
  "run-test",
  "test-result",
  "test-status",
  "enabled",
  "save",
  "reload",
  "status",
  "current",
  "current-body",
];

function runPage(opts = {}) {
  const doc = makeDoc(IDS);
  // 页面里的按钮文案来自 index.html；桩里补上，避免把“空文案”当成真实初始状态。
  doc.getElementById("reload").textContent = "重新读取";
  const calls = [];
  const reads = [];
  const novadesk = {
    ready: Promise.resolve(),
    options: opts.noOptions
      ? undefined
      : {
          get: () => Promise.resolve(opts.stored ?? {}),
          set: (v) => {
            calls.push(JSON.parse(JSON.stringify(v)));
            opts.stored = v;
            return Promise.resolve(v);
          },
        },
    read: opts.read
      ? (name, params) => {
          reads.push({ name, params });
          return opts.read(name, params);
        }
      : undefined,
  };
  const sandbox = {
    document: doc,
    globalThis: null,
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    Promise,
  };
  sandbox.globalThis = sandbox;
  sandbox.novadesk = novadesk;
  const src = readFileSync(new URL("../page/page.js", import.meta.url), "utf8");
  const ctx = vm.createContext(sandbox);
  vm.runInContext(src, ctx, { filename: "page.js" });
  return { doc, sandbox, calls, reads, opts };
}

const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async (n = 4) => {
  for (let i = 0; i < n; i++) await tick();
};

function cardOf(doc, index) {
  const box = doc.getElementById("rules");
  return box.children[index];
}

function fieldsOf(card) {
  const out = {};
  (function walk(node) {
    for (const c of node.children || []) {
      if (c.dataset && c.dataset.field) out[c.dataset.field] = c;
      walk(c);
    }
  })(card);
  return out;
}

function buttonOf(card, act) {
  let found = null;
  (function walk(node) {
    for (const c of node.children || []) {
      if (c.dataset && c.dataset.act === act) found = c;
      walk(c);
    }
  })(card);
  return found;
}

// ---------------------------------------------------------------------------
// 回填
// ---------------------------------------------------------------------------

test("读取已保存的选项并回填到规则卡片", async () => {
  const { doc } = runPage({
    stored: {
      enabled: true,
      rules: [
        {
          id: "r1",
          enabled: true,
          provider: "codex",
          model: "",
          target: "system",
          pattern: "Foo",
          flags: "gi",
          replacement: "Bar",
        },
      ],
    },
  });
  await settle();
  assert.equal(doc.getElementById("enabled").checked, true);
  const f = fieldsOf(cardOf(doc, 0));
  assert.equal(f.provider.value, "codex");
  assert.equal(f.pattern.value, "Foo");
  assert.equal(f.replacement.value, "Bar");
  assert.equal(f["flag-g"].checked, true);
  assert.equal(f["flag-i"].checked, true);
});

test("没有规则时显示空状态", async () => {
  const { doc } = runPage({ stored: { enabled: false, rules: [] } });
  await settle();
  assert.equal(doc.getElementById("rules").children.length, 0);
  assert.equal(doc.getElementById("empty").hidden, false);
});

test("未知 target 回退到 system，规则默认启用", async () => {
  const { doc } = runPage({
    stored: { enabled: false, rules: [{ id: "x", pattern: "a", flags: "g", replacement: "b", target: "乱写" }] },
  });
  await settle();
  const f = fieldsOf(cardOf(doc, 0));
  assert.equal(f.target.value, "system");
  assert.equal(f.enabled.checked, true);
});

// ---------------------------------------------------------------------------
// 编辑与保存
// ---------------------------------------------------------------------------

test("保存时按界面上的值写入规则", async () => {
  const { doc, calls } = runPage({ stored: { enabled: false, rules: [] } });
  await settle();
  doc.getElementById("add-rule").fire("click");
  const card = cardOf(doc, 0);
  const f = fieldsOf(card);
  f.provider.value = "codex";
  f.model.value = "gpt-5*";
  f.target.value = "all";
  f.pattern.value = "Foo";
  f.replacement.value = "Bar";
  f["flag-i"].checked = true;
  f["flag-i"].fire("change");
  doc.getElementById("enabled").checked = true;
  doc.getElementById("save").fire("click");
  await settle();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].enabled, true);
  assert.deepEqual(calls[0].rules[0], {
    id: calls[0].rules[0].id,
    enabled: true,
    provider: "codex",
    model: "gpt-5*",
    target: "all",
    pattern: "Foo",
    flags: "gi",
    replacement: "Bar",
  });
});

test("取消勾选替换全部后 flags 不含 g", async () => {
  const { doc, calls } = runPage({ stored: { enabled: true, rules: [] } });
  await settle();
  doc.getElementById("add-rule").fire("click");
  const f = fieldsOf(cardOf(doc, 0));
  f.pattern.value = "Foo";
  f.replacement.value = "Bar";
  f["flag-g"].checked = false;
  f["flag-g"].fire("change");
  doc.getElementById("save").fire("click");
  await settle();
  assert.equal(calls[0].rules[0].flags, "");
});

test("保存时保留手改的其它选项，不被冲掉", async () => {
  const { doc, calls } = runPage({
    stored: { enabled: true, rules: [], my_custom_key: "别动我" },
  });
  await settle();
  doc.getElementById("save").fire("click");
  await settle();
  assert.equal(calls[0].my_custom_key, "别动我");
});

test("非法正则拦住保存，并在状态栏指出第几条规则", async () => {
  const { doc, calls } = runPage({
    stored: {
      enabled: true,
      rules: [{ id: "r1", enabled: true, provider: "", pattern: "([", flags: "g", replacement: "x" }],
    },
  });
  await settle();
  doc.getElementById("save").fire("click");
  await settle();
  assert.equal(calls.length, 0, "非法正则不该保存");
  assert.match(doc.getElementById("status").textContent, /第 1 条规则的正则无效/);
  const f = fieldsOf(cardOf(doc, 0));
  assert.match(f.error.textContent, /正则无效/);
});

test("禁用的规则即使正则非法也不拦保存", async () => {
  const { doc, calls } = runPage({
    stored: {
      enabled: true,
      rules: [{ id: "r1", enabled: false, provider: "", pattern: "([", flags: "g", replacement: "x" }],
    },
  });
  await settle();
  doc.getElementById("save").fire("click");
  await settle();
  assert.equal(calls.length, 1);
});

test("正则留空的规则可以保存，但不会生效", async () => {
  const { doc, calls } = runPage({ stored: { enabled: true, rules: [] } });
  await settle();
  doc.getElementById("add-rule").fire("click");
  doc.getElementById("save").fire("click");
  await settle();
  assert.equal(calls.length, 1);
  assert.match(doc.getElementById("status").textContent, /没有有效规则/);
});

test("连续点两次保存只写一次", async () => {
  const { doc, calls } = runPage({ stored: { enabled: true, rules: [] } });
  await settle();
  const save = doc.getElementById("save");
  save.fire("click");
  save.fire("click");
  await settle();
  assert.equal(calls.length, 1);
});

// ---------------------------------------------------------------------------
// 增删改排序
// ---------------------------------------------------------------------------

test("添加规则插入默认值", async () => {
  const { doc } = runPage({ stored: { enabled: false, rules: [] } });
  await settle();
  doc.getElementById("add-rule").fire("click");
  assert.equal(doc.getElementById("rules").children.length, 1);
  const f = fieldsOf(cardOf(doc, 0));
  assert.equal(f.enabled.checked, true);
  assert.equal(f.target.value, "system");
  assert.equal(f["flag-g"].checked, true);
  assert.equal(f["flag-i"].checked, false);
});

test("删除规则后保存不再包含它", async () => {
  const { doc, calls } = runPage({
    stored: {
      enabled: true,
      rules: [{ id: "r1", enabled: true, provider: "", pattern: "a", flags: "g", replacement: "b" }],
    },
  });
  await settle();
  buttonOf(cardOf(doc, 0), "del").fire("click");
  assert.equal(doc.getElementById("rules").children.length, 0);
  doc.getElementById("save").fire("click");
  await settle();
  assert.deepEqual(calls[0].rules, []);
});

test("上移/下移改变保存顺序", async () => {
  const { doc, calls } = runPage({
    stored: {
      enabled: true,
      rules: [
        { id: "a", enabled: true, provider: "", pattern: "a", flags: "g", replacement: "1" },
        { id: "b", enabled: true, provider: "", pattern: "b", flags: "g", replacement: "2" },
      ],
    },
  });
  await settle();
  buttonOf(cardOf(doc, 1), "up").fire("click");
  doc.getElementById("save").fire("click");
  await settle();
  assert.deepEqual(
    calls[0].rules.map((r) => r.pattern),
    ["b", "a"],
  );
});

test("复制规则生成新 id，内容相同", async () => {
  const { doc, calls } = runPage({
    stored: {
      enabled: true,
      rules: [{ id: "a", enabled: true, provider: "codex", pattern: "Foo", flags: "gi", replacement: "Bar" }],
    },
  });
  await settle();
  buttonOf(cardOf(doc, 0), "dup").fire("click");
  assert.equal(doc.getElementById("rules").children.length, 2);
  doc.getElementById("save").fire("click");
  await settle();
  assert.equal(calls[0].rules.length, 2);
  assert.notEqual(calls[0].rules[0].id, calls[0].rules[1].id);
  assert.equal(calls[0].rules[1].pattern, "Foo");
});

// ---------------------------------------------------------------------------
// 供应商列表与预览
// ---------------------------------------------------------------------------

test("从 providers:list 读取供应商并填入 datalist", async () => {
  const { doc, reads } = runPage({
    stored: {},
    read: () => Promise.resolve({ providers: [{ id: "codex", name: "Codex" }, { id: "acme" }] }),
  });
  await settle();
  assert.equal(reads.length, 1);
  assert.equal(reads[0].name, "providers:list");
  const dl = doc.getElementById("provider-list");
  assert.equal(dl.children.length, 2);
  assert.equal(dl.children[0].value, "codex");
  assert.match(dl.children[0].textContent, /Codex/);
});

test("供应商列表读取失败时页面仍可用", async () => {
  const { doc } = runPage({
    stored: {},
    read: () => Promise.reject(new Error("nope")),
  });
  await settle();
  assert.match(doc.getElementById("provider-hint").textContent, /手动填写/);
  assert.equal(doc.getElementById("add-rule").disabled, false);
});

test("预览按供应商范围应用正则并显示结果", async () => {
  const { doc } = runPage({
    stored: {
      enabled: true,
      rules: [
        { id: "a", enabled: true, provider: "codex", target: "system", pattern: "Foo", flags: "gi", replacement: "Bar" },
        { id: "b", enabled: true, provider: "other", target: "system", pattern: "Foo", flags: "gi", replacement: "Nope" },
      ],
    },
  });
  await settle();
  doc.getElementById("sample").value = "foo and Foo";
  doc.getElementById("test-provider").value = "codex";
  doc.getElementById("run-test").fire("click");
  assert.equal(doc.getElementById("test-result").textContent, "Bar and Bar");
  assert.match(doc.getElementById("test-status").textContent, /1 条规则/);
});

test("预览供应商为空时只应用不限供应商的规则", async () => {
  const { doc } = runPage({
    stored: {
      enabled: true,
      rules: [
        { id: "a", enabled: true, provider: "", pattern: "Foo", flags: "g", replacement: "All" },
        { id: "b", enabled: true, provider: "codex", pattern: "Foo", flags: "g", replacement: "Scoped" },
      ],
    },
  });
  await settle();
  doc.getElementById("sample").value = "Foo";
  doc.getElementById("run-test").fire("click");
  assert.equal(doc.getElementById("test-result").textContent, "All");
});

test("预览遇到非法正则时跳过并提示", async () => {
  const { doc } = runPage({
    stored: {
      enabled: true,
      rules: [{ id: "a", enabled: true, provider: "", pattern: "([", flags: "g", replacement: "x" }],
    },
  });
  await settle();
  doc.getElementById("sample").value = "Foo";
  doc.getElementById("run-test").fire("click");
  assert.match(doc.getElementById("test-status").textContent, /正则无效/);
});

// ---------------------------------------------------------------------------
// 未保存修改与桥接失败
// ---------------------------------------------------------------------------

test("有未保存修改时点重新读取先提醒，不立刻丢弃", async () => {
  const { doc } = runPage({
    stored: { enabled: true, rules: [{ id: "a", pattern: "old", flags: "g", replacement: "" }] },
  });
  await settle();
  const f = fieldsOf(cardOf(doc, 0));
  f.pattern.value = "changed";
  f.pattern.fire("input");
  doc.getElementById("reload").fire("click");
  await settle();
  assert.equal(fieldsOf(cardOf(doc, 0)).pattern.value, "changed");
  assert.equal(doc.getElementById("reload").textContent, "确认重新读取");
  assert.match(doc.getElementById("status").textContent, /再点一次/);
});

test("再点一次重新读取才丢弃修改，恢复已保存的值", async () => {
  const { doc } = runPage({
    stored: { enabled: true, rules: [{ id: "a", pattern: "old", flags: "g", replacement: "" }] },
  });
  await settle();
  const f = fieldsOf(cardOf(doc, 0));
  f.pattern.value = "changed";
  f.pattern.fire("input");
  doc.getElementById("reload").fire("click");
  doc.getElementById("reload").fire("click");
  await settle();
  assert.equal(fieldsOf(cardOf(doc, 0)).pattern.value, "old");
  assert.equal(doc.getElementById("reload").textContent, "重新读取");
});

test("提醒之后再改字段，重新读取又要提醒一次", async () => {
  const { doc } = runPage({
    stored: { enabled: true, rules: [{ id: "a", pattern: "old", flags: "g", replacement: "" }] },
  });
  await settle();
  const f = fieldsOf(cardOf(doc, 0));
  f.pattern.value = "changed";
  f.pattern.fire("input");
  doc.getElementById("reload").fire("click");
  f.pattern.value = "changed again";
  f.pattern.fire("input");
  assert.equal(doc.getElementById("status").textContent, "");
  doc.getElementById("reload").fire("click");
  await settle();
  assert.equal(fieldsOf(cardOf(doc, 0)).pattern.value, "changed again");
  assert.equal(doc.getElementById("reload").textContent, "确认重新读取");
});

test("没有未保存修改时重新读取不提醒", async () => {
  const { doc } = runPage({
    stored: { enabled: true, rules: [{ id: "a", pattern: "old", flags: "g", replacement: "" }] },
  });
  await settle();
  doc.getElementById("reload").fire("click");
  await settle();
  assert.equal(doc.getElementById("reload").textContent, "重新读取");
  assert.equal(doc.getElementById("status").textContent, "");
});

test("桥接缺少 options 时给出中文提示，不抛英文异常", async () => {
  const { doc } = runPage({ noOptions: true });
  await settle();
  doc.getElementById("save").fire("click");
  await settle();
  const status = doc.getElementById("status").textContent;
  assert.match(status, /保存失败|读取失败/);
  assert.ok(!/Cannot read properties/.test(status));
});
