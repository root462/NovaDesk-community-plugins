import assert from "node:assert/strict";
import http from "node:http";
import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { it } from "node:test";
import { _internal } from "../index.mjs";
import codec from "../page/session.js";

const { startService } = _internal;

it("uses only decimal port numbers in the NovaDesk range", () => {
  for (const invalid of [undefined, null, true, [80], {}, 0, -1, 65536, 1.5, NaN, Infinity,
    "", "0", "65536", "+80", "-80", "0x50", "8e1", "80.0", " 80", "80\n", "１２"]) {
    assert.equal(codec.servicePort(invalid), 34973);
  }
  for (const [input, port] of [[1, 1], ["00080", 80], [65535, 65535], ["65535", 65535]]) {
    assert.equal(codec.servicePort(input), port);
  }
});

async function placeholder() {
  const server = http.createServer((_req, res) => res.end("placeholder"));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { port: server.address().port, close: () => new Promise((resolve) => server.close(resolve)) };
}

async function waitForDocument(port) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(500) });
      const html = await res.text();
      if (html.includes('data-hosted="service"')) return html;
    } catch {}
    await delay(25);
  }
  assert.fail("waiting service did not take the port");
}

it("finishes loading during contention and lets only the surviving instance take over", async () => {
  const holder = await placeholder();
  const sessions = [];
  try {
    for (let i = 0; i < 3; i++) {
      sessions.push(await startService({ port: holder.port, hostedSession: true }));
    }
    assert.equal(await (await fetch(sessions[0].origin)).text(), "placeholder");
    await Promise.all([sessions[0].stop(), sessions[1].stop(), sessions[0].stop()]);
    await delay(350);
    await holder.close();
    const html = await waitForDocument(holder.port);
    assert.ok(html.includes(sessions[2].nonce));
    await sessions[2].stop();
    const next = await startService({ port: holder.port, hostedSession: true });
    sessions.push(next);
    assert.ok((await waitForDocument(holder.port)).includes(next.nonce));
  } finally {
    await Promise.all(sessions.map((s) => s.stop()));
    await holder.close();
  }
});

it("shares the plugin startup and retires waiters from earlier module loads", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "agy-reload-"));
  const holder = await placeholder();
  const plugins = [];
  try {
    for (const item of ["index.mjs", "lib", "page"]) {
      await cp(new URL("../" + item, import.meta.url), path.join(dir, item), { recursive: true });
    }
    const url = pathToFileURL(path.join(dir, "index.mjs"));
    for (let i = 0; i < 3; i++) {
      const { default: plugin } = await import(url.href + "?load=" + i);
      plugins.push(plugin);
      await Promise.all([1, 2].map(() => plugin.server({ directory: dir }, { port: String(holder.port) })));
    }
    const marker = path.join(dir, "page", `agy-ready-${holder.port}.js`);
    const waiting = await readFile(marker, "utf8");
    assert.match(waiting, /\.00000000"/);
    await holder.close();
    await waitForDocument(holder.port);
    assert.match(await readFile(marker, "utf8"), /\.00000001"/);
    await Promise.all(plugins.map((plugin) => plugin.stop()));
    const rebound = await startService({ port: holder.port, hostedSession: true });
    try {
      assert.ok((await waitForDocument(holder.port)).includes(rebound.nonce));
    } finally {
      await rebound.stop();
    }
  } finally {
    for (const plugin of plugins) await plugin.stop();
    await holder.close();
    await rm(dir, { recursive: true, force: true });
  }
});

it("supersedes an earlier waiter sharing the package before that host has exited", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "agy-hosts-"));
  const holder = await placeholder();
  const sessions = [];
  try {
    const options = { pageDir: dir, port: holder.port, hostedSession: true };
    const marker = path.join(dir, `agy-ready-${holder.port}.js`);
    sessions.push(await startService(options));
    const earlier = await readFile(marker, "utf8");
    sessions.push(await startService(options));
    assert.notEqual(await readFile(marker, "utf8"), earlier);
    await holder.close();
    assert.ok((await waitForDocument(holder.port)).includes(sessions[1].nonce));
    await sessions[0].stop();
    assert.doesNotMatch(await readFile(marker, "utf8"), /\.00000000"/);
  } finally {
    await Promise.all(sessions.map((s) => s.stop()));
    await holder.close();
    await rm(dir, { recursive: true, force: true });
  }
});

async function withBunServe(serve, run) {
  const original = globalThis.Bun?.serve;
  if (original) globalThis.Bun.serve = serve;
  else globalThis.Bun = { serve };
  try {
    await run();
  } finally {
    if (original) globalThis.Bun.serve = original;
    else delete globalThis.Bun;
  }
}

it("retries the exact codeless Bun collision and waits for a racing stop(true)", async () => {
  let attempts = 0, closes = 0, session, release;
  const gate = new Promise((resolve) => { release = resolve; });
  await withBunServe(({ port, idleTimeout }) => {
    assert.equal(port, 34973);
    assert.ok(idleTimeout > 0);
    if (++attempts === 1) throw new Error("Failed to start server. Is port 34973 in use?");
    queueMicrotask(() => session.stop());
    return { port, stop(force) {
      assert.equal(force, true);
      closes++;
      return gate;
    } };
  }, async () => {
    session = await startService({ port: "0x100" });
    try {
      await delay(180);
      const stopped = session.stop();
      assert.equal(stopped, session.stop());
      assert.equal(await Promise.race([stopped.then(() => "closed"), delay(10, "closing")]), "closing");
      assert.equal(attempts, 2);
      assert.equal(closes, 1);
    } finally {
      release();
      await session.stop();
    }
  });
});

it("propagates permissions, invalid parameters and unrelated Bun failures", async () => {
  const collision = "Failed to start server. Is port 34973 in use?";
  for (const error of [
    Object.assign(new Error(collision), { code: "EACCES" }),
    Object.assign(new Error(collision), { code: "ERR_INVALID_ARG_VALUE" }),
    new Error("Permission denied"), new Error("Failed to start server. Is port 123 in use?"),
  ]) {
    await withBunServe(() => { throw error; }, async () => {
      await assert.rejects(startService(), (e) => e === error);
    });
  }
});
