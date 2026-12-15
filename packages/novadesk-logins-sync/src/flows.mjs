// The push and pull flows: the only code that talks to GitHub.
//
// Nothing here writes a credential directly. Pulls go through
// client.auth.set, which is novadesk's own locked, backed-up, durable writer
// (the same path logins-portable relies on); a direct write to
// plugin-auth.json could clobber state we only half understand.
//
// Every flow returns a plain object the caller turns into a message. No
// secret is ever put in that message.

import { createHash } from "node:crypto"

import { seal, open, BundleError } from "./bundle.mjs"
import { buildManifest, parseManifest } from "./manifest.mjs"
import { localEntries, planPush, planPull, summarize } from "./plan.mjs"
import * as gh from "./github.mjs"
import {
  appendLog,
  paths,
  readAuth,
  readLastPush,
  writeLastPush,
  writeStatus,
} from "./store.mjs"
import { backupsOf, syncConfig, SYNC_ACCOUNT } from "./auth.mjs"

export const BUNDLE_NAME = "logins.enc"
export const MANIFEST_NAME = "manifest.json"

function nowIso() {
  return new Date().toISOString()
}

function machineName() {
  // hostname is not secret and is the only thing the manifest names.
  return String(globalThis.process?.env?.COMPUTERNAME || globalThis.process?.env?.HOSTNAME || "")
}

function sha256(text) {
  return createHash("sha256").update(text, "utf8").digest("hex")
}

// remotePath joins the configured folder and a file name.
function remotePath(cfg, name) {
  const folder = String(cfg.path || "novadesk/logins").replace(/^\/+|\/+$/g, "")
  return folder ? `${folder}/${name}` : name
}

// readRemote returns { bundle, bundleSha, manifest } or nulls, without
// decrypting anything.
async function readRemote(cfg, fetcher) {
  const base = { token: cfg.token, repo: cfg.repo, branch: cfg.branch, fetcher }
  const [b, m] = await Promise.all([
    gh.readFile({ ...base, path: remotePath(cfg, BUNDLE_NAME) }),
    gh.readFile({ ...base, path: remotePath(cfg, MANIFEST_NAME) }),
  ])
  return {
    bundle: b ? b.text : "",
    bundleSha: b ? b.sha : "",
    manifest: m ? parseManifest(m.text) : null,
    manifestSha: m ? m.sha : "",
  }
}

// reachable fails before a read is taken for "empty": a missing repository, a
// missing branch or a token without access all look like "no files" otherwise,
// and the user would be told their remote is empty when it is unreachable.
async function reachable(cfg, fetcher) {
  await gh.checkRepo({ token: cfg.token, repo: cfg.repo, branch: cfg.branch, fetcher })
}
// localSnapshot is what this machine would push.
export function localSnapshot(cfgDir) {
  const all = readAuth(cfgDir)
  const entries = localEntries(backupsOf(all), "")
  return { all, entries }
}

// ---- push -------------------------------------------------------------------

