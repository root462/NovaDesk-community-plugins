import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/**
 * OhMyGame's own connection store, written the way its daemon writes it.
 *
 * A connection is the only MCP a session gets: OhMyGame filters Pi's own MCP
 * adapter out of the settings it hands a session, and reads no mcp.json. Its
 * daemon is the only thing that normally adds one, and the token that route
 * needs is random per start and sent only over stdin, so nothing outside the
 * app can call it while OhMyGame runs.
 *
 * Everything it stores is readable by its owner: `data/connections.json` holds
 * an index and `data/plugin-configuration.json` holds the server definition
 * under `connection:<id>/server`, encrypted with AES-256-GCM keyed by
 * `data/plugin-credentials.key`, base64 of the iv, the auth tag, the text. That
 * key lives in the person's own private folder, so writing a connection here is
 * the same trust level as the app itself having one.
 *
 * Only while OhMyGame is closed, though: its daemon keeps both files in memory
 * and writes the whole store back on any change, which would drop what landed
 * underneath it.
 */

/** What OhMyGame calls a connection's MCP server, which also never changes. */
const CONNECTION_SERVER = "server";
const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function resolveOhMyGameStorePaths({
  home = os.homedir(),
  dataDir = path.join(home, "Library", "Application Support", "ohmygame"),
} = {}) {
  const root = expandPath(dataDir, home);
  const data = path.join(root, "data");
  return {
    dataDir: root,
    data,
    connections: path.join(data, "connections.json"),
    configuration: path.join(data, "plugin-configuration.json"),
    credentials: path.join(data, "plugin-credentials.key"),
    running: path.join(data, "external-mcp", "app.json"),
  };
}

/**
 * Whether OhMyGame is open. It records its own pid on start and removes the
 * record on quit, and leaves it behind if it crashed, so the pid is checked too.
 */
export async function isOhMyGameRunning(options = {}) {
  const paths = resolveOhMyGameStorePaths(options);
  const record = await readJson(paths.running);
  const pid = typeof record?.pid === "number" ? record.pid : undefined;
  if (pid === undefined) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (cause) {
    return cause?.code === "EPERM";
  }
}

/**
 * Adds NovaDesk's MCP connection to OhMyGame, or refreshes the one it added
 * before. `installed`, `updated` or `already`; `running` while OhMyGame is open
 * and would write the store over this, `absent` before it has been opened, and
 * `unknown` for a store format this does not recognize.
 */
export async function installOhMyGameConnection({
  url,
  displayName = "NovaDesk",
  ...options
} = {}) {
  if (!url) throw new Error("url is required");
  const paths = resolveOhMyGameStorePaths(options);
  if (await isOhMyGameRunning(paths)) return { status: "running", paths };

  // The key is the one file OhMyGame makes just by starting, so it is what says
  // the app has been opened. Both stores wait for a first change, so neither is
  // here yet after an opening that added nothing, and OhMyGame reads an empty
  // one as eagerly as it wrote it.
  const key = await readFile(paths.credentials).catch(() => undefined);
  if (!key) return { status: "absent", paths };
  if (key.length !== 32) throw new Error("Unexpected plugin credential key");

  const index = (await readJson(paths.connections)) ?? { version: 1, connections: {} };
  const store = (await readJson(paths.configuration)) ?? { version: 1, plugins: {}, credentials: {} };
  // OhMyGame reads either file eagerly and throws on a version it does not
  // know, so a future format is left for it rather than written through.
  if (index.version !== 1 || store.version !== 1) return { status: "unknown", paths };
  const connections = index.connections ?? {};
  const existing = findOurs(connections, store, key, url);
  const template = { url };
  if (existing && sameDefinition(store, key, existing, template)) {
    return { status: "already", connectionId: existing, paths };
  }

  // OhMyGame rewrites the whole store on any change, so a half-written pair of
  // files would leave a connection whose definition is missing and break its
  // settings page. The definition goes first; a stray entry of ours alone is
  // read by nothing.
  const id = existing ?? freeId(slug(displayName), connections);
  const next = structuredClone(store);
  next.version = 1;
  next.plugins ??= {};
  next.credentials ??= {};
  next.serverOverrides ??= {};
  const ref = randomUUID();
  const previous = next.serverOverrides[`connection:${id}/${CONNECTION_SERVER}`];
  if (previous) delete next.credentials[previous];
  next.serverOverrides[`connection:${id}/${CONNECTION_SERVER}`] = ref;
  next.credentials[ref] = encrypt(key, JSON.stringify(template));
  await writeJsonAtomic(paths.configuration, next);

  const nextIndex = structuredClone(index);
  nextIndex.version = 1;
  nextIndex.connections ??= {};
  // The name is theirs to change, so a refresh keeps the one it finds.
  const held = nextIndex.connections[id];
  nextIndex.connections[id] = {
    id,
    displayName: held?.displayName ?? displayName,
    enabled: held?.enabled ?? true,
  };
  await writeJsonAtomic(paths.connections, nextIndex);
  return { status: existing ? "updated" : "installed", connectionId: id, paths };
}

