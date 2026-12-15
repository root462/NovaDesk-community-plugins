const NOT_FOUND_RE =
  /\b(?:not_found|notfound)\b|no (?:mcp server|connection|skill|credential|agent|bot)\b|unknown (?:slug|connection|agent|bot)\b|(?:mcp server|connection|skill|credential|agent|bot)[^.\n]*\bnot found\b/i
const FS_NOT_FOUND_RE = /\bno such file or directory\b|\bENOENT\b/i
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
const toText = (value) => {
  if (typeof value === "string") return value
  if (value === undefined || value === null) return String(value)
  try {
    return String(value)
  } catch {
    try {
      return JSON.stringify(value) ?? "[object]"
    } catch {
      return "[object]"
    }
  }
}
const isTrivialCliToken = (text) =>
  text.length < 6 ||
  /^(?:true|false|yes|no|on|off|\d{1,5}|--?[a-zA-Z0-9-]+)$/i.test(text) ||
  text === "[redacted]" ||
  text === "[redacted-url]"

function addBounded(set, key, limit) {
  if (set.has(key)) {
    set.delete(key)
    set.add(key)
    return false
  }
  if (set.size >= limit) set.delete(set.values().next().value)
  set.add(key)
  return true
}

export function createBridgeLogger({ diagnostics, maxTrackedKeys = 500 }) {
  const primarySecrets = new Set()
  const cliSecrets = new Set()
  const warned = new Set()
  let secretRegex = null
  let regexDirty = false

  const ensureRegex = () => {
    if (!regexDirty) return
    regexDirty = false
    const sorted = [...new Set([...primarySecrets, ...cliSecrets])].sort((a, b) => b.length - a.length)
    secretRegex = sorted.length ? new RegExp(sorted.map(escapeRegex).join("|"), "g") : null
  }

  const rememberSecret = (value, { primary = true } = {}) => {
    if (value === undefined || value === null) return
    const text = toText(value)
    if (!text) return
    if (!primary && isTrivialCliToken(text)) return
    const pool = primary ? primarySecrets : cliSecrets
    let changed = addBounded(pool, text, maxTrackedKeys)
    // CLI errors sometimes echo the token without its authorization scheme or header prefix.
    const stripped = text.replace(/^[A-Za-z0-9-]+:\s*/, "")
    const authorization = /^(?:Bearer|Basic)\s+(.+)$/i.exec(stripped)
    if (authorization) {
      const token = authorization[1].trim()
      if (token && !isTrivialCliToken(token)) {
        changed = addBounded(primarySecrets, token, maxTrackedKeys) || changed
      }
    }
    if (changed) regexDirty = true
  }

  const redact = (value) => {
    ensureRegex()
    let out = toText(value)
    if (secretRegex) out = out.replace(secretRegex, "[redacted]")
    return out.replace(/https?:\/\/[^\s<>"']+/g, (text) => {
      let raw = text
      let suffix = ""
      while (raw.length && /[)\]]/.test(raw.at(-1))) {
        if (raw.endsWith("]") && /^https?:\/\/\[[^\]]+\]$/i.test(raw)) break
        suffix = raw.at(-1) + suffix
        raw = raw.slice(0, -1)
      }
      try {
        const url = new URL(raw)
        if (url.username || url.password) {
          url.username = "redacted"
          url.password = "redacted"
        }
        for (const key of [...url.searchParams.keys()]) {
          url.searchParams.set(key, "redacted")
        }
        if (url.hash) url.hash = "redacted"
        return url.toString() + suffix
      } catch {
        return "[redacted-url]" + suffix
      }
    })
  }

  const log = (...args) => console.log("[ducoro-bridge]", ...args.map(redact))

  const warnOnce = (key, msg) => {
    // A repeated conflict is still part of this round's diagnostics even when
    // the human-readable log has already been emitted by this host.
    const feature = key.startsWith("conn:")
      ? "connection"
      : key.startsWith("mcp:")
        ? "mcp"
        : key.startsWith("skill:")
          ? "skills"
          : null
    if (feature) {
      diagnostics.retry(
        "ownership-conflict",
        feature === "connection" ? ["connection", "models"] : [feature],
      )
    }
    if (warned.has(key)) return
    addBounded(warned, key, maxTrackedKeys)
    log("note:", msg)
  }

  const clearWarned = () => warned.clear()

  const errMsg = (r) => {
    const j = r.json?.error?.message ?? r.json?.error?.code
    if (j) return redact(j)
    const line = (r.stderr || r.stdout || "").trim().split("\n")[0]
    return redact(line || `exit code ${r.code}`)
  }

  const isNotFound = (r) => {
    if (!r || r.ok || r.outcomeUnknown || r.code === -1 || r.errorCode) return false
    const rawErr = r.json?.error?.message ?? r.json?.error?.code
    const texts = [r.stderr, r.stdout, rawErr ? String(rawErr) : errMsg(r)].filter(Boolean)
    if (texts.some((t) => FS_NOT_FOUND_RE.test(t) && !/\b(?:not_found|notfound)\b/i.test(t))) {
      return false
    }
    return texts.some((t) => NOT_FOUND_RE.test(t))
  }

  return { rememberSecret, redact, log, warnOnce, clearWarned, errMsg, isNotFound }
}
