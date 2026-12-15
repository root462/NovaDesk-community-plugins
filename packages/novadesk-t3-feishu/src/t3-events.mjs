const protocol='2026-07-28';
const name='thread.run_settled';
const subscription=1;
const maxFrame=128*1024;

export async function streamT3Settlements(url,threadIds,{signal,onState,onSettled,fetcher=fetch,idleMs=20000}){
  const connection=new AbortController();
  const stop=()=>connection.abort(signal.reason);
  if(signal.aborted)stop();
  else signal.addEventListener('abort',stop,{once:true});
  let idle,reader,active=false;
  const touch=()=>{clearTimeout(idle);idle=setTimeout(()=>connection.abort(),idleMs);idle.unref?.();};
  try{
    touch();
    const response=await fetcher(url,{
      method:'POST',redirect:'error',signal:connection.signal,
      headers:{'content-type':'application/json',accept:'application/json, text/event-stream','mcp-protocol-version':protocol,'mcp-method':'events/stream','mcp-name':name},
      body:JSON.stringify({jsonrpc:'2.0',id:subscription,method:'events/stream',params:{
        name,arguments:{threadIds},cursor:null,heartbeatMs:5000,
        _meta:{
          'io.modelcontextprotocol/protocolVersion':protocol,
          'io.modelcontextprotocol/clientCapabilities':{extensions:{'io.modelcontextprotocol/events':{}}},
          'io.modelcontextprotocol/clientInfo':{name:'novadesk-t3-feishu',version:'0.2.0'}
        }
      }})
    });
    reader=response.body?.getReader();
    if(!response.ok||!response.headers.get('content-type')?.toLowerCase().startsWith('text/event-stream')||!reader)throw new Error('T3 events unavailable');
    const decoder=new TextDecoder();
    const allowed=new Set(threadIds);
    let pending='',data=[],length=0;
    for(;;){
      const {value,done}=await reader.read();
      if(done)break;
      pending+=decoder.decode(value,{stream:true});
      for(let i;(i=pending.indexOf('\n'))!==-1;){
        const line=pending.slice(0,i).replace(/\r$/,'');pending=pending.slice(i+1);
        if(line===''){
          if(!data.length)continue;
          const msg=JSON.parse(data.join('\n'));data=[];length=0;
          const p=msg?.params;
          if(msg?.error)throw new Error('T3 events refused');
          if(msg?.jsonrpc!=='2.0'||p?._meta?.['io.modelcontextprotocol/subscriptionId']!==subscription)continue;
          if(msg.method==='notifications/events/terminated')return;
          if(msg.method==='notifications/events/active'){
            active=true;touch();onState(true);
          }else if(active&&msg.method==='notifications/events/heartbeat'){
            touch();
          }else if(active&&msg.method==='notifications/events/event'){
            touch();
            if(p.name===name&&p.data?.type===name&&allowed.has(p.data.threadId)&&typeof p.data.runId==='string'&&p.data.runId){
              onSettled({threadId:p.data.threadId,runId:p.data.runId});
            }
          }
        }else if(line.startsWith('data:')){
          length+=line.length;
          if(length>maxFrame)throw new Error('T3 event too large');
          data.push(line.slice(5).replace(/^ /,''));
        }
      }
      if(pending.length>maxFrame)throw new Error('T3 event too large');
    }
  }finally{
    clearTimeout(idle);signal.removeEventListener('abort',stop);
    connection.abort();
    await reader?.cancel().catch(()=>{});
    if(active)onState(false);
  }
}
