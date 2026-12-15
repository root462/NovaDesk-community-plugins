// Validate public settings before the bridge performs any durable mutation.
// Errors deliberately contain field paths and fixed codes, never option values.
import { isPlainObject as record } from "./utils.mjs";

const botId = (value) => typeof value === "string" && /^agt-[a-zA-Z0-9-]+$/.test(value);
const slugId = (value) => typeof value === "string" && /^[a-z0-9][a-z0-9-]*$/.test(value);
const nonempty = (value) =>
  typeof value === "string" && value.trim().length > 0 && !/[\r\n\0]/.test(value);
const names = (value) =>
  Array.isArray(value) &&
  value.every((item) => nonempty(item) && item.trim() === item) &&
  new Set(value).size === value.length;

const RESERVED_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const ALLOWED_OPTION_KEYS = new Set([
  "cli",
  "servicePort",
  "connectionName",
  "syncLibraryMcp",
  "syncPluginTools",
  "mcpToolsSlug",
  "mcpToolsName",
  "mcpPrefix",
  "intervalMs",
  "dryRun",
  "botPlansCatalog",
  "botPlans",
  "planTrial",
  "botInstructions",
  "pausedModels",
  "modelGuards",
  "connectionSlug",
  "syncConnection",
  "syncAgentModels",
  "syncMcp",
  "syncSkills",
  "syncInstructions",
  "syncSubagents",
  "prune",
  "onDisconnect",
  "targetAgents",
  "subagentNames",
  "modelScope",
  "botModels",
  "accountConnectors",
  "accountResolutions",
  "mcpScope",
  "skillsScope",
  "resourceAssignments",
  "modelCapabilityRefs",
  "officialProviders",
]);
const BOOLEAN_FIELDS = [
  "syncConnection",
  "syncAgentModels",
  "syncMcp",
  "syncSkills",
  "syncInstructions",
  "syncSubagents",
  "syncLibraryMcp",
  "syncPluginTools",
  "prune",
];
const STRING_FIELDS = [
  "cli",
  "connectionSlug",
  "connectionName",
  "mcpPrefix",
  "mcpToolsSlug",
  "mcpToolsName",
];

const validPlan = (plan) =>
  record(plan) &&
  !Object.keys(plan).some(
    (k) => !["name", "model", "mcp", "skills", "instructions"].includes(k),
  ) &&
  (plan.name === undefined || nonempty(plan.name)) &&
  (plan.model === undefined || nonempty(plan.model)) &&
  !["mcp", "skills"].some((k) => plan[k] !== undefined && !names(plan[k])) &&
  (plan.instructions === undefined ||
    (typeof plan.instructions === "string" && plan.instructions.length <= 100000));

