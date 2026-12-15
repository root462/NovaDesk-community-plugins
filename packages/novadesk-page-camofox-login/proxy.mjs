import {request} from 'node:http'
import {randomUUID} from 'node:crypto'

// Only a successfully claimed ticket creates a proxy. Never select the
// destination from an incoming URL, Host header or redirect.
export function createLoginProxy(target,base,res){
  const port=Number(target.port||80)
  const origin=new URL(base).origin
  const prefix='/p/'+port
  const local='http://127.0.0.1:'+port
  const session=randomUUID()
  const cookie='novadesk_proxy='+session
  const jar=new Map()
  const active=new Set()
  const expired=Date.now()+15*60_000
  res.setHeader('Set-Cookie',cookie+'; Path=/; HttpOnly; SameSite=Strict; Max-Age=900')

  function fromLoginPage(req){
    return req.headers.referer?.startsWith(origin+prefix+'/') && req.url.startsWith('/')
  }

  function forward(req,res,send){
    if(Date.now()>=expired) return send(410,'登录转发已过期，请重新打开')
    if(!['GET','HEAD','POST'].includes(req.method)) return send(405)
    const h=req.headers
    if((req.method==='POST'||h.origin!==undefined) && h.origin!==origin)
      return send(403,'登录请求来源不匹配')
    if(h['sec-fetch-site'] && !['same-origin','none'].includes(h['sec-fetch-site']))
      return send(403,'拒绝跨站访问')
    // Forward root-relative forms directly. A 307 can strip Origin in Firefox.
    const scoped=req.url.startsWith(prefix+'/')
    if(!scoped && (!fromLoginPage(req) || req.url.startsWith('/p/'))) return send(403)
    const cookies=(h.cookie||'').split(/;\s*/)
    if(!cookies.includes(cookie)) return send(403,'请在领取票据的浏览器中继续登录')
    const path=scoped?req.url.slice(prefix.length):req.url
    if(/^\/[\/\\]/.test(path)||path.includes('\\')) return send(400)
    const headers={}
    for(const key of ['accept','accept-language','content-type','content-length','user-agent','x-requested-with','x-csrf-token']){
      if(h[key]!==undefined) headers[key]=h[key]
    }
    if(h.origin) headers.origin=local
    if(fromLoginPage(req)) headers.referer=local+h.referer.slice(origin.length+prefix.length)
    const own=[]
    const pathname=path.split('?')[0]
    for(const [key,entry] of jar){
      if(entry.until<=Date.now()){jar.delete(key);continue}
      if(pathname===entry.path || pathname.startsWith(entry.path.endsWith('/')?entry.path:entry.path+'/'))
        own.push(entry.pair)
    }
    if(own.length) headers.cookie=own.join('; ')
    const fail=()=>{
      if(res.destroyed||res.writableEnded) return
      if(res.headersSent) res.destroy()
      else send(502,'容器内登录服务不可达，请检查端口和登录流程')
    }
    const upstream=request({hostname:'127.0.0.1',port,path,method:req.method,headers,agent:false},r=>{
      r.on('error',fail)
      const out={'cache-control':'no-store','referrer-policy':'same-origin',
        'x-content-type-options':'nosniff','x-frame-options':'DENY'}
      for(const key of ['content-type','content-encoding','content-language','content-security-policy']){
        if(r.headers[key]) out[key]=r.headers[key]
      }
      if(r.headers.location){
        try{
          const dest=new URL(r.headers.location,local+path)
          if(dest.username||dest.password) throw Error()
          if(dest.protocol==='http:' && ['127.0.0.1','localhost'].includes(dest.hostname) && Number(dest.port||80)===port)
            out.location=prefix+dest.pathname+dest.search+dest.hash
          else if(dest.protocol==='https:') out.location=dest.href
          else throw Error()
        }catch{r.destroy();return send(502,'不允许跳转到其他 HTTP 目标')}
      }
      // Keep upstream cookie values out of the browser's shared loopback jar.
      for(const value of r.headers['set-cookie']||[]){
        const [pair,...attrs]=value.split(/;\s*/)
        if(!pair.includes('=') || pair.length>4096) continue
        const attr=name=>attrs.find(a=>a.toLowerCase().startsWith(name+'='))?.slice(name.length+1)
        const domain=attr('domain')
        if(domain && !['127.0.0.1','localhost'].includes(domain)) continue
        const scope=attr('path')?.startsWith('/')?attr('path'):pathname.slice(0,pathname.lastIndexOf('/'))||'/'
        const key=scope+'\n'+pair.split('=')[0]
        const age=Number(attr('max-age'))
        const until=Number.isFinite(age)?Date.now()+age*1000:Date.parse(attr('expires')||'')
        if(until<=Date.now()) jar.delete(key)
        else if(jar.has(key)||jar.size<32) jar.set(key,{pair,path:scope,until})
      }
      res.writeHead(r.statusCode,out)
      r.pipe(res)
    })
    active.add(upstream)
    upstream.setTimeout(30000,()=>upstream.destroy(Error('timeout')))
    upstream.on('error',fail)
    res.once('close',()=>{active.delete(upstream);upstream.destroy()})
    req.pipe(upstream)
  }
  function close(){
    clearTimeout(timer)
    jar.clear()
    for(const r of active) r.destroy(Error('closed'))
  }
  const timer=setTimeout(close,15*60_000)
  timer.unref()
  return {href:origin+prefix+target.pathname+target.search+target.hash,fromLoginPage,forward,close}
}
