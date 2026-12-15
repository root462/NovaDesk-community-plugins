// Turning a scanned base into the models novadesk lists for an account.
//
// A model's id says what it is: a chat model, an embedding, a reranker, an
// image or speech one. The scan's endpoints say which of those the base
// actually serves, so a list isn't filled with models the account can't
// call (novadesk's "只显示端点支持的模型").

import { NPM, PROVIDER_NAME } from "./base.mjs"

const RERANK = /rerank/i
const EMBED = /embed|bge-|gte-|m3e|e5-|text2vec/i
const IMAGE = /(^|[-_/])(dall-?e|flux|sdxl|stable-diffusion|sd-?3|cogview|kolors|imagen|seedream|wanx|gpt-image|imagegen|text-to-image|midjourney)/i
const TTS = /(^|[-_/])(tts|cosyvoice|sambert|voice|speech-synth)/i
const ASR = /(^|[-_/])(whisper|asr|paraformer|sensevoice|transcri)/i
const VISION = /(^|[-_/])(vl|vision|omni|multimodal|4o|4-1|image-preview|pixtral|llava)/i
const REASONING = /(^|[-_/])(r1|qwq|thinking|reasoner|reason|o1|o3|o4|deepseek-r)/i

const KIND_BY_TYPE = {
  embedding: "embedding",
  embeddings: "embedding",
  rerank: "rerank",
  reranker: "rerank",
  image: "image",
  "text-to-image": "image",
  tts: "speech",
  speech: "speech",
  asr: "transcription",
  transcription: "transcription",
  audio: "speech",
  chat: "chat",
  "text-generation": "chat",
}

// classify says what a model is for. The list's own type wins, else its
// id, else a chat model (the service's default).
export function classify(model) {
  const said = KIND_BY_TYPE[String(model?.kind ?? "").toLowerCase()]
  if (said) return said
  const id = String(model?.id ?? "")
  if (RERANK.test(id)) return "rerank"
  if (EMBED.test(id)) return "embedding"
  if (IMAGE.test(id)) return "image"
  if (TTS.test(id)) return "speech"
  if (ASR.test(id)) return "transcription"
  return "chat"
}

// endpointsFor is which endpoints a kind is called through: any of them
// there is enough.
const ENDPOINTS_FOR = {
  chat: ["chat", "responses"],
  embedding: ["embeddings"],
  rerank: ["rerank"],
  image: ["images"],
  speech: ["speech"],
  transcription: ["transcriptions"],
}

// supported says whether a base serves a kind: no endpoint said "no", or
// one said yes. An unprobed base (unknown) serves everything, so a scan
// without probes doesn't hide models.
export function supported(endpoints, kind) {
  const keys = ENDPOINTS_FOR[kind] ?? []
  if (!keys.length) return true
  const states = keys.map((key) => endpoints?.[key] ?? "unknown")
  if (states.includes("yes")) return true
  return !states.every((state) => state === "no")
}

function capabilitiesOf(kind, model) {
  const vision = kind === "chat" && (model.vision === true || VISION.test(model.id))
  switch (kind) {
    case "embedding":
      // an embedding's output is a vector, not text: novadesk reads the
      // false as said, not as silence
      return { temperature: false, input: { text: true }, output: { text: false } }
    case "rerank":
      return { temperature: false, input: { text: true } }
    case "image":
      return { temperature: false, input: { text: true }, output: { image: true } }
    case "speech":
      return { temperature: false, input: { text: true }, output: { audio: true } }
    case "transcription":
      return { temperature: false, input: { audio: true }, output: { text: true } }
    default:
      return {
        temperature: true,
        toolcall: model.tools !== false,
        reasoning: REASONING.test(model.id),
        attachment: vision,
        input: { text: true, ...(vision ? { image: true } : {}) },
        output: { text: true },
      }
  }
}

// entryOf is one model as novadesk's models hook lists it: OpenCode's own
// shape, with the account's base as its API and the OpenAI-compatible
// package to speak it with.
export function entryOf(model, { baseURL, account }) {
  const kind = classify(model)
  const limit = {}
  if (model.context > 0) limit.context = model.context
  if (model.output > 0) limit.output = model.output
  const release = model.created > 0 ? new Date(model.created * 1000) : null
  return {
    id: model.id,
    name: model.name || model.id,
    api: { id: model.id, url: baseURL, npm: NPM },
    description: `${PROVIDER_NAME} · ${account}`,
    ...(Object.keys(limit).length ? { limit } : {}),
    capabilities: capabilitiesOf(kind, model),
    ...(release && !Number.isNaN(release.getTime()) ? { release_date: release.toISOString() } : {}),
  }
}

// buildModels is the models hook's answer: the models the base serves,
// keyed by id, or fewer when the endpoints say some can't be called.
export function buildModels(record, { account = "", hideUnsupported = true } = {}) {
  const out = {}
  let dropped = 0
  for (const model of record.models ?? []) {
    const kind = classify(model)
    if (hideUnsupported && !supported(record.endpoints, kind)) {
      dropped++
      continue
    }
    out[model.id] = entryOf(model, { baseURL: record.baseURL, account })
  }
  return { models: out, dropped }
}
