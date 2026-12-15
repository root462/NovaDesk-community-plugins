import { ERROR_TEXT, NuwaxError, failureForResponse, parseObjectOrNull, sanitizeText, ticketHeader } from "./http.mjs"
import { SERVER } from "./manifest.mjs"

const UPLOAD_URL = `${SERVER}/api/file/upload`
const DATA_URL_PATTERN = /^data:([^;,]*)(;base64)?,([\s\S]*)$/i
const EXTENSIONS = Object.freeze({
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/bmp": "bmp",
  "image/svg+xml": "svg",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
})
const DEFAULTS = Object.freeze({ image: ["png", "image/png"], video: ["mp4", "video/mp4"], audio: ["wav", "audio/wav"] })
const LABELS = Object.freeze({ image: "图片", video: "视频", audio: "音频" })

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024
export const MAX_MEDIA_BYTES = 50 * 1024 * 1024
export const MAX_MEDIA_PER_MESSAGE = 8
export const AUDIO_REJECTED_TEXT =
  "本插件不支持音频输入：宿主会把声明 input.audio 的模型改道成语音转写，因此不对聊天模型声明音频能力"

const LIMITS = Object.freeze({ image: MAX_IMAGE_BYTES, video: MAX_MEDIA_BYTES, audio: MAX_MEDIA_BYTES })

function urlRef(url) {
  if (typeof url === "string") return url.trim() ? { url: url.trim() } : null
  if (url && typeof url === "object" && typeof url.url === "string" && url.url.trim()) {
    return { url: url.url.trim() }
  }
  return null
}

function dataRef(value, mime) {
  if (!value || typeof value !== "object") return null
  const data = typeof value.data === "string" ? value.data.trim() : ""
  if (!data) return null
  if (data.startsWith("data:")) return { url: data }
  const declared = String(value.mime_type ?? value.mimeType ?? value.media_type ?? mime ?? "").trim()
  return { data, mime: declared }
}

function inputAudioRef(value) {
  if (!value || typeof value !== "object") return null
  const format = String(value.format ?? "").trim().toLowerCase()
  const mime = format === "mp3" || format === "mpeg" ? "audio/mpeg" : format ? `audio/${format}` : "audio/wav"
  return dataRef(value, mime)
}

function mediaRefOf(part) {
  const type = String(part?.type ?? "").toLowerCase()
  if (type === "image_url") return withKind("image", urlRef(part?.image_url))
  if (type === "image") return withKind("image", dataRef(part?.source) ?? urlRef(part?.image_url))
  if (type === "video_url") return withKind("video", urlRef(part?.video_url))
  if (type === "video") return withKind("video", dataRef(part?.source) ?? urlRef(part?.video_url))
  if (type === "audio_url") return withKind("audio", urlRef(part?.audio_url))
  if (type === "input_audio") return withKind("audio", inputAudioRef(part?.input_audio))
  if (type === "audio") return withKind("audio", dataRef(part?.source))
  return null
}

function withKind(kind, ref) {
  return ref ? { kind, ...ref } : null
}

export function contentParts(content) {
  const chunks = []
  const media = []
  if (typeof content === "string") return { text: content, media }
  if (!Array.isArray(content)) return { text: "", media }
  for (const part of content) {
    if (typeof part === "string") {
      if (part) chunks.push(part)
      continue
    }
    const ref = mediaRefOf(part)
    if (ref) {
      media.push(ref)
      continue
    }
    if (typeof part?.text === "string" && part.text) chunks.push(part.text)
  }
  return { text: chunks.join("\n"), media }
}

function sniffMime(bytes) {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png"
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg"
  if (bytes.length >= 6 && bytes.subarray(0, 3).toString("latin1") === "GIF") return "image/gif"
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP") {
    return "image/webp"
  }
  if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) return "image/bmp"
  if (bytes.length >= 12 && bytes.subarray(4, 8).toString("latin1") === "ftyp") return "video/mp4"
  if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return "video/webm"
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WAVE") {
    return "audio/wav"
  }
  if (bytes.length >= 3 && bytes.subarray(0, 3).toString("latin1") === "ID3") return "audio/mpeg"
  if (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] === 0xfb || bytes[1] === 0xf3 || bytes[1] === 0xf2)) return "audio/mpeg"
  return ""
}

function decodeDataUrl(url, kind) {
  const label = LABELS[kind]
  const match = DATA_URL_PATTERN.exec(url)
  if (!match) throw new NuwaxError(`本插件无法解析${label} data URL`, { status: 400, code: "invalid_media" })
  if (!match[2]) throw new NuwaxError(`本插件只支持 base64 编码的 data URL ${label}`, { status: 400, code: "invalid_media" })
  const bytes = Buffer.from(match[3].replace(/\s+/g, ""), "base64")
  if (bytes.length === 0) throw new NuwaxError(`本插件收到的${label} data URL 为空`, { status: 400, code: "invalid_media" })
  return { bytes, mime: match[1].trim().toLowerCase() }
}

