// Hindsight's tool turns get the `tools` declaration Hindsight doesn't send, so
// that novadesk makes a tool call the model wrote into its reply's text.
//
//   {"agents": ["hindsight"], "debug": false}
//
// Hindsight's reflect asks for a tool call without offering tools: it describes
// the functions in the system prompt and holds the reply to a JSON schema
// (hindsight-api's tools_via_schema.py), because native tool_choice is the one
// thing not every provider it supports honours. A DeepSeek told to "call" a
// function that way now and then writes the call in its own tool-call markup
// (<｜DSML｜invoke name="recall">…) as plain text, which Hindsight can't read:
// it drops the reply and asks again. novadesk already makes a call written into
// the text a real one (textcalls.go), but only for a request that offered
// tools, and only a function that request offered, so it leaves these replies
// as they came.
//
// This middleware gives such a request that declaration. The functions are
// Hindsight's own, read from the request: how it declared them in the system
// prompt, and which of them the turn allows, from the schema it appends to the
// turn's request. A reply is then read by Hindsight as it reads one that made
// a native call (native_call_reply). No tool_choice is set: a model that keeps
// to the JSON it was asked for is answered as before.

// Options, as the plugin's options in plugins.json (ctx.options). Each falls
// back to its default, so the middleware works before any are saved:
//   agents   the novadesk agent ids it acts on
//   debug    true logs one line per request it changes
//   markers  the phrases of Hindsight's turn requests, for a Hindsight that
//            words them differently: free (a turn that picks a function),
//            closing (the turn that asks for the answer), named (a turn that
//            forces one function; {name} is its name), declarations (the
//            heading of the system prompt's function list)
const DEFAULTS = {
  agents: ["hindsight"],
  debug: false,
  markers: {
    free: "Decide your next step: call exactly ONE of",
    closing: "Stop retrieving. Call the `done` tool",
    named: "Call `{name}` now",
    declarations: "## Functions\n\nYou act by calling these functions:\n\n"
  }
}

// The schema of a free turn, as Hindsight writes it in a prompt or sends it in
// response_format: {"type":"object","properties":{"call":{"anyOf":[… — each
// option one function, named by its enum.
const FREE_SCHEMA = new RegExp(
  '\\{\\s*"type"\\s*:\\s*"object"\\s*,\\s*"properties"\\s*:\\s*\\{\\s*"call"\\s*:\\s*\\{\\s*"anyOf"\\s*:',
  "g"
)

export function onRequest(body, ctx) {
  try {
    return withTools(body, ctx)
  } catch (e) {
    // novadesk sends a request on as it came when a hook throws; say why it did
    console.warn("hindsight-tools: a request went on as it came: " + (e && e.message))
  }
}

function withTools(body, ctx) {
  if (!body || typeof body !== "object" || ctx.protocol !== "chat") return
  const o = optionsOf(ctx)
  if (!o.agents.includes(agentOf(ctx))) return
  // one that declares its tools already is not Hindsight's to begin with
  if (Array.isArray(body.tools) && body.tools.length) return
  const messages = body.messages
  if (!Array.isArray(messages)) return
  const declared = declaredFunctions(messages, o.markers.declarations)
  if (!declared.length) return

  const user = lastUserText(messages)
  if (!user) return
  const held = trailingSchema(user) || trailingSchema(systemText(messages)) || freeSchemaOf(body.response_format)
  const turn = held ? { kind: "free" } : turnOf(user, declared, o.markers)
  if (!turn) return
  const names = turn.kind === "free" ? freeNames(held, declared) : [turn.name]

  const tools = []
  for (const name of names) {
    const fn = declared.find((f) => f.name === name)
    if (fn) tools.push({ type: "function", function: fn })
  }
  if (!tools.length) return
  if (o.debug) console.log("hindsight-tools: " + turn.kind + " turn, offering " + namesOf(tools))
  return { ...body, tools: tools }
}

// freeNames: the functions a free turn allows, as its schema names them. With
// no schema to read, every declared function but done: a free turn offers done
// only where the closing step doesn't write the answer.
function freeNames(held, declared) {
  const allowed = allowedBySchema(held)
  if (allowed) return allowed
  return declared.filter((f) => f.name !== "done").map((f) => f.name)
}

// turnOf: the turn the last user message asks for, as the latest of Hindsight's
// turn requests it holds. The last one is the turn's own; an earlier one is a
// tool result quoting it.
function turnOf(text, declared, markers) {
  let best = null
  const take = (at, turn) => {
    if (at >= 0 && (!best || at > best.at)) best = { at: at, turn: turn }
  }
  take(text.lastIndexOf(markers.free), { kind: "free" })
  take(text.lastIndexOf(markers.closing), { kind: "named", name: "done" })
  for (const f of declared) {
    take(text.lastIndexOf(markers.named.split("{name}").join(f.name)), { kind: "named", name: f.name })
  }
  return best ? best.turn : null
}

