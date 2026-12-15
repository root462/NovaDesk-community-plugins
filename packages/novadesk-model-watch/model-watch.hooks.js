// model-watch as a novadesk asynchronous gateway hook (package.json novadesk.hooks).
//
// What it does: every time the gateway finishes a model call, it reports the
// model's REAL outcome (status code + latency) to novadesk-bridge's /probe/report
// endpoint. That powers the console's 「模型可用性」 panel with zero extra
// probe requests — the data comes from calls that already happened, so it
// never spends a single token of quota.
//
// It also forwards novadesk's own error/quota events to /event so the bridge's
// 「最近变更」 timeline shows upstream problems next to model add/remove.
//
// Contract (same as the other novadesk hooks):
//   - onRequest MUST return undefined — this plugin never changes a request.
//   - onResponse receives (reply, ctx) once an exchange is over. It must not
//     throw and must not await anything slow: the gateway gives a hook about
//     one second, then moves on. All HTTP work is fire-and-forget.
//   - Nothing here may touch the request. A dead bridge must be invisible to
//     novadesk: errors are swallowed, always.
//
// Fields we read (all optional, guarded):
//   ctx.options.bridgeUrl       default http://127.0.0.1:8787
//   ctx.options.token           bridge token if you started it with --token
//   ctx.options.reportErrors    only report non-2xx (default true behaves the
//                               same for success too: we report both, but you
//                               can set reportSuccess=false to cut volume)
//   ctx.options.reportSuccess   default true
//   ctx.options.maxPerMinute    soft cap on forwarded calls (default 120)
//   body.model / ctx.model / reply.model  model slug for this exchange
//   ctx.status / reply.status / ctx.statusCode  HTTP status of the exchange

const DEFAULT_URL = "http://127.0.0.1:8787"

let _sentThisMinute = 0
let _minuteBucket = Math.floor(Date.now() / 60000)
let _queue = Promise.resolve()
// onResponse only gets (reply, ctx) — capture the model from the matching
// onRequest so we can report which model the call actually used.
let _capturedBody = null

function opts(ctx) {
  const o = ctx && typeof ctx.options === "object" && ctx.options ? ctx.options : {}
  return {
    url: String(o.bridgeUrl || DEFAULT_URL).replace(/\/+$/, ""),
    token: o.token ? String(o.token) : "",
    reportSuccess: o.reportSuccess !== false,
    reportErrors: o.reportErrors !== false,
    maxPerMinute: Math.max(0, Math.min(600, Number(o.maxPerMinute) || 120)),
  }
}

function allowed(o) {
  const bucket = Math.floor(Date.now() / 60000)
  if (bucket !== _minuteBucket) { _minuteBucket = bucket; _sentThisMinute = 0 }
  if (_sentThisMinute >= o.maxPerMinute) return false
  _sentThisMinute++
  return true
}

function pickModel(body, reply, ctx) {
  for (const v of [
    ctx && ctx.model, body && body.model,
    reply && reply.model, ctx && ctx.state && ctx.state.model,
  ]) {
    if (typeof v === "string" && v) return v.slice(0, 160)
  }
  return null
}

function pickStatus(reply, ctx) {
  for (const v of [
    ctx && ctx.status, ctx && ctx.statusCode,
    reply && reply.status, reply && reply.statusCode,
    reply && reply.code,
  ]) {
    if (typeof v === "number" && v > 0) return v
    if (typeof v === "string" && /^\d{3}$/.test(v)) return Number(v)
  }
  // reply may itself be a plain success/failure signal
  if (ctx && ctx.success === false) return 500
  if (reply && reply.error) return 500
  return 200
}

// Serialized, non-blocking POST. Each send is independent; a failure is
// swallowed so a down bridge can never surface inside novadesk's request path.
function post(path, payload, o) {
  _queue = _queue.then(async () => {
    try {
      const headers = { "Content-Type": "application/json" }
      if (o.token) headers["Authorization"] = `Bearer ${o.token}`
      const url = o.url + path + (o.token ? `?token=${encodeURIComponent(o.token)}` : "")
      await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout ? AbortSignal.timeout(1500) : undefined,
      })
    } catch (_) { /* a dead bridge is invisible to novadesk */ }
  }).catch(() => {})
}

export function onRequest(body, _ctx) {
  // Capture the model for onResponse. We never mutate or return anything —
  // the gateway's own handling of the request is left completely untouched.
  if (body && typeof body === "object" && typeof body.model === "string") {
    _capturedBody = body
  }
  return undefined
}

export async function onResponse(reply, ctx) {
  try {
    const o = opts(ctx)
    const model = pickModel(_lastBody(ctx), reply, ctx)
    const code = pickStatus(reply, ctx)
    const ok = code > 0 && code < 400
    if (!ok && !o.reportErrors) return
    if (ok && !o.reportSuccess) return
    if (!model || !allowed(o)) return
    post("/probe/report", { events: [{
      model, code, status: ok ? "ok" : "error",
      source: "hook",
    }] }, o)
  } catch (_) { /* never throw into the gateway */ }
  return
}

// novadesk passes the original request body to onRequest but not onResponse.
// _capturedBody (set above in onRequest) is our fallback; ctx.body is used when
// a host happens to expose it on the response side too. Every field is guarded
// so a host that gives us neither simply skips the report — it never throws.
function _lastBody(ctx) {
  if (ctx && ctx.body) return ctx.body
  return _capturedBody
}

// onEvent: forward novadesk's own notices (provider failures, quota, model
// changes) into the same timeline. The shape is deliberately permissive.
export function onEvent(event, ctx) {
  try {
    const o = opts(ctx)
    if (!event || typeof event !== "object") return
    const kind = String(event.kind || event.type || "notice").slice(0, 100)
    let models = null
    if (Array.isArray(event.models)) models = event.models.slice(0, 60)
    else if (typeof event.model === "string") models = [event.model]
    const detail = event.detail || event.message || event.error || event.errType || null
    post("/event", {
      event: kind,
      source: "novadesk",
      level: String(event.level || (kind.match(/error|fail/i) ? "warn" : "info")).slice(0, 20),
      detail: detail ? String(detail).slice(0, 600) : null,
      models,
    }, o)
  } catch (_) {}
  return undefined
}
