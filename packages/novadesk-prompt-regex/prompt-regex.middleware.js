// NovaDesk 网关中间件：按供应商（可选按模型）对提示词做正则替换。
//
// 配置在插件页里编辑，存为：
//   {
//     "enabled": true,
//     "rules": [
//       { "id": "r1", "enabled": true, "provider": "codex", "model": "",
//         "target": "system", "pattern": "Claude Code", "flags": "gi",
//         "replacement": "My Agent" }
//     ]
//   }
//
// 只在 onProvider 里改：请求路由到某个供应商后才动手，所以按供应商的规则
// 不会因为故障切换串到另一个供应商身上；每一轮尝试都从 onRequest 留下的
// 原始 body 开始，不会叠加。只改提示词文本（system / messages / all 由规则
// 的 target 决定），工具定义、图片、参数都不碰。正则写错、body 冻结、字段
// 类型异常都只跳过当次改动，绝不把请求弄失败。

const MAX_RULES = 200;
const MAX_PATTERN = 4000;
const MAX_REPLACEMENT = 100 * 1024;
const MAX_TEXT = 512 * 1024;
const ALLOWED_FLAGS = "gimsu";
const PROTOCOLS = new Set(["anthropic", "chat", "responses", "gemini"]);

function isEnabled(v) {
  if (v === true || v === 1) return true;
  if (typeof v === "string") {
    const s = v.trim().toLowerCase();
    return s === "true" || s === "1" || s === "on" || s === "yes";
  }
  return false;
}

function optionObject(ctx) {
  return ctx && ctx.options && typeof ctx.options === "object" ? ctx.options : {};
}

// 只保留真正支持的标志；g 不默认加，页面上是显式选项。
function flagString(v) {
  if (typeof v !== "string") return "g";
  let out = "";
  for (const ch of "gimsu") {
    if (v.includes(ch) && !out.includes(ch)) out += ch;
  }
  return out;
}

// 同时接受页面的单数字段（provider/model）和手写配置的数组字段
// （providers/models）。单数字段里用逗号分隔多个值。
function listOf(single, many) {
  const list = [];
  if (typeof single === "string") list.push(...single.split(","));
  else if (Array.isArray(single)) list.push(...single);
  if (typeof many === "string") list.push(...many.split(","));
  else if (Array.isArray(many)) list.push(...many);
  const out = [];
  for (const item of list) {
    if (typeof item !== "string") continue;
    const s = item.trim().toLowerCase();
    if (s) out.push(s);
  }
  return out;
}

function providerList(rule) {
  return listOf(rule && rule.provider, rule && rule.providers);
}

function normalizeRules(o) {
  const raw = Array.isArray(o.rules) ? o.rules : [];
  const out = [];
  for (let i = 0; i < raw.length && out.length < MAX_RULES; i++) {
    const r = raw[i];
    if (!r || typeof r !== "object") continue;
    if (r.enabled === false) continue;
    const pattern = typeof r.pattern === "string" ? r.pattern : "";
    if (!pattern || pattern.length > MAX_PATTERN) continue;
    const replacement = typeof r.replacement === "string" ? r.replacement : "";
    if (replacement.length > MAX_REPLACEMENT) continue;
    out.push({
      pattern,
      flags: flagString(r.flags),
      replacement,
      target: r.target === "messages" || r.target === "all" ? r.target : "system",
      providers: providerList(r),
      models: modelList(r),
    });
  }
  return out;
}

function modelList(rule) {
  return listOf(rule && rule.model, rule && rule.models);
}

// 模型 id 是 provider/model 形式；路由组的请求在路由前可能是 group/model。
// 把每一段前缀都算成候选，所以短名和全名都能对上。
function modelSegments(id) {
  const s = String(id || "").trim().toLowerCase();
  if (!s) return [];
  const parts = s.split("/").filter(Boolean);
  const out = [];
  for (let i = 1; i < parts.length; i++) out.push(parts.slice(0, i).join("/"));
  return out;
}

function providerCandidates(ctx, body) {
  const set = new Set();
  const add = (v) => {
    if (typeof v !== "string") return;
    const s = v.trim().toLowerCase();
    if (s) set.add(s);
  };
  const p = ctx && ctx.provider;
  if (p && typeof p === "object") {
    add(p.id);
    add(p.name);
  }
  const models = [];
  if (p && typeof p.model === "string") models.push(p.model);
  if (body && typeof body.model === "string") models.push(body.model);
  if (ctx && typeof ctx.model === "string") models.push(ctx.model);
  for (const m of models) {
    add(m);
    for (const seg of modelSegments(m)) add(seg);
  }
  return [...set];
}

function matchesTarget(want, candidates) {
  if (!want) return true;
  if (!candidates.length) return false;
  const w = want.toLowerCase();
  const prefix = w.endsWith("*");
  const head = prefix ? w.slice(0, -1) : w;
  for (const c of candidates) {
    if (prefix ? c.startsWith(head) : c === w) return true;
  }
  return false;
}

