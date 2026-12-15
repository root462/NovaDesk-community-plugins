import {lstat,readFile} from 'node:fs/promises'
import {homedir} from 'node:os'
import {join} from 'node:path'

// Never contact configured endpoints. Return only a classification and time,
// not the URL, provider name, headers or authentication settings.
function classify(raw,origin) {
  try {
    const url=new URL(raw), gateway=new URL(origin)
    if(!['http:','https:'].includes(url.protocol) || url.username || url.password) return 'unknown'
    const local=['localhost','127.0.0.1','[::1]'].includes(url.hostname)
    return local && url.protocol===gateway.protocol && url.port===gateway.port?'novadesk':'other'
  } catch { return 'unknown' }
}

async function config(file,parse=JSON.parse) {
  try {
    const stat=await lstat(file)
    if(!stat.isFile() || stat.size>2097152) return null
    const data=parse((await readFile(file,'utf8')).replace(/^\uFEFF/,''))
    return {data,mtime:stat.mtimeMs}
  } catch { return null }
}

// NovaDesk runs Bun. Standalone Node supports common quoted TOML settings and
// declines ambiguous assignments instead of guessing an endpoint.
function parseToml(text) {
  if(globalThis.Bun?.TOML?.parse) return Bun.TOML.parse(text)
  if(/"""|'''/.test(text)) throw Error('multiline')
  const obj=Object.create(null)
  let table=obj
  for(const line of text.split(/\r?\n/)) {
    if(/^\s*\[/.test(line)) {
      const name=line.match(/^\s*\[([\w.-]+)\]\s*(?:#.*)?$/)?.[1]
      if(!name && /^\s*\[\s*(profiles|model_providers)\b/.test(line)) throw Error('unsupported table')
      table=name?name.split('.').reduce((o,k)=>o[k]??=Object.create(null),obj):null
      continue
    }
    if(!table || !/^\s*(?:profile|openai_base_url|model_provider|base_url)\s*=/.test(line)) continue
    const match=line.match(/^\s*(\w+)\s*=\s*("[^"\\]*"|'[^']*')\s*(?:#.*)?$/)
    if(!match || Object.hasOwn(table,match[1])) throw Error('ambiguous endpoint')
    table[match[1]]=match[2].slice(1,-1)
  }
  return obj
}

function codexBase(data) {
  const profile=data.profile?data.profiles?.[data.profile]:data
  if(!profile) return
  const key=profile.model_provider??data.model_provider??'openai'
  const url=data.model_providers?.[key]?.base_url
  return key==='openai'?profile.openai_base_url??data.openai_base_url??url:url
}

export async function routeHints(origin,{home=homedir(),appData=process.env.APPDATA}={}) {
  if(!appData) return {}
  const state=join(appData,'Kettu','state')
  const choices=await config(join(state,'agent-providers.json'))
  if(!choices || choices.data?.version!==1) return {}
  const hints={}
  let providers
  for(const agent of ['codex','claude-code']) {
    const choice=choices.data.agents?.[agent]?.defaultSelection
    if(!choice) continue
    let raw,modified=choices.mtime
    if(choice.kind==='provider') {
      providers??=await config(join(state,'providers.json'))
      const list=providers?.data?.providers
      if(!Array.isArray(list)) continue
      const item=list.find(p=>p?.id===choice.providerId)
      raw=item?.endpoints?.[agent==='codex'?'responses':'anthropic']
      modified=Math.max(modified,providers.mtime)
    } else if(choice.kind==='official') {
      const cli=agent==='codex'
        ?await config(join(home,'.codex','config.toml'),parseToml)
        :await config(join(home,'.claude','settings.json'))
      if(!cli?.data) continue
      raw=agent==='codex'?codexBase(cli.data):cli.data.env?.ANTHROPIC_BASE_URL
      modified=Math.max(modified,cli.mtime)
    }
    const kind=classify(raw,origin)
    if(kind!=='unknown') hints[agent]={kind,modified}
  }
  return hints
}
