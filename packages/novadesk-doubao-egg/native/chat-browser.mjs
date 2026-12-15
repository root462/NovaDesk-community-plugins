// SPDX-FileCopyrightText: 2026 novadesk-doubao-egg contributors
// SPDX-License-Identifier: AGPL-3.0-only
// native/chat-browser.mjs —— 浏览器代打 chat/completion（a_bogus 由页面自身签名）
//
// 【实测 2026-12-12 更正旧结论】三条均为真机可复现：
// 1) alice 路由删掉 a_bogus 仍返回 200 + 真实数据（236ms），签名不是必要条件；
// 2) 页面上下文自动签名后发 chat/completion 同样返回 710020202（common invalid param）；
// 3) 页面 UI 真实发送后 26 条 POST 中零命中 chat/completion，该路由已被前端弃用。
// 结论：浏览器代发是保留能力，不是唯一可用通道。
//
// 设计：单个浏览器实例串行复用；每个 chat 在 page 里跑一个异步任务，把收到的文本
// 累积到 window.__dwChat.text，Node 侧轮询切片，转成 ReadableStream 交给 decodeEvents。
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const CHAT_URL='https://www.doubao.com/chat/';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

class CDP{
 constructor(ws){this.ws=ws;this.id=0;this.waiters=new Map();
  ws.addEventListener('message',ev=>{const m=JSON.parse(typeof ev.data==='string'?ev.data:ev.data.toString());
   if(m.id&&this.waiters.has(m.id)){const w=this.waiters.get(m.id);this.waiters.delete(m.id);m.error?w.rej(new Error(JSON.stringify(m.error))):w.res(m.result);}});}
 send(method,params={}){const id=++this.id;return new Promise((res,rej)=>{this.waiters.set(id,{res,rej});this.ws.send(JSON.stringify({id,method,params}));});}
 close(){try{this.ws.close();}catch{}}
}

async function connect(port){
 for(let i=0;i<200;i++){
  try{
   const r=await fetch(`http://127.0.0.1:${port}/json`);
   const list=await r.json();
   const page=list.find(t=>t.type==='page');
   if(page){
    const ws=new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((res,rej)=>{ws.addEventListener('open',res);ws.addEventListener('error',rej);});
    return new CDP(ws);
   }
  }catch{}
  await sleep(Math.min(100, 5 * 2 ** Math.min(i, 5)));
 }
 throw new Error('浏览器调试端口未就绪');
}

function cookieSignature(cookieHeader){
 return String(cookieHeader||'').split(';').map(p=>p.trim()).filter(Boolean).sort().join(';').slice(0,4000);
}

function cookiePairs(cookieHeader){
 const out=[];
 for(const part of String(cookieHeader||'').split(';')){
  const i=part.indexOf('=');
  if(i<=0)continue;
  const name=part.slice(0,i).trim(),value=part.slice(i+1).trim();
  if(!name||/[;,\s]/.test(name))continue;
  out.push({name,value});
 }
 return out;
}

function startScript(payload,slot){
 return `(()=>{
  const st={status:0,text:'',done:false,error:null};
  window.__dwChats=window.__dwChats||{};
  window.__dwChats[${JSON.stringify(slot)}]=st;
  (async()=>{
   try{
    const qs=new URLSearchParams({aid:'1044603',real_aid:'1044603',device_platform:'web',version_code:'20800',samantha_web:'1',web_platform:'desktop',doubao_device_platform:'desktop',client_platform:'pc_client',pkg_type:'release_version',runtime:'web',runtime_version:'3.42.2',pc_version:'2.33.5',doubao_pc_version:'2.33.5','use-olympus-account':'1',language:'zh',region:'CN',sys_region:'CN'});
    const r=await window.fetch('/chat/completion?'+qs.toString(),{method:'POST',headers:{'Content-Type':'application/json','Accept':'text/event-stream, application/json','Agw-Js-Conv':'str'},body:JSON.stringify(${JSON.stringify(payload)})});
    st.status=r.status;
    const rd=r.body.getReader(),dec=new TextDecoder();
    for(;;){const {done,value}=await rd.read();if(done)break;st.text+=dec.decode(value,{stream:true});}
    st.done=true;
   }catch(e){st.error=String(e&&e.message||e);st.done=true;}
  })();
  return true;
 })()`;
}

