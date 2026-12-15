const uiToken=document.currentScript.dataset.uiToken
const el = id => document.getElementById(id)
const fields = ['mask','balances','includeNew','keptOnly','android','androidUsage']
let data, modelView = false, busy = false, reload = false
const collapsed = new Set()
function node(parent, tag, text, style) {
  const child = document.createElement(tag)
  if (style) child.className = style
  if (text) child.textContent = text
  parent.append(child)
  return child
}
function by(list,key) {
  const map=new Map()
  for (const item of list) {
    const k=key(item)
    if (!map.has(k)) map.set(k,[])
    map.get(k).push(item)
  }
  return map
}
function duration(time) {
  const minutes=Math.max(1,Math.round(Math.abs(time-Date.now())/60000))
  return minutes<60 ? minutes+' 分钟' : minutes<1440 ? +(minutes/60).toFixed(1)+' 小时' : +(minutes/1440).toFixed(1)+' 天'
}
function chips(parent, windows) {
  const list=node(parent,'div','','chips')
  if(!windows.length) node(list,'small','暂无有效读数')
  for (const w of windows) {
    const pill=node(list,'div','','pill')
    node(pill,'span',w.name+'  ')
    node(pill,'strong',w.text || '剩 '+Number(w.left.toFixed(1))+'%',w.left===0?'bad':'')
    if(w.held) node(pill,'span',' · 受长周期限制')
    else if(w.waves?.length) {
      const wave=w.waves[0]
      node(pill,'span',' · '+duration(wave.at)+'后'+(w.waves.length>1?' +'+Number(wave.gain.toFixed(1))+'%':'重置'))
      pill.title=w.waves.map(v=>duration(v.at)+'后 · '+v.count+' 个账号 · +'+Number(v.gain.toFixed(1))+'%').join('\n')
    } else if(w.reset>Date.now()) node(pill,'span',' · '+duration(w.reset)+'后重置')
  }
}
function allRows(){return data.groups.filter(g=>!g.balanceOnly).flatMap(g=>g.rows)}
function setRows(rows,on){
  const exceptions=new Set(data.prefs.exceptions)
  for(const row of rows) {
    if(on===data.prefs.includeNew) exceptions.delete(row.id)
    else exceptions.add(row.id)
  }
  save({exceptions:[...exceptions]})
}
function check(parent,rows,caption) {
  const label=node(parent,'label')
  const box=node(label,'input')
  box.type='checkbox'
  box.checked=rows.every(a=>a.checked)
  box.indeterminate=!box.checked && rows.some(a=>a.checked)
  box.onchange=()=>setRows(rows,box.checked)
  node(label,'b',caption)
  return label
}
function account(parent,a,readonly=false) {
  const row=node(parent,'div','','account')
  const label=readonly ? node(row,'div',a.label,'who') : check(row,[a],a.label)
  const text=readonly ? label : label.lastChild
  node(text,'small',[a.active?'正在使用':'',a.cached?'缓存':'',a.readAt?duration(a.readAt)+'前':''].filter(Boolean).join(' · '))
  chips(row,a.windows)
  const connected=data.adapter.state==='installed'
  node(row,'span',a.failed?'读取失败':a.visible?(connected?'已选同步':'待接入'):a.checked?'未输出':'未选',a.visible?'badge':'tag')
}
function vendorList(groups) {
  const strategy=[]
  for (const [name,plans] of by(groups,g=>g.provider)) {
    const rows=plans.flatMap(g=>g.rows), count=rows.filter(a=>a.checked).length
    const box=node(el('grid'),'div','','vendor')
    const head=node(box,'div','','grouphead')
    check(head,rows,name)
    const mode=plans[0].pool?'合并':({both:'账号与汇总',active:'仅在用'}[data.prefs.mode]||'逐个')
    node(head,'small',count+'/'+rows.length+' 已选 · '+mode)
    strategy.push(name+' '+count+' 号 → '+mode)
    for (const g of plans) {
      const line=node(box,'div','','account plan')
      check(line,g.rows,g.plan+' × '+g.rows.length)
      chips(line,g.totals)
      const btn=node(line,'button',collapsed.has(g.id)?'展开':'收起','collapse')
      btn.onclick=()=>{if(collapsed.has(g.id))collapsed.delete(g.id);else collapsed.add(g.id);renderRows()}
      if(!collapsed.has(g.id)) for(const a of g.rows) account(box,a)
    }
  }
  el('strategy').textContent=strategy.join('　')
}
function renderRows() {
  const groups=data.groups.filter(g=>!g.balanceOnly)
  const grid=el('grid')
  grid.replaceChildren()
  vendorList(groups)
  if(modelView) {
    const models=new Map()
    for(const g of groups) for(const a of g.rows) {
      for(const [pool,windows] of by(a.windows,w=>w.pool || g.provider+' 通用')) {
        if(!models.has(pool)) models.set(pool,[])
        models.get(pool).push({...a,label:g.provider+' · '+a.label,windows})
      }
    }
    grid.replaceChildren()
    for(const [name,rows] of models) {
      const box=node(grid,'div','','vendor')
      check(node(box,'div','','grouphead'),rows,name)
      rows.forEach(a=>account(box,a))
    }
  }
  if(!grid.children.length) node(grid,'p','暂无订阅额度。请确认 NovaDesk 已登录账号并刷新。')
  el('vendor').setAttribute('aria-pressed',!modelView)
  el('model').setAttribute('aria-pressed',modelView)
  const other=data.groups.filter(g=>g.balanceOnly)
  el('extra').hidden=!other.length
  el('otherCount').textContent=by(other,g=>g.provider).size+' 家 · '+(data.prefs.balances?'已选同步':'仅查看')
  const list=el('otherList')
  list.replaceChildren()
  for (const g of other) {
    const box=node(list,'div','','vendor')
    const head=node(box,'div','','grouphead')
    node(head,'b',g.provider+' · '+g.rows.length+' 个账号')
    if(g.totals.length) chips(head,g.totals)
    for(const a of g.rows) account(box,a,true)
  }
}
let usageDays=1, usageView='smart', usageBreak='model', deviceKey='all'
const openFees=new Set()
function feeDetails(tr,model,m,fmt) {
  const cell=tr.lastElementChild
  const amount=cell.textContent
  cell.replaceChildren()
  const toggle=node(cell,'button',amount,'feeToggle')
  toggle.setAttribute('aria-label',model.model+' '+amount+' 费用明细')
  const detail=node(tr.parentNode,'tr')
  const panel=node(detail,'td')
  panel.colSpan=tr.children.length
  const list=node(panel,'div','','feeList')
  for(const [key,label] of [['input','普通输入'],['output','输出'],['read','缓存读取'],['write','普通缓存写入'],['write1h','一小时缓存写入']]) {
    const count=key==='write'?m.write-m.write1h:m[key]
    if(!count) continue
    const rate=model.rates[key]
    const price=(rate*1e6).toLocaleString('zh-CN',{maximumFractionDigits:8})
    const part=node(list,'div')
    node(part,'small',label+' · '+fmt(count)+' Token')
    node(part,'div','每百万 US$'+price+' · 小计 US$'+(count*rate).toFixed(4))
  }
  function show(open) {
    toggle.setAttribute('aria-expanded',open)
    detail.hidden=!open
    if(open) openFees.add(model.model)
    else openFees.delete(model.model)
  }
  toggle.onclick=()=>show(detail.hidden)
  show(openFees.has(model.model))
}
function remoteTTL(){return Math.max(105000,data.prefs.syncSeconds*1000+45000)}
function devicePreview(all) {
  const tabs=el('usageDevices'), devices=all.devices??[]
  tabs.replaceChildren()
  tabs.hidden=!devices.length
  const selected=devices.find(d=>d.key===deviceKey)
  if(!selected) deviceKey='all'
  if(devices.length) {
    for(const d of [{key:'all',name:'全部电脑',periods:all.periods},...devices]) {
      const b=node(tabs,'button',d.name)
      b.setAttribute('aria-pressed',d.key===deviceKey)
      const {comparison,overall,remoteInfo}=d.periods[usageDays]
      const recent=comparison && Date.now()-comparison.at<=remoteTTL()
      const combined=remoteInfo && all.db
      node(b,'small',(combined||recent?'合并 ':'网关 ')+(combined?overall.smart.tokens:recent?comparison.total.smart:overall.novadesk.tokens).toLocaleString('zh-CN')+' Token')
      b.onclick=()=>{deviceKey=d.key;usageBreak='model';renderUsage()}
    }
  }
  const remote=selected?.remote
  el('scopeTitle').textContent=remote?selected.name+' · 远程用量对照':selected?'这台电脑 · 用量对照':'全部电脑 · 用量对照'
  el('scopeHint').textContent=remote?'':selected?'仅本机 Kettu 与可归属到本机的网关调用。':'完整网关日志包含无法归属的调用。'
  return selected??all
}

