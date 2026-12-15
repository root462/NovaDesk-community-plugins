// 和 novadesk 自己的网关说话：列出能生图的模型，按 OpenAI 的 images 形状请它画图。
//
// 网关是 OpenAI 兼容的：`POST /v1/images/generations` 接 prompt / size / quality /
// background / n / images（参考图，data: URL 或 http(s) URL），回 data[].b64_json。

import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const DEFAULT_GATEWAY = "http://127.0.0.1:3425";

// 这个 novadesk 是否在局域网上（`novadesk web --lan`，或 NOVADESK_ADDR 听着所有地址）
export function onLAN() {
  try {
    if (/^(0\.0\.0\.0|::|\[::\]):/.test(String(process.env.NOVADESK_ADDR || ""))) return true;
    const s = JSON.parse(readFileSync(join(configDir(), "settings.json"), "utf8"));
    return s?.lan === true;
  } catch {
    return false;
  }
}

// `novadesk web` 的登录 key：别的电脑带的 cookie 用它验。
export function webKey() {
  return String(process.env.NOVADESK_WEB_KEY || process.env.NOVADESK_WEB_RUNKEY || "");
}

// novadesk 的「设置 › 模型 › 生图」挑的模型（settings.json 的 imageGen）：
// 新装这个插件时先选它，用户不必再挑一遍。
export function novadeskImageGen() {
  try {
    const s = JSON.parse(readFileSync(join(configDir(), "settings.json"), "utf8"));
    const id = String(s?.imageGen || "").trim();
    return id && id !== "off" ? id : "";
  } catch {
    return "";
  }
}

export function configDir() {
  const xdg = process.env.XDG_CONFIG_HOME;
  return xdg ? join(xdg, "novadesk") : join(homedir(), ".config", "novadesk");
}

