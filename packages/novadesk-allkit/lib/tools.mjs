// 三个给 agent 的工具。它们经 novadesk 的插件工具 MCP（/mcp/novadesk/tools）暴露，
// 名字会是 allkit_pool / allkit_growth / allkit_usage。
import { readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { readAuth } from './store.mjs'
import { workBuddyAccounts, isIntlAccount, activeIds } from './providers.mjs'
import { adoptOrphans } from './adopt.mjs'
import { AUTH_FILE, POOL_DIR, STATE_FILE, loadPools } from './pools.mjs'
import { importRecords, recordsFromFile } from './importer.mjs'
import { probe } from './wb.mjs'
import { createGrowth, growthAccountOf, supportsGrowth } from './growth.mjs'
import { importFromText, exportAccounts } from './transfer.mjs'
import { setProviderIds } from './region.mjs'
import { fetchUsage } from './usage.mjs'
import { makeModelsTool } from './models-tool.mjs'
import { loadAccounts as engineLoadAccounts, readNovaDeskConfigDir } from './engine/store.mjs'
import { runGrowthTasks as engineRunGrowthTasks } from './engine/tasks.mjs'
import { viewOf } from './view.mjs'
import { quotaFor } from './quota.mjs'
import { providerQuotas, providerAccounts } from './provider-quota.mjs'

const home = () => process.env.HOME ?? homedir()
const wbSwitchAccounts = () => join(home(), '.wb-switch', 'accounts.json')

function managed() {
  let store = {}
  try {
    store = readAuth(AUTH_FILE).store
  } catch {
    store = {}
  }
  return workBuddyAccounts(store).map(({ key, auth }) => ({ key, auth }))
}

function labelOf(key, auth) {
  return auth?.accountId || String(auth?.uid ?? '').slice(0, 8) || key
}

async function poolImport(args) {
  // 直接贴一整份导出（wb-switch 的 JSON）也行
  const pasted = String(args.text || '').trim()
  if (pasted) {
    const r = await importFromText(pasted, { authFile: AUTH_FILE, stateFile: STATE_FILE, probeLive: args.probe === true, name: 'tool-paste.json' })
    if (!r.ok) return `导入失败：${r.error}`
    return `导入 ${r.imported} 个账号（清理 ${r.dropped} 个）\n${r.accounts.map((a) => `${a.label} → ${a.key}（${a.region}）`).join('\n')}`
  }
  const source = String(args.path || '').trim()
  let records = []
  let name = ''
  if (source) {
    const got = recordsFromFile(source, source)
    records = got.records
    name = source
    if (got.error) return `导入失败：${got.error}（${source}）`
  } else {
    const pools = loadPools(POOL_DIR)
    records = pools.records ?? []
    name = 'poolDir'
    if (!records.length) {
      const fallback = wbSwitchAccounts()
      const got = recordsFromFile(fallback, 'wb-switch')
      if (!got.records.length) {
        return `没有可导入的账号。把导出文件放进 ${POOL_DIR}，或用 path 指向导出 JSON（例如 ${wbSwitchAccounts()}）。`
      }
      records = got.records
      name = fallback
    }
  }
  try {
    setProviderIds(activeIds(readAuth(AUTH_FILE).store))
  } catch {
    /* 默认 id */
  }
  const report = await importRecords({
    records,
    fileName: name,
    authFile: AUTH_FILE,
    stateFile: STATE_FILE,
    probeLive: args.probe !== false,
    prune: args.prune === true,
  })
  const lines = report.planned.map((p) => `${p.label} → ${p.key}（${p.region} · ${p.provider}${p.live?.ok ? ' · 实测通过' : ''}）`)
  const dropped = report.dropped.length ? `\n清理了 ${report.dropped.length} 个已消失的账号：${report.dropped.join(', ')}` : ''
  return `从 ${name} 导入 ${report.planned.length} 个账号\n${lines.join('\n')}${dropped}`
}

async function poolCheck(args) {
  const list = managed().filter(({ auth }) => !args.uid || String(auth?.uid ?? '').startsWith(args.uid))
  if (!list.length) return '没有已登录的 WorkBuddy 账号。'
  const lines = []
  for (const { key, auth } of list) {
    const provider = isIntlAccount(key, auth) ? 'workbuddy-ai' : 'workbuddy'
    const r = await probe(provider, auth)
    lines.push(`${labelOf(key, auth)}：${r.ok ? `可用（${r.nickname || r.uid}）` : `失效（${r.reason}）`}`)
  }
  return lines.join('\n')
}

// adopt：把孤儿键搬到社区插件声明的 provider id 上（详见 lib/adopt.mjs）。
// 有 client 时走宿主的 auth.set，novadesk 不用重启就能看到账号。
async function adoptAction(client) {
  const r = await adoptOrphans({ client })
  if (r.skipped === 'no-plugin') {
    return '没装 @novadesk-community/opencode-workbuddy-auth：先 `novadesk plugin add workbuddy`，装完再 adopt。'
  }
  if (!r.moved) return `账号键已经是 ${r.served.cn} / ${r.served.intl} 的形状，社区插件能认到，不用改。`
  const lines = r.moves.map((m) => `${m.from} → ${m.to}`)
  return `已把 ${r.moved} 个账号搬到 ${r.served.cn} / ${r.served.intl}（${r.by === 'host' ? '经宿主，即时生效' : '直接改文件，重启 novadesk 生效'}）：\n${lines.join('\n')}`
}

function poolList() {
  const state = (() => {
    try {
      return JSON.parse(readFileSync(STATE_FILE, 'utf8'))
    } catch {
      return { accounts: {} }
    }
  })()
  const rows = managed()
  if (!rows.length) return '账号池是空的。'
  return rows
    .map(({ key, auth }) => {
      const meta = state.accounts?.[key] ?? {}
      const expires = Number(auth?.expires) > 0 ? new Date(Number(auth.expires)).toLocaleString('zh-CN') : '—'
      return `${labelOf(key, auth)}  ${key}  ${meta.region ?? '?'}  到期 ${expires}`
    })
    .join('\n')
}

function tasksStateDir() {
  const cfg = readNovaDeskConfigDir() || join(home(), '.config', 'novadesk')
  return join(cfg, 'allkit-tasks', 'state')
}
// 把一次进程内成长任务的结果追加到历史（无服务版由插件自己记，面板刷新时读它）。
function appendHistory(acct, r) {
  try {
    const dir = tasksStateDir()
    mkdirSync(dir, { recursive: true })
    const file = join(dir, 'history.json')
    let rows = []
    try { rows = JSON.parse(readFileSync(file, 'utf8')) } catch {}
    if (!Array.isArray(rows)) rows = []
    rows.push({
      at: new Date().toISOString(),
      uid: acct.uid,
      nickname: acct.nickname || acct.uid,
      leg: 'growth',
      state: r.ok ? 'ok' : 'fail',
      detail: (r.logs && r.logs.length ? r.logs[r.logs.length - 1] : r.msg) || '',
      credit: Number(r.credit ?? r.earnedCredit ?? 0) || 0,
      energy: Number(r.energy ?? 0) || 0,
      trigger: 'manual',
    })
    const tmp = file + '.tmp'
    writeFileSync(tmp, JSON.stringify(rows.slice(-500), null, 2) + '\n')
    renameSync(tmp, file)
  } catch {}
}

const growthSingleton = createGrowth({ id: 'workbuddy', name: 'WorkBuddy' })
const growthInternal = growthSingleton._internal

async function runGrowth(args) {
  const action = String(args.action || 'status')
  const accounts = managed()
    .filter(({ key, auth }) => !isIntlAccount(key, auth))
    .map(({ key, auth }) => ({ key, auth }))
    .filter(({ auth }) => supportsGrowth({ id: 'workbuddy' }, auth))
    .map(({ key, auth }) => ({ key, acct: growthAccountOf({ id: 'workbuddy' }, auth) }))
    .filter(({ acct }) => !args.uid || acct.uid.startsWith(String(args.uid)))
  if (!accounts.length) return '没有可用的 WorkBuddy 国内个人账号（需已登录、无 enterpriseId）。'

  const blocks = []
  for (const { key, acct } of accounts) {
    const head = `账号 ${labelOf(key, acct)}`
    try {
      if (action === 'status') {
        blocks.push(`${head}\n${JSON.stringify(await growthInternal.growthStatus(acct), null, 1)}`)
      } else if (action === 'task') {
        // 0.4.0：task 走 jichie 引擎的完整流水线（接取→点亮→轮询→达标领奖）。
        const cfg = readNovaDeskConfigDir() || join(home(), '.config', 'novadesk')
        const eng = engineLoadAccounts(cfg).find((x) => x.uid === acct.uid)
        if (!eng) {
          blocks.push(`${head}\n引擎里找不到该账号（可能是国际版/企业号，或登录态缺 access）`)
        } else {
          const r = await engineRunGrowthTasks(eng, { codes: args.code ? [args.code] : undefined })
          appendHistory(eng, r)
          const tail = `${r.ok ? '完成' : '未完成'}，本次 +${r.credit ?? r.earnedCredit ?? 0} 积分`
          blocks.push(`${head}\n${(r.logs ?? []).join('\n')}\n${tail}`)
        }
      } else if (action === 'school') {
        const reports = await growthInternal.runSchoolAll(acct, args.only || '', args.lottery === true)
        blocks.push(`${head}\n${reports.map((r) => `${r.code}: ${r.outcome} ${r.message}`).join('\n')}`)
      } else if (action === 'travel') {
        const r = await growthInternal.runTravelOnce(acct)
        blocks.push(`${head} 猫猫旅行：${r.outcome} ${r.message}`)
      } else if (action === 'streak') {
        const s = await growthInternal.runStreakOnce(acct)
        blocks.push(`${head}\n${s.lines.join('\n') || '（无可做事项）'}`)
      } else if (action === 'daily') {
        const d = await growthInternal.reportDailyActivity(acct)
        blocks.push(`${head} 每日活跃：${d.sent ? '已上报' : '今日已报过'}${d.streakDays ? `（连登 ${d.streakDays} 天）` : ''}`)
      } else {
        return `未知 action：${action}（status/task/school/travel/streak/daily）`
      }
    } catch (e) {
      blocks.push(`${head} 执行失败：${e?.message ?? e}`)
    }
  }
  return blocks.join('\n\n')
}

async function runUsage(args) {
  const days = Math.min(31, Math.max(1, Number(args.period === '1d' ? 1 : args.period === '7d' ? 7 : 30) || 30))
  const detail = Math.min(1000, Math.max(0, Number(args.detail) || 0))
  const rows = managed().filter(({ auth }) => auth?.access && (!args.uid || String(auth.uid).startsWith(String(args.uid))))
  if (!rows.length) return '没有已登录的 WorkBuddy 账号。'
  const blocks = []
  for (const { key, auth } of rows) {
    const provider = isIntlAccount(key, auth) ? 'workbuddy-ai' : 'workbuddy'
    const u = await fetchUsage(provider, auth, { days, detail })
    if (u.error) {
      blocks.push(`账号 ${labelOf(key, auth)}：${u.error}`)
      continue
    }
    const top = u.byModel.slice(0, 5).map((m) => `  ${m.model}  ${m.credit} 积分 / ${m.count} 次`).join('\n')
    blocks.push(
      `账号 ${labelOf(key, auth)} · ${u.rangeStart} → ${u.rangeEnd}\n` +
        `总计 ${u.credit} 积分 / ${u.count} 次请求\n模型 Top5:\n${top || '  （无）'}` +
        (u.requests.length ? `\n最近请求:\n${u.requests.slice(0, 10).map((r) => `  ${r.requestTime} ${r.model} ${r.credit}`).join('\n')}` : ''),
    )
  }
  return blocks.join('\n\n')
}

// ---- 跨 provider 的账号与额度工具（CARD-11）------------------------------------
//
// 为什么补这两个：原来那四个工具只认 WorkBuddy，agent 想问「Trae / Qoder /
// MiniMax 有哪些账号、还剩多少额度」没有任何入口。这里把这两个问题补上：
//   accounts → 各 provider 的账号清单（账号名、区域、套餐、登录态到期、今日签到）
//   quota    → 各 provider 的额度明细（总额、已用、剩余、最早到期）
//
// 两个都是只读工具，都不返回令牌：清单里只有展示用的元数据，额度数字来自
// 上游额度接口，不含 access / refresh token。保活之类的写操作不放在 tool 里，
// 它有独立的页面入口和开关。
//
// 复用既有能力，不复制解析逻辑：账号清单走 lib/view.mjs 的 viewOf（和页面同一份
// 口径，agent 看到的数和页面上的一致），额度走 lib/quota.mjs 的 quotaFor
// （WorkBuddy）与 lib/provider-quota.mjs 的 providerQuotas（其余三家）。
//
// 作者：sunnychen
const CROSS_PROVIDERS = ['trae-cn', 'qoder-cn', 'minimax-code']

// 北京时区的「今天」：签到与消耗的口径都按北京时间算。
function todayKey() {
  return new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10)
}