// 一个浏览器实例，串行复用。
export class ChatBrowser{
 constructor({chromium,timeoutMs=600000,idleMs=120000,readyWaitMs=12000,navWaitMs=5000,pollMinMs=25,pollMaxMs=100,firstByteMs=90000,stallMs=120000,onTiming}={}){this.chromium=chromium;this.timeoutMs=timeoutMs;this.idleMs=idleMs;this.readyWaitMs=readyWaitMs;this.navWaitMs=navWaitMs;this.pollMinMs=pollMinMs;this.pollMaxMs=pollMaxMs;this.firstByteMs=firstByteMs;this.stallMs=stallMs;this.onTiming=onTiming;this.proc=null;this.cdp=null;this.profile=null;this.port=0;this.ready=false;this.queue=Promise.resolve();this.idleTimer=null;this.cookieSig=null;}

 async ensure(){
  this.cancelIdle();
  if(this.ready&&this.cdp&&this.cdp.ws&&this.cdp.ws.readyState===1)return;
  if(this.ready){await this.close();}
  if(!this.chromium)throw new Error('未找到 chromium');
  this.port=9500+Math.floor(Math.random()*400);
  this.profile=await mkdtemp(join(tmpdir(),'dw-chat-'));
  this.proc=spawn(this.chromium,['--headless=new','--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--remote-debugging-port='+this.port,'--user-data-dir='+this.profile,'--window-size=1280,900','--user-agent='+UA,'about:blank'],{stdio:['ignore','ignore','ignore'],detached:true});
  this.cdp=await connect(this.port);
  // Page / Runtime / Network 三个 enable 互不依赖，并行发；
  // setUserAgentOverride 必须在 Network.enable 生效之后（同域命令有顺序约束），navigate 同理依赖 Page.enable。
  await Promise.all([
   this.cdp.send('Page.enable'),
   this.cdp.send('Runtime.enable'),
   this.cdp.send('Network.enable'),
  ]);
  await Promise.all([
   this.cdp.send('Network.setUserAgentOverride',{userAgent:UA,platform:'Win32'}),
   this.cdp.send('Page.navigate',{url:CHAT_URL}),
  ]);
  // 原 sleep(6000) 硬睡：每次冷启白等 6 秒。改成就绪探测，探到即走，上限 readyWaitMs。
  // 真机三次实测 ensure 5174 / 4412 / 5015ms（含 connect + 页面加载 + 签名器就位），故上限取 12000 留约 2.3 倍余量。
  await this.waitReady(this.readyWaitMs);
  this.ready=true;
 }

 // 就绪探测：document.readyState 到 interactive/complete 即返回，不再无条件硬睡固定秒数。
 // 探不到就等满上限后继续（与旧行为一致，不新增失败路径）。
 async waitReady(maxMs){
  if(!maxMs||maxMs<=0)return;
  const deadline=Date.now()+maxMs;
  while(Date.now()<deadline){
   try{
    // 真机采样【2026-12-12，本机 Chromium 157.0.8103.78】：
    //   0ms     loading      fetch 原生 [native code]   bdms undefined
    //   600ms   interactive  fetch 已被包装(fetchLen 92)  bdms undefined
    //   900ms   complete     fetch 已被包装(fetchLen 40)  bdms object（frontierSign / init）
    // 结论：判 fetch 是否被包装会早约 300ms 放行；以 bdms 就位为主信号，更贴近「签名能力可用」。
    // 进一步真机探针：bdms 只有两个键 frontierSign / init，且 frontierSign 是函数（arity 1），其返回值含 X-Bogus —— 即真正的签名入口。故主信号精确到 typeof bdms.frontierSign==='function'。
    const r=await this.cdp.send('Runtime.evaluate',{expression:"(()=>{const ready=document.readyState==='complete';const b=window.bdms;const signer=!!b&&typeof b==='object'&&typeof b.frontierSign==='function';return ready&&signer?1:0;})()",returnByValue:true});
    if(r?.result?.value===1)return;
   }catch{}
   await sleep(this.pollMinMs);
  }
 }

 // 计时探针：默认空实现，零开销；只有注入 onTiming 才回调，且不干扰主流程。
 emitTiming(ev){const f=this.onTiming;if(typeof f!=='function')return;try{f(ev);}catch{}}

