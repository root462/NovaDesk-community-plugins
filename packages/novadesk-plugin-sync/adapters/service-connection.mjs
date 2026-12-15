import { randomBytes } from 'node:crypto';
import { plain } from '../sync/files.mjs';

export const providerIds = ['ai-studio', 'gemini-web'];
export const packageName = 'novadesk-gemini-web';
const specPattern = /^(?:npm:)?novadesk-gemini-web(?:@(?:latest|[\d]+\.[\d]+\.[\d]+(?:-[\w.-]+)?))?$/;
const slotOf = (slot, id) => slot === id || slot.startsWith(`${id}#`);
const record = (object, fields) =>
  Object.fromEntries(fields.filter((k) => Object.hasOwn(object, k)).map((k) => [k, object[k]]));
function remoteURL(value) {
  try {
    const url = new URL(value);
    if (
      ['https:', 'http:'].includes(url.protocol) &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      !['localhost', '[::1]', '0.0.0.0'].includes(url.hostname) &&
      !url.hostname.startsWith('127.') &&
      /\/v1\/?$/.test(url.pathname)
    )
      return url.href.replace(/\/$/, '');
  } catch {
    /* A local or unrecognized login stays on its device. */
  }
  return null;
}
function allowedAuth(id, value) {
  if (
    !plain(value) ||
    value.type !== 'api' ||
    typeof value.key !== 'string' ||
    !value.key ||
    !plain(value.metadata)
  )
    return null;
  const baseURL = remoteURL(value.metadata.baseURL);
  if (
    !baseURL ||
    value.metadata.managed ||
    value.metadata.account !== undefined ||
    value.metadata.mode === 'task'
  )
    return null;
  return {
    type: 'api',
    key: value.key,
    metadata: id === 'ai-studio' ? { mode: 'studio', managed: false, baseURL } : { baseURL },
  };
}
export function registration(doc) {
  const row = doc.plugins.find((item) => specPattern.test(item.spec));
  if (!row) return null;
  return {
    spec: row.spec,
    allowInsecureBaseURL: row.options?.allowInsecureBaseURL === true,
    ...(typeof row.options?.studio?.allowInsecureBaseURL === 'boolean'
      ? { studioAllowInsecureBaseURL: row.options.studio.allowInsecureBaseURL }
      : {}),
  };
}
export function mergeRegistration(doc, value) {
  if (!plain(value) || !specPattern.test(value.spec)) throw Error('Gemini 插件登记无效');
  let row = doc.plugins.find((item) => specPattern.test(item.spec));
  if (!row) {
    row = { spec: value.spec };
    doc.plugins.push(row);
  }
  row.options = {
    ...row.options,
    allowInsecureBaseURL: value.allowInsecureBaseURL === true,
  };
  const studio = { ...row.options.studio };
  if (typeof value.studioAllowInsecureBaseURL === 'boolean')
    studio.allowInsecureBaseURL = value.studioAllowInsecureBaseURL;
  else delete studio.allowInsecureBaseURL;
  if (Object.keys(studio).length) row.options.studio = studio;
  else delete row.options.studio;
}
// The service URL identifies a deployed endpoint. Multiple keys for the same
// endpoint need an explicit mapping; guessing can silently switch accounts.
export function connectionFields(id, docs) {
  if (!providerIds.includes(id)) throw Error('未知供应商');
  const row = docs.settings.providers.find((p) => p.id === id);
  const fields = { auth: [], cards: [], settings: row ? record(row, ['models', 'proxy']) : null };
  for (const [slot, raw] of Object.entries(docs.auth)) {
    if (!slotOf(slot, id)) continue;
    const auth = allowedAuth(id, raw);
    if (!auth) continue;
    const url = auth.metadata.baseURL;
    if (fields.auth.some((record) => record.metadata.baseURL === url))
      throw Error('同一服务有多组密钥，需要明确账号映射');
    fields.auth.push(auth);
    const card = docs.cards.find((c) => c.agent === `plugin:${id}` && c.home === slot);
    if (card)
      fields.cards.push({
        url,
        user: card.user,
        alias: row?.accountNames?.[card.user.toLowerCase()] || '',
        ...record(card, ['on', 'first', 'order']),
      });
  }
  fields.auth.sort((a, b) => a.metadata.baseURL.localeCompare(b.metadata.baseURL));
  fields.cards.sort((a, b) => a.url.localeCompare(b.url));
  return fields;
}
export function mergeConnection(id, docs, changes) {
  if (!providerIds.includes(id)) throw Error('未知供应商');
  const agent = `plugin:${id}`;
  const slots = new Map();
  for (const [slot, raw] of Object.entries(docs.auth)) {
    const auth = slotOf(slot, id) && allowedAuth(id, raw);
    if (auth) slots.set(auth.metadata.baseURL, slot);
  }
  if (changes.auth)
    for (const value of changes.auth) {
      const auth = allowedAuth(id, value);
      if (!auth) throw Error('仅可恢复已部署服务的连接密钥');
      const url = auth.metadata.baseURL;
      let slot = slots.get(url);
      if (!slot) {
        slot = Object.hasOwn(docs.auth, id) ? `${id}#${randomBytes(8).toString('hex')}` : id;
        slots.set(url, slot);
      }
      docs.auth[slot] = auth;
    }
  let row = docs.settings.providers.find((p) => p.id === id);
  if ((changes.settings || changes.cards?.length) && !row) {
    row = { id, name: id === 'ai-studio' ? 'Google AI Studio' : 'Gemini Web', key: '' };
    docs.settings.providers.push(row);
  }
  if (changes.settings) {
    const { models, proxy } = changes.settings;
    if (models !== undefined && (!Array.isArray(models) || !models.every((m) => typeof m === 'string')))
      throw Error('模型清单无效');
    if (proxy !== undefined && typeof proxy !== 'string') throw Error('供应商代理类型无效');
    if (models !== undefined) row.models = models;
    if (proxy !== undefined) row.proxy = proxy;
  }
  for (const item of changes.cards || []) {
    const slot = slots.get(item.url);
    if (
      !slot ||
      typeof item.user !== 'string' ||
      !item.user.trim() ||
      item.user.length > 512 ||
      typeof item.alias !== 'string'
    )
      throw Error('卡片需要相应的服务连接');
    let card = docs.cards.find((c) => c.agent === agent && c.home === slot);
    if (!card) {
      card = {
        agent,
        home: slot,
        id: randomBytes(8).toString('hex'),
        auth: null,
        seen: new Date().toISOString(),
      };
      docs.cards.push(card);
    }
    if (item.first) for (const c of docs.cards) if (c.agent === agent) delete c.first;
    card.user = item.user;
    for (const k of ['on', 'first', 'order']) {
      if (item[k] === undefined) delete card[k];
      else if (k === 'order' ? Number.isSafeInteger(item[k]) : typeof item[k] === 'boolean')
        card[k] = item[k];
      else throw Error('卡片状态无效');
    }
    row.accountNames ??= {};
    const user = item.user.toLowerCase();
    if (['__proto__', 'constructor', 'prototype'].includes(user)) throw Error('卡片名称无效');
    if (item.alias) row.accountNames[user] = item.alias;
    else delete row.accountNames[user];
  }
}
