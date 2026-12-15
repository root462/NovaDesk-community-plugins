import { createHash } from 'node:crypto'
import { discover, syntax } from './structure.mjs'
import { usageBuild, trialAssets } from './usage-build.mjs'
import { readFileSync } from 'node:fs'

export const sha = buf => createHash('sha256').update(buf).digest('hex')
export const original = '37c70ac4f8b2307a80394f609e8d4ff1d8a6c58a1494530fa387bff7a290b597'
export const previousAdapted = 'c6066849e327ba0d031cbaff0b48fb3e6da769d688d2d6c28febb82370de1602'
export const desktopAdapted = 'fb45ce5caa5ddaf653003cf299390c5900240ae1d0bca2bf1320bea0736f6591'
export const adapted = '26f446d9bbae524b19db7cdd62cb59de96b642fe28c572244fd95be833076d61'

// Recognize exact prior outputs, including local 0.6.x builds on rollback.
// Always rebuild from the matching, verified original, never from these files.
const builds = [
  {version:'0.1.72',
    original:'ca58d489d70eb02e27e3d161f11bdd983a679a26c55dbb34cbaaaf78f51251c6',
    adapted:'e084216c9edba9aeb19e6f1e82adb88eb0369daf55bbb16426ccd95413543f33', previous:[]},
  {version:'0.1.71',
    original:'2274d19095ab2dfcb52b8b629e6647919761e5610688a096c0cdf56555b7ce33',
    adapted:'8449d162161d51c92cc805239592b4c19a461a8670e45721f8ff64e3409bd5d1',
    previous:[]},
  {version:'0.1.70',
    original:'e7369fa4a37ccbb595aceb007eb89922c486a8c5d4cf299e4ae4065d5da227d9',
    adapted:'181a42a557e786b8d6a352b8b85978f7c4ef86b917e7f5e634af223c9572788c',
    previous:[]},
  {version:'0.1.69',
    original:'7a4fbf747ed7ce01fa6fa43df1aea33eebe1edbf337f2319857d2f83f887e0b0',
    adapted:'3da626f34216da3d362f0359eb588e557f1168bbcf029df2a0697cf89b6572ca',
    previous:['e7105b9160bce95a87ab25ea6e9b5208085abfe4d2e6dab069265ec32483ca4c']},
  {version:'0.1.68',
    original:'564d340f2a539c95ce5aaf1c84d6baf171241ebde9f08addbd2d0e64bd8aa669',
    adapted:'c9b63d8871ec95279d8e6dedcfee9f8bcbb5cb0dfb0e31b8d675080ac60a1a8a',
    previous:['629d2c575330f0496cd4e78136fe39d4765b10cb0dd23084248f080608cfcf38',
      '8f41855bea6376e782a0f7d06ae2f0bc092b0c31a8e5ef0e50c1ff5140689690',
      '7b9bd0e95228abf74adf019e8bbeaf4192e18bfe49f85d3a4c402d3f4b9bccd8',
      'de2767260ba2703de62c3c85623bfbcf62325346fd507a4ea6b31b4e7c456dba',
      '39921ebbc270d7b71e628f90ac605f072a12e662bfb89fcca98411ef351e4cf7']},
  {version:'0.1.65', original, adapted, previous:[previousAdapted,desktopAdapted,
    '7284db347bbc59cd68a616332a8cce47934f53e294978c5ac76d66d8b08f79da',
    'b47671b448d5fb6072b3e985a921abc373c3eb3239a59c14d373d8ded9fbf442',
    '4988fc40d57a5827f4d571060376453b5acbdcbcf36e3b5d9e61967db574990e',
  ]},
  {version:'0.1.67',
    original:'175c5186ea7b2f358f866f2ef80bb892b848f380b8daa2f4d119aafcc6086a43',
    adapted:'244b746b3e29b31b96daefeccfacad4c34c58757f8a55e02975c59a594f48356',
    previous:[
      '82d27b6beb779742977488bd2b60aa979847f67918ce0d9fb8081cac88df250f',
      '0054b80d3fa30a8b9098d8a6bb650cdd579d99a115874f7400bef69fb61989aa',
      '057e2aaefcc6d432809f854b35c8eaf8bf3712ca2e70410ca561fa6d82534cfe',
      '4027ccce43313b451420fda8110c150c262ab6992f1d24aaf4d36c225d6c25c9',
      'b94feba4e8cef8bf3a752554d296c24f2ff056cb85fd5d3a501e354e1e9ddbfb',
      '86d0edb772e804f5e4c31e43a8b102535ceb69bb26de89aae1a35249c4486938',
      '4dde6803d8d0bc3d8ed1e679f6f5b52ca31fb7a8e5ac7ae8d13b03a9eb5563a7',
      '54aecb5b703787448f1949e951e5fff33b25d71e03c24a03a8e03f07dfee99af',
    ]},
]
for(const target of builds) {
  Object.freeze(target.previous)
  Object.freeze(target)
}

