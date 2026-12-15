// Reading accounts out of a file: "UT000001,API_KEY" a line, or JSON.
//
// NovaDesk imports what a plugin's auth.import gives: each line is checked
// with the service, the good ones kept as accounts. Nothing here keeps a
// key it read: a line that fails is shown with the key masked.

import { ACCOUNT_RE, clip, normalizeBase } from "./base.mjs"
import { maskKey, normalizeKey } from "./http.mjs"

const ACCOUNTISH = /^\/?UT[A-Za-z0-9_-]{1,40}(?:\/v1)?\/?$/i
const URLISH = /^https?:\/\//i

const ACCOUNT_KEYS = ["account", "accountId", "ut", "user", "url", "baseURL", "base_url", "endpoint", "api"]
const KEY_KEYS = ["key", "apiKey", "api_key", "api-key", "token", "secret"]

// parseAccounts reads every text given (a file each) as accounts.
// It gives { entries, problems }: what can be checked, and what can't,
// with the line it came from.
export function parseAccounts(texts) {
  const files = Array.isArray(texts) ? texts : [texts]
  const entries = []
  const problems = []
  for (const text of files) parseText(String(text ?? ""), entries, problems)
  return { entries, problems }
}

function parseText(text, entries, problems) {
  const trimmed = text.trim()
  if (!trimmed) return
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    let value
    try {
      value = JSON.parse(trimmed)
    } catch {
      problems.push({ line: 0, text: clip(trimmed, 60), error: "JSON 读取失败，请检查格式" })
      return
    }
    fromJSON(value, entries, problems)
    return
  }
  trimmed.split(/\r?\n/).forEach((line, index) => {
    const cleaned = clean(line)
    if (!cleaned) return
    const got = parseLine(cleaned)
    if (got.error) problems.push({ line: index + 1, text: firstToken(cleaned), error: got.error })
    else entries.push({ ...got, line: index + 1 })
  })
}

// firstToken is what a bad line is called back by: never the key.
function firstToken(line) {
  return clip(line.split(/[\s,;|=\t]+/)[0] ?? "", 40) || "（空行）"
}

function clean(line) {
  const trimmed = line.trim()
  if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("//")) return ""
  return trimmed
    .replace(/^[-*•]\s*/, "")
    .replace(/\s+#.*$/, "")
    .trim()
}

function fromJSON(value, entries, problems) {
  if (Array.isArray(value)) {
    value.forEach((item, index) => {
      if (typeof item === "string") {
        const got = parseLine(item)
        if (got.error) problems.push({ line: index + 1, text: firstToken(item), error: got.error })
        else entries.push({ ...got, line: index + 1 })
        return
      }
      const account = ACCOUNT_KEYS.map((k) => item?.[k]).find((v) => typeof v === "string" && v.trim())
      const key = KEY_KEYS.map((k) => item?.[k]).find((v) => typeof v === "string" && v.trim())
      if (!account || !key) {
        problems.push({ line: index + 1, text: clip(String(account ?? ""), 60) || "（这一项没有账号）", error: "缺少 account 或 key" })
        return
      }
      const base = ACCOUNTISH.test(account) ? undefined : account
      const got = build(account, key, base)
      if (got.error) problems.push({ line: index + 1, text: clip(account, 60), error: got.error })
      else entries.push({ ...got, line: index + 1 })
    })
    return
  }
  if (!value || typeof value !== "object") {
    problems.push({ line: 0, text: clip(value, 60), error: "JSON 里没有账号" })
    return
  }
  let index = 0
  for (const [account, held] of Object.entries(value)) {
    index++
    const key = typeof held === "string" ? held : KEY_KEYS.map((k) => held?.[k]).find((v) => typeof v === "string" && v.trim())
    const base = typeof held === "object" ? (held?.url ?? held?.baseURL ?? held?.base_url) : undefined
    if (!key) {
      problems.push({ line: index, text: clip(account, 60), error: "缺少 key" })
      continue
    }
    const got = build(account, key, ACCOUNTISH.test(account) ? undefined : (base ?? account))
    if (got.error) problems.push({ line: index, text: clip(account, 60), error: got.error })
    else entries.push({ ...got, line: index })
  }
}

// parseLine reads "account,key", "key account" (either order), and
// "account,key,base".
function parseLine(line) {
  const three = line.match(/^(\S+)[\t,;|]\s*(\S+)[\t,;|]\s*(\S+)$/)
  if (three && URLISH.test(three[3])) return build(three[1], three[2], three[3])

  let pair = line.match(/^(\S+)[\t,;|]\s*(\S+)$/)
  if (!pair) pair = line.match(/^([^\s=]+)\s*=\s*(\S+)$/)
  if (!pair) pair = line.match(/^(\S+)\s+(\S+)$/)
  if (!pair) {
    const parts = line.split(/\s+/).filter(Boolean)
    if (parts.length > 2) return { error: "一行只能有账号和 API Key 两项" }
    return { error: "这一行只有一项，请写成“UT000001,API_KEY”" }
  }

  const [left, right] = [pair[1], pair[2]]
  const leftIsAccount = ACCOUNTISH.test(left) || URLISH.test(left)
  const rightIsAccount = ACCOUNTISH.test(right) || URLISH.test(right)
  if (leftIsAccount && rightIsAccount) return { error: "两项都像账号或地址，请写成“账号,API_KEY”" }
  if (leftIsAccount) return build(left, right)
  if (rightIsAccount) return build(right, left)
  return { error: "没有 UT 账号或地址（例如 UT000001）" }
}

function build(accountRaw, keyRaw, baseRaw) {
  let base
  try {
    base = normalizeBase(baseRaw ?? accountRaw)
  } catch (err) {
    return { error: err.message }
  }
  let key
  try {
    key = normalizeKey(keyRaw)
  } catch (err) {
    return { error: err.message }
  }
  return { account: ACCOUNT_RE.test(base.account) ? base.account : base.accountId, accountId: base.accountId, baseURL: base.baseURL, key }
}

// masked is a line said back without its key.
export function masked(entry) {
  return `${entry.accountId}，${maskKey(entry.key)}`
}
