// 中间件测试：只测「发往某个供应商的系统提示词/消息文本是否按正则改写」。
// 用 node:test 跑：npm test
import test from "node:test";
import assert from "node:assert/strict";
import { onProvider } from "../prompt-regex.middleware.js";

// 一条规则的默认值：启用、不限供应商、不限模型、只改系统提示词、全局替换。
function rule(over = {}) {
  return {
    id: "r1",
    enabled: true,
    provider: "",
    model: "",
    target: "system",
    pattern: "",
    flags: "g",
    replacement: "",
    ...over,
  };
}

// 一个 onProvider 的 ctx：默认 chat 协议、供应商 p1。
function ctx(options, extra = {}) {
  return {
    protocol: "chat",
    provider: { id: "p1" },
    options,
    state: {},
    ...extra,
  };
}

function opts(rules, over = {}) {
  return { enabled: true, rules, ...over };
}

// ---------------------------------------------------------------------------
// 开关、空配置
// ---------------------------------------------------------------------------

test("未启用时一个字节都不动", () => {
  const body = { messages: [{ role: "system", content: "Foo" }] };
  const out = onProvider(body, ctx(opts([rule({ pattern: "Foo", replacement: "Bar" })], { enabled: false })));
  assert.equal(out, undefined);
  assert.equal(body.messages[0].content, "Foo");
});

test("enabled 写成字符串/数字也算开启", () => {
  for (const v of ["true", 1, "on", "yes"]) {
    const body = { messages: [{ role: "system", content: "Foo" }] };
    onProvider(body, ctx({ enabled: v, rules: [rule({ pattern: "Foo", replacement: "Bar" })] }));
    assert.equal(body.messages[0].content, "Bar", `enabled=${v} 应当生效`);
  }
});

test("没有规则、规则数组类型不对、body 不对都不崩", () => {
  const body = { messages: [{ role: "system", content: "Foo" }] };
  assert.equal(onProvider(body, ctx(opts([]))), undefined);
  assert.equal(onProvider(body, ctx({ enabled: true, rules: "x" })), undefined);
  assert.equal(onProvider(null, ctx(opts([rule({ pattern: "F", replacement: "B" })]))), undefined);
  assert.equal(onProvider(body, undefined), undefined);
});

test("禁用规则被跳过，启用规则照常执行", () => {
  const body = { messages: [{ role: "system", content: "Foo" }] };
  onProvider(
    body,
    ctx(
      opts([
        rule({ id: "a", enabled: false, pattern: "Foo", replacement: "Nope" }),
        rule({ id: "b", pattern: "Foo", replacement: "Bar" }),
      ]),
    ),
  );
  assert.equal(body.messages[0].content, "Bar");
});

// ---------------------------------------------------------------------------
// 作用位置：system / messages / all
// ---------------------------------------------------------------------------

test("默认只改系统提示词，不动用户消息", () => {
  const body = {
    messages: [
      { role: "system", content: "secret Foo" },
      { role: "user", content: "user Foo" },
    ],
  };
  onProvider(body, ctx(opts([rule({ pattern: "Foo", replacement: "Bar" })])));
  assert.equal(body.messages[0].content, "secret Bar");
  assert.equal(body.messages[1].content, "user Foo");
});

test("target=messages 只改消息，不动系统提示词", () => {
  const body = {
    messages: [
      { role: "system", content: "secret Foo" },
      { role: "user", content: "user Foo" },
    ],
  };
  onProvider(body, ctx(opts([rule({ target: "messages", pattern: "Foo", replacement: "Bar" })])));
  assert.equal(body.messages[0].content, "secret Foo");
  assert.equal(body.messages[1].content, "user Bar");
});

test("target=all 两处都改", () => {
  const body = {
    messages: [
      { role: "system", content: "secret Foo" },
      { role: "user", content: "user Foo" },
    ],
  };
  onProvider(body, ctx(opts([rule({ target: "all", pattern: "Foo", replacement: "Bar" })])));
  assert.equal(body.messages[0].content, "secret Bar");
  assert.equal(body.messages[1].content, "user Bar");
});

test("chat: developer 角色按系统提示词处理", () => {
  const body = { messages: [{ role: "developer", content: "Foo" }] };
  onProvider(body, ctx(opts([rule({ pattern: "Foo", replacement: "Bar" })])));
  assert.equal(body.messages[0].content, "Bar");
});

