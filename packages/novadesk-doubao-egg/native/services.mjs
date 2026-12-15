// SPDX-FileCopyrightText: 2026 novadesk-doubao-egg contributors
// SPDX-License-Identifier: AGPL-3.0-only
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {dayTime,validTime,same} from '../core.mjs';
import {keyName,customKey,publicKey,readableKey} from '../keys.mjs';
import {jsonShape,label,selectedIds,validId,parseAccountBackup} from '../transfers.mjs';
import {normalizeProviderError} from './protocol.mjs';
import {estimateMessages} from './model-api.mjs';
import {browserCheckin} from './checkin-browser.mjs';
import {onFailure,restore,routable} from './account-state.mjs';

const fail=(status,message,type)=>Object.assign(new Error(message),{status,type});
// 分项额度全部用尽才算耗尽；任一窗口还有余量就继续参与路由。
const quotaExhausted=windows=>{
 if(!Array.isArray(windows)||!windows.length)return false;
 return windows.every(w=>Number.isFinite(w?.percent)?w.percent>=100:Number.isFinite(w?.total)&&Number.isFinite(w?.used)?w.used>=w.total:false);
};
// 豆包领取结果是异步确认的：pending 后至少隔这么久再复查，避免打爆上游。
const RECHECK_MS=3*60_000;
// 每个账号每个自然日只自动复查一次：复查仍未落账即判账号异常，此后只接受手动触发。
const RECHECK_LIMIT=1;
// 瞬时失败换号：单个请求最多试几个号、每次之间等多久。
const FAILOVER_LIMIT=3;
const FAILOVER_DELAY_MS=400;
// 一次请求的首字总预算：多个号轮流超时时共享这一份，避免 N×90s 串行叠加（3 号曾达 270s）。
const REQUEST_FIRST_BYTE_MS=90000;
// 停滞预算同理：未出正文就停住的轮次共用一份，避免 N×120s 叠加（3 号曾达 360s）。
const REQUEST_STALL_MS=120000;
// 豆包单模型上下文上限：128k tokens = 131072。
const CONTEXT_LIMIT=131072;
const digest=v=>createHash('sha256').update(v).digest('hex');
const modelId=m=>typeof m==='string'&&/^[\w.:/%+\-]{1,160}$/.test(m);
const cleanModels=ms=>[...new Set(Array.isArray(ms)?ms.filter(modelId):[])].slice(0,100);
// 选择为空 = 放行全部；否则只放行交集，且保持清单原有顺序。
const filteredModels=(models,selected)=>{
 if(!Array.isArray(selected)||!selected.length)return models;
 const keep=new Set(selected.filter(modelId));
 return models.filter(m=>keep.has(m));
};
const friendly=(v,max=64)=>label(v).slice(0,max);
const freshKey=()=> 'sk-de-'+randomBytes(32).toString('base64url');
const BAD_NAMES=new Set(['__proto__','constructor','prototype']);
export function normalizeSession(s){
 const raw=Array.isArray(s?.cookies)?s.cookies.filter(c=>c?.path==='/'&&['doubao.com','www.doubao.com'].includes(String(c.domain).replace(/^\./,''))&&(!c.expires||c.expires<0||c.expires>Date.now()/1000)).map(c=>c.name+'='+c.value).join('; '):s?.cookieHeader;
 if(typeof raw!=='string'||raw.length>32000||/[^\x20-\x7e]/.test(raw))throw fail(400,'豆包网页登录快照格式有误。');
 const pairs=new Map();
 for(const part of raw.split(';')){
  const m=/^\s*([!#$%&'*+.^_\x60|~A-Za-z0-9-]+)=([\x21-\x3a\x3c-\x7e]*)\s*$/.exec(part);
  if(!m)throw fail(400,'豆包网页登录快照格式有误。');
  pairs.set(m[1],m[2]);
 }
 if(!pairs.get('sessionid')&&!pairs.get('sessionid_ss'))throw fail(400,'登录快照缺少豆包会话。');
 const session={cookieHeader:[...pairs].map(([k,v])=>k+'='+v).join('; ')};
 for(const k of ['deviceId','webId','fingerprint','clientVersion','userAgent','channel','chromiumVersion'])
  if(typeof s[k]==='string'&&s[k].length<=512&&/^[\x20-\x7e]+$/.test(s[k]))session[k]=s[k];
 return session;
}

function backupRows(value){
 jsonShape(value);
 if(value?.version===2)return parseAccountBackup(value).map(a=>({
  id:a.id,name:a.name,session:normalizeSession(a.pluginSecret),identity:'',enabled:true,auto:false,alias:'',
 }));
 if(value?.schema!=='doubao-work-accounts/v1'||value.version!==3||!Array.isArray(value.accounts)||value.accounts.length<1||value.accounts.length>20)throw fail(400,'请选择豆包工作账号备份，每次 1–20 个账号。');
 const ids=new Set();
 return value.accounts.map(a=>{
   if(!['doubaoegg','doubaowork'].includes(a?.provider)||!validId(a.id)||ids.has(a.id))throw fail(400,'账号备份中有重复、无效或非豆包工作账号。');
  ids.add(a.id);
  return {id:a.id,name:friendly(a.name)||'豆包工作账号',session:normalizeSession(a.session),identity:'',
   enabled:a.enabled!==false,auto:a.auto===true,alias:friendly(a.alias,32)};
 });
}

export async function createNativeServices({store,client,now=Date.now,bootstrapKey,chromeBin,checkinImpl,firstByteBudgetMs=REQUEST_FIRST_BYTE_MS,stallBudgetMs=REQUEST_STALL_MS}={}){
 await store.mutate(d=>{
  if(!d.keys.some(k=>k.builtIn)){
   const key=readableKey(bootstrapKey)?bootstrapKey:freshKey();
   d.keys.push({id:randomUUID(),name:'默认 Key',key,hash:digest(key),enabled:true,builtIn:true,createdAt:now(),allowedModels:[]});
  }
 });
 const busy=new Set(),quarantined=new Set(),previews=new Map();
 let cursor=0,ticking=false,closed=false;
// 账号级冷却：瞬时失败后短时间内不再被选中，避免两个号轮流撞同一个抖动窗口。
const cooldown=new Map();
const COOLDOWN_MS=2000;
 const find=(list,id)=>{
  if(!validId(id))throw fail(400,'账号标识无效。');
  const a=list.find(a=>a.id===id);if(!a)throw fail(404,'未找到这个豆包工作账号。');return a;
 };
 const pkey=k=>publicKey(k,k.builtIn?k.key:undefined);
 const keyFor=(rows,id)=>{const k=rows.find(k=>k.id===id);if(!k)throw fail(404,'未找到此 Key。');return k;};
 const keys={
  defaultKey:()=>store.snapshot().keys.find(k=>k.builtIn).key,
  list:()=>({keys:store.snapshot().keys.map(pkey)}),
  authenticate(token){
   if(!readableKey(token))return null;
   const hash=digest(token);const k=store.snapshot().keys.find(row=>row.enabled&&same(hash,row.hash));
   return k?{id:k.id,allowedModels:k.allowedModels}:null;
  },
  create(input){
   if(Object.keys(input).some(k=>!['name','key','requestId'].includes(k)))throw fail(400,'Key 创建参数包含不支持的字段。');
   const name=keyName(input.name),requested=customKey(input.key),id=input.requestId;
   if(typeof id!=='string'||!/^[\w-]{16,80}$/.test(id))throw fail(400,'请重新打开创建窗口。');
   const fingerprint=digest(JSON.stringify([name,requested]));
   return store.mutate(d=>{
    d.requests=d.requests.filter(r=>r.at>now()-900000);
    const prior=d.requests.find(r=>r.id===id);
    if(prior){if(prior.fingerprint!==fingerprint)throw fail(409,'创建内容已变化，请重新打开窗口。');return {created:pkey(keyFor(d.keys,prior.keyId))};}
    if(d.keys.length>=256||d.requests.length>=128)throw fail(429,'Key 数量或近期创建次数已达上限。');
    const key=requested||freshKey(),hash=digest(key);
    if(d.keys.some(k=>same(k.hash,hash)))throw fail(409,'这把 Key 已存在。');
    const row={id:randomUUID(),key,hash,name,enabled:true,createdAt:now(),allowedModels:[]};
    d.keys.push(row);d.requests.push({id,fingerprint,keyId:row.id,at:now()});return {created:pkey(row)};
   });
  },
  update({id,name,enabled,allowedModels}){
   const patch={};
   if(name!==undefined)patch.name=keyName(name);
   if(enabled!==undefined){if(typeof enabled!=='boolean')throw fail(400,'Key 状态应为开关值。');patch.enabled=enabled;}
   if(allowedModels!==undefined){if(!Array.isArray(allowedModels)||allowedModels.length>100||allowedModels.some(m=>!modelId(m)))throw fail(400,'模型范围需为有效的模型 ID 列表。');patch.allowedModels=[...new Set(allowedModels)];}
   if(!Object.keys(patch).length)throw fail(400,'请选择需要更新的字段。');
   return store.mutate(d=>{const k=keyFor(d.keys,id);if(k.builtIn&&(patch.name!==undefined||patch.enabled!==undefined))throw fail(409,'默认 Key 名称与开关保留；模型范围可调。');Object.assign(k,patch);return {updated:pkey(k)};});
  },
  reveal:id=>({key:keyFor(store.snapshot().keys,id).key}),
 };
 const date=()=>dayTime(new Date(now()));
 const ready=a=>routable(a,now())&&!a.verificationRestored&&!quarantined.has(a.id)&&(cooldown.get(a.id)||0)<=now();
 const exposed=(a,scheduler)=>{
  const attempt=scheduler.attempted[a.id],today=attempt?.day===date().day;
  return {id:a.id,name:a.alias||a.name,sourceName:a.name,alias:a.alias,
   // identity 是上游 /passport/account/info/v2/ 给的账号 ID，也正是宿主 plugin-auth.json
   // 里每条 doubaoegg 记录存的 accountId。之前这里只输出 imported:!a.identity，
   // 结果宿主拿 accountId 来对账时对不上任何账号，只能静默退回第一条。
   identity:a.identity||'',
   enabled:a.enabled,auto:a.auto,
   available:!quarantined.has(a.id)&&(a.state==='ready'||a.state==='rate_limited'),imported:!a.identity,routable:ready(a),state:a.state,
   retestPending:a.verificationRestored===true,upstreamCode:a.upstreamCode||0,failureAt:a.failureAt||0,
   lastRequestId:a.lastRequestId||'',checked:today&&['claimed','done'].includes(attempt.status),
   checkinAt:today?attempt.at:0,attempt:today?attempt.status:'',checkinStatus:'',rechecks:today?Number(attempt?.rechecks)||0:0,
   plan:a.plan||'',quota:a.quota||[],quotaState:a.quotaState||'unknown',models:a.models||[],exhausted:a.exhausted===true};
 };
 const allModels=(accounts=store.snapshot().accounts)=>cleanModels(accounts.filter(a=>a.enabled).flatMap(a=>a.models||[]));
 // 放行的模型 = 清单与用户选择取交集；没选过（空数组）= 放行全部。
 // 这样 NovaDesk 侧看到的 /v1/models 直接受面板选择影响，路由归属仍交给 NovaDesk。
 const catalog=(accounts=store.snapshot().accounts,selected=store.snapshot().selectedModels)=>
  filteredModels(allModels(accounts),selected);
 const classify=e=>normalizeProviderError(e,{httpStatus:e?.status||502});
 async function failed(account,error,requestId,{retest=false}={}){
  const e=classify(error);
  // 上游 5xx / 连接断开这类没有改账号状态的瞬时失败，标出来供换号重试。
  if(error?.transient===true&&!e.state)e.transient=true;
  if(e.state){
   quarantined.add(account.id);
   await store.mutate(d=>{
   const a=find(d.accounts,account.id);
    if(a.epoch===account.epoch){
     Object.assign(a,onFailure(a,{upstream_code:e.upstream_code,status:e.status,retryAfterMs:error?.retryAfterMs},{now:now(),requestId}));
     if(retest||account.state==='needs_verification')Object.assign(a,{state:'needs_verification',retryAt:0,verificationRestored:false});
    }
   });
   quarantined.delete(account.id);
  }
  return e;
 }
 async function importCookies(input,{expectedId,signal}={}){
  const session=normalizeSession(input);
  let info,models=[],modelMeta={},catalogState='unknown';
  try{info=await client.identity(session,{signal});}catch(e){throw classify(e);}
  const identity=info?.identity;
  if(typeof identity!=='string'||!identity||identity.length>256||/[\x00-\x1f\x7f]/.test(identity))throw fail(502,'豆包未确认账号身份。');
  const existing=store.snapshot().accounts;
  const target=expectedId?find(existing,expectedId):existing.find(a=>a.identity===identity);
  if(target?.identity&&target.identity!==identity)throw fail(409,'登录的账号与所选账号不同。');
  // Identity alone must not clear a chat challenge or trigger extra requests on a paused account.
  if(target?.state!=='needs_verification'&&!target?.verificationRestored&&(client.modelCatalog||client.models)){
   try{
    if(client.modelCatalog){
     // 带倍率的目录：同时落模型 ID 与每个模型的倍率元数据
     const rows=(await client.modelCatalog(session,{signal})).filter(r=>modelId(r?.id));
     models=cleanModels(rows.map(r=>r.id));
     const keep=new Set(models);
     for(const r of rows)if(keep.has(r.id))modelMeta[r.id]={rate:Number.isFinite(r.rate)?r.rate:null,rateText:typeof r.rateText==='string'?r.rateText.slice(0,100):''};
    }else models=cleanModels(await client.models(session,{signal}));
    catalogState='ok';
   }catch(e){const n=classify(e);if(n.state){if(target)await failed(target,n,randomUUID());throw n;}}
  }
  signal?.throwIfAborted();
  return store.mutate(d=>{
   signal?.throwIfAborted();
   const verified=d.accounts.find(a=>a.identity===identity);
   const a=expectedId?find(d.accounts,expectedId):verified;
   if((a?.identity&&a.identity!==identity)||(verified&&verified.id!==a?.id))throw fail(409,'此身份已经关联到其他账号。');
   if(a&&busy.has(a.id))throw fail(409,'账号正在执行任务，请结束后再更新登录。');
   const preserved=a?.state==='needs_verification'||a?.verificationRestored;
   const row={id:a?.id||randomUUID(),identity,name:friendly(info.name)||'豆包工作账号',alias:a?.alias||'',session,
    enabled:a?.enabled??true,auto:a?.auto??false,epoch:randomUUID(),
    state:preserved?a.state:'ready',verificationRestored:preserved&&a.verificationRestored===true,
    models:catalogState==='ok'?models:a?.models||[],catalogState,
    modelMeta:catalogState==='ok'?modelMeta:a?.modelMeta||{}};
   if(preserved)for(const k of ['upstreamCode','failureAt','failureType','lastRequestId','restoredAt'])if(a[k]!==undefined)row[k]=a[k];
   if(a)Object.assign(a,row);else{if(d.accounts.length>=200)throw fail(409,'账号数已达上限。');d.accounts.push(row);}
   return {id:row.id,name:row.alias||row.name,updated:!!a};
  });
 }
 function purge(){for(const [token,p] of previews)if(p.until<=now())previews.delete(token);}
 function preview(value){
  const rows=backupRows(value),current=store.snapshot().accounts;
  purge();if(previews.size>=3)previews.delete(previews.keys().next().value);
  const token=randomUUID(),expiresAt=now()+600000;
  previews.set(token,{rows,until:expiresAt});
  const accounts=rows.map(a=>({id:a.id,name:a.name,duplicate:current.some(b=>b.id===a.id)}));
  return {token,expiresAt,total:rows.length,duplicates:accounts.filter(a=>a.duplicate).length,accounts};
 }
 async function commit({token,duplicates}){
  if(!['skip','update'].includes(duplicates))throw fail(400,'请选择重复账号处理方式。');
  purge();const item=previews.get(token);if(!item)throw fail(409,'预览已过期，请重新选择文件。');
  previews.delete(token);
  return store.mutate(d=>applyRows(d,item.rows,duplicates));
 }
 function applyRows(d,rows,duplicates){
  const result={total:rows.length,added:0,updated:0,skipped:0,failed:0};
  for(const a of rows){
   const existing=d.accounts.find(b=>b.id===a.id);
   // A file does not prove identity. Never replace a verified session with an unverified backup.
   if(existing&&(duplicates==='skip'||existing.identity||busy.has(a.id))){result.skipped++;continue;}
   if(!existing&&d.accounts.length>=200){result.failed++;continue;}
   const row={...a,epoch:randomUUID(),state:'needs_login',models:[]};
   if(existing){Object.assign(existing,row);result.updated++;}else{d.accounts.push(row);result.added++;}
  }
  return result;
 }
 async function migrateLegacy(input){
  const rows=[];
  for(let i=0;i<input.accounts.length;i+=20)rows.push(...backupRows({schema:'doubao-work-accounts/v1',version:3,accounts:input.accounts.slice(i,i+20)}));
  return store.mutate(d=>{
   const pristine=d.accounts.length===0;
   const result=applyRows(d,rows,'skip');
   if(pristine){d.scheduler.enabled=input.scheduler.enabled;d.scheduler.time=input.scheduler.time;
    d.scheduler.attempted=Object.fromEntries(Object.entries(input.scheduler.attempted).filter(([id])=>rows.some(r=>r.id===id)));}
   return result;
  });
 }
 async function verifyImported(id,options={}){
  const a=find(store.snapshot().accounts,id);
  if(a.identity||a.state!=='needs_login')throw fail(409,'请选择待核验的备份账号。');
  return importCookies(a.session,{expectedId:id,signal:options.signal});
 }
 function exportAccounts(ids){
  if(ids!==undefined)selectedIds(ids);
  const all=store.snapshot().accounts,rows=ids?ids.map(id=>find(all,id)):all;
  if(rows.length<1||rows.length>20)throw fail(400,'每份备份可包含 1–20 个账号。');
  const out={schema:'doubao-work-accounts/v1',version:3,exportedAt:now(),accounts:rows.map(({id,name,alias,enabled,auto,session})=>({provider:'doubaoegg',id,name,alias,enabled,auto,session}))};
  jsonShape(out);return out;
 }
 async function changeAccounts(ids,patch){
  selectedIds(ids);
  return store.mutate(d=>{for(const id of ids)Object.assign(find(d.accounts,id),patch);return {completed:ids.length,unknown:0,notAttempted:0};});
 }
 async function removeAccount(id,{signal}={}){
  selectedIds([id]);
  if(busy.has(id)||quarantined.has(id))throw fail(409,'该账号正在处理请求，请稍后再删除。');
  await store.mutate(d=>{
   const i=d.accounts.findIndex(a=>a.id===id);
   if(i<0)throw fail(404,'未找到要删除的账号。');
   d.accounts.splice(i,1);
   if(d.scheduler?.attempted)delete d.scheduler.attempted[id];
   return {removed:id};
  });
  return {ok:true,id};
 }
 // 重新拉一次模型目录，把倍率写进库：旧账号在加 modelMeta 之前导入过，倍率为空，
// 需要一次显式刷新才看得到真实倍率。
async function refreshCatalog(id,{signal}={}){
  if(!client.modelCatalog&&!client.models)throw fail(503,'模型目录尚未接入。');
  const a=find(store.snapshot().accounts,id);
  // 读目录是只读操作，不消耗对话额度，也不解除验证状态；只在真上游已判定需验证时拦住。
  if(a.state==='needs_verification')throw fail(409,'该账号需先在豆包官网完成人工验证，再刷新目录。');
  if(busy.has(id))throw fail(409,'该账号正在处理另一请求。');
  let models,meta={};
  busy.add(id);
  try{
   if(client.modelCatalog){
    const rows=(await client.modelCatalog(a.session,{signal})).filter(r=>modelId(r?.id));
    models=cleanModels(rows.map(r=>r.id));
    const keep=new Set(models);
    for(const r of rows)if(keep.has(r.id))meta[r.id]={rate:Number.isFinite(r.rate)?r.rate:null,rateText:typeof r.rateText==='string'?r.rateText.slice(0,100):''};
   }else models=cleanModels(await client.models(a.session,{signal}));
  }catch(e){throw classify(e);}
  finally{busy.delete(id);}
  if(!models.length)throw fail(502,'豆包工作模型目录为空或已变化。');
  return store.mutate(d=>{
   const x=find(d.accounts,id);
   x.models=models;x.modelMeta=meta;x.catalogState='ok';
   return {ok:true,models:models.length,rated:Object.values(meta).filter(m=>m.rate!==null).length};
  });
 }
 // 设置放行清单：selected 必须落在当前可用模型内；传空数组 = 放行全部。
 // 只影响 /v1/models 与选路前的模型白名单，路由归属仍由 NovaDesk 决定。
 function setSelected(models){
  if(!Array.isArray(models)||models.length>100||models.some(m=>!modelId(m)))throw fail(400,'模型选择需为有效的模型 ID 列表。');
  const available=new Set(allModels());
  const wanted=[...new Set(models)];
  const unknown=wanted.filter(m=>!available.has(m));
  if(unknown.length)throw fail(409,'这些模型当前不可用：'+unknown.slice(0,5).join('、'));
  return store.mutate(d=>{d.selectedModels=wanted;return {selected:d.selectedModels,count:d.selectedModels.length};});
 }
 async function quota(id,{signal}={}){
  if(!client.quota)throw fail(503,'额度查询尚未接入。');
  const a=find(store.snapshot().accounts,id);
  if(!ready(a))throw fail(409,'该账号目前未就绪。');
  if(busy.has(id))throw fail(409,'该账号正在处理另一请求。');
  busy.add(id);
  try{
   const data=await client.quota(a.session,{signal});
   await store.mutate(d=>{const x=find(d.accounts,id);if(x.epoch===a.epoch){x.plan=friendly(data?.plan);x.quota=(Array.isArray(data?.windows)?data.windows:[]).slice(0,8).map(q=>({label:friendly(q.label),view:friendly(q.view)}));x.quotaState='ok';x.exhausted=(data?.exhausted===true)||quotaExhausted(data?.windows);}});
   return {ok:true};
  }catch(e){throw await failed(a,e,randomUUID());}finally{busy.delete(id);}
 }
 async function checkin(id,trigger='manual',{signal}={}){
  // 签到已切到浏览器路径：client.checkin（协议签到）不再是必需项。
  if(!client.checkin&&typeof checkinImpl!=='function')throw fail(503,'签到尚未接入。');
  const state=store.snapshot(),a=find(state.accounts,id),{day,time}=date(),old=state.scheduler.attempted[id];
  if(!ready(a))throw fail(409,'该账号目前未就绪，签到已暂停。');
  if(busy.has(id))throw fail(409,'该账号正在处理另一请求。');
  if(trigger==='schedule'&&(!state.scheduler.enabled||!a.auto||time<state.scheduler.time||old?.day===day))return {status:'skipped',message:'当前无需自动签到。'};
  if(old?.day===day&&['done','claimed'].includes(old.status))return {status:'done',message:'今日已签到。'};
  // 账号异常 = 自动复查已用尽且仍未确认。此后只接受手动触发。
  const manualRetry=trigger==='manual'&&old?.day===day&&old.status==='abnormal';
  // recheck 是纯复查：绝不重复 claim，只读 detail 看豆包是否已落账。
  const queryOnly=!manualRetry&&(trigger==='recheck'||(old?.day===day&&old.reserved===true));
  busy.add(id);
  try{
   await store.mutate(d=>{
    const prev=d.scheduler.attempted[id],sameDay=prev?.day===day;
    d.scheduler.attempted=Object.fromEntries(Object.entries(d.scheduler.attempted).filter(([,v])=>v.day===day));
    d.scheduler.attempted[id]={day,at:now(),status:'submitting',reserved:queryOnly,
     // 复查次数按自然日累计，跨重启保留，用于「只自动复查一次」的判定。
     rechecks:sameDay&&!manualRetry?Number(prev?.rechecks)||0:0,
     ...(sameDay&&prev?.claimedToday===true?{claimedToday:true}:{})};
   });
   let status;
   try{
const result=await browserCheckin(a.session,{signal,queryOnly,chromium:chromeBin,impl:checkinImpl,async reserve(){
       // recheck 只复查，绝不发起新的领取。
       if(trigger==='recheck')throw fail(409,'复查中，不重复领取。');
       if(date().day!==day)throw fail(409,'领取日期已变化，请重新签到。');
      await store.mutate(d=>{
       const x=d.scheduler.attempted[id],current=find(d.accounts,id);
       if(x?.day!==day||!ready(current)||date().day!==day)throw fail(409,'签到状态已变化。');
// 同一自然日内只允许一次真实领取；已 reserved 的重复点击走纯查询，不再二次 claim。
        // 例外：账号异常后的手动重试由用户显式发起，允许重新领取一次。
        if(x.claimedToday===true&&!manualRetry)throw fail(409,'今日已提交过领取，正在复查结果。');
       x.reserved=true;x.claimedToday=true;
      });
     }});
status=['claimed','done','inactive','ineligible','pending','failed','auth','unavailable','error'].includes(result?.status)?result.status:'unknown';
    }catch(e){
     const n=await failed(a,e,randomUUID());
     // 复查失败不代表状态变化：保持 pending 等下一轮，不把账号打成 unknown。
     status=trigger==='recheck'?'pending':(n.state==='needs_verification'?'captcha':'unknown');
    }
// 自动复查只给一次机会：复查后仍未确认落账 → 标记账号异常，调度器当日不再尝试。
     // 手动重试若仍未确认，同样收敛为异常，避免无限循环。
     // 计数口径：本次复查也算一次，达上限即异常（旧口径用复查前值，需两轮才触发，已修）。
     const used=trigger==='recheck'?(Number(old?.rechecks)||0)+1:(Number(old?.rechecks)||0);
     if(status==='pending'&&(trigger==='recheck'||manualRetry)&&used>=RECHECK_LIMIT)status='abnormal';
     await store.mutate(d=>{
      const x=d.scheduler.attempted[id];if(x?.day!==day)return;
      Object.assign(x,{status,at:now()});
      if(trigger==='recheck')x.rechecks=(Number(x.rechecks)||0)+1;
      if(trigger!=='recheck')d.records.unshift({name:a.alias||a.name,at:now(),source:trigger,outcome:status});
      d.records=d.records.slice(0,60);
     });
   return {status,message:{done:'今日签到已由豆包确认。',claimed:'签到成功，已回查确认。',inactive:'此账号当前没有每日签到活动。',ineligible:'今日任务尚未满足领取条件。',pending:'领取结果待确认，稍后自动复查一次。',abnormal:'复查仍未确认，已标记账号异常；自动任务已停止，请手动重试。',captcha:'需要在豆包官网完成验证，已暂停该账号。',failed:'签到未完成，请查看面板记录。',auth:'登录 Cookie 已失效，请重新导入。',unavailable:'未找到 chromium，无法进行浏览器签到。',error:'签到执行出错，请查看面板记录。',unknown:'结果待核对。'}[status]};
  }finally{busy.delete(id);}
 }
async function tick({signal}={}){
   if(closed||ticking||(!client.checkin&&typeof checkinImpl!=='function'))return;
   const s=store.snapshot(),{day,time}=date();
   ticking=true;
   try{
    for(const a of s.accounts){
     if(closed||signal?.aborted)break;
     if(busy.has(a.id)||!ready(a))continue;
     const tried=s.scheduler.attempted[a.id];
     // 自动签到：仅在计划开启、到点、今日未尝试时触发。
     if(a.auto&&s.scheduler.enabled&&time>=s.scheduler.time&&tried?.day!==day){
      await checkin(a.id,'schedule',{signal}).catch(()=>{});
      continue;
     }
     // 领取结果在豆包侧异步确认：pending 的号自动复查一次，落账即转 done。
     // 这条不受「每日计划」开关限制——手动签到的号同样需要复查。
     // 复查次数用尽或已判异常后不再自动尝试，只能由用户手动触发。
     const claimable=tried?.claimedToday===true||tried?.reserved===true;
     const rechecks=Number(tried?.rechecks)||0;
     if(tried?.day===day&&tried.status==='pending'&&claimable&&rechecks<RECHECK_LIMIT&&now()-(tried.at||0)>=RECHECK_MS){
      await checkin(a.id,'recheck',{signal}).catch(()=>{});
     }
    }
   }finally{ticking=false;}
  }
 function select(model,{id,retest=false,exclude}={}){
  const skip=new Set(exclude||[]);
  const list=store.snapshot().accounts.filter(a=>a.enabled&&!skip.has(a.id));
  if(retest){
   const a=find(list,id);
   if(!a.verificationRestored||a.state!=='ready'||!a.models.includes(model)||busy.has(id))throw fail(409,'该账号当前没有可执行的验证复测。');
   return a;
  }
  const eligible=list.filter(a=>a.models.includes(model));
  const readyRows=eligible.filter(a=>ready(a));
  const free=readyRows.filter(a=>!busy.has(a.id));
  if(free.length)return free[cursor++%free.length];
  if(readyRows.length)throw fail(429,'可用账号正在处理请求。','accounts_busy');
  if(eligible.some(a=>a.state==='needs_verification'))throw normalizeProviderError({code:710022004});
  if(eligible.some(a=>a.verificationRestored))throw fail(409,'请先在面板完成指定账号的人工复测。','verification_retest_pending');
  if(eligible.some(a=>a.state==='rate_limited'))throw normalizeProviderError({},{httpStatus:429});
  if(eligible.length&&eligible.every(a=>a.exhausted===true))throw fail(503,'该模型的账号额度均已耗尽，已自动轮空。','accounts_exhausted');
  throw fail(503,'该模型目前没有就绪的豆包工作账号。','no_available_account');
 }
 async function runOn(a,{body,signal,requestId,retest,account,firstByteMs,stallMs}){
  busy.add(a.id);
  return {a,async *stream(){
   let produced=false;
   try{
    if(retest)await store.mutate(d=>{
     const x=find(d.accounts,a.id);
     if(!x.verificationRestored||x.epoch!==a.epoch||!x.enabled)throw fail(409,'验证复测状态已变化。');
     // Reserve before sending. Interrupted/crashed probes remain paused.
     x.verificationRestored=false;x.state='needs_verification';
    });
    for await(const delta of client.chat(a.session,body,{signal,firstByteMs,stallMs})){
     signal?.throwIfAborted();
     // P3：usage 不占 produced，不影响空响判定；它是计登而非正文。
     if(delta?.usage&&typeof delta.usage==='object')yield {usage:delta.usage};
     if(typeof delta?.content==='string'&&delta.content){produced=true;yield {content:delta.content};}
     else if(typeof delta?.reasoning_content==='string'&&delta.reasoning_content)yield {reasoning_content:delta.reasoning_content};
    }
    signal?.throwIfAborted();
    if(!produced)throw fail(502,'豆包工作未返回文本。');
    if(retest)await store.mutate(d=>{const x=find(d.accounts,a.id);if(x.epoch===a.epoch){x.state='ready';x.upstreamCode=0;x.failureType='';x.retryAt=0;}});
   }catch(e){
    if(signal?.aborted)throw e;
    const n=await failed(a,e,requestId,{retest});
    // 只标记「瞬时 + 尚未吐出任何正文」为可换号；已输出只能原样报错，不重发。
    // state 为空 = 瞬时失败，没有改动账号状态，可以换号重发；state 非空 = 需人工处理。
    n.switchable=(n.retryable===true||n.transient===true)&&!produced&&!n.state;
    throw n;
   }finally{busy.delete(a.id);}
  }};
 }
 async function* chat(body,{signal,requestId,id,retest=false}={}){
  if(closed||!client.chat)throw fail(503,'豆包工作转发尚未就绪。','upstream_unavailable');
  // 128k 硬闸：服务层再兜一次，绕过 HTTP 解析也不放超限请求进上游。
  const estimated=estimateMessages(Array.isArray(body?.messages)?body.messages:[]);
  if(estimated>CONTEXT_LIMIT)throw fail(400,'上下文约 '+estimated+' tokens，超过豆包 128k（131072）上限，请精简历史或清空会话。','context_length_exceeded');
  if(retest){const a=select(body.model,{id,retest});yield* (await runOn(a,{body,signal,requestId,retest})).stream();return;}
  const tried=[];
  let last=null;
  // 请求级首字预算：所有换号轮次共用，每轮取「剩余量」，用完就直接报最后一错，不再新开 90s。
  const budgetStart=now(),budgetDeadline=budgetStart+firstByteBudgetMs;
  const stallDeadline=budgetStart+stallBudgetMs;
  for(let round=0;round<FAILOVER_LIMIT;round++){
   let a;
   try{a=select(body.model,{exclude:tried});}
   catch(e){if(last&&!signal?.aborted)throw last;throw e;}
   tried.push(a.id);
   try{
    // 剩余预算不够一个最小可用窗口时，不再开新号（否则又白等一个满额预算）。
    const remaining=budgetDeadline-now();
    if(remaining<=0)throw last||fail(504,'豆包工作首字预算已耗尽。','first_byte_budget_exhausted');
    // 停滞剩余量同理收窄：只剩几十毫秒时不再新开一个满额停滞窗口。
    const stallRemaining=Math.max(1,Math.min(remaining,stallDeadline-now()));
    yield* (await runOn(a,{body,signal,requestId,retest:false,firstByteMs:remaining,stallMs:stallRemaining})).stream();
    return;
   }catch(e){
    if(signal?.aborted)throw e;
    if(e?.switchable!==true)throw e;
    last=e;
    // 给刚失败的号挂冷却，别让它在下一轮又被选中。
    // 与 ready() 的 now() 同源：混用 Date.now() 会让冷却在注入时钟下失效或永锁。
    cooldown.set(a.id,now()+COOLDOWN_MS);
    // 瞬时失败：停一拍再换下一个号，避免同一个瞬间又撞上同一类抖动。
    // round 从 0 起，用 (round+1) 保证第一次换号前也有停顿；否则「停一拍」只是注释。
    await new Promise(r=>setTimeout(r,FAILOVER_DELAY_MS*(round+1)));
   }
  }
  throw last||fail(503,'该模型暂时没有可用账号。','no_available_account');
 }
 return {
  keys,importCookies,verifyImported,migrateLegacy,preview,commit,exportAccounts,changeAccounts,removeAccount,refreshCatalog,setSelected,quota,checkin,tick,catalog,chat,
  capabilities:{chat:!!client.chat,quota:!!client.quota,checkin:!!client.checkin||typeof checkinImpl==='function'},
  async restore(id,confirmed){
   if(busy.has(id))throw fail(409,'账号正在处理请求。');
   return store.mutate(d=>{const a=find(d.accounts,id);if(!a.enabled)throw fail(409,'请先启用该账号。');Object.assign(a,restore(a,{confirmed,now:now()}));return {ok:true};});
  },
  setSchedule({enabled,time}){
   if(typeof enabled!=='boolean'||!validTime(time))throw fail(400,'请选择有效的北京时间。');
   return store.mutate(d=>{Object.assign(d.scheduler,{enabled,time});return {enabled,time};});
  },
  snapshot(){
   const d=store.snapshot(),{enabled,time}=d.scheduler;
   const all=allModels(d.accounts);
   const models=filteredModels(all,d.selectedModels);
   // 倍率按模型聚合：同一模型在不同账号下取最先写下的非空值，冲突时保留最小值。
   const meta={};
   for(const a of d.accounts){if(!a.enabled)continue;for(const [id,m] of Object.entries(a.modelMeta||{})){
    if(!all.includes(id))continue;
    const rate=Number.isFinite(m?.rate)?m.rate:null;
    if(!meta[id])meta[id]={id,rate,rateText:typeof m?.rateText==='string'?m.rateText:'',accounts:0};
    else if(rate!==null&&(meta[id].rate===null||rate<meta[id].rate))meta[id].rate=rate;
    meta[id].accounts++;
   }}
   // 明细按全量清单生成，再按放行清单裁掉未选中的：界面既要知道有哪些，也要知道放不放行。
   const details=all.map(id=>({...meta[id]||{id,rate:null,rateText:'',accounts:0},context:Number.isFinite(meta[id]?.context)?meta[id].context:CONTEXT_LIMIT,output:Number.isFinite(meta[id]?.output)?meta[id].output:16384,selected:!d.selectedModels?.length||models.includes(id)}));
   return {accounts:d.accounts.map(a=>exposed(a,d.scheduler)),models,selectedModels:d.selectedModels||[],allModels:all,
    modelDetails:details,records:d.records,scheduler:{enabled,time},
    updatedAt:now(),availability:{models:d.accounts.some(a=>a.catalogState==='ok')||!d.accounts.length,quota:!!client.quota,records:true}};
  },
  close(){closed=true;previews.clear();},
 };
}
