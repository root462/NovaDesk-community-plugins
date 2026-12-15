import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readFile, writeFile, rename, realpath, lstat, unlink, copyFile } from 'node:fs/promises'
import { constants } from 'node:fs'
import { createReadStream } from 'node:fs'
import { randomUUID, createHash } from 'node:crypto'
import { join, basename, resolve } from 'node:path'
import { identify, build, sha, unsupportedBuild, archive, prepareTrial } from './archive.mjs'

const exec = promisify(execFile)
const system = (...parts) => join(process.env.SystemRoot || 'C:/Windows','System32',...parts)
export const backupFor = (file, target) => file + '.novadesk-' + target.version +
  (target.experimental || ['0.1.68','0.1.69','0.1.70','0.1.71','0.1.72'].includes(target.version) ? '-'+target.original.slice(0,16) : '') + '.bak'
const cache = new Map()

async function digest(file, fresh = false) {
  const stat = await lstat(file,{bigint:true})
  if (!stat.isFile()) throw Error('资源文件不是普通文件')
  const key = [stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs].join('/')
  // Windows can give rapid, equal-size writes the very same timestamp.
  // Only cache a read that began after the timestamp had settled.
  const stable = Math.max(Number(stat.mtimeMs),Number(stat.ctimeMs)) < Date.now()-1000
  const previous = cache.get(file)
  if (!fresh && stable && previous?.key === key) return previous.hash
  const hash = createHash('sha256')
  for await (const bytes of createReadStream(file)) hash.update(bytes)
  const value = hash.digest('hex')
  if (stable) cache.set(file,{key,hash:value})
  else cache.delete(file)
  return value
}

async function missingOrHash(file, fresh) {
  try { return await digest(file,fresh) }
  catch (err) { if (err.code === 'ENOENT') return null; throw err }
}

// Cache small analysis results only. Never retain the ASAR or syntax trees.
const inspected = new Map()
async function inspect(file,hash) {
  const known = identify(hash)
  if (known) return known
  if (inspected.has(hash)) return inspected.get(hash)
  const data=await readFile(file)
  if (sha(data)!==hash) throw Error('检查期间资源已变化。')
  let target=unsupportedBuild(data,hash)
  if(target.version && !target.canTry) {
    // An embedded fingerprint alone cannot authorize a restore. Reproduce
    // the entire adapted archive from the independently hashed original.
    const original=archive(data).tree.novadeskQuotaSource
    const failure={...target,reason:'无法核实单次兼容的原版备份或接入文件，已停止写入。'}
    if(typeof original!=='string' || !/^[a-f0-9]{64}$/.test(original)) return failure
    const backup=backupFor(file,{original,version:target.version,experimental:true})
    if(await missingOrHash(backup,true)!==original) return failure
    try {
      const checked=prepareTrial(await readFile(backup)).target
      if(checked.original!==original || checked.adapted!==hash) return failure
      target=checked
    } catch { return failure }
  }
  if (inspected.size>=12) inspected.clear()
  inspected.set(hash,target)
  return target
}

async function checkClosed() {
  const {stdout} = await exec(system('tasklist.exe'),['/FI','IMAGENAME eq Kettu.exe','/NH'],
    {windowsHide:true,timeout:8000})
  if (!stdout.trim()) throw Error('无法确认 Kettu 运行状态')
  if (/Kettu\.exe/i.test(stdout)) throw Object.assign(Error('请先从系统托盘完全退出 Kettu，再重试。'), {code:'KETTU_RUNNING'})
}

// A web request alone must never authorize a change to the desktop app.
// All text is passed as data, and the dialog defaults to No on timeout.
async function confirmLocally(action, file, target) {
  const text = action === 'install'
    ? '允许安装 NovaDesk 额度与用量图表适配吗？将备份并修改 app.asar，包括套餐限额和设备会话模块。支持远程对照的构建会定期读取在线配对电脑的用量汇总。手机同步默认关闭。在 NovaDesk 分别勾选后，所有已配对的 Kettu App (Android) 可接收遮挡邮箱的额度或全部网关用量汇总，包括远程和未归属调用。0.1.69 至 0.1.72 开启用量同步后还会发送已匹配的本机和远端项目目录名，保留此前的同步选择。'
    : '要移除 NovaDesk 额度接入并还原 Kettu 原版资源吗？'
  const warning=target.experimental?(action==='install'?
    '仅尝试一次兼容。插件尚未验证此构建，接入可能导致 Kettu 无法启动。将先备份原版。下次尝试需重新授权。\n\n':
    '将还原单次兼容之前的原版备份。\n\n'):''
  const note = warning+'Kettu '+target.version+' · '+(target.experimental?'未验证构建':'已核对原版')+' SHA-256 '+target.original.slice(0,16)+'…'
  const message = [text, note, file, '请从托盘完全退出 Kettu，再选择“是”。不会自动关闭 Kettu。'].join('\n\n')
  const script = '$w = New-Object -ComObject WScript.Shell; $w.Popup($env:NOVADESK_CONFIRM_TEXT,120,"NovaDesk / Kettu",4388)'
  const {stdout} = await exec(system('WindowsPowerShell','v1.0','powershell.exe'),
    ['-NoProfile','-NonInteractive','-Command',script], {
      windowsHide:true, timeout:125000, env:{ ...process.env, NOVADESK_CONFIRM_TEXT:message },
    })
  return stdout.trim() === '6'
}

