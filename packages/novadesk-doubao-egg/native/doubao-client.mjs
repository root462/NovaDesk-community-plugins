// SPDX-FileCopyrightText: 2026 novadesk-doubao-egg contributors
// SPDX-License-Identifier: AGPL-3.0-only
import {createHash,randomUUID} from 'node:crypto';
import {normalizeProviderError,upstreamCode} from './protocol.mjs';
import {decodeEvents} from './doubao-stream.mjs';
import {createChatBrowser} from './chat-browser.mjs';

const ORIGIN='https://www.doubao.com';
// 自定义 fetch 用 keep-alive dispatcher：安卓网络每次新建 TLS 握手最容易被掐。
// 只有 Node 带 undici 时才装配，失败就回落到全局 fetch，不影响其他平台。
let pooledFetch=null;
try{
 const {Agent,setGlobalDispatcher}=await import('undici');
 setGlobalDispatcher(new Agent({connections:8,keepAliveTimeout:60000,keepAliveMaxTimeout:120000,pipelining:1}));
 pooledFetch=(...a)=>fetch(...a);
}catch{pooledFetch=null;}
const ROUTES=Object.freeze({
 identity:'/passport/account/info/v2/',
 launch:'/alice/user/launch',
 models:'/alice/slot/action_bar_v3/brief_list',
 quota:'/alice/commerce/sale/subscription/overview/',
 quotaName:'/alice/commerce/sale/subscription/entry/config/',
 detail:'/alice/ug/campaign/v3/detail/',
 list:'/alice/ug/campaign/list/',
 claim:'/alice/ug/campaign/item/reward/claim/',
 chat:'/chat/completion',
 itemConf:'/alice/slot/action_bar_v3/get_item_conf',
});
const str=v=>typeof v==='string'?v:typeof v==='number'&&Number.isFinite(v)?String(v):'';
const plain=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
const clean=v=>str(v).replace(/[\x00-\x1f\x7f]/g,'').slice(0,100);
const arr=v=>Array.isArray(v)?v:[];
export const fail=(status,message)=>Object.assign(Error(message),{status});
export function vendorError(status,v={}){
 let code=Number(upstreamCode(v));
 let decision=v?.extra?.decision??v?.decision;
 if(typeof decision==='string'&&decision.length<=65536)try{decision=JSON.parse(decision);}catch{decision=null;}
 if(decision?.type==='verify')code=710022004;
 const error=normalizeProviderError({code},{httpStatus:code===710012001?401:status});
 if(error.type==='upstream_rate_limited'&&Number.isFinite(v.retryAfterMs))error.retryAfterMs=v.retryAfterMs;
 return error;
}
function endpoint(route,s){
 const u=new URL(ROUTES[route],ORIGIN);
 const q=route==='identity'?{
  account_sdk_source:'web',sdk_version:'2.2.5',aid:'582478',real_aid:'582478',
  device_platform:'web',samantha_web:'1','use-olympus-account':'1',
 }:{
  aid:'1044603',real_aid:'1044603',device_platform:'web',version_code:'20800',
  samantha_web:'1',web_platform:'desktop',doubao_device_platform:'desktop',client_platform:'pc_client',
  pkg_type:'release_version',runtime:'web',runtime_version:'3.42.2',
  pc_version:s.clientVersion||'2.33.5',doubao_pc_version:s.clientVersion||'2.33.5',
  'use-olympus-account':'1',language:'zh',region:'CN',sys_region:'CN',
 };
 const cookies=new Map(s.cookieHeader.split('; ').map(k=>[k.slice(0,k.indexOf('=')),k.slice(k.indexOf('=')+1)]));
 for(const [k,v] of Object.entries({...q,device_id:s.deviceId||cookies.get('device_id'),web_id:s.webId||cookies.get('web_id'),
  fp:s.fingerprint||cookies.get('s_v_web_id')||cookies.get('fp'),chromium_version:s.chromiumVersion,channel:s.channel}))
  if(v)u.searchParams.set(k,v);
 return u.href;
}
async function limitedJson(response){
 const reader=response.body?.getReader();
 if(!reader)throw fail(502,'豆包工作响应为空。');
 const decoder=new TextDecoder('utf-8',{fatal:true});
 let text='',size=0;
 try{
  while(true){const r=await reader.read();if(r.done)break;if((size+=r.value.byteLength)>4*1024*1024)throw Error();text+=decoder.decode(r.value,{stream:true});}
  const value=JSON.parse(text+decoder.decode());if(!plain(value))throw Error();
  return value;
 }catch{await reader.cancel().catch(()=>{});throw fail(502,'豆包工作响应格式有误。');}
 finally{reader.releaseLock();}
}
// ── 倍率解析 ─────────────────────────────────────────────────────────────────
// 豆包在 action_bar 的模型条目里带 tag_list，文案形如「限时优惠 0.01x」「0.95x」
// 「新上线 0.47x」。倍率是相对订阅的扣费系数，与 novadesk 的 cost（每百万 token 单价）
// 量纲不同，所以只进 rate 字段，绝不写进 cost。解析不到返回 null，界面显示「—」。
const RATE_RE=/(\d+(?:\.\d+)?)\s*[xX]/;
const RATE_TEXT=['text','title','name','content','label','desc','description'];
export function parseRate(entry){
 const tags=arr(entry?.tag_list).concat(arr(entry?.tags),arr(entry?.model_tag_list));
 for(const tag of tags){
  if(!plain(tag))continue;
  for(const field of RATE_TEXT){
   const m=RATE_RE.exec(str(tag[field]));
   if(m){const value=Number(m[1]);if(Number.isFinite(value)&&value>=0&&value<1000)return {value,text:clean(tag[field]),kind:Number(tag.type)||0};}
  }
 }
 for(const field of ['rate','ratio','multiplier','cost_rate']){
  const value=Number(entry?.[field]);
  if(Number.isFinite(value)&&value>0&&value<1000)return {value,text:value+'x',kind:0};
 }
 return null;
}

