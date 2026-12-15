import {readFile,unlink} from 'node:fs/promises';
import {join} from 'node:path';
import {writeFileAtomic} from './fs-atomic.mjs';
import {isPlainObject} from './utils.mjs';

const VALID_BACKUP_ID = /^(?:[a-f0-9]{64}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/;
const assertBackupId = (id) => {
  if (typeof id !== 'string' || !VALID_BACKUP_ID.test(id)) throw Error('Invalid backup id');
};

export async function backupMetadata(dir,id,{corruptRetained=false}={}){
  assertBackupId(id);
  const raw=await readFile(join(dir,id+'.meta.json'),'utf8').catch(e=>{if(e.code==='ENOENT')return null;throw e;});
  if(raw===null)return {name:'',note:'',retained:false};
  let value;
  try{value=JSON.parse(raw);}catch{return {name:'',note:'',retained:corruptRetained};}
  if(!isPlainObject(value))return {name:'',note:'',retained:corruptRetained};
  return {name:typeof value.name==='string'?value.name:'',note:typeof value.note==='string'?value.note:'',retained:value.retained===true};
}
export async function updateBackupMetadata(dir,id,value){
  assertBackupId(id);
  if(!isPlainObject(value)||typeof value.name!=='string'||value.name.length>120||typeof value.note!=='string'||value.note.length>2000||typeof value.retained!=='boolean')throw Object.assign(Error('Invalid backup metadata'),{httpStatus:422,publicCode:'INVALID_INPUT',backupStatus:422});
  const file=join(dir,id+'.meta.json'),body={name:value.name,note:value.note,retained:value.retained};
  await writeFileAtomic(file,JSON.stringify(body),{mode:0o600});return body;
}
export async function removeBackupMetadata(dir,id){assertBackupId(id);await unlink(join(dir,id+'.meta.json')).catch(e=>{if(e.code!=='ENOENT')throw e;});}
export async function pruneBackups(dir,ids,limit){
  let unretained=0;
  for(const id of ids){if((await backupMetadata(dir,id,{corruptRetained:true})).retained)continue;if(++unretained>limit){await unlink(join(dir,id+'.json')).catch(e=>{if(e.code!=='ENOENT')throw e;});await removeBackupMetadata(dir,id);}}
}
