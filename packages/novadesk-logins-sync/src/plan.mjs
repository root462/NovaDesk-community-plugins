// The plan: what a push or a pull would actually change.
//
// This module is pure. It never touches GitHub, never reads a file and never
// writes a credential. It takes two account sets and returns a verdict plus a
// table, which is what the page and the provider card show the user before
// anything happens.
//
// The user's rules (from the request):
//   push  -> analyse first: is the remote newer, or would this drop accounts?
//   pull  -> analyse first: what is added / updated / conflicting, and the
//            user decides whether to overwrite or how to merge.

import { accountsOf, isSameAccount, labelOf, providerOf, secretOf, whoOf } from "./keys.mjs"

// Verdicts a push can reach.
export const PUSH = {
  FIRST: "first", // no remote yet
  UP_TO_DATE: "up-to-date", // remote is byte-identical to what we would send
  FAST_FORWARD: "fast-forward", // remote is our old version, we are ahead
  REMOTE_AHEAD: "remote-ahead", // someone else pushed since we last did
  WOULD_LOSE: "would-lose", // remote has providers/accounts we do not
  DIVERGED: "diverged", // both sides changed
}

// Verdicts a pull can reach.
export const PULL = {
  EMPTY: "empty", // remote has nothing
  UP_TO_DATE: "up-to-date", // nothing to add or change
  ADD_ONLY: "add-only", // only new accounts
  HAS_UPDATES: "has-updates", // same accounts, newer tokens
  CONFLICTS: "conflicts", // same accounts, local looks newer
}

// ---- local / remote account sets -------------------------------------------

// localEntries reads a credentials map ({ key: credential }) into the bundle
// entry shape, skipping our own pseudo provider.
export function localEntries(all, ownProvider) {
  const out = []
  for (const [key, cred] of Object.entries(all ?? {})) {
    if (!key || !cred || typeof cred !== "object") continue
    const provider = providerOf(key)
    if (!provider || provider === ownProvider) continue
    out.push({ provider, key, credential: cred })
  }
  out.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
  return out
}

// groupByProvider maps entries to { provider: entry[] }.
export function groupByProvider(entries) {
  const out = {}
  for (const e of entries ?? []) {
    const p = e?.provider || providerOf(e?.key ?? "")
    if (!p) continue
    ;(out[p] ??= []).push(e)
  }
  return out
}

// countsOf is { provider: n }, for a manifest.
export function countsOf(entries) {
  const out = {}
  for (const e of entries ?? []) {
    const p = e?.provider || providerOf(e?.key ?? "")
    if (!p) continue
    out[p] = (out[p] ?? 0) + 1
  }
  return out
}

// ---- push -------------------------------------------------------------------

