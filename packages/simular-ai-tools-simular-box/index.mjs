// box (box.simular.ai) as tools for every agent novadesk connects: novadesk
// serves them on its MCP server, /mcp/novadesk/tools, and each call is passed
// on to box's own remote MCP server, signed in once in novadesk.
//
// The named tools come from what is kept, so loading never waits on the
// network (novadesk loads plugins one after another): the last live
// tools/list on disk, else the bundled box-tools.json. A live read runs in
// the background when a sign-in is already there and is kept for the next
// load. list_tools and call_tool always read the live list, so a tool box
// adds works before novadesk restarts.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { randomUUID } from "node:crypto"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Credentials } from "./src/auth.mjs"
import { BoxMcp } from "./src/mcp.mjs"
import { SCOPE_BOXES, SCOPE_WITH_CONNECTED, startOAuth } from "./src/oauth.mjs"
import { MCP_BASE, MCP_PATH, PROVIDER, serviceURL } from "./src/types.mjs"

const CACHE_FILE = "simular-box-tools.json"
const OWN = new Set(["list_tools", "call_tool"])
const NAME = /^[A-Za-z0-9_-]{1,64}$/
const CALL_MS = 10 * 60_000 // ctx.abort still cuts a call the agent gives up on
const LIST_MS = 20_000

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v)

function bundled() {
  try {
    return JSON.parse(readFileSync(new URL("./box-tools.json", import.meta.url), "utf8")).tools ?? []
  } catch {
    return []
  }
}

function usable(list) {
  return (Array.isArray(list) ? list : []).filter(
    (t) => isObject(t) && typeof t.name === "string" && NAME.test(t.name) && isObject(t.inputSchema),
  )
}

// novadesk puts the plugin's short name, box, before each tool's name, so
// box's own box_ prefix is dropped: box_status is shown as box_status, not
// box_box_status.
function localName(remote) {
  const short = remote.startsWith("box_") ? remote.slice(4) : remote
  return short && !OWN.has(short) ? short : remote
}

function readCache(file) {
  try {
    const kept = JSON.parse(readFileSync(file, "utf8"))
    return usable(kept.tools)
  } catch {
    return []
  }
}

function writeCache(file, tools) {
  try {
    mkdirSync(join(file, ".."), { recursive: true })
    const tmp = file + "." + process.pid + ".tmp"
    writeFileSync(tmp, JSON.stringify({ savedAt: new Date().toISOString(), tools }), { mode: 0o600 })
    renameSync(tmp, file)
  } catch {}
}

function failure(result) {
  const said = (Array.isArray(result?.content) ? result.content : [])
    .filter((c) => c?.type === "text" && typeof c.text === "string")
    .map((c) => c.text)
    .join("\n")
    .trim()
  return new Error("box tool failed" + (said ? ": " + said.slice(0, 1000) : ""))
}

const IMAGE_EXT = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" }

// box's MCP result as a novadesk tool answer: {output, content}.
// - content: box's own parts, which novadesk 0.1.6446 and later hands the
//   agent as they are, images included. Parts novadesk takes are text and
//   image; links and embedded resources are given as their text.
// - output: the same as text alone, for novadesk before 0.1.6446, which reads
//   only output. Each image there is saved to a file and named by its path.
function answer(result, imageDir) {
  const content = []
  const text = []
  for (const c of Array.isArray(result?.content) ? result.content : []) {
    if (c?.type === "text" && typeof c.text === "string") {
      content.push({ type: "text", text: c.text })
      text.push(c.text)
    } else if (c?.type === "image" && typeof c.data === "string") {
      const mimeType = typeof c.mimeType === "string" ? c.mimeType : "image/png"
      content.push({ type: "image", data: c.data, mimeType })
      text.push(saveImage(c.data, mimeType, imageDir))
    } else if (c?.type === "resource_link" && typeof c.uri === "string") {
      content.push({ type: "text", text: c.uri })
      text.push(c.uri)
    } else if (c?.type === "resource" && typeof c.resource?.text === "string") {
      content.push({ type: "text", text: c.resource.text })
      text.push(c.resource.text)
    }
  }
  if (!text.length && result?.structuredContent !== undefined) {
    const json = JSON.stringify(result.structuredContent)
    content.push({ type: "text", text: json })
    text.push(json)
  }
  const output = text.join("\n")
  return content.length ? { output, content } : { output }
}

function saveImage(data, mimeType, imageDir) {
  const ext = IMAGE_EXT[mimeType] ?? "png"
  try {
    mkdirSync(imageDir, { recursive: true, mode: 0o700 })
    const file = join(imageDir, `box-${Date.now()}-${randomUUID().slice(0, 8)}.${ext}`)
    writeFileSync(file, Buffer.from(data, "base64"), { mode: 0o600 })
    return `[image ${mimeType} saved to ${file}]`
  } catch {
    return "[image could not be saved]"
  }
}

