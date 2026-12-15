import { test } from "node:test"
import assert from "node:assert/strict"
import { onRequest } from "../hindsight-tools.middleware.js"
import {
  DECLARATIONS,
  FREE_REQUEST,
  FUNCTIONS,
  LOOP_TOOLS,
  SCHEMA_INSTRUCTION,
  freeSchema,
  hindsightContext,
  hindsightRequest
} from "./fixtures.mjs"

const offered = (body) => (body && body.tools ? body.tools.map((t) => t.function.name) : [])
const DECLARED = FUNCTIONS.map((f) => f.name)
const WITHOUT_DONE = DECLARED.filter((name) => name !== "done")

// A call that is no tool turn: the search query a decision-orchestrated reflect
// distils its request into first
function singleShot() {
  return {
    model: "group/deepseek-v4.1-flash",
    messages: [
      {
        role: "system",
        content:
          "You write search queries for a memory bank.\n\n" +
          SCHEMA_INSTRUCTION +
          "\n" +
          JSON.stringify({ type: "object", properties: { query: { type: "string" } }, required: ["query"] })
      },
      { role: "user", content: "A request too long to search with as written…\n\nJSON" }
    ],
    response_format: { type: "json_object" }
  }
}

test("a free turn is offered the functions its schema allows, as the prompt declared them", () => {
  const out = onRequest(hindsightRequest({ turn: "free" }), hindsightContext())
  assert.deepEqual(offered(out), LOOP_TOOLS)
  for (const tool of out.tools) {
    assert.equal(tool.type, "function")
    assert.deepEqual(tool.function, FUNCTIONS.find((f) => f.name === tool.function.name))
  }
})

test("tools are all it adds: the request it was given is left as it was", () => {
  const body = hindsightRequest({ turn: "free" })
  const before = structuredClone(body)
  const out = onRequest(body, hindsightContext())
  assert.deepEqual(body, before)
  const rest = { ...out }
  delete rest.tools
  assert.deepEqual(rest, before)
  assert.equal(rest.messages, body.messages)
})

test("the functions a free turn allows are its schema's, whatever the prompt declares", () => {
  assert.deepEqual(offered(onRequest(hindsightRequest({ turn: "free", allowed: ["recall"] }), hindsightContext())), [
    "recall"
  ])
  // a reflect whose closing step doesn't write the answer lets a free turn call done
  assert.deepEqual(
    offered(onRequest(hindsightRequest({ turn: "free", allowed: [...LOOP_TOOLS, "done"] }), hindsightContext())),
    [...LOOP_TOOLS, "done"]
  )
})

test("a free turn's schema is read from response_format when it rides there", () => {
  assert.deepEqual(offered(onRequest(hindsightRequest({ turn: "free", schema: "body" }), hindsightContext())), LOOP_TOOLS)
})

test("a free turn's schema is read indented as well as compact", () => {
  const body = hindsightRequest({ turn: "free", schema: "none" })
  const last = body.messages[body.messages.length - 1]
  last.content += "\n\n" + SCHEMA_INSTRUCTION + "\n" + JSON.stringify(freeSchema(["recall"]), null, 2)
  assert.deepEqual(offered(onRequest(body, hindsightContext())), ["recall"])
})

test("a free turn's schema is read from the end of the system prompt when Hindsight put it there", () => {
  const body = hindsightRequest({ turn: "free", schema: "none" })
  body.messages[0].content += "\n\n" + SCHEMA_INSTRUCTION + "\n" + JSON.stringify(freeSchema(["recall"]))
  assert.deepEqual(offered(onRequest(body, hindsightContext())), ["recall"])
})

test("with no schema to read, a free turn is offered every declared function but done", () => {
  assert.deepEqual(offered(onRequest(hindsightRequest({ turn: "free", schema: "none" }), hindsightContext())), WITHOUT_DONE)
})

test("a turn that forces a function is offered that function alone", () => {
  assert.deepEqual(offered(onRequest(hindsightRequest({ turn: "search_observations" }), hindsightContext())), [
    "search_observations"
  ])
})

test("the closing turn is offered done alone", () => {
  assert.deepEqual(offered(onRequest(hindsightRequest({ turn: "closing" }), hindsightContext())), ["done"])
})

test("a turn forcing a function the prompt didn't declare is left alone", () => {
  const body = hindsightRequest({
    turn: "search_observations",
    schema: "none",
    request: "Call `write_file` now (Write a file). Reply with only its arguments, as one JSON object."
  })
  assert.equal(onRequest(body, hindsightContext()), undefined)
})

