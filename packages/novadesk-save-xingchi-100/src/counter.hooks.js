import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { MARKER, compacting, historyReplies, optionsOf, wanted, windowIdentity } from "./policy.js";

let queue = Promise.resolve();

function statePath() {
  const configHome = process.env.XDG_CONFIG_HOME || join(homedir(), ".config");
  return join(configHome, "novadesk", "plugins", "context-guard", "state.json");
}

export function reserve(body, ctx, options, path = statePath()) {
  const job = queue.then(async () => {
    let state;
    try { state = JSON.parse(await readFile(path, "utf8")); }
    catch (error) {
      if (error.code !== "ENOENT") throw error;
      state = { version: 1, windows: {} };
    }
    if (state.version !== 1 || !state.windows || typeof state.windows !== "object") {
      throw new Error("context-guard state version is unsupported");
    }
    const key = createHash("sha256").update(windowIdentity(body, ctx)).digest("hex");
    const previous = state.windows[key];
    const seed = Math.max(previous?.requests || 0, historyReplies(body));
    const requests = seed + 1;
    state.windows[key] = {
      requests,
      seenAt: Date.now(),
      bootstrap: previous ? previous.bootstrap : seed
    };
    const keys = Object.keys(state.windows).sort((a, b) => state.windows[b].seenAt - state.windows[a].seenAt);
    for (const old of keys.slice(512)) delete state.windows[old];
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    const temporary = `${path}.next`;
    await writeFile(temporary, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
    await rename(temporary, path);
    const normalized = optionsOf(options);
    return { requests, trigger: requests >= normalized.roundLimit };
  });
  queue = job.catch(() => {});
  return job;
}

export async function onRequest(body, ctx) {
  const options = optionsOf(ctx.options);
  if (!wanted(body, ctx, options) || compacting(body, ctx, options)) return;
  const mark = await reserve(body, ctx, options);
  body.client_metadata = { ...(body.client_metadata || {}), [MARKER]: JSON.stringify(mark) };
  return body;
}
