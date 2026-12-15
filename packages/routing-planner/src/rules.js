// 规则分类、计划校验、合并导出文档、规则前后差别。
// 规则字段按设计文档「规则的形态」：规划规则只落在 PLANNED_FIELDS 里，
// 带 RETAINED_FIELDS 任一字段的算保留规则（原样保留）。
// 不认识的字段也当保留规则——不理解的东西不改写。

export const PLANNED_FIELDS = ["use", "more", "intent", "compact", "tokens", "images", "useEffort"]
const RETAINED_FIELDS = ["pause", "effort", "agents", "time", "where"]
export const EFFORTS = ["low", "medium", "high", "xhigh", "max"]

// 字段只落在规划字段之内的算规划规则；带保留字段或不认识字段的算保留规则。
export const isPlannedRule = (rule) => {
  if (!rule || typeof rule !== "object" || Array.isArray(rule)) return false
  if (RETAINED_FIELDS.some((f) => f in rule)) return false
  return Object.keys(rule).every((f) => PLANNED_FIELDS.includes(f))
}

// 分成保留和规划两组，两组内都保持原相对顺序。
export const splitRules = (rules) => {
  const retained = []
  const planned = []
  for (const rule of rules || []) (isPlannedRule(rule) ? planned : retained).push(rule)
  return { retained, planned }
}

const isTrue = (v) => v === true
const isPosInt = (v) => Number.isInteger(v) && v > 0
const isMemberId = (id) => typeof id === "string" && id.length > 0

// 规则摘要：主模型加条件，给 diff 用。
const ruleSummary = (rule) => {
  const cond = [rule.intent, rule.compact && "压缩", rule.tokens && `长度≥${rule.tokens}`, rule.images && "带图"]
    .filter(Boolean)
    .join("，")
  return `${rule.use || "(无 use)"}${cond ? ` · ${cond}` : ""}`
}

