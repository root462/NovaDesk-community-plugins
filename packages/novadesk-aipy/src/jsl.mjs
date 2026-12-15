// src/jsl.mjs —— 加速乐（JSL）挑战的求解与会话 cookie
//
// 2026-12-13 起，站点给**写接口**上了加速乐反爬：POST /api/user/checkin 与
// POST /api/user/daily_tasks/claim 直接回 521 + 一段设置 `__jsl_clearance_s` 的脚本，
// 响应头带 `X-Via-JSL`。读接口（余额、令牌、价格表）不受影响，所以面板正常、只有签到/领奖挂。
//
// 挑战是两段式的：
//   ① 第一次请求（无 cookie）→ 521 + 一段纯字符串拼接的脚本，设 `__jsl_clearance_s`；
//   ② 带上 `__jsluid_s` + 刚拿到的 `__jsl_clearance_s` 再请求 → 521 + 一段混淆脚本
//      （用 `setTimeout` 延迟 1.5 秒后设同名 cookie）；
//   ③ 再带新 cookie 请求 → 正常 JSON。
//
// 插件是纯 HTTP 客户端，不执行 JS，所以旧代码在 `read()` 里直接抛「返回的不是 JSON」。
// 这里用 `node:vm` 在一个最小 DOM 环境里把这两段脚本跑完，拿到 cookie 交给 api.mjs 重试。
//
// 几条硬约束：
//   ① 挑战脚本是**远端代码**。沙箱里只放数据，不放任何宿主函数（连 setTimeout 都在沙箱内定义），
//      并关掉 `codeGeneration.strings` —— 脚本拿不到宿主 Function，跑不出这个上下文。
//   ② 只接受 `__jsl*` 开头的 cookie，防止脚本往 jar 里塞别的名字。
//   ③ cookie 绑 IP 且 1 小时过期（`__jsluid_s` 一年）。宿主重启、代理换出口都会让旧值失效，
//      所以不预先探测：**只有真的收到挑战才解**，解完立刻重试。

import vm from "node:vm"

/** 单段脚本的执行上限。实测两段都在 100ms 内跑完，8 秒是防死循环的闸 */
const SCRIPT_TIMEOUT_MS = 8_000

/** 只认加速乐自己的 cookie 名 */
const JSL_COOKIE = /^__jsl/i

/** host → Map(name → value)。按 host 隔离：www 与 api 两个域名各有各的挑战 */
const jars = new Map()

function jarOf(url) {
  let host = ""
  try {
    host = new URL(String(url)).host
  } catch {
    return null
  }
  let jar = jars.get(host)
  if (!jar) {
    jar = new Map()
    jars.set(host, jar)
  }
  return jar
}

/** 这段响应体是不是加速乐挑战页（521 + 一段设 cookie 的脚本），而不是业务 JSON */
export function looksLikeChallenge(text) {
  const s = String(text ?? "").trimStart()
  if (!s.startsWith("<script") && !s.startsWith("<SCRIPT")) return false
  return /document\s*\.\s*cookie|__jsl_clearance/.test(s)
}

