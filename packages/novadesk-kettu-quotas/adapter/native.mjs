// The build tool copies these standalone functions into the matching Kettu modules.
// The main process exposes a single fixed snapshot, never a general file reader.
export async function readNovaDeskSnapshot(android = false) {
  try {
    const fs = require('node:fs/promises')
    const path = require('node:path').join(require('node:os').homedir(),
      '.config', 'novadesk-kettu-quotas', 'cards.json')
    const stat = await fs.lstat(path)
    if (!stat.isFile() || stat.size > 2_000_000) return []
    const data = JSON.parse(await fs.readFile(path, 'utf8'))
    if (android === true) {
      if (data.android !== true) return []
      // Respect a saved opt-out even when gateway refresh has failed.
      const prefs = require('node:path').join(require('node:path').dirname(path), 'preferences.json')
      const info = await fs.lstat(prefs)
      if (!info.isFile() || info.size > 131072 ||
          JSON.parse(await fs.readFile(prefs,'utf8')).android !== true) return []
    }
    const age = Date.now() - data.writtenAt
    if (data.version !== 1 || !Number.isFinite(age) || age < -5000 || age > 105000 ||
        !Array.isArray(data.cards) || data.cards.length > 1000) return []
    return data.cards
  } catch { return [] }
}

export function novadeskAccountKey(address) {
  // A local comparison key, never an authentication token. Use the same code
  // in the plugin and renderer so masking and display aliases have no effect.
  if (typeof address !== 'string') return null
  const email = address.trim().toLowerCase()
  if (!/^[^\s@*•]+@[^\s@*•]+$/.test(email)) return null
  let hash = 0xcbf29ce484222325n
  for (let i=0; i<email.length; i++)
    hash = BigInt.asUintN(64, (hash ^ BigInt(email.charCodeAt(i))) * 0x100000001b3n)
  return hash.toString(16).padStart(16,'0')
}

export function novadeskCards(rows, now, cardRings, nativeCards = []) {
  const cards = []
  const agents = new Map([
    ['claude','claude-code'], ['codex','codex'], ['chatgpt','codex'],
    ['agy-cli','antigravity'], ['antigravity','antigravity'], ['grok','grok'],
    ['deepseek','deepseek'], ['kimi','kimi'], ['gemini','gemini'], ['minimax','minimax'],
  ])
  const native = nativeCards.filter(card => card.state === 'ready' && card.rings?.some(({limit}) =>
    Number.isFinite(limit?.usedPercent) && (limit.resetsAt == null || limit.resetsAt > now)))
  const byAccount = new Set()
  const unnamedCodex = []
  for (const card of native) {
    const account = novadeskAccountKey(card.email) || novadeskAccountKey(card.name)
    if (account) byAccount.add(card.harnessId + ':' + account)
    else if (card.harnessId === 'codex') unnamedCodex.push(card)
  }
  const candidates = []
  for (const row of rows) {
    if (!row || typeof row.name !== 'string' || typeof row.tier !== 'string' ||
        !/^(pool|acct)-[a-z0-9-]+$/.test(row.id) || !Number.isFinite(row.readAt) ||
        !Array.isArray(row.limits) || !Array.isArray(row.balances)) continue
    const limits = row.limits.filter(w => w && typeof w.window === 'string' &&
      typeof w.label === 'string' && Number.isFinite(w.usedPercent) && w.usedPercent >= 0 &&
      w.usedPercent <= 100 && Number.isFinite(w.observedAt) &&
      (w.resetsAt === null || (Number.isFinite(w.resetsAt) && w.resetsAt > now)))
    const balances = row.balances.filter(b => b && Number.isFinite(b.amount) &&
      typeof b.currency === 'string' && typeof b.label === 'string')
    if (!limits.length && !balances.length) continue
    const agent = agents.get(row.provider) || 'opencode'
    if (!row.pooled && limits.length && agent !== 'opencode') {
      if (row.accountKey && byAccount.has(agent + ':' + row.accountKey)) continue
      if (agent === 'codex' && unnamedCodex.length) candidates.push({row,limits})
    }
    const name = row.name
    cards.push({
      key: 'novadesk:' + row.id, hostId: null, agentId: agent, harnessId: agent,
      name, email: null, tier: row.tier || null, plan: row.tier || null,
      rings: cardRings(limits, now), balances, state: 'ready', readAt: row.readAt,
      places: [{ agentId: agent, agentName: name, hostId: null }],
      resets: null, showHostLabel: false,
    })
  }
  if (!candidates.length) return cards
  // Some Codex profiles expose only a plan. Require a unique matching reset
  // and usage window in both directions. A similar name or % alone is unsafe.
  function plan(value) {
    const id = (value || '').toLowerCase().replace(/^chatgpt\s*/,'').replace(/[^a-z0-9]/g,'')
    return id === 'prolite' ? 'pro100' : id
  }
  const matches = new Map()
  const counts = new Map()
  for (const {row,limits} of candidates) {
    const tier = plan(row.tier)
    if (!tier) continue
    const found = unnamedCodex.filter(card => plan(card.tier || card.plan) === tier &&
      card.rings.some(({limit}) => limit.resetsAt > now && limits.some(w =>
        w.resetsAt && w.window === limit.window && Math.abs(w.resetsAt-limit.resetsAt) <= 60000 &&
        Math.abs(w.usedPercent-limit.usedPercent) <= 1)))
    for (const card of found) counts.set(card,(counts.get(card)||0)+1)
    if (found.length === 1) matches.set('novadesk:' + row.id,found[0])
  }
  return cards.filter(card => counts.get(matches.get(card.key)) !== 1)
}

export function useNovaDeskQuotas(React, hosts, now, cardRings, nativeCards) {
  const [items, setItems] = React.useState([])
  const local = hosts.some(host => host.hostId === null)
  React.useEffect(() => {
    if (!local || !window.kettu?.novadeskQuotas) return
    let stopped = false, timer
    async function load() {
      let result
      try { result = await window.kettu.novadeskQuotas() } catch { result = [] }
      if (stopped) return
      setItems(Array.isArray(result) ? result : [])
      timer = setTimeout(load, 15000)
    }
    load()
    return () => { stopped = true; clearTimeout(timer) }
  }, [local])
  return local ? novadeskCards(items, now, cardRings, nativeCards) : []
}
