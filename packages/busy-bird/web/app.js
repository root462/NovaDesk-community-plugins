// Busy Bird renderer: couriers fly between the agent, the novadesk hub and the
// vendor on every request; the hub wears the novadesk mark.
// request becomes a courier bird that flies agent → novadesk → account and
// back. The flying novadesk, wire curves and playback model follow
// yimi1mi/busy-novadesk (MIT); the card around them is smaller and quieter.

import { wireCurve, hubCurve, glideProgress } from './flight-path.mjs';
import { NOVADESK_PATH } from './novadesk-path.mjs';
import { SKINS, SKIN_ORDER, courierSkin, nextSkin, KISS_GIRL, KISS_HEART } from './skins.mjs';

const NS = 'http://www.w3.org/2000/svg';
const $ = (id) => document.getElementById(id);

const HUB = { left: 106, right: 154, y: 90, size: 34 };
const AGENT_X = 66;
const ACCOUNT_X = 194;
const MAX_LANES = 3;
// Vertical offsets for conversations that must share a lane, in a fan so
// stacked wires stay a few pixels apart everywhere along the route.
const STACK_OFFSETS = [0, 9, -9, 17, -17];
// Lanes bunch toward the vertical center as the group count changes, so one
// quiet request flies a straight line through the hub instead of the top rail.
const laneY = (lane) => {
  const count = Math.min(Math.max(state.groups.size, 1), MAX_LANES);
  const positions = count === 1 ? [90] : count === 2 ? [66, 114] : [44, 90, 136];
  return positions[Math.min(lane, positions.length - 1)];
};
// A conversation's wire height: its lane plus the offset it shares when more
// conversations than lanes are open, so none hide exactly behind another.
const lanePos = (group) => laneY(group.lane) + (group.dy || 0);
const BAD = '#ff6b6b';
const PALETTE = ['#a18bff', '#5be39a', '#61d7e7', '#ffb86b', '#ff7eb6', '#9ecbff', '#ffe066', '#7bd88f'];

// ── helpers ─────────────────────────────────────────────────────────────────

const currentSkin = () => courierSkin(state.settings?.courier);

function svgEl(name, attrs = {}) {
  const el = document.createElementNS(NS, name);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
  return el;
}

function colorFor(key) {
  let hash = 0;
  for (const ch of String(key)) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return PALETTE[hash % PALETTE.length];
}

const requestActive = route => Boolean(route) && (!route.done || (route.tries || []).some(item => !item.done));
const groupKeyOf = route => `${route.agent || 'unknown'}|${route.session || route.conv || ''}`;

const capFirst = s => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

// ── brand marks (icons from busy-novadesk, MIT licensed) ──────────────────────

const brandSources = window.bird?.brandIcons || {};
const brandTemplates = new Map();
const AGENT_BRANDS = {
  codex: 'openai', openai: 'openai', claude: 'claudecode-color', 'claude-code': 'claudecode-color',
  claudecode: 'claudecode-color', 'claude-desktop': 'claude-color', dsh: 'deepseek-color',
  deepseek: 'deepseek-color', cursor: 'cursor', opencode: 'opencode', gemini: 'gemini-color',
  'gemini-cli': 'geminicli-color', geminicli: 'geminicli-color', kimi: 'kimi', 'kimi-code': 'kimi',
  qoder: 'qoder', pi: 'pi', grok: 'grok', zcode: 'zhipu-color',
};
const PROVIDER_BRANDS = {
  openai: 'openai', codex: 'openai', anthropic: 'anthropic', claude: 'claude-color',
  google: 'google-color', gemini: 'gemini-color', deepseek: 'deepseek-color',
  openrouter: 'openrouter', xai: 'xai', grok: 'grok', kimi: 'kimi', moonshot: 'kimi',
  qwen: 'qwen-color', zhipu: 'zhipu-color', zcode: 'zhipu-color', glm: 'zhipu-color',
  zai: 'xai', opencode: 'opencode', zen: 'opencode', qoder: 'qoder',
};
const MONO_BRANDS = new Set(['openai', 'anthropic', 'cursor', 'opencode', 'pi', 'grok', 'xai', 'openrouter', 'kimi']);

function brandKeyOf(value, kind) {
  const key = String(value || '').trim().toLowerCase().replace(/\.svg$/, '').replace(/-color$/, '').replace(/\s+/g, '-');
  const table = kind === 'provider' ? PROVIDER_BRANDS : AGENT_BRANDS;
  if (table[key]) return table[key];
  // Fuzzy pass: plugin families name themselves after the brand they wrap
  // (opencode-zen-free wraps opencode), so a contained brand key wins.
  for (const [alias, brand] of Object.entries(table)) {
    if (alias.length < 4) continue;
    if (key.includes(alias) || (key.length >= 4 && alias.includes(key))) return brand;
  }
  return '';
}

// A nested <svg> placed at x/y and scaled to size; null when the brand is
// unknown so the caller can fall back to a plain dot.
function brandMark(key, x, y, size) {
  if (!key || !brandSources[key]) return null;
  if (!brandTemplates.has(key)) {
    const parsed = new DOMParser().parseFromString(brandSources[key], 'image/svg+xml').documentElement;
    if (parsed.localName !== 'svg') return null;
    parsed.removeAttribute('style');
    if (!parsed.getAttribute('viewBox')) {
      const w = Number(parseFloat(parsed.getAttribute('width'))) || 16;
      const h = Number(parseFloat(parsed.getAttribute('height'))) || 16;
      parsed.setAttribute('viewBox', `0 0 ${w} ${h}`);
    }
    parsed.removeAttribute('width');
    parsed.removeAttribute('height');
    brandTemplates.set(key, parsed);
  }
  const svg = document.importNode(brandTemplates.get(key), true);
  svg.setAttribute('x', x);
  svg.setAttribute('y', y);
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('class', `brand-mark${MONO_BRANDS.has(key) ? ' mono' : ''}`);
  return svg;
}

const AGENT_NAMES = { dsh: 'DeepSeek Harness' };

function accountOf(route) {
  const attempt = (route.tries || []).at(-1);
  return attempt?.id || route.order?.[0]?.id || route.provider || '';
}

// When the account on the right belongs to the same agent or vendor as the
// sender on the left, the trip collapses to one chip and one wire.
function isMerged(route) {
  const agent = String(route?.agent || '').toLowerCase();
  if (!agent) return false;
  const id = String(accountOf(route)).toLowerCase();
  if (!id) return false;
  const provider = String(route?.order?.[0]?.provider || route?.provider || '').toLowerCase();
  if (id === agent || provider === agent || id.split('/')[0] === agent) return true;
  // One application: the agent and the vendor wear the same brand mark,
  // so a DeepSeek harness on a DeepSeek account is a single round trip
  // through novadesk back to where it started.
  const seat = route?.order?.[0] || {};
  const vendorKey = brandKeyOf(seat.icon, 'provider')
    || brandKeyOf(seat.provider || route?.provider, 'provider')
    || brandKeyOf(id.split('/')[0], 'provider');
  const brandAgent = brandKeyOf(route?.agent, 'agent');
  const brandVendor = brandKeyOf(vendorKey, 'provider') || vendorKey;
  return Boolean(brandAgent && brandVendor && brandAgent === brandVendor);
}

const succeeded = attempt => Number(attempt?.status) < 400 && !attempt.fail;

function fmtTokens(value) {
  const n = Number(value) || 0;
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return String(Math.round(n));
}

function shortName(value, limit = 10) {
  const text = String(value || '').trim();
  const tail = text.includes('/') ? text.split('/').pop() : text;
  return tail.length > limit ? `${tail.slice(0, limit - 1)}…` : tail;
}

