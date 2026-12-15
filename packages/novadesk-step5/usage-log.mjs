import { createReadStream } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

export const LOCAL_PRICES = Object.freeze({ input: 1, output: 2.7, cacheRead: 0.1, cacheWrite: 0 })

function tokens(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0
}

export function summarizeUsageRecords(lines, provider, prices = LOCAL_PRICES) {
  const totals = { calls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
  for (const line of lines) {
    if (!line.trim()) continue
    let record
    try { record = JSON.parse(line) } catch { continue }
    if (record?.provider !== provider || record.status !== 200 || record.kind === 'provider_test') continue
    totals.calls += 1
    totals.input += tokens(record.in)
    totals.output += tokens(record.out)
    totals.cacheRead += tokens(record.cache_read)
    totals.cacheWrite += tokens(record.cache_write)
  }
  const cost = totals.input * prices.input / 1e6
    + totals.output * prices.output / 1e6
    + totals.cacheRead * prices.cacheRead / 1e6
    + totals.cacheWrite * prices.cacheWrite / 1e6
  return { ...totals, cost }
}

export function usageLogPath(env = process.env) {
  return join(env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'novadesk', 'usage.jsonl')
}

export async function readLocalUsage(provider, options = {}) {
  const summary = summarizeUsageRecords([], provider, options.prices)
  const input = (options.createReadStream ?? createReadStream)(options.path ?? usageLogPath())
  input.on('error', () => {})
  const lines = createInterface({ input, crlfDelay: Infinity })
  try {
    for await (const line of lines) {
      const item = summarizeUsageRecords([line], provider, options.prices)
      summary.calls += item.calls
      summary.input += item.input
      summary.output += item.output
      summary.cacheRead += item.cacheRead
      summary.cacheWrite += item.cacheWrite
      summary.cost += item.cost
    }
  } catch (error) {
    if (error?.code === 'ENOENT') return summary
    throw error
  }
  return summary
}
