import {desiredResources} from './resource-plan.mjs';
import {planResourceScopes} from './resource-scopes.mjs';
import {validateLibrary} from './library-schema.mjs';
import { defHash, totalTargets } from './resource-fingerprint.mjs';
import { mapLimit } from './performance.mjs';
// Read-only fingerprints. No resource body, credentials, or local paths leave this module.
import { readFile, realpath } from 'node:fs/promises';
import { combineInstructions, instructionBlock, renderSubagent } from './total.mjs';
import { sha256 as digest } from './utils.mjs';
import '../ui/i18n.js';
const { message } = globalThis.DucoroI18n;
export {skillFingerprint} from './skill-bundle.mjs';
import {skillFingerprint, skillVerificationFingerprints, findSkillSource, checkScan, isScanStopped} from './skill-bundle.mjs';
export async function contentChanges({
  paths,
  state,
  options,
  bots,
  desired,
  library: sourceLibrary,
  skillCache,
  instructionBase,
  includeInstructions = true,
  includeSubagents = true,
  signal,
  deadline,
}) {
  checkScan({signal,deadline});
  if (!paths?.library) return [];
  const library = sourceLibrary ?? validateLibrary(JSON.parse(await readFile(paths.library, {encoding:'utf8',signal}))), changes = [];
  if (!desired) {
    let exported;
    try {exported = JSON.parse(await readFile(paths.mcp,{encoding:'utf8',signal}));}
    catch (error) {if (signal?.aborted) throw error;}
    desired = desiredResources({library,options,scopes:planResourceScopes(options,bots),exported,exportReadable:!!exported,state,env:process.env});
  }
  const desiredProfiles=new Set(),desiredFiles=new Set();
  const enabled = x => x && !x.offHere && !x.disabled && x.enabled !== false;
  const skillRecords = Object.entries(state.skills ?? {}).map(([id, record]) =>
    typeof record === 'string'
      ? { scope: 'global', name: id, sourceName: id, hash: record }
      : record && typeof record === 'object' && !record.scope
        ? { ...record, scope: 'global', name: record.name ?? id, sourceName: record.sourceName ?? id }
        : record,
  ).filter(Boolean);
  const mcpRecords = Object.entries(state.mcp ?? {}).map(([id, record]) =>
    typeof record === 'string'
      ? { scope: 'global', slug: id, hash: record }
      : record && typeof record === 'object' && !record.scope
        ? { ...record, scope: 'global', slug: record.slug ?? id }
        : record,
  ).filter(Boolean);
  const sourcePaths = new Map();
  const resolveSkillPath = (sourceName) => {
    if (!sourcePaths.has(sourceName)) {
      sourcePaths.set(sourceName, findSkillSource(sourceName, [paths.skills, paths.librarySkills], { signal, deadline }));
    }
    return sourcePaths.get(sourceName);
  };
  const resolvedDirs = new Map();
  const resolveRealDir = (dir) => {
    if (!resolvedDirs.has(dir)) resolvedDirs.set(dir, realpath(dir));
    return resolvedDirs.get(dir);
  };
  const fingerprints = new Map();
  const targetSkills = skillRecords.filter(record =>
    record?.sourceName && desired?.skills.get(record.scope ?? 'global')?.has(record.sourceName),
  );
  await mapLimit(targetSkills, 4, async (record) => {
    checkScan({signal,deadline});
    try {
      const path = await resolveSkillPath(record.sourceName);
      let fingerprint;
      if (path) {
        if (skillCache) {
          const resolved = await resolveRealDir(path);
          if (!skillCache.has(resolved)) skillCache.set(resolved, skillVerificationFingerprints(resolved, {signal, deadline}, {managed: true}));
          const fullFp = await skillCache.get(resolved);
          fingerprint = { hash: fullFp.full, fileCount: fullFp.fileCount };
        } else {
          if (!fingerprints.has(path)) fingerprints.set(path,skillFingerprint(path,{signal,deadline}));
          fingerprint = await fingerprints.get(path);
        }
      }
      if (!fingerprint) throw Error();
      if (fingerprint.hash !== record.hash) changes.push({ scope: record.scope ?? 'global', kind: 'skills', name: record.sourceName, action: 'update', summary: `技能内容或文件权限变化；将核对 ${fingerprint.fileCount} 个文件`, fileCount: fingerprint.fileCount });
    } catch (error) { if (isScanStopped(error) || signal?.aborted) throw error; changes.push({ scope: record.scope ?? 'global', kind: 'skills', name: record.sourceName, action: 'unknown', summary: '技能内容暂不可读取，保留现状并等待核实' }); }
  }, { signal });
  if (options.syncLibraryMcp !== false && options.syncMcp) {
    for (const record of mcpRecords) {
      checkScan({signal,deadline});
      const source = record.sourceName
        ? desired?.mcp.get(record.scope ?? 'global')?.get(record.sourceName)
        : [...(desired?.mcp.get(record.scope ?? 'global')?.values() ?? [])].find(entry => entry.slug === record.slug);
      if (!source) continue;
      if (source.status === 'unknown') changes.push({scope:record.scope ?? 'global',kind:'mcp',name:source.name,action:'unknown',summary:'连接器内容暂不可核对，保留现状并等待核实'});
      else if (defHash(source.definition) !== record.hash) changes.push({scope:record.scope ?? 'global',kind:'mcp',name:source.name,action:'update',summary:'同名连接器的配置或工具权限发生变化；敏感字段不展示'});
    }
  }
  const targets = (includeInstructions || includeSubagents) ? totalTargets(bots, options) : [];
  if (includeInstructions && options.syncInstructions && ((enabled(library.instructions) && library.instructions.agents?.includes('ducoro')) || Object.values(options.botInstructions ?? {}).some(Boolean))) {
    try {
      let sourceText = '';
      if (enabled(library.instructions) && library.instructions.agents?.includes('ducoro')) {
        if (instructionBase !== undefined) {
          if (instructionBase === null) throw Error('Incomplete instruction export');
          sourceText = instructionBase;
        } else {
          const exported=await readFile(paths.instructions,{encoding:'utf8',signal});
          const match=/<!-- novadesk:begin[^\n]*-->\r?\n([\s\S]*?)<!-- novadesk:end -->/.exec(exported);
          if(!match)throw Error('Incomplete instruction export');sourceText=match[1];
        }
      }
      for(const bot of targets) {
        const text=combineInstructions(sourceText,options.botInstructions?.[bot.id]);
        const block = instructionBlock(text);
        if(!block)continue;
        desiredProfiles.add(bot.id);
        if((state.total?.profiles?.[bot.id]?.block??'')!==block)changes.push({scope:bot.id,kind:'instructions',name:'全局指令',action:'update',characterCount:text.length,summary:`指令内容将更新（${text.length} 字符），运行中会话需另行确认`});
      }
    } catch (error) { if (isScanStopped(error) || signal?.aborted) throw error; for(const bot of targets)desiredProfiles.add(bot.id); changes.push({ scope: 'global', kind: 'instructions', name: '全局指令', action: 'unknown', summary: '指令源文件暂不可读取' }); }
  }
  if (includeSubagents && options.syncSubagents) for (const item of library.subagents ?? []) {
    if (!enabled(item) || !(item.agents?.includes('ducoro') || options.subagentNames?.includes(item.name))) continue;
    for (const bot of targets) {
      desiredFiles.add(`${bot.id}/${item.name}`);
      try {
        if (state.total?.files?.[`${bot.id}/${item.name}`]?.hash !== digest(renderSubagent(item))) changes.push({ scope: bot.id, kind: 'subagents', name: item.name, action: 'update', summary: '子代理描述或指令内容将更新' });
      } catch { changes.push({ scope: bot.id, kind: 'subagents', name: item.name, action: 'unknown', summary: '子代理定义无法安全映射，需在诊断中处理' }); }
    }
  }
  if (includeInstructions) for(const id of Object.keys(state.total?.profiles??{}))if(!desiredProfiles.has(id))changes.push({scope:id,kind:'instructions',name:'全局指令',action:'remove',summary:'撤销此 Bot 的托管指令区块'});
  if (includeSubagents) for(const [id,owned] of Object.entries(state.total?.files??{}))if(!desiredFiles.has(id))changes.push({scope:owned.botId,kind:'subagents',name:owned.name,action:'remove',summary:'撤销此 Bot 的托管子代理文件'});
  for (const change of changes) {
    if (change.kind === 'skills' && change.action === 'update')
      change.summaryMessage = message('技能内容或文件权限变化；将核对 {0} 个文件', [change.fileCount]);
    else if (change.kind === 'instructions' && change.action === 'update')
      change.summaryMessage = message('指令内容将更新（{0} 字符），运行中会话需另行确认', [change.characterCount]);
    else change.summaryMessage = message(change.summary);
    if (change.kind === 'instructions') change.nameMessage = message('全局指令');
  }
  return changes;
}
