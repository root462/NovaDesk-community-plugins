import { BASE, PATHS } from "./constants.mjs"
import { SSELines } from "./sse.mjs"
import { upstreamError } from "./errors.mjs"
import { authHeaders } from "./http.mjs"
import { createSession, deleteSession, requestChat } from "./chat.mjs"

const IMAGE_TIMEOUT_MS = 300_000
const MAX_IMAGES = 4
const MAX_REFERENCE_IMAGES = 4
const MAX_REFERENCE_BYTES = 8 * 1024 * 1024

function cleanText(value) {
  return typeof value === "string" ? value.trim() : ""
}

function headerOf(input, init, name) {
  const source = init?.headers
  if (source) {
    if (typeof source.get === "function") {
      const value = source.get(name)
      if (value) return String(value)
    }
    for (const key of Object.keys(source)) {
      if (key.toLowerCase() === name) return String(source[key] ?? "")
    }
  }
  if (input instanceof Request) return input.headers.get(name) ?? ""
  return ""
}

function referenceOfDataUrl(text) {
  const match = /^data:(image\/[a-z0-9.+-]+);base64,([\s\S]+)$/iu.exec(String(text || "").trim())
  if (!match) return null
  const data = match[2].replace(/\s+/gu, "")
  const bytes = Math.max(0, Math.floor((data.length * 3) / 4))
  if (bytes > MAX_REFERENCE_BYTES) {
    throw upstreamError(`参考图超过 ${MAX_REFERENCE_BYTES / 1024 / 1024} MiB 上限`, 400, { code: "invalid_request" })
  }
  return { data, mediaType: match[1].toLowerCase(), name: "reference.png" }
}

async function referenceOf(entry) {
  if (!entry) return null
  if (typeof entry === "string") return referenceOfDataUrl(entry)
  if (typeof entry.arrayBuffer === "function") {
    const buffer = Buffer.from(await entry.arrayBuffer())
    if (buffer.byteLength > MAX_REFERENCE_BYTES) {
      throw upstreamError(`参考图超过 ${MAX_REFERENCE_BYTES / 1024 / 1024} MiB 上限`, 400, { code: "invalid_request" })
    }
    const mediaType = cleanText(entry.type) || "image/png"
    if (!mediaType.startsWith("image/")) {
      throw upstreamError(`参考图必须是图片：${mediaType}`, 400, { code: "invalid_request" })
    }
    return { data: buffer.toString("base64"), mediaType, name: cleanText(entry.name) || "reference" }
  }
  return null
}