// planPush answers: may this push happen, and if not, why.
//   local          entries built from the live plugin-auth.json
//   remote         entries from the last pushed bundle, or null when there is none
//   remoteUpdatedAt the remote manifest's timestamp, when it has one
//   lastPushed     { sha256, updatedAt } we recorded after our last successful push
//   bundleSha      sha256 of the bundle we are about to upload
export function planPush({ local, remote, remoteUpdatedAt = "", lastPushed = null, bundleSha = "" }) {
  const l = (local ?? []).filter(Boolean)
  const r = remote ? remote.filter(Boolean) : null
  const localCounts = countsOf(l)
  const rows = []

  if (!r || r.length === 0) {
    return {
      verdict: PUSH.FIRST,
      ok: true,
      rows: l.map((e) => row(e, "add", "remote has no backup yet")),
      localCounts,
      remoteCounts: {},
      added: l.length,
      removed: 0,
      reason: "",
      needConfirm: false,
    }
  }

  // "Up to date" means *both* that we would send what we sent last time, and
  // that the remote is still that same version. Without the second half, a
  // machine that has not changed would happily call itself up to date while
  // another machine has pushed something newer.
  const remoteStillOurs = !remoteUpdatedAt || !lastPushed?.updatedAt || remoteUpdatedAt === lastPushed.updatedAt
  if (bundleSha && lastPushed?.sha256 && bundleSha === lastPushed.sha256 && remoteStillOurs) {
    return {
      verdict: PUSH.UP_TO_DATE,
      ok: false,
      rows: [],
      localCounts,
      remoteCounts: countsOf(r),
      added: 0,
      removed: 0,
      reason: "远端与上次推送完全一致，没有需要上传的内容",
      needConfirm: false,
    }
  }

  // Which local account matches which remote one, by identity.
  const remoteByKey = new Map(r.map((e) => [e.key, e]))
  const matchedRemote = new Set()
  const localMatched = new Set()
  for (const le of l) {
    for (const re of r) {
      if (matchedRemote.has(re.key)) continue
      if (le.key === re.key || isSameAccount(le.credential, re.credential)) {
        matchedRemote.add(re.key)
        localMatched.add(le.key)
        break
      }
    }
  }

  // Remote accounts this machine does not have: pushing would drop them.
  const missing = r.filter((re) => !matchedRemote.has(re.key))
  for (const re of missing) {
    rows.push(row(re, "missing-here", "远端有这个账号，本机没有；推送会把它删掉"))
  }

  // Local accounts not on the remote: new.
  let added = 0
  for (const le of l) {
    if (localMatched.has(le.key)) continue
    const sameKey = remoteByKey.get(le.key)
    if (sameKey && !matchedRemote.has(le.key)) {
      rows.push(row(le, "replace", "同一个 key，远端内容不同；推送会覆盖"))
      matchedRemote.add(le.key)
      continue
    }
    rows.push(row(le, "add", "远端没有这个账号"))
    added++
  }

  // Same accounts on both sides: does the token look newer locally?
  for (const le of l) {
    if (!localMatched.has(le.key)) continue
    const re = r.find((x) => x.key === le.key) || r.find((x) => isSameAccount(x.credential, le.credential))
    if (!re) continue
    const newer = renewedAfter(le.credential, re.credential)
    const sameSecret = secretOf(le.credential) === secretOf(re.credential)
    rows.push(
      row(
        le,
        sameSecret ? "same" : newer ? "update" : "stale-local",
        sameSecret
          ? "与远端一致"
          : newer
            ? "本机 token 更新；推送会覆盖远端"
            : "本机 token 不比远端新；推送不会让它更新",
      ),
    )
  }

  const remoteCounts = countsOf(r)
  const removed = missing.length
  const remoteHasProviderWeLack = Object.keys(remoteCounts).some((p) => !localCounts[p])

  // The remote moved since we last pushed, and we are not the one moving it.
  const remoteMoved = Boolean(remoteUpdatedAt && lastPushed?.updatedAt && remoteUpdatedAt !== lastPushed.updatedAt)

  let verdict
  if (removed > 0) verdict = PUSH.WOULD_LOSE
  else if (remoteMoved && added === 0) verdict = PUSH.REMOTE_AHEAD
  else if (remoteMoved) verdict = PUSH.DIVERGED
  else verdict = PUSH.FAST_FORWARD

  const ok = verdict === PUSH.FAST_FORWARD
  return {
    verdict,
    ok,
    rows,
    localCounts,
    remoteCounts,
    added,
    removed,
    remoteHasProviderWeLack,
    reason: pushReason(verdict, { removed, added, remoteHasProviderWeLack }),
    // even a fast-forward is worth a look when it touches an existing token
    needConfirm: rows.some((x) => x.change === "update" || x.change === "replace" || x.change === "missing-here"),
  }
}

// manifestUpdatedAt was a hook for callers that attach the remote manifest's
// timestamp to the entries array; planPush now takes remoteUpdatedAt instead.

function pushReason(verdict, { removed, added, remoteHasProviderWeLack }) {
  switch (verdict) {
    case PUSH.WOULD_LOSE:
      return `本机比远端少 ${removed} 个账号${remoteHasProviderWeLack ? "，且缺少远端有的供应商" : ""}；直接推送会丢掉它们。请先拉取。`
    case PUSH.REMOTE_AHEAD:
      return "远端在上次推送之后被改过；先拉取并分析，再决定是否推送。"
    case PUSH.DIVERGED:
      return "远端与本机都有改动；请先拉取，按提示选择合并方式。"
    default:
      return ""
  }
}

// ---- pull -------------------------------------------------------------------

