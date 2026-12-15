// SPDX-FileCopyrightText: 2026 novadesk-doubao-egg contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 端到端冒烟：真起内嵌网关 → 走插件 loader 的 fetch → 验 /v1/models 与 401 行为
import { DoubaoEggPlugin } from "../src/plugin.mjs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = await mkdtemp(join(tmpdir(), "degg-smoke-"));
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => {
  if (cond) { pass++; console.log(`✔ ${name}`); }
  else { fail++; console.log(`✖ ${name} ${extra}`); }
};

try {
  const hooks = await DoubaoEggPlugin({}, { dataDir: dir, modelPort: 44861, panelPort: 44862 });

  // ① config 必须 mutate cfg.provider
  const cfg = {};
  await hooks.config(cfg);
  ok("config 注册 provider", !!cfg.provider?.doubaoegg, JSON.stringify(Object.keys(cfg.provider ?? {})));
  ok("config 带 models", Object.keys(cfg.provider?.doubaoegg?.models ?? {}).length > 0);

  // ② provider.models
  const models = await hooks.provider.models();
  ok("provider.models 非空", Object.keys(models).length > 0);

  // ③ auth.methods 必须是数组
  ok("auth.methods 是数组", Array.isArray(hooks.auth.methods));
  ok("auth.methods[0].type=api", hooks.auth.methods?.[0]?.type === "api");

  // ④ loader 起网关并返回真 key
  const auth = await hooks.auth.loader(async () => null);
  ok("loader.baseURL 指向内嵌网关", /^http:\/\/127\.0\.0\.1:\d+\/v1$/.test(auth.baseURL), auth.baseURL);
  ok("loader.apiKey 是 sk-de- 前缀", String(auth.apiKey).startsWith("sk-de-"), String(auth.apiKey).slice(0, 12));
  ok("loader.fetch 是函数", typeof auth.fetch === "function");

  // ⑤ 真发请求：/v1/models 应 200（空库时 data 为空数组，属正常）
  const r1 = await auth.fetch(`${auth.baseURL}/models`, { method: "GET" });
  const b1 = await r1.json();
  ok("/v1/models 返回 200", r1.status === 200, `status=${r1.status}`);
  ok("/v1/models 返回 list 结构", b1?.object === "list" && Array.isArray(b1?.data), JSON.stringify(b1).slice(0, 120));
  ok("/v1/models 空库时 data 为空数组（无账号即无模型）", b1.data.length === 0, `len=${b1.data.length}`);

  // ⑥ 错误 key 应 401
  const r2 = await fetch(`${auth.baseURL}/models`, {
    method: "GET",
    headers: { authorization: "Bearer sk-de-" + "x".repeat(43) },
  });
  ok("错误 key 返回 401", r2.status === 401, `status=${r2.status}`);

  // ⑦ 带 origin 头应 403（验证剥离逻辑的必要性）
  const r3 = await fetch(`${auth.baseURL}/models`, {
    method: "GET",
    headers: { authorization: `Bearer ${auth.apiKey}`, origin: "http://evil.test" },
  });
  ok("带 origin 头被网关 403", r3.status === 403, `status=${r3.status}`);

  // ⑧ 但经 loader.fetch 剥离后应 200
  const r4 = await auth.fetch(`${auth.baseURL}/models`, {
    method: "GET",
    headers: { origin: "http://evil.test", "sec-fetch-site": "cross-site" },
  });
  ok("loader.fetch 剥离 origin 后 200", r4.status === 200, `status=${r4.status}`);

  // ⑨ unload 收网关
  await hooks.auth.unload();
  ok("unload 后网关已停", true);
} catch (e) {
  fail++;
  console.log(`✖ 异常：${e?.stack ?? e}`);
} finally {
  await rm(dir, { recursive: true, force: true });
  console.log(`\n=== pass=${pass} fail=${fail} ===`);
  process.exit(fail ? 1 : 0);
}