import { instructionsMatch } from './total.mjs';
import {backupMetadata,pruneBackups} from './backup-metadata.mjs';
import { DEFAULTS } from "./defaults.mjs";
import { writeFileAtomic } from './fs-atomic.mjs';
import { publicError } from './page-http.mjs';
import { readFile, mkdir, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { validateOptions } from './options.mjs';
import { mapLimit } from './performance.mjs';
import { modelEligible, modelTarget } from './model-sync.mjs';
import { gatewayModelState, list } from './inventory-shapes.mjs';
import * as Plans from './plan-rules.mjs';
import { isPlainObject, stableRevision, stableStringify } from './utils.mjs';
const defaults = globalThis.DucoroDefaultOptions;
const maps = new Set(['botPlansCatalog','botPlans','botInstructions','modelGuards','botModels','resourceAssignments','accountConnectors','accountResolutions','modelCapabilityRefs']);
export const stable = stableStringify;
export const revision = value => stableRevision(value, 'undefined');
export function validateCheckpoint(value) {
  if (!value || value.version !== 1 || typeof value.id !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value.id)
    || typeof value.createdAt !== 'string' || !Number.isFinite(Date.parse(value.createdAt))
    || validateOptions(value.before).length || validateOptions(value.after).length) throw publicError(422,'INVALID_INPUT','检查点文件格式无效。');
  const before=projectOptions(value.before),after=projectOptions(value.after);
  return {version:1,id:value.id,createdAt:new Date(value.createdAt).toISOString(),before,after,snapshot:value.snapshot===true,changes:optionChanges(before,after)};
}
export const projectOptions = options => Object.fromEntries(Object.entries(defaults).map(([k,v])=>[k,structuredClone(options[k] ?? v)]));
function optionChanges(before, after) {
  const rows = [];
  for (const key of Object.keys(defaults)) {
    if (maps.has(key)) {
      for (const id of new Set([...Object.keys(before[key] ?? {}),...Object.keys(after[key] ?? {})])) {
        const a=before[key]?.[id],b=after[key]?.[id];
        if(stable(a)!==stable(b))rows.push({ key, target:id, before:a ?? null, after:b ?? null, beforePresent:a!==undefined, afterPresent:b!==undefined });
      }
    } else if(stable(before[key])!==stable(after[key]))rows.push({key,target:'global',before:before[key],after:after[key],beforePresent:true,afterPresent:true});
  }
  return rows;
}
export async function createCheckpoint(stateDir, before, after, snapshot=false) {
  if(validateOptions(before).length || validateOptions(after).length)throw publicError(422,'INVALID_INPUT','Invalid checkpoint settings');
  const checkpoint={version:1,id:randomUUID(),createdAt:new Date().toISOString(),before:projectOptions(before),after:projectOptions(after)};
  checkpoint.snapshot=snapshot;
  checkpoint.changes=optionChanges(checkpoint.before,checkpoint.after);
  if(!snapshot&&!checkpoint.changes.length)return null;
  const dir=join(stateDir,'configuration-checkpoints');await mkdir(dir,{recursive:true,mode:0o700});
  await writeFileAtomic(join(dir,checkpoint.id+'.json'),JSON.stringify(checkpoint),{mode:0o600});
  const records=await checkpoints(stateDir);await pruneBackups(dir,records.map(row=>row.id),20);
  return {id:checkpoint.id,createdAt:checkpoint.createdAt,changes:checkpoint.changes};
}
export async function checkpoints(stateDir, current) {
  const dir=join(stateDir,'configuration-checkpoints');const result=[];
  const files=(await readdir(dir).catch(e=>{if(e.code==='ENOENT')return [];throw e;})).filter(file=>/^[a-f0-9-]{36}\.json$/.test(file));
  await mapLimit(files,8,async file=>{
    try {
      const [raw,meta]=await Promise.all([readFile(join(dir,file),'utf8'),backupMetadata(dir,file.slice(0,-5))]);
      const c=validateCheckpoint(JSON.parse(raw));
      if(file!==c.id+'.json')return;
      result.push({id:c.id,createdAt:c.createdAt,...meta,changes:c.snapshot&&current?optionChanges(c.before,projectOptions(current)):c.changes});
    }catch{}
  });
  return result.sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
}
const invalidPlanBots = opts => new Set(
  isPlainObject(opts?.botPlans)
    ? Object.entries(opts.botPlans).filter(([,planId])=>typeof planId!=='string'||!Object.hasOwn(opts?.botPlansCatalog??{},planId)).map(([botId])=>botId)
    : [],
);
export async function rollbackDraft(stateDir,id,selections,current,{requireSnapshotRevision=false,expectedRevision}={}){
  if(typeof id!=='string' || !/^[a-f0-9-]{36}$/.test(id) || !Array.isArray(selections) || !selections.length)throw publicError(422,'INVALID_INPUT','Invalid checkpoint selection');
  const raw=await readFile(join(stateDir,'configuration-checkpoints',id+'.json'),'utf8').catch(error=>{if(error.code==='ENOENT')throw publicError(404,'NOT_FOUND','Invalid checkpoint');throw error;});
  let c;
  try{c=validateCheckpoint(JSON.parse(raw));}
  catch(error){throw error?.httpStatus?error:publicError(422,'INVALID_INPUT','检查点文件格式无效。');}
  if(c.id!==id)throw publicError(422,'INVALID_INPUT','Invalid checkpoint');
  const normalized=projectOptions(current);
  if(c.snapshot && requireSnapshotRevision && (typeof expectedRevision!=='string' || !expectedRevision || expectedRevision!==revision(normalized)))throw publicError(409,'CONFLICT','Configuration changed; reload before saving');
  const rows=optionChanges(c.before,c.snapshot?normalized:c.after), draft=structuredClone(current);
  selections=rollbackSelections(rows,selections);
  for(const index of selections) {
    if(!Number.isInteger(index)||!rows[index])throw publicError(422,'INVALID_INPUT','Invalid checkpoint selection');
    const row=rows[index],actual=maps.has(row.key)?normalized[row.key]?.[row.target]:normalized[row.key];
    if(stable(actual)!==stable(row.afterPresent?row.after:undefined))throw publicError(409,'CONFLICT','Configuration changed since checkpoint; refresh before restoring');
    if(maps.has(row.key)){draft[row.key]??={};if(row.beforePresent)draft[row.key][row.target]=structuredClone(row.before);else delete draft[row.key][row.target];}
    else draft[row.key]=structuredClone(row.before);
  }
  const draftErrors=validateOptions(draft);
  if(draftErrors.length){
    const currentInvalidPlans=invalidPlanBots(current);
    const onlyPreexistingBotPlans=
      draftErrors.every(e=>e.field==='botPlans'&&e.code==='plan-assignment-invalid') &&
      isPlainObject(draft.botPlans) &&
      Object.keys(draft.botPlans).every(botId=>/^agt-[a-zA-Z0-9-]+$/.test(botId)) &&
      [...invalidPlanBots(draft)].every(botId=>currentInvalidPlans.has(botId));
    if(!onlyPreexistingBotPlans)throw publicError(422,'INVALID_INPUT','Select related plan changes together to retain valid assignments');
  }
  return {options:draft,selections,snapshot:c.snapshot,revision:revision(projectOptions(current)),changes:optionChanges(normalized,projectOptions(draft))};
}
export async function inspectDrift({options,state,paths,run,signal}) {
  if(!isPlainObject(options))return {rows:[],unknown:true};
  let resolved;
  try{resolved=validateOptions(options).length?options:Plans.resolve(options);}catch{return {rows:[],unknown:true};}
  const rows=[];
  let source;try{source=JSON.parse(await readFile(paths.bridge,'utf8'));}catch{}
  const gateway=gatewayModelState(source);
  const fallback=gateway.status==='connected'?gateway.model:null;
  const roster=await run(['agent','list'],{timeoutMs:5000,signal});
  if(!roster.ok || !Array.isArray(roster.json?.agents??roster.json?.bots??roster.json))return {rows:[],unknown:true};
  const bots=list(roster.json,['agents','bots']).filter(bot=>modelEligible({...resolved,pausedModels:[]},bot) || state.total?.profiles?.[bot.id]);
  await mapLimit(bots,4,async bot=>{
    const response=await run(['agent','get',bot.id],{timeoutMs:5000,signal});
    const actual=response.ok?(response.json?.agent??response.json):null;
    const owned=state.total?.profiles?.[bot.id];
    const isModelBot=modelEligible({...resolved,pausedModels:[]},bot);
    if(!actual || actual.id!==bot.id){
      if(isModelBot)rows.push({feature:'models',target:bot.id,status:'unknown'});
      if(owned)rows.push({feature:'instructions',target:bot.id,status:'unknown',readOnly:true});
      return;
    }
    if(modelEligible({...resolved,pausedModels:[]},actual)) {
      const expected=gateway.status==='connected'?modelTarget(resolved,bot.id,fallback):null,applied=state.modelApplied?.[bot.id]?.model??null;
      const status=resolved.pausedModels?.includes(bot.id)
        ?'paused'
        :gateway.status==='disconnected'
          ?'skipped'
          :gateway.status==='unknown'||!expected
            ?'unknown'
            :actual.modelPreference?.model===expected
              ?'same'
              :'drift';
      rows.push({feature:'models',target:bot.id,expected:expected??null,current:actual.modelPreference?.model??null,applied,status,revision:revision(actual.modelPreference)});
    }
    if(owned) {
      const block=owned.pending??owned.block;
      rows.push({feature:'instructions',target:bot.id,status:typeof actual.profile!=='string'?'unknown':instructionsMatch(actual.profile, block)?'same':'drift',applied:revision(owned.block),current:typeof actual.profile==='string'?revision(actual.profile):null,expected:'managed-block',readOnly:true});
    }
  },{signal});
  // Resource list membership does not prove content identity or session loading.
  for(const feature of ['mcp','skills','subagents'])rows.push({feature,target:'global',status:'unknown',readOnly:true});
  return {updatedAt:new Date().toISOString(),rows,runtimeLoaded:'unknown'};
}

// A plan binding depends on its catalog and resource scope; catalog removal also
// needs the bindings that stop referring to it. Include only changed rows.
function rollbackSelections(rows,selected){
  const result=new Set(selected);
  for(const index of result)if(!Number.isInteger(index)||!rows[index])throw publicError(422,'INVALID_INPUT','Invalid checkpoint selection');
  let changed=true;
  while(changed){changed=false;for(const index of [...result]){
    const row=rows[index];
    for(const [i,other] of rows.entries()){
      const trialDependency = (trial, related) => trial.key === 'planTrial' &&
        [trial.before, trial.after].some(value => value &&
          (related.key === 'botPlansCatalog' && related.target === value.planId ||
            related.key === 'botPlans' && related.target === value.botId));
      const needed=trialDependency(row,other)||trialDependency(other,row)||(row.key==='botPlans' && (other.key==='botPlansCatalog'&&[row.before,row.after].includes(other.target)||['modelScope','mcpScope','skillsScope'].includes(other.key)))
        ||(row.key==='botPlansCatalog'&&other.key==='botPlans'&&[other.before,other.after].includes(row.target));
      if(needed&&!result.has(i)){result.add(i);changed=true;}
    }
  }}
  return [...result].sort((a,b)=>a-b);
}