// ── state ───────────────────────────────────────────────────────────────────

const state = {
  routes: new Map(),
  pid: 0,
  groups: new Map(),
  usage: null,
  usageAt: 0,
  settings: null,
  online: false,
};

const flights = new Map();
const wires = $('wires');
const chips = $('chips');
const hubLayer = $('hub');
const fx = $('fx');
const birdsLayer = $('birds');
const pill = $('pill');
const dot = $('dot');
const island = $('island');

// ── the card's hub: the novadesk mark lives here ──────────────────────────────

const hubGlyph = svgEl('path', { class: 'hub-glyph', 'fill-rule': 'evenodd', d: NOVADESK_PATH });
let hubBox = null;
let hubAddrText = null;

function buildHub() {
  hubLayer.innerHTML = '';
  hubBox = svgEl('rect', {
    class: 'hub-box', x: HUB.left, y: HUB.y - 21, width: HUB.right - HUB.left, height: 42, rx: 9,
  });
  const glyph = svgEl('g', { transform: `translate(${(HUB.left + HUB.right) / 2 - 11} ${HUB.y - 18}) scale(0.5)` });
  glyph.append(hubGlyph);
  const glow = svgEl('circle', {
    class: 'hub-glow', cx: (HUB.left + HUB.right) / 2, cy: HUB.y, r: 30, fill: 'url(#glowGrad)',
  });
  const nameText = svgEl('text', { class: 't-brand', x: (HUB.left + HUB.right) / 2, y: HUB.y + 7, 'text-anchor': 'middle' });
  nameText.textContent = 'novadesk';
  hubAddrText = svgEl('text', { class: 't-addr', x: (HUB.left + HUB.right) / 2, y: HUB.y + 16, 'text-anchor': 'middle' });
  hubLayer.append(glow, hubBox, glyph, nameText, hubAddrText);
}

// ── groups and lanes ────────────────────────────────────────────────────────

function recomputeGroups() {
  const seen = new Set();
  for (const route of state.routes.values()) {
    const key = groupKeyOf(route);
    if (!requestActive(route) && ![...flights.values()].some(f => f.groupKey === key)) continue;
    seen.add(key);
    let group = state.groups.get(key);
    if (!group) {
      group = { key, agent: route.agent || 'unknown', color: colorFor(route.agent || 'unknown'), routes: [] };
      state.groups.set(key, group);
    }
    if (!group.routes.some(id => String(id) === String(route.id))) group.routes.push(route.id);
  }
  for (const [key, group] of state.groups) {
    if (seen.has(key)) continue;
    if (![...flights.values()].some(f => f.groupKey === key)) state.groups.delete(key);
  }
  // More conversations than lanes: the overflow rides offset wires on its
  // shared lane, so no card or bird ever stacks exactly behind another.
  let lane = 0;
  const stacked = new Map();
  for (const group of state.groups.values()) {
    group.lane = Math.min(lane++, MAX_LANES - 1);
    const n = stacked.get(group.lane) || 0;
    stacked.set(group.lane, n + 1);
    group.dy = STACK_OFFSETS[Math.min(n, STACK_OFFSETS.length - 1)];
  }
  for (const group of state.groups.values()) group.merged = isMerged(latestRouteOf(group) || {});
}

function latestRouteOf(group) {
  let best = null;
  for (const route of state.routes.values()) {
    if (groupKeyOf(route) !== group.key) continue;
    if (!best || (Date.parse(route.time) || 0) > (Date.parse(best.time) || 0)) best = route;
  }
  return best;
}

// ── stage rendering ─────────────────────────────────────────────────────────

function statusText(route) {
  if (!route) return '排队中…';
  if (route.done) {
    return Number(route.status) >= 400 ? `回答失败 · ${route.status}` : '回答了这个请求';
  }
  return (route.tries || []).length ? '回答中…' : '排队中…';
}

function badgeText(route) {
  const attempt = (route?.tries || []).at(-1);
  const value = attempt?.served || String(route?.model || '').split('/')[1] || '';
  return value ? shortName(value, 12) : '';
}

function agentCard(group, accent, route, count, active) {
  const y = lanePos(group);
  const g = svgEl('g');
  g.style.setProperty('--c', accent);
  g.append(svgEl('rect', {
    class: `card-box${active ? ' live' : ''}`, x: 2, y: y - 21, width: 64, height: 42, rx: 9,
  }));
  const name = capFirst(AGENT_NAMES[group.agent] || group.agent || 'unknown');
  const model = String(route?.model || '').split('/')[1] || '';
  const icon = brandMark(brandKeyOf(group.agent, 'agent'), 25, y - 18, 14);
  if (icon) g.append(icon);
  else g.append(svgEl('circle', { class: 'chip-dot', cx: 32, cy: y - 11, r: 4 }));
  const nameText = svgEl('text', { class: 't-name', x: 34, y: y + 4, 'text-anchor': 'middle' });
  nameText.textContent = shortName(name, 9) + (count > 1 ? ` ×${count}` : '');
  const modelText = svgEl('text', { class: 't-model', x: 34, y: y + 14, 'text-anchor': 'middle' });
  modelText.textContent = shortName(model, 13);
  g.append(nameText, modelText);
  if (route?.model) {
    const tip = svgEl('title');
    tip.textContent = `${name}\n${route.model}\n${statusText(route)}`;
    g.append(tip);
  }
  return g;
}

function accountCard(group, accent, route, active) {
  const y = lanePos(group);
  const g = svgEl('g');
  g.style.setProperty('--c', accent);
  g.append(svgEl('rect', {
    class: `card-box${active ? ' live' : ''}`, x: 194, y: y - 21, width: 62, height: 42, rx: 9,
  }));
  const seat = route?.order?.[0] || {};
  const attempt = (route?.tries || []).at(-1);
  const who = seat.who || seat.name || accountOf(route || {});
  const failed = route?.done && Number(route.status) >= 400;
  const done = route?.done && !failed;
  // status dot
  g.append(svgEl('circle', {
    class: `status-dot${active ? ' pulse' : ''}`,
    cx: 201, cy: y - 13, r: 2.4,
    fill: failed ? BAD : done ? 'rgba(255,255,255,0.35)' : 'var(--c, #a18bff)',
  }));
  // brand icon or a plain dot
  const iconKey = brandKeyOf(seat.icon, 'provider') || brandKeyOf(seat.provider || route?.provider, 'provider');
  const icon = brandMark(iconKey, 207, y - 18, 11);
  if (icon) g.append(icon);
  // account name
  const nameText = svgEl('text', { class: 't-sub', x: icon ? 221 : 207, y: y - 9 });
  nameText.textContent = shortName(who, icon ? 7 : 10);
  // status line
  const status = svgEl('text', { class: 't-status', x: 200, y: y + 5 });
  status.textContent = statusText(route);
  // model badge, right aligned on the status row
  const badge = badgeText(route);
  if (badge) {
    const bw = badge.length * 3.8 + 8;
    g.append(svgEl('rect', { class: 'badge-box', x: 254 - bw, y: y - 2, width: bw, height: 11, rx: 4 }));
    const badgeTextEl = svgEl('text', { class: 'badge-text', x: 254 - bw / 2, y: y + 5.8, 'text-anchor': 'middle' });
    badgeTextEl.textContent = badge;
    g.append(badgeTextEl);
  }
  // progress underline: a live shimmer while answering, quiet when done
  g.append(svgEl('rect', { class: 'bar-track', x: 200, y: y + 10, width: 54, height: 2, rx: 1 }));
  g.append(svgEl('rect', {
    class: `bar-fill${failed ? ' fail' : ''}${active ? ' busy' : ''}`,
    x: 200, y: y + 10, width: 54, height: 2, rx: 1,
  }));
  if (route?.model || seat.who) {
    const tip = svgEl('title');
    tip.textContent = `${who}${seat.name ? ` · ${seat.name}` : ''}${seat.plan ? ` · ${seat.plan}` : ''}\n${badgeText(route)}`;
    g.append(tip);
  }
  return g;
}

