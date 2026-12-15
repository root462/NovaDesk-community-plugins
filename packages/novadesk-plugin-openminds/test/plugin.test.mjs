import test from 'node:test'
import assert from 'node:assert/strict'
import { createOpenMindsServer } from '../index.mjs'
const res=(j,s=200)=>new Response(JSON.stringify(j),{status:s,headers:{'content-type':'application/json'}})

const makePlugin = (deps={}, options={}) => createOpenMindsServer(deps)({client:{}},options)

test('browser OAuth captures/hydrates and closes browser on success and failure',async()=>{
 let closed=0;const plugin=await makePlugin({openBrowser:async()=>({waitForSession:async()=>({accessToken:'access',refreshToken:'refresh'}),close:async()=>{closed++}}),fetchImpl:async url=>{url=String(url);if(url.endsWith('/auth/me'))return res({code:0,data:{id:4,email:'user@example.test'}});if(url.endsWith('/groups/available'))return res({code:0,data:[]});if(url.includes('/keys?page='))return res({code:0,data:{items:[],total:0}});return res({data:[]})}})
 const flow=await plugin.auth.methods[0].authorize({});const result=await flow.callback()
 assert.equal(result.type,'success');assert.equal(result.access,'access');assert.equal(result.metadata.email,'user@example.test');assert.equal(closed,1)
 const broken=await makePlugin({openBrowser:async()=>({waitForSession:async()=>{throw Error('failure')},close:async()=>{closed++}})})
 const f=await broken.auth.methods[0].authorize({});assert.equal((await f.callback()).type,'failed');assert.equal(closed,2)
})

test('autoCreateKeys false suppresses POST key creation during sign-in',async()=>{
 const calls=[];const plugin=await makePlugin({fetchImpl:async(url,init={})=>{url=String(url);calls.push([url,init.method||'GET']);if(url.endsWith('/auth/me'))return res({code:0,data:{id:9,email:'x@y'}});if(url.endsWith('/groups/available'))return res({code:0,data:[{id:1,name:'Main'}]});if(url.includes('/keys?page='))return res({code:0,data:{items:[],total:0}});return res({data:[]})}},{autoCreateKeys:false})
 const result=await plugin.auth.methods[1].authorize({accessToken:'token'});assert.equal(result.type,'success');assert.equal(calls.some(([,method])=>method==='POST'),false)
})

test('web token login refreshes expired token before profile validation',async()=>{
 const urls=[];const plugin=await makePlugin({fetchImpl:async(url,init={})=>{url=String(url);urls.push([url,init.method]);if(url.endsWith('/auth/me')){if(init.headers.Authorization==='Bearer old')return res({},401);return res({code:0,data:{id:9,email:'x@y'}})}if(url.endsWith('/auth/refresh'))return res({code:0,data:{access_token:'fresh',refresh_token:'rotated',expires_in:3600}});if(url.endsWith('/groups/available'))return res({code:0,data:[]});if(url.includes('/keys?page='))return res({code:0,data:{items:[],total:0}});return res({data:[]})}})
 const result=await plugin.auth.methods[1].authorize({accessToken:'old',refreshToken:'r'});assert.equal(result.type,'success');assert.equal(result.key,'fresh');assert.ok(urls.some(([u])=>u.endsWith('/auth/refresh')))
})

test('multi-group auth loader routes Authorization based on model',async()=>{
 let captured;const plugin=await makePlugin({fetchImpl:async(input,init)=>{captured=init;return new Response('ok')}})
 const loaded=await plugin.auth.loader(async()=>({access:'session',metadata:{authMode:'session',apiKey:'sk-default',groupKeys:{main:'sk-main',astra:'sk-astra'},modelGroupMap:{'gpt-6.1-sol':'main'},groupNames:{astra:'Astra'}}}))
 await loaded.fetch('https://openminds.one/v1/chat/completions',{method:'POST',body:JSON.stringify({model:'gpt-6-astra'}),headers:{Authorization:'Bearer old'}});assert.equal(captured.headers.get('Authorization'),'Bearer sk-astra')
 await loaded.fetch('https://openminds.one/v1/chat/completions',{method:'POST',body:JSON.stringify({model:'gpt-6.1-sol'}),headers:{}});assert.equal(captured.headers.get('Authorization'),'Bearer sk-main')
})

test('usage preserves kept sign-in for 403 and transient failures',async()=>{
 const forbidden=await makePlugin({fetchImpl:async()=>res({message:'account restricted'},403)});const transient=await makePlugin({fetchImpl:async()=>{throw Error('offline')}})
 assert.equal((await forbidden.auth.usage(async()=>({access:'x',refresh:'',metadata:{authMode:'session'}}))).signIn,'kept')
 assert.equal((await transient.auth.usage(async()=>({access:'x',metadata:{authMode:'session'}}))).signIn,'kept')
})

test('multi-group auth loader handles Uint8Array and Request bodies',async()=>{
 let captured;const plugin=await makePlugin({fetchImpl:async(input,init)=>{captured=init;return new Response('ok')}})
 const loaded=await plugin.auth.loader(async()=>({access:'session',metadata:{authMode:'session',apiKey:'sk-default',groupKeys:{main:'sk-main',astra:'sk-astra'},modelGroupMap:{'gpt-6.1-sol':'main'},groupNames:{astra:'Astra'}}}))
 await loaded.fetch('https://openminds.one/v1/responses',{method:'POST',body:new TextEncoder().encode(JSON.stringify({model:'gpt-6-astra'})),headers:{}});assert.equal(captured.headers.get('Authorization'),'Bearer sk-astra')
 const req=new Request('https://openminds.one/v1/responses',{method:'POST',body:JSON.stringify({model:'gpt-6-astra'}),headers:{'content-type':'application/json'}})
 await loaded.fetch(req);assert.equal(captured.headers.get('Authorization'),'Bearer sk-astra')
})

test('incomplete pagination with larger total never posts key creation',async()=>{
 const {syncAccountKeys}=await import('../lib/keys.mjs');let posted=false
 const fetchImpl=async(url,init={})=>{url=String(url);if(init.method==='POST'){posted=true;return res({code:0,data:{id:99,key:'sk-created',group_id:2}})}if(url.endsWith('/groups/available'))return res({code:0,data:[{id:1,name:'Main'},{id:2,name:'Astra'}]});if(url.includes('page=1'))return res({code:0,data:{items:[{id:10,name:'k1',key:'sk-1',group_id:1,active:true}],total:5}});return res({code:0,data:{items:[],total:5}})}
 const synced=await syncAccountKeys('tok',{allowCreate:true,fetchImpl});assert.equal(posted,false);assert.equal(synced.groupKeys['1'],'sk-1');assert.equal(synced.groupKeys['2'],undefined)
})

test('discoverModels preserves deterministic group order across concurrent responses',async()=>{
 const {discoverModels}=await import('../lib/models.mjs');const fetchImpl=async(_url,init={})=>{if(init.headers?.Authorization==='Bearer sk-first')await new Promise(r=>setTimeout(r,30));return res({data:[{id:'gpt-6.1-sol'}]})}
 const result=await discoverModels({g1:'sk-first',g2:'sk-second'},'',{fetchImpl});assert.equal(result.modelGroupMap['gpt-6.1-sol'],'g1')
})