function remoteView(compare,view) {
  const {total,models,at}=compare
  const fmt=n=>n.toLocaleString('zh-CN')
  const smart=view==='smart'
  const gateway=view==='novadesk'
  const match=usageBreak==='match'
  const box=el('remoteSummary')
  el('usageMeta').textContent=smart?
    '保留 Kettu '+fmt(total.native)+' · 补入 NovaDesk '+fmt(total.added)+' · 估算去重 '+fmt(total.overlap)+' Token':
    '模型用量占比 · '+fmt(total[view])+' Token'
  const sorted=models.filter(r=>r[view]).sort((a,b)=>b[view]-a[view])
  for(const r of sorted) {
    const row=node(box,'div','','remoteModel')
    node(row,'span',r.model)
    const track=node(row,'div','','track')
    for(const [value,cls] of [[gateway?0:r.native,''],[gateway?r.novadesk:smart?r.added:0,'extra']]) {
      if(value) node(track,'i','',cls).style.width=(100*value/total[view])+'%'
    }
    node(row,'span',(100*r[view]/total[view]).toFixed(1)+'%')
  }
  const head=el('usageHead'), body=el('usageRows')
  head.replaceChildren()
  body.replaceChildren()
  const columns=match?['模型','Kettu','NovaDesk','估算重复','合并 Token']:smart?
    ['模型','Kettu 保留','NovaDesk 补入','合并 Token']:['模型',gateway?'NovaDesk Token':'Kettu Token']
  const tr=node(head,'tr')
  for(const label of columns) node(tr,'th',label)
  for(const m of match?models:sorted) {
    const row=node(body,'tr')
    node(row,'td',m.model)
    for(const n of match?[m.native,m.novadesk,m.overlap,m.smart]:smart?[m.native,m.added,m.smart]:[m[view]]) node(row,'td',fmt(n))
  }
  if(!body.children.length) node(node(body,'tr'),'td','此范围暂无记录').colSpan=columns.length
  el('usageNote').textContent='远程汇总 · '+new Date(at).toLocaleTimeString()+' 更新 · Kettu 未提供逐笔费用和缓存明细'
}
function supportsDeviceUsage(adapter) {
  return adapter.experimental || ['0.1.68','0.1.69','0.1.70','0.1.71','0.1.72'].includes(adapter.version)
}
function renderUsage() {
  const all=data.usageStats
  el('usageStatus').textContent=(data.usageStatus||'正在读取')+(all?' · 本机读取 '+new Date(all.writtenAt).toLocaleTimeString():'')
  const target=data.prefs.chartMode
  el('chartMode').value=target
  const adapter=data.adapter
  const compatible=supportsDeviceUsage(adapter) || adapter.version==='0.1.67'
  const linked=adapter.state==='installed' && compatible
  el('chartState').textContent=target==='native'?'Kettu 保留原生统计':
    !linked?(compatible?'请先重新接入 Kettu':'需 Windows Kettu 0.1.67、0.1.68、0.1.69、0.1.70、0.1.71 或 0.1.72 指定构建'):
    !all || (target==='smart'&&!all.db)?'统计暂不可用，保留原生数据':supportsDeviceUsage(adapter)?'已生成图表数据 · 打开用量页后跟随同步更新':'此版本 Kettu 每 30 秒读取图表'
  el('usageRange').hidden=!all
  el('usageBody').hidden=!all
  if(!all) {
    for(const id of ['usageTrend','usageHead','usageRows','usageAxis','usageNote','usageMeta','usageDevices','remoteSummary','scopeTitle','scopeHint','routeHint','chartHint']) el(id).replaceChildren()
    for(const n of el('usageViews').querySelectorAll('strong,small')) n.textContent=''
    return
  }
  const stats=devicePreview(all)
  const {overall:g,points,models,routes,remoteInfo:remote}=stats.periods[usageDays]
  const period=usageDays===1?'今日':'近 '+usageDays+' 天'
  const endpoint=id=>({novadesk:'NovaDesk',other:'其他地址'})[stats.endpoints?.[id]]||'未识别'
  el('routeHint').textContent=stats.db?
    '当前默认地址 · Codex '+endpoint('codex')+' · Claude Code '+endpoint('claude-code')+
    '　｜　'+period+'地址与日志一致 '+routes.address+' 轮 · 仅日志匹配 '+routes.logs+' 轮'+
    (routes.conflict?' · 来源冲突 '+routes.conflict+' 轮（保留 Kettu）':''):''
  el('chartHint').textContent=target==='smart'&&stats.db
    ?period+'采用 NovaDesk '+g.gateway.tokens.toLocaleString()+' Token，保留 Kettu '+g.direct.tokens.toLocaleString()+' Token。'
    :target==='novadesk'?period+'网关共 '+g.novadesk.tokens.toLocaleString()+' Token。':''
  const compare=stats.periods[usageDays].comparison
  const historical=compare && Date.now()-compare.at>remoteTTL()
  const available=stats.db || !!compare
  const view=available?usageView:'novadesk'
  const detailMatches=!compare || (compare.total.novadesk===g.novadesk.tokens &&
    compare.models.every(r=>r.novadesk===(models.find(m=>m.model===r.model)?.novadesk.tokens??0)))
  const detailed=view==='novadesk' && (historical || detailMatches)
  if(stats.remote) {
    el('chartHint').textContent=''
    el('scopeHint').textContent=historical?'仅 Kettu 和智能合并沿用 '+new Date(compare.at).toLocaleTimeString()+' 的远程快照。仅 NovaDesk 显示最新网关记录。请检查桌面 Kettu 和远程电脑是否在线。':
      compare?'远程读取 '+new Date(compare.at).toLocaleTimeString()+' · Kettu 按会话和配对地址归属，远程原生用量优先，重叠部分只计一次。':
      !supportsDeviceUsage(data.adapter)?'远程用量对照需要 Kettu 0.1.68、0.1.69、0.1.70、0.1.71 或 0.1.72 指定构建。':'等待远程 Kettu 汇总。请保持桌面 Kettu 运行并连接该电脑，接入新版后会自动更新。'
  }
  el('usageBreakdown').hidden=!!stats.remote && !compare
  if(stats.remote && !compare) usageBreak='model'
  const fmt=n=>n.toLocaleString('zh-CN')
  const known=m=>m.tokens-(m.remoteTokens??0)
  const pct=m=>known(m)?(m.read*100/known(m)).toFixed(1)+'%':'—'
  const selected=(group,id=view)=>group[id]
  const cost=m=>!known(m)||known(m)===m.unpriced?'—':'US$'+m.cost.toFixed(2)+(m.unpriced?'*':'')
  if(remote && stats.db) {
    el('scopeHint').textContent='远程电脑已核对 '+remote.received+'/'+remote.devices+' 台'+
      (remote.oldest?' · '+new Date(remote.oldest).toLocaleTimeString():'')+
      (remote.received<remote.devices?' · 待核对电脑的独有用量尚未加入。':'')+
      ' · 网关含未归属用量。'
    el('chartHint').textContent=view==='smart'?
      '网关 '+fmt(g.gateway.tokens)+' + 本机独有 '+fmt(known(g.direct))+' + 远程独有 '+fmt(remote.extra)+' = '+fmt(g.smart.tokens)+' Token':
      view==='native'?'本机 '+fmt(known(g.native))+' + 远程 '+fmt(remote.native)+' = '+fmt(g.native.tokens)+' Token':
      '完整网关用量 · '+fmt(g.novadesk.tokens)+' Token'
  }
  for(const b of el('usageRange').children) b.setAttribute('aria-pressed',Number(b.dataset.range)===usageDays)
  for(const b of el('usageBreakdown').children) b.setAttribute('aria-pressed',b.dataset.break===usageBreak)
  for(const b of el('usageViews').children) {
    const id=b.dataset.view
    b.hidden=false
    const m=selected(g,id)
    b.disabled=!available && id!=='novadesk'
    b.setAttribute('aria-pressed',view===id)
    b.querySelector('strong').textContent=b.disabled?'—':fmt(compare && !(historical && id==='novadesk')?compare.total[id]:m.tokens)+' Token'
    if(stats.remote) {
      b.querySelector('small').textContent=b.disabled?'等待同一时段的远程数据':
        id==='smart'?'补入 '+fmt(compare.total.added)+' Token · 去重 '+fmt(compare.total.overlap):
        id==='native'?'远程 Kettu 原生统计':historical||detailMatches?
        fmt(m.requests)+' 次 API 调用':'按 Kettu 会话归属'
      continue
    }
    b.querySelector('small').textContent=b.disabled?'缺少 Kettu 记录':remote && id!=='novadesk'?
      (id==='smart'?'远程补入 '+fmt(remote.extra)+' · 去重 '+fmt(remote.overlap):'本机 '+fmt(known(m))+' · 远程 '+fmt(remote.native)):
      id==='smart'?
      'NovaDesk 优先 · 保留 '+fmt(g.direct.requests)+' 条 Kettu 记录':
      fmt(m.requests)+(id==='native'?' 条会话记录':' 次 API 调用')
  }
  const showRemote=!!compare && (!detailed || usageBreak==='match')
  el('remoteSummary').replaceChildren()
  el('remoteSummary').hidden=!showRemote
  el('timeChart').hidden=showRemote
  if(showRemote) return remoteView(compare,view)
  const totals=selected(g)
  const partial=!!totals.remoteTokens
  el('usageMeta').textContent=(partial?'远程补入的 '+fmt(totals.remoteTokens)+' Token 仅有模型总量。以下费用、缓存和趋势覆盖 '+fmt(known(totals))+' Token。 ':'')+
    '估算费用 '+cost(totals)+'　·　缓存读取 '+pct(totals)+'　·　读 '+fmt(totals.read)+' / 写 '+fmt(totals.write)
    +(totals.unpriced?'　·　未计价 '+fmt(totals.unpriced)+' Token':'')
  el('usagePeriod').textContent=(usageDays===1?'每小时':'每日')+' Token'+(partial?' · 不含远程补入':'')
  el('keyNative').hidden=view==='novadesk'
  el('keyGateway').hidden=view==='native'
  el('keyGateway').textContent='NovaDesk'
  const bars=points.map(p=>({label:p.label,k:view==='novadesk'?0:view==='smart'?p.direct:p.native,m:view==='native'?0:view==='novadesk'?p.novadesk:p.gateway}))
  const peak=Math.max(1,...bars.map(b=>b.k+b.m))
  const chart=el('usageTrend'),axis=el('usageAxis')
  chart.replaceChildren()
  axis.replaceChildren()
  chart.setAttribute('aria-label',el('usagePeriod').textContent+'，合计 '+fmt(known(totals)))
  for(const {label,k,m} of bars) {
    const bar=node(chart,'div','','bar')
    bar.title=label+' · '+fmt(k+m)+' Token'+(view==='smart'?'（Kettu '+fmt(k)+'，NovaDesk '+fmt(m)+'）':'')
    for(const [amount,cls] of [[k,'native'],[m,'gateway']]) if(amount) {
      const segment=node(bar,'i','',cls)
      segment.style.height=(100*amount/peak)+'%'
    }
  }
  for(let i=0;i<5;i++) node(axis,'span',bars[Math.round(i*(bars.length-1)/4)].label)
  const head=el('usageHead'),body=el('usageRows')
  head.replaceChildren()
  body.replaceChildren()
  const match=usageBreak==='match'
  const labels=match?['网关分类','API 调用','Token','缓存读取','估算费用']:
    ['模型',...(view==='novadesk'?[]:[partial?'本机 Kettu':view==='smart'?'Kettu Token':'Kettu 记录']),
      ...(partial?[view==='smart'?'远程补入':'远程 Kettu']:[]),...(view==='native'?[]:[view==='smart'?'NovaDesk Token':'API 调用']),'Token',partial?'已知缓存读取':'缓存读取',partial?'已知费用':'估算费用']
  const tr=node(head,'tr')
  for(const name of labels) node(tr,'th',name)
  const row=values=>{const tr=node(body,'tr');for(const v of values)node(tr,'td',v);return tr}
  if(match) {
    for(const [key,label] of [['matched','完全匹配'],['linked','按会话采用 NovaDesk'],['extra','其他网关用量'],['pending',stats.db?'估算重叠（不计入）':'无法核对']]) {
      const m=g[key]
      row([label,fmt(m.requests),fmt(m.tokens),pct(m),cost(m)])
    }
    if(remote && stats.db) {
      row(['远程 Kettu 原生','—',fmt(remote.native),'—','—'])
      row(['与网关重叠（扣除）','—',fmt(remote.overlap),'—','—'])
      row(['远程净补入','—',fmt(remote.extra),'—','—'])
    }
  } else {
    for(const model of models.sort((a,b)=>selected(b).tokens-selected(a).tokens)) {
      const m=selected(model)
      if(!m.tokens) continue
      const tr=row([model.model,...(view==='novadesk'?[]:[fmt(partial?known(view==='smart'?model.direct:model.native):view==='smart'?model.direct.tokens:model.native.requests)]),
        ...(partial?[fmt(m.remoteTokens??0)]:[]),
        ...(view==='native'?[]:[fmt(view==='smart'?model.gateway.tokens:model.novadesk.requests)]),fmt(m.tokens),pct(m),cost(m)])
      if(model.rates && known(m)) feeDetails(tr,model,m,fmt)
    }
    if(!body.children.length) node(node(body,'tr'),'td','此范围暂无记录').colSpan=labels.length
  }
  el('usageNote').textContent=(match?'以上为去重统计。':'')+(stats.remote?'仅统计经本机 NovaDesk 的远程请求':stats.db?
    '智能合并采用 NovaDesk '+fmt(g.gateway.tokens)+' Token · 保留 Kettu '+fmt(g.direct.tokens)+' Token':'Kettu 数据库不可用，无法去重')
    +' · '+new Date(stats.writtenAt).toLocaleTimeString()+' 更新'+(stats.pricesAsOf?' · 价格表 '+stats.pricesAsOf:'')
    +(stats.limited?' · 网关日志未完整覆盖':'')
}
el('chartMode').onchange=()=>save({chartMode:el('chartMode').value})
el('usageRange').onclick=e=>{if(e.target.dataset.range){usageDays=Number(e.target.dataset.range);renderUsage()}}
el('usageViews').onclick=e=>{
  const b=e.target.closest('button')
  if(b&&!b.disabled){usageView=b.dataset.view;usageBreak='model';renderUsage()}
}
el('usageBreakdown').onclick=e=>{if(e.target.dataset.break){usageBreak=e.target.dataset.break;renderUsage()}}

