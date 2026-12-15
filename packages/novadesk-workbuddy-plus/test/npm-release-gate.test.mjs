import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { checkNpmArtifact, waitForNpmInstall, promoteNpmLatest } from "../scripts/npm-release-gate.mjs";

const version = "0.8.41", name = "novadesk-workbuddy-plus";
const registry = "https://registry.npmjs.org/" + name;
const tarball = registry + "/-/" + name + "-" + version + ".tgz";
const bytes = "fixture archive";
const integrity = "sha512-" + createHash("sha512").update(bytes).digest("base64");
const manifest = () => Response.json({ name, version, dist: { tarball, integrity } });
const skipWait = async () => {};

test("publication holds the npm stable tag until the separate public install gate passes", () => {
  const workflow = readFileSync(new URL("../.github/workflows/publish-npm.yml", import.meta.url), "utf8");
  const gate = readFileSync(new URL("../scripts/npm-release-gate.mjs", import.meta.url), "utf8");
  assert.match(workflow, /npm-release-gate\.mjs" publish "\$RELEASE_TAG" "\$integrity" "\.\/\$tarball"/);
  assert.match(gate, /"publish", bun, "--access", "public", "--tag", "pending", "--ignore-scripts"/);
  assert.doesNotMatch(gate, /"publish"[^\n]*"--tag", "latest"/);
  assert.match(workflow, /\n  verify-install:\n    needs: publish\n/);
  assert.match(workflow, /\nconcurrency:\n  group: publish-npm\n  cancel-in-progress: false\n/);
  assert.doesNotMatch(workflow, /npm publish .* --tag latest/);
  assert.match(workflow, /\n  promote:\n    needs: verify-install\n/);
});

test("a published npm manifest with a canonical tarball 404 is still pending", async () => {
  const paths = [];
  const fetcher = async (url, options) => {
    paths.push(url);
    assert.equal(options.redirect, "error");
    if (url === registry + "/" + version) return manifest();
    assert.equal(url, tarball, "never pass verification with a cache-busting URL");
    return new Response("not available yet", { status: 404 });
  };
  assert.equal(await checkNpmArtifact(version, integrity, fetcher), "pending");
  let installed = false;
  await assert.rejects(waitForNpmInstall(version, integrity, {
    fetcher, install: async () => { installed = true; }, sleep: skipWait, attempts: 2
  }), /still not normally installable/);
  assert.equal(installed, false);
  assert.deepEqual(paths, Array.from({ length: 3 }, () => [registry + "/" + version, tarball]).flat());
});

test("the gate waits for both canonical bytes and normal Bun installation", async () => {
  let downloads = 0, installs = 0, waits = 0;
  const fetcher = async url => url === tarball
    ? (++downloads === 1 ? new Response(null, {status:404}) : new Response(bytes))
    : manifest();
  await waitForNpmInstall(version, integrity, { fetcher, attempts: 3,
    install: async v => { assert.equal(v, version); return ++installs === 2; },
    sleep: async () => { waits++; } });
  assert.deepEqual({ downloads, installs, waits }, { downloads: 3, installs: 2, waits: 2 });
});

test("unexpected tarball URL and wrong bytes fail instead of being retried or installed", async () => {
  let tries = 0;
  for (const foreign of [true, false]) {
    const fetcher = async url => {
      tries++;
      if (url === tarball) return new Response("wrong package");
      return foreign
        ? Response.json({ name, version, dist: { tarball: tarball + "?ignore-cache", integrity } })
        : manifest();
    };
    await assert.rejects(waitForNpmInstall(version, integrity, {
      fetcher, install: async () => assert.fail("must not install an unexpected archive"), sleep: skipWait
    }), foreign ? /unexpected package/ : /integrity mismatch/);
  }
  assert.equal(tries, 3);
});

test("promotion verifies the public stable tag and never rolls it back on an old rerun", async () => {
  const writes = [], responses = ["0.8.40", "0.8.40", version];
  const options = { latest: async () => responses.shift(), setLatest: async v => writes.push(v), sleep: skipWait, attempts: 2 };
  await promoteNpmLatest(version, options);
  assert.deepEqual(writes, [version]);
  await promoteNpmLatest(version, { ...options, latest: async () => version });
  await assert.rejects(promoteNpmLatest(version, { ...options, latest: async () => "0.8.42" }), /already newer/);
  assert.deepEqual(writes, [version]);
});
