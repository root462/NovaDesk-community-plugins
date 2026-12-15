import { INGRAZZIO_BASE, getDefaultCliVersion } from "./config.mjs"
import { httpFetch } from "./http.mjs"
import { VENDOR_SPECS, classifyModel, normalizeModelId } from "./models.mjs"
import {
  chatToResponsesBody,
  responsesJsonToChatJson,
  sanitizeFreeTierResponsesBody,
  wrapResponsesStreamToChatStream,
} from "./responses-adapter.mjs"
import {
  anthropicJsonToChatJson,
  chatToAnthropicBody,
  wrapAnthropicStreamToChatStream,
} from "./anthropic-adapter.mjs"
import {
  chatToGeminiBody,
  geminiJsonToChatJson,
  wrapGeminiStreamToChatStream,
} from "./gemini-adapter.mjs"

const GOOGLE_MODEL_ACTION_RE = /\/models\/([^/:]+?)(?::|%3A)(generateContent|streamGenerateContent|countTokens)$/i

const FORWARDED_ERROR_HEADERS = [
  "content-type",
  "retry-after",
  "x-ratelimit-limit-requests",
  "x-ratelimit-remaining-requests",
  "x-ratelimit-reset-requests",
  "x-ratelimit-limit-tokens",
  "x-ratelimit-remaining-tokens",
  "x-ratelimit-reset-tokens",
  "anthropic-ratelimit-requests-remaining",
  "anthropic-ratelimit-requests-reset",
  "anthropic-ratelimit-tokens-remaining",
  "anthropic-ratelimit-tokens-reset",
]

function getIncomingHeader(headers, name) {
  if (!headers) return null
  if (headers instanceof Headers) return headers.get(name)
  const target = name.toLowerCase()
  if (Array.isArray(headers)) {
    const found = headers.find(([k]) => String(k).toLowerCase() === target)
    return found ? String(found[1]) : null
  }
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target && v != null) return String(v)
  }
  return null
}