function fmtDate(ms) {
  const n = Number(ms)
  if (!Number.isFinite(n) || n <= 0) return '—'
  return new Date(n).toLocaleString('zh-CN')
}

// provider 过滤：'all' 全要；'workbuddy' 连国际版一起（它和国内版是同一套账号池）。
function providerWanted(want, provider) {
  const w = String(want || 'all').trim()
  if (!w || w === 'all') return true
  if (w === 'workbuddy') return /^(workbuddy|codebuddy)/.test(String(provider))
  return String(provider) === w
}

// 一行账号摘要。字段全部是展示用的元数据，没有令牌。
function accountLine(row) {
  const bits = []
  bits.push(row.provider)
  bits.push(row.label || row.key)
  if (row.region) bits.push(row.region)
  if (row.plan) bits.push(row.plan)
  if (Number(row.limit) > 0 || Number(row.remaining) > 0) {
    bits.push(`余额 ${row.remaining} / ${row.limit}${Number(row.used) > 0 ? `（已用 ${row.used}）` : ''}`)
  }
  if (row.expiresAt) bits.push(`登录 ${fmtDate(row.expiresAt)} 到期`)
  if (row.autoRenew) bits.push('访问令牌自动续期')
  if (row.health && row.health !== 'unchecked') bits.push(`状态 ${row.health}`)
  if (row.error) bits.push(`异常 ${row.error}`)
  if (row.quotaError) bits.push(`额度读取失败 ${row.quotaError}`)
  if (row.checkin) {
    bits.push(row.checkin.isToday ? `今天已签（${row.checkin.outcome}${row.checkin.credit ? `，+${row.checkin.credit}` : ''}）` : `上次签到 ${row.checkin.day || fmtDate(row.checkin.at)}`)
  }
  return bits.join(' · ')
}