export function identify(hash) {
  return builds.find(b=>b.original===hash || b.adapted===hash || b.previous.includes(hash))
}

function splice(text,edits) {
  for (const [from,to,value] of edits.sort((a,b)=>b[0]-a[0]))
    text=text.slice(0,from)+value+text.slice(to)
  return text
}

function changes(modules,{paths,panel,session,rings,main,preload}) {
  // Function.toString() differs between Bun and Node. Use the same source bytes
  // for the NovaDesk host and CLI, including on a Windows checkout with CRLF.
  const source = readFileSync(new URL('./native.mjs', import.meta.url),'utf8').replaceAll('\r\n','\n')
  const [reader, ...renderer] = source.split(/^export /m).slice(1).map(s => s.trim())
  const mobile = readFileSync(new URL('./android.mjs',import.meta.url),'utf8')
    .replaceAll('\r\n','\n').split(/^export /m).slice(1).map(s=>s.trim())
  const helpers = [reader, ...renderer.slice(0,2), ...mobile].join('\n')
  const header='import {novadeskNativeRings} from "' + panel.ref + '";\n'+renderer.join('\n')+'\n'
  const ipc='\n'+main.handle+'("novadesk:plan-quotas", 0, '+reader+');'
  const expose=preload.api+'.novadeskQuotas = () => '+preload.invoke+'("novadesk:plan-quotas");\n'
  const edits={
    [paths.remote]:splice(modules.get(paths.remote),[...session.edits,[session.at,session.at,helpers+'\n']]),
    [paths.main]:splice(modules.get(paths.main),[[main.at,main.at,ipc]]),
    [paths.preload]:splice(modules.get(paths.preload),[[preload.at,preload.at,expose]]),
    [paths.plans]:modules.get(paths.plans)+'\nexport { '+rings+' as novadeskNativeRings };\n',
    [paths.usage]:header+splice(modules.get(paths.usage),[panel.edit]),
  }
  // A parse failure anywhere cancels the entire desktop and mobile change.
  for (const [path,code] of Object.entries(edits)) syntax(code,path===paths.plans || path===paths.usage)
  return edits
}

export function archive(buf) {
  const start = 8 + buf.readUInt32LE(4)
  const size = buf.readUInt32LE(12)
  if(buf.readUInt32LE(0)!==4 || start>buf.length || start!==16+4*Math.ceil(size/4) ||
      size>32*1024*1024 || buf.readUInt32LE(8)!==start-12) throw Error('ASAR 头无效')
  const tree = JSON.parse(buf.subarray(16,16+size))
  const entry = path => path.split('/').reduce((dir,k) => dir.files[k], tree)
  const bytes = path => {
    const info = entry(path)
    const offset = start + Number(info?.offset)
    if(!Number.isSafeInteger(offset) || offset<start || !Number.isSafeInteger(info.size) ||
        info.size<0 || offset+info.size>buf.length || info.integrity?.algorithm!=='SHA256' ||
        !Number.isSafeInteger(info.integrity.blockSize) || info.integrity.blockSize<1024)
      throw Error('ASAR 条目无效')
    const content = buf.subarray(offset, offset + info.size)
    if (sha(content) !== info.integrity.hash) throw Error('文件校验失败 ' + path)
    return content
  }
  return { tree, start, entry, bytes }
}