// declaredFunctions: the system prompt's function list, each with the name,
// description and parameters Hindsight declared; [] when it declares none.
function declaredFunctions(messages, marker) {
  const text = systemText(messages)
  if (!text) return []
  const at = text.lastIndexOf(marker)
  if (at < 0) return []
  const raw = jsonValueAfter(text, at + marker.length)
  if (raw === null) return []
  let list
  try {
    list = JSON.parse(raw)
  } catch (e) {
    return []
  }
  if (!Array.isArray(list)) return []
  const out = []
  for (const item of list) {
    if (!item || typeof item !== "object" || typeof item.name !== "string" || !item.name) continue
    out.push({
      name: item.name,
      description: typeof item.description === "string" ? item.description : "",
      parameters:
        item.parameters && typeof item.parameters === "object"
          ? item.parameters
          : { type: "object", properties: {} }
    })
  }
  return out
}

// freeSchemaOf: response_format read as a free turn's schema, null when it
// isn't one.
function freeSchemaOf(responseFormat) {
  const held = allowedBySchema(responseFormat)
  return held ? responseFormat : null
}

// allowedBySchema: the functions a free turn's schema names, null when it names
// none. Takes response_format, or what trailingSchema read.
function allowedBySchema(held) {
  const js = held && held.json_schema
  const call = js && js.schema && js.schema.properties && js.schema.properties.call
  const options = call && call.anyOf
  if (!Array.isArray(options)) return null
  const names = []
  for (const option of options) {
    const anEnum = option && option.properties && option.properties.name && option.properties.name.enum
    if (!Array.isArray(anEnum)) continue
    for (const name of anEnum) if (typeof name === "string" && names.indexOf(name) < 0) names.push(name)
  }
  return names.length ? names : null
}

// trailingSchema: the schema Hindsight appended to the end of a text, as
// response_format would carry it; null when the text doesn't end in a free
// turn's schema (one quoted in a tool result, with a request after it, isn't).
function trailingSchema(text) {
  if (typeof text !== "string") return null
  FREE_SCHEMA.lastIndex = 0
  let at = -1
  let m
  while ((m = FREE_SCHEMA.exec(text)) !== null) at = m.index
  if (at < 0) return null
  const raw = jsonValueAfter(text, at)
  if (raw === null || text.slice(at + raw.length).trim() !== "") return null
  try {
    return { json_schema: { schema: JSON.parse(raw) } }
  } catch (e) {
    return null
  }
}

// jsonValueAfter: the JSON array or object that starts at text[start], to its
// matching bracket; null when it doesn't close. A bracket inside a string is
// text.
function jsonValueAfter(text, start) {
  const open = text.charAt(start)
  const close = open === "[" ? "]" : open === "{" ? "}" : ""
  if (!close) return null
  let depth = 0
  let inString = false
  let escaped = false
  for (let i = start; i < text.length; i++) {
    const c = text.charAt(i)
    if (inString) {
      if (escaped) escaped = false
      else if (c === "\\") escaped = true
      else if (c === '"') inString = false
      continue
    }
    if (c === '"') inString = true
    else if (c === "[" || c === "{") depth++
    else if (c === "]" || c === "}") {
      depth--
      if (depth === 0) return text.slice(start, i + 1)
    }
  }
  return null
}

function systemText(messages) {
  for (const message of messages) {
    if (message && (message.role === "system" || message.role === "developer")) return textOf(message.content)
  }
  return ""
}

// lastUserText: the text of a request's last message, when it is the user's.
// Hindsight ends every tool turn with the turn's request.
function lastUserText(messages) {
  const last = messages[messages.length - 1]
  return last && last.role === "user" ? textOf(last.content) : ""
}

// textOf: a message's content as text, from a string or from its text parts.
function textOf(content) {
  if (typeof content === "string") return content
  if (!Array.isArray(content)) return ""
  let out = ""
  for (const part of content) {
    if (part && typeof part.text === "string") out += part.text
  }
  return out
}

function agentOf(ctx) {
  const caller = ctx.caller
  if (caller && typeof caller.agent === "string") return caller.agent
  return typeof ctx.agent === "string" ? ctx.agent : ""
}

function namesOf(tools) {
  return tools.map((t) => t.function.name).join(", ")
}

// optionsOf: the saved options over the defaults; one of the wrong shape is
// the default, so a typo costs a setting and not the requests.
function optionsOf(ctx) {
  const raw = ctx.options
  const o = { agents: DEFAULTS.agents, debug: false, markers: DEFAULTS.markers }
  if (!raw || typeof raw !== "object") return o
  if (Array.isArray(raw.agents)) {
    const agents = raw.agents.filter((a) => typeof a === "string" && a)
    if (agents.length) o.agents = agents
  }
  if (raw.debug === true) o.debug = true
  if (raw.markers && typeof raw.markers === "object") {
    const markers = { ...DEFAULTS.markers }
    for (const key of Object.keys(markers)) {
      if (typeof raw.markers[key] === "string" && raw.markers[key]) markers[key] = raw.markers[key]
    }
    o.markers = markers
  }
  return o
}
