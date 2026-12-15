import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { collect } from "../src/cli.mjs";

test("UTF-8 survives split child-process output", async () => {
  const code = `const b=Buffer.from('中文来源');process.stdout.write(b.subarray(0,1));
    setTimeout(()=>process.stdout.write(b.subarray(1)),30)`;
  const text = await collect({ command: process.execPath, args: ["-e", code], env: {} });
  assert.equal(text, "中文来源");
});

test("raw child stderr never reaches a client error", async () => {
  await assert.rejects(collect({ command: process.execPath,
    args: ["-e", "process.stderr.write('fake-secret'.repeat(100));process.exit(1)"], env: {} }),
  (error) => !error.message.includes("fake-secret") && error.message.includes("CLI exited 1"));
});

test("cancellation kills the child and propagates AbortError", async () => {
  const root = await mkdtemp(join(tmpdir(), "search-cancel-"));
  const pidFile = join(root, "pid");
  const controller = new AbortController();
  const promise = collect({ command: process.execPath,
    args: ["-e", `require('fs').writeFileSync(${JSON.stringify(pidFile)},String(process.pid));setInterval(()=>{},1000)`], env: {} }, controller.signal);
  try {
    for (let i = 0; !existsSync(pidFile) && i < 100; i++)
      await new Promise((resolve) => setTimeout(resolve, 10));
    const pid = Number(await readFile(pidFile, "utf8"));
    controller.abort();
    await assert.rejects(promise, { name: "AbortError" });
    assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
  } finally {
    controller.abort();
    await rm(root, { recursive: true, force: true });
  }
});
