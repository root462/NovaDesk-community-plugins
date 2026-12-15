/**
 * Live model directory — sync stub.
 *
 * There is NO live Meta model catalog endpoint for this API (the
 * reviewed plugin states the same, and no such endpoint is invented
 * here). `models.json` is therefore a snapshot, and this module only
 * validates the snapshot and reports drift against the expected model
 * set. A future CI sync must update `models.json` from Muse CLI /
 * CLIProxyAPI release notes — never from a guessed Meta endpoint.
 */

import type { ModelCatalog } from "../types.ts";

export interface ValidationIssue {
  modelId?: string;
  message: string;
}

export interface ValidationResult {
  ok: boolean;
  issues: ValidationIssue[];
}

export const EXPECTED_MODEL_IDS = [
  "muse-wonder-1.0",
  "muse-wonder-full-1.0",
  "muse-spark-1.3",
  "muse-spark-1.2",
  "muse-spark-1.1",
  "muse-wonder-1.0-contributor",
  "muse-wonder-full-1.0-contributor",
  "muse-spark-1.3-contributor",
  "muse-spark-1.2-contributor",
];

/** Validate a catalog snapshot. Pure; no network. */
export function validateCatalog(catalog: ModelCatalog): ValidationResult {
  const issues: ValidationIssue[] = [];
  const seen = new Set<string>();
  for (const model of catalog.models ?? []) {
    if (!model.id) issues.push({ message: "model entry is missing id" });
    if (seen.has(model.id)) issues.push({ modelId: model.id, message: "duplicate model id" });
    seen.add(model.id);
    if (!(model.limit?.context > 0)) issues.push({ modelId: model.id, message: "limit.context must be > 0" });
    if (!(model.limit?.output > 0)) issues.push({ modelId: model.id, message: "limit.output must be > 0" });
    if (model.limit?.output >= model.limit?.context) {
      issues.push({ modelId: model.id, message: "limit.output must be smaller than limit.context" });
    }
    if (model.id.endsWith("-contributor") && model.hidden !== true) {
      issues.push({ modelId: model.id, message: "-contributor models must be hidden by default" });
    }
    if (model.id.endsWith("-contributor") && model.trainingDataUse !== true) {
      issues.push({ modelId: model.id, message: "-contributor models must be marked trainingDataUse: true" });
    }
    if (!Array.isArray(model.variants) || model.variants.length === 0) {
      issues.push({ modelId: model.id, message: "model must list reasoning variants" });
    }
  }
  for (const expected of EXPECTED_MODEL_IDS) {
    if (!seen.has(expected)) issues.push({ modelId: expected, message: "expected model missing from the directory" });
  }
  for (const id of seen) {
    if (!EXPECTED_MODEL_IDS.includes(id)) issues.push({ modelId: id, message: "unexpected model id in the directory (drift — review before publishing)" });
  }
  return { ok: issues.length === 0, issues };
}

/** Report drift between a snapshot and the expected set. Pure; no network. */
export function reportDrift(catalog: ModelCatalog): { missing: string[]; extra: string[] } {
  const ids = new Set((catalog.models ?? []).map((m) => m.id));
  return {
    missing: EXPECTED_MODEL_IDS.filter((id) => !ids.has(id)),
    extra: [...ids].filter((id) => !EXPECTED_MODEL_IDS.includes(id)),
  };
}

/**
 * Sync stub. Throws by design: there is no live catalog endpoint to
 * call. CI should run `validateCatalog` and, when a new Muse CLI /
 * CLIProxyAPI release adds a model, update models.json by hand (or from
 * that release's notes) and re-run validation.
 */
export async function syncFromRemote(): Promise<never> {
  throw new Error(
    "muse plugin: no live Meta model catalog endpoint exists; sync is manual. Update src/models/models.json from Muse CLI / CLIProxyAPI release notes, then run `bun run models:validate`.",
  );
}