function render() {
  wires.innerHTML = '';
  chips.innerHTML = '';
  for (const group of state.groups.values()) {
    const accent = accentOf(group);
    const y = lanePos(group);
    const route = latestRouteOf(group);
    const active = group.routes.some(id => requestActive(state.routes.get(String(id))));
    const attempt = (route?.tries || []).at(-1);
    // Official Routing semantics: the request's ride to novadesk is a solid
    // line, the answer's ride back is dashed until it is done.
    const inD = wireCurve({ x: AGENT_X, y }, { x: HUB.left, y: HUB.y, tx: 1, ty: 0 });
    wires.append(wire(inD, accent, 'line', active));
    if (!group.merged) {
      if (active) {
        const outGlow = svgEl('path', {
          class: 'wire glow',
          d: wireCurve({ x: HUB.right, y: HUB.y, tx: 1, ty: 0 }, { x: ACCOUNT_X, y }),
        });
        outGlow.style.setProperty('--c', accent);
        wires.append(outGlow);
      }
      const pending = active && !(attempt && attempt.done);
      wires.append(wire(
        wireCurve({ x: HUB.right, y: HUB.y, tx: 1, ty: 0 }, { x: ACCOUNT_X, y }),
        accent, pending ? 'live' : 'line', active,
      ));
    }

    const count = group.routes.filter(id => requestActive(state.routes.get(String(id)))).length;
    chips.append(agentCard(group, accent, route, count, active));
    if (!group.merged) chips.append(accountCard(group, accent, route, active));
  }
  const hubActive = [...state.routes.values()].some(requestActive);
  hubLayer.classList.toggle('active', hubActive);
  hubLayer.style.setProperty('--c', hubActive ? accentOf([...state.groups.values()][0]) || '' : '');
  if (hubAddrText) {
    hubAddrText.textContent = String(state.detail || state.settings?.gateway || '')
      .replace(/^https?:\/\//, '').replace(/\/+$/, '');
  }
  updateIsland();
}

// ── the docked island: two ends, a dashed channel, running lights ──────────

const islLights = $('islLights');
const islLeft = $('islLeft');
const islRight = $('islRight');
const islBirds = $('islBirds');
const islPacket = $('islPacket');
let islEndKeys = { left: null, right: null };
let islSessionIdx = 0;
let islSessionCount = 0;
let islAutoTimer = null;

let islBird = null;

function ensureIslandBird() {
  if (islBird) return islBird;
  const g = svgEl('g', { class: 'flying-bird isl-bird' });
  g.style.opacity = '0';
  const flier = svgEl('g', { class: 'flier' });
  flier.innerHTML = SKINS[currentSkin()].build();
  const beak = SKINS[currentSkin()].beak;
  const packet = svgEl('circle', { class: 'packet', r: 2, cx: beak.x, cy: beak.y });
  g.append(flier, packet);
  islBirds.append(g);
  islBird = { g, flier, packet, visible: false, skin: currentSkin() };
  return islBird;
}

const islSleep = ms => new Promise(r => window.setTimeout(r, ms));

// The moving group is positioned so the sprite's own feet/wheels touch the
// wire; each skin carries its own feet offset in local units.
const groundY = (skin) => 20 - SKINS[skin].feet * 0.5;

function islFly(fromX, toX, ms) {
  // The bird arcs over the wire; wheeled and walking couriers stay on it,
  // each with its own gait.
  const skin = currentSkin();
  const ground = skin !== 'bird';
  const base = groundY(skin);
  return new Promise((resolve) => {
    const started = performance.now();
    const step = (now) => {
      const t = Math.max(0, Math.min(1, (now - started) / ms));
      const k = glideProgress(t);
      const x = fromX + (toX - fromX) * k;
      let y;
      if (!ground) y = 18.8 - Math.sin(k * Math.PI) * 4;
      else if (skin === 'car') y = base + Math.sin(k * Math.PI * 5) * 0.6;
      else if (skin === 'monkey') y = base - Math.abs(Math.sin(k * Math.PI * 6)) * 1.1;
      else y = base - Math.abs(Math.sin(k * Math.PI * 8)) * 0.8;
      const flip = toX < fromX ? -1 : 1;
      islBird.g.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${flip * 0.5} 0.5)`);
      if (t < 1) requestAnimationFrame(step); else resolve();
    };
    requestAnimationFrame(step);
  });
}

function islWait(predicate, timeoutMs) {
  return new Promise((r) => {
    const started = Date.now();
    const timer = window.setInterval(() => {
      if (predicate() || (timeoutMs && Date.now() - started > timeoutMs)) {
        window.clearInterval(timer);
        r();
      }
    }, 250);
  });
}

function flashClass(el, cls, ms) {
  el.classList.remove(cls);
  void el.getBoundingClientRect();
  el.classList.add(cls);
  window.setTimeout(() => el.classList.remove(cls), ms);
}

// The island's courier exists only while there is something to carry: it
// appears on the wire, flies empty to the vendor, tucks in, and rides home
// with the golden answer — then it is gone until the next request.
async function islandBirdLoop() {
  const bird = ensureIslandBird();
  for (;;) {
    await islSleep(400);
    if (!document.body.classList.contains('docked')
      || document.body.classList.contains('expanded')) continue;
    const sessions = [...state.groups.values()].slice(0, 3).map(g => ({ key: g.key, group: g }));
    const activeOf = s => s.group.routes.map(id2 => state.routes.get(String(id2))).filter(requestActive);
    let current = sessions[islSessionIdx % Math.max(sessions.length, 1)];
    let active = current ? activeOf(current) : [];
    // Follow the traffic: when several conversations run at once and the
    // viewed one just went quiet, hop to a session that is still in flight —
    // otherwise the courier seems to vanish under multi-session load.
    if (!active.length) {
      const hot = sessions.map(s => ({ s, a: activeOf(s) })).filter(x => x.a.length);
      if (hot.length) {
        hot.sort((x, y) => (Date.parse(y.a.at(-1).time) || 0) - (Date.parse(x.a.at(-1).time) || 0));
        current = hot[0].s;
        active = hot[0].a;
        const idx = sessions.findIndex(s => s.key === current.key);
        if (idx >= 0 && idx !== islSessionIdx) {
          islSessionIdx = idx;
          updateIsland();
        }
      }
    }
    if (!active.length) {
      if (bird.visible) {
        bird.g.style.opacity = '0';
        bird.visible = false;
      }
      continue;
    }
    const route = active.at(-1);
    const id = String(route.id);
    const accent = current ? accentOf(current.group) : '#a18bff';
    bird.g.style.setProperty('--agent', accent);
    if (bird.skin !== currentSkin()) {
      bird.skin = currentSkin();
      bird.flier.innerHTML = SKINS[bird.skin].build();
      const beak = SKINS[bird.skin].beak;
      bird.packet.setAttribute('cx', beak.x);
      bird.packet.setAttribute('cy', beak.y);
    }
    if (!bird.visible) {
      // appear on the wire, just off the agent's icon
      bird.g.setAttribute('transform', `translate(46 ${groundY(bird.skin).toFixed(1)}) scale(0.5)`);
      bird.g.style.opacity = '1';
      bird.visible = true;
      await islSleep(250);
    }
    bird.flier.style.opacity = '1';
    const kiss = bird.skin === 'kiss';
    if (kiss) {
      // The boy walks up to the girl waiting at the vendor's end and stops
      // in front of her; they kiss, the request glows on the wire, and he
      // walks home when it's done.
      ensureIslandCast();
      islGirl.style.opacity = '1';
      await islFly(46, 168, 1100);
      islHeart.style.setProperty('--c', accent);
      islHeart.style.opacity = '1';
      flashClass(islHeart, 'pop', 900);
      islPacket.style.setProperty('--c', accent);
      islPacket.setAttribute('transform', 'translate(181 20)');
      islPacket.style.opacity = '1';
      await islWait(() => {
        const fresh = state.routes.get(id);
        return !fresh || fresh.done;
      }, 240000);
      islHeart.style.opacity = '0';
      bird.g.classList.add('back');
      await islFly(168, 46, 1500);
      bird.g.classList.remove('back');
      islGirl.style.opacity = '0';
      bird.g.style.opacity = '0';
      bird.visible = false;
      continue;
    }
    await islFly(46, 183, 1100);
    // the vendor beats its icon once: request received
    flashClass(islRight, 'pulse-once', 600);
    islPacket.style.setProperty('--c', accent);
    islPacket.setAttribute('transform', 'translate(181 20)');
    islPacket.style.opacity = '1';
    // A courier perched still for minutes reads as stuck or broken. While
    // the answer is pending it patrols the wire — vendor to agent and back —
    // and settles at the vendor before riding home with the golden reply.
    // A reply that never lands buys a bounded shift, not eternity.
    const islDone = () => {
      const fresh = state.routes.get(id);
      return !fresh || fresh.done;
    };
    const islDeadline = Date.now() + 240000;
    let atVendor = true;
    while (!islDone() && Date.now() <= islDeadline) {
      await islFly(atVendor ? 183 : 50, atVendor ? 50 : 183, 1200);
      atVendor = !atVendor;
      if (islDone() && !atVendor) {
        await islFly(50, 183, 900);
        atVendor = true;
      }
    }
    if (!islDone()) {
      // shift over without an answer: clock out quietly
      islPacket.style.opacity = '0';
      bird.g.style.opacity = '0';
      bird.visible = false;
      continue;
    }
    // ride home with the golden answer
    islPacket.style.opacity = '0';
    bird.g.classList.add('back');
    bird.flier.style.opacity = '1';
    await islFly(183, 46, 1500);
    bird.g.classList.remove('back');
    // the agent spins its thinking arc once, over the answer, then rests
    flashClass(islLeft, 'think-once', 1000);
    bird.g.style.opacity = '0';
    bird.visible = false;
  }
}

function updateIsland() {
  if (!islLights) return;
  islLights.innerHTML = '';
  const groups = [...state.groups.values()];
  const active = groups.filter(g => g.routes.some(id => requestActive(state.routes.get(String(id)))));
  // Multiple sessions are a manual choice, not a carousel: the dots below
  // pick which agent+vendor pair the channel shows. Wheel or double-click
  // steps through them; nothing moves unless you ask.
  const sessions = groups.slice(0, 3);
  islSessionCount = sessions.length;
  if (islSessionIdx >= sessions.length) islSessionIdx = 0;
  const current = sessions[islSessionIdx] || null;
  const accent = current ? accentOf(current) : '#a18bff';
  const islandEl = document.getElementById('island');
  islandEl.classList.toggle('flow', active.length > 0);
  islandEl.style.setProperty('--c', accent);
  // The island's two ends wear the brand icons of the viewed session; they
  // persist between requests and only re-render when the pair changes.
  if (current) {
    const route = latestRouteOf(current) || {};
    const seat = route.order?.[0] || {};
    const agentKey = brandKeyOf(current.agent, 'agent');
    const vendorKey = brandKeyOf(seat.icon, 'provider')
      || brandKeyOf(seat.provider || route.provider, 'provider');
    if (agentKey !== islEndKeys.left || vendorKey !== islEndKeys.right) {
      islEndKeys = { left: agentKey, right: vendorKey };
      setIslandEnd(islLeft, agentKey, accent);
      setIslandEnd(islRight, vendorKey, accent);
      flashClass(islLeft, 'slide-in', 450);
      flashClass(islRight, 'slide-in', 450);
    }
  }
  // Comets: a bright head with a small trailing tail, one per active request.
  for (const [i, group] of active.entries()) {
    const comet = svgEl('g', { class: 'isl-light' });
    comet.style.setProperty('--c', accentOf(group));
    comet.style.animationDelay = `${(-(i * 0.8)).toFixed(2)}s`;
    comet.style.animationDuration = `${(2.2 + i * 0.4).toFixed(2)}s`;
    comet.append(
      svgEl('circle', { cx: 50, cy: 20, r: 2.2 }),
      svgEl('circle', { class: 'tail', cx: 45, cy: 20, r: 1.1 }),
    );
    islLights.append(comet);
    if (i >= 2) break;
  }
  // The collapsed island stays purely graphical: no numbers, no chatter —
  // usage lives in the expanded stats card.
  drawIslandDots(sessions);
}


let islGirl = null;
let islHeart = null;

function ensureIslandCast() {
  if (islGirl) return;
  islGirl = svgEl('g', { class: 'isl-cast', opacity: '0' });
  islGirl.innerHTML = KISS_GIRL;
  islGirl.setAttribute('transform', 'translate(178 15)');
  islHeart = svgEl('g', { class: 'isl-cast', opacity: '0' });
  islHeart.innerHTML = KISS_HEART;
  islHeart.setAttribute('transform', 'translate(172 2)');
  islBirds.append(islGirl, islHeart);
}

function setIslandEnd(anchor, key, accent) {
  anchor.innerHTML = '';
  anchor.style.setProperty('--c', accent);
  anchor.append(svgEl('circle', { class: 'isl-chip', cx: 0, cy: 0, r: 10.5 }));
  const icon = brandMark(key, -7.5, -7.5, 15);
  if (icon) anchor.append(icon);
  else anchor.append(svgEl('circle', { class: 'isl-fallback', cx: 0, cy: 0, r: 3.5 }));
  // The left end gets a one-shot thinking spin when the answer arrives; the
  // right end beats its icon once when the request lands.
  if (anchor === islLeft) {
    const spin = svgEl('g', { class: 'isl-spin' });
    spin.append(svgEl('circle', { class: 'isl-spin-arc', cx: 8, cy: -8, r: 3.2 }));
    anchor.append(spin);
  }
}

function drawIslandDots(sessions) {
  const dots = $('islDots');
  if (!dots) return;
  dots.innerHTML = '';
  if (sessions.length <= 1) return;
  // A pager strip of plain dots on the pill itself — no grey plate. The
  // viewed session glows; the rest wait as dim dots.
  const spacing = 14;
  sessions.forEach((session, i) => {
    const x = 115 + (i - (sessions.length - 1) / 2) * spacing;
    const item = svgEl('g', { class: `isl-pager-item${i === islSessionIdx ? ' on' : ''}` });
    const tip = svgEl('title');
    tip.textContent = capFirst(AGENT_NAMES[session.agent] || session.agent || '未知');
    item.append(svgEl('circle', { class: 'isl-pager-hit', cx: x, cy: 28.5, r: 5.4 }), tip);
    if (i === islSessionIdx) {
      item.append(svgEl('circle', { class: 'isl-pager-dot', cx: x, cy: 28.5, r: 2.3 }));
    } else {
      item.append(svgEl('circle', { class: 'isl-pager-dot', cx: x, cy: 28.5, r: 1.6 }));
    }
    item.addEventListener('mousedown', (event) => event.stopPropagation());
    item.addEventListener('click', (event) => {
      event.stopPropagation();
      islSessionIdx = i;
      updateIsland();
    });
    dots.append(item);
  });
}

function islandSlide(dir) {
  if (islSessionCount <= 1) return;
  islSessionIdx = (islSessionIdx + dir + islSessionCount) % islSessionCount;
  updateIsland();
}

function wire(d, accent, kind, lit) {
  const p = svgEl('path', { class: `wire ${kind}${lit ? '' : ' resting'}`, d });
  p.style.setProperty('--c', accent);
  return p;
}

const accentOf = group => state.settings?.themeColor || group.color;

// ── flights ─────────────────────────────────────────────────────────────────

function anchorsOf(flight) {
  const y = laneY(flight.lane) + (flight.dy || 0);
  return {
    agent: { x: AGENT_X, y },
    account: { x: ACCOUNT_X, y },
    hubL: { x: HUB.left, y: HUB.y, tx: 1, ty: 0 },
    hubR: { x: HUB.right, y: HUB.y, tx: 1, ty: 0 },
    size: HUB.size,
  };
}

// spec: ordered legs; each leg is one of the three guide paths, optionally
// flown backwards. Rebuilt whenever the lane or the spec changes.
function buildLegs(flight, spec) {
  const geoKey = `${flight.lane}|${spec.map(part => part.path + (part.reverse ? 'R' : '')).join(',')}`;
  if (flight.geoKey === geoKey && flight.length) return true;
  const a = anchorsOf(flight);
  const defs = {
    in: wireCurve(a.agent, a.hubL),
    out: wireCurve(a.hubR, a.account),
    through: hubCurve(a.hubL, a.hubR, a.size),
  };
  flight.geoKey = geoKey;
  flight.legs = spec.map((part) => {
    const path = flight.paths[part.path === 'in' ? 0 : part.path === 'out' ? 1 : 2];
    path.setAttribute('d', defs[part.path]);
    return { path, reverse: Boolean(part.reverse), length: 0 };
  });
  flight.legs.forEach((leg) => { leg.length = leg.path.getTotalLength(); });
  flight.length = flight.legs.reduce((sum, leg) => sum + leg.length, 0);
  return flight.length > 0;
}

function flightPoint(flight, distance) {
  let remaining = Math.max(0, Math.min(flight.length, distance));
  let index = 0;
  while (index < flight.legs.length - 1 && remaining > flight.legs[index].length) {
    remaining -= flight.legs[index++].length;
  }
  const { path, reverse, length } = flight.legs[index];
  return path.getPointAtLength(reverse ? length - remaining : remaining);
}

function poseBird(flight, p, vx, vy, scale = 0.8) {
  const flip = vx < 0 ? -1 : 1;
  const aim = Math.max(-22, Math.min(22, Math.atan2(vy, Math.abs(vx) || 1) * 180 / Math.PI));
  if (flight.aim === null || flight.aimFlip !== (vx < 0)) flight.aim = aim;
  else flight.aim += (aim - flight.aim) * 0.14;
  flight.aimFlip = vx < 0;
  // Ground couriers ride the wire: lift the sprite by its own feet offset.
  const y = p.y - (flight.feet ?? SKINS.bird.feet) * scale;
  flight.bird.setAttribute('transform',
    `translate(${p.x.toFixed(2)} ${y.toFixed(2)}) scale(${flip * scale} ${scale}) rotate(${flight.aim.toFixed(2)})`);
}

function ripple() {
  const accent = hubLayer.style.getPropertyValue('--c') || '#a18bff';
  const circle = svgEl('circle', { class: 'ripple', cx: (HUB.left + HUB.right) / 2, cy: HUB.y });
  circle.style.setProperty('--c', accent);
  fx.append(circle);
  hubLayer.classList.add('passing');
  window.setTimeout(() => {
    circle.remove();
    hubLayer.classList.remove('passing');
  }, 700);
}

// Resolves true when the leg completed, false when the flight was cancelled
// or lost its geometry — the playback loop stops only on a false.
function flyTo(flight, spec, ms) {
  return new Promise((resolve) => {
    const started = performance.now();
    let crossed = false;
    const step = (now) => {
      if (flight.cancelled) { resolve(false); return; }
      if (!buildLegs(flight, spec)) { resolve(false); return; }
      const progress = Math.max(0, Math.min(1, (now - started) / ms));
      const distance = glideProgress(progress) * flight.length;
      if (!crossed) {
        const crossAt = crossingDistance(spec, flight);
        if (crossAt >= 0 && distance >= crossAt) {
          crossed = true;
          ripple();
        }
      }
      const p = flightPoint(flight, distance);
      const p0 = flightPoint(flight, distance - 3);
      const p1 = flightPoint(flight, distance + 3);
      let vx = p1.x - p0.x, vy = p1.y - p0.y;
      if (Math.abs(vx) + Math.abs(vy) < 0.01) vx = 1;
      poseBird(flight, p, vx, vy);
      if (progress < 1) requestAnimationFrame(step);
      else resolve(true);
    };
    requestAnimationFrame(step);
  });
}

function setPose(flight, pose) {
  const held = pose.includes('hold');
  flight.bird.classList.toggle('back', pose.includes('back'));
  flight.bird.classList.toggle('failed', pose.includes('failed'));
  flight.bird.classList.toggle('held', held);
  if (!held && flight.holePacket) {
    flight.holePacket.remove();
    flight.holePacket = null;
  }
}

// The request glows at the wire's end while the courier waits hidden there.
function placeHolePacket(flight, x, y) {
  if (!flight.holePacket) {
    flight.holePacket = svgEl('circle', { class: 'hole-packet', r: 3, cx: 0, cy: 0 });
    flight.holePacket.style.setProperty('--c', flight.accent);
    fx.append(flight.holePacket);
  }
  flight.holePacket.setAttribute('transform', `translate(${x} ${y})`);
}

function holdAt(flight, where) {
  setPose(flight, `hold-${where}`);
  const y = laneY(flight.lane) + (flight.dy || 0);
  const feet = (flight.feet ?? SKINS.bird.feet) * 0.8 - 2;
  if (where === 'hub') {
    flight.bird.setAttribute('transform', `translate(${HUB.left + 9} ${(HUB.y - 24 - feet).toFixed(1)}) scale(0.8)`);
    placeHolePacket(flight, HUB.left + 2, HUB.y);
  } else {
    flight.bird.setAttribute('transform', `translate(${ACCOUNT_X + 7} ${(y - 7 - feet).toFixed(1)}) scale(0.8)`);
    // The waiting request must stay visible: glow at the channel's mouth.
    placeHolePacket(flight, ACCOUNT_X, y);
  }
}

const LEGS_TO_HUB = [{ path: 'in' }];
const LEGS_TO_ACCOUNT = [{ path: 'through' }, { path: 'out' }];
const LEGS_RETURN = [{ path: 'out', reverse: true }, { path: 'through', reverse: true }, { path: 'in', reverse: true }];
const LEGS_BACK_TO_HUB = [{ path: 'out', reverse: true }];
const LEGS_HUB_TO_ACCOUNT = [{ path: 'out' }];
const LEGS_HUB_HOME = [{ path: 'in', reverse: true }];
const LEGS_AGENT_TO_ACCOUNT = [{ path: 'in' }, { path: 'through' }, { path: 'out' }];

// While an answer is pending, a parked courier reads as stuck. It shuttles
// along the FULL wire and back — each round trip landing on the very point
// the next leg starts from — until the reply is ready to ride home. A reply
// that never comes only buys the bird a bounded shift, not eternity.
async function patrol(flight, ready, outLegs, backLegs) {
  setPose(flight, 'fly');
  const deadline = Date.now() + 240000;
  while (!flight.cancelled && !ready(flight.route)) {
    if (Date.now() > deadline) { fadeOut(flight); return false; }
    if (!await travel(flight, outLegs)) return false;
    if (!await travel(flight, backLegs)) return false;
  }
  return !flight.cancelled;
}

// The crossing of the hub happens halfway through the through-leg. Read
// lazily, AFTER the legs are built: the previous spec's legs are stale here.
function crossingDistance(spec, flight) {
  if (spec === LEGS_TO_ACCOUNT || spec === LEGS_RETURN || spec === LEGS_AGENT_TO_ACCOUNT) {
    return flight.legs[0].length + flight.legs[1].length / 2;
  }
  return -1;
}

const TRAVEL_MS = new Map([
  [LEGS_TO_HUB, 720],
  [LEGS_TO_ACCOUNT, 920],
  [LEGS_RETURN, 1350],
  [LEGS_BACK_TO_HUB, 620],
  [LEGS_HUB_TO_ACCOUNT, 780],
  [LEGS_AGENT_TO_ACCOUNT, 1500],
]);

function travel(flight, spec) {
  return flyTo(flight, spec, TRAVEL_MS.get(spec) || 900);
}

function waitFor(flight, predicate) {
  return new Promise((resolve) => {
    // A reply that never arrives must not pin the courier forever: every
    // wait has a hard deadline, after which the flight packs up and leaves.
    const deadline = Date.now() + 180000;
    const timer = window.setInterval(() => {
      if (flight.cancelled || predicate(flight.route) || Date.now() > deadline) {
        window.clearInterval(timer);
        resolve(!flight.cancelled && predicate(flight.route));
      }
    }, 180);
  });
}

// A courier parked motionless for a slow provider reads as stuck, so it
// shuttles out and back until the answer is ready. Every round trip ends at
// the park point, which is where the next leg of the route expects it.
async function shuttle(flight, predicate, outLegs, backLegs) {
  setPose(flight, 'fly');
  while (!flight.cancelled && !predicate(flight.route)) {
    if (!await travel(flight, outLegs)) return false;
    if (predicate(flight.route)) {
      if (!await travel(flight, backLegs)) return false;
      return true;
    }
    if (!await travel(flight, backLegs)) return false;
  }
  return !flight.cancelled;
}

function fadeOut(flight) {
  if (flight.dismissing) return;
  flight.dismissing = true;
  flight.bird.style.opacity = '0';
  window.setTimeout(() => dispose(flight), 380);
}

function dispose(flight) {
  if (flight.cancelled && !flight.bird.isConnected) return;
  flight.cancelled = true;
  flight.holePacket?.remove();
  flight.holePacket = null;
  flight.bird.remove();
  flight.guides.remove();
  flights.delete(flight.id);
  render();
}

function startFlight(route) {
  const id = String(route.id);
  const key = groupKeyOf(route);
  // One courier per conversation: concurrent requests in the same chat used
  // to spawn a flock of phase-locked birds that read as a stuck row. The
  // newest request owns the wire; older birds retire at once.
  for (const other of [...flights.values()]) {
    if (other.groupKey === key && other.id !== id) dispose(other);
  }
  const group = state.groups.get(key);
  const color = group ? group.color : colorFor(route.agent);
  const bird = svgEl('g', { class: 'flying-bird' });
  bird.style.setProperty('--agent', color);
  bird.style.opacity = '0';
  const flier = svgEl('g', { class: `flier f-${currentSkin()}` });
  flier.innerHTML = SKINS[currentSkin()].build();
  const beak = SKINS[currentSkin()].beak;
  const packet = svgEl('circle', { class: 'packet', r: 3, cx: beak.x, cy: beak.y });
  bird.append(flier, packet);
  const guides = svgEl('g');
  const paths = ['in', 'out', 'through'].map(() => {
    const path = svgEl('path', { fill: 'none', stroke: 'none' });
    guides.append(path);
    return path;
  });
  birdsLayer.append(guides, bird);
  const skin = currentSkin();
  const flight = {
    id, groupKey: key, route, bird, flier, packet, guides, paths,
    lane: group ? group.lane : 0, geoKey: '', legs: [], length: 0,
    aim: null, aimFlip: false, cancelled: false, dismissing: false,
    accent: color, holePacket: null, merged: Boolean(group?.merged),
    skin, feet: SKINS[skin].feet,
  };
  flights.set(id, flight);
  window.requestAnimationFrame(() => { bird.style.opacity = '1'; });
  // A thrown playback must not leave an orphan bird on the sky.
  runFlight(flight).catch((error) => {
    console.warn('[busy-bird] flight playback failed:', error);
    dispose(flight);
  });
}

async function runFlight(flight) {
  try {
    setPose(flight, 'fly');
    if (!await travel(flight, LEGS_TO_HUB)) return;
    if (!await patrol(flight, route => (route.tries || []).length > 0 || route.done,
      LEGS_HUB_HOME, LEGS_TO_HUB)) return;
    let index = 0;
    while (!flight.cancelled) {
      const route = flight.route;
      if (route.done && !(route.tries || []).length) { fadeOut(flight); return; }
      if (!(route.tries || [])[index]) {
        holdAt(flight, 'hub');
        if (!await patrol(flight, r => Boolean((r.tries || [])[index]) || r.done,
          LEGS_HUB_HOME, LEGS_TO_HUB)) return;
        if (flight.route.done && !(flight.route.tries || [])[index]) { fadeOut(flight); return; }
      }
      // Same agent and account: one wire, one burrow — the answer simply
      // comes back the way the request went in.
      if (flight.merged) {
        if (!await patrol(flight, r => Boolean((r.tries || [])[index]?.done),
          LEGS_HUB_HOME, LEGS_TO_HUB)) return;
        const mergedAttempt = flight.route.tries[index];
        if (succeeded(mergedAttempt)) {
          await waitFor(flight, r => r.done);
          if (flight.cancelled) return;
          setPose(flight, 'back');
          if (!await travel(flight, LEGS_HUB_HOME)) return;
          fadeOut(flight);
          return;
        }
        const mergedNext = (flight.route.tries || []).length > index + 1;
        if (!mergedNext && flight.route.done) {
          setPose(flight, 'back failed');
          if (!await travel(flight, LEGS_HUB_HOME)) return;
          fadeOut(flight);
          return;
        }
        setPose(flight, 'fly failed');
        holdAt(flight, 'hub');
        index += 1;
        await waitFor(flight, r => Boolean((r.tries || [])[index]));
        continue;
      }
      setPose(flight, 'fly');
      if (!await travel(flight, LEGS_TO_ACCOUNT)) return;
      if (!await patrol(flight, r => Boolean((r.tries || [])[index]?.done),
        LEGS_RETURN, LEGS_AGENT_TO_ACCOUNT)) return;
      const attempt = flight.route.tries[index];
      if (succeeded(attempt)) {
        await waitFor(flight, r => r.done);
        if (flight.cancelled) return;
        setPose(flight, 'back');
        if (!await travel(flight, LEGS_RETURN)) return;
        fadeOut(flight);
        return;
      }
      const hasNext = (flight.route.tries || []).length > index + 1;
      if (!hasNext && flight.route.done) {
        setPose(flight, 'back failed');
        if (!await travel(flight, LEGS_RETURN)) return;
        fadeOut(flight);
        return;
      }
      setPose(flight, 'fly failed');
      if (!await travel(flight, LEGS_BACK_TO_HUB)) return;
      holdAt(flight, 'hub');
      index += 1;
      await waitFor(flight, r => Boolean((r.tries || [])[index]));
    }
  } finally {
    // A fading flight owns its own delayed dispose; only an abrupt exit
    // (cancellation, reset) cleans up here.
    if (flights.has(flight.id) && !flight.dismissing) dispose(flight);
  }
}

// ── trace intake ────────────────────────────────────────────────────────────

function applyTrace(data) {
  if (!data) return;
  const pid = Number(data.pid) || 0;
  if (state.pid && pid && pid !== state.pid) {
    for (const flight of [...flights.values()]) dispose(flight);
    state.routes.clear();
    state.groups.clear();
  }
  state.pid = pid || state.pid;
  for (const route of Array.isArray(data.routes) ? data.routes : []) {
    state.routes.set(String(route.id), route);
  }
  while (state.routes.size > 120) {
    const done = [...state.routes.values()].filter(route => route.done)
      .sort((a, b) => new Date(a.time) - new Date(b.time));
    if (!done.length) break;
    state.routes.delete(String(done[0].id));
  }
  recomputeGroups();
  for (const [id, flight] of flights) {
    const route = state.routes.get(id);
    if (route) {
      flight.route = route;
      const group = state.groups.get(flight.groupKey);
      if (group && (group.lane !== flight.lane || (group.dy || 0) !== (flight.dy || 0))) {
        flight.lane = group.lane;
        flight.dy = group.dy || 0;
      }
    } else if (!flight.dismissing) {
      fadeOut(flight);
    }
  }
  for (const [id, route] of state.routes) {
    if (!flights.has(id) && requestActive(route)) startFlight(route);
  }
  render();
}

// ── pill, dot, connection ───────────────────────────────────────────────────

const PERIOD_LABELS = { today: '今日', '7d': '近 7 天', '30d': '近 30 天', all: '全部' };

function usageTotal(data) {
  if (!data) return 0;
  return (Number(data.input) || 0) + (Number(data.output) || 0)
    + (Number(data.cache_read) || 0) + (Number(data.cache_write) || 0);
}

function renderPill() {
  const period = state.settings?.usagePeriod || 'today';
  if (!state.usage) {
    pill.textContent = `— tok · ${PERIOD_LABELS[period] || period}`;
    pill.classList.add('stale');
    pill.title = state.online ? '尚未读到用量' : '未连接 novadesk';
    return;
  }
  pill.classList.toggle('stale', !state.online);
  const fresh = Date.now() - state.usageAt < 120000;
  pill.classList.toggle('stale', !fresh);
  pill.textContent = `${fmtTokens(usageTotal(state.usage))} tok · ${PERIOD_LABELS[period] || period}`;
  const u = state.usage;
  pill.title = ['输入 ' + fmtTokens(u.input), '输出 ' + fmtTokens(u.output),
    '缓存读 ' + fmtTokens(u.cache_read), `调用 ${u.calls ?? '—'}`].join('　');
}

function renderDot() {
  dot.classList.toggle('ok', state.online);
  dot.classList.toggle('bad', !state.online);
  dot.title = state.online ? `实时 · ${state.detail || ''}` : `重连中 · ${state.detail || ''}`;
}

// ── wiring ──────────────────────────────────────────────────────────────────

function applyOpacity(value) {
  state.opacity = Math.min(1, Math.max(0.05, Number(value) || 0.34));
  refreshSurface();
}

// The docked island idles as a transparent window; the card surface only
// paints when it drops down.
function refreshSurface() {
  const dockedIdle = document.body.classList.contains('docked')
    && !document.body.classList.contains('expanded');
  if (dockedIdle) {
    document.body.style.background = 'transparent';
    // A folded island has no overlays: an open stats card would otherwise
    // survive the fold as a clipped sliver.
    if (statsCard.classList.contains('open')) toggleStats(false);
    return;
  }
  const alpha = state.opacity ?? 0.34;
  document.body.style.background = `linear-gradient(180deg, rgba(255,255,255,0.07), rgba(255,255,255,0) 42%), `
    + `linear-gradient(rgba(16,16,24,${alpha}), rgba(16,16,24,${alpha}))`;
}

// The main process polls the cursor against these rectangles to decide when
// the click-through card wakes up and takes the pointer.
function reportHitAreas() {
  const controls = [...document.querySelectorAll('.hot')]
    .filter(el => el.getClientRects().length)
    .map((el) => {
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    });
  window.bird?.hitAreas({ controls, dragTop: 0, dragBottom: 26 });
}
window.addEventListener('resize', reportHitAreas);

// ── settings panel ──────────────────────────────────────────────────────────

const panel = $('panel');
const gear = $('gear');
panel.classList.add('hot');

const SWATCHES = [null, '#a18bff', '#5be39a', '#61d7e7', '#ffb86b', '#ff7eb6', '#9ecbff', '#ffe066'];
let saveTimer = 0;

function savePatch(patch) {
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => window.bird?.saveSettings(patch), 250);
}

function applyTheme(color) {
  document.body.style.setProperty('--theme', color || '#a18bff');
  render();
}

function syncPanel() {
  const s = state.settings || {};
  const op = Math.round((Number(s.opacity) || 0.34) * 100);
  $('opSlider').value = op;
  $('opVal').textContent = `${op}%`;
  const theme = s.themeColor || null;
  for (const btn of document.querySelectorAll('.swatch')) {
    btn.classList.toggle('on', (btn.dataset.color || null) === theme);
  }
  $('customColor').value = theme || '#a18bff';
}

function togglePanel(open) {
  panel.classList.toggle('open', open);
  window.bird?.panel(open);
  if (open) syncPanel();
  reportHitAreas();
}

gear.addEventListener('click', () => togglePanel(!panel.classList.contains('open')));
$('panelClose').addEventListener('click', () => togglePanel(false));
window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && panel.classList.contains('open')) togglePanel(false);
});
// Clicking anywhere outside the panel closes it, so it can never trap the card.
document.addEventListener('mousedown', (event) => {
  if (panel.classList.contains('open')
    && !event.target.closest('.panel')
    && !event.target.closest('.gear')) {
    togglePanel(false);
  }
});

for (const color of SWATCHES) {
  const btn = document.createElement('button');
  btn.className = color ? 'swatch' : 'swatch auto';
  btn.title = color || '跟随 Agent 配色';
  btn.dataset.color = color || '';
  if (color) btn.style.background = color;
  btn.addEventListener('click', () => {
    state.settings = { ...state.settings, themeColor: color };
    applyTheme(color);
    savePatch({ themeColor: color });
    syncPanel();
  });
  $('swatches').append(btn);
}

$('customColor').addEventListener('input', (event) => {
  const color = event.target.value;
  state.settings = { ...state.settings, themeColor: color };
  applyTheme(color);
  savePatch({ themeColor: color });
  for (const btn of document.querySelectorAll('.swatch')) btn.classList.remove('on');
});

$('opSlider').addEventListener('input', (event) => {
  const value = Number(event.target.value) / 100;
  applyOpacity(value);
  $('opVal').textContent = `${event.target.value}%`;
  state.settings = { ...state.settings, opacity: value };
  savePatch({ opacity: value });
});

$('resetPlace').addEventListener('click', () => window.bird?.resetPlace());

// ── drag from the top strip; the mini dots switch skin and open stats ──────

pill.addEventListener('click', () => window.bird?.periodNext());

// A press on the top strip or the island becomes a drag once the cursor
// travels past a few pixels — or after a deliberate hold: dragging a docked
// card first snaps it back to the pill (the main process pins the pill's
// size on every drag tick), so a move can only reposition, never grow.
// Growth only ever comes from a hover dwell. A plain click stays a click.
function grabPress(event) {
  if (event.button !== 0) return;
  const startX = event.screenX;
  const startY = event.screenY;
  let dragging = false;
  window.bird?.press(true);
  const begin = () => {
    if (dragging) return;
    dragging = true;
    window.clearTimeout(timer);
    window.removeEventListener('mousemove', move);
    window.bird?.dragStart();
  };
  const move = (e) => {
    if (Math.abs(e.screenX - startX) + Math.abs(e.screenY - startY) > 4) begin();
  };
  const up = () => {
    window.clearTimeout(timer);
    window.removeEventListener('mousemove', move);
    window.removeEventListener('mouseup', up);
    if (dragging) window.bird?.dragEnd();
    window.bird?.press(false);
  };
  // 400ms: longer than any ordinary click, shorter than a deliberate grab.
  const timer = window.setTimeout(begin, 400);
  window.addEventListener('mousemove', move);
  window.addEventListener('mouseup', up);
}

const topbar = $('topbar');
topbar.addEventListener('mousedown', grabPress);

// ── resize from the corners and the two sides ──────────────────────────────
// The window is frameless, so there is no native border to grab: the outermost
// band of the card drives the resize itself. Only the horizontal axis matters
// — the stage keeps its shape, and the main process derives the height.
const RESIZE_EDGE = 10;
const RESIZE_CURSORS = {
  nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize',
  w: 'ew-resize', e: 'ew-resize',
};

let resizeDir = null;
let resizing = false;

function resizeDirAt(event) {
  if (state.settings?.docked) return null;
  // A button that happens to sit in the corner (the gear, the token pill)
  // keeps its own job: the grip is the bare edge, not the control on it.
  if (event.target instanceof Element && event.target.closest('.hot')) return null;
  const w = window.innerWidth;
  const h = window.innerHeight;
  const x = event.clientX;
  const y = event.clientY;
  const left = x <= RESIZE_EDGE;
  const right = x >= w - RESIZE_EDGE;
  const top = y <= RESIZE_EDGE;
  const bottom = y >= h - RESIZE_EDGE;
  if (top && left) return 'nw';
  if (top && right) return 'ne';
  if (bottom && left) return 'sw';
  if (bottom && right) return 'se';
  if (left) return 'w';
  if (right) return 'e';
  return null;
}

window.addEventListener('mousemove', (event) => {
  const dir = resizeDirAt(event);
  if (dir === resizeDir) return;
  resizeDir = dir;
  document.body.style.cursor = dir ? RESIZE_CURSORS[dir] : '';
});

window.addEventListener('mouseout', () => {
  resizeDir = null;
  document.body.style.cursor = '';
});

// Capture phase: a corner grab must win over the top strip's drag, and it must
// not also count as a click on whatever sits underneath.
document.addEventListener('mousedown', (event) => {
  if (event.button !== 0 || resizing) return;
  const dir = resizeDirAt(event);
  if (!dir) return;
  event.preventDefault();
  event.stopPropagation();
  resizing = true;
  window.bird?.resizeStart(dir);
}, true);

window.addEventListener('mouseup', () => {
  if (!resizing) return;
  resizing = false;
  window.bird?.resizeEnd();
});

const statsCard = $('statsCard');
function toggleStats(open) {
  statsCard.classList.toggle('open', open);
  statDot.classList.toggle('on', open);
  if (open) {
    window.bird?.stats();
    refreshSurface();
  }
  reportHitAreas();
}
const statDot = $('statDot');
statDot.addEventListener('click', () => toggleStats(!statsCard.classList.contains('open')));
$('statsClose').addEventListener('click', () => toggleStats(false));

window.addEventListener('mouseup', () => {
  window.bird?.dragEnd();
});

// Esc closes overlays and is the emergency brake for drags gone wrong.
window.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  window.bird?.dragEnd();
  if (panel.classList.contains('open')) togglePanel(false);
  if (statsCard.classList.contains('open')) toggleStats(false);
});

// ── the stats block: today's calls, totals, cost, speed, sessions, 24h chart ──

function renderStats(data) {
  if (!data) return;
  const today = data.today || {};
  const all = data.all || {};
  $('stCalls').textContent = fmtNum(today.calls);
  $('stTotal').textContent = fmtNum(all.calls);
  $('stCost').textContent = today.cost != null ? `$${Number(today.cost).toFixed(2)}` : '—';
  const speed = Number(today.decode_ms) > 0
    ? Math.round((Number(today.decode_out) / Number(today.decode_ms)) * 1000)
    : 0;
  $('stSpeed').textContent = speed ? `${fmtNum(speed)} tok/s` : '—';
  const sessions = new Set([...state.routes.values()]
    .map(r => r.conv || r.session || '').filter(Boolean));
  $('stSess').textContent = sessions.size || '—';
  drawChart(data.hourly);
}

function fmtNum(value) {
  const n = Number(value) || 0;
  return n >= 1000 ? fmtTokens(n) : String(Math.round(n));
}

function drawChart(hourly) {
  const chart = $('chart');
  if (!chart) return;
  chart.innerHTML = '';
  const series = (hourly && hourly.series) || [];
  const values = series.map(s => Number(s.calls) || 0);
  const max = Math.max(...values, 1);
  series.forEach((point, i) => {
    const h = (Number(point.calls) || 0) > 0
      ? Math.max(3, ((Number(point.calls) || 0) / max) * 44)
      : 1.5;
    const bar = svgEl('rect', {
      class: `chart-bar${(Number(point.calls) || 0) > 0 ? ' on' : ''}`,
      x: 3 + i * 9.75, y: 50 - h, width: 7, height: h, rx: 1.5,
    });
    const tip = svgEl('title');
    tip.textContent = `${point.label}\n${point.calls || 0} 次`;
    bar.append(tip);
    chart.append(bar);
  });
}

window.bird?.onStats((data) => {
  if (!statsCard.classList.contains('open')) return;
  renderStats(data);
});

// Dragging the island undocks it from the screen top; the wheel and
// double-click slide between the active sessions.
island.addEventListener('mousedown', grabPress);
island.addEventListener('wheel', (event) => {
  event.preventDefault();
  islandSlide(event.deltaY > 0 ? 1 : -1);
}, { passive: false });
island.addEventListener('dblclick', () => islandSlide(1));

window.bird?.onTrace(applyTrace);
window.bird?.onConnection((connection) => {
  state.online = Boolean(connection.online);
  state.detail = connection.detail || '';
  renderDot();
  render();
});
window.bird?.onUsage((usage) => {
  state.usage = usage;
  state.usageAt = Date.now();
  renderPill();
});
window.bird?.onSettings((settings) => {
  state.settings = settings;
  applyOpacity(settings.opacity);
  document.body.classList.toggle('docked', Boolean(settings.docked));
  refreshSurface();
  applyTheme(settings.themeColor);
  renderPill();
  if (panel.classList.contains('open')) syncPanel();
});
window.bird?.onExpand((expanded) => {
  document.body.classList.toggle('expanded', Boolean(expanded));
  refreshSurface();
  reportHitAreas();
  // Folding the island folds everything it was showing: an open stats card
  // would otherwise be clipped into a sliver and never go away.
  if (!expanded) {
    if (statsCard.classList.contains('open')) toggleStats(false);
    if (panel.classList.contains('open')) togglePanel(false);
  }
});
window.bird?.onSnap(({ x, y }) => {
  document.body.classList.toggle('snap-x', Boolean(x));
  document.body.classList.toggle('snap-y', Boolean(y));
});

buildHub();
applyOpacity(state.settings?.opacity);
applyTheme(state.settings?.themeColor);
render();
renderDot();
renderPill();
reportHitAreas();
window.setTimeout(reportHitAreas, 800);
islandBirdLoop();
window.bird?.ready();
