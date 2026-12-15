import { chartAssets } from '../adapter/usage-build.mjs'
import { readFile } from 'node:fs/promises'
import { archive, identify, sha } from '../adapter/archive.mjs'

// Parse data only. Never import or evaluate Kettu code. Unknown builds keep token totals.
export function priceReader(adapter) {
  let cached, hash
  return async () => {
    try {
      const info=await adapter.status()
      const files=info.experimental && /^worker-[\w-]+\.js$/.test(info.worker)
        ? {worker:info.worker} : chartAssets[identify(info.hash)?.version]
      if(!info.file || !files) return {}
      if(hash===info.hash) return cached
      const bytes=await readFile(info.file)
      if(sha(bytes)!==info.hash) return {}
      const worker=archive(bytes).bytes('out/main/chunks/'+files.worker).toString()
      const pos=worker.indexOf('var prices_default =')
      const start=worker.indexOf('JSON.parse(',pos)+11
      const end=worker.indexOf('")',start)+1
      if(pos<0 || start<pos || end<=start) return {}
      const models=JSON.parse(JSON.parse(worker.slice(start,end)))
      const asOf=worker.slice(pos,start).match(/asOf:\s*"([\d-]+)"/)?.[1]
      if(!models || !asOf) return {}
      hash=info.hash
      cached={models,asOf}
      return cached
    } catch { return {} }
  }
}

function rates(model,models) {
  if(!models) return null
  const name=Object.hasOwn(models,model)?model:model.replace(/-\d{8}$/,'')
  const p=Object.hasOwn(models,name)?models[name]:null
  if(!p) return null
  const rate={input:p.input,output:p.output,read:p.cacheRead,write:p.cacheWrite,write1h:p.cacheWrite1h??p.cacheWrite}
  return Object.values(rate).every(v=>Number.isFinite(v)&&v>=0)?rate:null
}

function cost(b,p) {
  if(!p) return Number.isFinite(b.cost)?b.cost:null
  return b.input*p.input+b.output*p.output+b.cacheRead*p.read+
    (b.cacheWrite-b.cacheWrite1h)*p.write+b.cacheWrite1h*p.write1h
}

function totals() {
  return {tokens:0,requests:0,input:0,output:0,read:0,write:0,write1h:0,cost:0,unpriced:0}
}
function group() {
  return {native:totals(),novadesk:totals(),direct:totals(),gateway:totals(),smart:totals(),
    extra:totals(),matched:totals(),pending:totals(),linked:totals()}
}
function add(t,b,tokens,usd) {
  t.tokens+=tokens
  t.requests+=b.requests
  t.input+=b.input
  t.output+=b.output
  t.read+=b.cacheRead
  t.write+=b.cacheWrite
  t.write1h+=b.cacheWrite1h
  if(usd===null) t.unpriced+=tokens
  else t.cost+=usd
}
const dayKey=d=>d.getFullYear()*10000+(d.getMonth()+1)*100+d.getDate()

// The same model shares a series across suppliers. Keep the host evidence
// until Kettu has selected a computer and reconciled its remote summary.
export function chartBuckets(result,mode) {
  if(mode==='novadesk') return result.buckets.map(b=>b.state==='linked'?{...b,state:'extra'}:b)
  return [...result.buckets.filter(b=>b.state!=='pending'),...result.covered]
}

// Rebind desktop deductions to this snapshot. Never reuse an index from a
// prior refresh. A changed bucket must wait for a new desktop comparison.
export function androidAdjustments(buckets,comparisons) {
  const keys=new Map(), result=[]
  buckets.forEach((b,i)=>{
    if(b.local!==false || b.state!=='extra') return
    const key=JSON.stringify([b.q,b.model,b.requests,b.input,b.output,b.cacheRead,b.cacheWrite,b.cacheWrite1h])
    if(!keys.has(key)) keys.set(key,[])
    keys.get(key).push(i)
  })
  for(const comparison of comparisons) {
    if(!Array.isArray(comparison?.overlaps) || comparison.overlaps.length>4000) continue
    for(const item of comparison.overlaps) {
      if(!Array.isArray(item) || item.length!==12) continue
      const rest=item.slice(8)
      if(!rest.every((n,i)=>Number.isSafeInteger(n)&&n>=0&&n<=item[3+i]) ||
         !rest.some((n,i)=>n<item[3+i])) continue
      const index=keys.get(JSON.stringify(item.slice(0,8)))?.pop()
      if(index!==undefined) result.push([index,...rest])
    }
  }
  return result
}

// The desktop sends one model summary per computer. Keep its three numbers
// together, even if the address-only gateway log has moved on since then.
export function remoteTotals(rows) {
  const models=new Map()
  const total={native:0,novadesk:0,smart:0,overlap:0,added:0}
  for(const [model,native,novadesk,smart] of rows) {
    if(![native,novadesk,smart].every(n=>Number.isSafeInteger(n)&&n>=0) ||
       smart<Math.max(native,novadesk) || smart>native+novadesk) return null
    const key=model.toLowerCase()
    const item=models.get(key)??{model:key,native:0,novadesk:0,smart:0,overlap:0,added:0}
    const fields={native,novadesk,smart,overlap:native+novadesk-smart,added:smart-native}
    for(const k of Object.keys(total)) {
      item[k]+=fields[k]
      total[k]+=fields[k]
      if(!Number.isSafeInteger(total[k])) return null
    }
    models.set(key,item)
  }
  return {total,models:[...models.values()]}
}

