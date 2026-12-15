import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { desktopSession, safeLaunchSpec } from '../src/system.mjs';
import { parseAgents, mappings, pluginSkinState } from '../src/discovery.mjs';
import { connectionFor, claimSession, validateSettings } from '../src/storage.mjs';
import { Launcher, cliLaunchArgs } from '../src/launcher.mjs';
import { SkinBridge } from '../src/skin.mjs';
const temporary = async t => { const dir = await mkdtemp(join(tmpdir(), 'novadesk-launcher-test-')); t.after(() => rm(dir, {recursive:true,force:true})); return dir; };
const row = { id:'omp', name:'omp', kind:'cli', configured:true, installed:true, running:false, launch:{file:'C:\\Program Files\\omp\\omp.exe',args:[]} };
const session = {id:'123-abcd',pid:123,startedAt:'2026-12-12T00:00:00Z'};
const inventory = async () => ({ rows:[structuredClone(row)], processes:[], supportedCount:1 });
const noSkin = {status:async()=>({availability:'absent',enabled:false})};
test('official text discovery includes configured and unavailable agents without model/config writes', () => {
  const parsed = parseAgents('  Claude Code       provider/model  · effort high   ~\\.claude\\settings.json\n  Tuanjie Cowork    provider/model  ~\\.codely\\settings.json\n  Gemini CLI       not detected\n  Antigravity CLI  CLI not found   ~\\.gemini\\settings.json');
  assert.equal(parsed.length,4); assert.equal(parsed[0].configured,true); assert.equal(parsed[2].configured,false); assert.equal(parsed[3].configured,false);
  for(const name of ['VS Code','omp','ZCode','WorkBuddy AI','Tuanjie Cowork','DeepSeek Harness']) assert.ok(mappings[name],name);
  assert.equal(mappings.Codex.id,'codex-cli');
});
test('desktop session requires actual gui ancestor, excludes transient plugin CLI host and unrelated desktop', () => {
  const p=[{ProcessId:1,ParentProcessId:0,Name:'novadesk.exe',CommandLine:'"C:\\novadesk.exe" gui masking',Started:'start'},{ProcessId:2,ParentProcessId:1,Name:'novadesk-bun.exe'},{ProcessId:3,ParentProcessId:2,Name:'node.exe'}];
  assert.equal(desktopSession(p,3).pid,1);assert.equal(desktopSession([...p,{ProcessId:4,ParentProcessId:0,Name:'novadesk.exe',CommandLine:'novadesk plugin list --json',Started:'later'},{ProcessId:5,ParentProcessId:4,Name:'novadesk-bun.exe'}],5),null);
  assert.equal(desktopSession(p,99),null);
});
test('credential publication is persistent and concurrent writers share one random key',async t=>{
  const directory=await temporary(t); const values=await Promise.all(Array.from({length:6},()=>connectionFor({port:47824,directory})));
  assert.equal(new Set(values.map(x=>x.accessKey)).size,1);assert.match(values[0].accessKey,/^[a-f0-9]{64}$/);assert.ok(!values[0].url.includes(directory));
  await writeFile(join(directory,'connection-47824.json'),JSON.stringify({schemaVersion:1,accessKey:'../evil'}));await assert.rejects(connectionFor({directory}),/凭据损坏/);
});
test('session claim atomic once, separate desktop sessions execute independently',async t=>{
  const d=await temporary(t);const claims=await Promise.all(Array.from({length:5},()=>claimSession(d,session)));assert.equal(claims.filter(Boolean).length,1);assert.equal(await claimSession(d,{...session,id:'124-abcd'}),true);assert.equal(await claimSession(d,null),false);
});
test('only settings allowlist accepts IDs, never command text',()=>{assert.throws(()=>validateSettings({autostart:['omp'],command:'calc.exe'}));assert.throws(()=>validateSettings({autostart:['omp;calc']}));assert.deepEqual(validateSettings({autostart:['omp','omp']}).autostart,['omp']);});
test('CLI invocation is fixed PowerShell -File with base64 JSON argument arrays; no shell interpolation',()=>{
  const args=cliLaunchArgs({...row,launch:{file:'C:\\Space $x\\omp.exe',args:['$(never-execute)','&literal']}},'C:\\receipts\\omp.json','C:\\plugin\\terminal.ps1');
  assert.equal(args[args.indexOf('-File')+1],'C:\\plugin\\terminal.ps1');const payload=JSON.parse(Buffer.from(args.at(-1),'base64').toString());assert.deepEqual(payload.args,['$(never-execute)','&literal']);assert.equal(payload.file,'C:\\Space $x\\omp.exe');assert.throws(()=>safeLaunchSpec({file:'cmd.cmd',args:[]}));
});
test('autostart launch guard skips null session and runs selected agent only once for same desktop',async t=>{
  const directory=await temporary(t);let calls=0;const l=new Launcher({directory,inventory,skin:noSkin,spawn:async()=>{calls++;return 1},commandPaths:async()=>[]});await l.save({autostart:['omp']});await l.autostart(null);assert.equal(calls,0);await Promise.all([l.autostart(session),l.autostart(session)]);assert.equal(calls,1);assert.equal((await l.autostart(session)).phase,'already-handled');
});
test('overlapping start rejected and terminal arguments never contain unencoded launch strings',async t=>{
  const directory=await temporary(t);let release;const blocker=new Promise(r=>release=r);let captured;const l=new Launcher({directory,inventory,skin:noSkin,spawn:async(file,args)=>{captured={file,args};await blocker;return 10},commandPaths:async()=>['C:\\wt.exe']});const p=l.launch('omp');await assert.rejects(l.launch('omp'),/正在启动/);release();await p;assert.equal(captured.file,'C:\\wt.exe');assert.ok(captured.args.includes('-Spec'));assert.ok(!captured.args.includes(row.launch.file));
});
test('skin-enabled Codex never falls through to plain launch; automatic restart token not exposed',async t=>{
  const directory=await temporary(t);const desktop={...row,id:'codex-desktop',kind:'desktop'};let calls=0;let enableArgs;const l=new Launcher({directory,inventory:async()=>({rows:[desktop],processes:[]}),skin:{status:async()=>({availability:'reachable',enabled:true}),enable:async a=>{enableArgs=a;return{outcome:'restart-required',restartToken:'secret'}}},spawn:async()=>{calls++}});const auto=await l.launch('codex-desktop',{automatic:true});assert.equal(auto.outcome,'restart-required');assert.equal(auto.restartToken,undefined);assert.equal(calls,0);assert.deepEqual(enableArgs,{});await assert.rejects(l.launch('codex-desktop',{restartToken:'secret'}),/确认已失效/);
  const manual=await l.launch('codex-desktop');assert.equal(manual.restartToken,'secret');await l.launch('codex-desktop',{restartToken:'secret'});assert.deepEqual(enableArgs,{restartToken:'secret'});
});
test('unreachable installed skin prevents unthemed Codex; absent permits normal desktop start',async t=>{
  const directory=await temporary(t);let calls=0;let availability='unreachable';const l=new Launcher({directory,inventory:async()=>({rows:[{...row,id:'codex-desktop',kind:'desktop'}],processes:[]}),skin:{status:async()=>({availability,message:'服务不可达'})},spawn:async()=>{calls++}});await assert.rejects(l.launch('codex-desktop'),/不可达/);assert.equal(calls,0);availability='absent';await l.launch('codex-desktop');assert.equal(calls,1);
});
test('skin credentials not forwarded to redirect/remote URL; no arbitrary credential origin accepted',async t=>{
  const directory=await temporary(t),credentialFile=join(directory,'skin.json');await writeFile(credentialFile,JSON.stringify({schemaVersion:1,accessKey:'a'.repeat(64),url:'https://evil.test'}));let request;const b=new SkinBridge({credentialFile,getPlugins:async()=>({plugins:[]}),fetcher:async(url,options)=>{request={url:String(url),options};return{ok:true,json:async()=>({enabled:true})}}});await b.status();assert.equal(new URL(request.url).origin,'http://127.0.0.1:47823');assert.equal(request.options.redirect,'error');assert.equal(pluginSkinState({plugins:[{spec:'github:owner/codex-dreamskin-novadesk',off:true}]}),'disabled');
});
test('PowerShell UTF-8 BOM receipt remains readable and detects the owned terminal process',async t=>{
  const directory=await temporary(t);
  await writeFile(join(directory,'launch-omp.json'),'\uFEFF'+JSON.stringify({status:'running',pid:456,started:'same'}));
  const l=new Launcher({directory,inventory:async()=>({rows:[structuredClone(row)],processes:[{ProcessId:456,Started:'same'}],supportedCount:1}),skin:noSkin});
  assert.equal((await l.status()).rows[0].running,true);
});
test('credential reads reject directory junctions before following their contents',async t=>{
  const directory=await temporary(t),target=join(directory,'target'),linked=join(directory,'linked');
  const {mkdir}=await import('node:fs/promises');await mkdir(target);await writeFile(join(target,'connection-47824.json'),JSON.stringify({schemaVersion:1,accessKey:'a'.repeat(64)}));
  await symlink(target,linked,process.platform==='win32'?'junction':'dir');
  const {readJson}=await import('../src/storage.mjs');await assert.rejects(readJson(join(linked,'connection-47824.json')),/符号链接/);
});