// 候选地址：显式给的 → 本次 novadesk 的 NOVADESK_ADDR → novadesk 的默认端口。
function candidates(opts = {}) {
  const out = [];
  const push = (u) => {
    if (!u) return;
    const s = String(u).trim().replace(/\/+$/, "");
    if (!/^https?:\/\//.test(s) || out.includes(s)) return;
    out.push(s);
  };
  push(opts.gateway || process.env.NOVADESK_IMAGE_LAB_GATEWAY || process.env.NOVADESK_IMAGE_STUDIO_GATEWAY);
  const addr = process.env.NOVADESK_ADDR;
  if (addr && /^[\w.-]+:\d+$/.test(addr)) push("http://" + addr);
  push(DEFAULT_GATEWAY);
  return out;
}

// 网关要 key 的时候（`novadesk web`、局域网共享）从 caller-keys.json 里拿一把；
// 桌面版不要 key，带着也无害。
let keyCache;
export function callerKey() {
  if (keyCache !== undefined) return keyCache;
  keyCache = process.env.NOVADESK_API_KEY || process.env.NOVADESK_GATEWAY_KEY || "";
  if (keyCache) return keyCache;
  try {
    const list = JSON.parse(readFileSync(join(configDir(), "caller-keys.json"), "utf8"));
    const hit = Array.isArray(list)
      ? list.find((k) => k?.secret && k.name) || list.find((k) => k?.secret)
      : null;
    if (hit?.secret) keyCache = String(hit.secret);
  } catch {
    /* 没有这把 key 就算了 */
  }
  return keyCache;
}

function headers(extra = {}) {
  const h = { "content-type": "application/json", ...extra };
  const key = callerKey();
  if (key) h.authorization = "Bearer " + key;
  return h;
}

let picked = { at: 0, url: "" };

// 第一个真的答得上 /v1/models 的地址；都没答上就用默认的，让错误原样露出来。
export async function resolveGateway(opts = {}) {
  if (picked.url && Date.now() - picked.at < 60e3) return picked.url;
  for (const url of candidates(opts)) {
    try {
      const res = await fetch(url + "/v1/models", { headers: headers(), signal: AbortSignal.timeout(2500) });
      if (res.ok) {
        picked = { at: Date.now(), url };
        return url;
      }
    } catch {
      /* 换下一个 */
    }
  }
  return candidates(opts)[0] || DEFAULT_GATEWAY;
}

export function gatewayURL(opts = {}) {
  return picked.url || candidates(opts)[0] || DEFAULT_GATEWAY;
}

function gatewayError(status, body) {
  let msg = "";
  try {
    const j = JSON.parse(body);
    msg = j?.error?.message || j?.message || j?.error || "";
    if (typeof msg !== "string") msg = JSON.stringify(msg);
  } catch {
    msg = String(body || "").slice(0, 400);
  }
  const err = new Error(msg || `novadesk 网关返回 ${status}`);
  // 客户端能改的错（模型名、参数）照网关的状态码回去，其余算服务端出错
  err.status = status >= 400 && status < 500 ? status : 502;
  return err;
}

// 能生图的模型。网关只在对另一个 novadesk 说话时才列出它们
// （X-NovaDesk-Drawers），这里就用这个头问。
export async function listImageModels(opts = {}) {
  const base = await resolveGateway(opts);
  const res = await fetch(base + "/v1/models", {
    headers: headers({ "x-novadesk-drawers": "1" }),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw gatewayError(res.status, await res.text());
  const body = await res.json();
  const list = Array.isArray(body?.data) ? body.data : Array.isArray(body) ? body : [];
  return list
    .filter((m) => m && (m.kind === "image" || (m.modalities?.output || []).includes("image") && !m.kind))
    .map((m) => {
      // novadesk 自己的列表按供应商分组：供应商名是 novadesk_label 里 " · " 后那一段
      const label = String(m.novadesk_label || "");
      const at = label.indexOf(" · ");
      return {
        id: String(m.id),
        name: String(m.display_name || m.novadesk_label || m.id),
        provider: String(m.owned_by || ""),
        providerName: at > 0 ? label.slice(at + 3) : String(m.owned_by || ""),
      };
    })
    .filter((m) => m.id);
}

// 一张参考图：{mime, dataBase64} → data: URL，网关自己解 base64。
export function dataURL(ref) {
  if (ref?.url) return String(ref.url);
  return `data:${ref.mime || "image/png"};base64,${ref.data}`;
}

function pictureOf(entry) {
  if (entry?.b64_json) {
    return { mime: entry.mime_type || "image/png", data: Buffer.from(entry.b64_json, "base64") };
  }
  if (entry?.url) return { url: String(entry.url) };
  return null;
}

async function fetchPicture(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(120000) });
  if (!res.ok) throw new Error(`参考图下载失败：${res.status}`);
  const mime = (res.headers.get("content-type") || "image/png").split(";")[0];
  return { mime, data: Buffer.from(await res.arrayBuffer()) };
}

// 画一次图。
//
// 张数自己拆成多次请求：不少中转会忽略 n（只回一张），逐张请求才拿得到想要的张数。
// 并发跑几路，剩下的排队；有一张成了就算成功，全失败才报错。
export async function drawImage({ model, prompt, size, quality, background, n, references, signal, opts = {} }) {
  const want = Math.min(Math.max(Number(n) || 1, 1), 10);
  const base = await resolveGateway(opts);
  const started = Date.now();
  const pictures = [];
  const errors = []; // 失败的几路：保留原始 Error，好把状态码带回去
  let used = null;
  let revised = "";
  let named = model;

  async function once() {
    const body = { prompt, n: 1, response_format: "b64_json" };
    if (model) body.model = model;
    if (size) body.size = size;
    if (quality) body.quality = quality;
    if (background) body.background = background;
    if (references?.length) body.images = references.map(dataURL);

    const res = await fetch(base + "/v1/images/generations", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify(body),
      // 页面那头点了停止、或者关掉了页面：别再画下去，省得白花额度
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(10 * 60e3)]) : AbortSignal.timeout(10 * 60e3),
    });
    if (!res.ok) throw gatewayError(res.status, await res.text());
    const out = await res.json();
    let pic = pictureOf(out?.data?.[0]);
    // 只要来了 URL（有的中转不理 response_format），就自己取回来存下
    if (pic?.url) pic = await fetchPicture(pic.url).catch(() => null);
    if (!pic?.data?.length) throw new Error("网关没有返回图片" + (out?.text ? "：" + String(out.text).slice(0, 300) : ""));
    pictures.push(pic);
    named = String(out?.model || model || "");
    revised = revised || String(out?.data?.[0]?.revised_prompt || "");
    if (out?.usage) {
      used = used || { input_tokens: 0, output_tokens: 0, total_tokens: 0 };
      for (const k of Object.keys(used)) used[k] += Number(out.usage[k]) || 0;
    }
  }

  // 一次最多并行 4 张：再多容易被供应商按并发拒掉
  let next = 0;
  const lanes = Array.from({ length: Math.min(want, 4) }, async () => {
    while (next < want) {
      next += 1;
      try {
        await once();
      } catch (err) {
        errors.push(err instanceof Error ? err : new Error(String(err)));
      }
    }
  });
  await Promise.all(lanes);

  if (!pictures.length) throw errors[0] || new Error("网关没有返回图片");
  return { pictures, model: named, revised, usage: used, ms: Date.now() - started, failed: errors.length, error: String(errors[0]?.message || "") };
}
