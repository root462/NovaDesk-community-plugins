import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { runInNewContext } from 'node:vm'
import { snapshot, report } from '../lib/cards.mjs'
import { start as startService, gateway } from '../lib/service.mjs'
import { novadeskCards, useNovaDeskQuotas } from '../adapter/native.mjs'
import { build } from '../adapter/archive.mjs'

// A clean install now reads usage by default. Always isolate fixtures.
const start=({intervals,...options},adapter)=>startService({
  usageDb:join(options.dir,'unused.db'),usageLog:join(options.dir,'unused.jsonl'),routeConfig:false,
  hostsFile:join(options.dir,'unused-hosts.json'),...options
},adapter,intervals)
// Only capture plugin ticks. Bun's HTTP servers also use intervals internally.
const captureTick=setInterval=>({setInterval,clearInterval(){}})
const now = Date.now()
const later = new Date(now + 3600000).toISOString()
const a = {provider:'codex',plan:'pro',user:'alpha@example.org',last:true,
  windows:[{name:'5 hours',used:10,resetsAt:later},{name:'7 days',remaining:40,resetsAt:later}]}
const b = {...a,user:'beta@example.org',last:false,windows:[{name:'5 hours',used:50,resetsAt:later}]}

test('NovaDesk entry has no model hooks or Kettu plugin dependency', async () => {
  const pkg = JSON.parse(await readFile(new URL('../package.json',import.meta.url)))
  const plugin = (await import('../index.mjs')).default
  assert.equal(plugin.id, pkg.name)
  assert.equal(typeof plugin.server,'function')
  assert.equal(pkg.novadesk.page.service.port,43827)
})

test('both modes, masking, grouping and partial coverage', () => {
  const data=[a,b,{...a,plan:'plus'}]
  const {cards}=snapshot(data,{},now)
  assert.equal(cards.length,4)
  assert.equal(cards[0].limits[0].usedPercent,30)
  assert.equal(cards[0].limits[1].usedPercent,60)
  assert.equal(cards[0].limits[0].window,'five_hour')
  assert.doesNotMatch(JSON.stringify(cards), /alpha|beta/)
  assert.equal(snapshot(data,{mode:'pooled'}).cards.length,2)
  assert.equal(snapshot(data,{mode:'accounts'}).cards.length,3)
  assert.equal(snapshot([a,b],{mode:'active'}).cards.length,1)
  assert.match(snapshot([a],{mask:false}).cards[0].name,/alpha/)
})

test('exhausted longer windows only constrain the corresponding model pool', () => {
  const windows = [
    {name:'Gemini · 7 days',used:100,resetsAt:later},
    {name:'Gemini · 5 hours',remaining:90},
    {name:'Claude · 5 hours',remaining:90},
    {name:'7 days',remaining:0,resetsAt:'2000-01-01T00:00:00Z'},
    {name:'daily',used:null},
  ]
  const limits = snapshot([{...a, windows}],{},now).cards[0].limits
  assert.deepEqual(limits.map(w=>w.usedPercent),[100,100,10])
  assert.equal(limits[1].state,'reached')
  assert.equal(limits[1].label,'five_hour · Gemini')
})

test('shared wallets count once per source, units stay separate', () => {
  const item = {provider:'example',kind:'balance',balance:'$2.30',user:'one'}
  const data = [item,{...item,user:'two',sharedBalance:'one'},{...item,from:'remote'},{...item,balance:'¥9'}]
  const card = snapshot(data,{mode:'pooled'}).cards[0]
  assert.deepEqual(card.balances.map(w=>[w.currency,w.amount]),[['USD',4.6],['CNY',9]])
  assert.equal(snapshot(data,{balances:false}).cards.length,0)
})

test('unequal capacities use totals and differing resets do not imply a full refill', () => {
  const data = [a,b].map((item,i)=>({...item,windows:[{name:'daily',limit:i?300:100,amount:50,resetsAt:i?null:later}]}))
  const limit = snapshot(data).cards[0].limits[0]
  assert.equal(limit.usedPercent,25)
  assert.equal(limit.resetsAt,null)
})

test('only local hosts read snapshots, expired and malformed windows disappear', () => {
  const {cards} = snapshot([a],{},now)
  const fakeReact = {useState:()=>[cards,()=>{}],useEffect:()=>{}}
  assert.deepEqual(useNovaDeskQuotas(fakeReact,[{hostId:'remote'}],now,x=>x),[])
  assert.equal(useNovaDeskQuotas(fakeReact,[{hostId:null}],now,x=>x).length,1)
  assert.equal(novadeskCards(cards, now+7200000, x=>x).length,0)
  assert.deepEqual(novadeskCards([null,{bad:true}],now,x=>x),[])
})

test('refuses invalid archives and non-loopback gateways', () => {
  assert.throws(()=>build(Buffer.from('other Kettu version')))
  assert.equal(gateway('[::]:3425'),'http://127.0.0.1:3425')
  assert.throws(()=>gateway('https://example.org'))
  assert.throws(()=>gateway('http://abc@localhost'))
})

