import assert from "node:assert/strict";
import test from "node:test";
import { ensure } from "../lib/ensure.mjs";
import { desired } from "../lib/registry.mjs";

const OPTIONS = { ensure: true, agents: "", transport: "stdio", app: "/Applications/Editroom.app", port: 47920, callTimeout: 300 };
const LIBRARY = (servers) => JSON.stringify({ mcp: servers });
const OK = { code: 0, output: "✓ written into codex, zed, omp, hermes" };
const REFUSAL = {
  code: 1,
  output: `novadesk: Oh My Game's plugin says no place for MCP servers: its agent.library.mcp names none
  agents here that take MCP servers: codex, zed, omp, hermes
`,
};

function harness({ servers = [], run = () => OK, answers = async () => true, env = {}, options = OPTIONS } = {}) {
  const lines = [];
  const calls = [];
  const result = ensure({
    env,
    homedir: "/Users/me",
    options,
    read: (file) => {
      assert.equal(file, "/Users/me/.config/novadesk/library.json");
      return LIBRARY(servers);
    },
    bin: "/Users/me/.local/bin/novadesk",
    run: (bin, argv) => {
      calls.push({ bin, argv });
      return run(argv);
    },
    answers,
    log: (line) => lines.push(line),
  }).then((value) => ({ value, lines, calls }));
  return result;
}

test("an empty Library gets one novadesk library mcp add, with the agents the Library already uses", async () => {
  const { value, calls, lines } = await harness({
    servers: [{ name: "chrome-devtools", command: "npx", args: ["-y", "chrome-devtools-mcp@latest"], agents: ["codex", "hermes", "omp", "zed"] }],
  });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], {
    bin: "/Users/me/.local/bin/novadesk",
    argv: [
      "library",
      "mcp",
      "add",
      "editroom",
      "/Applications/Editroom.app/Contents/MacOS/Editroom",
      "--mcp",
      "agents=codex,hermes,omp,zed",
      "call-timeout=300",
      "--local",
    ],
  });
  assert.equal(value.added, true);
  assert.match(lines.join("\n"), /added editroom for codex, hermes, omp, zed/);
  assert.ok(!lines.some((line) => /not open now/.test(line)), "Editroom answering means nothing about it is said");
});

test("an entry already there is left alone, so restarting novadesk cannot write over it", async () => {
  const want = { ...desired({ transport: "stdio", callTimeout: 300 }), agents: ["codex", "omp"] };
  const { value, calls, lines } = await harness({ servers: [{ name: "editroom", ...want }] });
  assert.equal(calls.length, 0, "it must not ask novadesk again");
  assert.equal(value.reason, "already there");
  assert.match(lines.join("\n"), /already in the Library \(codex, omp/);
});

test("drift is said instead of fixed", async () => {
  const { calls, lines } = await harness({
    servers: [{ name: "editroom", transport: "stdio", command: "/Applications/Editroom.app/Contents/MacOS/Editroom", args: ["--mcp"], agents: ["codex"] }],
    options: { ...OPTIONS, agents: "codex,omp,zed" },
  });
  assert.equal(calls.length, 0);
  assert.match(lines.join("\n"), /omp, zed do not have it/);
  assert.match(lines.join("\n"), /novadesk library mcp/);
});

test("an entry whose agents are its own, with nothing else in the Library, is not drift", async () => {
  const { value, calls, lines } = await harness({
    servers: [{ name: "editroom", transport: "stdio", command: "/Applications/Editroom.app/Contents/MacOS/Editroom", args: ["--mcp"], agents: ["omp"] }],
  });
  assert.equal(calls.length, 0);
  assert.equal(value.reason, "already there");
  assert.match(lines.join("\n"), /already in the Library \(omp, agents from its own entry\)/);
});

test("an agent with no room for MCP servers is dropped and novadesk asked once more", async () => {
  const { value, calls, lines } = await harness({
    servers: [{ name: "idle-shell", agents: ["hermes", "ohmygame", "omp"] }],
    run: (argv) => (argv.join(" ").includes("agents=hermes,ohmygame,omp") ? REFUSAL : OK),
  });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].argv.join(" ").includes("agents=hermes,ohmygame,omp"), true);
  assert.equal(calls[1].argv.find((word) => String(word).startsWith("agents=")), "agents=codex,zed,omp,hermes");
  assert.equal(value.added, true);
  assert.match(lines.join("\n"), /no room for MCP servers in ohmygame/);
});

test("agents named by the user are not quietly narrowed when novadesk refuses", async () => {
  const { calls, lines } = await harness({
    servers: [{ name: "exa", url: "https://mcp.exa.ai/mcp", agents: ["codex"] }],
    options: { ...OPTIONS, agents: "ohmygame" },
    run: () => REFUSAL,
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].argv.includes("agents=ohmygame"), true);
  assert.match(lines.join("\n"), /novadesk refused it \(exit 1\)/);
});

test("nothing is asked of novadesk when the plugin host it started is the one loading this", async () => {
  const { calls, lines } = await harness({ env: { NOVADESK_EDITROOM_REGISTERING: "1" } });
  assert.equal(calls.length, 0);
  assert.equal(lines.length, 0);
});

test("ensure off leaves the Library alone, and no novadesk command ends in a paste-ready entry", async () => {
  const off = await harness({ options: { ...OPTIONS, ensure: false } });
  assert.equal(off.calls.length, 0);
  assert.match(off.lines.join("\n"), /ensure is off/);

  const lines = [];
  const value = await ensure({
    env: {},
    homedir: "/Users/me",
    options: OPTIONS,
    read: () => LIBRARY([{ name: "exa", agents: ["omp"] }]),
    bin: "",
    run: () => {
      throw new Error("nothing to run");
    },
    answers: async () => true,
    log: (line) => lines.push(line),
  });
  assert.equal(value.reason, "no novadesk command");
  assert.match(lines.join("\n"), /"command": "\/Applications\/Editroom.app/);
});

test("a Library with no MCP server at all is said, not guessed at", async () => {
  const { value, lines } = await harness({ run: () => { throw new Error("novadesk must not be asked"); } });
  assert.equal(value.reason, "no agents to give it to");
  assert.match(lines.join("\n"), /give this plugin agents=/);
});

test("an agent with no room for MCP servers is not complained about every start", async () => {
  const { calls, lines } = await harness({
    servers: [
      { name: "idle-shell", url: "https://api.ideashell.cn/ideashell/mcp", agents: ["hermes", "ohmygame", "omp"] },
      { name: "editroom", transport: "stdio", command: "/Applications/Editroom.app/Contents/MacOS/Editroom", args: ["--mcp"], agents: ["codex", "hermes", "omp", "zed"] },
    ],
  });
  assert.equal(calls.length, 0);
  assert.deepEqual(lines.filter((line) => /ohmygame/.test(line)), [], "OhMyGame taking no MCP servers is novadesk's doing, not drift");
  assert.equal(lines.length, 1);
});

test("a sleeping Editroom is reported, with the fix that fits the transport", async () => {
  const library = [{ name: "exa", url: "https://mcp.exa.ai/mcp", agents: ["omp"] }];
  const stdio = await harness({ servers: library, answers: async () => false });
  assert.match(stdio.lines.join("\n"), /novadesk starts it the first time an agent calls/);

  const http = await harness({ servers: library, options: { ...OPTIONS, transport: "http" }, answers: async () => false });
  assert.match(http.lines.join("\n"), /nothing answers http:\/\/127\.0\.0\.1:47920\/mcp/);
});