export async function BoxTools(input, options = {}) {
  const base = serviceURL(options.mcpBaseUrl ?? MCP_BASE).href.replace(/\/$/, "")
  const mcp = new BoxMcp(base + MCP_PATH)
  const credentials = new Credentials(input, options)
  const cacheFile = input?.directory ? join(input.directory, CACHE_FILE) : undefined

  async function withToken(ctx, run) {
    const auth = await credentials.token(ctx)
    try {
      return await run(auth.token)
    } catch (error) {
      if (error.status !== 401) throw error
      mcp.forget(auth.token)
      if (!auth.oauth) throw Object.assign(new Error("box rejected the key. Check BOX_API_KEY or sign in again in NovaDesk."), { signIn: "expired" })
      const renewed = await credentials.renew(auth.oauth, ctx?.abort)
      return run(renewed.access)
    }
  }

  async function liveTools(ctx) {
    const signal = AbortSignal.any([ctx?.abort ?? new AbortController().signal, AbortSignal.timeout(LIST_MS)])
    const tools = []
    let cursor
    do {
      const page = await withToken({ ...ctx, abort: signal }, (token) => mcp.request(token, "tools/list", cursor ? { cursor } : {}, signal))
      tools.push(...usable(page?.tools))
      cursor = typeof page?.nextCursor === "string" && page.nextCursor ? page.nextCursor : undefined
    } while (cursor && tools.length < 500)
    if (cacheFile && tools.length) writeCache(cacheFile, tools)
    return tools
  }

  async function call(remote, args, ctx) {
    const signal = AbortSignal.any([ctx?.abort ?? new AbortController().signal, AbortSignal.timeout(options.callTimeoutMs ?? CALL_MS)])
    let result
    try {
      result = await withToken({ ...ctx, abort: signal }, (token) =>
        mcp.request(token, "tools/call", { name: remote, arguments: isObject(args) ? args : {} }, signal),
      )
    } catch (error) {
      // box lists only what the sign-in allows: connector tools need the
      // "with connected accounts" sign-in.
      if (/unknown tool/i.test(error.message))
        throw new Error(
          `box has no tool ${remote} for this sign-in. Run list_tools for the current ones. Connector tools (Gmail, GitHub, Google Drive, ...) need "Sign in to box (with connected accounts)"; a personal key never has them.`,
        )
      throw error
    }
    if (result?.isError === true) throw failure(result)
    return answer(result, options.imageDir ?? join(tmpdir(), "novadesk-box"))
  }

  const kept = cacheFile ? readCache(cacheFile) : []
  const definitions = kept.length ? kept : usable(bundled())
  // Refresh the kept list in the background when a sign-in is already there.
  credentials
    .token()
    .then(() => liveTools())
    .catch(() => {})

  const tool = {}
  for (const def of definitions) {
    const name = localName(def.name)
    if (tool[name]) continue
    tool[name] = {
      description: def.description ?? def.name,
      args: def.inputSchema,
      async execute(args, ctx) {
        return call(def.name, args, ctx)
      },
    }
  }

  tool.list_tools = {
    description:
      "List box's current tools with their descriptions and argument schemas, read live from box. Use it to find a tool added since NovaDesk last started, then run it with call_tool. Pass keyword to filter.",
    args: {
      type: "object",
      properties: { keyword: { type: "string", description: "optional filter on tool names and descriptions" } },
      additionalProperties: false,
    },
    async execute(args, ctx) {
      const keyword = typeof args?.keyword === "string" ? args.keyword.trim().toLowerCase() : ""
      const tools = await liveTools(ctx)
      return tools
        .filter((t) => !keyword || (t.name + " " + (t.description ?? "")).toLowerCase().includes(keyword))
        .map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema }))
    },
  }
  tool.call_tool = {
    description: "Run any current box tool by the name list_tools gives, with arguments that match its inputSchema.",
    args: {
      type: "object",
      properties: {
        name: { type: "string", description: "the tool's name from list_tools, e.g. box_status" },
        arguments: { type: "object", description: "arguments matching that tool's inputSchema" },
      },
      required: ["name"],
      additionalProperties: false,
    },
    async execute(args, ctx) {
      if (!isObject(args) || typeof args.name !== "string" || !NAME.test(args.name)) throw new Error("Give the tool's name from list_tools.")
      return call(args.name, args.arguments, ctx)
    },
  }

  return {
    config: async (config) => {
      config.provider ??= {}
      // This entry carries the box sign-in, not chat models.
      config.provider[PROVIDER] ??= { name: "box", models: {} }
    },
    auth: {
      provider: PROVIDER,
      single: true,
      methods: [
        // Your boxes only: the default.
        {
          type: "oauth",
          label: "Sign in to box",
          authorize: () => startOAuth(base, { mcpPath: MCP_PATH, scope: SCOPE_BOXES }),
        },
        // Adds the accounts you connected to box (Gmail, GitHub, ...), for
        // box's connector tools. Only when the user picks it.
        {
          type: "oauth",
          label: "Sign in to box (with connected accounts)",
          authorize: () => startOAuth(base, { mcpPath: MCP_PATH, scope: SCOPE_WITH_CONNECTED }),
        },
        { type: "api", label: "box personal key (cb_...)", placeholder: "cb_..." },
      ],
      refreshLead: 60_000,
      refresh: (auth) => credentials.renew(auth),
    },
    tool,
  }
}

// Not a plugin: novadesk calls every exported function, so helpers for the
// tests go out as an object.
export const _internal = { localName }