export function validateOptions(options) {
  const errors = [];
  const fail = (field, code) => errors.push({ field, code });
  if (!record(options)) return [{ field: "options", code: "object-required" }];

  for (const key of Object.keys(options)) {
    if (RESERVED_KEYS.has(key)) {
      fail("options", "reserved-key");
    } else if (!ALLOWED_OPTION_KEYS.has(key)) {
      fail(key, "unknown-option");
    }
  }

  for (const field of BOOLEAN_FIELDS) {
    if (options[field] !== undefined && typeof options[field] !== "boolean") {
      fail(field, "boolean-required");
    }
  }
  if (
    options.dryRun !== undefined &&
    typeof options.dryRun !== "boolean" &&
    options.dryRun !== "true" &&
    options.dryRun !== "false"
  ) {
    fail("dryRun", "boolean-required");
  }
  for (const field of STRING_FIELDS) {
    if (options[field] !== undefined && !nonempty(options[field])) {
      fail(field, "nonempty-string-required");
    } else if (
      ["connectionSlug", "mcpToolsSlug", "mcpPrefix"].includes(field) &&
      options[field] !== undefined &&
      !slugId(options[field])
    ) {
      fail(field, "slug-invalid");
    }
  }
  if (options.mcpScope !== undefined && !["global", "agents"].includes(options.mcpScope)) {
    fail("mcpScope", "scope-invalid");
  }
  if (
    options.skillsScope !== undefined &&
    !["global", "agents"].includes(options.skillsScope) &&
    !botId(options.skillsScope)
  ) {
    fail("skillsScope", "scope-invalid");
  }
  if (options.onDisconnect !== undefined && !["keep", "remove"].includes(options.onDisconnect)) {
    fail("onDisconnect", "enum-invalid");
  }
  if (
    options.intervalMs !== undefined &&
    (!Number.isSafeInteger(options.intervalMs) || options.intervalMs < 1000)
  ) {
    fail("intervalMs", "interval-invalid");
  }
  if (
    options.targetAgents !== undefined &&
    (!Array.isArray(options.targetAgents) ||
      !options.targetAgents.every(botId) ||
      new Set(options.targetAgents).size !== options.targetAgents.length)
  ) {
    fail("targetAgents", "bot-list-invalid");
  }
  for (const field of ["subagentNames", "officialProviders"]) {
    if (options[field] !== undefined && !names(options[field])) {
      fail(field, "name-list-invalid");
    }
  }
  if (options.modelCapabilityRefs !== undefined) {
    if (!record(options.modelCapabilityRefs)) {
      fail("modelCapabilityRefs", "object-required");
    } else if (
      Object.entries(options.modelCapabilityRefs).some(
        ([key, value]) =>
          !nonempty(key) ||
          /[,=\s]/.test(key) ||
          RESERVED_KEYS.has(key) ||
          (value !== null && (!nonempty(value) || !/^[^,=\s]+\/[^,=\s]+$/.test(value))),
      )
    ) {
      fail("modelCapabilityRefs", "reference-invalid");
    }
  }
  if (
    options.servicePort !== undefined &&
    (!Number.isInteger(options.servicePort) ||
      options.servicePort < 1024 ||
      options.servicePort > 65535)
  ) {
    fail("servicePort", "port-invalid");
  }
  if (options.modelScope !== undefined && !["global", "agents"].includes(options.modelScope)) {
    fail("modelScope", "scope-invalid");
  }
  if (
    options.botModels !== undefined &&
    (!record(options.botModels) ||
      Object.entries(options.botModels).some(([id, model]) => !botId(id) || !nonempty(model)))
  ) {
    fail("botModels", "model-assignment-invalid");
  }

  if (options.accountConnectors !== undefined) {
    if (!record(options.accountConnectors)) {
      fail("accountConnectors", "object-required");
    } else {
      for (const [id, toolkits] of Object.entries(options.accountConnectors)) {
        if (!botId(id) || !record(toolkits)) {
          fail("accountConnectors", "assignment-invalid");
          continue;
        }
        for (const [slug, policy] of Object.entries(toolkits)) {
          const invalidPolicy =
            RESERVED_KEYS.has(slug) ||
            !/^[a-zA-Z0-9_-]+$/.test(slug) ||
            !record(policy) ||
            Object.keys(policy).some((k) => RESERVED_KEYS.has(k) || !["allow", "deny"].includes(k)) ||
            !names(policy.allow) ||
            !policy.allow.length ||
            (policy.deny !== undefined && !names(policy.deny)) ||
            [...policy.allow, ...(policy.deny ?? [])].some(
              (tool) => !/^[A-Za-z0-9_.:-]+$/.test(tool),
            );
          if (invalidPolicy) fail("accountConnectors", "policy-invalid");
        }
      }
    }
  }

  if (options.accountResolutions !== undefined) {
    const validPolicy = (p) =>
      p === null ||
      (record(p) &&
        !Object.keys(p).some((k) => RESERVED_KEYS.has(k) || !["allow", "deny"].includes(k)) &&
        names(p.allow) &&
        (p.deny === undefined || names(p.deny)) &&
        ![...p.allow, ...(p.deny ?? [])].some((tool) => !/^[A-Za-z0-9_.:-]+$/.test(tool)));
    if (!record(options.accountResolutions)) {
      fail("accountResolutions", "object-required");
    } else {
      for (const [id, rows] of Object.entries(options.accountResolutions)) {
        if (!botId(id) || !record(rows)) {
          fail("accountResolutions", "assignment-invalid");
          continue;
        }
        for (const [slug, value] of Object.entries(rows)) {
          const invalidResolution =
            !/^[A-Za-z0-9_-]+$/.test(slug) ||
            RESERVED_KEYS.has(slug) ||
            !record(value) ||
            Object.keys(value).some(
              (k) => RESERVED_KEYS.has(k) || !["mode", "revision", "actual"].includes(k),
            ) ||
            !["keep", "reapply"].includes(value.mode) ||
            typeof value.revision !== "string" ||
            !/^[a-f0-9]{64}$/.test(value.revision) ||
            !validPolicy(value.actual);
          if (invalidResolution) fail("accountResolutions", "resolution-invalid");
        }
      }
    }
  }

  if (options.resourceAssignments !== undefined) {
    if (!record(options.resourceAssignments)) {
      fail("resourceAssignments", "object-required");
    } else {
      for (const [id, assignment] of Object.entries(options.resourceAssignments)) {
        // Do not echo an untrusted identifier in a diagnostic field path.
        if (!botId(id)) {
          fail("resourceAssignments", "bot-id-invalid");
          continue;
        }
        if (!record(assignment)) {
          fail(`resourceAssignments.${id}`, "object-required");
          continue;
        }
        for (const key of Object.keys(assignment)) {
          if (!["mcp", "skills"].includes(key)) {
            fail(`resourceAssignments.${id}`, "unknown-resource-type");
          } else if (!names(assignment[key])) {
            fail(`resourceAssignments.${id}.${key}`, "name-list-invalid");
          }
        }
      }
    }
  }

  for (const field of ["botPlansCatalog", "botPlans", "botInstructions"]) {
    if (options[field] !== undefined && !record(options[field])) {
      fail(field, "object-required");
    }
  }
  for (const [name, plan] of Object.entries(
    record(options.botPlansCatalog) ? options.botPlansCatalog : {},
  )) {
    if (
      !/^[a-zA-Z0-9_-]{1,64}$/.test(name) ||
      RESERVED_KEYS.has(name) ||
      !record(plan) ||
      !validPlan(plan)
    ) {
      fail("botPlansCatalog", "plan-invalid");
    }
  }
  for (const [id, name] of Object.entries(record(options.botPlans) ? options.botPlans : {})) {
    if (
      !botId(id) ||
      typeof name !== "string" ||
      !Object.hasOwn(options.botPlansCatalog ?? {}, name)
    ) {
      fail("botPlans", "plan-assignment-invalid");
    }
  }
  for (const [id, text] of Object.entries(
    record(options.botInstructions) ? options.botInstructions : {},
  )) {
    if (!botId(id) || typeof text !== "string" || text.length > 100000) {
      fail("botInstructions", "instructions-invalid");
    }
  }

  const trial = options.planTrial;
  if (
    trial != null &&
    (!record(trial) ||
      Object.keys(trial).some((key) => !["planId", "botId", "candidate"].includes(key)) ||
      !botId(trial.botId) ||
      typeof trial.planId !== "string" ||
      !Object.hasOwn(options.botPlansCatalog ?? {}, trial.planId) ||
      options.botPlans?.[trial.botId] !== trial.planId ||
      !validPlan(trial.candidate))
  ) {
    fail("planTrial", "trial-invalid");
  }

  if (
    options.pausedModels !== undefined &&
    (!Array.isArray(options.pausedModels) || !options.pausedModels.every(botId))
  ) {
    fail("pausedModels", "bot-list-invalid");
  }
  if (
    options.modelGuards !== undefined &&
    (!record(options.modelGuards) ||
      Object.entries(options.modelGuards).some(
        ([id, row]) =>
          !botId(id) ||
          !record(row) ||
          Object.keys(row).some((k) => RESERVED_KEYS.has(k) || !["revision", "model"].includes(k)) ||
          typeof row.revision !== "string" ||
          !/^[a-f0-9]{64}$/.test(row.revision) ||
          !nonempty(row.model),
      ))
  ) {
    fail("modelGuards", "guard-invalid");
  }
  return errors;
}