 async setCookies(cookieHeader){
  const pairs=cookiePairs(cookieHeader);
  if(!pairs.length)throw new Error('缺少登录 Cookie');
  // cookie 之间无依赖：并行发，账号多时不再逐条串行往返；单条失败不影响其他条（与旧行为一致）。
  await Promise.all(pairs.map(c => this.cdp.send('Network.setCookie',{name:c.name,value:c.value,domain:'.doubao.com',path:'/'}).catch(()=>{})));
 }

 async chat(session,payload,{signal}={}){
  const pairs=cookiePairs(session?.cookieHeader);
  if(!pairs.length)throw new Error('缺少登录 Cookie');
  const run=async()=>{
   await this.ensure();
   // P2 [2026-12-11 实测]：旧写法每个请求都重新导航并硬等 5s，加上 ensure() 的 6s，单请求固定白睡 11s。
   // 现在：cookie 指纹不变就沿用已破载页面，变更才重建会话。
   const sig=cookieSignature(session.cookieHeader);
   if(sig!==this.cookieSig){
    await this.setCookies(session.cookieHeader);
    await this.cdp.send('Page.navigate',{url:CHAT_URL});
    await this.waitReady(this.navWaitMs);
    this.cookieSig=sig;
   }
   const slot='c'+Date.now().toString(36)+Math.random().toString(36).slice(2,8);
   const started=await this.cdp.send('Runtime.evaluate',{expression:startScript(payload,slot),returnByValue:true});
   if(!started?.result?.value)throw new Error('浏览器页面拒绝启动请求');
   const deadline=Date.now()+this.timeoutMs;
   const self=this;
   let finish;
   const gate=new Promise((r)=>{finish=r;});
   const stream=new ReadableStream({
    async start(controller){
     const encoder=new TextEncoder();let offset=0;
     // 自适应轮询：无新内容时 25ms 起、×2 退避到 100ms 封顶；一有正文立即回 25ms。
     // 原为恒定 sleep(250)：首字最多白等 250ms，整条流每秒只看 4 次。
     const t0=Date.now();let firstChunkAt=0,wait=Math.max(1,self.pollMinMs),polls=0,lastAt=Date.now();
     try{
      for(;;){
       if(signal?.aborted)throw new Error('已取消');
       if(Date.now()>deadline)throw new Error('豆包工作响应超时');
       // 首字截止：到点仍无正文则判瞬时失败，让上层换号；正文已开流后不再受此限。
       if(!firstChunkAt&&self.firstByteMs>0&&Date.now()-t0>self.firstByteMs){
        throw Object.assign(new Error('豆包工作 '+Math.round(self.firstByteMs/1000)+' 秒内没有回出首字，判为瞬时失败。'),{status:504,transient:true});
       }
       // 停滞上限：首字已出但长时间无新内容（页面卡死、上游挂起），不能等满 timeoutMs。
       if(self.stallMs>0&&Date.now()-lastAt>self.stallMs){
        throw Object.assign(new Error('豆包工作已连续 '+Math.round(self.stallMs/1000)+' 秒没有输出新内容，判为停滞。'),{status:504,transient:true});
       }
       // 一次调用同时拿状态与增量正文：原先「探针 + 单独 slice」每出一段正文要两次 CDP 往返。
       const st=await self.cdp.send('Runtime.evaluate',{expression:`(()=>{const x=window.__dwChats&&window.__dwChats[${JSON.stringify(slot)}];if(!x)return null;const t=x.text;return {len:t.length,done:x.done,error:x.error,status:x.status,patch:t.slice(${offset})};})()`,returnByValue:true});
       const v=st?.result?.value;
       if(!v)throw new Error('浏览器页面已丢失请求状态');
       // 页面把已输出正文改短了：继续轮询只会空转到总超时，这里直接报错（口径同 doubao-stream 的 blocks）。
       if(v.len<offset)throw new Error('豆包工作修订了已输出的内容。');
       if(v.len>offset){
        const text=typeof v.patch==='string'?v.patch:'';
        if(text){
         offset+=text.length;wait=Math.max(1,self.pollMinMs);lastAt=Date.now();
         if(!firstChunkAt){firstChunkAt=Date.now();self.emitTiming({phase:'first-chunk',ms:firstChunkAt-t0,slot,polls:polls+1});}
         controller.enqueue(encoder.encode(text));
        }
       }
       if(v.done){
        if(v.error)throw new Error(v.error);
        break;
       }
       // 本拍无新字 -> 退避；拿到正文的分支会把 wait 重置回 pollMinMs。
       await sleep(wait);
       wait=Math.min(Math.max(1,self.pollMaxMs),wait*2);
      }
      controller.close();
      self.emitTiming({phase:'stream-done',ms:Date.now()-t0,slot,polls,firstChunkMs:firstChunkAt?firstChunkAt-t0:0});
     }catch(e){controller.error(e);}
     finally{finish();await self.release(slot).catch(()=>{});}
    },
    cancel(){finish();void self.release(slot).catch(()=>{});}
   });
   return {response:new Response(stream,{status:200,headers:{'content-type':'text/event-stream; charset=utf-8'}}),gate};
  };
  const attempt=async()=>{
   try{return await run();}
   catch(e){
    const msg=String(e?.message||'');
    if(/浏览器调试端口未就绪|页面已丢失请求状态|socket|WebSocket|closed/i.test(msg)){
     await this.close();
     return await run();
    }
    throw e;
   }
  };
  // 锁覆盖整条流：下一个请求要等当前流真正结束才能导航，
  // 否则 Page.navigate 会直接打断前一个请求的页面内 fetch。
  const prev=this.queue;
  let unlock;
  this.queue=new Promise((r)=>{unlock=r;});
  const hold=()=>{try{unlock();}catch{}this.scheduleIdle();};
  let pair;
  try{pair=await prev.then(attempt,attempt);}
  catch(e){hold();throw e;}
  pair.gate.then(hold,hold);
  return pair.response;
 }

