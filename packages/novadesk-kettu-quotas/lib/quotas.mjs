function clean(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
}

function number(value) {
  if (typeof value === 'string' && value.trim()) value = Number(value)
  return Number.isFinite(value) ? value : null
}

function timestamp(value) {
  // NovaDesk emits RFC3339 with up to nine fractional digits.
  const ms = Date.parse(clean(value).replace(/(\.\d{3})\d+/, '$1'))
  return Number.isFinite(ms) ? ms : 0
}

function percent(value) {
  return Math.max(0, Math.min(100, value))
}

// Keep raw account labels out of React card keys.
function key(parts) {
  const value = JSON.stringify(parts)
  let hash = 2166136261
  for (let i = 0; i < value.length; i++) {
    hash = Math.imul(hash ^ value.charCodeAt(i), 16777619)
  }
  return (hash >>> 0).toString(36)
}

function period(name) {
  if (/^(5\s*(h|hours?|hrs?)|session|five.hour)$/i.test(name)) return 5
  if (/^(24\s*h|1\s*day|daily|day)$/i.test(name)) return 24
  if (/^(7\s*(d|days?)|weekly|week)$/i.test(name)) return 168
  if (/^(30\s*(d|days?)|monthly|month)$/i.test(name)) return 720
  return 0
}

function money(value, unit) {
  const n = number(value)
  if (n !== null) return { amount: n, unit: unit || '' }
  const match = clean(value).match(/^([$€¥￥£]|USD|CNY|EUR|GBP)?\s*(-?\d+(?:\.\d+)?)\s*([A-Za-z]+)?$/i)
  if (!match || (match[1] && match[3]) || !Number.isFinite(Number(match[2]))) return null
  return { amount: Number(match[2]), unit: match[1] || match[3] || unit || '' }
}

function reading(w, now) {
  const name = clean(w.name) || '额度'
  const parts = name.split(/\s*·\s*/)
  const pool = clean(w.pool) || parts.slice(0, -1).join(' · ')
  const span = period(parts[parts.length - 1])
  const reset = timestamp(w.resetsAt)
  const item = {
    name, pool, span, reset, lane: clean(w.lane), unit: clean(w.unit),
    kind: 'unknown', left: null, stale: !!reset && reset <= now,
    unread: !!w.notReadSince,
  }
  if (item.stale || item.unread) return item
  if (w.text) return { ...item, kind: 'text', text: clean(w.text) }
  if (w.unlimited) return { ...item, kind: 'unlimited' }
  const limit = number(w.limit)
  const amount = number(w.amount)
  const remaining = number(w.remaining)
  const used = number(w.used)
  const left = remaining ?? (used === null ? null : 100 - used)
  if (limit > 0 && (amount !== null || left !== null)) {
    const available = amount === null
      ? limit * percent(left) / 100
      : Math.max(0, Math.min(limit, limit - amount))
    return { ...item, kind: 'count', available, limit, left: 100 * available / limit }
  }
  if (w.balance != null) {
    const parsed = money(w.balance, item.unit)
    return parsed ? { ...item, kind: 'balance', ...parsed }
      : { ...item, kind: 'text', text: clean(w.balance) }
  }
  return left === null ? item : { ...item, kind: 'percent', left: percent(left) }
}

function accountWindows(q, now) {
  if (q.error) return []
  const items = (Array.isArray(q.windows) ? q.windows : [])
    .filter(w => w && typeof w === 'object').map(w => reading(w, now))
  if (q.balance != null && !items.some(w => w.kind === 'balance')) {
    items.push(reading({ name: '余额', balance: q.balance, unit: q.unit }, now))
  }
  // Only an exhausted overall window or the same model pool can hold a shorter window.
  for (const item of items) {
    if (!item.span || !item.left) continue
    const blocker = items.find(other =>
      other.span > item.span && other.left === 0 && other.reset > now &&
      (!other.pool || other.pool === item.pool) && (!other.lane || other.lane === item.lane))
    if (blocker) {
      item.held = blocker.name
      item.raw = item.left
      item.left = 0
      if (item.kind === 'count') item.available = 0
    }
  }
  return items
}

