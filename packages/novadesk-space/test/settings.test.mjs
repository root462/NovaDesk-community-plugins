import assert from "node:assert/strict";
import { mkdtemp, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "bun:test";
import { loadSpaceSettings, saveSpaceSettings, spaceSettingsPath } from "../src/settings.mjs";

test("settings default to private read-only and persist only public selection fields", async () => {
  const directory = await mkdtemp(join(tmpdir(), "novadesk-space-settings-"));
  const path = join(directory, "nested", "space.json");
  assert.deepEqual(await loadSpaceSettings(path), { selectedSpaceId: "", access: "read" });
  await saveSpaceSettings(path, { selectedSpaceId: "page_space_test", access: "write", token: "do-not-store" });
  assert.deepEqual(await loadSpaceSettings(path), { selectedSpaceId: "page_space_test", access: "write" });
  assert.equal((await stat(path)).mode & 0o777, 0o600);
  assert.equal(JSON.parse(await readFile(path, "utf8")).token, undefined);
});

test("settings reject invalid access and support an explicit config path", async () => {
  const directory = await mkdtemp(join(tmpdir(), "novadesk-space-settings-"));
  const path = join(directory, "space.json");
  await assert.rejects(saveSpaceSettings(path, { selectedSpaceId: "", access: "admin" }), /Invalid NovaDesk Space access/);
  assert.equal(spaceSettingsPath({ NOVADESK_SPACE_CONFIG: path }), path);
});