// 校验规划计划。plan 形如 {classifier?, rules: [规划规则]}。
// noFallbackIds：被用户备注声明「不进替补」的成员 id——它们可以当主模型，但不得出现在任何规则的 more 里。
// 返回 {ok: true, normalized} 或 {ok: false, errors}，errors 每条一句话。
export function validatePlan(plan, { memberIds, knownModelIds, hasClassifier, noFallbackIds = [], maxRules = 20, maxIntents = 6 }) {
  const errors = []
  if (!memberIds || memberIds.length < 2) {
    return { ok: false, errors: [`分组成员不足两个（现有 ${memberIds?.length ?? 0} 个），不规划`] }
  }
  if (!plan || !Array.isArray(plan.rules)) {
    return { ok: false, errors: ["计划里没有 rules 数组"] }
  }
  const rules = plan.rules
  if (rules.length < 1) errors.push(`规划规则至少 1 条`)
  if (rules.length > maxRules) errors.push(`规划规则超过上限 ${maxRules} 条（现在是 ${rules.length} 条）`)

  const known = new Set(knownModelIds || [])
  const normalized = []
  let intents = 0
  rules.forEach((rule, i) => {
    const no = `第 ${i + 1} 条`
    if (!rule || typeof rule !== "object" || Array.isArray(rule)) {
      errors.push(`${no}不是对象`)
      return
    }
    const bad = Object.keys(rule).filter((f) => !PLANNED_FIELDS.includes(f))
    if (bad.length) errors.push(`${no}带白名单外的字段：${bad.join("、")}`)
    // novadesk 要求每条规则至少一个条件，没有条件的整份导入都会被拒收
    if (!("intent" in rule) && !rule.compact && !("tokens" in rule) && !rule.images) {
      errors.push(`${no}没有任何条件（intent、compact、tokens、images 至少要一个），novadesk 会拒收`)
    }
    if (!isMemberId(rule.use)) errors.push(`${no}缺 use 或 use 不是字符串`)
    else if (!memberIds.includes(rule.use)) errors.push(`${no}的 use「${rule.use}」不是分组成员 id`)
    if ("more" in rule) {
      if (!Array.isArray(rule.more) || !rule.more.every(isMemberId)) errors.push(`${no}的 more 不是字符串数组`)
      else rule.more.forEach((id) => { if (!memberIds.includes(id)) errors.push(`${no}的替补「${id}」不是分组成员 id`) })
    }
    const members = new Set([rule.use, ...(Array.isArray(rule.more) ? rule.more : [])].filter(isMemberId))
    if (members.size < 2) errors.push(`${no}只有 ${members.size} 个成员，至少要一个主模型加一个替补`)
    // 被备注声明「不进替补」的模型只能当主模型（use），不得出现在任何规则的替补（more）里
    const nofb = new Set(noFallbackIds)
    for (const id of Array.isArray(rule.more) ? rule.more : []) {
      if (nofb.has(id)) errors.push(`${no}的替补里有被备注声明「不进替补」的模型「${id}」`)
    }
    if ("useEffort" in rule && !EFFORTS.includes(rule.useEffort)) {
      errors.push(`${no}的 useEffort「${rule.useEffort}」不在 ${EFFORTS.join("/")} 里`)
    }
    if ("tokens" in rule && !isPosInt(rule.tokens)) errors.push(`${no}的 tokens 不是正整数`)
    if ("compact" in rule && !isTrue(rule.compact)) errors.push(`${no}的 compact 只能是 true`)
    if ("images" in rule && !isTrue(rule.images)) errors.push(`${no}的 images 只能是 true`)
    if ("intent" in rule) {
      intents++
      if (typeof rule.intent !== "string" || rule.intent.trim() === "") errors.push(`${no}的 intent 是空`)
      else if (rule.intent.length > 200) errors.push(`${no}的 intent 超过 200 字符`)
    }
    normalized.push(Object.fromEntries(PLANNED_FIELDS.filter((f) => f in rule).map((f) => [f, rule[f]])))
  })

  if (intents > maxIntents) errors.push(`意图规则超过 ${maxIntents} 个（现在是 ${intents} 个）`)
  // 判断模型：已知模型或分组。规划模型常把成员 id（带 :档位 后缀）直接当判断模型，已知模型表里只有不带后缀的，
  // 所以带后缀的也认，归一成不带后缀的模型 id。
  let classifier = typeof plan.classifier === "string" && plan.classifier !== "" ? plan.classifier : null
  if (classifier && !known.has(classifier)) {
    const bare = classifier.split(":")[0]
    if (known.has(bare)) classifier = bare
  }
  if (intents > 0) {
    if (classifier) {
      if (!known.has(classifier)) errors.push(`判断模型「${classifier}」不在已知模型或分组里`)
    } else if (!hasClassifier) {
      errors.push("有意图规则但没有判断模型：计划里没给 classifier，分组原来也没有")
    }
  }

  if (errors.length) return { ok: false, errors }
  return { ok: true, normalized: { rules: normalized, ...(classifier ? { classifier } : {}) } }
}

// 合并导出文档：不改入参，返回新文档。rules 换成「保留规则（原相对顺序，排在前）+ 规划规则」；
// classifier 有传才换；其余字段（成员、路由、note、classifierMore、intentSure、classifyPrompt）一律原样。
export const mergeGroupDoc = (doc, { plannedRules, classifier }) => {
  const next = structuredClone(doc)
  const { retained } = splitRules(doc?.group?.rules || [])
  next.group.rules = [...retained, ...plannedRules]
  if (classifier !== undefined && classifier !== null) next.group.classifier = classifier
  return next
}

// 规则前后差别，每条一句话。按主模型加全部条件配对：配上的内容不同算改动，前有后无算删除，后有前无算新增。
export function diffRules(beforeRules = [], afterRules = []) {
  // 只看 use 和 intent 的话，同一个模型的「带图」「压缩」「长度」会并成一条，审核时看不全
  const key = (r) => JSON.stringify([r.use ?? "", r.intent ?? "", !!r.compact, r.tokens ?? "", !!r.images])
  const before = new Map(beforeRules.map((r) => [key(r), r]))
  const after = new Map(afterRules.map((r) => [key(r), r]))
  const changes = []
  for (const [k, r] of after) {
    const old = before.get(k)
    if (!old) changes.push(`新增：${ruleSummary(r)}`)
    else if (JSON.stringify(old) !== JSON.stringify(r)) changes.push(`改动：${ruleSummary(r)}`)
  }
  for (const [k, r] of before) if (!after.has(k)) changes.push(`删除：${ruleSummary(r)}`)
  return changes
}
