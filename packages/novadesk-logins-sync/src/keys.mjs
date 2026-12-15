// Account key rules and credential identity, mirroring novadesk's plugin host.
// Pure functions: no I/O, no globals, deterministic given injected input.
//
// These keep the same shape as novadesk's own host (host.js accountsOf /
// freshKey / whoOf / uidOf / secretOf) and the same rules logins-portable
// already relies on, so a bundle written here can be read there and back.

// Our own pseudo provider id. It is the plugin's interactive surface, never a
// sign-in: novadesk may keep a credential of ours, and it must never be offered
// for export, sealed into a bundle, or written on import.
export const OWN_PROVIDER = "logins-sync"

// `key` is a provider id, optionally suffixed with "#" plus 6 random chars.
export function providerOf(key) {
  return String(key).split("#")[0]
}

// Every account key belonging to `provider`: the bare provider key or one of
// its "<provider>#<rand6>" keys. The bare one is first when present.
export function accountsOf(all, provider) {
  const out = []
  for (const key of Object.keys(all ?? {})) {
    if (key === provider || key.startsWith(provider + "#")) out.push(key)
  }
  const rest = out.filter((k) => k !== provider)
  return out.includes(provider) ? [provider, ...rest] : rest
}

// A free key for a new account of `provider`. `rand()` returns 6 chars from
// [0-9a-z]; it is injected so tests stay deterministic.
export function freshKey(provider, all, rand) {
  const taken = (key) => Object.prototype.hasOwnProperty.call(all ?? {}, key)
  if (!taken(provider)) return provider
  for (let i = 0; i < 64; i++) {
    const key = provider + "#" + rand()
    if (!taken(key)) return key
  }
  throw new Error("could not allocate a free account key for " + provider)
}

export function whoOf(cred) {
  return cred?.accountId ?? cred?.metadata?.email ?? cred?.email ?? ""
}

export function uidOf(cred) {
  return cred?.uid ?? ""
}

// The value that proves the sign-in still works:
// oauth -> refresh token (access token as a fallback), anything else -> api key.
export function secretOf(cred) {
  const c = cred ?? {}
  const value = c.type === "oauth" ? (c.refresh ?? c.access) : c.key
  return value ?? ""
}

// Two credentials belong to the same account when they name the same who, and
// their uids do not positively disagree (a missing uid never blocks a match).
export function isSameAccount(a, b) {
  const who = whoOf(a)
  if (!who || who !== whoOf(b)) return false
  const ua = uidOf(a)
  const ub = uidOf(b)
  return !(ua && ub && ua !== ub)
}

// A short, non-secret label for an account, for the plan table.
export function labelOf(cred) {
  return whoOf(cred) || uidOf(cred) || ""
}
