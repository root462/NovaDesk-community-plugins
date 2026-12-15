// One-way backup of plugin sign-ins to a GitHub repository.
//
// Why this plugin exists: novadesk's own backup and WebDAV/S3 sync deliberately
// leave plugin sign-ins out (internal/backup/backup.go, docs/reference.md
// "Subscriptions are not in it"). Agents whose provider is a plugin
// (workbuddy, zcode, minimax…) therefore have to be signed in again on every
// machine. This plugin adds that one missing piece.
//
// Shape:
//   - the page (novadesk.page) is the dashboard: it shows the last analysis and
//     the settings, and writes commands into our options;
//   - an options change makes novadesk reload the plugin, so `action` runs the
//     command and the result is published back into options for the page;
//   - the sign-in row carries the same operations as terminal methods, which
//     is also where the GitHub token and sync secret are entered;
//   - auth.usage paints a summary on the provider card.
//
// Nothing here writes plugin-auth.json directly: pulls go through
// client.auth.set, and our own sync settings are saved the same way.

import {
  analyse,
  localSnapshot,
  pull,
  push,
  MANIFEST_NAME,
  BUNDLE_NAME,
} from "./src/flows.mjs"
import { readAuth, readStatus, writeStatus, appendLog } from "./src/store.mjs"
import { syncConfig, syncCredential, SYNC_ACCOUNT } from "./src/auth.mjs"
import { OWN_PROVIDER } from "./src/keys.mjs"
import { MIN_SECRET_LENGTH } from "./src/bundle.mjs"
import { publishStatus } from "./src/publish.mjs"

const PROVIDER = OWN_PROVIDER
const VERSION = "0.1.0"

// Two arrows swapping: this plugin moves sign-ins between machines.
const ICON_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="none" ' +
  'stroke="#5b6cf0" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">' +
  '<path d="M3.5 5.5h9M10.2 3.2l2.3 2.3-2.3 2.3"/>' +
  '<path d="M12.5 10.5h-9M5.8 8.2l-2.3 2.3 2.3 2.3"/>' +
  "</svg>"
const ICON = "data:image/svg+xml;base64," + Buffer.from(ICON_SVG, "utf8").toString("base64")

const CONFIG_KEYS = ["repo", "branch", "path"]

// The page may set the repository fields. The token and the secret are never
// in options: they are only in plugin-auth.json, and only the sign-in methods
// touch them.
function effectiveConfig(saved, opts) {
  const o = opts && typeof opts === "object" ? opts : {}
  // The credential is the single source of truth once it exists. The page's
  // fields are only a draft: they are written into the credential when the
  // user saves, and are ignored afterwards. Mixing the two (page value wins
  // when non-empty) made the effective repository depend on which of the two
  // was edited last, and a push could land in a repository the settings did
  // not name.
  const configured = Boolean(saved.token && saved.repo)
  const pick = (k, fallback) => (typeof o[k] === "string" && o[k].trim() !== "" ? o[k].trim() : fallback)
  return {
    token: saved.token,
    repo: configured ? saved.repo : pick("repo", ""),
    branch: configured ? saved.branch || "main" : pick("branch", "main"),
    path: configured ? saved.path || "novadesk/logins" : pick("path", "novadesk/logins"),
    secret: saved.secret,
  }
}

function optionsWithoutStatus(opts) {
  const o = opts && typeof opts === "object" ? { ...opts } : {}
  delete o.status
  return o
}

// A message channel: novadesk shows only `error`, and a failure stores no
// credential. So a result travels there, worded to read well after the host's
// "the sign-in failed: " prefix.
function said(text) {
  return { type: "failed", error: String(text).slice(0, 500) }
}

function short(err) {
  return err?.message ? String(err.message) : String(err)
}

function total(counts) {
  return Object.values(counts ?? {}).reduce((a, b) => a + (Number(b) || 0), 0)
}

