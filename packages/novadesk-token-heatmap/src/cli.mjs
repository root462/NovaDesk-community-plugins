#!/usr/bin/env node
import path from "node:path";
import readline from "node:readline";
import {
  buildMarkdownSnippet,
  clearSavedToken,
  sanitizeConfig,
  validateConfigPatch,
  writeSavedToken,
} from "./config.mjs";
import { formatCompactNumber } from "./renderer.mjs";
import { createScheduler } from "./scheduler.mjs";
import { startServiceServer } from "./server.mjs";

function parseArgs(argv) {
  const args = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      if (eq >= 0) {
        flags[a.slice(2, eq)] = a.slice(eq + 1);
      } else {
        const key = a.slice(2);
        const next = argv[i + 1];
        if (next && !next.startsWith("--")) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else {
      args.push(a);
    }
  }
  return { cmd: args[0] || "help", rest: args.slice(1), flags };
}

function printHelp() {
  console.log(`novadesk-token-heatmap CLI

Usage:
  novadesk-token-heatmap <command> [options]

Commands:
  render       Render heatmap SVG(s) locally without pushing
  sync         Collect usage, render SVG(s), and push to GitHub branch
  status       Show config, local Git auth status, last sync & recent logs
  config       Update saved configuration fields
  snippet      Print copyable GitHub README <picture> snippet
  set-token    (Optional) save a GitHub PAT override to local secret.json
  clear-token  Remove saved PAT override (use local gh / git credentials)
  serve        Start the local preview & config UI server in foreground
  help         Show this help text

Common flags:
  --repo owner/repo        Target GitHub repository
  --branch name            Target branch (default: novadesk-heatmap)
  --dir path               Optional subdirectory prefix on target branch
  --sync-mode daily|manual Auto sync once per day or manual only (default: daily)
  --preset bento|novadesk    Card visual preset (default: bento)
  --lang zh|en             Card language (default: zh)
  --metrics list           Comma-separated metrics: tokens,calls,cost
  --weeks N                Number of weeks (default: 53)
  --out dir                Output directory for \`render\`
  --force                  Bypass hash dedup on \`sync\`
  --allow-fallback         Allow publishing degraded usage.jsonl fallback
  --show-summary true|false
  --show-updated true|false
  --show-top-models true|false
  --include-cache true|false
  --json                   Output JSON
  --port N                 Port for \`serve\` (default: 37419)
`);
}

function parseBoolFlag(v) {
  if (v === undefined) return undefined;
  if (typeof v === "boolean") return v;
  const s = String(v).trim().toLowerCase();
  if (s === "true" || s === "1" || s === "yes") return true;
  if (s === "false" || s === "0" || s === "no") return false;
  return undefined;
}

function buildPatchFromFlags(flags) {
  const patch = {};
  if (typeof flags.repo === "string") patch.repo = flags.repo;
  if (typeof flags.branch === "string") patch.branch = flags.branch;
  if (typeof flags.dir === "string") patch.dir = flags.dir;
  if (typeof flags["sync-mode"] === "string") patch.syncMode = flags["sync-mode"];
  if (typeof flags.preset === "string") patch.preset = flags.preset;
  if (typeof flags.lang === "string") patch.lang = flags.lang;
  if (typeof flags.title === "string") patch.title = flags.title;
  if (typeof flags.subtitle === "string") patch.subtitle = flags.subtitle;
  if (typeof flags.metrics === "string") patch.metrics = flags.metrics;
  if (typeof flags.timezone === "string") patch.timezone = flags.timezone;
  if (typeof flags["novadesk-bin"] === "string") patch.novadeskBin = flags["novadesk-bin"];
  if (flags.weeks !== undefined) patch.weeks = Number(flags.weeks);
  if (flags.port !== undefined) patch.port = Number(flags.port);
  const bMap = [
    ["show-summary", "showSummary"],
    ["show-updated", "showUpdated"],
    ["show-legend", "showLegend"],
    ["show-top-models", "showTopModels"],
    ["include-cache", "includeCache"],
    ["force-orphan", "forceOrphan"],
    ["allow-fallback", "allowFallbackPublish"],
    ["write-readme", "writeBranchReadme"],
  ];
  for (const [fk, ck] of bMap) {
    const b = parseBoolFlag(flags[fk]);
    if (b !== undefined) patch[ck] = b;
  }
  return patch;
}

async function readTokenFromStdin() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  return new Promise((resolve) => {
    rl.question("Paste GitHub PAT: ", (ans) => {
      rl.close();
      resolve(ans.trim());
    });
  });
}

