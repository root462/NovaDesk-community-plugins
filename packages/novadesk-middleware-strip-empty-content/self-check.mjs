// Zero-dep self-check: node self-check.mjs  (no test framework)
import { onRequest } from "./empty-content.middleware.js"

const roles = (b) => (b?.messages ?? b?.input ?? b?.contents ?? []).map((m) => m.role)
let fail = 0
const t = (name, cond) => { if (!cond) { console.log("FAIL:", name); fail++ } else console.log("ok:", name) }

// 1. issue #3: Anthropic tool_result-only user must survive
const a = onRequest({ messages: [
  { role: "user", content: "Run ls" },
  { role: "assistant", content: [{ type: "tool_use", id: "c1", name: "Bash", input: {} }] },
  { role: "user", content: [{ type: "tool_result", tool_use_id: "c1", content: "SECRET" }] },
] }, { protocol: "anthropic" })
t("anthropic tool_result kept", a === undefined || roles(a).length === 3)

// 2. Gemini functionResponse part must survive
const g = onRequest({ contents: [
  { role: "user", parts: [{ functionResponse: { name: "bash", response: {} } }] },
] }, { protocol: "gemini" })
t("gemini functionResponse kept", g === undefined)

// 3. genuinely empty user still dropped
const c = onRequest({ messages: [
  { role: "user", content: "" },
  { role: "user", content: "hi" },
] }, { protocol: "chat" })
t("chat empty user dropped", c && c.messages.length === 1 && c.messages[0].content === "hi")

// 4. empty anthropic text block still dropped
const d = onRequest({ messages: [
  { role: "user", content: [{ type: "text", text: "" }] },
  { role: "assistant", content: "x" },
] }, { protocol: "anthropic" })
t("anthropic empty text block dropped", d && d.messages.length === 1)

// 5. all-empty request untouched (safety valve)
const e = onRequest({ messages: [{ role: "user", content: "" }] }, { protocol: "chat" })
t("all-empty safety valve", e === undefined)

console.log(fail ? `\n${fail} FAILED` : "\nall passed")
process.exit(fail ? 1 : 0)