export async function replaceArchive(action, path, ensureClosed = checkClosed, confirm = confirmLocally) {
  return replaceChecked(action,path,ensureClosed,confirm)
}

async function replaceChecked(action,path,ensureClosed,confirm,trialHash) {
  if (!['install','restore'].includes(action)) throw Error('不支持的操作')
  const file = await realpath(path)
  if (basename(file) !== 'app.asar' || file.toLowerCase() !== resolve(path).toLowerCase())
    throw Error('请使用 Kettu 原始安装目录')
  const previous = await digest(file,true)
  let target = await inspect(file,previous)
  let trial
  if(trialHash!==undefined) {
    if(action!=='install' || !target.canTry || previous!==trialHash) throw Error('构建已变化，请刷新后重新确认。')
    await ensureClosed()
    const data=await readFile(file)
    if(sha(data)!==trialHash) throw Error('检查期间资源已变化。')
    try { trial=prepareTrial(data) }
    catch { throw Error('此构建未通过完整性或模块结构检查，无法兼容。未写入 Kettu，请等待插件更新。') }
    target=trial.target
  }
  if (target.reason) throw Error(target.reason)
  await ensureClosed()
  const {original,adapted} = target
  const upgrading = target.previous.includes(previous)
  const backup = backupFor(file,target)
  if(trial) {
    const saved=await missingOrHash(backup,true)
    if(saved!==null && saved!==original) throw Error('已有备份与本次原版不匹配，已停止接入。')
  }
  const expected = action === 'install' ? adapted : original
  if (!upgrading && previous !== (action === 'install' ? original : adapted))
    throw Error('版本或接入状态已变化，停止写入。')
  if (upgrading && await missingOrHash(backup,true)!==original)
    throw Error('原版备份缺失或不匹配，已停止重新接入。')
  // All entry points (including upgrades and the CLI) require an explicit
  // local Yes before creating even the backup or a temporary file.
  if (await confirm(action,file,target) !== true) return false
  await ensureClosed()
  if (await digest(file,true) !== previous) throw Error('确认期间资源已变化，停止写入。')
  let result
  if (action === 'install') {
    // Always rebuild from a verified original. Never stack edits or overwrite
    // the original backup with a previously adapted resource.
    result = trial ? trial.result : build(await readFile(upgrading ? backup : file))
    if (sha(result)!==expected) throw Error('适配结果与预检不一致。')
    await ensureClosed()
    if(await digest(file,true)!==previous) throw Error('准备期间资源已变化，已停止接入。')
    if (previous === original && await missingOrHash(backup,true) === null)
      await copyFile(file,backup,constants.COPYFILE_EXCL)
  } else result = await readFile(backup)
  if (await digest(backup,true) !== original || sha(result) !== expected) throw Error('备份或适配结果未通过校验。')
  const tmp = file + '.novadesk-' + randomUUID()
  try {
    await writeFile(tmp,result,{flag:'wx'})
    if (await digest(tmp,true) !== expected || await digest(file,true) !== previous || await digest(backup,true)!==original)
      throw Error('文件校验失败，已停止替换。')
    await ensureClosed()
    await rename(tmp,file)
  } finally {
    cache.delete(tmp)
    await unlink(tmp).catch(()=>{})
  }
  if (await digest(file,true) !== expected) throw Error('替换后校验失败，请保留备份并检查安装目录。')
  return true
}

