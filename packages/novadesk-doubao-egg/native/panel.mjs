// SPDX-FileCopyrightText: 2026 novadesk-doubao-egg contributors
// SPDX-License-Identifier: AGPL-3.0-only
import {createReadStream,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {ingress} from '../ingress.mjs';
import {BrowserLogin} from '../browser-login.mjs';
import {createCloudSync} from '../cloud-sync.mjs';
import {readJson,sendJson,parseChat} from './model-api.mjs';

const assets=new URL('../public/',import.meta.url);
const files={'/':['index.html','text/html; charset=utf-8'],'/style.css':['style.css','text/css; charset=utf-8'],
 '/ui.js':['ui.js','text/javascript; charset=utf-8'],'/manage.js':['manage.js','text/javascript; charset=utf-8'],
 '/view.mjs':['view.mjs','text/javascript; charset=utf-8'],'/doubao-work-avatar.png':['doubao-work-avatar.png','image/png']};
const fail=(status,message)=>Object.assign(Error(message),{status});
// AGPL-3.0 §13：本进程一旦对外提供网络交互，须显著提示获取 Corresponding Source 的途径。
const sourceUrl=()=>{
 const env=String(process.env.DW_SOURCE_URL||'').trim();
 if(env)return env;
 try{
  const pkg=JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8'));
  return String(pkg.repository?.url||pkg.homepage||'').replace(/^git\+/,'').replace(/\.git$/,'');
 }catch{return "";}
};
const esc=s=>String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
const sourcePage=()=>{
 const url=sourceUrl();
 let version="";
 try{version=JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8')).version;}catch{}
 const link=url?'<a href="'+esc(url)+'" rel="noopener noreferrer">'+esc(url)+'</a>':'未配置 DW_SOURCE_URL。';
 return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>Corresponding Source</title>'
  +'<body style="font:16px/1.7 system-ui,sans-serif;max-width:44rem;margin:3rem auto;padding:0 1.2rem">'
  +'<h1>Corresponding Source</h1>'
  +'<p>本程序以 <strong>AGPL-3.0-only</strong> 发布，运行版本 <code>'+esc(version)+'</code>。</p>'
  +'<p>依据 AGPL-3.0 §13，与本站点远程交互的任意使用者均可免费取得本运行版本的 Corresponding Source：</p>'
  +'<p>'+link+'</p>'
  +'<p>完整条款见仓库内 <code>LICENSE</code>；本页面不收集任何信息。</p></body></html>';
};
export async function createNativePanel({dir,tmpRoot,services,originForPort,modelOrigin,publicOrigin,proxyToken,shutdown,
 browserLoginOptions={},cloudConfigPath,cloudFetch}){
 const gateway=()=>ingress({port:originForPort(),publicOrigin,proxyToken});
 const apiBase=()=> ((publicOrigin||modelOrigin()||originForPort&&('http://127.0.0.1:'+originForPort()))+'/v1');
 const cloudSync=cloudConfigPath?createCloudSync({configPath:cloudConfigPath,fetchImpl:cloudFetch,
  exportAccounts:services.exportAccounts}):null;
 const login=new BrowserLogin({...browserLoginOptions,tmpRoot,
  async importAccount(cookies,{destination,expectedId}={}){
   // cookies 可能是 CDP 的 Cookie 数组，也可能是用户粘贴的 Cookie 字符串；统一成 normalizeSession 认识的形状。
   const account=await services.importCookies(Array.isArray(cookies)?{cookies}:{cookieHeader:String(cookies??'')},{expectedId,signal:shutdown});
   if(destination==='cloud'){
    const r=await cloudSync.sync([account.id]);
    return {...account,cloudSynced:true,cloudOrigin:r.origin};
   }
   return account;
  },
 });
 async function loginStatus(){
  const remote=!!publicOrigin;
  return {...login.status(),platform:process.platform,browsers:remote?[]:await login.options(),nativeAvailable:false,
   mode:remote?'cloud':'local',cloud:remote?undefined:cloudSync?await cloudSync.status():{configured:false},
   ...(remote?{message:'在本机面板完成浏览器登录，再将账号备份导入云端。'}:{})};
 }
 async function handler(req,res){
  res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','no-referrer');res.setHeader('Cross-Origin-Resource-Policy','same-origin');
  res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
  const g=gateway(),path=req.url;
  const send=v=>sendJson(res,200,v);
  try{
   if(!g.accepts(req)||req.headers['sec-fetch-site']==='cross-site')throw fail(403,'只接受受信任的面板入口。');
   if(req.method==='GET'&&Object.hasOwn(files,path)){
    const [file,type]=files[path];res.writeHead(200,{'Content-Type':type});
    createReadStream(new URL(file,assets)).on('error',()=>res.destroy()).pipe(res);return;
   }
   if(req.method==='GET'&&path==='/source'){
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','X-Corresponding-Source':sourceUrl()||''});
    res.end(sourcePage());return;
   }
   if(req.headers['x-doubao-panel']!=='1'||req.headers.origin&&req.headers.origin!==g.origin)throw fail(403,'面板请求验证失败。');
   if(req.method==='GET'){
    if(path==='/api/snapshot')return send({...services.snapshot(),capabilities:services.capabilities,native:true,apiBase:apiBase(),deployment:g.remote?'cloud':'local',loginAvailable:!g.remote&&(await login.options()).length>0});
    if(path==='/api/login-status')return send(await loginStatus());
    if(path==='/api/models'){const s=services.snapshot();return send({models:s.allModels,selectedModels:s.selectedModels,details:s.modelDetails});}
    throw fail(404,'未找到此面板接口。');
   }
   if(req.method!=='POST'||req.headers.origin!==g.origin)throw fail(403,'面板操作来源不匹配。');
   const d=await readJson(req,['/api/backup/preview','/api/accounts/import'].includes(path)?524288:8192);
   switch(path){
    case '/api/backup/preview':return send(services.preview(d));
    case '/api/backup/import':return send(await services.commit(d));
    case '/api/backup/export':
     if(d.confirmSecrets!==true)throw fail(400,'请确认备份包含登录资料，仅保存到可信位置。');
     return send(services.exportAccounts(d.ids));
    case '/api/accounts/import':{
     if(!g.remote)throw fail(404,'此入口仅用于已认证的云端迁入。');
     const p=services.preview(d);return send(await services.commit({token:p.token,duplicates:'skip'}));
    }
     case '/api/accounts/verify-import':return send(await services.verifyImported(d.id,{signal:shutdown}));
     case '/api/accounts/remove':return send(await services.removeAccount(d.id,{signal:shutdown}));
    case '/api/accounts/batch':{
     const patch={'enable':{enabled:true},pause:{enabled:false},'auto-on':{auto:true},'auto-off':{auto:false}};
     if(!Object.hasOwn(patch,d.action))throw fail(400,'请选择有效批量操作。');
     return send(await services.changeAccounts(d.ids,patch[d.action]));
    }
    case '/api/enable':
    case '/api/auto':
     if(typeof d.enabled!=='boolean')throw fail(400,'请选择有效开关。');
     await services.changeAccounts([d.id],{[path==='/api/auto'?'auto':'enabled']:d.enabled});return send({ok:true});
    case '/api/alias':
     if(typeof d.alias!=='string'||d.alias.length>32||/[\x00-\x1f\x7f]/.test(d.alias))throw fail(400,'备注请使用 32 字以内的单行文字。');
     await services.changeAccounts([d.id],{alias:d.alias.trim()});return send({ok:true});
    case '/api/quota':return send(await services.quota(d.id,{signal:shutdown}));
    case '/api/checkin':return send(await services.checkin(d.id,'manual',{signal:shutdown}));
    case '/api/schedule':return send(await services.setSchedule(d));
    case '/api/models/refresh':return send(await services.refreshCatalog(d.id,{signal:shutdown}));
    case '/api/models/select':return send(await services.setSelected(d.models));
    case '/api/cloud-sync':
     if(g.remote||!cloudSync)throw fail(409,'请先配置本机云端连接。');
     return send(await cloudSync.sync());
    case '/api/login':
     if(g.remote)throw fail(409,'请在本机打开独立浏览器登录，再将账号备份导入云端。');
     if(d.mode!==undefined&&d.mode!=='browser'||d.browserId!==undefined&&!['chrome','edge','system'].includes(d.browserId)||d.destination!==undefined&&!['local','cloud'].includes(d.destination))
      throw fail(400,'请选择可用的浏览器和有效的保存位置。');
     if(d.destination==='cloud'&&!(await cloudSync?.status())?.configured)throw fail(409,'请先配置本机云端连接。');
     if(d.expectedId!==undefined&&!services.snapshot().accounts.some(a=>a.id===d.expectedId))throw fail(404,'未找到要更新的账号。');
     await login.start(d.browserId,{destination:d.destination||'local',expectedId:d.expectedId,manual:typeof d.expectedId==='string'});return send(await loginStatus());
    case '/api/login/confirm':await login.confirm(d.id);return send(await loginStatus());
    case '/api/login/cookies':
     if(typeof d.cookies!=='string')throw fail(400,'请提供单行 Cookie 文本。');
     await login.submitCookies(d.id,d.cookies);return send(await loginStatus());
    case '/api/login/cancel':await login.cancel();return send(await loginStatus());
    case '/api/verification/restore':return send(await services.restore(d.id,d.confirmed));
    case '/api/verification/retest':{
     const requestId='dw-'+randomUUID(),body=parseChat({model:d.model,messages:[{role:'user',content:'请只回复 OK'}]});
     res.setHeader('X-Request-Id',requestId);
     const disconnect=new AbortController(),stop=()=>{if(!res.writableEnded)disconnect.abort();};
     res.once('close',stop);
     try{
      const signal=shutdown?AbortSignal.any([shutdown,disconnect.signal]):disconnect.signal;
      for await(const _ of services.chat(body,{signal,requestId,id:d.id,retest:true})){/* diagnostic: omit reply contents */}
      return send({ok:true,requestId});
     }finally{res.removeListener('close',stop);}
    }
    default:throw fail(404,'未找到该面板操作。');
   }
  }catch(e){
   if(!res.headersSent){const status=Number.isInteger(e?.status)&&e.status>=400&&e.status<=599?e.status:500;
    sendJson(res,status,{error:status===500?'处理未完成，请检查网关状态。':e.message,...(e.upstream_code?{upstream_code:e.upstream_code}:{})});}
   else res.destroy();
  }
 }
 return {handler,async dispose(){await login.dispose();}};
}