test('native readings win even with masks, aliases or different percentages, while summaries remain',()=>{
  const users=['same1@example.org','some1@example.org']
  const data=users.map((user,i)=>({...a,provider:'agy-cli',user,alias:i?'other':'primary'}))
  const {cards}=snapshot(data,{mode:'both'},now)
  assert.doesNotMatch(JSON.stringify(cards),/same1|some1/)
  const native={harnessId:'antigravity',email:' SAME1@EXAMPLE.ORG ',state:'ready',
    rings:[{limit:{usedPercent:99,resetsAt:now+60000}}]}
  const result=patch=>novadeskCards(cards,now,x=>x,[{...native,...patch}])
  assert.deepEqual(result({}).map(c=>c.key),[cards[0],cards[2]].map(c=>'novadesk:'+c.id))
  assert.equal(result({email:null,name:users[0]}).length,2)
  for(const patch of [{harnessId:'codex'},{state:'failed'},{rings:[]},
    {rings:[{limit:{usedPercent:0,resetsAt:now-1}}]}]) assert.equal(result(patch).length,3)
})

test('anonymous Codex matching requires an unambiguous plan, window, reading and reset',()=>{
  const item={...a,plan:'prolite'}
  const rows=snapshot([item],{},now).cards
  const native={harnessId:'codex',state:'ready',tier:'Pro 100',name:'Codex',
    rings:[{limit:{...rows[0].limits[0],resetsAt:Date.parse(later)+1000}}]}
  const show=(patch,list=rows)=>novadeskCards(list,now,x=>x,[{...native,...patch}])
  assert.equal(show({}).length,0)
  assert.equal(show({email:'different@example.org'}).length,1)
  assert.equal(show({tier:'Pro 200'}).length,1)
  for(const change of [{window:'weekly'},{usedPercent:61},{resetsAt:now+5000}]){
    assert.equal(show({rings:[{limit:{...native.rings[0].limit,...change}}]}).length,1)
  }
  assert.equal(show({},snapshot([item,{...item,user:b.user}],{mode:'accounts'},now).cards).length,2)
  assert.equal(novadeskCards(rows,now,x=>x,[native,{...native}]).length,1)
})

test('smart pooling is per vendor, grouped by plan with persistent inclusion rules', () => {
  const list=[a,b,{...a,plan:'lite',user:'third'},{...a,provider:'claude'}]
  const options={mode:'auto',threshold:2,balances:false}
  const {groups,snapshot:result}=report(list,options)
  assert.equal(result.cards.length,3)
  assert.equal(result.cards[0].pooled,true)
  assert.equal(result.cards[2].pooled,false)
  assert.doesNotMatch(JSON.stringify(groups),/alpha@|beta@/)
  const only={...options,includeNew:false,exceptions:[groups[0].rows[1].id]}
  assert.equal(snapshot([...list,{...b,user:'new'}],only).cards.length,1)
  assert.equal(snapshot(list,{...only,includeNew:true}).cards.length,3)
  assert.equal(snapshot(list,{...only,exceptions:[]}).cards.length,0)
})

test('reset strategy and wave grouping affect the corresponding windows',()=>{
  const data=[a,b].map((item,i)=>({...item, windows:[{...item.windows[0],resetsAt:new Date(now+3600000+i*120000).toISOString()}]}))
  for (const [reset,offset] of [['latest',3720000],['earliest',3600000],['average',3660000],['aligned',null]]) {
    const {groups,snapshot:result}=report(data,{mode:'pooled',reset,windowSecs:300},now)
    assert.equal(result.cards[0].limits[0].resetsAt,offset===null?null:now+offset)
    assert.equal(groups[0].totals[0].waves.length,1)
    assert.equal(groups[0].totals[0].waves[0].gain,30)
  }
  assert.equal(report(data,{windowSecs:0},now).groups[0].totals[0].waves.length,2)
})

test('expired page authorization reloads once and never loops or resubmits settings', async () => {
  const script = await readFile(new URL('../page/control.js', import.meta.url),'utf8')
  const paths = [], replacements = []
  const elements = {}
  const context = {
    document: { currentScript:{dataset:{uiToken:'expired'}}, getElementById(id) { return elements[id] ??= {} } },
    location: { href: 'http://127.0.0.1:43827/', replace(url) { replacements.push(url); this.href = url } },
    URL, setTimeout() {},
    async fetch(path) { paths.push(path); return { status:403, ok:false } },
  }
  runInNewContext(script,context)
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(replacements.length,1)
  assert.match(replacements[0],/\?renew=\d+$/)
  await context.sync('status')
  assert.equal(replacements.length,1)
  assert.equal(elements.refresh.textContent,'重新加载页面')
  assert.deepEqual(paths,['./status','./status'])
})

