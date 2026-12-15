// CCode (ccode.si) API 地址与调用封装。
// api.ccode.si 一个主机承载全部端点：chat（/v1/chat/completions、/v1/messages）、
// 模型目录（/v1/models）、额度（/v1/key、/v1/limits）、用量（/v1/usage）。
// 请求由 novadesk 网关转成 chat completions 后交给 loader 的 fetch，baseURL 已指向这里。
//
// 关键实锤（2026-11-28 free key 真机验证）：free plan 从外部工具调用必须在请求头带
// x-ccode-client: ccode/<版本>，否则 403 plan_required。服务端只校验「头名 + 值含
// ccode/ 前缀」，版本号任意、大小写不敏感、可带平台后缀；对付费 key 无害
// （付费 key 本就无需此头）→ 插件无条件带上。

export const API_BASE = "https://api.ccode.si/v1"
export const CONSOLE_URL = "https://app.ccode.si"
export const KEYS_URL = "https://app.ccode.si/keys"
export const PLANS_URL = "https://app.ccode.si/plans"
export const DOCS_URL = "https://ccode.si/docs/api"

// 官方 CLI 当前版本（2026-11-28 npm @ccode-si/cli 最新）。x-ccode-client 的值；
// 服务端不校验版本号，随官方 CLI 升级即可（头形如 ccode/1.12.2）。
export const CLIENT_TAG = "ccode/1.12.2"

// USER_AGENT 从 package.json 取版本——升版不再出现 0.1.1 打着 0.1.0 的 UA 之类的漂移。
import { createRequire } from "node:module"
const require = createRequire(import.meta.url)
const pkg = require("../package.json")
export const PLUGIN_VERSION = pkg.version
export const USER_AGENT = `novadesk-ccode/${PLUGIN_VERSION}`

// GET 一个 JSON 端点。不抛异常：网络失败返回 { ok: false, status: 0, error }，
// HTTP 错误也原样带回状态码和响应体。
export async function fetchJSON(url, key, init = {}) {
  try {
    const res = await fetch(url, {
      ...init,
      headers: {
        authorization: `Bearer ${key}`,
        "user-agent": USER_AGENT,
        "x-ccode-client": CLIENT_TAG,
        ...(init.headers ?? {}),
      },
    })
    let data = null
    try {
      data = await res.json()
    } catch {
      // 非 JSON 响应保持 null，让调用方按状态码处理
    }
    return {
      ok: res.ok,
      status: res.status,
      data,
      ...(res.status === 429 || res.status === 503 || res.status === 529
        ? { retryAfter: res.headers.get("Retry-After") }
        : {}),
    }
  } catch (err) {
    return { ok: false, status: 0, error: String(err?.message ?? err) }
  }
}
