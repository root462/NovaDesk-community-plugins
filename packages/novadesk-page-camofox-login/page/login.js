// Only the browser knows the public origin and path prefix of novadesk.service.
const base=new URL(location.href)
base.hash=''
if(!base.pathname.endsWith('/')) base.pathname+='/'
const policy=document.createElement('meta')
policy.httpEquiv='Content-Security-Policy'
policy.content="connect-src "+base.origin
document.head.append(policy)
const token=document.currentScript.dataset.token
function post(path,body='',headers={}){
  const target=new URL(base)
  target.pathname+=path
  return fetch(target,{method:'POST',body,redirect:'error',headers:{...headers,'x-novadesk-camofox-token':token}})
}
const $=s=>document.querySelector(s)
const statusLine=$('#status')
const buttons=document.querySelectorAll('button')
statusLine.textContent='打开后，请通过 VNC 在远端 Camofox 中登录。'
async function action(path){
  buttons.forEach(b=>b.disabled=true)
  statusLine.textContent='正在处理…'
  try{
    const r=await post(path,path==='open'?$('input').value.trim():'')
    statusLine.textContent=await r.text() || '请求失败 '+r.status
    if(r.ok && path==='stop') return
    if(r.ok) $('input').value=''
  }catch{statusLine.textContent='服务不可达，请检查转发或重新启用插件'}
  buttons.forEach(b=>b.disabled=false)
}
$('#open').onclick=()=>action('open')
$('#close').onclick=()=>action('close')
$('#stop').onclick=()=>action('stop')
if(location.hash){
  $('section').hidden=true
  const ticket=location.hash.slice(1)
  try{history.replaceState(null,'',base.href)}catch{}
  post('claim','',{'X-Ticket':ticket}).then(async r=>{
    if(!r.ok) throw Error()
    const a=$('a')
    a.href=await r.text()
    a.textContent='未自动跳转？继续登录 · '+a.origin
    a.hidden=false
    statusLine.textContent='正在进入登录页…'
    location.replace(a.href)
  }).catch(()=>statusLine.textContent='票据已使用或已过期，请重新打开')
}