async function runAccounts(args) {
  const want = String(args.provider || 'all')
  // fetchTasks 关掉：清单不需要成长任务树，那是页面才要的，会多打一轮上游。
  const view = await viewOf({ fetchQuota: args.live !== false, options: { fetchTasks: false } })
  const today = todayKey()
  const rows = []
  // WorkBuddy / 国际版在顶层 accounts 里。
  for (const a of view.accounts ?? []) {
    if (!providerWanted(want, a.provider)) continue
    const ck = a.checkin
      ? {
          day: ck.date || (ck.at ? new Date(Number(ck.at) + 8 * 3600e3).toISOString().slice(0, 10) : ''),
          outcome: String(ck.outcome || ''),
          credit: Number(ck.credit) || 0,
          isToday: (ck.date || (ck.at ? new Date(Number(ck.at) + 8 * 3600e3).toISOString().slice(0, 10) : '')) === today,
        }
      : null
    rows.push({
      provider: a.provider,
      key: a.key,
      label: a.label,
      region: a.region,
      plan: '',
      limit: Number(a.size) || 0,
      used: Number(a.used) || 0,
      remaining: Number(a.balance) || 0,
      expiresAt: Number(a.expiresAt) || 0,
      health: a.health,
      error: a.error,
      checkin: ck,
    })
  }
  // Trae CN / Qoder CN / MiniMax Code 在各自的 provider 段里。
  for (const id of CROSS_PROVIDERS) {
    const p = view.providers?.[id]
    if (!p) continue
    for (const a of p.accounts ?? []) {
      if (!providerWanted(want, id)) continue
      rows.push({
        provider: id,
        key: a.key,
        label: a.accountId || a.uid || a.key,
        region: a.region || 'cn',
        plan: a.plan || '',
        limit: Number(a.limit) || 0,
        used: Number(a.used) || 0,
        remaining: Number(a.remaining) || 0,
        expiresAt: Number(a.expires) || 0,
        autoRenew: a.autoRenew === true,
        quotaError: a.quotaError || '',
        checkin: a.checkin ? { day: a.checkin.day, outcome: a.checkin.outcome, credit: a.checkin.credit, isToday: a.checkin.isToday === true } : null,
      })
    }
  }
  if (!rows.length) {
    const scope = want === 'all' ? '任何 provider' : want
    return `没有${scope}的账号。先在 novadesk 的供应商页登录，或用 allkit_pool 导入。`
  }
  const lines = rows.map(accountLine)
  const signed = rows.filter((r) => r.checkin?.isToday).length
  return `共 ${rows.length} 个账号（今天已签 ${signed}）\n${lines.join('\n')}`
}

