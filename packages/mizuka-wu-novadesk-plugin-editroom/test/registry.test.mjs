import assert from "node:assert/strict";
import test from "node:test";
import {
  addArgs,
  desired,
  libraryPath,
  mcpCommand,
  mcpSnippet,
  mcpUrl,
  novadeskBin,
  parseCapableAgents,
  plan,
  readServers,
  resolveAgents,
} from "../lib/registry.mjs";

const stdio = desired({ transport: "stdio", callTimeout: 300 });

test("the command is Editroom's own binary with --mcp, which opens the app when needed", () => {
  assert.deepEqual(mcpCommand("/Applications/Editroom.app"), {
    command: "/Applications/Editroom.app/Contents/MacOS/Editroom",
    args: ["--mcp"],
  });
  assert.equal(mcpCommand().command, "/Applications/Editroom.app/Contents/MacOS/Editroom");
  assert.equal(mcpUrl(48000), "http://127.0.0.1:48000/mcp");
});

test("what it asks novadesk for is the line novadesk takes", () => {
  const want = { ...stdio, agents: ["codex", "omp"] };
  assert.deepEqual(addArgs(want), [
    "library",
    "mcp",
    "add",
    "editroom",
    "/Applications/Editroom.app/Contents/MacOS/Editroom",
    "--mcp",
    "agents=codex,omp",
    "call-timeout=300",
    "--local",
  ]);
});

test("an http entry asks for the address instead, and stays local either way", () => {
  const want = { ...desired({ transport: "http", port: 47920, callTimeout: 0 }), agents: ["zed"] };
  assert.deepEqual(addArgs(want), ["library", "mcp", "add", "editroom", "http://127.0.0.1:47920/mcp", "agents=zed", "--local"]);
  assert.equal(want.url, "http://127.0.0.1:47920/mcp");
  assert.equal(want.command, undefined);
  assert.equal(want.local, true, "a Mac-only path and port must not be carried to another computer");
});

test("the Library's own text is read without throwing, and a shape it does not know is said", () => {
  assert.deepEqual(readServers(undefined), { servers: [], error: "no library.json to read" });
  assert.match(readServers("{").error, /^library\.json is not JSON: /);
  assert.deepEqual(readServers('{"mcp":[{"name":"exa"}]}').servers, [{ name: "exa" }]);
  assert.match(readServers('{"mcp":{}}').error, /no mcp list/);
});

test("it adds only what is missing", () => {
  const want = { ...stdio, agents: ["codex", "omp"] };
  assert.equal(plan([], want).action, "add");
  assert.equal(plan([{ name: "editroom", ...want }], want).action, "present");
  assert.deepEqual(plan([{ name: "editroom", ...want }], want).drift, []);
});

test("an entry the user changed is reported, never overwritten", () => {
  const want = { ...stdio, agents: ["codex", "omp", "zed"] };
  const off = plan([{ name: "editroom", ...want, off: true }], want).drift.join(" ");
  assert.match(off, /turned off for every agent/);

  const http = plan([{ name: "editroom", transport: "http", url: "http://127.0.0.1:47920/mcp", agents: want.agents }], want).drift.join(" ");
  assert.match(http, /not a command novadesk runs/);

  const moved = plan([{ name: "editroom", transport: "stdio", command: "/Volumes/Other/Editroom.app/Contents/MacOS/Editroom", args: ["--mcp"], agents: want.agents }], want).drift.join(" ");
  assert.match(moved, /it runs \/Volumes\/Other/);

  const short = plan([{ name: "editroom", ...stdio, agents: ["codex"] }], want, { agentsAreFixed: true }).drift.join(" ");
  assert.match(short, /omp, zed do not have it/);
  assert.equal(plan([{ name: "editroom", ...stdio, agents: ["codex"] }], want).drift.length, 0, "agents read off the Library are not a wish");
});

test("the agents come from the options, or from the Library's other servers", () => {
  assert.deepEqual(resolveAgents("codex, zed ,codex", []), { agents: ["codex", "zed"], source: "its options" });
  const servers = [
    { name: "chrome-devtools", agents: ["codex", "hermes", "omp", "zed"] },
    { name: "idle-shell", agents: ["hermes", "ohmygame", "omp"] },
    { name: "editroom", agents: ["nobody"] },
    { name: "no-agents" },
  ];
  assert.deepEqual(resolveAgents("", servers).agents, ["codex", "hermes", "omp", "zed", "ohmygame"]);
  assert.equal(resolveAgents("", servers).source, "the Library's other MCP servers");
  assert.deepEqual(resolveAgents("", [{ name: "context7" }]), { agents: [], source: "" });
  assert.deepEqual(resolveAgents("", [{ name: "editroom", agents: ["omp", "zed"] }]), { agents: ["omp", "zed"], source: "its own entry" });
});

test("novadesk's refusal names the agents that can take MCP servers", () => {
  const refusal = `novadesk: Oh My Game's plugin (@mizuka-wu/novadesk-plugin-ohmygame) says no place for MCP servers: its agent.library.mcp names none
  agents here that take MCP servers: codex, zed, omp, hermes
`;
  assert.deepEqual(parseCapableAgents(refusal), ["codex", "zed", "omp", "hermes"]);
  assert.deepEqual(parseCapableAgents("novadesk: unknown agent \"all\""), []);
});

test("the novadesk command is found where it is, and nowhere is said as nothing", () => {
  const here = new Set(["/opt/homebrew/bin/novadesk", "/Users/me/.local/bin/novadesk"]);
  assert.equal(novadeskBin({ env: { PATH: "/usr/bin:/Users/me/.local/bin" }, exists: (p) => here.has(p) }), "/Users/me/.local/bin/novadesk");
  assert.equal(novadeskBin({ env: { NOVADESK_BIN: "/opt/homebrew/bin/novadesk", PATH: "/usr/bin" }, exists: (p) => here.has(p) }), "/opt/homebrew/bin/novadesk");
  assert.equal(novadeskBin({ env: { PATH: "/usr/bin" }, exists: (p) => here.has(p) }), "/opt/homebrew/bin/novadesk", "a standard install is still novadesk");
  assert.equal(novadeskBin({ env: { NOVADESK_BIN: "/nope/novadesk", PATH: "/usr/bin:/Users/me/bin" }, exists: () => false }), undefined);
  assert.equal(novadeskBin({ env: {}, exists: (p) => p === "/Applications/novadesk.app/Contents/MacOS/novadesk" }), "/Applications/novadesk.app/Contents/MacOS/novadesk");
});

test("the Library is looked for where novadesk keeps it", () => {
  assert.equal(libraryPath({ env: {}, homedir: "/Users/me" }), "/Users/me/.config/novadesk/library.json");
  assert.equal(libraryPath({ env: { XDG_CONFIG_HOME: "/tmp/cfg" }, homedir: "/Users/me" }), "/tmp/cfg/novadesk/library.json");
});

test("what to paste is the whole entry, flags and all", () => {
  const snippet = JSON.parse(mcpSnippet({ ...stdio, agents: ["codex"] }));
  assert.deepEqual(snippet, {
    name: "editroom",
    transport: "stdio",
    command: "/Applications/Editroom.app/Contents/MacOS/Editroom",
    args: ["--mcp"],
    callTimeout: 300,
    local: true,
    agents: ["codex"],
  });
  assert.equal(JSON.parse(mcpSnippet(stdio)).agents, undefined, "no agents to name is not an empty list");
});
