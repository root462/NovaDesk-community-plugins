// free-tokens.md → { deals, ended, basis, serverNow }，字段与旧 turbo-stream 数据同形，classify.js 无需改动。
// 站点已把网页私有端点 /free-tokens.data 改为只服务浏览器（程序请求 403 use_open_interfaces），
// llms.txt 与 /api/v1/agent 指向的机器可读入口是 https://aihot.news/free-tokens.md。
// .md 只给展示值：没有机器 id、counted 标记和 ended 列表，这里按固定规则近似（见 buildDeal / kindOf）。

const SECTION_KIND = [["每天", "daily"], ["每周", "weekly"], ["每月", "monthly"]];
// 条目字段形如 "- 提供方：xxx"；小节标题 "## 每天都能领（14 个）"，条目标题 "### 标题"
const FIELD_RE = /^- ([^：:]{1,6})[：:]\s*(.*)$/;
const DEAL_RE = /^###\s+(.+?)\s*$/;
const HEAD_RE = /^##\s+(.+?)\s*$/;
const ONCE_RE = /新人|新用户|首次|注册即|注册送|首月/;
const LIMITED_RE = /截止|限时|限免/;
// 站点口径：仅限学生、到期自动扣费的活动不计入「今天还能领」
const UNCOUNTED_RE = /仅限学生|在读学生|学生认证|到期自动扣费/;

function fnv1a(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(36);
}
const clean = (v) => String(v == null ? "" : v).trim();
const stripParens = (s) => clean(String(s).replace(/（[^）]*）/g, "").replace(/\([^)]*\)/g, ""));

// 「≈¥0.5（…）」/「¥16（面值）」→ 数字；「100 积分（…暂不折价）」→ null
function yuanOf(s) {
  const m = /^(?:≈)?\s*¥\s*([\d.]+)/.exec(clean(s));
  const n = m ? Number(m[1]) : NaN;
  return Number.isFinite(n) ? n : null;
}

// 「2026-12-05 23:59（北京时间）」「2026-11-09」→ ISO(UTC)；站内时间一律北京时间
function isoBj(s) {
  const m = /(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/.exec(clean(s));
  if (!m) return null;
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0) - 8, +(m[5] || 0))).toISOString();
}

// 前三个小节自带 kind；「其他福利」按文案分流：新人 → once，有时限 → limited，否则 free
function kindOf(section, title, f) {
  for (const [prefix, kind] of SECTION_KIND) if (section.startsWith(prefix)) return kind;
  const probe = [title, f["能领多少"], f["怎么领"], f["门槛"]].join(" ");
  if (ONCE_RE.test(probe)) return "once";
  if (f["截止"] || LIMITED_RE.test(probe)) return "limited";
  return "free";
}

function buildDeal(section, title, f) {
  const raw = clean(f["能领多少"]);
  const yuan = yuanOf(raw);
  const tags = clean(f["门槛"]).split("、").map(clean).filter(Boolean);
  return {
    // .md 没有机器 id：用 提供方+标题 的稳定哈希，条目重排后 id 不变
    id: "md-" + fnv1a(clean(f["提供方"]) + "\u0000" + title),
    kind: kindOf(section, title, f),
    title,
    provider: clean(f["提供方"]),
    detail: clean(f["怎么领"]),
    url: clean(f["去领"]),
    tags,
    endsAt: f["截止"] ? isoBj(f["截止"]) : null,
    validity: clean(f["有效期"]),
    verifiedAt: isoBj(f["核实"]),
    yuan,
    label: yuan == null ? stripParens(raw) : "",
    face: "",
    counted: yuan != null && !UNCOUNTED_RE.test([title, tags.join(" "), clean(f["怎么领"])].join(" ")),
  };
}

// 页头「- 折价」一句话里带汇率与折算口径：「1 美元约合 6.66 元」「（一般用量，缓存命中 : 输入 : 输出 = 7 : 2 : 1）」
function parseBasis(lines) {
  const line = lines.find((l) => /^-\s*折价[：:]/.test(l));
  const usd = line ? /1\s*美元约合\s*([\d.]+)\s*元/.exec(line) : null;
  if (!usd) return null;
  const ratio = /缓存命中\s*:\s*输入\s*:\s*输出\s*=\s*([\d.\s:]+)/.exec(line);
  const mix = /（([^（）]*?)，\s*缓存命中/.exec(line);
  return { mix: mix ? mix[1].trim() : "", ratio: ratio ? ratio[1].replace(/\s*:\s*/g, " : ").trim() : "", usdCny: Number(usd[1]) };
}

export function parseFreeTokensMarkdown(md) {
  const lines = String(md == null ? "" : md).split(/\r?\n/);
  const deals = [];
  let section = "";
  let cur = null;
  const flush = () => {
    if (!cur) return;
    const d = buildDeal(cur.section, cur.title, cur.fields);
    if (d.provider && d.title) deals.push(d);
    cur = null;
  };
  for (const line of lines) {
    const h2 = HEAD_RE.exec(line);
    if (h2) { flush(); section = h2[1]; continue; }
    const h3 = DEAL_RE.exec(line);
    if (h3) { flush(); cur = { section, title: h3[1], fields: {} }; continue; }
    if (!cur) continue;
    const f = FIELD_RE.exec(line);
    if (f) cur.fields[f[1].trim()] = f[2];
  }
  flush();
  // 页面结构变了就报错，别把空数据写进 page/data.js
  if (!deals.length) throw new Error("free-tokens.md 未解析到任何羊毛条目（页面结构可能已变）");
  const upd = lines.find((l) => /^-\s*更新[：:]/.test(l));
  return { deals, ended: [], basis: parseBasis(lines), serverNow: upd ? isoBj(upd) : null, expiresAt: null };
}