function matchesProvider(rule, candidates) {
  if (!rule.providers.length) return true;
  for (const want of rule.providers) {
    if (matchesTarget(want, candidates)) return true;
  }
  return false;
}

function matchesModel(rule, candidates) {
  if (!rule.models.length) return true;
  for (const want of rule.models) {
    if (matchesTarget(want, candidates)) return true;
  }
  return false;
}

function modelCandidates(ctx, body) {
  const set = new Set();
  const add = (v) => {
    if (typeof v !== "string") return;
    const s = v.trim().toLowerCase();
    if (!s) return;
    set.add(s);
    const parts = s.split("/").filter(Boolean);
    if (parts.length > 1) {
      set.add(parts[parts.length - 1]);
      set.add(parts.slice(1).join("/"));
    }
  };
  const p = ctx && ctx.provider;
  if (p && typeof p.model === "string") add(p.model);
  if (body && typeof body.model === "string") add(body.model);
  if (ctx && typeof ctx.model === "string") add(ctx.model);
  return [...set];
}

// ---------------------------------------------------------------------------
// 协议与文本定位
// ---------------------------------------------------------------------------

const ALIASES = {
  anthropic: "anthropic",
  claude: "anthropic",
  "anthropic-messages": "anthropic",
  messages: "anthropic",
  chat: "chat",
  "chat-completions": "chat",
  "openai-chat": "chat",
  completions: "chat",
  responses: "responses",
  "openai-responses": "responses",
  gemini: "gemini",
  google: "gemini",
};

function detectProtocol(body) {
  if (!body || typeof body !== "object") return "";
  if (
    body.systemInstruction !== undefined ||
    body.system_instruction !== undefined ||
    Array.isArray(body.contents)
  ) {
    return "gemini";
  }
  if (
    body.instructions !== undefined ||
    Array.isArray(body.input) ||
    typeof body.input === "string"
  ) {
    return "responses";
  }
  if (!Array.isArray(body.messages)) return "";
  for (const m of body.messages) {
    if (m && (m.role === "system" || m.role === "developer")) return "chat";
  }
  if (body.system !== undefined) return "anthropic";
  const model = typeof body.model === "string" ? body.model.toLowerCase() : "";
  if (model.includes("claude")) return "anthropic";
  if (model.includes("gemini")) return "gemini";
  if (/^(gpt|o1|o3|o4|text-)/.test(model)) return "chat";
  for (const m of body.messages) {
    const c = m && m.content;
    if (Array.isArray(c) && c.length && c[0] && typeof c[0] === "object" && c[0].type) {
      return "anthropic";
    }
  }
  return "";
}

// ctx.protocol 是 novadesk 给的协议名。认识就用；给了但不认识时不要猜——
// 那说明是别的 API，碰它只会把请求改坏。没给才按形状识别。
function resolveProtocol(body, ctx) {
  const raw = ctx && typeof ctx.protocol === "string" ? ctx.protocol.trim().toLowerCase() : "";
  if (raw) return ALIASES[raw] || "";
  return detectProtocol(body);
}

function applyToText(text, rules) {
  if (typeof text !== "string" || !text) return text;
  if (text.length > MAX_TEXT) return text;
  let out = text;
  for (const r of rules) {
    const re = compile(r.pattern, r.flags);
    if (!re) continue;
    try {
      re.lastIndex = 0;
      const next = out.replace(re, r.replacement);
      if (next !== out) out = next;
    } catch (err) {
      // 这一条替换失败就跳过，后面的规则继续
    }
  }
  return out;
}

// 编译结果按 pattern+flags 缓存。正则对象本身不跨请求保存 lastIndex：
// 每次 replace 前会重置，见 applyToText。
const cache = new Map();
function compile(pattern, flags) {
  const key = flags + "\u0000" + pattern;
  if (cache.has(key)) return cache.get(key);
  let re = null;
  try {
    re = new RegExp(pattern, flags);
  } catch (err) {
    re = null;
  }
  if (cache.size > 500) cache.clear();
  cache.set(key, re);
  return re;
}

function applyContent(container, rules) {
  const c = container.content;
  if (typeof c === "string") {
    const next = applyToText(c, rules);
    if (next !== c) {
      container.content = next;
      return true;
    }
    return false;
  }
  if (!Array.isArray(c)) return false;
  let changed = false;
  for (const part of c) {
    if (!part || typeof part !== "object") continue;
    if (typeof part.text !== "string") continue;
    if (part.type && part.type !== "text" && part.type !== "input_text") continue;
    const next = applyToText(part.text, rules);
    if (next !== part.text) {
      part.text = next;
      changed = true;
    }
  }
  return changed;
}