async function main() {
  const { cmd, rest, flags } = parseArgs(process.argv.slice(2));
  if (cmd === "help" || cmd === "-h" || cmd === "--help") {
    printHelp();
    return 0;
  }

  const scheduler = createScheduler({
    novadeskConfigDir: typeof flags["config-dir"] === "string" ? flags["config-dir"] : undefined,
    stateDir: typeof flags["state-dir"] === "string" ? flags["state-dir"] : undefined,
  });

  if (cmd === "config") {
    const patch = buildPatchFromFlags(flags);
    const errors = validateConfigPatch(patch);
    if (errors.length) {
      console.error("Invalid config:", errors.join(" "));
      return 1;
    }
    const updated = Object.keys(patch).length ? scheduler.updateConfig(patch) : scheduler.getConfig();
    console.log(JSON.stringify(updated, null, 2));
    return 0;
  }

  if (cmd === "set-token") {
    const tok = rest[0] || (typeof flags.token === "string" ? flags.token : "") || (await readTokenFromStdin());
    if (!tok) {
      console.error("No token provided.");
      return 1;
    }
    const res = writeSavedToken(scheduler.paths(), tok);
    console.log(`Saved GitHub PAT (${res.hint}) to ${scheduler.paths().secretPath}`);
    return 0;
  }

  if (cmd === "clear-token") {
    clearSavedToken(scheduler.paths());
    console.log("Cleared saved PAT. Using local gh / git credentials.");
    return 0;
  }

  if (cmd === "snippet") {
    const patch = buildPatchFromFlags(flags);
    const cfg = { ...scheduler.getConfig(), ...patch };
    const metric = typeof flags.metric === "string" ? flags.metric : "tokens";
    const snippet = buildMarkdownSnippet(cfg, metric);
    if (!snippet) {
      console.error("No target repo configured. Pass --repo owner/repo or run `config --repo owner/repo`.");
      return 1;
    }
    console.log(snippet);
    return 0;
  }

  if (cmd === "status") {
    const st = await scheduler.getStatus();
    if (flags.json) {
      console.log(JSON.stringify(st, null, 2));
      return 0;
    }
    console.log(`Config dir : ${st.configDir}`);
    console.log(`State dir  : ${st.stateDir}`);
    console.log(`Target     : ${st.config.repo || "(not set)"}@${st.config.branch}${st.config.dir ? "/" + st.config.dir : ""}`);
    console.log(`Sync mode  : ${st.config.syncMode}`);
    console.log(`Preset/Lang: ${st.config.preset} / ${st.config.lang} (${st.config.metrics.join(", ")})`);
    console.log(`Auth       : ${st.auth.configured ? `${st.auth.source} (${st.auth.hint})` : "none"}`);
    console.log(`Status     : ${st.state.lastStatus}${st.state.lastSyncAt ? ` (last synced ${st.state.lastSyncAt})` : ""}`);
    if (st.state.lastCommitSha) console.log(`Commit     : ${st.state.lastCommitSha}`);
    if (st.state.lastSourceMode) console.log(`Source     : ${st.state.lastSourceMode}`);
    if (st.state.lastError) console.log(`Last error : ${st.state.lastError}`);
    if (st.state.logs.length) {
      console.log("\nRecent logs:");
      for (const l of st.state.logs.slice(0, 8)) {
        console.log(`  [${l.at}] ${l.level.toUpperCase()} ${l.message}`);
      }
    }
    return 0;
  }

  if (cmd === "render") {
    const patch = buildPatchFromFlags(flags);
    const errors = validateConfigPatch(patch);
    if (errors.length) {
      console.error("Invalid config:", errors.join(" "));
      return 1;
    }
    const base = scheduler.getConfig();
    const cfg = Object.keys(patch).length ? sanitizeConfig(patch, base) : base;
    const outDir = typeof flags.out === "string" ? path.resolve(flags.out) : scheduler.paths().outDir;
    const res = await scheduler.renderLocal({ config: cfg, outDir });
    const ts = res.heatmap.statsByMetric.tokens;
    if (flags.json) {
      console.log(
        JSON.stringify(
          {
            ok: true,
            sourceMode: res.meta.sourceMode,
            range: [res.heatmap.from, res.heatmap.to],
            acceptedRows: res.meta.acceptedRows,
            skippedRows: res.meta.skippedRows,
            totalTokens: ts.total,
            activeDays: ts.activeDays,
            peakTokens: ts.peakValue,
            peakDate: ts.peakDate,
            dataHash: res.dataHash,
            written: res.written,
          },
          null,
          2
        )
      );
      return 0;
    }
    console.log(
      `Rendered ${res.written.length} file(s) from ${res.meta.sourceMode} (${res.meta.acceptedRows} rows, ${res.heatmap.from} → ${res.heatmap.to}):`
    );
    console.log(
      `  Tokens: ${formatCompactNumber(ts.total)} · Active days: ${ts.activeDays} · Peak: ${formatCompactNumber(ts.peakValue)} (${ts.peakDate || "-"})`
    );
    for (const f of res.written) console.log(`  - ${f}`);
    if (res.meta.cliError) console.warn(`  Warning: CLI error fell back to usage.jsonl (${res.meta.cliError})`);
    return 0;
  }

  if (cmd === "sync") {
    const patch = buildPatchFromFlags(flags);
    if (Object.keys(patch).length) {
      const errors = validateConfigPatch(patch);
      if (errors.length) {
        console.error("Invalid config:", errors.join(" "));
        return 1;
      }
      scheduler.updateConfig(patch);
    }
    const res = await scheduler.sync({
      reason: "cli",
      force: Boolean(flags.force),
      allowFallback: Boolean(flags["allow-fallback"]),
    });
    if (flags.json) {
      console.log(JSON.stringify(res, null, 2));
    } else if (res.ok) {
      if (res.skipped) {
        console.log(`Skipped (${res.status}): heatmap unchanged (${res.sourceMode}). Use --force to push anyway.`);
      } else {
        console.log(
          `Synced ${res.files.length} file(s) via ${res.authSource} (${res.mode}, ${res.sourceMode}): commit ${res.commitSha}`
        );
        for (const f of res.files) console.log(`  - ${f}`);
      }
    } else {
      console.error(`Sync failed (${res.status}): ${res.error}`);
    }
    return res.ok ? 0 : 1;
  }

  if (cmd === "serve") {
    const port = flags.port ? Number(flags.port) : scheduler.getConfig().port;
    const srv = await startServiceServer(scheduler, { port });
    console.log(`novadesk-token-heatmap UI running at http://127.0.0.1:${srv.port}/`);
    console.log("Press Ctrl+C to stop.");
    await new Promise((resolve) => {
      process.once("SIGINT", resolve);
      process.once("SIGTERM", resolve);
    });
    await srv.close();
    return 0;
  }

  console.error(`Unknown command: ${cmd}`);
  printHelp();
  return 1;
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