test('cache save works without form submission and wins over an older status poll', async()=>{
  const script=await readFile(new URL('../page/control.js',import.meta.url),'utf8')
  const html=await readFile(new URL('../page/control.html',import.meta.url),'utf8')
  assert.match(html,/<button type="button" id="cacheApply"/)
  const elements={},main={},requests=[]
  const context={document:{currentScript:{dataset:{uiToken:'demo'}},querySelector:()=>main,
    getElementById(id){return elements[id]??={setAttribute(){},click(){return this.onclick()}}}},
    setTimeout(){},fetch(url,options){return new Promise(resolve=>requests.push({url,options,resolve}))}}
  runInNewContext(script+'\ndata={prefs:{keptOnly:true,syncSeconds:30}};draw=next=>{data=next;cacheControls()}',context)
  const field=elements.syncSeconds
  field.valueAsNumber=45
  field.oninput()
  const saving=elements.cacheApply.click()
  assert.equal(requests[1].url,'./settings')
  assert.equal(JSON.parse(requests[1].options.body).syncSeconds,45)
  const response=syncSeconds=>({ok:true,status:200,json:async()=>({prefs:{syncSeconds,keptOnly:true}})})
  requests[1].resolve(response(45))
  await saving
  requests[0].resolve(response(30))
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(field.value,45)
  assert.match(elements.cacheHelp.textContent,/已保存.*45/)
  assert.equal(main.inert,false)
  field.valueAsNumber=17
  field.oninput()
  field.onkeydown({key:'Enter',preventDefault(){}})
  assert.equal(JSON.parse(requests[2].options.body).syncSeconds,17)
  requests[2].resolve({ok:false,status:400})
  await new Promise(resolve=>setImmediate(resolve))
  assert.match(elements.cacheHelp.textContent,/重试/)
  assert.equal(elements.cacheApply.disabled,false)
})

test('automatic sync switches from cached to fresh requests and writes the new reading', async t => {
  const dir=await mkdtemp(join(tmpdir(),'novadesk-sync-'))
  const calls=[]
  const upstream=createServer((req,res)=>{
    calls.push(req.url)
    res.end(JSON.stringify([{...a,windows:[{name:'7 days',used:calls.length}]}]))
  })
  await new Promise(resolve=>upstream.listen(0,'127.0.0.1',resolve))
  let tick
  const intervals=captureTick((fn,ms)=>{
    assert.equal(ms,15000)
    tick=fn
    return undefined
  })
  const app=await start({dir,intervals,port:0,novadeskUrl:'127.0.0.1:'+upstream.address().port},{
    status:async()=>({state:'installed'}),
  })
  t.after(async()=>{await app.close();upstream.close();await rm(dir,{recursive:true,force:true})})
  await app.ready
  await tick()
  const url='http://127.0.0.1:'+app.port
  const html=await (await fetch(url)).text()
  const headers={'X-UI-Token':html.match(/data-ui-token="([a-z0-9]+)"/)[1]}
  const response=await fetch(url+'/settings',{headers,method:'POST',body:JSON.stringify({keptOnly:false})})
  assert.equal(response.status,200)
  await tick()
  const path='/v1/novadesk/quotas'
  assert.deepEqual(calls,[path+'?kept=1',path+'?kept=1',path,path])
  assert.equal(JSON.parse(await readFile(app.file,'utf8')).cards[0].limits[0].usedPercent,4)
})

