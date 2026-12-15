import {randomUUID} from 'node:crypto'
import {setTimeout as sleep} from 'node:timers/promises'

export const origin = 'https://api.sailresearch.com'
export function headers(key) {
  return {authorization:'Bearer ' + key, 'content-type':'application/json'}
}
export function failure(reason, status = 502) {
  return Object.assign(new Error(reason?.message || String(reason)), {status})
}
export async function json(key, path, body, signal) {
  const opts = {headers:headers(key), signal, redirect:'error'}
  if (body !== undefined) {
    opts.method = 'POST'
    opts.body = JSON.stringify(body)
    opts.headers['Idempotency-Key'] = randomUUID()
  }
  for (let attempt = 0; ; attempt++) {
    let delay = 1000 * 2 ** attempt
    try {
      const response = await fetch(origin + path, opts)
      if (response.ok) return await response.json()
      const retryAfter = response.headers.get('retry-after')
      if (retryAfter && Number.isFinite(Number(retryAfter))) delay = Math.max(delay, Number(retryAfter)*1000)
      const message = await response.text()
      let error
      try { error = JSON.parse(message).error } catch {}
      throw failure(error || message || 'Sail HTTP ' + response.status, response.status)
    } catch (e) {
      if (signal?.aborted || attempt >= 3 || (e.status && ![409,429].includes(e.status) && e.status < 500)) throw e
      await sleep(delay, undefined, {signal})
    }
  }
}
export async function poll(key, path, first, signal, onProgress) {
  let result = first
  let delay = 1000
  while (['queued','in_progress','validating','finalizing'].includes(result.status)) {
    if (onProgress) await onProgress(result)
    await sleep(delay, undefined, {signal})
    result = await json(key, path, undefined, signal)
    delay = Math.min(10000, delay * 1.5)
  }
  if (!['completed','incomplete'].includes(result.status)) throw failure(result.error || ('Sail status / Sail 状态 ' + result.status))
  return result
}
export async function usage(getAuth, provider, {signal} = {}) {
  const {key} = await getAuth()
  const data = await json(key, '/v2/usage/summary?range=24h', undefined, signal)
  const usd = cents => '$' + (cents / 100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:6})
  const balance = data.balance_unavailable || !Number.isFinite(data.balance) ? 'Balance unavailable / 余额暂不可用' : usd(data.balance)
  // Sail's organization id is shared by keys from the same organization. Keep
  // it only when the API actually provides one, so unrelated keys stay apart.
  const user = [
    data.organization_id,
    data.organization?.id,
    data.org_id,
    data.account_id,
    data.account?.id,
    data.user_id,
    data.user?.id,
  ].find(value => typeof value === 'string' && value.trim())
  return user ? {balance,user} : {balance}
}