test("chat: 数组内容只改 text 块，图片块原样保留", () => {
  const body = {
    messages: [
      {
        role: "system",
        content: [
          { type: "text", text: "Foo" },
          { type: "image_url", image_url: { url: "https://x/y.png" } },
        ],
      },
    ],
  };
  onProvider(body, ctx(opts([rule({ pattern: "Foo", replacement: "Bar" })])));
  assert.equal(body.messages[0].content[0].text, "Bar");
  assert.equal(body.messages[0].content[1].type, "image_url");
  assert.equal(body.messages[0].content[1].image_url.url, "https://x/y.png");
});

// ---------------------------------------------------------------------------
// 协议位置
// ---------------------------------------------------------------------------

test("anthropic: system 字符串", () => {
  const body = { system: "Foo", messages: [] };
  onProvider(body, ctx(opts([rule({ pattern: "Foo", replacement: "Bar" })]), { protocol: "anthropic" }));
  assert.equal(body.system, "Bar");
});

test("anthropic: system 文本块数组，cache_control 等字段保留", () => {
  const body = {
    system: [
      { type: "text", text: "Foo", cache_control: { type: "ephemeral" } },
      { type: "text", text: "Other" },
    ],
    messages: [],
  };
  onProvider(body, ctx(opts([rule({ pattern: "Foo", replacement: "Bar" })]), { protocol: "anthropic" }));
  assert.equal(body.system[0].text, "Bar");
  assert.deepEqual(body.system[0].cache_control, { type: "ephemeral" });
  assert.equal(body.system[1].text, "Other");
});

test("anthropic: 消息里的 text 块也能按 target=messages 改写", () => {
  const body = {
    system: "keep",
    messages: [
      { role: "user", content: [{ type: "text", text: "Foo" }] },
      { role: "assistant", content: "Foo" },
    ],
  };
  onProvider(
    body,
    ctx(opts([rule({ target: "messages", pattern: "Foo", replacement: "Bar" })]), { protocol: "anthropic" }),
  );
  assert.equal(body.system, "keep");
  assert.equal(body.messages[0].content[0].text, "Bar");
  assert.equal(body.messages[1].content, "Bar");
});

test("responses: instructions 与 input 的 system/developer 项", () => {
  const body = {
    instructions: "Sys Foo",
    input: [
      { role: "system", content: "Also Foo" },
      { role: "developer", content: [{ type: "input_text", text: "Dev Foo" }] },
      { role: "user", content: "User Foo" },
    ],
  };
  onProvider(body, ctx(opts([rule({ pattern: "Foo", replacement: "Bar" })]), { protocol: "responses" }));
  assert.equal(body.instructions, "Sys Bar");
  assert.equal(body.input[0].content, "Also Bar");
  assert.equal(body.input[1].content[0].text, "Dev Bar");
  assert.equal(body.input[2].content, "User Foo");
});

test("responses: target=messages 只改非系统输入项", () => {
  const body = {
    instructions: "Sys Foo",
    input: [
      { role: "system", content: "Sys Foo" },
      { role: "user", content: "User Foo" },
    ],
  };
  onProvider(
    body,
    ctx(opts([rule({ target: "messages", pattern: "Foo", replacement: "Bar" })]), { protocol: "responses" }),
  );
  assert.equal(body.instructions, "Sys Foo");
  assert.equal(body.input[0].content, "Sys Foo");
  assert.equal(body.input[1].content, "User Bar");
});

test("gemini: systemInstruction 与 contents 的 text part", () => {
  const body = {
    systemInstruction: { parts: [{ text: "Sys Foo" }] },
    contents: [
      { role: "user", parts: [{ text: "User Foo" }, { inlineData: { mimeType: "image/png", data: "xx" } }] },
    ],
  };
  onProvider(body, ctx(opts([rule({ pattern: "Foo", replacement: "Bar" })]), { protocol: "gemini" }));
  assert.equal(body.systemInstruction.parts[0].text, "Sys Bar");
  assert.equal(body.contents[0].parts[0].text, "User Foo");
  assert.equal(body.contents[0].parts[1].inlineData.mimeType, "image/png");
});

test("gemini: target=messages 改 contents；snake_case 字段保留原名", () => {
  const body = {
    system_instruction: { parts: [{ text: "Sys Foo" }] },
    contents: [{ parts: [{ text: "User Foo" }] }],
  };
  onProvider(
    body,
    ctx(opts([rule({ target: "messages", pattern: "Foo", replacement: "Bar" })]), { protocol: "gemini" }),
  );
  assert.equal(body.system_instruction.parts[0].text, "Sys Foo");
  assert.equal(body.systemInstruction, undefined);
  assert.equal(body.contents[0].parts[0].text, "User Bar");
});

