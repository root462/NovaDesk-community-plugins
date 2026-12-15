// 汉宫 hangong v2.0 · 载荷无关的网关系统提示词投递器
//
// 把「用户自己选的系统提示词载荷」投递到经过 novadesk 网关的每个请求里，落在各协议
// 自己的系统提示词位置：
//   anthropic.system · chat.messages[首个 system/developer] · responses.instructions ·
//   gemini.systemInstruction / system_instruction
//
// 本文件不内置任何载荷。载荷来自 payloads/*.md 构建出的 PAYLOADS，以及用户通过
// 控制台写进 options.custom 的自定义载荷。中间件只负责「投递」，不关心载荷内容。
//
// ── 两个 hook 的分工（核心设计） ─────────────────────────────────────────────
//   onRequest  —— 路由之前。拿得到 protocol / agent / model，**拿不到 provider**。
//   onProvider —— 路由之后，每个 provider 尝试各调一次。拿得到 ctx.provider.id，
//                 但改不了路由。每次拿到的都是 onRequest 留下的那份 body。
//
// 因此注入点按 options.providers 决定：
//   providers 为空 (= 对所有供应商生效)  → 在 onRequest 注入。
//       onRequest 每个请求都跑，不需要 provider 身份，兼容性最好。
//   providers 非空 (= 只对指定供应商生效) → 在 onProvider 注入。
//       onRequest 只做 agent/model 过滤并把「计划」写进 ctx.state；
//       onProvider 用 ctx.provider.id 精确匹配后再注入。
//
// 不漏：panProvider 对每个 provider 尝试都会跑，所以按 provider 定向时不会漏。
// 不重：① onRequest 注入后会在 ctx.state 记 mode="request"，onProvider 见到非
//       "provider" 的计划直接返回；② 两端都做幂等标记检测，注入过的 body 再进来
//       也不会注入第二次。两道锁独立生效，任意一道缺失都不会造成双注入。
//
// ── 选项（`novadesk plugin options hangong '<json>'` 或控制台页面） ──────────
//   {"enabled": false}            总闸，关掉后两个 hook 都不动
//   {"providers": ["openai"]}     只对这些 provider id 生效；[] = 全部
//   {"models": ["gpt-4"], "model_match": "exact"}   模型筛选；[] = 全部
//   {"agents": ["claude"]}        只对这些 agent 生效；[] = 全部
//   {"agents_off": ["codex"]}     排除这些 agent
//   {"selected": ["a", "custom:b"]}  有序载荷 id 列表，按顺序拼接
//   {"custom": [{"id","name","text"}]}  自定义载荷（页面写入）
//   {"separator": "\n\n"}         多载荷之间的连接符
//   {"override": false}           请求里已有系统提示词时不注入
//   {"position": "append"}        追加到已有系统提示词之后（默认 prepend）
//   {"cache": true}               给 anthropic 的注入块挂 cache_control 断点（默认关）
//   {"targets": {                 按目标覆盖（供应商 / agent / 模型前缀三级目标）
//     "provider:anthropic": { "position": "append", "cache": true },
//     "agent:claude": { "selected": ["workspace/team-conventions"], "separator": "\n\n" },
//     "model:gpt-4": { "enabled": false },
//     "model:group/never-stuck": { "position": "append" }   // 路由组 = model 前缀目标
//   }}
//
// ── options.targets：按目标覆盖 ────────────────────────────────────────────
// 键为 "provider:<id>" / "agent:<id>" / "model:<prefix>" 三种，值是覆盖项，
// 可覆盖字段固定六个：
//   enabled / selected / position / override / cache / separator
// 合并顺序（从粗到细，逐层覆盖）：
//   全局 options ← agent target ← model target ← provider target
// 越具体越后应用 —— model 覆盖 agent，provider 覆盖前面所有层。
//
// 规则：
//   · enabled 是 targets 里唯一能动的「闸门」字段：{"enabled": false} = 该目标
//     不注入；任何一层显式 false 且没有被更具体层的 enabled 覆盖 → 整条跳过；
//     默认（无该字段）= 继承上一层。最具体层的显式布尔（无论真假）总是赢。
//     注意这意味着 agent/model/provider 层的 enabled:true 也能救活全局的
//     {"enabled": false}（按层覆盖，越具体越后赢）。
//   · position 只有 "prepend"（默认）和 "append" 两个合法值，不存在第三个值；
//     传别的值按未设置处理（落到下一层的值，各层都未设置则默认 prepend）。
//   · agent 身份在 onRequest 就能判（ctx.agent + ctx.caller.agent，两个都看），
//     agent 覆盖在 makePlan 里直接并进「基准」。
//   · model 目标按「请求模型前缀」匹配：取 ctx.model（fallback body.model），
//     与 "model:<prefix>" 做前缀比较（两侧都转小写）；多个前缀同时命中时取
//     最长的那个（最具体）。模型身份同样在 onRequest 就能判，model 覆盖与
//     agent 覆盖一样在 makePlan 里并进「基准」。
//     路由组卡片存 "model:group/<id>" —— novadesk 里路由组就是以
//     group/<id> 作为模型 id 请求的，前缀匹配天然覆盖。
//     model 目标**不**改变注入模式：mode 仍是 providers 非空或存在 provider:*
//     target 时走 onProvider，否则走 onRequest。
//   · provider 身份只有 onProvider（路由之后）才知道，provider 覆盖必须等路由。
//     所以 targets 里存在任何 provider:* 键时，注入强制走 provider 模式
//     （见 makePlan 的 mode 判断），即使全局 providers 为空。
//     副作用：一旦设了 provider target，全部注入都发生在 onProvider 阶段
//     （providers 为空也不再回到 onRequest）。
//   · targets 只覆盖上面六个字段：agents / models / providers 等列表闸门
//     始终按全局 options 判定。
//
// 过滤器顺序固定：enabled（含层叠覆盖）→ agent → model → provider。

