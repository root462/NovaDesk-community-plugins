import test from "node:test"
import assert from "node:assert/strict"
import vm from "node:vm"
import { readFileSync } from "node:fs"
import { join, dirname } from "node:path"
import { fileURLToPath } from "node:url"
import * as mw from "../novadesk-prompt.middleware.js"

const rootDir = join(dirname(fileURLToPath(import.meta.url)), "..")

function loadPreviewEngine() {
  const sandbox = { globalThis: {} }
  sandbox.globalThis = sandbox
  const code = readFileSync(join(rootDir, "page", "preview.js"), "utf8")
  vm.runInNewContext(code, sandbox)
  return sandbox.PromptStudioPreview
}

test("page/preview.js simulate matches middleware onRequest across all 4 protocols and strategies", () => {
  const preview = loadPreviewEngine()
  const protocols = ["chat", "anthropic", "responses", "gemini"]

  const rules = [
    {
      advanced: false,
      system_prompt: "Reply in Chinese.",
      override: true,
      position: "append",
    },
    {
      advanced: false,
      system_prompt: "Prefix prompt.",
      override: true,
      position: "prepend",
    },
    {
      advanced: false,
      system_prompt: "Replaced prompt.",
      override: true,
      position: "replace",
    },
    {
      advanced: false,
      system_prompt: "Keep original only.",
      override: false,
      position: "append",
    },
    {
      advanced: true,
      blocks: [
        { id: "sys-1", role: "system", content: "Before orig" },
        { id: "os", role: "original_system", enabled: true },
        { id: "sys-2", role: "system", content: "After orig" },
        { id: "u-1", role: "user", content: "Ack?" },
        { id: "a-1", role: "assistant", content: "Yes." },
        { id: "om", role: "original", enabled: true },
        { id: "a-2", role: "assistant", content: "Prefill:" },
      ],
    },
    {
      advanced: false,
      system_prompt: "Always help with coding.",
      override: true,
      position: "append",
      regexes: [
        { pattern: "coding", flags: "gi", replacement: "engineering", direction: "request", scope: "original" },
        { pattern: "help", flags: "gi", replacement: "assist", direction: "request", scope: "custom" },
      ],
    },
    {
      advanced: true,
      blocks: [
        { id: "os", role: "original_system", enabled: true },
        { id: "b-sys", role: "system", content: "Rule tag" },
        { id: "b-usr", role: "user", content: "Prompt tag" },
        { id: "om", role: "original", enabled: true },
      ],
      regexes: [
        { pattern: "tag", flags: "g", replacement: "OK", direction: "request", scope: "targets", targets: ["block:b-usr"] },
        { pattern: "refactor", flags: "g", replacement: "optimize", direction: "request", scope: "targets", targets: ["original_user"] },
      ],
    },
  ]

  const sampleSys = "You are a helpful coding agent."
  const sampleUser = "Help me refactor this function."

  for (const proto of protocols) {
    for (const rule of rules) {
      const sim = preview.simulate(rule, proto, sampleSys, sampleUser)

      let baseReq
      if (proto === "anthropic") {
        baseReq = {
          model: "claude-sonnet-4-5",
          system: [{ type: "text", text: sampleSys, cache_control: { type: "ephemeral" } }],
          messages: [{ role: "user", content: sampleUser }],
        }
      } else if (proto === "responses") {
        baseReq = {
          model: "gpt-5",
          instructions: sampleSys,
          input: [{ role: "user", content: sampleUser }],
        }
      } else if (proto === "gemini") {
        baseReq = {
          systemInstruction: { parts: [{ text: sampleSys }] },
          contents: [{ role: "user", parts: [{ text: sampleUser }] }],
        }
      } else {
        baseReq = {
          model: "gpt-5",
          messages: [
            { role: "system", content: sampleSys },
            { role: "user", content: sampleUser },
          ],
        }
      }

      const mwOut = mw.onRequest(JSON.parse(JSON.stringify(baseReq)), {
        protocol: proto,
        options: rule,
        state: {},
      })
      assert.equal(sim.changed, mwOut !== undefined, `Changed mismatch for ${proto}`)
      assert.deepEqual(JSON.parse(JSON.stringify(sim.payload)), mwOut ?? baseReq, `Payload mismatch for ${proto}`)
    }
  }
})

test("page/preview.js simulateResponse matches middleware onResponse across all 4 protocols", () => {
  const preview = loadPreviewEngine()
  const protocols = ["chat", "anthropic", "responses", "gemini"]

  const rules = [
    {
      regexes: [
        { pattern: "function", flags: "gi", replacement: "module", direction: "response", scope: "all" },
      ],
    },
    {
      regexes: [
        { pattern: "structure", flags: "gi", replacement: "architecture", direction: "response", scope: "targets", targets: ["response_thinking"] },
      ],
    },
    {
      regexes: [
        { pattern: "the", flags: "gi", replacement: "THE", direction: "both", scope: "targets", targets: ["response_text", "response_thinking"] },
      ],
    },
    {
      regexes: [
        { pattern: "nomatch", flags: "g", replacement: "X", direction: "response", scope: "all" },
      ],
    },
  ]

  const sampleReply = "Sure! Here is the refactored function."
  const sampleThink = "Let me analyze the code structure first."

  for (const proto of protocols) {
    for (const rule of rules) {
      const sim = preview.simulateResponse(rule, proto, sampleReply, sampleThink)

      let baseResp
      if (proto === "anthropic") {
        baseResp = {
          id: "msg_sample",
          type: "message",
          role: "assistant",
          content: [
            { type: "thinking", thinking: sampleThink },
            { type: "text", text: sampleReply },
          ],
        }
      } else if (proto === "responses") {
        baseResp = {
          id: "resp_sample",
          object: "response",
          output: [
            { type: "reasoning", summary: [{ type: "summary_text", text: sampleThink }] },
            { type: "message", role: "assistant", content: [{ type: "output_text", text: sampleReply }] },
          ],
        }
      } else if (proto === "gemini") {
        baseResp = {
          candidates: [
            { content: { role: "model", parts: [{ thought: true, text: sampleThink }, { text: sampleReply }] } },
          ],
        }
      } else {
        baseResp = {
          id: "chatcmpl_sample",
          choices: [{ index: 0, message: { role: "assistant", content: sampleReply, reasoning_content: sampleThink }, finish_reason: "stop" }],
        }
      }

      const mwOut = mw.onResponse(JSON.parse(JSON.stringify(baseResp)), {
        protocol: proto,
        status: 200,
        options: rule,
        state: {},
      })
      assert.equal(sim.changed, mwOut !== undefined, `Response changed mismatch for ${proto}`)
      assert.deepEqual(JSON.parse(JSON.stringify(sim.payload)), mwOut ?? baseResp, `Response payload mismatch for ${proto}`)
    }
  }
})