export function accounts(data, now) {
  const duplicates = new Map()
  return data.filter(q => q && typeof q === 'object' && clean(q.provider)).map(q => {
    const provider = clean(q.provider).toLowerCase()
    const plan = clean(q.plan)
    const group = key([provider, plan.toLowerCase(), clean(q.kind) || 'subscription'])
    const source = clean(q.from)
    const user = clean(q.user) || clean(q.seat)
    const alias = clean(q.alias)
    const label = alias || user || clean(q.name) || provider
    const identity = key([provider, source, user || label, clean(q.seat)])
    const index = (duplicates.get(identity) || 0) + 1
    duplicates.set(identity, index)
    const windows = accountWindows(q, now)
    return {
      id: identity + '-' + index, group, provider, plan, label, source, balanceOnly: q.kind === 'balance',
      active: q.last === true, failed: !!q.error, cached: !!(q.asOf || q.readError || q.readDeferred),
      readAt: timestamp(q.asOf || q.readAt), windows,
      shared: !!q.sharedBalance, wallet: clean(q.sharedBalance), user,
    }
  })
}

// Average comparable percentages only. Counts use total capacity, and balances
// use their own currency and shared wallet identifier.
export function summarize(members, opts = {}) {
  const totals = new Map()
  const shared = new Set(members.filter(a => a.wallet).map(a => JSON.stringify([a.source, a.wallet])))
  for (const account of members) {
    for (const w of account.windows) {
      if (w.kind === 'unknown' || w.kind === 'text') continue
      const id = JSON.stringify([w.name, w.pool, w.lane, w.unit, w.kind])
      if (!totals.has(id)) totals.set(id, {
        name: w.name, pool: w.pool, lane: w.lane, unit: w.unit, kind: w.kind, span: w.span,
        count: 0, held: 0, reset: 0, left: null, available: 0, limit: 0, amount: 0,
        wallets: new Set(), seen: new Set(), resets: [], missingTime: false,
      })
      const total = totals.get(id)
      if (total.seen.has(account.id)) continue
      total.seen.add(account.id)
      total.count++
      if (w.held) total.held++
      if (w.kind === 'balance') {
        const owner = JSON.stringify([account.source, account.wallet || account.user])
        const wallet = shared.has(owner) ? owner : account.id
        if (!total.wallets.has(wallet)) total.amount += w.amount
        total.wallets.add(wallet)
      }
      if (w.kind === 'count') {
        total.available += w.available
        total.limit += w.limit
        total.left = total.available / total.limit * 100
      }
      if (w.kind === 'percent') {
        total.left = ((total.left || 0) * (total.count - 1) + w.left) / total.count
      }
      // A pooled ring may only roll over in full when all contributing resets agree.
      if (total.count === 1) total.reset = w.reset
      else if (total.reset !== w.reset) total.reset = 0
      if (!w.held && w.left !== null && w.left < 100) {
        if (w.reset) total.resets.push({at:w.reset, gain:100-w.left, amount:w.limit-w.available})
        else total.missingTime = true
      }
    }
  }
  for (const w of totals.values()) {
    const times = w.resets.sort((a,b)=>a.at-b.at)
    w.waves = []
    for (const event of times) {
      const last = w.waves.at(-1)
      if (!last || event.at-last.at > (opts.windowSecs ?? 300)*1000)
        w.waves.push({at:event.at,count:0,gain:0})
      const wave = w.waves.at(-1)
      wave.count++
      wave.gain += w.kind === 'count' ? 100*event.amount/w.limit : event.gain/w.count
    }
    if (opts.reset && opts.reset !== 'aligned' && times.length) {
      w.reset = opts.reset === 'earliest' ? times[0].at :
        w.missingTime ? 0 : opts.reset === 'average' ?
        Math.round(times.reduce((sum,t)=>sum+t.at,0)/times.length) : times.at(-1).at
    }
  }
  return Array.from(totals.values())
}

export function groupAccounts(list) {
  const groups = new Map()
  for (const item of list) {
    if (!groups.has(item.group)) groups.set(item.group, [])
    groups.get(item.group).push(item)
  }
  return Array.from(groups.values())
}
