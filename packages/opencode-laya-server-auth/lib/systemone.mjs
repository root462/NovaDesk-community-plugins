// The wire between novadesk's System One (TypeSafe Jev) shapes and Laya
// Server's, so the plugin stays readable and every rule here is testable
// without a vendor.

export const LAYA_MODELS = ["auto", "multilingual", "english", "typed-decisions"]

// The published laya-server image ships the multilingual model alone, so
// these two are the ones that always answer. english and typed-decisions
// need an image built with LAYA_MODEL_PROFILE=all (see README).
export const DEFAULT_MODELS = ["auto", "multilingual"]

const NAMES = {
  auto: "Laya Auto",
  multilingual: "Laya Multilingual",
  english: "Laya English",
  "typed-decisions": "Laya Typed Decisions",
}

// context is laya-server's max_len ceiling; a decision model writes no prose.
export function modelEntry(id) {
  return { name: NAMES[id] ?? `Laya ${id}`, decides: true, limit: { context: 8192, output: 0 } }
}

// enabledModels reads the plugin's options: {models: ["auto", "typed-decisions"]}.
export function enabledModels(options) {
  const asked = Array.isArray(options?.models) ? options.models : null
  if (!asked) return [...DEFAULT_MODELS]
  const picked = asked.map((id) => String(id).trim()).filter((id) => LAYA_MODELS.includes(id))
  return picked.length ? [...new Set(picked)] : [...DEFAULT_MODELS]
}

// normalizeURL turns what the user typed into the server's origin (and any
// path prefix a reverse proxy adds). The plugin appends /v1 itself, so a
// pasted .../v1 or .../ falls away rather than doubling.
export function normalizeURL(value) {
  const raw = typeof value === "string" ? value.trim() : ""
  if (!raw) return ""
  const text = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `http://${raw}`
  let url
  try {
    url = new URL(text)
  } catch {
    return ""
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return ""
  if (!url.hostname) return ""
  let path = url.pathname.replace(/\/+$/, "")
  if (/\/v1$/i.test(path)) path = path.slice(0, -3)
  return `${url.protocol}//${url.host}${path}`
}

function criteriaFor(type, criteria) {
  if (Array.isArray(criteria)) return criteria.map((label) => String(label))
  if (!criteria || typeof criteria !== "object") return []
  if (type === "choice") {
    // A label novadesk sends with no description (null) reaches Laya as an
    // empty one: a label's mark is its key, never its prose.
    return Object.fromEntries(Object.entries(criteria).map(([label, said]) => [label, said == null ? "" : String(said)]))
  }
  // score and noul take their labels as a list.
  return Object.keys(criteria)
}

// layaBody is a System One request as POST /v1/systemone takes it.
export function layaBody(text) {
  let asked
  try {
    asked = JSON.parse(text)
  } catch {
    throw new Error("not a System One request")
  }
  if (!asked || typeof asked !== "object" || Array.isArray(asked)) throw new Error("not a System One request")
  const questions = {}
  for (const [qid, q] of Object.entries(asked.questions ?? {})) {
    if (!q || typeof q !== "object") continue
    const one = { type: q.type, instructions: q.instructions }
    if (q.criteria != null) one.criteria = criteriaFor(q.type, q.criteria)
    questions[qid] = one
  }
  return {
    // Laya turns away a model it doesn't have; auto is the one it always
    // has, and asking it is what a bare model key means.
    model: LAYA_MODELS.includes(asked.model) ? asked.model : "auto",
    state: asked.state ?? "",
    questions,
  }
}

function withDecidedChoice(answer) {
  if (answer.choice !== undefined) return {}
  if (typeof answer.value === "string") return { choice: answer.value }
  if (typeof answer.value === "number") return answer.score === undefined ? { score: answer.value } : {}
  if (typeof answer.value === "boolean") return answer.noul === undefined ? { noul: answer.value ? 1 : 0 } : {}
  return {}
}

// oneAnswer reads layer either of the two shapes Laya answers a question
// in: the model's own {choice, score, noul, probabilities} (what a current
// laya-server returns) and the bare {value} its own tests use.
export function oneAnswer(answer) {
  if (!answer || typeof answer !== "object" || Array.isArray(answer)) return answer
  const out = { ...answer, ...withDecidedChoice(answer) }
  // An answer with no calibration at all still decided: novadesk reads a
  // missing confidence as 0, under its 0.4 threshold, and would throw the
  // decision away.
  if (typeof out.confidence !== "number") {
    out.confidence = typeof out.answer_confidence === "number" ? out.answer_confidence : 1
  }
  return out
}

// systemOneAnswer is Laya's answer as novadesk asks it: {model, answers, usage}.
export function systemOneAnswer(text) {
  let answer
  try {
    answer = JSON.parse(text)
  } catch {
    return null
  }
  if (!answer || typeof answer !== "object" || Array.isArray(answer)) return null
  const answers = {}
  for (const [qid, a] of Object.entries(answer.answers ?? {})) answers[qid] = oneAnswer(a)
  return { ...answer, answers }
}

// refusal is the answer to a request laya-server doesn't serve, in the
// shape a client of either API reads.
export function refusal(message) {
  return JSON.stringify({ error: { type: "invalid_request_error", message } })
}