// push({cfgDir, cfg, confirm, fetcher, now}) -> {ok, verdict, message, plan}
//
// confirm is false for "analyse only". The caller asks the user again when the
// plan says it would overwrite or lose accounts.
export async function push({ cfgDir, cfg, confirm = false, fetcher = fetch, now = nowIso }) {
  requireConfig(cfg)
  const { entries } = localSnapshot(cfgDir)

  if (entries.length === 0) {
    return { ok: false, verdict: "empty", message: "本机没有可备份的登录", plan: null }
  }

  await reachable(cfg, fetcher)
  const remote = await readRemote(cfg, fetcher)
  const opened = opensRemote(remote.bundle, cfg.secret)
  if (opened.error) {
    return {
      ok: false,
      verdict: "remote-unreadable",
      message: `远端的备份打不开（${opened.error}）。可以先推送，用本机覆盖；或换用正确的同步口令。`,
      plan: null,
    }
  }
  const remoteEntries = opened.entries

  // The bundle's bytes must not depend on the moment of the push, or every
  // push would look like a change. Only the sealed body (which carries the
  // timestamp inside) differs; sha256 is over a canonical, clock-free view.
  const canonical = JSON.stringify(
    entries
      .map((e) => ({ provider: e.provider, key: e.key, credential: e.credential }))
      .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)),
  )
  const contentSha = sha256(canonical)

  const last = readLastPush(cfgDir)
  const plan = planPush({
    local: entries,
    remote: remoteEntries,
    remoteUpdatedAt: remote.manifest?.updatedAt ?? "",
    lastPushed: last,
    bundleSha: contentSha,
  })
  plan.remoteUpdatedAt = remote.manifest?.updatedAt ?? ""

  if (!confirm) {
    return {
      ok: plan.ok,
      verdict: plan.verdict,
      message: pushMessage(plan),
      plan,
      remoteUpdatedAt: remote.manifest?.updatedAt ?? "",
    }
  }

  // A push that would lose accounts is never carried out on a confirm alone:
  // the user must pull first. This is the rule the request asked for.
  if (plan.verdict === "would-lose" || plan.verdict === "diverged" || plan.verdict === "remote-ahead") {
    return { ok: false, verdict: plan.verdict, message: pushMessage(plan), plan }
  }

  if (plan.verdict === "up-to-date") {
    return { ok: false, verdict: plan.verdict, message: pushMessage(plan), plan }
  }

  // Build the sealed text and manifest only now, so a refused push touches
  // nothing and reads no clock.
  const text = seal(entries, { source: { machine: machineName() } }, cfg.secret, {
    now: () => new Date(now()),
  })
  const manifest = buildManifest({
    entries,
    source: { machine: machineName() },
    writtenAt: now(),
    bundleSha256: contentSha,
    bundleBytes: Buffer.byteLength(text, "utf8"),
  })

  // Manifest first, then the bundle: a reader that sees a new manifest and an
  // old bundle would be told about content it cannot open. On a failure the
  // next push simply tries again.
  const msg = `logins-sync: push from ${machineName() || "this machine"} (${entries.length} accounts)`
  try {
    await gh.writeFile({
      token: cfg.token,
      repo: cfg.repo,
      branch: cfg.branch,
      path: remotePath(cfg, MANIFEST_NAME),
      text: JSON.stringify(manifest, null, 2) + "\n",
      sha: remote.manifestSha || undefined,
      message: msg,
      fetcher,
    })
    await gh.writeFile({
      token: cfg.token,
      repo: cfg.repo,
      branch: cfg.branch,
      path: remotePath(cfg, BUNDLE_NAME),
      text,
      sha: remote.bundleSha || undefined,
      message: msg,
      fetcher,
    })
  } catch (e) {
    // A conditional write that lost the race is a user-facing state, not an
    // exception: the remote changed under us and the user must analyse again.
    appendLog(cfgDir, `push failed: ${e?.message ?? e}`)
    return {
      ok: false,
      verdict: e?.code === "conflict" ? "conflict" : "error",
      message:
        e?.code === "conflict"
          ? "远端在这期间被改过，推送已取消。请重新分析后再决定。"
          : `推送失败：${e?.message ?? e}`,
      plan,
    }
  }

  writeLastPush(cfgDir, {
    sha256: manifest.bundle.sha256,
    updatedAt: manifest.updatedAt,
    providerCounts: manifest.accounts,
    total: manifest.total,
    pushedAt: now(),
  })
  appendLog(cfgDir, `push ok: ${entries.length} accounts, sha ${manifest.bundle.sha256.slice(0, 12)}`)

  return {
    ok: true,
    verdict: plan.verdict,
    message: `已推送 ${entries.length} 个账号（${Object.keys(manifest.accounts).length} 个供应商）`,
    plan,
  }
}

function pushMessage(plan) {
  const base = summarize(plan)
  switch (plan.verdict) {
    case "first":
      return `远端正准备首次备份：${plan.added} 个账号`
    case "up-to-date":
      return "远端与上次推送一致，无需上传"
    case "fast-forward":
      return `可以推送：${base}`
    case "remote-ahead":
      return plan.reason
    case "diverged":
      return plan.reason
    case "would-lose":
      return plan.reason
    default:
      return base
  }
}

// ---- pull -------------------------------------------------------------------

