import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runSearch } from "../src/cli.mjs";
import { MODEL } from "../src/protocol.mjs";

test("sandbox hides host files; runner returns sources and removes temporary files", {
  skip: process.platform !== "linux" || !existsSync("/usr/bin/bwrap"),
}, async () => {
  const root = await mkdtemp(join(tmpdir(), "search-sandbox-"));
  const cli = join(root, "runtime/node_modules/command-code/dist/index.mjs");
  const sentinel = join(root, "private-sentinel");
  const stateDir = join(root, "state");
  await mkdir(join(root, "runtime/node_modules/command-code/dist"), { recursive: true });
  await writeFile(sentinel, "must stay outside the sandbox");
  const network = [
    { path: "/alpha/generate", status: 200, model: MODEL },
    { path: "/alpha/web-search", status: 200, query: "test", results: [
      { title: "Example", url: "https://example.com" },
    ] },
  ];
  const code = `import {existsSync,writeFileSync} from 'node:fs';
    if(existsSync(${JSON.stringify(sentinel)})) throw Error('host file exposed');
    if(process.env.PRIVATE_TEST_SECRET) throw Error('host environment exposed');
    writeFileSync(process.env.COMMANDCODE_SEARCH_TRACE,${JSON.stringify(network.map(JSON.stringify).join("\n"))});
    console.log(JSON.stringify({type:'event',event:{type:'tool_completed',toolName:'web_search'}}));
    console.log(JSON.stringify({type:'result',subtype:'success',finalText:'中文来源',usage:{inputTokens:1,outputTokens:1}}));`;
  await writeFile(cli, code);
  const oldSecret = process.env.PRIVATE_TEST_SECRET;
  process.env.PRIVATE_TEST_SECRET = "must-not-pass";
  try {
    const result = await runSearch({ query: "test", maxSearches: 1 }, "fake-key", {
      node: process.execPath, cli, stateDir,
    });
    assert.equal(result.text, "中文来源");
    assert.equal(result.searches[0].results[0].url, "https://example.com");
    const files = await readdir(stateDir);
    assert.equal(files.length, 1);
    assert.ok(files[0].endsWith(".json"));
    assert.ok(!(await readFile(join(stateDir, files[0]), "utf8")).includes("fake-key"));
    await writeFile(cli, "process.exit(7)");
    await assert.rejects(runSearch({ query: "test", maxSearches: 1 }, "fake-key", {
      node: process.execPath, cli, stateDir,
    }), /CLI exited 7/);
    assert.deepEqual(await readdir(stateDir), files);
  } finally {
    if (oldSecret === undefined) delete process.env.PRIVATE_TEST_SECRET;
    else process.env.PRIVATE_TEST_SECRET = oldSecret;
    await rm(root, { recursive: true, force: true });
  }
});
