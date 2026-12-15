import { open, lstat, readFile } from 'node:fs/promises'
import { homedir, networkInterfaces } from 'node:os'
import { isIP } from 'node:net'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { routeHints } from './routes.mjs'
import { usageClient } from '../adapter/agents.mjs'

const quarter = 900000
const id = s => typeof s==='string' && s.trim() ? createHash('sha256').update(s.trim()).digest('hex').slice(0,32) : ''
const modelName = value => typeof value==='string' && /^[\w./:+-]{1,128}$/.test(value) ? value.toLowerCase() : 'unknown'

// Only unique private addresses may corroborate a paired host. Never send
// addresses, names, caller keys or the raw host identifier to the renderer.
function privateAddress(value) {
  if(typeof value!=='string') return ''
  const ip=value.toLowerCase().replace(/^::ffff:/,'')
  if(isIP(ip)===4 && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(ip)) return id(ip)
  if(isIP(ip)===6 && /^f[cd]/.test(ip)) return id(new URL('http://['+ip+']/').hostname)
  return ''
}

async function pairedDevices(file,now) {
  const index=new Map()
  const devices=[]
  if(!file) return {index,devices}
  try {
    const stat=await lstat(file)
    if(!stat.isFile() || stat.size>2097152) return {index,devices}
    const {hosts}=JSON.parse(await readFile(file,'utf8'))
    const local=new Set(Object.values(networkInterfaces()).flat().map(n=>privateAddress(n.address)))
    const seen=new Set()
    for(const h of hosts) {
      if(!h || h.removed || !/^[a-f0-9]{32}$/.test(h.id) || !Number.isSafeInteger(h.addedAt)) continue
      if(!seen.has(h.id)) {
        seen.add(h.id)
        const name=[h.name,h.deviceName,h.systemName].find(x=>typeof x==='string' &&
          x.trim() && !isIP(x.trim()) && !/[:/@\\]|\d+\.\d+\.\d+\.\d+/.test(x))
        devices.push({key:id('device|'+h.id),peer:id(now+'|host|'+h.id),
          name:name?.trim().replace(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g,'').slice(0,48)||'远程电脑 '+seen.size})
      }
      for(const a of Array.isArray(h.addresses)?h.addresses:[]) {
        const key=privateAddress(a?.host)
        if(!key || local.has(key)) continue
        if(index.has(key) && index.get(key)?.host!==h.id) index.set(key,null)
        else index.set(key,{host:h.id,since:h.addedAt})
      }
    }
    return {index,devices}
  } catch { return {index:new Map(),devices:[]} }
}

export async function pairedAddresses(file) {
  return (await pairedDevices(file,Date.now())).index
}

function event(row) {
  if (!(row?.status>=200 && row.status<300) || row.handed_on) return
  const at=Date.parse(row.t)
  const values=[row.in??0,row.out??0,row.cache_read??0,row.cache_write??0,row.cache_write_1h??0]
  if (!(at>0) || !values.every(v=>Number.isSafeInteger(v) && v>=0 && v<=1e10) ||
      values[4]>values[3] || !values.some(Boolean)) return
  const [input,output,cacheRead,cacheWrite,cacheWrite1h]=values
  // NovaDesk includes reasoning in output, and the one-hour write in cache_write.
  const session=id(row.native_session)||id(row.session)
  const alias=id(row.session)
  const provider=id(row.provider)
  const loopback=!row.via && /^(?:(?:::ffff:)?127(?:\.\d{1,3}){3}|::1)$/i.test(row.client_ip??'')
  const response=id(row.response_id) || (row.route_id ? id(row.t+'|'+row.route_id) : '')
  // Response identifiers are scoped to the upstream provider.
  const key=response ? [provider,modelName(row.model),response].join('|') : ''
  const agent=row.agent==='claude'?'claude-code':
    ['codex','claude-code','t3code','claude-desktop','antigravity','opencode'].includes(row.agent)?row.agent:''
  return {at,model:modelName(row.model),session,alias,key,agent,usageClient:usageClient(row.agent),hasProvider:!!provider,loopback,client:privateAddress(row.client_ip),
    input,output,cacheRead,cacheWrite,cacheWrite1h,
    auxiliary:!!row.kind && row.kind!=='composer_predictions'}
}