test('one interval updates quota and local usage together, including when gateway fails', async t=>{
  const dir=await mkdtemp(join(tmpdir(),'novadesk-interval-'))
  const timers=new Map(), calls=[]
  let clock=Date.now(), fail=false
  t.mock.method(Date,'now',()=>clock)
  const scheduler={setInterval(fn,ms){timers.set(fn,ms);return fn},clearInterval:fn=>timers.delete(fn)}
  const gateway=createServer((req,res)=>{
    calls.push(req.url)
    if(fail) res.writeHead(503)
    res.end(JSON.stringify([a]))
  })
  await new Promise(resolve=>gateway.listen(0,'127.0.0.1',resolve))
  const usageLog=join(dir,'usage.jsonl')
  const entry=n=>JSON.stringify({t:new Date(clock).toISOString(),status:200,in:n,model:'demo',client_ip:'127.0.0.1'})+'\n'
  await writeFile(usageLog,entry(10))
  await writeFile(join(dir,'preferences.json'),JSON.stringify({usage:false,cacheSeconds:60,chartMode:'novadesk'}))
  const openApp=()=>start({dir,intervals:scheduler,usageLog,usageDb:join(dir,'unused.db'),port:0,novadeskUrl:'127.0.0.1:'+gateway.address().port},
    {status:async()=>({state:'installed'})})
  let app=await openApp()
  t.after(async()=>{await app.close();gateway.close();await rm(dir,{recursive:true,force:true})})
  await app.ready
  const url='http://127.0.0.1:'+app.port
  const html=await (await fetch(url)).text()
  const headers={'X-UI-Token':html.match(/data-ui-token="([a-z0-9]+)"/)[1]}
  const patch=body=>fetch(url+'/settings',{headers,method:'POST',body:JSON.stringify(body)})
  const intervals=()=>[...timers.values()]
  assert.deepEqual(intervals(),[15000])
  assert.doesNotMatch(html,/id="usage"|启用对照统计|NovaDesk 缓存同步间隔/)
  const current=async()=>(await fetch(url+'/status',{headers})).json()
  const first=await current()
  assert.equal(first.prefs.usage,true)
  assert.equal(first.prefs.syncSeconds,15)
  assert.equal((await fetch(url+'/status?revision='+first.revision,{headers})).status,204)
  assert.equal(first.usageStats.periods[1].overall.novadesk.tokens,10)
  for(const syncSeconds of [0,-1,1.5,86401,'60',null])
    assert.equal((await patch({syncSeconds})).status,400)
  assert.equal(calls.length,1)
  assert.equal((await patch({syncSeconds:1})).status,200)
  assert.deepEqual(intervals(),[1000])
  const [quota]=timers.keys()
  await Promise.all([quota(),quota()])
  assert.equal(calls.length,3)
  assert.ok(calls.every(url=>url.endsWith('?kept=1')))
  await patch({keptOnly:false})
  assert.deepEqual(intervals(),[1000])
  assert.equal(calls.at(-1),'/v1/novadesk/quotas')
  await patch({keptOnly:true})
  assert.deepEqual(intervals(),[1000])
  await patch({syncSeconds:300})
  assert.deepEqual(intervals(),[300000])
  const before=calls.length
  const read=async()=>JSON.parse(await readFile(app.file,'utf8'))
  const original=await read()
  clock+=300000
  await writeFile(usageLog,entry(12),{flag:'a'})
  await [...timers.keys()][0]()
  const updated=await read()
  assert.equal(calls.length,before+1)
  assert.equal(updated.syncSeconds,300)
  assert.equal(updated.writtenAt,clock)
  assert.equal(updated.cards.length,original.cards.length)
  assert.equal(updated.cards[0].readAt,clock)
  assert.equal((await current()).usageStats.periods[1].overall.novadesk.tokens,22)
  fail=true
  clock+=300000
  await writeFile(usageLog,entry(23),{flag:'a'})
  await [...timers.keys()][0]()
  assert.equal((await read()).writtenAt,updated.writtenAt)
  assert.equal((await current()).usageStats.periods[1].overall.novadesk.tokens,45)
  assert.equal(JSON.parse(await readFile(join(dir,'chart-data.json'),'utf8')).writtenAt,clock)
  await app.close()
  assert.equal(timers.size,0)
  fail=false
  app=await openApp()
  await app.ready
  assert.deepEqual(intervals(),[300000])
})

async function quotaFixture(t, replies, blockFile=false, intervals) {
  const dir=await mkdtemp(join(tmpdir(),'novadesk-retry-'))
  if(blockFile) await mkdir(join(dir,'cards.json'))
  const calls=[]
  const upstream=createServer((req,res)=>{
    calls.push(req.url)
    const reply=replies.shift()
    if(typeof reply==='number') { res.writeHead(reply); res.end() }
    else res.end(reply ?? JSON.stringify([a]))
  })
  await new Promise(resolve=>upstream.listen(0,'127.0.0.1',resolve))
  const app=await start({dir,intervals,port:0,novadeskUrl:'127.0.0.1:'+upstream.address().port},
    {status:async()=>({state:'installed'})})
  t.after(async()=>{await app.close();upstream.close();await rm(dir,{recursive:true,force:true})})
  await app.ready
  const url='http://127.0.0.1:'+app.port
  const html=await (await fetch(url)).text()
  const headers={'X-UI-Token':html.match(/data-ui-token="([a-z0-9]+)"/)[1]}
  const status=async(path='status')=>(await fetch(url+'/'+path,{headers,method:path==='status'?'GET':'POST'})).json()
  return {app,calls,status,dir}
}

test('desktop checks continue independently of long cache intervals and stop at shutdown',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'novadesk-watch-'))
  await writeFile(join(dir,'preferences.json'),JSON.stringify({syncSeconds:86400}))
  const timers=new Map()
  const intervals={setInterval(fn,ms){timers.set(ms,fn);return ms},clearInterval:ms=>timers.delete(ms)}
  let calls=0, checks=0
  const gateway=createServer((req,res)=>{calls++;res.end(JSON.stringify([a]))})
  await new Promise(resolve=>gateway.listen(0,'127.0.0.1',resolve))
  t.after(async()=>{gateway.close();await rm(dir,{recursive:true,force:true})})
  const app=await start({dir,intervals,port:0,autoConnect:true,novadeskUrl:'127.0.0.1:'+gateway.address().port},
    {firstRun:async()=>{checks++;return true}})
  try {
    await app.ready
    assert.equal(checks,1)
    assert.ok(timers.has(86400000))
    timers.get(15000)()
    assert.equal(checks,2)
    assert.equal(calls,1)
  } finally {await app.close()}
  assert.equal(timers.size,0)
})

