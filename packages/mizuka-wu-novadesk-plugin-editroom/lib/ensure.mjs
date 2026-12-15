import { addArgs, desired, libraryPath, mcpSnippet, mcpUrl, parseCapableAgents, plan, readServers, resolveAgents, SERVER } from "./registry.mjs";

/**
 * The one decision this plugin makes, kept away from the process so it can be
 * tested: put Editroom in novadesk's Library, or say why it will not.
 *
 * `read(file)` gives the Library's text, `bin` is the novadesk command or empty,
 * `run(bin, argv)` runs it and answers { code, output }, `answers({ port })`
 * says whether Editroom is awake, and `log` receives every line said.
 */
export async function ensure({
  env = {},
  homedir = "",
  options,
  read,
  bin = "",
  run,
  answers,
  log = () => {},
}) {
  if (!options.ensure) return log("ensure is off, so the Library is left exactly as you have it");
  // novadesk's own CLI starts a plugin host of its own; answering that one with a
  // CLI run of ours would start another, and so on.
  if (env.NOVADESK_EDITROOM_REGISTERING) return undefined;

  const file = libraryPath({ env, homedir });
  const want = desired(options);
  const { servers, error } = readServers(read(file));
  if (error) {
    log(`${error} — add Editroom in Library › MCP, or ask with: novadesk library mcp add ${SERVER} …`);
    return { added: false, reason: "library unreadable" };
  }

  const given = String(options.agents ?? "").trim().length > 0;
  const { agents, source } = resolveAgents(options.agents, servers);
  if (!agents.length) {
    log("the Library has no MCP server yet to copy its agents from, so nothing was added; give this plugin agents=codex,omp");
    return { added: false, reason: "no agents to give it to" };
  }
  want.agents = agents;

  const existing = plan(servers, want, { agentsAreFixed: given });
  if (existing.action === "present") {
    log(`already in the Library (${existing.existing.agents?.join(", ") || "no agent yet"}, agents from ${source})`);
    for (const line of existing.drift) log(`  ${line} · change it with novadesk library mcp, which is where you set it`);
    await report(answers, options, log);
    return { added: false, reason: "already there", wanted: want };
  }

  if (!bin) {
    log(`no novadesk command to ask, so add it in Library › MCP yourself: ${mcpSnippet(want)}`);
    return { added: false, reason: "no novadesk command" };
  }

  let out = run(bin, addArgs(want));
  // An agent that takes no MCP servers (OhMyGame's plugin names none) makes
  // novadesk refuse the whole line and name the ones that do take them.
  const capable = parseCapableAgents(out.output);
  if (out.code !== 0 && capable.length && !given) {
    const left = agents.filter((agent) => !capable.includes(agent));
    log(`novadesk has no room for MCP servers in ${left.join(", ") || "some agents"}; asking again for ${capable.join(", ")}`);
    want.agents = capable;
    out = run(bin, addArgs(want));
  }
  if (out.code === 0) {
    log(`added ${SERVER} for ${want.agents.join(", ")} — novadesk reloads the Library as the file changes, so its hub is routing ${SERVER}__<tool> moments later without a restart`);
    for (const line of out.output.split("\n").map((word) => word.trim()).filter(Boolean).slice(0, 3)) log(`  ${line}`);
  } else {
    log(`novadesk refused it (exit ${out.code}): ${out.output.trim().split("\n")[0] || "no word why"}`);
  }
  await report(answers, options, log);
  return { added: out.code === 0, reason: out.code === 0 ? "added" : "refused", wanted: want, output: out.output };
}

/** Said when the editor itself is asleep, since only it can answer a call. */
async function report(answers, options, log) {
  if (!answers) return;
  if (await answers({ port: options.port })) return;
  log(
    options.transport === "stdio"
      ? "Editroom is not open now, which is fine: novadesk starts it the first time an agent calls one of its tools"
      : `Editroom is not open, so nothing answers ${mcpUrl(options.port)} yet: open the app, or give this plugin transport=stdio`,
  );
}
