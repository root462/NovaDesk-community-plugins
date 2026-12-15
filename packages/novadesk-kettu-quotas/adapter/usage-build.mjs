import {readFileSync} from 'node:fs'
import {syntax} from './structure.mjs'

const source=file=>readFileSync(new URL(file,import.meta.url),'utf8').replaceAll('\r\n','\n')
function replace(text,anchor,next) {
  const parts=text.split(anchor)
  if(parts.length!==2) throw Error('用量模块定位不唯一，停止接入。')
  return parts[0]+next+parts[1]
}

// Exact builds keep deterministic asset paths. A trial must independently
// identify the same interfaces, including the two minified named exports.
export const chartAssets = {
  '0.1.67':{host:'host-scope-BjlM_WnR.js',worker:'worker-6078abce.js',sessions:'sessions-LzqcCYRh.js',tray:'tray-shared-DtGWt9z7.js'},
  '0.1.68':{host:'host-scope-B6cRcX0K.js',worker:'worker-80791cb5.js',sessions:'sessions-Cq1kcpvM.js',tray:'tray-shared-BCcWyqOy.js'},
  '0.1.69':{host:'host-scope-CMQJznaY.js',worker:'worker-80791cb5.js',sessions:'sessions-DWPxhOVw.js',tray:'tray-shared-Bevq401k.js'},
  '0.1.70':{host:'host-scope-LUm-fvkm.js',worker:'worker-80791cb5.js',sessions:'sessions-Bm6NuBpp.js',tray:'tray-shared-DHnsuI8N.js'},
  '0.1.71':{host:'host-scope-Djt_Sdyg.js',worker:'worker-ff1ec704.js',sessions:'sessions-CKDKPH9W.js',tray:'tray-shared-BUUWVQEt.js'},
  '0.1.72':{host:'host-scope-DC8URUXX.js',worker:'worker-ff1ec704.js',sessions:'sessions-CBSU9xnn.js',tray:'tray-shared-CzxXkjGD.js'},
}
export function trialAssets(input) {
  const renderer='out/renderer/assets/', chunks='out/main/chunks/'
  const read=name=>input.bytes(renderer+name).toString()
  function unique(dir,pattern,check=()=>true) {
    const hits=Object.keys(input.entry(dir.slice(0,-1)).files).filter(n=>pattern.test(n) && check(n))
    if(hits.length!==1) throw Error('无法唯一识别用量资源。')
    return hits[0]
  }
  const host=unique(renderer,/^host-scope-[\w-]+\.js$/)
  const sessions=unique(renderer,/^sessions-[\w-]+\.js$/)
  const tray=unique(renderer,/^tray-shared-[\w-]+\.js$/)
  const worker=unique(chunks,/^worker-[\w-]+\.js$/,name=>input.bytes(chunks+name).includes('var prices_default ='))
  function binding(name,key) {
    const text=read(name)
    const exports=syntax(text,true).body.filter(n=>n.type==='ExportNamedDeclaration' && !n.source)
      .flatMap(n=>n.specifiers).filter(n=>n.exported.name===key)
    if(exports.length!==1) throw Error('会话模块接口已变化。')
    return [text,exports[0].local.name]
  }
  const code=read(host)
  const newer=code.includes('function V(){return h(m(p.getState()),B.getState().hostFilter)}')
  const v70=code.includes('function B(){return h(m(p.getState()),z.getState().hostFilter)}')
  const v71=code.includes('function V(){return _(g(h.getState()),B.getState().hostFilter)}')
  const recent=v70||v71
  const [store,id]=binding(sessions,recent?'Q':'X'), [shared,fn]=binding(tray,recent?'ar':newer?'or':'rr')
  const checks=v71?[
    'function V(){return _(g(h.getState()),B.getState().hostFilter)}',
    'function Y(){G?wn=!0:G=kn().finally(', 'function jn(e,t,n,r,i,a){return{dayStarts:n,',
    'function kn(){let e=++W,t=K,n=V(),r=xn(n),i=n.filter(H);',
    'function z(e){if(e.length===1)return e[0];let t=e.map(e=>e.first)',
    'function On(e,t){let n=await Promise.allSettled(e.map(t))',
    'zn as O}from"./'+tray+'"',
  ]:v70?[
    'function B(){return h(m(p.getState()),z.getState().hostFilter)}',
    'function Y(){G?xn=!0:G=En().finally(', 'function On(e,t,n,r,i,a){return{dayStarts:n,',
    'function En(){let e=++W,t=K,n=B(),r=yn(n),i=n.filter(V);',
    'function R(e){if(e.length===1)return e[0];let t=e.map(e=>e.first)',
  ]:newer?[
    'function V(){return h(m(p.getState()),B.getState().hostFilter)}',
    'function Y(){G?xn=!0:G=En().finally(', 'function On(e,t,n,r,i,a){return{dayStarts:n,',
    'function En(){let e=++W,t=K,n=V(),r=vn(n),i=n.filter(H);',
    'function z(e){if(e.length===1)return e[0];let t=e.map(e=>e.first)',
  ]:[
    'function V(){return h(m(p.getState()),z.getState().hostFilter)}',
    'function Y(){G?vn=!0:G=Cn().finally(', 'function Tn(e,t,n,r,i,a){return{dayStarts:n,',
    'function Cn(){let e=++W,t=K,n=V(),r=hn(n),i=n.filter(H);',
  ]
  const hostBody=v71?'e.startsWith(rn)?an.exec(e)?.[1]':v70?'e.startsWith(en)?tn.exec(e)?.[1]':'e.startsWith($t)?en.exec(e)?.[1]'
  const hosts=v71?'g(h.getState())':'m(p.getState())'
  const storeAnchor=recent && v71 && store.includes(id+'=te()((e,t)=>({byId:{},regeneratingTitles:')
    ? id+'=te()((e,t)=>({byId:{},regeneratingTitles:'
    : id+'='+(recent?'b':'x')+'()((e,t)=>({byId:{},regeneratingTitles:'
  if(store.split(storeAnchor).length!==2 ||
    !shared.includes('function '+fn+'(e){return '+hostBody+'??null:null}') ||
    ![...checks,'function '+(v70?'V':'H')+'(e){return e===null||'+hosts+'.find(t=>t.id===e)?.connection.state===`online`}'].every(s=>code.split(s).length===2))
    throw Error('用量刷新或电脑归属接口已变化。')
  return {host,sessions,tray,worker,layout:v71?(storeAnchor.includes('=te()')?'0.1.72':'0.1.71'):v70?'0.1.70':newer?'0.1.69':'0.1.68'}
}

