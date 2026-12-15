// Run only on a private disposable copy, never pass the source directory to the installer.
import { mkdtemp, mkdir, copyFile, readFile, writeFile, rm, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { manager, backupFor } from '../adapter/manage.mjs'
import { identify, prepare, sha } from '../adapter/archive.mjs'

const home=await mkdtemp(join(tmpdir(),'novadesk-kettu-install-'))
try {
  await mkdir(join(home,'resources'))
  const file=join(home,'resources','app.asar')
  await copyFile(process.argv[2],file)
  const digest=sha(await readFile(file))
  const target=identify(digest) || prepare(await readFile(file)).target
  const {version,original,adapted,previous}=target
  assert.equal(original,digest)
  const backup=backupFor(file,target)
  if (!['0.1.65','0.1.67'].includes(version))
    assert.equal(backup,file+'.novadesk-'+version+'-'+original.slice(0,16)+'.bak')
  const other=file+'.novadesk-'+(version==='0.1.67'?'0.1.65':'0.1.67')+'.bak'
  console.log('Kettu',version)
  await writeFile(join(home,'Kettu.exe'),'test marker only')
  for (const decision of [false, undefined, 'yes', Error('dialog unavailable')]) {
    let prompts=0
    const denied=manager(home,async()=>{
      prompts++
      if (decision instanceof Error) throw decision
      return decision
    },async()=>{})
    assert.equal(await denied.firstRun(),true)
    if (!(decision instanceof Error)) assert.equal(await denied.firstRun(),true)
    assert.equal(prompts,1)
    assert.deepEqual(await readdir(join(home,'resources')),['app.asar'])
    assert.equal(sha(await readFile(file)),original)
  }
  console.log('No write on refusal, timeout, invalid answer or dialog failure')
  await writeFile(other,'unrelated version')
  let running=true, checks=0
  const prompts=[]
  const test=manager(home,async(action,path)=>{
    prompts.push([action,path,(await test.status()).state])
    return true
  },async()=>{
    // Simulate reopening Kettu after the backup, just before replacement.
    if(running || ++checks===4) throw Object.assign(Error('simulated running'),{code:'KETTU_RUNNING'})
  })
  assert.equal((await test.status()).state,'ready')
  assert.equal((await test.status()).version,version)
  assert.equal(await test.firstRun(),false)
  assert.deepEqual(prompts,[])
  assert.equal((await test.status()).state,'waiting')
  assert.equal(sha(await readFile(file)),original)
  running=false
  assert.equal(await test.firstRun(),false)
  assert.equal((await test.status()).state,'waiting')
  assert.equal(sha(await readFile(file)),original)
  assert.equal(sha(await readFile(backup)),original)
  assert.equal(await test.firstRun(),true)
  assert.deepEqual(prompts,[['install',file,'confirming'],['install',file,'confirming']])
  assert.equal((await test.status()).state,'installed')
  assert.equal(await test.firstRun(),true)
  assert.equal(prompts.length,2)
  assert.equal(sha(await readFile(file)),adapted)
  assert.equal(sha(await readFile(backup)),original)
  // Simulate a clean resource replacement without a backup for this build.
  // As with a real update, the old unrelated backup must be left intact.
  await rm(backup)
  await copyFile(process.argv[2],file)
  running=true
  assert.equal(await test.firstRun(),false)
  assert.equal((await test.status()).previousVersion,version)
  assert.equal((await test.status()).state,'waiting')
  running=false
  assert.equal(await test.firstRun(),true)
  assert.equal((await test.status()).state,'installed')
  assert.equal(sha(await readFile(file)),adapted)
  assert.equal(prompts.length,3)
  await test.change('restore')
  assert.equal(prompts.at(-1)[0],'restore')
  await test.firstRun()
  assert.equal(prompts.at(-1)[0],'restore')
  assert.equal(sha(await readFile(file)),original)
  const restarted=manager(home,async()=>false,async()=>{throw Error('Should not retry after restore')})
  assert.equal(await restarted.firstRun(),true)
  assert.equal((await restarted.status()).state,'ready')
  assert.equal(sha(await readFile(file)),original)
  if (process.argv[3]) {
    await copyFile(process.argv[3],file)
    const oldHash=sha(await readFile(file))
    assert.ok(previous.includes(oldHash))
    let declined=0
    const rejectUpgrade=manager(home,async()=>{declined++;return false},async()=>{})
    await writeFile(backup,'mismatched original')
    assert.equal((await rejectUpgrade.status()).state,'backup')
    assert.equal(await rejectUpgrade.firstRun(),true)
    assert.equal(declined,0)
    assert.equal(sha(await readFile(file)),oldHash)
    await copyFile(process.argv[2],backup)
    assert.equal(await rejectUpgrade.firstRun(),true)
    assert.equal(declined,1)
    assert.equal(sha(await readFile(file)),oldHash)
    assert.equal(sha(await readFile(backup)),original)
    const upgrade=manager(home,async()=>true,async()=>{
      if (running) throw Object.assign(Error('running'),{code:'KETTU_RUNNING'})
    })
    assert.equal((await upgrade.status()).state,'upgrade')
    running=true
    assert.equal(await upgrade.firstRun(),false)
    assert.equal(sha(await readFile(file)),oldHash)
    running=false
    assert.equal(await upgrade.firstRun(),true)
    assert.equal((await upgrade.status()).state,'installed')
    assert.equal(sha(await readFile(file)),adapted)
    assert.equal(sha(await readFile(backup)),original)
    await upgrade.change('restore')
    assert.equal(sha(await readFile(file)),original)
    console.log('Reintegration OK: reject wrong backup, wait, rebuild from verified original, restore')
  }
  await writeFile(backup,'bad backup')
  assert.equal((await restarted.status()).state,'backup')
  assert.equal(await restarted.firstRun(),true)
  assert.equal(sha(await readFile(file)),original)
  assert.equal(await readFile(other,'utf8'),'unrelated version')
  console.log('Isolated copy OK: wait, reopen, confirmed install, backup, restore, no automatic reinstall, invalid backup')
} finally {
  await rm(home,{recursive:true,force:true})
}
