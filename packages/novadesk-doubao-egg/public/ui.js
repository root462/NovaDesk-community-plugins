// SPDX-FileCopyrightText: 2026 novadesk-doubao-egg contributors
// SPDX-License-Identifier: AGPL-3.0-only
import {mountManagement} from './manage.js';
import {filterAccounts,summary,scheduleLabel,isReady,sortAccounts,modelTitle} from './view.mjs';
const $=id=>document.getElementById(id);
const titles={overview:'工作台',checkin:'自动签到'};
const statusNames={claimed:'本次领取',done:'今日已领取',success:'本次领取',already:'此前已领取',pending:'待确认',submitting:'已提交待核对',unknown:'待核对',inactive:'活动未开放',ineligible:'条件未满足',captcha:'需人工验证',error:'待检查',failed:'未成功',auth:'需重新登录',unavailable:'缺 chromium',abnormal:'账号异常'};
const success=new Set(['claimed','done','success','already']);
const formatTime=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const shortTime=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const dateTime=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'long',day:'numeric',weekday:'long'});
const via={manual:'手动签到',single:'手动签到',schedule:'定时签到',makeup:'补签',startup:'启动补签'};
let snapshot=null,dirty=false,loading=false,working=false,filter='all',aliasId='';
let loginState=null,loginRefreshing=false,loginNotified='',cloudRefreshedAt=0;
const e=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;};
function icon(name){const n=document.createElementNS('http://www.w3.org/2000/svg','svg'),u=document.createElementNS(n.namespaceURI,'use');u.setAttribute('href','#i-'+name);n.setAttribute('aria-hidden','true');n.append(u);return n;}
const pill=(text,cls='')=>e('span','badge '+cls,text);
function empty(title,detail='',action){const n=e('div','empty');n.append(e('strong','',title));if(detail)n.append(e('p','',detail));if(action)n.append(action);return n;}
const stamp=at=>Number.isFinite(at)&&at>0?formatTime.format(at):'时间未记录';
function show(text,bad=false){const n=$('notice');n.hidden=!text;n.textContent=text||'';n.classList.toggle('bad',bad);}
async function api(route,data){
  const response=await fetch(route,{method:data===undefined?'GET':'POST',cache:'no-store',credentials:'same-origin',
    headers:{'X-Doubao-Panel':'1',...(data===undefined?{}:{'Content-Type':'application/json'})},
    body:data===undefined?undefined:JSON.stringify(data),signal:AbortSignal.timeout(46_000)});
  const payload=await response.json();
  if(!response.ok)throw Error(payload.error||'请求未成功，请稍后重试。');
  return payload;
}
function button(text,action,cls='secondary small',name){const b=e('button',cls);b.type='button';if(name)b.append(icon(name));b.append(document.createTextNode(text));b.addEventListener('click',()=>act(b,action));return b;}
function toggle(labelText,checked,action,aria=labelText){
  const label=e('label','toggle'),input=e('input');input.type='checkbox';input.checked=checked;input.setAttribute('aria-label',aria);
  input.addEventListener('change',async()=>{const value=input.checked;const ok=await act(input,()=>action(value));if(!ok)input.checked=!value;});
  label.append(input,e('span'));if(labelText)label.append(document.createTextNode(labelText));return label;
}
async function act(control,action,refresh=true,errorNode){
  if(working)return false;
  working=true;const oldDisabled=control.disabled,children=[...control.childNodes];control.disabled=true;control.setAttribute('aria-busy','true');
  if(control.tagName==='BUTTON'&&!control.classList.contains('icon-button'))control.textContent='处理中…';
  try{
    const result=await action();
    if(result?.text)show(result.text,result.warn);else if(typeof result==='string')show(result);
    if(refresh)await load();return true;
  }catch(error){const message=error?.name==='TimeoutError'?'响应超时，请刷新核对结果后再操作。':error?.message||'操作失败，请稍后重试。';show(message,true);if(errorNode){errorNode.hidden=false;errorNode.textContent=message;}return false;}
  finally{control.disabled=oldDisabled;control.removeAttribute('aria-busy');if(control.tagName==='BUTTON')control.replaceChildren(...children);working=false;}
}
async function copy(text,message){await navigator.clipboard.writeText(text);return message;}
let reloginId='';
function addDialog(event){reloginId=typeof event==='string'?event:'';$('login-help').showModal();void refreshLogin();}
function renderLogin(data){
  loginState=data;
  const remote=data.mode==='cloud',toCloud=!remote&&location.hash==='#cloud-login',configured=data.cloud?.configured===true;
  $('login-title').textContent=remote?'添加云端账号':toCloud?'登录并接入云端':reloginId?'更新账号登录':'把豆包账号接进来';
  $('login-description').textContent=remote?'由你电脑上的浏览器完成登录，账号自动保存到云端。':toCloud?'只同步这次登录的豆包账号；日常浏览器账号保持原样。':'使用熟悉的浏览器登录。每个账号单独开窗，日常浏览器中的账号保持原样。';
  $('cloud-login-help').hidden=!remote;
  for(const id of ['login-browser','login-browser-label','login-privacy'])$(id).hidden=remote;
  $('local-login-details').hidden=remote||toCloud;
  document.querySelector('.login-steps').hidden=remote;
  document.querySelector('.login-state-box').hidden=remote;
  $('cloud-target').hidden=!toCloud;
  $('cloud-target').textContent=toCloud&&data.active&&data.destination!=='cloud'?'当前会话保存到本机。请先完成或取消，再发起云端登录。':configured?'本次登录后自动接入：'+data.cloud.origin:'本机助手尚未配置云端连接，请先完成连接配置。';
  $('sync-existing').hidden=!toCloud||!configured;
  $('login-privacy-text').textContent=toCloud?'登录后先保存到本机，再通过加密连接接入已配置云端。临时登录窗口随后关闭。':'登录后将此豆包会话保存到本机网关。临时窗口在接入成功或 10 分钟超时后关闭，无需手动复制凭据。';
  $('launch-login').replaceChildren(document.createTextNode(data.state==='success'?(reloginId?'再次登录此账号':'继续添加下一个账号'):toCloud?'登录并接入云端':'打开浏览器登录'),icon('arrow'));

  const browsers=Array.isArray(data.browsers)?data.browsers:[];
  const select=$('login-browser'),previous=select.value;
  if(JSON.stringify(browsers)!==select.dataset.choices){
    select.dataset.choices=JSON.stringify(browsers);
    select.replaceChildren(...browsers.map(b=>{const option=e('option','',b.name);option.value=b.id;return option;}));
    if(!browsers.length){const option=e('option','','未检测到可用浏览器');option.value='';select.append(option);}
    if(browsers.some(b=>b.id===previous))select.value=previous;
  }
  select.disabled=data.active||remote;$('launch-login').hidden=remote;
  $('launch-login').disabled=data.active||!browsers.length||(toCloud&&!configured);$('sync-existing').disabled=data.active;
  $('cancel-login').hidden=!data.active||['success','cancelled','expired','error'].includes(data.state);
  $('cancel-login').disabled=data.state==='importing';
  $('confirm-login').hidden=data.state!=='awaiting_confirmation';
  // 安卓走系统默认浏览器：登录后回到本页粘贴 Cookie 接入，省掉安装 Chrome/Edge 与 CDP 端口。
  const needsCookies=data.state==='awaiting_cookie';
  $('login-cookie-box').hidden=!needsCookies;
  if(needsCookies&&!$('login-cookie-input').value.trim())$('login-cookie-input').focus();
  const labels={idle:'准备登录',starting:'正在打开',waiting:'等待登录',awaiting_confirmation:'等待确认',awaiting_cookie:'粘贴 Cookie',importing:'正在核验',success:data.updated?'登录已更新':'接入成功',cancelled:'已取消',expired:'已超时',error:'需要检查'};
  const badge=$('login-state-badge');badge.textContent=labels[data.state]||'准备登录';badge.className='badge '+(data.state==='success'?'yes':['error','expired'].includes(data.state)?'warn':'');
  $('login-status').textContent=(data.mode==='local'&&!data.browsers.length&&data.state==='idle'?'未检测到可用的图形浏览器。请在系统里设置默认浏览器，或在工作台导入账号 JSON。':toCloud&&data.state==='idle'?'在独立浏览器完成登录后，将自动接入上方云端。':data.message)+(data.accountName?' 账号：'+data.accountName:'');
  const remaining=Math.max(0,Math.ceil((data.expiresAt-Date.now())/60_000));
  $('login-expiry').textContent=data.mode==='cloud'?'本机登录，云端运行；无需在服务器安装图形浏览器。':data.active&&data.state==='waiting'?'约 '+remaining+' 分钟后结束本次等待。关闭此提示不影响登录。':data.state==='success'?(data.active?'正在关闭临时窗口…':'临时会话已结束，可以继续添加下一个账号。'):'';
  const stage={starting:0,waiting:1,awaiting_confirmation:1,importing:2,success:3}[data.state]??-1;
  for(const [i,id] of ['login-step-open','login-step-auth','login-step-save'].entries()){
    $(id).classList.toggle('done',i<stage);$(id).classList.toggle('current',i===stage);
  }
}
async function refreshLogin(){
  if(loginRefreshing)return;loginRefreshing=true;
  try{
    const data=await api('/api/login-status');renderLogin(data);
    if(data.mode==='cloud'&&$('login-help').open&&Date.now()-cloudRefreshedAt>5000){cloudRefreshedAt=Date.now();void load();}
    if(data.state==='success'&&!data.active&&loginNotified!==data.id){
      if(await load()){loginNotified=data.id;show((data.accountName?data.accountName+'：':'')+data.message);}
    }
  }catch(error){$('login-status').textContent=error.message;}
  finally{loginRefreshing=false;}
}
function openAlias(a){aliasId=a.id;$('alias-input').value=a.alias||'';$('alias-original').textContent='豆包名称：'+a.sourceName;$('alias-error').hidden=true;$('alias-dialog').showModal();$('alias-input').focus();}
function accountState(a){return a.state==='needs_verification'?'需官网验证':a.retestPending?'待手动复测':!a.enabled?'转发已暂停':isReady(a)?'可用':a.state==='rate_limited'?'暂时限流':'需检查登录';}
function renderAccounts(){
  if(!snapshot)return;
  const list=$('accounts'),items=sortAccounts(filterAccounts(snapshot.accounts,$('account-search').value,filter),$('account-sort').value);list.replaceChildren();management.afterAccounts(items);
  $('account-result').textContent=items.length===snapshot.accounts.length?'':'显示 '+items.length+' / '+snapshot.accounts.length+' 个';
  if(!snapshot.accounts.length){list.append(empty('接入第一个豆包工作账号','在浏览器完成登录，账号会自动出现在这里。',button('添加账号',addDialog,'secondary','plus')));return;}
  if(!items.length){list.append(empty('没有匹配的账号','换个关键词，或者切换到「全部账号」。',button('清除筛选',()=>{$('account-search').value='';setFilter('all');},'secondary')));return;}
  for(const a of items){
    const article=e('article','account'),top=e('div','account-top'),name=e('div','account-name'),line=e('div','name-line'),badges=e('div','badges');
    const edit=button('',()=>openAlias(a),'icon-button','edit');edit.setAttribute('aria-label','设置 '+a.name+' 的备注');edit.title='设置备注';
    line.append(e('strong','',a.name),edit);name.append(line,e('small','',[a.plan||'豆包工作账号',a.alias?'原名称：'+a.sourceName:'独立账号'].join(' · ')));
    badges.append(pill(accountState(a),isReady(a)?'yes':!a.available?'warn':''),pill(a.checked?'今日已签到':statusNames[a.attempt||a.checkinStatus]||'今日待签',a.checked?'yes':a.attempt?'warn':''));
    top.append(e('div','avatar',Array.from(a.name)[0]||'豆'),name,badges);management.decorateAccount(article,top,a);
    if(a.state==='needs_verification'||a.retestPending){
      const box=e('div','verification-note'),copy=e('div','verification-copy'),controls=e('div','verification-actions');
      copy.append(e('strong','',a.retestPending?'验证已确认 · 等待复测':'这个账号已暂停转发'),
        e('p','',a.retestPending?'发送一条简短测试消息。成功后才会重新参与转发。':'请用同一个账号在豆包官网发一条消息，按提示完成人机验证，再回来确认。'));
      if(a.lastRequestId)copy.append(e('small','',a.lastRequestId));
      if(!a.retestPending){
        const official=e('a','secondary small','打开豆包官网');official.href='https://www.doubao.com/chat/';official.target='_blank';official.rel='noopener noreferrer';
        controls.append(official,button('已完成验证',async()=>{
          if(!window.confirm('请确认：你已在豆包官网使用这个账号发送消息，并完成页面要求的人工验证。'))return;
          await api('/api/verification/restore',{id:a.id,confirmed:true});return '已确认；请手动发起一次复测。';
        },'primary small'));
      }else{
        const probe=button('复测一次',async()=>{
          if(!window.confirm('使用此账号向豆包工作发送「请只回复 OK」，会计入该账号的使用。继续吗？'))return;
          try{await api('/api/verification/retest',{id:a.id,model:a.models[0]});return '复测成功，账号已恢复转发。';}
          catch(error){await load();throw error;}
        },'primary small');
        probe.disabled=!a.enabled||!a.models?.length;controls.append(probe);
      }
      box.append(copy,controls);article.append(top,box);
    }
    const quota=e('div','quota');
    if(a.exhausted)quota.append(e('span','quota-note','额度已用尽，已自动轮空'));
    else if(snapshot.availability?.quota===false)quota.append(e('span','quota-note','额度暂未同步，请稍后刷新'));
    else if(a.quota.length)for(const q of a.quota){const group=e('div','quota-item');group.append(e('small','',q.label),e('b','',q.view));quota.append(group);}
    else quota.append(e('span','quota-note',a.quotaState==='error'?'额度查询未成功，请点击「更新额度」':a.quotaState==='ok'?'豆包暂未返回分项额度':'点击「更新额度」查看当前余额'));
    const bottom=e('div','account-bottom'),options=e('div','account-options'),actions=e('div','account-actions');
    options.append(toggle('参与转发',a.enabled,v=>api('/api/enable',{id:a.id,enabled:v}).then(()=>v?'已启用该账号转发。':'该账号已暂停转发，自动签到也会跳过它。'),'允许 '+a.name+' 参与转发'),
      toggle('自动签到',a.auto,v=>api('/api/auto',{id:a.id,enabled:v}).then(()=>v?(snapshot.scheduler.enabled?'已将该账号加入每日计划。':'已选择该账号；请在「自动签到」页面开启并保存每日计划。'):'已关闭该账号自动签到。'),'为 '+a.name+' 自动签到'));
    actions.append(button('更新额度',()=>api('/api/quota',{id:a.id}).then(r=>r.ok?'额度已更新。':{text:'豆包尚未返回可用额度，请稍后再查。',warn:true}),'secondary small','refresh'));
    const sign=button(a.checked?'今日已签':a.attempt==='abnormal'?'手动重试':['pending','unknown','submitting'].includes(a.attempt)?'回查签到':'签到',()=>api('/api/checkin',{id:a.id}).then(r=>({text:r.message,warn:!['done','claimed'].includes(r.status)})),a.checked?'secondary small':'primary small',a.checked?'check':a.attempt==='abnormal'?'refresh':'calendar');
     sign.disabled=a.checked||!a.available||a.retestPending||(snapshot.native&&!a.enabled);if(a.checked)sign.title='今日已由豆包确认领取';else if(a.attempt==='abnormal')sign.title='自动复查已用尽一次机会仍无回执；点此手动重新领取一次';else if(!a.available)sign.title=a.state==='needs_verification'?'请先完成官网验证':'请先重新登录该账号';actions.append(sign);
    if(a.state==='needs_login'){
      if(snapshot.deployment!=='cloud')actions.prepend(button('重新登录',()=>addDialog(a.id),'secondary small'));
      if(a.imported)actions.prepend(button('核验备份',async()=>{await api('/api/accounts/verify-import',{id:a.id});return '账号身份已核验。';},'primary small'));
    }
    actions.append(button('删除',async()=>{
      if(!window.confirm('确定删除账号「'+a.name+'」？删除后需重新登录才能加回，此操作不可撤销。'))return {text:'已取消删除。',warn:true};
      await api('/api/accounts/remove',{id:a.id});
      return '已删除账号「'+a.name+'」。';
    },'secondary small','trash'));
    if(!top.parentNode)article.append(top);
    bottom.append(options,actions);article.append(quota,bottom);list.append(article);
  }
}
function renderSchedule(){
  const data=snapshot,s=summary(data.accounts),label=scheduleLabel(data.scheduler,data.accounts,data.updatedAt);
  if(!dirty){$('global-toggle').checked=data.scheduler.enabled;$('schedule-time').value=data.scheduler.time;}
  $('schedule-badge').textContent=data.scheduler.enabled?'每日计划已开启':'每日计划已关闭';$('schedule-badge').className='badge '+(data.scheduler.enabled?'yes':'');
  $('schedule-next').textContent=data.scheduler.enabled?label+' · 当前 '+s.auto+' 个账号符合自动签到条件':'开启并保存后，每天 '+data.scheduler.time+' 开始检查选中的账号。';
  $('auto-count').textContent=s.auto+' 个符合条件';
  const list=$('schedule-accounts');list.replaceChildren();
  for(const a of data.accounts){const row=e('div','schedule-account'),name=e('div','account-name');name.append(e('strong','',a.name),e('small','',a.state==='needs_verification'||a.retestPending?'人工验证待完成，将跳过':!a.available?'登录待检查，将跳过':!a.enabled?'转发已暂停，将跳过':!a.auto?'尚未加入每日计划':a.checked?'今日已签，下次按计划检查':'可参与每日计划'));row.append(e('div','avatar',Array.from(a.name)[0]||'豆'),name,toggle('',a.auto,v=>api('/api/auto',{id:a.id,enabled:v}).then(()=>v?'已加入签到账号列表。':'已移出签到账号列表。'),'为 '+a.name+' 自动签到'));list.append(row);}
  if(!data.accounts.length)list.append(empty('先接入一个账号','返回工作台，点击「添加账号」。'));
}
function renderRecords(){
  const list=$('records');list.replaceChildren();
  if(snapshot.availability?.records===false){list.append(empty('签到记录暂未同步','账号状态仍可查看，稍后点击右上角刷新。'));return;}
  const filter=$('record-filter').value,rows=snapshot.records.filter(r=>filter==='all'||(filter==='success'?success.has(r.outcome):!success.has(r.outcome)));
  for(const r of rows){const row=e('div','record'),detail=e('div'),mark=e('span','record-mark'),words=e('div');mark.append(icon(success.has(r.outcome)?'check':'clock'));words.append(e('strong','',r.name||'豆包工作账号'),e('small','',[stamp(r.at),via[r.source]||'签到'].join(' · ')));detail.append(mark,words);row.append(detail,pill(statusNames[r.outcome]||'结果待确认',success.has(r.outcome)?'yes':'warn'));list.append(row);}
  if(!rows.length)list.append(empty(snapshot.records.length?'没有这类记录':'还没有签到记录',snapshot.records.length?'选择「全部结果」查看其他记录。':'完成一次签到后，结果会记录在这里。'));
}
function render(data){
  const cloud=data.deployment==='cloud',h=$('health');h.className='health on';h.querySelector('span').textContent=cloud?'云端网关在线':'本机网关在线';$('storage-title').textContent=cloud?'账号保存在云端':'账号留在本机';$('storage-description').textContent=cloud?'只连接豆包工作。管理入口由 HTTPS 与管理员认证保护。':'只连接豆包工作。管理入口仅对本机开放。';
  const s=summary(data.accounts);$('m-total').textContent=String(s.total);$('m-accounts').textContent=String(s.ready);$('m-attention').textContent=String(s.attention);$('m-models').textContent=data.availability?.models===false?'—':String(data.models.length);
  $('account-count').textContent=String(s.total);
  $('m-checkin').textContent=String(s.signed);$('daily-total').textContent='/ '+s.total+' 个账号';$('daily-progress').max=s.total||1;$('daily-progress').value=s.signed;
  $('daily-caption').textContent=s.total===0?'添加账号，开始管理每日签到':s.signed===s.total?'今天的签到已经完成':'以豆包确认的领取状态为准';
  $('daily-result').textContent=s.total===0?'等待接入':s.signed===s.total?'全部完成':(s.total-s.signed)+' 个尚未确认';
  $('next-run').textContent=scheduleLabel(data.scheduler,data.accounts,data.updatedAt);$('today').textContent=dateTime.format(data.updatedAt)+' · 北京时间';$('date-chip').textContent=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit'}).format(data.updatedAt);
  $('sync-time').textContent=shortTime.format(data.updatedAt)+' 更新';
  renderAccounts();renderSchedule();renderRecords();
  if(Object.values(data.availability||{}).includes(false))show('部分账号数据尚未核验，模型目录或额度可能不完整。',true);
}
async function load(notify=false){
  if(loading)return false;
  loading=true;$('refresh').disabled=true;
  try{snapshot=await api('/api/snapshot');render(snapshot);if(notify&&!Object.values(snapshot.availability||{}).includes(false))show('数据已刷新。');return true;}
  catch(error){const h=$('health');h.className='health bad';h.querySelector('span').textContent='网关待连接';$('sync-time').textContent='同步中断';
    if(snapshot)show(error.message+' 当前展示的是上次同步的数据。',true);
    else{$('accounts').replaceChildren(empty('网关还未就绪','请运行 start.command 后点击右上角刷新。'));$('records').replaceChildren(empty('等待网关连接'));$('schedule-accounts').replaceChildren(empty('等待账号同步'));show(error.message,true);}return false;
  }finally{loading=false;$('refresh').disabled=false;}
}
function setFilter(value){filter=value;for(const b of document.querySelectorAll('[data-filter]'))b.setAttribute('aria-pressed',String(b.dataset.filter===value));renderAccounts();}
function page(){show('');const hash=location.hash.slice(1),key=Object.hasOwn(titles,hash)?hash:'overview';$('breadcrumb').textContent=titles[key];for(const p of Object.keys(titles))$(p).hidden=p!==key;for(const a of document.querySelectorAll('nav a'))a.dataset.page===key?a.setAttribute('aria-current','page'):a.removeAttribute('aria-current');if(hash==='cloud-login'&&!$('login-help').open)addDialog();}
function setTheme(value){document.documentElement.dataset.theme=value;$('theme').setAttribute('aria-label',value==='dark'?'切换浅色模式':'切换深色模式');try{localStorage.setItem('dw-theme',value);}catch{}}
try{setTheme(localStorage.getItem('dw-theme')==='dark'?'dark':'light');}catch{setTheme('light');}
$('theme').addEventListener('click',()=>setTheme(document.documentElement.dataset.theme==='dark'?'light':'dark'));
window.addEventListener('hashchange',page);
$('refresh').addEventListener('click',()=>load(true));$('add').addEventListener('click',addDialog);
for(const b of document.querySelectorAll('[data-close]'))b.addEventListener('click',()=>$(b.dataset.close).close());
for(const b of document.querySelectorAll('[data-filter]'))b.addEventListener('click',()=>setFilter(b.dataset.filter));
$('account-search').addEventListener('input',renderAccounts);$('record-filter').addEventListener('change',()=>snapshot&&renderRecords());
$('schedule').addEventListener('input',()=>{dirty=true;$('schedule-dirty').textContent='有未保存的更改';});
$('schedule').addEventListener('submit',event=>{event.preventDefault();act($('schedule').querySelector('button'),async()=>{const enabled=$('global-toggle').checked;await api('/api/schedule',{enabled,time:$('schedule-time').value});dirty=false;$('schedule-dirty').textContent='计划已保存';return enabled?'每日计划已开启，仅处理已选择且有效的账号。':'每日计划已关闭。';});});
$('alias-form').addEventListener('submit',event=>{event.preventDefault();$('alias-error').hidden=true;act($('alias-form').querySelector('[type=submit]'),async()=>{await api('/api/alias',{id:aliasId,alias:$('alias-input').value});$('alias-dialog').close();return '账号备注已保存。';},true,$('alias-error'));});
$('launch-login').addEventListener('click',async()=>{
  await act($('launch-login'),async()=>{renderLogin(await api('/api/login',{mode:'browser',browserId:$('login-browser').value,destination:location.hash==='#cloud-login'?'cloud':'local',...(reloginId?{expectedId:reloginId}:{})}));},false,$('login-status'));
  void refreshLogin();
});
$('sync-existing').addEventListener('click',()=>act($('sync-existing'),async()=>{$('sync-result').hidden=true;const result=await api('/api/cloud-sync',{});$('sync-result').hidden=false;$('sync-result').textContent='已同步到 '+result.origin+'：新增 '+result.added+'，更新 '+result.updated+'。返回云端即可查看。';return '账号已同步到云端。';},false,$('sync-result')));
$('confirm-login').addEventListener('click',async()=>{
  await act($('confirm-login'),async()=>{renderLogin(await api('/api/login/confirm',{id:loginState.id}));},false,$('login-status'));
  void refreshLogin();
});
$('cancel-login').addEventListener('click',async()=>{
  await act($('cancel-login'),async()=>{renderLogin(await api('/api/login/cancel',{}));},false,$('login-status'));
  void refreshLogin();
});
$('login-cookie-submit').addEventListener('click',async()=>{
  const input=$('login-cookie-input'),error=$('login-cookie-error');
  error.hidden=true;
  const text=input.value.trim();
  if(!text){error.hidden=false;error.textContent='请先粘贴 Cookie 文本。';input.focus();return;}
  await act($('login-cookie-submit'),async()=>{
    const data=await api('/api/login/cookies',{id:loginState?.id,cookies:text});
    renderLogin(data);
    if(data.state==='success'){input.value='';await load();}
  },false,error);
});
$('login-refresh').addEventListener('click',()=>act($('login-refresh'),async()=>{const ok=await load();$('login-status').textContent=ok?'账号列表已更新，已接入 '+snapshot.accounts.length+' 个豆包工作账号。':'网关暂未连接，请检查启动终端。';},false));
let modelRows=null;
let modelSelected=new Set();
function rateLabel(row){
  if(!row||row.rate===null||row.rate===undefined)return '—';
  return (Math.round(row.rate*100)/100).toString()+'x';
}
async function loadModels(){
  try{
    $('models-error').hidden=true;
    let data=await api('/api/models');
    // 旧账号的倍率为空：自动刷新一次目录，让倍率立刻可见（只读操作，不消耗对话额度）。
    const missing=(data.details||[]).length>0&&(data.details||[]).every(d=>d.rate===null);
    const target=(snapshot?.accounts||[]).find(a=>a.enabled&&a.state==='ready');
    if(missing&&target){
      try{await api('/api/models/refresh',{id:target.id});data=await api('/api/models');}catch{/* 刷新失败仍展示原清单 */}
    }
    const details=Array.isArray(data.details)?data.details:[];
    const byId=new Map(details.map(d=>[d.id,d]));
    modelRows=(Array.isArray(data.models)?data.models:[]).map(id=>byId.get(id)||{id,rate:null,rateText:'',accounts:0});
    modelSelected=new Set(Array.isArray(data.selectedModels)?data.selectedModels:[]);
    renderModels();
  }catch(error){$('models-error').hidden=false;$('models-error').textContent=error.message;}
}
function renderModels(){
  const list=$('models-list');list.replaceChildren();
  if(!modelRows||!modelRows.length){list.append(empty('还没有可调用的模型','先在面板接入一个有效账号，模型目录会随账号回传。'));return;}
  // 每个账号一行刷新入口：旧账号在加倍率字段之前导入过，需要重拉一次目录才看得到倍率。
  const tools=e('div','model-tools');
  const accs=(snapshot?.accounts||[]).filter(a=>a.enabled&&!a.retestPending);
  if(accs.length){
    for(const a of accs){
      const b=button('刷新「'+(a.alias||a.name||a.id).slice(0,10)+'」目录',async()=>{
        const r=await api('/api/models/refresh',{id:a.id});
        await load();await loadModels();
        return '已刷新：'+r.models+' 个模型，'+r.rated+' 个带倍率。';
      },'secondary small');
      tools.append(b);
    }
    list.append(tools);
  }
  // 倍率低的排前面：省额度的先用；没有倍率的排在最后，保持可预期。
  const rows=[...modelRows].sort((a,b)=>{
    const ra=a.rate===null||a.rate===undefined?Number.POSITIVE_INFINITY:a.rate;
    const rb=b.rate===null||b.rate===undefined?Number.POSITIVE_INFINITY:b.rate;
    if(ra!==rb)return ra-rb;
    return String(a.id).localeCompare(String(b.id),'zh-CN');
  });
  for(const row of rows){
    const card=e('label','surface model-card'),head=e('div','model-head'),body=e('div','model-body');
    const box=e('input');box.type='checkbox';
    box.checked=!modelSelected.size||modelSelected.has(row.id);
    box.addEventListener('change',async()=>{
      const next=new Set(modelSelected);
      // 从未选过（空集=全放行）时，第一次勾选以当前全量为底，避免一次点击只剩一个。
      if(!next.size)for(const r of modelRows)next.add(r.id);
      if(box.checked)next.add(row.id);else next.delete(row.id);
      const ok=await act(box,async()=>{
        const r=await api('/api/models/select',{models:[...next]});
        modelSelected=new Set(r.selected);
        return r.count?('已放行 '+r.count+' 个模型'):'已恢复放行全部模型';
      },false,$('models-error'));
      if(ok)renderModels();
    });
    // 倍率三档：<0.1 走 --good（绿），>=1 走 --warm（琥珀），中间中性。
    // 旧写法只区分 <=0.1 一档，其余全中性，导致 1.48x 与 0.47x 长得一模一样。
    const rateClass = row.rate===null||row.rate===undefined ? '' : (row.rate<0.1 ? 'cheap' : (row.rate>=1 ? 'pricey' : 'mid'));
    const rate=e('b','model-rate'+(rateClass?' '+rateClass:''),rateLabel(row));
    if(row.rate!==null&&row.rate!==undefined)rate.title=rateLabel(row)+' · 相对订阅的扣费系数';
    const title=e('div','model-title');
    const strong=e('strong','',modelTitle(row.id));
    if(modelTitle(row.id)!==row.id)strong.title=row.id;
    title.append(box,strong);
    head.append(title,rate);
    body.append(e('code','',row.id));
    if(row.rateText&&row.rateText!==rateLabel(row))body.append(e('small','subtle',row.rateText));
    if(row.accounts>0)body.append(e('small','subtle',row.accounts+' 个账号可用'));
    card.append(head,body);list.append(card);
  }
}
function toggleModels(){
  const open=$('models-drawer');
  if(open.open){open.close();return;}
  open.showModal();void loadModels();
}
$('open-models').addEventListener('click',toggleModels);
$('open-models').addEventListener('keydown',event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();toggleModels();}});
$('models-drawer').addEventListener('close',()=>{modelRows=null;$('models-list').replaceChildren();$('models-error').hidden=true;});
const management=mountManagement({api,act,show,load,getSnapshot:()=>snapshot,renderAccounts});
page();void load();void refreshLogin();
setInterval(()=>{if(!document.hidden&&($('login-help').open||loginState?.active))void refreshLogin();},2000);
setInterval(()=>{if(!document.hidden&&!working&&!document.activeElement?.closest('.account,.schedule-account')){void load();}},30_000);
