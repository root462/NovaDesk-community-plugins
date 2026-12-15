// Resolve opaque keys only from Kettu's own data. Android supplies just
// the current native response, never the desktop session cache.
export async function novadeskProjectKeys(native,links,replies) {
  const result=new Map(),local=new Map(),byHost=new Map()
  for(const [host,reply] of replies??[[null,native]]) {
    const rows=new Map()
    byHost.set(host,rows)
    for(const {project,scratch} of reply.projects??[]) {
      if(typeof project!=='string'||!project.trim()) continue
      rows.set(project,{project,scratch:scratch===true})
      if(host===null) local.set(project,rows.get(project))
    }
  }
  for(const [key,owner] of links??[]) {
    if(!owner?.path?.trim()) continue
    const {host,path,scratch}=owner
    const prefix='kettu-host:'+host+':'
    if(path.startsWith('kettu-host:') && (host===null || !path.startsWith(prefix))) continue
    const raw=host===null?path:path.slice(prefix.length)
    if(!raw.trim()) continue
    const rows=byHost.get(host)
    const label=rows?.get(path)??rows?.get(raw)??{project:raw,scratch:scratch===true}
    result.set('session:'+key,label)
    if(host===null && !local.has(path)) local.set(path,label)
  }
  // Coalesce identical rows for different agents. Reject ambiguous
  // normalized paths (for example, trailing whitespace on Linux).
  await Promise.all([...local].map(async ([path,label])=>{
    const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(path.trim()))
    const key=Array.from(new Uint8Array(bytes,0,16),x=>x.toString(16).padStart(2,'0')).join('')
    result.set(key,result.has(key)?null:label)
  }))
  return result
}

export function novadeskProject(snapshot,b,covered) {
  if(covered) return {project:b.project,scratch:false}
  const key=b.projectKey??('session:'+b.candidate)
  return snapshot.projectKeys?.get(key)??{project:null,scratch:false}
}