// Re-read from the last complete newline. No raw lines or session identifiers on disk.
export function logReader(file, limit=128*1024*1024) {
  let inode, offset=0, rows=[], skipped=0, truncated=false, stamp, tail
  return async () => {
    if (!(await lstat(file)).isFile()) throw Error('usage file')
    const fd=await open(file,'r')
    try {
      const {ino,size,mtimeMs}=await fd.stat()
      async function marker(pos) {
        const b=Buffer.alloc(Math.min(pos,128))
        await fd.read(b,0,b.length,pos-b.length)
        return b
      }
      if (ino!==inode || size<offset || (size===offset && stamp!==mtimeMs) ||
          (offset && !(await marker(offset)).equals(tail)) || size-offset>limit) {
        offset=Math.max(0,size-limit)
        rows=[]; skipped=0; inode=ino; truncated=offset>0
        tail=await marker(offset)
      }
      const start=offset
      let drop=start>0 && tail.at(-1)!==10
      let remainder=Buffer.alloc(0)
      for (let pos=start;pos<size;) {
        const chunk=Buffer.alloc(Math.min(size-pos,512*1024))
        const {bytesRead}=await fd.read(chunk,0,chunk.length,pos)
        if(!bytesRead) throw Error('log changed')
        const block=Buffer.concat([remainder,chunk.subarray(0,bytesRead)])
        let p=0, end
        while ((end=block.indexOf(10,p))!==-1) {
          if (!drop && end>p) {
            try {
              const item=event(JSON.parse(block.toString('utf8',p,end)))
              if(item) rows.push(item)
            } catch { skipped++ }
          }
          drop=false
          p=end+1
        }
        remainder=block.subarray(p)
        if(remainder.length>1024*1024) throw Error('oversized log line')
        pos+=bytesRead
        offset=pos-remainder.length
        tail=await marker(offset)
        if(rows.length>120000) { rows=rows.slice(-100000); truncated=true }
      }
      stamp=mtimeMs
      return {rows,skipped,truncated}
    } catch(error) { inode=undefined; throw error }
    finally { await fd.close() }
  }
}

async function nativeUsage(file) {
  if(!(await lstat(file)).isFile()) throw Error('usage database')
  const db=globalThis.Bun
    ? new (await import('bun:sqlite')).Database(file,{readonly:true,create:false})
    : new (await import('node:sqlite')).DatabaseSync(file,{readOnly:true})
  try {
    db.exec('PRAGMA query_only=ON')
    const statement=db.prepare('SELECT agent_id,project,turn,session_id,model,at,input,output,reasoning,cache_read,cache_write,cache_write_1h,cost FROM usage WHERE source = ? ORDER BY at LIMIT 200001')
    try {
      const result=statement.all('kettu')
      if(result.length>200000) throw Error('too many native rows')
      return result
    } finally { statement.finalize?.() }
  } finally { db.close() }
}

// Compare disjoint fields. The 1h cache write is already part of cacheWrite.
const vector = r => [r.input,r.output,r.cacheRead,r.cacheWrite-r.cacheWrite1h,r.cacheWrite1h]
const total = v => v.reduce((a,b)=>a+b,0)
const empty = () => [0,0,0,0,0]
function accumulate(v,part,sign=1) {
  for(let i=0;i<5;i++) v[i]+=sign*part[i]
}

// A native turn can contain many requests. Look for a contiguous run with
// identical counters, including when another request preceded the turn.
function exactRun(items,want) {
  const v=empty(), target=total(want)
  if(!target) return
  let left=0
  for(let right=0;right<items.length;right++) {
    accumulate(v,vector(items[right]))
    while(total(v)>target) accumulate(v,vector(items[left++]),-1)
    if(v.every((n,i)=>n===want[i])) return items.slice(left,right+1)
  }
}

// Each position has its own price. Unused credit can only cover that same
// counter, including when comparing rows with missing session identifiers.
function overlap(items,budget) {
  if(!items.length || !total(budget)) return
  for(const {left} of items) {
    for(let i=0;i<budget.length;i++) {
      const used=Math.min(budget[i],left[i])
      budget[i]-=used
      left[i]-=used
    }
  }
}

