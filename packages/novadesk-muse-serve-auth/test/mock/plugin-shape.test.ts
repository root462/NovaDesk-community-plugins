import { describe, test, expect } from "bun:test";
import { MuseAuthPlugin, _internal } from "../../src/index.ts";

describe("plugin shape", () => {
  test("exports the OpenCode v1 plugin shape with all NovaDesk hooks", async () => {
    const hooks: any = await MuseAuthPlugin({}, {});
    expect(typeof hooks.config).toBe("function");
    expect(hooks.auth.provider).toBe("muse");
    expect(Array.isArray(hooks.auth.methods)).toBe(true);
    expect(hooks.auth.methods.length).toBeGreaterThanOrEqual(4);
    expect(typeof hooks.auth.loader).toBe("function");
    expect(typeof hooks.auth.usage).toBe("function");
    expect(typeof hooks.auth.refresh).toBe("function");
    expect(typeof hooks.provider.models).toBe("function");
    expect(typeof hooks["chat.headers"]).toBe("function");
    // No auth.load hook exists in NovaDesk's docs — it must not be exported as one.
    expect(hooks.auth.load).toBeUndefined();
  });

  test("provider.models hides contributor models by default", async () => {
    const hooks: any = await MuseAuthPlugin({}, {});
    const models = await hooks.provider.models("muse", { auth: {} });
    expect(models.some((m: any) => m.id === "muse-spark-1.3")).toBe(true);
    expect(models.some((m: any) => String(m.id).endsWith("-contributor"))).toBe(false);
  });

  test("chat.headers reuses the NovaDesk session id", async () => {
    const hooks: any = await MuseAuthPlugin({}, {});
    const output: any = { headers: {} };
    await hooks["chat.headers"]({ sessionID: "conv-9" }, output);
    expect(output.headers["x-muse-session-id"]).toBe("conv-9");
  });

  test("serve-mode loader refuses without a configured serve endpoint", async () => {
    const hooks: any = await MuseAuthPlugin({}, {});
    await expect(hooks.auth.loader(() => ({ metadata: { mode: "serve" } }))).rejects.toThrow(/serveBaseURL/);
  });

  test("_internal exposes test helpers, and no helper function is exported from the entry", async () => {
    const mod = await import("../../src/index.ts");
    const functionExports = Object.entries(mod).filter(([, v]) => typeof v === "function");
    // Only the plugin function itself.
    expect(functionExports.map(([k]) => k)).toEqual(["MuseAuthPlugin"]);
    expect(typeof _internal.validateCatalog).toBe("function");
  });
});
