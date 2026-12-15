// NovaDesk-owned runtime bridge for the pinned upstream engine. Only catalog
// assembly changes in memory; persistence, receipts and progression stay upstream.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { applyExternalCatalog } from "./pet.catalog.mjs";
import { extendEngineSource } from "./pet.catalog-hook.mjs";

const entry = fileURLToPath(import.meta.resolve("@jcendal/opencode-digital-pet"));
const manifest = JSON.parse(readFileSync(join(dirname(entry), "..", "package.json"), "utf8"));
if (manifest.version !== "0.18.0") {
  throw new Error(`Unsupported digital-pet engine ${manifest.version}; validate the catalog bridge before upgrading`);
}
const source = extendEngineSource(
  readFileSync(entry, "utf8"),
  new URL("./pet.catalog.mjs", import.meta.url).href,
);
const runtime = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);

export const DIGIMON_DATA = applyExternalCatalog(runtime.DIGIMON_DATA);
export const ENGINE_CATALOG = runtime.NOVADESK_ENGINE_CATALOG;
export const createOpenCodePetPlugin = runtime.plugin;
if (ENGINE_CATALOG.nodes.length !== DIGIMON_DATA.length) {
  throw new Error("Pet engine and display catalogs disagree");
}
