import { readFileSync } from 'node:fs';
import { extname, basename } from 'node:path';
import { runInNewContext } from 'node:vm';
import { appearanceKeys, appearanceSettings, builtin, builtinNames, digest, exactFields, findVersion, hex, mergeFields, profileId, scopes } from './data.mjs';
import { defaultOptions } from '../options/index.mjs';
import { readLimited } from './icons.mjs';
import { compositionFields, compositionOf, compactComposition, validateComposition, figures, finishes } from './composition.mjs';

const settingsPage = new URL('../page/settings/', import.meta.url);
const source = file => readFileSync(new URL(file, settingsPage), 'utf8');
export const appearanceSchema = JSON.parse(source('appearance.schema.json'));
const template = JSON.parse(source('background-template.vane.json'));
const guide = source('background-authoring.md');
const artwork = runInNewContext([source('cloud-art.js'), source('appearance-gallery.js'),
  '[vaneAppearancePresets({},false), vaneAppearancePresets({},true)]'].join('\n'));
const effects = new Map(artwork[0].slice(1).map((row, i) => [row.id, { ...row.effect, lightSvg: artwork[1][i + 1].effect.svg }]));
const ocean = runInNewContext(source('ocean-art.js') + '\nvaneOcean.effect(0)');
effects.set('builtin-ocean', ocean);
const themes = ['system','light','dark'];
const materials = ['solid','translucent','glass'];
const ambients = ['standard','soft','off'];
const tokens = ['type-caption','type-control','type-body','type-title','type-metric','type-overview','gap-xs','gap-sm','gap-md','gap-lg','gap-xl','gap-2xl','radius-control','radius-popup','radius-panel','control-min','row-min','settings-max'];
export const appearanceHelp = () => ({ schema: appearanceSchema, defaults: appearanceSettings(defaultOptions), template, guide, parts: { backgrounds: builtinNames, figures, finishes } });

export function svgBytes(text) {
  if (typeof text !== 'string' || !text.trim() || Buffer.byteLength(text) > 262144 || /<!DOCTYPE|<!ENTITY|<(?:[\w.-]+:)?(?:script|foreignObject)(?:[\s/>])|\son[a-z]+\s*=/i.test(text)) throw Error('SVG 需为 256 KiB 以内的独立文件。');
  try {
    const xml = Bun.XML.parse(text);
    if (xml.svg?.['@xmlns'] !== 'http://www.w3.org/2000/svg') throw Error();
  } catch { throw Error('无法解析 SVG，请检查文件格式。'); }
  // Custom source is only served as an image, never injected as markup.
  return Buffer.from(text);
}

export function validateResponse(value) {
  exactFields(value, ['movement','speedWeight','maxSpeed'], '背景响应字段无效。');
  if (!['drift','orbit'].includes(value.movement) || !Number.isFinite(value.speedWeight) || value.speedWeight < 0 || value.speedWeight > 1 ||
      !Number.isFinite(value.maxSpeed) || value.maxSpeed <= 0 || value.maxSpeed > 4) throw Error('背景响应的运动方式、速度权重或上限无效。');
}

export function validateAppearanceFields({ name, settings, tokens: parameters }) {
  if (typeof name !== 'string' || !name.trim() || name.length > 60) throw Error('请输入 1–60 字的方案名。');
  exactFields(settings, appearanceKeys, '外观参数包含未知字段。');
  if (!themes.includes(settings.theme) || !materials.includes(settings.canvasMaterial) || !materials.includes(settings.controlMaterial) ||
      !ambients.includes(settings.ambient) || typeof settings.motion !== 'boolean' || !Number.isFinite(settings.motionScale) || settings.motionScale <= 0 ||
      !Number.isInteger(settings.nodePadding) || settings.nodePadding < 0 || settings.nodePadding > 12 ||
      !Number.isInteger(settings.effectBrightness) || settings.effectBrightness < 0 || settings.effectBrightness > 100 ||
      (settings.textColor !== '' && (typeof settings.textColor !== 'string' || !hex.test(settings.textColor)))) throw Error('方案参数无效。');
  exactFields(parameters, tokens, '样式参数包含未知字段。');
  for (const [key, value] of Object.entries(parameters)) {
    const [min, max] = key === 'settings-max' ? [320,1600] : key.startsWith('type-') ? [9,48] : [0,96];
    if (!Number.isFinite(value) || value < min || value > max) throw Error(`样式参数 ${key} 无效。`);
  }
}

export function saveEffect(effect, addBlob) {
  if (effect === null) return null;
  exactFields(effect, ['name','svg','lightSvg','response'], '背景效果字段无效。');
  if (typeof effect.name !== 'string' || !effect.name.trim() || effect.name.length > 180) throw Error('效果缺少文件名。');
  if (effect.response !== undefined) validateResponse(effect.response);
  const dark = svgBytes(effect.svg), light = effect.lightSvg === undefined ? null : svgBytes(effect.lightSvg);
  return { name: effect.name, digest: addBlob(dark), ...(light && { lightDigest: addBlob(light) }), ...(effect.response && { response: effect.response }) };
}

export function checkEffectRef(ref, reader) {
  if (ref === null) return;
  if (ref?.builtin) {
    exactFields(ref, ['builtin'], '内置效果无效。');
    if (!effects.has(ref.builtin)) throw Error('找不到该内置效果。');
    return;
  }
  exactFields(ref, ['name','digest','lightDigest','response'], '效果引用包含未知字段。');
  if (typeof ref.name !== 'string' || !ref.name.trim() || ref.name.length > 180 || !digest.test(ref.digest)) throw Error('效果引用无效。');
  svgBytes(reader(ref.digest).toString('utf8'));
  if (ref.lightDigest !== undefined) {
    if (!digest.test(ref.lightDigest)) throw Error('浅色效果摘要无效。');
    svgBytes(reader(ref.lightDigest).toString('utf8'));
  }
  if (ref.response !== undefined) validateResponse(ref.response);
}

