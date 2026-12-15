import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, writeFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { archive, prepare, sha } from '../adapter/archive.mjs'
import { discover } from '../adapter/structure.mjs'
import { manager, replaceArchive } from '../adapter/manage.mjs'

// Synthetic bundles deliberately use unrelated filenames and local symbols.
const paths={
  main:'out/main/head.js',preload:'out/preload/front.js',remote:'out/main/chunks/link.js',
  usage:'out/renderer/new/metrics.js',plans:'out/renderer/new/helpers.js',
}
function fixture(version='1.23.456') {
  return {
    'package.json':JSON.stringify({name:'kettu',productName:'Kettu',version,main:paths.main}),
    [paths.main]:`
      register('settings:get', 0, () => preferences.get());
      register('settings:update', 1, update);`,
    [paths.preload]:`
      const view={settings:{get:()=>ask('settings:get'),update:p=>ask('settings:update',p)},
        devices:{restart:()=>ask('device-host:restart')}};
      runtime.contextBridge.exposeInMainWorld('kettu',view);`,
    [paths.remote]:`
      class PairedSession {
        device;state='open';pendingRequests=new Map()
        start(sock) {
          this.server.clearStaleFocusedSessions(this.device.id)
          this.welcome(sock,null)
          pipe.onMessage(packet=>{this.fromHost(packet); this.toDevice(packet)})
        }
        track(id,method){this.pendingRequests.set(id,{method})}
        fromHost(){} toDevice(){} welcome(){}
        end(){this.state='closed'}
      }`,
    [paths.usage]:`
      import { aggregate as collect } from './helpers.js'
      function Display({used}){
        const hosts=getHosts(), time=clock(), env=read(), busy=current()
        UI.useState([]); UI.useEffect(()=>{}); UI.useRef(null)
        const { limitsOff: off, cards: visible, unreported: absent } = collect(hosts,env,used,busy,time);
        return visible.map(item=>[item.rings.some(w=>w.limit.resetsAt<=time),hosts.length,'plan-limits-title'])
      }`,
    [paths.plans]:`
      function toRings(limits,time){
        return limits.map(limit=>({limit,percent:limit.usedPercent,level:'ok',reached:limit.resetsAt<=time}))
      }
      function list(hosts,env,used,busy,time){
        const cards=[]
        for(const {agents,hostId} of hosts) cards.push({hostId,rings:toRings(agents,time)})
        return {cards,unreported:[],limitsOff:[]}
      }
      export {list as aggregate}`,
  }
}

function pack(files) {
  const tree={files:{}}, contents=[]
  let offset=0
  for(const [path,text] of Object.entries(files)) {
    const names=path.split('/'), leaf=names.pop(), data=Buffer.from(text), hash=sha(data)
    let dir=tree
    for (const n of names) dir=dir.files[n]??={files:{}}
    dir.files[leaf]={size:data.length,offset:String(offset),integrity:{
      algorithm:'SHA256',hash,blockSize:4194304,blocks:[hash]}}
    offset+=data.length
    contents.push(data)
  }
  const json=Buffer.from(JSON.stringify(tree)), head=Buffer.alloc(16+4*Math.ceil(json.length/4))
  ;[4,head.length-8,head.length-12,json.length].forEach((value,i)=>head.writeUInt32LE(value,i*4))
  json.copy(head,16)
  return Buffer.concat([head,...contents])
}

test('an exact structural match never authorizes an unknown hash, even for a listed version',()=>{
  for(const version of ['1.23.456','0.1.65','0.1.67','0.1.68','0.1.69','0.1.70','0.1.71']) {
    const files=fixture(version), raw=pack(files)
    assert.deepEqual(discover(new Map(Object.entries(files)),paths.main).paths,paths)
    assert.throws(()=>prepare(raw),err=>err.message.includes('暂不支持 Kettu '+version) &&
      err.message.includes(sha(raw).slice(0,16)))
  }
})

test('ambiguous, missing, incompatible or altered modules never produce an archive',()=>{
  const files=fixture()
  for(const [file,before,after] of [
    ['package.json','"kettu"','"other"'],
    [paths.main,"'settings:get', 0","'settings:get', 1"],
    [paths.preload,'ask(\'settings:get\')','other(\'settings:get\')'],
    [paths.usage,'hosts,env,used,busy,time','time,env,used,busy,hosts'],
    [paths.usage,'UI.useRef','Foreign.useRef'],
    [paths.usage,'./helpers.js','./absent.js'],
    [paths.plans,'reached:','removed:'],
    [paths.remote,'toDevice(packet)','toDevice(modified)'],
    [paths.remote,'end(){','finish(){'],
    [paths.remote,'pendingRequests.set','pendingRequests.remove'],
  ]) {
    const changed=files[file].replace(before,after)
    assert.notEqual(changed,files[file])
    assert.throws(()=>prepare(pack({...files,[file]:changed})),file)
  }
  assert.throws(()=>prepare(pack({...files,'out/renderer/another.js':files[paths.usage]})))
  assert.throws(()=>prepare(pack({...files,'out/main/other.js':files[paths.remote]})))
  const corrupt=pack(files)
  corrupt[corrupt.length-1]^=1
  assert.throws(()=>prepare(corrupt))
})

test('unknown versions and same-version repacks block automatic, manual and CLI writes',
  {skip:process.platform!=='win32'},async t=>{
    const dir=await mkdtemp(join(tmpdir(),'novadesk-update-'))
    t.after(()=>rm(dir,{recursive:true,force:true}))
    const file=join(dir,'resources','app.asar')
    await mkdir(join(dir,'resources'))
    await writeFile(join(dir,'Kettu.exe'),'marker')
    let prompts=0
    const yes=async()=>{prompts++;return true}
    const app=manager(dir,yes,async()=>{})
    for(const version of ['1.23.456','0.1.68','0.1.69','0.1.70','0.1.71']) {
      const raw=pack(fixture(version))
      await writeFile(file,raw)
      const state=await app.status()
      assert.equal(state.state,'unsupported')
      assert.equal(state.version,version)
      assert.ok(state.reason.includes(sha(raw).slice(0,16)))
      assert.equal(await app.firstRun(),true)
      for(const action of ['install','restore']) {
        await assert.rejects(app.change(action),/暂不支持 Kettu/)
        await assert.rejects(replaceArchive(action,file,async()=>{},yes),/暂不支持 Kettu/)
      }
      assert.equal(prompts,0)
      assert.deepEqual(await readdir(join(dir,'resources')),['app.asar'])
      assert.deepEqual(await readFile(file),raw)
    }
  })