// The root already contains the entire gateway. Only the remote native
// surplus is missing from smart, while native needs the whole remote total.
// Keep partial metrics explicit: no fake timestamps, fees or request counts.
function includeComputers(all) {
  const remotes=all.devices.filter(d=>d.remote)
  for(const [days,period] of Object.entries(all.periods)) {
    const byModel=new Map(period.models.map(row=>[row.model,row]))
    const info=period.remoteInfo={devices:remotes.length,received:0,native:0,overlap:0,extra:0,oldest:null}
    for(const device of remotes) {
      const check=device.periods[days].comparison
      if(!check) continue
      // A changed or truncated gateway history can invalidate an older
      // comparison. Do not apply deductions against unrelated traffic.
      if(check.models.some(r=>r.overlap>((byModel.get(r.model)?.extra.tokens??0)-
          (byModel.get(r.model)?.remoteOverlap??0)))) continue
      info.received++
      info.oldest=Math.min(info.oldest??check.at,check.at)
      for(const r of check.models) {
        if(!r.native) continue
        const extra=r.native-r.overlap
        info.native+=r.native
        info.overlap+=r.overlap
        info.extra+=extra
        if(!byModel.has(r.model)) {
          const row={model:r.model,rates:null,...group()}
          byModel.set(r.model,row)
          period.models.push(row)
        }
        for(const g of [period.overall,byModel.get(r.model)]) {
          g.remoteOverlap=(g.remoteOverlap??0)+r.overlap
          for(const key of ['native','smart','direct']) {
            const delta=key==='native'?r.native:extra
            g[key].tokens+=delta
            g[key].remoteTokens=(g[key].remoteTokens??0)+delta
          }
        }
      }
    }
  }
}

export function usageOverview(snapshot,prices={}) {
  const all=overview(snapshot,prices)
  if(!snapshot.devices?.length) return all
  const local=[],byPeer=new Map()
  for(const b of snapshot.buckets) {
    if(b.local || ['matched','linked'].includes(b.state)) local.push(b)
    else if(b.peer) {
      if(!byPeer.has(b.peer)) byPeer.set(b.peer,[])
      byPeer.get(b.peer).push(b)
    }
  }
  all.devices=[{key:'local',name:'这台电脑',...overview({...snapshot,buckets:local},prices)}]
  for(const {key,name,peer,comparison,comparisons} of snapshot.devices) {
    const buckets=byPeer.get(peer)??[]
    // Native remote turns do not live in the local usage database.
    const remote=overview({...snapshot,records:[],db:false,buckets,endpoints:{}},prices)
    for(const item of comparisons??(comparison?[comparison]:[])) {
      const summary=remoteTotals(item.rows)
      if(summary) remote.periods[item.period].comparison={...summary,at:item.at}
    }
    all.devices.push({key,name,remote:true,...remote})
  }
  // Only freshly validated matches; the service can still display historical
  // values in a device's own view after it has gone offline.
  includeComputers(all)
  return all
}

function overview(snapshot,prices) {
  const periods={}
  const pricesByModel=new Map()
  const rows=[...snapshot.records,...snapshot.buckets].map(b=>{
    const time=new Date(b.q*900000)
    if(!pricesByModel.has(b.model)) pricesByModel.set(b.model,rates(b.model,prices.models))
    return {b,day:dayKey(time),hour:time.getHours(),usd:cost(b,pricesByModel.get(b.model)),
      tokens:b.input+b.output+b.cacheRead+b.cacheWrite}
  })
  for(const days of [1,7,30,90]) {
    const d=new Date(snapshot.writtenAt)
    const labels=[],positions=new Map()
    for(let i=days-1;i>=0;i--) {
      const date=new Date(d.getFullYear(),d.getMonth(),d.getDate()-i)
      positions.set(dayKey(date),labels.length)
      if(days>1) labels.push((date.getMonth()+1)+'/'+date.getDate())
    }
    if(days===1) for(let h=0;h<24;h++) labels.push(String(h).padStart(2,'0')+':00')
    const models=new Map()
    const overall=group()
    const routes={address:0,logs:0,conflict:0}
    const points=labels.map(label=>({label,native:0,novadesk:0,direct:0,gateway:0}))
    for(const {b,day,hour,usd,tokens} of rows) {
      if(!positions.has(day)) continue
      const point=points[days===1?hour:positions.get(day)]
      const source=b.state==='native'?'native':'novadesk'
      if(source==='native') {
        if(b.replaced) routes[b.route==='address'?'address':'logs']++
        else if(b.route==='conflict') routes.conflict++
      }
      const retained=source==='native'?!b.replaced:b.state!=='pending'
      const side=source==='native'?'direct':'gateway'
      if(!models.has(b.model)) models.set(b.model,group())
      for(const g of [overall,models.get(b.model)]) {
        add(g[source],b,tokens,usd)
        if(source==='novadesk') add(g[b.state],b,tokens,usd)
        if(retained) {
          add(g[side],b,tokens,usd)
          add(g.smart,b,tokens,usd)
        }
      }
      point[source]+=tokens
      if(retained) point[side]+=tokens
    }
    periods[days]={overall,points,routes,
      models:[...models].map(([model,g])=>({model,rates:pricesByModel.get(model),...g}))}
  }
  return {periods,db:snapshot.db,endpoints:snapshot.endpoints,limited:!!(snapshot.truncated||snapshot.skipped),
    writtenAt:snapshot.writtenAt,pricesAsOf:prices.asOf}
}