 scheduleIdle(){
  this.cancelIdle();
  if(!this.idleMs||this.idleMs<=0)return;
  this.idleTimer=setTimeout(()=>{void this.close();},this.idleMs);
  this.idleTimer.unref?.();
 }
 cancelIdle(){if(this.idleTimer){clearTimeout(this.idleTimer);this.idleTimer=null;}}

 // P2：不杀进程，只打掉页面里的任务面，让下一个请求复用同一个 chromium。
 async release(slot){try{await this.cdp?.send('Runtime.evaluate',{expression:`try{window.__dwChats&&window.__dwChats[${JSON.stringify(slot)}]&&(window.__dwChats[${JSON.stringify(slot)}].dead=true)}catch(e){}`,returnByValue:true});}catch{}this.scheduleIdle();}
 async close(){
  this.cancelIdle();
  try{this.cdp?.close();}catch{}
  const proc=this.proc,profile=this.profile;
  this.ready=false;this.cdp=null;this.proc=null;this.profile=null;this.cookieSig=null;
  if(proc&&proc.pid){
   // detached spawn → 整组一起杀，zygote/renderer/utility 不漏。
   try{process.kill(-proc.pid,'SIGKILL');}catch{}
   try{proc.kill('SIGKILL');}catch{}
   await new Promise(r=>{if(proc.exitCode!==null||proc.signalCode)return r();proc.once('exit',r);setTimeout(r,3000);});
  }
  // crashpad_handler 会被 reparent 到 pid 1，进程组杀不到；按 user-data-dir 再扫一遍 /proc。
  if(profile){
   const {readdirSync,readFileSync}=await import('node:fs');
   for(let round=0;round<6;round++){
    let hit=false;
    for(const d of readdirSync('/proc')){
     if(!/^\d+$/.test(d))continue;
     let cmd='';
     try{cmd=readFileSync('/proc/'+d+'/cmdline','utf-8').split('\0').join(' ');}catch{continue}
     if(!cmd.includes(profile))continue;
     hit=true;
     try{process.kill(Number(d),'SIGKILL');}catch{}
    }
    if(!hit)break;
    await new Promise(r=>setTimeout(r,300));
   }
  }
  // 目录清理：句柄释放有延迟，最多重试 20 次（10 秒）。
  for(let i=0;i<20;i++){
   if(!profile)break;
   try{await rm(profile,{recursive:true,force:true});break;}
   catch{await new Promise(r=>setTimeout(r,500));}
  }
 }
}

export function createChatBrowser(opts){return new ChatBrowser(opts);}