// A configured URL is corroboration only. It never links unrelated sessions,
// and a newer setting cannot vouch for older requests.
function routeEvidence(row,calls,hints) {
  const primary=calls.filter(c=>!c.auxiliary)
  if(!primary.length) return ''
  const family=row.agent_id?.split('~')[0]
  if(!['codex','claude-code'].includes(family)) return 'session'
  if(primary.some(c=>c.agent && c.agent!==family)) return 'conflict'
  const hint=hints[row.agent_id]
  if(!hint || primary.some(c=>c.at<hint.modified)) return 'session'
  if(hint.kind==='other') return 'conflict'
  return hint.kind==='novadesk' && primary.some(c=>c.agent===family)?'address':'session'
}

export function reconcile(events,native,now=Date.now(),reliableFrom=0,hints={},addresses=new Map()) {
  const days=new Map(),seen=new Set(),buckets=new Map()
  const evidence=new Map()
  const localSessions=new Set()
  const sessionAgents=new Map()
  const sessionProjects=new Map()
  let repeats=0
  function day(at,model) {
    const key=new Date(at).setHours(0,0,0,0)+'|'+model
    if(!days.has(key)) days.set(key,{sessions:new Map(),calls:[]})
    return days.get(key)
  }
  function session(group,key) {
    if(!group.sessions.has(key)) group.sessions.set(key,{turns:[],items:[],budget:empty()})
    return group.sessions.get(key)
  }
  function add(item,state,v,requests=1,turn) {
    if(!total(v)) return
    const q=Math.floor(item.at/quarter), model=item.model
    // Preserve the local match. Other sessions get only a per-snapshot digest.
    const known=localSessions.has(item.session)||localSessions.has(item.alias)
    const candidate=!known && item.session ?id(now+'|'+item.session):''
    const local=!!(known||item.loopback)
    const paired=!local && addresses.get(item.client)
    const peer=paired && item.at>=paired.since?id(now+'|host|'+paired.host):''
    const clientAgent=peer?item.agent||'':''
    const turnAgent=turn?.agent_id
    const owner=turnAgent??sessionAgents.get(localSessions.has(item.session)?item.session:item.alias)
    // An exact turn wins. Calls outside that turn (including other models)
    // inherit a project only if all known session identifiers agree.
    const primary=sessionProjects.get(item.session), alias=sessionProjects.get(item.alias)
    const projectKey=turn?id(turn.project):
      primary===undefined?alias:alias===undefined||alias===primary?primary:null
    const family=usageClient(owner?.split('~')[0])
    const client=turnAgent && family ? family : usageClient(item.usageClient??item.agent)||family
    const profile=family && client===family && owner.includes('~') ? id(owner) : ''
    const key=[q,model,state,candidate,local,peer,clientAgent,client,profile,projectKey].join('|')
    if(!buckets.has(key)) buckets.set(key,{q,model,state,local,...(candidate?{candidate}:{}),
      ...(projectKey?{projectKey}:{}),
      ...(client?{client}:{}),...(profile?{profile}:{}),
      ...(peer?{peer,clientAgent}:{}),requests:0,input:0,output:0,cacheRead:0,cacheWrite:0,cacheWrite1h:0})
    const b=buckets.get(key)
    b.requests+=requests
    b.input+=v[0]; b.output+=v[1]; b.cacheRead+=v[2]
    b.cacheWrite+=v[3]+v[4]; b.cacheWrite1h+=v[4]
  }
  for(const row of native??[]) {
    if(row.at>now) continue
    const group=day(row.at,modelName(row.model))
    const sessionKey=id(row.session_id)
    if(sessionKey) {
      localSessions.add(sessionKey)
      const projectKey=id(row.project)
      if(!sessionProjects.has(sessionKey)) sessionProjects.set(sessionKey,projectKey)
      else if(sessionProjects.get(sessionKey)!==projectKey) sessionProjects.set(sessionKey,null)
      if(!sessionAgents.has(sessionKey)) sessionAgents.set(sessionKey,row.agent_id)
      else if(sessionAgents.get(sessionKey)!==row.agent_id) sessionAgents.set(sessionKey,null)
    }
    const s=session(group,sessionKey)
    const hour=row.cache_write_1h??0
    s.turns.push({row,at:row.at,want:[row.input,row.output+(row.reasoning??0),row.cache_read,row.cache_write-hour,hour],calls:[]})
  }
  for(const item of events) {
    if(item.at>now) continue
    if(item.key && seen.has(item.key)) { repeats++; continue }
    if(item.key) seen.add(item.key)
    if(!native) { add(item,'pending',vector(item)); continue }
    day(item.at,item.model).calls.push(item)
  }
  for(const group of days.values()) {
    const {sessions,calls}=group
    if(!sessions.size) {
      for(const item of calls) add(item,'extra',vector(item))
      continue
    }
    for(const s of sessions.values()) s.turns.sort((a,b)=>a.at-b.at)
    for(const item of calls.sort((a,b)=>a.at-b.at)) {
      const key=sessions.get(item.session)?.turns.length?item.session:
        sessions.get(item.alias)?.turns.length?item.alias:item.session||''
      const s=session(group,key)
      const turn=key && s.turns[lowerBound(s.turns,item.at)]
      // Avoid subtracting across unidentified sessions just because the model matches.
      if(!key && item.hasProvider) { add(item,'extra',vector(item)); continue }
      if(turn) turn.calls.push(item)
      else s.items.push({item,left:vector(item)})
    }
    for(const s of sessions.values()) {
      for(const {row,calls,want} of s.turns) {
        const run=exactRun(calls,want) ?? (calls.some(c=>c.auxiliary)
          ?exactRun(calls.filter(c=>!c.auxiliary),want):null)
        // Claim only the corresponding turn, not the entire model/session.
        // Auxiliary calls alone do not establish a route for the main request.
        const route=routeEvidence(row,calls,hints)
        const linked=row.at>=reliableFrom && modelName(row.model)!=='unknown' && (route==='address'||route==='session')
        if(run || linked) {
          evidence.set(row,route==='address'?'address':run?'exact':'session')
          const exact=new Set(run)
          for(const c of calls) {
            const state=exact.has(c)?'matched':run?'extra':'linked'
            add(c,state,vector(c),1,state==='extra'?undefined:row)
          }
        } else {
          if(route==='conflict') evidence.set(row,'conflict')
          accumulate(s.budget,want)
          for(const item of calls) {
            if(route==='conflict' && item.hasProvider) add(item,'extra',vector(item))
            else s.items.push({item,left:vector(item)})
          }
        }
      }
      s.items.sort((a,b)=>a.item.at-b.item.at)
      overlap(s.items,s.budget)
    }
    // Unidentified rows can only use unconsumed counters of this model/day.
    // Do not cancel one identified session against another.
    const unknown=sessions.get('')
    if(unknown) {
      const remaining=empty()
      for(const [key,s] of sessions) if(key) {
        if(total(unknown.budget)) overlap(s.items.filter(x=>!x.item.hasProvider),unknown.budget)
        accumulate(remaining,s.budget)
      }
      overlap(unknown.items,remaining)
    }
    for(const s of sessions.values()) for(const {item,left} of s.items) {
      const covered=vector(item).map((n,i)=>n-left[i])
      add(item,'pending',covered)
      // A partial token adjustment is not another complete API request.
      add(item,'extra',left,total(covered)?0:1)
    }
  }
  const records=[],covered=new Map()
  for(const row of native??[]) {
    if(row.at>now) continue
    const q=Math.floor(row.at/quarter),model=modelName(row.model)
    const route=evidence.get(row),replaced=!!route && route!=='conflict'
    records.push({q,model,state:'native',requests:1,replaced,route,
      input:row.input,output:row.output+(row.reasoning??0),cacheRead:row.cache_read,
      cacheWrite:row.cache_write,cacheWrite1h:row.cache_write_1h??0,cost:row.cost})
    if(!replaced) continue
    // Opaque grouping keys only. Never persist paths, agent names or session IDs.
    const agent=id(row.agent_id),project=id(row.project)
    const key=[q,model,agent,project,row.cost!=null].join('|')
    if(!covered.has(key)) covered.set(key,{q,model,agent,project,state:'covered',requests:0,
      input:0,output:0,reasoning:0,cacheRead:0,cacheWrite:0,cacheWrite1h:0,turns:0,cost:null})
    const b=covered.get(key)
    b.requests++; b.turns+=row.turn??0
    b.input+=row.input; b.output+=row.output; b.reasoning+=row.reasoning??0
    b.cacheRead+=row.cache_read; b.cacheWrite+=row.cache_write; b.cacheWrite1h+=row.cache_write_1h??0
    if(row.cost!=null) b.cost=(b.cost??0)+row.cost
  }
  return {version:2,writtenAt:now,db:native!==null,repeats,records,covered:[...covered.values()],buckets:[...buckets.values()]}
}

