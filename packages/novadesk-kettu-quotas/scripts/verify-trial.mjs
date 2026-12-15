// This fixture never executes Kettu, opens a real prompt or writes to the input path.
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,readFile,readdir,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {archive, identify, prepare, prepareTrial, sha} from '../adapter/archive.mjs'
import {manager,backupFor} from '../adapter/manage.mjs'
import {priceReader} from '../lib/dashboard.mjs'
import {chartAssets} from '../adapter/usage-build.mjs'

const bytes=await readFile(process.argv[2])
const verified=identify(sha(bytes))
assert.ok(['0.1.68','0.1.69','0.1.70','0.1.71','0.1.72'].includes(verified?.version) && verified.original===sha(bytes))
const {start,entry,bytes:content}=archive(bytes)
function mutate(file,before,after) {
  const prev=content(file), next=Buffer.from(prev.toString().replace(before,after))
  assert.equal(prev.length,next.length)
  assert.notEqual(sha(prev),sha(next))
  const head=bytes.subarray(16,16+bytes.readUInt32LE(12)).toString()
  const result=Buffer.from(bytes)
  result.write(head.replaceAll(sha(prev),sha(next)),16)
  next.copy(result,start+Number(entry(file).offset))
  return result
}
const trialVersion='9.9.99'
const raw=mutate('package.json',verified.version,trialVersion)
const hash=sha(raw)
assert.throws(()=>prepare(raw),/暂不支持/)
assert.throws(()=>prepareTrial(bytes),/已识别/)
const selection=verified.version==='0.1.70'?'B':'V'
const anchor=['0.1.71','0.1.72'].includes(verified.version)?'function V(){return _(g(h.getState())':'function '+selection+'(){return h(m(p.getState())'
const broken=mutate('out/renderer/assets/'+chartAssets[verified.version].host,anchor,anchor.replace(/(p|h)\.getState/,'w.getState'))
assert.throws(()=>prepareTrial(broken),/接口已变化/)
const root=await mkdtemp(join(tmpdir(),'kettu-trial-'))
const dir=join(root,'resources'), file=join(dir,'app.asar')
const backup=backupFor(file,{version:trialVersion,original:hash,experimental:true})
let prompts=0
const yes=async(action,path,target)=>{
  prompts++
  assert.equal(path,file)
  assert.equal(target.experimental,true)
  assert.equal(target.original,hash)
  return true
}
const closed=async()=>{}
try {
  await mkdir(dir)
  await writeFile(join(root,'Kettu.exe'),'marker')
  await writeFile(file,raw)
  const app=manager(root,yes,closed)
  assert.equal((await app.status()).canTry,true)
  await app.firstRun()
  await assert.rejects(app.change('install'),/暂不支持/)
  await assert.rejects(app.tryCompatibility('f'.repeat(64)),/变化/)
  await assert.rejects(manager(root,yes,async()=>{throw Error('running')}).tryCompatibility(hash),/running/)
  assert.equal(prompts,0)
  const cancel=manager(root,async()=>false,closed)
  assert.match(await cancel.tryCompatibility(hash),/取消/)
  await cancel.firstRun()
  await assert.rejects(manager(root,async()=>{throw Error('timeout')},closed).tryCompatibility(hash),/timeout/)
  const swap=manager(root,async()=>{await writeFile(file,broken);return true},closed)
  await assert.rejects(swap.tryCompatibility(hash),/变化/)
  await assert.rejects(app.tryCompatibility(sha(broken)),/结构检查/)
  assert.deepEqual(await readdir(dir),['app.asar'])
  await writeFile(file,raw)
  await app.tryCompatibility(hash)
  assert.equal(prompts,1)
  assert.equal(sha(await readFile(backup)),hash)
  const installed=sha(await readFile(file))
  assert.notEqual(installed,hash)
  const restarted=manager(root,yes,closed)
  await restarted.firstRun()
  const info=await restarted.status()
  assert.equal(info.state,'installed')
  assert.equal(info.experimental,true)
  assert.equal(info.version,trialVersion)
  assert.ok((await priceReader(restarted)()).models['gpt-6.3-astra'])
  await assert.rejects(restarted.tryCompatibility(hash))
  await writeFile(backup,'broken')
  await assert.rejects(restarted.change('restore'))
  assert.equal(sha(await readFile(file)),installed)
  assert.equal(prompts,1)
  await writeFile(backup,raw)
  await restarted.change('restore')
  assert.equal(sha(await readFile(file)),hash)
  const fresh=manager(root,yes,closed)
  await fresh.firstRun()
  assert.equal((await fresh.status()).state,'unsupported')
  assert.equal(prompts,2)
  console.log('Single-run compatibility OK: simulated build, structure drift, cancellation, timeout, hash race, backup, restore and no automatic retry.')
} finally { await rm(root,{recursive:true,force:true}) }
