import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { setImmediate as flush, setTimeout as delay } from "node:timers/promises";
import { it } from "node:test";
import vm from "node:vm";
import codec from "../page/session.js";
import { _internal } from "../index.mjs";

const app = await readFile(new URL("../page/app.js", import.meta.url), "utf8");
const instance = "ab".repeat(12);

// Run the actual static entry. As in the NovaDesk sandbox it can load relative
// package scripts and use the bridge, but cannot fetch a loopback/proxy URL.
async function openEntry({ port, service, hostname = "wails.localhost" }) {
  const ids = new Map(), scripts = [], destinations = [], timers = new Map();
  const clipboard = [];
  class Element extends EventTarget {
    dataset = {};
    children = [];
    value = "";
    setAttribute() {}
    removeAttribute() {}
    replaceChildren(...nodes) { this.children = nodes; }
    appendChild(node) { this.children.push(node); }
    append(...nodes) { this.children.push(...nodes); }
    remove() {}
  }
  const window = new EventTarget();
  window.setTimeout = () => 1;
  window.novadesk = { ready: Promise.resolve({ dark: true }), service, options: { get: () => ({ port }) } };
  const document = {
    getElementById(id) {
      if (!ids.has(id)) ids.set(id, new Element());
      return ids.get(id);
    },
    createElement: () => new Element(),
    createDocumentFragment: () => new Element(),
    querySelector: () => null,
    head: { appendChild: (script) => scripts.push(script) },
  };
  vm.runInNewContext(app, {
    window, document, localSessionCodec: codec,
    navigator: { clipboard: { writeText: async (value) => clipboard.push(value) } },
    location: { protocol: "http:", hostname, hash: "", replace: (url) => destinations.push(url) },
    setTimeout(fn, ms) { timers.set(fn, ms); return fn; },
    clearTimeout(fn) { timers.delete(fn); },
  });
  await flush();
  async function sample(tick) {
    const script = scripts.shift();
    assert.match(script.src, new RegExp(`^agy-ready-${codec.servicePort(port)}\\.js\\?t=\\d+$`));
    if (tick) {
      if (typeof tick === "function") {
        vm.runInNewContext(await tick(), { document: { currentScript: script } });
      } else script.dataset.agyReady = tick;
      script.onload();
    } else script.onerror();
    await flush();
    for (const [fn, ms] of [...timers]) {
      if (ms === 550) { timers.delete(fn); fn(); }
    }
    await flush();
  }
  return { ids, sample, destinations, window, clipboard };
}

it("keeps a missing, frozen, pending or replaced marker on the trusted manual entry", async () => {
  const page = await openEntry({ port: "1e4" });
  for (const tick of [null, instance + ".00000000", instance + ".00000001",
    instance + ".00000001", "cd".repeat(12) + ".00000009", null]) {
    await page.sample(tick);
    assert.deepEqual(page.destinations, []);
    assert.equal(page.ids.get("manual-export").open, true);
    assert.match(page.ids.get("connection-text").textContent, /等待/);
  }
  page.window.dispatchEvent(new Event("pagehide"));
  await page.sample(instance + ".0000000a");
  assert.deepEqual(page.destinations, []);
});

it("automatically enters the desktop or Web service after takeover without a session code", async () => {
  const proxy = "https://novadesk.example/_novadesk/plugin/test/_novadesk/service/";
  for (const service of ["", proxy]) {
    const page = await openEntry({ port: "0034567", service });
    await page.sample(instance + ".00000001");
    assert.deepEqual(page.destinations, []);
    await page.sample(instance + ".00000002");
    assert.deepEqual(page.destinations, [
      (service || "http://127.0.0.1:34567/") + "#theme=" + encodeURIComponent('{"dark":true}'),
    ]);
  }
});

it("lets the user finish choosing a manual folder even if the service takes over", async () => {
  const page = await openEntry({ port: 55555 });
  await page.sample(instance + ".00000001");
  const picker = page.ids.get("accounts-folder");
  picker.dispatchEvent(new Event("click"));
  await page.sample(instance + ".00000002");
  assert.deepEqual(page.destinations, []);
  assert.equal(page.ids.get("manual-export").open, true);
  const manualToken = "manual-fixture";
  const file = JSON.stringify({ token: { refresh_token: manualToken } });
  picker.files = [{ size: file.length, text: async () => file,
    webkitRelativePath: "accounts/manual123/.gemini/antigravity-cli/antigravity-oauth-token" }];
  picker.dispatchEvent(new Event("change"));
  const [fragment] = page.ids.get("manual-accounts-list").children;
  const [row] = fragment.children;
  const actions = row.children.find((node) => node.className === "account-actions");
  actions.children.find((node) => node.textContent === "复制 RT").dispatchEvent(new Event("click"));
  await flush();
  assert.deepEqual(page.clipboard, [manualToken]);
});

it("keeps manual mode if NovaDesk Web could forward the fallback to another port", async () => {
  const page = await openEntry({ port: " +12345 ", service: "https://novadesk.example/_novadesk/service/" });
  assert.deepEqual(page.destinations, []);
  assert.equal(page.ids.get("manual-export").open, true);
  assert.match(page.ids.get("export-status").textContent, /转发端口/);
});

it("never sends a remote Web client to its own loopback when the bridge has no proxy", async () => {
  const page = await openEntry({ hostname: "novadesk.example", port: 34973 });
  assert.deepEqual(page.destinations, []);
  assert.match(page.ids.get("export-status").textContent, /未提供服务转发地址/);
});

it("follows the actual package marker from an occupied port through an authenticated scan", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "agy-entry-"));
  const other = http.createServer((_req, res) => res.end("unrelated service"));
  let session;
  try {
    await new Promise((resolve) => other.listen(0, "127.0.0.1", resolve));
    const port = other.address().port;
    await writeFile(path.join(dir, "plugin-auth.json"), "{}");
    session = await _internal.startService({ port, hostedSession: true, configDir: dir, pageDir: dir });
    const page = await openEntry({ port });
    const marker = () => readFile(path.join(dir, `agy-ready-${port}.js`), "utf8");
    await page.sample(marker);
    await delay(150);
    await page.sample(marker);
    assert.deepEqual(page.destinations, []);
    assert.equal(await (await fetch(session.origin)).text(), "unrelated service");
    await new Promise((resolve) => other.close(resolve));
    const deadline = Date.now() + 5000;
    while (!page.destinations.length && Date.now() < deadline) {
      await page.sample(marker);
      await delay(100);
    }
    assert.equal(page.destinations.length, 1);
    const document = await (await fetch(page.destinations[0])).text();
    const nonce = /name="agy-session" content="([a-f0-9]{64})"/.exec(document)?.[1];
    assert.equal(nonce, session.nonce);
    const result = await fetch(session.origin + "/api/accounts", {
      method: "POST", headers: { Origin: "null" }, body: JSON.stringify({ nonce }),
    });
    assert.equal(result.status, 200);
    assert.deepEqual((await result.json()).accounts, []);
    await session.stop();
    assert.match(await marker(), /\.00000000"/);
  } finally {
    await session?.stop();
    other.close();
    await rm(dir, { recursive: true, force: true });
  }
});