export function getAppearance(state, storage, id, revision) {
  const row = findVersion(state, id, revision);
  const { name, settings, tokens, effectRef } = row;
  const effect = effects.get(id) || (effectRef?.builtin ? effects.get(effectRef.builtin) : effectRef ? {
    name: effectRef.name, svg: storage.blob(effectRef.digest).toString('utf8'),
    ...(effectRef.lightDigest && { lightSvg: storage.blob(effectRef.lightDigest).toString('utf8') }), ...(effectRef.response && { response: effectRef.response }),
  } : null);
  const composition = compositionOf(row);
  return { format: 'vane-appearance', schemaVersion: Object.keys(composition).length ? 2 : 1,
    id, revision: row.revision, name, settings, tokens, effect, ...composition };
}

export function validateAppearanceDocument(value) {
  const fields = ['format','schemaVersion','id','revision','name','settings','tokens','effect','surface'];
  if (value?.schemaVersion === 2) fields.push(...compositionFields);
  exactFields(value, fields, '方案文件包含未知字段。');
  if (value.format !== 'vane-appearance' || ![1,2].includes(value.schemaVersion) ||
      typeof value.id !== 'string' || !profileId.test(value.id) ||
      (value.revision !== undefined && (!Number.isSafeInteger(value.revision) || value.revision < 1))) throw Error('请选择 Vane 外观方案文件。');
  validateAppearanceFields(value);
  validateComposition(value);
  saveEffect(value.effect, () => '');
  return value;
}

export function appearanceFile(file) {
  const text = readLimited(file, 524288).toString('utf8');
  if (extname(file).toLowerCase() === '.svg') return { effect: { name: basename(file), svg: text } };
  const value = JSON.parse(text);
  if (value?.format === 'vane-appearance' && value.schemaVersion === 1) {
    exactFields(value, ['format','schemaVersion','id','revision','name','settings','tokens','effect','surface'], '方案文件包含未知字段。');
  } else validateAppearanceDocument(value);
  return Object.fromEntries(['name','settings','tokens','effect',...compositionFields].filter(key => Object.hasOwn(value, key)).map(key => [key, value[key]]));
}

export function saveAppearance(state, storage, addBlob, args, filePatch = {}) {
  const { id, base_revision: baseRevision, scope = 'embedded' } = args;
  if (typeof id !== 'string' || !profileId.test(id) || builtin(id) || !scopes.includes(scope)) throw Error('请输入有效的自定义方案 ID 和场景。');
  const profile = state.appearance.profiles.find(row => row.id === id);
  const display = state.displays[scope];
  const previous = profile?.revisions.at(-1);
  if (previous && previous.revision !== baseRevision) {
    const error = Error(`方案已经修改，最新修订为 ${previous.revision}。`);
    error.status = 409;
    throw error;
  }
  const base = args.fromActive ? findVersion(state, display.active.profileId, display.active.revision)
    : previous || findVersion(state, display.active.profileId, display.active.revision);
  const baseEffectRef = previous || !effects.has(display.active.profileId) ? base.effectRef : { builtin: display.active.profileId };
  const patch = mergeFields(filePatch, args.patch || {});
  exactFields(patch, ['name','settings','tokens','effect','assetOnly',...compositionFields], '方案补丁包含未知字段。');
  const { name, settings, tokens } = mergeFields({ name: base.name, settings: base.settings, tokens: base.tokens },
    Object.fromEntries(Object.entries(patch).filter(([key]) => ['name','settings','tokens'].includes(key))));
  let effectRef = baseEffectRef;
  if (Object.hasOwn(patch, 'effect')) {
    const carried = patch.effect && !args.replaceEffect && !filePatch.effect ? getAppearance(state, storage, previous ? id : display.active.profileId,
      previous ? previous.revision : display.active.revision).effect : null;
    effectRef = saveEffect(carried ? mergeFields(carried, patch.effect) : patch.effect, addBlob);
  }
  const revision = (previous?.revision || 0) + 1;
  const composition = { ...compositionOf(base), ...compositionOf(patch) };
  const assetOnly = patch.assetOnly ?? base.assetOnly;
  if (patch.assetOnly !== undefined && typeof patch.assetOnly !== 'boolean') throw Error('背景库标识无效。');
  if (assetOnly && !effectRef) throw Error('背景预设需要有效原件。');
  validateComposition(composition);
  const row = { revision, name: typeof name === 'string' ? name.trim() : name, settings, tokens, effectRef,
    ...compactComposition(composition), ...(assetOnly && { assetOnly: true }) };
  validateAppearanceFields(row);
  if (assetOnly || Object.keys(compositionOf(row)).length || effectRef?.builtin === 'builtin-ocean') state.schemaVersion = 3;
  if (previous && JSON.stringify({ ...row, revision: previous.revision }) === JSON.stringify(previous)) return { id, ...previous, unchanged: true };
  if (profile) profile.revisions.push(row);
  else state.appearance.profiles.push({ id, revisions: [row] });
  return { id, ...row };
}

export function listAppearance(state) {
  return { active: Object.fromEntries(scopes.map(scope => [scope, state.displays[scope].active])), profiles: [
    ...Object.entries(builtinNames).map(([id, name]) => ({ id, builtin: true, revisions: [{ name, revision: 1 }] })),
    ...state.appearance.profiles.map(({ id, revisions }) => ({ id, builtin: false, revisions: revisions.map(({ name, revision, assetOnly }) => ({ name, revision, ...(assetOnly && {assetOnly}) })) })),
  ] };
}
