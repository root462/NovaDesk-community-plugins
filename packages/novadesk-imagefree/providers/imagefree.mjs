import {
  downloadAsBase64,
  errorResponse,
  imageModel,
  imageProviderModels,
  jsonResponse,
  pollUntil,
  readImageRequest,
  requestFields,
  requestFiles,
  validateImageRequest,
} from "../common.mjs"

const PROVIDER = "imagefree"
const BASE = "https://imagefree.net"
const MODEL = "imagefree"
const RATIOS = ["1:1", "3:4", "4:3", "9:16", "16:9"]

const BROWSER_HEADERS = {
  accept: "*/*",
  "accept-language": "zh-CN,zh;q=0.9",
  origin: BASE,
  referer: `${BASE}/zh`,
  "sec-ch-ua": '"Chromium";v="152", "Not?A_Brand";v="24", "Google Chrome";v="152"',
  "sec-ch-ua-mobile": "?0",
  "sec-ch-ua-platform": '"Windows"',
  "sec-fetch-dest": "empty",
  "sec-fetch-mode": "cors",
  "sec-fetch-site": "same-origin",
  "user-agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36",
}

const CAPABILITIES = {
  generate: true,
  edit: false,
  maxReferences: 0,
  aspectRatios: RATIOS,
}

function friendlyError(error, errorCode, status) {
  const text = String(error || "").trim()
  const code = String(errorCode || "").trim()
  if (code === "FREE_TASK_IP_ACTIVE") {
    return Object.assign(
      new Error("ImageFree 当前出口 IP 已有 3 个任务在跑，等其中一个完成再试"),
      { status: 429 },
    )
  }
  if (code === "FREE_GENERATION_ACTIVE" || code === "FREE_TASK_BROWSER_ACTIVE") {
    return Object.assign(new Error("ImageFree 已有任务在跑，等它完成再试"), { status: 429 })
  }
  if (/turnstile|captcha|challenge|verify/i.test(`${code} ${text}`)) {
    return Object.assign(new Error("ImageFree 要求人机验证，网页接口可能已变更"), { status: 502 })
  }
  if (/policy|prohibited|violat|safety|moderation|blocked/i.test(`${code} ${text}`)) {
    return Object.assign(new Error(`ImageFree 拒绝了这个提示词：${text || code}`), { status: 400 })
  }
  return Object.assign(
    new Error(`ImageFree 返回 HTTP ${status}${code ? ` ${code}` : ""}: ${text || "请求失败"}`),
    { status: status >= 500 ? 502 : 400 },
  )
}

async function readJSON(response, stage) {
  const text = await response.text()
  let value
  try {
    value = text ? JSON.parse(text) : {}
  } catch {
    throw new Error(`ImageFree ${stage}返回了非 JSON 内容`)
  }
  return value
}

async function submit(prompt, aspectRatio, base, signal) {
  const body = { prompt, aspect_ratio: aspectRatio, turnstile_token: null }
  const response = await fetch(`${base}/api/generate`, {
    method: "POST",
    headers: { ...BROWSER_HEADERS, "content-type": "application/json" },
    body: JSON.stringify(body),
    signal,
    redirect: "follow",
  })
  const value = await readJSON(response, "提交")
  if (!response.ok || value.error || value.errorCode) {
    throw friendlyError(value.error, value.errorCode, response.status)
  }
  if (!value.taskId) throw new Error("ImageFree 没有返回 taskId")
  return String(value.taskId)
}

async function status(taskId, base, signal) {
  const url = `${base}/api/generate/status?taskId=${encodeURIComponent(taskId)}`
  const headers = { ...BROWSER_HEADERS }
  delete headers["content-type"]
  const response = await fetch(url, { headers, signal, redirect: "follow" })
  const value = await readJSON(response, "查询")
  if (!response.ok || (value.error && value.status !== "failed")) {
    throw friendlyError(value.error, value.errorCode, response.status)
  }
  return value
}

function aspectOf(fields, size) {
  return String(fields.aspect_ratio || fields.aspectRatio || size?.aspect || "1:1")
}

async function generate({ requestURL, init, provider, base }) {
  const request = await readImageRequest(requestURL, init)
  if (request.path.endsWith("/chat/completions")) {
    return errorResponse(400, "ImageFree 是生图模型，不能用于对话。请在模型选择里换回聊天模型，生图请用 generate_image 工具")
  }
  if (!request.path.endsWith("/images/generations") && !request.path.endsWith("/images/edits")) {
    return errorResponse(404, `${provider} 只提供 /images/generations 和 /images/edits`)
  }
  if ((init.method || "POST").toUpperCase() !== "POST") {
    return errorResponse(405, "请用 POST 生成图片")
  }

  const fields = requestFields(request)
  const files = requestFiles(request)
  if (request.path.endsWith("/images/edits") || files.length || fields.images || fields.image || fields.reference_images) {
    return errorResponse(400, "ImageFree 只支持文生图，不支持参考图或改图")
  }
  if (fields.n !== undefined && Number(fields.n) !== 1) {
    return errorResponse(400, "ImageFree 每次只生成一张图")
  }


  const { size } = validateImageRequest({
    provider,
    model: MODEL,
    fields,
    files,
    capabilities: CAPABILITIES,
    sizeMode: "aspect-resolution",
    requestPath: request.path,
    parameters: ["aspect_ratio", "aspectRatio"],
  })
  const aspect = aspectOf(fields, size)
  const taskId = await submit(String(fields.prompt).trim(), aspect, base, init.signal)
  const result = await pollUntil({
    signal: init.signal,
    deadline: Date.now() + 13 * 60 * 1000,
    interval: 5000,
    get: () => status(taskId, base, init.signal),
    done: (value) => value.status === "completed" && Boolean(value.image),
    failed: (value) => (value.status === "failed"
      ? String(value.error || value.errorCode || "ImageFree 生成失败")
      : ""),
  })
  const data = [await downloadAsBase64(result.image, { referer: `${BASE}/zh` }, init.signal)]
  return jsonResponse({ created: Math.floor(Date.now() / 1000), data })
}

export async function ImageFreeImages(input, options = {}) {
  const api = typeof options.baseURL === "string" && options.baseURL ? options.baseURL : BASE
  const catalog = {
    [MODEL]: imageModel(MODEL, "ImageFree 免费生图", CAPABILITIES),
  }
  return {
    config: async (cfg) => {
      cfg.provider ??= {}
      cfg.provider[PROVIDER] = {
        name: "ImageFree",
        npm: "@ai-sdk/openai-compatible",
        api,
        models: catalog,
      }
    },
    provider: {
      id: PROVIDER,
      models: async (current) => imageProviderModels(catalog, api, current),
    },
    auth: {
      provider: PROVIDER,
      methods: [{
        type: "api",
        label: "ImageFree 无需 Key，随便填一个值即可",
        labels: { zh: "ImageFree 无需 Key，随便填一个值即可" },
        authorize: async () => ({ type: "success", key: "imagefree" }),
      }],
      loader: async () => ({
        baseURL: api,
        fetch: async (requestURL, init = {}) => {
          try {
            return await generate({ requestURL, init, provider: PROVIDER, base: api })
          } catch (error) {
            return errorResponse(error?.status || 502, String(error?.message || error))
          }
        },
      }),
    },
  }
}

export const _internal = { friendlyError, aspectOf, CAPABILITIES }