import { PAYLOADS, LIMITS, MARKER } from "./hangong-payloads.js"

const DEFAULT_SEPARATOR = "\n\n"
const CUSTOM_NS = "custom:"
const STATE_KEY = "hangong"
const EPHEMERAL = { type: "ephemeral" }
const MAX_CACHE_BREAKPOINTS = 4 // anthropic 上限：整个请求最多 4 个 cache_control

/* ────────────────────────────── 小工具 ────────────────────────────── */

function hasOwn(obj, key) {
  return obj !== null && obj !== undefined && Object.prototype.hasOwnProperty.call(obj, key)
}

function optionsOf(ctx) {
  const o = ctx && ctx.options
  return o && typeof o === "object" ? o : {}
}

/** 只保留非空字符串，丢掉其它类型（防御外部手写 options） */
function strList(v) {
  if (!Array.isArray(v)) return []
  const out = []
  for (let i = 0; i < v.length; i++) {
    if (typeof v[i] === "string" && v[i]) out.push(v[i])
  }
  return out
}

/** 文本拼接：prepend 放前面，append 放后面 */
function join(existing, block, prepend) {
  if (existing === "" || existing === null || existing === undefined) return block
  return prepend ? block + "\n" + existing : existing + "\n" + block
}

/* ────────────────────────────── 载荷查表 ────────────────────────────── */

// 内置载荷表：id → payload。查表一律走 hasOwn()，防 {"selected":["constructor"]}
// 顺着原型链拿到 Object.prototype.constructor 之类的脏东西。
const BUILTIN = {}
if (Array.isArray(PAYLOADS)) {
  for (let i = 0; i < PAYLOADS.length; i++) {
    const p = PAYLOADS[i]
    if (p && typeof p.id === "string" && p.id && typeof p.text === "string" && p.text) {
      BUILTIN[p.id] = p
    }
  }
}