function lowerBound(rows,at) {
  let lo=0, hi=rows.length
  while(lo<hi) {
    const mid=(lo+hi)>>>1
    if(rows[mid].at<at) lo=mid+1
    else hi=mid
  }
  return lo
}

export function usageReader(log=join(homedir(),'.config','novadesk','usage.jsonl'),db,origin,
  hostsFile=!db && process.env.APPDATA ? join(process.env.APPDATA,'Kettu','remote','hosts.json') : null) {
  const read=logReader(log)
  const reader=async (now=Date.now(),remote,maxAge) => {
    const {rows,skipped,truncated}=await read()
    let native=null
    try { native=await nativeUsage(db??join(process.env.APPDATA,'Kettu','state','usage.db')) } catch {}
    // A size cap can cut off the oldest day. Later days still have route
    // evidence. A broken line has no reliable date.
    const reliableFrom=skipped?Infinity:truncated&&rows.length?new Date(rows[0].at).setHours(24,0,0,0):0
    const hints=native && origin?await routeHints(origin).catch(()=>({})):{}
    const {index,devices}=await pairedDevices(hostsFile,now)
    await applyComparisons(devices,hostsFile,now,remote,maxAge)
    const snapshot=reconcile(rows,native,now,reliableFrom,hints,index)
    if(snapshot.buckets.length>40000) throw Error('usage snapshot too large')
    const endpoints=Object.fromEntries(Object.entries(hints).map(([agent,h])=>[agent,h.kind]))
    return {...snapshot,skipped,truncated,endpoints,devices}
  }
  reader.remote=async(snapshot,remote,maxAge)=>{
    const devices=snapshot.devices.map(({comparison,comparisons,...device})=>device)
    await applyComparisons(devices,hostsFile,Date.now(),remote,maxAge)
    return {...snapshot,devices}
  }
  return reader
}

