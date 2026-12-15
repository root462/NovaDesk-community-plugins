// inference.freepi.ai upstream contract: constants, headers, key auth.
// The Inference API is FreePi's official OpenAI-compatible endpoint (separate
// from the CLI backend api.freepi.ai): Bearer API key from the dashboard,
// /v1/models is public, everything else 401s with a sponsored_decision_api_error
// body until a key is presented. Probed 2026-12-10.

export const BASE = "https://inference.freepi.ai"

// The key format the dashboard issues is not yet public; accept anything
// non-empty and let the server be the judge (its 401 body says Invalid API key).
export function isValidKeyShape(key) {
  return typeof key === "string" && key.trim().length > 0
}

export function authHeaders(key) {
  const h = {
    "content-type": "application/json",
    "x-freepi-client": "novadesk-inference",
  }
  if (key) h.authorization = `Bearer ${key}`
  return h
}

async function readJson(res) {
  const text = await res.text()
  try {
    return text ? JSON.parse(text) : null
  } catch {
    return null
  }
}

export async function getJson(url, headers, { fetchImpl = fetch, signal } = {}) {
  const res = await fetchImpl(url, { headers, signal })
  return { status: res.status, body: await readJson(res) }
}

export async function postJson(url, body, { fetchImpl = fetch, signal, headers } = {}) {
  const res = await fetchImpl(url, {
    method: "POST",
    headers: { ...headers },
    body: JSON.stringify(body),
    signal,
  })
  return { status: res.status, body: await readJson(res) }
}