function applyAnthropic(body, sysRules, msgRules) {
  let changed = false;
  if (sysRules.length) {
    const s = body.system;
    if (typeof s === "string") {
      const next = applyToText(s, sysRules);
      if (next !== s) {
        body.system = next;
        changed = true;
      }
    } else if (Array.isArray(s)) {
      for (const block of s) {
        if (!block || typeof block !== "object") continue;
        if (typeof block.text !== "string") continue;
        if (block.type && block.type !== "text") continue;
        const next = applyToText(block.text, sysRules);
        if (next !== block.text) {
          block.text = next;
          changed = true;
        }
      }
    }
  }
  if (msgRules.length && Array.isArray(body.messages)) {
    for (const m of body.messages) {
      if (!m || typeof m !== "object") continue;
      if (applyContent(m, msgRules)) changed = true;
    }
  }
  return changed;
}

function applyChat(body, sysRules, msgRules) {
  if (!Array.isArray(body.messages)) return false;
  let changed = false;
  for (const m of body.messages) {
    if (!m || typeof m !== "object") continue;
    const isSystem = m.role === "system" || m.role === "developer";
    const rules = isSystem ? sysRules : msgRules;
    if (!rules.length) continue;
    if (applyContent(m, rules)) changed = true;
  }
  return changed;
}

function applyResponses(body, sysRules, msgRules) {
  let changed = false;
  if (sysRules.length) {
    const ins = body.instructions;
    if (typeof ins === "string") {
      const next = applyToText(ins, sysRules);
      if (next !== ins) {
        body.instructions = next;
        changed = true;
      }
    } else if (Array.isArray(ins)) {
      for (const part of ins) {
        if (!part || typeof part !== "object" || typeof part.text !== "string") continue;
        const next = applyToText(part.text, sysRules);
        if (next !== part.text) {
          part.text = next;
          changed = true;
        }
      }
    }
  }
  if (!Array.isArray(body.input)) return changed;
  for (const item of body.input) {
    if (!item || typeof item !== "object") continue;
    const isSystem = item.role === "system" || item.role === "developer";
    const rules = isSystem ? sysRules : msgRules;
    if (!rules.length) continue;
    if (applyContent(item, rules)) changed = true;
  }
  return changed;
}

function applyGemini(body, sysRules, msgRules) {
  let changed = false;
  if (sysRules.length) {
    for (const key of ["systemInstruction", "system_instruction"]) {
      const s = body[key];
      if (typeof s === "string") {
        const next = applyToText(s, sysRules);
        if (next !== s) {
          body[key] = next;
          changed = true;
        }
        continue;
      }
      if (!s || typeof s !== "object" || !Array.isArray(s.parts)) continue;
      for (const part of s.parts) {
        if (!part || typeof part !== "object" || typeof part.text !== "string") continue;
        const next = applyToText(part.text, sysRules);
        if (next !== part.text) {
          part.text = next;
          changed = true;
        }
      }
    }
  }
  if (msgRules.length && Array.isArray(body.contents)) {
    for (const content of body.contents) {
      if (!content || typeof content !== "object" || !Array.isArray(content.parts)) continue;
      for (const part of content.parts) {
        if (!part || typeof part !== "object" || typeof part.text !== "string") continue;
        const next = applyToText(part.text, msgRules);
        if (next !== part.text) {
          part.text = next;
          changed = true;
        }
      }
    }
  }
  return changed;
}

function apply(body, ctx, rules) {
  if (!body || typeof body !== "object") return undefined;
  if (!rules.system.length && !rules.messages.length) return undefined;
  const protocol = resolveProtocol(body, ctx);
  try {
    let changed = false;
    switch (protocol) {
      case "anthropic":
        changed = applyAnthropic(body, rules.system, rules.messages);
        break;
      case "chat":
        changed = applyChat(body, rules.system, rules.messages);
        break;
      case "responses":
        changed = applyResponses(body, rules.system, rules.messages);
        break;
      case "gemini":
        changed = applyGemini(body, rules.system, rules.messages);
        break;
      default:
        return undefined;
    }
    return changed ? body : undefined;
  } catch (err) {
    // 改不动就原样放行，绝不让中间件把请求弄失败
    return undefined;
  }
}

function splitRules(all) {
  const out = { system: [], messages: [] };
  for (const r of all) {
    if (r.target === "system" || r.target === "all") out.system.push(r);
    if (r.target === "messages" || r.target === "all") out.messages.push(r);
  }
  return out;
}

// onProvider：请求即将发往某个供应商。ctx.provider 有 id、name 和 model，
// 这是按供应商配置最准确的时机；每个供应商尝试各调一次。
export function onProvider(body, ctx) {
  const o = optionObject(ctx);
  if (!isEnabled(o.enabled)) return undefined;
  const all = normalizeRules(o);
  if (!all.length) return undefined;

  const providers = providerCandidates(ctx, body);
  const models = modelCandidates(ctx, body);
  const matched = all.filter(
    (r) => matchesProvider(r, providers) && matchesModel(r, models),
  );
  if (!matched.length) return undefined;

  return apply(body, ctx, splitRules(matched));
}

// onRequest 不参与提示词替换：供应商在路由前还不可靠（路由组尤其如此），
// 在这里按模型前缀猜供应商会把规则套到错误的上游。onProvider 才是准确的。
