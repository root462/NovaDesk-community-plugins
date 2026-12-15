import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { POLICY_LEVELS } from "./policy.mjs";

export function spaceSettingsPath(env = process.env) {
  if (env.NOVADESK_SPACE_CONFIG) return env.NOVADESK_SPACE_CONFIG;
  const configHome = env.XDG_CONFIG_HOME || join(env.HOME || homedir(), ".config");
  return join(configHome, "novadesk", "novadesk-space.json");
}

function validate(settings) {
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) {
    throw new Error("NovaDesk Space settings must be a JSON object");
  }
  const selectedSpaceId = settings.selectedSpaceId ?? "";
  const access = settings.access ?? "read";
  if (typeof selectedSpaceId !== "string" || selectedSpaceId.length > 256) {
    throw new Error("NovaDesk Space selectedSpaceId must be a string of at most 256 characters");
  }
  if (!POLICY_LEVELS.includes(access)) {
    throw new Error(`Invalid NovaDesk Space access level: ${access}`);
  }
  return { selectedSpaceId, access };
}

export async function loadSpaceSettings(path = spaceSettingsPath()) {
  try {
    return validate(JSON.parse(await readFile(path, "utf8")));
  } catch (error) {
    if (error.code === "ENOENT") return { selectedSpaceId: "", access: "read" };
    throw new Error(`Cannot load NovaDesk Space settings from ${path}: ${error.message}`, { cause: error });
  }
}

export async function saveSpaceSettings(path, settings) {
  const clean = validate(settings);
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = join(dirname(path), `.novadesk-space.${randomBytes(6).toString("hex")}.tmp`);
  try {
    await writeFile(temporary, `${JSON.stringify(clean, null, 2)}\n`, { mode: 0o600, flag: "wx" });
    await rename(temporary, path);
  } finally {
    // rename removes the temporary name; an early failure must not leave settings behind.
    await unlink(temporary).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
  }
  return clean;
}
