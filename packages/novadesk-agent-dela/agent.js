import { icon } from "./icon.js";

// Effort names Dela recognizes (reasoningEffortLevels in src/core/protocol/llm-models.ts).
const DELA_EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"];

export const agent = {
  id: "dela",
  name: "Dela",
  icon,
  dir: "~/.dela",
  config: "~/.dela/config.json",
  merge: ["providers"],
  library: {
    mcp: "~/.dela/mcp.json",
    mcpFormat: "claude",
    skills: "~/.dela/skills",
  },
};

function modelEntry(m) {
  const entry = {};
  if (m.context > 0) entry.contextWindow = m.context;
  // Dela rejects a model whose output limit is not below its context window
  if (m.output > 0 && !(m.context > 0 && m.output >= m.context)) entry.maxOutputTokens = m.output;
  if (m.images === true) entry.vision = true;
  const efforts = (m.efforts || []).filter((level) => DELA_EFFORTS.indexOf(level) >= 0);
  if (efforts.length > 0) {
    entry.effortLevels = efforts;
    // Same default as Dela's settings page: medium, or the nearest level above it
    const medium = DELA_EFFORTS.indexOf("medium");
    entry.effort = efforts.find((level) => DELA_EFFORTS.indexOf(level) >= medium) || efforts[efforts.length - 1];
  }
  return entry;
}

export function connect({ gateway, models }) {
  const entries = {};
  for (const m of models) entries[m.id] = modelEntry(m);
  return {
    providers: {
      novadesk: {
        name: "NovaDesk",
        baseUrl: gateway.v1,
        apiKey: gateway.key,
        enabled: true,
        models: entries,
      },
    },
  };
}