export function manifest(input) {
  const {name,productName,version,main}=JSON.parse(input.bytes('package.json'))
  if(name!=='kettu' || productName!=='Kettu' || typeof version!=='string' ||
      !/^\d{1,5}\.\d{1,5}\.\d{1,5}(?:-[\w.-]{1,35})?$/.test(version) ||
      typeof main!=='string' || !/^(?:\.\/)?out\/main\/(?:[\w-]+\/)*[\w.-]+\.js$/.test(main))
    throw Error('无法识别 Kettu 应用信息。')
  return {version,main:main.replace(/^\.\//,'')}
}

function sources(input,length) {
  const modules=new Map()
  const files=[]
  function list(dir,prefix) {
    for(const [name,info] of Object.entries(dir.files)) {
      if(/[\\/]/.test(name)||name==='..'||name==='.'||info.link) throw Error('ASAR 路径不受支持')
      const path=prefix+name
      if(info.files) list(info,path+'/')
      else if(!info.unpacked) files.push({path,info})
    }
  }
  list(input.tree,'')
  let offset=0
  for(const {path,info} of files.sort((a,b)=>a.info.offset-b.info.offset||a.info.size-b.info.size)) {
    if(Number(info.offset)!==offset) throw Error('资源存在空隙或重叠，可能已被修改。')
    const data=input.bytes(path)
    offset+=data.length
    if(!/^out\/(?:main|preload|renderer)\/.*\.js$/.test(path)) continue
    if (['novadesk:plan-quotas','novadeskNativeRings','novadeskFeed','useNovaDeskQuotas','readNovaDeskSnapshot',
      'novadeskAccountKey','novadeskCards','novadeskQuotas','androidQuotaFeed','androidProviders'].some(s=>data.includes(s)))
      throw Error('检测到已有额度接入，停止重复适配。')
    if(['settings:get','exposeInMainWorld','pendingRequests','plan-limits-title','limitsOff'].some(s=>data.includes(s)))
      modules.set(path,data.toString())
  }
  if(offset+input.start!==length) throw Error('ASAR 长度不一致')
  return modules
}

// The manifest is used only for diagnostics. Never accept a version string alone.
export function unsupportedBuild(buf,hash) {
  let version,canTry=false
  try {
    const input=archive(buf)
    version=manifest(input).version
    canTry=!Object.hasOwn(input.tree,'novadeskQuotaSource')
  } catch {}
  return {version,hash,canTry,reason:'暂不支持 Kettu '+(version||'未知版本')+'（SHA-256 '+hash.slice(0,16)+'…）。已停止自动接入，未修改文件。'}
}

export function prepare(buf) {
  const hash=sha(buf)
  const known=identify(hash)
  if(!known) throw Error(unsupportedBuild(buf,hash).reason)
  if(known.original!==hash) throw Error('此文件已适配。')
  return assemble(buf,known)
}

// Pure in-memory preflight. Normal installs, CLI and upgrades always use prepare.
export function prepareTrial(buf) {
  const original=sha(buf)
  if(identify(original)) throw Error('已识别的构建不能使用单次兼容。')
  return assemble(buf,{original,experimental:true,previous:[]})
}

function assemble(buf,known) {
  const input=archive(buf)
  if(Object.hasOwn(input.tree,'novadeskQuotaSource')) throw Error('此文件已适配。')
  const {version,main}=manifest(input)
  const modules=sources(input,buf.length)
  const layout=discover(modules,main)
  const edits=changes(modules,layout)
  if(known.experimental) {
    const assets=trialAssets(input)
    usageBuild(input,edits,layout,assets.layout,assets)
    // Provenance for locating the original, never permission for another run.
    input.tree.novadeskQuotaSource=known.original
    known.version=version
    known.worker=assets.worker
  } else if(known.version!=='0.1.65') usageBuild(input,edits,layout,known.version)
  const {tree,start,entry}=input
  // Keep every original payload byte intact and append the changed resources.
  const payload = [buf.subarray(start)]
  let offset = payload[0].length
  for (const [path, code] of Object.entries(edits)) {
    const info = entry(path)
    const data = Buffer.from(code)
    const blockSize = info.integrity.blockSize
    const blocks = []
    for (let i=0; i<data.length; i+=blockSize) blocks.push(sha(data.subarray(i,i+blockSize)))
    Object.assign(info, { offset:String(offset), size:data.length,
      integrity:{ algorithm:'SHA256', hash:sha(data), blockSize, blocks } })
    offset += data.length
    payload.push(data)
  }
  const json = Buffer.from(JSON.stringify(tree))
  const head = Buffer.alloc(16 + Math.ceil(json.length / 4) * 4)
  head.writeUInt32LE(4,0)
  head.writeUInt32LE(head.length-8,4)
  head.writeUInt32LE(head.length-12,8)
  head.writeUInt32LE(json.length,12)
  json.copy(head,16)
  const result = Buffer.concat([head, ...payload])
  const output=sha(result)
  if(known.experimental) known.adapted=output
  else if(output!==known.adapted) throw Error('适配结果与已验证版本不一致，停止写入。'+output)
  const check=archive(result)
  for(const path of Object.keys(edits)) check.bytes(path)
  return {result,target:known,paths:layout.paths}
}

export function build(buf) {
  return prepare(buf).result
}
