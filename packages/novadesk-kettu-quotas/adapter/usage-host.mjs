// All projections are local to this renderer. Do not write to any host.
let novadeskTimer
function novadeskWatch(open) {
  clearInterval(novadeskTimer)
  if(!open) return
  q=0
  novadeskTimer=setInterval(()=>{
    if(U && !G && !z.getState().loading && V().length) Y()
  },30000)
}

async function novadeskContext(hosts,filters) {
  if(!hosts.length || filters.scope!=='computer' || filters.project!=null) return null
  const selection=z.getState().hostFilter??null
  let snapshot
  try { snapshot=await window.kettu.novadeskUsage() } catch { return null }
  if(!snapshot) return null
  const links=new Map(), peers=new Map()
  const hash=async text=>{
    const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))
    return Array.from(new Uint8Array(bytes,0,16),x=>x.toString(16).padStart(2,'0')).join('')
  }
  try {
    for(const host of hosts) if(host!==null)
      peers.set(await hash(snapshot.writtenAt+'|host|'+host),host)
  } catch { peers.clear() }
  try {
    const owners=new Map()
    const sessions=Object.values(novadeskSessionStore.getState().byId)
    // Use only the metadata Kettu already loaded. Never fetch remote chats.
    for(const s of sessions) {
      if(typeof s.acpSessionId!=='string' || !s.acpSessionId.trim() ||
          typeof s.projectPath!=='string' || !s.agentId) continue
      const host=novadeskHostOf(s.projectPath)
      const key=s.acpSessionId.trim()
      if(owners.has(key)) owners.set(key,null)
      else owners.set(key,{host,agent:s.agentId})
    }
    const entries=[...owners]
    for(let i=0;i<entries.length;i+=64) {
      await Promise.all(entries.slice(i,i+64).map(async ([id,owner])=>{
        links.set(await hash(snapshot.writtenAt+'|'+await hash(id)),owner)
      }))
    }
  } catch { links.clear() }
  // Host filter null means all, even when the only online host is local.
  const all=selection===null
  const target=all||selection==='this-computer'?null:selection
  const buckets=[],owners=new Map()
  for(const b of snapshot.buckets) {
    let owner
    if(links.has(b.candidate)) owner=links.get(b.candidate)
    else if(peers.has(b.peer)) owner={host:peers.get(b.peer),agent:b.clientAgent}
    else if(b.local || ['covered','matched','linked'].includes(b.state)) owner={host:null}
    if(owner?.host!=null) owners.set(b,owner)
    if(all || owner?.host===target) buckets.push(b)
  }
  return {...snapshot,owners,buckets,target}
}

// Remote summaries have no per-request IDs. A session match establishes
// ownership. Bound the estimate by BOTH the host/agent/model total and
// the host/agent/day actually returned, consuming each budget only once.
function novadeskDistinct(snapshot,query,replies) {
  if(!snapshot.owners?.size) return snapshot
  const budgets=new Map()
  const day=t=>new Date(t).setHours(0,0,0,0)
  function credit(map,key,row) {
    const v=map.get(key)??[0,0,0,0]
    const fields=[row.input,row.output+(row.reasoning??0),row.cacheRead,row.cacheWrite]
    if(!fields.every(n=>Number.isSafeInteger(n)&&n>=0)) return
    for(let i=0;i<4;i++) v[i]+=fields[i]
    map.set(key,v)
  }
  for(const [host,reply] of replies) {
    if(host===null) continue
    const models=new Map(),dates=new Map()
    for(const r of reply.models) {
      if(typeof r.model==='string') credit(models,r.agentId+'|'+r.model.toLowerCase(),r)
    }
    for(const r of reply.days) {
      const start=query.dayStarts[r.day], end=query.dayStarts[r.day+1]
      if(start>=query.from && end<=query.to && day(start)===day(end-1))
        credit(dates,r.agentId+'|'+day(start),r)
    }
    budgets.set(host,{models,dates})
  }
  const buckets=[]
  for(const b of snapshot.buckets) {
    const owner=snapshot.owners.get(b)
    const budget=owner && budgets.get(owner.host)
    const at=b.q*900000
    let agent=owner?.agent
    if(budget && agent && !budget.models.has(agent+'|'+b.model)) {
      const matches=replies.get(owner.host).models.filter(r=>r.model===b.model && r.agentId.split('~')[0]===agent)
      if(matches.length===1) agent=matches[0].agentId
    }
    const model=budget?.models.get(agent+'|'+b.model)
    const date=budget?.dates.get(agent+'|'+day(at))
    if(!model || !date || b.state!=='extra' || at<query.from || at>=query.to) {
      buckets.push(b)
      continue
    }
    const rest={...b}
    let removed=0
    for(const [i,k] of ['input','output','cacheRead','cacheWrite'].entries()) {
      const n=Math.min(model[i],date[i],b[k])
      model[i]-=n
      date[i]-=n
      rest[k]-=n
      removed+=n
    }
    if(!removed) { buckets.push(b); continue }
    if(rest.input+rest.output+rest.cacheRead+rest.cacheWrite) {
      rest.cacheWrite1h=Math.min(rest.cacheWrite,rest.cacheWrite1h)
      rest.requests=0
      buckets.push(rest)
    }
  }
  return {...snapshot,buckets}
}

