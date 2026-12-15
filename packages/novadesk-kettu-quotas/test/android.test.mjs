import test from 'node:test'
import assert from 'node:assert/strict'
import { androidProviders, androidQuotaFeed } from '../adapter/android.mjs'
import { snapshot, preferences } from '../lib/cards.mjs'

const now=Date.now()
const sample=(provider,user,used=20)=>({provider,user,plan:'Pro',
  windows:[{name:'7 days',used,resetsAt:new Date(now+3600000).toISOString()}]})
const data=[sample('claude','private@example.org'),sample('codex','other@example.org')]
const cards=snapshot(data,{mask:false},now).cards
const agent={id:'codex',name:'Codex',account:{email:data[1].user,label:'ChatGPT Pro'},
  limits:cards[1].limits,providers:[{id:'real',name:'Original'}]}
const original={type:'response',id:1,result:[agent]}

test('quota sharing requires a separate opt-in and only applies to Android sessions',()=>{
  assert.equal(preferences({}).android,false)
  assert.equal(snapshot(data).android,false)
  assert.equal(preferences({androidUsage:true}).android,false)
  assert.equal(preferences({android:false}).android,false)
  assert.equal(preferences({android:'true'}).android,false)
  assert.equal(snapshot(data,{android:true}).android,true)
  for(const kind of ['desktop','web','ios',undefined])
    assert.equal(androidQuotaFeed({device:{kind}}),null)
})

test('Android reuses native readings, masks email and sends no login fields or wallets',()=>{
  const malicious={...cards[0],limits:[{...cards[0].limits[0],unknown:'private detail'}],
    balances:[{amount:5,currency:'USD',label:'balance'}]}
  const result=androidProviders([agent],[malicious,cards[1]],now)
  assert.equal(result.size,1)
  const providers=result.get('codex')
  assert.equal(providers.length,1)
  assert.match(providers[0].name,/Claude/)
  assert.deepEqual(Object.keys(providers[0]),['id','name','usage'])
  assert.doesNotMatch(JSON.stringify(providers),/private|accountKey|USD|unknown/)
  assert.equal(androidProviders([{...agent,disabled:true}],cards,now).size,0)
  assert.equal(androidProviders([agent],cards,now+3600001).size,0)
  assert.equal(androidProviders([agent],snapshot([{provider:'pay',kind:'balance',balance:'$2'}]).cards,now).size,0)
})

test('Android keeps a multi-account summary when native cards cover all members',()=>{
  const pair=[data[0],sample('claude','second@example.org')]
  const agents=pair.map((item,i)=>({id:'claude-code~'+i,limits:cards[0].limits,account:{email:item.user}}))
  const result=androidProviders(agents,snapshot(pair,{mode:'both'}).cards,now)
  const extras=[...result.values()].flat()
  assert.equal(extras.length,1)
  assert.match(extras[0].id,/novadesk-pool-/)
})

test('device feed preserves messages, refreshes only changes and clears on opt-out',async t=>{
  let next,reads=0,rows=cards
  const sent=[]
  const session={device:{kind:'android'},state:'open',pendingRequests:new Map([[1,{method:'agents.list'}]]),
    toDevice:message=>sent.push(message.event.status)}
  t.mock.method(globalThis,'setTimeout',(fn,delay)=>{assert.equal(delay,15000);next=fn})
  const feed=androidQuotaFeed(session,async mobile=>{assert.equal(mobile,true);reads++;return rows})
  const unrelated={...original,id:2}
  assert.equal(feed.project(unrelated),unrelated)
  assert.equal(reads,0)
  assert.equal(feed.project(original),original)
  await Promise.resolve()
  assert.equal(sent[0].providers[0].id,'real')
  assert.equal(sent[0].providers.length,2)
  assert.equal(agent.providers.length,1)
  await next()
  assert.equal(sent.length,1)
  const event={type:'event',event:{type:'agent.status',status:{...agent,name:'Changed'}}}
  assert.equal(feed.project(event).event.status.providers.length,2)
  rows=snapshot([sample('claude',data[0].user,41)]).cards
  await next()
  assert.equal(sent.at(-1).providers[1].usage.limits[0].usedPercent,41)
  rows=[]
  await next()
  assert.equal(sent.at(-1).name,'Changed')
  assert.deepEqual(sent.at(-1).providers,agent.providers)
  feed.stop()
  const before=reads
  await next()
  assert.equal(reads,before)
})
