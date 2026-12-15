// Shared constants. Keep USER_AGENT in step with package.json.
export const PROVIDER = "simular-box"
export const MCP_BASE = "https://mcp.box.simular.ai"
export const MCP_PATH = "/mcp"
export const USER_AGENT = "box-novadesk/0.1.1"

export function serviceURL(value) {
  const url = new URL(value)
  const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
  if ((url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) || url.username || url.password)
    throw new Error("box endpoints must use HTTPS (HTTP is allowed on loopback for local testing).")
  return url
}
