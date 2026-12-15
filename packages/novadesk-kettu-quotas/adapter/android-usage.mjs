// Only called for the existing paired Android usage.summary reply. Leave
// other requests, failures, agents and the underlying database untouched.
export async function androidUsageReply(session,data,query) {
  try {
    if(session.device?.kind!=='android' || query?.scope!=='computer' || query.project!=null ||
       query.model!=null || !Array.isArray(query.dayStarts) || query.dayStarts.length<2 ||
       query.dayStarts.length>10000 || !query.dayStarts.every(Number.isSafeInteger) ||
       !Number.isSafeInteger(query.from) || !Number.isSafeInteger(query.to) || query.from>=query.to ||
       (query.clock && (!Array.isArray(query.clock.zones)||query.clock.zones.length>1024))) return data
    const snapshot=await readNovaDeskUsage()
    if(!snapshot) return data
    // The client queries hosts separately and does not send its host filter.
    // Full gateway reporting therefore requires a separate, explicit grant.
    if(snapshot.androidAll!==true) {
      snapshot.buckets=snapshot.buckets.filter(b=>b.local===true ||
        ['covered','matched','linked'].includes(b.state))
    } else if(snapshot.mode==='smart') {
      for(const [index,input,output,cacheRead,cacheWrite] of snapshot.androidRest??[]) {
        const b=snapshot.buckets[index]
        if(!Number.isSafeInteger(index)||!b||b.local!==false||b.state!=='extra'||
          ![input,output,cacheRead,cacheWrite].every((v,i)=>Number.isSafeInteger(v)&&v>=0&&
            v<=[b.input,b.output,b.cacheRead,b.cacheWrite][i])) return data
        snapshot.buckets[index]=input+output+cacheRead+cacheWrite?
          {...b,input,output,cacheRead,cacheWrite,cacheWrite1h:Math.min(cacheWrite,b.cacheWrite1h),requests:0}:null
      }
      snapshot.buckets=snapshot.buckets.filter(Boolean)
    }
    const native=data.result
    snapshot.agentKeys=await novadeskAgentKeys(native)
    snapshot.projectKeys=await novadeskProjectKeys(native)
    const {summary,info}=novadeskSummary(snapshot,query,snapshot.mode,native,novadeskPrices)
    if(snapshot.mode==='novadesk') return {...data,result:summary}
    if(info.blocked || summary.first==null) return data
    const covered=novadeskSummary(snapshot,query,'smart',native,novadeskPrices,true).summary
    const result=await novadeskRemainder(native,covered)
    // One row per agent and dimension, including when this client also
    // has direct Kettu calls in the same day, project, model or hour.
    for(const [key,field] of [['models','model'],['days','day'],['projects','project'],['clock','hour']]) {
      const grouped=new Map()
      for(const row of [...result[key],...summary[key]]) {
        const id=JSON.stringify([row.agentId,row[field],row.scratch??false])
        const prior=grouped.get(id)
        if(!prior) { grouped.set(id,{...row});continue }
        for(const k of ['input','output','reasoning','cacheRead','cacheWrite','requests','turns','unpricedTokens','cacheSaved','cost'])
          if(row[k]!=null) prior[k]=(prior[k]??0)+row[k]
      }
      result[key]=[...grouped.values()]
    }
    result.agents=[...new Set([...native.agents,...summary.agents])]
    result.sources={...summary.sources,...native.sources}
    result.first=native.first==null?summary.first:Math.min(native.first,summary.first)
    return {...data,result}
  } catch { return data }
}
