// The public manifest that sits beside the sealed bundle.
//
// It is deliberately cleartext and deliberately boring: counts and provider
// ids only, never an account name, never a token, never a hash of a token.
// Its only job is to let a machine answer "is the remote ahead of me?" and
// "would pushing drop an account?" *before* downloading 8 KB of ciphertext,
// and to give the page a status line it can display.
//
// The authoritative timestamp and account list are inside the sealed bundle;
// a manifest that disagrees with it is treated as stale, not trusted.

export const MANIFEST_FORMAT = "novadesk-logins-sync-manifest"
export const MANIFEST_VERSION = 1

// countsByProvider turns entries into { provider: n }.
export function countsByProvider(entries) {
  const out = {}
  for (const e of entries ?? []) {
    const p = typeof e?.provider === "string" ? e.provider : ""
    if (!p) continue
    out[p] = (out[p] ?? 0) + 1
  }
  return out
}

export function buildManifest({ entries, source = {}, writtenAt, bundleSha256, bundleBytes }) {
  const counts = countsByProvider(entries)
  return {
    format: MANIFEST_FORMAT,
    version: MANIFEST_VERSION,
    updatedAt: writtenAt ?? new Date().toISOString(),
    machine: typeof source.machine === "string" ? source.machine : "",
    bundle: { sha256: bundleSha256 ?? "", bytes: bundleBytes ?? 0 },
    accounts: counts,
    total: entries?.length ?? 0,
    providers: Object.keys(counts).sort(),
  }
}

// parseManifest never throws: an unreadable or foreign manifest is null, and
// callers treat null as "no usable remote metadata".
export function parseManifest(text) {
  try {
    const v = JSON.parse(text)
    if (!v || typeof v !== "object" || Array.isArray(v)) return null
    if (v.format !== MANIFEST_FORMAT) return null
    if (v.version !== MANIFEST_VERSION) return null
    const accounts = {}
    if (v.accounts && typeof v.accounts === "object" && !Array.isArray(v.accounts)) {
      for (const [k, n] of Object.entries(v.accounts)) {
        if (typeof n === "number" && Number.isFinite(n) && n >= 0) accounts[k] = n
      }
    }
    return {
      updatedAt: typeof v.updatedAt === "string" ? v.updatedAt : "",
      machine: typeof v.machine === "string" ? v.machine : "",
      bundle: {
        sha256: typeof v.bundle?.sha256 === "string" ? v.bundle.sha256 : "",
        bytes: Number.isFinite(v.bundle?.bytes) ? v.bundle.bytes : 0,
      },
      accounts,
      total: Number.isFinite(v.total) ? v.total : Object.values(accounts).reduce((a, b) => a + b, 0),
      providers: Array.isArray(v.providers) ? v.providers.filter((p) => typeof p === "string") : Object.keys(accounts).sort(),
    }
  } catch {
    return null
  }
}