/** 把一段挑战脚本跑完，返回它设置的 `__jsl*` cookie 列表 `[{ name, value }]`；跑不出来返回 [] */
export function solveChallenge(html, { userAgent = "", url = "" } = {}) {
  const m = String(html ?? "").match(/<script[^>]*>([\s\S]*?)<\/script>/i)
  if (!m) return []
  let target
  try {
    target = new URL(String(url))
  } catch {
    return []
  }
  const ctx = vm.createContext({}, { codeGeneration: { strings: false, wasm: false } })
  // 全部桩都在沙箱内定义：宿主的函数对象一旦进沙箱，脚本就能顺着 constructor 摸到宿主全局。
  vm.runInContext(
    `(function () {
      var cookies = []
      globalThis.__jslCookies = cookies
      globalThis.document = {
        get cookie() { return cookies.map(function (c) { return c.split(";")[0] }).join("; ") },
        set cookie(v) { cookies.push(String(v)) },
        createElement: function () { return { style: {}, appendChild: function () {}, setAttribute: function () {}, getContext: function () { return null } } },
        getElementsByTagName: function () { return [] },
        documentElement: {},
        body: {}
      }
      globalThis.location = {
        href: ${JSON.stringify(target.href)},
        pathname: ${JSON.stringify(target.pathname)},
        search: ${JSON.stringify(target.search)},
        hash: "",
        host: ${JSON.stringify(target.host)},
        hostname: ${JSON.stringify(target.hostname)},
        origin: ${JSON.stringify(target.origin)},
        protocol: ${JSON.stringify(target.protocol)},
        reload: function () {}
      }
      globalThis.navigator = {
        userAgent: ${JSON.stringify(String(userAgent))},
        platform: "Win32",
        language: "zh-CN",
        languages: ["zh-CN", "zh"],
        cookieEnabled: true,
        webdriver: false
      }
      globalThis.screen = { width: 1920, height: 1080, availWidth: 1920, availHeight: 1040, colorDepth: 24 }
      globalThis.window = globalThis
      globalThis.self = globalThis
      globalThis.top = globalThis
      globalThis.setTimeout = function (fn) { try { fn() } catch (e) {} return 0 }
      globalThis.setInterval = function () { return 0 }
      globalThis.clearTimeout = function () {}
      globalThis.alert = function () {}
    })()`,
    ctx,
  )
  try {
    vm.runInContext(m[1], ctx, { timeout: SCRIPT_TIMEOUT_MS })
  } catch {
    // 脚本最后一句常是 `location.href=...` / 指纹分支里的抛错；cookie 只要设过就算解出来，
    // 所以这里不直接判失败，下面照样读 __jslCookies。
  }
  let raw = []
  try {
    raw = vm.runInContext("globalThis.__jslCookies", ctx)
  } catch {
    return []
  }
  const out = []
  for (const entry of Array.isArray(raw) ? raw : []) {
    const pair = String(entry).split(";")[0]
    const i = pair.indexOf("=")
    if (i <= 0) continue
    const name = pair.slice(0, i).trim()
    if (!JSL_COOKIE.test(name)) continue
    out.push({ name, value: pair.slice(i + 1).trim() })
  }
  return out
}

/** 把解出来的 cookie 记进 jar */
export function rememberJslCookies(url, pairs) {
  const jar = jarOf(url)
  if (!jar) return
  for (const { name, value } of pairs ?? []) if (JSL_COOKIE.test(name)) jar.set(name, value)
}

/** 当前 jar 里这个 URL 该带的 Cookie 头；没有就返回空串 */
export function cookieHeaderFor(url) {
  const jar = jarOf(url)
  if (!jar || jar.size === 0) return ""
  return [...jar].map(([k, v]) => `${k}=${v}`).join("; ")
}

/** 收下响应里的 Set-Cookie（__jsluid_s 就是这一步来的） */
export function absorbSetCookies(url, list) {
  const jar = jarOf(url)
  if (!jar) return
  for (const entry of list ?? []) {
    const pair = String(entry).split(";")[0]
    const i = pair.indexOf("=")
    if (i <= 0) continue
    jar.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim())
  }
}

/**
 * 取响应里的 Set-Cookie 列表。
 * Node 20+ / Bun 都有 getSetCookie()；老运行时只有 get()（多条会被逗号拼成一条，
 * 当前站点每条响应只设一个 cookie，退化路径够用）。
 */
export function setCookiesOf(res) {
  const headers = res?.headers
  if (!headers) return []
  if (typeof headers.getSetCookie === "function") {
    try {
      return headers.getSetCookie() ?? []
    } catch {}
  }
  const one = typeof headers.get === "function" ? headers.get("set-cookie") : ""
  return one ? [one] : []
}

/** 清空 jar —— 测试用 */
export function resetJars() {
  jars.clear()
}
