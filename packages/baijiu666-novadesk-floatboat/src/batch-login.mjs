export function buildAccountRecord(result) {
  return {
    access: String(result?.access ?? ""),
    refresh: String(result?.refresh ?? ""),
    apiKey: String(result?.metadata?.newapiKey ?? result?.apiKey ?? ""),
    label: String(result?.accountId ?? result?.label ?? ""),
  }
}

export async function runBatchLogin({
  total = Infinity,
  openLogin,
  exchange,
  onResult,
  onError,
  shouldContinue,
  signal,
} = {}) {
  if (typeof openLogin !== "function" || typeof exchange !== "function") {
    throw new Error("runBatchLogin 需要 openLogin 与 exchange")
  }

  const results = []
  const errors = []

  for (let i = 0; i < total; i++) {
    if (signal?.aborted) break
    try {
      const hit = await openLogin(i)
      const result = await exchange(hit)
      const record = buildAccountRecord(result)
      results.push(record)
      await onResult?.(record, i)
    } catch (e) {
      errors.push({ index: i, error: e?.message || String(e) })
      await onError?.(e, i)
    }

    if (i + 1 >= total) break
    if (shouldContinue && !(await shouldContinue(i + 1))) break
  }

  return { results, errors }
}
