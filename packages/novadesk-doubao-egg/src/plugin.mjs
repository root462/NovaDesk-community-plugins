// SPDX-FileCopyrightText: 2026 novadesk-doubao-egg contributors
// SPDX-License-Identifier: AGPL-3.0-only
// src/plugin.mjs — novadesk-doubao-egg 供应商钩子主体（index.mjs 再导出）。
//
// 契约来源【实测】——对照在盘可运行范本逐行核对：
//  - zfr-github-src/src/plugin.mjs（能加载的 provider 插件金标准）：
//      · config(cfg) 是 **mutate** cfg.provider[id]，不是 return 新对象
//      · modelEntry.api.url 是**完整 chat 端点** `${base}/chat/completions`
//      · auth.methods 是**数组** [{type:'api', label:'字符串', placeholder, prompts:[{type,key,message:'字符串'}]}]
//      · auth.loader(getAuth) -> { baseURL, apiKey, fetch(input, init) }
//  - novadesk-workbuddy-tasks/index.mjs:268（export const XxxPlugin = async (input, options) => hooks）
//
// 网关真实契约【实测】：
//  - native/gateway.mjs:49 startNative 返回 {services, stop, modelOrigin, panelOrigin, modelPort, panelPort}
//  - native/model-api.mjs:50 拒绝带 origin / sec-fetch-site:cross-site 的请求（403）
//  - native/model-api.mjs:52 路由由 NovaDesk 决定：宿主已判定调用方资格，网关内不做库内 Key 校验；
//    无 Authorization 的本机回环请求同样放行（仍受 origin/cross-site 闸约束）
//  - 网关只服务 /v1/models 与 /v1/chat/completions
//
// 数据目录红线【实测 private-files.mjs + native/store.mjs】：
//  - store 每次打开都对库文件 assertPrivate 校验 mode&0o077
//  - Android /sdcard(FUSE) chmod 无效、mode 恒 0660/0777 → **二次启动必失败**
//  - 因此 dataDir 默认落应用私有目录（os.homedir()/.config/novadesk/<id>），禁用 /sdcard

import { startNative } from "../native/gateway.mjs";
import { findChromium } from "../native/checkin-browser.mjs";
import { sweepOrphanChromium } from "../native/orphan-sweep.mjs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { homedir } from "node:os";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");

const PROVIDER_ID = "doubaoegg";
const NPM = "@ai-sdk/openai-compatible";
const KEY_PREFIX = "sk-de-";
const DEFAULT_MODEL_PORT = 43861;
const DEFAULT_PANEL_PORT = 43862;

// ── 模型目录 ──────────────────────────────────────────────────────────────
const STATIC_MODELS = [
  { id: "doubao-seed-1-6", context: 256000, output: 32000, vision: true, reasoning: true },
  { id: "doubao-seed-1-6-flash", context: 256000, output: 32000, vision: true, reasoning: false },
  { id: "doubao-1-5-thinking-pro-m", context: 128000, output: 16000, vision: true, reasoning: true },
  { id: "doubao-1-5-vision-pro", context: 32000, output: 12000, vision: true, reasoning: false },
  { id: "doubao-1-5-vision-lite", context: 32000, output: 12000, vision: true, reasoning: false },
];
let dynamicModels = null;
let runtimeModelPort = DEFAULT_MODEL_PORT;

const chatUrlOf = () => `https://doubaoegg.local/v1/chat/completions`;