// Match only aggregates from this query. A stale or ambiguous projection
// must fall back to Kettu; never subtract by model name alone.
async function novadeskRemainder(native,covered) {
  const hashes=new Map()
  async function hash(value) {
    if(!value) return ''
    if(!hashes.has(value)) hashes.set(value,crypto.subtle.digest('SHA-256',new TextEncoder().encode(value.trim()))
      .then(buf=>Array.from(new Uint8Array(buf,0,16),x=>x.toString(16).padStart(2,'0')).join('')))
    return hashes.get(value)
  }
  const rest={...native}
  for(const [table,field] of [['models','model'],['days','day'],['clock','hour'],['projects','project']]) {
    if(!covered[table].length) continue
    const deductions=new Map(covered[table].map(r=>[r.agentId+'|'+r[field],r]))
    const rows=await Promise.all(native[table].map(async row=>{
      const key=await hash(row.agentId)+'|'+(field==='project'?await hash(row.project):row[field])
      const part=deductions.get(key)
      if(!part) return row
      deductions.delete(key)
      const result={...row}
      for(const k of ['input','output','reasoning','cacheRead','cacheWrite','requests','turns','unpricedTokens','cacheSaved','cost']) {
        if(part[k]==null || part[k]===0) continue
        const n=row[k]-part[k]
        if(!Number.isFinite(n) || n< -1e-7) throw Error('stale usage')
        result[k]=Math.max(0,n)
      }
      if(result.requests===0) {
        if(result.input+result.output+result.reasoning+result.cacheRead+result.cacheWrite!==0) throw Error('usage changed')
        return null
      }
      return result
    }))
    if(deductions.size) throw Error('missing usage group')
    rest[table]=rows.filter(Boolean)
  }
  return rest
}

async function novadeskQuery(snapshot,hosts,query) {
  const replies=new Map(await Sn(hosts,async h=>[h,await C(h,'usage.summary',query)]))
  if(!snapshot) return replies
  const host=snapshot.target
  const native=replies.get(host)
  if(!native) return replies
  try {
    if(snapshot.mode==='smart' && query.project!=null) return replies
    if(snapshot.mode==='smart') snapshot=novadeskDistinct(snapshot,query,replies)
    const {summary,info}=novadeskSummary(snapshot,query,snapshot.mode,native,novadeskPrices)
    if(snapshot.mode==='novadesk') return new Map([[host,summary]])
    if(info.blocked || summary.first===null) return replies
    const covered=novadeskSummary(snapshot,query,'smart',native,novadeskPrices,true).summary
    return replies.set(host,R([await novadeskRemainder(native,covered),summary]))
  } catch { return replies }
}