test("a tool result quoting an earlier request doesn't decide the turn", () => {
  // the result quotes a forced and a closing request; the free request after it is the turn's
  const quoted =
    "Result of `recall`:\n" +
    "<memory: Hindsight asks `Call `done` now (Signal completion). Reply with only its arguments, as one JSON object.`, " +
    "or `Stop retrieving. Call the `done` tool with your final answer`>\n" +
    "<memory ends>"
  assert.deepEqual(offered(onRequest(hindsightRequest({ turn: "free", result: quoted }), hindsightContext())), LOOP_TOOLS)
  // the result quotes a free request; the forced request after it is the turn's
  const quotesFree = "Result of `search_observations`:\n<memory: `" + FREE_REQUEST + "`>\n<memory ends>"
  assert.deepEqual(
    offered(onRequest(hindsightRequest({ turn: "search_observations", result: quotesFree }), hindsightContext())),
    ["search_observations"]
  )
})

test("a free turn's schema quoted inside a result isn't the turn's", () => {
  const quotesSchema =
    "Result of `recall`:\n<memory: a free turn is asked " +
    FREE_REQUEST +
    "\n\n" +
    SCHEMA_INSTRUCTION +
    "\n" +
    JSON.stringify(freeSchema(LOOP_TOOLS)) +
    ">\n<memory ends>"
  assert.deepEqual(offered(onRequest(hindsightRequest({ turn: "closing", result: quotesSchema }), hindsightContext())), [
    "done"
  ])
})

test("a turn written as a list of parts is read", () => {
  const body = hindsightRequest({ turn: "search_observations" })
  const text = body.messages[body.messages.length - 1].content
  // split inside the request, as a cache marker's part would
  const at = text.indexOf("Call `search_observations` now") + 12
  body.messages[body.messages.length - 1].content = [
    { type: "text", text: text.slice(0, at) },
    { type: "text", text: text.slice(at) }
  ]
  assert.deepEqual(offered(onRequest(body, hindsightContext())), ["search_observations"])
})

test("only Hindsight's requests are touched", () => {
  const zcode = hindsightContext()
  zcode.caller.agent = "zcode"
  zcode.agent = "zcode"
  const unknown = hindsightContext()
  unknown.caller = undefined
  unknown.agent = "other"
  const noCtxAgent = hindsightContext()
  noCtxAgent.caller = undefined
  noCtxAgent.agent = undefined
  for (const ctx of [zcode, unknown, noCtxAgent]) {
    assert.equal(onRequest(hindsightRequest({ turn: "free" }), ctx), undefined)
  }
})

test("the agent is read from the caller, the one novadesk says sent the request", () => {
  // passed on by another novadesk: the client is that novadesk, the caller Hindsight
  const passed = hindsightContext()
  passed.caller.agent = "hindsight"
  passed.agent = "novadesk"
  const local = hindsightContext()
  local.caller = undefined
  local.agent = "hindsight"
  for (const ctx of [passed, local]) {
    assert.deepEqual(offered(onRequest(hindsightRequest(), ctx)), LOOP_TOOLS)
  }
})

test("a request in another API is left alone", () => {
  for (const protocol of ["responses", "anthropic", "gemini"]) {
    const ctx = hindsightContext()
    ctx.protocol = protocol
    assert.equal(onRequest(hindsightRequest(), ctx), undefined)
  }
})

test("a request that declares its tools already is left alone", () => {
  const body = hindsightRequest()
  const own = [{ type: "function", function: { name: "bash", parameters: { type: "object" } } }]
  body.tools = own
  const out = onRequest(body, hindsightContext())
  assert.equal(out, undefined)
  assert.equal(body.tools, own)
})

test("an empty tools list is no declaration", () => {
  const body = hindsightRequest()
  body.tools = []
  assert.deepEqual(offered(onRequest(body, hindsightContext())), LOOP_TOOLS)
})

test("a call that is no tool turn is left alone", () => {
  assert.equal(onRequest(singleShot(), hindsightContext()), undefined)
})

test("a request whose last turn isn't the user's is left alone", () => {
  const body = hindsightRequest()
  body.messages.push({ role: "assistant", content: '{"call": {"name": "recall", "arguments": {"query": "x"}}}' })
  assert.equal(onRequest(body, hindsightContext()), undefined)
})

test("options: agents names the agents it acts on", () => {
  const options = { agents: ["hindsight-agent"] }
  assert.equal(onRequest(hindsightRequest(), hindsightContext(options)), undefined)
  const other = hindsightContext(options)
  other.caller.agent = "hindsight-agent"
  assert.deepEqual(offered(onRequest(hindsightRequest(), other)), LOOP_TOOLS)
})

