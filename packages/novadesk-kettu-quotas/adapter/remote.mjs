// Injected into the desktop main process on verified builds only. Persist a
// bounded projection in the plugin's directory, never raw IPC arguments.
export async function saveRemoteUsage(_ctx,value) {
  try {
    const fs=require('node:fs/promises'), {join}=require('node:path')
    const dir=join(require('node:os').homedir(),'.config','novadesk-kettu-quotas')
    const {writtenAt}=value
    const all=value.ranges??[value]
    if(!Array.isArray(all) || !all.length || all.length>4) return
    const prefs=JSON.parse(await fs.readFile(join(dir,'preferences.json'),'utf8'))
    if(prefs.usage!==true) return
    const maxAge=Math.max(105000,Math.min(86400,Number(prefs.syncSeconds)||15)*1000+45000)
    const ranges=[]
    for(const {from,to,devices} of all) {
      const now=Date.now()
      if(![writtenAt,from,to].every(Number.isSafeInteger) || writtenAt>now+5000 || writtenAt<now-maxAge ||
          from>=to || from>now || to<=now || to-from>91*86400000 ||
          !Array.isArray(devices) || !devices.length || devices.length>128) return
      const clean=[]
      let count=0
      for(const {peer,rows,overlaps} of devices) {
        if(typeof peer!=='string'||!/^[a-f0-9]{32}$/.test(peer)||!Array.isArray(rows)||(count+=rows.length)>2000) return
        const items=[]
        for(const [model,native,gateway,smart] of rows) {
          if(typeof model!=='string'||!/^[\w./:+-]{1,128}$/.test(model)||
             ![native,gateway,smart].every(n=>Number.isSafeInteger(n)&&n>=0) ||
             smart<native || smart>native+gateway) return
          items.push([model,native,gateway,smart])
        }
        const adjustments=[]
        if(Array.isArray(overlaps)) {
          if((count+=overlaps.length)>4000) return
          for(const item of overlaps) {
            if(!Array.isArray(item)||item.length!==12) return
            const [q,model,...values]=item
            if(!Number.isSafeInteger(q)||q*900000<from||q*900000>=to||
               typeof model!=='string'||!/^[\w./:+-]{1,128}$/.test(model)||
               !values.every(n=>Number.isSafeInteger(n)&&n>=0)||
               values.slice(6).some((n,i)=>n>values[i+1])) return
            adjustments.push([q,model,...values])
          }
        }
        clean.push({peer,rows:items,overlaps:adjustments})
      }
      ranges.push({from,to,devices:clean})
    }
    const file=join(dir,'remote-usage.json')
    const tmp=file+'.'+require('node:crypto').randomUUID()
    try {
      await fs.writeFile(tmp,JSON.stringify(value.ranges?{writtenAt,ranges}:{writtenAt,...ranges[0]}),{flag:'wx',mode:0o600})
      await fs.rename(tmp,file)
    } finally { await fs.unlink(tmp).catch(()=>{}) }
  } catch { /* Optional preview must never affect the chart. */ }
}

// Project only model counters from each verified device summary. No
// project, agent, provider, address, host ID or session metadata in the IPC.
export function novadeskRemotePreview(snapshot,query,replies,background=false) {
  if((!background && (!query.clock || window.kettu.novadeskRevision)) || query.model!=null || query.project!=null || !snapshot.peers.size) return
  const devices=[]
  const tokens=r=>r.input+r.output+(r.reasoning??0)+r.cacheRead+r.cacheWrite
  for(const [peer,host] of snapshot.peers) {
    const native=replies.get(host)
    if(!native) continue
    const table=new Map()
    function row(model) {
      const key=model.toLowerCase()
      if(!table.has(key)) table.set(key,[key,0,0,0])
      return table.get(key)
    }
    for(const r of native.models) {
      const v=row(r.model)
      v[1]+=tokens(r)
      v[3]+=tokens(r)
    }
    const buckets=snapshot.buckets.filter(b=>snapshot.owners.get(b)?.host===host &&
      b.q*900000>=query.from && b.q*900000<query.to)
    for(const b of buckets) row(b.model)[2]+=tokens(b)
    const overlaps=[]
    const onOverlap=(b,r)=>snapshot.androidUsage && snapshot.androidAll && snapshot.mode==='smart' &&
      b.local===false && overlaps.push([b.q,b.model,b.requests,b.input,b.output,b.cacheRead,b.cacheWrite,
      b.cacheWrite1h,r.input,r.output,r.cacheRead,r.cacheWrite])
    const distinct=novadeskDistinct({...snapshot,buckets,onOverlap},query,new Map([[host,native]]))
    for(const b of distinct.buckets) if(b.state!=='pending') row(b.model)[3]+=tokens(b)
    devices.push({peer,rows:[...table.values()],overlaps})
  }
  if(background) return devices.length?{from:query.from,to:query.to,devices}:null
  if(devices.length) window.kettu.novadeskRemoteUsage({
    writtenAt:snapshot.writtenAt,from:query.from,to:query.to,devices
  }).catch(()=>{})
}
