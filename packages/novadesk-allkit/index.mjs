// allkit — WorkBuddy 一体化补位插件（无本地服务版）。
//
// 0.5.0 起去掉常驻本地服务/任务看板：所有能力都在插件进程内完成，面板数据靠
// 加载时写的一份快照（page/data.js），面板「刷新」按钮重生成快照。
//
// 供应商与登录不在这里，交给社区插件 @novadesk-community/opencode-workbuddy-auth
// （workbuddy / workbuddy-ai 两个 provider）。
//
// 入口导出的每个函数都会被 novadesk 当作一个插件调用，所以这里只导出一个插件函数，
// 其余一律挂在 _internal 上。
import { makeTools } from './lib/tools.mjs'
import { adoptOrphans } from './lib/adopt.mjs'
import { writeView } from './lib/view.mjs'
import { maybeCheckin, consumePending } from './lib/schedule.mjs'
import { maybeTravel, consumePendingTravel } from './lib/pet.mjs'
import { consumePendingImport, consumePendingExport } from './lib/transfer.mjs'
import { consumePendingAction, runAutoTasks } from './lib/actions.mjs'
import { consumePendingImport as consumeMinimaxImport, consumePendingExport as consumeMinimaxExport } from './lib/minimax-transfer.mjs'
import { consumePendingProviderCheckin } from './lib/provider-checkin.mjs'
import { consumePendingMinimaxCheckin } from './lib/minimax-checkin.mjs'
import { consumePendingProviderImport, consumePendingProviderExport } from './lib/provider-transfer.mjs'
import { keepaliveTick } from './lib/provider-keepalive.mjs'

const log = (...a) => console.log('[allkit]', ...a)

// ---- 页面快照 -------------------------------------------------------------

async function refreshPage(options) {
  try {
    const written = await writeView(options ?? {})
    log('page snapshot:', written)
  } catch (e) {
    log('page snapshot failed:', e?.message ?? e)
  }
}

// ---- 签到 / 旅行：页面开关写进 options，到点跑一次 ----------------------

async function checkinTick(options, why) {
  try {
    const pending = await consumePending(options)
    if (pending.pending) {
      log(`checkin(manual): ${(pending.results ?? []).map((x) => `${x.accountId}=${x.outcome}`).join(' ')}`)
      return pending
    }
    const r = await maybeCheckin(options)
    if (r.ran) log(`checkin(${why}): ${r.results.map((x) => `${x.accountId}=${x.outcome}`).join(' ')}`)
    return r
  } catch (e) {
    log('checkin failed:', e?.message ?? e)
    return { skipped: 'error' }
  }
}

async function travelTick(options, why) {
  try {
    const pending = await consumePendingTravel(options)
    if (pending.pending) {
      log(`travel(manual): ${(pending.results ?? []).map((x) => `${x.accountId}=${x.outcome}`).join(' ')}`)
      return pending
    }
    const r = await maybeTravel(options)
    if (r.ran) log(`travel(${why}): ${r.results.map((x) => `${x.accountId}=${x.outcome}`).join(' ')}`)
    return r
  } catch (e) {
    log('travel failed:', e?.message ?? e)
    return { skipped: 'error' }
  }
}

const TICK_GAP_MS = 5 * 60_000
let lastTickAt = 0
let ticking = false

// 保活一步：读账号 → 到点/手动 → 发 1-token 请求续期。失败只记日志不抛。
async function keepaliveStep(options) {
  try {
    const r = await keepaliveTick({ options })
    if (r?.skipped) return r
    if (r?.attempted?.length) {
      log(`keepalive: ${r.attempted.map((x) => `${x.provider}/${x.outcome}`).join(' ')}${r.renewed ? ` renewed=${r.renewed}` : ''}`)
    }
    return r
  } catch (e) {
    log('keepalive failed:', e?.message ?? e)
    return { skipped: 'error' }
  }
}

function tickLater(options, why) {
  if (ticking) return
  const now = Date.now()
  if (now - lastTickAt < TICK_GAP_MS) return
  lastTickAt = now
  ticking = true
  Promise.resolve()
    .then(() => checkinTick(options, why))
    .then(() => travelTick(options, why))
    .then(() => keepaliveStep(options))
    .catch(() => {})
    .finally(() => {
      ticking = false
    })
}

// ---- 账号键搬家 / 导入导出 ------------------------------------------------

async function adoptTick(input) {
  try {
    const r = await adoptOrphans({ client: input?.client })
    if (r.moved) log(`adopt(${r.by}): ${r.moved} 个账号 → ${r.served.cn}/${r.served.intl}`)
    return r
  } catch (e) {
    log('adopt failed:', e?.message ?? e)
    return { skipped: 'error' }
  }
}

