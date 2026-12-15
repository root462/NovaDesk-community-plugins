import { joinUrl } from "./decision.mjs"

// probe asks one base URL for its model list without a key, and times the
// answer. Any HTTP reply proves the endpoint is reachable, so no quota of
// the provider's key is spent; a 5xx or no answer at all counts as a failure.
// The body is dropped at once: only the status and the time are wanted.
export async function probe(url, timeoutMs) {
  const target = joinUrl(url, "/models")
  const at = Date.now()
  const started = performance.now()
  try {
    const res = await fetch(target, {
      method: "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
      headers: { "user-agent": "novadesk-urlpick/1.0", accept: "application/json" },
    })
    const ms = Math.round(performance.now() - started)
    try {
      await res.body?.cancel()
    } catch {
      // a body already gone is nothing to clean up
    }
    const status = res.status
    return { ok: status < 500, ms, status, at, error: status < 500 ? "" : `http ${status}` }
  } catch (err) {
    const ms = Math.round(performance.now() - started)
    return { ok: false, ms, status: 0, at, error: nameOf(err) }
  }
}

function nameOf(err) {
  const name = err?.name || ""
  if (name === "TimeoutError" || name === "AbortError") return "timeout"
  const code = err?.code || err?.cause?.code || ""
  return code ? String(code) : name || "error"
}
