import {collect, answerHtml} from './attachments.js'
import {clientEvents} from './client-events.js'
import {messages, transcript} from './chat.js'
import {stat, readFile, readdir, writeFile, rename} from 'node:fs/promises'
import {createHash, randomUUID} from 'node:crypto'
import {join} from 'node:path'
import {homedir} from 'node:os'
import {fileURLToPath} from 'node:url'

const archive = join(homedir(), '.novadesk-device-archive')
const ui = fileURLToPath(new URL('./ui/', import.meta.url))
const known = new Set()
const people = new Map()
const sessions = new Set()
const directories = new Map()
const sources=new Map()
let started=false
let dirty = true

function escape(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]))
}

function page(body, prefix = "") {
  return '<!doctype html><html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>会话归档</title><script src="'+prefix+'_novadesk/bridge.js"></script><link rel="stylesheet" href="'+prefix+'archive.css"></head><body><main>'+body+'</main>'+(!prefix?'<script src="activity.js"></script>':'')+'</body></html>'
}

async function publish(path, content) {
  const temp = path+'.'+randomUUID()+'.tmp'
  await writeFile(temp, content, {mode:0o600,flag:'wx'})
  await rename(temp,path)
}

async function* files(dir) {
  // New records are atomically renamed into their session directory. A stable
  // directory only needs its existing child directories checked, not its files.
  let info
  try { info=await stat(dir,{bigint:true}) }
  catch(error){if(error.code==='ENOENT')return;throw error}
  let cached=directories.get(dir)
  if(!cached || cached.version!==info.mtimeNs){
    const entries=await readdir(dir,{withFileTypes:true})
    const children=[]
    for(const entry of entries){
      const path=join(dir,entry.name)
      if(entry.isDirectory())children.push(path)
      else if(entry.isFile() && entry.name.endsWith('.json') && !known.has(path))yield path
    }
    cached={version:info.mtimeNs,children}
    directories.set(dir,cached)
  }
  for(const child of cached.children)yield* files(child)
}

const messageClock=new Intl.DateTimeFormat('zh-CN',{
  timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',
  hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'
})
function messageTime(message){
  const date=new Date(message.time ?? NaN)
  if(!Number.isFinite(date.getTime()))return '<time>时间未知</time>'
  const archive=message.source==='archive'
  return '<time datetime="'+date.toISOString()+'" title="北京时间 · '+(archive?'网关首次记录':'客户端消息时间')+'">'+(archive?'首次记录 ':'')+messageClock.format(date)+'</time>'
}

function addRow(row){
    let group=people
    for(const label of [row.person,row.project,row.session]){
      if(!group.has(label))group.set(label,new Map())
      group=group.get(label)
      if(!group.latest || row.time>group.latest) group.latest=row.time
      if(row.kind==='request' && (!group.lastCall || row.time>group.lastCall)) group.lastCall=row.time
    }
    group.set(row.id,row)
    if(row.title && (!group.first || row.time<group.first.time))group.first=row
    group.html=undefined
    sessions.add(row.session)
}