// Interpret the option catalog as an index of (mode, model) pairs.
export function parseCatalog(reply){
 const index=new Map();
 function record(entry,mode={}){
  const id=str(entry?.model_item_key??entry?.item_id);
  if(!/^[\w.:/%+-]{1,160}$/.test(id)||['__proto__','prototype','constructor'].includes(id))return;
  const agentMode=Number(mode.agent_mode??entry.agent_mode)||0;
  const modeId=str(mode.mode_id??entry.default_mode);
  const depth=Number(entry.menu_type??entry.item_id??id)||0;
  let extra=entry.model_extra_params;
  if(typeof extra==='string')try{extra=JSON.parse(extra);}catch{extra=null;}
  const model={id,name:clean(entry.name)||id,modeId,agentMode,modeName:clean(mode.name),
   deepThink:modeId==='2'&&depth===4?3:depth,extra:plain(extra)?extra:{},rate:parseRate(entry)};
  if(!index.has(id))index.set(id,new Map());
  index.get(id).set(modeId+'|'+agentMode,model);
 }
 // 【实测 2026-12-12】action_bar_v3/brief_list 返回 710010202（路由已废）。
 // 现网可用的模型目录来自 action_bar_v3/get_item_conf 的 data.item_list，
 // 其条目不再带 model_item_key/model_extra_params/agent_mode，需要单独一条解析路径。
 for(const [itemId,item] of Object.entries(reply?.data?.item_list||{})){
  if(!plain(item))continue;
  const id=str(item.model_item_key??item.item_id??itemId);
  if(!/^[\w.:/%+-]{1,160}$/.test(id)||['__proto__','prototype','constructor'].includes(id))continue;
  const extra=plain(item.model_extra_params)?item.model_extra_params:undefined;
  const model={id,name:clean(item.name)||clean(item.action_bar_key)||id,
   modeId:str(item.default_mode),agentMode:Number(item.agent_mode)||0,
   modeName:'',deepThink:Number(item.menu_type)||0,extra:extra||{},rate:parseRate(item)};
  if(!index.has(id))index.set(id,new Map());
  index.get(id).set(model.modeId+'|'+model.agentMode,model);
 }
 for(const item of arr(reply?.data?.entry_list)){
  const config=item?.active_switch_conf;
  if(!config)continue;
  if(!config.use_menu_conf_v2){
   for(const entry of arr(config.menu_conf?.item_list))record(entry);
   continue;
  }
  const v2=config.menu_conf_v2,modes=arr(v2?.mode_list?.item_list);
  for(const mode of modes)for(const model of arr(mode?.model_list?.item_list))record(model,mode);
  for(const model of arr(v2?.model_list?.item_list)){
   const id=str(model?.model_item_key??model?.item_id);
   const supported=modes.filter(m=>{
    const modeId=str(m?.mode_id);
    const listedModel=r=>str(r?.model_item_key??r?.item_id??r);
    return (!Array.isArray(model?.conversation_mode_list)||model.conversation_mode_list.map(str).includes(modeId))&&
     (!Array.isArray(m?.support_models)||m.support_models.map(listedModel).includes(id));
   });
   const rank=m=>m.mode_id==null?0:str(m.mode_id)===str(model.default_mode)?3:str(m.mode_id)===str(v2?.default_select_mode_map?.new_chat?.mode_id)?2:Number(m.agent_mode)===2?1:0;
   if(supported.length)record(model,supported.reduce((a,b)=>rank(a)>=rank(b)?a:b));
   else if(!modes.length)record(model);
  }
 }
 const result=Object.create(null);
 for(const [id,group] of index){
  if(group.size===1){result[id]=group.values().next().value;continue;}
  for(const m of group.values()){
   const tag=encodeURIComponent(m.modeId||'agent-'+m.agentMode),key=tag+'::'+encodeURIComponent(id);
   result[key]=m;
  }
 }
 return result;
}
function quotaView(overview,entry){
 const data=overview?.data??overview;
 const limits=section=>arr(section?.window_limit_groups).flatMap(g=>arr(g?.window_limits).map(window=>({group:clean(g.feature_group_name),window})));
 const subscription=section=>limits(section).filter(({window})=>[1,2,4].includes(Number(window?.window_type)));
 const usable=section=>!section?.usage_exhausted&&subscription(section).length>0;
 const personal=data.member_info?.hasActiveSubscription===true;
 const enterprise=data.member_info?.hasEnterpriseSubscription===true&&(!personal||usable(data.enterprise_window_limit_section)||!usable(data.window_limit_section));
 const rows=subscription(enterprise?data.enterprise_window_limit_section:personal?data.window_limit_section:null);
 if(!enterprise)rows.push(...limits(data.quota_package_section).filter(({window})=>Number(window?.window_type)===3));
 const value=n=>n!=null&&n!==''&&Number.isFinite(Number(n))&&Number(n)>=0?Number(n):undefined;
 const windows=rows.map(({group,window:w})=>{
  const type=Number(w.window_type),time={1:'5 小时',2:'近 7 天',4:'每月'}[type]||'订阅额度';
  const pct=value(w.used_percent),used=value(w.used_amount),total=value(w.total_amount);
  const view=w.unlimited===true||type===1&&w.exemption?.active===true?'不限':pct!==undefined?'已用 '+pct+'%':used!==undefined&&total!==undefined?used+' / '+total:'额度待同步';
  return {label:[group,time].filter(Boolean).join(' '),view};
 });
 if(!enterprise){
  // 奖励额度和订阅额度是两套账：前者是活动赠送的，后者才是每月套餐。
  // 旧写法只认 window_type===3，且不给 used/total 拆开说明，导致面板上
  // 「剩 800 额度」和「每月 已用 0%」并排出现时看不出哪个是哪个。
  const bonus=limits(data.incentive_quota_section).find(({window})=>Number(window?.window_type)===3)?.window;
  if(bonus){
   const total=value(bonus.total_amount),used=value(bonus.used_amount);
   const pct=value(bonus.used_percent);
   const left=total!==undefined&&used!==undefined?Math.max(0,total-used):undefined;
   const parts=[];
   if(pct!==undefined)parts.push('已用 '+pct+'%');
   if(left!==undefined)parts.push('剩 '+left+' 额度');
   windows.push({label:'奖励额度',view:parts.length?parts.join(' · '):'余额待同步',remaining:left,total,used,percent:pct});
  }
  // 套餐侧（window_type 1/2/4）可能因 hasActiveSubscription 判定而整体丢失，
  // 这里补一路兜底：即使没订阅标记，只要拿到了订阅窗口也照样展示。
  if(!rows.length&&!enterprise){
   const pkg=limits(data.quota_package_section).filter(({window})=>Number(window?.window_type)!==3);
   for(const {group,window} of pkg){
    const pct=value(window.used_percent),total=value(window.total_amount),used=value(window.used_amount);
    const type=Number(window.window_type),time={1:'5 小时',2:'近 7 天',4:'每月'}[type]||'订阅额度';
    const view=window.unlimited===true||type===1&&window.exemption?.active===true?'不限':
     pct!==undefined?'已用 '+pct+'%':used!==undefined&&total!==undefined?used+' / '+total:'额度待同步';
    windows.push({label:[group,time].filter(Boolean).join(' '),view,percent:pct,total,used});
   }
  }
 }
 const plan=clean(entry?.data?.membership_display_name??entry?.data?.current_subscription?.display?.short_name??
  data.membership_display_name??data.current_subscription?.display?.short_name);
 // 全部分项都写着用完了才算耗尽；只要有一项还有余量就不算。
 const exhausted=windows.length>0&&windows.every(w=>w.percent!==undefined?w.percent>=100:w.total!==undefined&&w.used!==undefined?w.used>=w.total:false);
 return {plan,windows,exhausted};
}

