/**
 * Codex-first routing.
 *
 * Models are read from the live directory (src/models/models.json), never
 * hardcoded in the router. Spark is the routine coding model; Wonder is
 * for planning and refactoring. If the preferred model is missing,
 * deprecated, or hidden, the router falls back to the newest visible
 * Spark model instead of failing the request.
 */

import type { CodexTask, ModelCatalog, ModelEntry, ReasoningEffort } from "../types.ts";

export interface CodexRoute {
  model: string;
  task: CodexTask;
  effort: ReasoningEffort;
  /** Why this model was chosen, for diagnostics. */
  reason: string;
}

export const SPARK_MODEL = "muse-spark-1.3";
export const WONDER_MODEL = "muse-wonder-1.0";

export function visibleModels(catalog: ModelCatalog): ModelEntry[] {
  return catalog.models.filter((m) => !m.hidden && !m.deprecated && m.status !== "deprecated");
}

export function findModel(catalog: ModelCatalog, id: string): ModelEntry | undefined {
  return catalog.models.find((m) => m.id === id);
}

export function mapEffort(level: string | undefined): ReasoningEffort {
  switch ((level ?? "medium").toLowerCase()) {
    case "minimal":
    case "low":
      return level === "minimal" ? "minimal" : "low";
    case "high":
    case "xhigh":
    case "max":
      return level === "max" ? "max" : "high";
    case "medium":
    default:
      return "medium";
  }
}

/** Pick a model for a Codex task from the catalog. Pure; no network. */
export function routeForTask(
  task: CodexTask,
  catalog: ModelCatalog,
  effortLevel?: string,
): CodexRoute {
  const effort = mapEffort(effortLevel);
  const preferredId = task === "plan" || task === "refactor" ? WONDER_MODEL : SPARK_MODEL;
  const preferred = findModel(catalog, preferredId);
  if (preferred && !preferred.hidden && !preferred.deprecated && preferred.status !== "deprecated") {
    return {
      model: preferred.id,
      task,
      effort,
      reason:
        task === "plan" || task === "refactor"
          ? "Wonder for planning / refactoring"
          : "Spark for routine code edits",
    };
  }
  const fallback = visibleModels(catalog).find((m) => m.id.startsWith("muse-spark-")) ??
    visibleModels(catalog)[0];
  if (!fallback) throw new Error("muse plugin: no visible model in the model directory");
  return {
    model: fallback.id,
    task,
    effort,
    reason: `Preferred model ${preferredId} unavailable in the directory; fell back to ${fallback.id}`,
  };
}