test('cold start retries incomplete cache and transient HTTP errors, then clears the status', async t=>{
  const {status,calls}=await quotaFixture(t,['{',503])
  const first=await status()
  assert.equal(first.retrying,true)
  assert.match(first.error,/不完整/)
  assert.equal(first.writtenAt,undefined)
  const deadline=Date.now()+8000
  let result=first
  while(result.retrying && Date.now()<deadline) {
    await new Promise(resolve=>setTimeout(resolve,100))
    result=await status()
  }
  assert.deepEqual(calls,Array(3).fill('/v1/novadesk/quotas?kept=1'))
  assert.equal(result.error,'')
  assert.equal(result.retrying,false)
  assert.equal(result.cards.length,1)
})

test('bounded failures keep the last snapshot and the next normal success resets retry state',async t=>{
  let tick
  const {app,status}=await quotaFixture(t,[null,503,503,503,null,503],false,captureTick(fn=>{tick=fn}))
  const initial=await readFile(app.file,'utf8')
  for(const retrying of [true,true,false]) {
    await tick()
    const state=await status()
    assert.equal(state.retrying,retrying)
    assert.match(state.error,/503/)
    assert.equal(state.cards.length,1)
    assert.equal(await readFile(app.file,'utf8'),initial)
  }
  await tick()
  assert.equal((await status()).error,'')
  await tick()
  assert.equal((await status()).retrying,true)
})

test('authentication, rate limits and manual requests do not trigger quick retries', async t=>{
  let tick
  const {status,calls}=await quotaFixture(t,[403,null,429,null,503],false,captureTick(fn=>{tick=fn}))
  const blocked=await status()
  assert.equal(blocked.retrying,false)
  assert.match(blocked.error,/密钥/)
  await tick()
  await tick()
  const limited=await status()
  assert.equal(limited.retrying,false)
  assert.match(limited.error,/429/)
  await tick()
  const manual=await status('refresh')
  assert.equal(manual.retrying,false)
  assert.match(manual.error,/503/)
  assert.equal(calls.at(-1),'/v1/novadesk/quotas')
})

test('snapshot write failures are distinct from gateway failures and leave no temporary file',async t=>{
  const {status,dir}=await quotaFixture(t,[],true)
  const result=await status()
  assert.equal(result.retrying,false)
  assert.match(result.error,/快照/)
  assert.doesNotMatch(result.error,/网关/)
  assert.deepEqual((await readdir(dir)).sort(),['cards.json','preferences.json'])
})

test('Kettu rereads every 15 seconds while mounted and stops on leaving Usage', async t=>{
  let tick,cleanup,updates=0
  t.mock.method(globalThis,'setTimeout',(fn,ms)=>{
    assert.equal(ms,15000)
    tick=fn
  })
  const React={
    useState:()=>[[],()=>updates++],
    useEffect:fn=>{cleanup=fn()},
  }
  globalThis.window={kettu:{novadeskQuotas:async()=>[]}}
  t.after(()=>{delete globalThis.window})
  useNovaDeskQuotas(React,[{hostId:null}],now,x=>x,[])
  await Promise.resolve()
  assert.equal(updates,1)
  await tick()
  assert.equal(updates,2)
  cleanup()
  await tick()
  assert.equal(updates,2)
})