async function runQuota(args) {
  const want = String(args.provider || 'all')
  const force = args.force === true
  const blocks = []
  if (providerWanted(want, 'workbuddy')) {
    const rows = managed().filter(({ auth }) => auth?.access)
    for (const { key, auth } of rows) {
      const provider = isIntlAccount(key, auth) ? 'workbuddy-ai' : 'workbuddy'
      try {
        const u = await quotaFor(provider, async () => auth)
        if (u.error) {
          blocks.push(`${labelOf(key, auth)}（${provider}）：${u.error}`)
          continue
        }
        const pkgs = (u.detail ?? []).map((p) => `${p.name} 剩 ${p.balance} / ${p.size}`).join('；')
        blocks.push(`${labelOf(key, auth)}（${provider}）余额 ${u.balance} / ${u.size}，已用 ${u.used}\n  ${pkgs || '（无明细）'}`)
      } catch (e) {
        blocks.push(`${labelOf(key, auth)}（${provider}）：${String(e?.message ?? e).slice(0, 120)}`)
      }
    }
  }
  for (const id of CROSS_PROVIDERS) {
    if (!providerWanted(want, id)) continue
    const accounts = providerAccounts(id)
    if (!accounts.length) continue
    const map = await providerQuotas(id, { force })
    for (const { key, auth } of accounts) {
      const q = map.get(key)
      const label = String(auth?.accountId ?? auth?.uid ?? key)
      if (!q) {
        blocks.push(`${label}（${id}）：没读到额度`)
        continue
      }
      if (q.error) {
        blocks.push(`${label}（${id}）：${q.error}`)
        continue
      }
      const soon = q.runsOutAt ? `，最早到期 ${fmtDate(q.runsOutAt)}` : ''
      blocks.push(`${label}（${id}）余额 ${q.remaining} / ${q.limit}，已用 ${q.used}（${q.usedPct}%）${soon}`)
    }
  }
  if (!blocks.length) return '没有可查的账号（需要已登录的 provider 账号）。'
  return blocks.join('\n')
}

