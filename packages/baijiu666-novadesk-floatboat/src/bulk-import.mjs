import { parseCallback } from "./browser-login.mjs"

function entryOf(obj) {
  if (!obj || typeof obj !== "object") return null
  const access = String(obj.access ?? obj.accessToken ?? obj.access_token ?? "").trim()
  const refresh = String(obj.refresh ?? obj.refreshToken ?? obj.refresh_token ?? "").trim()
  const apiKey = String(obj.apiKey ?? obj.api_key ?? obj.key ?? "").trim()
  const code = String(obj.code ?? "").trim()
  const state = String(obj.state ?? "").trim()
  if (!access && !refresh && !apiKey && !code) return null
  return { access, refresh, apiKey, code, state }
}

export function parseCredentialLine(line) {
  const text = String(line ?? "").trim()
  if (!text || text.startsWith("#") || text.startsWith("//")) return null

  if (/^(aoe|dsagent):\/\//i.test(text) || /[?&]code=/.test(text)) {
    const hit = parseCallback(text)
    if (hit?.code) return { access: "", refresh: "", apiKey: "", code: hit.code, state: hit.state || "" }
  }

  if (/^sk-[A-Za-z0-9._~-]+$/.test(text)) {
    return { access: "", refresh: "", apiKey: text, code: "", state: "" }
  }

  if (text.startsWith("{") && text.endsWith("}")) {
    try {
      return entryOf(JSON.parse(text))
    } catch {
      return null
    }
  }

  if (text.split("|").length === 2 && !/\s/.test(text)) {
    const [access, refresh = ""] = text.split("|").map((part) => part.trim())
    if (access) return { access, refresh, apiKey: "", code: "", state: "" }
  }

  return null
}

export function parseCredentialBlob(input) {
  const texts = Array.isArray(input) ? input : [input]
  const entries = []
  const errors = []
  let lineNo = 0

  for (const text of texts) {
    lineNo = 0
    const body = String(text ?? "").replace(/^\uFEFF/, "").trim()
    if (!body) continue

    if (body.startsWith("[") || body.startsWith("{")) {
      try {
        const data = JSON.parse(body)
        const list = Array.isArray(data) ? data : Array.isArray(data?.accounts) ? data.accounts : null
        if (list) {
          list.forEach((item, index) => {
            const entry = entryOf(item)
            if (entry) entries.push(entry)
            else errors.push({ line: index + 1, reason: "缺少 access / refresh / apiKey / code" })
          })
          continue
        }
        const single = entryOf(data)
        if (single) {
          entries.push(single)
          continue
        }
      } catch {
      }
    }

    for (const line of body.split(/\r?\n/)) {
      lineNo++
      if (!line.trim() || line.trim().startsWith("#") || line.trim().startsWith("//")) continue
      const entry = parseCredentialLine(line)
      if (entry) entries.push(entry)
      else errors.push({ line: lineNo, reason: "无法识别的行" })
    }
  }

  const byField = { code: new Map(), access: new Map(), refresh: new Map(), apiKey: new Map() }
  const unique = []
  for (const entry of entries) {
    let existing = null
    for (const field of ["code", "access", "refresh", "apiKey"]) {
      if (entry[field]) {
        existing = byField[field].get(entry[field]) ?? null
        if (existing) break
      }
    }
    if (!existing) {
      existing = { ...entry }
      unique.push(existing)
      for (const field of ["code", "access", "refresh", "apiKey"]) {
        if (existing[field]) byField[field].set(existing[field], existing)
      }
    } else {
      for (const field of ["code", "access", "refresh", "apiKey", "state"]) {
        if (!existing[field] && entry[field]) {
          existing[field] = entry[field]
          if (field !== "state") byField[field].set(entry[field], existing)
        }
      }
    }
  }

  return { entries: unique, errors }
}

export async function mapLimit(items, limit, fn) {
  const out = new Array(items.length)
  let next = 0
  const width = Math.max(1, Math.min(Math.trunc(Number(limit)) || 1, items.length))
  const workers = new Array(width).fill(0).map(async () => {
    for (;;) {
      const index = next++
      if (index >= items.length) return
      out[index] = await fn(items[index], index)
    }
  })
  await Promise.all(workers)
  return out
}