export async function readImageEditBody(input, init = {}) {
  const contentType = headerOf(input, init, "content-type")
  const result = { prompt: "", n: 1, size: "", resolution: "", quality: "", references: [] }
  const form = init?.body instanceof FormData
    ? init.body
    : /multipart\/form-data/iu.test(contentType)
      ? await (input instanceof Request
        ? input
        : new Request("http://novadesk.local/images/edits", {
          method: "POST",
          headers: { "content-type": contentType },
          body: init.body,
          duplex: "half",
        })).formData()
      : null
  if (form) {
    result.prompt = cleanText(form.get("prompt"))
    result.n = Number(form.get("n") ?? 1)
    result.size = cleanText(form.get("size"))
    result.resolution = cleanText(form.get("resolution"))
    result.quality = cleanText(form.get("quality"))
    for (const entry of [...form.getAll("image"), ...form.getAll("images")]) {
      const reference = await referenceOf(entry)
      if (reference) result.references.push(reference)
    }
    return result
  }
  let body = input instanceof Request ? await input.text() : init.body
  if (body instanceof Uint8Array) body = new TextDecoder().decode(body)
  let parsed = null
  if (typeof body === "string" && body.trim()) {
    try { parsed = JSON.parse(body) } catch {
      throw upstreamError("请求体不是合法的 JSON", 400, { code: "invalid_request" })
    }
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return result
  result.prompt = cleanText(parsed.prompt)
  result.n = Number(parsed.n ?? 1)
  result.size = cleanText(parsed.size)
  result.resolution = cleanText(parsed.resolution)
  result.quality = cleanText(parsed.quality)
  const list = Array.isArray(parsed.images) ? parsed.images : parsed.image ? [parsed.image] : []
  for (const entry of list) {
    const reference = await referenceOf(entry)
    if (reference) result.references.push(reference)
  }
  return result
}

export function imagePromptOf(prompt, { size = "", resolution = "", quality = "" } = {}) {
  const text = cleanText(prompt)
  const hints = []
  const sizeText = cleanText(size)
  const resolutionText = cleanText(resolution)
  const qualityText = cleanText(quality)
  if (sizeText && sizeText !== "auto") hints.push(`画面尺寸 ${sizeText}`)
  if (resolutionText && resolutionText !== "auto") hints.push(`分辨率 ${resolutionText}`)
  if (qualityText && qualityText !== "auto") hints.push(`质量 ${qualityText}`)
  if (!hints.length) return text
  return `${text}（要求：${hints.join("，")}）`
}

export function imageOfPayload(payload) {
  if (!payload || typeof payload !== "object") return null
  const mediaType = cleanText(payload.media_type)
  if (payload.type !== "image" && !mediaType.startsWith("image/")) return null
  const url = cleanText(payload.url) || cleanText(payload.thumbnail_url)
  if (!url) return null
  return {
    url,
    ...(mediaType ? { media_type: mediaType } : {}),
    ...(Number.isFinite(Number(payload.width)) && Number(payload.width) > 0 ? { width: Number(payload.width) } : {}),
    ...(Number.isFinite(Number(payload.height)) && Number(payload.height) > 0 ? { height: Number(payload.height) } : {}),
    ...(cleanText(payload.summary) ? { summary: cleanText(payload.summary) } : {}),
  }
}

async function collectImages({ fetchImpl, token, device, agentId, channelId, modelKey, content, signal }) {
  const session = await createSession(fetchImpl, { token, device, agentId, channelId, modelKey, reasoningEffort: "low", signal })
  const images = []
  let errorEvent = null
  try {
    const response = await requestChat(fetchImpl, {
      token,
      device,
      signal,
      payload: {
        session_id: session.sessionId,
        channel_id: session.channelId,
        agent_id: session.agentId,
        content,
        subscribe_stream: true,
        model_key: modelKey,
        reasoning_effort: "low",
      },
    })
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    const lines = new SSELines()
    const consume = (events) => {
      for (const { event, data } of events) {
        if (!data) continue
        let payload = null
        try { payload = JSON.parse(data) } catch { continue }
        if (event === "error") {
          errorEvent = payload
          continue
        }
        if (event === "component.end" && payload?.component_type === "reply") {
          const image = imageOfPayload(payload.payload)
          if (image && !images.some((item) => item.url === image.url)) images.push(image)
        }
      }
    }
    while (true) {
      const { done, value } = await reader.read()
      consume(lines.push(decoder.decode(value, { stream: !done })))
      if (done) {
        consume(lines.finish())
        break
      }
    }
    try { await reader.cancel() } catch {}
  } finally {
    await deleteSession(fetchImpl, { token, device, sessionId: session.sessionId })
  }
  if (!images.length) {
    const detail = errorEvent ? `上游返回错误：${errorEvent.code || ""} ${errorEvent.message || ""}`.trim() : "上游没有返回图片"
    throw upstreamError(`MuseWork 没有生成图片（${detail}）`, 502, { code: "upstream_error" })
  }
  return images
}

async function uploadReference({ fetchImpl, token, device, agentId, reference, index, signal }) {
  const extension = reference.mediaType === "image/jpeg" ? "jpg" : reference.mediaType === "image/webp" ? "webp" : "png"
  const form = new FormData()
  form.append("file", new Blob([Buffer.from(reference.data, "base64")], { type: reference.mediaType }), `${index}.${extension}`)
  form.append("path", `uploads/${index}.${extension}`)
  const url = new URL(PATHS.upload, BASE)
  url.searchParams.set("agent_id", agentId)
  url.searchParams.set("path", `uploads/${index}.${extension}`)
  const response = await fetchImpl(url.toString(), {
    method: "POST",
    headers: authHeaders(token, device),
    body: form,
    signal,
  })
  const text = await response.text()
  if (!response.ok) {
    throw upstreamError(`MuseWork 参考图上传失败（HTTP ${response.status}）：${text.slice(0, 200)}`, 502, { code: "upstream_error" })
  }
  let data = null
  try { data = text ? JSON.parse(text) : null } catch {}
  const path = cleanText(data?.data?.path)
  if (!path) throw upstreamError("MuseWork 参考图上传没有返回 path（响应形状变了）", 502, { internal: true })
  return path
}

export async function generateImages({
  fetchImpl,
  token,
  device,
  agentId,
  channelId,
  modelKey,
  prompt,
  references = [],
  size = "",
  resolution = "",
  quality = "",
  n = 1,
  signal,
} = {}) {
  const text = cleanText(prompt)
  if (!text) throw upstreamError("prompt 不能为空", 400, { code: "invalid_request" })
  const count = Math.min(MAX_IMAGES, Math.max(1, Number.isFinite(Number(n)) ? Math.trunc(Number(n)) : 1))
  const bounded = signal
    ? AbortSignal.any([signal, AbortSignal.timeout(IMAGE_TIMEOUT_MS)])
    : AbortSignal.timeout(IMAGE_TIMEOUT_MS)
  const content = [{ id: "text-1", type: "text", text: imagePromptOf(text, { size, resolution, quality }) }]
  const refs = (Array.isArray(references) ? references : []).slice(0, MAX_REFERENCE_IMAGES)
  for (let index = 0; index < refs.length; index += 1) {
    await uploadReference({ fetchImpl, token, device, agentId, reference: refs[index], index, signal: bounded })
    content.push({
      id: `image-${index + 2}`,
      type: "image",
      image: { source: { data: refs[index].data, media_type: refs[index].mediaType }, title: refs[index].name || `reference-${index}` },
    })
  }
  const images = []
  for (let index = 0; index < count; index += 1) {
    const batch = await collectImages({ fetchImpl, token, device, agentId, channelId, modelKey, content, signal: bounded })
    images.push(batch[0])
  }
  return {
    created: Math.floor(Date.now() / 1000),
    data: images.map((image) => ({
      url: image.url,
      ...(image.summary ? { revised_prompt: image.summary } : {}),
    })),
  }
}
