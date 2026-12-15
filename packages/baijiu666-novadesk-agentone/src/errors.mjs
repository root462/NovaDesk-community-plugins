export const CODES = Object.freeze({
  UNAUTHORIZED: "unauthorized",
  DEVICE_EXPIRED: "device_code_expired",
  DEVICE_DENIED: "device_code_denied",
  LOCAL_NOT_FOUND: "local_token_not_found",
  BAD_TOKEN: "invalid_token",
  NETWORK: "network_error",
  UPSTREAM: "upstream_error",
})

export class AgentOneError extends Error {
  constructor(code, message, extra = {}) {
    super(message)
    this.name = "AgentOneError"
    this.code = code
    Object.assign(this, extra)
  }
}

export function errorBody(code, message, type = "invalid_request_error") {
  return { error: { message, type, code } }
}

export function errorResponse(code, message, status = 400, type = "invalid_request_error") {
  return new Response(JSON.stringify(errorBody(code, message, type)), {
    status,
    headers: { "content-type": "application/json" },
  })
}

export function upstreamMessage(payload, fallback = "") {
  if (payload && typeof payload === "object") {
    const err = payload.error
    if (typeof err === "string" && err.trim()) return err.trim()
    if (err && typeof err === "object") {
      const text = err.message ?? err.error_description ?? err.code
      if (typeof text === "string" && text.trim()) return text.trim()
    }
    for (const key of ["message", "error_description", "detail"]) {
      const text = payload[key]
      if (typeof text === "string" && text.trim()) return text.trim()
    }
  }
  return String(fallback || "").trim()
}

export function deviceTokenError(payload) {
  const code = typeof payload?.error === "string" ? payload.error : ""
  return code.trim()
}