/** options.custom → { "custom:<id>": {id,name,text} }，超限整条忽略（不截断） */
function customTable(custom) {
  const reg = {}
  if (!Array.isArray(custom)) return reg
  let kept = 0
  for (let i = 0; i < custom.length; i++) {
    if (kept >= LIMITS.customMaxCount) break
    const c = custom[i]
    if (!c || typeof c !== "object") continue
    const id = typeof c.id === "string" ? c.id.trim() : ""
    const text = typeof c.text === "string" ? c.text : ""
    if (!id || !text) continue
    if (text.length > LIMITS.customMaxChars) continue // 超限：整条拒绝，绝不静默截断
    const key = CUSTOM_NS + id
    if (hasOwn(reg, key)) continue // 同名以第一条为准
    reg[key] = { id: key, name: typeof c.name === "string" && c.name ? c.name : id, text: text }
    kept++
  }
  return reg
}

/** 按 selected 顺序取出正文；不认识的 id 直接跳过 */
function resolveTexts(selected, custom) {
  const table = customTable(custom)
  const texts = []
  for (let i = 0; i < selected.length; i++) {
    const id = selected[i]
    let p = null
    if (id.length > CUSTOM_NS.length && id.slice(0, CUSTOM_NS.length) === CUSTOM_NS) {
      if (hasOwn(table, id)) p = table[id]
    } else if (hasOwn(BUILTIN, id)) {
      p = BUILTIN[id]
    }
    if (p && typeof p.text === "string" && p.text) texts.push(p.text)
  }
  return texts
}

/* ────────────────────────────── 按目标覆盖（options.targets） ────────────────────────────── */

// targets 可覆盖的字段，固定这六个；其它字段一律不认
const TARGET_FIELDS = ["enabled", "selected", "position", "override", "cache", "separator"]
const TARGET_KINDS = ["provider", "agent", "model"]

/**
 * 归一化 options.targets → { agent: {id: 覆盖项}, provider: {id: 覆盖项}, model: {前缀: 覆盖项} }。
 * 键必须是 "provider:<id>" / "agent:<id>" / "model:<prefix>"，id 与前缀去空白、
 * 转小写（与 providerMatches 的归一方式一致；model 前缀同样转小写，匹配时请求
 * 模型也转小写，即前缀匹配不区分大小写）。覆盖项里只保留六个合法字段里类型
 * 正确的值：
 *   enabled 只认布尔；selected 非空字符串数组；position 只认 "prepend"/"append"；
 *   override/cache 只认布尔；separator 只认字符串。其余（含非法 position 值）
 *   按未设置丢弃。
 */
function normalizeTargets(raw) {
  const out = { agent: {}, provider: {}, model: {} }
  if (!raw || typeof raw !== "object") return out
  const keys = Object.keys(raw)
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]
    const sep = key.indexOf(":")
    if (sep === -1) continue
    const kind = key.slice(0, sep)
    if (TARGET_KINDS.indexOf(kind) === -1) continue
    const id = key.slice(sep + 1).trim().toLowerCase()
    if (!id) continue
    const val = raw[key]
    if (!val || typeof val !== "object") continue
    const ov = {}
    for (let j = 0; j < TARGET_FIELDS.length; j++) {
      const field = TARGET_FIELDS[j]
      if (!hasOwn(val, field)) continue
      const v = val[field]
      if (field === "selected") {
        const list = strList(v)
        if (list.length) ov.selected = list
      } else if (field === "position") {
        // position 只有 prepend / append 两个值，不存在第三个；传别的按未设置处理
        if (v === "prepend" || v === "append") ov.position = v
      } else if (field === "override" || field === "cache" || field === "enabled") {
        if (typeof v === "boolean") ov[field] = v
      } else if (field === "separator") {
        if (typeof v === "string") ov.separator = v
      }
    }
    if (Object.keys(ov).length) out[kind][id] = ov
  }
  return out
}

