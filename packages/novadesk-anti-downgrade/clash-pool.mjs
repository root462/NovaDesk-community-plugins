import { readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const DEFAULT_SYNC_INTERVAL_MS = 30 * 60_000;

const VALID_PROXY_TYPES = new Set([
  'vless', 'vmess', 'trojan', 'ss', 'ssr', 'anytls',
  'http', 'socks5', 'hysteria', 'hysteria2', 'tuic', 'wireguard',
]);
const NOISE_NODE_RE = /剩余|到期|套餐|官网|流量|更新订阅|通知|防失联|电报|交流群|说明|请经常|reset|expire|traffic|allowlist only|disable url test|public welfare|residential & quality/i;
const PLACEHOLDER_SERVERS = new Set(['127.0.0.1', '0.0.0.0', 'localhost', 'example.com']);

export function clashBaseDir() {
  return join(process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'), 'io.github.clash-verge-rev.clash-verge-rev');
}

function parseYaml(raw) {
  if (typeof Bun !== 'undefined' && Bun.YAML?.parse) return Bun.YAML.parse(raw);
  throw Error('当前运行环境缺少 YAML 解析器（需要 Bun.YAML）');
}

function stringifyYaml(obj) {
  if (typeof Bun !== 'undefined' && Bun.YAML?.stringify) return Bun.YAML.stringify(obj, null, 2);
  throw Error('当前运行环境缺少 YAML 序列化器（需要 Bun.YAML）');
}

async function atomicWrite(path, content) {
  const tmp = `${path}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(tmp, content, 'utf8');
  await rename(tmp, path);
}

function cloneNode(node) {
  return JSON.parse(JSON.stringify(node));
}

function parseUserinfo(headerValue) {
  const text = String(headerValue || '').trim();
  if (!text) return null;
  const out = {};
  for (const part of text.split(';')) {
    const [k, v] = part.split('=').map(s => String(s || '').trim().toLowerCase());
    if (!k || !v) continue;
    const n = Number(v);
    if (Number.isFinite(n) && ['upload', 'download', 'total', 'expire'].includes(k)) {
      out[k] = Math.trunc(n);
    }
  }
  return Object.keys(out).length ? out : null;
}

function detectNodeRegion(name, server = '') {
  const s = `${name || ''} ${server || ''}`;
  if (/🇹🇼|台湾|台灣|台北|台中|高雄|hinet|taichung|taipei|\btw\b/i.test(s)) return 'TW';
  if (/🇺🇸|美国|美國|纽约|紐約|洛杉矶|旧金山|达拉斯|芝加哥|西雅图|圣何塞|凤凰城|迈阿密|spectrum|at&t|\bus\b/i.test(s)) return 'US';
  if (/🇯🇵|日本|东京|大阪|\bjp\b/i.test(s)) return 'JP';
  if (/🇸🇬|新加坡|狮城|\bsg\b/i.test(s)) return 'SG';
  if (/🇭🇰|香港|\bhk\b/i.test(s)) return 'HK';
  return 'OTHER';
}

function nodeQualityScore(name, region, profilePriority = 50) {
  let score = 0;
  if (region === 'TW') score += 50;
  else if (region === 'US') score += 35;
  else if (region === 'JP' || region === 'SG') score += 20;
  if (profilePriority < 5) score += 35;
  if (/hinet|家宽|住宅|原生|isp|static|fixed|静态/i.test(name)) score += 25;
  return score;
}

export function suggestShortNodeName(rawName, region) {
  let s = String(rawName || '').trim();
  s = s.replace(/\s*\|\s*⬇️.*$/i, '')
    .replace(/[\u{1F1E6}-\u{1F1FF}]/gu, '')
    .replace(/^[\s/|·\-_]+|[\s/|·\-_]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const slashMatch = s.match(/^\/?([\u4e00-\u9fa5A-Za-z]+)\/(\d+)\/?$/);
  if (slashMatch) s = `${slashMatch[1]}${slashMatch[2]}`;
  s = s.trim();
  if (!s) s = region === 'TW' ? '台湾节点' : region === 'US' ? '美国节点' : '自定义节点';
  return s.slice(0, 18);
}

export async function listClashSubscriptionNodes(existingPool = [], existingCustom = [], profile = {}) {
  const baseDir = clashBaseDir();
  const profilesDir = join(baseDir, 'profiles');
  const profilesRaw = await readFile(join(baseDir, 'profiles.yaml'), 'utf8');
  const parsedProfiles = parseYaml(profilesRaw);
  const now = Date.now();

  const priorityMap = profile?.profilePriority || {};
  const builtInHosts = new Set((profile?.builtInHosts || []).map(h => String(h || '').toLowerCase()));
  const existingCustomKeys = new Set(
    (Array.isArray(existingCustom) ? existingCustom : [])
      .map(c => `${c.clashProfileUid || ''}::${c.sourceNodeName || ''}`.toLowerCase())
  );
  const builtInUids = new Set((profile?.presetProxies || []).map(p => p.clashProfileUid).filter(Boolean));

  const remoteItems = (parsedProfiles?.items || [])
    .filter(item => item?.type === 'remote' && item?.uid && item?.file)
    .sort((a, b) => (priorityMap[a.uid] ?? 50) - (priorityMap[b.uid] ?? 50));

  const profiles = [];
  const nodes = [];

  for (const item of remoteItems) {
    const uid = String(item.uid);
    const profileName = String(item.name || uid).replace(/^['"]+|['"]+$/g, '').trim();
    const expireSec = Number(item?.extra?.expire || 0);
    const daysLeft = expireSec > 0 ? Math.ceil((expireSec * 1000 - now) / 86_400_000) : null;
    if (daysLeft !== null && daysLeft <= 0) continue;

    let doc;
    try {
      doc = parseYaml(await readFile(join(profilesDir, String(item.file)), 'utf8'));
    } catch { continue; }

    const rawProxies = Array.isArray(doc?.proxies) ? doc.proxies : [];
    let usefulCount = 0;
    const seenNames = new Set();

    for (const p of rawProxies) {
      if (!p || typeof p !== 'object') continue;
      const type = String(p.type || '').toLowerCase();
      const name = String(p.name || '').trim();
      const server = String(p.server || '').trim();
      if (!name || !server || !VALID_PROXY_TYPES.has(type)) continue;
      if (NOISE_NODE_RE.test(name)) continue;
      if (PLACEHOLDER_SERVERS.has(server.toLowerCase())) continue;
      if (seenNames.has(name)) continue;
      seenNames.add(name);

      usefulCount++;
      const region = detectNodeRegion(name, server);
      const customKey = `${uid}::${name}`.toLowerCase();
      const alreadyBuiltIn = builtInHosts.has(server.toLowerCase()) && builtInUids.has(uid);
      const alreadyAdded = existingCustomKeys.has(customKey) || alreadyBuiltIn;

      nodes.push({
        key: `${uid}::${name}`,
        profileUid: uid,
        profileName,
        daysLeft,
        name,
        suggestedName: suggestShortNodeName(name, region),
        type,
        server,
        port: Number(p.port || 0),
        region,
        alreadyAdded,
        alreadyBuiltIn,
        score: nodeQualityScore(name, region, priorityMap[uid] ?? 50),
      });
    }

    if (usefulCount > 0) {
      profiles.push({ uid, name: profileName, daysLeft, count: usefulCount });
    }
  }

  nodes.sort((a, b) =>
    (a.alreadyAdded ? 1 : 0) - (b.alreadyAdded ? 1 : 0) ||
    b.score - a.score ||
    (priorityMap[a.profileUid] ?? 50) - (priorityMap[b.profileUid] ?? 50) ||
    a.name.localeCompare(b.name)
  );

  return { profiles, nodes };
}

export async function resolveClashSubscriptionNode(profileUid, nodeName) {
  const baseDir = clashBaseDir();
  const profilesDir = join(baseDir, 'profiles');
  const parsedProfiles = parseYaml(await readFile(join(baseDir, 'profiles.yaml'), 'utf8'));
  const item = (parsedProfiles?.items || []).find(i => i?.type === 'remote' && String(i.uid) === String(profileUid));
  if (!item?.file) throw Error('未找到对应的 Clash 订阅');
  const doc = parseYaml(await readFile(join(profilesDir, String(item.file)), 'utf8'));
  const found = (Array.isArray(doc?.proxies) ? doc.proxies : []).find(p => p && String(p.name || '').trim() === String(nodeName || '').trim());
  if (!found) throw Error('该订阅中未找到所选节点（可能已更新，请刷新列表）');

  const nodeConfig = cloneNode(found);
  delete nodeConfig['dialer-proxy'];
  const profileName = String(item.name || profileUid).replace(/^['"]+|['"]+$/g, '').trim();
  const region = detectNodeRegion(nodeConfig.name, nodeConfig.server);
  return {
    profileUid: String(item.uid),
    profileName,
    sourceNodeName: String(found.name).trim(),
    suggestedName: suggestShortNodeName(found.name, region),
    region,
    nodeConfig,
  };
}

export async function allocateCustomPort(existingPool = [], existingCustom = [], startPort = 17901) {
  const used = new Set();
  for (const p of existingPool || []) {
    try {
      const port = Number(new URL(p.url).port);
      if (port > 0) used.add(port);
    } catch {}
  }
  for (const c of existingCustom || []) {
    if (Number.isInteger(c?.port)) used.add(c.port);
  }
  try {
    const liveCfg = parseYaml(await readFile(join(clashBaseDir(), 'clash-verge.yaml'), 'utf8'));
    for (const l of liveCfg?.listeners || []) {
      if (Number.isInteger(l?.port)) used.add(l.port);
    }
  } catch {}
  const base = Math.max(1025, Number(startPort) || 17901);
  for (let port = base; port <= base + 199; port++) {
    if (!used.has(port)) return port;
  }
  throw Error(`可用本地代理端口已满（${base}-${base + 199}）`);
}

function upsertProxy(proxies, node) {
  const idx = proxies.findIndex(p => p && p.name === node.name);
  if (idx >= 0) proxies[idx] = node;
  else proxies.push(node);
}

function resolvePoolDialer(proxies, groups, preferredDialer = '') {
  if (preferredDialer) {
    const hasGroup = groups.some(g => g?.name === preferredDialer);
    const hasProxy = proxies.some(p => p?.name === preferredDialer);
    if (hasGroup || hasProxy) return preferredDialer;
  }
  return '';
}

function applyCustomNodesToLiveConfig(cfg, customClashNodes = [], preferredDialer = '') {
  const specs = (Array.isArray(customClashNodes) ? customClashNodes : [])
    .filter(c => c && Number.isInteger(c.port) && c.clashNodeName && c.clashGroup && c.listenerName && c.nodeConfig);
  const proxies = (Array.isArray(cfg.proxies) ? cfg.proxies : [])
    .filter(p => p && !/^自定义-\d+/.test(String(p.name || '')))
    .map(cloneNode);
  const groups = (Array.isArray(cfg['proxy-groups']) ? cfg['proxy-groups'] : [])
    .filter(g => g && !/^出口-自定义-\d+/.test(String(g.name || '')))
    .map(cloneNode);
  const listeners = (Array.isArray(cfg.listeners) ? cfg.listeners : [])
    .filter(l => l && !/^codex-custom-\d+/.test(String(l.name || '')))
    .map(cloneNode);

  const dialer = resolvePoolDialer(proxies, groups, preferredDialer);

  for (const spec of specs) {
    const copy = cloneNode(spec.nodeConfig);
    copy.name = spec.clashNodeName;
    if (spec.useFront !== false && dialer) copy['dialer-proxy'] = dialer;
    else delete copy['dialer-proxy'];
    upsertProxy(proxies, copy);
    groups.push({ name: spec.clashGroup, type: 'select', proxies: [spec.clashNodeName] });
    listeners.push({ name: spec.listenerName, type: 'mixed', port: spec.port, listen: '127.0.0.1', proxy: spec.clashGroup });
  }
  return { ...cfg, proxies, 'proxy-groups': groups, listeners };
}

function serializeCustomSpecs(customClashNodes = []) {
  return JSON.stringify(
    (Array.isArray(customClashNodes) ? customClashNodes : [])
      .filter(c => c && Number.isInteger(c.port) && c.clashNodeName && c.clashGroup && c.listenerName && c.nodeConfig)
      .map(c => ({
        port: c.port,
        listenerName: c.listenerName,
        clashGroup: c.clashGroup,
        clashNodeName: c.clashNodeName,
        useFront: c.useFront !== false,
        nodeConfig: c.nodeConfig,
      })),
    null,
    2
  );
}

async function patchClashScripts(profilesDir, scriptFiles = [], { customClashNodes = null, slotUpdates = null } = {}) {
  for (const f of scriptFiles || []) {
    const fp = join(profilesDir, String(f));
    let txt;
    try { txt = await readFile(fp, 'utf8'); } catch { continue; }
    let next = txt;

    if (slotUpdates && slotUpdates.size) {
      const m = next.match(/var poolNodes = (\[[\s\S]*?\])\.map\(/);
      if (m) {
        try {
          const arr = JSON.parse(m[1]);
          if (Array.isArray(arr)) {
            const updated = arr.map(n => (n && slotUpdates.has(n.name) ? cloneNode(slotUpdates.get(n.name)) : n));
            for (const [slotName, slotNode] of slotUpdates.entries()) {
              if (!updated.some(n => n?.name === slotName)) {
                updated.push(cloneNode(slotNode));
              }
            }
            next = next.replace(m[0], `var poolNodes = ${JSON.stringify(updated, null, 2)}.map(`);
          }
        } catch {}
      }
    }

    if (customClashNodes !== null) {
      const mCustom = next.match(/var customSpecs = \[[\s\S]*?\];/);
      if (mCustom) {
        next = next.replace(mCustom[0], `var customSpecs = ${serializeCustomSpecs(customClashNodes)};`);
      }
    }

    if (next !== txt) await atomicWrite(fp, next);
  }
}

async function reloadClashConfig(clashPipeRequest, yamlPayload) {
  if (!clashPipeRequest) return false;
  let prevSelections = {};
  try {
    const beforeProxies = (await clashPipeRequest('/proxies', 'GET'))?.proxies || {};
    for (const [gName, info] of Object.entries(beforeProxies)) {
      if (info?.type === 'Selector' && info?.now) prevSelections[gName] = info.now;
    }
  } catch {}

  await clashPipeRequest('/configs?force=true', 'PUT', { payload: yamlPayload });

  try {
    const afterProxies = (await clashPipeRequest('/proxies', 'GET'))?.proxies || {};
    const restoreJobs = [];
    for (const [gName, choice] of Object.entries(prevSelections)) {
      const g = afterProxies[gName];
      if (g && Array.isArray(g.all) && g.all.includes(choice) && g.now !== choice) {
        restoreJobs.push(clashPipeRequest(`/proxies/${encodeURIComponent(gName)}`, 'PUT', { name: choice }));
      }
    }
    if (restoreJobs.length) await Promise.allSettled(restoreJobs);
  } catch {}
  return true;
}

export async function applyCustomNodesToClash({ customClashNodes = [], clashPipeRequest, profile = {} } = {}) {
  const baseDir = clashBaseDir();
  const profilesDir = join(baseDir, 'profiles');
  const clashVergePath = join(baseDir, 'clash-verge.yaml');

  if (Array.isArray(profile?.clashScripts) && profile.clashScripts.length) {
    await patchClashScripts(profilesDir, profile.clashScripts, { customClashNodes });
  }

  const liveRaw = await readFile(clashVergePath, 'utf8');
  const liveCfg = parseYaml(liveRaw);
  const nextLiveCfg = applyCustomNodesToLiveConfig(liveCfg, customClashNodes, profile?.poolDialer || '');
  const nextLiveYaml = stringifyYaml(nextLiveCfg);

  await atomicWrite(clashVergePath, nextLiveYaml);
  await reloadClashConfig(clashPipeRequest, nextLiveYaml);
}

// --- Optional config-driven subscription sync (driven entirely by external quota-guard-profile.json) ---

function normalizeDedicatedNode(node, src) {
  const clean = cloneNode(node);
  clean.name = src.nodeName;
  if (src.serverRewrite?.from && src.serverRewrite?.to && clean.server === src.serverRewrite.from) {
    clean.server = src.serverRewrite.to;
  }
  delete clean['dialer-proxy'];
  return clean;
}

function extractMultiSlotNodes(proxies, src) {
  const filterRe = src.nameFilter ? new RegExp(src.nameFilter, 'i') : null;
  const candidates = (Array.isArray(proxies) ? proxies : []).filter(p =>
    p && typeof p === 'object' && VALID_PROXY_TYPES.has(String(p.type || '').toLowerCase()) &&
    (!filterRe || filterRe.test(String(p.name || '')))
  );
  const slots = Array.isArray(src.slots) ? src.slots : [];
  const picked = new Map();
  const used = new Set();

  for (const slot of slots) {
    const matchRe = slot.serverMatch ? new RegExp(slot.serverMatch, 'i') : null;
    if (!matchRe) continue;
    const idx = candidates.findIndex((p, i) => !used.has(i) && matchRe.test(String(p.server || '')));
    if (idx >= 0) {
      used.add(idx);
      const copy = cloneNode(candidates[idx]);
      copy.name = slot.name;
      delete copy['dialer-proxy'];
      picked.set(slot.name, copy);
    }
  }
  for (const slot of slots) {
    if (picked.has(slot.name)) continue;
    const idx = candidates.findIndex((_, i) => !used.has(i));
    if (idx < 0) break;
    used.add(idx);
    const copy = cloneNode(candidates[idx]);
    copy.name = slot.name;
    delete copy['dialer-proxy'];
    picked.set(slot.name, copy);
  }
  return slots.map(s => picked.get(s.name)).filter(Boolean);
}

async function fetchSubscriptionText(url, viaProxy, fetchProxy = 'http://127.0.0.1:7897') {
  const attempts = viaProxy && fetchProxy
    ? [{ proxy: fetchProxy }, { proxy: '' }]
    : fetchProxy
      ? [{ proxy: '' }, { proxy: fetchProxy }]
      : [{ proxy: '' }];
  let lastErr;
  for (const opt of attempts) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': 'clash-verge/v2.2.3' },
        signal: AbortSignal.timeout(12_000),
        ...(opt.proxy ? { proxy: opt.proxy } : {}),
      });
      if (!res.ok) throw Error(`HTTP ${res.status}`);
      const text = await res.text();
      if (!text || !text.includes('proxies:')) throw Error('订阅内容缺少 proxies 字段');
      return { text, userinfo: parseUserinfo(res.headers.get('subscription-userinfo')) };
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || Error('拉取订阅失败');
}

function readProfileUrlsFromYaml(profilesRaw) {
  const parsed = parseYaml(profilesRaw);
  const urls = new Map();
  for (const item of parsed?.items || []) {
    if (item?.uid && item?.url) urls.set(String(item.uid), String(item.url).trim());
  }
  return urls;
}

function updateProfilesYamlMetadata(profilesRaw, updates) {
  let out = profilesRaw;
  for (const [uid, meta] of updates.entries()) {
    const marker = `- uid: ${uid}`;
    const start = out.indexOf(marker);
    if (start < 0) continue;
    const nextIdx = out.indexOf('\n- uid: ', start + marker.length);
    const end = nextIdx >= 0 ? nextIdx : out.length;
    let block = out.slice(start, end);
    if (meta.updatedSec && /^  updated:\s*\d+/m.test(block)) {
      block = block.replace(/^  updated:\s*\d+/m, `  updated: ${meta.updatedSec}`);
    }
    if (meta.userinfo) {
      for (const field of ['upload', 'download', 'total', 'expire']) {
        if (meta.userinfo[field] == null) continue;
        const re = new RegExp(`^    ${field}:\\s*\\d+`, 'm');
        if (re.test(block)) block = block.replace(re, `    ${field}: ${meta.userinfo[field]}`);
      }
    }
    out = out.slice(0, start) + block + out.slice(end);
  }
  return out;
}

async function updatePrependFiles(profilesDir, prependTargets, dedicatedMap, frontNodeName = '') {
  if (!Array.isArray(prependTargets) || !prependTargets.length) return;
  const allNames = prependTargets.map(t => t.ownName).filter(Boolean);
  const existingNodes = new Map();
  const parsedFiles = new Map();
  let frontNode = null;

  for (const t of prependTargets) {
    try {
      const parsed = parseYaml(await readFile(join(profilesDir, t.file), 'utf8')) || {};
      parsedFiles.set(t.file, parsed);
      for (const p of Array.isArray(parsed.prepend) ? parsed.prepend : []) {
        if (!p?.name) continue;
        if (frontNodeName && p.name === frontNodeName && !frontNode) frontNode = cloneNode(p);
        if (allNames.includes(p.name) && !existingNodes.has(p.name)) existingNodes.set(p.name, cloneNode(p));
      }
    } catch {}
  }

  for (const t of prependTargets) {
    const cur = parsedFiles.get(t.file);
    if (!cur) continue;
    const prevPrepend = Array.isArray(cur.prepend) ? cur.prepend : [];
    const localFront = (frontNodeName && prevPrepend.find(p => p?.name === frontNodeName)) || frontNode;
    const others = prevPrepend.filter(p => p?.name && p.name !== frontNodeName && !allNames.includes(p.name));
    const nextPrepend = [];
    if (localFront) nextPrepend.push(cloneNode(localFront));
    for (const name of allNames) {
      if (name === t.ownName) continue;
      const latest = dedicatedMap.get(name) || existingNodes.get(name);
      if (latest) {
        const copy = cloneNode(latest);
        copy.name = name;
        delete copy['dialer-proxy'];
        nextPrepend.push(copy);
      }
    }
    for (const o of others) nextPrepend.push(cloneNode(o));
    await atomicWrite(join(profilesDir, t.file), stringifyYaml({
      prepend: nextPrepend,
      append: Array.isArray(cur.append) ? cur.append : [],
      delete: Array.isArray(cur.delete) ? cur.delete : [],
    }));
  }
}

function fingerprintTrackedNodes(cfg, namesSet) {
  const list = (cfg.proxies || [])
    .filter(p => p && namesSet.has(p.name))
    .sort((a, b) => a.name.localeCompare(b.name));
  return JSON.stringify(list);
}

export async function syncConfiguredSubscriptions({ profile, clashPipeRequest, forceReload = false, customClashNodes = [] } = {}) {
  const syncCfg = profile?.subscriptionSync;
  const sources = Array.isArray(syncCfg?.sources) ? syncCfg.sources : [];
  if (!sources.length) throw Error('当前未配置需要定时同步的订阅源');

  const startedAt = Date.now();
  const baseDir = clashBaseDir();
  const profilesDir = join(baseDir, 'profiles');
  const profilesYamlPath = join(baseDir, 'profiles.yaml');
  const clashVergePath = join(baseDir, 'clash-verge.yaml');

  const profilesRaw = await readFile(profilesYamlPath, 'utf8');
  const urlMap = readProfileUrlsFromYaml(profilesRaw);
  const dedicatedMap = new Map();
  const slotUpdates = new Map();
  const profileMetaUpdates = new Map();
  const sourceResults = [];

  await Promise.all(sources.map(async src => {
    const url = urlMap.get(src.uid);
    if (!url) {
      sourceResults.push({ uid: src.uid, label: src.label || src.uid, ok: false, error: 'profiles.yaml 中未找到订阅地址' });
      return;
    }
    try {
      const { text, userinfo } = await fetchSubscriptionText(url, !!src.viaProxy, syncCfg.fetchProxy || 'http://127.0.0.1:7897');
      const parsed = parseYaml(text);
      const proxies = Array.isArray(parsed?.proxies) ? parsed.proxies : [];
      if (!proxies.length) throw Error('订阅未包含有效节点');

      if (src.kind === 'dedicated') {
        const picked = proxies.find(p => p?.name === src.nodeName) || proxies[0];
        const norm = normalizeDedicatedNode(picked, src);
        dedicatedMap.set(src.nodeName, norm);
        await atomicWrite(join(profilesDir, `${src.uid}.yaml`), text);
        profileMetaUpdates.set(src.uid, { updatedSec: Math.floor(Date.now() / 1000), userinfo });
        sourceResults.push({
          uid: src.uid,
          label: src.label || src.nodeName,
          ok: true,
          count: 1,
          endpoint: `${norm.server}:${norm.port}`,
          expire: userinfo?.expire ? new Date(userinfo.expire * 1000).toISOString() : '',
        });
      } else {
        const mapped = extractMultiSlotNodes(proxies, src);
        if (!mapped.length) throw Error('订阅中未匹配到目标节点');
        for (const n of mapped) slotUpdates.set(n.name, n);
        await atomicWrite(join(profilesDir, `${src.uid}.yaml`), text);
        profileMetaUpdates.set(src.uid, { updatedSec: Math.floor(Date.now() / 1000), userinfo });
        sourceResults.push({
          uid: src.uid,
          label: src.label || src.uid,
          ok: true,
          count: mapped.length,
          endpoint: mapped.map(n => `${n.name}:${n.server}`).slice(0, 3).join(', '),
          expire: userinfo?.expire ? new Date(userinfo.expire * 1000).toISOString() : '',
        });
      }
    } catch (e) {
      sourceResults.push({
        uid: src.uid,
        label: src.label || src.uid,
        ok: false,
        error: String(e?.message || e || '同步失败').slice(0, 140),
      });
    }
  }));

  sourceResults.sort((a, b) => sources.findIndex(s => s.uid === a.uid) - sources.findIndex(s => s.uid === b.uid));
  const okCount = sourceResults.filter(r => r.ok).length;
  if (!okCount) {
    throw Error(`订阅同步全部失败：${sourceResults.map(r => `${r.label}(${r.error})`).join('；')}`);
  }

  // Fallback read any failed dedicated source from local cache
  for (const src of sources.filter(s => s.kind === 'dedicated')) {
    if (dedicatedMap.has(src.nodeName)) continue;
    try {
      const cached = parseYaml(await readFile(join(profilesDir, `${src.uid}.yaml`), 'utf8'));
      const picked = (cached?.proxies || []).find(p => p?.name === src.nodeName) || cached?.proxies?.[0];
      if (picked) dedicatedMap.set(src.nodeName, normalizeDedicatedNode(picked, src));
    } catch {}
  }

  if (profileMetaUpdates.size) {
    const nextProfilesRaw = updateProfilesYamlMetadata(profilesRaw, profileMetaUpdates);
    if (nextProfilesRaw !== profilesRaw) await atomicWrite(profilesYamlPath, nextProfilesRaw);
  }

  await updatePrependFiles(profilesDir, syncCfg.prependTargets, dedicatedMap, syncCfg.frontNodeName || '');

  if (Array.isArray(profile.clashScripts) && profile.clashScripts.length) {
    await patchClashScripts(profilesDir, profile.clashScripts, { customClashNodes, slotUpdates });
  }

  let changed = false;
  let reloaded = false;
  let reloadError = '';
  try {
    const liveRaw = await readFile(clashVergePath, 'utf8');
    const liveCfg = parseYaml(liveRaw);
    const trackedNames = new Set([...slotUpdates.keys()]);
    for (const baseName of dedicatedMap.keys()) {
      trackedNames.add(baseName);
      trackedNames.add(`${baseName}（香港前置）`);
      trackedNames.add(`${baseName}（直连）`);
    }
    const beforeFp = fingerprintTrackedNodes(liveCfg, trackedNames);

    const proxies = Array.isArray(liveCfg.proxies) ? liveCfg.proxies.map(cloneNode) : [];
    const groups = Array.isArray(liveCfg['proxy-groups']) ? liveCfg['proxy-groups'].map(cloneNode) : [];
    const frontName = syncCfg.frontNodeName || '';
    const fallbackFrontName = syncCfg.fallbackFrontNodeName || '';
    const hasFront = frontName && proxies.some(p => p?.name === frontName);
    const hasFallbackFront = fallbackFrontName && proxies.some(p => p?.name === fallbackFrontName);
    const poolDialer = resolvePoolDialer(proxies, groups, profile.poolDialer || frontName);

    for (const [baseName, latestRaw] of dedicatedMap.entries()) {
      const primary = cloneNode(latestRaw);
      primary.name = baseName;
      if (hasFront) primary['dialer-proxy'] = frontName;
      upsertProxy(proxies, primary);

      const hkName = `${baseName}（香港前置）`;
      if (hasFallbackFront && proxies.some(p => p?.name === hkName)) {
        const hkCopy = cloneNode(latestRaw);
        hkCopy.name = hkName;
        hkCopy['dialer-proxy'] = fallbackFrontName;
        upsertProxy(proxies, hkCopy);
      }
      const dirName = `${baseName}（直连）`;
      if (proxies.some(p => p?.name === dirName)) {
        const dirCopy = cloneNode(latestRaw);
        dirCopy.name = dirName;
        delete dirCopy['dialer-proxy'];
        upsertProxy(proxies, dirCopy);
      }
    }

    for (const slotNode of slotUpdates.values()) {
      const copy = cloneNode(slotNode);
      if (poolDialer) copy['dialer-proxy'] = poolDialer;
      upsertProxy(proxies, copy);
    }

    const mergedCfg = applyCustomNodesToLiveConfig({ ...liveCfg, proxies }, customClashNodes, profile.poolDialer || '');
    const afterFp = fingerprintTrackedNodes(mergedCfg, trackedNames);
    changed = beforeFp !== afterFp;

    const nextLiveYaml = changed ? stringifyYaml(mergedCfg) : liveRaw;
    if (changed) await atomicWrite(clashVergePath, nextLiveYaml);
    if ((changed || forceReload) && clashPipeRequest) {
      reloaded = await reloadClashConfig(clashPipeRequest, nextLiveYaml);
    }
  } catch (e) {
    reloadError = String(e?.message || e || '热重载失败').slice(0, 140);
  }

  return {
    ok: okCount === sources.length && !reloadError,
    partial: okCount > 0 && (okCount < sources.length || !!reloadError),
    okCount,
    totalCount: sources.length,
    changed,
    reloaded,
    reloadError,
    ms: Date.now() - startedAt,
    at: new Date().toISOString(),
    sources: sourceResults,
  };
}
