// SPDX-FileCopyrightText: 2026 novadesk-doubao-egg contributors
// SPDX-License-Identifier: AGPL-3.0-only
import {spawn} from 'node:child_process';
import {access,mkdir,mkdtemp,chmod,rm,readFile,writeFile} from 'node:fs/promises';
import {constants,existsSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {homedir} from 'node:os';
import {randomUUID,createHash} from 'node:crypto';
import {once} from 'node:events';
import {browserCandidates} from './platform.mjs';
import {ensurePrivateDir,securePrivate} from './private-files.mjs';

const LOGIN_URL='https://www.doubao.com/chat/';
const ACTIVE=new Set(['starting','waiting','awaiting_confirmation','awaiting_cookie','importing']);
const failure=(status,message)=>Object.assign(new Error(message),{status});
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
// Android：用 am start 唤起系统默认浏览器（没有默认浏览器时系统会弹选择器，这由用户决定）。
// 失败不抛错，交由调用方降级为「手动打开 + 粘贴 Cookie」。
// 面板可能跑在 proot 的 Ubuntu rootfs 里，此时 process.platform 是 'linux' 而不是 'android'。
// 因此平台判定不能只看 process.platform，还要看宿主桥接目录是否可用。
const BRIDGE_DIR=process.env.DW_BROWSER_BRIDGE||'/repo';
const REQUEST_FILE=join(BRIDGE_DIR,'.browser_request');
const RESULT_FILE=join(BRIDGE_DIR,'.browser_result');
export function isAndroidHost(platform=process.platform,env=process.env){
 if(platform==='android')return true;
 // proot 内：platform 是 'linux'，根被换成 Ubuntu rootfs，/system/bin 不可见；
 // 但 /proc/1/cmdline 仍是宿主 init，这是最可靠的 Android 指纹。
 if(platform!=='linux')return false;
 try{return existsSync('/proc/1/cmdline')&&readFileSync('/proc/1/cmdline','utf8').includes('/system/bin/init');}catch{return false;}
}
// Termux 本体内唤起：三条 am 路径的身份完全不同（全部实测）。
// 1) /system/bin/am start  -> SecurityException: package=com.android.shell does not belong to uid=10353
// 2) termux-open            -> am broadcast 到 TermuxOpenReceiver，result=0，但仅表示广播投递，不保证 startActivity
// 3) /usr/bin/am（termux-am 0.8.1）-> 用 app_process 加载 am.apk，以 Termux 自身 uid 发 Intent，无报错，退出码 0
// 因此按 3 -> 2 的顺序尝试，第一个退出码为 0 的就认定成功。
const TERMUX_AM=['/data/data/com.termux/files/usr/bin/am'];
const TERMUX_OPEN=['/data/data/com.termux/files/usr/bin/termux-open'];
function firstExecutable(list){
 for(const candidate of list){try{if(existsSync(candidate))return candidate;}catch{}}
 return null;
}
async function runQuiet(bin,args,{spawnProcess=spawn,timeoutMs=6000}={}){
 try{
  const child=spawnProcess(bin,args,{stdio:['ignore','ignore','ignore'],shell:false,detached:false});
  const code=await Promise.race([
   once(child,'exit').then(([status])=>status),
   pause(timeoutMs).then(()=>null),
  ]);
  return code===0;
 }catch{return false;}
}
export async function openViaTermux(url,{spawnProcess=spawn,timeoutMs=6000}={}){

 if(!isAndroidHost())return false;
 const termuxAm=firstExecutable(TERMUX_AM);
 if(termuxAm&&await runQuiet(termuxAm,['start','-a','android.intent.action.VIEW','-d',url],{spawnProcess,timeoutMs}))return true;
 const termuxOpen=firstExecutable(TERMUX_OPEN);
 if(termuxOpen&&await runQuiet(termuxOpen,[url],{spawnProcess,timeoutMs}))return true;
 return false;
}

// 写请求文件，由宿主侧 root 轮询脚本执行 am start，再写回结果。
export async function openSystemBrowser(url,{bridgeDir=BRIDGE_DIR,timeoutMs=6000,pollMs=150,now=Date.now}={}){
 if(!isAndroidHost())return false;
 const request=join(bridgeDir,'.browser_request');
 const result=join(bridgeDir,'.browser_result');
 const token=randomUUID();
 try{
  await rm(result,{force:true});
  await writeFile(request,`${token}\n${url}\n`,'utf8');
 }catch{return false;}
 const deadline=now()+timeoutMs;
 while(now()<deadline){
  try{
   const text=await readFile(result,'utf8');
   const [gotToken,status]=text.split('\n');
   if(gotToken?.trim()===token)return status?.trim()==='ok';
  }catch{}
  await pause(pollMs);
 }
 return false;
}

// Discover executable locations only. Never inspect the user's regular browser profile.
export async function availableBrowsers(platform=process.platform,home=homedir(),env=process.env) {
 // Android：没有可执行的 Chrome/Edge 路径，也没有 CDP 端口；改为调用系统默认浏览器（Intent）。
 // 登录完成后由用户粘贴 Cookie 回接，因此这里只需暴露一个逻辑入口，不需要可执行文件。
 // proot 内 platform 是 'linux'，用 isAndroidHost 兜住，否则会误判成「无图形浏览器」。
 if(isAndroidHost(platform,env))return [{id:'system',name:'系统默认浏览器',path:''}];
 if(platform==='linux'&&(!env.DISPLAY&&!env.WAYLAND_DISPLAY))return [];
 const result=[];
  for(const browser of browserCandidates(platform,home,env)){
    if(result.some(b=>b.id===browser.id))continue;
    if(await access(browser.path,platform==='win32'?constants.F_OK:constants.X_OK).then(()=>true,()=>false))result.push(browser);
  }
  return result;
}
export function isDoubaoPage(raw){
  try{const u=new URL(raw);return u.protocol==='https:'&&!u.username&&!u.password&&(!u.port||u.port==='443')&&['doubao.com','www.doubao.com'].includes(u.hostname);}catch{return false;}
}
// Project only cookies for the official Doubao root, with a valid session marker.
export function doubaoCookies(input,now=Date.now()/1000){
  if(!Array.isArray(input))return [];
  const rows=input.filter(c=>c&&['doubao.com','www.doubao.com'].includes(String(c.domain||'').replace(/^\./,''))&&c.path==='/'&&
    typeof c.name==='string'&&c.name.length>0&&c.name.length<=256&&!/[\s\x00-\x1f\x7f=;,]/.test(c.name)&&
    typeof c.value==='string'&&c.value.length<=16384&&!/[\x00-\x1f\x7f;]/.test(c.value)&&!c.partitionKey&&
    (c.expires===undefined||c.expires===-1||c.expires===0||(Number.isFinite(c.expires)&&c.expires>now)))
    .map(c=>({name:c.name,value:c.value,domain:c.domain,path:'/'}));
  if(rows.length>200||Buffer.byteLength(JSON.stringify(rows))>65536)return [];
  return rows.some(c=>['sessionid','sessionid_ss'].includes(c.name)&&c.value.length>0)?rows:[];
}
export function browserArgs(profile){
  return ['--remote-debugging-pipe','--user-data-dir='+profile,'--no-first-run','--no-default-browser-check','--disable-background-mode','--new-window',LOGIN_URL];
}

// CDP over inherited anonymous pipes (fd 3/4), not a listening debugging port.
// Messages are UTF-8 JSON framed by NUL; protocol errors never include payload text.
export class PipeClient {
  constructor(input,output,{timeoutMs=7000,maxBytes=2*1024*1024}={}){
    this.input=input;this.output=output;this.timeoutMs=timeoutMs;this.maxBytes=maxBytes;
    this.pending=new Map();this.sequence=0;this.buffer=Buffer.alloc(0);this.closed=false;
    output.on('data',chunk=>this.receive(chunk));
    output.on('close',()=>this.close());output.on('error',()=>this.close());input.on('error',()=>this.close());
  }
  receive(chunk){
    if(this.closed)return;
    this.buffer=Buffer.concat([this.buffer,chunk]);
    if(this.buffer.length>this.maxBytes){this.close();return;}
    let end;
    while((end=this.buffer.indexOf(0))>=0){
      const frame=this.buffer.subarray(0,end);this.buffer=this.buffer.subarray(end+1);
      if(!frame.length)continue;
      let data;try{data=JSON.parse(frame.toString('utf8'));}catch{this.close();return;}
      if(!data||typeof data!=='object'||Array.isArray(data)){this.close();return;}
      const waiter=this.pending.get(data.id);if(!waiter)continue;
      clearTimeout(waiter.timeout);this.pending.delete(data.id);
      if(data.error)waiter.reject(Error('浏览器登录通信失败。'));else waiter.resolve(data.result||{});
    }
  }
  send(method,params={},sessionId){
    if(this.closed)return Promise.reject(Error('浏览器登录窗口已断开。'));
    const id=++this.sequence;
    return new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>{this.pending.delete(id);reject(Error('浏览器响应超时。'));},this.timeoutMs);timeout.unref?.();
      this.pending.set(id,{resolve,reject,timeout});
      const packet=JSON.stringify({id,method,params,...(sessionId?{sessionId}:{})})+'\0';
      try{this.input.write(packet,error=>{if(error)this.close();});}catch{this.close();}
    });
  }
  close(){
    if(this.closed)return;this.closed=true;this.buffer=Buffer.alloc(0);
    for(const w of this.pending.values()){clearTimeout(w.timeout);w.reject(Error('浏览器登录窗口已断开。'));}this.pending.clear();
    this.input.destroy();this.output.destroy();
  }
}

