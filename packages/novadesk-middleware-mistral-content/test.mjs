import assert from "node:assert/strict"
import { onProvider } from "./mistral-content.middleware.js"

const mistral = { id: "mistral", name: "Mistral" }
const other = { id: "deepseek", name: "DeepSeek" }

// The incident: thinking stays, the text part gets its type, annotations go.
{
  const body = {
    messages: [
      { role: "user", content: "你好" },
      {
        role: "assistant",
        content: [
          { type: "thinking", thinking: [{ type: "text", text: "keep me" }] },
          { annotations: [], text: "你好，协助者马" },
        ],
      },
    ],
  }
  assert.equal(onProvider(body, { provider: mistral }), body)
  assert.deepEqual(body.messages[1].content, [
    { type: "thinking", thinking: [{ type: "text", text: "keep me" }] },
    { type: "text", text: "你好，协助者马" },
  ])
}

// An all-text list stays a list: Mistral takes typed text parts.
{
  const body = {
    messages: [
      { role: "assistant", content: [{ annotations: [], text: "a" }, { text: "b" }] },
      { role: "tool", tool_call_id: "c1", content: [{ type: "output_text", text: "ok" }] },
    ],
  }
  assert.equal(onProvider(body, { provider: mistral }), body)
  assert.deepEqual(body.messages[0].content, [
    { type: "text", text: "a" },
    { type: "text", text: "b" },
  ])
  assert.deepEqual(body.messages[1].content, [{ type: "text", text: "ok" }])
}

// Reply-only metadata at the message level goes too.
{
  const body = { messages: [{ role: "assistant", content: "hi", annotations: [{ type: "url_citation" }] }] }
  assert.equal(onProvider(body, { provider: mistral }), body)
  assert.equal("annotations" in body.messages[0], false)
}

// Already valid parts pass without a rewrite.
{
  const body = {
    messages: [{
      role: "assistant",
      content: [
        { type: "thinking", thinking: [{ type: "text", text: "keep me" }] },
        { type: "text", text: "ok" },
      ],
    }],
  }
  assert.equal(onProvider(body, { provider: mistral }), undefined)
}

// Media stays, and so does everything for another provider.
{
  const body = {
    messages: [{
      role: "user",
      content: [
        { type: "text", text: "look" },
        { type: "image_url", image_url: { url: "data:image/png;base64,AA" } },
      ],
    }],
  }
  assert.equal(onProvider(body, { provider: mistral }), undefined)
  assert.equal(onProvider(body, { provider: other }), undefined)
  assert.equal(Array.isArray(body.messages[0].content), true)
}

console.log("mistral-content middleware: all tests passed")
