import { accounts, groupAccounts, summarize } from './quotas.mjs'
import { novadeskAccountKey } from '../adapter/native.mjs'

const providerNames = new Map([
  ['codex','Codex'], ['chatgpt','ChatGPT'], ['claude','Claude'], ['agy-cli','Antigravity'],
  ['antigravity','Antigravity'], ['grok','Grok'], ['kimi','Kimi'], ['deepseek','DeepSeek'],
])
const spans = new Map([[5, 'five_hour'], [24, '1_day'], [168, 'seven_day'], [720, 'monthly']])
const currencies = new Map([['$', 'USD'], ['¥', 'CNY'], ['￥','CNY'], ['€','EUR'], ['£','GBP']])

export const defaults = { mode: 'both', mask: true, balances: true, syncSeconds: 15 }
export const validSyncSeconds = value => Number.isInteger(value) && value>=1 && value<=86400
const ids = list => Array.isArray(list) ? [...new Set(list.filter(id=>typeof id==='string' && /^[a-z0-9-]{1,32}$/.test(id)))].slice(0,2000) : []
export function preferences(value = {}) {
  const usage=true
  const androidUsage=usage && value.chartMode!=='native' && value.androidUsage===true
  return {
    mode: ['auto','both','accounts','pooled','active'].includes(value.mode) ? value.mode : defaults.mode,
    mask: value.mask !== false,
    android: value.android===true,
    androidUsage,
    // The existing 0.1.68 adapter checks this flag on disk and in the snapshot.
    // It follows usage sharing and is no longer a separate user preference.
    androidAll: androidUsage,
    usage,
    chartMode: ['smart','native','novadesk'].includes(value.chartMode) ? value.chartMode : 'smart',
    balances: value.balances !== false,
    threshold: Number.isInteger(value.threshold) ? Math.min(50,Math.max(1,value.threshold)) : 4,
    reset: ['aligned','latest','earliest','average'].includes(value.reset) ? value.reset : 'aligned',
    windowSecs: Number.isInteger(value.windowSecs) ? Math.min(86400,Math.max(0,value.windowSecs)) : 300,
    keptOnly: value.keptOnly !== false,
    syncSeconds: validSyncSeconds(value.syncSeconds) ? value.syncSeconds : defaults.syncSeconds,
    includeNew: value.includeNew !== false,
    exceptions: ids(value.exceptions),
  }
}

function limit(w, index, observedAt) {
  const base = spans.get(w.span) || 'usage'
  const pool = [w.pool, w.lane].filter(Boolean).join(' · ')
  const window = pool || base === 'usage' ? base + '_' + index : base
  const usedPercent = Math.round((100 - w.left) * 100) / 100
  return {
    window, label: pool ? base + ' · ' + pool : w.name,
    usedPercent, state: usedPercent >= 100 ? 'reached' : 'ok',
    resetsAt: w.held && !w.count ? null : w.reset || null, observedAt,
  }
}

function makeCard(members, pooled, prefs, now) {
  const item = members[0]
  const windows = pooled ? summarize(members,prefs) : item.windows
  const provider = providerNames.get(item.provider) || item.provider
  const observedAt = Math.max(...members.map(a => a.readAt)) || now
  const limits = windows.filter(w => w.left !== null).map((w,i) => limit(w,i,observedAt))
  const balances = prefs.balances ? windows.filter(w => w.kind === 'balance').map(w => ({
    amount: Number(w.amount.toFixed(6)), currency: currencies.get(w.unit) || w.unit || 'credits',
    label: !pooled && item.shared ? '共享余额' : '余额',
  })) : []
  if (!limits.length && !balances.length) return null
  let who = pooled ? members.length + ' 账号汇总' : [item.label, item.source].filter(Boolean).join(' · ')
  if (prefs.mask) who = who.replace(/([^\s@])[^\s@]*?([^\s@]?)@/g, '$1•••$2@')
  const plan = item.plan || (balances.length ? 'API' : '')
  return {
    id: pooled ? 'pool-' + item.group : 'acct-' + item.id,
    accountKey: pooled || item.balanceOnly ? null : novadeskAccountKey(item.user) || novadeskAccountKey(item.label),
    provider: item.provider, name: ('NovaDesk · ' + who + (who === provider ? '' : ' · ' + provider)).slice(0,180),
    tier: plan.slice(0,60), pooled, count: members.length,
    cached: members.some(a => a.cached), readAt: observedAt, limits, balances,
  }
}

function metrics(windows) {
  return windows.map(w=>({
    name:w.name,pool:w.pool,left:w.left,reset:w.reset,held:!!w.held,
    text:w.kind==='balance' ? [Number(w.amount.toFixed(4)),w.unit].join(' ') :
      w.kind==='unlimited' ? '不限量' : w.left===null ? '待更新' : '',
    waves:w.waves,
  }))
}

export function report(data, options = {}, now = Date.now()) {
  const prefs = preferences(options)
  const all = accounts(data, now)
  const exceptions = new Set(prefs.exceptions)
  const checked = a => a.balanceOnly ? prefs.balances : prefs.includeNew !== exceptions.has(a.id)
  const selected = all.filter(a=>checked(a) && (prefs.mode!=='active' || a.active))
  const sizes = new Map()
  for (const item of selected) sizes.set(item.provider, (sizes.get(item.provider) || 0)+1)
  const cards = []
  const groups = []
  const selectedIds = new Set(selected.map(a=>a.id))
  for (const members of groupAccounts(all)) {
    const first = members[0]
    const group = members.filter(a=>selectedIds.has(a.id))
    const pool = prefs.mode==='pooled' || (prefs.mode==='auto' && sizes.get(first.provider)>prefs.threshold)
    const exported = new Set()
    if (group.length && (pool || (prefs.mode==='both' && group.length>1))) {
      const card = makeCard(group, group.length>1,prefs,now)
      if (card) {
        cards.push(card)
        for (const item of group) if (makeCard([item],false,prefs,now)) exported.add(item.id)
      }
    }
    if (!pool) {
      for (const item of group) {
        const card = makeCard([item],false,prefs,now)
        if (card) { cards.push(card); exported.add(item.id) }
      }
    }
    groups.push({
      id:first.group, provider:providerNames.get(first.provider)||first.provider,
      plan:first.plan || '默认', balanceOnly:first.balanceOnly, pool,
      totals:metrics(summarize(group,prefs)),
      rows:members.map(a=>{
        const label=[a.label,a.source].filter(Boolean).join(' · ')
        return {id:a.id, label:prefs.mask ? label.replace(/([^\s@])[^\s@]*?([^\s@]?)@/g,'$1•••$2@') : label,
          checked:checked(a), active:a.active, visible:exported.has(a.id), cached:a.cached,
          failed:a.failed, readAt:a.readAt, windows:metrics(a.windows)}
      }),
    })
  }
  return { snapshot:{ version: 1, writtenAt: now, accounts: all.length, android:prefs.android, cards }, groups }
}

export function snapshot(data, options = {}, now = Date.now()) {
  return report(data,options,now).snapshot
}