export async function launchIsolatedBrowser(browser,profile,{spawnProcess=spawn}={}){
  const child=spawnProcess(browser.path,browserArgs(profile),{stdio:['ignore','ignore','ignore','pipe','pipe'],shell:false,detached:false});
  const client=new PipeClient(child.stdio[3],child.stdio[4]);
  let exited=false;
  const exit=new Promise(resolve=>{child.once('exit',()=>{exited=true;client.close();resolve();});child.once('error',()=>{exited=true;client.close();resolve();});});
  let attachment=null;
  async function dispose(){
    if(!exited&&!client.closed)await Promise.race([client.send('Browser.close').catch(()=>{}),pause(700)]);
    if(!exited)await Promise.race([exit,pause(1200)]);
    if(!exited){child.kill('SIGTERM');await Promise.race([exit,pause(1200)]);}
    if(!exited){child.kill('SIGKILL');await Promise.race([exit,pause(1200)]);}
    client.close();
    if(!exited)throw Error('临时登录窗口仍在关闭，请稍后再试。');
  }
  try{
    await Promise.race([once(child,'spawn'),exit.then(()=>{throw Error('浏览器启动失败。');})]);
    await client.send('Browser.getVersion');
  }catch{await dispose();throw failure(503,'浏览器启动失败，请检查 Chrome / Edge 安装，或在工作台导入账号 JSON。');}
  return {
    async cookies(){
      const {targetInfos=[]}=await client.send('Target.getTargets');
      const pages=targetInfos.filter(p=>p.type==='page');
      if(!pages.length)throw Error('登录窗口已关闭。');
      const page=pages.find(p=>isDoubaoPage(p.url));
      if(!page)return [];
      if(attachment?.targetId!==page.targetId){
        if(attachment)await client.send('Target.detachFromTarget',{sessionId:attachment.sessionId}).catch(()=>{});
        const {sessionId}=await client.send('Target.attachToTarget',{targetId:page.targetId,flatten:true});
        attachment={targetId:page.targetId,sessionId};
      }
      const {cookies=[]}=await client.send('Network.getCookies',{urls:[LOGIN_URL]},attachment.sessionId);
      return cookies;
    },
    dispose,
  };
}

