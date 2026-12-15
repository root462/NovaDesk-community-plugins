import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Bridge,requestId,chunks } from '../src/bridge.mjs';
import { validateConfig,Store } from '../src/store.mjs';
import { mkdtemp,stat,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
function setup(){const records=[],calls=[],sent=[];let data;const store={read:async(_,f)=>data??f,write:async(_,v)=>{data=structuredClone(v);records.push(data);}};const t3={close:async()=>{},call:async(name,args)=>{calls.push({name,args});if(name==='t3_thread_send')return {threadId:'thread',runId:'run'};if(name==='t3_thread_wait')return {runId:'run',timedOut:false,status:'completed'};return {items:[{type:'assistant_message',itemId:'answer',runId:'run',text:'hello'},{type:'assistant_message',itemId:'other',runId:'other-run',text:'private other response'},{type:'user_message',itemId:'user',runId:'run',text:'do not echo'}],hasMore:false,nextPosition:3};}};const channel={start:async()=>{},stop:async()=>{},send:async(...args)=>{sent.push(args);return 'receipt';}};const config={bindings:[{userId:'ou_owner',threadId:'thread',environmentId:''}]};const b=new Bridge({store,t3,channel,config,clock:()=>1000});b.running=true;return {b,store,t3,channel,calls,sent,records};}
const msg={id:'msg',userId:'ou_owner',chatId:'chat',text:'hi',createdAt:1000};
test('allowlist and stale events fail closed',async()=>{const {b}=setup();await b.accept({...msg,userId:'ou_unknown'});await b.accept({...msg,createdAt:-90000000});assert.equal(b.state.jobs.length,0);});
test('duplicate delivery only executes once; fixed run and no cross-thread leak',async()=>{const {b,calls,sent}=setup();await Promise.all([b.accept(msg),b.accept(msg)]);await b.tick();await b.tick();assert.equal(calls.filter(c=>c.name==='t3_thread_send').length,1);assert.equal(sent.length,1);assert.equal(sent[0][1],'hello');const send=calls.find(c=>c.name==='t3_thread_send');assert.equal(send.args.mode,'queue');assert.equal(send.args.clientRequestId,requestId('msg'));assert.equal(calls.find(c=>c.name==='t3_thread_wait').args.runId,'run');assert.equal(b.state.jobs[0].phase,'done');});
test('lost T3 response retries same request identity',async()=>{const {b,t3,calls}=setup();let once=true;const original=t3.call;t3.call=async(n,a)=>{if(n==='t3_thread_send'&&once){once=false;calls.push({name:n,args:a});throw Error();}return original(n,a);};await b.accept(msg);await b.tick();await b.tick();const sends=calls.filter(c=>c.name==='t3_thread_send');assert.equal(sends.length,2);assert.equal(sends[0].args.clientRequestId,sends[1].args.clientRequestId);});
test('uncertain outgoing message never blindly retries',async()=>{const {b,channel}=setup();let count=0;channel.send=async()=>{count++;throw Error();};await b.accept(msg);await b.tick();await b.tick();assert.equal(count,1);assert.equal(b.state.jobs[0].phase,'blocked');});
test('restart during sending blocks without another API call',async()=>{const {b,sent}=setup();b.state.jobs=[{...msg,threadId:'thread',environmentId:'',phase:'sending'}];await b.tick();assert.equal(sent.length,0);assert.equal(b.state.jobs[0].phase,'blocked');});
test('disk failure stops outbound execution',async()=>{const {b,store,calls}=setup();store.write=async()=>{throw Error();};await assert.rejects(b.accept(msg));await b.tick();assert.equal(b.running,false);assert.equal(calls.length,0);});
test('completed unrelated wait does not consume response',async()=>{const {b,t3,sent}=setup();const orig=t3.call;t3.call=(n,a)=>n==='t3_thread_wait'?{runId:'other',timedOut:false}:orig(n,a);await b.accept(msg);await b.tick();assert.equal(sent.length,0);assert.equal(b.state.jobs[0].phase,'waiting');});
test('empty and duplicate bindings rejected when enabling',()=>{assert.throws(()=>validateConfig({enabled:true}));assert.throws(()=>validateConfig({bindings:[{userId:'ou_a',threadId:'t'},{userId:'ou_b',threadId:'t'}]}));assert.equal(validateConfig({}).enabled,false);});
test('state files have private permissions',async()=>{const dir=await mkdtemp(join(tmpdir(),'bridge-test-'));try{const s=new Store(dir);await s.write('test',{secret:'x'});assert.equal((await stat(join(dir,'test.json'))).mode&0o777,0o600);assert.deepEqual(await s.read('test'),{secret:'x'});}finally{await rm(dir,{recursive:true,force:true});}});
test('chunking bounded',()=>assert.deepEqual(chunks('abcdef',2),['ab','cd','ef']));
test('emoji survives chunk boundary',()=>{const text='a'.repeat(2999)+'😀Z';const result=chunks(text);assert.equal(result[0].endsWith('😀'),true);assert.equal(result.join(''),text);});
test('old identity pending job does not starve newly bound identity',async()=>{const {b,calls}=setup();b.config.appId='new';b.config.serverName='new';b.state.jobs.push({...msg,threadId:'thread',environmentId:'',botId:'old',serverName:'old',phase:'waiting'});await b.accept({...msg,id:'new-message'});await b.tick();assert.equal(calls.filter(c=>c.name==='t3_thread_send').length,1);assert.equal(b.state.jobs[1].phase,'done');});

test('live T3 event wakes only the matching bridge run; duplicate events send once',async()=>{
  const {b,t3,store,calls,sent}=setup();
  let handlers,settled=false;
  t3.watchSettlements=async(ids,options)=>{
    assert.deepEqual(ids,['thread']);handlers=options;options.onState(true);
    await new Promise(resolve=>options.signal.addEventListener('abort',resolve,{once:true}));
  };
  const orig=t3.call;
  t3.call=(n,a)=>n==='t3_thread_wait'&&!settled
    ? (calls.push({name:n,args:a}),{runId:'run',timedOut:true})
    : orig(n,a);
  const flush=async()=>{await new Promise(resolve=>setImmediate(resolve));while(b.busy)await new Promise(resolve=>setImmediate(resolve));};
  try{
    await b.start();await flush();
    await b.accept(msg);await b.tick();await b.tick();
    assert.equal(b.status().diagnostics.t3Events,'stream');
    assert.equal(calls.filter(x=>x.name==='t3_thread_wait').length,1);
    settled=true;
    handlers.onSettled({threadId:'other',runId:'run'});
    handlers.onSettled({threadId:'thread',runId:'other'});
    await flush();assert.equal(sent.length,0);
    handlers.onSettled({threadId:'thread',runId:'run'});
    handlers.onSettled({threadId:'thread',runId:'run'});
    await flush();
    assert.equal(sent.length,1);
    assert.equal((await store.read('state',{})).jobs[0].phase,'done');
  }finally{await b.stop();}
});
test('network loss restores the old polling cadence and a lost event does not stall a run',async()=>{
  const {b,t3,sent}=setup();
  let now=1000,settled=false,handlers;
  b.clock=()=>now;
  t3.watchSettlements=async(_,options)=>{
    handlers=options;options.onState(true);
    await new Promise(resolve=>options.signal.addEventListener('abort',resolve,{once:true}));
  };
  const orig=t3.call;
  t3.call=(n,a)=>n==='t3_thread_wait'&&!settled?{runId:'run',timedOut:true}:orig(n,a);
  const flush=async()=>{await new Promise(resolve=>setImmediate(resolve));while(b.busy)await new Promise(resolve=>setImmediate(resolve));};
  try{
    await b.start();await flush();
    await b.accept(msg);await b.tick();
    settled=true;
    now+=29000;await b.tick();assert.equal(sent.length,0);
    now+=1000;await b.tick();assert.equal(sent.length,1);
    settled=false;
    await b.accept({...msg,id:'second',createdAt:now});await b.tick();
    settled=true;
    handlers.onState(false);await flush();
    assert.equal(b.status().diagnostics.t3Events,'polling');
    assert.equal(sent.length,2);
  }finally{await b.stop();}
});
