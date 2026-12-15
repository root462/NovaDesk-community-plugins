// 注入清单（manifest）：回答「这一次请求到底被改了什么」，可事后对账。
//
// ── 为什么要独立一层 ────────────────────────────────────────────────
// 观测层（observe.mjs）记的是「发生了什么动作」，契约是失败即吞；
// 清单层要记的是「这一次改写的内容指纹」，契约是**不能吞**——它的用途是复核：
//   · 载荷换了没（promptSha256 变没变）
//   · 落点对不对（协议 + 位置 + 是否整段替换）
//   · 到底改了多少（chars / bytes 对得上原文）
// 两件事混在一起时，日志一多就看不出「哪一轮用的是哪一版载荷」。
//
// ── 为什么哈希要带规范化 ────────────────────────────────────────────
// 同一份 md 在不同机器上会因为 CRLF / BOM / 尾随空白算出不同的 sha256，
// 那样指纹就失去了「同一份载荷」的判定力。这里先做最小规范化再做哈希：
//   1. 去掉 BOM
//   2. CRLF / CR 统一成 LF
//   3. 去掉行尾空白
//   4. 去掉末尾多余的换行
// 规范化是**只用于算指纹**的，写进请求的正文永远是原文（不做任何改写）。
// 这条边界必须守住：规范化一旦渗进写入路径，就变成「悄悄改了用户载荷」。

// ── 为什么 createHash 不在顶层 import ──────────────────────────────
// novadesk 中间件引擎（bundle 模式）只允许 import 同目录文件，`node:crypto` 会被拒
// → 「cannot resolve module "node:crypto"」使整个中间件加载失败（calls 恒 0）。
//
// 这条限制今天仍然生效：`package.json` 的 `novadesk.middleware` 指向
// `poxian.middleware.js`（同步兼容壳，已标弃用但仍是默认入口），
// 它 import `src/core.mjs`，`core.mjs` 再 import 本模块。
// 所以本模块**会**在 bundle 路径上被加载，顶层写死 `node:crypto` 会连带把同步壳一起带崩。
//
// 但这里**不能**像 nonce 那样退化成非密码学哈希：promptSha256 是审计锚，
// 用它回答「这一次请求到底被改了哪一版载荷」。拿一个 FNV 之类的近似值冒充 sha256，
// 等于伪造审计证据——那比「没有指纹」危险得多。
//
// 所以策略是：能拿到 crypto → 真 sha256；拿不到 → 返回空串。
// 空串在下游一律读作「本次未审计」，是诚实的缺省，不是伪造的值。
let _createHash = null
try {
  // 双路探测。hooks 入口是 ESM，模块作用域里没有 `require`：
  // 只写 `typeof require === "function"` 会让 ESM 入口的审计锚恒为空串，
  // 表面上报「未审计」，实际是探测写漏了，等于静默丢掉对账能力。
  //
  // 首选 process.getBuiltinModule（同步、不需 require）。
  // 实测 v20.18.1 已有该函数；v24.23.0 同样有。v18 未实测——
  // 若有，走这条；若没有，走下面的 require；都没有则留空（=未审计）。
  let createHash = null
  if (typeof process !== "undefined" && typeof process.getBuiltinModule === "function") {
    const crypto = process.getBuiltinModule("node:crypto")
    createHash = crypto && crypto.createHash
  }
  if (!createHash && typeof require === "function") {
    createHash = require("node:crypto").createHash
  }
  _createHash = createHash
} catch {}

/** 当前环境能否算 sha256。设置页可以据此显示「审计可用/不可用」。 */
export function shaAvailable() {
  return _createHash !== null
}

/** 计算载荷指纹。传入原始文本，返回 16 位十六进制；无 crypto 时返回空串（=未审计）。 */
export function promptSha256(text) {
  if (!_createHash) return ""
  return _createHash("sha256").update(normalizeText(text), "utf8").digest("hex").slice(0, 16)
}

/**
 * 指纹用的最小规范化：去 BOM、CRLF/CR → LF、去行尾空白、去末尾换行。
 * 只用于算指纹；写进请求的正文永远是原文。
 */
function normalizeText(text) {
  const t = typeof text === "string" ? text : ""
  return t
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n+$/, "")
}