const modelEntry = (m) => ({
  id: m.id,
  name: m.id,
  // 宿主按此 URL 显示/探测；真实聊天由 auth.loader 的 fetch 进程内转发，
  // 统一走 NovaDesk 网关，不指向本机 43861。【对齐 zfr apiUrlOf()】
  api: { id: m.id, url: chatUrlOf(), npm: NPM },
  status: "active",
  headers: {},
  options: {},
  // 倍率是豆包相对订阅的扣费系数，与 cost（每百万 token 单价）量纲不同：
  // 只放 rate，cost 一律 0 不编造价格。上游没给倍率时为 null。
  cost: { input: 0, output: 0, cache: { read: 0, write: 0 } },
  // P8 [2026-12-11 实测]：宿主把模型条目存成**扁平**形态（image / inputs / outputs，
  // 并带 imageSaid / inputsSaid / outputsSaid 标记），不认 capabilities 嵌套。
  // 缺少这些扁平字段时，宿主会按默认把 rate 写成 0，倍率因此丢失。
  ...(Number.isFinite(m.rate) ? { rate: m.rate, rateWas: Number.isFinite(m.rateWas) ? m.rateWas : 0, free: false } : {}),
  limit: { context: m.context, output: m.output },
  // 宿主读的扁平能力位。
  reasoning: !!m.reasoning,
  image: !!m.vision,
  inputs: m.vision ? ["text", "image"] : ["text"],
  outputs: ["text"],
  fast: false,
  variants: [],
  released: "",
  capabilities: {
    temperature: true,
    reasoning: !!m.reasoning,
    attachment: !!m.vision,
    toolcall: true,
    input: { text: true, image: !!m.vision, audio: false, video: false, pdf: false },
    output: { text: true, image: false, audio: false, video: false, pdf: false },
  },
});

// 插件只负责把上游真实模型全部暴露给宿主；
// 「哪些模型对外可见」由 novadesk 的路由组决定，插件不做二次过滤。
const modelsAsConfig = () => {
  const src = dynamicModels ?? STATIC_MODELS;
  const out = {};
  for (const m of src) if (!out[m.id]) out[m.id] = modelEntry(m);
  return out;
};

// 模块级取值：先显式配置，再环境变量，都没有则空串。
function pick(a, b) {
  if (a !== undefined && a !== null && a !== "") return a;
  if (b !== undefined && b !== null && b !== "") return b;
  return "";
}

// ── dataDir 解析：禁止 /sdcard（P0 修复）─────────────────────────────────────
function resolveDataDir(raw) {
  const fallback = join(homedir(), ".config", "novadesk", PROVIDER_ID);
  // P1 [2026-12-11 实测]：plugins.json 里 "dataDir": false 这类非字符串值，
  // 旧写法 String(false) 得到字面量 "false"，resolve 后落成同级 novadesk/false 目录，
  // 与 PROVIDER_ID=doubaoegg 的默认库目录长期分叉（两份 vault 并存）。
  // 非字符串、以及 true/false/on/off 类伪路径，一律回落到私有默认目录。
  const usable = (v) => typeof v === "string" && v.trim() !== "" && !/^(?:true|false|on|off|null|undefined)$/i.test(v.trim());
  const chosen = usable(raw) ? raw.trim() : "";
  const dir = resolve(chosen || fallback);
  if (/^\/(sdcard|storage\/emulated)\//.test(dir)) {
    throw new Error(
      `dataDir 不能位于外部存储（${dir}）：Android FUSE 无法设置私有权限，` +
      `网关二次启动会因库文件权限校验失败。请改用应用私有目录，例如 ${fallback}`
    );
  }
  return dir;
}

// ── 网关生命周期 ──────────────────────────────────────────────────────────
// P10 [2026-12-11 实测]：ESM 按模块 URL 分开缓存。宿主同时加载 index.mjs 与
// src/plugin.mjs 时，同一份代码会成为两个独立模块实例，各自持有一份 gateway，
// 于是各起一个面板监听（43862 与 43863 同时响应），并且各自打开同一份 vault，
// 写入时互相覆盖。改为挂在 globalThis 上：跨模块实例只有一份单例。
const GW_STATE = (globalThis[Symbol.for("novadesk-doubao-egg.gateway-state")] ??= {
  gateway: null, starting: null, exitHooked: false,
});
let gateway = GW_STATE.gateway;
let starting = GW_STATE.starting;
let exitHooked = GW_STATE.exitHooked;
// 所有读写都回落到 GW_STATE，跨实例可见。
const getGateway = () => GW_STATE.gateway;
const setGateway = (v) => { GW_STATE.gateway = v; gateway = v; };
const getStarting = () => GW_STATE.starting;
const setStarting = (v) => { GW_STATE.starting = v; starting = v; };
function markExitHooked() { if (GW_STATE.exitHooked) return false; GW_STATE.exitHooked = true; exitHooked = true; return true; }

