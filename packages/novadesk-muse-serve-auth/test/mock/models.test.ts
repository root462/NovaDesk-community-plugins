import { describe, test, expect } from "bun:test";
import catalog from "../../src/models/models.json";
import { validateCatalog, reportDrift, syncFromRemote } from "../../src/models/sync.ts";
import type { ModelCatalog } from "../../src/types.ts";

const typed = catalog as unknown as ModelCatalog;

describe("model directory", () => {
  test("snapshot validates with no issues", () => {
    const result = validateCatalog(typed);
    expect(result.issues).toEqual([]);
    expect(result.ok).toBe(true);
  });

  test("contains Wonder and Spark with the reviewed context/output limits", () => {
    const byId = new Map(typed.models.map((m) => [m.id, m]));
    expect(byId.get("muse-wonder-1.0")?.limit).toEqual({ context: 1007997, output: 128000 });
    expect(byId.get("muse-spark-1.3")?.limit).toEqual({ context: 1048576, output: 65536 });
    expect(byId.get("muse-spark-1.1")).toBeDefined();
  });

  test("contributor variants are hidden by default and marked training-data use", () => {
    const contributors = typed.models.filter((m) => m.id.endsWith("-contributor"));
    expect(contributors.length).toBeGreaterThan(0);
    for (const m of contributors) {
      expect(m.hidden).toBe(true);
      expect(m.trainingDataUse).toBe(true);
    }
    // Spark 1.1 has no contributor variant (per the reviewed plugin).
    expect(typed.models.some((m) => m.id === "muse-spark-1.1-contributor")).toBe(false);
  });

  test("no per-token prices are fabricated", () => {
    for (const m of typed.models) {
      expect(m.cost.input).toBeNull();
      expect(m.cost.output).toBeNull();
    }
  });

  test("drift reporting finds a missing model", () => {
    const drift = reportDrift({ ...typed, models: typed.models.slice(0, 1) });
    expect(drift.missing).toContain("muse-spark-1.3");
  });

  test("sync refuses: no live catalog endpoint is invented", async () => {
    await expect(syncFromRemote()).rejects.toThrow(/no live Meta model catalog endpoint/);
  });
});