async function detect(root) {
  if (process.platform !== 'win32') return {state:'unsupported'}
  const dirs = root ? [root] : [
    join(process.env.LOCALAPPDATA || 'C:/','Programs','Kettu'),
    join(process.env.ProgramFiles || 'C:/Program Files','Kettu'),
    'D:/Kettu','C:/Kettu','E:/Kettu',
  ]
  const matches = new Set()
  for (const dir of dirs) {
    if (!/^[a-z]:[\\/]/i.test(dir)) continue
    try {
      const exe = await lstat(join(dir,'Kettu.exe'))
      if (exe.isFile()) matches.add(resolve(dir,'resources','app.asar'))
    } catch (err) { if (err.code !== 'ENOENT') throw err }
  }
  if (matches.size !== 1) return {state:matches.size ? 'multiple' : 'missing'}
  const [file] = matches
  const hash = await digest(file)
  const target = await inspect(file,hash)
  if (target.reason) return {state:'unsupported',file,...target}
  const {original,version} = target
  const backup = await missingOrHash(backupFor(file,target))
  if ((backup || hash !== original) && backup !== original) return {state:'backup',file}
  const state=target.previous.includes(hash)?'upgrade':hash===original?'ready':'installed'
  return {state,file,version,hasBackup:!!backup,hash,
    ...(target.experimental?{experimental:true,worker:target.worker}:{})}
}

export function manager(root, confirm = confirmLocally, ensureClosed = checkClosed) {
  let busy = false
  let settled, waiting, lastInstalled
  async function observe() {
    const result=await detect(root)
    if (result.state==='installed') lastInstalled=result
    if (lastInstalled && result.file===lastInstalled.file && result.hash &&
        result.hash!==lastInstalled.hash && result.state!=='installed') {
      result.previousVersion=lastInstalled.version
    }
    return result
  }
  let phase = ''
  return {
    async status() {
      try {
        const result = await observe()
        if (['ready','upgrade'].includes(result.state) && phase) result.state = phase
        return result
      } catch { return {state:'unreadable'} }
    },
    // A restored original with a backup stays restored. A recognized prior
    // integration with an intact backup can request an upgrade.
    async firstRun() {
      if (busy) return false
      busy = true
      let current
      try {
        const {state,file,hash,hasBackup} = await observe()
        current=hash
        if (hash!==waiting && hash!==settled) phase=''
        if (state==='installed') {
          settled=waiting=undefined
          return true
        }
        if (hash && hash===settled) return true
        if (!['ready','upgrade'].includes(state)) return true
        // If Kettu reopened during preparation we already have our backup.
        // Another plugin instance may have restored this build. If the exact
        // backup is still there, require manual reconnection in that case.
        if (state === 'ready' && hash!==waiting && hasBackup) return true
        const installed=await replaceArchive('install',file,ensureClosed,async (action,path,target)=>{
          phase = 'confirming'
          if (await confirm(action,path,target) !== true) return false
          phase = 'installing'
          return true
        })
        phase = ''
        await observe()
        // Do not ask again for the same build, including after cancellation.
        settled=installed?undefined:hash
        waiting=undefined
        return true
      } catch (error) {
        if (error.code === 'KETTU_RUNNING') {
          waiting=current
          phase = 'waiting'
          return false
        }
        settled=current
        phase = 'blocked'
        return true
      } finally { busy = false }
    },
    async tryCompatibility(hash) {
      if(busy) throw Error('正在处理，请等待完成后重新尝试。')
      busy=true
      try {
        const info=await detect(root)
        if(info.state!=='unsupported' || !info.canTry || !hash || info.hash!==hash)
          throw Error('当前构建不适用或已变化，请刷新后重新确认。')
        const ok=await replaceChecked('install',info.file,ensureClosed,confirm,hash)
        return ok?'已按本次授权接入。请重新打开 Kettu，若运行异常请退出并点击「移除」。':'已取消本次尝试，未修改 Kettu。'
      } finally { busy=false }
    },
    async change(action) {
      if (busy) throw Error('正在处理，请在本机确认或等待完成。')
      busy = true
      try {
        const {state,file,reason} = await detect(root)
        if (reason) throw Error(reason)
        if (!file || !((action==='install' && ['ready','upgrade'].includes(state)) ||
          (action==='restore' && ['installed','upgrade'].includes(state))))
          throw Error('当前版本或接入状态不支持此操作，请刷新。')
        if (!await replaceArchive(action,file,ensureClosed,confirm)) return '已取消，未修改 Kettu。'
        if(action==='restore') lastInstalled=undefined
        settled=waiting=undefined
        phase = ''
        return action === 'install' ? '已启用。重新打开 Kettu，进入「用量 → 套餐限额」。' : '已还原。可重新打开 Kettu。'
      } finally { busy = false }
    },
  }
}
