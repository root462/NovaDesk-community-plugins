// SPDX-FileCopyrightText: 2026 novadesk-doubao-egg contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 集成测试：真起内嵌网关、验二次启动、api.url 真实端点、dataDir 拒 /sdcard、真发聊天路由
import { DoubaoEggPlugin } from "../src/plugin.mjs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

let pass = 0, fail = 0;
const ok = (n, c, extra = "") => { if (c) { pass++; console.log(`✔ ${n}`); } else { fail++; console.log(`✖ ${n} ${extra}`); } };

// 用私有临时目录（tmpdir 在应用私有区，非 /sdcard）
const base = await mkdtemp(join(tmpdir(), "degg-int-"));
try {
  // ① config 的 model.api.url 必须是 /v1/chat/completions，绝非 /models 占位
  const hooks = await DoubaoEggPlugin({}, { dataDir: base });
  const cfg = {};
  await hooks.config(cfg);
  const models = cfg.provider.doubaoegg.models;
  const firstModel = Object.values(models)[0];
  ok("config.model.api.url 是完整 chat 端点", /\/v1\/chat\/completions$/.test(firstModel.api.url), firstModel.api.url);
  ok("config.model.api.url 不是占位 /models", !/\/models$/.test(firstModel.api.url));

  // ② auth.methods 形状：数组、label 是字符串、placeholder 顶层、prompts[].message 是字符串
  ok("auth.methods 是数组", Array.isArray(hooks.auth.methods));
  const m0 = hooks.auth.methods[0];
  ok("methods[0].label 是字符串", typeof m0.label === "string");
  ok("methods[0].placeholder 在顶层", typeof m0.placeholder === "string");
  ok("methods[0].prompts[0].message 是字符串", typeof m0.prompts?.[0]?.message === "string");

  // ③ loader 起网关并返回真 key
  const auth = await hooks.auth.loader(async () => null);
  ok("loader.baseURL = /v1", /^http:\/\/127\.0\.0\.1:\d+\/v1$/.test(auth.baseURL), auth.baseURL);
  ok("loader.apiKey 是 sk-de-", String(auth.apiKey).startsWith("sk-de-"));
  const port = auth.baseURL.match(/:(\d+)\//)[1];

  // ④ provider.models 的 api.url 应指向真实端口（起网关后）
  const liveModels = await hooks.provider.models();
  const liveFirst = Object.values(liveModels)[0];
  ok("运行期 model.api.url 指向真实端口", liveFirst.api.url.includes(`:${port}/v1/chat/completions`), liveFirst.api.url);

  // ⑤ /v1/models 200
  const r1 = await auth.fetch(`${auth.baseURL}/models`, { method: "GET" });
  ok("/v1/models 200", r1.status === 200, `status=${r1.status}`);

  // ⑥ 真发聊天：空库无模型 → 但路由应走到网关（返回 400/404 业务错误，而非连接失败/404 路由缺失）
  const r2 = await auth.fetch(`${auth.baseURL}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: "doubao-seed-1-6", messages: [{ role: "user", content: "hi" }] }),
  });
  const body2 = await r2.json().catch(() => ({}));
  // 网关路由存在（非 404 未找到该模型接口），而是 model_not_found / 无账号业务错误
  ok("聊天路由存在（非 404 路由缺失）", r2.status !== 404 || body2?.error?.type !== undefined, `status=${r2.status} type=${body2?.error?.type}`);

  // ⑦ 二次启动（同一 dataDir）必须成功——这是 P0-3 的核心回归
  await hooks.auth.unload();
  const hooks2 = await DoubaoEggPlugin({}, { dataDir: base });
  let secondOk = true, secondErr = "";
  try { const a2 = await hooks2.auth.loader(async () => null); await hooks2.auth.unload(); }
  catch (e) { secondOk = false; secondErr = e?.message; }
  ok("二次启动成功（P0-3 回归）", secondOk, secondErr);

  // ⑧ dataDir 落 /sdcard 必须被拒
  let rejected = false, msg = "";
  try { resolveDataDirCheck("/storage/emulated/0/M/doubao"); }
  catch (e) { rejected = true; msg = e.message; }
  // 通过 hooks 触发：构造一个 dataDir=/sdcard 的插件并起 loader
  let sr = false, sm = "";
  try {
    const h3 = await DoubaoEggPlugin({}, { dataDir: "/storage/emulated/0/M/_should_reject" });
    await h3.auth.loader(async () => null);
  } catch (e) { sr = true; sm = e.message; }
  ok("dataDir=/sdcard 被拒绝（P0-3 防护）", sr, sm.slice(0, 80));
} catch (e) {
  fail++; console.log(`✖ 异常：${e?.stack ?? e}`);
} finally {
  await rm(base, { recursive: true, force: true });
  console.log(`\n=== PASS=${pass} FAIL=${fail} ===`);
  process.exit(fail ? 1 : 0);
}

function resolveDataDirCheck() { /* 占位，实际走 hooks 验证 */ }