const section=document.querySelector('main > section')
const header=document.querySelector('header')
const loads=new Map()
const chunks=new Map()
globalThis.archiveChunk=(id,html)=>chunks.set(id,html)
function script(src){
  if(loads.has(src))return loads.get(src)
  const promise=new Promise((resolve,reject)=>{
    const el=document.createElement('script')
    el.onload=()=>{el.remove();resolve()}
    el.onerror=()=>{el.remove();reject(Error('加载失败'))}
    el.src=src
    document.head.appendChild(el)
  }).finally(()=>loads.delete(src))
  loads.set(src,promise)
  return promise
}
function button(label,fn){
  const b=document.createElement('button')
  b.textContent=label;b.onclick=fn
  return b
}
async function populate(chat){
  const branch=chat.parentElement
  if(!branch.open || chat.dataset.busy)return
  chat.dataset.busy='1'
  const ids=chat.dataset.chunks.split(' ').filter(Boolean)
  let pos=Number(chat.dataset.pos||0)
  let status=chat.querySelector('.chunk-status')
  if(!status){status=document.createElement('p');status.className='chunk-status';chat.append(status)}
  try{
    if(pos<ids.length){
      status.textContent='正在加载会话…'
      const id=ids[pos]
      if(!chunks.has(id))await script('chat-'+id+'.js')
      if(!chunks.has(id))throw Error('未收到正文')
      status.insertAdjacentHTML('beforebegin',chunks.get(id))
      chunks.delete(id)
      chat.dataset.pos=String(++pos)
    }
    status.replaceChildren()
    if(pos<ids.length)status.append(button('继续显示对话',()=>populate(chat)))
  }catch{status.replaceChildren(button('正文加载失败，点此重试',()=>populate(chat)))}
  finally{delete chat.dataset.busy}
}
section.addEventListener('toggle',event=>{
  const chat=event.target.querySelector(':scope > .chat')
  if(event.target.open && chat && !chat.dataset.pos)populate(chat)
},true)
function activity(){
  for(const b of section.querySelectorAll('.activity[data-call]')){
    if(!b.dataset.call)continue
    const active=Date.now()-Number(b.dataset.call)<300000
    b.textContent=active?'近期活跃':'空闲';b.classList.toggle('active',active)
  }
  for(const p of section.querySelectorAll('.pending')){
    p.hidden=Date.now()-Number(p.dataset.start)>=300000
    p.closest('details').firstElementChild.classList.toggle('waiting',!p.hidden)
  }
}
globalThis.archiveDirectory=(rev,html)=>{
  if(header.dataset.revision===rev)return
  const old=new Map(Array.from(section.querySelectorAll('details[data-key]'),d=>[d.dataset.key,d]))
  const template=document.createElement('template')
  template.innerHTML=html
  for(const d of template.content.querySelectorAll('details[data-key]')){
    const prev=old.get(d.dataset.key)
    d.open=!!prev?.open
    const chat=d.querySelector(':scope > .chat')
    if(!chat)continue
    const before=prev?.querySelector(':scope > .chat')
    if(before && before.dataset.chunks===chat.dataset.chunks){
      const pending=chat.querySelector('.pending')
      before.querySelector('.pending')?.remove()
      if(pending)before.append(pending)
      chat.replaceWith(before)
    }
    if(Number(chat.dataset.replies)>Number(before?.dataset.replies||0) || (!d.open && prev?.firstElementChild.classList.contains('new-reply'))){
      for(let parent=d;parent;parent=parent.parentElement?.closest('details'))parent.firstElementChild.classList.add('new-reply')
    }
  }
  section.replaceChildren(template.content)
  header.dataset.revision=rev
  for(const chat of section.querySelectorAll('details[open] > .chat'))if(!chat.dataset.pos)populate(chat)
  activity()
}
let checking=false
async function poll(){
  if(checking || document.hidden)return
  checking=true
  try{
    await script('revision.js?t='+Date.now())
    if(globalThis.archiveRevision && archiveRevision!==header.dataset.revision)await script('directory.js?t='+Date.now())
    activity()
  }catch{/* Keep the visible directory and retry on the next poll. */}
  finally{checking=false}
}
activity()
setInterval(poll,5000)
