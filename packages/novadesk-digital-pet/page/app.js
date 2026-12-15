// app.js — 宠物主页行为：轮询 /api/state、Canvas 像素渲染、命令接线。
// 安全约束：动态文本一律 textContent / DOM API，绝不把接口字段拼进 HTML。
"use strict";

const $ = (id) => document.getElementById(id);
// 页面跑在 novadesk 的 sandbox="allow-scripts" 沙盒里：opaque origin 下
// window.location 读不到东西（query 由 boot.js 透传时会带口令），而
// 自定义 header 会触发 CORS preflight，在部分 WebView 沙盒里不放行。
// 所以 API 口令统一走 ?token= 查询参数；读不到 query 时退回页面注入的
// window.PET_TOKEN（正常同源打开时也有效）。
const apiToken = () => {
  try {
    const q = new URLSearchParams(location.search).get("token");
    if (q) return q;
  } catch {}
  return window.PET_TOKEN || "";
};

const fmt = (n) => {
  n = Number(n) || 0;
  if (n >= 1e8) return `${(n / 1e8).toFixed(2)}亿`;
  if (n >= 1e4) return `${(n / 1e4).toFixed(1)}万`;
  return String(n);
};

const timeOf = (iso) => {
  const d = new Date(iso);
  return Number.isFinite(d.getTime())
    ? d.toLocaleString(undefined, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })
    : "";
};

const fmtDuration = (ms) => {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m > 0 ? `${m}:${String(s).padStart(2, "0")}` : `${s}s`;
};

// ---------- theme ----------

const prefersDark = matchMedia("(prefers-color-scheme: dark)");
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

function applyTheme() {
  const root = document.documentElement.classList;
  root.remove("theme-dark", "theme-light");
  let t = null;
  try {
    t = new URLSearchParams(location.search).get("theme");
  } catch {}
  if (t === "dark" || t === "light") root.add(`theme-${t}`);
  else root.add(prefersDark.matches ? "theme-dark" : "theme-light");
}
applyTheme();
prefersDark.addEventListener?.("change", applyTheme);
reducedMotion.addEventListener?.("change", () => {
  restartAnimation();
  renderScene();
});

const motionOK = () => !reducedMotion.matches;
const isDark = () => document.documentElement.classList.contains("theme-dark");

// ---------- deterministic hashing ----------

function hashString(s) {
  let h = 2166136261;
  for (const ch of String(s)) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- canvas scene ----------

const canvas = $("pet-canvas");
const ctx = canvas.getContext("2d");
let CW = canvas.width;
let CH = canvas.height;
let GROUND_Y = CH - 22;
const SPRITE_COLS = 16;
const SPRITE_ROWS = 8;
const PET_PNG_SCALE = 4;
// 高清像素精灵（如 108×96）按基准高度 48 等比归一；现有 48/51/42px 旧素材系数保持 1
function spriteNormFactor(img) {
  return img && img.naturalHeight > 56 ? 48 / img.naturalHeight : 1;
}
function spriteScaleFor(dir, s = lastState) {
  const v = dir && s?.spriteScales ? s.spriteScales[dir] : s?.spriteScale;
  return Number.isFinite(v) && v > 0 ? v : 1;
}
function fitPetScale(img, baseScale, footY, depthScale = 1) {
  if (!img || !(img.naturalHeight > 0)) return baseScale;
  const norm = spriteNormFactor(img);
  const fullH = img.naturalHeight * norm * baseScale * Math.max(0.5, depthScale);
  const maxH = Math.max(160, (footY || GROUND_Y || 220) - 6);
  return fullH > maxH ? baseScale * (maxH / fullH) : baseScale;
}
const PX = Math.max(10, Math.round(Math.floor(Math.min((CW - 48) / SPRITE_COLS, (GROUND_Y - 16) / SPRITE_ROWS)) * 0.8));
const DEPTH_LANES = [
  { frac: 0.92, scale: 0.72, alpha: 0.80 },
  { frac: 0.64, scale: 0.80, alpha: 0.86 },
  { frac: 0.36, scale: 0.88, alpha: 0.92 },
  { frac: 0.12, scale: 0.96, alpha: 0.97 },
];
const depthFloorSpan = () => Math.round(CH * 0.12);
const isHabitatFullscreen = () => document.body.classList.contains("is-habitat-fullscreen");

let tick = 0;
let lastState = null;
let override = null; // { names: string[], until: number }

const EXPEDITION_LABELS = { patrol: "创始村外围", field: "齿轮草原", night: "黑暗区域边缘" };
const EXPEDITION_META = {
  patrol: "5 分钟 · +5 碎片 +4 亲密",
  field: "15 分钟 · +11 碎片 +5 亲密",
  night: "30 分钟 · +19 碎片 +6 亲密",
};
const CARE_BUTTON_HINTS = {
  snack: { burst: 4, cue: "饱食+10", tip: "饱食 +10、心情 +2，连用 4 次后冷却 10 分钟" },
  play: { burst: 3, cue: "心情+12", tip: "心情 +12、亲密 +4、精力 −10，需精力 ≥ 20，连用 3 次后冷却 8 分钟" },
  clean: { cue: "清洁回满", tip: "清洁度回 100（低于 50 时额外 +3 亲密），冷却 10 分钟" },
  rest: { cue: "精力+25", tip: "精力 +25、饱食 −2，冷却 15 分钟" },
  petEgg: { cue: "亲密+6", tip: "亲密 +6，冷却 5 分钟，仅在蛋阶段可用" },
};
const GOAL_REWARDS = { care: "◆5", expedition: "◆7", feed: "◆5" };
const GOAL_ICONS = { care: "pet", expedition: "patrol", feed: "energy" };

const SVG_NS = "http://www.w3.org/2000/svg";
const SVG_ICONS = {
  snack: ["M12 3c4.5 0 8 3 8 7.5 0 2.7-1.6 4.5-3 6l-1.5 4.5h-7L7 16.5C5.6 15 4 13.2 4 10.5 4 6 7.5 3 12 3Z", "M9 12h6"],
  play: ["m12 3 2.1 5.4L19.5 10l-5.4 1.6L12 17l-2.1-5.4L4.5 10l5.4-1.6L12 3Z"],
  clean: ["M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11Z", "M9.5 15a2.5 2.5 0 0 0 2.5 2"],
  rest: ["M20 14.5A8.5 8.5 0 0 1 9.5 4a7 7 0 1 0 10.5 10.5Z"],
  petEgg: ["M12 3c3.5 0 6.5 5 6.5 10.5A6.5 6.5 0 0 1 5.5 13.5C5.5 8 8.5 3 12 3Z", "M9 11c1.5-1 4.5-1 6 0"],
  egg: ["M12 3c3.5 0 6.5 5 6.5 10.5A6.5 6.5 0 0 1 5.5 13.5C5.5 8 8.5 3 12 3Z"],
  pet: ["M12 20.5s-7-4.5-9-9a5.2 5.2 0 0 1 9-3.6A5.2 5.2 0 0 1 21 11.5c-2 4.5-9 9-9 9Z"],
  energy: ["M13 2 4 14h7l-1 8 9-12h-7l1-8Z"],
  patrol: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z", "m15 9-2 5-5 2 2-5 5-2Z"],
  field: ["M3 19h18", "m5 19 5-10 4 6 3-4 4 8"],
  night: ["M19 14.5A7.5 7.5 0 0 1 9.5 5a6.5 6.5 0 1 0 9.5 9.5Z", "M17 4v3M15.5 5.5h3"],
  shard: ["M12 3 20 12 12 21 4 12 12 3Z"],
  check: ["m5 13 4 4L19 7"],
  eye: ["M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z", "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z"],
  pin: ["M6 3v18", "M6 4h11l-2.5 4.5L17 13H6"],
  evo: ["M12 5a2 2 0 1 0 0 .1", "M6 19a2 2 0 1 0 0 .1", "M18 19a2 2 0 1 0 0 .1", "M12 7v5", "M12 12H6v5", "M12 12h6v5"],
  plus: ["M12 5v14M5 12h14"],
  minus: ["M5 12h14"],
  center: ["M12 3v3M12 18v3M3 12h3M18 12h3", "M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z"],
  expand: ["M15 3h6v6", "M9 21H3v-6", "M21 3l-7 7", "M3 21l7-7"],
  compress: ["M4 14h6v6", "M20 10h-6V4", "M10 14l-7 7", "M14 10l7-7"],
  chevronLeft: ["m15 18-6-6 6-6"],
  chevronRight: ["m9 18 6-6-6-6"],
  visitors: ["M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2", "M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z", "M22 21v-2a4 4 0 0 0-3-3.87", "M16 3.13a4 4 0 0 1 0 7.75"],
};

function svgIcon(name, className = "ui-ico") {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", className);
  for (const d of SVG_ICONS[name] || SVG_ICONS.play) {
    const p = document.createElementNS(SVG_NS, "path");
    p.setAttribute("d", d);
    svg.append(p);
  }
  return svg;
}
const DECORATION_PRICES = {
  village: 0,
  meadow: 20,
  night: 50,
  gear: 75,
  terminal: 80,
  ocean: 120,
  coast: 140,
  sunset: 160,
  snow: 240,
  forest: 280,
  tunnel: 300,
  sakura: 320,
  factory: 360,
  void: 400,
  castle: 520,
};
const DECORATION_NAMES = {
  village: "阳光村落",
  meadow: "初始原野",
  night: "月见之丘",
  gear: "齿轮草原",
  terminal: "数据神殿",
  ocean: "网络之海",
  coast: "黄昏海岸",
  sunset: "失落遗迹",
  snow: "永冬雪原",
  forest: "幽暗密林",
  tunnel: "悬浮隧道",
  sakura: "樱之神社",
  factory: "废弃工厂",
  void: "星海尽头",
  castle: "丑皇暗堡",
};
const GOAL_LABELS = {
  care: "照顾宠物 2 次",
  expedition: "完成 1 次探险",
  feed: "自动进食 10 个请求",
};
const ACTION_FRAMES = {
  "pet-feed-snack": ["eat_1", "eat_2"],
  "pet-play": ["happy", "walk_1"],
  "pet-clean": ["happy", "walk_2"],
  "pet-rest": ["sleep_1", "sleep_2"],
  "pet-pet-egg": ["walk_2", "walk_1"],
  "pet-battle": ["attack", "happy", "walk_1"],
  "pet-pet": ["happy", "walk_1"],
  "pet-gear-interact": ["train", "attack", "happy"],
};
const ACTION_EFFECTS = {
  "pet-feed-snack": { color: "#f59e0b", shape: "crumb" },
  "pet-play": { color: "#facc15", shape: "star" },
  "pet-clean": { color: "#38bdf8", shape: "drop" },
  "pet-rest": { color: "#a78bfa", shape: "sleep" },
  "pet-pet-egg": { color: "#fb7185", shape: "heart" },
  "pet-battle": { color: "#f87171", shape: "star" },
  "pet-pet": { color: "#fb7185", shape: "heart" },
  "pet-gear-interact": { color: "#f97316", shape: "star" },
  "pet-expedition-claim": { color: "#facc15", shape: "star" },
  "pet-achievement-claim": { color: "#facc15", shape: "star" },
};
let actionEffect = null;
const feedOrbs = [];
const floatingTexts = [];
let battleClash = null;
let evoPulseTimer = null;

function habitatVariant() {
  const theme = lastState?.collection?.equippedTheme;
  return Object.hasOwn(DECORATION_PRICES, theme) ? theme : "";
}

function spriteHue(sprite) {
  // 终端主题的荧光绿只属于背景（粒子、地面）；宠物自己的色相不被
  // 主题覆盖，否则红/青宠物一切到终端就全变绿。
  return hashString(sprite || "egg") % 360;
}

// ---------- 2D habitat dynamics: weather, pacing, depth visitors & speech bubbles ----------

const petActor = {
  x: CW / 2,
  targetX: CW / 2,
  yFrac: 0.14,
  targetYFrac: 0.14,
  facing: -1, // omnipet 默认朝左 (-1)，向右走时水平翻转 (1)
  mode: "idle",
  modeUntil: 0,
  speed: 34,
  walkPhase: 0,
  speciesId: "",
  lastFeedCount: null,
  lastFedTokens: null,
  lastEngineGauge: null,
  clickRing: null,
  targetGearId: null,
  gearAction: null,
};

const HABITAT_GEAR_LAYOUT = {
  "training-bag": { xFrac: 0.14, yFrac: 0.42, heightFactor: 1.12 },
  "brick-stand": { xFrac: 0.86, yFrac: 0.40, heightFactor: 1.08 },
  "charge-dock": { xFrac: 0.26, yFrac: 0.10, heightFactor: 1.15 },
  "gravity-chamber": { xFrac: 0.74, yFrac: 0.12, heightFactor: 1.16 },
  "digi-monument": { xFrac: 0.50, yFrac: 0.46, heightFactor: 1.26 },
};

function gearRenderBox(g) {
  const basePetH = Math.max(192, activePetMetrics(lastState).h);
  const depthScale = 1 - Math.max(0, g.yFrac) * 0.14;
  const fsZoom = isHabitatFullscreen() ? 1.25 : 1;
  const rawH = Math.round(basePetH * (g.heightFactor || 1.12) * depthScale * fsZoom);
  const maxFitH = g.y > 0 ? Math.max(Math.round(basePetH * depthScale * fsZoom), g.y - 6) : rawH;
  const drawH = Math.min(rawH, maxFitH);
  const spriteUrl = g.sprite || `/props/${g.id}.png`;
  const img = pngImage(spriteUrl);
  const ratio = img && img.naturalHeight > 0 ? img.naturalWidth / img.naturalHeight : 0.92;
  const drawW = Math.round(drawH * ratio);
  return { img, drawW, drawH };
}

function placedHabitatGears(s) {
  const gears = Array.isArray(s?.collection?.gear) ? s.collection.gear : [];
  const span = depthFloorSpan();
  const list = [];
  for (const g of gears) {
    if (!g?.placed) continue;
    const slot = HABITAT_GEAR_LAYOUT[g.id];
    if (!slot) continue;
    const sprite = g.sprite || `/props/${g.id}.png`;
    const y = GROUND_Y - Math.round(slot.yFrac * span);
    const { drawW } = gearRenderBox({ ...g, sprite, yFrac: slot.yFrac, heightFactor: slot.heightFactor, y });
    const padX = Math.min(Math.round(CW * 0.25), Math.round(drawW * 0.44));
    const x = Math.max(padX, Math.min(CW - padX, Math.round(CW * slot.xFrac)));
    list.push({
      ...g,
      sprite,
      x,
      y,
      yFrac: slot.yFrac,
      heightFactor: slot.heightFactor,
    });
  }
  return list;
}

function findPlacedGearAt(p, s) {
  const gears = placedHabitatGears(s).sort((a, b) => b.y - a.y);
  for (const g of gears) {
    const { drawW, drawH } = gearRenderBox(g);
    if (Math.abs(p.x - g.x) <= drawW * 0.55 && p.y >= g.y - drawH - 8 && p.y <= g.y + 10) {
      return g;
    }
  }
  return null;
}

function drawHabitatGear(g, nowMs) {
  const active = petActor.gearAction && petActor.gearAction.id === g.id && nowMs < petActor.gearAction.until;
  const { img, drawW, drawH } = gearRenderBox(g);
  const x = Math.round(g.x);
  const y = Math.round(g.y);
  ctx.save();
  // Ground contact shadow
  ctx.fillStyle = "rgba(18, 12, 8, 0.28)";
  ctx.beginPath();
  ctx.ellipse(x, y + 3, drawW * 0.44, Math.max(8, Math.round(drawH * 0.045)), 0, 0, Math.PI * 2);
  ctx.fill();

  // Subtle ambient/active aura glow for energy & monument props
  if (active || g.id === "charge-dock" || g.id === "digi-monument") {
    const glowRgb =
      g.id === "charge-dock"
        ? "56, 189, 248"
        : g.id === "digi-monument"
          ? "250, 204, 21"
          : "249, 115, 22";
    const alpha = active ? 0.28 + 0.12 * Math.sin(nowMs * 0.015) : 0.1 + 0.05 * Math.sin(nowMs * 0.004);
    const grad = ctx.createRadialGradient(x, y - drawH * 0.48, 8, x, y - drawH * 0.48, drawW * 0.72);
    grad.addColorStop(0, `rgba(${glowRgb}, ${alpha})`);
    grad.addColorStop(1, `rgba(${glowRgb}, 0)`);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(x, y - drawH * 0.48, drawW * 0.72, 0, Math.PI * 2);
    ctx.fill();
  }

  let dx = 0;
  let dy = 0;
  if (active) {
    if (g.id === "training-bag" || g.id === "brick-stand" || g.id === "gravity-chamber") {
      dx = Math.round(Math.sin(nowMs * 0.032) * 3);
    } else {
      dy = Math.round(Math.sin(nowMs * 0.008) * 2);
    }
  } else if (g.id === "digi-monument" || g.id === "charge-dock") {
    dy = Math.round(Math.sin(nowMs * 0.003) * 1.2);
  }

  if (img) {
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(img, x - Math.round(drawW / 2) + dx, y - drawH + dy, drawW, drawH);
  } else {
    ctx.fillStyle = "rgba(100, 116, 139, 0.32)";
    ctx.fillRect(x - Math.round(drawW / 2), y - drawH, drawW, drawH);
  }

  if (active) {
    drawDiamondGlint(
      x + Math.round(Math.cos(nowMs * 0.009) * drawW * 0.35),
      y - drawH + Math.round(drawH * 0.14),
      5,
      g.id === "charge-dock" ? "#7dd3fc" : "#fde047",
      "#ffffff",
    );
  }
  ctx.restore();
}

const petFootY = () => GROUND_Y - Math.round(petActor.yFrac * depthFloorSpan());
const petDepthScale = () => 1 - Math.max(0, petActor.yFrac) * 0.16;
const activePetFootY = () => Math.max(GROUND_Y - depthFloorSpan(), Math.min(GROUND_Y, petFootY() + (inter.dragging ? inter.dragY : 0)));
const visitorFootY = (v) => {
  const lane = DEPTH_LANES[v.laneIndex ?? 1] || DEPTH_LANES[1];
  return GROUND_Y - Math.round(lane.frac * depthFloorSpan());
};

const petBubble = {
  text: "",
  born: 0,
  life: 3800,
  nextAutoAt: Date.now() + 5000,
};

const visitors = [];
let nextVisitorAt = Date.now() + 2500;
let habitatVisitorsEnabled = (() => {
  try {
    return localStorage.getItem("novadesk_pet_visitors") !== "0";
  } catch {
    return true;
  }
})();
let ambientCache = { variant: null, list: [], shootingStar: null, nextStarAt: Date.now() + 6000 };

function showPetBubble(text, life = 3800) {
  if (!text) return;
  const now = Date.now();
  petBubble.text = text;
  petBubble.born = now;
  petBubble.life = life;
  petBubble.nextAutoAt = now + 14000 + Math.random() * 12000;
}

const PET_QUIPS = {
  click: [
    "嘿嘿！",
    "干嘛戳我呀～",
    "嗯？叫我吗？",
    "噗啾！",
    "今天也在认真搬砖吗？",
    "有小点心吗！",
    "蹦一下！✨",
    "抓不到我吧～",
    "再戳一下试试看！",
    "收到信号！哔哔！",
    "摸摸头～",
    "元气充电中 ⚡",
    "哇，吓我一跳！",
    "陪我玩一会儿嘛 ♪",
  ],
  dblclick: [
    "转圈圈～ ✨",
    "陀螺模式启动！",
    "看我华丽转身！",
    "呼啦呼啦～",
    "炫技时间到！⭐",
    "哎呀转太快了～",
    "旋转跳跃我闭着眼 ♪",
    "数码回旋踢！（假的）",
    "360° 无死角可爱！",
    "咻——稳稳落地！",
  ],
  dizzy: [
    "好晕呀… @_@",
    "天旋地转的…",
    "别晃啦别晃啦！",
    "看见好多小星星…",
    "鼠标太快跟不上啦！",
    "呜哇…世界在转圈",
    "慢一点嘛，要晕船了",
    "眼睛变成蚊香了 @_@",
    "谁把重力关了？",
    "停一停，让我缓两秒…",
  ],
  pet: [
    "好舒服 ♥",
    "呼噜呼噜～",
    "最喜欢被摸摸了 ♥",
    "再多摸一会儿嘛～",
    "暖呼呼的真安心",
    "眯起眼睛享受中…",
    "好感度 +10086！",
    "蹭蹭你的手心 ♥",
    "感觉被治愈了 ♪",
    "嘿嘿，痒痒的～",
  ],
  drag: [
    "哇，飞起来了！",
    "轻轻放我下来呀～",
    "高空视野真不错！",
    "稳稳着陆！",
    "换个地方晒太阳～",
    "这里风景更好呢",
    "咻——空降成功！",
    "脚踏实地最舒服啦",
  ],
};

function pickQuip(kind) {
  const pool = PET_QUIPS[kind];
  if (!pool?.length) return "";
  return pool[Math.floor(Math.random() * pool.length)];
}

function pickAutoBubble(s) {
  const stage = s?.partner?.node?.stage ?? 0;
  const care = s?.care?.state;
  const statuses = s?.care?.summary?.statuses || [];
  const hasSt = (id) => statuses.some((st) => st.id === id);
  const expRunning = s?.expedition?.status === "running";
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  if (stage === 0) return pick(["咕噜…好像动了一下", "暖呼呼的…", "好期待孵出来！", "壳里面好舒服呀", "再喂点 token 就要破壳啦"]);
  if (s?.frozen) return pick(["时间静止中 ❄", "安静待机…", "定格在这一刻也不错", "冰雪结界展开中 ❄"]);
  if (expRunning) return pick(["探险装备检查完毕！", "出发去寻宝 ♪", "一定带回好多碎片！", "数码原野，我来啦！"]);
  if (hasSt("weak")) return pick(["浑身没力气了…快照顾我", "好虚弱…需要食物和休息", "救命…快撑不住啦", "给我一点点心和抱抱吧…"]);
  if (hasSt("sick")) return pick(["有点发蔫…抱抱我", "状态不太好，帮我补补吧", "感觉头重脚轻的…", "想被好好照料一下"]);
  if (hasSt("dirty") || (care && care.hygiene < 25)) return pick(["屋里有点脏，帮我洗洗吧", "想洗个泡泡澡～", "身上黏糊糊的不舒服", "小伙伴都不敢来串门啦"]);
  if (hasSt("hungry") || (care && care.satiety < 25)) return pick(["咕噜噜…好饿呀", "想吃香喷喷的点心！", "肚子唱空城计了…", "投喂雷达已开启！"]);
  if (hasSt("grumpy")) return pick(["哼，有点不开心…", "快来哄哄我嘛", "今天不想理人（其实想）", "陪我玩一会儿就原谅你"]);
  if (hasSt("sleepy") || (care && care.energy < 20)) return pick(["Zzz…好困呀", "眼皮在打架…", "想盖小被子睡一觉", "电量不足 20%…"]);
  const nearby = visitors.find((v) => v.state !== "exit" && Math.abs(v.x - petActor.x) < 95);
  if (nearby) return pick([`呀，是 ${nearby.name}！`, "一起散步吧 ♪", `欢迎 ${nearby.name} 来串门！`, "今天好热闹呀～"]);
  if (s?.focus?.lateNight) return pick(["夜深了，注意休息哦 🌙", "深夜还在并肩写代码吗？", "给你泡杯热可可 ☕"]);
  if ((s?.focus?.streakTier ?? 0) >= 2) return pick(["并肩作战中！灵感涌现 ⚡", "状态火热，继续冲！✨", "好快的手速！Token 能量满满 ⚡"]);
  if (hasSt("radiant")) return pick(["今天状态超棒！✨", "元气满满，冲呀！", "最喜欢你啦 ♪", "感觉浑身都在发光！", "写代码也交给我加油吧！"]);
  if (care && care.mood >= 80) return pick(["今天状态超棒！", "一起写代码吧 ♪", "最喜欢这里啦", "心情像晴天一样好 ☀"]);
  return pick([
    "四处溜达一下～",
    "今天的风真舒服",
    "在看什么呢？",
    "刚才好像路过一只数据虫",
    "代码写累了记得喝口水哦",
    "发呆也是一种修行…",
    "哼着不知名的小调 ♪",
    "这片栖息地真惬意呀",
    "偷偷观察你在忙什么",
    "伸个懒腰～",
  ]);
}

function activePetMetrics(s) {
  const usable = (s?.pngFrames || []).filter((u) => !u.endsWith("/15.png"));
  if (usable.length > 0) {
    const img = pngImage(usable[0]);
    if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
      const norm = spriteNormFactor(img);
      const rawScale = spriteScaleFor(null, s) * PET_PNG_SCALE;
      const dScale = fitPetScale(img, rawScale, GROUND_Y, 1);
      return { w: img.naturalWidth * norm * dScale, h: img.naturalHeight * norm * dScale };
    }
  }
  return { w: SPRITE_COLS * PX, h: SPRITE_ROWS * PX };
}

function walkBounds(s = lastState) {
  const pad = Math.max(44, Math.min(84, Math.round(activePetMetrics(s).w * 0.45)));
  return { min: pad, max: Math.max(pad + 10, CW - pad) };
}

function syncHabitatCanvasSize() {
  const rect = canvas.getBoundingClientRect();
  if (!(rect.width > 0 && rect.height > 0)) return;
  // 非全屏按容器实际 CSS 像素 1:1 对齐，画布拉高后宠物不会跟着等比放大；全屏保持 460 逻辑高
  const nextH = isHabitatFullscreen() ? 460 : Math.max(260, Math.min(720, Math.round(rect.height)));
  const nextW = Math.max(360, Math.min(1600, Math.round((rect.width / rect.height) * nextH)));
  if (Math.abs(nextW - CW) < 2 && Math.abs(nextH - CH) < 2) return;
  const prevW = CW || 490;
  const ratio = nextW / prevW;
  CW = nextW;
  CH = nextH;
  GROUND_Y = CH - Math.round(CH * 0.075);
  canvas.width = CW;
  canvas.height = CH;
  const { min, max } = walkBounds(lastState);
  petActor.x = Math.max(min, Math.min(max, petActor.x * ratio));
  petActor.targetX = Math.max(min, Math.min(max, petActor.targetX * ratio));
  for (const v of visitors) {
    v.x *= ratio;
    v.targetX *= ratio;
    v.exitX = v.exitX > prevW / 2 ? CW + 56 : -56;
  }
  petActor.clickRing = null;
  ambientCache.variant = null;
}

if (typeof ResizeObserver !== "undefined") {
  const ro = new ResizeObserver(() => syncHabitatCanvasSize());
  ro.observe(canvas.parentElement || canvas);
}
window.addEventListener("resize", syncHabitatCanvasSize);

function ambientPresetFor(variant) {
  switch (variant) {
    case "snow": return { kind: "snow", count: 32 };
    case "sakura": return { kind: "petal", count: 26 };
    case "night": return { kind: "starFirefly", count: 28 };
    case "void": return { kind: "voidStar", count: 30 };
    case "forest":
    case "meadow":
    case "village": return { kind: "mote", count: 24 };
    case "ocean":
    case "coast": return { kind: "bubble", count: 24 };
    case "terminal": return { kind: "code", count: 28, hue: 135 };
    case "tunnel": return { kind: "code", count: 28, hue: 192 };
    case "factory":
    case "gear": return { kind: "ember", count: 24 };
    case "sunset":
    case "castle": return { kind: "spark", count: 26 };
    default: return { kind: "dust", count: 18 };
  }
}

function initAmbientParticles(variant) {
  const preset = ambientPresetFor(variant);
  const count = Math.round(preset.count * Math.max(1, CW / 490));
  const rnd = mulberry32(hashString(`ambient:${variant || "base"}`));
  const list = [];
  for (let i = 0; i < count; i += 1) {
    const glyphPool = "ｱｲｳｴｵｶｷｸｹｺ01";
    list.push({
      x: rnd() * CW,
      y: rnd() * (GROUND_Y + 6),
      vx: (rnd() - 0.5) * 14,
      vy: preset.kind === "bubble" || preset.kind === "ember" ? -(12 + rnd() * 18) : (14 + rnd() * 20),
      size: 1.4 + rnd() * 2.4,
      phase: rnd() * Math.PI * 2,
      sway: 6 + rnd() * 14,
      rot: rnd() * Math.PI * 2,
      spin: (rnd() - 0.5) * 1.6,
      glyph: glyphPool[Math.floor(rnd() * glyphPool.length)],
      tone: rnd(),
    });
  }
  ambientCache = { variant, list, shootingStar: null, nextStarAt: Date.now() + 5000 };
}

function updateAmbientParticles(variant, dt, now) {
  if (ambientCache.variant !== variant) initAmbientParticles(variant);
  if (!motionOK() || dt <= 0) return;
  const preset = ambientPresetFor(variant);
  for (const p of ambientCache.list) {
    p.phase += dt * 1.6;
    p.rot += p.spin * dt;
    if (preset.kind === "snow") {
      p.x += Math.sin(p.phase) * p.sway * dt + 6 * dt;
      p.y += p.vy * 0.9 * dt;
    } else if (preset.kind === "petal") {
      p.x += (12 + Math.sin(p.phase) * p.sway) * dt;
      p.y += p.vy * 0.78 * dt;
    } else if (preset.kind === "bubble") {
      p.x += Math.sin(p.phase) * p.sway * 0.5 * dt;
      p.y += p.vy * dt;
    } else if (preset.kind === "ember") {
      p.x += Math.sin(p.phase * 1.3) * 10 * dt;
      p.y += p.vy * 1.05 * dt;
    } else if (preset.kind === "code") {
      p.y += p.vy * 1.45 * dt;
    } else if (preset.kind === "starFirefly" || preset.kind === "voidStar") {
      if (p.tone > 0.65 && preset.kind === "starFirefly") {
        p.x += Math.cos(p.phase * 0.7) * 8 * dt;
        p.y += Math.sin(p.phase * 1.1) * 5 * dt;
      }
    } else {
      p.x += Math.cos(p.phase * 0.8) * 7 * dt;
      p.y += Math.sin(p.phase * 0.9) * 5 * dt - 4 * dt;
    }
    if (p.y > GROUND_Y + 8) { p.y = -6; p.x = (p.x + CW) % CW; }
    if (p.y < -8) { p.y = GROUND_Y + 4; p.x = (p.x + CW) % CW; }
    if (p.x > CW + 8) p.x = -6;
    if (p.x < -8) p.x = CW + 6;
  }
  if ((preset.kind === "starFirefly" || preset.kind === "voidStar") && now >= ambientCache.nextStarAt) {
    ambientCache.shootingStar = {
      x0: 40 + Math.random() * Math.max(40, CW - 140),
      y0: 14 + Math.random() * 68,
      dx: (Math.random() > 0.35 ? 1 : -1) * (85 + Math.random() * 55),
      dy: 32 + Math.random() * 24,
      born: now,
      life: 620,
    };
    ambientCache.nextStarAt = now + 7500 + Math.random() * 9000;
  }
}

function drawTimeAtmosphere(variant) {
  if (variant === "terminal" || variant === "void" || variant === "castle" || variant === "tunnel" || variant === "factory") {
    return;
  }
  const hour = new Date().getHours();
  let fill = "";
  if (hour >= 5 && hour < 8) fill = "rgba(255, 198, 152, 0.06)";
  else if (hour >= 17 && hour < 20) fill = "rgba(235, 146, 86, 0.08)";
  else if (hour >= 20 || hour < 5) fill = "rgba(20, 32, 68, 0.08)";
  if (!fill) return;
  ctx.fillStyle = fill;
  ctx.fillRect(0, 0, CW, CH);
}