// One active login per panel; no arbitrary executable, URL, profile or callback input.
export class BrowserLogin {
  constructor({tmpRoot,importAccount,discover=availableBrowsers,launch=launchIsolatedBrowser,pollMs=2000,ttlMs=10*60_000,now=Date.now}){
    this.tmpRoot=tmpRoot;this.importAccount=importAccount;this.discover=discover;this.launch=launch;this.pollMs=pollMs;this.ttlMs=ttlMs;this.now=now;
    this.current=null;this.disposed=false;this.state={id:'',state:'idle',message:'在浏览器完成登录后，将自动接入本机网关。',browserName:'',startedAt:0,expiresAt:0};
  }
  status(){return {...this.state,active:ACTIVE.has(this.state.state)||this.current!==null};}
  async options(){return (await this.discover()).map(({id,name})=>({id,name}));}
  update(session,state,message,extra={}){if(this.current===session)this.state={...this.state,state,message,...extra};}
  async start(browserId,context={}){
    if(this.disposed)throw failure(503,'登录服务正在停止。');
    if(this.current){if((this.current.context.destination||'local')!==(context.destination||'local')||this.current.context.expectedId!==context.expectedId||!!this.current.context.manual!==!!context.manual)throw failure(409,'已有另一种保存目标的登录会话，请先完成或取消它。');return this.status();}
    const session={context,id:randomUUID(),cancelled:false,timer:null,handle:null,profile:null,finishing:null,busy:false,stable:'',ready:null};
    this.current=session;const startedAt=this.now();
    this.state={id:session.id,destination:context.destination||'local',state:'starting',message:'正在准备独立浏览器会话…',browserName:'',startedAt,expiresAt:startedAt+this.ttlMs};
    session.ready=this.prepare(session,browserId);
    await session.ready;
    return this.status();
  }
  async prepare(session,browserId){
    try{
      const browsers=await this.discover();
      const browser=browserId===undefined?browsers[0]:browsers.find(b=>b.id===browserId);
      if(!browser)throw failure(409,'未找到可用的浏览器。请在系统里设置默认浏览器，或在工作台导入账号 JSON。');
      if(session.cancelled)return;
      this.state.browserName=browser.name;
      // Android：系统默认浏览器没有 CDP 端口，改由 Intent 唤起，登录完成后粘贴 Cookie 回接。
      if(browser.id==='system'){
        // 先试宿主桥接（proot 部署场景），失败再走 Termux 本体 termux-open。
        const opened=(await openSystemBrowser(LOGIN_URL))||(await openViaTermux(LOGIN_URL));
        if(session.cancelled)return;
        this.update(session,opened?'awaiting_cookie':'error',
          opened?'已在系统默认浏览器打开豆包。登录完成后回到本页粘贴 Cookie（或整个请求头）即可接入。'
                 :'没能唤起系统浏览器。请手动打开豆包官网登录，再回来粘贴 Cookie。');
        if(!opened)await this.finish(session);
        return;
      }
      await ensurePrivateDir(this.tmpRoot);
      session.profile=await mkdtemp(join(this.tmpRoot,'doubao-login-'));await securePrivate(session.profile,{directory:true});
      if(session.cancelled)return;
      session.handle=await this.launch(browser,session.profile);
      if(session.cancelled)return;
      this.update(session,'waiting','请在新打开的 '+browser.name+' 窗口登录豆包。完成后会自动接入，无需复制 Cookie。');
      this.schedule(session);
    }catch(error){
      this.update(session,'error',error.status?error.message:'浏览器登录启动失败，请检查浏览器与图形桌面环境。');
      await this.finish(session);
    }finally{
      if(session.cancelled)await this.finish(session);
    }
  }
  schedule(session){
    if(this.current!==session||session.cancelled)return;
    session.timer=setTimeout(()=>{void this.inspect(session);},this.pollMs);session.timer.unref?.();
  }
  async inspect(session){
    if(this.current!==session||session.cancelled||session.busy)return;
    session.busy=true;
    try{
      if(this.now()>=this.state.expiresAt){this.update(session,'expired','本次登录已超时，请重新打开浏览器登录。');await this.finish(session);return;}
      const cookies=doubaoCookies(await session.handle.cookies());
      if(this.current!==session||session.cancelled)return;
      if(!cookies.length){session.stable='';this.schedule(session);return;}
      const fingerprint=createHash('sha256').update(cookies.filter(c=>['sessionid','sessionid_ss'].includes(c.name)).map(c=>c.name+'='+c.value).sort().join(';')).digest('hex');
      if(fingerprint!==session.stable){session.stable=fingerprint;this.schedule(session);return;}
      if(session.context.manual&&session.confirmed!==fingerprint){
        this.update(session,'awaiting_confirmation','已检测到登录。请在窗口里完成官网验证，再回到面板确认接入。');
        this.schedule(session);return;
      }
      this.update(session,'importing','检测到豆包登录，正在核验账号并保存到本机…');
      // Exactly one import attempt. A timeout is uncertain, not a reason to retry silently.
      let result;
      try{result=await this.importAccount(cookies,session.context);}catch{
        this.update(session,'error',session.context.destination==='cloud'?'账号接入或同步结果待核对。请先检查本机和云端列表；确认结果后再操作。':'账号接入结果待核对。请先刷新账号列表；确认未接入后，再重新登录。');await this.finish(session);return;
      }
      if(!result||typeof result.name!=='string'||typeof result.updated!=='boolean')throw Error('账号核验结果异常。');
      this.update(session,'success',result.cloudSynced?'登录已完成，账号已自动接入云端。':result.updated?'已更新这个账号的登录状态；账号总数保持不变。':'新账号已接入，账号列表会自动刷新。',{accountName:result.name.slice(0,64),updated:result.updated,cloudSynced:result.cloudSynced===true,cloudOrigin:result.cloudOrigin||''});
      await this.finish(session);
    }catch{
      this.update(session,'error','浏览器会话已断开，请重新打开登录。已有账号不受影响。');await this.finish(session);
    }finally{session.busy=false;}
  }
  async finish(session){
    if(session.finishing)return session.finishing;
    clearTimeout(session.timer);session.stable='';
    session.finishing=(async()=>{
      let closed=true;
      if(session.handle)try{await session.handle.dispose();}catch{closed=false;}
      if(session.profile&&closed)await rm(session.profile,{recursive:true,force:true}).catch(()=>{closed=false;});
      if(!closed&&this.current===session)this.state={...this.state,message:this.state.message+' 临时会话清理未完成，请关闭专用窗口后检查。',cleanupPending:true};
      if(this.current===session)this.current=null;
    })();
    return session.finishing;
  }
  async confirm(id){
    const session=this.current;
    if(!session||id!==session.id||!session.context.manual||this.state.state!=='awaiting_confirmation'||!session.stable)
      throw failure(409,'没有可确认的浏览器登录。');
    session.confirmed=session.stable;if(session.busy)return this.status();clearTimeout(session.timer);
    await this.inspect(session);return this.status();
  }
  // Android 回接：用户从系统浏览器复制 Cookie（或整段请求头），这里走同一条核验→入库链路。
  // 复用 importAccount，因此身份校验、去重、验证状态保护都与 CDP 路径完全一致。
  async submitCookies(id,text){
    const session=this.current;
    if(!session||id!==session.id||this.state.state!=='awaiting_cookie')
      throw failure(409,'当前没有等待粘贴 Cookie 的登录会话。');
    if(session.busy)throw failure(409,'账号正在核验，请等待本次结果。');
    const raw=typeof text==='string'?text.trim():'';
    if(!raw||raw.length>32000||/[\r\n]/.test(raw))throw failure(400,'请粘贴单行 Cookie，例如 sessionid=...; sessionid_ss=...');
    session.busy=true;
    this.update(session,'importing','正在核验粘贴的登录信息并保存到本机…');
    try{
      const result=await this.importAccount(raw,session.context);
      if(!result||typeof result.name!=='string')throw Error('账号核验结果异常。');
      this.update(session,'success',result.updated?'已更新这个账号的登录状态；账号总数保持不变。':'新账号已接入，账号列表会自动刷新。',
        {accountName:result.name.slice(0,64),updated:result.updated});
    }catch(error){
      this.update(session,'awaiting_cookie','接入未完成：'+(error?.status?error.message:'请检查 Cookie 是否完整、是否已登录豆包。'));
      session.busy=false;return this.status();
    }
    session.busy=false;
    await this.finish(session);
    return this.status();
  }
  async cancel({shutdown=false}={}){
    const session=this.current;if(!session)return this.status();
    if(this.state.state==='importing'&&!shutdown)throw failure(409,'账号正在核验，请等待本次结果后再关闭。');
    session.cancelled=true;clearTimeout(session.timer);
    this.update(session,'cancelled','本次浏览器登录已取消，已有账号不受影响。');
    await session.ready;
    await this.finish(session);
    return this.status();
  }
  async dispose(){this.disposed=true;await this.cancel({shutdown:true});}
}