export default async function LoginsSyncPlugin({ client, directory }, options) {
  const cfgDir = directory
  const opts = optionsWithoutStatus(options)

  // What the page asked for. The host reloads us with the new options, so
  // `action` is a fresh command and is cleared once it has run.
  const action = typeof opts.action === "string" ? opts.action : ""
  const mode = typeof opts.mode === "string" ? opts.mode : "add-only"

  // Read on every use, not once: "保存设置" writes plugin-auth.json while this
  // process is alive, and a cached cfg would keep saying "not configured".
  let saved = syncConfig(readAuth(cfgDir)[SYNC_ACCOUNT])
  function currentConfig() {
    saved = syncConfig(readAuth(cfgDir)[SYNC_ACCOUNT])
    return effectiveConfig(saved, opts)
  }

  function remember(next) {
    const status = {
      version: VERSION,
      at: new Date().toISOString(),
      action: next.action ?? "",
      ok: Boolean(next.ok),
      message: next.message ?? "",
      localTotal: next.localTotal ?? null,
      remoteTotal: next.remoteTotal ?? null,
      localCounts: next.localCounts ?? {},
      remoteCounts: next.remoteCounts ?? {},
      remoteUpdatedAt: next.remoteUpdatedAt ?? "",
      remoteMachine: next.remoteMachine ?? "",
      push: next.push ?? "",
      pull: next.pull ?? "",
      rows: Array.isArray(next.rows) ? next.rows.slice(0, 200) : [],
    }
    try {
      writeStatus(cfgDir, status)
    } catch {}
    try {
      // the page's only read channel: our own options block
      publishStatus(cfgDir, status)
    } catch (e) {
      appendLog(cfgDir, `publish failed: ${short(e)}`)
    }
    return status
  }

  // Run the command the page asked for. It never throws: a failure becomes a
  // status the page can show.
  if (action === "analyse" || action === "push" || action === "pull") {
    try {
      const now = currentConfig()
      if (!now.token || !now.repo || !now.secret) {
        remember({ action, ok: false, message: "先在插件行保存仓库、token 和同步口令" })
      } else if (action === "analyse") {
        const a = await analyse({ cfgDir, cfg: currentConfig(), mode })
        remember({
          action,
          ok: a.ok,
          message: a.ok
            ? `本机 ${a.localTotal} / 远端 ${a.remoteTotal} 个账号` +
              (a.remoteUpdatedAt ? ` · 远端更新于 ${a.remoteUpdatedAt}` : "")
            : a.error,
          localTotal: a.localTotal,
          remoteTotal: a.remoteTotal,
          localCounts: a.localCounts,
          remoteCounts: a.remoteCounts,
          remoteUpdatedAt: a.remoteUpdatedAt,
          remoteMachine: a.remoteMachine,
          push: a.push?.verdict,
          pull: a.pull?.verdict,
        })
      } else if (action === "push") {
        const r = await push({ cfgDir, cfg: currentConfig(), confirm: false })
        if (!r.ok || r.plan?.needConfirm) {
          remember({
            action,
            ok: r.ok,
            message: r.ok
              ? `${r.message}\n这次会覆盖已有 token，请在插件行用「推送（已确认）」继续`
              : r.message,
            rows: r.plan?.rows,
            push: r.verdict,
            localTotal: total(r.plan?.localCounts),
            localCounts: r.plan?.localCounts,
          })
        } else {
          const done = await push({ cfgDir, cfg: currentConfig(), confirm: true })
          remember({
            action,
            ok: done.ok,
            message: done.message,
            rows: done.plan?.rows,
            push: done.verdict,
            localTotal: total(done.plan?.localCounts),
            localCounts: done.plan?.localCounts,
          })
        }
      } else {
        const r = await pull({
          cfgDir,
          cfg: currentConfig(),
          client,
          onConflict: mode,
          dryRun: mode === "preview",
        })
        remember({
          action,
          ok: r.ok,
          message: r.message,
          rows: r.plan?.rows,
          pull: r.verdict,
        })
      }
    } catch (err) {
      remember({ action, ok: false, message: short(err) })
      appendLog(cfgDir, `${action} failed: ${short(err)}`)
    }
  }

  // ---- the sign-in methods --------------------------------------------------

  const saveMethod = {
    type: "api",
    label: "保存设置（填一个词开始）",
    placeholder: "随意填一个词即可，这个值不会被使用、也不会保存",
    prompts: [
      {
        type: "text",
        key: "repo",
        message: "GitHub 仓库 owner/repo（留空=保留）",
        validate: (v) => (!v || /^[^/\s]+\/[^/\s]+$/.test(v) ? undefined : "要写成 owner/repo"),
      },
      { type: "text", key: "branch", message: "分支（留空=main）" },
      { type: "text", key: "path", message: "目录（留空=novadesk/logins）" },
      { type: "password", key: "token", message: "GitHub token（留空=保留已保存的）" },
      {
        type: "password",
        key: "secret",
        message: `同步口令（至少 ${MIN_SECRET_LENGTH} 位，留空=保留）`,
        validate: (v) => (!v || v.length >= MIN_SECRET_LENGTH ? undefined : `至少 ${MIN_SECRET_LENGTH} 位`),
      },
    ],
    async authorize(inputs) {
      const i = inputs ?? {}
      const secret = i.secret || saved.secret
      const token = i.token || saved.token
      const repo = i.repo || saved.repo
      const branch = i.branch || saved.branch || "main"
      const path = i.path || saved.path || "novadesk/logins"

      if (!token) return said("缺少 GitHub token")
      if (!secret || secret.length < MIN_SECRET_LENGTH) return said(`同步口令至少 ${MIN_SECRET_LENGTH} 位`)
      if (!repo || !/^[^/\s]+\/[^/\s]+$/.test(repo)) return said("仓库要写成 owner/repo")

      // Success, not failure: novadesk saves {type:"api", key, metadata} itself,
      // at our provider id, through its own locked/durable writer. A failure
      // result is not stored at all, which is why the settings never persisted
      // when this returned said(...) after writing.
      remember({ action: "save", ok: true, message: `设置已保存：${repo} · ${branch} · ${path}` })
      return {
        type: "success",
        key: secret,
        metadata: { token, repo, branch, path, savedAt: new Date().toISOString() },
      }
    },
  }

  const analyseMethod = {
    type: "api",
    label: "分析远端（不改动任何东西）",
    placeholder: "随意填一个词即可",
    async authorize() {
      try {
        const a = await analyse({ cfgDir, cfg: currentConfig(), mode })
        remember({
          action: "analyse",
          ok: a.ok,
          message: a.ok ? `本机 ${a.localTotal} / 远端 ${a.remoteTotal} 个账号` : a.error,
          localTotal: a.localTotal,
          remoteTotal: a.remoteTotal,
          localCounts: a.localCounts,
          remoteCounts: a.remoteCounts,
          remoteUpdatedAt: a.remoteUpdatedAt,
          remoteMachine: a.remoteMachine,
          push: a.push?.verdict,
          pull: a.pull?.verdict,
        })
        if (!a.ok) return said(`分析失败：${a.error}`)
        return said(
          `本机 ${a.localTotal} 个账号 · 远端 ${a.remoteTotal} 个账号` +
            (a.remoteUpdatedAt ? `\n远端更新于 ${a.remoteUpdatedAt}（${a.remoteMachine || "未知机器"}）` : "") +
            `\n推送判断：${verdictText(a.push)}` +
            `\n拉取判断：${verdictText(a.pull)}`,
        )
      } catch (e) {
        return said(`分析失败：${short(e)}`)
      }
    },
  }

  const pushMethod = {
    type: "api",
    label: "推送到 GitHub（先分析，再决定）",
    placeholder: "随意填一个词即可",
    async authorize() {
      try {
        const r = await push({ cfgDir, cfg: currentConfig(), confirm: false })
        if (!r.ok) {
          remember({ action: "push", ok: false, message: r.message, rows: r.plan?.rows, push: r.verdict })
          return said(r.message)
        }
        if (r.plan?.needConfirm) {
          return said(`${r.message}\n\n这次推送会覆盖已有 token。确认请用「推送（已确认）」。`)
        }
        const done = await push({ cfgDir, cfg: currentConfig(), confirm: true })
        remember({ action: "push", ok: done.ok, message: done.message, rows: done.plan?.rows, push: done.verdict })
        return said(done.message)
      } catch (e) {
        return said(`推送失败：${short(e)}`)
      }
    },
  }

  const pushConfirmedMethod = {
    type: "api",
    label: "推送（已确认，覆盖 token）",
    placeholder: "随意填一个词即可",
    async authorize() {
      try {
        const done = await push({ cfgDir, cfg: currentConfig(), confirm: true })
        remember({ action: "push", ok: done.ok, message: done.message, rows: done.plan?.rows, push: done.verdict })
        return said(done.message)
      } catch (e) {
        return said(`推送失败：${short(e)}`)
      }
    },
  }

  const pullMethod = {
    type: "api",
    label: "拉取（先分析，再选合并方式）",
    placeholder: "随意填一个词即可",
    prompts: [
      {
        type: "select",
        key: "mode",
        message: "拉取方式",
        options: [
          { label: "仅新增（推荐）", value: "add-only" },
          { label: "新增 + 远端更新时更新", value: "newer-wins" },
          { label: "远端覆盖同账号", value: "remote-wins" },
          { label: "只预览", value: "preview" },
        ],
      },
    ],
    async authorize(inputs) {
      try {
        const m = inputs?.mode || "add-only"
        const r = await pull({ cfgDir, cfg: currentConfig(), client, onConflict: m, dryRun: m === "preview" })
        remember({ action: "pull", ok: r.ok, message: r.message, rows: r.plan?.rows, pull: r.verdict })
        return said(r.message)
      } catch (e) {
        return said(`拉取失败：${short(e)}`)
      }
    },
  }

  return {
    config: async (cfgIn) => {
      cfgIn.provider ??= {}
      cfgIn.provider[PROVIDER] = {
        name: "登录备份",
        ...(cfgIn.provider[PROVIDER] ?? {}),
        // no models: this plugin serves sign-ins, not chat
      }
    },

    auth: {
      provider: PROVIDER,
      icon: ICON,
      methods: [saveMethod, analyseMethod, pushMethod, pushConfirmedMethod, pullMethod],
      // The provider card carries a summary; the page carries the detail.
      async usage() {
        const s = readStatus(cfgDir)
        const now = syncConfig(readAuth(cfgDir)[SYNC_ACCOUNT])
        const local = localSnapshot(cfgDir).entries.length
        const fmt = (iso) => {
          if (!iso) return "—"
          const d = new Date(iso)
          return isNaN(d) ? "—" : d.toLocaleString("zh-CN", { hour12: false })
        }
        const windows = [
          {
            name: "账号",
            used: 0,
            display: `本机 ${local} · 远端 ${Number.isFinite(s.remoteTotal) ? s.remoteTotal : "—"}`,
            amount: local,
            limit: local,
            unit: "accounts",
          },
          { name: "上次分析", used: 0, display: fmt(s.at) },
          { name: "远端更新", used: 0, display: fmt(s.remoteUpdatedAt) },
        ]
        if (s.message) windows.push({ name: "结果", used: 0, display: String(s.message).slice(0, 180) })
        return {
          plan: now.repo || "未配置",
          user: now.branch || "",
          windows,
          error: now.token && now.repo && now.secret ? "" : "先在插件行保存仓库、token 和同步口令",
        }
      },
    },
  }
}

function verdictText(plan) {
  if (!plan) return "—"
  const map = {
    first: "首次推送",
    "up-to-date": "无变化",
    "fast-forward": "可以推送",
    "remote-ahead": "远端更新，请先拉取",
    diverged: "两边都有改动，请先拉取",
    "would-lose": "会丢账号，请先拉取",
    empty: "远端为空",
    "add-only": "只新增",
    "has-updates": "有可更新的 token",
    conflicts: "有冲突",
  }
  const k = plan.verdict ?? ""
  return map[k] ?? k
}

// Exported for tests and for anyone reading the entry point.
export const _internal = {
  effectiveConfig,
  verdictText,
  CONFIG_KEYS,
  MANIFEST_NAME,
  BUNDLE_NAME,
  VERSION,
}
