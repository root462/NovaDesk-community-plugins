import { writeFileSync, renameSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { beforeRun, createBillingRecord } from "./billing.mjs"

// The sandboxed page cannot fetch APIs. Publish only bounded, non-secret
// diagnostics as a same-folder script, served by novadesk's existing page host.
export function snapshot(runs, catalog = [], blocked = null, now = Date.now()) {
  return {
    updatedAt: now, catalog, blocked,
    runs: runs.slice(-32).map((run) => ({
      id: run.identity, conversationId: run.selector, model: run.resolution.id,
      maxMode: run.resolution.maxMode, state: run.state, openedAt: run.openedAt,
      resumptions: run.resumptions ?? 0, feedback: run.feedback?.status() ?? { rounds: 0, action: null },
    })),
  }
}

export function createDashboard(settings, { file = fileURLToPath(new URL("./page/live.js", import.meta.url)), fetchModels = fetch } = {}) {
  const runs = []
  let catalog = [], catalogError = null, blocked = null, refreshing = false
  const publish = () => {
    try {
      for (const entry of runs) {
        const run = entry.ref.deref()
        if (run) {
          entry.last = snapshot([run]).runs[0]
          entry.observation = { state: run.state, openedAt: run.openedAt, billingConversationId: run.billingConversationId, feedbackRounds: run.feedback?.status().rounds ?? 0 }
        }
        if (entry.observation) entry.billing?.tick(entry.observation)
      }
      const data = { updatedAt: Date.now(), runs: runs.map((entry) => ({ ...entry.last, ...(entry.billing ? { billing: entry.billing.data } : {}) })), catalog, blocked, catalogError }
      writeFileSync(file + ".tmp", `window.cursorFeedbackState = ${JSON.stringify(data)};\n`, { mode: 0o600 })
      renameSync(file + ".tmp", file)
    } catch (error) {
      // Diagnostics failing must never cancel or replay a paid Run.
      console.warn(`[cursor-feedback] status unavailable: ${error.code ?? "write failed"}`)
    }
  }
  const refresh = async () => {
    if (refreshing) return
    refreshing = true
    try {
      const key = settings.apiKey ?? process.env[settings.apiKeyEnv]
      const response = await fetchModels(settings.url.replace(/\/chat\/completions$/, "/models"), {
        headers: key ? { Authorization: `Bearer ${key}` } : {},
        signal: AbortSignal.timeout(5000), redirect: "error",
      })
      if (!response.ok) { await response.body?.cancel(); throw new Error("models unavailable") }
      const body = await response.json()
      if (!Array.isArray(body.data)) throw new Error("invalid models")
      catalog = body.data.filter((m) => typeof m.id === "string").slice(0, 2000).map((m) => m.id)
      catalogError = null
    } catch {
      catalogError = "模型列表读取失败，保留上次结果；可以手动填写模型 ID。"
    } finally { refreshing = false; publish() }
  }
  publish()
  const heartbeat = setInterval(publish, 2000)
  heartbeat.unref()
  // Do not call back into the gateway while its plugin host is initializing.
  const first = setTimeout(refresh, 5000)
  first.unref()
  const models = setInterval(refresh, 30000)
  models.unref()
  return {
    before: beforeRun,
    track(run, billing) { runs.push({ ref: new WeakRef(run), last: snapshot([run]).runs[0], billing: billing ? createBillingRecord(billing) : null }); if (runs.length > 32) runs.shift(); publish() },
    blocked(reason) { blocked = { reason, at: Date.now() }; publish() },
    close() { clearInterval(heartbeat); clearInterval(models); clearTimeout(first) },
  }
}