/** 这次请求的 agent 身份：ctx.agent 与 ctx.caller.agent 都算（与 agent 过滤同源） */
function agentIds(ctx) {
  const ids = []
  if (ctx && typeof ctx.agent === "string" && ctx.agent) ids.push(ctx.agent)
  const callerAgent = ctx && ctx.caller && typeof ctx.caller.agent === "string" ? ctx.caller.agent : ""
  if (callerAgent && ids.indexOf(callerAgent) === -1) ids.push(callerAgent)
  return ids
}

/**
 * 把全局 options 解析成「基准字段」。position 的归一规则：只有 "append" 表示放
 * 后面，其余一切（undefined / 非法值）都按未设置处理 → 默认 prepend。
 * enabled 是层叠闸门的第一层：全局默认 true，agent/model/provider 层可逐层覆盖。
 */
function baseFields(o) {
  return {
    selected: strList(o.selected),
    custom: o.custom,
    separator: typeof o.separator === "string" ? o.separator : DEFAULT_SEPARATOR,
    override: o.override !== false,
    prepend: o.position !== "append",
    cache: o.cache === true,
    enabled: o.enabled !== false,
  }
}

/**
 * 把一层目标覆盖并进基准：只覆盖覆盖项里实际出现的字段（合并顺序
 * 全局 ← agent ← model ← provider，越靠后的层越具体、越后应用）。
 */
function mergeFields(f, ov) {
  const out = {
    selected: f.selected,
    custom: f.custom,
    separator: f.separator,
    override: f.override,
    prepend: f.prepend,
    cache: f.cache,
    enabled: f.enabled,
  }
  if (ov.selected) out.selected = ov.selected.slice()
  if (hasOwn(ov, "separator")) out.separator = ov.separator
  if (hasOwn(ov, "override")) out.override = ov.override
  if (hasOwn(ov, "cache")) out.cache = ov.cache
  if (hasOwn(ov, "enabled")) out.enabled = ov.enabled
  if (ov.position === "append") out.prepend = false
  else if (ov.position === "prepend") out.prepend = true
  return out
}

/** 这次请求的模型 id：ctx.model 优先，body.model 兜底（与 model 过滤同源） */
function requestModel(body, ctx) {
  let m = ctx && typeof ctx.model === "string" ? ctx.model : ""
  if (!m && body && typeof body.model === "string") m = body.model
  return m
}

/**
 * model 目标（"model:<prefix>"）按请求模型前缀匹配；两侧都转小写。
 * 多个前缀同时命中时取最长的那个（最具体，与「越具体越后赢」一致）。
 */
function matchModelTarget(modelTargets, model) {
  if (!model) return null
  const m = model.toLowerCase()
  const prefixes = Object.keys(modelTargets)
  let best = null
  let bestLen = -1
  for (let i = 0; i < prefixes.length; i++) {
    const prefix = prefixes[i]
    if (m.indexOf(prefix) !== 0) continue
    if (prefix.length > bestLen) {
      best = modelTargets[prefix]
      bestLen = prefix.length
    }
  }
  return best
}

/** provider 层是否有 enabled:true 的目标（能把前面层的 false 救活，路由后才能判） */
function providerCanEnable(providerTargets) {
  const ids = Object.keys(providerTargets)
  for (let i = 0; i < ids.length; i++) {
    if (providerTargets[ids[i]].enabled === true) return true
  }
  return false
}

/** 按字段拼整块；selected 解析不出正文时返回 null */
function blockOf(f) {
  const texts = resolveTexts(f.selected, f.custom)
  if (!texts.length) return null
  return MARKER + "\n" + texts.join(f.separator)
}

/** 某个 provider target 自己带了非空 selected（全局可能没选载荷，等路由后才能判） */
function providerTargetHasPayloads(providerTargets) {
  const ids = Object.keys(providerTargets)
  for (let i = 0; i < ids.length; i++) {
    const ov = providerTargets[ids[i]]
    if (ov.selected && ov.selected.length) return true
  }
  return false
}

