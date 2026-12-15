// NovaDesk OpenCode v1 plugin entry for NovaDesk Monitor.
// Zero side effects on import: local server starts only when NovaDesk invokes plugin.server().
// Also exports strictly read-only MCP tools (telemetry & diagnose) so AI Agents / Model Prism
// can query this node natively through NovaDesk's /mcp/novadesk/tools/novadesk-monitor with
// NovaDesk's own gateway-key authentication, allowlist, and on/off plugin controls.

import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
let starting = null;
let serverModule = null;
let reportModule = null;

async function ensureModules() {
  if (!serverModule) {
    serverModule = await import(pathToFileURL(path.join(here, "server.mjs")).href);
  }
  if (!reportModule) {
    reportModule = await import(pathToFileURL(path.join(here, "lib/agent_report.mjs")).href);
  }
  return { serverModule, reportModule };
}

async function getLatestSnapshot(force = false) {
  const { serverModule: srv } = await ensureModules();
  const collector = srv.getSharedCollector();
  if (!collector) {
    throw new Error("novadesk-monitor collector is not initialized yet");
  }
  const nowMs = Date.now();
  const snap =
    !force && collector.lastSnapshot && nowMs - collector.lastFullAtMs < 800
      ? collector.lastSnapshot
      : await collector.sample({ detailed: true, recordHistory: true, includeGateway: true });
  return { snap, history: collector.history };
}

function createAgentTools() {
  return {
    telemetry: {
      description:
        "Read-only structured telemetry for this NovaDesk node (server/container CPU, memory, network, handles, disks, NovaDesk service version/plugins/accounts/quotas/today usage/routing latency, and Antigravity agy concurrency capacity & long-session memory growth). Zero upstream vendor calls.",
      args: {
        type: "object",
        properties: {
          scope: {
            type: "string",
            enum: ["summary", "service", "agy", "infra", "quotas", "processes", "full"],
            description:
              "Level of detail: 'summary' (compact overview, default), 'service' (NovaDesk gateway/usage/routing/accounts), 'agy' (Antigravity sessions & growth leaderboard), 'infra' (cgroup/CPU/net/TCP/FD/disks), 'quotas' (all cached account quotas), 'processes' (top processes), or 'full'.",
          },
          includeHistory: {
            type: "boolean",
            description: "Include recent time-series ring-buffer points (default false).",
          },
          force: {
            type: "boolean",
            description: "Force an immediate fresh sample instead of reusing an <800ms cached snapshot.",
          },
        },
      },
      execute: async (args = {}) => {
        const { reportModule: rep } = await ensureModules();
        const { snap, history } = await getLatestSnapshot(Boolean(args?.force));
        const scope = typeof args?.scope === "string" ? args.scope : "summary";
        const includeHistory = Boolean(args?.includeHistory);
        return rep.buildAgentTelemetry(snap, history, { scope, includeHistory });
      },
    },
    diagnose: {
      description:
        "Run a fast, read-only health diagnosis of this NovaDesk node and return healthScore (0-100), verdict (healthy/degraded/critical), prioritized anomaly findings (OOM/memory/CPU/draining/routing errors/tight quotas/agy memory growth), concurrency headroom, and actionable recommendations.",
      args: {
        type: "object",
        properties: {
          safeMemoryPct: {
            type: "number",
            description: "Optional safe memory watermark percentage (50-95, default 85) for concurrency headroom estimation.",
          },
          force: {
            type: "boolean",
            description: "Force an immediate fresh sample.",
          },
        },
      },
      execute: async (args = {}) => {
        const { reportModule: rep } = await ensureModules();
        const { snap } = await getLatestSnapshot(Boolean(args?.force));
        const safeMemoryPct = Number.isFinite(Number(args?.safeMemoryPct)) ? Number(args.safeMemoryPct) : undefined;
        return rep.buildAgentDiagnosis(snap, { safeMemoryPct });
      },
    },
  };
}

const plugin = {
  id: "novadesk-monitor",
  server: async (_input, options) => {
    if (!starting) {
      const rawPort = options?.port;
      const n = Number(rawPort);
      const port = rawPort !== undefined && rawPort !== null && rawPort !== "" && Number.isInteger(n) && n >= 0 && n < 65536 ? n : undefined;
      starting = ensureModules()
        .then(({ serverModule: m }) =>
          m.startServer({
            port,
            sampleIntervalSec: options?.sampleIntervalSec,
            historyPoints: options?.historyPoints,
            safeMemoryPct: options?.safeMemoryPct,
            fallbackSessionMb: options?.fallbackSessionMb,
            gateway: options?.gateway,
          })
        )
        .then((boundPort) => ({
          ok: true,
          port: boundPort,
          tool: createAgentTools(),
        }))
        .catch((err) => {
          starting = null;
          console.error("[novadesk-monitor] server failed to start:", err?.message || err);
          throw err;
        });
    }
    return await starting;
  },
};

export default plugin;

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  plugin.server().catch((err) => {
    console.error(`[novadesk-monitor] not started: ${err?.message || err}`);
    process.exit(1);
  });
}
