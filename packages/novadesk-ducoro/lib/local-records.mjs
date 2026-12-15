import {backupMetadata,removeBackupMetadata} from './backup-metadata.mjs';
import { readdir, lstat, rm, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { mapLimit } from './performance.mjs';
import { readManagedState, saveManagedState, compactManagedState } from './state-store.mjs';
import { sha256 } from './utils.mjs';
const names = dir => readdir(dir).catch(e=>{if(e.code==='ENOENT')return [];throw e;});
async function size(rootPath) {
  let total = 0;
  let queue = [rootPath];
  while (queue.length) {
    const batch = queue;
    queue = [];
    await mapLimit(batch, 8, async (path) => {
      let s;
      try { s = await lstat(path); } catch (e) { if (e.code === 'ENOENT') return; throw e; }
      if (s.isSymbolicLink() || !s.isDirectory()) { total += s.size; return; }
      for (const name of await names(path)) queue.push(join(path, name));
    });
  }
  return total;
}
const hash = value => sha256(JSON.stringify(value));
async function candidates(dir,state,{automatic=false,measure=!automatic}={}) {
  const rows=[];
  for(const name of ['state-backups','skill-artifacts']) {
    const info=await lstat(join(dir,name)).catch(e=>{if(e.code==='ENOENT')return null;throw e;});
    if(info && (!info.isDirectory()||info.isSymbolicLink()))throw Error('本地记录目录必须是普通目录。');
  }
  if(!automatic) {
    const backupsDir=join(dir,'state-backups');
    const backupNames=(await names(backupsDir)).filter(name=>/^[a-f0-9]{64}\.json$/.test(name));
    await mapLimit(backupNames,8,async name=>{
      const info=await lstat(join(backupsDir,name)).catch(e=>{if(e.code==='ENOENT')return null;throw e;});
      if(!info||!info.isFile()||info.isSymbolicLink())return;
      if(!(await backupMetadata(backupsDir,name.slice(0,-5),{corruptRetained:true})).retained)rows.push({kind:'备份',relative:'state-backups/'+name});
    });
  }
  const used=new Set([...Object.values(state.skills??{}),...Object.values(state.creations??{}).filter(row=>row.kind==='skills')].flatMap(row=>[row.hash,row.replacement?.previousHash,row.replacement?.nextHash].filter(Boolean)));
  const root=join(dir,'skill-artifacts');
  const artifactNames=(await names(root)).filter(name=>(/^[a-f0-9]{64}$/.test(name)||/^\.prepare-[a-f0-9-]{36}$/.test(name))&&!used.has(name));
  await mapLimit(artifactNames,8,async name=>{
    const info=await lstat(join(root,name)).catch(e=>{if(e.code==='ENOENT')return null;throw e;});
    if(!info)return;
    if(automatic&&Date.now()-info.mtimeMs<7*86400000)return;
    rows.push({kind:'未使用技能缓存',relative:'skill-artifacts/'+name});
  });
  if (measure) {
    await mapLimit(rows, 8, async (row) => {
      row.bytes = await size(join(dir, row.relative));
    });
  }
  return rows.sort((a,b)=>a.relative.localeCompare(b.relative));
}
// Caller must own sync.lock for preview, execution and automatic maintenance.
export async function previewLocalRecords(dir) {
  const {state}=await readManagedState(join(dir,'state.json'));
  const rows=await candidates(dir,state);
  const completed=Object.entries(state.operations??{}).filter(([,row])=>row.status==='completed').map(([id])=>id).sort();
  const journalBytes=await size(join(dir,'state.json.journal')).catch(e=>{if(e.code==='ENOENT')return 0;throw e;});
  return {token:hash([state,rows,completed,journalBytes]),files:rows.length,bytes:rows.reduce((n,r)=>n+r.bytes,0),completed:completed.length,journalBytes,groups:['已完成的操作历史','历史状态备份','未被使用的技能缓存','已合并的增量记录']};
}
export async function cleanLocalRecords(dir,token) {
  const preview=await previewLocalRecords(dir);
  if(token!==preview.token)throw Error('本地记录已变化，请重新预览后清理。');
  const file=join(dir,'state.json'),{state}=await readManagedState(file);
  const before=await size(dir);
  for(const [id,row] of Object.entries(state.operations??{}))if(row.status==='completed')delete state.operations[id];
  await saveManagedState(file,state);
  await compactManagedState(file,{keepBackup:false});
  // Re-enumerate backups: a threshold checkpoint during save may create one.
  const rows=await candidates(dir,state,{measure:false});
  for(const row of rows){
    const targetPath=join(dir,row.relative);
    if(row.relative.startsWith('state-backups/')){
      const info=await lstat(targetPath).catch(e=>{if(e.code==='ENOENT')return null;throw e;});
      if(!info||!info.isFile()||info.isSymbolicLink())continue;
      await unlink(targetPath).catch(e=>{if(e.code!=='ENOENT')throw e;});
      await removeBackupMetadata(join(dir,'state-backups'),row.relative.split('/')[1].slice(0,-5));
    }else{
      await rm(targetPath,{recursive:true,force:true});
    }
  }
  return {deletedFiles:rows.length,deletedRecords:preview.completed,releasedBytes:Math.max(0,before-await size(dir))};
}
export async function maintainLocalRecords(dir,state,save) {
  const completed=Object.entries(state.operations??{}).filter(([,r])=>r.status==='completed').sort((a,b)=>b[1].updatedAt.localeCompare(a[1].updatedAt));
  if(completed.length>500){for(const [id] of completed.slice(500))delete state.operations[id];await save();}
  for(const row of await candidates(dir,state,{automatic:true}))await rm(join(dir,row.relative),{recursive:true,force:true});
}