/**
 * NovaDesk's connection as OhMyGame will start it: its id, and the definition it
 * resolves to. Found by hub path, since its name is theirs to rename; `url`
 * narrows it to the hub of one gateway.
 */
export async function readOhMyGameConnection({ url, ...options } = {}) {
  const paths = resolveOhMyGameStorePaths(options);
  const [index, store, key] = await Promise.all([
    readJson(paths.connections),
    readJson(paths.configuration),
    readFile(paths.credentials).catch(() => undefined),
  ]);
  if (!index || !store || !key) return undefined;
  for (const [id, record] of Object.entries(index.connections ?? {})) {
    const definition = definitionOf(store, key, id);
    if (!definition) continue;
    if (url === undefined || hubPathOf(definition.url) === hubPathOf(url)) {
      return { id, record, definition };
    }
  }
  return undefined;
}

/**
 * Installs a connection and resolves at once. OhMyGame open is the one case
 * that cannot be settled here — nothing outside the app can tell its daemon to
 * reread, since the token that route needs never reaches this side — so a
 * background timer keeps trying until it closes. Its timers are unref'd, and
 * the promise settles now: novadesk waits on what a plugin's load returns.
 *
 * `log` hears the first outcome and, from the background, the one that lands.
 */
export async function ensureOhMyGameConnection({
  url,
  retryMs = 30_000,
  maxWaitMs = 60 * 60_000,
  log = () => {},
  ...options
} = {}) {
  const attempt = () => installOhMyGameConnection({ url, ...options });
  // novadesk reloads a plugin, and a second wait would write the same store twice,
  // so one address waits once. The wait says nothing twice.
  if (waits.has(url)) return { status: "waiting" };
  const first = await attempt();
  log(first);
  if (first.status === "running") {
    // Said once now, and once when it lands: an app left open all day is not
    // news every half minute.
    log({ status: "waiting", paths: first.paths });
    waits.add(url);
    retryUntilClosed({ url, attempt, retryMs, maxWaitMs, log });
  }
  return first;
}

const waits = new Set();

async function retryUntilClosed({ url, attempt, retryMs, maxWaitMs, log }) {
  const deadline = Date.now() + maxWaitMs;
  try {
    while (Date.now() < deadline) {
      await sleep(retryMs);
      const next = await attempt().catch(() => undefined);
      if (!next || next.status === "running") continue;
      log(next);
      return next;
    }
  } finally {
    waits.delete(url);
  }
}

function sleep(ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref?.();
  });
}

/**
 * The connection NovaDesk added before, if any: the one pointing at this same
 * hub path on some other address. Its name is left out on purpose, since it is
 * theirs to rename, and a hand-made connection of the same name that points
 * somewhere else is theirs to keep.
 */
function findOurs(connections, store, key, url) {
  const path = hubPathOf(url);
  if (!path) return undefined;
  for (const id of Object.keys(connections)) {
    const held = definitionOf(store, key, id);
    if (held?.url && hubPathOf(held.url) === path) return id;
  }
  return undefined;
}

/** A hub's path, which is what stays put when only NovaDesk's address moves. */
function hubPathOf(url) {
  try {
    return new URL(url).pathname;
  } catch {
    return undefined;
  }
}

function definitionOf(store, key, id) {
  const ref = store.serverOverrides?.[`connection:${id}/${CONNECTION_SERVER}`];
  if (!ref) return undefined;
  const text = store.credentials?.[ref];
  if (!text) return undefined;
  try {
    return JSON.parse(decrypt(key, text));
  } catch {
    return undefined;
  }
}

function sameDefinition(store, key, id, template) {
  const held = definitionOf(store, key, id);
  return Boolean(held) && JSON.stringify(held) === JSON.stringify(template);
}

function freeId(base, connections) {
  let id = base;
  for (let index = 2; Object.hasOwn(connections, id); index++) id = `${base}-${index}`;
  return id;
}

function slug(value) {
  const id = String(value).toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "");
  return ID.test(id) ? id : "connection";
}

function encrypt(key, value) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
}

function decrypt(key, value) {
  const data = Buffer.from(value, "base64");
  const decipher = createDecipheriv("aes-256-gcm", key, data.subarray(0, 12));
  decipher.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString("utf8");
}

async function writeJsonAtomic(filePath, value) {
  await mkdir(path.dirname(filePath), { recursive: true });
  const temporary = `${filePath}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(value, null, 2), { mode: 0o600, flag: "wx" });
    await rename(temporary, filePath);
  } finally {
    await unlink(temporary).catch(() => {});
  }
}

async function readJson(filePath) {
  try {
    return JSON.parse(await readFile(filePath, "utf8"));
  } catch {
    return undefined;
  }
}

function expandPath(value, home) {
  return value.startsWith("~") ? path.join(home, value.slice(1)) : value;
}
