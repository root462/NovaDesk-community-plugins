import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NAME, VERSION } from "../lib/server.mjs";

// The plugin loaded the way novadesk's plugin host loads it: the module's
// default, called as OpenCode's v1 form is (internal/plugin/host.js).
const mod = await import("../index.mjs");

// a port nothing holds, as the host hands a page's service one it moved
const freePort = async () => {
  const probe = createServer();
  await new Promise((done) => probe.listen(0, "127.0.0.1", done));
  const { port } = probe.address();
  await new Promise((done) => probe.close(done));
  return port;
};

test("the host's part: the v1 form, whose server starts the page's service", async (t) => {
  assert.equal(mod.default.id, NAME);
  assert.equal(typeof mod.default.server, "function");
  assert.deepEqual(Object.keys(mod.default).sort(), ["id", "server"], "no other export is taken for a plugin");

  const configDir = mkdtempSync(join(tmpdir(), "usage-states-"));
  t.after(() => rmSync(configDir, { recursive: true, force: true }));
  t.after(() => mod._internal.stop());
  writeFileSync(join(configDir, "providers.json"), JSON.stringify({ providers: [
    { id: "off-one", name: "关着的", chat: "https://api.example.test/v1", key: "fake-off-key", off: true },
  ] }));
  // no gateway is asked, whatever computer this runs on: one may be live here
  const real = globalThis.fetch;
  t.mock.method(globalThis, "fetch", (input, init) => (String(input).includes("/v1/novadesk/quotas")
    ? Promise.resolve(new Response("{}", { status: 500 })) : real(input, init)));

  const port = await freePort();
  assert.deepEqual(await mod.default.server({ directory: configDir }, { port }), {});
  assert.deepEqual(await (await fetch(`http://127.0.0.1:${port}/api/ping`)).json(), { service: NAME, version: VERSION });

  // called again, as the host may: the same service, not a second
  assert.deepEqual(await mod.default.server({ directory: configDir }, { port }), {});
  assert.equal((await fetch(`http://127.0.0.1:${port}/api/ping`)).status, 200);

  // the config folder it was told is the one it reads
  const key = /name="usage-states-key" content="([0-9a-f]+)"/.exec(await (await fetch(`http://127.0.0.1:${port}/`)).text())[1];
  const state = await (await fetch(`http://127.0.0.1:${port}/api/state`, { headers: { "x-plugin-key": key } })).json();
  assert.deepEqual(state.rows, [{ provider: "off-one", name: "关着的", off: true, windows: [] }]);
  assert.ok(state.gateway.error, "and the gateway that answered 500: said so");

  await mod._internal.stop();
  assert.equal(await mod._internal.stop(), undefined, "stopped once");
});
