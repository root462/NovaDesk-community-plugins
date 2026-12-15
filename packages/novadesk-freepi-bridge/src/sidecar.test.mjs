import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ensureBridge, watchBridge } from "./sidecar.mjs";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

for (const watch of [false, true]) {
  test(`concurrent startup stays deduplicated${watch ? " while watched" : ""}`, async (t) => {
    const directory = mkdtempSync(path.join(os.tmpdir(), "freepi-sidecar-test-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    let starts = 0;
    let healthy = false;
    globalThis.Bun = {
      spawn() {
        starts++;
        return { pid: 100000 + starts, kill() {} };
      },
    };
    t.after(() => { delete globalThis.Bun; });
    const args = {
      directory,
      options: { port: watch ? 19443 : 19442 },
      fetchImpl: async () => new Response(JSON.stringify({ status: healthy ? "ok" : "starting", bridge: "freepi" })),
      healthTimeoutMs: 2000,
      pollIntervalMs: 5,
    };
    const first = ensureBridge(args);
    const second = ensureBridge(args);
    const stopWatch = watch ? watchBridge(args, 5) : () => {};
    t.after(stopWatch);
    await sleep(60);
    healthy = true;
    const [one, two] = await Promise.all([first, second]);
    await sleep(15);
    stopWatch();
    assert.equal(starts, 1);
    assert.deepEqual(one, two);
    assert.equal(one.reused, false);
    assert.equal((await ensureBridge(args)).reused, true);
    assert.equal(starts, 1);
  });
}
