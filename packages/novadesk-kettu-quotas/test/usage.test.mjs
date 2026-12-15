import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,writeFile,appendFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {logReader,reconcile,usageReader,pairedAddresses} from '../lib/usage.mjs'
import {usageOverview,chartBuckets,remoteTotals,androidAdjustments} from '../lib/dashboard.mjs'
import {preferences} from '../lib/cards.mjs'
import {novadeskSummary} from '../adapter/usage.mjs'
import {novadeskAgentKeys} from '../adapter/agents.mjs'
import {novadeskProjectKeys} from '../adapter/projects.mjs'
import {novadeskSafeLabel,novadeskLabelCache} from '../adapter/phone-projects.mjs'
import {routeHints} from '../lib/routes.mjs'

const start=Date.UTC(2026,11,13)
const now=start+7200000
const q=start/900000

test('phone project labels exclude paths, host identifiers and misleading names',()=>{
  for(const name of ['XrayLSOVODDG','项目 A','lib.js']) assert.equal(novadeskSafeLabel(name),true)
  for(const name of ['','..','.',null,' C','D:\\root','/tmp/private','kettu-host:abc:thing',
    'a\nb','a\u202eb','x'.repeat(181)]) assert.equal(novadeskSafeLabel(name),false)
})

test('phone labels follow usage consent and the exact snapshot, and native projects win',async()=>{
  const cache=novadeskLabelCache(), key='session:'+'1'.repeat(32)
  const snapshot={androidUsage:true,androidProjects:true,writtenAt:now,projectKeys:new Map()}
  const push=()=>cache.receive({writtenAt:now,rows:[[key,'remote'],['2'.repeat(32),'local']]})
  const waiting=cache.apply(snapshot)
  push()
  await waiting
  assert.equal(snapshot.projectKeys.get(key).project,'remote')
  assert.equal(snapshot.projectKeys.get('2'.repeat(32)).project,'local')
  for(const patch of [{androidUsage:false},{androidProjects:false},{previewOnly:true},{writtenAt:now-1}]) {
    const projectKeys=new Map()
    await cache.apply({...snapshot,projectKeys,...patch})
    assert.equal(projectKeys.size,0)
  }
  snapshot.projectKeys.set(key,{project:'native',scratch:true})
  await cache.apply(snapshot)
  assert.deepEqual(snapshot.projectKeys.get(key),{project:'native',scratch:true})
})
const raw={t:new Date(start).toISOString(),status:200,model:'demo',agent:'t3code',native_session:'private-id',
  response_id:'private-response',in:3,out:5,reasoning:2,cache_read:7,cache_write:4,cache_write_1h:1}
const line=row=>JSON.stringify({...raw,...row})+'\n'