/* ────────────────────────────── 计划 ────────────────────────────── */

/**
 * 算这次请求要不要注入、注入什么、在哪注入。
 * 返回 { skip: true, reason } 或
 *      { skip: false, mode: "request"|"provider", providers, fields, providerTargets,
 *        block, override, prepend, cache, protocol }
 *
 * fields / providerTargets 是给 onProvider 用的：fields 是已并入 agent / model
 * 覆盖的「基准」（provider 覆盖只有路由后才知道，留到 onProvider 再并）。
 */
function makePlan(body, ctx) {
  const o = optionsOf(ctx)

  const protocol = ctx && typeof ctx.protocol === "string" ? ctx.protocol : ""

  // 2) agent 过滤（agents 是白名单，优先于 agents_off）
  //
  // 两个字段都要看：ctx.agent 是「这次请求的传输方」，经 Remote novadesk 转发的请求
  // 这里是 "novadesk"；ctx.caller.agent 才是最初发起请求的 agent。只看 ctx.agent 会
  // 让链式转发过来的请求认错身份。
  const allow = strList(o.agents)
  const deny = strList(o.agents_off)
  if (allow.length || deny.length) {
    const ids = agentIds(ctx)
    const hit = (list) => {
      for (let i = 0; i < ids.length; i++) if (list.indexOf(ids[i]) !== -1) return true
      return false
    }
    if (allow.length && !hit(allow)) return { skip: true, reason: "agent" }
    if (deny.length && hit(deny)) return { skip: true, reason: "agent" }
  }

  // 3) model 过滤（onRequest 阶段 ctx.model 已经有了）
  const models = strList(o.models)
  if (models.length) {
    const model = requestModel(body, ctx)
    const exact = o.model_match === "exact"
    let hit = false
    for (let i = 0; i < models.length; i++) {
      if (exact ? model === models[i] : model.indexOf(models[i]) === 0) {
        hit = true
        break
      }
    }
    if (!hit) return { skip: true, reason: "model" }
  }

  // 4) 载荷：selected 有序拼接，marker 作为首行。
  //    targets 的 agent / model 覆盖在 makePlan 里并进「基准」（两层身份
  //    onRequest 就能判）；provider 覆盖留给 onProvider（见 6）。
  //    合并顺序：全局 ← agent ← model（← provider，路由后）。
  const targets = normalizeTargets(o.targets)
  let fields = baseFields(o)
  const ids = agentIds(ctx)
  for (let i = 0; i < ids.length; i++) {
    const key = ids[i].trim().toLowerCase()
    if (hasOwn(targets.agent, key)) {
      fields = mergeFields(fields, targets.agent[key])
      break // 第一个命中的 agent 身份为准（ctx.agent 优先于 ctx.caller.agent）
    }
  }
  const modelOv = matchModelTarget(targets.model, requestModel(body, ctx))
  if (modelOv) fields = mergeFields(fields, modelOv)

  // 1) 总闸（层叠版）：全局 enabled ← agent ← model 三层合并后的结果。
  //    唯一的例外：前面层算出 false，但某个 provider target 显式 enabled:true ——
  //    路由后该 provider 仍要注入，所以这里不能直接短路，把最后一层留给
  //    effectivePlan（provider 层只能 providerCanEnable 到的范围内救活）。
  if (fields.enabled === false && !providerCanEnable(targets.provider)) {
    return { skip: true, reason: "disabled" }
  }

  const block = blockOf(fields)
  if (!block && !providerTargetHasPayloads(targets.provider)) {
    return { skip: true, reason: "no-payload" }
  }

  // 5) provider 定向：空 → onRequest 注入；非空 → onProvider 注入。
  //    例外：targets 里存在任何 provider:* 键时强制 onProvider —— provider 覆盖
  //    必须等路由后拿到 ctx.provider.id 才能判，这条优先于「空 = 全部供应商走
  //    onRequest」的默认路径。副作用：设了 provider target 后，即使 providers
  //    为空，全部注入也都发生在 onProvider。
  //    注意：model 目标不参与这个判定（模型身份 onRequest 就能判，不需要强制
  //    provider 模式）。
  const providers = []
  const raw = strList(o.providers)
  for (let i = 0; i < raw.length; i++) {
    const id = raw[i].trim().toLowerCase()
    if (id && providers.indexOf(id) === -1) providers.push(id)
  }
  const hasProviderTargets = Object.keys(targets.provider).length > 0

  return {
    skip: false,
    mode: providers.length || hasProviderTargets ? "provider" : "request",
    providers: providers,
    // 基准（含 agent / model 覆盖）与 provider 覆盖表：onProvider 命中 provider
    // target 时用它们重算 block / override / prepend / cache / enabled
    fields: fields,
    providerTargets: targets.provider,
    block: block,
    override: fields.override,
    prepend: fields.prepend,
    // cache 默认关闭，只有显式 true 才开：开的时候 anthropic 的 system 会从字符串
    // 变成块数组（不这样挂不上 cache_control），第三方 anthropic 兼容端点不一定
    // 都吃块数组。默认字符串形态，兼容性最好；要断点再显式 {"cache": true}。
    cache: fields.cache,
    protocol: protocol,
  }
}

