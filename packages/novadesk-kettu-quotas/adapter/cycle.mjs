// Fixed paths only. Poll metadata, not the gateway or full usage history.
export async function novadeskRevision() {
  const fs=require('node:fs/promises')
  const {join}=require('node:path')
  const dir=join(require('node:os').homedir(),'.config','novadesk-kettu-quotas')
  async function stamp(name) {
    try {
      const st=await fs.lstat(join(dir,name))
      if(st.isFile()) return st.mtimeMs+'-'+st.size
    } catch {}
    return ''
  }
  return Promise.all([stamp('chart-data.json'),stamp('cards.json')])
}

// A single desktop snapshot drives all four comparisons. Kettu's own host
// selection, date range and visible page remain untouched.
export async function novadeskCollect(snapshot,hosts) {
  const end=new Date(snapshot.writtenAt).setHours(24,0,0,0)
  const queries=[1,7,30,90].map(days=>{
    const dayStarts=Array.from({length:days+1},(_,i)=>{
      const d=new Date(end)
      return d.setDate(d.getDate()-days+i)
    })
    return {scope:'computer',from:dayStarts[0],to:end,dayStarts}
  })
  const ranges=await Promise.all(queries.map(async query=>{
    const replies=new Map()
    await Promise.all(hosts.map(async host=>{
      try {
        const reply=await C(host,'usage.summary',query)
        if(Array.isArray(reply?.models) && Array.isArray(reply?.days)) replies.set(host,reply)
      } catch { /* Offline hosts must not clear other devices' results. */ }
    }))
    return novadeskRemotePreview(snapshot,query,replies,true)
  }))
  const current=ranges.filter(Boolean)
  if(current.length) await window.kettu.novadeskRemoteUsage({writtenAt:snapshot.writtenAt,ranges:current})
}

let novadeskStamp, novadeskCardsStamp, novadeskLast, novadeskExpires=0, novadeskReading=false
let novadeskDirty=false, novadeskCollecting=false, novadeskPeers='', novadeskPending
async function novadeskQueue(snapshot,hosts) {
  novadeskPending=snapshot && hosts.length ? {snapshot,hosts} : null
  if(novadeskCollecting) return
  novadeskCollecting=true
  try {
    while(novadeskPending) {
      const job=novadeskPending
      novadeskPending=null
      try {
        const ctx=await novadeskContext(job.hosts,{scope:'computer'},job.snapshot)
        if(ctx) await novadeskCollect(ctx,job.hosts)
      } catch { /* Retry on the next snapshot. */ }
    }
  } finally { novadeskCollecting=false }
}
export async function novadeskTick() {
  if(novadeskReading) return
  novadeskReading=true
  try {
    const [stamp,cards]=await window.kettu.novadeskRevision()
    if(cards!==novadeskCardsStamp) {
      novadeskCardsStamp=cards
      if(!stamp) novadeskDirty=true
      window.dispatchEvent(new Event('novadesk:cards'))
    }
    const hosts=h(m(p.getState()),null).filter(host=>host!==null && H(host))
    const signature=hosts.join('|')
    const changed=stamp!==novadeskStamp || signature!==novadeskPeers
    const expired=novadeskExpires && Date.now()>novadeskExpires
    if(changed || expired) {
      const snapshot=stamp?await window.kettu.novadeskUsage():null
      novadeskStamp=stamp
      if(snapshot?.writtenAt!==novadeskLast || signature!==novadeskPeers) {
        novadeskLast=snapshot?.writtenAt
        novadeskPeers=signature
        novadeskExpires=snapshot?snapshot.writtenAt+Math.max(105000,(snapshot.syncSeconds||15)*1000+45000):0
        novadeskDirty=true
        void novadeskQueue(snapshot,hosts)
      }
    }
    if(novadeskDirty && U && !G && !z.getState().loading && V().length) {
      novadeskDirty=false
      Y()
    }
  } catch { /* Native queries remain available during plugin restarts. */ }
  finally { novadeskReading=false }
}
if(typeof window!=='undefined' && window.kettu?.novadeskRevision && typeof setInterval==='function') {
  setInterval(novadeskTick,1000)
  void novadeskTick()
}