test('paired devices keep local, remote, removed and unassigned traffic separate across suppliers',async t=>{
  const first='192.168.242.121', second='192.168.242.122'
  const host=(n,ip)=>({id:String(n).repeat(32),name:'Remote '+n,addedAt:start-1,addresses:[{host:ip}]})
  const hosts=await file(t,JSON.stringify({hosts:[host(1,first),host(2,second),{...host(3,second),removed:true}]}))
  const log=await file(t,[first,first,'127.0.0.1','203.0.113.2'].map((client_ip,i)=>
    line({client_ip,provider:'private-provider-'+i})).join(''))
  const read=usageReader(log,join(tmpdir(),'unavailable-test.db'),undefined,hosts)
  const raw=await read(now)
  const remote={writtenAt:now,from:new Date(now).setHours(0,0,0,0),to:new Date(now).setHours(24,0,0,0),
    devices:[{peer:raw.devices[0].peer,rows:[['demo',30,38,38]]}]}
  const stats=usageOverview(await read(now+30000,remote))
  assert.equal(stats.periods[1].overall.novadesk.tokens,76)
  assert.deepEqual(stats.devices.map(d=>d.periods[1].overall.novadesk.tokens),[19,38,0])
  const d=stats.devices[1]
  assert.equal(d.periods[1].models.length,1)
  assert.equal(d.periods[1].overall.novadesk.requests,2)
  assert.equal(d.periods[1].comparison.total.smart,38)
  assert.equal(d.periods[1].comparison.total.native,30)
  assert.equal(d.periods[7].comparison,undefined)
  assert.equal(stats.devices[2].periods[1].comparison,undefined)
  const ranges=[1,7,30,90].map(days=>({...remote,from:new Date(remote.to).setDate(new Date(remote.to).getDate()-days)}))
  const dated=usageOverview(await read(now+1000,{writtenAt:now,ranges}))
  for(const n of [1,7,30,90]) assert.equal(dated.devices[1].periods[n].comparison.total.native,30)
  const late=usageOverview(await read(now+110000,remote))
  assert.equal(late.devices[1].key,d.key)
  assert.equal(late.devices[1].periods[1].comparison,undefined)
  assert.doesNotMatch(JSON.stringify(stats),/192\.168|private-provider|private-id|11111111111111111111111111111111/)
  assert.doesNotMatch(JSON.stringify(chartBuckets(raw,'novadesk')),/Remote 1|192\.168/)
})
test('all computers add remote native surplus once and agree with Android combined hosts',()=>{
  const count=(model,input)=>({model,q,input,output:0,cacheRead:0,cacheWrite:0,cacheWrite1h:0,requests:1})
  const remote={key:'ubuntu',peer:'remote',comparisons:[1,7,30,90].map(period=>({period,at:now,
    rows:[['astra',579932,253286,579932],['haiku',0,36447,36447]]}))}
  const data={db:true,writtenAt:now,devices:[remote],records:[
    {...count('astra',213932460),state:'native',replaced:true},
    {...count('neon',68237),state:'native'}],buckets:[
    {...count('astra',233084810),state:'linked',local:true},
    {...count('astra',253286),state:'extra',local:false,peer:'remote'},
    {...count('haiku',36447),state:'extra',local:false,peer:'remote'}]}
  const all=usageOverview(data)
  for(const period of Object.values(all.periods)) {
    const {overall:g,models,remoteInfo}=period
    assert.equal(g.novadesk.tokens,233374543)
    assert.equal(g.native.tokens,214580629)
    assert.equal(remoteInfo.extra,326646)
    assert.equal(g.smart.tokens,233769426)
    assert.equal(g.smart.tokens,233121257+68237+579932)
    assert.equal(models.find(m=>m.model==='astra').smart.tokens,233084810+579932)
    assert.equal(models.find(m=>m.model==='haiku').smart.tokens,36447)
    for(const mode of ['native','smart','novadesk'])
      assert.equal(models.reduce((n,m)=>n+m[mode].tokens,0),g[mode].tokens)
  }
  assert.equal(all.devices[0].periods[1].overall.native.tokens,214000697)
  assert.equal(all.devices[1].periods[1].comparison.total.smart,616379)
  data.devices.push({key:'second',peer:'two',comparison:{period:1,at:now,rows:[['other',19,0,19],['astra',3,0,3]]}})
  const multi=usageOverview(data)
  assert.equal(multi.periods[1].overall.smart.tokens,233769448)
  assert.equal(multi.periods[1].models.find(m=>m.model==='other').smart.tokens,19)
  assert.equal(multi.periods[7].overall.smart.tokens,233769426)
  assert.equal(multi.periods[7].remoteInfo.received,1)
  data.devices.push({...remote,key:'duplicate',peer:'unrelated'})
  assert.equal(usageOverview(data).periods[1].overall.smart.tokens,233769448)
})