async function applyComparisons(devices,hostsFile,now,remote,maxAge=105000) {
  if(!remote || !Number.isSafeInteger(remote.writtenAt) || now<remote.writtenAt ||
     now-remote.writtenAt>maxAge || !devices.length) return
  const end=new Date(now).setHours(24,0,0,0)
  const previous=await pairedDevices(hostsFile,remote.writtenAt)
  const ranges=Array.isArray(remote.ranges)?remote.ranges.slice(0,4):[remote]
  for(const range of ranges) {
    if(!range || range.to!==end || !Array.isArray(range.devices)) continue
    const period=[1,7,30,90].find(n=>new Date(end).setDate(new Date(end).getDate()-n)===range.from)
    if(!period) continue
    for(const device of devices) {
      const peer=previous.devices.find(d=>d.key===device.key)?.peer
      const match=peer && range.devices.find(d=>d?.peer===peer)
      const rows=match?.rows
      if(!Array.isArray(rows) || rows.length>2000 || !rows.every(r=>Array.isArray(r) &&
        r.length===4 && modelName(r[0])===r[0] && r.slice(1).every(n=>Number.isSafeInteger(n)&&n>=0))) continue
      const item={period,rows,at:remote.writtenAt,overlaps:match.overlaps}
      ;(device.comparisons??=[]).push(item)
      if(!device.comparison || period>device.comparison.period) device.comparison=item
    }
  }
}
