import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/**
 * OhMyGame gives its agent MCP servers from its own connections, which it keeps
 * encrypted (data/plugin-configuration.json, keyed by data/plugin-credentials.key)
 * and reads only through its daemon. It filters Pi's own MCP adapter out of the
 * settings it hands a session, so the mcp.json next to models.json is read by
 * neither OhMyGame nor Pi there. This module builds what a person pastes into
 * Settings › MCP connections › Add connection instead.
 */
export function defaultOhMyGameMcpCommand(home = os.homedir()) {
  return path.join(home, "Library", "Application Support", "ohmygame", "bin", "ohmygame-mcp");
}

/** OhMyGame's own MCP server, for another agent to start. */
export function ohMyGameMcpServer({
  command = defaultOhMyGameMcpCommand(),
  args = [],
  name = "ohmygame",
} = {}) {
  return { name, transport: "stdio", command, args };
}

/** NovaDesk's MCP hub for one agent, below the gateway's root rather than its `/v1`. */
export function novadeskMcpHubUrl(gateway, agent = "ohmygame") {
  const base = String(gateway ?? "").replace(/\/v1\/?$/, "").replace(/\/$/, "");
  if (!base) throw new Error("gateway is required");
  const address = /^[a-z][a-z0-9+.-]*:\/\//i.test(base) ? base : `http://${base}`;
  return `${address}/mcp/novadesk/hub/${agent}`;
}

/**
 * NovaDesk's one MCP server, scoped to the models, tools and limits of this agent.
 * NovaDesk answers a call that comes from this computer without a key, so a key is
 * only sent when the gateway is somewhere else.
 */
export function novadeskMcpServer({ gateway, agent = "ohmygame", key, name = "novadesk" } = {}) {
  const url = novadeskMcpHubUrl(gateway, agent);
  const loopback = /^(?:127\.0\.0\.1|localhost|\[::1\])$/.test(new URL(url).hostname);
  return {
    name,
    transport: "http",
    url,
    ...(!loopback && key ? { headers: { Authorization: `Bearer ${key}` } } : {}),
  };
}

/**
 * The shape OhMyGame's paste box takes: `{"mcpServers": …}`, or the servers on
 * their own. Each entry needs a `url` or a `command`, never both. A key becomes
 * a header, which OhMyGame stores encrypted with the connection.
 */
export function ohMyGameConnections(servers = []) {
  return {
    mcpServers: Object.fromEntries(servers.map(({ name, url, command, args, env, headers }) => [
      name,
      {
        ...(url ? { url } : { command, ...(args?.length ? { args } : {}) }),
        ...(headers ? { headers } : {}),
        ...(env ? { env } : {}),
      },
    ])),
  };
}

/**
 * Writes a paste file next to the model files, since a connection is the only
 * way in and NovaDesk's address moves whenever it picks another port. OhMyGame
 * reads the files it knows by name and ignores anything else in this folder.
 */
export async function writeOhMyGameConnections(servers, { filePath, ...options } = {}) {
  const target = filePath ?? defaultConnectionsPath(options);
  const json = `${JSON.stringify(ohMyGameConnections(servers), null, 2)}\n`;
  if (await readFile(target, "utf8").catch(() => undefined) === json) {
    return { filePath: target, json, changed: false };
  }
  await mkdir(path.dirname(target), { recursive: true });
  const temporary = `${target}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(temporary, json, { mode: 0o600 });
  await rename(temporary, target);
  return { filePath: target, json, changed: true };
}

export function defaultConnectionsPath({ dataDir = defaultOhMyGameDataDir() } = {}) {
  return path.join(dataDir, "novadesk-mcp-connection.json");
}

/**
 * Where NovaDesk is answering right now. Its plugin host passes the address in the
 * environment; a run started without it reads what NovaDesk wrote at startup,
 * since the port is not fixed.
 */
export async function novadeskGatewayUrl({
  env = process.env,
  configDir = path.join(os.homedir(), ".config", "novadesk"),
} = {}) {
  const given = env.NOVADESK_GATEWAY ?? env.NOVADESK_ADDR;
  if (given) return given;
  const text = await readFile(path.join(configDir, "gateway.json"), "utf8").catch(() => undefined);
  if (!text) return undefined;
  const address = JSON.parse(text)?.addr;
  return typeof address === "string" && address ? `http://${address}` : undefined;
}

function defaultOhMyGameDataDir() {
  return path.join(os.homedir(), "Library", "Application Support", "ohmygame");
}
