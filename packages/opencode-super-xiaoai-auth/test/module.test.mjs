import { describe, expect, test } from "bun:test";

// Bun tolerates duplicate top-level declarations, Node does not. The plugin
// advertises OpenCode compatibility, which runs on Node, so loading it there
// has to stay clean — a duplicated helper shipped silently once already.
describe("module hygiene", () => {
  test("index.mjs parses under Node, not just Bun", async () => {
    const proc = Bun.spawn(
      [
        "node",
        "--input-type=module",
        "-e",
        `await import(${JSON.stringify(import.meta.resolve("../index.mjs"))})`,
      ],
      { stdout: "pipe", stderr: "pipe" },
    );
    const code = await proc.exited;
    const err = await new Response(proc.stderr).text();
    expect(err).not.toContain("SyntaxError");
    expect(code).toBe(0);
  });

  test("the module exports one plugin and nothing else callable", async () => {
    const mod = await import("../index.mjs");
    const callable = Object.entries(mod)
      .filter(([, v]) => typeof v === "function")
      .map(([k]) => k)
      .sort();
    // novadesk invokes every exported function as a plugin; helpers must stay
    // inside _internal or they would be run as a second provider.
    expect(callable).toEqual(["SuperXiaoaiPlugin", "default"]);
  });
});
