import path from "node:path";

// What novadesk's Library calls this server, and so what every agent's tools are
// prefixed with: editroom__get_project, editroom__auto_edit, …
export const SERVER = "editroom";
export const DEFAULT_APP = "/Applications/Editroom.app";
export const DEFAULT_PORT = 47920;

/** The MCP address Editroom serves while it is open. */
export function mcpUrl(port = DEFAULT_PORT) {
  return `http://127.0.0.1:${Number(port) || DEFAULT_PORT}/mcp`;
}

/** The MCP command Editroom answers on stdio, which opens the app when needed. */
export function mcpCommand(app = DEFAULT_APP) {
  return { command: path.posix.join(String(app || DEFAULT_APP), "Contents/MacOS/Editroom"), args: ["--mcp"] };
}

/** Where novadesk keeps the Library, following its own config folder. */
export function libraryPath({ env = {}, homedir = "" } = {}) {
  const config = env.XDG_CONFIG_HOME || path.join(homedir || "~", ".config");
  return path.join(config, "novadesk", "library.json");
}

/** The Library's MCP servers out of library.json's text; never throws. */
export function readServers(text) {
  if (text === undefined || text === null) return { servers: [], error: "no library.json to read" };
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return { servers: [], error: `library.json is not JSON: ${error?.message ?? error}` };
  }
  const servers = parsed?.mcp;
  if (!Array.isArray(servers)) return { servers: [], error: "library.json has no mcp list, which is not a shape this knows" };
  return { servers, error: undefined };
}

/** What this plugin wants the Library to hold. */
export function desired(options = {}) {
  const transport = options.transport === "http" ? "http" : "stdio";
  const { command, args } = mcpCommand(options.app);
  return {
    name: SERVER,
    transport,
    ...(transport === "stdio" ? { command, args } : { url: mcpUrl(options.port) }),
    agents: [],
    ...(Number(options.callTimeout) > 0 ? { callTimeout: Number(options.callTimeout) } : {}),
    // Editroom lives on this Mac at this path: a sync would promise it elsewhere.
    local: true,
  };
}

/**
 * Which agents take the server. A name in the plugin's options wins; otherwise
 * the Library's own answer: every agent another MCP server already goes to,
 * which is novadesk's set of agents that can take MCP servers here at all.
 */
export function resolveAgents(agentsOption, servers = []) {
  const given = String(agentsOption ?? "").split(",").map((word) => word.trim()).filter(Boolean);
  if (given.length) return { agents: [...new Set(given)], source: "its options" };
  const seen = [];
  for (const server of servers) {
    if (server?.name === SERVER || !Array.isArray(server?.agents)) continue;
    for (const agent of server.agents) if (typeof agent === "string" && !seen.includes(agent)) seen.push(agent);
  }
  if (seen.length) return { agents: seen, source: "the Library's other MCP servers" };
  // Editroom's own entry is the only thing left to read, and it is enough to
  // say who already has it — which is what the drift lines are about.
  const own = servers.find((server) => server?.name === SERVER)?.agents;
  if (Array.isArray(own) && own.length) return { agents: [...new Set(own.filter((agent) => typeof agent === "string"))], source: "its own entry" };
  return { agents: [], source: "" };
}

/**
 * Whether the Library already holds this server. It reports drift instead of
 * fixing it: the entry is the user's, and `novadesk library mcp` is where they
 * change it.
 */
export function plan(servers = [], want = {}, { agentsAreFixed = false } = {}) {
  const existing = servers.find((server) => server?.name === want.name);
  if (!existing) return { action: "add", existing: undefined, drift: [] };
  const drift = [];
  if (existing.off) drift.push("it is turned off for every agent (novadesk library mcp on editroom)");
  if (want.transport === "stdio") {
    if (existing.command && existing.command !== want.command) drift.push(`it runs ${existing.command}`);
    else if (!existing.command) drift.push("it is not a command novadesk runs");
    if (existing.command && (existing.args ?? []).join("\u0000") !== want.args.join("\u0000")) {
      drift.push(`with args ${(existing.args ?? []).join(" ") || "(none)"}`);
    }
  } else if (existing.url !== want.url) {
    drift.push(existing.url ? `it is at ${existing.url}` : "it is a command novadesk runs, not an address");
  }
  // Agents are only a wish when the plugin was given agents=. Otherwise they are
  // read off the Library, which is where an agent without room for MCP servers
  // (OhMyGame) rightly is missing — said every start, that is just noise.
  const missing = agentsAreFixed ? (want.agents ?? []).filter((agent) => !(existing.agents ?? []).includes(agent)) : [];
  if (missing.length) drift.push(`${missing.join(", ")} ${missing.length === 1 ? "does not" : "do not"} have it`);
  return { action: "present", existing, drift };
}

/** The `novadesk library mcp add` arguments that put this server in the Library. */
export function addArgs(want = {}) {
  const argv = ["library", "mcp", "add", want.name];
  if (want.transport === "stdio") argv.push(want.command, ...want.args);
  else argv.push(want.url);
  if (want.agents?.length) argv.push(`agents=${want.agents.join(",")}`);
  if (want.callTimeout) argv.push(`call-timeout=${want.callTimeout}`);
  if (want.local) argv.push("--local");
  return argv;
}

/** What to paste into Library › MCP when there is no `novadesk` command to ask. */
export function mcpSnippet(want = {}) {
  const { agents, ...entry } = want;
  // Everything novadesk's own flags would have set belongs in the entry too:
  // callTimeout because cutting video takes minutes, local because this is a Mac.
  return JSON.stringify(agents?.length ? { ...entry, agents } : entry, null, 2);
}

/**
 * The agents novadesk named as able to take MCP servers, from the line it prints
 * when one of the names given cannot: "agents here that take MCP servers: …".
 */
export function parseCapableAgents(output = "") {
  const line = String(output).match(/agents here that take MCP servers:\s*([^\n\r]+)/);
  if (!line) return [];
  return line[1].split(",").map((word) => word.trim()).filter(Boolean);
}

/** The novadesk command to ask, or nothing when this machine has none. */
export function novadeskBin({ env = {}, exists = () => false } = {}) {
  if (env.NOVADESK_BIN && exists(env.NOVADESK_BIN)) return env.NOVADESK_BIN;
  const found = String(env.PATH ?? "")
    .split(path.delimiter)
    .filter(Boolean)
    .map((folder) => path.join(folder, "novadesk"))
    .find(exists);
  if (found) return found;
  return ["/usr/local/bin/novadesk", "/opt/homebrew/bin/novadesk", "/Applications/novadesk.app/Contents/MacOS/novadesk"]
    .find(exists);
}
