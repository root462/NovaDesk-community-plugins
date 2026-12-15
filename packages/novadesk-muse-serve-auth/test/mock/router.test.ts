import { describe, test, expect } from "bun:test";
import catalog from "../../src/models/models.json";
import { routeForTask } from "../../src/router/codex.ts";
import type { ModelCatalog } from "../../src/types.ts";

const typed = catalog as unknown as ModelCatalog;

describe("Codex-first routing", () => {
  test("routine edits route to Spark", () => {
    expect(routeForTask("edit", typed).model).toBe("muse-spark-1.3");
    expect(routeForTask("default", typed).model).toBe("muse-spark-1.3");
  });

  test("planning and refactoring route to Wonder", () => {
    expect(routeForTask("plan", typed).model).toBe("muse-wonder-1.0");
    expect(routeForTask("refactor", typed).model).toBe("muse-wonder-1.0");
  });

  test("effort mapping", () => {
    expect(routeForTask("edit", typed, "high").effort).toBe("high");
    expect(routeForTask("edit", typed, "low").effort).toBe("low");
    expect(routeForTask("edit", typed).effort).toBe("medium");
  });

  test("falls back to a visible Spark model when Wonder is unavailable", () => {
    const withoutWonder: ModelCatalog = {
      ...typed,
      models: typed.models.filter((m) => m.id !== "muse-wonder-1.0"),
    };
    const route = routeForTask("plan", withoutWonder);
    expect(route.model).toBe("muse-spark-1.3");
    expect(route.reason).toMatch(/fell back/);
  });
});
