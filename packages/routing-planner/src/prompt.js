// 拼规划模型的提示词并解析它的回包。纯函数，不碰网络。
// system 放规则写法、限制和输出格式；user 放成员表、模型备注、当前规则、备份规则和需求。

const pct = (v) => (typeof v === "number" ? `${(v * 100).toFixed(1)}%` : "无")
const n2 = (v, unit = "") => (typeof v === "number" ? `${Math.round(v * 100) / 100}${unit}` : "无")

// 成员表一行：id 和稳定指标，| 分隔。缺数据的指标写「无」，不造 0。
// 只给规划模型稳定信号：额度窗口、近期错误率、平均首字延迟几小时就恢复，规则却长期生效，
// 给了就会被当成降档或排除的理由，所以不进提示词。
const memberLine = (m) => {
  const price = m.pricing
    ? `按 token 计费（prompt ${m.pricing.prompt} / completion ${m.pricing.completion}）`
    : "订阅内含，无目录价"
  return [
    m.id,
    price,
    `上下文 ${m.contextWindow ?? "无"}`,
    m.image ? "能看图" : "不能看图",
    `30 天调用 ${m.calls ?? "无"} 次`,
    `输出速度 ${n2(m.outTokensPerSec, " tok/s")}`,
    `思考 token 占比 ${pct(m.reasoningShare)}`,
  ].join(" | ")
}

const SYSTEM = `你是 novadesk 路由组的规则规划器。根据分组成员的真实数据重排路由规则，只回一段 JSON，不要围栏外的任何文字。

【规则写法】规划规则只允许这些字段：
- use：主模型 id；more：字符串数组，替补模型 id。两者都必须逐字照抄成员表里的 id，不要自己拼或改写。
- intent：意图描述；compact: true（长对话压缩）；tokens: 正整数（请求长度达到这个数才命中）；images: true（带图请求）；useEffort: low/medium/high/xhigh/max（限制主模型思考强度，替补不受限）。
- 每条规则至少带一个条件（intent、compact、tokens、images 之一）；没有条件的规则 novadesk 会拒收。

【硬性限制】
- 每条规则要有一个主模型加至少一个替补，合起来至少两个不同成员。
- 规划规则 1 到 20 条；intent 意图最多 6 个，每个不超过 200 字符。
- 有 intent 规则就必须给判断模型 classifier，只能从【判断模型候选】清单里逐字选。
- 不要生成时段、目录、Agent、「当……时」条件或暂停规则；这些由用户手写，会原样保留，你不用复述。

【规则是长期生效的】
- 只按稳定信号定档位：模型的代际和定位、订阅内含还是按 token 计费、单价、上下文、能否看图。
- 调用量、输出速度、思考占比只是参考，不要据此把某个模型整体排除、降为替补或只留给某一类任务。
- 能力和价格相近的模型（比如同一档的正式版和试用版）同等对待，都要出现在规则里。

【模型备注怎么落】用户写的临时事实要落到规则上：备注说某模型会过度思考，就用 useEffort 压低它的强度，只把它派给不急的分类，并且不要把它放进其他规则的替补（more）里。
带【硬性要求】标记的备注必须逐条满足，违反任何一条整份规划无效：被标记的模型只能当某条规则的主模型（use），绝不能出现在任何规则的 more（替补）里。

【输出格式】只回一段 JSON：
{"classifier": "<可选，判断模型 id>", "rules": [规划规则…], "notes": ["给用户看的说明，一两句"]}`

export function buildPlannerMessages({ table, notes, currentRules, backupRules, request, memberIds, classifierCandidates }) {
  const user = [
    `【分组成员】每行一个成员，| 分隔指标。use / more 只能从这些 id 里逐字取：${(memberIds || []).join("、")}`,
    (table || []).map(memberLine).join("\n"),
    `【判断模型候选】有 intent 规则时必须给 classifier，且只能从这些里逐字选：${(classifierCandidates || []).join("、") || "（无）"}`,
    `【模型备注】\n${(notes || []).map((n) => `- ${n.model ? `${n.model}：` : ""}${n.note ?? JSON.stringify(n)}${n.noFallback ? "（【硬性要求】不得把它放进任何规则的替补）" : ""}`).join("\n") || "（无）"}`,
    `【当前规则】\n${JSON.stringify(currentRules || [], null, 2)}`,
    backupRules
      ? `【上一版规则】换模型前的旧版，模型名可能已失效，只作分类风格参考：\n${JSON.stringify(backupRules, null, 2)}`
      : "【上一版规则】（没有备份）",
    `【本次需求】\n${request?.trim() ? request : "（无，按成员现状排）"}`,
  ].join("\n\n")
  return [
    { role: "system", content: SYSTEM },
    { role: "user", content: user },
  ]
}

// 解析规划模型的回包为 {classifier?, rules, notes}。content 为 null/空、没有 JSON、缺 rules 数组都抛错带原因。
export function parsePlannerOutput(text) {
  if (typeof text !== "string" || text.trim() === "") throw new Error("规划模型没回有效内容（content 为空，可能被 max_tokens 截断）")
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/)
  const raw = fenced ? fenced[1] : text
  const start = raw.indexOf("{")
  const end = raw.lastIndexOf("}")
  if (start < 0 || end <= start) throw new Error("规划模型的回包里没找到 JSON 对象")
  let doc
  try {
    doc = JSON.parse(raw.slice(start, end + 1))
  } catch (e) {
    throw new Error(`规划模型的回包不是合法 JSON：${e.message}`)
  }
  if (!doc || !Array.isArray(doc.rules)) throw new Error("回包里没有 rules 数组")
  const out = { rules: doc.rules }
  if (typeof doc.classifier === "string" && doc.classifier !== "") out.classifier = doc.classifier
  if (Array.isArray(doc.notes)) out.notes = doc.notes.filter((n) => typeof n === "string" && n !== "")
  return out
}
