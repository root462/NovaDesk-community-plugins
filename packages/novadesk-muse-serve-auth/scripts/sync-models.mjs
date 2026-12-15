#!/usr/bin/env bun
/**
 * Model-directory sync stub.
 *
 * Usage:
 *   bun scripts/sync-models.mjs --validate-only   # validate src/models/models.json (CI)
 *
 * There is NO live Meta model catalog endpoint to call. A real sync must
 * update models.json from Muse CLI / CLIProxyAPI release notes, by hand
 * or from those notes in CI — never from a guessed Meta endpoint.
 * `bun scripts/sync-models.mjs` without --validate-only refuses for the
 * same reason.
 */
import catalog from "../src/models/models.json";
import { validateCatalog, reportDrift } from "../src/models/sync.ts";

const args = new Set(process.argv.slice(2));
const result = validateCatalog(catalog);
const drift = reportDrift(catalog);
console.log(`models: ${catalog.models.length}`);
console.log(`missing: ${drift.missing.join(", ") || "none"}`);
console.log(`extra: ${drift.extra.join(", ") || "none"}`);
if (!result.ok) {
  for (const issue of result.issues) console.error(`issue: ${issue.modelId ?? "?"} — ${issue.message}`);
  process.exit(1);
}
if (!args.has("--validate-only")) {
  console.error("sync refused: no live Meta model catalog endpoint exists. Update src/models/models.json from Muse CLI / CLIProxyAPI release notes, then re-run with --validate-only.");
  process.exit(1);
}
console.log("models.json valid");
