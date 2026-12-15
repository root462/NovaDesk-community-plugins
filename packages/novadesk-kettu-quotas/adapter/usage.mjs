import {novadeskAgentId} from './agents.mjs'
import {novadeskProject} from './projects.mjs'

// Copied into the verified main process. No parameters or arbitrary paths.
export async function readNovaDeskUsage() {
  try {
    const fs=require('node:fs/promises')
    const {join}=require('node:path')
    const root=join(require('node:os').homedir(),'.config','novadesk-kettu-quotas')
    async function load(file,max) {
      const path=join(root,file), stat=await fs.lstat(path)
      if(!stat.isFile() || stat.size>max) throw Error()
      return JSON.parse(await fs.readFile(path,'utf8'))
    }
    const prefs=await load('preferences.json',131072)
    if(prefs.usage!==true || prefs.chartMode==='native') return null
    const s=await load('chart-data.json',8000000)
    if(!['smart','novadesk'].includes(s.mode) || s.mode!==(prefs.chartMode??'smart')) return null
    if(s.mode==='smart' && s.db!==true) return null
    const age=Date.now()-s.writtenAt
    if(!Number.isSafeInteger(s.writtenAt) || s.version!==(s.mode==='smart'?2:1) || !Number.isFinite(age) || age< -5000 || age>105000 ||
        !Array.isArray(s.buckets) || s.buckets.length>40000) return null
    for(const b of s.buckets) {
      if(b.local!==undefined && typeof b.local!=='boolean') return null
      if(b.peer!==undefined && (b.local!==false || !['extra','pending'].includes(b.state) ||
          typeof b.peer!=='string' || !/^[a-f0-9]{32}$/.test(b.peer) ||
          !['','codex','claude-code','t3code','claude-desktop','antigravity','opencode'].includes(b.clientAgent))) return null
      if(b.candidate!==undefined && (!['extra','pending'].includes(b.state)||typeof b.candidate!=='string'||!/^[a-f0-9]{32}$/.test(b.candidate))) return null
      if(b.state==='covered') {
        if(s.mode!=='smart'|| !/^[a-f0-9]{32}$/.test(b.agent) || (b.project!==''&&!/^[a-f0-9]{32}$/.test(b.project)) ||
            ![b.reasoning,b.turns].every(n=>Number.isSafeInteger(n)&&n>=0) ||
            !(b.cost===null || (Number.isFinite(b.cost)&&b.cost>=0))) return null
      } else if(!['extra','matched','linked','pending'].includes(b.state) || (s.mode==='smart'&&b.state==='pending')) return null
      if(typeof b.model!=='string' || !/^[\w./:+-]{1,128}$/.test(b.model) ||
          ![b.q,b.input,b.output,b.cacheRead,b.cacheWrite,b.cacheWrite1h,b.requests]
            .every(n=>Number.isSafeInteger(n) && n>=0) || b.cacheWrite1h>b.cacheWrite ||
          b.q>Math.floor(s.writtenAt/900000)) return null
    }
    return s
  } catch { return null }
}

// Aggregate the very same buckets for trends, comparisons, model/project and clock queries.
export function novadeskSummary(snapshot,query,mode,native,prices,covered=false) {
  const step=900000
  const days=new Map(), models=new Map(), projects=new Map(), clock=new Map()
  const info={matched:0,pending:0,extra:0,linked:0,covered:0,added:0,tokens:0,db:snapshot.db,
    limited:!!(snapshot.truncated||snapshot.skipped),writtenAt:snapshot.writtenAt}
  let first=null
  const agents=new Set()
  const bounds=query.dayStarts.map(t=>Math.floor(t/step))
  function group(map,agentId,key,labels,part) {
    key=agentId+'|'+key
    let row=map.get(key)
    if(!row) { map.set(key,{agentId,...labels,...part}); return }
    for(const name of Object.keys(part)) {
      if(part[name]!==null) row[name]=(row[name]??0)+part[name]
    }
  }
  // A remote response already went through per-host overlap accounting.
  // The local DB does not include local external logs, so keep that guard.
  const logs=snapshot.target==null && Object.values(native.sources).includes('log')
  info.blocked=mode==='smart' && (!snapshot.db || logs)
  for(const b of snapshot.buckets) {
    if((b.state==='covered')!==covered) continue
    const agentId=covered?b.agent:novadeskAgentId(snapshot,b)
    const at=b.q*step
    const include=mode==='novadesk' || (b.state!=='pending' && !info.blocked)
    if(include && (first===null || first>at)) first=at
    if((query.model!=null && query.model!==b.model) || (query.project!=null && query.project!=='')) continue
    const within=b.q>=Math.floor(query.from/step) && b.q<Math.floor(query.to/step)
    if(within) info[b.state]+=b.requests
    if(!include) continue
    agents.add(agentId)
    const {model,input,output,cacheRead,cacheWrite,cacheWrite1h,requests}=b
    const name=Object.hasOwn(prices,model)?model:model.replace(/-\d{8}$/,'')
    const p=Object.hasOwn(prices,name)?prices[name]:null
    const reasoning=covered?b.reasoning:0,reported=covered&&b.cost!==null
    const total=input+output+reasoning+cacheRead+cacheWrite
    const part={input,output,cacheRead,cacheWrite,reasoning,requests,turns:covered?b.turns:0,
      cost:reported?b.cost:p?input*p.input+(output+reasoning)*p.output+cacheRead*p.cacheRead+
        (cacheWrite-cacheWrite1h)*p.cacheWrite+cacheWrite1h*(p.cacheWrite1h??p.cacheWrite):null,
      unpricedTokens:p||reported?0:total,cacheSaved:p?cacheRead*(p.input-p.cacheRead):0}
    if(within) {
      info.added+=requests
      info.tokens+=total
      group(models,agentId,model,{model},part)
      const label=novadeskProject(snapshot,b,covered)
      group(projects,agentId,JSON.stringify(label.project),label,part)
    }
    if(b.q>=bounds[0] && b.q<bounds.at(-1)) {
      let lo=0,hi=bounds.length-1
      while(hi-lo>1) {
        const mid=(lo+hi)>>>1
        if(bounds[mid]<=b.q) lo=mid
        else hi=mid
      }
      group(days,agentId,lo,{day:lo},part)
    }
    const c=query.clock
    if(c && b.q>=Math.floor(c.from/step) && b.q<Math.floor(c.to/step)) {
      const zone=c.zones.findLast(z=>Math.floor(z.from/step)<=b.q)
      if(zone) {
        const hour=Math.floor(((b.q+Math.trunc(zone.offset/15))%96)/4)
        group(clock,agentId,hour,{hour},part)
      }
    }
  }
  return {info,summary:{first,days:[...days.values()],models:[...models.values()],
    projects:[...projects.values()],clock:[...clock.values()],sources:Object.fromEntries([...agents].map(id=>[id,'log'])),
    agents:[...agents],pricesAsOf:native.pricesAsOf}}
}
