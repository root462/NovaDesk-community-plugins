// SPDX-FileCopyrightText: 2026 novadesk-doubao-egg contributors
// SPDX-License-Identifier: AGPL-3.0-only
import {createServer} from 'node:http';
import {join,resolve} from 'node:path';
import {openStore} from './store.mjs';
import {createNativeServices} from './services.mjs';
import {createModelHandler} from './model-api.mjs';
import {createNativePanel} from './panel.mjs';
import {createDoubaoClient} from './doubao-client.mjs';
import {ingress} from '../ingress.mjs';

export async function startNative({dir,tmpRoot=join(dir,'browser-tmp'),modelPort=43861,panelPort=43862,panelOnly=false,
 client,publicOrigin,proxyToken,bindHost,bootstrapKey,timer=true,now=Date.now,browserLoginOptions,cloudConfigPath,cloudFetch,chromeBin,firstByteBudgetMs,firstByteMs,stallMs,stallBudgetMs}){
 client=client||createDoubaoClient({chromium:chromeBin,...(firstByteMs!==undefined?{firstByteMs}:{}),...(stallMs!==undefined?{stallMs}:{})});
 // panelOnly=true 表示"不起对外模型端口"：聊天由宿主 NovaDesk 网关经 loader.fetch 进程内直连，插件只起 panel。
 // 注意：modelPort=0 仍保留原生语义 = 让 OS 随机分配端口（勿混用）。
 for(const p of [modelPort,panelPort])if(!Number.isInteger(p)||p<0||p>65535||p>0&&p<1024)throw Error('网关端口有误。');
 if(modelPort&&modelPort===panelPort)throw Error('面板与模型 API 需要不同端口。');
 const withModel = !panelOnly;
 // Validate cloud configuration before writing data or listening.
 const remote=publicOrigin?ingress({port:panelPort,publicOrigin,proxyToken}):null;
 if(proxyToken&&!remote)throw Error('云端反代凭据需要配套 HTTPS 地址。');
 // 绑定地址：云端模式永远只听回环，TLS 由反代终止，避免端口直接暴露公网。
 // 本地模式默认回环；确需局域网直连时才显式给 bindHost（此时 Host 校验仍需匹配）。
 const listenHost=remote?'127.0.0.1':(bindHost||'127.0.0.1');
 const store=await openStore({dir:resolve(dir)}),abort=new AbortController();
 let services,panel,modelServer,panelServer,tick,interval,stopping;
 const sockets=new Set();
 function listen(server,port,host='127.0.0.1'){
  server.on('connection',s=>{sockets.add(s);s.once('close',()=>sockets.delete(s));});
  server.on('clientError',(_e,s)=>s.destroy());
  server.requestTimeout=30000;server.headersTimeout=15000;server.maxHeadersCount=60;
  return new Promise((ok,bad)=>{server.once('error',bad);server.listen(port,host,()=>{server.removeListener('error',bad);ok();});});
 }
 const portOf=server=>server?.address()?.port;
 const origin=server=>'http://127.0.0.1:'+portOf(server);
 function stop(){
  if(stopping)return stopping;
  stopping=(async()=>{
   clearInterval(interval);abort.abort();services?.close();
   const listeners=[modelServer,panelServer].filter(Boolean).map(s=>new Promise(r=>s.close(r)));
   for(const socket of sockets)socket.destroy();
   try{await panel?.dispose();await tick;await Promise.all(listeners);}
   finally{client.close?.();await store.close();}
  })();return stopping;
 }
 try{
    services=await createNativeServices({store,client,now,bootstrapKey,chromeBin,...(firstByteBudgetMs!==undefined?{firstByteBudgetMs}:{}),...(stallBudgetMs!==undefined?{stallBudgetMs}:{})});
   // 只有 withModel 才起对外模型端口；否则仅面板，聊天由宿主进程内直连。
   if(withModel){
    modelServer=createServer(createModelHandler({services,shutdown:abort.signal,
     accepts:req=>req.headers.host==='127.0.0.1:'+portOf(modelServer)||!!remote?.accepts(req)}));
    await listen(modelServer,modelPort,listenHost);
   }
   panel=await createNativePanel({dir,tmpRoot,services,originForPort:()=>portOf(panelServer),modelOrigin:()=>withModel?origin(modelServer):'http://127.0.0.1:'+portOf(panelServer),publicOrigin,proxyToken,shutdown:abort.signal,
    browserLoginOptions,cloudConfigPath,cloudFetch});
   panelServer=createServer(panel.handler);
   await listen(panelServer,panelPort,listenHost);
   if(timer){interval=setInterval(()=>{if(!tick)tick=services.tick({signal:abort.signal}).catch(()=>{}).finally(()=>{tick=null;});},25000);interval.unref();}
   return {services,stop,modelOrigin:withModel?origin(modelServer):null,panelOrigin:origin(panelServer),modelPort:withModel?portOf(modelServer):0,panelPort:portOf(panelServer)};
 }catch(e){await stop();throw e;}
}
