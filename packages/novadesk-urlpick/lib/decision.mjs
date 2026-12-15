// Pure decision logic: no I/O, no timers, so it can be tested on its own.

export const DEFAULTS = Object.freeze({
  intervalSec: 60,
  timeoutMs: 8000,
  switchGainPct: 30,
  confirmRounds: 3,
  cooldownSec: 300,
  failRounds: 2,
  concurrency: 3,
  maxSamples: 10,
  autoSwitch: true,
})

const LIMITS = Object.freeze({
  intervalSec: [15, 3600],
  timeoutMs: [500, 30000],
  switchGainPct: [1, 95],
  confirmRounds: [1, 20],
  cooldownSec: [0, 86400],
  failRounds: [1, 10],
  concurrency: [1, 8],
  maxSamples: [3, 50],
})

export const MAX_URLS = 20
export const MAX_PROVIDERS = 50
export const ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/

export function clampInt(value, [low, high], fallback) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(high, Math.max(low, Math.round(n)))
}

// normalizeUrl keeps a base URL as the user wrote it, without a trailing
// slash, and refuses anything that is not a plain http(s) address.
export function normalizeUrl(raw) {
  if (typeof raw !== "string") return ""
  const trimmed = raw.trim().replace(/\/+$/, "")
  if (!trimmed) return ""
  let parsed
  try {
    parsed = new URL(trimmed)
  } catch {
    return ""
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return ""
  if (!parsed.host || parsed.search || parsed.hash) return ""
  return trimmed
}

export function joinUrl(base, path) {
  const left = String(base || "").replace(/\/+$/, "")
  const right = String(path || "")
  return left + (right.startsWith("/") ? right : "/" + right)
}

export function median(list) {
  const xs = (Array.isArray(list) ? list : []).filter((n) => Number.isFinite(n)).sort((a, b) => a - b)
  if (!xs.length) return Infinity
  const mid = xs.length >> 1
  return xs.length % 2 ? xs[mid] : (xs[mid - 1] + xs[mid]) / 2
}

// scoreOf is the URL's recent speed: the median of its kept samples, and
// Infinity while it has none.
export function scoreOf(stat) {
  return median(stat?.samples)
}

export function down(stat, failRounds) {
  return !!stat && (stat.fails || 0) >= failRounds
}

export function usable(stat, failRounds) {
  return !!stat && !down(stat, failRounds) && Number.isFinite(scoreOf(stat))
}

export function pickBest(urls, stats, failRounds) {
  let best = ""
  let bestScore = Infinity
  for (const entry of urls || []) {
    if (!entry || !entry.enabled || !entry.url) continue
    const stat = stats?.[entry.url]
    if (!usable(stat, failRounds)) continue
    const score = scoreOf(stat)
    if (score < bestScore) {
      best = entry.url
      bestScore = score
    }
  }
  return best ? { url: best, score: bestScore } : null
}

// applySample folds one probe into a URL's statistics. One failure keeps the
// samples, so a single slow answer does not throw a URL's history away; a URL
// that was down for failRounds starts afresh when it answers again, so an old
// fast history cannot mask what it is like now.
export function applySample(stat, sample, maxSamples, failRounds = 2) {
  const next = stat ? { ...stat } : { samples: [], fails: 0 }
  next.last = sample.ms
  next.lastAt = sample.at
  if (sample.ok) {
    const kept = down(stat, failRounds) ? [] : next.samples || []
    next.samples = [...kept, sample.ms].slice(-maxSamples)
    next.fails = 0
    next.status = sample.status
    next.error = ""
  } else {
    next.fails = (next.fails || 0) + 1
    next.status = sample.status || 0
    next.error = sample.error || "error"
  }
  return next
}

// decide says whether the provider's URL should change after a round.
// current is what novadesk has now; a URL that is not in the configured list
// is left alone, as the reader set it themselves.
export function decide({ current, urls, stats, now, lastSwitchAt, streak, cfg }) {
  const enabled = (urls || []).filter((u) => u && u.enabled && u.url)
  if (!enabled.length) return { action: "keep", reason: "no-url", streak: 0 }
  if (!current || !enabled.some((u) => u.url === current)) {
    return { action: "keep", reason: "unmanaged", streak: 0 }
  }
  const best = pickBest(enabled, stats, cfg.failRounds)
  if (!best) return { action: "keep", reason: "no-candidate", streak: 0 }

  const currentStat = stats?.[current]
  if (down(currentStat, cfg.failRounds)) {
    if (now - (lastSwitchAt || 0) < 30_000) {
      return { action: "keep", reason: "current-down-cooldown", streak: 0 }
    }
    return { action: "switch", to: best.url, reason: "current-down", streak: 0 }
  }
  if (!usable(currentStat, cfg.failRounds)) {
    return { action: "keep", reason: "current-unmeasured", streak: 0 }
  }
  if (best.url === current) return { action: "keep", reason: "already-best", streak: 0 }

  const currentScore = scoreOf(currentStat)
  const gain = 1 - best.score / currentScore
  if (!(gain >= cfg.switchGainPct / 100)) return { action: "keep", reason: "gain-too-small", streak: 0 }

  const next = (streak || 0) + 1
  if (next < cfg.confirmRounds) return { action: "keep", reason: "confirming", streak: next }
  if (now - (lastSwitchAt || 0) < cfg.cooldownSec * 1000) {
    return { action: "keep", reason: "cooldown", streak: next }
  }
  return { action: "switch", to: best.url, reason: "faster", streak: 0 }
}

// sanitizeConfig turns whatever the page sent into a config that is safe to
// keep: known numbers clamped, ids and URLs checked, nothing else stored.
export function sanitizeConfig(raw, base = DEFAULTS) {
  const src = raw && typeof raw === "object" ? raw : {}
  const cfg = {}
  for (const key of Object.keys(DEFAULTS)) {
    if (typeof DEFAULTS[key] === "boolean") {
      cfg[key] = src[key] === undefined ? base[key] : !!src[key]
    } else {
      cfg[key] = clampInt(src[key], LIMITS[key], base[key])
    }
  }
  const providers = {}
  const given = src.providers && typeof src.providers === "object" ? src.providers : {}
  for (const [id, value] of Object.entries(given)) {
    if (!ID_RE.test(id)) continue
    if (Object.keys(providers).length >= MAX_PROVIDERS) break
    const list = Array.isArray(value?.urls) ? value.urls : []
    const urls = []
    const seen = new Set()
    for (const entry of list) {
      const url = normalizeUrl(typeof entry === "string" ? entry : entry?.url)
      if (!url || seen.has(url)) continue
      seen.add(url)
      urls.push({ url, enabled: entry?.enabled === undefined ? true : !!entry.enabled })
      if (urls.length >= MAX_URLS) break
    }
    providers[id] = { urls }
  }
  cfg.providers = providers
  cfg.novadeskConfigDir = typeof src.novadeskConfigDir === "string" ? src.novadeskConfigDir.trim() : ""
  return cfg
}

// optionsToConfig reads the plugin's options (plugins.json: what the row's
// Options editor and the panel write) as a config. A provider's URLs are
// plain strings there, and the ones in its "off" list are kept but not
// probed; an entry written as {url, enabled} is read too, so a config saved
// by an older version still loads.
export function optionsToConfig(options, base = DEFAULTS) {
  const src = options && typeof options === "object" ? options : {}
  const providers = {}
  const given = src.providers && typeof src.providers === "object" ? src.providers : {}
  for (const [id, value] of Object.entries(given)) {
    if (!ID_RE.test(id)) continue
    if (Object.keys(providers).length >= MAX_PROVIDERS) break
    const list = Array.isArray(value) ? value : Array.isArray(value?.urls) ? value.urls : []
    const off = new Set(
      (Array.isArray(value?.off) ? value.off : []).map((u) => normalizeUrl(u)).filter(Boolean),
    )
    const urls = []
    const seen = new Set()
    for (const entry of list) {
      const url = normalizeUrl(typeof entry === "string" ? entry : entry?.url)
      if (!url || seen.has(url)) continue
      seen.add(url)
      const enabled =
        typeof entry === "object" && entry !== null && entry.enabled !== undefined
          ? !!entry.enabled
          : !off.has(url)
      urls.push({ url, enabled })
      if (urls.length >= MAX_URLS) break
    }
    providers[id] = { urls }
  }
  return sanitizeConfig({ ...src, providers }, base)
}

// configToOptions is what the panel writes back: the same numbers, each
// provider's URLs as plain strings and an "off" list for the ones switched
// off. base is the options as they are now, so keys this plugin does not
// know (and port) are kept.
export function configToOptions(cfg, base = {}) {
  const out = { ...(base && typeof base === "object" ? base : {}) }
  for (const key of Object.keys(DEFAULTS)) {
    if (cfg?.[key] !== undefined) out[key] = cfg[key]
  }
  const providers = {}
  for (const [id, value] of Object.entries(cfg?.providers || {})) {
    const list = Array.isArray(value?.urls) ? value.urls : []
    const urls = list.map((u) => u.url).filter(Boolean)
    const off = list.filter((u) => u.url && !u.enabled).map((u) => u.url)
    providers[id] = off.length ? { urls, off } : { urls }
  }
  out.providers = providers
  delete out.novadeskConfigDir
  return out
}