export function usageBuild(input,edits,{paths,main,preload},version,files=chartAssets[version]) {
  const v70=version==='0.1.70'
  const v71=version==='0.1.71'||version==='0.1.72'
  const recent=v70||v71
  const newer=recent||version==='0.1.69'
  const modern=newer||version==='0.1.68'
  const hostPath='out/renderer/assets/'+files.host
  const worker=input.bytes('out/main/chunks/'+files.worker).toString()
  const start=worker.indexOf('JSON.parse(',worker.indexOf('var prices_default ='))+11
  const end=worker.indexOf('")',start)+1
  const prices=JSON.parse(JSON.parse(worker.slice(start,end)))
  if(prices['gpt-6.3-astra']?.input!==0.000008) throw Error('未识别 Kettu 价格表')
  let [reader,summary]=source('./usage.mjs').split(/^export /m).slice(1)
  if(version==='0.1.67') {
    // Preserve the older verified binary exactly until separately tested.
    summary=replace(summary,'  const agents=new Set()\n','')
    summary=replace(summary,'    agents.add(agentId)\n','')
    summary=replace(summary,'novadeskAgentId(snapshot,b)',"'NovaDesk'")
    summary=replace(summary,"Object.fromEntries([...agents].map(id=>[id,'log']))","first===null?{}:{NovaDesk:'log'}")
    summary=replace(summary,'agents:[...agents]',"agents:first===null?[]:['NovaDesk']")
    summary=replace(summary,'const label=novadeskProject(snapshot,b,covered)\n      group(projects,agentId,JSON.stringify(label.project),label,part)',
      'const project=covered?b.project:null\n      group(projects,agentId,project,{project,scratch:false},part)')
  }
  if(modern) {
    summary=(source('./agents.mjs')+'\n'+source('./projects.mjs')).replace(/^export /gm,'')+'\n'+summary
    reader=replace(reader,"if(b.state==='covered') {",
      "if(b.projectKey!==undefined && (b.local!==true || typeof b.projectKey!=='string' || !/^[a-f0-9]{32}$/.test(b.projectKey))) return null\n      if(b.state==='covered') {")
    // Do not change the output of older, independently verified builds.
    const lifetime=v=>'Math.max(105000,(Number.isInteger('+v+'.syncSeconds)&&'+v+'.syncSeconds>=1&&'+v+'.syncSeconds<=86400?'+v+'.syncSeconds*1000:0)+45000)'
    reader=replace(reader,"prefs.usage!==true || prefs.chartMode==='native'","prefs.usage!==true")
    if(newer) reader=replace(reader,"return s\n",
      "s.androidProjects=s.androidProjects===true && s.androidUsage===true && prefs.androidUsage===true\n    return s\n")
    reader=replace(reader,'includes(s.mode) || s.mode!==',"includes(s.mode) && !(s.previewOnly===true && s.mode==='native') || s.mode!==")
    reader=replace(reader,'s.db!==true)','s.db!==true && !s.previewOnly)')
    reader=replace(reader,"(s.mode==='smart'&&b.state==='pending')","(s.mode==='smart'&&!s.previewOnly&&b.state==='pending')")
    reader=replace(reader,'age>105000','age>'+lifetime('s'))
    for(const path of [paths.main,paths.remote])
      edits[path]=replace(edits[path],'age > 105000','age > '+lifetime('data'))
    let page=replace(edits[paths.usage],'let stopped = false, timer','let stopped = false, timer, sequence=0')
    page=replace(page,'async function load() {\n      let result','async function load() {\n      const ticket=++sequence; clearTimeout(timer)\n      let result')
    page=replace(page,'if (stopped) return\n      setItems','if (stopped || ticket!==sequence) return\n      setItems')
    page=replace(page,'timer = setTimeout(load, 15000)','timer = setTimeout(load, 60000)')
    edits[paths.usage]=replace(page,'load()\n    return () => { stopped = true; clearTimeout(timer) }',
      "window.addEventListener('novadesk:cards',load);load()\n    return () => { stopped = true; clearTimeout(timer);window.removeEventListener('novadesk:cards',load) }")
    const remote=replace(edits[paths.remote],'return data.cards',
      "Object.defineProperty(data.cards,'delay',{value:Math.max(1000,Math.min(15000,(data.syncSeconds||15)*1000-age+100))})\n    return data.cards")
    edits[paths.remote]=replace(remote,'setTimeout(poll,15000)','setTimeout(poll,rows.delay||15000)')
  }
  const registration=main.handle+'("novadesk:plan-quotas"'
  edits[paths.main]=replace(edits[paths.main],registration,
    main.handle+'("novadesk:usage-chart", 0, '+reader+');\n'+registration)
  const api=preload.api+'.novadeskQuotas ='
  edits[paths.preload]=replace(edits[paths.preload],api,
    preload.api+'.novadeskUsage = () => '+preload.invoke+'("novadesk:usage-chart");\n'+api)
  let host=input.bytes(hostPath).toString()
  host=replace(host,'try{let n=s?.key===r?s.summary.first:null;',
    'const selectedHosts=n;try{const mg=await novadeskContext(selectedHosts,a);if(e!==W)return;let n=s?.key===r?s.summary.first:null;')
  // Bundle symbols are pinned per layout. Replace only complete, unique anchors.
  const query=(v71?'jn':newer?'On':'Tn')+'(e,a.scope,t,n?h:null,a.model,a.project)'
  const transport=v71?'On(i,async r=>[r,await O':v70?'Tn(i,async r=>[r,await D':newer?'Tn(i,async r=>[r,await v':'Sn(i,async r=>[r,await C'
  host=replace(host,'new Map(await '+transport+'(r,`usage.summary`,'+query+')]))',
    'novadeskQuery(mg,i,'+query+')')
  host='import{'+(recent?'Q':'X')+' as novadeskSessionStore}from"./'+files.sessions+'";import{'+(recent?'ar':newer?'or':'rr')+' as novadeskHostOf}from"./'+files.tray+'";\n'+host
  const watch='function '+(v71?'En':newer?'Cn':'bn')+'(e){'
  const refresh='async function '+(v71?'Mn':newer?'kn':'En')+'(e){'
  host=replace(host,watch+'if(U=e,!e)return;',watch+'novadeskWatch(e);if(U=e,!e)return;')
  host=replace(host,refresh+'let t=K,',refresh+'if(U)return Y();let t=K,')
  let hooks=source('./usage-host.mjs')
  if(modern) {
    const [save,preview]=source('./remote.mjs').split(/^export /m).slice(1)
    const [revision,...cycle]=source('./cycle.mjs').split(/^export /m).slice(1)
    const channel=main.handle+'("novadesk:usage-chart"'
    edits[paths.main]=replace(edits[paths.main],channel,
      main.handle+'("novadesk:sync-revision", 0, '+revision.trim().split('\n//')[0]+');\n'+
      main.handle+'("novadesk:device-usage", 1, '+save.trim().split('\n//')[0]+');\n'+channel)
    edits[paths.preload]=replace(edits[paths.preload],api,
      preload.api+'.novadeskRevision = () => '+preload.invoke+'("novadesk:sync-revision");\n'+
      preload.api+'.novadeskRemoteUsage = value => '+preload.invoke+'("novadesk:device-usage",value);\n'+api)
    hooks='function novadeskWatch(open){if(open)q=0}\n'+hooks.slice(hooks.indexOf('async function novadeskContext('))
    hooks=replace(hooks,'novadeskContext(hosts,filters)','novadeskContext(hosts,filters,background)')
    hooks=replace(hooks,'const selection=z.getState()', 'const selection=background?null:z.getState()')
    hooks=replace(hooks,'snapshot=await window.kettu.novadeskUsage()', 'snapshot=background??await window.kettu.novadeskUsage()')
    hooks=replace(hooks,'if(!snapshot) return null','if(!snapshot || (!background && snapshot.previewOnly)) return null')
    hooks=replace(hooks,'{host,agent:s.agentId}','{host,agent:s.agentId,path:s.projectPath,scratch:s.scratch}')
    hooks=replace(hooks,'...snapshot,owners,buckets,target','...snapshot,owners,buckets,target,peers,links')
    hooks=replace(hooks,'const {summary,info}=novadeskSummary(',
      'snapshot={...snapshot,agentKeys:await novadeskAgentKeys(native),projectKeys:await novadeskProjectKeys(native,snapshot.links,replies)}\n    const {summary,info}=novadeskSummary(')
    hooks=replace(hooks,'if(!removed) { buckets.push(b); continue }',
      'if(!removed) { buckets.push(b); continue }\n    snapshot.onOverlap?.(b,rest)')
    hooks=replace(hooks,'const host=snapshot.target','try { novadeskRemotePreview(snapshot,query,replies) } catch {}\n  const host=snapshot.target')
    let polling=cycle.join('\n')
    let labelHandler='',labelLookup=''
    if(newer) {
      const [safe,project,relay,cache]=source('./phone-projects.mjs').split(/^export /m).slice(1)
      const mainPath=paths.main
      const ready='if (this.host === host) this.syncEventWindows(host);'
      edits[mainPath]=replace(edits[mainPath],ready,
        'if(this.host===host) novadeskForwardNames=message=>{if(this.host===host)host.post(message)};\n'+ready)
      const revisionChannel=main.handle+'("novadesk:sync-revision"'
      edits[mainPath]=replace(edits[mainPath],revisionChannel,
        main.handle+'("novadesk:phone-projects", 1, '+relay.trim()+');\n'+revisionChannel)
      edits[mainPath]+='\nvar novadeskForwardNames;\n'+safe
      edits[paths.preload]=replace(edits[paths.preload],api,
        preload.api+'.novadeskPhoneProjects = value => '+preload.invoke+'("novadesk:phone-projects",value);\n'+api)
      hooks+='\n'+safe+'\n'+project
      // A slow or offline peer must not delay labels for a new snapshot.
      polling=replace(polling,'novadeskPending=snapshot && hosts.length ? {snapshot,hosts} : null',
        `const context=snapshot && (hosts.length || snapshot.androidProjects)
    ? novadeskContext([null,...hosts],{scope:'computer'},snapshot).catch(()=>null) : null
  if(context && snapshot.androidProjects) void context.then(ctx=>ctx && novadeskPhoneLabels(ctx)).catch(()=>{})
  novadeskPending=context && hosts.length ? {context,hosts} : null`)
      polling=replace(polling,"await novadeskContext(job.hosts,{scope:'computer'},job.snapshot)",'await job.context')
      labelHandler=safe+'\n'+cache+'\nconst novadeskNames=novadeskLabelCache();\n'
      labelLookup='\n    await novadeskNames.apply(snapshot)'
    }
    hooks+='\n'+preview+'\n'+polling
    if(v70) {
      hooks=replace(hooks,'Sn(hosts,async h=>[h,await C(', 'Tn(hosts,async h=>[h,await D(')
      hooks=replace(hooks,"await C(host,'usage.summary',query)","await D(host,'usage.summary',query)")
      hooks=replace(hooks,'host!==null && H(host)','host!==null && V(host)')
      hooks=replace(hooks,'&& V().length','&& B().length')
    } else if(newer) {
      hooks=replace(hooks,'z.getState().hostFilter','B.getState().hostFilter')
      hooks=replace(hooks,'z.getState().loading','B.getState().loading')
      if(v71) hooks=replace(hooks,'h(m(p.getState()),null)','_(g(h.getState()),null)')
      hooks=replace(hooks,'Sn(hosts,async h=>[h,await C(', v71?'On(hosts,async h=>[h,await O(':'Tn(hosts,async h=>[h,await v(')
      hooks=replace(hooks,"await C(host,'usage.summary',query)",v71?"await O(host,'usage.summary',query)":"await v(host,'usage.summary',query)")
      hooks=replace(hooks,'replies.set(host,R([','replies.set(host,z([')
    }
    // Keep Android usage separate from the existing quota permission. Both
    // the saved preference and a fresh chart must grant access.
    const mobileReader=replace(replace(replace(reader,'return s\n',
      's.androidAll=s.androidAll===true && prefs.androidAll===true\n    return s\n'),'if(prefs.usage!==true',
      'if(prefs.androidUsage!==true || prefs.usage!==true'),'if(![\'smart\',\'novadesk\'].includes(s.mode)',
      'if(s.androidUsage!==true || ![\'smart\',\'novadesk\'].includes(s.mode)')
    const remainder=hooks.slice(hooks.indexOf('async function novadeskRemainder('),hooks.indexOf('async function novadeskQuery('))
    let code=source('./android-usage.mjs').replace('export ','')
    let remote=edits[paths.remote]
    if(newer) {
      const lookup='snapshot.projectKeys=await novadeskProjectKeys(native)'
      code=replace(code,lookup,lookup+labelLookup)
      const connect='if (message?.type === "remote-host:connect-window")'
      remote=replace(remote,connect,
        'if(message?.type==="novadesk:phone-projects") return novadeskNames.receive(message);\n'+connect)
    }
    const marker='var DeviceSession = class'
    remote=replace(remote,marker,labelHandler+'const novadeskAndroidReply=(()=>{\nconst crypto=require("node:crypto").webcrypto;\n'+
      'const novadeskPrices=JSON.parse('+JSON.stringify(JSON.stringify(prices))+');\n'+
      mobileReader+'\n'+summary+'\n'+remainder+'\n'+code+'\nreturn androidUsageReply\n})();\n'+marker)
    const request='this.pendingRequests.set(id, {'
    remote=replace(remote,request,request+'\n...this.device?.kind==="android" && method==="usage.summary" ? {novadeskQuery:reqParams} : {},')
    const send='this.toDevice(this.novadeskFeed?.project(data) ?? data)'
    remote=replace(remote,send,`const novadeskQuery=data?.type==="response" && this.pendingRequests.get(data.id)?.novadeskQuery;
      if(novadeskQuery) {
        void novadeskAndroidReply(this,data,novadeskQuery).then(reply=>{
          if(this.state==="open" && this.pendingRequests.get(data.id)?.novadeskQuery===novadeskQuery) this.toDevice(reply)
        }).catch(()=>{});
        return
      }
      `+send)
    syntax(remote,false)
    edits[paths.remote]=remote
  }
  edits[hostPath]=host+'\nconst novadeskPrices=JSON.parse('+JSON.stringify(JSON.stringify(prices))+');\n'+summary+'\n'+hooks
  // NovaDesk is a usage series, not a registered agent. Never resolve its name
  // through the agent registry or ask AgentMark for an unavailable SVG.
  const store='let t='+(version==='0.1.72'?'nt':recent?'tt':newer?'nt':'rt')+'.getState();'
  const logo=newer?'(0,$.jsx)(Ht,{agent:e,size:16})':'(0,Q.jsx)(Ut,{agent:e,size:16})'
  let page=replace(edits[paths.usage],'function Cn(e){'+store,
    'function Cn(e){if(e==="NovaDesk")return "NovaDesk";'+store)
  page=replace(page,'label:Cn(e),logo:'+logo,'label:Cn(e),logo:e==="NovaDesk"?null:'+logo)
  if(modern) {
    const external='["未识别客户端","Claude Desktop","T3 Code"].includes(e)'
    page=replace(page,'if(e==="NovaDesk")return "NovaDesk";','if('+external+')return e;')
    page=replace(page,'logo:e==="NovaDesk"?null:', 'logo:'+external+'?null:')
  }
  edits[paths.usage]=page
  for(const path of [paths.main,paths.preload,paths.usage,hostPath])
    syntax(edits[path],path===paths.usage || path===hostPath)
}
