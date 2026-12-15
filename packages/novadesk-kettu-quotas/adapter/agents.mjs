// Only known client identifiers may leave the gateway log. In particular,
// never use a model, provider, account name or arbitrary user-agent as an ID.
export function usageClient(value) {
  if(typeof value!=='string') return ''
  const name=value.trim().toLowerCase()
  if(name==='claude') return 'claude-code'
  if(name==='gemini-cli') return 'gemini'
  return ['codex','claude-code','opencode','pi','antigravity','gemini','grok','cursor',
    'copilot','cline','qwen','kimi','t3code','claude-desktop'].includes(name)?name:''
}

// Resolve a profile only against IDs already present in the native response.
export async function novadeskAgentKeys(native) {
  const keys=new Map()
  await Promise.all((native.agents??[]).map(async name=>{
    if(typeof name!=='string'||!usageClient(name.split('~')[0])) return
    const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(name.trim()))
    const key=Array.from(new Uint8Array(bytes,0,16),x=>x.toString(16).padStart(2,'0')).join('')
    keys.set(key,name)
  }))
  return keys
}

export function novadeskAgentId(snapshot,b) {
  const profile=snapshot.agentKeys?.get(b.profile)
  const owner=snapshot.owners?.get(b)?.agent
  const client=usageClient(b.client)||usageClient(b.clientAgent)||usageClient(owner?.split('~')[0])
  if(profile && usageClient(profile.split('~')[0])===client) return profile
  if(client==='claude-desktop') return 'Claude Desktop'
  if(client==='t3code') return 'T3 Code'
  return client||'未识别客户端'
}