function dailyTasks(value,group){
 const results=new Map();
 const visit=(o,current,depth)=>{
  if(!plain(o)||depth>8||results.size>20)return;
  current=o.campaign_group_code||o.campaign_code||current;
  for(const key of ['tasks','campaigns','milestones'])for(const t of arr(o[key])){
   if(typeof t?.campaign_code!=='string'||typeof t.daily_checkin?.checked_in_today!=='boolean')continue;
   const g=t.campaign_group_code||current,code=t.campaign_code;
   const direct=Number(t.reward_mode)===2||key==='milestones',status=Number(t.task_status);
   const claimable=status===2||direct&&[1,4].includes(status);
   const body=claimable?(direct?{task_id:'',campaign_group_code:g,campaign_item_code:code}:t.task_id?{task_id:t.task_id}:null):null;
   results.set(g+':'+code,{group:g,code,checked:t.daily_checkin.checked_in_today,body});
  }
  visit(o.campaign_group,current,depth+1);
  for(const c of arr(o.campaign_groups))visit(c,current,depth+1);
 };
 visit(value.data||value,group,0);return [...results.values()];
}

export function createDoubaoClient({fetchImpl,now=Date.now,chatBrowser:injectedChatBrowser,chromium,firstByteMs=90000,stallMs=120000}={}){
 // 显式传入优先；否则用 keep-alive 池；最后才回落裸 fetch。
 fetchImpl=fetchImpl||pooledFetch||fetch;
 // Only fixed Doubao endpoints are reachable; redirects are never followed.
 const catalogs=new Map();
 const useBrowser=!!injectedChatBrowser||!!chromium;
 // 两条通道共用同一首字上限：裸 fetch 用看门狗，浏览器代打用 firstByteMs 截止。
 const chatBrowser=useBrowser?(injectedChatBrowser||createChatBrowser({chromium,firstByteMs,stallMs})):null;
 async function request(s,route,data,{signal}={}){
  const method=route==='identity'?'GET':'POST';
  // chat 拆两段：首包 firstByteMs（默认 90s）内必须回来，否则立刻判瞬时失败去换号；整条流仍给 600s。
  const budget=route==='chat'?600000:25000;
  const firstByte=route==='chat'?firstByteMs:budget;
  const requestSignal=signal?AbortSignal.any([signal,AbortSignal.timeout(budget)]):AbortSignal.timeout(budget);
  // 首包看门狗只掐「等响应头」这一段：到点 abort 判瞬时失败；响应头一到立刻撤掉，
  // 正文流的时间预算仍归 requestSignal(600s) 与 decodeEvents 的 idleMs 管。
  const firstByteGuard=new AbortController();
  const watchFirstByte=route==='chat'&&Number.isFinite(firstByte)&&firstByte>0&&firstByte<budget;
  const fetchSignal=watchFirstByte?AbortSignal.any([requestSignal,firstByteGuard.signal]):requestSignal;
  let firstByteTimer=null;
  // 定时器不 unref：它必须在 finally 里被显式 clear，且要保持事件循环等判定结果。
  if(watchFirstByte)firstByteTimer=setTimeout(()=>firstByteGuard.abort(),firstByte);
  let response;
  try{
   response=await fetchImpl(endpoint(route,s),{method,redirect:'error',signal:fetchSignal,
    headers:{Cookie:s.cookieHeader,Origin:ORIGIN,Referer:ORIGIN+'/chat/','Agw-Js-Conv':'str',
     Accept:route==='chat'?'text/event-stream, application/json':'application/json','Content-Type':'application/json',
     ...(s.userAgent?{'User-Agent':s.userAgent}:{})},...(method==='POST'?{body:JSON.stringify(data)}:{})});
  }catch(e){
   signal?.throwIfAborted();
   // 看门狗咬到 = 上游在 firstByteMs 内没回出响应头，属于可换号的瞬时失败；
   // 其它连接类错误沿用原口径。
   if(firstByteGuard.signal.aborted&&!requestSignal.aborted){
    const err=fail(504,'豆包工作 '+Math.round(firstByte/1000)+' 秒内没有回出首包，判为瞬时失败。');err.transient=true;throw err;
   }
   const err=fail(502,'连接豆包工作失败。');err.transient=true;throw err;
  }finally{if(firstByteTimer){clearTimeout(firstByteTimer);firstByteTimer=null;}}
  if(route==='chat'&&response.ok&&/^text\/event-stream(?:;|$)/i.test(response.headers.get('content-type')||''))return response;
 // 上游 5xx 是瞬时抖动，不是账号问题：标 transient 让服务层换号重发。
 if(response.status>=500){const err=vendorError(response.status,{});err.transient=true;throw err;}
  let value;
  try{value=await limitedJson(response);}catch(error){if(!response.ok)throw vendorError(response.status,{});throw error;}
  const code=Number(upstreamCode(value)||0);
  if(!response.ok||code!==0||route==='chat'||value?.extra?.decision||value?.decision){
   const retry=response.headers.get('retry-after'),seconds=retry!==null?Number(retry):NaN;
   const delay=Number.isFinite(seconds)?seconds*1000:Date.parse(retry)-now();
   const err=vendorError(response.status,{...value,retryAfterMs:delay});
   if(!response.ok||code!==0||route==='chat'||err.state)throw err;
  }
  return value;
 }
 const launch=(s,opts)=>request(s,'launch',{},opts);
 // 从 /chat 的 SSR HTML 里取 office 模式的模型菜单（思路来源 miaocell/novadesk-doubao-work-auth）。
 function endOfJsonObject(html,start){
  let depth=0,inStr=false,esc=false;
  for(let i=start;i<html.length;i++){
   const c=html[i];
   if(inStr){if(esc)esc=false;else if(c==='\\')esc=true;else if(c==='"')inStr=false;continue;}
   if(c==='"'){inStr=true;continue;}
   if(c==='{')depth++;
   else if(c==='}'){depth--;if(!depth)return i+1;}
  }
  return -1;
 }
 function parseSsrMenu(html){
  if(typeof html!=='string'||!html)return [];
  const KEY='"modeSelectData"';
  for(let at=0;;){
   const found=html.indexOf(KEY,at);
   if(found<0)return [];
   at=found+KEY.length;
   let i=at;
   while(i<html.length&&/\s/u.test(html[i]))i++;
   if(html[i]!==':')continue;
   i++;
   while(i<html.length&&/\s/u.test(html[i]))i++;
   if(html[i]!=='{')continue;
   const end=endOfJsonObject(html,i);
   if(end<0)continue;
   let data;
   try{data=JSON.parse(html.slice(i,end));}catch{continue;}
   const conf=data?.modeSelectConfig??data?.menuConfV2??null;
   const list=Array.isArray(conf?.menu_item_list)?conf.menu_item_list:null;
   if(list&&list.length)return list;
  }
 }
 async function requestHtml(s,path,{signal}={}){
  const res=await fetchImpl(new URL(path,ORIGIN),{method:'GET',redirect:'follow',
   signal:AbortSignal.timeout(25000),
   headers:{Cookie:s.cookieHeader,Origin:ORIGIN,Referer:ORIGIN+'/chat/',
    Accept:'text/html,application/xhtml+xml',...(s.userAgent?{'User-Agent':s.userAgent}:{})}});
  if(!res.ok)throw fail(res.status,'豆包页面读取失败。');
  return await res.text();
 }
 async function ssrMenu(s,opts){
  const html=await requestHtml(s,'/chat/',opts);
  return parseSsrMenu(html);
 }
 async function catalog(s,opts){
  const key=createHash('sha256').update(s.cookieHeader).digest('hex');
  const previous=catalogs.get(key);
  if(previous&&now()-previous.at<300000)return previous;
  const l=await launch(s,opts),bot=str(l.data?.assistant_bot_id||l.assistant_bot_id);
  if(!bot)throw fail(502,'豆包工作未返回助手信息。');
  // 【实测 2026-12-12】目录接口全部失效：
  //   brief_list    -> 710010202 common invalid param
  //   get_item_conf -> 710010702 system error（带 bot_id/item_ids 都一样）
  //   launch.data.model_list -> 67 条但 name 全混淆成 Aoe/ogt/ogf，无法当模型表
  // 可靠口径：/chat 页面 SSR 内联的 modeSelectData.menuConfV2.menu_item_list，
  // 由服务端 loader 注入，含 model_item_key / item_id / model_extra_params。
  // 思路来自 miaocell/novadesk-doubao-work-auth（AGPL-3.0-only），实现另写。
  const ssr=await ssrMenu(s,opts);
  const models={};
  for(const it of ssr){
   const k=str(it?.model_item_key);if(!k)continue;
   const extra=plain(it?.model_extra_params)?it.model_extra_params:{};
   models[k]={id:k,name:clean(it?.name)||k,modeId:str(it?.default_mode)||'3',agentMode:1,
    deepThink:Number(it?.item_id)||0,level:Number(it?.item_id)||0,extra};
  }
  if(!Object.keys(models).length)throw fail(502,'豆包工作模型目录为空或已变化。');
  const data={bot,models,at:now()};
  if(catalogs.size>=64)catalogs.delete(catalogs.keys().next().value);
  catalogs.set(key,data);return data;
 }
 return {
  async identity(s,opts){
   const r=await request(s,'identity',undefined,opts),d=r.data||r;
   // Prefer lossless string form; refuse an imprecise numeric ID.
   const user=str(d.user_id_str)||(Number.isSafeInteger(d.user_id)?String(d.user_id):'');
   if(!user||r.message&&r.message!=='success')throw vendorError(401,r);
   return {identity:user+':'+(str(d.passport_enterprise_user_type)||'0'),name:clean(d.name)||'豆包工作账号'};
  },
  async models(s,opts){return Object.keys((await catalog(s,opts)).models);},
  // 带倍率的模型目录：快照与面板共用，rate 为 null 表示上游没给倍率
  async modelCatalog(s,opts){
   const {models}=await catalog(s,opts),out=[];
   for(const m of Object.values(models))
    out.push({id:m.id,name:m.name,rate:m.rate?m.rate.value:null,rateText:m.rate?m.rate.text:'',deepThink:m.deepThink||0});
   return out;
  },
  async quota(s,opts){
   const overview=await request(s,'quota',{product_line:'membership'},opts);
   const entry=await request(s,'quotaName',{},opts).catch(e=>{if(e.state)throw e;return {};});
   return quotaView(overview,entry);
  },
  async checkin(s,{signal,queryOnly,reserve}={}){
   const l=await launch(s,{signal}),group=l.data?.ug_campaign_info?.campaign_group_code;
   if(typeof group!=='string'||!group)return {status:'inactive'};
   const detail=()=>request(s,group==='pc_incentive_task_mvp_v3'?'detail':'list',{campaign_group_code:group},{signal}).then(x=>dailyTasks(x,group));
   const tasks=await detail();
   if(tasks.length!==1)return {status:'inactive'};
   const task=tasks[0];
   if(task.checked)return {status:'done'};
   // queryOnly 只用于「领取后复查」；未领取时它不能把可领任务短路成 pending，
   // 否则一旦 reserved=true，此后每次回查都只查询、永不领取，账号会永久停在待确认。
   if(queryOnly&&!task.body)return {status:'pending'};
   if(!task.body)return {status:'ineligible'};
   if(typeof reserve==='function')await reserve();
   let err;
   try{await request(s,'claim',task.body,{signal});}catch(e){if(e.state||signal?.aborted)throw e;err=e;}
   const after=(await detail()).find(t=>t.group===task.group&&t.code===task.code);
   return {status:after?.checked?(err?'done':'claimed'):'pending'};
  },
  async *chat(s,body,{signal}={}){
   const {bot,models}=await catalog(s,{signal});
   const model=Object.hasOwn(models,body.model)?models[body.model]:undefined;
   if(!model)throw fail(404,'此账号的豆包模型目录已变化。');
   const id=randomUUID(),at=now(),mode=model.modeId||'3',level=Number(model.deepThink)||0;
   const history=body.messages;
   const message=history.length===1&&history[0].role==='user'?history[0].content:JSON.stringify(history);
   const block={block_type:10000,content:{text_block:{text:message,icon_url:'',icon_url_dark:'',summary:''},pc_event_block:''},
    block_id:randomUUID(),parent_id:'',meta_info:[],append_fields:[]};
   const option={create_time_ms:at,need_create_conversation:true,conversation_init_option:{need_ack_conversation:true},
    need_deep_think:model.deepThink,is_audio:false,answer_with_suggest:false,tts_switch:false,is_regen:false,is_replace:false,
    unique_key:randomUUID(),start_seq:0,sse_recv_event_options:{support_chunk_delta:true},
    support_lazy_fetch_stream:true,is_old_user:true,conversation_mode:2,send_message_scene:'',
    recovery_option:{is_recovery:false,req_create_time_sec:Math.floor(at/1000),append_sse_event_scene:0},message_storage_type:0};
   const ext={use_deep_think:String(model.deepThink),sub_conv_firstmet_type:'1',commerce_credit_config_enable:'0'};
   if(model.agentMode||model.modeId){
    const extra=model.extra;
    Object.assign(option,{agent_mode:model.agentMode,model_config:{model_item_key:model.id,model_extra_params:extra,reasoning_effort:model.level},
     conversation_init_ext:{model_item_key:model.id,reasoning_effort:String(model.level),mode_id:mode},
     aggregate_params:{mention_skill_list:'[]',mention_plugin_list:'[]',mention_ext:'[{}]',conversation_mode:'2',mode_id:mode,model_item_key:model.id,agent_mode:String(model.agentMode),reasoning_effort:String(model.level),...(extra.provider_id?{provider_id:extra.provider_id}:{})}});
    ext.agent_mode=String(model.agentMode);
    // 【实测 2026-12-11】general_task_param 会让上游返回「出了点问题，请稍后重试。」，
    // 该分支只属于桌面客户端沙箱任务；普通对话去掉它后 agent_mode:1 仍可正常出字。
    // 因此这里不再自动附加 general_task_param，保留 agent_mode/model_config/aggregate_params。
   }
   const local=Array.from(randomUUID().replaceAll('-','').slice(0,16),c=>parseInt(c,16)%10).join('');
   const payload={client_meta:{local_conversation_id:'local_'+local,conversation_id:'',bot_id:bot,last_section_id:'',last_message_index:null},
    messages:[{local_message_id:id,content_block:[block],message_status:0}],option,user_context:[],ext};
   // 【实测 2026-12-12】签名不是必要条件（alice 路由去 a_bogus 仍 200）；
   // chat/completion 本身已被前端弃用，两条通道都会收到 710020202。
   // 浏览器代发保留为环境保险路径，不再声称它是签名必经路。
   const response=useBrowser?await chatBrowser.chat(s,payload,{signal}):await request(s,'chat',payload,{signal});
   yield* decodeEvents(response,{signal});
  },
  close(){catalogs.clear();if(useBrowser)chatBrowser?.close?.().catch?.(()=>{});},
 };
}