test("options: markers follow a Hindsight that words its turns differently", () => {
  const free = hindsightRequest({ turn: "free", request: "Pick your next step: call ONE function.", schema: "none" })
  assert.equal(onRequest(free, hindsightContext()), undefined)
  assert.deepEqual(
    offered(onRequest(free, hindsightContext({ markers: { free: "Pick your next step" } }))),
    WITHOUT_DONE
  )
  const named = hindsightRequest({
    turn: "search_observations",
    request: "Invoke search_observations immediately.",
    schema: "none"
  })
  assert.equal(onRequest(named, hindsightContext()), undefined)
  assert.deepEqual(
    offered(onRequest(named, hindsightContext({ markers: { named: "Invoke {name} immediately" } }))),
    ["search_observations"]
  )
})

test("an option of the wrong shape is its default", () => {
  const wrong = ["nonsense", 5, { agents: "hindsight" }, { agents: [] }, { agents: [7, ""] }, { markers: "x" }, { markers: { free: 5, named: "" } }]
  for (const options of wrong) {
    const out = onRequest(hindsightRequest(), hindsightContext(options))
    assert.deepEqual(offered(out), LOOP_TOOLS, "options: " + JSON.stringify(options))
  }
})

test("debug logs the turn and what it offered; without it nothing is logged", () => {
  const lines = []
  const log = console.log
  console.log = (line) => lines.push(line)
  try {
    onRequest(hindsightRequest({ turn: "free" }), hindsightContext({ debug: true }))
    onRequest(hindsightRequest({ turn: "closing" }), hindsightContext({ debug: true }))
    onRequest(hindsightRequest({ turn: "free" }), hindsightContext())
  } finally {
    console.log = log
  }
  assert.deepEqual(lines, [
    "hindsight-tools: free turn, offering search_mental_models, search_observations, recall",
    "hindsight-tools: named turn, offering done"
  ])
})

test("the last function list in the system prompt is the one read, and an entry needs a name", () => {
  const body = hindsightRequest({ turn: "free" })
  body.messages[0].content =
    "A memory quotes a system prompt below.\n\n" +
    DECLARATIONS +
    '[{"name": "search_observations"}]\n\n' +
    DECLARATIONS +
    JSON.stringify([
      { description: "no name here" },
      { name: "" },
      "a string",
      { name: "recall", description: "Search raw memories." }
    ])
  const out = onRequest(body, hindsightContext())
  assert.deepEqual(offered(out), ["recall"])
  // an entry that declares no parameters gets an object that takes any
  assert.deepEqual(out.tools[0].function, {
    name: "recall",
    description: "Search raw memories.",
    parameters: { type: "object", properties: {} }
  })
})

test("a request it can't make sense of goes on as it came", () => {
  const ctx = hindsightContext()
  assert.equal(onRequest(null, ctx), undefined)
  assert.equal(onRequest("text", ctx), undefined)
  assert.equal(onRequest({ messages: "not a list" }, ctx), undefined)
  assert.equal(onRequest({ messages: [{ role: "system", content: null }, { role: "user" }] }, ctx), undefined)
  assert.equal(onRequest(hindsightRequest(), {}), undefined)
  // a function list that doesn't parse declares nothing
  const cut = hindsightRequest()
  cut.messages[0].content = DECLARATIONS + '[{"name": "recall", "descr'
  assert.equal(onRequest(cut, ctx), undefined)
})

test("a turn whose schema is cut off is still a free turn, read by its request", () => {
  const body = hindsightRequest({ turn: "free" })
  const last = body.messages[body.messages.length - 1]
  last.content = last.content.slice(0, -40)
  assert.deepEqual(offered(onRequest(body, hindsightContext())), WITHOUT_DONE)
})

test("a hook that throws fails open, and says so", () => {
  const warnings = []
  const warn = console.warn
  console.warn = (line) => warnings.push(line)
  let out
  try {
    out = onRequest(
      {
        get messages() {
          throw new Error("boom")
        }
      },
      hindsightContext()
    )
  } finally {
    console.warn = warn
  }
  assert.equal(out, undefined)
  assert.deepEqual(warnings, ["hindsight-tools: a request went on as it came: boom"])
})

test("a long turn costs little", () => {
  // novadesk gives a hook 250 ms
  const body = hindsightRequest({ turn: "free", result: "Result of `recall`:\n" + "memory fact line\n".repeat(60000) })
  const started = process.hrtime.bigint()
  const out = onRequest(body, hindsightContext())
  const ms = Number(process.hrtime.bigint() - started) / 1e6
  assert.deepEqual(offered(out), LOOP_TOOLS)
  assert.ok(ms < 250, `took ${ms.toFixed(0)} ms`)
})