async function fetchMedia(url, kind, signal) {
  const label = LABELS[kind]
  let response
  try {
    response = await fetch(url, { signal })
  } catch (error) {
    if (error?.name === "AbortError") throw error
    throw new NuwaxError(`${ERROR_TEXT.networkFailed}：${sanitizeText(error?.message ?? error)}`, {
      status: 502,
      code: "network_error",
    })
  }
  if (!response.ok) {
    const text = await response.text().catch(() => "")
    throw new NuwaxError(`${ERROR_TEXT.invalidRequest}：${label}地址返回 HTTP ${response.status} ${sanitizeText(text, 200)}`, {
      status: 502,
      code: "media_fetch_failed",
    })
  }
  const bytes = Buffer.from(await response.arrayBuffer())
  const header = String(response.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase()
  return { bytes, mime: header }
}

async function loadMedia(media, signal) {
  const kind = media?.kind
  const label = LABELS[kind] ?? LABELS.image
  if (media?.url !== undefined) {
    if (media.url.startsWith("data:")) return decodeDataUrl(media.url, kind)
    if (/^https?:\/\//i.test(media.url)) return fetchMedia(media.url, kind, signal)
    throw new NuwaxError(`本插件只支持 data URL 或 http(s) 地址的${label}`, { status: 400, code: "invalid_media" })
  }
  const bytes = Buffer.from(String(media?.data ?? "").replace(/\s+/g, ""), "base64")
  if (bytes.length === 0) throw new NuwaxError(`本插件收到的${label}数据为空`, { status: 400, code: "invalid_media" })
  return { bytes, mime: String(media?.mime ?? "").toLowerCase() }
}

function mimeOf({ declared, bytes, kind }) {
  const sniffed = sniffMime(bytes)
  if (sniffed.startsWith(`${kind}/`)) return sniffed
  return declared.startsWith(`${kind}/`) ? declared : DEFAULTS[kind][1]
}

async function uploadMedia({ auth, media, signal, position }) {
  const kind = media?.kind === "video" ? "video" : "image"
  const label = LABELS[kind]
  const { bytes, mime: declared } = await loadMedia(media, signal)
  if (bytes.length > LIMITS[kind]) {
    throw new NuwaxError(`本插件单个${label}上限 ${kind === "image" ? "10 MB" : "50 MB"}`, {
      status: 400,
      code: "media_too_large",
    })
  }
  const mime = mimeOf({ declared, bytes, kind })
  const prefix = kind === "video" ? "video" : "img"
  const fileName = `${prefix}-${String(position).padStart(2, "0")}.${EXTENSIONS[mime] || DEFAULTS[kind][0]}`
  const form = new FormData()
  form.append("file", new Blob([bytes], { type: mime }), fileName)

  let response
  try {
    response = await fetch(UPLOAD_URL, { method: "POST", headers: ticketHeader(auth), body: form, signal })
  } catch (error) {
    if (error?.name === "AbortError") throw error
    throw new NuwaxError(`${ERROR_TEXT.networkFailed}：${sanitizeText(error?.message ?? error)}`, {
      status: 502,
      code: "network_error",
    })
  }
  const raw = await response.text().catch(() => "")
  const payload = parseObjectOrNull(raw)
  const failure = failureForResponse(response, payload)
  if (failure) {
    if (!failure.body && raw.trim()) failure.message = sanitizeText(raw, 300)
    throw failure
  }
  const file = payload?.data
  if (!file || typeof file.key !== "string" || !file.key || typeof file.url !== "string" || !file.url) {
    throw new NuwaxError(`${ERROR_TEXT.upstreamFailed}：上传接口没有返回文件 key`, { status: 502, code: "invalid_upload" })
  }
  return {
    fileKey: file.key,
    fileUrl: file.url,
    fileName: typeof file.fileName === "string" && file.fileName ? file.fileName : fileName,
    mimeType: typeof file.mimeType === "string" && file.mimeType ? file.mimeType : mime,
  }
}

export async function uploadAttachments({ auth, media, signal }) {
  if (!Array.isArray(media) || media.length === 0) return []
  if (media.some((item) => item?.kind === "audio")) {
    throw new NuwaxError(AUDIO_REJECTED_TEXT, { status: 400, code: "audio_not_supported" })
  }
  if (media.length > MAX_MEDIA_PER_MESSAGE) {
    throw new NuwaxError(`本插件每条消息最多 ${MAX_MEDIA_PER_MESSAGE} 个图片或视频`, { status: 400, code: "too_many_media" })
  }
  const attachments = []
  for (const [offset, item] of media.entries()) {
    attachments.push(await uploadMedia({ auth, media: item, signal, position: offset + 1 }))
  }
  return attachments
}