test('gateway, UI authorization, refresh, saved preferences and snapshot file', async t => {
  const dir = await mkdtemp(join(tmpdir(),'novadesk-kettu-test-'))
  const calls=[]
  const upstream=createServer((req,res)=>{
    calls.push(req.url)
    assert.equal(req.headers.authorization,'Bearer test-only')
    res.end(JSON.stringify({data:[a,b]}))
  })
  await new Promise(resolve=>upstream.listen(0,'127.0.0.1',resolve))
  const opts={dir,port:0,novadeskUrl:'http://127.0.0.1:'+upstream.address().port,novadeskApiKey:'test-only',
    usageLog:join(dir,'test.jsonl'),usageDb:join(dir,'missing.db')}
  const actions=[]
  const app=await start({...opts,autoConnect:true},{
    status:async()=>({state:'ready'}), firstRun:async()=>{actions.push('first');return true},
    change:async action=>{actions.push(action);return 'tested'},
    tryCompatibility:async hash=>{actions.push(hash);return 'single attempt'},
  })
  t.after(async()=>{await app.close();upstream.close();await rm(dir,{recursive:true,force:true})})
  await app.ready
  const url='http://127.0.0.1:'+app.port
  assert.equal((await fetch(url+'/status')).status,403)
  const html=await (await fetch(url)).text()
  const headers={'X-UI-Token':html.match(/data-ui-token="([a-z0-9]+)"/)[1]}
  assert.notEqual(headers['X-UI-Token'],html.match(/nonce="([a-z0-9]+)"/)[1])
  const script=await fetch(url+'/control.js')
  assert.match(script.headers.get('content-type'),/javascript/)
  assert.ok(script.headers.get('content-security-policy').includes("connect-src 'self' "+url))
  assert.ok(!(await script.text()).includes(headers['X-UI-Token']))
  const frame = { Origin:'null' }
  assert.equal((await fetch(url+'/',{headers:frame})).headers.has('access-control-allow-origin'),false)
  for (const [path,method] of [['/status','GET'],['/settings','POST'],['/refresh','POST']]) {
    const preflight = await fetch(url+path,{method:'OPTIONS',headers:{...frame,
      'Access-Control-Request-Method':method,'Access-Control-Request-Headers':'x-ui-token'}})
    assert.equal(preflight.status,204)
    assert.equal(preflight.headers.get('access-control-allow-origin'),'null')
    assert.match(preflight.headers.get('access-control-allow-headers'),/x-ui-token/i)
    assert.equal((await fetch(url+path,{method,headers:frame})).status,403)
  }
  assert.equal((await fetch(url+'/status',{headers:{...headers,Origin:'https://other.invalid'}})).status,403)
  headers.Origin = 'null'
  const status=await (await fetch(url+'/status',{headers})).json()
  assert.equal(status.cards.length,3)
  assert.equal(status.cards.filter(card=>card.pooled).length,1)
  assert.equal(status.prefs.mode,'both')
  assert.equal((await fetch(url+'/adapter/install',{method:'POST',headers})).status,403)
  assert.deepEqual(actions,['first'])
  await fetch(url+'/settings',{headers,method:'POST',body:JSON.stringify({mode:'pooled'})})
  await fetch(url+'/refresh',{headers,method:'POST'})
  const contents=await readFile(app.file,'utf8')
  assert.equal(JSON.parse(contents).cards.length,1)
  assert.doesNotMatch(contents,/test-only|alpha/)
  assert.deepEqual(calls,['/v1/novadesk/quotas?kept=1','/v1/novadesk/quotas?kept=1','/v1/novadesk/quotas'])
  const confirmed={...headers,'X-Action-Confirm':'local-dialog'}
  assert.equal((await fetch(url+'/adapter/restore',{method:'POST',headers:confirmed})).status,200)
  // Every successful gateway sync checks for a replaced Kettu build.
  assert.deepEqual(actions,['first','first','first','restore','first'])
  const trial=url+'/adapter/try', hash='a'.repeat(64)
  const attempt=extra=>fetch(trial,{method:'POST',headers:{...confirmed,...extra}})
  const consent={'X-Trial-Consent':'once','X-Trial-Hash':hash}
  for(const headers of [{},{'X-Trial-Hash':hash},{...consent,'X-Trial-Hash':'invalid'},
    {...consent,'X-Action-Confirm':''},{...consent,Origin:'https://example.org'}]) {
    assert.equal((await attempt(headers)).status,403)
  }
  assert.equal(actions.includes(hash),false)
  assert.equal((await (await attempt(consent)).json()).notice,'single attempt')
  assert.equal((await attempt({})).status,403)
  await fetch(url+'/settings',{headers,method:'POST',body:JSON.stringify({trialHash:hash,experimental:true,canTry:true})})
  assert.doesNotMatch(await readFile(join(dir,'preferences.json'),'utf8'),/trialHash|experimental|canTry/)
  assert.equal(actions.filter(x=>x===hash).length,1)
  const path=join(dir,'usage-preview.json')
  assert.equal(status.prefs.usage,true)
  assert.equal(status.prefs.android,false)
  assert.equal(status.prefs.androidUsage,false)
  assert.equal(status.prefs.androidAll,false)
  assert.equal(JSON.parse(await readFile(join(dir,'preferences.json'),'utf8')).androidAll,false)
  assert.doesNotMatch(html,/id="androidAll"|包含全部网关用量/)
  await assert.rejects(readFile(path),{code:'ENOENT'})
  await writeFile(opts.usageLog,JSON.stringify({t:new Date().toISOString(),status:200,in:33,session:'hidden'})+'\n')
  for(const usage of [true,false]) {
    const resp=await fetch(url+'/settings',{headers,method:'POST',body:JSON.stringify({usage})})
    assert.equal(resp.status,200)
    const {usageStats}=await resp.json()
    if(usage) {
      assert.doesNotMatch(JSON.stringify(usageStats),/hidden|session/)
      assert.equal(usageStats.periods[1].overall.novadesk.tokens,33)
      const chartPath=join(dir,'chart-data.json')
      // Smart mode must fall back to Kettu if the native database is missing.
      await assert.rejects(readFile(chartPath),{code:'ENOENT'})
      for(const chartMode of ['novadesk','native','novadesk']) {
        const updated=await fetch(url+'/settings',{headers,method:'POST',body:JSON.stringify({chartMode})})
        assert.equal((await updated.json()).prefs.chartMode,chartMode)
        if(chartMode==='native') await assert.rejects(readFile(chartPath),{code:'ENOENT'})
        else {
          const chart=await readFile(chartPath,'utf8')
          assert.doesNotMatch(chart,/hidden|session|records/)
          assert.equal(JSON.parse(chart).buckets[0].input,33)
        }
      }
    } else {
      assert.equal(usageStats.periods[1].overall.novadesk.tokens,33)
      await fetch(url+'/settings',{headers,method:'POST',body:JSON.stringify({chartMode:'native'})})
    }
    await assert.rejects(readFile(path),{code:'ENOENT'})
  }
  await assert.rejects(readFile(join(dir,'chart-data.json')),{code:'ENOENT'})
})