export function makeTools(client = null) {
  return {
    ...makeModelsTool(),
    pool: {
      description:
        'WorkBuddy 账号池：从导出 JSON（默认扫 novadesk 的池目录，退回到 wb-switch 的 accounts.json）导入账号到 novadesk、列出现有账号、或逐个探活。导入会写同名的多账号键，账号名优先用昵称。',
      args: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['import', 'export', 'adopt', 'list', 'check'], description: 'import=导入；export=导出成 wb-switch 格式；adopt=把账号键改成已装插件声明的 provider id；list=列表；check=探活' },
          path: { type: 'string', description: 'import 读这个 JSON；export 写到这个路径（都可选）' },
          text: { type: 'string', description: 'import 时直接给整份导出 JSON 的内容（与 path 二选一）' },
          uid: { type: 'string', description: '只处理 uid 前缀匹配的账号（check 可选）' },
          probe: { type: 'boolean', description: '导入时是否实测每个账号（默认 true）' },
          prune: { type: 'boolean', description: '整包替换：清理这份清单里没有的、之前导入的账号（默认 false，增量导入不删别的账号）' },
        },
        required: ['action'],
      },
      async execute(args = {}) {
        const action = String(args.action || 'list')
        if (action === 'import') return { output: await poolImport(args) }
        if (action === 'export') {
          const r = exportAccounts({ authFile: AUTH_FILE, stateFile: STATE_FILE, outFile: args.path || undefined })
          if (!r.ok) return { output: `导出失败：${r.error}` }
          return { output: `已导出 ${r.count} 个账号 → ${r.file}\n（wb-switch 格式，含令牌，别上传网盘）` }
        }
        if (action === 'adopt') return { output: await adoptAction(client) }
        if (action === 'check') return { output: await poolCheck(args) }
        return { output: poolList() }
      },
    },

    growth: {
      description:
        'WorkBuddy 国内版成长中心：盘点任务树、点亮并领取任务、猫猫旅行、连登补签/兑换/抽奖、每日活跃上报、开学季。仅对国内个人账号生效。',
      args: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['status', 'task', 'school', 'travel', 'streak', 'daily'], description: '要做的动作' },
          code: { type: 'string', description: 'task 指定单个任务 code（可选）' },
          only: { type: 'string', description: 'school 指定任务 code（可选）' },
          lottery: { type: 'boolean', description: 'school 是否顺带抽奖（可选）' },
          uid: { type: 'string', description: '只对 uid 前缀匹配的账号执行（可选）' },
        },
        required: ['action'],
      },
      async execute(args = {}) {
        return { output: await runGrowth(args) }
      },
    },

    usage: {
      description:
        'WorkBuddy 官方请求用量：按天/模型汇总积分消耗与请求次数，可选返回最近的请求明细（不含提示词内容）。',
      args: {
        type: 'object',
        properties: {
          period: { type: 'string', enum: ['1d', '7d', '30d'], description: '统计窗口，默认 30d（官方上限 31 天）' },
          uid: { type: 'string', description: '只统计 uid 前缀匹配的账号（可选）' },
          detail: { type: 'number', description: '返回多少条最近请求明细（0–1000，默认 0）' },
        },
      },
      async execute(args = {}) {
        return { output: await runUsage(args) }
      },
    },

    accounts: {
      description:
        '各 provider 的账号清单（只读）：WorkBuddy / MiniMax Code / Trae CN / Qoder CN 的账号名、区域、套餐、余额、登录态到期与今日签到状态。不含令牌。',
      args: {
        type: 'object',
        properties: {
          provider: {
            type: 'string',
            enum: ['all', 'workbuddy', 'minimax-code', 'trae-cn', 'qoder-cn'],
            description: '只看某一个 provider，默认 all',
          },
          live: { type: 'boolean', description: '是否顺带实时问上游取额度（默认 true；false 只读本地落盘值，更快）' },
        },
      },
      async execute(args = {}) {
        return { output: await runAccounts(args) }
      },
    },

    quota: {
      description:
        '各 provider 的额度明细（只读）：总额、已用、剩余、最早到期的额度包，以及读不到时的具体原因。WorkBuddy / MiniMax Code / Trae CN / Qoder CN 都支持。不含令牌。',
      args: {
        type: 'object',
        properties: {
          provider: {
            type: 'string',
            enum: ['all', 'workbuddy', 'minimax-code', 'trae-cn', 'qoder-cn'],
            description: '只看某一个 provider，默认 all',
          },
          force: { type: 'boolean', description: '忽略 60 秒缓存，强制重新问上游（默认 false）' },
        },
      },
      async execute(args = {}) {
        return { output: await runQuota(args) }
      },
    },
  }
}

// 没有 client 的场合（测试、CLI）用这一份
export const TOOLS = makeTools()