function hookExit() {
  if (!markExitHooked()) return;
  // novadesk 不保证调用 auth.unload；补进程退出兜底，避免内嵌网关泄漏端口
  const bye = () => { try { getGateway()?.stop?.(); } catch { /* 同步尽力而为 */ } };
  try { process.once("exit", bye); } catch { /* 忽略 */ }
  try { process.once("SIGTERM", () => { bye(); process.exit(0); }); } catch { /* 忽略 */ }
  try { process.once("SIGINT", () => { bye(); process.exit(0); }); } catch { /* 忽略 */ }
}

async function ensureGateway(options = {}) {
  const live = getGateway();
  if (live) return live;
  const pending = getStarting();
  if (pending) return pending;
  setStarting((async () => {
    const panelPort = Number(options.panelPort) || DEFAULT_PANEL_PORT;
    const dataDir = resolveDataDir(options.dataDir);
    hookExit();
    // P4 [2026-12-11 实测]：宿主被 SIGKILL 时来不及 close()，detached chromium
    // 会被 reparent 到 pid 1，dw-chat-* 目录也留下。这里只清孤儿（ppid=1），
    // 活着的实例由各自 ChatBrowser 管，不误杀。
    try {
      const swept = sweepOrphanChromium();
      if (swept.length) log("info", `doubaoegg swept ${swept.length} orphan chromium`);
    } catch (e) {
      log("warn", `doubaoegg orphan sweep failed: ${e?.message ?? e}`);
    }
    let lastErr;
    for (let i = 0; i < 16; i++) {
      const pp = panelPort + i;
      try {
        // 只起面板服务，panelOnly=true → 不对外暴露任何模型端口；
        // 聊天转发由 loader.fetch 进程内直连 services.chat，统一走 NovaDesk 网关。
        const gw = await startNative({
          dir: dataDir,
          panelOnly: true,
          panelPort: pp,
          bootstrapKey: options.bootstrapKey,
          // 手机版真签到依赖系统 chromium；显式传探测结果，避免插件进程里 PREFIX 缺失时找不到。
          chromeBin: findChromium(),
          // 云端部署：ensureGateway 是模块级函数，看不到 DoubaoEggPlugin 闭包里的 option()，
          // 所以这里直接从 options / process.env 取，不依赖闭包。
          // publicOrigin 与 proxyToken 必须同时给；只给 token 会在 gateway 里报错。
          publicOrigin: pick(options.publicOrigin, process.env.DOUBAO_EGG_PUBLIC_ORIGIN),
          proxyToken: pick(options.proxyToken, process.env.DOUBAO_EGG_PROXY_TOKEN),
          bindHost: pick(options.bindHost, process.env.DOUBAO_EGG_BIND_HOST),
        });
        setGateway(gw);
        // 模型目录直接从服务层取，无需回环 HTTP。
        try {
          const snap = gw.services?.snapshot?.() ?? {};
          // 倍率随目录一起带出：modelDetails 由服务层按模型聚合，缺失时为 null
          const details = snap.modelDetails ?? [];
          const byId = new Map(details.map((d) => [d.id, d]));
          // 上游不一定会给 context/output；给了就用，没给才回落到保守值，
          // 不再统一写死 128000/16000（那会把 256k 模型的窗口报成 128k）。
          const list = gw.services?.catalog?.()?.map((id) => {
            const d = byId.get(id) ?? {};
            return {
              id,
              context: Number.isFinite(d.context) ? d.context : 128000,
              output: Number.isFinite(d.output) ? d.output : 16000,
              vision: d.vision === true,
              reasoning: d.reasoning === true,
              rate: Number.isFinite(d.rate) ? d.rate : null,
            };
          }) ?? null;
          if (list?.length) dynamicModels = list;
        } catch { /* 目录拉取失败不影响服务，用静态基线 */ }
        return gw;
      } catch (e) {
        lastErr = e;
        setGateway(null);
        // 端口冲突才 +1 重试；其他错误（目录/权限/配置）直接抛
        if (!/EADDRINUSE|listen/i.test(String(e?.message)) && e?.code !== "EADDRINUSE") throw e;
      }
    }
    throw lastErr ?? new Error("面板端口探测失败");
  })());
  try { return await getStarting(); } finally { setStarting(null); }
}