export function buildIngrazzioHeaders(
  token,
  vendorSpec,
  { incomingHeaders, cliVersion, stream = false, purpose = "ISSUE_AGENT" } = {},
) {
  const ver = cliVersion ?? getDefaultCliVersion()
  const headers = {
    Authorization: `Bearer ${token}`,
    "X-LLM-Model": vendorSpec.xLlmModel,
    "X-Keep-Path": "true",
    "Grazie-Agent": ver.grazieAgent,
    "X-Client-Feature-Id": "junie",
    "X-Client-Execution-Id": `junie-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    "User-Agent": ver.userAgent,
    "Accept-Encoding": "identity",
    "Cache-Control": "no-store",
    "Content-Type": "application/json",
  }

  if (vendorSpec.paid) {
    headers["X-Accept-Release-License"] = "true"
    headers["X-Accept-EAP-License"] = "true"
    headers.Accept = stream ? "text/event-stream" : "application/json"
  } else {
    headers["X-Forced-License-Free"] = "2"
    headers["X-Accept-Release-License"] = "false"
    headers["X-Accept-EAP-License"] = "false"
    headers["JetBrains-LLM-Context"] = `purpose=${purpose}`
    headers.Accept = "text/event-stream,text/event-stream"
  }

  for (const [k, v] of Object.entries(vendorSpec.extraHeaders ?? {})) {
    headers[k] = v
  }

  if (vendorSpec.vendor === "anthropic" && incomingHeaders) {
    const callerVersion = getIncomingHeader(incomingHeaders, "anthropic-version")
    if (callerVersion) headers["anthropic-version"] = callerVersion
    const callerBeta = getIncomingHeader(incomingHeaders, "anthropic-beta")
    if (callerBeta) headers["anthropic-beta"] = callerBeta
  }

  return headers
}

export function rewriteGooglePath(modelId, stream = false) {
  const cleanId = normalizeModelId(modelId)
  const action = stream ? "streamGenerateContent?alt=sse" : "generateContent"
  return `/v1beta1/projects/~/locations/global/publishers/google/models/${encodeURIComponent(cleanId)}:${action}`
}

export function extractGoogleModelFromPath(pathname) {
  const match = GOOGLE_MODEL_ACTION_RE.exec(String(pathname ?? ""))
  if (!match) return null
  return {
    modelId: normalizeModelId(decodeURIComponent(match[1])),
    action: match[2],
  }
}

export async function passthroughErrorResponse(res) {
  const text = await res.text()
  const headers = { "Content-Type": "application/json; charset=utf-8" }
  for (const key of FORWARDED_ERROR_HEADERS) {
    const val = res.headers?.get?.(key)
    if (val) headers[key] = val
  }
  return new Response(text, {
    status: res.status,
    statusText: res.statusText,
    headers,
  })
}

export async function sendWithRetry(tokenManager, buildRequest, { proxy } = {}) {
  const token = await tokenManager.getToken()
  const first = buildRequest(token)
  let res = await httpFetch(first.url, first.init, { proxy })

  if (res.status !== 401) return res

  let refreshedToken = null
  try {
    refreshedToken = await tokenManager.getToken({ forceRefresh: true })
  } catch {
    return res
  }

  if (!refreshedToken) return res
  await res.body?.cancel?.().catch(() => {})
  const retry = buildRequest(refreshedToken)
  res = await httpFetch(retry.url, retry.init, { proxy })
  return res
}

export async function dispatchResponses(
  tokenManager,
  reqBody = {},
  { incomingHeaders, signal, proxy, cliVersion, purpose } = {},
) {
  const route = classifyModel(reqBody.model)
  const payload =
    route.vendor === "free"
      ? sanitizeFreeTierResponsesBody(reqBody, route.wireModel)
      : { ...reqBody, model: route.wireModel }
  const serialized = JSON.stringify(payload)
  const stream = Boolean(payload.stream)

  return sendWithRetry(
    tokenManager,
    (token) => ({
      url: `${INGRAZZIO_BASE}/v1/responses`,
      init: {
        method: "POST",
        headers: buildIngrazzioHeaders(token, route.spec, { incomingHeaders, cliVersion, stream, purpose }),
        body: serialized,
        signal,
      },
    }),
    { proxy },
  )
}

export async function dispatchMessages(
  tokenManager,
  reqBody = {},
  { incomingHeaders, signal, proxy, cliVersion, countTokens = false } = {},
) {
  const route = reqBody?.model ? classifyModel(reqBody.model) : { wireModel: undefined, spec: VENDOR_SPECS.anthropic }
  const spec = route.vendor === "anthropic" ? route.spec : VENDOR_SPECS.anthropic
  const payload = route.wireModel ? { ...reqBody, model: route.wireModel } : { ...reqBody }
  const serialized = JSON.stringify(payload)
  const path = countTokens ? "/v1/messages/count_tokens" : "/v1/messages"
  const stream = !countTokens && Boolean(payload.stream)

  return sendWithRetry(
    tokenManager,
    (token) => ({
      url: `${INGRAZZIO_BASE}${path}`,
      init: {
        method: "POST",
        headers: buildIngrazzioHeaders(token, spec, { incomingHeaders, cliVersion, stream }),
        body: serialized,
        signal,
      },
    }),
    { proxy },
  )
}

export async function dispatchGemini(
  tokenManager,
  modelId,
  action,
  reqBody = {},
  { incomingHeaders, signal, proxy, cliVersion } = {},
) {
  const cleanId = normalizeModelId(modelId)
  const lowerAction = String(action ?? "generateContent").toLowerCase()
  const isStream = lowerAction === "streamgeneratecontent"
  const path =
    lowerAction === "counttokens"
      ? `/v1beta1/projects/~/locations/global/publishers/google/models/${encodeURIComponent(cleanId)}:countTokens`
      : rewriteGooglePath(cleanId, isStream)
  const serialized = JSON.stringify(reqBody)

  return sendWithRetry(
    tokenManager,
    (token) => ({
      url: `${INGRAZZIO_BASE}${path}`,
      init: {
        method: "POST",
        headers: buildIngrazzioHeaders(token, VENDOR_SPECS.google, { incomingHeaders, cliVersion, stream: isStream }),
        body: serialized,
        signal,
      },
    }),
    { proxy },
  )
}

export async function dispatchChatCompletions(
  tokenManager,
  chatBody = {},
  { incomingHeaders, signal, proxy, cliVersion, purpose } = {},
) {
  const route = classifyModel(chatBody.model)
  const replyModel = route.id
  const stream = Boolean(chatBody.stream)

  if (route.vendor === "openai") {
    const outgoing = { ...chatBody, model: route.wireModel }
    if (stream) {
      outgoing.stream_options = { ...(chatBody.stream_options ?? {}), include_usage: true }
    }
    const payload = JSON.stringify(outgoing)
    return sendWithRetry(
      tokenManager,
      (token) => ({
        url: `${INGRAZZIO_BASE}/v1/chat/completions`,
        init: {
          method: "POST",
          headers: buildIngrazzioHeaders(token, route.spec, { incomingHeaders, cliVersion, stream }),
          body: payload,
          signal,
        },
      }),
      { proxy },
    )
  }

  if (route.vendor === "free" || route.vendor === "grok") {
    const responsesBody = chatToResponsesBody(chatBody, {
      model: route.wireModel,
      freeTier: route.vendor === "free",
    })
    const payload = JSON.stringify(responsesBody)
    const res = await sendWithRetry(
      tokenManager,
      (token) => ({
        url: `${INGRAZZIO_BASE}/v1/responses`,
        init: {
          method: "POST",
          headers: buildIngrazzioHeaders(token, route.spec, { incomingHeaders, cliVersion, stream, purpose }),
          body: payload,
          signal,
        },
      }),
      { proxy },
    )
    if (!res.ok) return passthroughErrorResponse(res)
    if (stream && res.body) return wrapResponsesStreamToChatStream(res, replyModel)
    const json = await res.json()
    return new Response(JSON.stringify(responsesJsonToChatJson(json, replyModel)), {
      status: 200,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    })
  }

  if (route.vendor === "anthropic") {
    const anthropicBody = chatToAnthropicBody(chatBody, { model: route.wireModel })
    const payload = JSON.stringify(anthropicBody)
    const res = await sendWithRetry(
      tokenManager,
      (token) => ({
        url: `${INGRAZZIO_BASE}/v1/messages`,
        init: {
          method: "POST",
          headers: buildIngrazzioHeaders(token, route.spec, { incomingHeaders, cliVersion, stream }),
          body: payload,
          signal,
        },
      }),
      { proxy },
    )
    if (!res.ok) return passthroughErrorResponse(res)
    if (stream && res.body) return wrapAnthropicStreamToChatStream(res, replyModel)
    const json = await res.json()
    return new Response(JSON.stringify(anthropicJsonToChatJson(json, replyModel)), {
      status: 200,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    })
  }

  // Google Gemini via Chat Completions adapter
  const geminiBody = chatToGeminiBody(chatBody)
  const payload = JSON.stringify(geminiBody)
  const path = rewriteGooglePath(route.wireModel, stream)
  const res = await sendWithRetry(
    tokenManager,
    (token) => ({
      url: `${INGRAZZIO_BASE}${path}`,
      init: {
        method: "POST",
        headers: buildIngrazzioHeaders(token, route.spec, { incomingHeaders, cliVersion, stream }),
        body: payload,
        signal,
      },
    }),
    { proxy },
  )
  if (!res.ok) return passthroughErrorResponse(res)
  if (stream && res.body) return wrapGeminiStreamToChatStream(res, replyModel)
  const json = await res.json()
  return new Response(JSON.stringify(geminiJsonToChatJson(json, replyModel)), {
    status: 200,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  })
}

async function readBodyText(input, init) {
  let body = init?.body
  if (body == null && input instanceof Request && input.body) {
    return input.text()
  }
  if (body == null) return ""
  if (typeof body === "string") return body
  if (body instanceof Uint8Array) return new TextDecoder().decode(body)
  if (body instanceof ArrayBuffer) return new TextDecoder().decode(new Uint8Array(body))
  if (body instanceof ReadableStream) return new Response(body).text()
  return String(body)
}

function safeJsonParse(text) {
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch {
    return {}
  }
}

export function makeNovaDeskFetch(tokenManager, options = {}) {
  const { proxy, cliVersion, purpose } = options

  return async function novadeskFetch(input, init = {}) {
    const urlStr = input instanceof Request ? input.url : String(input)
    const method = String(init.method ?? (input instanceof Request ? input.method : "POST")).toUpperCase()
    const incomingHeaders = init.headers ?? (input instanceof Request ? input.headers : undefined)
    const signal = init.signal ?? (input instanceof Request ? input.signal : undefined)
    const parsedUrl = new URL(urlStr)
    const pathname = parsedUrl.pathname

    const googleRoute = extractGoogleModelFromPath(pathname)
    if (googleRoute) {
      const bodyText = await readBodyText(input, init)
      const jsonBody = safeJsonParse(bodyText)
      return dispatchGemini(tokenManager, googleRoute.modelId, googleRoute.action, jsonBody, {
        incomingHeaders,
        signal,
        proxy,
        cliVersion,
      })
    }

    if (pathname.endsWith("/messages/count_tokens") || pathname.endsWith("/messages")) {
      const bodyText = await readBodyText(input, init)
      const jsonBody = safeJsonParse(bodyText)
      return dispatchMessages(tokenManager, jsonBody, {
        incomingHeaders,
        signal,
        proxy,
        cliVersion,
        countTokens: pathname.endsWith("/messages/count_tokens"),
      })
    }

    if (pathname.endsWith("/responses")) {
      const bodyText = await readBodyText(input, init)
      const jsonBody = safeJsonParse(bodyText)
      return dispatchResponses(tokenManager, jsonBody, {
        incomingHeaders,
        signal,
        proxy,
        cliVersion,
        purpose,
      })
    }

    if (pathname.endsWith("/chat/completions")) {
      const bodyText = await readBodyText(input, init)
      const jsonBody = safeJsonParse(bodyText)
      return dispatchChatCompletions(tokenManager, jsonBody, {
        incomingHeaders,
        signal,
        proxy,
        cliVersion,
        purpose,
      })
    }

    // Fallback passthrough (e.g. GET /v1/models)
    const bodyText = method === "GET" || method === "HEAD" ? undefined : await readBodyText(input, init)
    const targetUrl = `${INGRAZZIO_BASE}${pathname}${parsedUrl.search}`
    return sendWithRetry(
      tokenManager,
      (token) => ({
        url: targetUrl,
        init: {
          method,
          headers: buildIngrazzioHeaders(token, VENDOR_SPECS.openai, { incomingHeaders, cliVersion }),
          ...(bodyText !== undefined ? { body: bodyText } : {}),
          signal,
        },
      }),
      { proxy },
    )
  }
}