// pull({cfgDir, cfg, client, onConflict, dryRun, fetcher}) -> {ok, message, plan}
export async function pull({ cfgDir, cfg, client, onConflict = "add-only", dryRun = false, fetcher = fetch }) {
  requireConfig(cfg)
  await reachable(cfg, fetcher)
  const remote = await readRemote(cfg, fetcher)
  if (!remote.bundle) {
    return { ok: false, verdict: "empty", message: "远端还没有备份；先推送一次", plan: null }
  }
  const opened = decryptRemote(remote.bundle, cfg.secret)
  if (opened.error) {
    return {
      ok: false,
      verdict: "remote-unreadable",
      message: `远端的备份打不开（${opened.error}）`,
      plan: null,
    }
  }
  const { entries: local } = localSnapshot(cfgDir)
  const plan = planPull({ local, remote: opened.entries, onConflict })

  if (dryRun) {
    return { ok: plan.writes.length > 0, verdict: plan.verdict, message: summarize(plan) || "无需改动", plan }
  }
  if (plan.writes.length === 0) {
    return { ok: false, verdict: plan.verdict, message: summarize(plan) || "本机已是最新", plan }
  }

  let done = 0
  for (const w of plan.writes) {
    try {
      await client.auth.set({ path: { id: w.key }, body: w.body })
      done++
    } catch (e) {
      appendLog(cfgDir, `pull failed at ${w.key}: ${e?.message ?? e}`)
      return {
        ok: false,
        verdict: plan.verdict,
        message: `导入中途失败，已写入 ${done} 个账号：${e?.message ?? e}`,
        plan,
        added: done,
      }
    }
  }
  appendLog(cfgDir, `pull ok: ${done} accounts (${onConflict})`)
  return {
    ok: true,
    verdict: plan.verdict,
    message: `已导入 ${done} 个账号（${onConflict}）· 远端更新于 ${opened.writtenAt || remote.manifest?.updatedAt || "未知"}`,
    plan,
    added: done,
  }
}

// ---- analyse ----------------------------------------------------------------

// analyse gives the page and the provider card their status without changing
// anything: remote counts, local counts, and the push/pull verdicts.
//
// `preview` is the page's dry run of a pull: it says what would be written.
export async function analyse({ cfgDir, cfg, mode = "add-only", fetcher = fetch }) {
  requireConfig(cfg)
  const { entries: local } = localSnapshot(cfgDir)
  await reachable(cfg, fetcher)
  const remote = await readRemote(cfg, fetcher)
  const opened = opensRemote(remote.bundle, cfg.secret)
  if (opened.error) {
    return {
      ok: false,
      error: opened.error,
      local,
      remote: null,
      localCounts: counts(local),
    }
  }
  const remoteEntries = opened.entries
  return {
    ok: true,
    localCounts: counts(local),
    remoteCounts: remoteEntries ? counts(remoteEntries) : {},
    localTotal: local.length,
    remoteTotal: remoteEntries ? remoteEntries.length : 0,
    remoteUpdatedAt: remote.manifest?.updatedAt ?? "",
    remoteMachine: remote.manifest?.machine ?? "",
    checkedAt: nowIso(),
    push: planPush({ local, remote: remoteEntries, lastPushed: readLastPush(cfgDir) }),
    pull: planPull({ local, remote: remoteEntries ?? [], onConflict: mode }),
  }
}

function counts(entries) {
  const out = {}
  for (const e of entries ?? []) {
    const p = e?.provider ?? ""
    if (!p) continue
    out[p] = (out[p] ?? 0) + 1
  }
  return out
}

// ---- helpers ----------------------------------------------------------------

// opensRemote decrypts a remote bundle and turns any bundle error into a plain
// result, so a damaged or foreign object is reported instead of thrown at the
// caller (a push must not die with an exception the page cannot show).
function opensRemote(bundle, secret) {
  if (!bundle) return { entries: null }
  try {
    return { entries: open(bundle, secret).entries }
  } catch (e) {
    if (e instanceof BundleError) return { entries: null, error: e.message, code: e.code }
    return { entries: null, error: String(e?.message ?? e), code: "error" }
  }
}

function requireConfig(cfg) {
  if (!cfg.token) throw new Error("还没有设置 GitHub token")
  if (!cfg.repo || !/^[^/\s]+\/[^/\s]+$/.test(cfg.repo)) throw new Error("仓库要写成 owner/repo")
  if (!cfg.secret || cfg.secret.length < 12) throw new Error("同步口令至少 12 位")
}

function decryptRemote(text, secret) {
  return opensRemote(text, secret)
}

export function statusOf(cfgDir) {
  return {
    paths: paths(cfgDir),
    lastPush: readLastPush(cfgDir),
    cfg: syncConfig(readAuth(cfgDir)[SYNC_ACCOUNT]),
  }
}