test('remote views retain a native-only model, a gateway-only model and partial overlap',()=>{
  const r=remoteTotals([['shared',70,40,80],['SHARED',0,10,10],['native',30,0,30],['gateway',0,15,15]])
  assert.deepEqual(r.total,{native:100,novadesk:65,smart:135,overlap:30,added:35})
  assert.equal(r.models.length,3)
  assert.deepEqual(r.models[0],{model:'shared',native:70,novadesk:50,smart:90,overlap:30,added:20})
  assert.equal(remoteTotals([['bad',1,3,2]]),null)
  assert.equal(remoteTotals([['bad',1,3,5]]),null)
  assert.equal(remoteTotals([]).total.native,0)
})
test('Android usage needs explicit consent independent of quotas and covers the whole gateway',()=>{
  assert.equal(preferences({android:true,usage:true}).androidUsage,false)
  assert.equal(preferences({androidAll:true}).androidUsage,false)
  assert.equal(preferences({androidUsage:'true',usage:true}).androidUsage,false)
  assert.equal(preferences({androidUsage:true,usage:true}).androidUsage,true)
  assert.equal(preferences({androidUsage:true,usage:true,chartMode:'native'}).androidUsage,false)
  assert.equal(preferences({androidUsage:true,usage:false}).usage,true)
  const full={androidUsage:true,androidAll:true,usage:true}
  assert.equal(preferences(full).androidAll,true)
  assert.equal(preferences().androidAll,false)
  assert.equal(preferences({...full,androidAll:false}).androidAll,true)
  for(const patch of [{androidUsage:false},{chartMode:'native'}])
    assert.equal(preferences({...full,...patch}).androidAll,false)
})
async function file(t,body) {
  const dir=await mkdtemp(join(tmpdir(),'novadesk-usage-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const path=join(dir,'test.jsonl')
  await writeFile(path,body)
  return path
}
test('desktop usage is enabled by default, incremental and survives partial lines, invalid rows and truncation',async t=>{
  assert.equal(preferences().usage,true)
  assert.equal(preferences({usage:false}).usage,true)
  const path=await file(t,line({})+'bad\n'+line({status:499})+line({response_id:'b'}).trim())
  const read=logReader(path)
  assert.equal((await read()).rows.length,1)
  await appendFile(path,'\n')
  assert.equal((await read()).rows.length,2)
  assert.equal((await read()).skipped,1)
  await writeFile(path,line({in:8}))
  const result=await read()
  assert.deepEqual(result.rows.map(x=>x.input),[8])
  assert.ok(!JSON.stringify(result).includes('private-'))
  const offline=await usageReader(path,path+'.db')(now)
  assert.equal(offline.db,false)
  assert.equal(offline.buckets[0].state,'pending')
})

test('many calls per turn, retries, overlap, uncertain events and independent sessions',async t=>{
  const path=await file(t,line({})+line({})+line({response_id:'b'})+
    line({response_id:'c',t:new Date(start+4000).toISOString()})+
    line({response_id:'d',kind:'guardian'})+
    line({response_id:'e',native_session:'other',t:new Date(start+3600000).toISOString()})+
    line({response_id:'f',native_session:null})+line({response_id:'g',native_session:'other'})+
    line({response_id:'h',native_session:'external',t:new Date(now-100).toISOString()})+
    line({response_id:'i',agent:'codex',native_session:'new',t:new Date(start+3600000).toISOString()}))
  const {rows}=await logReader(path)()
  const native={session_id:'private-id',at:start+3000,model:'demo',input:6,output:10,cache_read:14,cache_write:8,cache_write_1h:2}
  const result=reconcile(rows,[native,{...native,at:start+5000}],now)
  assert.equal(result.repeats,1)
  const count=kind=>result.buckets.filter(b=>b.state===kind).reduce((a,b)=>a+b.requests,0)
  assert.deepEqual(['matched','linked','pending','extra'].map(count),[2,1,0,6])
  assert.ok(!JSON.stringify(result).includes('private'))
})

const turn=(session_id,model,input,at=start+5000)=>({
  session_id,at,model,input,output:0,cache_read:0,cache_write:0,cache_write_1h:0
})
const tokens=b=>b.input+b.output+b.cacheRead+b.cacheWrite
test('same model and quarter retain separate projects without exposing paths in snapshots',async t=>{
  const sessions=['first-session','second-session']
  const projects=['D:/private/a','D:/private/b']
  const native={sources:{},projects:projects.map((project,i)=>({project,scratch:!!i}))}
  const records=sessions.map((s,i)=>({...turn(s,'demo',3),agent_id:'codex',project:projects[i],
    output:5,cache_read:7,cache_write:4,cache_write_1h:1}))
  const log=await file(t,sessions.map((s,i)=>line({agent:'codex',provider:'p'+i,native_session:s})).join('')+
    line({native_session:'other',session:sessions[0],agent:'codex',model:'aux',kind:'guardian'})+
    line({native_session:null,agent:'codex',response_id:'independent',model:'aux'}))
  const {rows}=await logReader(log)()
  const snap=reconcile(rows,records,now)
  assert.equal(snap.buckets.filter(b=>b.state==='matched').length,2)
  assert.doesNotMatch(JSON.stringify(snap),/private|first-session|second-session/)
  const projectKeys=await novadeskProjectKeys(native)
  const query={from:start,to:now,dayStarts:[start,now]}
  const prices={demo:{input:1,output:2,cacheRead:3,cacheWrite:4}}
  for(const mode of ['smart','novadesk']) {
    const data={...snap,projectKeys,buckets:chartBuckets(snap,mode)}
    const {summary}=novadeskSummary(data,query,mode,native,prices)
    assert.equal(summary.models.length,2)
    assert.equal(summary.models.find(b=>b.model==='demo').requests,2)
    const byProject=new Map(summary.projects.map(r=>[r.project,r]))
    assert.equal(byProject.size,3)
    assert.equal(tokens(byProject.get(projects[0])),38)
    assert.equal(tokens(byProject.get(projects[1])),19)
    assert.equal(byProject.get(projects[1]).scratch,true)
    assert.equal(tokens(byProject.get(null)),19)
    for(const field of ['cost','input','output','cacheRead','cacheWrite','requests','unpricedTokens']) {
      const sum=rows=>rows.reduce((n,r)=>n+r[field],0)
      assert.equal(sum(summary.projects),sum(summary.models))
    }
  }
  const conflict=reconcile(rows,[...records,{...records[0],model:'unrelated',project:projects[1]}],now)
  assert.equal(conflict.buckets.filter(b=>b.state==='matched'&&b.projectKey).length,2)
  assert.ok(conflict.buckets.filter(b=>b.model==='aux').every(b=>!b.projectKey))
})

test('same model and time bucket preserve client identity, not provider labels or arbitrary names',async t=>{
  const agents=['codex','claude','claude-code','t3code','claude-desktop','novadesk','private-client@example.com']
  const path=await file(t,agents.map((agent,i)=>line({agent,provider:'p'+i,response_id:'r'+i,
    native_session:null,model:'same'})).join(''))
  const snap=reconcile((await logReader(path)()).rows,[],now)
  const query={from:start,to:now,dayStarts:[start,now],clock:{from:start,to:now,zones:[{from:start,offset:0}]}}
  assert.doesNotMatch(JSON.stringify(snap),/private-client|example\.com/)
  assert.equal(usageOverview(snap).periods[1].models.length,1)
  for(const mode of ['smart','novadesk']) {
    const {summary}=novadeskSummary(snap,query,mode,{sources:{}},{})
    assert.deepEqual(summary.agents,['codex','claude-code','T3 Code','Claude Desktop','未识别客户端'])
    for(const key of ['days','models','projects','clock']) {
      assert.equal(summary[key].length,5)
      assert.equal(summary[key].reduce((n,b)=>n+tokens(b),0),agents.length*19)
      assert.equal(summary[key].find(b=>b.agentId==='claude-code').requests,2)
    }
  }
})

test('a matched native profile is resolved only from the queried host and never stored in plaintext',async t=>{
  const profile='antigravity~private-profile'
  const path=await file(t,line({agent:'novadesk',model:'shared',in:100,out:0,cache_read:0,cache_write:0,cache_write_1h:0}))
  const snap=reconcile((await logReader(path)()).rows,[{...turn('private-id','shared',100),agent_id:profile}],now)
  assert.doesNotMatch(JSON.stringify(snap),/private-profile/)
  assert.equal(snap.buckets[0].client,'antigravity')
  const query={from:start,to:now,dayStarts:[start,now]}
  for(const agents of [[profile],['antigravity~other']]) {
    const native={agents,sources:{}}
    const agentKeys=await novadeskAgentKeys(native)
    const {summary}=novadeskSummary({...snap,agentKeys},query,'smart',native,{})
    assert.equal(summary.models[0].agentId,agents.includes(profile)?profile:'antigravity')
  }
})

test('private client addresses require a unique paired host at the time of the call',async t=>{
  const ip='192.168.241.188', host={id:'a'.repeat(32),addresses:[{host:ip}],addedAt:start-1}
  const log=await file(t,line({native_session:'other',client_ip:'::ffff:'+ip,via:'proxy'}))
  const config=await file(t,'')
  const {rows}=await logReader(log)()
  const mapped=async hosts=>{
    await writeFile(config,JSON.stringify({hosts}))
    return reconcile(rows,[],now,0,{},await pairedAddresses(config)).buckets[0]
  }
  const paired=await mapped([host])
  assert.match(paired.peer,/^[a-f0-9]{32}$/)
  assert.equal(paired.clientAgent,'t3code')
  assert.doesNotMatch(JSON.stringify(paired),/192\.168|aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa|proxy|other/)
  assert.equal((await mapped([host,{...host,id:'b'.repeat(32)}])).peer,undefined)
  assert.equal((await mapped([{...host,removed:true}])).peer,undefined)
  assert.equal((await mapped([{...host,addedAt:now}])).peer,undefined)
  assert.equal((await mapped([{...host,addresses:[{host:'127.0.0.1'}]}])).peer,undefined)
  assert.equal((await mapped([host])).peer,paired.peer)
  const matched=reconcile(rows,[turn('other','demo',3)],now,0,{},await pairedAddresses(config))
  assert.ok(matched.buckets.every(b=>b.local && !b.peer))
})
test('same model and response ID on separate providers both count in one model row',async t=>{
  const path=await file(t,line({provider:'Alpha'})+line({provider:'Alpha'})+line({provider:'Beta'}))
  const {rows}=await logReader(path)()
  const snap=reconcile(rows,[{...turn('private-id','demo',3),output:5,cache_read:7,cache_write:4,cache_write_1h:1}],now)
  const day=usageOverview(snap).periods[1]
  assert.equal(snap.repeats,1)
  assert.equal(day.overall.smart.tokens,38)
  assert.equal(day.overall.novadesk.tokens,38)
  assert.equal(day.models[0].smart.tokens,38)
  assert.equal(day.models[0].novadesk.requests,2)
  assert.doesNotMatch(JSON.stringify(day),/Alpha|Beta|providers/)
  assert.equal(day.models.length,1)
  const projected=chartBuckets(snap,'smart')
  assert.equal(projected.filter(b=>b.state!=='covered').length,2)
  assert.doesNotMatch(JSON.stringify(projected),/Alpha|Beta|private-id/)
})

test('scope metadata never exports caller, address or raw session and does not conflate suppliers',async t=>{
  const path=await file(t,line({provider:'A',client_ip:'127.0.0.1',native_session:'here'})+
    line({provider:'B',client_ip:'192.0.2.8',native_session:'away',callerKeyId:'private-key'})+
    line({provider:'A',native_session:'away',response_id:'second'})+
    line({provider:'C',client_ip:'127.0.0.1',via:'proxy',native_session:undefined}))
  const {rows}=await logReader(path)()
  for(const mode of ['smart','novadesk']) {
    const snap=reconcile(rows,[turn('','demo',50)],now)
    const projected=chartBuckets(snap,mode)
    assert.equal(projected.length,3)
    assert.equal(projected.filter(b=>b.local).length,1)
    assert.equal(projected[1].requests,2)
    assert.equal(tokens(projected[1]),38)
    assert.match(projected[1].candidate,/^[a-f0-9]{32}$/)
    assert.notEqual(projected[1].candidate,chartBuckets(reconcile(rows,[],now+1),mode)[1].candidate)
    assert.doesNotMatch(JSON.stringify(projected),/private|192\.0|127\.0|here|away|proxy|provider/)
  }
})
test('default endpoints are local hints, never URLs or secrets in output',async t=>{
  const home=await mkdtemp(join(tmpdir(),'quota-route-'))
  t.after(()=>rm(home,{recursive:true,force:true}))
  const dir=join(home,'Kettu','state'),origin='http://127.0.0.1:3425'
  const check=()=>routeHints(origin,{home,appData:home})
  assert.deepEqual(await check(),{})
  for(const path of [dir,join(home,'.codex'),join(home,'.claude')]) await mkdir(path,{recursive:true})
  const official={kind:'official'}
  const choice=(codex,claude)=>writeFile(join(dir,'agent-providers.json'),JSON.stringify({version:1,
    agents:{codex:{defaultSelection:codex},'claude-code':{defaultSelection:claude}}}))
  await choice(official,official)
  const cfg=join(home,'.codex','config.toml')
  await writeFile(cfg,'openai_base_url = "http://localhost:3425/v1"\n[model_providers.inactive]\nbase_url="https://other.invalid"')
  await writeFile(join(home,'.claude','settings.json'),JSON.stringify({env:{ANTHROPIC_BASE_URL:'http://127.0.0.1:4425',dummy:'hidden'}}))
  const hints=await check()
  assert.equal(hints.codex.kind,'novadesk')
  assert.equal(hints['claude-code'].kind,'other')
  assert.doesNotMatch(JSON.stringify(hints),/http|hidden|localhost|4425/)
  await writeFile(cfg,'profile="work"\nopenai_base_url="http://localhost:3425"\n[profiles.work]\nmodel_provider="local"\n[model_providers.local]\nbase_url="http://localhost:8333"')
  assert.equal((await check()).codex.kind,'other')
  await choice({kind:'provider',providerId:'bridge'},{kind:'provider',providerId:'bridge'})
  await writeFile(join(dir,'providers.json'),JSON.stringify({providers:[{id:'bridge',endpoints:{
    responses:'https://localhost:3425/v1',anthropic:'http://[::1]:3425/v1'}}]}))
  const bound=await check()
  assert.equal(bound.codex.kind,'other')
  assert.equal(bound['claude-code'].kind,'novadesk')
})

test('a route hint cannot replace an independent turn or rewrite an earlier route',async t=>{
  const {rows}=await logReader(await file(t,line({agent:'codex'})))()
  const row={...turn('private-id','demo',30),agent_id:'codex'}
  const check=(kind,modified=start,events=rows)=>reconcile(events,[row],now,0,{codex:{kind,modified}})
  const local=check('novadesk')
  assert.equal(local.records[0].route,'address')
  assert.equal(usageOverview(local).periods[1].routes.address,1)
  assert.equal(check('novadesk',start,[]).records[0].replaced,false)
  assert.equal(check('other').records[0].replaced,false)
  assert.equal(check('other').records[0].route,'conflict')
  assert.equal(check('other',now).records[0].route,'session')
  assert.equal(check('novadesk',start,[{...rows[0],agent:'claude-code'}]).records[0].replaced,false)
  assert.equal(check('novadesk',start,[{...rows[0],session:'different'}]).records[0].replaced,false)
  assert.equal(check('novadesk',start,[{...rows[0],auxiliary:true}]).records[0].replaced,false)
})
test('union retains all five models, native-only Neon, auxiliary traffic and opposing session deltas',async t=>{
  const gpt='gpt-6.3-astra'
  const native=[turn('a',gpt,1000000),turn('a',gpt,78951761,start+60000),
    turn('b',gpt,1835069),turn('c',gpt,4839210),turn('d','gemini-4-neon',19825)]
  const lines=[]
  for(const [session,model,input,count,kind,delay=0] of [
    ['a',gpt,1000000,1],['a',gpt,77888765,494,'',10000],['a',gpt,483019,2,'compact'],
    ['b',gpt,1835069,53],['c',gpt,8054050,119],['a','codex-auto-review',9041884,196,'guardian'],
    ['','claude-haiku-5-5',73389,7],['','gpt-image-2',11989,14]
  ]) for(let i=0;i<count;i++) {
    lines.push(JSON.stringify({t:new Date(start+delay+i).toISOString(),model,native_session:session,
      status:200,kind,in:Math.floor(input/count)+(i<input%count?1:0),response_id:'r'+lines.length}))
  }
  const {rows}=await logReader(await file(t,lines.join('\n')+'\n'))()
  const snapshot=reconcile(rows,native,now)
  const {overall:g,models,points}=usageOverview(snapshot).periods[1]
  assert.equal(g.native.tokens,86645865)
  assert.equal(g.novadesk.tokens,98388165)
  assert.equal(g.novadesk.requests,886)
  assert.equal(g.smart.tokens,98407990)
  assert.equal(points.reduce((n,p)=>n+p.direct+p.gateway,0),98407990)
  assert.deepEqual(Object.fromEntries(models.map(m=>[m.model,m.smart.tokens])),{
    [gpt]:89260903,'gemini-4-neon':19825,'codex-auto-review':9041884,'claude-haiku-5-5':73389,'gpt-image-2':11989
  })
  const query={from:start,to:now,dayStarts:[start,now],clock:{from:start,to:now,zones:[{from:start,offset:0}]}}
  for(const mode of ['smart','novadesk']) {
    const buckets=snapshot.buckets.filter(b=>mode==='novadesk'||b.state!=='pending')
    const {summary}=novadeskSummary({...snapshot,buckets},query,mode,{sources:{codex:'kettu'}},{})
    for(const key of ['days','clock','projects','models'])
      assert.equal(summary[key].reduce((n,b)=>n+tokens(b),0),98388165)
  }
})

test('partial token differences preserve all counters, session aliases, dates and cutoff',async t=>{
  const path=await file(t,line({session:'alias'})+line({native_session:null,response_id:'z',model:'other'}))
  const {rows}=await logReader(path)()
  const native=[turn('alias','demo',15),turn('a','other',4),turn('b','other',30,now+1)]
  assert.deepEqual(reconcile(rows,native,now).records.map(r=>r.replaced),[true,false])
  const {buckets}=reconcile(rows,native,now,Infinity)
  for(const model of ['demo','other']) {
    const parts=buckets.filter(b=>b.model===model)
    assert.equal(parts.find(b=>b.state==='extra').requests,0)
    // Only the three input tokens can match, even with an anonymous session.
    assert.equal(parts.find(b=>b.state==='pending').input,3)
    assert.equal(parts.find(b=>b.state==='extra').input,0)
    assert.equal(parts.filter(b=>b.state==='extra').reduce((n,b)=>n+tokens(b),0),16)
    assert.equal(parts.reduce((n,b)=>n+b.requests,0),1)
    for(const key of ['input','output','cacheRead','cacheWrite','cacheWrite1h'])
      assert.equal(parts.reduce((n,b)=>n+b[key],0),rows[0][key])
    assert.ok(parts.every(b=>b.cacheWrite>=b.cacheWrite1h))
  }
  const next=reconcile(rows,[turn('alias','demo',100,start-86400000)],now)
  assert.ok(next.buckets.every(b=>b.state==='extra'))
})

test('each of the five billing categories can offset only itself',async t=>{
  const base={in:0,out:0,cache_read:0,cache_write:0,cache_write_1h:0}
  const fields=[{in:1},{out:1},{cache_read:1},{cache_write:1},{cache_write:1,cache_write_1h:1}]
  const {rows}=await logReader(await file(t,fields.map((f,i)=>line({...base,...f,response_id:'id'+i})).join('')))()
  for(const [i,f] of fields.entries()) for(const [j,event] of rows.entries()) {
    const native={...turn('private-id','demo',f.in??0),output:f.out??0,cache_read:f.cache_read??0,
      cache_write:f.cache_write??0,cache_write_1h:f.cache_write_1h??0}
    const {buckets}=reconcile([event],[native],now,Infinity)
    assert.equal(buckets.length,1)
    assert.equal(buckets[0].state,i===j?'matched':'extra',i+' vs '+j)
    assert.equal(tokens(buckets[0]),1)
  }
})

test('Astra gateway usage replaces the native surplus only for the linked turn',async t=>{
  const model='gpt-6.3-astra'
  const prices={models:{[model]:{input:8e-6,output:40e-6,cacheRead:0.4e-6,cacheWrite:10e-6}}}
  const common={model,cache_write:0,cache_write_1h:0}
  const {rows}=await logReader(await file(t,line({...common,in:997353,out:195902,cache_read:88073984})+
    line({...common,in:768801,out:37887,cache_read:8410880,native_session:'another',response_id:'another'})))()
  const native={...turn('private-id',model,997353),output:195902,cache_read:89202944}
  const s=reconcile(rows,[{...native,cost:17}],now)
  const {native:k,novadesk:m,smart}=usageOverview(s,prices).periods[1].overall
  assert.equal(usageOverview(s).periods[1].overall.native.cost,17)
  assert.deepEqual([k.cost,m.cost,smart.cost].map(n=>n.toFixed(2)),['51.50','62.07','62.07'])
  assert.deepEqual([smart.input,smart.output,smart.read,smart.tokens],[1766154,233789,96484864,98484807])
  const query={from:start,to:now,dayStarts:[start,now]}
  const {summary}=novadeskSummary(s,query,'smart',{sources:{codex:'kettu'}},prices.models)
  assert.equal(tokens(summary.models[0]),98484807)
  assert.equal(summary.models[0].cost.toFixed(2),'62.07')
})

test('direct turns, independent sessions and auxiliary-only intervals survive on the same model',async t=>{
  const {rows}=await logReader(await file(t,line({})+line({kind:'compact',response_id:'aux',
    t:new Date(start+15000).toISOString()})))()
  const rec=[turn('private-id','demo',100),turn('private-id','demo',20,start+10000),
    turn('private-id','demo',30,start+20000),turn('independent','demo',40)]
  const s=reconcile(rows,rec.map(r=>({...r,agent_id:'local-account',project:'hidden-path'})),now)
  assert.deepEqual(s.records.map(r=>r.replaced),[true,false,false,false])
  assert.doesNotMatch(JSON.stringify(s),/private-id|local-account|hidden-path/)
  assert.equal(usageOverview(s).periods[1].overall.direct.tokens,90)
  assert.equal(s.covered.length,1)
  assert.equal(s.covered[0].input,100)
})

const bucket={state:'extra',q,model:'demo',input:3,output:5,cacheRead:7,cacheWrite:4,cacheWrite1h:1,requests:1}
const sample={db:true,writtenAt:now,records:[{...bucket,state:'native'}],buckets:[bucket,
  {...bucket,state:'matched'},{...bucket,q:q-96,model:'other'},{...bucket,state:'pending'}]}
test('remote overlap matches an unchanged nonlocal gateway bucket once and only once',()=>{
  const row={q:123,model:'gpt',input:100,output:2,cacheRead:0,cacheWrite:10,cacheWrite1h:1,requests:2,state:'extra',local:false}
  const pair=[123,'gpt',2,100,2,0,10,1,45,0,0,1]
  const rows=[{...row,local:true},row,{...row,state:'linked'},{...row,input:101}]
  assert.deepEqual(androidAdjustments(rows,[{overlaps:[pair,pair]}]),[[1,45,0,0,1]])
  assert.deepEqual(androidAdjustments(rows,[{overlaps:[[...pair.slice(0,8),101,0,0,0],null]}]),[])
})

test('plugin dashboard separates native rows, gateway calls, matches and additions',()=>{
  const prices={models:{demo:{input:2,output:3,cacheRead:1,cacheWrite:4,cacheWrite1h:6}}}
  const {periods}=usageOverview(sample,prices)
  const day=periods[1], week=periods[7]
  assert.equal(day.points.length,24)
  assert.equal(week.points.length,7)
  assert.equal(day.overall.native.cost,46)
  assert.equal(day.overall.novadesk.tokens,57)
  assert.equal(day.overall.extra.tokens,19)
  assert.equal(day.overall.matched.requests,1)
  assert.equal(day.overall.pending.requests,1)
  assert.equal(week.overall.extra.unpriced,19)
  assert.equal(week.overall.native.tokens+week.overall.extra.tokens,57)
  assert.equal(week.models.length,2)
  assert.equal(week.points.reduce((a,b)=>a+b.gateway+b.direct,0),week.overall.smart.tokens)
  assert.equal(usageOverview(sample).periods[1].overall.native.unpriced,19)
})
