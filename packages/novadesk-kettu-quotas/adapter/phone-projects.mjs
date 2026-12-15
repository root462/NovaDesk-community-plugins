// Each function is embedded only where it runs. The link table (including
// Kettu paths) never leaves the renderer. Only labels for actual gateway
// buckets cross the local process boundary, keyed by this snapshot.
export function novadeskSafeLabel(name) {
  return typeof name==='string' && name.length>0 && name.length<=180 &&
    name===name.trim() && name!=='.' && name!=='..' &&
    !/[/\\:\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(name)
}

export async function novadeskPhoneLabels(ctx) {
  if(!ctx.androidProjects || !ctx.androidUsage || ctx.previewOnly) return
  const keys=await novadeskProjectKeys({projects:[]},ctx.links)
  const labels=new Map()
  for(const b of ctx.buckets) {
    if(b.state==='covered' || !(b.projectKey||b.candidate)) continue
    const key=b.projectKey??('session:'+b.candidate)
    const row=keys.get(key)
    if(!row || row.scratch) continue
    const name=row.project.replace(/[/\\]+$/,'').split(/[/\\]/).pop().trim()
    if(novadeskSafeLabel(name)) labels.set(key,name)
  }
  await window.kettu.novadeskPhoneProjects({writtenAt:ctx.writtenAt,rows:[...labels]})
}

export function novadeskRelayProjects(_ctx,value) {
  if(!value || !Number.isSafeInteger(value.writtenAt) ||
      !Array.isArray(value.rows) || value.rows.length>40000) return
  const rows=[]
  const seen=new Set()
  for(const pair of value.rows) {
    if(!Array.isArray(pair)||pair.length!==2) return
    const [key,name]=pair
    if(typeof key!=='string'||!/^(session:)?[a-f0-9]{32}$/.test(key)||
        seen.has(key)||!novadeskSafeLabel(name)) return
    seen.add(key)
    rows.push([key,name])
  }
  novadeskForwardNames?.({type:'novadesk:phone-projects',writtenAt:value.writtenAt,rows})
}

export function novadeskLabelCache() {
  let latest
  const waiting=new Set()
  return {
    receive(message) {
      if(latest && latest.writtenAt>message.writtenAt) return
      latest=message
      for(const done of waiting) done()
    },
    async apply(snapshot) {
      if(!snapshot.androidProjects || !snapshot.androidUsage || snapshot.previewOnly) return
      // The metadata poll may follow the first phone request by up to 1 s.
      if(!latest || latest.writtenAt<snapshot.writtenAt) {
        await new Promise(resolve=>{
          const done=()=>{clearTimeout(timer);waiting.delete(done);resolve()}
          const timer=setTimeout(done,1400)
          waiting.add(done)
        })
      }
      if(latest?.writtenAt!==snapshot.writtenAt) return
      for(const [key,name] of latest.rows) {
        if(!snapshot.projectKeys.has(key) && novadeskSafeLabel(name))
          snapshot.projectKeys.set(key,{project:name,scratch:false})
      }
    }
  }
}