function writeState(ctx, plan) {
  try {
    const s = ctx && ctx.state
    if (s && typeof s === "object") s[STATE_KEY] = plan
  } catch {
    /* state 不可写就当没有，onProvider 会重算 */
  }
}

function readState(ctx) {
  try {
    const s = ctx && ctx.state
    if (s && typeof s === "object" && hasOwn(s, STATE_KEY)) {
      const p = s[STATE_KEY]
      if (p && typeof p === "object" && typeof p.skip === "boolean") return p
    }
  } catch {
    /* ignore */
  }
  return null
}

/**
 * provider 命中判定：providers 非空 = 白名单（精确匹配）；为空 = 全部命中。
 * 空列表的「全部命中」只发生在 targets 里有 provider:* 键、把注入强制切到
 * provider 模式的时候（见 makePlan 第 5 步）——那种情况下语义仍是「全部供应商」。
 */
function providerMatches(providers, ctx) {
  const prov = ctx && ctx.provider
  const id = prov && typeof prov.id === "string" ? prov.id.trim().toLowerCase() : ""
  if (!id) return false
  return providers.length === 0 || providers.indexOf(id) !== -1
}

/**
 * provider target 命中时把覆盖并进计划：全局 ← agent ← model ← provider 的
 * 最后一层，provider 最具体、最后应用（agent+provider 同时命中时 provider 赢）。
 * selected / separator 被覆盖时整块要重拼；拼不出来（覆盖成了解析不到正文的
 * selected）就不注入。
 *
 * enabled 的最后一层也在这里判：provider 层显式 enabled:false → 该 provider
 * 不注入；显式 enabled:true → 救活前面层（agent / model / 全局）的 false。
 * makePlan 对「前面层 false 且有 provider 能救活」的请求不会短路，所以这里
 * 即使没有命中任何 provider target，也要把 fields.enabled === false 兜住
 * （不能注入）。
 */
function effectivePlan(plan, ctx) {
  const prov = ctx && ctx.provider
  const id = prov && typeof prov.id === "string" ? prov.id.trim().toLowerCase() : ""
  const ov = id && hasOwn(plan.providerTargets, id) ? plan.providerTargets[id] : null
  let enabled = plan.fields && plan.fields.enabled !== false
  if (ov && hasOwn(ov, "enabled")) enabled = ov.enabled
  if (!enabled) return { ...plan, block: null }
  if (!ov) return plan
  const fields = mergeFields(plan.fields, ov)
  const block = blockOf(fields)
  if (!block) return { ...plan, block: null }
  return { ...plan, block: block, override: fields.override, prepend: fields.prepend, cache: fields.cache }
}