// Bun 1.4.2's node:sqlite wrapper can retain statement handles after close
// on Windows. Use the same SQLite implementation as the service under test.
async function fixtureDatabase(path) {
  const Driver=globalThis.Bun ? (await import('bun:sqlite')).Database : (await import('node:sqlite')).DatabaseSync
  return new Driver(path)
}

test('a local timer reads appended gateway and Kettu rows, remote callbacks update only the comparison',async t=>{
  const {createHash}=await import('node:crypto')
  const dir=await mkdtemp(join(tmpdir(),'novadesk-periods-'))
  const usageDb=join(dir,'usage.db'),usageLog=join(dir,'usage.jsonl'),hostsFile=join(dir,'hosts.json')
  const db=await fixtureDatabase(usageDb)
  db.exec('CREATE TABLE usage (source,session_id,model,at,input,output,reasoning,cache_read,cache_write,cache_write_1h,cost,agent_id,project,turn)')
  const id='a'.repeat(32)
  await writeFile(hostsFile,JSON.stringify({hosts:[{id,addedAt:1}]}))
  await writeFile(usageLog,'')
  let tick,calls=0
  const intervals=captureTick((fn,ms)=>{assert.equal(ms,15000);tick=fn})
  const gateway=createServer((req,res)=>{calls++;res.end('[]')})
  await new Promise(resolve=>gateway.listen(0,'127.0.0.1',resolve))
  const app=await start({dir,intervals,usageLog,usageDb,hostsFile,port:0,novadeskUrl:'127.0.0.1:'+gateway.address().port},
    {status:async()=>({state:'installed',version:'0.1.68'})})
  t.after(async()=>{await app.close();db.close();gateway.close();await rm(dir,{recursive:true,force:true})})
  await app.ready
  const url='http://127.0.0.1:'+app.port
  const headers={'X-UI-Token':(await (await fetch(url)).text()).match(/data-ui-token="([a-z0-9]+)"/)[1]}
  const get=async()=> (await (await fetch(url+'/status',{headers})).json()).usageStats
  const now=Date.now()
  const insert=db.prepare('INSERT INTO usage VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
  try { insert.run('kettu','a','neon',now,32,0,null,0,0,0,null,'agent','',1) }
  finally { insert.finalize?.() }
  await writeFile(usageLog,JSON.stringify({t:new Date(now).toISOString(),model:'demo',client_ip:'127.0.0.1',status:200,in:25})+'\n',{flag:'a'})
  await tick()
  const {devices,writtenAt}=await get()
  assert.equal(devices[0].periods[1].overall.native.tokens,32)
  assert.equal(devices[0].periods[1].overall.novadesk.tokens,25)
  const peer=createHash('sha256').update(writtenAt+'|host|'+id).digest('hex').slice(0,32)
  const to=new Date(now).setHours(24,0,0,0)
  await writeFile(join(dir,'remote-usage.json'),JSON.stringify({writtenAt,ranges:[1,7,30,90].map(days=>({
    to,from:new Date(to).setDate(new Date(to).getDate()-days),
    devices:[{peer,rows:[['demo',days,0,days]]}]
  }))}))
  let stats
  for(let i=0;i<50;i++){
    await new Promise(resolve=>setTimeout(resolve,30))
    stats=await get()
    if(stats.devices[1].periods[90].comparison) break
  }
  assert.equal(stats.writtenAt,writtenAt)
  for(const days of [1,7,30,90]) assert.equal(stats.devices[1].periods[days].comparison.total.native,days)
  assert.equal(calls,2)
})

test('upgrade revokes legacy Android defaults before the first gateway read, even on failure',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'novadesk-legacy-'))
  const file=join(dir,'preferences.json')
  const load=async()=>JSON.parse(await readFile(file,'utf8'))
  const seen=[]
  const upstream=createServer(async(req,res)=>{
    seen.push(await load())
    res.writeHead(403)
    res.end()
  })
  await new Promise(resolve=>upstream.listen(0,'127.0.0.1',resolve))
  t.after(async()=>{upstream.close();await rm(dir,{recursive:true,force:true})})
  for(const old of [{},{android:true},{android:false,androidUsage:true},{android:true,androidUsage:true,androidAll:true}]) {
    await writeFile(file,JSON.stringify({...old,syncSeconds:41,mask:false}))
    await writeFile(join(dir,'cards.json'),JSON.stringify({version:1,writtenAt:Date.now(),android:true,cards:[{}]}))
    const app=await start({dir,port:0,novadeskUrl:'127.0.0.1:'+upstream.address().port},{status:async()=>({state:'installed'})})
    try {
      await app.ready
      const saved=await load()
      assert.deepEqual(seen.shift(),saved)
      assert.equal(saved.syncSeconds,41)
      assert.equal(saved.mask,false)
      for(const k of ['android','androidUsage','androidAll']) assert.equal(saved[k],false)
    } finally { await app.close() }
  }
})