async function stopGateway() {
  const g = getGateway();
  setGateway(null);
  dynamicModels = null;
  runtimeModelPort = DEFAULT_MODEL_PORT;
  if (g?.stop) await g.stop();
}

// ── 请求转发（进程内直连 services，统一走 NovaDesk 网关）──────────────────────
/**
 * auth.loader 返回的 fetch(input, init) 由宿主调用：f(url,{method,headers,body,signal})。
 * 这里**不再回环打本机模型端口**，直接在进程内调 services.chat / services.catalog，
 * 由 NovaDesk 自己的网关统一承载。返回标准 Web Response（SSE 流或 JSON）。
 * 【对齐 zfr plugin.mjs:112-155 的 loader.fetch 形态】
 */
function makeLoaderFetch(getServices) {
  const failResponse = (status, message, type = "invalid_request_error") =>
    new Response(JSON.stringify({ error: { message, type } }), {
      status,
      headers: { "content-type": "application/json; charset=utf-8" },
    });

  const finalUsage = (base, text, reasoning) => {
    const rough = (str) => (str ? Math.max(1, Math.ceil(str.length / 2)) : 0);
    const completion = rough(text) + rough(reasoning);
    const prompt = Number.isFinite(base?.prompt_tokens) ? base.prompt_tokens : 0;
    if (!prompt && !completion) return undefined;
    return { prompt_tokens: prompt, completion_tokens: completion, total_tokens: prompt + completion };
  };

  return async function loaderFetch(input, init = {}) {
    const services = getServices();
    if (!services) return failResponse(503, "豆包 Egg 服务尚未就绪。", "upstream_unavailable");

    const rawUrl = input instanceof Request ? input.url : String(input);
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    const path = rawUrl.replace(/^[a-z]+:\/\/[^/]+/i, "").split("?")[0] || "/";
    const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);

    // GET /v1/models —— 直接从服务层目录出清单
    // P7 [2026-12-11 实测]：宿主会拿这个探测结果去校验模型卡片。
    // 旧写法只回 id/object/owned_by，倍率信息没从这里过去，宿主就以为该模型没有 rate。
    // 现在：把目录里的 rate / 上下文窗口一并带出，与 config() 里的值保持同源。
    if (method === "GET" && /\/models$/.test(path)) {
      const ids = services.catalog();
      const snap = services.snapshot?.() ?? {};
      const byId = new Map((snap.modelDetails ?? []).map((d) => [d.id, d]));
      return new Response(
        JSON.stringify({
          object: "list",
          data: ids.map((id) => {
            const d = byId.get(id) ?? {};
            const row = { id, object: "model", owned_by: "doubaoegg" };
            if (Number.isFinite(d.rate)) {
              row.rate = d.rate;
              row.rateWas = Number.isFinite(d.rateWas) ? d.rateWas : 0;
              row.free = d.rate === 0;
            }
            if (typeof d.rateText === "string" && d.rateText) row.rateText = d.rateText;
            return row;
          }),
        }),
        { status: 200, headers: { "content-type": "application/json; charset=utf-8" } }
      );
    }

    // POST /v1/chat/completions —— 进程内跑 services.chat
    if (method === "POST" && /\/chat\/completions$/.test(path)) {
      const rawBody = init?.body ?? (input instanceof Request ? await input.clone().text() : "");
      let body;
      try { body = JSON.parse(typeof rawBody === "string" ? rawBody : new TextDecoder().decode(rawBody)); }
      catch { return failResponse(400, "请求体不是合法 JSON。"); }

      const ids = services.catalog();
      if (!ids.includes(body.model)) return failResponse(404, "模型未接入。", "model_not_found");

      const idInfo = { id: "chatcmpl-" + Math.random().toString(36).slice(2), created: Math.floor(Date.now() / 1000), model: body.model };
      const chunk = (delta, finish_reason = null) => ({ ...idInfo, object: "chat.completion.chunk", choices: [{ index: 0, delta, finish_reason }] });

      try {
        if (body.stream) {
          const self = { controller: null };
          const stream = new ReadableStream({
            async start(controller) {
              const enc = new TextEncoder();
              const write = (obj) => controller.enqueue(enc.encode("data: " + JSON.stringify(obj) + "\n\n"));
              try {
                write(chunk({ role: "assistant" }));
                let size = 0, usage = null, text = "", reasoning = "";
                for await (const delta of services.chat(body, { signal, requestId: idInfo.id })) {
                  if (delta.usage) { usage = { ...delta.usage }; continue; }
                  size += (delta.content || delta.reasoning_content || "").length;
                  if (size > 16 * 1024 * 1024) throw new Error("输出超过网关大小限制。");
                  text += delta.content || "";
                  reasoning += delta.reasoning_content || "";
                  write(chunk(delta));
                }
                const u = finalUsage(usage, text, reasoning);
                if (u) write({ ...idInfo, object: "chat.completion.chunk", choices: [], usage: u });
                write(chunk({}, "stop"));
                controller.enqueue(enc.encode("data: [DONE]\n\n"));
                controller.close();
              } catch (e) {
                try { controller.enqueue(enc.encode("data: " + JSON.stringify({ error: { message: e?.message || "转发失败", type: "upstream_error" } }) + "\n\n")); } catch {}
                controller.close();
              }
            },
          });
          return new Response(stream, {
            status: 200,
            headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" },
          });
        }
        // 非流式：聚合后一次返回
        let text = "", reasoning = "", size = 0, usage = null;
        for await (const delta of services.chat(body, { signal, requestId: idInfo.id })) {
          if (delta.usage) { usage = { ...delta.usage }; continue; }
          size += (delta.content || delta.reasoning_content || "").length;
          if (size > 16 * 1024 * 1024) throw new Error("输出超过网关大小限制。");
          text += delta.content || "";
          reasoning += delta.reasoning_content || "";
        }
        if (!size) return failResponse(502, "豆包工作未返回文本。", "upstream_empty_response");
        return new Response(
          JSON.stringify({ ...idInfo, object: "chat.completion", choices: [{ index: 0, message: { role: "assistant", content: text, ...(reasoning ? { reasoning_content: reasoning } : {}) }, finish_reason: "stop" }], ...(finalUsage(usage, text, reasoning) ? { usage: finalUsage(usage, text, reasoning) } : {}) }),
          { status: 200, headers: { "content-type": "application/json; charset=utf-8" } }
        );
      } catch (e) {
        return failResponse(e?.status || 502, e?.message || "转发失败。", e?.type || "upstream_error");
      }
    }

    // 其他探测（usage/health 等）一律 404，避免宿主误判
    return failResponse(404, "未找到接口。", "not_found");
  };
}

