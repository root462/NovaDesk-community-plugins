// A stand-in for the service: one loopback server that answers like an
// OpenAI-compatible gateway and remembers every request it was sent.

import { createServer } from "node:http"

export const KEY = "sk-utai-test-key-0001"
export const OTHER_KEY = "sk-utai-test-key-0002"
export const ACCOUNT = "UT123456"

export const MODELS = [
  { id: "ut-chat-1", name: "UT Chat 1", context_length: 32768, max_output_tokens: 4096 },
  { id: "ut-chat-vl-1", name: "UT Chat VL", context_length: 131072 },
  { id: "deepseek-r1", name: "DeepSeek R1" },
  { id: "ut-embed-1", type: "embedding" },
  { id: "ut-rerank-1", type: "rerank" },
  { id: "ut-image-1", type: "image" },
  { id: "ut-tts-1", type: "tts" },
  { id: "ut-whisper-1", type: "asr" },
]

// vendor starts the server. routes maps "METHOD /path" (the path after the
// account's /v1) to { status, body, headers, stream }; anything not there
// answers as the service does.
export async function vendor({ key = KEY, keys = [key], models = MODELS, routes = {} } = {}) {
  const hits = []
  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = Buffer.concat(chunks).toString("utf8")
    hits.push({ method: req.method, url: req.url, headers: req.headers, body })

    if (!keys.some((one) => req.headers.authorization === `Bearer ${one}`)) {
      return json(res, 401, { error: { message: "invalid api key" } })
    }
    const path = String(req.url ?? "").replace(/^\/[^/]+\/v1/, "").replace(/^\/v1/, "")
    const chosen = routes[`${req.method} ${path}`] ?? defaultRoute(req.method, path, models)
    if (!chosen) return json(res, 404, { error: { message: "not found" } })
    if (chosen.stream) {
      res.writeHead(chosen.status ?? 200, { "content-type": "text/event-stream", ...(chosen.headers ?? {}) })
      for (const piece of chosen.stream) res.write(piece)
      return res.end()
    }
    return json(res, chosen.status ?? 200, chosen.body ?? {}, chosen.headers)
  })
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
  const { port } = server.address()
  const origin = `http://127.0.0.1:${port}`
  return {
    origin,
    baseURL: `${origin}/${ACCOUNT}/v1`,
    hits,
    seen: (path) => hits.filter((hit) => String(hit.url).endsWith(path)),
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}

function json(res, status, body, headers) {
  res.writeHead(status, { "content-type": "application/json", ...(headers ?? {}) })
  res.end(JSON.stringify(body))
}

function defaultRoute(method, path, models) {
  if (method === "GET" && path === "/models") return { status: 200, body: { object: "list", data: models } }
  if (method === "POST" && path === "/chat/completions") return { status: 400, body: { error: { message: "model is required" } } }
  if (method === "POST" && path === "/embeddings") return { status: 200, body: { object: "list", data: [{ embedding: [0.1, 0.2] }] } }
  if (method === "POST" && path === "/responses") return { status: 404, body: { error: { message: "unknown endpoint" } } }
  if (method === "POST" && path === "/rerank") return { status: 404, body: { error: { message: "unknown endpoint" } } }
  if (method === "POST" && path === "/images/generations") return { status: 400, body: { error: { message: "prompt is required" } } }
  if (method === "POST" && path === "/audio/speech") return { status: 200, body: { ok: true } }
  if (method === "POST" && path === "/audio/transcriptions") return { status: 415, body: { error: { message: "multipart/form-data required" } } }
  if (method === "POST" && path === "/moderations") return { status: 500, body: { error: { message: "not implemented" } } }
  return null
}
