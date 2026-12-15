// What goes into plugin-auth.json, and what never does.
//
// Two kinds of secret live in novadesk's plugin-auth.json:
//
//   1. the sync secret (repo token + the bundle key), under our pseudo
//      provider `logins-sync`, so it is not plaintext in plugins.json;
//   2. the sign-ins we back up, under their own providers.
//
// The plugin must not leak either. This module is the only place that knows
// which keys are ours, and the only place that assembles the credential we
// keep.

import { providerOf, OWN_PROVIDER } from "./keys.mjs"

// Our own pseudo provider keeps one account under its own id:
//   { type: "api", key: <bundle secret>, metadata: { token, repo, branch, path } }
// A token in `key` and a secret in `metadata.secret` keeps the shape novadesk
// already understands, and keeps the two apart.
export const SYNC_ACCOUNT = OWN_PROVIDER

// syncConfig pulls our settings out of the credential we keep.
export function syncConfig(auth) {
  const a = auth && typeof auth === "object" ? auth : {}
  const md = a.metadata && typeof a.metadata === "object" ? a.metadata : {}
  return {
    secret: typeof md.secret === "string" ? md.secret : typeof a.key === "string" ? a.key : "",
    token: typeof md.token === "string" ? md.token : "",
    repo: typeof md.repo === "string" ? md.repo : "",
    branch: typeof md.branch === "string" ? md.branch : "main",
    path: typeof md.path === "string" ? md.path : "novadesk/logins",
  }
}

// Credential we save for ourselves. `client.auth.set` replaces, never merges,
// so every field has to be written each time.
export function syncCredential({ secret, token, repo, branch, path }) {
  return {
    type: "api",
    key: secret,
    metadata: { token, repo, branch, path, savedAt: new Date().toISOString() },
  }
}

// backupsOf is the credentials a backup may contain: everything except our own
// pseudo provider. It is also what the page counts.
export function backupsOf(all) {
  const out = {}
  for (const [key, cred] of Object.entries(all ?? {})) {
    if (!key || !cred || typeof cred !== "object") continue
    if (providerOf(key) === OWN_PROVIDER) continue
    out[key] = cred
  }
  return out
}

// redactForLog never prints a secret: provider ids, keys and counts only.
export function redactForLog(entries) {
  return (entries ?? []).map((e) => ({
    provider: e?.provider ?? providerOf(e?.key ?? ""),
    key: typeof e?.key === "string" ? e.key : "",
    account: e?.credential?.accountId ?? e?.credential?.metadata?.email ?? e?.credential?.email ?? "",
  }))
}