function drawAmbientParticles(variant, now) {
  if (ambientCache.variant !== variant) initAmbientParticles(variant);
  const preset = ambientPresetFor(variant);
  ctx.save();
  for (const p of ambientCache.list) {
    const twinkle = motionOK() ? 0.35 + 0.35 * Math.sin(p.phase * 1.4) : 0.55;
    if (preset.kind === "snow") {
      ctx.fillStyle = `rgba(244, 250, 255, ${0.42 + p.tone * 0.44})`;
      const s = Math.max(2, Math.round(p.size));
      ctx.fillRect(Math.round(p.x), Math.round(p.y), s, s);
    } else if (preset.kind === "petal") {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = `rgba(255, 186, 206, ${0.55 + p.tone * 0.32})`;
      ctx.fillRect(-2.5, -1.2, 5, 2.5);
      ctx.restore();
    } else if (preset.kind === "bubble") {
      ctx.strokeStyle = `rgba(186, 240, 255, ${0.3 + twinkle * 0.4})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * 0.9, 0, Math.PI * 2);
      ctx.stroke();
    } else if (preset.kind === "code") {
      ctx.font = `700 ${Math.round(8 + p.size * 1.2)}px ui-monospace, Consolas, monospace`;
      ctx.fillStyle = `hsla(${preset.hue} 88% 64% / ${0.28 + twinkle * 0.4})`;
      ctx.fillText(p.glyph, p.x, p.y);
    } else if (preset.kind === "ember") {
      ctx.fillStyle = `hsla(${22 + p.tone * 22} 95% 62% / ${0.35 + twinkle * 0.45})`;
      const s = Math.max(2, Math.round(p.size));
      ctx.fillRect(Math.round(p.x), Math.round(p.y), s, s);
    } else if (preset.kind === "starFirefly" || preset.kind === "voidStar") {
      if (preset.kind === "starFirefly" && p.tone > 0.65 && p.y > GROUND_Y * 0.42) {
        ctx.fillStyle = `hsla(52 96% 74% / ${0.35 + twinkle * 0.5})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * 0.85, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = preset.kind === "voidStar"
          ? `hsla(${255 + p.tone * 60} 85% 82% / ${0.3 + twinkle * 0.5})`
          : `hsla(48 92% 84% / ${0.3 + twinkle * 0.5})`;
        const r = Math.max(1.5, p.size * 0.7);
        ctx.fillRect(Math.round(p.x - r), Math.round(p.y), Math.round(r * 2), 1);
        ctx.fillRect(Math.round(p.x), Math.round(p.y - r), 1, Math.round(r * 2));
      }
    } else if (preset.kind === "spark") {
      ctx.fillStyle = variant === "castle"
        ? `hsla(282 78% 70% / ${0.28 + twinkle * 0.4})`
        : `hsla(36 92% 66% / ${0.28 + twinkle * 0.4})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * 0.75, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = variant
        ? `hsla(50 92% 76% / ${0.26 + twinkle * 0.46})`
        : `hsla(35 70% 55% / ${twinkle * 0.7})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * 0.75, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const star = ambientCache.shootingStar;
  if (star) {
    const prog = (now - star.born) / star.life;
    if (prog >= 1) {
      ambientCache.shootingStar = null;
    } else {
      const hx = star.x0 + star.dx * prog;
      const hy = star.y0 + star.dy * prog;
      const tx = star.x0 + star.dx * Math.max(0, prog - 0.25);
      const ty = star.y0 + star.dy * Math.max(0, prog - 0.25);
      ctx.strokeStyle = `rgba(255, 248, 214, ${Math.sin(prog * Math.PI) * 0.85})`;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(hx, hy);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function hasPetStatus(s, id) {
  return Boolean(s?.care?.summary?.statuses?.some((st) => st.id === id));
}

function expeditionStage(s, now = Date.now()) {
  const exp = s?.expedition;
  if (!exp || exp.status !== "running") return "none";
  return exp.endsAt > now ? "running" : "ready";
}

function pulseEvoBar() {
  const fill = $("evo-fill");
  if (!fill) return;
  fill.classList.remove("is-pulsing");
  void fill.offsetWidth;
  fill.classList.add("is-pulsing");
  clearTimeout(evoPulseTimer);
  evoPulseTimer = setTimeout(() => fill.classList.remove("is-pulsing"), 850);
}

function spawnFeedOrbs(deltaTok, deltaExp, now = Date.now()) {
  if (!motionOK()) return;
  const count = deltaTok >= 50000 ? 7 : deltaTok >= 5000 ? 5 : 3;
  const metrics = activePetMetrics(lastState);
  const footY = activePetFootY();
  const tx = petActor.x;
  const ty = footY - metrics.h * 0.5;
  const cols = ["#fde047", "#38bdf8", "#fbbf24", "#7dd3fc"];
  const label = deltaTok > 0 ? `+${fmt(deltaTok)} Token` : deltaExp > 0 ? `+${fmt(deltaExp)} XP` : "+能量";
  for (let i = 0; i < count; i += 1) {
    const fromSide = i % 3;
    const x0 = fromSide === 0 ? 14 + Math.random() * 48 : fromSide === 1 ? CW - 14 - Math.random() * 48 : 40 + Math.random() * Math.max(40, CW - 80);
    const y0 = fromSide === 2 ? 12 + Math.random() * 24 : 24 + Math.random() * 70;
    feedOrbs.push({
      x0,
      y0,
      cx: (x0 + tx) / 2 + (Math.random() - 0.5) * 60,
      cy: Math.min(y0, ty) - 22 - Math.random() * 28,
      tx,
      ty,
      born: now + i * 75,
      dur: 680 + Math.random() * 220,
      color: cols[i % cols.length],
      label: i === count - 1 ? label : "",
      done: false,
    });
  }
}

function updateVisitors(s, dt, now) {
  if (!motionOK() || !habitatVisitorsEnabled || s?.care?.summary?.blockVisitors) {
    visitors.length = 0;
    return;
  }
  if (!s?.ok || !Array.isArray(s.dex)) return;
  const activeId = s.partner?.node?.id || "";
  const activeName = s.partner?.node?.nameEn || "";
  const activeDex = s.dex.find((d) => d.id === activeId);
  const activeDir =
    activeDex?.spriteDir ||
    (s.pngFrames?.[0] ? decodeURIComponent(s.pngFrames[0].split("/")[2] || "") : "");
  const matchesMain = (id, dir, name) =>
    (activeId && id === activeId) ||
    (activeDir && dir && dir === activeDir) ||
    (activeName && name && name === activeName);
  const isOnExpedition = (d) =>
    d?.expeditionStatus === "running" && (!d.expeditionEndsAt || d.expeditionEndsAt > now);
  const awayIds = new Set(s.dex.filter(isOnExpedition).map((d) => d.id));

  for (let i = visitors.length - 1; i >= 0; i -= 1) {
    const v = visitors[i];
    if (matchesMain(v.id, v.dir, v.name) || awayIds.has(v.id)) visitors.splice(i, 1);
  }

  const pool = s.dex.filter(
    (d) =>
      d.unlocked &&
      d.stage > 0 &&
      d.spriteDir &&
      !matchesMain(d.id, d.spriteDir, d.nameEn) &&
      !isOnExpedition(d),
  );
  const maxVisitors = Math.min(isHabitatFullscreen() ? 6 : 4, pool.length);
  if (visitors.length < maxVisitors && now >= nextVisitorAt) {
    const busyIds = new Set(visitors.map((v) => v.id));
    const busyDirs = new Set(visitors.map((v) => v.dir).filter(Boolean));
    const busyNames = new Set(visitors.map((v) => v.name).filter(Boolean));
    const candidates = pool.filter(
      (d) => !busyIds.has(d.id) && !busyDirs.has(d.spriteDir) && !busyNames.has(d.nameEn),
    );
    if (candidates.length > 0) {
      const chosen = candidates[Math.floor(Math.random() * candidates.length)];
      const laneCounts = DEPTH_LANES.map((_, idx) => visitors.filter((v) => v.laneIndex === idx).length);
      const minCount = Math.min(...laneCounts);
      const openLanes = DEPTH_LANES.map((_, idx) => idx).filter((idx) => laneCounts[idx] === minCount);
      const laneIndex = openLanes[Math.floor(Math.random() * openLanes.length)];
      const lane = DEPTH_LANES[laneIndex];
      const fromLeft = Math.random() < 0.5;
      const startX = fromLeft ? -56 : CW + 56;
      const span = Math.max(40, CW - 112);
      let stopX = 56 + Math.random() * span;
      const sameLane = visitors.filter((v) => v.laneIndex === laneIndex);
      if (sameLane.length > 0 && sameLane.some((v) => Math.abs(stopX - v.x) < 90)) {
        stopX = sameLane[0].x > CW / 2 ? 72 : CW - 72;
      }
      visitors.push({
        id: chosen.id,
        name: chosen.nameEn,
        dir: chosen.spriteDir,
        laneIndex,
        x: startX,
        targetX: stopX,
        facing: fromLeft ? 1 : -1,
        state: "enter",
        dwellUntil: 0,
        exitX: fromLeft ? CW + 56 : -56,
        speed: (22 + Math.random() * 12) * (0.85 + lane.scale * 0.2),
        phase: Math.random() * 6,
        hopUntil: 0,
        labelUntil: 0,
        hasGift: Math.random() < 0.32,
        giftClaimed: false,
        greetUntil: 0,
        emote: "",
        bubbleText: "",
        bubbleUntil: 0,
      });
    }
    const radiantBoost = hasPetStatus(s, "radiant") ? 0.72 : 1;
    nextVisitorAt = now + ((isHabitatFullscreen() ? 2800 : 3800) + Math.random() * 4500) * radiantBoost;
  }
  const expBusy = expeditionStage(s, now) === "running";
  const mainSleeping = Boolean((s?.care?.state?.energy ?? 80) < 20 || hasPetStatus(s, "sleepy"));
  const mainStage = s?.partner?.node?.stage ?? 0;
  const someoneGreeting = visitors.some((v) => v.state === "greet");
  for (let i = visitors.length - 1; i >= 0; i -= 1) {
    const v = visitors[i];
    if (v.state === "enter" || v.state === "exit") {
      const dir = v.targetX >= v.x ? 1 : -1;
      v.facing = dir;
      v.phase += dt * 5.2;
      v.x += dir * v.speed * dt;
      if ((dir > 0 && v.x >= v.targetX) || (dir < 0 && v.x <= v.targetX)) {
        v.x = v.targetX;
        if (v.state === "exit") {
          visitors.splice(i, 1);
          nextVisitorAt = Math.min(nextVisitorAt, now + 3500 + Math.random() * 4500);
        } else {
          v.state = "dwell";
          v.dwellUntil = now + 6000 + Math.random() * 7000;
          v.strollAt = now + 2200 + Math.random() * 2500;
        }
      }
    } else if (v.state === "greet") {
      if (Math.abs(v.targetX - v.x) > 1.5) {
        const dir = v.targetX > v.x ? 1 : -1;
        v.facing = dir;
        v.phase += dt * 5;
        v.x += dir * (v.speed * 0.95) * dt;
        if (Math.abs(v.targetX - v.x) <= 1.5) v.x = v.targetX;
      } else if (!v.greetUntil) {
        v.facing = petActor.x >= v.x ? 1 : -1;
        v.greetUntil = now + 2600;
        v.emote = Math.random() < 0.5 ? "heart" : "note";
        v.bubbleText = Math.random() < 0.5 ? "来看你啦 ♪" : "一起加油！";
        v.bubbleUntil = now + 2200;
        v.hopUntil = now + 420;
        inter.hopUntil = Math.max(inter.hopUntil, now + 380);
        showPetBubble(Math.random() < 0.5 ? `呀，是 ${v.name}！♥` : "贴贴～ ♪", 2400);
      } else if (now >= v.greetUntil) {
        v.state = "dwell";
        v.greetUntil = 0;
        v.dwellUntil = now + 3500;
        v.strollAt = now + 900;
      }
    } else if (v.state === "dwell") {
      if (Math.abs(v.targetX - v.x) > 1.5) {
        const dir = v.targetX > v.x ? 1 : -1;
        v.facing = dir;
        v.phase += dt * 4.5;
        v.x += dir * (v.speed * 0.72) * dt;
        if (Math.abs(v.targetX - v.x) <= 1.5) v.x = v.targetX;
      } else if (now >= (v.strollAt || Infinity)) {
        if (!someoneGreeting && mainStage > 0 && !expBusy && !mainSleeping && Math.random() < 0.35) {
          v.state = "greet";
          v.greetUntil = 0;
          v.targetX = Math.max(44, Math.min(CW - 44, petActor.x + (v.x < petActor.x ? -46 : 46)));
          continue;
        }
        const shift = (Math.random() > 0.5 ? 1 : -1) * (35 + Math.random() * 55);
        v.targetX = Math.max(54, Math.min(CW - 54, v.x + shift));
        v.strollAt = now + 2600 + Math.random() * 2800;
      }
      if (now >= v.dwellUntil) {
        v.state = "exit";
        v.targetX = v.exitX;
        v.facing = v.targetX > v.x ? 1 : -1;
      }
    }
  }
}

function drawSingleVisitor(v, now) {
  const f0 = `/sprites/${encodeURIComponent(v.dir)}/0.png`;
  const f1 = `/sprites/${encodeURIComponent(v.dir)}/1.png`;
  const img0 = pngImage(f0);
  const img1 = pngImage(f1);
  const moving = v.state !== "dwell" || Math.abs(v.targetX - v.x) > 1.5;
  const img = moving && Math.floor(v.phase) % 2 === 1 && img1 ? img1 : img0;
  if (!img) return;
  const lane = DEPTH_LANES[v.laneIndex ?? 1] || DEPTH_LANES[1];
  const fy = visitorFootY(v);
  const norm = spriteNormFactor(img);
  const effH = img.naturalHeight * norm;
  const baseScale = effH <= 24 ? 3 : 2.3;
  const depthBoost = isHabitatFullscreen() ? 1.25 : 1;
  const stageAdj = Math.max(0.75, Math.min(1.28, spriteScaleFor(v.dir)));
  const vScale = Math.max(1.4, baseScale * stageAdj * lane.scale * depthBoost);
  const w = img.naturalWidth * norm * vScale;
  const h = img.naturalHeight * norm * vScale;
  let hopY = 0;
  if (now < v.hopUntil) {
    const k = 1 - (v.hopUntil - now) / 450;
    hopY = -Math.round(Math.sin(k * Math.PI) * 10);
  }
  const bounce = moving ? -Math.abs(Math.sin(v.phase * 1.4)) * 2 : 0;
  ctx.save();
  ctx.fillStyle = "rgba(18, 12, 6, 0.24)";
  ctx.beginPath();
  ctx.ellipse(v.x, fy + 1, Math.max(10, w * 0.34), 3 * lane.scale, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = lane.alpha;
  ctx.imageSmoothingEnabled = false;
  ctx.translate(v.x, fy - h / 2 + bounce + hopY);
  if (v.facing > 0) ctx.scale(-1, 1);
  ctx.drawImage(img, -w / 2, -h / 2, w, h);
  ctx.restore();
  if (v.hasGift && !v.giftClaimed && Math.sin(now / 220) > -0.25) {
    drawPixelMatrix(
      PIXEL_GIFT,
      { g: "#fde047", h: "#ffffff", w: "#f59e0b" },
      v.x + w * 0.34,
      fy - h - 4 + Math.sin(now / 180) * 2,
      2,
      0.95,
    );
  }
  if (v.state === "greet" && v.greetUntil > now) {
    const emoteY = fy - h - 14 - Math.abs(Math.sin(now / 200)) * 4;
    if (v.emote === "note") {
      drawPixelMatrix(PIXEL_NOTE, { n: "#38bdf8" }, v.x, emoteY, 2, 0.95);
    } else {
      drawPixelMatrix(PIXEL_HEART, { r: "#fb7185", h: "#fda4af", w: "#ffffff" }, v.x, emoteY, 1.8, 0.95);
    }
  }
  if (now < (v.bubbleUntil || 0) && v.bubbleText) {
    ctx.save();
    ctx.font = "600 10px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    const bx = Math.max(36, Math.min(CW - 36, v.x));
    const by = Math.max(16, fy - h - 22);
    ctx.lineJoin = "round";
    ctx.lineWidth = 2.8;
    ctx.strokeStyle = "rgba(22, 16, 10, 0.8)";
    ctx.strokeText(v.bubbleText, bx, by);
    ctx.fillStyle = "#fff8e8";
    ctx.fillText(v.bubbleText, bx, by);
    ctx.restore();
  }
  if (now < v.labelUntil) {
    ctx.save();
    ctx.font = "600 10px system-ui, sans-serif";
    const tw = ctx.measureText(v.name).width;
    const bw = tw + 10;
    const bx = Math.max(6, Math.min(CW - bw - 6, v.x - bw / 2));
    const by = Math.max(6, fy - h - 22);
    ctx.fillStyle = "rgba(24, 18, 12, 0.78)";
    ctx.fillRect(bx, by, bw, 16);
    ctx.strokeStyle = "rgba(242, 195, 107, 0.65)";
    ctx.lineWidth = 1;
    ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, 15);
    ctx.fillStyle = "#fff7e6";
    ctx.textBaseline = "middle";
    ctx.fillText(v.name, bx + 5, by + 8.5);
    ctx.restore();
  }
}

function drawVisitors(now) {
  const ordered = [...visitors].sort((a, b) => visitorFootY(a) - visitorFootY(b));
  for (const v of ordered) drawSingleVisitor(v, now);
}

function findVisitorAt(p) {
  const ordered = [...visitors].sort((a, b) => visitorFootY(b) - visitorFootY(a));
  for (const v of ordered) {
    const fy = visitorFootY(v);
    if (Math.abs(p.x - v.x) <= 30 && p.y >= fy - 68 && p.y <= fy + 10) return v;
  }
  return null;
}

function updatePetActor(s, dt, now) {
  if (!s?.ok || !s.partner) return;
  const id = s.partner.node?.id || "";
  const stage = s.partner.node?.stage ?? 0;
  const feedCount = s.fedRequests ?? 0;
  const fedTokens = s.fedTokens ?? 0;
  const engineGauge = s.partner?.engineGauge ?? 0;
  const { min, max } = walkBounds(s);
  if (id !== petActor.speciesId) {
    petActor.speciesId = id;
    petActor.x = Math.max(min, Math.min(max, petActor.x || CW / 2));
    petActor.targetX = petActor.x;
    petActor.yFrac = 0.14;
    petActor.targetYFrac = 0.14;
    petActor.mode = "idle";
    petActor.modeUntil = now + 1800;
    petActor.targetGearId = null;
    petActor.gearAction = null;
    petActor.lastFeedCount = feedCount;
    petActor.lastFedTokens = fedTokens;
    petActor.lastEngineGauge = engineGauge;
    petBubble.text = "";
  } else if (
    petActor.lastFeedCount !== null &&
    (feedCount > petActor.lastFeedCount || fedTokens > (petActor.lastFedTokens ?? fedTokens))
  ) {
    const deltaTok = Math.max(0, fedTokens - (petActor.lastFedTokens ?? fedTokens));
    const deltaExp = Math.max(0, engineGauge - (petActor.lastEngineGauge ?? engineGauge));
    petActor.lastFeedCount = feedCount;
    petActor.lastFedTokens = fedTokens;
    petActor.lastEngineGauge = engineGauge;
    if (!s.engineFrozen && s.partner?.growing) {
      spawnFeedOrbs(deltaTok, deltaExp, now);
      pulseEvoBar();
      showPetBubble(deltaTok > 0 ? `吸收 +${fmt(deltaTok)} Token！✨` : "收到能量啦！✨", 3400);
    }
  } else {
    petActor.lastFeedCount = feedCount;
    petActor.lastFedTokens = fedTokens;
    petActor.lastEngineGauge = engineGauge;
  }

  const care = s.care?.state;
  const isSleeping = Boolean((care && care.energy < 20) || hasPetStatus(s, "sleepy"));
  const isSlow = Boolean(
    hasPetStatus(s, "weak") || hasPetStatus(s, "sick") || hasPetStatus(s, "hungry") || (care && care.satiety < 25),
  );
  const expRunning = s.expedition?.status === "running";
  const canRoam =
    motionOK() &&
    stage > 0 &&
    !isSleeping &&
    !expRunning &&
    !inter.dragging &&
    !inter.hover &&
    !(override && now < override.until) &&
    now >= inter.hopUntil &&
    now >= inter.spinUntil &&
    now >= inter.dizzyUntil;

  if (petActor.gearAction) {
    if (now >= petActor.gearAction.until || !canRoam) {
      petActor.gearAction = null;
    } else if (now - (petActor.gearAction.lastFxAt ?? 0) >= 580) {
      petActor.gearAction.lastFxAt = now;
      const g = placedHabitatGears(s).find((item) => item.id === petActor.gearAction.id);
      if (g) {
        const { drawH } = gearRenderBox(g);
        if (g.id === "charge-dock") {
          spawnFx(g.x, g.y - Math.round(drawH * 0.50), "#38bdf8", "star", 4);
        } else if (g.id === "digi-monument") {
          spawnFx(g.x, g.y - Math.round(drawH * 0.64), "#facc15", "star", 4);
        } else {
          spawnFx(g.x, g.y - Math.round(drawH * 0.56), "#f97316", "star", 5);
        }
      }
    }
  }

  if (stage === 0) {
    petActor.mode = "idle";
    petActor.targetGearId = null;
    petActor.x += (CW / 2 - petActor.x) * Math.min(1, dt * 4);
    petActor.yFrac += (0.08 - petActor.yFrac) * Math.min(1, dt * 4);
  } else if (!canRoam) {
    petActor.mode = "idle";
    petActor.targetGearId = null;
  } else if (petActor.gearAction && now < petActor.gearAction.until) {
    petActor.mode = "idle";
  } else if (petActor.mode === "idle") {
    if (now >= petActor.modeUntil) {
      const gears = placedHabitatGears(s);
      const lowEnergy = care && care.energy < 50;
      const dock = gears.find((g) => g.id === "charge-dock");
      const wantGear = gears.length > 0 && Math.random() < (lowEnergy && dock ? 0.55 : 0.32);
      if (wantGear) {
        const picked = lowEnergy && dock && Math.random() < 0.7
          ? dock
          : gears[Math.floor(Math.random() * gears.length)];
        const { drawW } = gearRenderBox(picked);
        const offsetMag = Math.min(92, Math.round(drawW * 0.42 + 24));
        const sideOffset = picked.x < CW / 2 ? offsetMag : -offsetMag;
        petActor.targetX = Math.max(min, Math.min(max, picked.x + sideOffset));
        petActor.targetYFrac = picked.yFrac;
        petActor.targetGearId = picked.id;
        petActor.speed = (34 + Math.random() * 12) * (isSlow ? 0.55 : 1);
        petActor.facing = petActor.targetX > petActor.x ? 1 : -1;
        petActor.mode = "walk";
      } else {
        petActor.targetGearId = null;
        const minDist = Math.min(70, (max - min) * 0.35);
        let nextX = min + Math.random() * (max - min);
        if (Math.abs(nextX - petActor.x) < minDist) {
          nextX = petActor.x > CW / 2 ? min + Math.random() * 40 : max - Math.random() * 40;
        }
        petActor.targetX = Math.max(min, Math.min(max, nextX));
        petActor.targetYFrac = Math.random() * 0.52;
        petActor.speed = (32 + Math.random() * 14) * (isSlow ? 0.55 : 1);
        petActor.facing = petActor.targetX > petActor.x ? 1 : -1;
        petActor.mode = "walk";
      }
    }
  } else if (petActor.mode === "walk") {
    const diff = petActor.targetX - petActor.x;
    const step = petActor.speed * dt;
    petActor.yFrac += (petActor.targetYFrac - petActor.yFrac) * Math.min(1, dt * 2.4);
    if (Math.abs(diff) <= step) {
      petActor.x = petActor.targetX;
      petActor.yFrac = petActor.targetYFrac;
      petActor.mode = "idle";
      if (petActor.targetGearId) {
        const gId = petActor.targetGearId;
        petActor.targetGearId = null;
        const gObj = placedHabitatGears(s).find((g) => g.id === gId);
        if (gObj) {
          petActor.facing = gObj.x > petActor.x ? 1 : -1;
          petActor.gearAction = { id: gId, until: now + 2400, lastFxAt: 0 };
          petActor.modeUntil = now + 2600;
          const gearMsgMap = {
            "training-bag": "看招！重型沙袋连续特训！",
            "brick-stand": "喝！一记手刀极限劈砖！",
            "charge-dock": "接入数码充能塔补充能量…",
            "gravity-chamber": "顶着高倍重力咬牙加练！",
            "digi-monument": "与古代进化石碑共鸣中…✨",
          };
          showPetBubble(gearMsgMap[gId] || "特训中！", 2200);
        } else {
          petActor.modeUntil = now + 2200 + Math.random() * 3400;
        }
      } else {
        petActor.modeUntil = now + 2200 + Math.random() * 3400;
        if (Math.random() < 0.35) petActor.facing = -petActor.facing;
      }
    } else {
      petActor.facing = diff > 0 ? 1 : -1;
      petActor.x += Math.sign(diff) * step;
      petActor.walkPhase += dt * 7.5;
    }
  }

  if (motionOK() && now >= petBubble.nextAutoAt && now > petBubble.born + petBubble.life + 1500) {
    showPetBubble(pickAutoBubble(s), 3600);
  }
}

function charShade(ch, hue) {
  const dark = isDark();
  if (ch === "█") return `hsl(${hue} ${dark ? 55 : 60}% ${dark ? 62 : 45}%)`;
  if (ch === "▀") return `hsl(${hue} ${dark ? 45 : 50}% ${dark ? 76 : 62}%)`;
  if (ch === "▄") return `hsl(${hue} ${dark ? 60 : 55}% ${dark ? 46 : 33}%)`;
  return null;
}

function drawClickRing(now) {
  const ring = petActor.clickRing;
  if (!ring) return;
  const prog = (now - ring.born) / 600;
  if (prog >= 1) {
    petActor.clickRing = null;
    return;
  }
  ctx.save();
  ctx.globalAlpha = Math.max(0, (1 - prog) * 0.72);
  ctx.strokeStyle = "#f2c36b";
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.ellipse(ring.x, (ring.y ?? GROUND_Y) + 2, 6 + prog * 18, 2.2 + prog * 4.5, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function drawGroundStrip() {
  if (habitatVariant()) return;
  const dark = isDark();
  ctx.fillStyle = dark ? "rgba(0, 0, 0, 0.35)" : "rgba(90, 70, 35, 0.18)";
  ctx.fillRect(0, GROUND_Y, CW, CH - GROUND_Y);
}

function drawGround(petX = CW / 2, petW = SPRITE_COLS * PX, footY = GROUND_Y) {
  const variant = habitatVariant();
  const dark = isDark();
  let shadow;
  if (variant === "terminal") shadow = "hsla(135 80% 50% / 0.25)";
  else if (variant === "night" || dark) shadow = "rgba(0, 0, 0, 0.45)";
  else shadow = "rgba(90, 70, 35, 0.22)";
  // 宠物脚下的柔和阴影
  ctx.fillStyle = shadow;
  ctx.beginPath();
  ctx.ellipse(petX, footY + 2, Math.max(20, petW * 0.42), 5, 0, 0, Math.PI * 2);
  ctx.fill();
}

function drawGlow(hue, petX = CW / 2, petH = SPRITE_ROWS * PX, footY = GROUND_Y) {
  // 蛋的呼吸光晕：跟着 tick 轻轻起伏
  const alpha = motionOK() ? 0.14 + 0.09 * Math.sin(tick * 0.9) : 0.18;
  const cx = petX;
  const cy = footY - petH / 2;
  const r = Math.max(44, petH * 0.72);
  const grad = ctx.createRadialGradient(cx, cy, r * 0.2, cx, cy, r);
  grad.addColorStop(0, `hsla(${hue} 80% 65% / ${alpha})`);
  grad.addColorStop(1, `hsla(${hue} 80% 65% / 0)`);
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
}

function drawContent(content, hue, bob, centerX = CW / 2, footY = GROUND_Y) {
  const lines = content.split("\n");
  const rows = lines.length;
  const cols = Math.max(...lines.map((l) => [...l].length));
  const ox = Math.round(centerX - (cols * PX) / 2);
  const oy = footY - rows * PX + bob;
  lines.forEach((line, row) => {
    [...line].forEach((ch, col) => {
      const color = charShade(ch, hue);
      if (!color) return;
      ctx.fillStyle = color;
      ctx.fillRect(ox + col * PX, oy + row * PX, PX, PX);
    });
  });
}

// ---------- 16-bit HD-2D pixel props & bespoke action VFX ----------

const PIXEL_HEART = [
  ".rr.rr.",
  "rwhrrwr",
  "rrrrrrr",
  ".rrrrr.",
  "..rrr..",
  "...r...",
];

const PIXEL_MEAT = [
  "....bbb..",
  "..bbmmmb.",
  ".bmmhmmlb",
  ".bmmmmmlb",
  "..bbmmmb.",
  ".ww.bbb..",
  "w..w.....",
];

const PIXEL_BALL = [
  "..bbbb..",
  ".bwwssb.",
  "bwwssssb",
  "bwsssssb",
  "bssssswb",
  "bsssswwb",
  ".bsswwb.",
  "..bbbb..",
];

const PIXEL_POOP = [
  "...oo...",
  "..ocho..",
  ".ooccoo.",
  "ooccccoo",
  ".oooooo.",
  "ooccccoo",
  ".oooooo.",
];

const PIXEL_CLOUD = [
  "..ccccc..",
  ".clllllc.",
  "clllllllc",
  "cdddddddc",
  ".ccccccc.",
];

const PIXEL_NOTE = [
  "...nn",
  "...n.",
  "...n.",
  ".nnn.",
  "nnnn.",
  ".nn..",
];

const PIXEL_CHEST = [
  ".ooooooo.",
  "oWWWWWWWo",
  "oWWgYgWWo",
  "ooooooooo",
  "oBBBgBBBo",
  "oBBBBBBBo",
  ".ooooooo.",
];

const PIXEL_GIFT = [
  "..h..",
  ".hgh.",
  "hgwgh",
  ".hgh.",
  "..h..",
];

function drawPixelMatrix(matrix, palette, cx, cy, px = 2, alpha = 1) {
  if (!matrix?.length) return;
  const rows = matrix.length;
  const cols = matrix[0].length;
  const ox = Math.round(cx - (cols * px) / 2);
  const oy = Math.round(cy - (rows * px) / 2);
  ctx.save();
  if (alpha < 1) ctx.globalAlpha *= Math.max(0, alpha);
  for (let r = 0; r < rows; r += 1) {
    const row = matrix[r];
    for (let c = 0; c < cols; c += 1) {
      const col = palette[row[c]];
      if (!col) continue;
      ctx.fillStyle = col;
      ctx.fillRect(ox + c * px, oy + r * px, px, px);
    }
  }
  ctx.restore();
}

function drawDiamondGlint(x, y, r, color, core = "#ffffff") {
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.quadraticCurveTo(x + r * 0.14, y - r * 0.14, x + r, y);
  ctx.quadraticCurveTo(x + r * 0.14, y + r * 0.14, x, y + r);
  ctx.quadraticCurveTo(x - r * 0.14, y + r * 0.14, x - r, y);
  ctx.quadraticCurveTo(x - r * 0.14, y - r * 0.14, x, y - r);
  ctx.closePath();
  ctx.fill();
  if (core && r >= 3) {
    ctx.fillStyle = core;
    ctx.fillRect(Math.round(x - 1), Math.round(y - 1), 2, 2);
  }
  ctx.restore();
}

function drawPetStatusAura(s, petX, footY, petW, petH, nowMs) {
  if (!s?.ok || !s.partner || !motionOK()) return;
  const stage = s.partner.node?.stage ?? 0;
  if (stage === 0) return;
  const statuses = s.care?.summary?.statuses || [];
  const has = (id) => statuses.some((st) => st.id === id);
  const focusTier = s.focus?.streakTier ?? 0;
  if (statuses.length === 0 && focusTier < 2) return;
  const t = nowMs / 1000;

  ctx.save();
  // 0. 编码专注连击光环（tier >= 2 且未处于睡眠/探险）
  if (focusTier >= 2 && !has("sleepy") && expeditionStage(s, nowMs) !== "running") {
    const cnt = focusTier >= 3 ? 4 : 2;
    for (let i = 0; i < cnt; i += 1) {
      const fp = (t * (focusTier >= 3 ? 1.45 : 1.0) + i / cnt) % 1;
      const fx = petX + Math.sin(fp * Math.PI * 2 + i * 1.7) * (petW * 0.48 + 8);
      const fy = footY - 8 - fp * (petH + 10);
      const r = Math.sin(fp * Math.PI) * (focusTier >= 3 ? 5.4 : 4.0);
      if (r > 0.5) {
        ctx.globalAlpha = Math.sin(fp * Math.PI) * 0.9;
        const col = focusTier >= 3 ? (i % 2 === 0 ? "#fbbf24" : "#f97316") : (i % 2 === 0 ? "#38bdf8" : "#fde047");
        drawDiamondGlint(fx, fy, r, col, "#ffffff");
      }
    }
    ctx.globalAlpha = 1;
  }
  // 1. 脏兮兮：地面经典像素便便 + 细微飘动臭气波纹（点清洁后立刻冲走）
  if (has("dirty")) {
    const side = petX > CW * 0.55 ? -1 : 1;
    const px = Math.round(petX + side * (petW * 0.42 + 18));
    const py = Math.round(footY - 6);
    drawPixelMatrix(
      PIXEL_POOP,
      { o: "#4a2e16", c: "#8b5a2b", h: "#b8824c" },
      px,
      py,
      2,
      0.95,
    );
    ctx.strokeStyle = "rgba(156, 163, 108, 0.65)";
    ctx.lineWidth = 1.2;
    for (let i = 0; i < 2; i += 1) {
      const bx = px - 4 + i * 8;
      const phase = (t * 1.4 + i * 0.5) % 1;
      ctx.globalAlpha = Math.sin(phase * Math.PI) * 0.72;
      ctx.beginPath();
      const baseY = py - 9 - phase * 14;
      ctx.moveTo(bx, baseY + 6);
      ctx.quadraticCurveTo(bx + (i ? 3 : -3), baseY + 3, bx, baseY);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  // 2. 闹别扭：头顶像素小乌云 + 2 根细雨丝
  if (has("grumpy")) {
    const cx = Math.round(petX + Math.sin(t * 1.4) * 3);
    const cy = Math.round(footY - petH - 16 + Math.sin(t * 2.2) * 1.5);
    drawPixelMatrix(
      PIXEL_CLOUD,
      { c: "#475569", l: "#94a3b8", d: "#64748b" },
      cx,
      cy,
      2,
      0.9,
    );
    ctx.strokeStyle = "rgba(148, 197, 240, 0.75)";
    ctx.lineWidth = 1.2;
    for (let i = 0; i < 2; i += 1) {
      const rp = (t * 2.1 + i * 0.5) % 1;
      const rx = cx - 4 + i * 8;
      const ry = cy + 6 + rp * 10;
      ctx.globalAlpha = (1 - rp) * 0.8;
      ctx.beginPath();
      ctx.moveTo(rx, ry);
      ctx.lineTo(rx - 1.5, ry + 4);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  // 3. 羸弱 / 发蔫：周期性冷汗滴
  if (has("weak") || has("sick")) {
    const sp = (t * 0.9) % 1;
    const sx = petX + petW * 0.34;
    const sy = footY - petH * 0.78 + sp * 12;
    ctx.globalAlpha = Math.sin(sp * Math.PI) * 0.88;
    ctx.fillStyle = "#7dd3fc";
    ctx.beginPath();
    ctx.moveTo(sx, sy - 4);
    ctx.quadraticCurveTo(sx + 3.5, sy + 1, sx, sy + 4);
    ctx.quadraticCurveTo(sx - 3.5, sy + 1, sx, sy - 4);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(Math.round(sx - 1), Math.round(sy), 1, 1);
    ctx.globalAlpha = 1;
  }

  // 4. 犯困：轻柔慢速单字 z
  if (has("sleepy")) {
    const zp = (t * 0.55) % 1;
    const zx = petX + petW * 0.28 + Math.sin(zp * Math.PI * 2) * 3;
    const zy = footY - petH - 6 - zp * 22;
    ctx.globalAlpha = Math.sin(zp * Math.PI) * 0.85;
    ctx.font = "700 11px ui-monospace, Consolas, monospace";
    ctx.strokeStyle = "rgba(30, 27, 75, 0.7)";
    ctx.lineWidth = 2.4;
    ctx.strokeText("z", zx, zy);
    ctx.fillStyle = "#c4b5fd";
    ctx.fillText("z", zx, zy);
    ctx.globalAlpha = 1;
  }

  // 5. 元气满满：柔和金色菱形微光
  if (has("radiant")) {
    for (let i = 0; i < 2; i += 1) {
      const gp = (t * 0.8 + i * 0.5) % 1;
      const gx = petX + (i === 0 ? -petW * 0.42 : petW * 0.42);
      const gy = footY - petH * (0.35 + i * 0.38) - gp * 8;
      const r = Math.sin(gp * Math.PI) * 5.2;
      if (r > 0.6) {
        ctx.globalAlpha = Math.sin(gp * Math.PI) * 0.9;
        drawDiamondGlint(gx, gy, r, "#fde047", "#ffffff");
      }
    }
  }
  ctx.restore();
}

function drawActionEffect(nowMs = Date.now()) {
  if (!actionEffect) return;
  const elapsed = nowMs - actionEffect.startedAt;
  const total = 1650;
  if (elapsed >= total) {
    actionEffect = null;
    return;
  }
  const p = elapsed / total;
  const kind = actionEffect.kind;
  const rnd = mulberry32(hashString(`${kind}:${actionEffect.startedAt}`));
  const metrics = activePetMetrics(lastState);
  const footY = activePetFootY();
  const anchorX = petActor.x + inter.dragX;
  const anchorY = footY - metrics.h * 0.52;
  const dir = petActor.facing >= 0 ? 1 : -1;

  ctx.save();

  // 1. 喂食点心：像素带骨肉抛物线飞入 → 两下咀嚼光刺 + 重力落屑 + 暖雾音符
  if (kind === "pet-feed-snack") {
    const meatPal = { b: "#5c2b12", m: "#d96b27", h: "#f59e0b", l: "#b44a14", w: "#fef3c7" };
    if (p < 0.4) {
      const t = p / 0.4;
      const sx = anchorX + dir * 68;
      const sy = anchorY - 46;
      const ex = anchorX + dir * 10;
      const ey = anchorY - 2;
      const mx = sx + (ex - sx) * t;
      const my = sy + (ey - sy) * t - Math.sin(t * Math.PI) * 34;
      ctx.globalAlpha = 0.25 * (1 - t);
      drawPixelMatrix(PIXEL_MEAT, meatPal, mx - (ex - sx) * 0.08, my + 4, 2, 0.5);
      ctx.globalAlpha = 1;
      drawPixelMatrix(PIXEL_MEAT, meatPal, mx, my, 2, 1);
    }
    // 咀嚼瞬间（0.36 与 0.56）
    for (const biteAt of [0.36, 0.56]) {
      if (p >= biteAt && p < biteAt + 0.18) {
        const bt = (p - biteAt) / 0.18;
        ctx.strokeStyle = "#fde68a";
        ctx.lineWidth = 1.6;
        ctx.globalAlpha = (1 - bt) * 0.9;
        for (let i = 0; i < 6; i += 1) {
          const a = (i * Math.PI) / 3 + biteAt * 4;
          const r1 = 8 + bt * 12;
          const r2 = r1 + 6;
          ctx.beginPath();
          ctx.moveTo(anchorX + Math.cos(a) * r1, anchorY + Math.sin(a) * r1);
          ctx.lineTo(anchorX + Math.cos(a) * r2, anchorY + Math.sin(a) * r2);
          ctx.stroke();
        }
      }
    }
    // 重力像素碎屑
    if (p >= 0.35) {
      const ct = (p - 0.35) / 0.65;
      const crumbCols = ["#f59e0b", "#fbbf24", "#d97706", "#fef3c7"];
      for (let i = 0; i < 8; i += 1) {
        const vx = (rnd() - 0.5) * 68;
        const vy0 = -(28 + rnd() * 34);
        const cx = anchorX + vx * ct;
        const cy = anchorY + vy0 * ct + 95 * ct * ct;
        if (cy > footY + 4) continue;
        ctx.globalAlpha = Math.max(0, 1 - ct * 1.15);
        ctx.fillStyle = crumbCols[i % crumbCols.length];
        ctx.fillRect(Math.round(cx), Math.round(cy), 3, 3);
      }
    }
    // 满足暖光 + 像素音符 ♪
    if (p >= 0.52) {
      const nt = (p - 0.52) / 0.48;
      const grad = ctx.createRadialGradient(anchorX, anchorY, 6, anchorX, anchorY, 44);
      grad.addColorStop(0, `rgba(251, 191, 36, ${Math.sin(nt * Math.PI) * 0.24})`);
      grad.addColorStop(1, "rgba(251, 191, 36, 0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(anchorX, anchorY, 44, 0, Math.PI * 2);
      ctx.fill();
      for (let i = 0; i < 2; i += 1) {
        const lp = Math.max(0, Math.min(1, (nt - i * 0.2) / 0.8));
        if (lp <= 0) continue;
        const nx = anchorX + (i === 0 ? -24 : 26) + Math.sin(lp * 5) * 4;
        const ny = anchorY - 16 - lp * 34;
        drawPixelMatrix(PIXEL_NOTE, { n: i === 0 ? "#fbbf24" : "#fb923c" }, nx, ny, 2, Math.sin(lp * Math.PI));
      }
    }
    ctx.restore();
    return;
  }

  // 2. 玩耍：像素条纹球地面二次弹跳（挤压拉伸 + 地面阴影）+ 旋转彩带纸屑 + 音符
  if (kind === "pet-play") {
    const ballPal = { b: "#1e293b", w: "#fff7ed", s: "#38bdf8" };
    const bx = anchorX - dir * 56 + dir * p * 124;
    const bounce = Math.abs(Math.sin(p * Math.PI * 2.4));
    const decay = Math.max(0.25, 1 - p * 0.55);
    const by = footY - 10 - bounce * 56 * decay;
    const ballAlpha = p > 0.85 ? (1 - p) / 0.15 : 1;
    // 球底阴影
    ctx.globalAlpha = ballAlpha * (0.28 - bounce * 0.14);
    ctx.fillStyle = "#0f172a";
    ctx.beginPath();
    ctx.ellipse(bx, footY + 1, 9 - bounce * 3, 2.6, 0, 0, Math.PI * 2);
    ctx.fill();
    // 球体（触地瞬间轻微压扁）
    ctx.save();
    ctx.globalAlpha = ballAlpha;
    ctx.translate(bx, by);
    const sq = bounce < 0.12 ? 0.18 : 0;
    ctx.scale(1 + sq, 1 - sq);
    ctx.rotate(p * Math.PI * 3.5 * dir);
    drawPixelMatrix(PIXEL_BALL, ballPal, 0, 0, 2, 1);
    ctx.restore();
    // 彩带纸屑
    const confettiCols = ["#facc15", "#38bdf8", "#fb7185", "#4ade80", "#c084fc"];
    for (let i = 0; i < 12; i += 1) {
      const ang = -Math.PI * 0.85 + rnd() * Math.PI * 0.7;
      const spd = 38 + rnd() * 54;
      const cx = anchorX + Math.cos(ang) * spd * p;
      const cy = anchorY - 10 + Math.sin(ang) * spd * p + 68 * p * p;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - p * 1.05);
      ctx.translate(cx, cy);
      ctx.rotate(p * (5 + i) + rnd() * 6);
      ctx.fillStyle = confettiCols[i % confettiCols.length];
      ctx.fillRect(-3, -1.5, 6, 3);
      ctx.restore();
    }
    // 顶部音符
    const np = Math.sin(p * Math.PI);
    drawPixelMatrix(PIXEL_NOTE, { n: "#facc15" }, anchorX - 24, anchorY - 26 - p * 22, 2, np);
    drawPixelMatrix(PIXEL_NOTE, { n: "#38bdf8" }, anchorX + 26, anchorY - 18 - p * 26, 2, np);
    ctx.restore();
    return;
  }

  // 3. 清洁：虹彩高光肥皂泡上浮破裂 + 斜向洁净光带扫过 + 4 点星芒闪烁
  if (kind === "pet-clean") {
    for (let i = 0; i < 9; i += 1) {
      const delay = rnd() * 0.25;
      const bp = (p - delay) / (0.75 - delay * 0.3);
      if (bp <= 0 || bp >= 1) continue;
      const bx0 = anchorX + (rnd() - 0.5) * 86;
      const by0 = footY - 8 - rnd() * 34;
      const r = 4.5 + rnd() * 5.5;
      const bx = bx0 + Math.sin(bp * 6 + i) * 7;
      const by = by0 - bp * (58 + rnd() * 28);
      if (bp < 0.84) {
        const a = Math.sin((bp / 0.84) * Math.PI) * 0.92;
        ctx.save();
        ctx.globalAlpha = a;
        ctx.fillStyle = "rgba(186, 230, 253, 0.22)";
        ctx.beginPath();
        ctx.arc(bx, by, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = i % 2 === 0 ? "#7dd3fc" : "#e0f2fe";
        ctx.lineWidth = 1.25;
        ctx.stroke();
        // 高光月牙
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.arc(bx, by, r * 0.62, -Math.PI * 0.85, -Math.PI * 0.35);
        ctx.stroke();
        ctx.restore();
      } else {
        // 破裂瞬间小水环
        const pop = (bp - 0.84) / 0.16;
        ctx.save();
        ctx.globalAlpha = (1 - pop) * 0.85;
        ctx.strokeStyle = "#bae6fd";
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(bx, by, r + pop * 6, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }
    // 斜向洁净高光扫过
    if (p >= 0.42 && p <= 0.82) {
      const st = (p - 0.42) / 0.4;
      const sx = anchorX - 48 + st * 96;
      const grad = ctx.createLinearGradient(sx - 14, anchorY - 38, sx + 14, anchorY + 38);
      grad.addColorStop(0, "rgba(255, 255, 255, 0)");
      grad.addColorStop(0.5, `rgba(224, 242, 254, ${Math.sin(st * Math.PI) * 0.48})`);
      grad.addColorStop(1, "rgba(255, 255, 255, 0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.ellipse(anchorX, anchorY, metrics.w * 0.56, metrics.h * 0.56, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    // 4 点菱形洁净星芒
    const glints = [
      [-32, -26, 0.45],
      [34, -18, 0.52],
      [-18, 12, 0.58],
      [24, 16, 0.64],
    ];
    for (const [gx, gy, at] of glints) {
      if (p < at || p > at + 0.34) continue;
      const gp = (p - at) / 0.34;
      drawDiamondGlint(anchorX + gx, anchorY + gy, Math.sin(gp * Math.PI) * 8.5, "#7dd3fc", "#ffffff");
    }
    ctx.restore();
    return;
  }

  // 4. 休息：柔和紫蓝暮光晕 + 摇曳弯月 + 仅 3 枚错落描边 z/Z/Z
  if (kind === "pet-rest") {
    const fade = Math.sin(p * Math.PI);
    const grad = ctx.createRadialGradient(anchorX, anchorY, 8, anchorX, anchorY, 58);
    grad.addColorStop(0, `rgba(167, 139, 250, ${fade * 0.24})`);
    grad.addColorStop(1, "rgba(99, 102, 241, 0)");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(anchorX, anchorY, 58, 0, Math.PI * 2);
    ctx.fill();
    // 弯月
    ctx.save();
    ctx.globalAlpha = fade * 0.92;
    ctx.translate(anchorX - 30, anchorY - 34);
    ctx.rotate(-0.2 + Math.sin(p * Math.PI * 2) * 0.12);
    ctx.fillStyle = "#fde68a";
    ctx.beginPath();
    ctx.arc(0, 0, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalCompositeOperation = "destination-out";
    ctx.beginPath();
    ctx.arc(4, -2, 7.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    // 3 枚微星
    for (let i = 0; i < 3; i += 1) {
      const sp = Math.sin((p * 1.4 + i * 0.3) * Math.PI);
      if (sp > 0.1) {
        drawDiamondGlint(anchorX + (i - 1) * 32, anchorY - 30 - i * 6, sp * 4.5, "#ddd6fe", "#ffffff");
      }
    }
    // 3 枚错落 S 曲线描边 Z
    const zs = [
      { ch: "z", delay: 0.02, sz: 12 },
      { ch: "Z", delay: 0.22, sz: 15 },
      { ch: "Z", delay: 0.42, sz: 18 },
    ];
    for (const z of zs) {
      const zp = (p - z.delay) / 0.58;
      if (zp <= 0 || zp >= 1) continue;
      const zx = anchorX + 14 + Math.sin(zp * Math.PI * 2) * 7 + zp * 14;
      const zy = anchorY - 12 - zp * 44;
      ctx.globalAlpha = Math.sin(zp * Math.PI) * 0.95;
      ctx.font = `700 ${z.sz}px ui-monospace, Consolas, monospace`;
      ctx.strokeStyle = "rgba(30, 27, 75, 0.72)";
      ctx.lineWidth = 3;
      ctx.strokeText(z.ch, zx, zy);
      ctx.fillStyle = "#ddd6fe";
      ctx.fillText(z.ch, zx, zy);
    }
    ctx.restore();
    return;
  }

  // 5. 摸蛋：两道同心琥珀心跳波纹 + 螺旋上升萤火微粒
  if (kind === "pet-pet-egg") {
    for (let ring = 0; ring < 2; ring += 1) {
      const rp = (p - ring * 0.22) / 0.72;
      if (rp <= 0 || rp >= 1) continue;
      ctx.globalAlpha = (1 - rp) * 0.78;
      ctx.strokeStyle = ring === 0 ? "#fbbf24" : "#fda4af";
      ctx.lineWidth = 2.2 - rp * 1.2;
      ctx.beginPath();
      ctx.ellipse(anchorX, anchorY, 16 + rp * 48, 20 + rp * 42, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    for (let i = 0; i < 8; i += 1) {
      const ang = p * 5 + (i * Math.PI * 2) / 8;
      const rad = 18 + Math.sin(p * Math.PI) * 26;
      const fx = anchorX + Math.cos(ang) * rad;
      const fy = anchorY + 14 - p * 48 + Math.sin(ang) * 8;
      ctx.globalAlpha = Math.sin(p * Math.PI) * 0.9;
      drawDiamondGlint(fx, fy, 4 + (i % 2) * 1.5, i % 2 === 0 ? "#fde047" : "#fda4af", "#ffffff");
    }
    ctx.restore();
    return;
  }

  // 6. 抚摸：柔粉暖晕 + 像素高光红心弹性飘升
  if (kind === "pet-pet") {
    const grad = ctx.createRadialGradient(anchorX, anchorY, 6, anchorX, anchorY, 50);
    grad.addColorStop(0, `rgba(251, 113, 133, ${Math.sin(p * Math.PI) * 0.24})`);
    grad.addColorStop(1, "rgba(251, 113, 133, 0)");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(anchorX, anchorY, 50, 0, Math.PI * 2);
    ctx.fill();
    const heartPal = { r: "#fb7185", h: "#fda4af", w: "#ffffff" };
    for (let i = 0; i < 4; i += 1) {
      const hp = (p - i * 0.14) / 0.72;
      if (hp <= 0 || hp >= 1) continue;
      const hx = anchorX + (i - 1.5) * 18 + Math.sin(hp * 5 + i) * 5;
      const hy = anchorY - 8 - hp * 46;
      const pop = hp < 0.2 ? 0.5 + (hp / 0.2) * 0.65 : 1;
      ctx.save();
      ctx.translate(hx, hy);
      ctx.scale(pop, pop);
      drawPixelMatrix(PIXEL_HEART, heartPal, 0, 0, 2, Math.sin(hp * Math.PI));
      ctx.restore();
    }
    ctx.restore();
    return;
  }

  // 7. 进化试炼对决：交叉新月能量斩击 + 冲击波环 + 速度感拖尾火花
  if (kind === "pet-battle") {
    // 第一斩（0..0.48）与第二斩（0.18..0.68）
    const slashes = [
      { at: 0, dur: 0.48, rot: -0.62, color: "#f87171" },
      { at: 0.18, dur: 0.48, rot: 0.62, color: "#38bdf8" },
    ];
    for (const sl of slashes) {
      if (p < sl.at || p > sl.at + sl.dur) continue;
      const st = (p - sl.at) / sl.dur;
      ctx.save();
      ctx.translate(anchorX, anchorY);
      ctx.rotate(sl.rot);
      ctx.globalAlpha = Math.sin(st * Math.PI);
      const len = 36 + st * 44;
      ctx.strokeStyle = sl.color;
      ctx.lineWidth = 6 * (1 - st * 0.6);
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(-len, 0);
      ctx.quadraticCurveTo(0, -14, len, 0);
      ctx.stroke();
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 2.2 * (1 - st * 0.5);
      ctx.beginPath();
      ctx.moveTo(-len * 0.85, 0);
      ctx.quadraticCurveTo(0, -11, len * 0.85, 0);
      ctx.stroke();
      ctx.restore();
    }
    // 冲击波环
    if (p >= 0.15 && p <= 0.78) {
      const rp = (p - 0.15) / 0.63;
      ctx.globalAlpha = (1 - rp) * 0.8;
      ctx.strokeStyle = "#fde047";
      ctx.lineWidth = 2.4 * (1 - rp);
      ctx.beginPath();
      ctx.arc(anchorX, anchorY, 12 + rp * 56, 0, Math.PI * 2);
      ctx.stroke();
    }
    // 高速拖尾火花
    for (let i = 0; i < 10; i += 1) {
      const a = (i * Math.PI * 2) / 10 + 0.3;
      const dist = 16 + p * 68;
      const tail = Math.max(4, 18 * (1 - p));
      ctx.globalAlpha = Math.max(0, 1 - p * 1.1);
      ctx.strokeStyle = i % 2 === 0 ? "#fde047" : "#f87171";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(anchorX + Math.cos(a) * Math.max(0, dist - tail), anchorY + Math.sin(a) * Math.max(0, dist - tail));
      ctx.lineTo(anchorX + Math.cos(a) * dist, anchorY + Math.sin(a) * dist);
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  // 8. 开宝箱 / 领取勋章奖励：金色像素碎片喷涌 + 星芒扩散
  if (kind === "pet-expedition-claim" || kind === "pet-achievement-claim") {
    const grad = ctx.createRadialGradient(anchorX, anchorY, 6, anchorX, anchorY, 64);
    grad.addColorStop(0, `rgba(250, 204, 21, ${Math.sin(p * Math.PI) * 0.34})`);
    grad.addColorStop(1, "rgba(250, 204, 21, 0)");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(anchorX, anchorY, 64, 0, Math.PI * 2);
    ctx.fill();
    const shardCols = ["#fde047", "#38bdf8", "#f59e0b", "#a78bfa", "#ffffff"];
    for (let i = 0; i < 14; i += 1) {
      const ang = -Math.PI * 0.9 + rnd() * Math.PI * 0.8;
      const spd = 46 + rnd() * 68;
      const sx = anchorX + Math.cos(ang) * spd * p;
      const sy = anchorY - 6 + Math.sin(ang) * spd * p + 85 * p * p;
      ctx.globalAlpha = Math.max(0, 1 - p * 1.05);
      drawDiamondGlint(sx, sy, 3.8 + (i % 3), shardCols[i % shardCols.length], "#ffffff");
    }
    ctx.restore();
    return;
  }

  ctx.restore();
}

function drawFeedOrbs(nowMs) {
  if (!feedOrbs.length) return;
  ctx.save();
  for (let i = feedOrbs.length - 1; i >= 0; i -= 1) {
    const o = feedOrbs[i];
    if (nowMs < o.born) continue;
    const p = (nowMs - o.born) / o.dur;
    if (p >= 1) {
      spawnFx(o.tx, o.ty, o.color, "star", 2);
      if (o.label) {
        inter.hopUntil = Math.max(inter.hopUntil, nowMs + 420);
        floatingTexts.push({
          x: o.tx,
          y: o.ty - 24,
          text: o.label,
          born: nowMs,
          dur: 1200,
          color: "#fde047",
        });
      }
      feedOrbs.splice(i, 1);
      continue;
    }
    const mt = 1 - p;
    const x = mt * mt * o.x0 + 2 * mt * p * o.cx + p * p * o.tx;
    const y = mt * mt * o.y0 + 2 * mt * p * o.cy + p * p * o.ty;
    // 尾迹像素
    const tp = Math.max(0, p - 0.08);
    const tmt = 1 - tp;
    const tx = tmt * tmt * o.x0 + 2 * tmt * tp * o.cx + tp * tp * o.tx;
    const ty = tmt * tmt * o.y0 + 2 * tmt * tp * o.cy + tp * tp * o.ty;
    ctx.globalAlpha = 0.45;
    ctx.fillStyle = o.color;
    ctx.fillRect(Math.round(tx - 2), Math.round(ty - 2), 4, 4);
    ctx.globalAlpha = 0.96;
    drawDiamondGlint(x, y, 5.5, o.color, "#ffffff");
  }
  ctx.restore();
}

function drawFloatingTexts(nowMs) {
  if (!floatingTexts.length) return;
  ctx.save();
  ctx.font = "700 11px ui-monospace, Consolas, monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "bottom";
  ctx.lineJoin = "round";
  for (let i = floatingTexts.length - 1; i >= 0; i -= 1) {
    const ft = floatingTexts[i];
    const p = (nowMs - ft.born) / ft.dur;
    if (p >= 1) {
      floatingTexts.splice(i, 1);
      continue;
    }
    const alpha = p < 0.15 ? p / 0.15 : Math.max(0, 1 - (p - 0.15) / 0.85);
    const y = ft.y - p * 26;
    ctx.globalAlpha = alpha;
    ctx.lineWidth = 3.2;
    ctx.strokeStyle = "rgba(18, 12, 8, 0.88)";
    ctx.strokeText(ft.text, ft.x, y);
    ctx.fillStyle = ft.color || "#fde047";
    ctx.fillText(ft.text, ft.x, y);
  }
  ctx.restore();
}

function expeditionCampPos() {
  return { x: Math.round(CW * 0.44), y: GROUND_Y - 6 };
}

function expeditionChestPos() {
  const side = petActor.x > CW * 0.55 ? -1 : 1;
  const x = Math.max(44, Math.min(CW - 44, Math.round(petActor.x + side * 56)));
  return { x, y: activePetFootY() };
}

function inExpeditionCamp(p) {
  const c = expeditionCampPos();
  return p.x >= c.x - 56 && p.x <= c.x + 84 && p.y >= c.y - 104 && p.y <= c.y + 14;
}

function inExpeditionChest(p) {
  const c = expeditionChestPos();
  return Math.abs(p.x - c.x) <= 26 && p.y >= c.y - 40 && p.y <= c.y + 10;
}

function drawTriangularPennant(anchorX, topY, width, height, t, style) {
  const px = 2;
  const cols = Math.floor(width / px);
  for (let c = 0; c < cols; c += 1) {
    const u = c / Math.max(1, cols - 1);
    const wave = motionOK() ? Math.sin(t * 5.2 - u * 4.4) * (1.5 + u * 4.2) : 0;
    const colH = Math.max(px, Math.round((height * (1 - u * 0.9)) / px) * px);
    const centerY = topY + height * 0.42 + wave + u * (height * 0.14);
    const y0 = Math.round((centerY - colH / 2) / px) * px;
    const x = anchorX + c * px;
    const rows = Math.max(1, Math.round(colH / px));
    for (let r = 0; r < rows; r += 1) {
      const isEdge = r === 0 || r === rows - 1 || c === 0 || c === cols - 1;
      const isInner = !isEdge && style.innerTrim && (r === 1 || r === rows - 2) && rows >= 5;
      ctx.fillStyle = isEdge ? style.trim : isInner ? style.innerTrim : r > rows * 0.58 ? style.shade : style.fill;
      ctx.fillRect(x, y0 + r * px, px, px);
    }
  }
  // 旗尾随风飘带
  if (style.tail) {
    const tailLen = style.emblem === "star" ? 18 : 12;
    const endX = anchorX + cols * px;
    const endWave = motionOK() ? Math.sin(t * 5.2 - 4.4) * 5.5 : 0;
    const baseY = topY + height * 0.56 + endWave;
    for (let s = 0; s < tailLen; s += 2) {
      const sy = baseY + (motionOK() ? Math.sin(t * 7 - s * 0.45) * 2.5 : 0);
      ctx.fillStyle = style.trim;
      ctx.fillRect(endX + s, Math.round(sy - 1), 2, 2);
      if (style.emblem === "star") {
        ctx.fillStyle = style.innerTrim || "#fde047";
        ctx.fillRect(endX + s, Math.round(sy + 4), 2, 2);
      }
    }
  }
  // 旗面徽章
  const ex = Math.round(anchorX + width * 0.28);
  const ey = Math.round(topY + height * 0.44 + (motionOK() ? Math.sin(t * 5.2 - 1.2) * 2.2 : 0));
  if (style.emblem === "star") {
    drawDiamondGlint(ex, ey, 6.5, "#fef08a", "#ffffff");
  } else if (style.emblem === "bolt") {
    ctx.fillStyle = "#fef08a";
    ctx.fillRect(ex, ey - 5, 4, 2);
    ctx.fillRect(ex - 2, ey - 3, 4, 2);
    ctx.fillRect(ex - 2, ey - 1, 6, 2);
    ctx.fillRect(ex, ey + 1, 4, 2);
    ctx.fillRect(ex - 2, ey + 3, 4, 2);
  } else {
    drawDiamondGlint(ex, ey, 4.2, "#fef08a", "#ffffff");
  }
}

function drawCampTent(cx, footY) {
  const px = 2;
  const rows = 9;
  const ox = Math.round(cx);
  const oy = Math.round(footY);
  for (let r = 0; r < rows; r += 1) {
    const halfW = r + 3;
    for (let c = -halfW; c <= halfW; c += 1) {
      const isDoor = r >= 4 && Math.abs(c) <= Math.floor((r - 3) * 0.65);
      const isTrim = Math.abs(c) === halfW || r === 0;
      ctx.fillStyle = isDoor ? "#1e293b" : isTrim ? "#fbbf24" : c > 0 ? "#0369a1" : "#0ea5e9";
      ctx.fillRect(ox + c * px, oy - (rows - r) * px, px, px);
    }
  }
  // 帐篷内暖光灯影
  ctx.fillStyle = "#fde047";
  ctx.fillRect(ox - 2, oy - 6, 4, 4);
}

function drawCampFire(cx, footY, t) {
  const ox = Math.round(cx);
  const oy = Math.round(footY);
  // 暖光晕
  const glow = ctx.createRadialGradient(ox, oy - 8, 2, ox, oy - 8, 26);
  glow.addColorStop(0, `rgba(251, 146, 60, ${0.32 + 0.1 * Math.sin(t * 9)})`);
  glow.addColorStop(1, "rgba(251, 146, 60, 0)");
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(ox, oy - 8, 26, 0, Math.PI * 2);
  ctx.fill();
  // 交叉木柴
  ctx.fillStyle = "#78350f";
  ctx.fillRect(ox - 9, oy - 3, 18, 3);
  ctx.fillStyle = "#451a03";
  ctx.fillRect(ox - 7, oy - 5, 14, 2);
  // 跳动像素火舌
  const f1 = motionOK() ? Math.round(Math.sin(t * 11) * 2) : 0;
  const f2 = motionOK() ? Math.round(Math.cos(t * 14) * 2) : 0;
  ctx.fillStyle = "#ea580c";
  ctx.fillRect(ox - 6, oy - 11 + f1, 12, 7);
  ctx.fillStyle = "#facc15";
  ctx.fillRect(ox - 4, oy - 14 + f2, 8, 9);
  ctx.fillStyle = "#fef9c3";
  ctx.fillRect(ox - 2, oy - 10, 4, 5);
  // 火星
  if (motionOK()) {
    for (let i = 0; i < 3; i += 1) {
      const ep = (t * 1.3 + i * 0.33) % 1;
      const ex = ox + Math.sin(ep * 6 + i * 2) * 5;
      const ey = oy - 12 - ep * 20;
      ctx.globalAlpha = 1 - ep;
      ctx.fillStyle = i % 2 === 0 ? "#fde047" : "#fb923c";
      ctx.fillRect(Math.round(ex), Math.round(ey), 2, 2);
    }
    ctx.globalAlpha = 1;
  }
}

function drawExpeditionCamp(s, nowMs) {
  const { x, y } = expeditionCampPos();
  const t = nowMs / 1000;
  const kind = s?.expedition?.kind || "patrol";
  const left = Math.max(0, (s?.expedition?.endsAt ?? nowMs) - nowMs);
  const tier =
    kind === "night"
      ? {
          poleH: 92,
          poleW: 4,
          flagW: 72,
          flagH: 38,
          ringCol: "#c084fc",
          ringFill: "rgba(124, 58, 237, 0.16)",
          poleCol: "#b45309",
          poleHi: "#fde68a",
          pillFill: "rgba(30, 16, 48, 0.88)",
          pillStroke: "#f59e0b",
          pillText: "#fde68a",
          pennant: { fill: "#7c3aed", shade: "#4c1d95", trim: "#f59e0b", innerTrim: "#fde047", tail: true, emblem: "star" },
        }
      : kind === "field"
        ? {
            poleH: 74,
            poleW: 3,
            flagW: 54,
            flagH: 28,
            ringCol: "#38bdf8",
            ringFill: "rgba(14, 165, 233, 0.14)",
            poleCol: "#94a3b8",
            poleHi: "#f8fafc",
            pillFill: "rgba(12, 28, 46, 0.86)",
            pillStroke: "#38bdf8",
            pillText: "#bae6fd",
            pennant: { fill: "#0284c7", shade: "#0369a1", trim: "#fbbf24", tail: true, emblem: "bolt" },
          }
        : {
            poleH: 56,
            poleW: 2,
            flagW: 40,
            flagH: 22,
            ringCol: "#34d399",
            ringFill: "rgba(16, 185, 129, 0.12)",
            poleCol: "#78350f",
            poleHi: "#d97706",
            pillFill: "rgba(14, 28, 24, 0.84)",
            pillStroke: "#34d399",
            pillText: "#a7f3d0",
            pennant: { fill: "#10b981", shade: "#047857", trim: "#fde047", tail: false, emblem: "diamond" },
          };

  ctx.save();
  // 地面远征结界 / 雷达扩散波
  ctx.fillStyle = "rgba(18, 12, 6, 0.34)";
  ctx.beginPath();
  ctx.ellipse(x + 6, y + 3, kind === "night" ? 44 : kind === "field" ? 34 : 24, 6, 0, 0, Math.PI * 2);
  ctx.fill();
  const ringCount = kind === "patrol" ? 1 : 2;
  for (let r = 0; r < ringCount; r += 1) {
    const rp = (t * 0.65 + r * 0.5) % 1;
    ctx.globalAlpha = (1 - rp) * 0.68;
    ctx.strokeStyle = tier.ringCol;
    ctx.lineWidth = kind === "night" ? 1.8 : 1.4;
    ctx.beginPath();
    ctx.ellipse(x, y + 1, 16 + rp * (kind === "night" ? 56 : 42), 5 + rp * 12, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // 营地伴生道具：patrol 小营灯 / field 像素帐篷 / night 像素篝火
  if (kind === "night") {
    drawCampFire(x - 36, y + 1, t);
  } else if (kind === "field") {
    drawCampTent(x - 34, y + 1);
  } else {
    ctx.fillStyle = "#475569";
    ctx.fillRect(x - 20, y - 12, 2, 12);
    ctx.fillStyle = "#fde047";
    ctx.fillRect(x - 22, y - 15, 6, 4);
  }

  // 重型底座 / 石堆基座
  const baseW = kind === "night" ? 22 : kind === "field" ? 16 : 12;
  ctx.fillStyle = kind === "night" ? "#334155" : "#475569";
  ctx.fillRect(x - Math.floor(baseW / 2), y - 4, baseW, 5);
  ctx.fillStyle = tier.poleCol;
  ctx.fillRect(x - Math.floor(baseW / 2) + 2, y - 7, baseW - 4, 3);

  // 旗杆 + 高光边
  const topY = y - tier.poleH;
  ctx.fillStyle = tier.poleCol;
  ctx.fillRect(x - Math.floor(tier.poleW / 2), topY, tier.poleW, tier.poleH - 4);
  ctx.fillStyle = tier.poleHi;
  ctx.fillRect(x - Math.floor(tier.poleW / 2), topY, 1, tier.poleH - 4);

  // 杆顶矛尖 / 龙戟星冠
  if (kind === "night") {
    ctx.fillStyle = "#fbbf24";
    ctx.fillRect(x - 5, topY - 4, 10, 4);
    drawDiamondGlint(x, topY - 10, 7 + Math.sin(t * 4) * 1.2, "#fde047", "#ffffff");
  } else if (kind === "field") {
    ctx.fillStyle = "#e2e8f0";
    ctx.fillRect(x - 3, topY - 6, 6, 6);
    ctx.fillRect(x - 1, topY - 10, 2, 4);
  } else {
    ctx.fillStyle = "#fbbf24";
    ctx.fillRect(x - 2, topY - 4, 4, 4);
  }

  // 猎猎作响的三角战旗
  drawTriangularPennant(x + Math.ceil(tier.poleW / 2), topY + 4, tier.flagW, tier.flagH, t, tier.pennant);

  // 顶部醒目铭牌胶囊
  const label = `${EXPEDITION_LABELS[kind] || "探险"}中 · ${fmtDuration(left)}`;
  ctx.font = "600 10.5px ui-monospace, Consolas, monospace";
  const tw = ctx.measureText(label).width;
  const pw = Math.round(tw + 14);
  const px = Math.max(8, Math.min(CW - pw - 8, Math.round(x + tier.flagW * 0.2 - pw / 2)));
  const py = Math.max(10, topY - (kind === "night" ? 34 : 28));
  ctx.fillStyle = tier.pillFill;
  ctx.fillRect(px, py, pw, 18);
  ctx.strokeStyle = tier.pillStroke;
  ctx.lineWidth = 1;
  ctx.strokeRect(px + 0.5, py + 0.5, pw - 1, 17);
  ctx.fillStyle = tier.pillText;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(label, px + pw / 2, py + 9.5);
  ctx.restore();
}

function drawExpeditionChest(nowMs) {
  const { x, y } = expeditionChestPos();
  const t = nowMs / 1000;
  const hop = motionOK() ? Math.abs(Math.sin(t * 3.4)) * 4 : 0;
  ctx.save();
  ctx.fillStyle = "rgba(18, 12, 6, 0.3)";
  ctx.beginPath();
  ctx.ellipse(x, y + 2, 16, 4, 0, 0, Math.PI * 2);
  ctx.fill();
  const grad = ctx.createRadialGradient(x, y - 10, 4, x, y - 10, 32);
  grad.addColorStop(0, `rgba(250, 204, 21, ${0.22 + 0.1 * Math.sin(t * 4)})`);
  grad.addColorStop(1, "rgba(250, 204, 21, 0)");
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(x, y - 10, 32, 0, Math.PI * 2);
  ctx.fill();
  drawPixelMatrix(
    PIXEL_CHEST,
    { o: "#451a03", W: "#d97706", B: "#b45309", g: "#fef08a", Y: "#facc15" },
    x,
    y - 11 - hop,
    3,
    1,
  );
  if (motionOK()) {
    const gp = (t * 1.1) % 1;
    drawDiamondGlint(x + 14, y - 22 - gp * 8, Math.sin(gp * Math.PI) * 5, "#fde047", "#ffffff");
  }
  ctx.font = "600 10px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "bottom";
  ctx.lineJoin = "round";
  ctx.lineWidth = 3;
  ctx.strokeStyle = "rgba(22, 16, 10, 0.85)";
  ctx.strokeText("点我领奖", x, y - 27 - hop);
  ctx.fillStyle = "#fde047";
  ctx.fillText("点我领奖", x, y - 27 - hop);
  ctx.restore();
}

function drawBattleClash(nowMs) {
  if (!battleClash) return;
  const elapsed = nowMs - battleClash.startedAt;
  if (elapsed >= battleClash.dur) {
    battleClash = null;
    return;
  }
  const p = elapsed / battleClash.dur;
  const attrColors = { vaccine: "#60a5fa", data: "#4cc38a", virus: "#f87171", none: "#e2b166" };
  const myCol = attrColors[battleClash.pick] || "#fbbf24";
  const foeCol = attrColors[battleClash.foeAttr] || "#f87171";

  ctx.save();
  // 舞台暗幕
  const veil = p < 0.12 ? p / 0.12 : p > 0.88 ? (1 - p) / 0.12 : 1;
  ctx.fillStyle = `rgba(10, 12, 18, ${0.56 * veil})`;
  ctx.fillRect(0, 0, CW, CH);

  // 冲击瞬间镜头微震
  if (p >= 0.42 && p <= 0.66) {
    const amp = (1 - (p - 0.42) / 0.24) * 5;
    ctx.translate((Math.random() - 0.5) * amp * 2, (Math.random() - 0.5) * amp * 2);
  }

  // 动态速度线
  ctx.strokeStyle = battleClash.bondWin ? "rgba(250, 204, 21, 0.24)" : "rgba(255, 255, 255, 0.14)";
  ctx.lineWidth = 1.5;
  for (let i = 0; i < 6; i += 1) {
    const ly = CH * (0.22 + i * 0.11);
    const lx = ((nowMs * 0.55 + i * 87) % (CW + 120)) - 120;
    ctx.beginPath();
    ctx.moveTo(lx, ly);
    ctx.lineTo(lx + 75, ly);
    ctx.stroke();
  }

  const cy = GROUND_Y - 12;
  const charge = p < 0.44 ? Math.pow(p / 0.44, 1.5) : 1;
  const recoil = p > 0.52 ? Math.min(1, (p - 0.52) / 0.34) : 0;
  const myX = CW * 0.22 + charge * (CW * 0.21) - (!battleClash.won ? recoil * 52 : 0);
  const foeX = CW * 0.78 - charge * (CW * 0.21) + (battleClash.won ? recoil * 68 : 0);
  const foeAlpha = battleClash.won ? Math.max(0.25, 1 - recoil * 0.75) : 1;

  const drawFighter = (dir, x, facingRight, frameIdx, tint, alpha = 1) => {
    const img = dir ? pngImage(`/sprites/${encodeURIComponent(dir)}/${frameIdx}.png`) || pngImage(`/sprites/${encodeURIComponent(dir)}/0.png`) : null;
    ctx.save();
    ctx.globalAlpha = alpha * veil;
    const grad = ctx.createRadialGradient(x, cy - 34, 6, x, cy - 34, 46);
    grad.addColorStop(0, `${tint}55`);
    grad.addColorStop(1, `${tint}00`);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(x, cy - 34, 46, 0, Math.PI * 2);
    ctx.fill();
    if (img) {
      const norm = spriteNormFactor(img);
      const fighterScale = Math.max(0.75, Math.min(1.25, spriteScaleFor(dir))) * 4;
      const w = img.naturalWidth * norm * fighterScale;
      const h = img.naturalHeight * norm * fighterScale;
      ctx.imageSmoothingEnabled = false;
      ctx.translate(x, cy - h / 2);
      if (facingRight) ctx.scale(-1, 1);
      ctx.drawImage(img, -w / 2, -h / 2, w, h);
    } else {
      ctx.fillStyle = tint;
      ctx.fillRect(x - 18, cy - 42, 36, 36);
    }
    ctx.restore();
  };

  drawFighter(battleClash.myDir, myX, true, p >= 0.32 && p <= 0.68 ? 6 : 0, battleClash.bondWin ? "#fde047" : myCol, 1);
  drawFighter(battleClash.foeDir, foeX, false, p >= 0.32 && p <= 0.68 ? 6 : 0, foeCol, foeAlpha);

  // 中线交叉斩击 + 冲击波
  if (p >= 0.42 && p <= 0.82) {
    const cp = (p - 0.42) / 0.4;
    const mx = CW * 0.5;
    const my = cy - 36;
    ctx.save();
    ctx.globalAlpha = (1 - cp) * 0.95;
    ctx.strokeStyle = battleClash.bondWin ? "#fde047" : "#f87171";
    ctx.lineWidth = 4.5 * (1 - cp * 0.5);
    ctx.beginPath();
    ctx.moveTo(mx - 42, my - 32);
    ctx.lineTo(mx + 42, my + 32);
    ctx.moveTo(mx + 42, my - 32);
    ctx.lineTo(mx - 42, my + 32);
    ctx.stroke();
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(mx, my, 14 + cp * 66, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // 胜负横幅
  if (p >= 0.56) {
    const bp = Math.min(1, (p - 0.56) / 0.2);
    const title = battleClash.preview
      ? "相克试炼 · 攻击演示"
      : battleClash.bondWin
        ? "羁绊必胜 · 定向进化！"
        : battleClash.won
          ? "进化试炼 · 挑战成功！"
          : "试炼受挫 · 进度倒回一半";
    ctx.save();
    ctx.globalAlpha = bp * veil;
    ctx.font = "700 14px system-ui, -apple-system, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    ctx.lineWidth = 4;
    ctx.strokeStyle = "rgba(14, 10, 8, 0.92)";
    ctx.strokeText(title, CW / 2, Math.max(32, CH * 0.22));
    ctx.fillStyle = battleClash.won || battleClash.preview ? "#fde047" : "#fca5a5";
    ctx.fillText(title, CW / 2, Math.max(32, CH * 0.22));
    ctx.restore();
  }
  ctx.restore();
}

function drawPetBubble(petX, petH, now, footY = GROUND_Y) {
  if (!petBubble.text) return;
  const age = now - petBubble.born;
  if (age >= petBubble.life) {
    petBubble.text = "";
    return;
  }
  const prog = age / petBubble.life;
  const fade = age > petBubble.life - 520 ? Math.max(0, (petBubble.life - age) / 520) : Math.min(1, age / 140);
  // 轻量浮空字幕（无厚重对话框，不喧宾夺主，适配大小不同体型的宠物）
  const lift = prog * 10;
  ctx.save();
  ctx.globalAlpha = fade;
  ctx.font = "600 11px system-ui, -apple-system, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "bottom";
  const tw = ctx.measureText(petBubble.text).width;
  const pad = Math.ceil(tw / 2) + 10;
  const tx = Math.round(Math.max(pad, Math.min(CW - pad, petX)));
  const ty = Math.round(Math.max(18, footY - petH - 10 - lift));
  ctx.lineJoin = "round";
  ctx.lineWidth = 3.2;
  ctx.strokeStyle = "rgba(22, 16, 10, 0.78)";
  ctx.strokeText(petBubble.text, tx, ty);
  ctx.fillStyle = "#fff8e8";
  ctx.fillText(petBubble.text, tx, ty);
  ctx.restore();
}

// 缺帧兜底：按 node.id + stage 生成稳定的对称像素团，绝不空白。
function drawFallback(key, hue, bob, centerX = CW / 2, footY = GROUND_Y) {
  const rnd = mulberry32(hashString(`fallback:${key}`));
  const rows = SPRITE_ROWS;
  const half = 6;
  const grid = [];
  for (let r = 0; r < rows; r += 1) {
    const rowArr = [];
    for (let c = 0; c < half; c += 1) {
      const dx = (c - (half - 0.5)) / half;
      const dy = (r - (rows - 1) / 2) / (rows / 2);
      const inside = dx * dx + dy * dy < 1;
      rowArr.push(inside && rnd() < 0.82 ? (rnd() < 0.6 ? "█" : rnd() < 0.5 ? "▀" : "▄") : " ");
    }
    grid.push(rowArr.join("") + [...rowArr].reverse().join(""));
  }
  drawContent(grid.join("\n"), hue, bob, centerX, footY);
}

function pickFrameNames(state, frames) {
  const ok = (n) => typeof frames?.[n] === "string" && frames[n].length > 0;
  const regular = () => {
    const care = state?.care?.state;
    if (!care) return ["walk_1", "walk_2"];
    if (care.energy < 25) return ["sleep_1", "sleep_2", "walk_1", "walk_2"];
    if (care.hygiene < 25) return ["injured_1", "injured_2", "walk_1", "walk_2"];
    if (care.satiety < 25) return ["angry", "refuse", "walk_1", "walk_2"];
    if (care.mood >= 75) return ["happy", "walk_1", "walk_2"];
    return ["walk_1", "walk_2"];
  };
  if (override && Date.now() < override.until) {
    // 缺失姿态时回退到行走/待机常规帧，而不是直接走像素兜底
    const names = override.names.filter(ok);
    return names.length > 0 ? names : regular().filter(ok);
  }
  return regular().filter(ok);
}

function renderScene(nowMs = Date.now()) {
  const s = lastState;
  const variant = habitatVariant();
  ctx.clearRect(0, 0, CW, CH);
  drawTimeAtmosphere(variant);
  drawGroundStrip();
  drawAmbientParticles(variant, nowMs);
  drawClickRing(nowMs);
  const sprite = s?.partner?.node?.sprite || "egg";
  const stage = s?.partner?.node?.stage ?? 0;
  const hue = spriteHue(sprite);
  const metrics = activePetMetrics(s);
  const petX = petActor.x;
  const footY = activePetFootY();
  const fsZoom = isHabitatFullscreen() ? 1.25 : 1;
  const depthScale = petDepthScale() * fsZoom;
  const petW = metrics.w * depthScale;
  const petH = metrics.h * depthScale;
  const isEgg = stage === 0 || sprite === "egg";
  const isWalking = petActor.mode === "walk" && !isEgg;
  // 任何阶段都给一点呼吸式上下浮动；走路时带轻微步态弹跳
  const bob = motionOK() ? Math.round(Math.sin(tick * 0.9) * 2) : 0;
  const walkBounce = isWalking && motionOK() ? -Math.round(Math.abs(Math.sin(petActor.walkPhase)) * 3) : 0;
  // 指针交互的位移/旋转/形变，叠加在呼吸浮动之上
  let dx = 0;
  let dy = 0;
  let rot = 0;
  if (inter.dragging) dx = inter.dragX;
  else if (Math.abs(inter.dragX) > 0.5) {
    inter.dragX *= 0.82; // 松手后弹簧回位
    dx = inter.dragX;
  } else {
    inter.dragX = 0;
    inter.dragY = 0;
  }
  if (nowMs < inter.hopUntil) {
    const k = 1 - (inter.hopUntil - nowMs) / 450;
    dy = -Math.round(Math.sin(k * Math.PI) * 14);
  }
  if (nowMs < inter.spinUntil) {
    rot = (1 - (inter.spinUntil - nowMs) / 650) * Math.PI * 2;
  }
  const squash = inter.squish;
  inter.squish *= 0.8;

  const frameSet = s?.frames || {};
  const available = pickFrameNames(s, frameSet);

  const drawMainPet = () => {
    drawGround(petX + dx, petW, footY);
    if (isEgg) drawGlow(hue, petX + dx, petH, footY);
    // 悬停注视：宠物身上一层跟随呼吸的微光
    if (inter.hover && s?.partner && motionOK()) {
      ctx.save();
      ctx.globalAlpha = 0.1 + 0.05 * Math.sin(tick * 0.9);
      ctx.fillStyle = `hsl(${hue} 85% 70%)`;
      ctx.beginPath();
      ctx.ellipse(petX + dx, footY - petH / 2, petW / 1.9, petH / 1.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    const flipX = !isEgg && nowMs >= inter.spinUntil && petActor.facing > 0 ? -1 : 1;
    ctx.save();
    const cx = petX;
    const cy = footY - petH / 2;
    if (dx || dy || walkBounce || rot || squash > 0.05 || flipX < 0 || depthScale !== 1) {
      ctx.translate(cx + dx, cy + dy + walkBounce);
      if (rot) ctx.rotate(rot);
      if (flipX < 0 || squash > 0.05 || depthScale !== 1) {
        ctx.scale(flipX * depthScale * (1 + squash * 0.12), depthScale * (1 - squash * 0.18));
      }
      ctx.translate(-cx, -(footY - metrics.h / 2));
    }
    if (s?.pngFrames?.length > 0) {
      // PNG 精灵（omnipet）：选帧映射到 0-14，frame 15 是卡片不用
      const usable = s.pngFrames.filter((u) => !u.endsWith("/15.png"));
      if (usable.length > 0) {
        if (Array.isArray(s.pngWalkFrames) && s.pngWalkFrames.length >= 2) {
          for (const u of s.pngWalkFrames) pngImage(u);
        }
        const idx = pickPngFrame(s, tick, usable.length);
        const useWalkCycle =
          isWalking &&
          Array.isArray(s.pngWalkFrames) &&
          s.pngWalkFrames.length >= 2 &&
          !(override && Date.now() < override.until) &&
          !(petActor.gearAction && Date.now() < petActor.gearAction.until) &&
          !inter.dragging &&
          nowMs >= inter.hopUntil &&
          nowMs >= inter.spinUntil &&
          !inter.hover &&
          !hasPetStatus(s, "sleepy");
        const isSlowWalk =
          hasPetStatus(s, "weak") ||
          hasPetStatus(s, "sick") ||
          hasPetStatus(s, "hungry") ||
          (s?.care?.state?.satiety ?? 100) < 25;
        const walkUrl = useWalkCycle
          ? s.pngWalkFrames[Math.floor(animElapsed / (isSlowWalk ? 260 : 180)) % s.pngWalkFrames.length]
          : null;
        const img = (walkUrl && pngImage(walkUrl)) || pngImage(usable[idx]);
        if (img) {
          const norm = spriteNormFactor(img);
          const dScale = fitPetScale(img, spriteScaleFor(null, s) * PET_PNG_SCALE, footY, depthScale);
          const w = img.naturalWidth * norm * dScale;
          const h = img.naturalHeight * norm * dScale;
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(img, petX - w / 2, footY - h + bob, w, h);
        } else {
          // 加载中：画半透明色块占位，避免文本帧和 PNG 交替闪烁
          ctx.save();
          ctx.globalAlpha = 0.3;
          ctx.fillStyle = `hsl(${hue} 60% 55%)`;
          ctx.fillRect(petX - metrics.w / 2, footY - metrics.h + bob, metrics.w, metrics.h);
          ctx.restore();
        }
      } else if (available.length > 0) {
        drawContent(frameSet[available[tick % available.length]], hue, bob, petX, footY);
      } else if (s?.partner) {
        drawFallback(`${s.partner.node.id}:${stage}`, hue, bob, petX, footY);
      }
    } else if (available.length > 0) {
      drawContent(frameSet[available[tick % available.length]], hue, bob, petX, footY);
    } else if (s?.partner) {
      drawFallback(`${s.partner.node.id}:${stage}`, hue, bob, petX, footY);
    }
    ctx.restore();
    // 快速划过的眩晕：绕头顶转圈的星星
    if (nowMs < inter.dizzyUntil && motionOK()) {
      for (let i = 0; i < 3; i += 1) {
        const a = tick * 0.8 + (i * Math.PI * 2) / 3;
        drawFxShape("star", petX + dx + Math.cos(a) * 26, footY - petH - 6 + Math.sin(a) * 6, 3, "#f59e0b");
      }
    }
  };

  const expStage = expeditionStage(s, nowMs);
  if (expStage === "running") {
    for (const v of [...visitors].sort((a, b) => visitorFootY(a) - visitorFootY(b))) {
      drawSingleVisitor(v, nowMs);
    }
    drawExpeditionCamp(s, nowMs);
  } else {
    // 按脚底 Y 坐标从后往前（小 Y 先画、大 Y 后画）混排主宠、放置的暴龙机设施与多道纵深客串宠
    const renderOrder = [
      ...visitors.map((v) => ({ kind: "visitor", y: visitorFootY(v), v })),
      ...placedHabitatGears(s).map((g) => ({ kind: "gear", y: g.y, g })),
      { kind: "main", y: footY },
    ].sort((a, b) => a.y - b.y);
    for (const entry of renderOrder) {
      if (entry.kind === "visitor") drawSingleVisitor(entry.v, nowMs);
      else if (entry.kind === "gear") drawHabitatGear(entry.g, nowMs);
      else {
        drawMainPet();
        drawPetStatusAura(s, petX + dx, footY, petW, petH, nowMs);
      }
    }
    if (expStage === "ready") drawExpeditionChest(nowMs);
  }
  drawFeedOrbs(nowMs);
  renderFx();
  drawActionEffect(nowMs);
  drawFloatingTexts(nowMs);
  if (expStage !== "running") drawPetBubble(petX + dx, petH - dy, nowMs, footY);
  drawBattleClash(nowMs);
}

// 丝滑 2D 栖息地循环（rAF 推进连续坐标与粒子，复古精灵帧步进 360ms）；减少动态偏好时停在静止帧。
let animRaf = null;
let animLastTs = 0;
let animElapsed = 0;
function restartAnimation() {
  if (animRaf) {
    cancelAnimationFrame(animRaf);
    animRaf = null;
  }
  animLastTs = 0;
  if (!motionOK()) {
    renderScene();
    return;
  }
  const step = (ts) => {
    animRaf = null;
    if (!motionOK()) return;
    if (document.hidden) {
      animLastTs = 0;
      return;
    }
    syncHabitatCanvasSize();
    const dt = animLastTs ? Math.min(0.05, (ts - animLastTs) / 1000) : 0.016;
    animLastTs = ts;
    animElapsed += dt * 1000;
    tick = Math.floor(animElapsed / 360);
    const now = Date.now();
    updateAmbientParticles(habitatVariant(), dt, now);
    updateVisitors(lastState, dt, now);
    updatePetActor(lastState, dt, now);
    renderScene(now);
    animRaf = requestAnimationFrame(step);
  };
  animRaf = requestAnimationFrame(step);
}
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && motionOK() && !animRaf) restartAnimation();
});
syncHabitatCanvasSize();
restartAnimation();

// ---------- PNG sprite rendering (omnipet CC BY-NC) ----------
// 帧缓存：URL → HTMLImageElement | null(加载中) | false(失败)
const pngCache = new Map();

function pngImage(url) {
  if (pngCache.has(url)) return pngCache.get(url);
  const img = new Image();
  img.onload = () => pngCache.set(url, img);
  img.onerror = () => pngCache.set(url, false);
  pngCache.set(url, null); // loading
  img.src = url;
  return null;
}

// 把文本帧语义映射到 omnipet 帧编号：0=站姿 1=走路 2=攻击 3=开心 4=愤怒
// 5-6=受伤 7-8=睡眠 9=进食1 10=进食2 11=走路2 12=开心2 13=愤怒2 14=攻击2
// omnipet 精灵帧的真实含义（src/models/animation.py 的 PetFrame）：
//   0 IDLE1 · 1 IDLE2 · 2 HAPPY · 3 ANGRY · 4 TRAIN1 · 5 TRAIN2
//   6 ATK1 · 7 ATK2 · 8 EAT1 · 9 EAT2 · 10 NOPE · 11 NAP1 · 12 NAP2
//   13 SICK · 14 LOSE · 15 SPECIAL（卡片图，页面已经过滤掉）
// 蛋用的是另一套 EggFrame：0 IDLE1 · 1 IDLE2 · 2 HATCH
const PNG_ACTION_FRAMES = {
  "pet-feed-snack": [8, 9],   // 进食
  "pet-play": [2, 0],         // 开心
  "pet-clean": [2, 0],        // 没有洗澡动画，用开心帧 + 水花粒子
  "pet-rest": [11, 12],       // 打盹
  "pet-pet": [2, 0],          // 开心
  "pet-pet-egg": [1, 0],      // 蛋只有 IDLE/HATCH，轻轻晃一下
  "pet-battle": [6, 7],       // 攻击
  "pet-gear-interact": [4, 5, 6, 7],
  "digital-pet-spawn": [2, 0],
};

function pickPngFrame(state, tick, count) {
  const safeFrame = (idx) => {
    if (idx < count) return idx;
    if ((idx === 12 || idx === 13 || idx === 14) && count > 11) return 11;
    return idx % count;
  };
  if (override && Date.now() < override.until) {
    const frames = PNG_ACTION_FRAMES[override.name] ?? [0, 1];
    return safeFrame(frames[tick % frames.length]);
  }
  if (petActor.gearAction && Date.now() < petActor.gearAction.until) {
    const gId = petActor.gearAction.id;
    const frames =
      gId === "charge-dock"
        ? [11, 12]
        : gId === "digi-monument"
          ? [2, 0]
          : gId === "brick-stand"
            ? [6, 7]
            : [4, 5, 6, 7];
    return safeFrame(frames[tick % frames.length]);
  }
  // 鼠标交互帧：拖拽 / 点击跳跃 / 悬停都是开心
  if (inter.dragging) return safeFrame(2);
  if (Date.now() < inter.hopUntil) return safeFrame(2);
  if (Date.now() < inter.spinUntil) return safeFrame(1);
  if (inter.hover) return safeFrame([2, 0][tick % 2]);
  // 正在走动时只播走路/步态帧，绝不用静态病弱/趴睡/生气帧代替走路在地上滑行
  if (petActor.mode === "walk" && !hasPetStatus(state, "sleepy")) {
    return safeFrame([0, 1][tick % 2]);
  }
  // 静止待机时的状态驱动表情帧：羸弱/发蔫→病弱趴休，犯困→打盹，闹别扭→生气，元气满满→开心
  if (count >= 12) {
    if (hasPetStatus(state, "weak") || hasPetStatus(state, "sick")) return safeFrame([13, 14][tick % 2]);
    if (hasPetStatus(state, "sleepy")) return safeFrame([11, 12][tick % 2]);
    if (hasPetStatus(state, "grumpy")) return safeFrame([3, 10][tick % 2]);
    if (hasPetStatus(state, "radiant")) {
      return safeFrame([0, 1, 0, 1, 0, 1, 2, 0][tick % 8]);
    }
  }
  // 常态呼吸：IDLE1 / IDLE2 交替
  return safeFrame([0, 1][tick % 2]);
}

// ---------- canvas pointer interactions ----------
// 六种画布交互：抚摸（按住来回划）、点击（跳一下）、悬停（注视微光）、
// 拖拽（拎起来晃，松手弹回）、双击（转一圈）、快速划过（眩晕星星）。
// 全部先给视觉反馈；抚摸节流后调用 pet-pet 命令涨亲密。
const inter = {
  hover: false,
  dragging: false,
  downAt: 0,
  downX: 0,
  downY: 0,
  dragX: 0,
  dragY: 0,
  hopUntil: 0,
  spinUntil: 0,
  dizzyUntil: 0,
  squish: 0,
  lastStrokeAt: 0,
  lastPetCmdAt: 0,
};
const fxParticles = []; // {x0,y0,vx,vy,born,life,color,shape}
let strokePrev = null;
let lastMove = null;

function petHitBox() {
  const m = activePetMetrics(lastState);
  const scale = petDepthScale() * (isHabitatFullscreen() ? 1.25 : 1);
  const half = Math.max(36, (m.w * scale) / 2);
  const h = Math.max(72, m.h * scale);
  const cx = petActor.x + inter.dragX;
  const fy = activePetFootY();
  return { x0: cx - half, x1: cx + half, y0: fy - h, y1: fy };
}
function canvasPoint(e) {
  const r = canvas.getBoundingClientRect();
  return { x: ((e.clientX - r.left) / r.width) * CW, y: ((e.clientY - r.top) / r.height) * CH };
}
function inPet(p) {
  const b = petHitBox();
  return p.x >= b.x0 && p.x <= b.x1 && p.y >= b.y0 && p.y <= b.y1;
}
function spawnFx(x, y, color, shape, n = 3) {
  for (let i = 0; i < n; i += 1) {
    fxParticles.push({
      x0: x + (Math.random() - 0.5) * 24,
      y0: y + (Math.random() - 0.5) * 10,
      vx: (Math.random() - 0.5) * 0.05,
      vy: -(0.06 + Math.random() * 0.08),
      born: Date.now(),
      life: 900 + Math.random() * 500,
      color,
      shape,
    });
  }
}
function drawFxShape(shape, x, y, size, color) {
  if (shape === "heart") {
    drawPixelMatrix(PIXEL_HEART, { r: color || "#fb7185", h: "#fda4af", w: "#ffffff" }, x, y, Math.max(1.5, size * 0.45), 1);
    return;
  }
  if (shape === "star") {
    drawDiamondGlint(x, y, size * 1.9, color || "#facc15", "#ffffff");
    return;
  }
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, size, 0, Math.PI * 2);
  ctx.fill();
}
function renderFx() {
  const now = Date.now();
  for (let i = fxParticles.length - 1; i >= 0; i -= 1) {
    const f = fxParticles[i];
    const age = now - f.born;
    if (age > f.life) {
      fxParticles.splice(i, 1);
      continue;
    }
    ctx.save();
    ctx.globalAlpha = Math.max(0, 1 - age / f.life);
    drawFxShape(f.shape, f.x0 + f.vx * age, f.y0 + f.vy * age, 3.5, f.color);
    ctx.restore();
  }
}

canvas.addEventListener("pointerdown", (e) => {
  const p = canvasPoint(e);
  const now = Date.now();
  const expSt = expeditionStage(lastState, now);
  if (expSt === "ready" && inExpeditionChest(p)) {
    const expId = lastState?.expedition?.expeditionId;
    if (expId) command("pet-expedition-claim", expId);
    return;
  }
  if (expSt === "running" && inExpeditionCamp(p)) {
    const left = Math.max(0, (lastState?.expedition?.endsAt ?? now) - now);
    say(`探险进行中：${EXPEDITION_LABELS[lastState?.expedition?.kind] || "探险"}，剩余 ${fmtDuration(left)}。`, true);
    return;
  }
  if (!inPet(p)) {
    const v = findVisitorAt(p);
    if (v) {
      v.hopUntil = now + 450;
      v.labelUntil = now + 2600;
      if (v.hasGift && !v.giftClaimed) {
        v.giftClaimed = true;
        v.bubbleText = "送你一颗幸运星 ✨";
        v.bubbleUntil = now + 2600;
        spawnFx(v.x, visitorFootY(v) - 24, "#fde047", "star", 6);
        spawnFx(v.x, visitorFootY(v) - 20, "#fb7185", "heart", 3);
        inter.hopUntil = Math.max(inter.hopUntil, now + 420);
        showPetBubble("谢谢伙伴的伴手礼！♥", 2600);
      } else {
        spawnFx(v.x, visitorFootY(v) - 24, "#facc15", "star", 3);
      }
      return;
    }
    const gearHit = expSt !== "running" ? findPlacedGearAt(p, lastState) : null;
    if (gearHit) {
      petActor.gearAction = { id: gearHit.id, until: now + 2400, lastFxAt: 0 };
      command("pet-gear-interact", gearHit.id);
      return;
    }
    const stage = lastState?.partner?.node?.stage ?? 0;
    const span = depthFloorSpan();
    if (p.y >= GROUND_Y - span - 90 && stage > 0 && motionOK()) {
      const { min, max } = walkBounds(lastState);
      const tx = Math.max(min, Math.min(max, p.x));
      const tyFrac = Math.max(0, Math.min(0.55, (GROUND_Y - p.y) / Math.max(1, span)));
      petActor.targetX = tx;
      petActor.targetYFrac = tyFrac;
      petActor.facing = tx > petActor.x ? 1 : -1;
      petActor.mode = "walk";
      petActor.clickRing = { x: tx, y: GROUND_Y - Math.round(tyFrac * span), born: now };
    }
    return;
  }
  try { canvas.setPointerCapture(e.pointerId); } catch {}
  inter.downAt = Date.now();
  inter.downX = p.x;
  inter.downY = p.y;
  inter.dragX = 0;
  inter.dragY = 0;
  inter.dragging = false;
  strokePrev = p;
});
canvas.addEventListener("pointermove", (e) => {
  const p = canvasPoint(e);
  const now = Date.now();
  const expSt = expeditionStage(lastState, now);
  const overChest = expSt === "ready" && inExpeditionChest(p);
  const overCamp = expSt === "running" && inExpeditionCamp(p);
  const over = expSt !== "running" && inPet(p);
  const overVisitor = !over && !!findVisitorAt(p);
  const overGear = !over && !overVisitor && expSt !== "running" && !!findPlacedGearAt(p, lastState);
  inter.hover = over;
  canvas.style.cursor = inter.dragging ? "grabbing" : overChest || overCamp || over || overVisitor || overGear ? "pointer" : "";
  if (inter.downAt) {
    // 拖拽：支持全屏横向与纵深拖拽，松手后落在新位置
    const dx = p.x - inter.downX;
    const dy = p.y - inter.downY;
    if (inter.dragging || Math.hypot(dx, dy) > 12) {
      inter.dragging = true;
      const { min, max } = walkBounds(lastState);
      const baseFoot = petFootY();
      const span = depthFloorSpan();
      inter.dragX = Math.max(min - petActor.x, Math.min(max - petActor.x, dx));
      inter.dragY = Math.max(GROUND_Y - span - baseFoot, Math.min(GROUND_Y - baseFoot, dy));
      if (Math.abs(dx) > 6) petActor.facing = dx > 0 ? 1 : -1;
    }
    // 抚摸：按住并在宠物身上来回划，间隔出爱心，节流后真正计数
    if (strokePrev) {
      const moved = Math.hypot(p.x - strokePrev.x, p.y - strokePrev.y);
      if (over && moved > 8 && now - inter.lastStrokeAt > 180) {
        inter.lastStrokeAt = now;
        spawnFx(p.x, p.y - 12, "#fb7185", "heart", 2);
        showPetBubble(pickQuip("pet"), 2400);
        if (now - inter.lastPetCmdAt > 30_000) {
          inter.lastPetCmdAt = now;
          command("pet-pet");
        }
      }
      strokePrev = p;
    }
  } else if (motionOK()) {
    // 快速划过：不按键，指针高速掠过宠物 → 眩晕星星
    if (lastMove && over) {
      const v = Math.abs(p.x - lastMove.x) / Math.max(1, now - lastMove.t);
      if (v > 1.1 && now > inter.dizzyUntil - 400) {
        inter.dizzyUntil = now + 1200;
        showPetBubble(pickQuip("dizzy"), 2400);
      }
    }
  }
  lastMove = { x: p.x, t: now };
});
function endPointer(e) {
  const p = e ? canvasPoint(e) : null;
  const held = Date.now() - (inter.downAt || 0);
  if (inter.dragging) {
    const { min, max } = walkBounds(lastState);
    const span = Math.max(1, depthFloorSpan());
    const nextFoot = activePetFootY();
    petActor.x = Math.max(min, Math.min(max, petActor.x + inter.dragX));
    petActor.targetX = petActor.x;
    petActor.yFrac = Math.max(0, Math.min(0.9, (GROUND_Y - nextFoot) / span));
    petActor.targetYFrac = petActor.yFrac;
    petActor.mode = "idle";
    petActor.modeUntil = Date.now() + 2000;
    inter.dragX = 0;
    inter.dragY = 0;
    inter.squish = 0.7;
    showPetBubble(pickQuip("drag"), 2000);
  } else if (inter.downAt && p && inPet(p) && held < 400) {
    // 点击：跳一下 + 落地压扁回弹
    inter.hopUntil = Date.now() + 450;
    inter.squish = 1;
    spawnFx(p.x, p.y - 24, "#facc15", "star", 3);
    showPetBubble(pickQuip("click"), 2000);
  }
  inter.downAt = 0;
  inter.dragging = false;
  strokePrev = null;
}
canvas.addEventListener("pointerup", endPointer);
canvas.addEventListener("pointercancel", endPointer);
canvas.addEventListener("pointerleave", () => {
  inter.hover = false;
  canvas.style.cursor = "";
  endPointer(null);
});
canvas.addEventListener("dblclick", (e) => {
  if (!inPet(canvasPoint(e))) return;
  inter.spinUntil = Date.now() + 650;
  const m = activePetMetrics(lastState);
  spawnFx(petActor.x + inter.dragX, activePetFootY() - m.h - 8, "#a78bfa", "star", 4);
  showPetBubble(pickQuip("dblclick"), 2200);
});

// ---------- status & DOM painting ----------

function say(msg, ok) {
  const el = $("say");
  el.textContent = msg || "";
  el.className = ok ? "ok" : "";
}

function statusText(s) {
  if (!s.ok) return `读不到数据库：${s.error || "?"}`;
  if (!s.partner) return "还没有搭档 —— 到「管理」里孵一颗新蛋吧。";
  const exp = s.expedition;
  if (exp && exp.status === "running") {
    const left = exp.endsAt - Date.now();
    if (left > 0) return `它正在「${EXPEDITION_LABELS[exp.kind] || exp.kind}」探险，还要 ${fmtDuration(left)}。`;
    return "探险结束了，它带着收获回来了！";
  }
  const care = s.care?.state;
  if (!care) return "";
  const label = s.care.summary?.moodLabel || "";
  const hints = [];
  if (care.satiety < 25) hints.push("肚子有点饿");
  if (care.mood < 25) hints.push("想找人玩");
  if (care.energy < 25) hints.push("困得睁不开眼");
  if (care.hygiene < 25) hints.push("该洗个澡了");
  const tail = hints.length ? `——${hints.join("，")}。` : "。";
  return `它现在${label}${tail}`;
}

function battleSpriteUrl(node, state) {
  const dir = node ? state.spriteDirs?.[node.id] : null;
  return dir ? `/sprites/${encodeURIComponent(dir)}/0.png` : "";
}

function paintBattleSprite(id, node, state, name) {
  const img = $(id);
  img.hidden = true;
  img.alt = `${name} 的像素形象`;
  img.onload = () => { img.hidden = false; };
  img.onerror = () => { img.hidden = true; };
  img.src = battleSpriteUrl(node, state);
}

function paintHero(s) {
  const p = s.ok ? s.partner : null;
  if (!p) {
    $("pet-name").textContent = s.ok ? "还没有搭档" : "离线";
    $("pet-jp").textContent = "";
    $("pet-stage-badge").textContent = "";
    if ($("pet-attr-badge")) $("pet-attr-badge").hidden = true;
    $("pet-pin-badge").hidden = true;
    $("pet-frozen-badge").hidden = true;
    $("evo-fill").style.width = "0%";
    $("evo-text").textContent = "";
    $("evo-pct").textContent = "";
    $("battle").hidden = true;
    if ($("hero-pin")) $("hero-pin").hidden = true;
    return;
  }
  const showingOther = Boolean(p.displayingOther);
  const hasOwnRecord = !showingOther || Boolean(p.viewPartnerId);
  // 蛋期什么都不知道：名字、编号、阶段全是问号
  const isEgg = (p.node?.stage ?? 0) === 0;
  $("pet-name").textContent = isEgg ? "????" : hasOwnRecord ? (s.petName || p.node.nameEn) : p.node.nameEn;
  // 中日名重复时只显示一次，不变成 "DemiVeemon · DemiVeemon" 这种假双名。
  const jp = p.node.nameJp;
  $("pet-jp").textContent = isEgg
    ? "编号 ???? · 未知的蛋"
    : hasOwnRecord && s.petName
      ? (jp && jp !== p.node.nameEn ? `${p.node.nameEn} · ${jp}` : p.node.nameEn)
      : (jp && jp !== p.node.nameEn ? jp : "");
  // 命名只对背包里有档案的这只有效：历史预览或蛋阶段清空并禁用
  const renameInput = $("pet-rename-input");
  const renameBtn = document.querySelector('[data-command="pet-rename"]');
  const canRename = Boolean((!showingOther || p.viewPartnerId) && !isEgg);
  if (renameInput) {
    renameInput.disabled = !canRename;
    renameInput.placeholder = canRename ? "给它起个名字" : showingOther ? "只能给背包里的伙伴命名" : "孵出来再取名";
    if (!canRename) {
      renameInput.value = "";
    } else if (document.activeElement !== renameInput) {
      renameInput.value = s.petName || "";
    }
  }
  if (renameBtn) {
    renameBtn.disabled = !canRename;
    renameBtn.title = canRename ? "" : "只能给背包里的伙伴命名";
  }
  // 阶段徽章跟着展示的那只走：gen 也一起换
  $("pet-stage-badge").textContent = isEgg
    ? `gen ${p.generation ?? "?"} · ????`
    : p.generation
      ? `gen ${p.generation} · ${p.stageName}`
      : `${p.stageName}（无存档）`;
  const attrBadge = $("pet-attr-badge");
  if (attrBadge) {
    const attrKey = !isEgg ? p.ownAttribute : null;
    const attrLabels = { vaccine: "疫苗", data: "数据", virus: "病毒" };
    if (attrKey && attrLabels[attrKey]) {
      attrBadge.hidden = false;
      attrBadge.className = `badge evo-attr evo-attr--${attrKey}`;
      attrBadge.textContent = attrLabels[attrKey];
    } else {
      attrBadge.hidden = true;
      attrBadge.textContent = "";
    }
  }
  // 标题栏右侧的快捷「出战」：只在展示的不是出战那只、且它有存档时出现
  const heroPin = $("hero-pin");
  if (heroPin) {
    heroPin.hidden = !(showingOther && p.generation);
    heroPin.disabled = !(showingOther && p.generation);
  }
  $("pet-pin-badge").hidden = !s.pinned;
  if (s.pinned) {
    const pinnedName = (s.dex ?? []).find((d) => d.id === s.pinned)?.nameEn ?? s.pinned;
    $("pet-pin-badge").textContent = `出战中 · ${pinnedName}`;
  }
  $("pet-frozen-badge").hidden = !s.frozen;
  // 经验槽跟着展示的那只走：它自己的 gauge / 自己的阶段槽
  const grow = p.engineNode ?? p.node;
  const growName = s.petName || grow.nameEn;
  const shownName = isEgg ? "????" : p.node.nameEn;
  const hasBar = typeof p.pct === "number";
  $("evo-fill").style.width = hasBar ? `${Math.max(1.5, p.pct).toFixed(1)}%` : "0%";
  $("evo-text").textContent = hasBar
    ? `${shownName} 本阶段 ${fmt(p.gauge)} / ${fmt(p.threshold)} 经验`
    : `${shownName} · 这个形态没有存档进度`;
  $("evo-pct").textContent = hasBar ? `${p.pct.toFixed(2)}%` : "";
  $("display-note").hidden = !showingOther;
  if (showingOther) {
    $("display-note").textContent = p.growing
      ? `展示中：${shownName}`
      : `展示中：${shownName}（不参与成长，${growName} 才在吃经验）`;
  }
  $("battle").hidden = !p.battle;
  if (p.battle) {
    // 名字带上，不然只看得到对手、不知道是谁要进化
    $("battle-me").textContent = growName;
    $("battle-foe").textContent = p.battle.nameEn;
    $("battle-attr").textContent = p.battle.attributeLabel ?? "无属性";
    paintBattleSprite("battle-me-sprite", grow, s, growName);
    paintBattleSprite("battle-foe-sprite", p.battle, s, p.battle.nameEn);
    const growDex = (s.dex ?? []).find((d) => d.id === grow.id);
    const bondWin = Boolean(s.bondLock?.targetNodeId && (growDex?.next ?? []).includes(s.bondLock.targetNodeId));
    const losses = Number(p.battle.losses ?? 0);
    const final = Boolean(p.battle.guaranteed && p.battle.guaranteeReason === "loss-streak") || Boolean(p.battle.retry);
    const winRates = p.battle.winRates || {};
    for (const attr of ["vaccine", "data", "virus"]) {
      const rateEl = $(`battle-rate-${attr}`);
      if (!rateEl) continue;
      if (bondWin || final) {
        rateEl.textContent = "100% 必胜";
      } else {
        const pct = Number(winRates[attr]);
        rateEl.textContent = Number.isFinite(pct) ? `胜率 ${pct}%` : "";
      }
    }
    const factorsEl = $("battle-factors");
    if (factorsEl) {
      if (bondWin || final) {
        factorsEl.hidden = true;
        factorsEl.textContent = "";
      } else {
        const factors = Array.isArray(p.battle.factors) ? p.battle.factors : [];
        factorsEl.hidden = false;
        factorsEl.textContent = factors.length
          ? `当前修正：${factors.map((f) => `${f.label} ${f.delta > 0 ? "+" : ""}${Math.round(f.delta * 100)}%`).join(" · ")}`
          : "状态平稳（照顾到元气满满 +12%，亲密每 20 点 +3%）";
      }
    }
    const rulesEl = $("battle-rules");
    if (bondWin) {
      rulesEl.firstElementChild.textContent = `羁绊定向已激活：本回合必定获胜，100% 进化为 ${s.bondLock.targetNameEn}（进化后扣 25 亲密）`;
      rulesEl.lastElementChild.hidden = true;
    } else if (final) {
      rulesEl.firstElementChild.textContent = "连败保底已触发：本回合必定成功，完成进化";
      rulesEl.lastElementChild.hidden = true;
    } else if (losses >= 1) {
      rulesEl.firstElementChild.textContent = `已连败 ${losses} 次（本场胜率 +${losses * 15}%）：若再败北退回 50% 进度`;
      rulesEl.lastElementChild.textContent = "连败 2 次后下一场必定成功";
      rulesEl.lastElementChild.hidden = false;
    } else {
      rulesEl.firstElementChild.textContent = "按属性克制、照顾状态与亲密综合判定胜率（15%~90%），败北退回 50%";
      rulesEl.lastElementChild.textContent = "每败 1 场胜率 +15%，连败 2 场后下一场必胜";
      rulesEl.lastElementChild.hidden = false;
    }
    const stageEl = $("battle-stage");
    if (stageEl) {
      stageEl.textContent = bondWin ? "羁绊必胜" : final ? "最终试炼" : losses >= 1 ? `再战 · +${losses * 15}%` : "首次试炼";
      stageEl.classList.toggle("is-final", bondWin || final);
    }
  }
}

function paintCareBars(s) {
  const care = s.ok ? s.care?.state : null;
  const summary = s.ok ? s.care?.summary : null;
  const labels = { satiety: "饱食", mood: "心情", energy: "精力", hygiene: "清洁", bond: "亲密" };
  document.querySelectorAll("#care-bars .care-row").forEach((row) => {
    const stat = row.dataset.stat;
    const value = care ? care[stat] : null;
    const fill = row.querySelector(".bar-fill");
    const val = row.querySelector(".care-val");
    const lbl = row.querySelector(".care-label");
    if (value == null || !Number.isFinite(value)) {
      fill.style.width = "0%";
      val.textContent = "–";
      row.classList.remove("low");
      if (lbl) lbl.dataset.tip = labels[stat] || stat;
      return;
    }
    const rounded = Math.round(value);
    fill.style.width = `${Math.max(0, Math.min(100, value))}%`;
    val.textContent = String(rounded);
    row.classList.toggle("low", stat !== "bond" && value < 25);
    if (lbl) lbl.dataset.tip = `${labels[stat] || stat} · ${rounded} / 100`;
  });

  const host = $("care-bars");
  if (!host) return;
  let strip = $("care-status-strip");
  if (!strip) {
    strip = document.createElement("div");
    strip.id = "care-status-strip";
    strip.className = "care-status-strip";
    const h2 = host.querySelector("h2");
    if (h2) h2.after(strip);
    else host.prepend(strip);
  }
  strip.replaceChildren();
  if (!care) return;
  const statuses = Array.isArray(summary?.statuses) ? summary.statuses : [];
  if (statuses.length === 0) {
    const calm = document.createElement("span");
    calm.className = "status-pill is-calm";
    calm.textContent = "状态平稳";
    calm.dataset.tip = "各项状态正常，无负面异常。";
    strip.append(calm);
  } else {
    for (const st of statuses) {
      const pill = document.createElement("span");
      pill.className = `status-pill is-${st.tone || "debuff"}`;
      pill.textContent = st.label;
      if (st.tip) pill.dataset.tip = st.tip;
      strip.append(pill);
    }
  }
  const xpMult = Number(summary?.xpMultiplier ?? 1);
  if (Number.isFinite(xpMult) && xpMult !== 1) {
    const xp = document.createElement("span");
    xp.className = `status-pill is-xp${xpMult > 1 ? " is-buff" : " is-debuff"}`;
    xp.textContent = `经验 ×${xpMult.toFixed(2).replace(/0$/, "")}`;
    const buffNames = (s.care?.activeBuffs || []).map((b) => b.label).filter(Boolean);
    xp.dataset.tip = xpMult > 1
      ? (buffNames.length ? `增益生效中（${buffNames.join(" / ")}）：吸收 token 经验效率提升！` : "元气满满：当前吸收 token 经验效率提升！")
      : "状态欠佳：当前吸收 token 经验效率下降，照顾好即可恢复。";
    strip.append(xp);
  }
  const focus = s.ok ? s.focus : null;
  if (focus && focus.streakTier >= 1) {
    const fPill = document.createElement("span");
    fPill.className = `status-pill ${focus.streakTier >= 3 ? "is-focus-hot" : "is-focus"}`;
    fPill.textContent = `⚡ ${focus.label} · ${focus.recentRequests}次`;
    fPill.dataset.tip = `近 15 分钟在 NovaDesk 触发 ${focus.recentRequests} 次请求（+${fmt(focus.recentTokens)} tokens）`;
    strip.append(fPill);
  }
  if (focus?.lateNight) {
    const nPill = document.createElement("span");
    nPill.className = "status-pill is-night";
    nPill.textContent = "🌙 深夜陪伴";
    nPill.dataset.tip = "夜深了，电子伙伴正在陪你一起熬夜写代码。";
    strip.append(nPill);
  }
}

function paintDaily(s) {
  const ul = $("daily-list");
  ul.replaceChildren();
  const goals = s.ok ? s.daily?.goals : null;
  if (!goals || !goals.length) {
    const li = document.createElement("li");
    li.className = "empty";
    li.textContent = "还没有搭档，暂无每日目标。";
    ul.append(li);
    return;
  }
  for (const goal of goals) {
    const li = document.createElement("li");
    if (goal.done) li.classList.add("done");
    const top = document.createElement("div");
    top.className = "goal-top";
    const ico = svgIcon(GOAL_ICONS[goal.id] || "pet", "ui-ico goal-ico");
    const name = document.createElement("span");
    name.className = "goal-name";
    name.textContent = GOAL_LABELS[goal.id] || goal.id;
    const reward = document.createElement("span");
    reward.className = "goal-reward";
    reward.textContent = GOAL_REWARDS[goal.id] || "";
    const progress = document.createElement("span");
    progress.className = "goal-progress";
    if (goal.done) {
      progress.append(svgIcon("check", "ui-ico goal-check"), "完成");
    } else {
      progress.textContent = `${goal.progress}/${goal.target}`;
    }
    top.append(ico, name, reward, progress);
    const bar = document.createElement("div");
    bar.className = "goal-bar";
    const fill = document.createElement("i");
    const pct = goal.target > 0 ? Math.min(100, Math.round((goal.progress / goal.target) * 100)) : 0;
    fill.style.width = `${pct}%`;
    bar.append(fill);
    li.append(top, bar);
    ul.append(li);
  }
}

let collectionSubTab = "scenes";
let achPaintKey = "";
let gearPaintKey = "";

function setCollectionSubTab(nextTab) {
  collectionSubTab =
    nextTab === "achievements" ? "achievements" : nextTab === "gear" ? "gear" : "scenes";
  achPaintKey = "";
  gearPaintKey = "";
  const decoGrid = $("deco-grid");
  const gearPanel = $("gear-panel");
  const achWall = $("achievement-wall");
  if (decoGrid) decoGrid.hidden = collectionSubTab !== "scenes";
  if (gearPanel) gearPanel.hidden = collectionSubTab !== "gear";
  if (achWall) achWall.hidden = collectionSubTab !== "achievements";
  if (lastState) paintCollection(lastState);
}

function paintCollection(s) {
  const c = s.ok ? s.collection : null;
  $("fragments").textContent = String(c?.fragments ?? 0);
  const todayEl = $("fragment-today");
  if (todayEl) {
    todayEl.textContent =
      c && typeof c.earnedToday === "number" ? `（今日 ${c.earnedToday} / ${c.dailyCap ?? 260}）` : "";
  }
  const achList = Array.isArray(c?.achievementList) ? c.achievementList : [];
  const total = c?.achievementTotal ?? (achList.length || 18);
  const got = c?.achievements?.length ?? 0;
  const unclaimed = c?.unclaimedAchievements ?? achList.filter((a) => a.unlocked && !a.claimed).length;

  const achEl = $("achievements");
  if (achEl) {
    achEl.textContent = `勋章 ${got}/${total}`;
    const chip = $("summary-ach-chip");
    if (chip) {
      let badge = chip.querySelector(".summary-chip-badge");
      if (unclaimed > 0) {
        if (!badge) {
          badge = document.createElement("span");
          badge.className = "summary-chip-badge";
          chip.append(badge);
        }
        badge.textContent = `+${unclaimed} 待领`;
      } else if (badge) {
        badge.remove();
      }
      if (chip.dataset.bound !== "1") {
        chip.dataset.bound = "1";
        chip.addEventListener("click", () => setCollectionSubTab("achievements"));
      }
    }
  }

  const colTabBtn = document.querySelector('.tab-btn[data-tab="collection"]');
  if (colTabBtn) colTabBtn.classList.toggle("has-dot", unclaimed > 0);

  const subtabsEl = $("collection-subtabs");
  if (subtabsEl) {
    const specs = [
      ["scenes", "场景 · 15", false],
      ["gear", "暴龙机特训 · 5", false],
      ["achievements", `勋章墙 · ${got}/${total}`, unclaimed > 0],
    ];
    if (subtabsEl.dataset.ready !== "1") {
      const nodes = specs.map(([id, label]) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "collection-subtab";
        b.dataset.subtab = id;
        const lbl = document.createElement("span");
        lbl.className = "collection-subtab-label";
        lbl.textContent = label;
        b.append(lbl);
        b.addEventListener("click", () => setCollectionSubTab(id));
        return b;
      });
      subtabsEl.replaceChildren(...nodes);
      subtabsEl.dataset.ready = "1";
    }
    for (const [id, label, dot] of specs) {
      const btn = subtabsEl.querySelector(`[data-subtab="${id}"]`);
      if (!btn) continue;
      btn.classList.toggle("is-on", collectionSubTab === id);
      const lbl = btn.querySelector(".collection-subtab-label");
      if (lbl) lbl.textContent = label;
      let dotEl = btn.querySelector(".collection-subtab-dot");
      if (dot) {
        if (!dotEl) {
          dotEl = document.createElement("span");
          dotEl.className = "collection-subtab-dot";
          btn.append(dotEl);
        }
      } else if (dotEl) {
        dotEl.remove();
      }
    }
  }

  const decoGrid = $("deco-grid");
  const gearPanel = $("gear-panel");
  const achWall = $("achievement-wall");
  if (decoGrid) decoGrid.hidden = collectionSubTab !== "scenes";
  if (gearPanel) gearPanel.hidden = collectionSubTab !== "gear";
  if (achWall) achWall.hidden = collectionSubTab !== "achievements";

  const equipped = c?.equippedTheme || "";
  const unlocked = new Set(c?.unlocked || []);
  document.querySelectorAll('[data-command="pet-decoration-equip"]').forEach((btn) => {
    const id = btn.dataset.args;
    const price = DECORATION_PRICES[id] ?? 0;
    const isEquipped = equipped === id;
    const isOwned = unlocked.has(id);
    btn.classList.toggle("equipped", isEquipped);
    btn.classList.toggle("is-owned", isOwned && !isEquipped);
    btn.classList.toggle("is-locked", !isOwned && !isEquipped);

    const pill = document.createElement("span");
    pill.className = "deco-pill";
    pill.textContent = isEquipped ? "使用中" : isOwned ? "已拥有" : price > 0 ? `${price} 碎片` : "免费";

    const caption = document.createElement("span");
    caption.className = "deco-caption";
    caption.textContent = DECORATION_NAMES[id] || btn.dataset.label || id;

    btn.replaceChildren(pill, caption);
  });

  if (gearPanel && collectionSubTab === "gear") {
    const gears = Array.isArray(c?.gear) ? c.gear : [];
    const partner = s.ok ? s.partner : null;
    const previewOnly = Boolean(partner?.displayingOther && !partner?.viewPartnerId);
    const expRunning = s.ok && s.expedition?.status === "running";
    const fragments = c?.fragments ?? 0;
    const gearCooldowns = s.ok ? s.care?.gearCooldowns || {} : {};
    const now = Date.now();
    const nextGearKey = JSON.stringify([
      fragments,
      previewOnly,
      expRunning,
      Boolean(partner),
      gears.map((g) => [g.id, g.owned, g.placed, (gearCooldowns[g.id] ?? 0) > now]),
    ]);
    if (nextGearKey !== gearPaintKey) {
      gearPaintKey = nextGearKey;
      gearPanel.replaceChildren();

      const sec1Title = document.createElement("div");
      sec1Title.className = "gear-section-title";
      sec1Title.textContent = "暴龙机特训设施（永久解锁 · 可摆入 2.5D 栖息地并点击特训）";
      gearPanel.append(sec1Title);

      const gearGrid = document.createElement("div");
      gearGrid.className = "gear-grid";
      for (const g of gears) {
        const card = document.createElement("div");
        card.className = `gear-card${g.placed ? " is-placed" : g.owned ? " is-owned" : ""}`;

        const top = document.createElement("div");
        top.className = "gear-card-top";

        const thumb = document.createElement("img");
        thumb.className = "gear-thumb";
        thumb.src = g.sprite || `/props/${g.id}.png`;
        thumb.alt = g.name;

        const info = document.createElement("div");
        info.className = "gear-card-info";

        const head = document.createElement("div");
        head.className = "gear-card-head";
        const nameEl = document.createElement("span");
        nameEl.className = "gear-name";
        nameEl.textContent = g.name;
        const badge = document.createElement("span");
        badge.className = `gear-badge${g.placed ? " is-placed" : g.owned ? " is-owned" : ""}`;
        badge.textContent = g.placed ? "已摆放" : g.owned ? "已拥有" : `${g.price} 碎片`;
        head.append(nameEl, badge);

        const desc = document.createElement("div");
        desc.className = "gear-desc";
        desc.textContent = g.desc;

        info.append(head, desc);
        top.append(thumb, info);

        const actions = document.createElement("div");
        actions.className = "gear-actions";

        const toggleBtn = document.createElement("button");
        toggleBtn.type = "button";
        toggleBtn.textContent = g.owned ? (g.placed ? "收起" : "摆入栖息地") : `解锁并摆放 · ${g.price} 碎片`;
        toggleBtn.disabled = !g.owned && fragments < g.price;
        toggleBtn.addEventListener("click", () => command("pet-gear-toggle", g.id));
        actions.append(toggleBtn);

        if (g.placed) {
          const interactBtn = document.createElement("button");
          interactBtn.type = "button";
          interactBtn.className = "gear-use-btn";
          interactBtn.dataset.gearId = g.id;
          const cdUntil = gearCooldowns[g.id] ?? 0;
          if (!partner || previewOnly || expRunning || cdUntil > now) {
            interactBtn.disabled = true;
          }
          interactBtn.textContent =
            cdUntil > now
              ? `冷却 ${fmtDuration(cdUntil - now)}`
              : expRunning
                ? "探险中"
                : previewOnly
                  ? "仅预览"
                  : g.id === "charge-dock"
                    ? "立即充能"
                    : g.id === "digi-monument"
                      ? "参悟石碑"
                      : "手动特训";
          interactBtn.addEventListener("click", () => {
            petActor.gearAction = { id: g.id, until: Date.now() + 2400, lastFxAt: 0 };
            command("pet-gear-interact", g.id);
          });
          actions.append(interactBtn);
        }

        card.append(top, actions);
        gearGrid.append(card);
      }
      gearPanel.append(gearGrid);
    }
  }

  if (achWall && collectionSubTab === "achievements") {
    const nextKey = JSON.stringify(achList.map((a) => [a.id, a.current, a.unlocked, a.claimed]));
    if (nextKey !== achPaintKey) {
      achPaintKey = nextKey;
      achWall.replaceChildren();
      if (!achList.length) {
        const empty = document.createElement("div");
        empty.className = "empty";
        empty.textContent = "等待读取勋章数据…";
        achWall.append(empty);
        return;
      }
      const rank = (a) => (a.unlocked && !a.claimed ? 0 : !a.unlocked ? 1 : 2);
      const sorted = [...achList].sort((a, b) => rank(a) - rank(b));
      for (const item of sorted) {
        const card = document.createElement("div");
        const stateCls = item.claimed ? "is-claimed" : item.unlocked ? "is-claimable" : "is-locked";
        card.className = `ach-card ${stateCls}`;

        const head = document.createElement("div");
        head.className = "ach-card-head";
        const icoBox = document.createElement("span");
        icoBox.className = "ach-ico-box";
        icoBox.append(svgIcon(item.icon || "pet", "ui-ico"));
        const meta = document.createElement("div");
        meta.className = "ach-card-meta";
        const title = document.createElement("div");
        title.className = "ach-card-title";
        title.textContent = item.title;
        const desc = document.createElement("div");
        desc.className = "ach-card-desc";
        desc.textContent = item.desc;
        meta.append(title, desc);
        head.append(icoBox, meta);

        const foot = document.createElement("div");
        foot.className = "ach-card-foot";
        const progWrap = document.createElement("div");
        progWrap.className = "ach-prog-wrap";
        const progText = document.createElement("span");
        progText.className = "ach-prog-text";
        progText.textContent = `${fmt(item.current)} / ${fmt(item.target)}`;
        const progBar = document.createElement("div");
        progBar.className = "ach-progress";
        const progFill = document.createElement("i");
        const pct = item.target > 0 ? Math.min(100, Math.round((item.current / item.target) * 100)) : 0;
        progFill.style.width = `${pct}%`;
        progBar.append(progFill);
        progWrap.append(progText, progBar);
        foot.append(progWrap);

        if (item.unlocked && !item.claimed) {
          const claimBtn = document.createElement("button");
          claimBtn.type = "button";
          claimBtn.className = "ach-claim-btn";
          claimBtn.dataset.command = "pet-achievement-claim";
          claimBtn.dataset.args = item.id;
          claimBtn.textContent = `领 +${item.reward} ◆`;
          claimBtn.addEventListener("click", () => command("pet-achievement-claim", item.id));
          foot.append(claimBtn);
        } else {
          const stTag = document.createElement("span");
          stTag.className = `ach-state-tag${item.claimed ? "" : " is-pending"}`;
          stTag.textContent = item.claimed ? `✓ 已领 +${item.reward}` : `奖励 +${item.reward} ◆`;
          foot.append(stTag);
        }

        card.append(head, foot);
        achWall.append(card);
      }
    }
  }
}

let dexPaintKey = "";
const STAGE_LABELS_ZH = ["蛋", "幼年期 I", "幼年期 II", "成长期", "成熟期", "完全体", "究极体", "超究极体"];
let evoRootId = null;
let evoFocusId = null;
let evoExpanded = new Set();
let evoMode = "all"; // "all" | "visited"
let evoCam = { x: 0, y: 0, scale: 1 };
let evoWorldEl = null;
let evoNodeBoxes = new Map();
let evoPendingCenterId = null;
let evoPaintKey = "";
let evoMatrixTimer = null;
let evoMatrixDrops = [];

const EVO_GLYPHS = "0101◇◈△▽⟐⟁アイウエオカキクケコサシスセソタチツテト";
const EVO_NODE_W = 104;
const EVO_NODE_H = 92;
const EVO_H_GAP = 16;
const EVO_V_GAP = 58;
const EVO_PAD_X = 48;
const EVO_PAD_Y = 34;

function isEvoVisible() {
  const panel = $("panel-evo");
  return Boolean(panel && !panel.hidden);
}

function drawEvoMatrixFrame(step = true) {
  const bg = $("evo-bg-canvas");
  if (!bg) return;
  const rect = bg.parentElement?.getBoundingClientRect();
  const w = Math.max(240, Math.round(rect?.width || 480));
  const h = Math.max(220, Math.round(rect?.height || 420));
  if (bg.width !== w || bg.height !== h) {
    bg.width = w;
    bg.height = h;
    evoMatrixDrops = [];
  }
  const c = bg.getContext("2d");
  if (!c) return;
  const colStep = 12;
  const cols = Math.max(24, Math.floor(w / colStep));
  if (evoMatrixDrops.length !== cols) {
    evoMatrixDrops = Array.from({ length: cols }, (_, i) => {
      const rnd = mulberry32(hashString(`evo-rain:${i}:${cols}`));
      return {
        y: rnd() * (h + 120) - 80,
        speed: (i % 3 === 0 ? 4.2 : 6.8) + rnd() * 4.5,
        tail: 5 + Math.floor(rnd() * 5),
        far: i % 3 === 0,
        gold: i % 7 === 0,
        seed: Math.floor(rnd() * 997),
      };
    });
  }
  c.clearRect(0, 0, w, h);
  c.textAlign = "center";
  for (let i = 0; i < cols; i += 1) {
    const col = evoMatrixDrops[i];
    const x = i * colStep + colStep / 2;
    const stepH = col.far ? 13 : 15;
    c.font = `${col.far ? 10 : 12}px ui-monospace, "JetBrains Mono", Consolas, monospace`;
    const baseIdx = Math.floor(col.y / stepH) + col.seed;
    for (let k = 0; k < col.tail; k += 1) {
      const gy = col.y - k * stepH;
      if (gy < -16 || gy > h + 16) continue;
      const ch = EVO_GLYPHS[(Math.abs(baseIdx - k) + i * 3) % EVO_GLYPHS.length];
      let alpha;
      if (k === 0) alpha = col.far ? 0.24 : 0.56;
      else alpha = (col.far ? 0.14 : 0.30) * (1 - k / col.tail);
      if (col.gold) {
        c.fillStyle = k === 0 ? `rgba(255, 224, 156, ${alpha})` : `rgba(226, 177, 102, ${alpha * 0.85})`;
      } else {
        c.fillStyle = k === 0 ? `rgba(170, 242, 255, ${alpha})` : `rgba(56, 198, 236, ${alpha})`;
      }
      c.fillText(ch, x, gy);
    }
    if (step && motionOK()) {
      col.y += col.speed;
      if (col.y - col.tail * stepH > h + 20) {
        col.y = -10 - (col.seed % 60);
      }
    }
  }
}

function syncEvoMatrixLoop() {
  if (evoMatrixTimer) {
    clearInterval(evoMatrixTimer);
    evoMatrixTimer = null;
  }
  if (!isEvoVisible()) return;
  drawEvoMatrixFrame(false);
  if (motionOK()) {
    evoMatrixTimer = setInterval(() => {
      if (!isEvoVisible()) {
        clearInterval(evoMatrixTimer);
        evoMatrixTimer = null;
        return;
      }
      drawEvoMatrixFrame(true);
    }, 90);
  }
}

function applyEvoCam() {
  if (!evoWorldEl) return;
  evoWorldEl.style.transform = `translate(${evoCam.x}px, ${evoCam.y}px) scale(${evoCam.scale})`;
}

function centerEvoOn(nodeId) {
  const treeEl = $("evo-tree");
  const box = evoNodeBoxes.get(nodeId) || evoNodeBoxes.get(evoRootId);
  if (!treeEl || !box) return;
  const r = treeEl.getBoundingClientRect();
  const vw = r.width || 440;
  const vh = r.height || 340;
  evoCam.x = Math.round(vw / 2 - box.cx * evoCam.scale);
  evoCam.y = Math.round(Math.min(72, vh * 0.22) - box.y * evoCam.scale);
  applyEvoCam();
}

function activateTab(tab) {
  document.querySelectorAll(".tab-btn").forEach((b) => {
    const active = b.dataset.tab === tab;
    b.classList.toggle("active", active);
    b.setAttribute("aria-selected", active ? "true" : "false");
  });
  document.querySelectorAll(".tab-panel").forEach((panel) => {
    panel.hidden = panel.id !== `panel-${tab}`;
  });
  syncEvoMatrixLoop();
  if (tab === "evo" && lastState) {
    evoPaintKey = "";
    paintEvoTree(lastState);
  }
}

function focusEvoNode(nodeId, { openTab = false, reRoot = false } = {}) {
  if (!nodeId) return;
  evoFocusId = nodeId;
  if (reRoot || !evoRootId) {
    evoRootId = nodeId;
    evoExpanded = new Set([nodeId]);
    evoPendingCenterId = nodeId;
  }
  evoPaintKey = "";
  if (openTab) activateTab("evo");
  if (lastState) paintEvoTree(lastState);
}

function makeSpriteImg(item, sizeClass) {
  const wrap = document.createElement("span");
  wrap.className = `evo-sprite-box ${sizeClass}${item.viewable ? "" : " is-silhouette"}`;
  const fallback = document.createElement("span");
  fallback.className = "evo-sprite-fallback";
  fallback.textContent = item.stage === 0 ? "蛋" : item.viewable ? (item.nameEn || "?").slice(0, 2) : "?";
  if (item.spriteDir) {
    const img = document.createElement("img");
    img.src = `/sprites/${encodeURIComponent(item.spriteDir)}/0.png`;
    img.loading = "lazy";
    img.decoding = "async";
    img.alt = item.stage === 0 ? "数码蛋" : item.nameEn;
    img.className = "evo-sprite-img";
    img.addEventListener("error", () => {
      img.hidden = true;
      fallback.hidden = false;
    });
    fallback.hidden = true;
    wrap.append(img, fallback);
  } else {
    wrap.append(fallback);
  }
  return wrap;
}

function sortEvoNodes(list, engineId) {
  return [...list].sort((a, b) => {
    const rank = (x) => (x.id === engineId ? 0 : x.unlocked ? 1 : x.viewable ? 2 : 3);
    return rank(a) - rank(b) || a.stage - b.stage || a.id.localeCompare(b.id);
  });
}

function buildEvoTreeModel(byId, rootId, engineId) {
  const build = (id, pathKey, ancestors, depth) => {
    const data = byId.get(id);
    if (!data) return null;
    const allNext = sortEvoNodes(
      (data.next || []).filter((cid) => !ancestors.has(cid)).map((cid) => byId.get(cid)).filter(Boolean),
      engineId,
    );
    const visibleNext = evoMode === "visited" ? allNext.filter((n) => n.viewable) : allNext;
    const expanded = evoExpanded.has(pathKey) && depth < 7;
    const children = [];
    if (expanded) {
      const nextAnc = new Set(ancestors);
      nextAnc.add(id);
      for (const child of visibleNext) {
        const sub = build(child.id, `${pathKey}>${child.id}`, nextAnc, depth + 1);
        if (sub) children.push(sub);
      }
    }
    const width = children.length
      ? children.reduce((sum, c) => sum + c.width, 0) + EVO_H_GAP * (children.length - 1)
      : EVO_NODE_W;
    return {
      data,
      pathKey,
      depth,
      expanded,
      branchCount: visibleNext.length,
      children,
      width,
      cx: 0,
      y: 0,
    };
  };
  const root = build(rootId, rootId, new Set([rootId]), 0);
  if (!root) return null;
  let maxDepth = 0;
  const assign = (node, leftX) => {
    node.cx = leftX + node.width / 2;
    node.y = EVO_PAD_Y + node.depth * (EVO_NODE_H + EVO_V_GAP);
    if (node.depth > maxDepth) maxDepth = node.depth;
    let cursor = leftX;
    for (const child of node.children) {
      assign(child, cursor);
      cursor += child.width + EVO_H_GAP;
    }
  };
  assign(root, EVO_PAD_X);
  return {
    root,
    totalW: Math.max(EVO_NODE_W + EVO_PAD_X * 2, root.width + EVO_PAD_X * 2),
    totalH: EVO_PAD_Y * 2 + (maxDepth + 1) * EVO_NODE_H + maxDepth * EVO_V_GAP,
  };
}

function renderEvoHud(hudEl, focus, engineId, idleEggs, bondLock = null, s = null) {
  hudEl.replaceChildren();
  const card = document.createElement("div");
  card.className = `evo-focus-card${focus.viewable ? "" : " is-locked"}`;
  const portrait = makeSpriteImg(focus, "evo-sprite-lg");
  const body = document.createElement("div");
  body.className = "evo-focus-body";
  const topRow = document.createElement("div");
  topRow.className = "evo-focus-top";
  const title = document.createElement("b");
  title.className = "evo-focus-name";
  title.textContent = focus.stage === 0 ? "????（数码蛋）" : focus.nameEn;
  const attr = document.createElement("span");
  attr.className = `evo-attr evo-attr--${focus.attribute || "none"}`;
  attr.textContent = focus.attributeLabel || "无属性";
  const ownBadge = document.createElement("span");
  ownBadge.className = "evo-own-badge";
  ownBadge.textContent =
    focus.id === engineId
      ? "出战中"
      : focus.unlocked
        ? focus.owned > 1
          ? `背包中 ×${focus.owned}`
          : "背包中"
        : focus.viewable
          ? "曾持有"
          : "未拥有";
  topRow.append(title, attr, ownBadge);

  const meta = document.createElement("div");
  meta.className = "evo-focus-meta";
  meta.textContent =
    focus.stage === 0
      ? "编号 0-0000 · stage 0 · 蛋"
      : `${focus.nameJp} · ${focus.id} · ${STAGE_LABELS_ZH[focus.stage] ?? `stage ${focus.stage}`}`;

  const actions = document.createElement("div");
  actions.className = "evo-focus-actions";
  if (focus.id !== evoRootId) {
    const rootBtn = document.createElement("button");
    rootBtn.type = "button";
    rootBtn.className = "evo-hud-btn";
    rootBtn.append(svgIcon("evo", "ui-ico"), "以此为根");
    rootBtn.title = "从这只开始向下展开多叉树";
    rootBtn.addEventListener("click", () => focusEvoNode(focus.id, { reRoot: true }));
    actions.append(rootBtn);
  }
  if (focus.viewable) {
    const viewBtn = document.createElement("button");
    viewBtn.type = "button";
    viewBtn.dataset.command = "pet-display";
    viewBtn.dataset.args = focus.id;
    viewBtn.append(svgIcon("eye", "ui-ico"), focus.current && focus.id !== engineId ? "切回当前" : "显示这只");
    viewBtn.addEventListener("click", () => command("pet-display", focus.id));
    actions.append(viewBtn);
  }
  if (focus.unlocked && focus.id !== engineId) {
    const pinBtn = document.createElement("button");
    pinBtn.type = "button";
    pinBtn.dataset.command = "pet-pin";
    pinBtn.dataset.args = focus.id;
    pinBtn.append(svgIcon("pin", "ui-ico"), "设为出战");
    pinBtn.addEventListener("click", () => command("pet-pin", focus.id));
    actions.append(pinBtn);
  }
  if (focus.redeemCost) {
    if (focus.viewable) {
      const redeemBtn = document.createElement("button");
      redeemBtn.type = "button";
      redeemBtn.className = "evo-redeem-btn";
      redeemBtn.dataset.command = "pet-redeem-egg";
      redeemBtn.dataset.args = focus.id;
      const cost = focus.redeemCost;
      if (idleEggs < cost) {
        redeemBtn.disabled = true;
        redeemBtn.append(svgIcon("egg", "ui-ico"), `需 ${cost} 蛋（余 ${idleEggs}）`);
        redeemBtn.title = "背包中闲置的 0-001 蛋不足；正在出战孵化的蛋受保护不会被消耗。";
      } else {
        redeemBtn.append(svgIcon("egg", "ui-ico"), `用 ${cost} 蛋召回`);
        redeemBtn.title = `消耗 ${cost} 颗闲置蛋，将 ${focus.nameEn} 作为新伙伴放回背包（不顶替当前出战）。`;
        redeemBtn.addEventListener("click", () => {
          if (armedConfirm?.btn === redeemBtn && armedConfirm.step === 1) {
            disarmConfirm();
            command("pet-redeem-egg", focus.id);
            return;
          }
          disarmConfirm();
          armedConfirm = { btn: redeemBtn, step: 1, prevText: redeemBtn.textContent };
          redeemBtn.dataset.armed = "1";
          redeemBtn.textContent = `再点确认：耗 ${cost} 蛋`;
          say(`再点一次确认：消耗 ${cost} 颗闲置蛋，将 ${focus.nameEn} 放回背包（不改当前出战）。`);
        });
      }
      actions.append(redeemBtn);
    } else {
      const hint = document.createElement("span");
      hint.className = "evo-hud-hint";
      hint.textContent = `进化解锁后可用 ${focus.redeemCost} 颗闲置蛋召回`;
      actions.append(hint);
    }
  }
  // 定向进化（羁绊锁定）：读出战伙伴的真实亲密与状态，并给出清晰说明与操作入口
  const engineDex = s ? (Array.isArray(s.dex) ? s.dex.find((d) => d.id === engineId) : null) : null;
  const engineStats = s?.partner?.displayingOther ? engineDex?.careSummary?.stats : s?.care?.state;
  const engineBond = Math.round((engineStats?.bond ?? engineDex?.careSummary?.stats?.bond) ?? 0);
  const engineBadCond = Boolean(
    engineStats &&
      (engineStats.satiety < 25 || engineStats.mood < 25 || engineStats.energy < 25 || engineStats.hygiene < 25),
  );
  const isDirectBranch =
    engineId && focus.id !== engineId && (engineDex?.next ?? []).includes(focus.id);
  const lockedOnThis = bondLock?.targetNodeId === focus.id;
  if (isDirectBranch || lockedOnThis) {
    const fragments = s?.collection?.fragments ?? 0;
    const lockBtn = document.createElement("button");
    lockBtn.type = "button";
    lockBtn.className = "evo-hud-btn evo-bond-btn";
    if (lockedOnThis) {
      lockBtn.append(svgIcon("pin", "ui-ico"), "取消定向锁定");
      lockBtn.dataset.tip = "取消本次定向进化锁定（已消耗的 25 碎片不退还，亲密度未扣除）。";
      lockBtn.addEventListener("click", () => command("pet-bond-unlock"));
      actions.append(lockBtn);
      const tag = document.createElement("span");
      tag.className = "evo-bond-tag";
      tag.textContent = "🔒 已锁定定向 · 试炼必胜";
      tag.dataset.tip = "下一次进化试炼必定获胜（绝不失败），并 100% 沿着这条羁绊路线进化。";
      actions.append(tag);
    } else if (isDirectBranch) {
      const ok = engineBond >= 50 && !engineBadCond && fragments >= 25;
      lockBtn.disabled = !ok;
      if (engineBond < 50) {
        lockBtn.append(svgIcon("pin", "ui-ico"), `定向进化（亲密 ${engineBond}/50）`);
        lockBtn.dataset.tip = `定向进化说明：出战宠亲密达到 50 且状态良好时，花 25 碎片即可锁定此分支；下一次试炼必定获胜且 100% 进化成 ${focus.nameEn}，进化成功后扣 25 亲密。`;
      } else if (engineBadCond) {
        lockBtn.append(svgIcon("pin", "ui-ico"), "定向进化（需先照顾好）");
        lockBtn.dataset.tip = "出战宠当前有状态低于 25（饱食/心情/精力/清洁），先照顾恢复后再锁定定向进化。";
      } else if (fragments < 25) {
        lockBtn.append(svgIcon("pin", "ui-ico"), `定向进化（碎片 ${fragments}/25）`);
        lockBtn.dataset.tip = `锁定定向进化需要 25 个数据碎片（当前 ${fragments} 个），去探险或完成每日目标可获取碎片。`;
      } else {
        lockBtn.append(svgIcon("pin", "ui-ico"), "🔒 锁定定向进化（25 碎片）");
        lockBtn.dataset.tip = `消耗 25 碎片锁定此分支：下一次进化试炼必定获胜（绝不失败）并 100% 定向进化为 ${focus.nameEn}，进化成功后扣 25 亲密。`;
        lockBtn.addEventListener("click", () => command("pet-bond-lock", focus.id));
      }
      actions.append(lockBtn);
    }

    const guide = document.createElement("div");
    guide.className = `evo-bond-guide${lockedOnThis ? " is-locked" : ""}`;
    const gHead = document.createElement("div");
    gHead.className = "evo-bond-guide-head";
    const gTitle = document.createElement("span");
    gTitle.className = "evo-bond-guide-title";
    gTitle.textContent = "✨ 羁绊定向进化";
    const gState = document.createElement("span");
    gState.className = "evo-bond-guide-state";
    gState.textContent = lockedOnThis
      ? "已激活 · 试炼必胜"
      : engineBond < 50
        ? `还差 ${50 - engineBond} 亲密`
        : engineBadCond
          ? "需先照顾状态"
          : fragments < 25
            ? `还差 ${25 - fragments} 碎片`
            : "条件已满足 · 可锁定";
    gHead.append(gTitle, gState);
    const gDesc = document.createElement("div");
    gDesc.className = "evo-bond-guide-desc";
    gDesc.textContent =
      "出战宠亲密 ≥ 50 且状态良好时，花 25 碎片锁定此分支 → 下次进化试炼必定获胜（绝不失败），100% 定向进化成此形态，进化成功后扣 25 亲密。";
    guide.append(gHead, gDesc);
    body.append(topRow, meta, actions, guide);
  } else {
    body.append(topRow, meta, actions);
  }
  card.append(portrait, body);
  hudEl.append(card);
}

function bindEvoPanZoom() {
  const treeEl = $("evo-tree");
  if (!treeEl || treeEl.dataset.panBound === "1") return;
  treeEl.dataset.panBound = "1";
  let pan = null;
  treeEl.addEventListener("pointerdown", (e) => {
    if (e.target.closest("button")) return;
    pan = { x: e.clientX, y: e.clientY, cx: evoCam.x, cy: evoCam.y };
    treeEl.classList.add("is-dragging");
    try { treeEl.setPointerCapture(e.pointerId); } catch {}
  });
  treeEl.addEventListener("pointermove", (e) => {
    if (!pan) return;
    evoCam.x = pan.cx + (e.clientX - pan.x);
    evoCam.y = pan.cy + (e.clientY - pan.y);
    applyEvoCam();
  });
  const endPan = () => {
    pan = null;
    treeEl.classList.remove("is-dragging");
  };
  treeEl.addEventListener("pointerup", endPan);
  treeEl.addEventListener("pointercancel", endPan);
  treeEl.addEventListener("wheel", (e) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.1 : 0.9;
    const next = Math.max(0.45, Math.min(1.6, evoCam.scale * factor));
    const rect = treeEl.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    evoCam.x = mx - ((mx - evoCam.x) / evoCam.scale) * next;
    evoCam.y = my - ((my - evoCam.y) / evoCam.scale) * next;
    evoCam.scale = next;
    applyEvoCam();
  }, { passive: false });
}

function paintEvoTree(s) {
  const treeEl = $("evo-tree");
  const navEl = $("evo-nav");
  const hudEl = $("evo-hud");
  const eggEl = $("evo-egg-count");
  if (!treeEl || !navEl || !hudEl) return;
  bindEvoPanZoom();
  const dex = s.ok && Array.isArray(s.dex) ? s.dex : [];
  const idleEggs = s.ok ? s.idleEggs ?? 0 : 0;
  const bondLock = s.ok ? s.bondLock ?? null : null;
  if (eggEl) {
    eggEl.replaceChildren(svgIcon("egg", "ui-ico"), `${idleEggs} 颗闲置蛋`);
    eggEl.classList.toggle("has-eggs", idleEggs > 0);
  }
  if (!dex.length) {
    treeEl.replaceChildren();
    navEl.replaceChildren();
    hudEl.replaceChildren();
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = "等待读取进化图鉴…";
    treeEl.append(empty);
    return;
  }
  const byId = new Map(dex.map((d) => [d.id, d]));
  const engineId = s.partner?.engineNode?.id ?? null;
  const engineDex = engineId ? byId.get(engineId) : null;
  const engineStats = s.partner?.displayingOther ? engineDex?.careSummary?.stats : s.care?.state;
  const engineBond = Math.round((engineStats?.bond ?? engineDex?.careSummary?.stats?.bond) ?? 0);

  if (eggEl) {
    let bondPill = $("evo-bond-pill");
    if (!bondPill && eggEl.parentElement) {
      bondPill = document.createElement("button");
      bondPill.type = "button";
      bondPill.id = "evo-bond-pill";
      bondPill.className = "evo-bond-pill";
      bondPill.addEventListener("click", () => {
        const target = lastState?.bondLock?.targetNodeId;
        if (target) focusEvoNode(target, { reRoot: false });
        else if (engineId) focusEvoNode(engineId, { reRoot: true });
      });
      eggEl.before(bondPill);
    }
    if (bondPill) {
      bondPill.classList.toggle("is-locked", Boolean(bondLock?.targetNodeId));
      bondPill.classList.toggle("is-ready", !bondLock?.targetNodeId && engineBond >= 50);
      if (bondLock?.targetNodeId) {
        bondPill.replaceChildren(svgIcon("pet", "ui-ico"), `🔒 定向 → ${bondLock.targetNameEn}`);
        bondPill.dataset.tip = `已锁定定向进化目标「${bondLock.targetNameEn}」：下次进化试炼必定获胜（绝不失败），进化成功后扣 25 亲密；点击定位目标。`;
      } else {
        bondPill.replaceChildren(svgIcon("pet", "ui-ico"), `♥ 羁绊 ${engineBond}/50`);
        bondPill.dataset.tip =
          "定向进化指南：出战宠亲密 ≥ 50 且状态良好时，点选它的下一阶进化分支并花 25 碎片即可锁定——下次试炼必定获胜且 100% 定向进化（进化后扣 25 亲密）。";
      }
    }
  }

  const activeId = s.partner?.node?.id || s.partner?.engineNode?.id || "0-001";
  if (!evoRootId || !byId.has(evoRootId)) {
    evoRootId = byId.has(activeId) ? activeId : dex[0].id;
    evoExpanded = new Set([evoRootId]);
    evoPendingCenterId = evoRootId;
  }
  if (!evoFocusId || !byId.has(evoFocusId)) {
    evoFocusId = evoRootId;
  }
  const rootNode = byId.get(evoRootId);
  const focus = byId.get(evoFocusId);
  const redeemArmed = armedConfirm?.btn?.dataset?.command === "pet-redeem-egg" && armedConfirm?.btn?.dataset?.args === focus.id;
  const expandedSig = [...evoExpanded].sort().join(",");
  const key = JSON.stringify([
    evoRootId,
    focus.id,
    evoMode,
    expandedSig,
    idleEggs,
    engineId,
    s.partner?.node?.id ?? null,
    focus.unlocked,
    focus.viewable,
    focus.owned,
    redeemArmed ? 1 : 0,
    bondLock?.targetNodeId ?? null,
    engineBond,
    s.collection?.fragments ?? 0,
  ]);
  if (key === evoPaintKey) return;
  evoPaintKey = key;

  // 顶部工具栏：模式切换 + 图标起步键 + 缩放 + 上溯前置
  navEl.replaceChildren();
  const modeBtn = document.createElement("button");
  modeBtn.type = "button";
  modeBtn.className = `evo-tool-btn${evoMode === "visited" ? " is-on" : ""}`;
  modeBtn.textContent = evoMode === "visited" ? "已走脉络" : "全部路线";
  modeBtn.dataset.tip = "切换显示全部进化分支或仅显示已解锁脉络";
  modeBtn.addEventListener("click", () => {
    evoMode = evoMode === "all" ? "visited" : "all";
    evoPaintKey = "";
    evoPendingCenterId = evoRootId;
    paintEvoTree(s);
  });
  const curBtn = document.createElement("button");
  curBtn.type = "button";
  curBtn.className = "evo-tool-btn evo-tool-ico";
  curBtn.ariaLabel = "当前宠";
  curBtn.dataset.tip = "从当前展示/出战伙伴展开";
  curBtn.append(svgIcon("pin", "ui-ico"));
  curBtn.addEventListener("click", () => focusEvoNode(activeId, { reRoot: true }));

  const eggRootBtn = document.createElement("button");
  eggRootBtn.type = "button";
  eggRootBtn.className = "evo-tool-btn evo-tool-ico";
  eggRootBtn.ariaLabel = "数码蛋";
  eggRootBtn.dataset.tip = "从 0-001 数码蛋根部展开";
  eggRootBtn.append(svgIcon("egg", "ui-ico"));
  eggRootBtn.addEventListener("click", () => focusEvoNode("0-001", { reRoot: true }));

  const zoomOutBtn = document.createElement("button");
  zoomOutBtn.type = "button";
  zoomOutBtn.className = "evo-tool-btn evo-tool-ico";
  zoomOutBtn.ariaLabel = "缩小";
  zoomOutBtn.dataset.tip = "缩小画布";
  zoomOutBtn.append(svgIcon("minus", "ui-ico"));
  zoomOutBtn.addEventListener("click", () => {
    evoCam.scale = Math.max(0.45, +(evoCam.scale * 0.85).toFixed(2));
    applyEvoCam();
  });

  const zoomInBtn = document.createElement("button");
  zoomInBtn.type = "button";
  zoomInBtn.className = "evo-tool-btn evo-tool-ico";
  zoomInBtn.ariaLabel = "放大";
  zoomInBtn.dataset.tip = "放大画布";
  zoomInBtn.append(svgIcon("plus", "ui-ico"));
  zoomInBtn.addEventListener("click", () => {
    evoCam.scale = Math.min(1.6, +(evoCam.scale * 1.15).toFixed(2));
    applyEvoCam();
  });

  const centerBtn = document.createElement("button");
  centerBtn.type = "button";
  centerBtn.className = "evo-tool-btn evo-tool-ico";
  centerBtn.ariaLabel = "居中";
  centerBtn.dataset.tip = "居中重置视图";
  centerBtn.append(svgIcon("center", "ui-ico"));
  centerBtn.addEventListener("click", () => {
    evoCam.scale = 1;
    centerEvoOn(evoFocusId || evoRootId);
  });

  navEl.append(modeBtn, curBtn, eggRootBtn, zoomOutBtn, zoomInBtn, centerBtn);

  // 若根节点有前置进化源，在工具栏后补一组快捷上溯芯片
  const prevRoots = sortEvoNodes((rootNode.prev || []).map((id) => byId.get(id)).filter(Boolean), engineId).slice(0, 4);
  if (prevRoots.length) {
    const upWrap = document.createElement("div");
    upWrap.className = "evo-up-strip";
    const label = document.createElement("span");
    label.className = "evo-up-label";
    label.textContent = "↑ 上溯:";
    upWrap.append(label);
    for (const pr of prevRoots) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = `evo-crumb${pr.viewable ? "" : " is-dim"}`;
      chip.textContent = pr.stage === 0 ? "数码蛋" : pr.nameEn;
      chip.title = `向上回到 ${pr.nameEn} 并向下保留当前分支`;
      chip.addEventListener("click", () => {
        const oldRoot = evoRootId;
        evoRootId = pr.id;
        evoFocusId = pr.id;
        evoExpanded.add(pr.id);
        // 把从新根到旧根之间的展开态接上
        const shifted = new Set([pr.id]);
        for (const k of evoExpanded) {
          if (k === oldRoot || k.startsWith(`${oldRoot}>`)) shifted.add(`${pr.id}>${k}`);
          else shifted.add(k);
        }
        evoExpanded = shifted;
        evoPendingCenterId = pr.id;
        evoPaintKey = "";
        paintEvoTree(s);
      });
      upWrap.append(chip);
    }
    navEl.append(upWrap);
  }

  // 构建纵向树模型与坐标
  const model = buildEvoTreeModel(byId, evoRootId, engineId);
  treeEl.replaceChildren();
  evoNodeBoxes = new Map();
  if (!model) return;

  const world = document.createElement("div");
  world.className = "evo-world";
  world.style.width = `${model.totalW}px`;
  world.style.height = `${model.totalH}px`;
  evoWorldEl = world;

  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "evo-svg");
  svg.setAttribute("width", String(model.totalW));
  svg.setAttribute("height", String(model.totalH));

  const renderSubtree = (tNode) => {
    const d = tNode.data;
    evoNodeBoxes.set(d.id, { cx: tNode.cx, y: tNode.y });
    const bondLockedOn = bondLock?.targetNodeId === d.id;
    if (tNode.children.length) {
      const px = Math.round(tNode.cx);
      const y1 = Math.round(tNode.y + EVO_NODE_H);
      const y2 = Math.round(tNode.children[0].y);
      const busY = Math.round(y1 + (y2 - y1) * 0.46);
      const hasLitChild = tNode.children.some((c) => d.viewable && c.data.viewable);
      const hasGoldChild = tNode.children.some(
        (c) =>
          (d.id === engineId && bondLock?.targetNodeId === c.data.id) ||
          (d.viewable && c.data.viewable && (d.id === evoFocusId || c.data.id === evoFocusId)),
      );
      const stemCls = hasGoldChild ? "evo-edge--gold" : hasLitChild ? "evo-edge--lit" : "evo-edge--dim";
      if (hasGoldChild || hasLitChild) {
        const stemGlow = document.createElementNS(SVG_NS, "path");
        stemGlow.setAttribute("d", `M ${px} ${y1} L ${px} ${busY}`);
        stemGlow.setAttribute("class", `evo-edge-glow ${stemCls}`);
        svg.append(stemGlow);
      }
      const stem = document.createElementNS(SVG_NS, "path");
      stem.setAttribute("d", `M ${px} ${y1} L ${px} ${busY}`);
      stem.setAttribute("class", `evo-edge ${stemCls}`);
      svg.append(stem);

      // 总线分流菱形节点
      if (tNode.children.length > 1) {
        const junc = document.createElementNS(SVG_NS, "polygon");
        junc.setAttribute("points", `${px},${busY - 4} ${px + 4},${busY} ${px},${busY + 4} ${px - 4},${busY}`);
        junc.setAttribute("class", `evo-junction ${stemCls}`);
        svg.append(junc);
      }

      for (const child of tNode.children) {
        const cx = Math.round(child.cx);
        const cy = Math.round(child.y);
        const dx = cx - px;
        let pathD;
        if (Math.abs(dx) <= 2) {
          pathD = `M ${px} ${busY} L ${cx} ${cy}`;
        } else {
          const dir = dx > 0 ? 1 : -1;
          const cham = Math.min(10, Math.abs(dx) / 2, Math.max(4, cy - busY - 6));
          pathD = `M ${px} ${busY} L ${cx - dir * cham} ${busY} L ${cx} ${busY + cham} L ${cx} ${cy}`;
        }
        const isBondEdge = d.id === engineId && bondLock?.targetNodeId === child.data.id;
        const bothViewable = d.viewable && child.data.viewable;
        const isFocusLink = d.id === evoFocusId || child.data.id === evoFocusId;
        const tone = isBondEdge || (bothViewable && isFocusLink) ? "evo-edge--gold" : bothViewable ? "evo-edge--lit" : "evo-edge--dim";
        if (bothViewable || isBondEdge) {
          const glow = document.createElementNS(SVG_NS, "path");
          glow.setAttribute("d", pathD);
          glow.setAttribute("class", `evo-edge-glow ${tone}`);
          svg.append(glow);
        }
        const path = document.createElementNS(SVG_NS, "path");
        path.setAttribute("d", pathD);
        path.setAttribute("class", `evo-edge ${tone}${bothViewable || isBondEdge ? " evo-edge-pulse" : ""}`);
        svg.append(path);

        const port = document.createElementNS(SVG_NS, "circle");
        port.setAttribute("cx", String(cx));
        port.setAttribute("cy", String(cy - 1));
        port.setAttribute("r", bothViewable || isBondEdge ? "2.8" : "2");
        port.setAttribute("class", `evo-port ${tone}`);
        svg.append(port);
      }
    }

    const card = document.createElement("div");
    const cls = [
      "evo-node",
      d.id === engineId ? "is-engine" : d.unlocked ? "is-unlocked" : d.viewable ? "is-visited" : "is-locked",
      d.id === evoFocusId ? "is-selected" : "",
      bondLock?.targetNodeId === d.id ? "is-bond-locked" : "",
    ]
      .filter(Boolean)
      .join(" ");
    card.className = cls;
    card.style.left = `${Math.round(tNode.cx - EVO_NODE_W / 2)}px`;
    card.style.top = `${Math.round(tNode.y)}px`;
    card.style.width = `${EVO_NODE_W}px`;
    card.style.height = `${EVO_NODE_H}px`;

    const hit = document.createElement("button");
    hit.type = "button";
    hit.className = "evo-node-btn";
    hit.dataset.tip = `${d.stage === 0 ? "数码蛋" : d.nameEn} · ${d.id} · ${STAGE_LABELS_ZH[d.stage] ?? ""}`;
    hit.addEventListener("click", () => {
      evoFocusId = d.id;
      evoPaintKey = "";
      paintEvoTree(s);
    });
    const thumb = makeSpriteImg(d, "evo-sprite-holo");
    const name = document.createElement("span");
    name.className = "evo-node-name";
    name.textContent = d.stage === 0 ? "数码蛋" : d.nameEn;
    const sub = document.createElement("span");
    sub.className = "evo-node-sub";
    sub.textContent =
      bondLock?.targetNodeId === d.id
        ? "🔒 羁绊锁定"
        : d.id === engineId
          ? "出战中"
          : d.unlocked
            ? `背包×${Math.max(1, d.owned || 1)}`
            : d.viewable
              ? "曾持有"
              : STAGE_LABELS_ZH[d.stage] ?? `S${d.stage}`;
    hit.append(thumb, name, sub);
    card.append(hit);

    if (tNode.branchCount > 0) {
      const bud = document.createElement("button");
      bud.type = "button";
      bud.className = `evo-bud${tNode.expanded ? " is-open" : ""}`;
      bud.textContent = tNode.expanded ? "−" : `+${tNode.branchCount}`;
      bud.dataset.tip = tNode.expanded ? "收起下级分支" : `展开 ${tNode.branchCount} 条进化分支`;
      bud.addEventListener("click", (e) => {
        e.stopPropagation();
        if (evoExpanded.has(tNode.pathKey)) evoExpanded.delete(tNode.pathKey);
        else evoExpanded.add(tNode.pathKey);
        evoFocusId = d.id;
        evoPaintKey = "";
        paintEvoTree(s);
      });
      card.append(bud);
    }

    world.append(card);
    for (const child of tNode.children) renderSubtree(child);
  };

  world.append(svg);
  renderSubtree(model.root);
  treeEl.append(world);

  renderEvoHud(hudEl, focus, engineId, idleEggs, bondLock, s);

  if (evoPendingCenterId) {
    const cid = evoPendingCenterId;
    evoPendingCenterId = null;
    requestAnimationFrame(() => centerEvoOn(cid));
  } else {
    applyEvoCam();
  }
  syncEvoMatrixLoop();
}

function paintDex(s) {
  const grid = $("dex-grid");
  if (!grid) return;
  const query = ($("dex-search")?.value || "").trim().toLowerCase();
  const filter = $("dex-filter")?.value || "unlocked";
  const items = (s.ok && Array.isArray(s.dex) ? s.dex : []).filter((item) => {
    if (filter === "unlocked" && !item.unlocked) return false;
    // 「查看已解锁」= 所有能点开看的：背包里的 + 曾持有不占背包的。
    // 不能只留"曾持有"那一半 —— 全宠物获取之后背包里全有，那一栏就空了。
    if (filter === "visited" && !item.viewable) return false;
    if (filter === "locked" && item.viewable) return false;
    if (!query) return true;
    return [item.id, item.nameEn, item.nameJp].some((v) => String(v || "").toLowerCase().includes(query));
  });
  // 卡片上的「当前宠物 / 展示中」跟着出战伙伴变，重绘 key 必须带上 engineNode
  const allDex = s.ok && Array.isArray(s.dex) ? s.dex : [];
  const viewableCount = allDex.filter((i) => i.viewable).length;
  const countEl = $("dex-count");
  const ownedTotal = allDex.reduce((sum, i) => sum + (i.unlocked ? i.owned ?? 0 : 0), 0);
  if (countEl) {
    countEl.textContent = `当前 ${items.length} 张 · 可展示 ${viewableCount} / 共 ${allDex.length} · 持有 ${ownedTotal} 只`;
  }
  const key = JSON.stringify([
    query,
    filter,
    Boolean(s?.frozen),
    s.partner?.engineNode?.id ?? null,
    items.map((i) => [
      i.id,
      i.unlocked,
      i.viewable,
      i.current,
      i.owned,
      Boolean(i.frozen),
      i.careSummary?.lowStats?.join(",") ?? "",
      i.careSummary?.statuses?.map((st) => st.id).join(",") ?? "",
      i.careSummary?.moodLabel ?? "",
      i.expeditionStatus ?? "",
    ]),
  ]);
  if (key === dexPaintKey) return;
  dexPaintKey = key;
  grid.replaceChildren();
  if (!items.length) {
    const empty = document.createElement("div");
    empty.className = "empty";
    // 空的时候说清为什么空，别让人以为坏了
    empty.textContent =
      filter === "locked"
        ? "图鉴里的每一只都已经在你背包里了。"
        : filter === "visited"
          ? "还没有能看的形态 —— 先养一只，或在「全部图鉴」里翻翻。"
          : "没有匹配的图鉴。";
    grid.append(empty);
    return;
  }
  for (const item of items) {
    const card = document.createElement("div");
    const isEngine = Boolean(s.partner?.engineNode?.id === item.id);
    const stateClass = item.unlocked ? "" : item.viewable ? " visited" : " locked";
    card.className = `dex-card${stateClass}${item.current ? " current" : ""}${isEngine ? " is-engine" : ""}`;
    const isEggCard = item.stage === 0;
    const head = document.createElement("div");
    head.className = "dex-card-head";
    const thumb = makeSpriteImg(item, "dex-sprite");
    const info = document.createElement("div");
    info.className = "dex-card-info";
    const title = document.createElement("b");
    title.textContent = isEggCard ? "????" : item.nameEn;
    // 同一物种持有多个（例如两颗蛋）：图鉴合并成一条，但把数量标出来
    if (item.owned > 1) {
      const xN = document.createElement("span");
      xN.className = "dex-owned";
      xN.textContent = `×${item.owned}`;
      title.append(" ", xN);
    }
    const jp = document.createElement("span");
    jp.className = "muted small";
    // 蛋不暴露图鉴名和真实 id，统一 0-0000
    jp.textContent = isEggCard
      ? "编号 0-0000 · stage 0 · 蛋"
      : `${item.nameJp} · ${item.id} · stage ${item.stage}`;
    info.append(title, jp);
    head.append(thumb, info);
    if (!item.viewable) {
      const status = document.createElement("span");
      status.className = "dex-status";
      status.textContent = "未拥有";
      const row = document.createElement("div");
      row.className = "dex-card-actions";
      const treeBtn = document.createElement("button");
      treeBtn.type = "button";
      treeBtn.className = "dex-tree-btn";
      treeBtn.append(svgIcon("evo", "ui-ico"), "进化树");
      treeBtn.title = "在进化树中查看这只的前置与后续路线";
      treeBtn.addEventListener("click", () => focusEvoNode(item.id, { openTab: true, reRoot: true }));
      row.append(treeBtn);
      card.append(head, status, row);
      grid.append(card);
      continue;
    }
    if (!item.unlocked) {
      // 曾经持有过：能看，但不占背包
      const status = document.createElement("span");
      status.className = "dex-status";
      status.textContent = "曾持有 · 可展示";
      const row = document.createElement("div");
      row.className = "dex-card-actions";
      const viewBtn = document.createElement("button");
      viewBtn.type = "button";
      viewBtn.dataset.command = "pet-display";
      viewBtn.dataset.args = item.id;
      viewBtn.textContent = item.current ? "切回当前伙伴" : "显示这只";
      viewBtn.title = "曾经养过这只，可以切出来看看；它不占背包。";
      viewBtn.addEventListener("click", () => command("pet-display", item.id));
      const treeBtn = document.createElement("button");
      treeBtn.type = "button";
      treeBtn.className = "dex-tree-btn";
      treeBtn.append(svgIcon("evo", "ui-ico"), "进化树");
      treeBtn.title = item.redeemCost ? `查看进化树 / 用 ${item.redeemCost} 颗蛋召回` : "查看进化树";
      treeBtn.addEventListener("click", () => focusEvoNode(item.id, { openTab: true, reRoot: true }));
      row.append(viewBtn, treeBtn);
      card.append(head, status, row);
      grid.append(card);
      continue;
    }

    const metaRow = document.createElement("div");
    metaRow.className = "dex-meta-row";
    const mkChip = (text, cls, tip = "") => {
      const sp = document.createElement("span");
      sp.className = `dex-chip${cls ? ` ${cls}` : ""}`;
      sp.textContent = text;
      if (tip) sp.dataset.tip = tip;
      return sp;
    };

    if (isEngine) {
      metaRow.append(mkChip("出战中", "is-engine-tag", "正在吸收 token 经验的主力伙伴"));
    } else if (item.current) {
      metaRow.append(mkChip("展示中", "is-shown", "当前正展示在栖息地与状态面板上"));
    } else {
      metaRow.append(mkChip("背包中", "is-role"));
    }

    if (item.frozen) {
      metaRow.append(mkChip("❄ 冻结", "is-frozen", "已冻结生长 · 暂停吸收 token 经验"));
    }

    if (item.careSummary) {
      const st = item.careSummary.stats;
      const xp = item.careSummary.xpMultiplier ?? 1;
      const xpNote = xp !== 1 ? ` · 经验 ×${xp}` : "";
      const statsTip = `心情「${item.careSummary.moodLabel}」${xpNote} · 饱食 ${st.satiety} / 心情 ${st.mood} / 精力 ${st.energy} / 清洁 ${st.hygiene} / 亲密 ${st.bond}`;
      const named = Array.isArray(item.careSummary.statuses) ? item.careSummary.statuses : [];
      if (named.length > 0) {
        for (const badge of named.slice(0, 2)) {
          const cls = badge.tone === "severe" ? "is-severe" : badge.tone === "buff" ? "is-buff" : "is-warn";
          metaRow.append(mkChip(badge.label, cls, `${badge.tip}（${statsTip}）`));
        }
      } else if (item.careSummary.lowStats?.length > 0) {
        metaRow.append(mkChip(`需照顾·${item.careSummary.lowStats.join("/")}`, "is-warn", statsTip));
      } else {
        metaRow.append(mkChip("状态佳", "is-ok", statsTip));
      }
    }

    if (item.expeditionStatus === "running") {
      const kLabel = EXPEDITION_LABELS[item.expeditionKind] || "探险";
      metaRow.append(mkChip("探险中", "is-exp-run", `正在「${kLabel}」中`));
    } else if (item.expeditionStatus === "ready") {
      metaRow.append(mkChip("可领奖", "is-exp-ready", "探险已归来，切过去即可领取碎片奖励"));
    } else if (item.expeditionStatus === "idle") {
      metaRow.append(mkChip("空闲", "is-idle", "当前未外出探险"));
    }

    const row = document.createElement("div");
    row.className = "dex-card-actions";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.dataset.command = "pet-display";
    btn.dataset.args = item.id;
    // 图鉴只管看与切显示：不钉住、不停生长。钉住是管理卡的专属能力。
    btn.textContent = item.current && !isEngine ? "切回当前伙伴" : "显示这只";
    btn.title = "切换到这只展示并同步它的照顾与探险状态（不改出战伙伴；要让这只吃经验请去「管理」点「设为出战」）。";
    btn.addEventListener("click", () => command("pet-display", item.id));
    const treeBtn = document.createElement("button");
    treeBtn.type = "button";
    treeBtn.className = "dex-tree-btn";
    treeBtn.append(svgIcon("evo", "ui-ico"), "进化树");
    treeBtn.title = "查看它的前置进化与后续分支";
    treeBtn.addEventListener("click", () => focusEvoNode(item.id, { openTab: true, reRoot: true }));
    row.append(btn, treeBtn);
    card.append(head, metaRow, row);
    grid.append(card);
  }
}

function paintExpedition(s) {
  const el = $("expedition-status");
  const exp = s.ok ? s.expedition : null;
  if (!exp) {
    el.textContent = "还没有进行中的探险。按今日区域属性派兵，可触发克制加成与野生遭遇！";
  } else {
    const left = exp.endsAt - Date.now();
    const zName = s.expeditionForecast?.zones?.[exp.kind]?.name || EXPEDITION_LABELS[exp.kind] || exp.kind;
    if (left > 0) {
      el.textContent = `「${zName}」探险中，剩余 ${fmtDuration(left)}。`;
    } else {
      el.textContent = `「${zName}」探险完成，快查看战报并领取奖励！`;
    }
  }

  const forecastHost = $("expedition-forecast");
  if (forecastHost) {
    forecastHost.replaceChildren();
    const zones = s.ok ? s.expeditionForecast?.zones : null;
    if (zones) {
      const head = document.createElement("span");
      head.className = "exp-forecast-title";
      head.textContent = "今日数码区域波动：";
      forecastHost.append(head);
      for (const kind of ["patrol", "field", "night"]) {
        const z = zones[kind];
        if (!z) continue;
        const chip = document.createElement("span");
        const matched = Boolean(z.affinity?.matched);
        const baby = z.affinity?.kind === "baby-curiosity";
        chip.className = `exp-zone-chip${matched ? " is-matched" : baby ? " is-baby" : ""}`;
        const tagText = matched ? `克制 +25%` : baby ? `幼年+1亲密` : `${z.bonusLabel}克制`;
        chip.textContent = `${z.name} · ${z.threatLabel}异常（${tagText}）`;
        chip.dataset.tip = z.affinity?.summary || `${z.areaDesc}；派${z.bonusLabel}属性可触发克制加成`;
        forecastHost.append(chip);
      }
    }
  }

  const logHost = $("expedition-log");
  if (logHost) {
    const logs = s.ok && Array.isArray(s.expeditionLogs) ? s.expeditionLogs : [];
    logHost.replaceChildren();
    if (logs.length === 0) {
      logHost.hidden = true;
    } else {
      logHost.hidden = false;
      const title = document.createElement("div");
      title.className = "exp-log-head";
      title.textContent = "最近探险战报";
      logHost.append(title);
      for (const entry of logs.slice(0, 4)) {
        const card = document.createElement("div");
        card.className = `exp-log-card${entry.encounterRarity === "rare" ? " is-rare" : entry.encounterRarity === "wild" ? " is-wild" : ""}`;

        if (entry.wildSpriteDir) {
          const av = document.createElement("img");
          av.className = "exp-wild-avatar";
          av.alt = entry.wildNameEn || "野生数码兽";
          av.src = `/sprites/${encodeURIComponent(entry.wildSpriteDir)}/0.png`;
          av.addEventListener("error", () => {
            av.hidden = true;
          }, { once: true });
          card.append(av);
        }

        const body = document.createElement("div");
        body.className = "exp-log-body";

        const meta = document.createElement("div");
        meta.className = "exp-log-meta";
        const zTag = document.createElement("span");
        zTag.className = "exp-log-zone";
        zTag.textContent = entry.zoneName || EXPEDITION_LABELS[entry.kind] || entry.kind;
        meta.append(zTag);

        if (entry.encounterTitle) {
          const rTag = document.createElement("span");
          const rarityClass = entry.encounterRarity === "rare" ? "is-rare" : entry.encounterRarity === "wild" ? "is-wild" : "is-common";
          const rarityText = entry.encounterRarity === "rare" ? "稀有奇遇" : entry.encounterRarity === "wild" ? "野生遭遇" : "巡逻见闻";
          rTag.className = `exp-rarity-pill ${rarityClass}`;
          rTag.textContent = `${rarityText} · ${entry.encounterTitle}`;
          meta.append(rTag);
        }
        if (entry.affinityLabel) {
          const aTag = document.createElement("span");
          aTag.className = `exp-aff-pill${entry.affinityKind === "counter" ? " is-counter" : ""}`;
          aTag.textContent = entry.affinityLabel;
          meta.append(aTag);
        }

        const story = document.createElement("div");
        story.className = "exp-log-note";
        story.textContent = entry.note || "";

        const rewards = document.createElement("div");
        rewards.className = "exp-log-rewards";
        const fChip = document.createElement("span");
        fChip.className = "exp-reward-chip";
        fChip.textContent = `+${entry.fragments ?? 0} 碎片`;
        const bChip = document.createElement("span");
        bChip.className = "exp-reward-chip";
        bChip.textContent = `+${entry.bond ?? 0} 亲密`;
        rewards.append(fChip, bChip);
        if (entry.buffLabel) {
          const bufChip = document.createElement("span");
          bufChip.className = "exp-reward-chip is-buff";
          bufChip.textContent = `Buff · ${entry.buffLabel}`;
          rewards.append(bufChip);
        }

        body.append(meta, story, rewards);
        card.append(body);
        logHost.append(card);
      }
    }
  }
}

function paintLists(s) {
  const ev = $("events");
  ev.replaceChildren();
  if (!s.ok || !s.events || !s.events.length) {
    const li = document.createElement("li");
    li.className = "empty";
    li.textContent = s.ok ? "还没有记录。" : "读不到数据库。";
    ev.append(li);
  } else {
    for (const e of s.events) {
      const li = document.createElement("li");
      li.className = "ev";
      const time = document.createElement("time");
      time.textContent = timeOf(e.createdAt);
      const what = document.createElement("span");
      what.className = "what";
      what.textContent =
        e.kind === "spawned" ? `孵出 ${e.node.nameEn}` :
        e.kind === "redeemed" ? `蛋蛋召回 ${e.node.nameEn}` :
        e.kind === "usage_applied" ? `${e.node.nameEn} 进食` :
        e.kind;
      const tok = document.createElement("span");
      tok.className = "tok";
      tok.textContent = e.tokenDelta != null ? `+${fmt(e.tokenDelta)}` : "";
      li.append(time, what, tok);
      ev.append(li);
    }
  }
  const dexById = new Map((s.ok && Array.isArray(s.dex) ? s.dex : []).map((d) => [d.id, d]));
  const gens = $("gens");
  gens.replaceChildren();
  if (!s.ok || !s.partners || !s.partners.length) {
    const li = document.createElement("li");
    li.className = "empty";
    li.textContent = "还没有搭档。";
    gens.append(li);
  } else {
    for (const g of s.partners.slice().reverse()) {
      const li = document.createElement("li");
      li.className = `gen${g.retired ? "" : " is-active"}`;
      const dexNode = dexById.get(g.node.id) ?? { ...g.node, viewable: true, spriteDir: null };
      const thumb = makeSpriteImg(dexNode, "evo-sprite-xs");
      const gen = document.createElement("span");
      gen.className = "g";
      gen.textContent = `gen ${g.generation}`;
      const name = document.createElement("span");
      name.className = "gen-name";
      name.textContent = g.node.stage === 0 ? "????（数码蛋）" : g.node.nameEn;
      const stageTag = document.createElement("span");
      stageTag.className = "gen-stage";
      stageTag.textContent = STAGE_LABELS_ZH[g.node.stage] ?? `stage ${g.node.stage}`;
      li.append(thumb, gen, name, stageTag);
      if (!g.retired) {
        const activeTag = document.createElement("span");
        activeTag.className = "gen-active-tag";
        activeTag.textContent = "现役";
        li.append(activeTag);
      }
      const when = document.createElement("span");
      when.className = "r";
      when.textContent = timeOf(g.createdAt);
      li.append(when);
      gens.append(li);
    }
  }
}

// 养成难度：右上角齿轮。只改经验槽速度，服务端按 mult 缩放喂入的 token。
let difficultySig = "";
function closeGear() {
  const pop = $("difficulty-pop");
  const btn = $("difficulty-gear");
  if (pop) pop.hidden = true;
  if (btn) btn.setAttribute("aria-expanded", "false");
  disarmConfirm();
}

function paintDifficulty(s) {
  const box = $("difficulty-list");
  if (!box) return;
  const current = String(s?.difficulty?.value ?? "1");
  const levels = Array.isArray(s?.difficulty?.levels) && s.difficulty.levels.length
    ? s.difficulty.levels
    : [{ value: "1", label: "普通" }];
  // 三级菜单里的「作弊」不在二级列表里：选中它时把那一项点亮，否则看起来像
  // 「一档都没选中」；标签解析也得认它，不然顶栏会写成「养成难度 普通 ×0.01」
  const cheat = s?.difficulty?.cheat && typeof s.difficulty.cheat === "object"
    ? s.difficulty.cheat
    : { value: "0.01", label: "作弊" };
  const cheatValue = String(cheat.value);
  const levelOf = (value) =>
    levels.find((l) => l.value === String(value)) ?? (String(value) === cheatValue ? cheat : null);
  const cheatItem = $("cheat-difficulty");
  if (cheatItem) {
    cheatItem.classList.toggle("is-on", current === cheatValue);
    cheatItem.setAttribute("aria-pressed", String(current === cheatValue));
  }
  const sig = `${current}|${levels.map((l) => l.value).join(",")}`;
  if (sig === difficultySig) return;
  difficultySig = sig;
  box.textContent = "";
  for (const lv of levels) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = lv.value === current ? "gear-item is-on" : "gear-item";
    btn.setAttribute("aria-pressed", String(lv.value === current));
    const name = document.createElement("b");
    name.textContent = lv.label;
    const meta = document.createElement("span");
    meta.className = "muted small";
    meta.textContent = `经验槽 ×${lv.value}`;
    btn.append(name, meta);
    btn.addEventListener("click", () => {
      closeGear();
      if (lv.value !== current) command("pet-set-difficulty", lv.value);
    });
    box.append(btn);
  }
  const gear = $("difficulty-gear");
  const label = levelOf(current)?.label ?? "普通";
  if (gear) gear.title = `养成难度选择 · 当前：${label}`;
  const mult = Number(current);
  const rateText =
    mult === 1
      ? "1 token 记 1 点经验"
      : mult < 1
        ? `1 token 记 ${Math.round(1 / mult)} 点经验`
        : `${mult} token 记 1 点经验`;
  const note = $("difficulty-note");
  if (note) note.textContent = `现在：${rateText}`;
  // 经验槽旁边常驻一行，省得以为「切了没反应」
  const hint = $("difficulty-hint");
  if (hint) {
    hint.hidden = mult === 1;
    hint.textContent = mult === 1 ? "" : `养成难度「${label}」×${current} · ${rateText}`;
  }
}

let careSwitcherKey = "";
let careSwitcherLastId = "";

function bagPartners(s) {
  return (s?.ok && Array.isArray(s.dex) ? s.dex : []).filter((d) => d.unlocked);
}

function switchBagPartner(delta) {
  if (busy || !lastState?.ok) return;
  const bag = bagPartners(lastState);
  if (bag.length <= 1) return;
  const curId = lastState.partner?.node?.id || "";
  const idx = bag.findIndex((d) => d.id === curId);
  const nextIdx =
    idx < 0
      ? delta > 0
        ? 0
        : bag.length - 1
      : (idx + delta + bag.length) % bag.length;
  const target = bag[nextIdx];
  if (target && target.id !== curId) {
    command("pet-display", target.id);
  }
}

function paintCareSwitcher(s) {
  const host = $("care-switcher");
  if (!host) return;
  const bag = bagPartners(s);
  const curId = s?.ok ? s.partner?.node?.id || "" : "";
  const engineId = s?.ok ? s.partner?.engineNode?.id || "" : "";
  const allDex = s?.ok && Array.isArray(s.dex) ? s.dex : [];
  const curItem = allDex.find((d) => d.id === curId) ?? null;
  const idx = curId ? bag.findIndex((d) => d.id === curId) : -1;
  const canSwitch = bag.length > 1;

  const key = JSON.stringify([
    Boolean(s?.ok),
    curId,
    engineId,
    bag.length,
    s?.petName || "",
    Boolean(curItem?.frozen),
    curItem?.expeditionStatus || "",
    curItem?.careSummary?.lowStats?.join(",") || "",
    curItem?.careSummary?.statuses?.map((st) => st.id).join(",") || "",
  ]);
  if (key === careSwitcherKey) return;
  careSwitcherKey = key;

  const didSwitch = Boolean(curId && careSwitcherLastId && curId !== careSwitcherLastId);
  if (curId) careSwitcherLastId = curId;

  const prevBtn = document.createElement("button");
  prevBtn.type = "button";
  prevBtn.className = "care-sw-btn";
  prevBtn.disabled = !canSwitch;
  prevBtn.setAttribute("aria-label", "上一只背包伙伴");
  prevBtn.dataset.tip = canSwitch ? "上一只背包伙伴（快捷键 ←）" : "背包里只有一只伙伴";
  prevBtn.append(svgIcon("chevronLeft", "ui-ico"));
  prevBtn.addEventListener("click", () => switchBagPartner(-1));

  const nextBtn = document.createElement("button");
  nextBtn.type = "button";
  nextBtn.className = "care-sw-btn";
  nextBtn.disabled = !canSwitch;
  nextBtn.setAttribute("aria-label", "下一只背包伙伴");
  nextBtn.dataset.tip = canSwitch ? "下一只背包伙伴（快捷键 →）" : "背包里只有一只伙伴";
  nextBtn.append(svgIcon("chevronRight", "ui-ico"));
  nextBtn.addEventListener("click", () => switchBagPartner(1));

  const center = document.createElement("div");
  center.className = "care-sw-center";

  if (!s?.ok || !s.partner || !curItem) {
    const empty = document.createElement("span");
    empty.className = "care-sw-name muted";
    empty.textContent = s?.ok ? "还没有搭档" : "读取中…";
    center.append(empty);
    host.replaceChildren(prevBtn, center, nextBtn);
    return;
  }

  const isEngine = Boolean(engineId && curItem.id === engineId);
  const avatar = makeSpriteImg(
    curItem,
    `care-sw-avatar${isEngine ? " is-engine" : ""}${didSwitch && motionOK() ? " is-pop" : ""}`,
  );
  const info = document.createElement("div");
  info.className = "care-sw-info";
  const name = document.createElement("span");
  name.className = "care-sw-name";
  name.textContent =
    curItem.stage === 0
      ? "????（数码蛋）"
      : idx >= 0 && s.petName
        ? s.petName
        : curItem.nameEn;

  const chips = document.createElement("span");
  chips.className = "care-sw-chips";
  const addChip = (text, cls) => {
    const sp = document.createElement("span");
    sp.className = `dex-chip ${cls}`;
    sp.textContent = text;
    chips.append(sp);
  };
  if (isEngine) addChip("出战", "is-engine-tag");
  if (curItem.frozen) addChip("❄ 冻结", "is-frozen");
  else if (curItem.expeditionStatus === "ready") addChip("可领奖", "is-exp-ready");
  else if (curItem.expeditionStatus === "running") addChip("探险中", "is-exp-run");
  else if (curItem.careSummary?.lowStats?.length > 0) addChip(`需照顾·${curItem.careSummary.lowStats.join("/")}`, "is-warn");
  else if (!isEngine && curItem.careSummary) addChip("状态佳", "is-ok");

  const idxBadge = document.createElement("span");
  idxBadge.className = "care-sw-idx";
  idxBadge.textContent = idx >= 0 ? `${idx + 1}/${bag.length}` : "预览";

  info.append(name, chips);
  center.append(avatar, info, idxBadge);
  host.replaceChildren(prevBtn, center, nextBtn);
}

function paint(s) {
  lastState = s;
  if (s.ok) {
    $("sub").textContent =
      `累计已喂 ${s.fedRequests} 个请求 · ${fmt(s.fedTokens)} tokens` +
      (s.fedCost > 0 ? ` · $${s.fedCost.toFixed(2)}` : "");
  }
  const habitat = $("habitat");
  habitat.classList.remove(...Object.keys(DECORATION_PRICES).map((id) => `habitat--${id}`));
  const variant = habitatVariant();
  if (variant) habitat.classList.add(`habitat--${variant}`);
  $("status-line").textContent = statusText(s);
  paintHero(s);
  paintCareSwitcher(s);
  paintDifficulty(s);
  paintCareBars(s);
  paintDaily(s);
  paintCollection(s);
  paintDex(s);
  paintEvoTree(s);
  paintExpedition(s);
  paintLists(s);
  paintFullscreenDock(s);
  updateButtons();
  renderScene();
}

let fsBtnEl = null;
let fsDockEl = null;
let visitorsBtnEl = null;

function syncVisitorsBtn() {
  if (!visitorsBtnEl) return;
  visitorsBtnEl.classList.toggle("is-on", habitatVisitorsEnabled);
  visitorsBtnEl.setAttribute("aria-pressed", String(habitatVisitorsEnabled));
  const label = habitatVisitorsEnabled ? "多宠客串" : "仅当前宠";
  visitorsBtnEl.replaceChildren(svgIcon("visitors", "ui-ico"), label);
  visitorsBtnEl.dataset.tip = habitatVisitorsEnabled
    ? "当前：多宠客串（点击切换为只显示当前宠物）"
    : "当前：仅当前宠（点击开启多宠客串散步）";
}

function setHabitatVisitorsEnabled(on) {
  habitatVisitorsEnabled = Boolean(on);
  try {
    localStorage.setItem("novadesk_pet_visitors", habitatVisitorsEnabled ? "1" : "0");
  } catch {}
  if (!habitatVisitorsEnabled) {
    visitors.length = 0;
  } else {
    nextVisitorAt = Date.now() + 400;
  }
  syncVisitorsBtn();
  if (lastState) paintFullscreenDock(lastState);
  renderScene();
}

function setHabitatFullscreen(on) {
  const next = Boolean(on);
  document.body.classList.toggle("is-habitat-fullscreen", next);
  if (fsBtnEl) {
    const icoName = next ? "compress" : "expand";
    fsBtnEl.replaceChildren(svgIcon(icoName, "ui-ico"));
    const label = next ? "退出全屏（Esc）" : "全屏互动模式";
    fsBtnEl.setAttribute("aria-label", label);
    fsBtnEl.dataset.tip = label;
  }
  if (fsDockEl) fsDockEl.hidden = !next;
  const habitat = $("habitat");
  if (next) {
    if (habitat?.requestFullscreen && !document.fullscreenElement) {
      habitat.requestFullscreen().catch(() => {});
    }
  } else if (document.fullscreenElement) {
    document.exitFullscreen?.().catch(() => {});
  }
  if (lastState) paintFullscreenDock(lastState);
  syncHabitatCanvasSize();
  renderScene();
}

function paintFullscreenDock(s) {
  if (!fsDockEl || !isHabitatFullscreen()) return;
  const p = s?.ok ? s.partner : null;
  const isEgg = (p?.node?.stage ?? 0) === 0;
  const petTitle = !p ? "未孵化" : isEgg ? "数码蛋" : (s.petName || p.node?.nameEn || "搭档");
  const variant = habitatVariant();
  const sceneName = DECORATION_NAMES[variant] || "初始栖息地";

  const makeBtn = (iconName, label, onClick, { tip = label, disabled = false } = {}) => {
    const b = document.createElement("button");
    b.type = "button";
    if (iconName) b.append(svgIcon(iconName, "ui-ico"));
    if (label) {
      const sp = document.createElement("span");
      sp.textContent = label;
      b.append(sp);
    }
    if (tip) b.dataset.tip = tip;
    b.disabled = disabled;
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      onClick();
    });
    return b;
  };

  const sep = () => {
    const d = document.createElement("span");
    d.className = "habitat-fs-sep";
    return d;
  };

  const tag = document.createElement("span");
  tag.className = "habitat-fs-tag";
  tag.textContent = `${petTitle} · ${sceneName}`;

  const expRunning = s?.expedition?.status === "running";
  const care = s?.care?.state;
  const now = Date.now();
  const careBusy = (k) => !s?.ok || !p || expRunning || (care?.cooldowns?.[k] ?? 0) > now;

  const unlocked = (s?.collection?.unlocked || []).filter((id) => Object.hasOwn(DECORATION_PRICES, id));
  const cycleScene = (dir) => {
    if (unlocked.length < 2) return;
    const idx = Math.max(0, unlocked.indexOf(variant));
    const nextId = unlocked[(idx + dir + unlocked.length) % unlocked.length];
    command("pet-decoration-equip", nextId);
  };

  fsDockEl.replaceChildren(
    tag,
    sep(),
    makeBtn("snack", "点心", () => command("pet-feed-snack"), { disabled: careBusy("snack") }),
    makeBtn("play", "玩耍", () => command("pet-play"), { disabled: careBusy("play") || (care && care.energy < 20) }),
    makeBtn("clean", "清洁", () => command("pet-clean"), { disabled: careBusy("clean") }),
    makeBtn("rest", "休息", () => command("pet-rest"), { disabled: careBusy("rest") }),
    ...(unlocked.length > 1
      ? [
          sep(),
          makeBtn("chevronLeft", "", () => cycleScene(-1), { tip: "上一张已解锁场景" }),
          makeBtn("chevronRight", "", () => cycleScene(1), { tip: "下一张已解锁场景" }),
        ]
      : []),
    sep(),
    makeBtn(
      "visitors",
      habitatVisitorsEnabled ? "多宠" : "单宠",
      () => setHabitatVisitorsEnabled(!habitatVisitorsEnabled),
      { tip: habitatVisitorsEnabled ? "切换为只展示当前宠物" : "开启多宠客串散步" },
    ),
    makeBtn("compress", "退出", () => setHabitatFullscreen(false), { tip: "退出全屏（Esc）" }),
  );
}

(function initHabitatFullscreen() {
  const sky = document.querySelector("#habitat .sky");
  if (!sky) return;
  visitorsBtnEl = document.createElement("button");
  visitorsBtnEl.type = "button";
  visitorsBtnEl.className = "habitat-mode-btn";
  visitorsBtnEl.id = "habitat-visitors-btn";
  visitorsBtnEl.addEventListener("click", (e) => {
    e.stopPropagation();
    setHabitatVisitorsEnabled(!habitatVisitorsEnabled);
  });
  syncVisitorsBtn();

  fsBtnEl = document.createElement("button");
  fsBtnEl.type = "button";
  fsBtnEl.className = "habitat-fs-btn";
  fsBtnEl.id = "habitat-fs-btn";
  fsBtnEl.setAttribute("aria-label", "全屏互动模式");
  fsBtnEl.dataset.tip = "全屏互动模式 · 放大整片栖息地与多只同伴一起散步";
  fsBtnEl.append(svgIcon("expand", "ui-ico"));
  fsBtnEl.addEventListener("click", (e) => {
    e.stopPropagation();
    setHabitatFullscreen(!isHabitatFullscreen());
  });

  fsDockEl = document.createElement("div");
  fsDockEl.className = "habitat-fs-dock";
  fsDockEl.id = "habitat-fs-dock";
  fsDockEl.hidden = true;

  sky.append(visitorsBtnEl, fsBtnEl, fsDockEl);

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && isHabitatFullscreen()) setHabitatFullscreen(false);
  });
  document.addEventListener("keydown", (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    if (isHabitatFullscreen()) return;
    if ($("panel-care")?.hidden) return;
    const gate = $("confirm-gate");
    if (gate && !gate.hidden) return;
    const pop = $("difficulty-pop");
    if (pop && !pop.hidden) return;
    const tag = e.target?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || e.target?.isContentEditable) return;
    e.preventDefault();
    switchBagPartner(e.key === "ArrowLeft" ? -1 : 1);
  });
  document.addEventListener("fullscreenchange", () => {
    if (!document.fullscreenElement && isHabitatFullscreen()) {
      setHabitatFullscreen(false);
    } else if (isHabitatFullscreen()) {
      syncHabitatCanvasSize();
    }
  });
})();

// ---------- buttons: cooldown / availability ----------

const careButtons = () => [...document.querySelectorAll("#actions .btn-grid [data-command]")];
const expeditionStartButtons = () => [...document.querySelectorAll('[data-command="pet-expedition-start"]')];

function updateResetCareButton(s, partner, expRunning, now, previewOnly = false) {
  const btn = $("btn-reset-care-uses");
  if (!btn) return;
  const care = s?.ok ? s.care?.state : null;
  const fragments = s?.ok ? Number(s.collection?.fragments ?? 0) : 0;
  const uses = care?.burstUses ?? {};
  const cooldowns = care?.cooldowns ?? {};
  const hasUses = (uses.snack ?? 0) > 0 || (uses.play ?? 0) > 0;
  const hasCooldown =
    (cooldowns.snack ?? 0) > now ||
    (cooldowns.play ?? 0) > now ||
    (cooldowns.clean ?? 0) > now ||
    (cooldowns.rest ?? 0) > now;
  const hasNeed = hasUses || hasCooldown;

  btn.disabled = !s?.ok || !partner || previewOnly || expRunning || !hasNeed || fragments < 2;
  if (!s?.ok) btn.title = "状态还没读到";
  else if (!partner) btn.title = "先孵一颗蛋，再来照顾它";
  else if (previewOnly) btn.title = "仅预览历史形态，切回背包里的伙伴再操作";
  else if (expRunning) btn.title = "探险中，等它回来吧";
  else if (!hasNeed) btn.title = "当前没有可重置的照顾次数";
  else if (fragments < 2) btn.title = "数据碎片不足，需要 2 个";
  else btn.title = "消耗 2 个数据碎片，恢复点心、玩耍、清洁和休息的可用次数与冷却";

  const note = btn.querySelector(".muted");
  if (note && btn.dataset.armed !== "1") {
    const label = previewOnly ? "仅预览" : !hasNeed ? "无需重置" : fragments < 2 ? "碎片不足" : "2 碎片";
    note.textContent = label;
    btn.dataset.note = label;
  }
}

function paintCareIconBtn(btn, title, iconName, subText, statusKind) {
  const head = document.createElement("span");
  head.className = "btn-main-head";
  if (iconName) head.append(svgIcon(iconName, "ui-ico care-key-ico"));
  const nameEl = document.createElement("span");
  nameEl.className = "btn-main-label";
  nameEl.textContent = title;
  head.append(nameEl);
  if (!subText) {
    btn.replaceChildren(head);
    return;
  }
  const subEl = document.createElement("span");
  subEl.className = `btn-sub-label${statusKind ? ` is-${statusKind}` : ""}`;
  subEl.textContent = subText;
  btn.replaceChildren(head, subEl);
}

function paintBtnLabel(btn, title, sub, iconName) {
  const head = document.createElement("span");
  head.className = "btn-main-head";
  if (iconName) head.append(svgIcon(iconName, "ui-ico btn-ico"));
  const nameEl = document.createElement("span");
  nameEl.className = "btn-main-label";
  nameEl.textContent = title;
  head.append(nameEl);
  if (!sub) {
    btn.replaceChildren(head);
    return;
  }
  const subEl = document.createElement("span");
  subEl.className = "btn-sub-label";
  subEl.textContent = sub;
  btn.replaceChildren(head, subEl);
}

function updateButtons() {
  const s = lastState;
  const now = Date.now();
  const partner = s?.ok ? s.partner : null;
  const previewOnly = Boolean(partner?.displayingOther && !partner?.viewPartnerId);
  const care = s?.ok ? s.care?.state : null;
  const exp = s?.ok ? s.expedition : null;
  const expRunning = !!(exp && exp.status === "running");
  const expFinished = expRunning && exp.endsAt <= now;

  const hint = $("actions-hint");
  for (const btn of careButtons()) {
    const base = btn.dataset.label;
    const key = btn.dataset.cooldown;
    const metaDef = CARE_BUTTON_HINTS[key] || {};
    const withTip = (extra) => `${base}${extra ? `（${extra}）` : ""}${metaDef.tip ? ` · ${metaDef.tip}` : ""}`;
    if (btn.id === "btn-pet-egg") {
      const isEgg = (partner?.node?.stage ?? -1) === 0;
      btn.hidden = !!partner && !isEgg;
    }
    if (!s || !s.ok) {
      btn.disabled = true;
      paintCareIconBtn(btn, base, key, metaDef.cue || "", "");
      btn.dataset.tip = withTip("状态还没读到");
      continue;
    }
    if (!partner) {
      btn.disabled = true;
      paintCareIconBtn(btn, base, key, "需先孵蛋", "");
      btn.dataset.tip = withTip("先孵一颗蛋");
      continue;
    }
    if (previewOnly) {
      btn.disabled = true;
      paintCareIconBtn(btn, base, key, "仅预览", "");
      btn.dataset.tip = withTip("仅预览历史形态");
      continue;
    }
    if (expRunning) {
      btn.disabled = true;
      paintCareIconBtn(btn, base, key, "探险中", "wait");
      btn.dataset.tip = withTip("探险中，等它回来吧");
      continue;
    }
    const until = care?.cooldowns?.[key] ?? 0;
    if (until > now) {
      const cd = fmtDuration(until - now);
      btn.disabled = true;
      paintCareIconBtn(btn, base, key, `冷却 ${cd}`, "cd");
      btn.dataset.tip = withTip(`冷却中 ${cd}`);
      continue;
    }
    if (key === "play") {
      const blk = s.care?.summary?.blockPlay;
      if (blk?.blocked) {
        const shortMap = { weak: "羸弱", sick: "发蔫", hungry: "饿肚子", "low-energy": "精力不足" };
        btn.disabled = true;
        paintCareIconBtn(btn, base, key, shortMap[blk.reason] || "状态不佳", "warn");
        btn.dataset.tip = withTip(blk.message || "当前状态无法玩耍");
        continue;
      }
      if (care && care.energy < 20) {
        btn.disabled = true;
        paintCareIconBtn(btn, base, key, "精力不足", "warn");
        btn.dataset.tip = withTip("它现在太困了，先休息一下");
        continue;
      }
    }
    btn.disabled = false;
    let subText = metaDef.cue || "";
    let statusKind = "";
    let extraTip = "";
    if (metaDef.burst) {
      const used = care?.burstUses?.[key] ?? 0;
      const left = Math.max(0, metaDef.burst - used);
      subText = metaDef.cue ? `${metaDef.cue} · 余 ${left}/${metaDef.burst}` : `余 ${left}/${metaDef.burst}`;
      statusKind = "ready";
      extraTip = `余 ${left}/${metaDef.burst} 次`;
    }
    paintCareIconBtn(btn, base, key, subText, statusKind);
    btn.dataset.tip = withTip(extraTip);
  }
  updateResetCareButton(s, partner, expRunning, now, previewOnly);
  const resetStatsBtn = $("btn-reset-care-stats");
  if (resetStatsBtn) {
    const cost = Number(resetStatsBtn.dataset.cost);
    const stats = [care?.satiety, care?.mood, care?.energy, care?.hygiene];
    const full = stats.every((value) => Math.round(value) === 100);
    let reason = "";
    if (!s?.ok) reason = "状态还没读到";
    else if (previewOnly) reason = "仅预览历史形态";
    else if (!partner || !care) reason = "没有可以照顾的伙伴";
    else if (expRunning) reason = "探险中，等它回来吧";
    else if (full) reason = "四项状态已满";
    else if (Number(s.collection?.fragments ?? 0) < cost) reason = `数据碎片不足，需要 ${cost} 个`;
    if (reason && armedConfirm?.btn === resetStatsBtn) disarmConfirm();
    resetStatsBtn.disabled = Boolean(reason);
    resetStatsBtn.title = reason || "补满饱食、心情、精力和清洁";
  }
  if (!s || !s.ok) hint.textContent = "";
  else if (!partner) hint.textContent = "先孵一颗蛋，再来照顾它。";
  else if (previewOnly) hint.textContent = "当前仅预览历史形态；切回背包里的伙伴即可照顾或探险。";
  else if (expRunning) hint.textContent = "它出门探险了，回来再照顾吧。";
  else hint.textContent = "";

  for (const btn of expeditionStartButtons()) {
    const base = btn.dataset.label;
    const kind = btn.dataset.args;
    const zInfo = s?.ok ? s.expeditionForecast?.zones?.[kind] : null;
    const shortTitle = zInfo?.name || EXPEDITION_LABELS[kind] || base.split(" · ")[0];
    const baseMeta = EXPEDITION_META[kind] || base.split(" · ")[1] || "";
    const isMatch = Boolean(zInfo?.affinity?.matched);
    const subMeta = zInfo
      ? (isMatch
        ? `${baseMeta.split(" · ")[0]} · 克制${zInfo.threatLabel} +25%`
        : `${baseMeta.split(" · ")[0]} · ${zInfo.threatLabel}波动`)
      : baseMeta;
    btn.classList.toggle("is-counter-match", Boolean(s?.ok && partner && !previewOnly && !expRunning && isMatch));
    if (!s || !s.ok || !partner || previewOnly) {
      btn.disabled = true;
      paintBtnLabel(btn, shortTitle, previewOnly ? "仅预览" : subMeta, kind);
    } else if (expRunning) {
      btn.disabled = true;
      paintBtnLabel(btn, shortTitle, subMeta, kind);
      btn.title = "同一时刻只能有一场探险";
    } else if (s.care?.summary?.blockExpedition?.blocked) {
      const blk = s.care.summary.blockExpedition;
      const shortMap = { weak: "羸弱", sick: "发蔫", hungry: "饿肚子", "low-energy": "精力不足" };
      btn.disabled = true;
      paintBtnLabel(btn, shortTitle, shortMap[blk.reason] || "状态不佳", kind);
      btn.title = blk.message || "当前状态无法出发探险";
    } else if (care && care.energy < 15) {
      btn.disabled = true;
      paintBtnLabel(btn, shortTitle, "精力不足", kind);
      btn.title = "它现在太困了，先休息一下";
    } else {
      btn.disabled = false;
      paintBtnLabel(btn, shortTitle, subMeta, kind);
      btn.title = zInfo?.affinity?.summary || "";
    }
  }

  const claim = $("btn-claim");
  claim.hidden = !expRunning;
  if (expRunning) {
    claim.disabled = !expFinished;
    claim.textContent = expFinished ? "领取探险奖励" : `探险中 · ${fmtDuration(exp.endsAt - now)}`;
  }

  const fragments = s?.ok ? s.collection?.fragments ?? 0 : 0;
  const unlocked = new Set(s?.ok ? s.collection?.unlocked || [] : []);
  document.querySelectorAll('[data-command="pet-decoration-equip"]').forEach((btn) => {
    const id = btn.dataset.args;
    const owned = unlocked.has(id);
    btn.disabled = !s?.ok || (!owned && fragments < (DECORATION_PRICES[id] ?? Infinity));
    btn.title = btn.disabled && s?.ok ? "碎片不够，去探险赚一点吧" : "";
  });

  const spawnBtn = document.querySelector('[data-command="digital-pet-spawn"]');
  if (spawnBtn) {
    const spawnLabelEl = spawnBtn.querySelector(".btn-label");
    if (!spawnArmed) {
      spawnBtn.classList.remove("is-armed");
      if (spawnLabelEl) {
        spawnLabelEl.textContent = !partner ? "孵出第一颗蛋" : (spawnBtn.dataset.label || "获取新的蛋");
      }
    }
    if (!s || !s.ok) {
      spawnBtn.disabled = true;
      spawnBtn.dataset.tip = "获取新的蛋";
    } else if (!partner) {
      spawnBtn.disabled = false;
      spawnBtn.dataset.tip = "孵出第一颗蛋";
    } else {
      // 只有一道门：这期间要真的有过一次进化（内部叫孵化条件计数器，界面上不提）
      const ready = s.eggReady !== false;
      spawnBtn.disabled = !ready;
      spawnBtn.dataset.tip = ready
        ? "获取新的蛋 · 当前伙伴会退役，点击后需二次确认"
        : "获取新的蛋 · 当前伙伴达到 baby II（含以上阶段）后才能获取新的蛋";
    }
  }

  // 状态文案里的探险倒计时也随秒针刷新
  if (s?.ok) $("status-line").textContent = statusText(s);
  if (s?.ok) paintExpedition(s);
  if (s?.ok && collectionSubTab === "gear") {
    const gearCooldowns = s.care?.gearCooldowns || {};
    document.querySelectorAll(".gear-use-btn").forEach((btn) => {
      const gId = btn.dataset.gearId;
      const cdUntil = gearCooldowns[gId] ?? 0;
      if (cdUntil > now) {
        btn.disabled = true;
        btn.textContent = `冷却 ${fmtDuration(cdUntil - now)}`;
      }
    });
  }
}

// ---------- commands ----------

let busy = false;
// 获取新蛋确认：点一下待确认，再点一下才真的换蛋。没有倒计时，点别的按钮就取消。
let spawnArmed = false;

// Native modal supplies keyboard focus containment and Escape dismissal.
const questBook = $("quest-book");
const questOpen = $("quest-open");
const questSeenKey = "novadesk_pet_quest_seen";
for (const el of document.querySelectorAll("[data-quest-icon]")) {
  el.append(svgIcon(el.dataset.questIcon));
}
try {
  if (!localStorage.getItem(questSeenKey)) questOpen.classList.add("is-unread");
} catch {}
questOpen.addEventListener("animationend", () => questOpen.classList.remove("is-unread"));
questOpen.addEventListener("click", () => {
  closeGear();
  questBook.showModal();
  questOpen.classList.remove("is-unread");
  try { localStorage.setItem(questSeenKey, "1"); } catch {}
});
$("quest-close").addEventListener("click", () => questBook.close());
questBook.addEventListener("close", () => questOpen.focus({ preventScroll: true }));
let questBackdropDown = false;
const outsideQuest = (event) => {
  const rect = questBook.getBoundingClientRect();
  return event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom;
};
questBook.addEventListener("pointerdown", (event) => { questBackdropDown = outsideQuest(event); });
questBook.addEventListener("click", (event) => {
  if (questBackdropDown && outsideQuest(event)) questBook.close();
  questBackdropDown = false;
});

const gearBtnEl = $("difficulty-gear");
if (gearBtnEl) {
  gearBtnEl.addEventListener("click", (e) => {
    e.stopPropagation();
    const pop = $("difficulty-pop");
    if (!pop) return;
    if (!pop.hidden) {
      closeGear(); // 关菜单顺带把待确认作废，免得下次进来还是「再点一次」
      return;
    }
    pop.hidden = false;
    gearBtnEl.setAttribute("aria-expanded", "true");
  });
  document.addEventListener("click", (e) => {
    const pop = $("difficulty-pop");
    if (!pop || pop.hidden) return;
    if (!pop.contains(e.target) && !gearBtnEl.contains(e.target)) closeGear();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeGear();
  });
}

// 三级菜单：难度齿轮里的「更多…」，点开才露出「作弊」和「全宠物获取」
const cheatMoreEl = $("cheat-more");
if (cheatMoreEl) {
  cheatMoreEl.addEventListener("click", (e) => {
    e.stopPropagation();
    const panel = $("cheat-panel");
    if (!panel) return;
    const open = panel.hidden;
    panel.hidden = !open;
    cheatMoreEl.setAttribute("aria-expanded", String(open));
  });
}

// 二级/三级确认。作弊是两下（点一下问一句，再点一下才切）；全宠物获取是三下：
// 1) 点一下问「是否选择获取全部宠物」→ 2) 再点一下弹出不可逆确认框，框里的确认
// 键先压 5 秒倒计时，同时向好后台换一张一次性确认票 → 3) 倒计时走完、票到手才按
// 得下去。没有「倒计时结束自动执行」这回事；关菜单、点取消、点别的按钮都作废。
let armedConfirm = null;
function disarmConfirm() {
  if (!armedConfirm) return;
  const { btn, prevText } = armedConfirm;
  armedConfirm = null;
  if (btn) delete btn.dataset.armed;
  const note = btn?.querySelector(".muted");
  if (note && btn?.dataset.note) note.textContent = btn.dataset.note;
  else if (btn && prevText !== undefined) btn.textContent = prevText;
}
function armConfirm(btn, step, text) {
  armedConfirm = { btn, step };
  btn.dataset.armed = "1";
  const note = btn.querySelector(".muted");
  if (note) note.textContent = text;
}

let gateReady = false;
let gateTimer = null;
function gateReset() {
  clearInterval(gateTimer);
  gateTimer = null;
  gateReady = false;
  const ok = $("gate-ok");
  if (ok) {
    ok.disabled = true;
    ok.textContent = "5 秒后可确认";
    delete ok.dataset.args;
  }
  const gate = $("confirm-gate");
  if (gate) gate.hidden = true;
}
function gateSync() {
  const ok = $("gate-ok");
  if (!ok) return;
  // 倒计时没走完、或者票还没到手 → 确认键必须按不动
  const ready = Boolean(gateReady && ok.dataset.args && !gateTimer);
  ok.disabled = !ready;
  if (ready) ok.textContent = "确认全宠物获取";
}
async function openGate() {
  const gate = $("confirm-gate");
  const ok = $("gate-ok");
  if (!gate || !ok) return;
  gate.hidden = false;
  gateReady = false;
  ok.textContent = "5 秒后可确认";
  delete ok.dataset.args;
  let left = 5;
  clearInterval(gateTimer);
  gateTimer = setInterval(() => {
    left -= 1;
    if (left > 0) {
      ok.textContent = `${left} 秒后可确认`;
      return;
    }
    clearInterval(gateTimer);
    gateTimer = null;
    gateSync();
  }, 1000);
  gateSync();
  // 一次性确认票：拿不到就不解锁确认键（只有票对得上，服务端才真动库）
  const j = await command("pet-grant-all");
  if (j?.confirm?.token) {
    ok.dataset.args = j.confirm.token;
    gateReady = true;
  } else if (!gateTimer) {
    ok.textContent = "没拿到确认票，请重试";
  }
  // command() 的 finally 会把所有命令按钮恢复可点，这里再按住一次
  gateSync();
}
$("gate-cancel")?.addEventListener("click", () => {
  gateReset();
  disarmConfirm();
  say("已取消，存档没动。");
});

const commandButtons = () => document.querySelectorAll("[data-command]");

async function command(name, args) {
  if (busy) return;
  busy = true;
  let battleSnap = null;
  if (name === "pet-battle" && lastState?.partner?.battle) {
    const grow = lastState.partner.engineNode ?? lastState.partner.node;
    const foe = lastState.partner.battle;
    battleSnap = {
      myDir: grow?.id ? lastState.spriteDirs?.[grow.id] ?? null : null,
      foeDir: foe?.id ? lastState.spriteDirs?.[foe.id] ?? null : null,
      foeAttr: foe?.attribute ?? "none",
      pick: String(args ?? "").toLowerCase(),
    };
  }
  commandButtons().forEach((b) => (b.disabled = true));
  // 服务端写库被锁时会整进程卡住；fetch 必须有时限，否则按钮永远
  // 停在禁用态，整个页面表现为“点一下全卡死”。
  const ctrl = new AbortController();
  const watchdog = setTimeout(() => ctrl.abort(), 10_000);
  try {
    const r = await fetch(`/api/command?token=${encodeURIComponent(apiToken())}`, {
      method: "POST",
      // text/plain 让请求保持 CORS simple request 语义（opaque origin
      // 下 application/json 会触发 preflight，部分 WebView 不放行）；
      // server 端按 body 内容解析，与 content-type 无关。
      headers: { "content-type": "text/plain" },
      body: JSON.stringify({ name, args }),
      signal: ctrl.signal,
    });
    const j = await r.json().catch(() => null);
    if (!r.ok) {
      say(j?.error || `操作失败（HTTP ${r.status}）`);
      return j;
    }
    const toast = (j?.toasts || [])
      .map((t) => [t.title, t.message].filter(Boolean).join(" — "))
      .filter(Boolean)
      .join("；");
    say(toast || j?.text || "完成", true);
    if (name === "pet-battle" && battleSnap && motionOK()) {
      const msg = String(j?.text || "");
      const won = !msg.includes("试炼失败");
      const bondWin = msg.includes("羁绊试炼必胜");
      battleClash = {
        startedAt: Date.now(),
        dur: 1900,
        myDir: battleSnap.myDir,
        foeDir: battleSnap.foeDir,
        pick: battleSnap.pick,
        foeAttr: battleSnap.foeAttr,
        won,
        bondWin,
        preview: false,
      };
    } else if (ACTION_FRAMES[name]) {
      override = { name, names: ACTION_FRAMES[name], until: Date.now() + 2400 };
    }
    if (ACTION_EFFECTS[name]) {
      actionEffect = { kind: name, style: ACTION_EFFECTS[name], startedAt: Date.now() };
    }
    if (j?.state) paint(j.state);
    return j;
  } catch (e) {
    say(e?.name === "AbortError" ? "命令超时：宠物服务没响应，请稍后再试。" : `命令失败：${e?.message ?? e}`);
  } finally {
    clearTimeout(watchdog);
    busy = false;
    // 只恢复命令按钮，档案 tab 不参与命令禁用状态
    commandButtons().forEach((b) => (b.disabled = false));
    updateButtons();
  }
}

document.querySelectorAll("[data-command]").forEach((btn) => {
  // 记录静态基础文案，倒计时/装备状态刷新时还原；
  // 装饰按钮的初始文案带价格后缀，只保留名称部分
  const labelSpan = btn.querySelector(".btn-label");
  const rawLabel = (btn.dataset.label || (labelSpan ? labelSpan.textContent : btn.textContent) || btn.getAttribute("aria-label") || "").trim();
  btn.dataset.label =
    btn.dataset.command === "pet-decoration-equip"
      ? rawLabel.split(" · ")[0]
      : rawLabel;
  // 三级菜单那两项的说明文字会被「待确认 / 已在确认框」临时改写，留一份原文案
  const sub = btn.querySelector(".muted");
  if (sub) btn.dataset.note = sub.textContent;
  btn.addEventListener("click", () => {
    const name = btn.dataset.command;
    // 确认框里的最终确认键：票由 openGate 填进 data-args，按了才真的执行
    if (btn.id === "gate-ok") {
      (async () => {
        await command(name, btn.dataset.args);
        gateReset();
      })();
      return;
    }
    // 带确认门槛的两项（data-confirm="1" 两下，="2" 三下）
    if (btn.dataset.confirm === "1" || btn.dataset.confirm === "2") {
      const twoStep = btn.dataset.confirm === "1";
      if (armedConfirm?.btn === btn && armedConfirm.step === 1) {
        if (twoStep) {
          disarmConfirm();
          command(name, btn.dataset.args);
          return;
        }
        armConfirm(btn, 2, "已在确认框里等你确认");
        openGate();
        return;
      }
      if (armedConfirm?.btn === btn) return; // 确认框已经开着：再点不重复触发
      disarmConfirm();
      const confirmLabel =
        btn.dataset.confirmLabel ||
        (twoStep ? "再点一次：切成作弊 ×0.01" : "是否选择获取全部宠物？再点一下继续");
      const confirmMessage =
        btn.dataset.confirmMessage ||
        (twoStep ? "再点一次就切成作弊档（经验槽 ×0.01）。" : "是否选择获取全部宠物？再点一下才会看到后果。");
      armConfirm(btn, 1, confirmLabel);
      say(confirmMessage);
      return;
    }
    // 动作展示：纯本地演示，不查冷却、不改数值、不进对决
    if (btn.dataset.preview === "1") {
      if (name === "pet-battle" && motionOK()) {
        const curId = lastState?.partner?.node?.id;
        const curDex = (lastState?.dex || []).find((d) => d.id === curId);
        const foeDex =
          (lastState?.dex || []).find((d) => d.id === "3-001" && d.id !== curId && d.spriteDir) ||
          (lastState?.dex || []).find((d) => d.stage >= 3 && d.id !== curId && d.spriteDir);
        battleClash = {
          startedAt: Date.now(),
          dur: 1900,
          myDir: curDex?.spriteDir ?? null,
          foeDir: foeDex?.spriteDir ?? curDex?.spriteDir ?? null,
          pick: curDex?.attribute || "vaccine",
          foeAttr: foeDex?.attribute || "virus",
          won: true,
          bondWin: false,
          preview: true,
        };
      }
      override = { name, names: ACTION_FRAMES[name] ?? ["walk_1"], until: Date.now() + 2400 };
      if (ACTION_EFFECTS[name]) {
        actionEffect = { kind: name, style: ACTION_EFFECTS[name], startedAt: Date.now() };
      }
      say(`演示：${btn.dataset.label || btn.getAttribute("aria-label") || btn.textContent}`, true);
      return;
    }
    if (name === "digital-pet-spawn") {
      const labelSpan = btn.querySelector(".btn-label") || btn;
      if (!spawnArmed) {
        spawnArmed = true;
        btn.classList.add("is-armed");
        labelSpan.textContent = "再点一次确认获取新的蛋";
        say("再点一次就获取新的蛋；当前伙伴会退役。点别的按钮则取消。");
        return;
      }
      spawnArmed = false;
      btn.classList.remove("is-armed");
      labelSpan.textContent = btn.dataset.label;
      command(name, btn.dataset.args);
      return;
    }
    if (spawnArmed) {
      // 点了别的按钮，孵化确认作废
      spawnArmed = false;
      const spawnButton = document.querySelector('[data-command="digital-pet-spawn"]');
      const spawnLabelSpan = spawnButton?.querySelector(".btn-label") || spawnButton;
      if (spawnButton) spawnButton.classList.remove("is-armed");
      if (spawnButton?.dataset.label && spawnLabelSpan) spawnLabelSpan.textContent = spawnButton.dataset.label;
    }
    // 三级菜单的待确认同理：点别的按钮就作废
    if (armedConfirm) disarmConfirm();
    if (name === "pet-poll-now") {
      // 转一圈表示正在拉，比只改按钮文字直观
      btn.classList.add("spinning");
      setTimeout(() => btn.classList.remove("spinning"), 1500);
      command(name);
      return;
    }
    if (name === "pet-rename") {
      const value = $("pet-rename-input").value.trim().replace(/\s+/g, " ");
      if (value.length < 1 || value.length > 20) {
        say("名字需要 1–20 个字符。");
        return;
      }
      command(name, value);
      return;
    }
    if (name === "pet-pin-current") {
      // 「设为出战」：把当前正在看的那只（展示覆盖优先）设为吃经验的伙伴
      const id = lastState?.partner?.node?.id;
      if (!id) {
        say("现在没有可以设为出战的宠物。");
        return;
      }
      command("pet-pin", id);
      return;
    }
    if (name === "digital-pet-set") {
      const id = $("set-id").value.trim();
      if (!/^[0-9]-[0-9]{1,3}$/.test(id)) {
        say("ID 形如 4-001");
        return;
      }
      command(name, id);
      return;
    }
    if (name === "pet-expedition-claim") {
      const expId = lastState?.expedition?.expeditionId;
      if (!expId) {
        say("现在没有可结算的探险。");
        return;
      }
      command(name, expId);
      return;
    }
    command(name, btn.dataset.args);
  });
});

$("dex-search")?.addEventListener("input", () => {
  dexPaintKey = "";
  if (lastState) paintDex(lastState);
});
$("dex-filter")?.addEventListener("change", () => {
  dexPaintKey = "";
  if (lastState) paintDex(lastState);
});

// ---------- archive tabs ----------

document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    activateTab(btn.dataset.tab);
  });
});

// ---------- polling ----------

// opaque origin（novadesk 沙盒 iframe）下 sessionStorage 访问抛 SecurityError，
// 防护成纯内存标记即可；token 过期时无条件刷新一次，最坏是循环由
// server 换 token + 页面带新 token 打开后自然终止。
let tokenReloaded = false;
let loadingState = false;
let failStreak = 0;
let reconnectTimer = null;

async function load() {
  if (loadingState) return;
  loadingState = true;
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  const ctrl = new AbortController();
  const watchdog = setTimeout(() => ctrl.abort(), 5_000);
  try {
    const r = await fetch(`/api/state?token=${encodeURIComponent(apiToken())}`, { cache: "no-store", signal: ctrl.signal });
    if (r.status === 403) {
      say("页面口令过期，正在刷新…");
      if (!tokenReloaded) {
        tokenReloaded = true;
        setTimeout(() => location.reload(), 300);
      }
      return;
    }
    tokenReloaded = false;
    const wasDown = failStreak > 0;
    failStreak = 0;
    paint(await r.json());
    if (wasDown) say("已重新连上宠物服务。", true);
  } catch (e) {
    failStreak += 1;
    say(
      e?.name === "AbortError"
        ? `连接超时，正在重连宠物服务（第 ${failStreak} 次）…`
        : `正在重连宠物服务（第 ${failStreak} 次）…`,
    );
    const delay = Math.min(5_000, 1_200 + failStreak * 600);
    reconnectTimer = setTimeout(load, delay);
  } finally {
    clearTimeout(watchdog);
    loadingState = false;
  }
}

// ---------- floating instant RPG tooltip ----------

(function bindUiTooltips() {
  const tipEl = $("ui-tooltip");
  if (!tipEl) return;
  let activeHost = null;
  let showTimer = null;

  const place = (host) => {
    const r = host.getBoundingClientRect();
    const tw = tipEl.offsetWidth || 160;
    const th = tipEl.offsetHeight || 28;
    let left = Math.round(r.left + r.width / 2 - tw / 2);
    left = Math.max(8, Math.min(window.innerWidth - tw - 8, left));
    let top = Math.round(r.top - th - 8);
    if (top < 8) top = Math.round(r.bottom + 8);
    tipEl.style.left = `${left}px`;
    tipEl.style.top = `${top}px`;
  };

  const hide = () => {
    clearTimeout(showTimer);
    showTimer = null;
    activeHost = null;
    tipEl.hidden = true;
  };

  const show = (host) => {
    const text = host?.dataset?.tip;
    if (!text) {
      hide();
      return;
    }
    activeHost = host;
    tipEl.textContent = text;
    tipEl.hidden = false;
    place(host);
  };

  document.addEventListener("pointerover", (e) => {
    const host = e.target?.closest?.("[data-tip]");
    if (!host) return;
    if (host === activeHost) {
      show(host);
      return;
    }
    clearTimeout(showTimer);
    if (!tipEl.hidden) show(host);
    else showTimer = setTimeout(() => show(host), 90);
  });

  document.addEventListener("pointerout", (e) => {
    if (!activeHost) return;
    const next = e.relatedTarget?.closest?.("[data-tip]");
    if (next && next === activeHost) return;
    if (!e.relatedTarget || !activeHost.contains(e.relatedTarget)) hide();
  });

  document.addEventListener("focusin", (e) => {
    const host = e.target?.closest?.("[data-tip]");
    if (host) show(host);
  });
  document.addEventListener("focusout", hide);
  document.addEventListener("pointerdown", hide);
  window.addEventListener("scroll", hide, true);
})();

load();
setInterval(load, 5000);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) load();
});
// 秒针：只刷新冷却/探险倒计时文案与禁用状态，不触碰布局
setInterval(updateButtons, 1000);