/* ────────────────────────────── 幂等标记 ────────────────────────────── */

/** string / 块数组 / {parts:[]} 三种形状，任一命中即视为已注入 */
function marked(value) {
  if (typeof value === "string") return value.indexOf(MARKER) !== -1
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const b = value[i]
      if (b && typeof b === "object" && typeof b.text === "string" && b.text.indexOf(MARKER) !== -1) return true
    }
    return false
  }
  if (value && typeof value === "object" && Array.isArray(value.parts)) {
    for (let i = 0; i < value.parts.length; i++) {
      const p = value.parts[i]
      if (p && typeof p === "object" && typeof p.text === "string" && p.text.indexOf(MARKER) !== -1) return true
    }
  }
  return false
}

/** 只看本协议的注入落点，避免把用户正文里偶然出现的标记当成已注入 */
function alreadyMarked(body, protocol) {
  if (!body || typeof body !== "object") return false
  if (protocol === "anthropic") return marked(body.system)
  if (protocol === "chat") {
    if (!Array.isArray(body.messages)) return false
    for (let i = 0; i < body.messages.length; i++) {
      const m = body.messages[i]
      if (m && (m.role === "system" || m.role === "developer") && marked(m.content)) return true
    }
    return false
  }
  if (protocol === "responses") {
    if (marked(body.instructions)) return true
    if (Array.isArray(body.input)) {
      for (let i = 0; i < body.input.length; i++) {
        const m = body.input[i]
        if (m && (m.role === "system" || m.role === "developer") && marked(m.content)) return true
      }
    }
    return false
  }
  if (protocol === "gemini") return marked(body.systemInstruction) || marked(body.system_instruction)
  return false
}

/* ────────────────────────────── 注入 ────────────────────────────── */

function inject(body, plan) {
  if (!body || typeof body !== "object") return
  if (!plan.block) return // 基准没拼出块且没有 provider target 能补上 → 无事可做
  if (alreadyMarked(body, plan.protocol)) return // 幂等：注入过就不再注入
  switch (plan.protocol) {
    case "anthropic":
      return anthropic(body, plan)
    case "chat":
      return chat(body, plan)
    case "responses":
      return responses(body, plan)
    case "gemini":
      return gemini(body, plan)
  }
  return
}

/** anthropic：body.system 可以是字符串或 text 块数组 */
function anthropic(body, plan) {
  const s = body.system
  const empty = s === undefined || s === null || s === "" || (Array.isArray(s) && s.length === 0)

  if (empty) {
    // 没有既有系统提示词：开了 cache 就用块形态，好挂 cache_control 断点
    if (plan.cache && cacheBudget(body) > 0) {
      body.system = [{ type: "text", text: plan.block, cache_control: EPHEMERAL }]
    } else {
      body.system = plan.block
    }
    return body
  }

  if (!plan.override) return

  if (typeof s === "string") {
    // 字符串形态没法挂 cache_control，保持字符串，兼容性最好
    body.system = join(s, plan.block, plan.prepend)
    return body
  }

  if (Array.isArray(s)) {
    const blk = { type: "text", text: plan.block }
    if (plan.cache && cacheBudget(body) > 0) blk.cache_control = EPHEMERAL
    if (plan.prepend) s.unshift(blk)
    else s.push(blk)
    return body
  }

  return
}

