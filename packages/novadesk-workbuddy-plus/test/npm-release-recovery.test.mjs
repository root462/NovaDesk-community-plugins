import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as gate from "../scripts/npm-release-gate.mjs";

const version = "0.8.41", name = "novadesk-workbuddy-plus";
const base = "https://registry.npmjs.org/" + name;
const manifestUrl = base + "/" + version;
const tarball = base + "/-/" + name + "-" + version + ".tgz";
const bytes = "offline fixture";
const digest = body => "sha512-" + createHash("sha512").update(body).digest("base64");
const integrity = digest(bytes);
const manifest = (hash = integrity) => Response.json({ name, version, dist: { tarball, integrity: hash } });
const http = status => new Response(null, { status });
const transport = () => new TypeError("fetch failed", { cause: Object.assign(new Error("fixture reset"), { code: "ECONNRESET" }) });
const timeout = () => new DOMException("fixture timeout", "TimeoutError");
const bad = () => { throw new Error("unexpected operation"); };
const publish = (...args) => gate.publishNpmPending(...args);

for (const [label, fail] of [["HTTP 503", () => http(503)], ["HTTP 429", () => http(429)], ["HTTP 502", () => http(502)], ["reset", () => { throw transport(); }], ["timeout", () => { throw timeout(); }]]) {
  for (const endpoint of ["manifest", "tarball"]) {
    test(`${endpoint} ${label} recovers within install attempt budget`, async () => {
      let reads = 0, downloads = 0, installs = 0, waits = 0;
      await gate.waitForNpmInstall(version, integrity, {
        attempts: 3, sleep: async ms => { assert.equal(ms, 15000); waits++; },
        fetcher: async (url, options) => {
          assert.equal(options.redirect, "error"); assert.ok(options.signal);
          if (url === manifestUrl) { reads++; return endpoint === "manifest" && reads === 1 ? fail() : manifest(); }
          assert.equal(url, tarball); downloads++;
          return endpoint === "tarball" && downloads === 1 ? fail() : new Response(bytes);
        }, install: async v => { assert.equal(v, version); installs++; return true; }
      });
      assert.deepEqual({ reads, downloads, installs, waits }, { reads: 2, downloads: endpoint === "manifest" ? 1 : 2, installs: 1, waits: 1 });
    });
  }
}

test("transient failures exhaust exactly three attempts without installation", async () => {
  let reads = 0, waits = 0;
  await assert.rejects(gate.waitForNpmInstall(version, integrity, {
    attempts: 3, fetcher: async () => { reads++; return http(503); }, install: bad,
    sleep: async () => { waits++; }
  }), /still not normally installable/);
  assert.deepEqual({ reads, waits }, { reads: 3, waits: 2 });
});

for (const [label, response, pattern] of [["manifest conflict", () => manifest(digest("other")), /differs/], ["HTTP 403", () => http(403), /HTTP 403/], ["invalid JSON", () => new Response("invalid json"), /JSON|Unexpected/], ["redirect failure", () => { throw new TypeError("fetch failed", { cause: new Error("unexpected redirect") }); }, /fetch failed/]]) {
  test(`${label} fails closed without wait or installation`, async () => {
    let reads = 0;
    await assert.rejects(gate.waitForNpmInstall(version, integrity, {
      attempts: 3, fetcher: async () => { reads++; return response(); }, install: bad, sleep: bad
    }), pattern);
    assert.equal(reads, 1);
  });
}

test("interrupted tarball stream retries from the manifest", async () => {
  let reads = 0, downloads = 0, waits = 0, installs = 0;
  await gate.waitForNpmInstall(version, integrity, {
    attempts: 3, sleep: async () => { waits++; }, install: async () => { installs++; return true; },
    fetcher: async url => {
      if (url === manifestUrl) { reads++; return manifest(); }
      assert.equal(url, tarball); downloads++;
      if (downloads === 1) return new Response(new ReadableStream({ start(c) { c.error(transport()); } }));
      return new Response(bytes);
    }
  });
  assert.deepEqual({ reads, downloads, waits, installs }, { reads: 2, downloads: 2, waits: 1, installs: 1 });
});

test("same-version matching metadata skips publish even while tarball is unavailable", async () => {
  let reads = 0;
  assert.equal(await publish(version, integrity, {
    fetcher: async (url, options) => { assert.equal(url, manifestUrl); assert.equal(options.cache, "no-store"); reads++; return manifest(); }, publish: bad, sleep: bad
  }), "existing");
  assert.equal(reads, 1);
});

test("same-version integrity conflict prevents any write", async () => {
  await assert.rejects(publish(version, integrity, { fetcher: async () => manifest(digest("wrong")), publish: bad, sleep: bad }), /differs/);
});

