// 删一个 WorkBuddy 账号：从 novadesk 的登录态里拿掉，并把各处记着它的状态一起清掉，
// 免得页面/排程里留下幽灵记录。
//
// 工具侧 wbkit_pool action=delete 调这里；将来页面按钮也调同一个函数，别写第二份。
// 只删 WorkBuddy / CodeBuddy 的条目，别的 provider 一根手指都不碰。
import { readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { CONFIG_DIR, AUTH_FILE, STATE_FILE as POOL_STATE_FILE } from './pools.mjs'
import { readAuth, writeAuth } from './store.mjs'
import { workBuddyAccounts } from './providers.mjs'
import { readNovaDeskConfigDir } from './engine/store.mjs'

export const CHECKIN_FILE = join(CONFIG_DIR, 'wbkit-checkin.json')
export const DELETE_STATE = join(CONFIG_DIR, 'wbkit-delete.json')

function readJson(file, fallback) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return fallback
  }
}

function writeJson(file, value) {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.tmp`
  writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', 'utf8')
  renameSync(tmp, file)
}

function tasksStateDir() {
  return join(readNovaDeskConfigDir() || CONFIG_DIR, 'wbkit-tasks', 'state')
}

// 找目标：key 精确命中，或 uid 完整命中。
// 同一 uid 可能同时躺在 workbuddy 与 codebuddy 两套前缀下（novadesk 改过名），
// 按 uid 删时一并清掉，避免「删完又冒出来」。不做前缀模糊匹配。
function targetsOf(store, { key, uid }) {
  const all = workBuddyAccounts(store)
  if (key) return all.filter((a) => a.key === key)
  return all.filter((a) => String(a.auth?.uid ?? '') === uid)
}

// 清各状态文件里记着这些账号的条目。失败不挡主删除，只记一条原因。
function sweepState({ keys, uids, poolStateFile, checkinFile, tasksDir }) {
  const warnings = []
  const hit = (id) => keys.includes(String(id)) || uids.includes(String(id))
  const run = (file, fn) => {
    try {
      fn()
    } catch (e) {
      warnings.push(`${file}: ${String(e?.message ?? e).slice(0, 80)}`)
    }
  }

  // 1. 导入器写的账号元数据：workbuddy-pool/state.json
  run(poolStateFile, () => {
    const st = readJson(poolStateFile, null)
    if (!st?.accounts) return
    let changed = false
    for (const [k, meta] of Object.entries(st.accounts)) {
      if (hit(k) || (meta?.uid && hit(meta.uid))) {
        delete st.accounts[k]
        changed = true
      }
    }
    if (changed) writeJson(poolStateFile, st)
  })

  // 2. 签到/旅行快照：wbkit-checkin.json（键是 uid 或账号键）
  run(checkinFile, () => {
    const st = readJson(checkinFile, null)
    if (!st?.accounts) return
    let changed = false
    for (const [k, rec] of Object.entries(st.accounts)) {
      if (hit(k) || (rec?.key && hit(rec.key)) || (rec?.uid && hit(rec.uid))) {
        delete st.accounts[k]
        changed = true
      }
    }
    if (changed) writeJson(checkinFile, st)
  })

  // 3. 按钮动作结果：wbkit-tasks/state/actions.json（byUid 的键可能是 uid 或账号键）
  run(join(tasksDir, 'actions.json'), () => {
    const file = join(tasksDir, 'actions.json')
    const st = readJson(file, null)
    if (!st?.byUid) return
    let changed = false
    for (const id of Object.keys(st.byUid)) {
      if (hit(id)) {
        delete st.byUid[id]
        changed = true
      }
    }
    if (changed) writeJson(file, st)
  })

  // 4. 任务开关映射：tasks-accounts.json（key 或 uid -> false）
  run(join(tasksDir, 'tasks-accounts.json'), () => {
    const file = join(tasksDir, 'tasks-accounts.json')
    const st = readJson(file, null)
    if (!st || typeof st !== 'object' || Array.isArray(st)) return
    const bag = st.accounts && typeof st.accounts === 'object' && !Array.isArray(st.accounts) ? st.accounts : st
    let changed = false
    for (const id of Object.keys(bag)) {
      if (hit(id)) {
        delete bag[id]
        changed = true
      }
    }
    if (changed) writeJson(file, st)
  })

  // history.json 是历史记录，保留。
  return warnings
}

// removeAccount({ key | uid, ...paths }) -> { ok, removed, remaining, warnings } | { ok:false, error }
export function removeAccount({
  key = '',
  uid = '',
  authFile = AUTH_FILE,
  poolStateFile = POOL_STATE_FILE,
  checkinFile = CHECKIN_FILE,
  tasksDir = tasksStateDir(),
} = {}) {
  const cleanKey = String(key ?? '').trim()
  const cleanUid = String(uid ?? '').trim()
  if (!cleanKey && !cleanUid) return { ok: false, error: '需要 key 或 uid' }

  let data, store
  try {
    ;({ data, store } = readAuth(authFile))
  } catch (e) {
    return { ok: false, error: `读不到 ${authFile}：${String(e?.message ?? e).slice(0, 120)}` }
  }

  const targets = targetsOf(store, { key: cleanKey, uid: cleanUid })
  if (!targets.length) {
    const known = workBuddyAccounts(store).map((a) => a.key)
    return {
      ok: false,
      error: cleanKey
        ? `找不到账号键 ${cleanKey}${known.length ? `。现有：${known.join(', ')}` : ''}`
        : `找不到 uid ${cleanUid}${known.length ? `。现有键：${known.join(', ')}` : ''}`,
    }
  }

  const keys = targets.map((t) => t.key)
  const uids = [...new Set(targets.map((t) => String(t.auth?.uid ?? '')).filter(Boolean))]

  // writeAuth 会先复制一份 plugin-auth.json.pool.bak，误删随时能回滚。
  for (const k of keys) delete store[k]
  writeAuth(authFile, data)

  const warnings = sweepState({ keys, uids, poolStateFile, checkinFile, tasksDir })

  return {
    ok: true,
    removed: targets.map((t) => ({
      key: t.key,
      uid: String(t.auth?.uid ?? ''),
      label: String(t.auth?.accountId ?? '') || String(t.auth?.uid ?? '').slice(0, 8) || t.key,
    })),
    remaining: workBuddyAccounts(store).length,
    warnings,
  }
}

// 页面「删除」按钮：options.pendingDelete = { at, key }，插件加载时消费一次。
// 和单账号动作同一套时间戳去重；成功删除后退出进程，让宿主重启重新读账号表。
export function consumePendingDelete(
  options = {},
  {
    now = Date.now(),
    authFile = AUTH_FILE,
    poolStateFile = POOL_STATE_FILE,
    checkinFile = CHECKIN_FILE,
    tasksDir = tasksStateDir(),
    stateFile = DELETE_STATE,
    restart = true,
  } = {},
) {
  const pd = options?.pendingDelete
  const asked = Number(pd?.at) || 0
  if (!asked) return { skipped: 'no-request' }
  const state = readJson(stateFile, { lastAt: 0 })
  if (asked <= Number(state.lastAt || 0)) return { skipped: 'stale' }

  const key = String(pd?.key || '')
  const uid = String(pd?.uid || '')
  const r = removeAccount({ key, uid, authFile, poolStateFile, checkinFile, tasksDir })
  try {
    writeJson(stateFile, {
      ...state,
      lastAt: asked,
      last: { at: now, key, uid, ok: r.ok, error: r.error ?? '', removed: r.removed ?? [] },
    })
  } catch {
    /* 状态记不上不影响删除结果 */
  }
  if (r.ok && restart) setTimeout(() => process.exit(0), 800)
  return { pending: asked, ...r }
}
