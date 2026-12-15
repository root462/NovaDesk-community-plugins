import { chartAssets } from '../adapter/usage-build.mjs'
// Verify against the user's original resources without launching Electron or changing any app files.
import { readFile, writeFile, mkdtemp, rm, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, basename } from 'node:path'
import { pathToFileURL } from 'node:url'
import { runInNewContext, Script } from 'node:vm'
import assert from 'node:assert/strict'
import {createHash,webcrypto} from 'node:crypto'
import { archive, prepare } from '../adapter/archive.mjs'
import { snapshot } from '../lib/cards.mjs'
import { logReader, reconcile, pairedAddresses } from '../lib/usage.mjs'
import { chartBuckets } from '../lib/dashboard.mjs'

const dir=await mkdtemp(join(tmpdir(),'novadesk-verify-'))
try {
  const source=await readFile(process.argv[2])
  const {result,paths,target:{version}}=prepare(source)
  const patched=archive(result)
  const sessionMarker='var DeviceSession = class'
  const modern=chartAssets[version]
  const v71=version==='0.1.71'||version==='0.1.72'
  const recent=v71||version==='0.1.70'
  const newer=recent||version==='0.1.69'
  let phoneProjection
  const next=newer||version==='0.1.68'
  console.log('Kettu',version)
  const now=Date.now()
  const sample=process.argv[3] ? JSON.parse(await readFile(process.argv[3])) :
    snapshot(['a','b'].map((user,i)=>({provider:'codex',plan:'Pro',user,
      windows:[{name:'7 days',used:40*i,resetsAt:new Date(now+86400000).toISOString()}]})))
  const folder=join(dir,'.config','novadesk-kettu-quotas')
  await mkdir(folder,{recursive:true})
  const file=join(folder,'cards.json')
  await writeFile(file,JSON.stringify(sample))
  const main=patched.bytes(paths.main).toString()
  const handler=main.slice(main.indexOf('handle("novadesk:plan-quotas"')).split('\n});')[0]+'\n});'
  let listener
  runInNewContext(handler,{
    handle:(name,arity,fn)=>{assert.equal(arity,0);listener=fn},
    require:id=>id==='node:os'?{homedir:()=>dir}:process.getBuiltinModule(id),
  })
  const rows=await listener()
  assert.equal(rows.length,sample.cards.length)
  await writeFile(file,JSON.stringify({...sample,writtenAt:now-120000}))
  assert.equal((await listener()).length,0)
  await writeFile(join(dir,'package.json'),'{"type":"module"}')
  let plans
  if (modern) {
    // 0.1.67 moved ring layout into a shared UI bundle. Run just its real
    // sorting, window labels, levels and timeline without launching Electron.
    const shared=patched.bytes(paths.plans).toString()
    const labels=patched.bytes(version==='0.1.72'?'out/renderer/assets/Coffee01Icon-BbrXIx-I.js':v71?'out/renderer/assets/Coffee01Icon-UZyvv-BU.js':recent?'out/renderer/assets/Coffee01Icon-D6t1UkmM.js':newer?'out/renderer/assets/Coffee01Icon-CfDYc0KU.js':next?'out/renderer/assets/Coffee01Icon-BwufZIa_.js':'out/renderer/assets/Coffee01Icon-C7r0moaR.js').toString()
    function part(text,start,end) {
      const i=text.indexOf(start), j=text.indexOf(end,i)
      assert.ok(i>=0 && j>i,start)
      return text.slice(i,j)
    }
    // Reproduce the exact Intl.ListFormat failure with the original footer.
    const agents=patched.bytes(version==='0.1.72'?'out/renderer/assets/agents-ucX07yYw.js':v71?'out/renderer/assets/agents-BCsY3aMu.js':recent?'out/renderer/assets/agents-DVv87tEW.js':newer?'out/renderer/assets/agents-Bq7wEXL4.js':next?'out/renderer/assets/agents-UCNfk4P4.js':'out/renderer/assets/agents-BU4X4I_z.js').toString()
    const lookup=runInNewContext(part(agents,'function re(e,n=null)','function Q(e,t)')+';re',{
      k:()=>({byId:{}}),S:{getState:()=>({})},t:e=>e,[recent?'ee':newer?'l':'c']:{getState:()=>({settings:{addedAgents:[]}})},r:()=>false})
    function panelHarness(page) {
      const jsx=(tag,props)=>({tag,props})
      const ui=runInNewContext(part(page,'function Cn(e)','function wn(')+
        part(page,'function Gr({page:e})','function Kr(')+
        part(page,'function di({page:e',recent?'L(a,`Alert02Icon`':newer?'L(i,`Alert02Icon`':next?'F(i,`Alert02Icon`':'F(a,`Alert02Icon`')+';({footer:di,filter:Gr})',{
        q:()=>({t:(key,vars)=>vars?.agents??key,i18n:{language:'zh-CN'}}),Yt:()=>0,
        nt:{getState:()=>({})},vt:()=>[],at:lookup,$:{jsx,jsxs:jsx},Z:'icon',_:'icon',E:'icon',Y:fn=>fn({filters:{agent:'all'}}),Ht:'agentMark',
        K:()=>({t:(key,vars)=>vars?.agents??key,i18n:{language:'zh-CN'}}),Xt:()=>0,
        rt:{getState:()=>({})},yt:()=>[],ot:lookup,li:()=>'',ui:()=>'',Q:{jsx,jsxs:jsx},
        X:'icon',d:'i',J:fn=>fn({filters:{agent:'all'}}),Ur:'menu',Ut:'agentMark',x:'filter',
        ...(recent?{J:()=>({t:(key,vars)=>vars?.agents??key,i18n:{language:'zh-CN'}}),tt:{getState:()=>({})},
          _t:()=>[],it:lookup,X:fn=>fn({filters:{agent:'all'}}),C:'icon',m:'i'}:{})})
      return page=>({foot:ui.footer({page,agent:'all',unpriced:0}).props.children[2].props.children,
        choices:ui.filter({page})?.props.choices})
    }
    const originalPage=archive(source).bytes(paths.usage).toString()
    assert.throws(()=>panelHarness(originalPage)({summary:{sources:{NovaDesk:'log'}}}),/not a string|undefined/)
    const patchedPage=patched.bytes(paths.usage).toString()
    assert.doesNotMatch(patchedPage,/NovaDeskUsageBar|novadeskMode|novadeskTick/)
    assert.equal(part(patchedPage,'function Hr(','function Ur('),part(originalPage,'function Hr(','function Ur('))
    const renderPanel=panelHarness(patchedPage)
    // Execute the patched store's actual day/hour/range refresh with a tiny fake IPC transport.
    const host=patched.bytes('out/renderer/assets/'+modern.host).toString()
    const start=new Date(now).setHours(0,0,0,0)
    const range={from:start,to:start+3600000}
    const bucket={q:start/900000,state:'extra',requests:1,input:100,output:10,
      cacheRead:1000,cacheWrite:0,cacheWrite1h:0,model:'gpt-6.3-astra'}
    const usage={mode:"novadesk",writtenAt:now,version:1,db:true,buckets:[bucket,{...bucket,state:'matched'}]}
    const usagePath=join(folder,'chart-data.json')
    const preferences=join(folder,'preferences.json')
    await writeFile(usagePath,JSON.stringify(usage))
    let readUsage
    runInNewContext(part(main,'handle("novadesk:usage-chart"','handle("novadesk:plan-quotas"'),{
      handle:(_,arity,fn)=>{assert.equal(arity,0);readUsage=fn},
      require:id=>id==='node:os'?{homedir:()=>dir}:process.getBuiltinModule(id),
    })
    assert.equal(await readUsage(),null)
    await writeFile(preferences,'{"usage":true,"chartMode":"novadesk"}')
    assert.equal((await readUsage()).buckets.length,2)
    const base={input:50,output:0,cacheRead:0,cacheWrite:0,requests:1,turns:1,reasoning:0,
      unpricedTokens:0,cost:0.01,cacheSaved:0,agentId:'codex'}
    const native={agents:['codex'],sources:{codex:'kettu'},pricesAsOf:'2026-12-12',first:start,
      projects:[],clock:[],days:[{...base,day:0}],models:[{...base,model:'native'}]}
    const state={filters:{range:{kind:'1'},scope:'computer',model:null,project:null},generations:{figures:1}}
    let hosts=[null]
    const bounds=[start,start+3600000]
    const context={crypto:webcrypto,TextEncoder,window:{kettu:{novadeskUsage:readUsage}},z:{getState:()=>state,setState:x=>Object.assign(state,x)},
      W:0,K:0,V:()=>hosts,hn:()=>'',H:()=>true,E:()=>start,D:()=>1,v:()=>0,re:()=>range,
      ae:()=>range,ee:()=>({kind:'sameTime',range}),x:()=>bounds,te:()=>true,ie:()=>bounds,
      b:()=>start,T:()=>[{from:start,offset:0}],gn:new Map(),transport:async()=>native,C:(...args)=>context.transport(...args)}
    if(v71) Object.assign(context,{B:context.z,xn:context.hn,se:()=>0,T:context.D,
      C:context.x,S:context.v,x:context.T,Sn:context.gn,D:e=>String(e),O:(...args)=>context.transport(...args)})
    else if(recent) Object.assign(context,{B:context.V,yn:context.hn,V:context.H,H:context.gn,
      v:context.E,C:context.D,E:e=>String(e),D:(...args)=>context.transport(...args),y:context.T,
      ne:context.re,ie:context.ae,re:context.ie,oe:()=>0})
    else if(newer) Object.assign(context,{B:context.z,vn:context.hn,y:context.E,T:context.D,E:context.v,
      ne:context.re,ie:context.ae,S:context.x,re:context.ie,x:context.b,b:()=>[{from:start,offset:0}],yn:context.gn,
      v:(...args)=>context.C(...args)})
    if(version==='0.1.72') Object.assign(context,{ce:()=>0,x:()=>start,T:()=>1,ie:()=>range,
      oe:()=>range,te:()=>({kind:'sameTime',range}),w:()=>bounds,ne:()=>true,ae:()=>bounds,
      C:(date,days)=>date+days*86400000,S:()=>[{from:start-40*86400000,offset:0}]})
    const core=v71?part(host,'var Gt=2e3,Kt=','var Xt=3e4')+part(host,'async function On(e,t)','async function Mn(e)'):
      newer?part(host,recent?'var Ut=2e3,Wt=':'var Ht=2e3,Ut=',recent?'var Jt=3e4':'var qt=3e4')+part(host,'async function Tn(e,t)','async function kn(e)'):
      part(host,'var Bt=2e3,Vt=','var Gt=3e4')+part(host,'async function Sn(e,t)','async function En(e)')
    const refresh=runInNewContext(core+host.slice(host.indexOf('const novadeskPrices=')).replaceAll('export function ','function ')+(v71?';kn':newer?';En':';Cn'),context)
    for(const [mode,expected] of [['native',50],['smart',150],['novadesk',200]]) {
      await writeFile(preferences,JSON.stringify({usage:true,chartMode:mode}))
      await writeFile(usagePath,JSON.stringify({...usage,mode,version:mode==='smart'?2:1,buckets:mode==='smart'?[bucket]:usage.buckets}))
      await refresh()
      assert.equal(state.error,null)
      const ui=renderPanel(state.page)
      const fallback=next?'未识别客户端':'NovaDesk'
      if(mode!=='native') assert.ok(ui.foot.includes(fallback))
      if(mode==='smart') assert.equal(ui.choices.find(c=>c.value===fallback).logo,null)
      for(const result of [state.page.summary,state.page.hours.summary,state.page.sameTime])
        assert.equal(result.days.reduce((sum,r)=>sum+r.input,0),expected)
      if(mode==='smart') {
        assert.equal(state.page.summary.clock[0].cacheRead,1000)
        assert.ok(Math.abs(state.page.summary.models[1].cost-0.0016)<1e-10)
      }
    }
    if(next) {
      await writeFile(preferences,JSON.stringify({usage:true,chartMode:'smart'}))
      await writeFile(usagePath,JSON.stringify({...usage,mode:'smart',version:2,buckets:
        ['codex','claude-code','t3code','claude-desktop','untrusted@example.com'].map(client=>({...bucket,client}))}))
      await refresh()
      assert.equal(state.error,null)
      const grouped=state.page.summary
      assert.equal(grouped.days.find(r=>r.agentId==='codex').input,150)
      assert.equal(grouped.agents.length,5)
      assert.equal(grouped.sources.codex,'kettu')
      assert.equal(grouped.sources['claude-code'],'log')
      const ui=renderPanel(state.page)
      for(const label of ['Claude Code','Codex','Claude Desktop','T3 Code','未识别客户端']) assert.ok(ui.foot.includes(label),label)
      assert.doesNotMatch(JSON.stringify(grouped),/NovaDesk|untrusted/)
    }
    const digest=s=>createHash('sha256').update(s).digest('hex').slice(0,32)
    const covered={...bucket,state:'covered',agent:digest('codex'),project:digest('test'),model:'native',
      input:50,output:0,reasoning:0,cacheRead:0,turns:1,cost:0.01}
    const v2={...usage,version:2,mode:'smart',buckets:[{...bucket,state:'linked',local:true,projectKey:digest('test')},covered]}
    await writeFile(preferences,JSON.stringify({usage:true,chartMode:'smart'}))
    await writeFile(usagePath,JSON.stringify(v2))
    const clockHour=state.page.summary.clock[0].hour
    native.projects=[{...base,project:'test',scratch:false}]
    native.clock=[{...base,hour:clockHour}]
    await refresh()
    assert.equal(state.error,null)
    for(const key of ['days','models','clock','projects']) {
      assert.equal(state.page.summary[key].reduce((n,r)=>n+r.input,0),100,key)
    }
    assert.equal(native.days[0].input,50)
    if(next) {
      assert.equal(state.page.summary.projects[0].project,'test')
      await writeFile(usagePath,JSON.stringify({...v2,buckets:[{...v2.buckets[0],projectKey:'/untrusted'}]}))
      assert.equal(await readUsage(),null)
    }
    covered.input=51
    await writeFile(usagePath,JSON.stringify(v2))
    await refresh()
    assert.equal(state.page.summary,native)
    await writeFile(usagePath,JSON.stringify({...v2,version:1}))
    assert.equal(await readUsage(),null)
    await writeFile(preferences,JSON.stringify({usage:true,chartMode:'novadesk'}))
    await writeFile(usagePath,JSON.stringify(usage))
    hosts=[null,'remote']
    await refresh()
    assert.equal(state.page.summary.days.reduce((sum,r)=>sum+r.input,0),200)
    hosts=['remote']
    state.hostFilter='remote'
    await refresh()
    assert.equal(state.page.summary.models.length,0)
    state.hostFilter=null
    // Use the actual renderer store and query code. Only the host transport
    // and the session cache contents are fixtures.
    const sessions=patched.bytes('out/renderer/assets/'+modern.sessions).toString()
    assert.ok(version==='0.1.72' ? sessions.includes('X as Q') && sessions.includes('X=te()((e,t)=>({byId:') : sessions.includes(recent?'Y as Q':'Y as X') && sessions.includes(recent?'var Y=b()((e,t)=>({byId:':'var Y=x()((e,t)=>({byId:'))
    const tray=patched.bytes('out/renderer/assets/'+modern.tray).toString()
    assert.ok(tray.includes(recent?'x as ar':newer?'x as or':'x as rr'))
    context.novadeskHostOf=runInNewContext(part(tray,v71?'var rn=`kettu-host:`':recent?'var en=`kettu-host:`':next?'var $t=`kettu-host:`':'var Qt=`kettu-host:`',v71?'function on(e)':recent?'function nn(e)':next?'function tn(e)':'function en(e)')+';x')
    const remote='a'.repeat(32)
    const entries={a:{projectPath:'kettu-host:'+remote+':/example',agentId:'codex',acpSessionId:'remote-session'}}
    context.novadeskSessionStore={getState:()=>({byId:entries})}
    const model=bucket.model
    const additional={...bucket,output:0,cacheRead:0,state:'extra',candidate:digest(now+'|'+digest('remote-session'))}
    const other={...additional,candidate:digest(now+'|'+digest('another')),input:25}
    if(newer) {
      let relay,forwarded
      const channel=part(main,'handle("novadesk:phone-projects"','handle("novadesk:sync-revision"')
      runInNewContext(main.slice(main.lastIndexOf('function novadeskSafeLabel('))+'\n'+channel,{
        handle:(_,arity,fn)=>{assert.equal(arity,1);relay=fn},
        novadeskForwardNames:value=>{forwarded=value},
      })
      const send=value=>relay({},value)
      context.window.kettu.novadeskPhoneProjects=send
      send({writtenAt:now,rows:[[digest('id'),'C:/private/project']]})
      assert.equal(forwarded,undefined)
      entries.local={projectPath:'C:\\private\\local-demo',acpSessionId:'local-session',agentId:'codex'}
      const local={...additional,candidate:digest(now+'|'+digest('local-session')),input:30}
      const source={...usage,androidAll:true,androidUsage:true,androidProjects:true,
        version:2,mode:'smart',buckets:[local,{...additional,local:false},other],androidRest:[[1,45,0,0,0]]}
      const queue=runInNewContext('novadeskQueue',context)
      await queue({...source,androidProjects:false},[])
      assert.equal(forwarded,undefined)
      await queue(source,[])
      for(let i=0;i<100 && !forwarded;i++) await new Promise(resolve=>setTimeout(resolve,10))
      assert.deepEqual(Array.from(forwarded.rows,r=>r[1]).sort(),['example','local-demo'])
      assert.doesNotMatch(JSON.stringify(forwarded),/private|kettu-host:|local-session|remote-session/)
      phoneProjection={source,forwarded}
      delete entries.local
    }
    const combined={...usage,mode:'smart',version:2,buckets:[additional,other]}
    await writeFile(preferences,JSON.stringify({usage:true,chartMode:'smart'}))
    await writeFile(usagePath,JSON.stringify(combined))
    let remoteReply
    const reply=(n,name=model)=>({...native,days:[{...base,day:0,input:n}],models:[{...base,model:name,input:n}]})
    context.transport=async h=>{if(h===null)return native;if(!remoteReply)throw Error('offline');return remoteReply}
    async function expectTotal(expected) {
      await refresh()
      assert.equal(state.error,null)
      for(const result of [state.page.summary,state.page.hours.summary,state.page.sameTime])
        for(const field of ['days','models']) assert.equal(result[field].reduce((s,r)=>s+r.input,0),expected,field)
    }
    hosts=[null,remote]
    remoteReply=reply(100)
    await expectTotal(175) // local 50 + remote 100 + distinct gateway 25
    remoteReply=reply(40)
    await expectTotal(175) // retain the unmatched 60
    if(next) {
      assert.equal(state.page.summary.projects.find(r=>r.project==='/example').input,60)
      assert.equal(state.page.summary.projects.find(r=>r.project===null).input,25)
    }
    remoteReply=reply(120)
    await expectTotal(195) // remote-only 20 stays
    remoteReply=reply(100,'other-model')
    await expectTotal(275)
    remoteReply=reply(100)
    entries.b={...entries.a,projectPath:'local'}
    await expectTotal(275) // ambiguous owner
    if(next) assert.equal(state.page.summary.projects.find(r=>r.project===null).input,125)
    delete entries.b
    hosts=[remote]
    state.hostFilter=remote
    await expectTotal(100)
    remoteReply=reply(40)
    await expectTotal(100)
    if(next) {
      remoteReply.projects=[{...base,input:40,project:'/example',scratch:false}]
      await expectTotal(100)
      assert.equal(state.page.summary.projects.filter(r=>r.project==='/example').reduce((n,r)=>n+r.input,0),100)
    }
    remoteReply=reply(40,'different-model')
    await expectTotal(140)
    state.hostFilter='this-computer'
    hosts=[null]
    await expectTotal(50) // skip remote and unattributed network calls
    const loopback={...other,candidate:undefined,local:true,input:15}
    await writeFile(usagePath,JSON.stringify({...combined,buckets:[additional,other,loopback]}))
    await expectTotal(65)
    const remote2='b'.repeat(32)
    entries.c={projectPath:'kettu-host:'+remote2+':/example',agentId:'codex',acpSessionId:'another'}
    hosts=[remote2]
    state.hostFilter=remote2
    remoteReply=reply(20)
    await expectTotal(25)
    hosts=[null,remote,remote2]
    state.hostFilter=null
    await expectTotal(190) // 50 + 15 + max(100,20) + max(25,20)
    await writeFile(usagePath,JSON.stringify(combined))
    hosts=[null,remote]
    remoteReply=null
    await expectTotal(175) // failed remote must not consume the local gateway copy
    if(v71) {
      // Exercise the actual selector and online check, including reconnection.
      const hostFile=version==='0.1.72'?'hosts-7RxLx4_w.js':'hosts-DjVBdTqi.js'
      const hostList=patched.bytes('out/renderer/assets/'+hostFile).toString()
      assert.ok(host.includes('import{F as p,P as m,_ as h,d as g,m as _,s as v}from"./'+hostFile+'"'))
      assert.ok(hostList.includes('M as _') && hostList.includes('V as d') && hostList.includes('G as m'))
      const picker=runInNewContext(part(hostList,'function G(e,t,n=[]','function $e(')+
        part(hostList,'function et(e,t)','function tt()')+';G')
      const peer={id:remote,connection:{state:'offline'}}
      const selectors=runInNewContext(part(host,'function V(){return _(g(','function yn(')+
        part(host,'function H(e){return e===null||g(','var Sn=new Me')+';({V,H})',
        {_:picker,g:x=>x,h:{getState:()=>[peer]},B:context.B})
      Object.assign(context,selectors)
      remoteReply=reply(120)
      await expectTotal(175)
      peer.connection.state='online'
      await expectTotal(195)
      state.hostFilter=remote
      await expectTotal(120)
      state.hostFilter='this-computer'
      await expectTotal(50)
      state.hostFilter=null
      Object.assign(context,{V:()=>hosts,H:()=>true})
    }
    console.log('Remote smart merge OK: shared, partial, independent, ambiguous, remote only and offline')
    // Drive the whole pipeline from independent provider responses to the
    // patched Kettu store. Each pair shares a model, session and response ID.
    const log=join(dir,'suppliers.jsonl')
    const lines=[]
    for(const [session,left,right] of [['local',4,6],['remote-session',40,60],['another',10,15]]) {
      for(const [provider,input] of [['first',left],['second',right]]) {
        const line=JSON.stringify({provider,in:input,t:new Date(start).toISOString(),status:200,model,
          client_ip:session==='local'?'127.0.0.1':'192.0.2.8',native_session:session,response_id:'test-'+session})
        lines.push(line,line)
      }
    }
    await writeFile(log,lines.join('\n')+'\n')
    const feed=reconcile((await logReader(log)()).rows,[],now)
    assert.equal(feed.repeats,6)
    context.transport=async h=>h===null?native:reply(h===remote?40:10)
    for(const mode of ['smart','novadesk']) {
      const buckets=chartBuckets(feed,mode)
      assert.equal(buckets.length,3)
      assert.ok(buckets.every(b=>b.requests===2))
      await writeFile(preferences,JSON.stringify({usage:true,chartMode:mode}))
      await writeFile(usagePath,JSON.stringify({...combined,mode,buckets,version:mode==='smart'?2:1}))
      for(const [filter,selected,total] of [
        ['this-computer',[null],mode==='smart'?60:10],
        [remote,[remote],100],[remote2,[remote2],25],
        [null,[null,remote,remote2],mode==='smart'?185:135]
      ]) {
        state.hostFilter=filter
        hosts=selected
        await expectTotal(total)
      }
    }
    console.log('Provider scopes OK: local 60, remote 100 and 25, all 185, gateway only 135')
    // Two concurrent requests from one paired address, neither session loaded.
    const ip='192.168.241.188'
    const config=join(dir,'hosts.json')
    await writeFile(config,JSON.stringify({hosts:[{id:remote,addresses:[{host:ip}],addedAt:start-1}]}))
    const otherModel='claude-haiku-5-5'
    await writeFile(log,[
      {model,in:17728,out:14,cache_read:3840},
      {model:otherModel,in:2,out:121,cache_write:18025,cache_write_1h:18025}
    ].map((v,i)=>JSON.stringify({...v,t:new Date(start+i*12).toISOString(),agent:'codex',
      client_ip:ip,via:'proxy',native_session:'background-'+i,status:200})).join('\n')+'\n')
    const pair=reconcile((await logReader(log)()).rows,[],now,0,{},await pairedAddresses(config))
    if(next) {
      let commit
      runInNewContext(part(main,'handle("novadesk:device-usage"','handle("novadesk:usage-chart"'),{
        handle:(_,arity,fn)=>{assert.equal(arity,1);commit=fn},
        require:id=>id==='node:os'?{homedir:()=>dir}:process.getBuiltinModule(id),
      })
      let payload
      context.window.kettu.novadeskRemoteUsage=async data=>{payload=data}
      context.getPreview=()=>payload
      context.commitPreview=commit
    }
    const original={...base,input:17728,output:14,cacheRead:3840}
    remoteReply={...native,days:[{...original,day:0}],models:[{...original,model}],sources:{codex:'log'}}
    context.transport=async h=>h===null?native:remoteReply
    const modelTotals=async()=>{
      await refresh()
      assert.equal(state.error,null)
      const totals={}
      for(const r of state.page.summary.models)
        totals[r.model]=(totals[r.model]??0)+r.input+r.output+r.cacheRead+r.cacheWrite
      return totals
    }
    for(const mode of ['smart','novadesk']) {
      await writeFile(preferences,JSON.stringify({usage:true,chartMode:mode}))
      await writeFile(usagePath,JSON.stringify({...combined,mode,androidUsage:true,androidAll:true,buckets:chartBuckets(pair,mode),version:mode==='smart'?2:1}))
      hosts=[remote]
      state.hostFilter=remote
      assert.deepEqual(await modelTotals(),{[model]:21582,[otherModel]:18148})
      if(next) {
        const value=context.getPreview()
        const rows=value.devices[0].rows
        assert.equal(value.devices[0].overlaps.length,mode==='smart'?1:0)
        assert.equal(rows.reduce((n,r)=>n+r[3],0),39730)
        assert.equal(rows.reduce((n,r)=>n+r[1],0),21582)
        assert.equal(JSON.stringify(value).includes(remote),false)
        await context.commitPreview({}, {...value,from:start,to:new Date(start).setHours(24)})
        const saved=JSON.parse(await readFile(join(folder,'remote-usage.json'),'utf8'))
        assert.equal(JSON.stringify(saved.devices),JSON.stringify(value.devices))
      }
      if(mode==='smart') {
        for(const r of [remoteReply.models[0],remoteReply.days[0]]) r.input+=100
        assert.deepEqual(await modelTotals(),{[model]:21682,[otherModel]:18148})
        for(const r of [remoteReply.models[0],remoteReply.days[0]]) r.input-=100
      }
      hosts=[null,remote]
      state.hostFilter=null
      assert.deepEqual(await modelTotals(),{[model]:21582,[otherModel]:18148,...(mode==='smart'?{native:50}:{})})
      hosts=[null]
      state.hostFilter='this-computer'
      assert.deepEqual(await modelTotals(),mode==='smart'?{native:50}:{})
    }
    console.log('Paired IP fallback OK: two distinct background sessions, 39730 gateway tokens, native surplus retained')
    if(next) {
      // Leave the UI closed and filtered to the local machine. The scheduled
      // remote check must still populate all four periods without changing it.
      let stamp='1',reads=0,draws=0
      Object.assign(context,{p:{getState:()=>[null,remote]},h:x=>x,m:x=>x,U:false,G:null,
        Event,Y:()=>draws++,transport:async(h,op,query)=>{
          assert.equal(h,remote)
          assert.equal(op,'usage.summary')
          reads++
          return {...remoteReply,days:[{...original,day:query.dayStarts.length-2}]}
        }})
      if(v71) Object.assign(context,{h:context.p,g:x=>x,_:x=>x})
      context.window.dispatchEvent=()=>{}
      context.window.kettu.novadeskRevision=async()=>[stamp,'1']
      const tick=runInNewContext('novadeskTick',context)
      await tick()
      for(let i=0;i<100 && !context.getPreview()?.ranges;i++) await new Promise(resolve=>setTimeout(resolve,10))
      const batch=context.getPreview()
      assert.equal(reads,4)
      assert.equal(draws,0)
      assert.equal(state.hostFilter,'this-computer')
      assert.equal(batch.ranges.length,4)
      await context.commitPreview({},batch)
      const ranges=JSON.parse(await readFile(join(folder,'remote-usage.json'),'utf8')).ranges
      assert.deepEqual(ranges.map(r=>Math.round((r.to-r.from)/86400000)),[1,7,30,90])
      for(const range of ranges) assert.equal(range.devices[0].rows.reduce((n,r)=>n+r[3],0),39730)
      context.U=true
      await tick()
      assert.equal(draws,1)
      stamp='2'
      await tick()
      assert.equal(reads,4)
      assert.equal(draws,1)
      await writeFile(usagePath,JSON.stringify({...usage,writtenAt:now+1,mode:'novadesk',version:1}))
      stamp='3'
      await tick()
      assert.equal(draws,2)
      context.transport=async h=>h===null?native:remoteReply
      console.log('Desktop cycle OK: local redraw, automatic remote 1/7/30/90 days, no feedback loop')
    }
    hosts=[null]
    await writeFile(usagePath,JSON.stringify({...usage,writtenAt:now-120000}))
    await refresh()
    assert.equal(state.page.summary,native)
    console.log('Usage preview OK: native, smart, gateway, prices, time bins, remote and expiry')
    if(v71) {
      assert.ok(shared.includes('export { yc as novadeskNativeRings }'))
      const scope=runInNewContext((version==='0.1.72'?part(labels,'var IS=','function HS(')+part(labels,'var US=','function KS('):part(labels,'var jS=','function LS('))+
        (version==='0.1.72'?part(labels,'function ZS(','function QS('):part(labels,'function KS(','function qS('))+(version==='0.1.72'?';({fe:$,re:ZS})':';({fe:$,re:KS})'))
      plans=runInNewContext(part(shared,'function ac(','var oc=')+
        part(shared,'var hc=6e4','var $=')+part(shared,'function wc(','function Tc(')+
        part(shared,'var Ac=7*Q','export{')+';({novadeskNativeRings:yc,n:wc,r:Mc})',scope)
    } else if(recent) {
      assert.ok(shared.includes('export { gc as novadeskNativeRings }'))
      const scope=runInNewContext(part(labels,'var CS=','function kS(')+
        part(labels,'function RS(','function zS(')+';({me:$,_:RS})')
      plans=runInNewContext(part(shared,'function nc(','var rc=')+
        part(shared,'var fc=6e4','var $=')+part(shared,'function xc(','function Sc(')+
        part(shared,'var Dc=7*Q','export{')+';({novadeskNativeRings:gc,n:xc,r:kc})',scope)
    } else if(newer) {
      assert.ok(shared.includes('export { dc as novadeskNativeRings }'))
      const scope=runInNewContext(part(labels,'var fS=','function vS(')+
        part(labels,'function DS(','function OS(')+';({de:$,ee:DS})')
      plans=runInNewContext(part(shared,'function Zs(','var Qs=')+
        part(shared,'var sc=6e4','var $=')+part(shared,'function gc(','function _c(')+
        part(shared,'var Sc=7*Q','export{')+';({novadeskNativeRings:dc,n:gc,r:wc})',scope)
    } else {
      assert.ok(shared.includes('export { ac as novadeskNativeRings }'))
      const scope=runInNewContext(part(labels,next?'var oS=':'var nS=',next?'function fS(':'function cS(')+
        part(labels,'function _S(','function vS(')+(next?part(labels,'function xS(','function SS(')+';({pe:$,_:xS})':';({pe:$,te:_S})'))
      plans=runInNewContext(part(shared,'function Gs(','var Ks=')+
        part(shared,'var tc=6e4','var $=')+part(shared,'function uc(','function dc(')+
        part(shared,'var gc=7*Q','export{')+';({novadeskNativeRings:ac,n:uc,r:vc})',scope)
    }
  } else {
    for(const path of [paths.plans,'out/renderer/assets/agent-color-Ci77uNpJ.js','out/renderer/assets/rolldown-runtime-BCiCTKAo.js'])
      await writeFile(join(dir,basename(path)),patched.bytes(path))
    plans=await import(pathToFileURL(join(dir,basename(paths.plans))))
  }
  const src=patched.bytes(paths.usage).toString()
  const component=modern?'cr':'sr'
  const section=src.slice(src.indexOf('function '+component+'({used:e})'),src.indexOf(modern?'function lr(){':'function cr(){'))
  const helpers=src.slice(src.indexOf('function novadeskAccountKey('),src.indexOf('const __vite__mapDeps'))
  const existing={key:'original',rings:[],readAt:now}
  const render=(items,hostId,native=[existing])=>{
    const jsx=(tag,props)=>({tag,props})
    const context={E:()=>({t:k=>k}),re:()=>now,_t:()=>[{hostId,agents:[]}],i:()=>new Map(),
      pt:()=>null,bt:()=>new Map(),U:()=>({cards:[...native],unreported:[],limitsOff:[]}),
      Q:{useRef:()=>({}),useState:v=>[Array.isArray(v)?items:typeof v==='function'?v():v===false?true:v,()=>{}],useEffect:()=>{}},
      novadeskNativeRings:plans.novadeskNativeRings,$t:()=>'left',m:()=>'zh-CN',q:plans.r,xe:plans.n,
      Je:()=>'',sn:'switch',ur:'plan',lr:'resets',Z:'icon',t:'down',$:{jsx,jsxs:jsx}}
    if(recent) Object.assign(context,{
      J:context.E,N:context.re,ft:context._t,et:context.i,ct:context.pt,ht:context.bt,ae:context.U,
      K:context.m,ve:plans.r,G:plans.n,Xe:context.Je,[v71?'an':'on']:'switch',dr:'plan',ur:'resets',S:'down',
    })
    if(version==='0.1.72') Object.assign(context,{q:context.E,ne:context.re,pt:context._t,tt:context.i,
      lt:context.pt,ce:context.U,gt:()=>new Map(),Ee:context.m,Se:plans.r,ge:plans.n,ve:()=>null,Ze:context.Je,_:'icon',T:'down'})
    else if(newer) Object.assign(context,{
      q:context.E,N:context.re,pt:context._t,tt:context.i,lt:context.pt,gt:context.bt,oe:context.U,
      W:context.m,ye:plans.r,pe:plans.n,Ze:context.Je,on:'switch',dr:'plan',ur:'resets',g:'down',
    })
    else if (modern) Object.assign(context,{
      K:context.E,U:context.re,mt:context._t,nt:context.i,ut:context.pt,_t:context.bt,R:context.U,
      Z:context.Q,Q:context.$,en:context.$t,E:context.m,Se:plans.r,_e:plans.n,
      Qe:context.Je,dr:'plan',ur:'resets',X:'icon',g:'down',
    })
    return runInNewContext(helpers+'\n'+section+'\n'+component+'({used:{}})',context).props.children[1].props.children
  }
  const [cards,resets]=render(rows,null)
  assert.equal(cards.length,1+rows.length)
  assert.equal(cards[0].props.card.key,'original')
  assert.equal(render([],null)[0].length,1)
  assert.equal(render(rows,'remote')[0].length,1)
  const rings=cards.flatMap(row=>row.props.card.rings)
  if(rings.some(r=>r.limit.resetsAt>now && r.limit.resetsAt<=now+7*86400000)) assert.ok(resets.props.resets.length)
  console.log('Usage component OK:',cards.length-1,'NovaDesk cards,',rings.length,'rings,',resets?.props?.resets.length||0,'upcoming resets')
  const providers=['codex','agy-cli','agy-cli','claude']
  const sampleRows=snapshot(providers.map((provider,i)=>({
    provider,user:'account'+i+'@example.org',plan:i===0?'prolite':'pro',
    windows:[{name:'7 days',used:4+i,resetsAt:new Date(now+86400000).toISOString()}],
  })),{mode:'auto'},now).cards
  const originals=sampleRows.slice(0,3).map((row,i)=>({
    key:'native-'+i, harnessId:i===0?'codex':'antigravity',email:i?'account'+i+'@example.org':null,
    name:i?'Account':'Codex',tier:i?'AI Pro':'Pro 100',state:'ready',readAt:now,
    rings:plans.novadeskNativeRings(row.limits,now),
  }))
  const [unique,timeline]=render(sampleRows,null,originals)
  assert.equal(unique.length,4)
  originals.forEach((card,i)=>assert.equal(unique[i].props.card,card))
  assert.equal(unique[3].props.card.harnessId,'claude-code')
  assert.equal(timeline.props.resets.length,4)
  assert.equal(timeline.props.resets.filter(item=>item.card.key.startsWith('novadesk:')).length,1)
  console.log('Deduplication OK: 7 -> 4 cards, 4 upcoming resets, original readings retained')
  // Run the built remote host's projection code with a mock Android session.
  // This tests the bundled code, including its on-disk opt-in and expiry.
  const remote=patched.bytes(paths.remote).toString()
  new Script(remote)
  const mobile=remote.slice(remote.indexOf('async function readNovaDeskSnapshot('),remote.indexOf(sessionMarker))
  if(next) {
    assert.ok(remote.includes('method==="usage.summary" ? {novadeskQuery:reqParams}'))
    const phoneContext={require:id=>id==='node:os'?{homedir:()=>dir}:process.getBuiltinModule(id),TextEncoder,setTimeout,clearTimeout}
    const project=runInNewContext(mobile+'\nnovadeskAndroidReply',phoneContext)
    const start=new Date(now).setHours(0,0,0,0),end=new Date(start).setHours(24)
    const query={scope:'computer',from:start,to:end,dayStarts:[start,end],clock:{from:start,to:end,zones:[{from:start,offset:0}]}}
    const row={state:'extra',local:true,client:'codex',model:'gpt-6.3-astra',q:Math.floor(now/900000),requests:1,
      input:55,output:2,cacheRead:100,cacheWrite:0,cacheWrite1h:0}
    const native={first:start,agents:['codex'],sources:{codex:'kettu'},days:[],models:[],projects:[],clock:[]}
    const message={type:'response',id:42,result:native}
    const android={device:{kind:'android'}}
    const chart={writtenAt:now,androidUsage:true,version:2,db:true,mode:'smart',
      buckets:[row,{...row,local:false,input:999},{...row,local:false,peer:'a'.repeat(32),clientAgent:'codex'}]}
    const share=async prefs=>writeFile(join(folder,'preferences.json'),JSON.stringify({usage:true,chartMode:'smart',...prefs}))
    const store=async snapshot=>writeFile(join(folder,'chart-data.json'),JSON.stringify(snapshot))
    if(newer) {
      const {source,forwarded}=phoneProjection
      const consent={androidUsage:true,androidAll:true,chartMode:'smart'}
      const q={...query,from:source.buckets[0].q*900000,dayStarts:[source.buckets[0].q*900000,end]}
      await store({...source,androidProjects:false})
      await share(consent)
      const before=await project(android,message,q)
      assert.equal(before.result.projects[0].project,null)
      assert.equal(before.result.projects[0].input,100)
      await store(source)
      const receive=runInNewContext('message=>novadeskNames.receive(message)',phoneContext)
      receive(forwarded)
      const after=await project(android,message,q)
      for(const field of ['days','clock','agents','models']) assert.deepEqual(after.result[field],before.result[field])
      assert.deepEqual(Object.fromEntries(after.result.projects.map(p=>[p.project,p.input])),
        {'local-demo':30,example:45,null:25})
      assert.doesNotMatch(JSON.stringify(after),/private|candidate|session:|kettu-host:|projectKey/)
      await store({...source,androidProjects:false})
      assert.deepEqual((await project(android,message,q)).result.projects,before.result.projects)
      await store(source)
      receive({...forwarded,writtenAt:now+1})
      assert.deepEqual((await project(android,message,q)).result.projects,before.result.projects)
      console.log('Android project names OK: explicit consent, local + remote residual, unknown, stale snapshot, unchanged totals')
    }
    await store(chart)
    await share({android:true})
    assert.equal(await project(android,message,query),message)
    await share({androidUsage:true})
    assert.equal(await project({device:{kind:'ios'}},message,query),message)
    assert.equal(await project(android,message,{...query,scope:'kettu'}),message)
    const combined=await project(android,message,query)
    assert.equal(combined.id,42)
    for(const field of ['days','clock','models','projects']) {
      assert.equal(combined.result[field].length,1)
      assert.equal(combined.result[field][0].input,55)
      assert.equal(combined.result[field][0].cacheRead,100)
      assert.ok(combined.result[field][0].cost>0)
    }
    assert.equal(native.models.length,0)
    const long={...query,from:start-89*86400000,dayStarts:Array.from({length:91},(_,i)=>start+(i-89)*86400000)}
    const old={...row,local:false,q:row.q-80*96,input:12345}
    const all={...chart,androidAll:true,androidRest:[[2,0,0,0,0]],buckets:[...chart.buckets,old]}
    const input=async q=>(await project(android,message,q)).result.models[0].input
    await store(all)
    assert.equal(await input(long),55)
    await share({androidUsage:true,androidAll:true})
    assert.equal(await input(long),55+999+12345)
    assert.equal(await input(query),55+999)
    await store({...all,androidRest:[[2,10,0,0,0]]})
    assert.equal(await input(long),55+999+12345+10)
    await store(chart)
    assert.equal(await input(long),55)
    await share({androidUsage:true})
    const hash=x=>createHash('sha256').update(x).digest('hex').slice(0,32)
    const covered={...row,state:'covered',agent:hash('codex'),project:'',turns:0,reasoning:0,cost:null}
    await store({...chart,buckets:[{...row,state:'matched'},covered]})
    const overlap={...native}
    for(const field of ['days','clock','models','projects'])
      overlap[field]=combined.result[field].map(r=>({...r,agentId:'codex'}))
    const merged=await project(android,{...message,result:overlap},query)
    assert.equal(merged.result.models.length,1)
    assert.equal(merged.result.models[0].agentId,'codex')
    const knownProject={...overlap,projects:[{...overlap.projects[0],project:'work',scratch:true}]}
    await store({...chart,buckets:[{...row,state:'matched',projectKey:hash('work')},{...covered,project:hash('work')}]})
    const inherited=await project(android,{...message,result:knownProject},query)
    assert.notEqual(inherited.result,knownProject)
    assert.equal(inherited.result.projects[0].project,'work')
    assert.equal(inherited.result.projects[0].scratch,true)
    await store({...chart,buckets:[{...row,projectKey:hash('desktop-only')}]})
    const privateResult=await project(android,message,query)
    assert.equal(privateResult.result.projects[0].project,null)
    assert.doesNotMatch(JSON.stringify(privateResult),/desktop-only|projectKey/)
    await store({...chart,buckets:[row,{...row,client:'claude-code'},{...row,client:'unknown-private'}]})
    const split=(await project(android,{...message,result:overlap},query)).result
    assert.equal(split.sources.codex,'kettu')
    assert.equal(split.sources['claude-code'],'log')
    assert.doesNotMatch(JSON.stringify(split),/NovaDesk|unknown-private/)
    for(const key of ['days','models','clock','projects']) {
      assert.equal(split[key].length,3)
      assert.equal(split[key].find(r=>r.agentId==='codex').input,110)
      assert.equal(split[key].find(r=>r.agentId==='claude-code').input,55)
      assert.equal(split[key].find(r=>r.agentId==='未识别客户端').input,55)
      assert.equal(overlap[key][0].input,55)
    }
    console.log('Agent attribution OK: native + gateway, desktop and Android, safe fallback')
    for(const change of [{androidUsage:false},{writtenAt:now-120000}]) {
      await store({...chart,...change})
      assert.equal(await project(android,message,query),message)
    }
    await share({androidUsage:true,chartMode:'novadesk'})
    await store({...chart,mode:'novadesk',version:1})
    assert.equal((await project(android,message,query)).result.models[0].input,55)
    console.log('Android usage OK: separate consent, native fallback, local and full 90-day totals, remote deductions, expiry')
  }
  assert.ok(remote.includes('this.novadeskFeed = androidQuotaFeed(this);'))
  assert.ok(remote.includes('this.novadeskFeed?.stop();'))
  assert.ok(remote.includes('this.toDevice(this.novadeskFeed?.project(data) ?? data)'))
  const attach=runInNewContext(mobile+'\nandroidQuotaFeed',{
    require:id=>id==='node:os'?{homedir:()=>dir}:process.getBuiltinModule(id),
    setTimeout:fn=>{tick=fn},clearTimeout:()=>{},
  })
  let tick
  const messages=[]
  const session={device:{kind:'android'},state:'open',
    pendingRequests:new Map([[1,{method:'agents.list'}]]),toDevice:data=>messages.push(data)}
  const list={type:'response',id:1,result:originals.map((card,i)=>({
    id:'native-'+i, harnessId:card.harnessId, name:card.name,
    account:{email:card.email,label:card.tier},limits:sampleRows[i].limits,
  }))}
  const feed=attach(session)
  const prefs=join(folder,'preferences.json')
  const saveRows=writtenAt=>writeFile(file,JSON.stringify({version:1,android:true,writtenAt,cards:sampleRows}))
  await saveRows(now)
  await writeFile(prefs,JSON.stringify({android:false}))
  assert.equal(feed.project(list),list)
  for(let i=0;!tick && i<100;i++) await new Promise(resolve=>setTimeout(resolve,10))
  assert.equal(messages.length,0)
  await writeFile(prefs,JSON.stringify({android:true}))
  await tick()
  assert.equal(messages.length,1)
  assert.equal(messages[0].event.type,'agent.status')
  const added=messages[0].event.status.providers
  assert.equal(added.length,1)
  assert.match(added[0].name,/Claude/)
  assert.equal(added[0].usage.state,'ready')
  assert.equal(added[0].usage.limits[0].usedPercent,7)
  await saveRows(now-120000)
  await tick()
  assert.equal(messages.length,2)
  assert.equal(messages[1].event.status.providers,undefined)
  feed.stop()
  console.log('Android projection OK: preference gate, 3 native + 1 NovaDesk, expiry')
} finally {await rm(dir,{recursive:true,force:true})}
