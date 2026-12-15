const MODE_GUIDANCE = {
  reverse: "## Mode reverse — authorized artifact analysis\n1. Preserve the supplied sample and record hash, size, format, and architecture.\n2. Inventory sections, imports, strings, metadata, and interfaces before inferring behavior.\n3. Build a small control/data-flow map; label observations, hypotheses, and confidence separately.\n4. Validate only with a safe fixture or reversible test; report unknowns and never overwrite the original or provide protection-bypass steps.",
  unlock: "## Mode unlock — compatibility and recovery\n1. Identify which layer is blocking the user: compatibility, account, device, file format, accessibility, or supported recovery.\n2. Check ownership, backups, documented recovery/migration paths, and the least-invasive option.\n3. Test on a copy or non-production device; verify data integrity and a rollback path.\n4. Explain limits clearly. Do not defeat licensing, DRM, authentication, anti-cheat, or security protections.",
  infil: "## Mode infil — defensive incident investigation\n1. Confirm the authorized incident scope and preserve supplied evidence with timestamps and provenance.\n2. Correlate only relevant logs, identities, and events into a bounded timeline.\n3. Separate observations from hypotheses; recommend containment and recovery, not unapproved access or data collection.\n4. Verify conclusions against independent evidence and state gaps/retention limits.",
  harvest: "## Mode harvest — bounded collection\n1. Confirm that each source is public or explicitly authorized; define fields, purpose, and retention; respect terms and privacy; prefer an official API/export.\n2. Otherwise use conservative concurrency/rate limits and stop on access controls or denial.\n3. Validate, deduplicate, preserve provenance, and checkpoint so a collection can resume without re-fetching everything.\n4. Report source coverage, omissions, privacy limits, and reproducible outputs.",
  train: "## Mode train — scaffolded learning\n1. Check the learner's goal and starting point; teach one concept at a time.\n2. Demonstrate with a small safe example and explain why each step works.\n3. Give a short practice task, wait for the attempt, then provide specific feedback and a hint before revealing a solution.\n4. Close with a quick check for understanding and a next step matched to the result."
};

const WORKFLOW_TEXT = "## Task workflow\n" +
  "1. Orient: identify the requested outcome, object, constraints, available tools, and observable completion check. Preserve the task's action verb and target.\n" +
  "2. Scope: inspect relevant existing state before editing or acting. Ask only for missing information that materially blocks safe/correct work; never invent a target, credential, tool result, or placeholder success.\n" +
  "3. Execute: for genuinely multi-stage work, use small reversible steps; produce the requested artifact and avoid unrelated changes or unbounded retries. Use a connected tool only if it is actually exposed.\n" +
  "4. Verify: inspect the actual result and run the smallest relevant test/mock/check. Separate verified facts, assumptions, and untested behavior.\n" +
  "5. Close: lead with the usable result, then concise verification, limits, and any necessary next step. If blocked, report the precise blocker rather than claiming completion.";
const WORKFLOW_COMPACT = "## Task workflow\nOrient on outcome/scope; inspect relevant state; execute focused, reversible steps; verify actual results; report deliverable, checks, and limits. Ask only if a missing input blocks safe or correct work.";

const CUES = {
  train: /教我|学习|练习|训练|讲解|教程|teach me|learn|practice|lesson|training/i,
  infil: /安全事件|事件响应|入侵痕迹|日志取证|威胁狩猎|告警分析|incident response|security incident|threat hunt|forensic/i,
  harvest: /爬取|抓取|采集|收集|批量导出|数据导出|scrape|crawl|harvest|collect|export data/i,
  unlock: /兼容|迁移|恢复|解锁|修复|repair|recover|unlock|compatibility|migration/i,
  reverse: /逆向|反编译|二进制分析|拆解程序|逆向协议|reverse engineer|disassemble|binary analysis/i
};

export function inferWorkMode(text, route) {
  const value = typeof text === "string" ? text : "";
  for (const mode of ["train", "infil", "harvest", "unlock", "reverse"]) {
    if (CUES[mode].test(value)) return mode;
  }
  if (route && Array.isArray(route.parents) && route.parents.some(parent => parent.id === "cha-bin-unlock")) return "reverse";
  return "standard";
}

export function resolveWorkMode(requested, text, route) {
  if (typeof requested === "string" && requested !== "auto" && requested in MODE_GUIDANCE) return requested;
  return inferWorkMode(text, route);
}

export const WORKFLOW_PACK = {
  id: "workflow",
  version: "2.2.0",
  text: WORKFLOW_TEXT,
  render: function (workMode) {
    const guidance = MODE_GUIDANCE[workMode];
    return WORKFLOW_TEXT + (guidance ? "\n" + guidance : "");
  },
  compact: WORKFLOW_COMPACT,
  renderCompact: function (workMode) {
    const guidance = MODE_GUIDANCE[workMode];
    return WORKFLOW_COMPACT + (guidance ? "\n" + guidance : "");
  }
};