async function transferTick(options) {
  try {
    const imported = await consumePendingImport(options)
    if (imported.pending) log(`import: ${imported.ok ? `${imported.imported} 个账号` : imported.error}`)
    const exported = consumePendingExport(options)
    if (exported.pending) log(`export: ${exported.ok ? `${exported.count} 个账号 → ${exported.file}` : exported.error}`)
    return { imported, exported }
  } catch (e) {
    log('transfer failed:', e?.message ?? e)
    return { skipped: 'error' }
  }
}

export const WorkBuddyKit = async (input, options) => {
  const opts = options ?? {}
  // adopt / transfer 只读本地文件，很快；签到/旅行/快照是慢活（快照会查余额、可选拉任务），
  // 丢后台跑，避免账号多时超过 novadesk 给插件的 20 秒加载上限。
  await adoptTick(input)
  await transferTick(opts)
  const backgroundInit = async () => {
    try {
      const act = await consumePendingAction(opts)
      if (act?.pending) log(`action(${act.action}): ${act.result?.message ?? act.result?.ok}`)
    } catch (e) { log('action failed:', e?.message ?? e) }
    try {
      const auto = await runAutoTasks(opts)
      if (auto?.ran) log(`autoTasks: ${auto.results.map((r) => `${r.nickname}=${r.ok ? '+' + r.credit : 'fail'}`).join(' ')}`)
    } catch (e) { log('autoTasks failed:', e?.message ?? e) }
    try {
      const pc = await consumePendingProviderCheckin(opts)
      if (pc?.pending) log(`providerCheckin(${pc.provider}): ${(pc.results ?? []).map((x) => `${x.accountId}=${x.outcome}`).join(' ')}`)
    } catch (e) { log('providerCheckin failed:', e?.message ?? e) }
    // MiniMax 用的是另一个 pending 键（pendingMinimaxCheckin），必须分开消费：
    // 两个消费方读同一个时间戳会互相触发，点 MiniMax 签到会顺带把 Trae/Qoder 也签一遍。
    try {
      const mc = await consumePendingMinimaxCheckin(opts)
      if (mc?.pending) log(`minimaxCheckin: ${(mc.results ?? []).map((x) => `${x.accountId}=${x.outcome}`).join(' ')}`)
    } catch (e) { log('minimaxCheckin failed:', e?.message ?? e) }
    await checkinTick(opts, 'load')
    await travelTick(opts, 'load')
    try {
      const mi = await consumeMinimaxImport(opts)
      if (mi?.pending) log('minimax import:', mi.ok ? `${mi.dryRun ? 'dry-run ' : ''}${mi.toWrite ?? mi.written ?? 0} 个` : mi.error)
    } catch (e) { log('minimax import failed:', e?.message ?? e) }
    try {
      const me = consumeMinimaxExport(opts)
      if (me?.pending) log('minimax export:', me.ok ? `${me.count} 个 → ${me.file}` : me.error)
    } catch (e) { log('minimax export failed:', e?.message ?? e) }
    // Trae / Qoder 的导入导出：日志只报数量与路径，绝不打令牌。
    try {
      const pi = await consumePendingProviderImport(opts)
      if (pi?.pending) log(`provider import(${pi.provider}):`, pi.ok ? `${pi.dryRun ? 'dry-run ' : ''}${pi.toWrite ?? pi.written ?? 0} 个` : pi.error)
    } catch (e) { log('provider import failed:', e?.message ?? e) }
    try {
      const pe = consumePendingProviderExport(opts)
      if (pe?.pending) log(`provider export(${pe.provider}):`, pe.ok ? `${pe.count} 个 → ${pe.file}` : pe.error)
    } catch (e) { log('provider export failed:', e?.message ?? e) }
    // 保活：加载时先看一眼（含用户从页面点的「立即保活」），之后在 chat 请求时顺带按 5 分钟节流。
    await keepaliveStep(opts)
    await refreshPage(opts)
  }
  if (process.env.ALLKIT_LOAD_SYNC === '1') await backgroundInit()
  else Promise.resolve().then(backgroundInit).catch((e) => log('background init failed:', e?.message ?? e))

  return {
    tool: makeTools(input?.client),
    // 任何 provider 的请求都顺带看一眼（内部 5 分钟一次 + 各自节流）。
    // 早期版本只认 workbuddy，那是「签到与旅行只服务 WorkBuddy」的年代留下的：
    // 当时 Trae / Qoder / MiniMax 还没有各自的 tick。现在四家都有 tick 了，
    // 再按 providerID 限定，等于只用新 provider 的人永远等不到自动签到与保活。
    'chat.headers': async () => {
      tickLater(opts, 'chat')
      return {}
    },
  }
}

// 给测试和 CLI 用；不是插件函数，novadesk 不会调用它。
// tickState 暴露节流状态，测试要断言「非 WorkBuddy 的请求也会触发 tick」。
export const _internal = { refreshPage, checkinTick, travelTick, transferTick, adoptTick, keepaliveStep, consumePendingAction, runAutoTasks, tickState: () => ({ lastTickAt, ticking }) }
