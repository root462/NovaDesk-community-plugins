import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Launcher } from '../src/launcher.mjs';
import { startServer } from '../src/server.mjs';
const prepare=async t=>{const directory=await mkdtemp(join(tmpdir(),'launcher-api-'));t.after(()=>rm(directory,{recursive:true,force:true}));return directory;};
test('missing installation blocks manual and automatic launch before spawn',async t=>{
  let calls=0;const l=new Launcher({directory:await prepare(t),inventory:async()=>({rows:[{id:'missing',installed:false,configured:true,unavailableReason:'未安装程序'}],processes:[]}),spawn:async()=>{calls++}});
  await assert.rejects(l.launch('missing'),/未安装/);await assert.rejects(l.launch('missing',{automatic:true}),/未安装/);assert.equal(calls,0);
});
test('already applied skin automatic launch avoids enable and process spawn',async t=>{
  const l=new Launcher({directory:await prepare(t),inventory:async()=>({rows:[{id:'codex-desktop',configured:true,installed:true,launch:{file:'C:\\Codex.exe',args:[]}}],processes:[]}),skin:{status:async()=>({availability:'reachable',enabled:true,phase:'applied',processRunning:true,cdpReady:true,watcherRunning:true}),enable:async()=>assert.fail('unnecessary enable')},spawn:async()=>assert.fail('unnecessary spawn')});
  assert.equal((await l.launch('codex-desktop',{automatic:true})).outcome,'already-running');
});
test('desktop launches do not inherit host flags that run Electron as Node', async t => {
  let environment;
  const launcher = new Launcher({
    directory: await prepare(t),
    inventory: async () => ({ rows: [{ id: 'vscode', installed: true, configured: true, kind: 'desktop', launch: {
      file: 'C:\\Code.exe', args: [], env: { ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: '--inspect', NODE_PATH: 'host-modules', LANG: 'zh_CN.UTF-8' },
    } }], processes: [] }),
    spawn: async (_file, _args, options) => { environment = options.env; },
  });
  await launcher.launch('vscode');
  assert.equal(environment.ELECTRON_RUN_AS_NODE, undefined);
  assert.equal(environment.NODE_OPTIONS, undefined);
  assert.equal(environment.NODE_PATH, undefined);
  assert.equal(environment.LANG, 'zh_CN.UTF-8');
});
test('local capability API rejects wrong key, cross-origin and injected commands, serves boot resources',async t=>{
  const launcher={status:async()=>({rows:[]}),save:async()=>({}),launch:async()=>assert.fail('invalid request must not launch')};
  // Ask the OS for an unused port, then use it as the server's exact Host/Origin policy.
  const {createServer}=await import('node:net');const probe=createServer();await new Promise(r=>probe.listen(0,'127.0.0.1',r));const port=probe.address().port;await new Promise(r=>probe.close(r));
  const app=await startServer({port,accessKey:'a'.repeat(64),launcher});t.after(()=>app.close());
  assert.equal((await fetch(app.url+'api/identity')).status,200);
  assert.equal((await fetch(app.url.replace('a'.repeat(64),'b'.repeat(64))+'api/identity')).status,404);
  assert.equal((await fetch(app.url+'api/identity',{headers:{Origin:'https://evil.test'}})).status,404);
  for(const file of ['boot.js','connection.js','app.js','style.css','quick.html','quick.js','quick.css','_novadesk/bridge.js'])assert.equal((await fetch(app.url+file)).status,200,file);
  const response=await fetch(app.url+'api/launch',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:'omp',command:'calc.exe'})});assert.equal(response.status,400);
  const sandbox=await fetch(app.url+'api/identity',{headers:{Origin:'null'}});assert.equal(sandbox.status,200);assert.equal(sandbox.headers.get('access-control-allow-origin'),'null');assert.match(sandbox.headers.get('content-security-policy'),new RegExp(`connect-src http://127.0.0.1:${port}/_launcher/`));assert.ok(!sandbox.headers.get('content-security-policy').includes('frame-ancestors'));
  const preflight=await fetch(app.url+'api/settings',{method:'OPTIONS',headers:{Origin:'null','Access-Control-Request-Headers':'content-type'}});assert.equal(preflight.status,204);assert.equal(preflight.headers.get('access-control-allow-origin'),'null');
});
