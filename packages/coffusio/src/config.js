export const DEFAULT_OPTIONS = {
  enabled: true,
  profile: "standard",
  channel: "auto",
  workMode: "auto",
  activationMode: "always",
  activationAliases: ["cold coffee"],
  deactivationAliases: ["冷咖啡关闭", "coldcoffee off"],
  activationHistoryTurns: 40,
  activationSessionTtlMs: 1800000,
  activationMaxSessions: 1000,
  modelProfiles: {},
  modelSeats: {},
  modelAllowlist: [],
  agentAllowlist: [],
  enabledPacks: ["core", "activation", "workflow", "router", "skills", "tooling", "output", "seats"],
  maxLeafSkills: 4,
  maxInstructionChars: 5000,
  debug: false
};

const KNOWN_PACKS = ["core", "activation", "workflow", "router", "skills", "tooling", "output", "seats"];
const KNOWN_PROFILES = ["standard", "focus", "deep", "max", "builder", "research", "creative"];
const KNOWN_SEATS = ["codex", "claude", "grok", "deepseek", "glm53", "gemini", "doubao", "workbuddy", "cursor", "mimo", "kimi"];
const KNOWN_CHANNELS = ["auto", "binary", "game", "network", "api", "cloud", "lab", "writing", "build", "research"];
const WORK_MODE_ALIASES = {
  auto: "auto",
  reverse: "reverse",
  reconstruct: "reverse",
  unlock: "unlock",
  compatibility: "unlock",
  infil: "infil",
  investigate: "infil",
  harvest: "harvest",
  collection: "harvest",
  train: "train",
  training: "train"
};

function stringList(value, fallback) {
  if (!Array.isArray(value)) return fallback.slice();
  const result = [];
  for (let i = 0; i < value.length; i += 1) {
    if (typeof value[i] === "string" && value[i].trim()) result.push(value[i].trim());
  }
  return result;
}

function packList(value) {
  const requested = stringList(value, DEFAULT_OPTIONS.enabledPacks);
  const result = [];
  for (let i = 0; i < requested.length; i += 1) {
    if (KNOWN_PACKS.indexOf(requested[i]) !== -1 && result.indexOf(requested[i]) === -1) {
      result.push(requested[i]);
    }
  }
  return result;
}

function profileMap(value) {
  const result = Object.create(null);
  if (!value || typeof value !== "object" || Array.isArray(value)) return result;
  for (const [model, profile] of Object.entries(value)) {
    const key = model.trim().toLowerCase();
    const normalizedProfile = typeof profile === "string" ? profile.trim().toLowerCase() : "";
    if (key && ["__proto__", "constructor", "prototype"].indexOf(key) === -1 && KNOWN_PROFILES.indexOf(normalizedProfile) !== -1) {
      result[key] = normalizedProfile;
    }
  }
  return result;
}

function seatMap(value) {
  const result = Object.create(null);
  if (!value || typeof value !== "object" || Array.isArray(value)) return result;
  for (const [model, seat] of Object.entries(value)) {
    const key = model.trim().toLowerCase();
    const normalizedSeat = typeof seat === "string" ? seat.trim().toLowerCase() : "";
    if (key && ["__proto__", "constructor", "prototype"].indexOf(key) === -1 && KNOWN_SEATS.indexOf(normalizedSeat) !== -1) {
      result[key] = normalizedSeat;
    }
  }
  return result;
}

function boundedInteger(value, fallback, min, max) {
  if (typeof value !== "number" || !Number.isFinite(value)) value = fallback;
  return Math.max(min, Math.min(max, Math.floor(value)));
}

export function normalizeOptions(input) {
  const source = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const mode = ["manual", "conversation", "session"].indexOf(source.activationMode) !== -1 ? source.activationMode : "always";
  const requestedProfile = typeof source.profile === "string" ? source.profile.toLowerCase() : "standard";
  const normalizedRequestedProfile = requestedProfile === "focused" ? "focus" : requestedProfile;
  const profile = KNOWN_PROFILES.indexOf(normalizedRequestedProfile) !== -1 ? normalizedRequestedProfile : "standard";
  const requestedChannel = typeof source.channel === "string" ? source.channel.toLowerCase() : "auto";
  const channel = KNOWN_CHANNELS.indexOf(requestedChannel) !== -1 ? requestedChannel : "auto";
  const requestedWorkMode = typeof source.workMode === "string" ? source.workMode.toLowerCase() : "auto";
  const workMode = WORK_MODE_ALIASES[requestedWorkMode] || "auto";
  let maxLeafSkills = source.maxLeafSkills;
  if (typeof maxLeafSkills !== "number" || maxLeafSkills !== maxLeafSkills) maxLeafSkills = DEFAULT_OPTIONS.maxLeafSkills;
  maxLeafSkills = Math.max(1, Math.min(8, Math.floor(maxLeafSkills)));
  let maxChars = source.maxInstructionChars;
  if (typeof maxChars !== "number" || maxChars !== maxChars) maxChars = DEFAULT_OPTIONS.maxInstructionChars;
  maxChars = Math.max(1200, Math.min(16000, Math.floor(maxChars)));
  const activationHistoryTurns = boundedInteger(source.activationHistoryTurns, DEFAULT_OPTIONS.activationHistoryTurns, 1, 200);
  const activationSessionTtlMs = boundedInteger(source.activationSessionTtlMs, DEFAULT_OPTIONS.activationSessionTtlMs, 60000, 86400000);
  const activationMaxSessions = boundedInteger(source.activationMaxSessions, DEFAULT_OPTIONS.activationMaxSessions, 50, 10000);

  return {
    enabled: source.enabled !== false,
    profile: profile,
    channel: channel,
    workMode: workMode,
    activationMode: mode,
    activationAliases: stringList(source.activationAliases, DEFAULT_OPTIONS.activationAliases),
    deactivationAliases: stringList(source.deactivationAliases, DEFAULT_OPTIONS.deactivationAliases),
    activationHistoryTurns: activationHistoryTurns,
    activationSessionTtlMs: activationSessionTtlMs,
    activationMaxSessions: activationMaxSessions,
    modelProfiles: profileMap(source.modelProfiles),
    modelSeats: seatMap(source.modelSeats),
    modelAllowlist: stringList(source.modelAllowlist, []),
    agentAllowlist: stringList(source.agentAllowlist, []),
    enabledPacks: packList(source.enabledPacks),
    maxLeafSkills: maxLeafSkills,
    maxInstructionChars: maxChars,
    debug: source.debug === true
  };
}

export function isAllowedByList(list, value) {
  if (!list || list.length === 0) return true;
  if (typeof value !== "string" || !value) return false;
  const candidate = value.toLowerCase();
  for (let i = 0; i < list.length; i += 1) {
    if (list[i].toLowerCase() === candidate) return true;
  }
  return false;
}

export function isActivationMessage(text, aliases) {
  if (typeof text !== "string") return false;
  const candidate = text.trim().toLowerCase();
  if (candidate === "冷咖啡") return true;
  for (let i = 0; i < aliases.length; i += 1) {
    if (candidate === aliases[i].trim().toLowerCase()) return true;
  }
  return false;
}

export function isDeactivationMessage(text, aliases) {
  if (typeof text !== "string") return false;
  const candidate = text.trim().toLowerCase();
  for (let i = 0; i < aliases.length; i += 1) {
    if (candidate === aliases[i].trim().toLowerCase()) return true;
  }
  return false;
}
