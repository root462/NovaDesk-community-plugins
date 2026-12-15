import {within} from './path-safety.mjs';
import {mapLimit} from './performance.mjs';
import { mkdir, copyFile, writeFile, chmod, rename, rm, lstat, readdir } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

async function makeWritable(entryPath) {
  const info = await lstat(entryPath).catch(e => (e.code === 'ENOENT' ? null : Promise.reject(e)));
  if (!info || info.isSymbolicLink()) return;
  if (info.isDirectory()) {
    await chmod(entryPath, (info.mode & 0o777) | 0o700).catch(() => {});
    const items = await readdir(entryPath).catch(() => []);
    await mapLimit(items, 8, item => makeWritable(join(entryPath, item)));
  } else {
    await chmod(entryPath, (info.mode & 0o777) | 0o200).catch(() => {});
  }
}

async function removeTree(entryPath) {
  try {
    await rm(entryPath, { recursive: true, force: true });
  } catch (error) {
    if (!['EPERM', 'EACCES'].includes(error?.code)) throw error;
    await makeWritable(entryPath);
    await rm(entryPath, { recursive: true, force: true });
  }
}

// One validated artifact per name/content, reused across authorized targets.
export function createSkillArtifacts(root, readBundle) {
  const ready = new Map();
  const metrics = { prepared: 0, reused: 0 };
  return {
    metrics: () => ({ ...metrics }),
    reset() { ready.clear(); },
    async prepare(name, bundle) {
      if(!/^[a-zA-Z0-9_-]+$/.test(name)||! /^[a-f0-9]{64}$/.test(bundle.hash))throw Error('技能产物标识无效');
      const key=bundle.hash+'/'+name;
      if(ready.has(key)){metrics.reused++;return ready.get(key);}
      const task=(async()=>{
        const parent=join(root,bundle.hash),target=join(parent,name);
        for(const path of [root,parent]) {
          await mkdir(path,{recursive:true,mode:0o700});
          const info=await lstat(path);if(!info.isDirectory()||info.isSymbolicLink())throw Error('技能缓存目录必须是普通目录');
        }
        try {
          const targetInfo = await lstat(target);
          if (targetInfo.isDirectory() && !targetInfo.isSymbolicLink() && (await readBundle(target)).hash === bundle.hash) {
            metrics.reused++;
            return target;
          }
        } catch {}
        await mkdir(parent,{recursive:true,mode:0o700});
        const temp=join(root,'.prepare-'+randomUUID()),staged=join(temp,name);
        try {
          await mkdir(staged,{recursive:true,mode:0o700});
          const dirs=new Set();
          for(const f of bundle.files) {
            const path=resolve(staged,f.name);
            if(!within(resolve(staged),path,{allowRoot:false}))throw Error('技能文件路径无效');
            dirs.add(dirname(path));
          }
          await mapLimit([...dirs],8,d=>mkdir(d,{recursive:true}));
          await mapLimit(bundle.files,8,async f=>{
            const path=resolve(staged,f.name);
            if(f.name==='SKILL.md')await writeFile(path,bundle.md);
            else {
              const srcInfo=await lstat(f.path);
              if(!srcInfo.isFile()||srcInfo.isSymbolicLink())throw Error('技能来源在准备期间发生变化，请重试');
              await copyFile(f.path,path);
            }
            await chmod(path,f.mode);
          });
          if((await readBundle(staged)).hash!==bundle.hash)throw Error('技能来源在准备期间发生变化，请重试');
          await removeTree(target);
          await rename(staged,target);metrics.prepared++;
          return target;
        }finally{await removeTree(temp);}
      })();
      ready.set(key,task);
      try{return await task;}catch(e){ready.delete(key);throw e;}
    }
  };
}