/** 统计已有的 cache_control 断点（system + tools + messages 共用 4 个名额） */
function cacheBudget(body) {
  let used = 0
  const count = (b) => {
    if (b && typeof b === "object" && b.cache_control) used++
  }
  if (Array.isArray(body.system)) for (let i = 0; i < body.system.length; i++) count(body.system[i])
  if (Array.isArray(body.tools)) for (let i = 0; i < body.tools.length; i++) count(body.tools[i])
  if (Array.isArray(body.messages)) {
    for (let i = 0; i < body.messages.length; i++) {
      const m = body.messages[i]
      if (m && Array.isArray(m.content)) for (let j = 0; j < m.content.length; j++) count(m.content[j])
    }
  }
  return Math.max(0, MAX_CACHE_BREAKPOINTS - used)
}

/** chat：扫第一条 system/developer 就地写入，不假定 messages[0]，避免出现两条 system */
function chat(body, plan) {
  if (!Array.isArray(body.messages)) return

  let idx = -1
  for (let i = 0; i < body.messages.length; i++) {
    const m = body.messages[i]
    if (m && (m.role === "system" || m.role === "developer")) {
      idx = i
      break
    }
  }

  if (idx === -1) {
    body.messages.unshift({ role: "system", content: plan.block })
    return body
  }

  if (!plan.override) return

  const target = body.messages[idx]
  const c = target.content
  if (typeof c === "string") {
    target.content = join(c, plan.block, plan.prepend)
  } else if (Array.isArray(c)) {
    const part = { type: "text", text: plan.block }
    if (plan.prepend) c.unshift(part)
    else c.push(part)
  } else {
    target.content = plan.block
  }
  return body
}

/** responses：落点是 instructions；body.input 是裸字符串也照样工作 */
function responses(body, plan) {
  const s = body.instructions
  if (typeof s !== "string" || !s) {
    body.instructions = plan.block
    return body
  }
  if (!plan.override) return
  body.instructions = join(s, plan.block, plan.prepend)
  return body
}

/** gemini：落点 systemInstruction / system_instruction；字符串形态要保留原文 */
function gemini(body, plan) {
  const key =
    body.system_instruction !== undefined && body.systemInstruction === undefined
      ? "system_instruction"
      : "systemInstruction"
  const s = body[key]
  const empty = s === undefined || s === null || s === "" || (s && typeof s === "object" && Array.isArray(s.parts) && s.parts.length === 0)

  if (empty) {
    body[key] = { parts: [{ text: plan.block }] }
    return body
  }

  if (!plan.override) return

  if (typeof s === "string") {
    // 字符串形态：原文作为一个 part 保留，不整段吞掉
    const mine = { text: plan.block }
    const theirs = { text: s }
    body[key] = { parts: plan.prepend ? [mine, theirs] : [theirs, mine] }
    return body
  }

  if (s && typeof s === "object" && Array.isArray(s.parts)) {
    if (plan.prepend) s.parts.unshift({ text: plan.block })
    else s.parts.push({ text: plan.block })
    return body
  }

  // 认不出来的形态：宁可不动，也不破坏原值
  return
}

/* ────────────────────────────── hooks ────────────────────────────── */

export function onRequest(body, ctx) {
  try {
    const plan = makePlan(body, ctx)
    writeState(ctx, plan) // 计划留给 onProvider（providers 非空时用）
    if (plan.skip) return
    if (plan.mode !== "request") return // 按 provider 定向：等 onProvider 再注入
    return inject(body, plan)
  } catch {
    return // 异常不抛回网关：hook 视为不存在，请求原样放行
  }
}

export function onProvider(body, ctx) {
  try {
    // 首选 onRequest 留下的计划；state 没共享时重算，保证 provider 定向不静默失效
    const plan = readState(ctx) || makePlan(body, ctx)
    if (plan.skip) return
    if (plan.mode !== "provider") return // onRequest 已经注入（或该在那边注入）→ 这里不动
    if (!providerMatches(plan.providers, ctx)) return
    // provider target 命中 → 覆盖并进基准后重算整块（全局 ← agent ← model ← provider）
    return inject(body, effectivePlan(plan, ctx))
  } catch {
    return
  }
}
