import { expect, test } from "bun:test"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { snapshot, createDashboard } from "./dashboard.mjs"
import { createFeedback } from "./feedback.mjs"

const run = () => ({ identity: "owner-one", selector: "conversation-one", resolution: { id: "model-one", maxMode: false }, state: "awaiting-results", openedAt: 100, resumptions: 2, feedback: { status: () => ({ rounds: 3, action: "continue" }) }, account: "SECRET-TOKEN", chat: { messages: ["PRIVATE PROMPT"] } })
test("dashboard exposes actual owner, feedback and continuation counts without credentials or prompts", () => {
  const data = snapshot([run()], [], null, 1000)
  expect(data.runs[0]).toEqual({ id: "owner-one", conversationId: "conversation-one", model: "model-one", maxMode: false, state: "awaiting-results", openedAt: 100, resumptions: 2, feedback: { rounds: 3, action: "continue" } })
  expect(JSON.stringify(data)).not.toContain("SECRET")
  expect(JSON.stringify(data)).not.toContain("PRIVATE")
  expect(snapshot(Array.from({ length: 40 }, run)).runs).toHaveLength(32)
})
test("dashboard publishes a page-readable script and a failed continuation without inventing a new Run", () => {
  const home = mkdtempSync(join(tmpdir(), "cursor-dashboard-"))
  const file = join(home, "live.js")
  const dashboard = createDashboard({}, { file, fetchModels: () => { throw new Error("unexpected request") } })
  try {
    dashboard.track(run()); dashboard.blocked("owner unavailable")
    const script = readFileSync(file, "utf8")
    const data = JSON.parse(script.slice("window.cursorFeedbackState = ".length, -2))
    expect(data.runs).toHaveLength(1)
    expect(data.runs[0].resumptions).toBe(2)
    expect(data.blocked.reason).toBe("owner unavailable")
  } finally { dashboard.close(); rmSync(home, { recursive: true }) }
})
test("feedback status starts at zero and cannot expose review text", () => {
  const feedback = createFeedback({}, { messages: [] })
  expect(feedback.status()).toEqual({ rounds: 0, action: null })
})