// ── 插件主体 ──────────────────────────────────────────────────────────────
/**
 * 单个命名异步插件函数（与 ZfrNovaDeskPlugin / WorkBuddyTasksPlugin 同形）。
 * 入口模块只导出本函数与 default，其余辅助不导出——宿主会把入口每个导出函数当独立插件调。
 *
 * @param {{client?: any, novadesk?: {option: Function}}} [input]
 * @param {object} [options] plugins.json 里这一项的 options（modelPort/panelPort/dataDir/bootstrapKey）
 */
export const DoubaoEggPlugin = async (input = {}, options = {}) => {
  const log = (level, message) => {
    try { input?.client?.app?.log?.({ body: { service: PROVIDER_ID, level, message } }); } catch { /* 忽略 */ }
  };
  const option = (key, fallback) => {
    // 宿主 optionValue() 只认 auth.options 里声明过的**布尔**键，
    // 而 dataDir/panelPort 是字符串/数字，永远不会从那里出来。
    // 真正的来源是 plugins.json 的 options（作为插件第二参传入）。
    const fromPlugins = options?.[key];
    if (fromPlugins !== undefined && fromPlugins !== null && fromPlugins !== "") return fromPlugins;
    try {
      const v = input?.novadesk?.option?.(PROVIDER_ID, key);
      if (v !== undefined && v !== null && v !== "") return v;
    } catch { /* 宿主未提供 option() 时走第二参 */ }
    return fallback;
  };

  return {
    // ① config：mutate cfg.provider[id]
    config: async (cfg) => {
      // 面板随宿主加载即启动：宿主对每个插件都会调用 config，而 auth.loader
      // 仅在有请求进来时才调用。放在这里，才真正由 novadesk 托管面板生命周期。
      // 失败不阻断 config（宿主会吞掉异常，但明确记一条日志更利于排查）。
      try {
        const pp = Number(option("panelPort", options.panelPort ?? DEFAULT_PANEL_PORT));
        const dd = option("dataDir", options.dataDir ?? "");
        const gw = await ensureGateway({ ...options, panelPort: pp, dataDir: dd });
        log("info", `doubaoegg panel up on load: panel=${gw.panelPort} data=${dd || "(私有默认)"}`);
      } catch (e) {
        log("error", `doubaoegg panel failed to start on load: ${e?.message ?? e}`);
      }
      cfg.provider ??= {};
      const was = cfg.provider[PROVIDER_ID] ?? {};
      // P6 [2026-12-11 实测]：旧写法先 ...was 再蒸发，上一次落盘的模型表（rate=0）
      // 会把新拉到的真实倍率永久压下去。所以先提取、后覆写：
      // 其他字段从 was 继承，models 与 options 由本次计算出的值覆盖。
      cfg.provider[PROVIDER_ID] = {
        ...was,
        name: "Doubao Work Egg",
        npm: NPM,
        // api 仅作宿主显示/探测用占位——真实转发由 auth.loader 的 fetch 进程内完成，
        // 统一走 NovaDesk 自己的网关，不再暴露本机 43861 模型端口。【对齐 zfr plugin.mjs:92】
        api: "https://doubaoegg.local/v1",
        // 把 plugins.json 的 options 原样回写，宿主才能用 optionValue() 取到。
        // 之前漏了这一步，dataDir/panelPort 在宿主侧永远取不到。
        options: { ...(was.options ?? {}), ...(options ?? {}) },
        // P6 [2026-12-11 实测]：旧写法把 was.models 展开在后，
        // 会把上一次落盘的 rate=0 永久覆盖掉新拉到的真实倍率。
        // 现在：新目录在后展开，真实 rate 优先；宿主补的其他字段（如权限标记）仍保留。
        models: { ...(was.models ?? {}), ...modelsAsConfig() },
      };
    },

    // ② provider：模型清单（api.url 均为真实 chat 端点）
    // P5 [2026-12-11 实测]：宿主会把 provider.models 传成**空数组**。
    // 旧写法 `provider?.models ?? modelsAsConfig()` 里 `??` 只对 null/undefined 回落，
    // 空数组照样返回，宿主拿到空表后按默认填 rate=0，
    // 面板里模型卡片就没有倍率（或显示 0）。
    // 现在：只要宿主传来的表是空 / 非对象，一律用插件自己的目录。
    provider: {
      id: PROVIDER_ID,
      async models(provider) {
        // P9 [2026-12-11 实测：真正的固化环。宿主会把它上一次落盘的模型表
        // （rate 已被写成 0）作为 provider.models 传回来。若「非空就沿用」，
        // 那个 0 就永远压着真实倍率，面板永远显示不出来。
        // 正确语义：插件自己算的目录优先，宿主旧表只补插插件没有的 id。
        const mine = modelsAsConfig();
        const theirs = provider?.models;
        const usable = theirs && typeof theirs === "object" && !Array.isArray(theirs) && Object.keys(theirs).length > 0;
        return usable ? { ...theirs, ...mine } : mine;
      },
    },

    // ③ auth：无需用户填 Key。宿主加供应商即触发 loader → 网关自启。
    auth: {
      provider: PROVIDER_ID,
      methods: [
        {
          type: "api",
          label: "豆包 Egg（读取面板账号）",
          // 宿主只在 type=api 且 keyless=true 且 authorize 是函数时才不显示 Key 输入框。
          // 三者缺一，UI 就会弹出那个填了也没用的输入框。
          keyless: true,
          authorize: async () => ({ key: "public" }),
          placeholder: "无需填写",
          prompts: [],
        },
      ],
      async loader(_getAuth) {
        const pp = Number(option("panelPort", options.panelPort ?? DEFAULT_PANEL_PORT));
        const dataDir = option("dataDir", options.dataDir ?? "");
        // 只起面板（签到/积分/账号可视）；模型转发交给下面 fetch 进程内完成。
        const gw = await ensureGateway({ ...options, panelPort: pp, dataDir });
        log("info", `doubaoegg panel up: panel=${gw.panelPort} data=${dataDir || "(私有默认)"}（模型转发走 NovaDesk 网关，不开模型端口）`);
        return {
          // 占位 baseURL：宿主只用来标识 provider，真实转发由 fetch 内联 services 完成。
          baseURL: "https://doubaoegg.local/v1",
          apiKey: "public",
          // 传入一个"取即时 services"的闭包：每次调用都拿当前网关实例，重启用也跟得上。
          fetch: makeLoaderFetch(() => getGateway()?.services ?? gw.services),
        };
      },
      // 额度：宿主通过 auth.usage(getAuth, provider) 取这里的数据，
      // 面板卡片上那行「暂无额度数据」就是它没实现时的默认文案。
      // 返回结构按 novadesk 的 usage 约定：plan / balance（字符串）/ windows（百分比）。
      async usage(_getAuth, provider) {
        const gw = getGateway();
        const svc = gw?.services;
        if (!svc) return { error: "面板未就绪" };
        // 宿主按账号键逐个调用本钩子：先用 getAuth() 拿到当前账号的 uid，
        // 再精确取该号；旧实现总取第一个 ready 号，导致五个号都显示同一个别名。
        let auth = null;
        try { auth = await _getAuth(); } catch { /* 取不到就退回首个 ready 号 */ }
        // 宿主传进来的可能是 uid、accountId、也可能是整个账号对象；逐个兜住，
        // 否则一旦键名对不上就会静默退回 live[0]，于是多张卡片显示同一份额度。
        const rawUid = auth && (auth.uid ?? auth.accountId ?? auth.id ?? auth.account?.id ?? auth.account?.uid);
        const uid = typeof rawUid === "object" && rawUid ? (rawUid.id ?? rawUid.uid) : rawUid;
        const rows = svc.snapshot()?.accounts ?? [];
        // 宿主的 accountId 是上游数字 ID，例如 3533144921483184；
        // 工作台的 identity 是同一串再带一个 :mode 后缀，例如 3533144921483184:0。
        // 两边靠「冒号前那段数字」对齐，否则永远匹配不上，只能退回 live[0]。
        const bare = (v) => String(v ?? "").split(":")[0].trim();
        const match = (key) => {
          const wanted = bare(key);
          if (!wanted) return undefined;
          return rows.find((a) => String(a.id) === String(key))
            || rows.find((a) => bare(a.identity) === wanted)
            || rows.find((a) => String(a.name) === String(key))
            || rows.find((a) => String(a.alias) === String(key));
        };
        const live = rows.filter((a) => a.state === "ready" && Array.isArray(a.quota) && a.quota.length);
        const pickOne = (uid && match(uid)) || live[0] || rows.find((a) => a.state === "ready");
        if (!pickOne) return { error: "无可用账号" };
        // 只在该账号还没有额度数据时才请求上游，避免每次刷新都打一次配额接口。
        if (!Array.isArray(pickOne.quota) || !pickOne.quota.length) {
          try { await svc.quota(pickOne.id); } catch { /* 拉不到就用手上已有的 */ }
        }
        const acc = (svc.snapshot()?.accounts ?? []).find((a) => a.id === pickOne.id) ?? pickOne;
        const windows = (acc.quota ?? []).map((q) => ({
          name: q.label || "额度",
          display: q.view || undefined,
        }));
        // 多账号时必须让宿主知道这行数字属于谁；否则卡片上五个号看起来一模一样。
        const resolved = uid ? String(String(uid)) : "";
        return {
          plan: acc.plan || undefined,
          user: acc.name || undefined,
          accountId: resolved || String(acc.id),
          balance: windows.length ? windows.map((w) => w.display).filter(Boolean).join(" · ") : undefined,
          windows: windows.length
            ? windows.map((w) => ({ name: w.name, display: w.display, remaining: w.remaining, total: w.total, used: w.used, percent: w.percent }))
            : undefined,
          error: windows.length ? undefined : "该账号暂无额度数据，点面板「更新额度」重试",
        };
      },
      // 宿主若调用则优雅收网关；不调用也无妨，hookExit 已兜底
      async unload() { await stopGateway(); },
    },
  };
};

export default DoubaoEggPlugin;
