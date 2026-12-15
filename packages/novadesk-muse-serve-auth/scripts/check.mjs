#!/usr/bin/env bun
/**
 * Hook check stub (NovaDesk community style: `bun scripts/check.mjs`).
 *
 * Loads the plugin shape exactly as NovaDesk would and reports missing
 * hooks. Run with Bun — plain node cannot import the TypeScript entry.
 * Usage: bun scripts/check.mjs
 */
import { MuseAuthPlugin } from "../src/index.ts";

const required = [
  ["config", (h) => typeof h.config === "function"],
  ["auth", (h) => typeof h.auth === "object" && h.auth !== null],
  ["auth.provider", (h) => h.auth?.provider === "muse"],
  ["auth.methods", (h) => Array.isArray(h.auth?.methods) && h.auth.methods.length > 0],
  ["auth.loader", (h) => typeof h.auth?.loader === "function"],
  ["auth.usage", (h) => typeof h.auth?.usage === "function"],
  ["auth.refresh", (h) => typeof h.auth?.refresh === "function"],
  ["provider.models", (h) => typeof h.provider?.models === "function"],
  ["chat.headers", (h) => typeof h["chat.headers"] === "function"],
];

const hooks = await MuseAuthPlugin({}, {});
const missing = [];
for (const [name, check] of required) {
  let ok = false;
  try {
    ok = check(hooks);
  } catch {
    ok = false;
  }
  console.log(`${ok ? "ok  " : "MISS"} ${name}`);
  if (!ok) missing.push(name);
}

// provider.models must return the visible (non-contributor) models.
const models = await hooks.provider.models("muse", { auth: {} });
console.log(`ok   provider.models returned ${models.length} visible model(s)`);
if (!models.some((m) => m.id === "muse-spark-1.3")) missing.push("provider.models muse-spark-1.3");
if (models.some((m) => String(m.id).endsWith("-contributor"))) {
  missing.push("provider.models must hide -contributor models by default");
}

if (missing.length > 0) {
  console.error(`\ncheck FAILED: ${missing.join(", ")}`);
  process.exit(1);
}
console.log("\ncheck passed");