// planPull answers: what would change locally if the remote were applied, and
// which of those need a decision.
//
//   local       entries from the live plugin-auth.json
//   remote      decrypted entries from the remote bundle
//   onConflict  "add-only" | "newer-wins" | "remote-wins" | "local-wins"
export function planPull({ local, remote, onConflict = "add-only" }) {
  const l = (local ?? []).filter(Boolean)
  const r = (remote ?? []).filter(Boolean)
  const rows = []

  if (r.length === 0) {
    return {
      verdict: PULL.EMPTY,
      ok: false,
      rows: [],
      added: 0,
      updated: 0,
      conflicts: 0,
      skipped: 0,
      reason: "远端没有可拉取的账号",
      writes: [],
    }
  }

  const localByKey = new Map(l.map((e) => [e.key, e]))
  const matchedLocal = new Set()
  const writes = []

  for (const re of r) {
    // A same-key entry is the same account unless identities say otherwise.
    let match = localByKey.get(re.key)
    if (match && !isSameAccount(match.credential, re.credential)) match = undefined
    if (!match) match = l.find((le) => isSameAccount(le.credential, re.credential))
    if (match && matchedLocal.has(match.key)) match = undefined

    if (!match) {
      rows.push(row(re, "add", "本机没有这个账号"))
      writes.push({ key: re.key, body: re.credential, change: "add" })
      continue
    }
    matchedLocal.add(match.key)

    if (secretOf(match.credential) === secretOf(re.credential)) {
      rows.push(row(re, "same", "与本机一致"))
      continue
    }

    const localRenewed = renewedAfter(match.credential, re.credential)
    const remoteNewer = renewedAfter(re.credential, match.credential)

    if (onConflict === "local-wins") {
      rows.push(row(re, "stale-local", localRenewed ? "本机更新；按「保留本机」跳过" : "按「保留本机」跳过"))
      continue
    }
    if (onConflict === "remote-wins") {
      rows.push(row(re, "replace", "按「远端覆盖」替换本机"))
      writes.push({ key: match.key, body: re.credential, change: "replace" })
      continue
    }
    if (onConflict === "newer-wins" || onConflict === "add-only") {
      if (remoteNewer) {
        rows.push(row(re, "update", "远端 token 更新"))
        writes.push({ key: match.key, body: re.credential, change: "update" })
      } else {
        rows.push(row(re, "stale-remote", "远端 token 不比本机新；跳过"))
      }
      continue
    }
    rows.push(row(re, "same", "未知策略，未处理"))
  }

  const added = writes.filter((w) => w.change === "add").length
  const updated = writes.filter((w) => w.change === "update" || w.change === "replace").length
  const conflicts = rows.filter((x) => x.change === "update" || x.change === "replace" || x.change === "stale-local").length

  let verdict
  if (added === 0 && updated === 0) verdict = PULL.UP_TO_DATE
  else if (updated === 0) verdict = PULL.ADD_ONLY
  else if (conflicts > 0) verdict = PULL.HAS_UPDATES
  else verdict = PULL.HAS_UPDATES

  return {
    verdict,
    ok: writes.length > 0,
    rows,
    added,
    updated,
    conflicts,
    skipped: rows.length - added - updated,
    reason: "",
    writes,
  }
}

// ---- shared -----------------------------------------------------------------

function row(entry, change, note) {
  const key = entry?.key ?? ""
  const provider = entry?.provider ?? providerOf(key)
  return {
    key,
    provider,
    change,
    account: labelOf(entry?.credential),
    expires: expiresOf(entry?.credential),
    note,
  }
}

export function expiresOf(cred) {
  const e = cred?.expires
  return typeof e === "number" && Number.isFinite(e) ? e : 0
}

// renewedAfter(a, b) is whether a looks like a token renewed after b.
// `expires` alone is a bad signal: a 1-hour access token and a 60-day token
// both move forward on every renewal, and a clock difference between machines
// can invert them. So (1) a later expiry, when both have one, decides; else
// (2) a changed access/refresh secret means one side renewed at some point,
// and the side with the later `expires` (or, with none, the absent one) is
// taken as newer. This is only ever used to *ask* the user, never to write
// silently — pull is add-only by default and push refuses to drop accounts.
export function renewedAfter(a, b) {
  const ea = expiresOf(a)
  const eb = expiresOf(b)
  if (ea && eb) return ea > eb
  if (ea && !eb) return true
  if (!ea && eb) return false
  return secretOf(a) !== secretOf(b)
}

// summarize is the one-line status both the page and the provider card show.
export function summarize(plan) {
  if (!plan) return ""
  const parts = []
  if (plan.added) parts.push(`新增 ${plan.added}`)
  if (plan.updated) parts.push(`更新 ${plan.updated}`)
  if (plan.removed) parts.push(`将删除 ${plan.removed}`)
  if (plan.skipped) parts.push(`跳过 ${plan.skipped}`)
  return parts.join(" · ")
}