let cacheEditing=false
function cacheControls() {
  const field=el('syncSeconds'), help=el('cacheHelp'), prefs=data.prefs
  if(!cacheEditing) field.value=prefs.syncSeconds
  const seconds=field.valueAsNumber
  const valid=Number.isInteger(seconds) && seconds>=1 && seconds<=86400
  field.setAttribute('aria-invalid',String(!valid))
  el('cacheApply').disabled=!valid || seconds===prefs.syncSeconds
  el('cacheReset').disabled=(prefs.syncSeconds===15 && seconds===15)
  help.className=valid?'':'bad'
  help.textContent=!valid?'请输入 1 到 86400 之间的整数':seconds!==prefs.syncSeconds?'尚未保存 · 默认 15 秒':'1–86400 秒，默认 15 秒'
}
el('syncSeconds').oninput=()=>{if(data){cacheEditing=true;cacheControls()}}
// The NovaDesk iframe permits scripts but may block native form submission.
el('cacheApply').onclick=()=>{
  if(data && !el('cacheApply').disabled) return save({syncSeconds:el('syncSeconds').valueAsNumber})
}
el('syncSeconds').onkeydown=e=>{
  if(e.key==='Enter' && !e.isComposing) {
    e.preventDefault()
    el('cacheApply').click()
  }
}
el('cacheReset').onclick=()=>{
  if(!data || !data.prefs.keptOnly) return
  if(data.prefs.syncSeconds!==15) save({syncSeconds:15})
  else {cacheEditing=false;cacheControls()}
}
function drawSyncStatus(result) {
  const {prefs,adapter,writtenAt,error,retrying,cards}=result
  const connected=adapter.state==='installed'
  const status=el('status')
  status.className='running'+(retrying?' waiting':error?' bad':!writtenAt?' waiting':'')
  status.textContent=retrying
    ? (writtenAt?'正在重试 · 显示上次额度':'正在连接 NovaDesk · 自动重试中')
    : error || (writtenAt ? '运行中 · '+(connected?'同步 ':'待接入 ')+(cards?.length || 0)+' 项' : '正在读取 NovaDesk…')
  status.title=retrying?error:''
  el('phoneStatus').textContent=!prefs.android?'已关闭':!connected?'等待电脑端接入':
    !writtenAt?'等待首次同步':error?'等待更新 · 上次同步 '+new Date(writtenAt).toLocaleTimeString():
    '已启用 · 手机端选择这台电脑或「全部」'
}
function draw(next) {
  data=next
  const prefs=data.prefs, link=data.adapter, connected=link.state==='installed'
  const size=data.cards?.length || 0
  const links={
    waiting:'等待 Kettu 退出 · 从托盘退出后会弹出 Windows 确认窗口',
    confirming:'等待本机确认 · 选择「是」才会修改 Kettu',
    upgrade:'检测到旧版接入 · 请从原版备份重新接入 0.5.9',
    installing:'正在备份和接入，请稍候再打开 Kettu',
    blocked:'接入未完成，请检查 Windows 确认窗口和安装目录权限后重试',
    ready:'未接入 · 已识别 Kettu '+link.version,installed:'已接入 Kettu '+link.version+(link.experimental?'（单次兼容 · 保留备份可移除）':'')+' · 在「用量 → 套餐限额」查看',
    missing:'未找到 Kettu，请检查安装目录',multiple:'发现多个 Kettu，请在插件选项指定 kettuDir',
    unsupported:link.reason || '暂不支持此平台，已停止接入',backup:'备份缺失或不匹配，已暂停写入',unreadable:'无法检查 Kettu 安装目录',
  }
  el('connection').textContent=links[link.state] || '暂时无法检测'
  el('connection').className=connected?'green':''
  const trial=link.state==='unsupported' && link.canTry===true && /^[a-f0-9]{64}$/.test(link.hash)
  el('trialBox').hidden=!trial
  el('tryBuild').disabled=!trial
  el('reconnect').textContent=link.previousVersion?
    '检测到 Kettu 资源已更换（'+link.previousVersion+' → '+link.version+'）。重新接入前，额度和图表暂时使用 Kettu 原生数据。':
    link.state==='waiting'?'已识别 Kettu '+link.version+'。更新会替换接入文件，请保持 NovaDesk 运行，确认接入后再打开 Kettu。':''
  el('location').textContent=link.file || '未定位到本机资源文件'
  el('install').disabled=!connected && !['ready','upgrade','blocked'].includes(link.state)
  el('install').textContent=connected?'同步到 Kettu':link.state==='upgrade'?'重新接入':link.state==='waiting'?'等待退出':link.state==='confirming'?'等待确认':link.state==='installing'?'正在接入':'手动接入'
  el('restore').disabled=!connected && link.state!=='upgrade'
  cacheControls()
  el('syncInfo').textContent='每 '+prefs.syncSeconds+' 秒读取用量和'+(prefs.keptOnly?'已缓存的额度':'最新额度')+'。'+(supportsDeviceUsage(link)?'远程汇总随桌面 Kettu 在线更新，手机在请求时读取最新数据。':'旧版 Kettu 仍按原周期读取。')
  drawSyncStatus(data)
  el('count').textContent=(data.accounts??0)+' 个账号 · '+allRows().filter(a=>a.checked).length+' 个订阅已选 · 去重前 '+size+' 张卡片'
  el('settingsInfo').textContent='阈值 '+prefs.threshold+' · 窗口 '+prefs.windowSecs+' 秒 · 端口 '+data.port
  el('endpoint').textContent='NovaDesk '+data.origin+'　·　控制页端口 '+data.port
  el('autoHint').textContent='≤ '+prefs.threshold+' 个逐个显示，更多合并'
  if(document.activeElement!==el('threshold')) el('threshold').value=prefs.threshold
  el('reset').value=prefs.reset
  el('unit').value=prefs.windowSecs%60===0?'60':'1'
  if(document.activeElement!==el('span')) el('span').value=prefs.windowSecs/Number(el('unit').value)
  for(const key of fields) el(key).checked=prefs[key]
  el('android').disabled=false
  const phoneUsage=connected && supportsDeviceUsage(link)
  const canShare= prefs.chartMode!=='native'
  el('androidUsage').disabled=!prefs.androidUsage && (!canShare || !phoneUsage)
  const phone=data.phoneUsage
  const ready=phoneUsage && prefs.androidUsage && canShare && phone?.mode===prefs.chartMode &&
    phone.all===true && Date.now()-phone.writtenAt<=Math.max(105000,prefs.syncSeconds*1000+45000)
  const phoneStatus=el('phoneUsageStatus')
  phoneStatus.className=ready?'green':''
  phoneStatus.textContent=!canShare?'请选择智能合并或仅 NovaDesk':
    !phoneUsage?'需接入 Windows Kettu 0.1.68、0.1.69、0.1.70、0.1.71 或 0.1.72 指定构建':!prefs.androidUsage?
    (prefs.android?'当前只同步额度，勾选此项才能同步用量':'用量同步已关闭'):
    !ready?'已勾选，等待有效的本机用量快照':
    '本机提供的网关部分 · 今日 '+phone.tokens.toLocaleString('zh-CN')+' · 90 天 '+phone.ninety.toLocaleString('zh-CN')+' Token · '+new Date(phone.writtenAt).toLocaleTimeString()
  el('phoneHelp').hidden=!ready
  if(ready) el('phoneHelp').textContent=
    (phone.mode==='smart' && phone.devices?'今日已核对 '+phone.checked+'/'+phone.devices+' 台远程电脑的 90 天重叠量。在线设备会自动更新。未核对的记录可能重复。':'')+
    '手机「全部」会合并各电脑的原生记录，请与下方「全部电脑」对照。单选远程电脑时，手机仅向该电脑取数。'
  renderUsage()
  for(const b of document.querySelectorAll('[data-mode]')) b.setAttribute('aria-pressed',b.dataset.mode===prefs.mode)
  el('foot').textContent=(data.writtenAt?'上次读取 '+new Date(data.writtenAt).toLocaleTimeString()+' · ':'')+'每 '+prefs.syncSeconds+' 秒同步用量与额度。保留 Kettu 原有账号，汇总卡单独计数。'
  reload=false
  el('refresh').textContent='刷新'
  renderRows()
}
function notify(text) {
  el('message').textContent=text
  el('message').hidden=!text
}
function renewPage() {
  const url=new URL(location.href), now=Date.now()
  if(Math.abs(now-Number(url.searchParams.get('renew')))<60000) return false
  url.searchParams.set('renew',String(now))
  location.replace(url.href)
  return true
}
let requestId=0, lastFull=0
async function sync(path,patch) {
  // A background status poll must never swallow a user action or later
  // overwrite its response with older preferences.
  if(busy && (busy!=='status' || path==='status')) return
  const ticket=++requestId
  busy=path
  const savingCache=patch?.syncSeconds!==undefined
  if(savingCache) {
    el('cacheHelp').textContent='正在保存…'
    el('cacheApply').disabled=true
  }
  const adapting=path.startsWith('adapter/')
  const headers={'X-UI-Token':uiToken}
  if(adapting) {
    headers['X-Action-Confirm']='local-dialog'
    if(path==='adapter/try') {
      headers['X-Trial-Hash']=data.adapter.hash
      headers['X-Trial-Consent']='once'
      notify('正在检查当前构建。检查通过后，请在 Windows 确认是否仅尝试本次接入。')
    } else notify('请在本机 Windows 确认窗口中操作。确认前，请从托盘退出 Kettu。')
  } else if(path!=='status') notify('')
  if(path!=='status') el('refresh').disabled=true
  if(path!=='status' && data) document.querySelector('main').inert=true
  try {
    const conditional=path==='status' && !reload && data?.revision!=null && Date.now()-lastFull<15000
    const resp=await fetch('./'+path+(conditional?'?revision='+data.revision:''),{method:path==='status'?'GET':'POST',headers,body:patch?JSON.stringify(patch):undefined,cache:'no-store'})
    if(ticket!==requestId) return
    if(resp.status===403 && !savingCache && renewPage()) return
    if(resp.status===204) return
    if(!resp.ok) throw new Error(String(resp.status))
    const result=await resp.json()
    if(ticket!==requestId) return
    lastFull=Date.now()
    if(savingCache && result.prefs.syncSeconds!==patch.syncSeconds) throw Error('cache')
    if(savingCache) cacheEditing=false
    draw(result)
    if(savingCache) el('cacheHelp').textContent='已保存 · 每 '+result.prefs.syncSeconds+' 秒同步'
    if(result.notice) notify(result.notice)
    else if(path==='refresh' && !result.error) notify('已刷新用量与额度。')
  } catch(err) {
    if(ticket!==requestId) return
    if(savingCache) {
      cacheControls()
      el('cacheHelp').className='bad'
      el('cacheHelp').textContent=err.message==='403'?'授权失效，请重新加载后再保存':'未确认保存成功，请重试'
    }
    reload=true
    el('status').className='running bad'
    el('status').textContent=err.message==='403'?'页面授权失效':'插件服务连接失败'
    el('refresh').textContent='重新加载页面'
    if(adapting) notify('操作结果未确认，请重新加载后检查连接状态。')
  } finally {
    if(ticket===requestId) {
      busy=false
      el('refresh').disabled=false
      if(data) document.querySelector('main').inert=false
    }
  }
}
function save(patch){if(data) return sync('settings',patch)}
for(const id of fields) el(id).onchange=()=>{
  const patch={[id]:el(id).checked}
  if(id==='includeNew') patch.exceptions=allRows().filter(a=>a.checked!==patch.includeNew).map(a=>a.id)
  save(patch)
}
el('modes').onclick=e=>{const b=e.target.closest('[data-mode]');if(b)save({mode:b.dataset.mode})}
el('advanced').onclick=e=>{const v=e.target.dataset.limit;if(v)save({threshold:Number(v)})}
el('threshold').onchange=()=>save({threshold:Number(el('threshold').value)})
el('reset').onchange=()=>save({reset:el('reset').value})
el('span').onchange=el('unit').onchange=()=>save({windowSecs:Math.round(Number(el('span').value)*Number(el('unit').value))})
el('vendor').onclick=()=>{modelView=false;if(data)renderRows()}
el('model').onclick=()=>{modelView=true;if(data)renderRows()}
function tier(p){
  return [/ultra|promax|20x|500/i,/enterprise|max|heavy|pro.?200/i,/pro|team|business/i,/plus|standard|basic/i,/go|mini|starter/i,/free|trial/i].findIndex(r=>r.test(p))+1 || 4
}
el('quick').onclick=e=>{
  const pick=e.target.dataset.pick
  if(!pick || !data) return
  if(pick==='all'||pick==='none') return save({includeNew:pick==='all',exceptions:[]})
  const selected=[]
  for(const plans of by(data.groups.filter(g=>!g.balanceOnly),g=>g.provider).values()){
    const best=Math.min(...plans.map(g=>tier(g.plan)))
    for(const g of plans) for(const a of g.rows)
      if(pick==='active'?a.active:tier(g.plan)===best) selected.push(a.id)
  }
  save({includeNew:false,exceptions:selected})
}
el('install').onclick=()=>sync(data.adapter.state==='installed'?'refresh':'adapter/install')
el('restore').onclick=()=>sync('adapter/restore')
el('tryBuild').onclick=()=>{if(data?.adapter?.canTry) sync('adapter/try')}
el('refresh').onclick=()=>reload?location.reload():sync('refresh')
sync('status')
function poll(){
  setTimeout(async()=>{
    await sync('status')
    poll()
  },reload ? 2500 : 1000)
}
poll()