async function index(revision) {
  const writes=[]
  function tree(group, depth=0, ancestors=[]){
    if(depth===3){
      const source=sources.get(ancestors[2])
      if(group.html && group.source===source)return group.html
      const rows=[...group.values()].sort((a,b)=>a.time.localeCompare(b.time))
      const chat=transcript(rows,sources.get(rows[0].session))
      const latest=rows.at(-1)
      const waiting=latest.kind==='request' ? '<p class="pending" data-start="'+Date.parse(latest.time)+'">等待回复归档</p>' : ''
      // Keep message bodies outside the directory DOM. Content-addressed batches
      // stay usable if the index is updated while a reader has a session open.
      const chunks=[]
      let batch='', replies=0
      function flush(){
        if(!batch)return
        const id=createHash('sha256').update(batch).digest('hex')
        chunks.push(id)
        if(!group.chunks?.includes(id)){
          const content='globalThis.archiveChunk('+JSON.stringify(id)+','+JSON.stringify(batch)+')'
          writes.push(()=>publish(join(ui,'chat-'+id+'.js'),content))
        }
        batch=''
      }
      for(const m of chat){
        if(m.role==='assistant')replies++
        batch+='<article class="'+m.role+'"><b>'+(m.role==='user'?'你':'助手')+' '+messageTime(m)+'</b><div>'+(m.role==='assistant'?answerHtml(m,escape):escape(m.text))+'</div></article>'
        if(batch.length>=32000)flush()
      }
      flush()
      const html='<div class="chat" data-chunks="'+chunks.join(' ')+'" data-replies="'+replies+'">'+(chunks.length?'':'<p>尚无可显示的问答。</p>')+waiting+'</div>'
      writes.push(()=>{group.source=source;group.chunks=chunks;group.html=html})
      return html
    }
    return [...group].sort((a,b)=>(depth===0?(b[1].lastCall||'').localeCompare(a[1].lastCall||''):b[1].latest.localeCompare(a[1].latest))).map(([label,item])=>{
      const path=String(label).replaceAll('\\','/').replace(/\/$/,'')
      const slash=depth===1 ? path.lastIndexOf('/') : -1
      const name=depth===2 ? item.first?.title||label : slash>=0 ? path.slice(slash+1)||label : label
      const parent=slash>=0 ? path.slice(0,slash).replace(/^\/(Users|home)\/[^/]+/, '~') : ''
      const call=new Date(item.lastCall)
      const validCall=Number.isFinite(call.getTime())
      const state=depth===0 ? '<span class="activity" data-call="'+(validCall?call.getTime():'')+'">'+(validCall?'已调用':'暂无调用')+'</span>' : ''
      const lastCall=validCall ? call.toLocaleString('zh-CN',{hour12:false}) : '暂无记录'
      const count=depth<2 ? item.size+[' 个项目',' 个会话'][depth] : ''
      const date=new Date(item.latest)
      const when=Number.isNaN(date.getTime())?'':date.toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'})
      const branch=[...ancestors,label]
      const key=createHash('sha256').update(JSON.stringify(branch)).digest('hex').slice(0,24)
      return '<details data-key="'+key+'"><summary title="'+escape(label)+'"><div class="row-text"><strong>'+escape(name)+'</strong> <em>'+escape(parent)+'</em>'+state+'</div><small>'+(depth===0?'最近调用 '+escape(lastCall):escape(when))+(count?'<br>'+count:'')+'</small></summary>'+tree(item,depth+1,branch)+'</details>'
    }).join('')
  }
  const directory=tree(people)||'<p class="empty">暂无归档记录</p>'
  for(const write of writes)await write()
  await publish(join(ui,'directory.js'),'globalThis.archiveDirectory('+JSON.stringify(revision)+','+JSON.stringify(directory)+')')
  return page('<header data-revision="'+revision+'"><h1>会话归档</h1><a href="index.html">刷新</a></header><section>'+directory+'</section>')
}

async function sync(){
  for await(const path of files(archive)){
    if(known.has(path))continue
    const row=JSON.parse(await readFile(path,'utf8'))
    const id=createHash('sha256').update(path).digest('hex')
    const visible = messages(row)
    await collect(row,visible,ui)
    const title = visible.findLast(m=>m.role==='user' && m.confirmed)?.text.slice(0,100)
    addRow({id,messages:visible, time:row.time,kind:row.kind,title,person:row.person||row.device||row.keyId,project:row.project||'未识别项目',session:row.session||id})
    known.add(path)
    dirty=true
  }
  for(const session of sessions){
    const events=await clientEvents(session)
    if(events.length && sources.get(session)!==events){sources.set(session,events);dirty=true}
  }
  if(dirty){
    const revision=randomUUID()
    await publish(join(ui,'index.html'),await index(revision))
    await publish(join(ui,'revision.js'),'globalThis.archiveRevision='+JSON.stringify(revision))
    dirty=false
  }
}

export async function ArchiveService(){
  if(!started){
    started=true
    const tick=async()=>{
      try{await sync()}catch(error){console.error('NovaDesk archive index refresh failed:',error?.code||error?.name)}
      setTimeout(tick,5000).unref()
    }
    // Registration has a 20-second deadline. Rebuild only after it returns.
    setTimeout(tick,0).unref()
  }
  return {}
}
