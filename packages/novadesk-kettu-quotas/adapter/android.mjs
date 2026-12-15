import { novadeskCards, readNovaDeskSnapshot } from './native.mjs'

// Android's Usage screen collects provider.usage from listed agents. Project
// a read-only view only on the device session, never into the host registry.
export function androidProviders(agents, rows, now) {
  const listed = agents.filter(a => a && typeof a.id === 'string' &&
    a.registered !== false && !a.disabled && (!a.providers || Array.isArray(a.providers)))
  const additions = new Map()
  if (!listed.length || !rows.length) return additions
  const harness = a => a.harnessId || a.id.split('~')[0]
  const native = listed.map(a => ({
    harnessId:harness(a), name:a.name, email:a.account?.email,
    tier:a.account?.label || a.account?.tier, state:'ready',
    rings:Array.isArray(a.limits) ? a.limits.map(limit=>({limit})) : [],
  }))
  // Do not send raw account identifiers, credentials, API balances or arbitrary
  // snapshot properties. Mask email even when the desktop displays it in full.
  const mask = s => s.replace(/([^\s@])[^\s@]*?([^\s@]?)@/g,'$1•••$2@')
  const cards = novadeskCards(rows,now,limits=>limits,native)
  for (const card of cards) {
    if (!card.rings.length) continue
    const owner = listed.find(a=>harness(a)===card.harnessId) ||
      listed.find(a=>harness(a)==='opencode') || listed[0]
    const id = card.key.replace(':','-')
    if (owner.providers?.some(p=>p.id===id)) continue
    const providers = additions.get(owner.id) || []
    const limits = card.rings.map(w=>({
      window:w.window, label:mask(w.label), usedPercent:w.usedPercent,
      resetsAt:w.resetsAt, observedAt:w.observedAt, state:w.usedPercent>=100?'reached':'ok',
    }))
    providers.push({
      id, name:mask([card.name,card.tier].filter(Boolean).join(' · ')),
      usage:{state:'ready',limits,balances:[],observedAt:card.readAt},
    })
    additions.set(owner.id,providers)
  }
  return additions
}

export function androidQuotaFeed(session, read = readNovaDeskSnapshot) {
  if (session.device?.kind !== 'android') return null
  const agents = new Map()
  let previous = new Map(), rows = [], timer, stopped = false, reading = false, initialized = false
  const decorate = (agent, extra) => extra?.length
    ? {...agent,providers:[...(agent.providers || []),...extra]} : agent
  function refresh(skip) {
    const extras = androidProviders([...agents.values()],rows,Date.now())
    const before = previous
    previous = extras
    for (const id of new Set([...before.keys(), ...extras.keys()])) {
      const agent = agents.get(id)
      if (!agent || id === skip || JSON.stringify(before.get(id)) === JSON.stringify(extras.get(id))) continue
      session.toDevice({type:'event',event:{type:'agent.status',status:decorate(agent,extras.get(id))}})
    }
  }
  async function poll() {
    if (stopped || reading) return
    reading = true
    try {
      if (session.state !== 'open') return
      rows = await read(true)
      if (!stopped && session.state === 'open') refresh()
    } catch { rows = [] }
    finally {
      reading = false
      if (!stopped) timer = setTimeout(poll,15000)
    }
  }
  return {
    project(data) {
      if (stopped) return data
      try {
        if (data?.type === 'response' && session.pendingRequests.get(data.id)?.method === 'agents.list' &&
            Array.isArray(data.result)) {
          agents.clear()
          for (const a of data.result) if (typeof a?.id === 'string') agents.set(a.id,a)
          initialized = true
          clearTimeout(timer)
          void poll()
          previous = androidProviders([...agents.values()],rows,Date.now())
          if (previous.size) return {...data,result:data.result.map(a=>decorate(a,previous.get(a?.id)))}
        }
        if (!initialized || data?.type !== 'event') return data
        const event = data.event
        if (event?.type === 'agent.status' && typeof event.status?.id === 'string') {
          const agent = event.status
          agents.set(agent.id,agent)
          refresh(agent.id)
          if (previous.has(agent.id)) return {...data,event:{...event,status:decorate(agent,previous.get(agent.id))}}
        } else if (event?.type === 'agent.removed') {
          agents.delete(event.agentId)
          refresh()
        }
      } catch { /* Preserve the original Kettu message on malformed input. */ }
      return data
    },
    stop() {
      stopped = true
      clearTimeout(timer)
      agents.clear()
      previous.clear()
      rows = []
    },
  }
}