test("missing package publishes once; later recovery skips duplicate publish", async () => {
  let present = false, writes = 0;
  const options = { fetcher: async url => { assert.equal(url, manifestUrl); return present ? manifest() : http(404); },
    publish: async () => { writes++; present = true; }, sleep: bad };
  assert.equal(await publish(version, integrity, options), "published");
  assert.equal(await publish(version, integrity, options), "existing");
  assert.equal(writes, 1);
});

test("publish command fails after upload; delayed metadata is reconciled without another write", async () => {
  let reads = 0, writes = 0, waits = 0;
  assert.equal(await publish(version, integrity, { attempts: 3,
    fetcher: async () => (++reads <= 2 ? http(404) : reads === 3 ? http(503) : manifest()),
    publish: async () => { writes++; throw new Error("fixture command lost response"); }, sleep: async () => { waits++; }
  }), "existing");
  assert.deepEqual({ reads, writes, waits }, { reads: 4, writes: 1, waits: 2 });
});

test("ambiguous publish with no matching metadata fails without a second publish", async () => {
  let reads = 0, writes = 0, waits = 0;
  await assert.rejects(publish(version, integrity, { attempts: 3, fetcher: async () => { reads++; return http(404); },
    publish: async () => { writes++; throw new Error("fixture publish failed"); }, sleep: async () => { waits++; }
  }), /fixture publish failed/);
  assert.deepEqual({ reads, writes, waits }, { reads: 4, writes: 1, waits: 2 });
});

test("preflight never treats persistent 503 as absence", async () => {
  let reads = 0, waits = 0;
  await assert.rejects(publish(version, integrity, { attempts: 3, fetcher: async () => { reads++; return http(503); },
    publish: bad, sleep: async () => { waits++; }
  }), /HTTP 503/);
  assert.deepEqual({ reads, waits }, { reads: 3, waits: 2 });
});

test("preflight transient error followed by matching metadata skips publish", async () => {
  let reads = 0, waits = 0;
  assert.equal(await publish(version, integrity, { attempts: 3, fetcher: async () => ++reads === 1 ? http(503) : manifest(),
    publish: bad, sleep: async () => { waits++; }
  }), "existing");
  assert.deepEqual({ reads, waits }, { reads: 2, waits: 1 });
});

test("conflicting manifest after ambiguous publish fails instead of blessing the package", async () => {
  let reads = 0, writes = 0;
  await assert.rejects(publish(version, integrity, { fetcher: async () => ++reads === 1 ? http(404) : manifest(digest("wrong")),
    publish: async () => { writes++; throw new Error("fixture publish failed"); }, sleep: bad
  }), /differs/);
  assert.equal(writes, 1);
});

for (const current of ["0.8.100", "0.9.0", "1.0.0", version]) {
  test(`latest=${current} never rewrites from an old or repeated run`, async () => {
    const promise = gate.promoteNpmLatest(version, { latest: async () => current, setLatest: bad, sleep: bad });
    if (current === version) await promise; else await assert.rejects(promise, /already newer/);
  });
}

test("newer latest during confirmation aborts and never writes twice", async () => {
  const responses = ["0.8.40", "0.8.42"], writes = [];
  await assert.rejects(gate.promoteNpmLatest(version, { latest: async () => responses.shift(), setLatest: async v => writes.push(v), sleep: bad }), /already newer/);
  assert.deepEqual(writes, [version]);
});


test("latest read failure before write fails closed", async () => {
  await assert.rejects(gate.promoteNpmLatest(version, { latest: async () => { throw transport(); }, setLatest: bad, sleep: bad }), /fetch failed/);
});

test("latest confirmation failure after write is safe to rerun", async () => {
  let current = "0.8.40", reads = 0, writes = 0;
  const options = { latest: async () => { if (++reads === 2) throw transport(); return current; },
    setLatest: async v => { current = v; writes++; }, sleep: bad };
  await assert.rejects(gate.promoteNpmLatest(version, options), /fetch failed/);
  await gate.promoteNpmLatest(version, options);
  assert.deepEqual({ current, reads, writes }, { current: version, reads: 3, writes: 1 });
});

test("invalid release input cannot reach registry or publish", async () => {
  await assert.rejects(publish("0.8.41-beta.1", integrity, { fetcher: bad, publish: bad, sleep: bad }), /invalid release/);
  await assert.rejects(publish(version, "wrong", { fetcher: bad, publish: bad, sleep: bad }), /invalid release/);
  await assert.rejects(publish(version, integrity, { attempts: 0, fetcher: bad, publish: bad, sleep: bad }), /invalid publish attempt budget/);
});
