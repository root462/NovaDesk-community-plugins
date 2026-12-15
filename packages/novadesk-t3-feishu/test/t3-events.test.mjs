import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { streamT3Settlements } from '../src/t3-events.mjs';

const name='thread.run_settled';
const frame=(kind,params={},id=1)=>JSON.stringify({
  jsonrpc:'2.0',method:'notifications/events/'+kind,
  params:{...params,_meta:{'io.modelcontextprotocol/subscriptionId':id}}
});
const settled=(threadId,runId)=>({name,data:{type:name,threadId,runId}});
test('local MCP streaming request consumes split SSE frames and only the requested thread',async()=>{
  const received=[],states=[];
  let request;
  const server=createServer(async(req,res)=>{
    let body='';
    for await(const part of req)body+=part;
    request={url:req.url,headers:req.headers,body:JSON.parse(body)};
    res.writeHead(200,{'content-type':'text/event-stream'});
    const good=frame('event',settled('bound','right'));
    for(const m of [frame('event',settled('bound','too-early')),frame('active'),frame('heartbeat'),frame('event',settled('outside','wrong')),frame('event',settled('bound','wrong-subscription'),2)])res.write('data: '+m+'\r\n\r\n');
    res.write('data: '+good.slice(0,40));
    setImmediate(()=>res.end(good.slice(40)+'\r\n\r\ndata: '+frame('terminated')+'\r\n\r\n'));
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  try{
    await streamT3Settlements(new URL('http://127.0.0.1:'+server.address().port+'/mcp/T3'),['bound'],{
      signal:new AbortController().signal,onState:v=>states.push(v),onSettled:v=>received.push(v)
    });
    assert.equal(request.url,'/mcp/T3');
    assert.equal(request.headers['mcp-protocol-version'],'2026-07-28');
    assert.equal(request.headers['mcp-method'],'events/stream');
    assert.equal(request.headers.authorization,undefined);
    assert.deepEqual(request.body.params.arguments,{threadIds:['bound']});
    assert.deepEqual(received,[{threadId:'bound',runId:'right'}]);
    assert.deepEqual(states,[true,false]);
  }finally{
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
  }
});
test('a normal JSON response from an older proxy never enables event mode',async()=>{
  await assert.rejects(streamT3Settlements(new URL('http://127.0.0.1/'),['bound'],{
    signal:new AbortController().signal,fetcher:async()=>Response.json({error:{code:-32601}}),
    onState:()=>assert.fail('event mode must stay off'),onSettled:()=>assert.fail()
  }));
});