test('90-day gateway totals follow explicit Android usage consent and persist across restarts',async t=>{
  const {createHash}=await import('node:crypto')
  const dir=await mkdtemp(join(tmpdir(),'novadesk-remote-test-'))
  const usageDb=join(dir,'usage.db'), usageLog=join(dir,'usage.jsonl'), hostsFile=join(dir,'hosts.json')
  const db=await fixtureDatabase(usageDb)
  db.exec('CREATE TABLE usage (source,session_id,model,at,input,output,reasoning,cache_read,cache_write,cache_write_1h,cost,agent_id,project,turn)')
  db.close()
  const id='1'.repeat(32), ip='192.168.241.188', seed=Date.now()
  const at=seed-80*86400000, model='demo'
  await writeFile(hostsFile,JSON.stringify({hosts:[{id,addresses:[{host:ip}],addedAt:1}]}))
  await writeFile(usageLog,JSON.stringify({t:new Date(at).toISOString(),in:100,model,client_ip:ip,native_session:'remote',status:200})+'\n')
  const peer=createHash('sha256').update(seed+'|host|'+id).digest('hex').slice(0,32)
  const to=new Date(seed).setHours(24,0,0,0)
  const from=new Date(to).setDate(new Date(to).getDate()-90)
  await writeFile(join(dir,'remote-usage.json'),JSON.stringify({writtenAt:seed,from,to,
    devices:[{peer,rows:[[model,80,100,120]],overlaps:[[Math.floor(at/900000),model,1,100,0,0,0,0,40,0,0,0]]}]}))
  await writeFile(join(dir,'preferences.json'),JSON.stringify({usage:true,androidUsage:true,androidAll:false,android:false}))
  const upstream=createServer((req,res)=>res.end('[]'))
  await new Promise(resolve=>upstream.listen(0,'127.0.0.1',resolve))
  const open=()=>start({dir,port:0,usageLog,usageDb,hostsFile,novadeskUrl:'127.0.0.1:'+upstream.address().port},
    {status:async()=>({state:'installed',version:'0.1.68'})})
  let app=await open()
  t.after(async()=>{await app.close(); upstream.close(); await rm(dir,{recursive:true,force:true})})
  async function request(patch) {
    await app.ready
    const url='http://127.0.0.1:'+app.port
    const headers={'X-UI-Token':(await (await fetch(url)).text()).match(/data-ui-token="([a-z0-9]+)"/)[1]}
    return (await fetch(url+(patch?'/settings':'/status'),{headers,...(patch?{method:'POST',body:JSON.stringify(patch)}:{})})).json()
  }
  for(const patch of [undefined,{androidAll:true},{android:true},{androidUsage:true,androidAll:false},
    {android:false},{androidUsage:false}]) {
    const state=await request(patch)
    const active=patch?.androidUsage===true || patch?.android===false
    assert.equal(state.prefs.androidUsage,active)
    assert.equal(state.prefs.androidAll,active)
    if(active) {
      assert.equal(state.phoneUsage.ninety,40)
      assert.equal(state.phoneUsage.tokens,0)
    } else assert.equal(state.phoneUsage,undefined)
    assert.equal(state.usageStats.devices[1].periods[90].comparison.total.smart,120)
    const all=state.usageStats.periods[90].overall
    assert.equal(all.smart.tokens,120)
    assert.equal(all.native.tokens,80)
    assert.equal(all.novadesk.tokens,100)
    if(active) assert.equal(all.smart.tokens,state.phoneUsage.ninety+all.native.tokens)
    assert.ok(!JSON.stringify(state).includes('overlaps'))
    const chart=JSON.parse(await readFile(join(dir,'chart-data.json'),'utf8'))
    assert.equal(chart.androidUsage,active)
    assert.equal(chart.androidAll,active)
    assert.equal(chart.androidProjects,active)
    assert.equal(Object.hasOwn(state.prefs,'androidProjects'),false)
    const quotas=JSON.parse(await readFile(app.file,'utf8'))
    assert.equal(quotas.android,patch?.android===true || patch?.androidUsage===true)
    assert.deepEqual(chart.androidRest,active?[[0,40,0,0,0]]:undefined)
    assert.equal(chart.buckets[0].input,100)
    const prefs=JSON.parse(await readFile(join(dir,'preferences.json'),'utf8'))
    assert.equal(prefs.androidAll,active)
    await app.close()
    app=await open()
    const reopened=await request()
    assert.equal(reopened.prefs.androidUsage,active)
    assert.equal(reopened.prefs.android,state.prefs.android)
    if(!patch) assert.equal(reopened.prefs.android,false)
  }
})
