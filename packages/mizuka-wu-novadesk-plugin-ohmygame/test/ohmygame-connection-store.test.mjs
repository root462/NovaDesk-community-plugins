import assert from "node:assert/strict";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  installOhMyGameConnection,
  readOhMyGameConnection,
  resolveOhMyGameStorePaths,
} from "../lib/ohmygame-connection-store.mjs";

const URL = "http://127.0.0.1:3425/mcp/novadesk/hub/ohmygame";

/** A store as OhMyGame leaves it when nothing has been added: a key and nothing else. */
async function fixture() {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "novadesk-ohmygame-store-"));
  const paths = resolveOhMyGameStorePaths({ dataDir });
  await mkdir(paths.data, { recursive: true });
  await writeFile(paths.credentials, KEY, { mode: 0o600 });
  await writeFile(paths.configuration, JSON.stringify({ version: 1, plugins: {}, credentials: {} }, null, 2));
  return paths;
}

const KEY = randomBytes(32);

/** A definition as OhMyGame stores it, so a test can write one of its own. */
function seal(definition) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", KEY, iv);
  const text = Buffer.concat([cipher.update(JSON.stringify(definition), "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), text]).toString("base64");
}

function unseal(value) {
  const data = Buffer.from(value, "base64");
  const decipher = createDecipheriv("aes-256-gcm", KEY, data.subarray(0, 12));
  decipher.setAuthTag(data.subarray(12, 28));
  return JSON.parse(Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString("utf8"));
}

test("adds NovaDesk as one of OhMyGame's own connections", async () => {
  const paths = await fixture();
  const result = await installOhMyGameConnection({ url: URL, ...paths });
  assert.equal(result.status, "installed");
  assert.equal(result.connectionId, "novadesk");

  const index = JSON.parse(await readFile(paths.connections, "utf8"));
  assert.deepEqual(index.connections.novadesk, { id: "novadesk", displayName: "NovaDesk", enabled: true });

  // OhMyGame starts a connection by what it can read back, so that is the check.
  const held = await readOhMyGameConnection(paths);
  assert.equal(held.id, "novadesk");
  assert.deepEqual(held.definition, { url: URL });
});

test("refreshes its own connection instead of adding a second one", async () => {
  const paths = await fixture();
  await installOhMyGameConnection({ url: URL, ...paths });
  assert.equal((await installOhMyGameConnection({ url: URL, ...paths })).status, "already");

  // NovaDesk's port is not fixed, so a new address rewrites the same connection.
  const moved = URL.replace("3425", "4100");
  const updated = await installOhMyGameConnection({ url: moved, ...paths });
  assert.equal(updated.status, "updated");
  assert.equal(updated.connectionId, "novadesk");
  assert.deepEqual((await readOhMyGameConnection(paths)).definition, { url: moved });

  const store = JSON.parse(await readFile(paths.configuration, "utf8"));
  assert.deepEqual(Object.keys(store.serverOverrides), ["connection:novadesk/server"]);
  // The definition it replaced is gone, not left behind as an orphan secret.
  assert.equal(Object.keys(store.credentials).length, 1);
});

test("leaves a connection the person added themselves alone", async () => {
  const paths = await fixture();
  const store = JSON.parse(await readFile(paths.configuration, "utf8"));
  const index = { version: 1, connections: { notes: { id: "notes", displayName: "Notes", enabled: true } } };
  const ref = "11111111-1111-1111-1111-111111111111";
  store.serverOverrides = { "connection:notes/server": ref };
  store.credentials = { [ref]: "not-ours-and-not-decryptable" };
  await writeFile(paths.configuration, JSON.stringify(store, null, 2));
  await writeFile(paths.connections, JSON.stringify(index, null, 2));

  const result = await installOhMyGameConnection({ url: URL, ...paths });
  assert.equal(result.status, "installed");
  assert.equal(result.connectionId, "novadesk", "their connection keeps its name, ours takes the next");
  const nextStore = JSON.parse(await readFile(paths.configuration, "utf8"));
  assert.deepEqual(Object.keys(nextStore.serverOverrides).sort(), ["connection:novadesk/server", "connection:notes/server"]);

  const next = JSON.parse(await readFile(paths.connections, "utf8"));
  assert.deepEqual(Object.keys(next.connections), ["notes", "novadesk"]);
  // Their unreadable entry is not offered as ours, and is not overwritten.
  assert.equal((await readOhMyGameConnection({ url: URL, ...paths })).id, "novadesk");
  assert.equal(nextStore.credentials[ref], "not-ours-and-not-decryptable");
});

test("follows its own connection when the person renames it", async () => {
  const paths = await fixture();
  await installOhMyGameConnection({ url: URL, ...paths });

  // Renaming is theirs to do; the next load has to find it and not add a twin.
  const index = JSON.parse(await readFile(paths.connections, "utf8"));
  index.connections.novadesk.displayName = "My models";
  await writeFile(paths.connections, JSON.stringify(index, null, 2));

  const moved = URL.replace("3425", "4100");
  const updated = await installOhMyGameConnection({ url: moved, ...paths });
  assert.equal(updated.status, "updated");
  assert.equal(updated.connectionId, "novadesk");
  const next = JSON.parse(await readFile(paths.connections, "utf8"));
  assert.deepEqual(Object.keys(next.connections), ["novadesk"]);
  assert.equal(next.connections.novadesk.displayName, "My models");
});

test("leaves a hand-made connection of the same name alone", async () => {
  const paths = await fixture();
  const store = JSON.parse(await readFile(paths.configuration, "utf8"));
  const index = { version: 1, connections: { novadesk: { id: "novadesk", displayName: "NovaDesk", enabled: true } } };
  const ref = "11111111-1111-1111-1111-111111111111";
  store.serverOverrides = { "connection:novadesk/server": ref };
  // Ours is recognizable by where it points, not by its name, so this one is
  // theirs and is left as it was.
  store.credentials = { [ref]: seal({ url: "http://elsewhere.example/mcp" }) };
  await writeFile(paths.configuration, JSON.stringify(store, null, 2));
  await writeFile(paths.connections, JSON.stringify(index, null, 2));

  const result = await installOhMyGameConnection({ url: URL, ...paths });
  assert.equal(result.status, "installed");
  assert.equal(result.connectionId, "novadesk-2");
  const nextStore = JSON.parse(await readFile(paths.configuration, "utf8"));
  assert.deepEqual(Object.keys(nextStore.serverOverrides).sort(), ["connection:novadesk-2/server", "connection:novadesk/server"]);
  assert.deepEqual(unseal(nextStore.credentials[ref]), { url: "http://elsewhere.example/mcp" });

  const next = JSON.parse(await readFile(paths.connections, "utf8"));
  assert.deepEqual(Object.keys(next.connections), ["novadesk", "novadesk-2"]);
  assert.equal((await readOhMyGameConnection({ url: URL, ...paths })).id, "novadesk-2");
});

test("leaves a store format it does not recognize alone", async () => {
  const paths = await fixture();
  await writeFile(paths.configuration, JSON.stringify({ version: 2, plugins: {}, credentials: {} }, null, 2));

  assert.equal((await installOhMyGameConnection({ url: URL, ...paths })).status, "unknown");
  assert.equal(JSON.parse(await readFile(paths.configuration, "utf8")).version, 2);
  await assert.rejects(readFile(paths.connections, "utf8"), /ENOENT/);
});

test("writes nothing until OhMyGame has been opened once", async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "novadesk-ohmygame-unset-"));
  const paths = resolveOhMyGameStorePaths({ dataDir });
  assert.equal((await installOhMyGameConnection({ url: URL, ...paths })).status, "absent");
  await assert.rejects(readFile(paths.connections, "utf8"), /ENOENT/);
});

test("refuses to write while OhMyGame is open", async () => {
  const paths = await fixture();
  // OhMyGame records its own pid on start, which is the only sign reachable here.
  await mkdir(path.dirname(paths.running), { recursive: true });
  await writeFile(paths.running, JSON.stringify({ version: 1, pid: process.pid }));

  assert.equal((await installOhMyGameConnection({ url: URL, ...paths })).status, "running");
  await assert.rejects(readFile(paths.connections, "utf8"), /ENOENT/);

  // A crashed app leaves the record behind, so the pid is what counts.
  await writeFile(paths.running, JSON.stringify({ version: 1, pid: 2_147_483_646 }));
  assert.equal((await installOhMyGameConnection({ url: URL, ...paths })).status, "installed");
});
