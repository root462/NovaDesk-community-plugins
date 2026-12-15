import { appendFileSync } from "node:fs";
import { boundedText } from "./body.mjs";

const fetch = globalThis.fetch;
const policy = JSON.parse(process.env.COMMANDCODE_SEARCH_POLICY);
const allowedTools = new Set(["web_search", "search_tools"]);
let searches = 0;
globalThis.fetch = async function (input, init) {
  const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.hostname !== "api.commandcode.ai" ||
      !["/alpha/generate", "/alpha/web-search"].includes(url.pathname))
    return fetch(input, init);
  const raw = input instanceof Request && init?.body === undefined
    ? await input.clone().text() : init?.body ?? "{}";
  const body = JSON.parse(raw);
  const entry = { time: new Date().toISOString(), path: url.pathname };
  if (url.pathname === "/alpha/generate") {
    entry.model = body.params?.model;
    if (body.model !== undefined) throw new Error("Unexpected top-level generation model");
    if (entry.model !== "deepseek/deepseek-v4.1-flash")
      throw new Error("Search session attempted another model");
    if (!Array.isArray(body.params?.tools)) throw new Error("Unexpected CLI generation request");
    body.params.tools = body.params.tools.filter((tool) => allowedTools.has(tool.name));
  } else {
    if (++searches > policy.maxSearches) throw new Error("Search request limit reached");
    entry.query = body.query;
    delete body.allowed_domains;
    delete body.blocked_domains;
    if (policy.allowed_domains) body.allowed_domains = policy.allowed_domains;
    if (policy.blocked_domains) body.blocked_domains = policy.blocked_domains;
  }
  const payload = JSON.stringify(body);
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
  headers.delete("content-length");
  if (input instanceof Request) { input = new Request(input, { ...init, headers, body: payload }); init = undefined; }
  else init = { ...init, headers, body: payload };
  const response = await fetch(input, init);
  entry.status = response.status;
  if (url.pathname === "/alpha/web-search" && response.ok) {
    const data = JSON.parse(await boundedText(response.clone(), 2 * 1024 * 1024, signal));
    if (!Array.isArray(data.results)) throw new Error("Unexpected CommandCode search response");
    entry.results = data.results.map(({ title, url, snippet }) => {
      if (typeof title !== "string" || typeof url !== "string" || !/^https?:\/\//.test(url))
        throw new Error("Invalid CommandCode search result");
      return { title, url, snippet };
    });
  }
  appendFileSync(process.env.COMMANDCODE_SEARCH_TRACE, JSON.stringify(entry) + "\n", { mode: 0o600 });
  if (url.pathname === "/alpha/generate" && response.ok) {
    // Validate a full generation before the CLI can execute any returned tool call.
    const text = await boundedText(response, 8 * 1024 * 1024, signal);
    for (const line of text.split("\n").filter(Boolean)) {
      const event = JSON.parse(line);
      if (event.type === "tool-call" && !allowedTools.has(event.toolName))
        throw new Error("Search session attempted a non-search tool");
    }
    const headers = new Headers(response.headers);
    headers.delete("content-length");
    headers.delete("content-encoding");
    return new Response(text, { status: response.status, headers });
  }
  return response;
};