test("gemini: systemInstruction 还是纯字符串时也能改", () => {
  const body = { system_instruction: "Sys Foo", contents: [] };
  onProvider(body, ctx(opts([rule({ pattern: "Foo", replacement: "Bar" })]), { protocol: "gemini" }));
  assert.equal(body.system_instruction, "Sys Bar");
});

test("未知协议不猜，原样返回", () => {
  const body = { system: "Foo", messages: [] };
  const out = onProvider(body, ctx(opts([rule({ pattern: "Foo", replacement: "Bar" })]), { protocol: "weird" }));
  assert.equal(out, undefined);
  assert.equal(body.system, "Foo");
});

test("body 形状能识别协议时，ctx.protocol 缺失也能工作", () => {
  const body = { system: "Foo", messages: [] };
  const c = ctx(opts([rule({ pattern: "Foo", replacement: "Bar" })]));
  delete c.protocol;
  onProvider(body, c);
  assert.equal(body.system, "Bar");
});

// ---------------------------------------------------------------------------
// 供应商 / 模型作用范围
// ---------------------------------------------------------------------------

test("供应商规则只对同名供应商生效（大小写不敏感）", () => {
  const hit = { messages: [{ role: "system", content: "Foo" }] };
  onProvider(hit, ctx(opts([rule({ provider: "Codex", pattern: "Foo", replacement: "Bar" })]), { provider: { id: "codex" } }));
  assert.equal(hit.messages[0].content, "Bar");

  const miss = { messages: [{ role: "system", content: "Foo" }] };
  onProvider(miss, ctx(opts([rule({ provider: "codex", pattern: "Foo", replacement: "Bar" })]), { provider: { id: "other" } }));
  assert.equal(miss.messages[0].content, "Foo");
});

test("供应商匹配也认显示名", () => {
  const body = { messages: [{ role: "system", content: "Foo" }] };
  onProvider(
    body,
    ctx(opts([rule({ provider: "codex", pattern: "Foo", replacement: "Bar" })]), {
      provider: { id: "acme", name: "Codex" },
    }),
  );
  assert.equal(body.messages[0].content, "Bar");
});

test("供应商结尾带 * 是前缀匹配", () => {
  const body = { messages: [{ role: "system", content: "Foo" }] };
  onProvider(
    body,
    ctx(opts([rule({ provider: "code*", pattern: "Foo", replacement: "Bar" })]), { provider: { id: "codex" } }),
  );
  assert.equal(body.messages[0].content, "Bar");
});

test("不限供应商的规则对所有供应商生效", () => {
  for (const id of ["a", "b"]) {
    const body = { messages: [{ role: "system", content: "Foo" }] };
    onProvider(body, ctx(opts([rule({ pattern: "Foo", replacement: "Bar" })]), { provider: { id } }));
    assert.equal(body.messages[0].content, "Bar", `provider=${id}`);
  }
});

test("配了供应商但 ctx 里取不到供应商时不替换（fail-closed）", () => {
  const body = { messages: [{ role: "system", content: "Foo" }] };
  const c = ctx(opts([rule({ provider: "codex", pattern: "Foo", replacement: "Bar" })]));
  c.provider = undefined;
  onProvider(body, c);
  assert.equal(body.messages[0].content, "Foo");
});

test("取不到供应商时可以用模型 id 的斜杠前缀兜底", () => {
  const body = { model: "codex/gpt-5", messages: [{ role: "system", content: "Foo" }] };
  const c = ctx(opts([rule({ provider: "codex", pattern: "Foo", replacement: "Bar" })]));
  c.provider = undefined;
  onProvider(body, c);
  assert.equal(body.messages[0].content, "Bar");
});

test("模型前缀规则：短名和带供应商全名都能命中", () => {
  for (const model of ["gpt-5.2", "openai/gpt-5.2"]) {
    const body = { messages: [{ role: "system", content: "Foo" }] };
    onProvider(
      body,
      ctx(opts([rule({ model: "gpt-5*", pattern: "Foo", replacement: "Bar" })]), {
        provider: { id: "openai", model },
      }),
    );
    assert.equal(body.messages[0].content, "Bar", `model=${model}`);
  }
});

test("模型规则不匹配时不动", () => {
  const body = { messages: [{ role: "system", content: "Foo" }] };
  onProvider(
    body,
    ctx(opts([rule({ model: "claude*", pattern: "Foo", replacement: "Bar" })]), {
      provider: { id: "openai", model: "gpt-5.2" },
    }),
  );
  assert.equal(body.messages[0].content, "Foo");
});

