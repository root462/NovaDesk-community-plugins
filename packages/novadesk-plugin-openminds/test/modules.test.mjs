import test from 'node:test'
import assert from 'node:assert/strict'
import manifest from '../package.json' with { type: 'json' }
import plugin, { server } from '../index.mjs'
import { fetchProfile, refreshTokens, createSessionManager } from '../lib/session.mjs'
import { syncAccountKeys, resolveKeyForModel } from '../lib/keys.mjs'
import { buildModelEntry, discoverModels } from '../lib/models.mjs'
import { buildUsageResult } from '../lib/usage.mjs'
import { createCheckinRunner, claimed, done, failed, ineligible, inactive } from '../lib/checkin.mjs'

const res = (json, status = 200) => new Response(JSON.stringify(json), { status, headers: { 'content-type': 'application/json' } })

test('pure NovaDesk manifest and default entrypoint contract', async () => {
  assert.equal(manifest.name, 'novadesk-plugin-openminds')
  assert.equal(manifest.main, './index.mjs'); assert.equal(manifest.exports, './index.mjs')
  assert.equal(manifest.novadesk.name, 'OpenMinds'); assert.ok(manifest.novadesk.summary.zh); assert.ok(manifest.novadesk.summary.en)
  assert.ok(manifest.novadesk.icon); assert.equal(manifest.novadesk.maxConcurrency, 2); assert.equal(manifest.novadesk.options.autoCreateKeys, true)
  assert.deepEqual(plugin, { id: 'openminds', server }); assert.equal(typeof server, 'function')
})

test('config preserves overrides', async () => {
 const cfg={provider:{openminds:{name:'Mine',models:{'gpt-6.1-sol':{name:'Override'}}}}}
 await (await server({client:{}})).config(cfg)
 const p=cfg.provider.openminds
 assert.equal(p.npm,'@ai-sdk/openai'); assert.equal(p.api,'https://openminds.one/v1'); assert.equal(p.name,'Mine')
 assert.equal(p.models['gpt-6.1-sol'].name,'Override'); assert.ok(p.models['gpt-6-astra'])
})

test('profile and refresh validate auth and response strictly',async()=>{
 const p=await fetchProfile('tok',{fetchImpl:async()=>res({code:0,data:{id:7,email:'a@b',balance:'2'}})})
 assert.equal(p.userId,'7'); assert.equal(p.balance,2)
 await assert.rejects(fetchProfile('bad',{fetchImpl:async()=>res({},401)}),e=>e.kind==='auth')
 for(const data of [{access_token:'a',expires_in:10},{refresh_token:'r',expires_in:10},{access_token:'a',refresh_token:'r',expires_in:0}]) await assert.rejects(refreshTokens('r',{fetchImpl:async()=>res({code:0,data})}))
})

test('session refresh single-flight, rotated token persistence retry, and 401 retry',async()=>{
 let n=0, sets=0; const client={auth:{set:async()=>{if(++sets===1) throw Error('temporary')}}}
 const manager=createSessionManager(client,{fetchImpl:async()=>{n++; await new Promise(r=>setTimeout(r,10)); return res({code:0,data:{access_token:'new',refresh_token:'rotated',expires_in:3600}})},refreshBufferMs:0})
 const {normalizeAuth}=await import('../lib/session.mjs'); const get=()=>normalizeAuth({type:'oauth',access:'old',refresh:'r',expires:1,metadata:{authMode:'session',userId:'u'}})
 const [a,b]=await Promise.all([manager.ensureFresh(get()),manager.ensureFresh(get())])
 assert.equal(n,1); assert.equal(a.auth.refreshToken,'rotated'); assert.equal(b.auth.refreshToken,'rotated'); assert.ok(sets>=1)
 let calls=0; const {OpenMindsError}=await import('../lib/http.mjs')
 const m=createSessionManager({auth:{set:async()=>{}}},{fetchImpl:async()=>res({code:0,data:{access_token:'newer',refresh_token:'r2',expires_in:3600}}),refreshBufferMs:0})
 const outcome=await m.run(()=>({type:'oauth',access:'old',refresh:'r',expires:Date.now()+3600_000,metadata:{authMode:'session',userId:'u'}}),async auth=>{calls++;if(calls===1)throw new OpenMindsError('401',{kind:'auth'});return auth.accessToken})
 assert.equal(calls,2); assert.equal(outcome.result,'newer')
})

