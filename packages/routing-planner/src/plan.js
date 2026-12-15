// 规划流程总控：取数 → 调规划模型 → 校验 → 出方案。这一步只出方案，不写回。
// 写回在 applyProposal：把待确认的方案应用到分组（备份 → 导入 → 复核，必要时恢复）。
// deps 全部可注入，单测用假件。
import { deepStrictEqual } from "node:assert/strict"
import { runNovaDesk, chatCompletion } from "./novadesk.js"
import { loadContext } from "./collect.js"
import { validatePlan, mergeGroupDoc, diffRules, splitRules } from "./rules.js"
import { buildPlannerMessages, parsePlannerOutput } from "./prompt.js"
import { savePending, readPending, clearPending, saveBackup, latestBackup, restoreBackup } from "./apply.js"
import { readSettings } from "./settings.js"
import { appendLog, logPath } from "./log.js"

const MIN_PLANNER_MS = 5000 // 给规划模型的最小预算

// 写回复核口径：解析后的深比较（键序不敏感），不比字符串字节。
const docEquals = (a, b) => {
  try {
    deepStrictEqual(a, b)
    return true
  } catch {
    return false
  }
}

// novadesk groups 的文本输出里解析 group/<id> 记号，判断模型候选要用。
const groupIdsFromText = (text) => [...new Set(text.match(/group\/[^\s，,;"']+/g) || [])]
const baseId = (id) => String(id || "").split(":")[0]

// 成员不足的报错。分组切成 match 通配模式（members 为空）时点明模式，免得看着像数据丢了。
const memberShortError = (t) =>
  `分组成员不足两个（现有 ${t.memberIds.length} 个）${
    Array.isArray(t.groupDoc?.group?.match) && t.groupDoc.group.match.length
      ? `；分组在用通配匹配 match: ${t.groupDoc.group.match.join("、")}，插件只支持显式成员列表，在 novadesk 里给分组加上成员即可`
      : ""
  }`

// 规划请求一律用 low 思考强度：模型 id 没带 :档位、且模型有 low 这一档时自动补上。
// 规划是轻活，高强度思考只会拖慢，工具路径 35 秒预算内还回不完。
export const plannerWithLow = (id, models = []) => {
  if (!id || id.includes(":")) return id
  const levels = (models || []).find((m) => m?.id === id)?.reasoning_levels
  return Array.isArray(levels) && levels.includes("low") ? `${id}:low` : id
}

// 读分组现状，组装校验要用的上下文。runPlan、previewPending、applyProposal 共用。
async function loadTarget({ group, directory, d, settings }) {
  const ctx = await d.loadContext({ group, directory })
  const groupDoc = ctx.groupDoc
  const memberIds = groupDoc?.group?.members || []
  // 已知模型 = /v1/models 的模型 id + novadesk groups 文本里的 group/<id> 记号 + 分组成员（成员 id 和去档位后缀的基础 id）。
  // 规划模型常直接拿成员当判断模型，成员必然可当判断模型——只信 /v1/models 的话，它临时没列就会误拒整份计划。
  const groupIds = groupIdsFromText(await d.runNovaDesk(["groups"]))
  const knownModelIds = [
    ...new Set([
      ...(ctx.models?.data || []).map((m) => m.id),
      ...groupIds,
      ...memberIds,
      ...memberIds.map(baseId),
    ]),
  ]
  // 备注声明「不进替补」的模型（noFallback）：按成员 id 原样或去掉 :effort 后缀匹配，交 validatePlan 硬校验
  const noFallbackModels = (settings.notes || []).filter((n) => n && n.noFallback).map((n) => n.model).filter(Boolean)
  const noFallbackIds = memberIds.filter((id) => noFallbackModels.some((m) => m === id || baseId(m) === baseId(id)))
  return {
    ctx,
    groupDoc,
    memberIds,
    groupIds,
    vctx: { memberIds, knownModelIds, hasClassifier: !!groupDoc.group.classifier, noFallbackIds },
  }
}

// 方案和写回结果的公共形状：rules 是合并后的完整规则（手写保留的在前），retainedCount 标出前几条是保留的。
const shape = (groupDoc, merged, extra) => ({
  rules: merged.group.rules,
  retainedCount: splitRules(groupDoc.group.rules || []).retained.length,
  diff: diffRules(groupDoc.group.rules || [], merged.group.rules),
  ...extra,
})

// 出方案：调规划模型，校验（不过带问题清单重试一次），通过后把方案落盘待确认。不写回分组。
export async function runPlan({
  group,
  request = "",
  planner,
  directory,
  deadlineMs = Infinity,
  plannerMaxMs = 100000,
  deps = {},
}) {
  const d = { runNovaDesk, chatCompletion, loadContext, savePending, latestBackup, readSettings, appendLog, now: Date.now, ...deps }
  const startedAt = d.now()
  const remaining = () => deadlineMs - (d.now() - startedAt)
  const secs = (ms) => `${Math.max(0, Math.round(ms / 1000))} 秒`
  const lp = logPath(directory)
  const log = (text) => d.appendLog(directory, text)
  const settings = await d.readSettings(directory)
  const plannerId = planner || settings.planner
  // 还没选规划模型：不读分组、不调模型，告诉用户先去哪选
  if (!plannerId) {
    return { ok: false, stage: "plan", reason: "还没选规划模型：在插件页面的「规划模型」里选一个，或带 planner 参数指定", logPath: lp }
  }
  const timeoutResult = (why) => {
    log(`规划超时：${why}（模型 ${plannerId}）`)
    return {
      ok: false,
      stage: "timeout",
      reason: `规划模型 ${plannerId} 跑了 ${secs(d.now() - startedAt)} 还没能出方案：${why}。什么都没写，分组保持原样。`,
      logPath: lp,
    }
  }

  if (remaining() < MIN_PLANNER_MS) return timeoutResult("剩余时间不够一次规划")

  let t
  try {
    t = await loadTarget({ group, directory, d, settings })
  } catch (e) {
    await log(`读分组 ${group} 失败：${e?.message || e}`)
    return { ok: false, stage: "plan", reason: `读分组 ${group} 失败：${e?.message || e}`, logPath: lp }
  }
  // 分组成员不足两个直接拒绝，不调模型；拦截原因落日志（这是「规划开始」之前的盲点）
  if (t.memberIds.length < 2) {
    const err = memberShortError(t)
    await log(`规划被拦：${err}`)
    return { ok: false, stage: "validate", errors: [err], logPath: lp }
  }

  const backup = await d.latestBackup(directory, group)
  const messages = buildPlannerMessages({
    table: t.ctx.members,
    notes: settings.notes,
    currentRules: t.groupDoc.group.rules || [],
    backupRules: backup?.doc?.group?.rules ?? null,
    request,
    memberIds: t.memberIds,
    // 判断模型候选：分组现用 + 全部成员 + /v1/models + group/<id>，规划模型只能从这里挑
    classifierCandidates: [
      ...new Set([
        ...(t.groupDoc.group.classifier ? [t.groupDoc.group.classifier] : []),
        ...t.memberIds,
        ...(t.ctx.models?.data || []).map((m) => m.id),
        ...t.groupIds,
      ]),
    ],
  })
  // 规划模型 id 没带 :档位、且模型有 low 这一档时自动补上（规划是轻活，高强度思考只会拖慢）
  const plannerCall = plannerWithLow(plannerId, t.ctx.models?.data)
  await log(`规划开始 group=${group} planner=${plannerCall} request=${JSON.stringify(request)} 成员：${t.memberIds.join("、")}`)

  let plan = null
  let notes = []
  let errors = null
  for (let attempt = 0; attempt < 2; attempt++) {
    // 规划模型预算：封顶 plannerMaxMs；不够最小预算时首轮按超时返回，重试轮作废
    const budget = Math.min(remaining(), plannerMaxMs)
    if (budget < MIN_PLANNER_MS) {
      if (attempt === 0) return timeoutResult("给规划模型的时间不够")
      break
    }
    const msgs = errors
      ? [...messages, { role: "user", content: `你上一轮的输出没通过校验：\n${errors.map((e) => `- ${e}`).join("\n")}\n请修正这些问题，重新只回一段 JSON。` }]
      : messages
    let content
    try {
      const res = await d.chatCompletion({ addr: t.ctx.addr, model: plannerCall, messages: msgs, timeoutMs: budget })
      content = res?.choices?.[0]?.message?.content
    } catch (e) {
      if (String(e?.message || "").includes("超时")) return timeoutResult(`规划模型没回完（${e.message}）`)
      await log(`调规划模型 ${plannerCall} 失败：${e.message}`)
      return { ok: false, stage: "plan", reason: `调规划模型 ${plannerCall} 失败：${e.message}`, logPath: lp }
    }
    let parsed = null
    let parseError = null
    try {
      parsed = parsePlannerOutput(content)
    } catch (e) {
      parseError = e.message
    }
    const v = parsed ? validatePlan(parsed, t.vctx) : { ok: false, errors: [parseError] }
    await log([
      `第 ${attempt + 1} 轮规划模型回包：`,
      content ? String(content).slice(0, 4000) : "（content 为空）",
      parseError ? `解析失败：${parseError}` : null,
      v.ok
        ? `校验通过：${v.normalized.rules.length} 条规则`
        : `校验失败：\n${v.errors.map((e) => `- ${e}`).join("\n")}\n已知模型：${t.vctx.knownModelIds.join("、")}`,
    ].filter(Boolean).join("\n"))
    if (v.ok) {
      plan = v.normalized
      notes = parsed.notes || []
      break
    }
    errors = v.errors
  }
  if (!plan) return { ok: false, stage: "validate", errors, logPath: lp }

  const merged = mergeGroupDoc(t.groupDoc, { plannedRules: plan.rules, classifier: plan.classifier })
  const proposal = {
    group,
    classifier: plan.classifier ?? null,
    rules: plan.rules,
    notes,
    planner: plannerCall,
    savedAt: new Date(d.now()).toISOString(),
  }
  await d.savePending(directory, group, proposal)
  return {
    ok: true,
    applied: false,
    ...shape(t.groupDoc, merged),
    notes,
    planner: plannerCall,
    savedAt: proposal.savedAt,
    logPath: lp,
    // 页面「意图判断模型」下拉用：方案生效值（建议值，没有则沿用分组现值）+ 分组现值
    classifier: merged.group.classifier ?? null,
    groupClassifier: t.groupDoc?.group?.classifier ?? null,
  }
}

// 把落盘的待确认方案按分组现状摆出来（关掉页面再回来时用）。没有方案返回 null。
export async function previewPending({ group, directory, deps = {} }) {
  const d = { runNovaDesk, loadContext, readPending, readSettings, ...deps }
  const pending = await d.readPending(directory, group)
  if (!pending) return null
  const t = await loadTarget({ group, directory, d, settings: await d.readSettings(directory) })
  const merged = mergeGroupDoc(t.groupDoc, { plannedRules: pending.rules, classifier: pending.classifier })
  return {
    ok: true,
    applied: false,
    ...shape(t.groupDoc, merged),
    notes: pending.notes ?? [],
    planner: pending.planner,
    savedAt: pending.savedAt,
    classifier: merged.group.classifier ?? null,
    groupClassifier: t.groupDoc?.group?.classifier ?? null,
  }
}

// 应用待确认的方案：重新校验（分组在预览后可能变了）→ 备份 → 导入 → 复核；复核不一致就恢复备份。
// 这一步不调规划模型，一旦开始就跑完。classifier 是页面「意图判断模型」下拉的覆盖值：
// 非空字符串才用（校验时一并归一），否则落回方案里存的建议值。
export async function applyProposal({ group, directory, classifier, deps = {} }) {
  const d = { runNovaDesk, loadContext, readPending, clearPending, saveBackup, restoreBackup, readSettings, appendLog, ...deps }
  const lp = logPath(directory)
  const log = (text) => d.appendLog(directory, text)
  const pending = await d.readPending(directory, group)
  if (!pending) return { ok: false, stage: "apply", reason: "没有待确认的方案：先规划一次，看过方案再应用", logPath: lp }

  const t = await loadTarget({ group, directory, d, settings: await d.readSettings(directory) })
  if (t.memberIds.length < 2) {
    await d.clearPending(directory, group)
    await log(`方案失效被拦：${memberShortError(t)}`)
    return { ok: false, stage: "validate", stale: true, errors: [`${memberShortError(t)}，方案已失效`], reason: "预览之后分组变了，这份方案已失效，请重新规划", logPath: lp }
  }
  const clf = typeof classifier === "string" && classifier !== "" ? classifier : pending.classifier
  const v = validatePlan({ rules: pending.rules, ...(clf ? { classifier: clf } : {}) }, t.vctx)
  if (!v.ok) {
    await d.clearPending(directory, group)
    await log(`方案失效被拒：\n${v.errors.map((e) => `- ${e}`).join("\n")}`)
    return { ok: false, stage: "validate", stale: true, errors: v.errors, reason: "预览之后分组变了，这份方案已失效，请重新规划", logPath: lp }
  }

  const merged = mergeGroupDoc(t.groupDoc, { plannedRules: v.normalized.rules, classifier: v.normalized.classifier })
  const backupPath = await d.saveBackup(directory, group, t.groupDoc)
  await log(`开始写回 group=${group} classifier=${v.normalized.classifier ?? "（无）"} 备份 ${backupPath}`)
  let rejected = null
  try {
    await d.runNovaDesk(["group", "import", "-", "--over", group], { input: JSON.stringify(merged) })
  } catch (e) {
    rejected = e?.message || String(e)
  }
  let after = null
  try {
    after = JSON.parse(await d.runNovaDesk(["group", "share", group, "--text"]))
  } catch {}

  // 复核只看规则和判断模型：novadesk 导入时会按自己的规矩归一别的字段
  // （比如方案里没有意图规则就把分组原来的 classifier 去掉），那些不算写坏。
  const needsClassifier = merged.group.rules.some((r) => r.intent)
  const written =
    !rejected &&
    docEquals(after?.group?.rules, merged.group.rules) &&
    (!needsClassifier || docEquals(after?.group?.classifier, merged.group.classifier))
  if (written) {
    await d.clearPending(directory, group)
    await log(`写回成功：${merged.group.rules.length} 条规则`)
    return {
      ok: true,
      applied: true,
      ...shape(t.groupDoc, merged),
      backupPath,
      notes: pending.notes ?? [],
      planner: pending.planner,
      logPath: lp,
      classifier: merged.group.classifier ?? null,
      groupClassifier: t.groupDoc?.group?.classifier ?? null,
    }
  }
  // novadesk 拒收且分组没变：方案留著给用户看，重新规划会覆盖它
  if (rejected && docEquals(after, t.groupDoc)) {
    await log(`novadesk 拒收：${rejected}`)
    return { ok: false, stage: "verify", reason: `novadesk 拒收这份方案，分组保持原样：${rejected}`, backupPath, logPath: lp }
  }
  await d.restoreBackup(directory, group, t.groupDoc, { runNovaDesk: d.runNovaDesk })
  await log(`写回后复核不一致，已恢复写回前的规则（备份 ${backupPath}）`)
  return {
    ok: false,
    stage: "verify",
    reason: `写回后复核不一致，已恢复到写回前的规则（备份 ${backupPath}）`,
    restored: true,
    backupPath,
    logPath: lp,
  }
}