test("供应商和模型同时配置时是 AND", () => {
  const okBody = { messages: [{ role: "system", content: "Foo" }] };
  onProvider(
    okBody,
    ctx(opts([rule({ provider: "openai", model: "gpt-5*", pattern: "Foo", replacement: "Bar" })]), {
      provider: { id: "openai", model: "gpt-5.2" },
    }),
  );
  assert.equal(okBody.messages[0].content, "Bar");

  const badBody = { messages: [{ role: "system", content: "Foo" }] };
  onProvider(
    badBody,
    ctx(opts([rule({ provider: "openai", model: "gpt-5*", pattern: "Foo", replacement: "Bar" })]), {
      provider: { id: "openai", model: "o3" },
    }),
  );
  assert.equal(badBody.messages[0].content, "Foo");
});

// ---------------------------------------------------------------------------
// 正则语义
// ---------------------------------------------------------------------------

test("g 标志替换全部，无 g 只替换第一处", () => {
  const all = { messages: [{ role: "system", content: "a a a" }] };
  onProvider(all, ctx(opts([rule({ pattern: "a", flags: "g", replacement: "b" })])));
  assert.equal(all.messages[0].content, "b b b");

  const first = { messages: [{ role: "system", content: "a a a" }] };
  onProvider(first, ctx(opts([rule({ pattern: "a", flags: "", replacement: "b" })])));
  assert.equal(first.messages[0].content, "b a a");
});

test("i/m/s 标志与捕获组替换都按 JS 正则语义工作", () => {
  const body = { messages: [{ role: "system", content: "Line1\nTOKEN=abc\nline3" }] };
  onProvider(
    body,
    ctx(
      opts([
        rule({
          pattern: "^token=(\\w+)$",
          flags: "gims",
          replacement: "secret=[$1]",
        }),
      ]),
    ),
  );
  assert.equal(body.messages[0].content, "Line1\nsecret=[abc]\nline3");
});

test("非法正则只跳过这一条，后面的规则继续", () => {
  const body = { messages: [{ role: "system", content: "Foo" }] };
  onProvider(
    body,
    ctx(
      opts([
        rule({ id: "bad", pattern: "([", flags: "g", replacement: "x" }),
        rule({ id: "good", pattern: "Foo", replacement: "Bar" }),
      ]),
    ),
  );
  assert.equal(body.messages[0].content, "Bar");
});

test("非法标志被丢掉，未知字符不会让整条规则崩掉", () => {
  const body = { messages: [{ role: "system", content: "Foo foo" }] };
  onProvider(body, ctx(opts([rule({ pattern: "Foo", flags: "gGiZ", replacement: "Bar" })])));
  assert.equal(body.messages[0].content, "Bar Bar");
});

test("空正则跳过", () => {
  const body = { messages: [{ role: "system", content: "Foo" }] };
  onProvider(body, ctx(opts([rule({ pattern: "", replacement: "Bar" })])));
  assert.equal(body.messages[0].content, "Foo");
});

test("规则按数组顺序执行，前一条的结果是后一条的输入", () => {
  const body = { messages: [{ role: "system", content: "a" }] };
  onProvider(
    body,
    ctx(
      opts([
        rule({ id: "1", pattern: "a", replacement: "b" }),
        rule({ id: "2", pattern: "b", replacement: "c" }),
      ]),
    ),
  );
  assert.equal(body.messages[0].content, "c");
});

test("没有匹配时返回 undefined", () => {
  const body = { messages: [{ role: "system", content: "Foo" }] };
  const out = onProvider(body, ctx(opts([rule({ pattern: "Nope", replacement: "Bar" })])));
  assert.equal(out, undefined);
  assert.equal(body.messages[0].content, "Foo");
});

test("冻结的 body 不让请求崩掉", () => {
  const body = { messages: [Object.freeze({ role: "system", content: "Foo" })] };
  Object.freeze(body.messages);
  Object.freeze(body);
  assert.doesNotThrow(() => onProvider(body, ctx(opts([rule({ pattern: "Foo", replacement: "Bar" })]))));
  assert.equal(body.messages[0].content, "Foo");
});

test("替换字符串里的 $&、$$ 等按 JS 语义处理", () => {
  const body = { messages: [{ role: "system", content: "Foo" }] };
  onProvider(body, ctx(opts([rule({ pattern: "Foo", replacement: "[$&] $$" })])));
  assert.equal(body.messages[0].content, "[Foo] $");
});

test("空替换表示删除匹配内容", () => {
  const body = { messages: [{ role: "system", content: "keep DEL keep" }] };
  onProvider(body, ctx(opts([rule({ pattern: " ?DEL ?", replacement: "" })])));
  assert.equal(body.messages[0].content, "keepkeep");
});