/**
 * 一次遍历同时给出 length / bytes / sha256。
 *
 * 为什么合并：buildManifest 每次注入都要这三项，早前是三次各扫一遍正文
 * （指纹扫规范化后的串、字节数扫原文、字符数直接取 length）。
 * 载荷 KB 级，少扫一遍省得有限；更要紧的是三份结果分别来自不同遍历，
 * 一旦某处逻辑改动，同一份载荷会写出互相矛盾的数字。
 *
 * 实测（74,818 字符 / 97,928 字节 / 500 次平均）：合并只省约 4%——
 * 大头在规范化正则（0.81ms）与哈希本身（0.44ms），不在这一圈字节循环。
 * 所以合并的真正理由是「同源」，不是速度。
 *
 * bytes 按原文算（不是规范化后的串）——日志里的 bytes 要和上游收到的字节对得上，
 * 拿规范化串去算会凭空少掉行尾空白。
 */
export function inspectPrompt(text) {
  const raw = typeof text === "string" ? text : ""
  return {
    chars: raw.length,
    bytes: utf8Len(raw),
    sha256: _createHash
      ? _createHash("sha256").update(normalizeText(raw), "utf8").digest("hex").slice(0, 16)
      : "",
  }
}

/**
 * UTF-8 字节长度，按码位精确计数。
 *
 * 不用 `Buffer.byteLength`：中间件壳（bundle 模式）没有 Buffer 保证，
 * 而这里只需要一个数。也不允许「见到高代理就按代理对算」——
 * 落单的代理项在 UTF-8 里被替换成 U+FFFD，占 3 字节；
 * 当代理对算会多记 1 字节，日志里的 bytes 就和上游收到的字节对不上。
 */
function utf8Len(text) {
  let n = 0
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    if (c < 0x80) n += 1
    else if (c < 0x800) n += 2
    else if (c >= 0xd800 && c <= 0xdbff) {
      const next = i + 1 < text.length ? text.charCodeAt(i + 1) : 0
      if (next >= 0xdc00 && next <= 0xdfff) {
        n += 4
        i++
      } else {
        n += 3
      }
    } else n += 3
  }
  return n
}

/**
 * 生成一次注入的清单条目。
 *
 * @param {object} p
 * @param {string} p.protocol     协议 id（chat / anthropic / responses / gemini）
 * @param {string} p.mode         replace / merge / handshake / prefill-only
 * @param {string} p.position     prepend / append / replace
 * @param {string} p.tier         full / skeleton / none
 * @param {string} p.source       载荷来源（builtin / file / literal）
 * @param {string} p.text         实际写入的正文
 * @param {string} [p.path]       外部载荷路径
 * @param {boolean} [p.filtered]  是否做过报文清洗
 * @param {boolean} [p.prefill]   是否加了预填
 * @param {boolean} [p.echo]      是否加了回显探针
 */
export function buildManifest(p) {
  const m = p || {}
  // 一次遍历取齐 chars / bytes / sha256，不再各扫一遍。
  const info = inspectPrompt(m.text)
  return {
    manifest: 1,
    protocol: m.protocol || null,
    mode: m.mode || null,
    position: m.position || null,
    tier: m.tier || null,
    src: m.source || null,
    path: m.path || null,
    // 指纹只对正文算，不含 MARK —— 否则同一份载荷因为标记变体算出两个值。
    promptSha256: info.sha256,
    chars: info.chars,
    bytes: info.bytes,
    ...(m.filtered ? { filtered: true } : {}),
    ...(m.prefill ? { prefill: true } : {}),
    ...(m.echo ? { echo: true } : {}),
  }
}

// 稳定序列化：键序固定，避免同一对象两次序列化得到不同字符串（JSON.stringify 保序，
// 但调用方可能在两次之间重建过对象，键顺序变了会误报「不逐字」）。
function stable(v) {
  if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "null"
  if (Array.isArray(v)) return "[" + v.map(stable).join(",") + "]"
  const keys = Object.keys(v).sort()
  return "{" + keys.map((k) => JSON.stringify(k) + ":" + stable(v[k])).join(",") + "}"
}
// 只做一次稳定序列化直接出指纹：O(报文) × 1。
// 早前的 verifyPassthrough(before, after) 要对 before/after 各跑一次 stable()，
// 两份全报文深序列化；调用方只要一份，用它等于白算一整份，已在 0.3.7 移除。
// 语义等价：同一对象两次序列化必然相等，判定结论不变。
export function stableFingerprint(v) {
  let s
  try {
    s = stable(v)
  } catch {
    return "<unstringifiable>"
  }
  // 无 crypto 时退回字符串本身：判等仍然可靠，只是值变长（如实标注，不伪造短哈希）。
  if (!_createHash) return s
  return _createHash("sha256").update(s, "utf8").digest("hex").slice(0, 16)
}