test('key creation requires complete empty group; disabled existing key blocks creation',async()=>{
 const calls=[]; const f=async(url,init={})=>{calls.push([url,init.method||'GET']);if(url.endsWith('/groups/available'))return res({code:0,data:[{id:1,name:'Main'}]});if(url.includes('/keys?page='))return res({code:0,data:{items:[],total:0}});return res({code:0,data:{id:2,key:'sk-new',group_id:1}})}
 const out=await syncAccountKeys('t',{allowCreate:true,fetchImpl:f});assert.equal(out.groupKeys['1'],'sk-new');assert.equal(calls.filter(x=>x[1]==='POST').length,1)
 const incomplete=async(url)=>url.endsWith('/groups/available')?res({code:0,data:[{id:1,name:'A'}]}):url.includes('/keys?page=')?res({code:0,data:{items:[],total:500}}):res({code:0,data:{id:2,key:'sk-no'}})
 const before=calls.filter(x=>x[1]==='POST').length;await syncAccountKeys('t',{allowCreate:true,fetchImpl:incomplete});assert.equal(calls.filter(x=>x[1]==='POST').length,before)
 const disabled=async(url)=>url.endsWith('/groups/available')?res({code:0,data:[{id:1,name:'A'}]}):res({code:0,data:{items:[{id:2,group_id:1,key:'sk-disabled',status:0}],total:1}})
 const d=await syncAccountKeys('t',{allowCreate:true,fetchImpl:disabled});assert.deepEqual(d.groupKeys,{})
})

test('model routing and discovery metadata, failures',async()=>{
 const auth={groupKeys:{a:'sk-a',astra:'sk-astra'},modelGroupMap:{'gpt-6.1-sol':'a'},metadata:{groupNames:{astra:'Astra'}}}
 assert.equal(resolveKeyForModel(auth,'gpt-6-astra'),'sk-astra');assert.equal(resolveKeyForModel(auth,'gpt-6.1-sol'),'sk-a')
 const d=await discoverModels({g:'sk-g'},'',{fetchImpl:async()=>res({data:[{id:'gpt-6.1-sol'},{id:'gpt-6-astra'},{id:'gpt-image-1'},{id:'unknown'}]})})
 assert.deepEqual(Object.keys(d.models).sort(),['gpt-6-astra','gpt-6.1-sol','unknown']);assert.deepEqual(d.models['gpt-6.1-sol'].limit,{context:1050000,output:128000});assert.equal(d.models.unknown.capabilities.reasoning,false);assert.deepEqual(d.models.unknown.limit,{context:128000,output:32768})
 assert.equal(await discoverModels({g:'k'},'',{fetchImpl:async()=>{throw Error('offline')}}),null)
 assert.equal(buildModelEntry('unknown').capabilities.reasoning,false)
})

test('NovaDesk-native usage card schema',()=>{
 const u=buildUsageResult({profile:{balance:12.34,dedicatedBalance:4},stats:{todayActualCost:1,todayRequests:2},claimStatus:{available:2,targetUsd:3,claimedAmount:1,astra:{balance:4,used:2,limit:6}}})
 assert.equal(u.balance,'12.34 USD');assert.equal(u.signIn,'kept')
 const ordinary=u.windows.find(w=>w.name==='普通余额'), astra=u.windows.find(w=>w.name==='Astra 专属额度'),daily=u.windows.find(w=>w.name==='每日领取'),spend=u.windows.find(w=>w.name==='今日消费')
 assert.deepEqual(ordinary.notModels,['gpt-6-astra']);assert.deepEqual(astra.models,['gpt-6-astra'])
 assert.ok(['name','used','amount','limit','unit','display','balance','models'].every(k=>Object.hasOwn(astra,k)))
 assert.equal(daily.used,33.33);assert.equal(daily.amount,1);assert.equal(daily.limit,3);assert.equal(spend.aside,true)
})

test('check-in results use NovaDesk schema and preserve preflight/postflight and single-flight',async()=>{
 const midnight=/^\d{4}-\d{2}-\d{2}T00:00:00\+08:00$/
 for(const r of [claimed(1,'ok'),done(1,'done')])assert.match(r.until,midnight)
 for(const r of [failed('no'),ineligible('no'),inactive('no')])assert.equal(Object.hasOwn(r,'until'),false)
 const calls=[];let statuses=0
 const f=async(url,init={})=>{calls.push([url,init.method||'GET']);if(url.endsWith('/claim/api/status')){statuses++;return res({enabled:true,claimed_today:statuses>1,available:5,claimed_amount:1})}return res({amount:1})}
 const runner=createCheckinRunner({fetchImpl:f});const [a,b]=await Promise.all([runner.runCheckin('token',{accountKey:'same'}),runner.runCheckin('token',{accountKey:'same'})])
 assert.equal(a.outcome,'claimed');assert.deepEqual(b,a);assert.equal(calls.filter(c=>c[1]==='POST').length,1);assert.equal(statuses,2)
 for(const [status,outcome] of [[{enabled:false,claimed_today:false,available:5},'inactive'],[{enabled:true,claimed_today:true,claimed_amount:2,available:3},'done'],[{enabled:true,claimed_today:false,available:0},'failed']]){
  let posted=0;const x=createCheckinRunner({fetchImpl:async(url)=>{if(url.endsWith('/claim/api/status'))return res(status);posted++;return res({})}})
  const result=await x.runCheckin('x');assert.equal(result.outcome,outcome);assert.equal(posted,0)
  if(outcome==='done')assert.match(result.until,midnight)
 }
})
