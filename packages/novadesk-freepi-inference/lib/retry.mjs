// Error-recovery policy around inference.freepi.ai /v1 calls. The API is new;
// its only observed structured behaviour so far is the OpenAI-style error body
// ({ error: { message, code, type } }) and 401s on bad keys. novadesk does its
// own account-level failover, so this layer only retries what a retry can fix
// (transport hiccups, transient 429/5xx) and surfaces everything else untouched.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const DEFAULT_ATTEMPTS = 3

export async function withUpstreamRetries(run, { sleepImpl = sleep, attempts = DEFAULT_ATTEMPTS } = {}) {
  for (let attempt = 1; ; attempt++) {
    let res
    try {
      res = await run()
    } catch (e) {
      // Transport errors: one quick retry, then surface. novadesk renders these
      // as a failed provider; nothing upstream can be read from them.
      if (attempt < 2) {
        await sleepImpl(500)
        continue
      }
      throw e
    }
    // 401/402/403 are account states (bad key, quota, forbidden) — never
    // retried here, novadesk must see them. Retry transient 429 and 5xx, bounded.
    if (res.status !== 429 && res.status < 500) return res
    if (attempt >= attempts) return res
    await sleepImpl(Math.min(2_000, 400 * attempt))
  }
}
