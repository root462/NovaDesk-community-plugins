import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { pathToFileURL } from "node:url";
import { buildBackup, mergeBackupState, parseBackup } from "../lib/backup.mjs";
import { portCandidates } from "../lib/limits.mjs";
import { createService } from "../lib/service.mjs";
import { PromptStore } from "../lib/store.mjs";
import { validateState } from "../lib/model.mjs";
import { cleanup, tempDir } from "./helpers.mjs";

const TOKEN = "0123456789abcdef".repeat(4);
const run = promisify(execFile);

function request(port, { method = "GET", path: route = "/", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: "127.0.0.1", port, path: route, method, headers },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () =>
          resolve({
            status: res.statusCode,
            headers: res.headers,
            text: Buffer.concat(chunks).toString("utf8"),
          }),
        );
      },
    );
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

function json(response) {
  return JSON.parse(response.text);
}

async function startService(t, overrides = {}) {
  const dataDir = overrides.dataDir || (await tempDir());
  const downloadsDir = await tempDir();
  const copied = [];
  const service = createService({
    port: 0,
    token: TOKEN,
    dataDir,
    downloadsDir,
    runtimeFile: null,
    clipboard: async (text) => {
      copied.push(text);
      return { ok: true, command: "fake" };
    },
    logger: { error() {} },
    ...overrides,
  });
  const info = await service.start();
  t.after(async () => {
    await service.close();
    if (!overrides.dataDir) await cleanup(dataDir);
    await cleanup(downloadsDir);
  });
  return { service, port: info.port, dataDir, downloadsDir, copied };
}

function promptRecord(index, body) {
  const stamp = new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString();
  return {
    id: `large-${index}`,
    title: `Large ${index}`,
    body,
    categoryId: null,
    tags: ["large"],
    favorite: false,
    createdAt: stamp,
    updatedAt: stamp,
  };
}

test("超过 32 MiB 的成功备份可以从空库完整恢复", async (t) => {
  const dataDir = await tempDir();
  t.after(() => cleanup(dataDir));
  const body = "x".repeat(115_000);
  const state = {
    schemaVersion: 1,
    categories: [],
    prompts: Array.from({ length: 300 }, (_, index) => promptRecord(index, body)),
  };
  await fs.mkdir(dataDir, { recursive: true });
  await fs.writeFile(path.join(dataDir, "prompts.json"), JSON.stringify(state, null, 2));

  const source = await startService(t, { dataDir });
  const exported = await request(source.port, {
    method: "POST",
    path: "/api/backup/export",
    headers: { "X-Prompt-Hub-Token": TOKEN },
  });
  assert.equal(exported.status, 200);
  const exportedFile = path.join(source.downloadsDir, json(exported).file);
  const text = await fs.readFile(exportedFile, "utf8");
  assert.ok(Buffer.byteLength(text) > 32 * 1024 * 1024);

  const target = await startService(t);
  const headers = { "X-Prompt-Hub-Token": TOKEN, "Content-Type": "application/json" };
  const preview = await request(target.port, {
    method: "POST",
    path: "/api/backup/import/preview",
    headers,
    body: text,
  });
  assert.equal(preview.status, 200);
  assert.equal(json(preview).summary.promptsAdded, 300);
  const applied = await request(target.port, {
    method: "POST",
    path: "/api/backup/import/apply",
    headers,
    body: JSON.stringify({ previewId: json(preview).previewId }),
  });
  assert.equal(applied.status, 200);
  const restored = json(await request(target.port, { path: "/api/state", headers }));
  assert.equal(restored.prompts.length, 300);
  assert.equal(restored.prompts[0].body, body);
  assert.deepEqual(restored.prompts[0].tags, ["large"]);
});

test("约 2.4 MB 中文正文可保存并原样交给剪贴板", async (t) => {
  const { port, copied } = await startService(t);
  const headers = { "X-Prompt-Hub-Token": TOKEN, "Content-Type": "application/json" };
  const body = "中".repeat(800_000);
  assert.ok(Buffer.byteLength(body, "utf8") > 2 * 1024 * 1024);
  const created = await request(port, {
    method: "POST",
    path: "/api/prompts",
    headers,
    body: JSON.stringify({ title: "长正文", body }),
  });
  assert.equal(created.status, 201);
  const copiedResponse = await request(port, {
    method: "POST",
    path: "/api/clipboard",
    headers,
    body: JSON.stringify({ text: body }),
  });
  assert.equal(copiedResponse.status, 200);
  assert.equal(copied[0], body);
});

test("备份中显式写错的 favorite 被拒绝，缺失时仍按 false 兼容", () => {
  const base = {
    schemaVersion: 1,
    categories: [],
    prompts: [
      {
        id: "p1",
        title: "t",
        body: "b",
        categoryId: null,
        tags: [],
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    ],
  };
  for (const favorite of ["true", "false", 1, 0, null]) {
    assert.throws(
      () => parseBackup({ ...base, prompts: [{ ...base.prompts[0], favorite }] }),
      (error) => error.code === "invalid_backup",
      String(favorite),
    );
  }
  assert.equal(parseBackup(base).prompts[0].favorite, false);
  assert.equal(
    parseBackup({ ...base, prompts: [{ ...base.prompts[0], favorite: true }] }).prompts[0].favorite,
    true,
  );
});

test("两个存储实例和独立进程并发写入都不会覆盖对方", async (t) => {
  const dir = await tempDir();
  t.after(() => cleanup(dir));
  const a = new PromptStore({ dir });
  const b = new PromptStore({ dir });
  await a.state();
  await b.state();
  await Promise.all([
    a.createPrompt({ title: "A", body: "a" }),
    b.createPrompt({ title: "B", body: "b" }),
  ]);
  const c = new PromptStore({ dir });
  assert.deepEqual((await c.state()).prompts.map((prompt) => prompt.title).sort(), ["A", "B"]);

  const storeUrl = pathToFileURL(path.resolve("lib/store.mjs")).href;
  const script = `
    import { PromptStore } from ${JSON.stringify(storeUrl)};
    const store = new PromptStore({ dir: process.env.STORE_DIR });
    await store.createPrompt({ title: process.env.STORE_TITLE, body: "child" });
  `;
  await Promise.all(
    Array.from({ length: 5 }, (_, index) =>
      run(process.execPath, ["--input-type=module", "-e", script], {
        env: { ...process.env, STORE_DIR: dir, STORE_TITLE: `child-${index}` },
      }),
    ),
  );
  await c.createPrompt({ title: "parent", body: "parent" });
  const titles = (await c.state()).prompts.map((prompt) => prompt.title);
  assert.equal(titles.length, 8);
  for (const title of ["A", "B", "parent", ...Array.from({ length: 5 }, (_, i) => `child-${i}`)]) {
    assert.ok(titles.includes(title), title);
  }
  await assert.rejects(fs.stat(path.join(dir, "prompts.json.lock")), /ENOENT/);
});

test("分类或提示词达到上限时写入失败，原文件仍可读取", async (t) => {
  const categoryDir = await tempDir();
  const promptDir = await tempDir();
  t.after(async () => {
    await cleanup(categoryDir);
    await cleanup(promptDir);
  });

  const categories = Array.from({ length: 2000 }, (_, index) => ({
    id: `c-${index}`,
    name: `分类 ${index}`,
  }));
  const categoryState = { schemaVersion: 1, categories, prompts: [] };
  await fs.mkdir(categoryDir, { recursive: true });
  await fs.writeFile(path.join(categoryDir, "prompts.json"), JSON.stringify(categoryState));
  const categoryStore = new PromptStore({ dir: categoryDir });
  await assert.rejects(
    categoryStore.createCategory("再来一个"),
    (error) => error.code === "storage_limit",
  );
  const afterCategories = JSON.parse(await fs.readFile(path.join(categoryDir, "prompts.json"), "utf8"));
  assert.equal(afterCategories.categories.length, 2000);
  validateState(afterCategories);

  const prompts = Array.from({ length: 20_000 }, (_, index) => promptRecord(index, "x"));
  const promptState = { schemaVersion: 1, categories: [], prompts };
  await fs.mkdir(promptDir, { recursive: true });
  await fs.writeFile(path.join(promptDir, "prompts.json"), JSON.stringify(promptState));
  const promptStore = new PromptStore({ dir: promptDir });
  await assert.rejects(
    promptStore.createPrompt({ title: "overflow", body: "x" }),
    (error) => error.code === "storage_limit",
  );
  const afterPrompts = JSON.parse(await fs.readFile(path.join(promptDir, "prompts.json"), "utf8"));
  assert.equal(afterPrompts.prompts.length, 20_000);
  validateState(afterPrompts);

  const backup = buildBackup({
    categories: [{ id: "new", name: "新分类" }],
    prompts: [],
  });
  assert.throws(
    () => mergeBackupState(categoryState, parseBackup(backup)),
    (error) => error.code === "invalid_data",
  );
});

test("首选端口被占用时服务改用下一端口", async (t) => {
  const blocker = http.createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end("<html>not prompt hub</html>");
  });
  await new Promise((resolve) => blocker.listen(0, "127.0.0.1", resolve));
  const blockedPort = blocker.address().port;
  t.after(() => new Promise((resolve) => blocker.close(resolve)));

  const dataDir = await tempDir();
  const downloadsDir = await tempDir();
  const service = createService({
    port: blockedPort,
    token: TOKEN,
    dataDir,
    downloadsDir,
    runtimeFile: null,
    logger: { error() {} },
  });
  t.after(async () => {
    await service.close();
    await cleanup(dataDir);
    await cleanup(downloadsDir);
  });
  const info = await service.start();
  assert.equal(info.listening, true);
  assert.notEqual(info.port, blockedPort);
  assert.ok(info.port > blockedPort && info.port < blockedPort + 10);

  const state = await request(info.port, {
    path: "/api/state",
    headers: { "X-Prompt-Hub-Token": TOKEN },
  });
  assert.equal(state.status, 200);
  assert.equal(json(state).prompts.length, 0);

  // Once the blocker releases the preferred port, a new service can take
  // it; the first service stays where it was.
  await new Promise((resolve) => blocker.close(resolve));
  const secondData = await tempDir();
  const secondDownloads = await tempDir();
  const second = createService({
    port: blockedPort,
    token: TOKEN,
    dataDir: secondData,
    downloadsDir: secondDownloads,
    runtimeFile: null,
    logger: { error() {} },
  });
  t.after(async () => {
    await second.close();
    await cleanup(secondData);
    await cleanup(secondDownloads);
  });
  const secondInfo = await second.start();
  assert.equal(secondInfo.listening, true);
  assert.equal(secondInfo.port, blockedPort);
});

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

test("自定义端口会写进 runtime.js；后启动的实例接管心跳文件", async (t) => {
  const port = await freePort();
  const dataA = await tempDir();
  const dataB = await tempDir();
  const downloads = await tempDir();
  const runtimeDir = await tempDir();
  const runtimeFile = path.join(runtimeDir, "runtime.js");
  const a = createService({
    port,
    token: TOKEN,
    dataDir: dataA,
    downloadsDir: downloads,
    runtimeFile,
    runtimeHeartbeatMs: 60_000,
    logger: { error() {} },
  });
  const infoA = await a.start();
  assert.equal(infoA.port, port);
  const runtimeA = await fs.readFile(runtimeFile, "utf8");
  assert.ok(runtimeA.includes(`"port":${port}`));

  const b = createService({
    port: 0,
    token: TOKEN,
    dataDir: dataB,
    downloadsDir: downloads,
    runtimeFile,
    runtimeHeartbeatMs: 60_000,
    logger: { error() {} },
  });
  const infoB = await b.start();
  const runtimeB = await fs.readFile(runtimeFile, "utf8");
  assert.ok(runtimeB.includes(`"port":${infoB.port}`));
  assert.ok(runtimeB.includes('"app":"novadesk-prompt-hub"'));

  await a.close();
  assert.ok((await fs.readFile(runtimeFile, "utf8")).includes(`"port":${infoB.port}`));
  await b.close();
  await assert.rejects(fs.stat(runtimeFile), /ENOENT/);

  t.after(async () => {
    await a.close();
    await b.close();
    await cleanup(dataA);
    await cleanup(dataB);
    await cleanup(downloads);
    await cleanup(runtimeDir);
  });
});

test("服务把实际端口和心跳写进页面可加载的 runtime.js", async (t) => {
  const dataDir = await tempDir();
  const downloadsDir = await tempDir();
  const runtimeDir = await tempDir();
  const runtimeFile = path.join(runtimeDir, "runtime.js");
  const service = createService({
    port: 0,
    token: TOKEN,
    dataDir,
    downloadsDir,
    runtimeFile,
    runtimeHeartbeatMs: 60_000,
    logger: { error() {} },
  });
  const info = await service.start();
  t.after(async () => {
    await service.close();
    await cleanup(dataDir);
    await cleanup(downloadsDir);
    await cleanup(runtimeDir);
  });
  const text = await fs.readFile(runtimeFile, "utf8");
  assert.match(text, /__PROMPT_HUB_RUNTIME__/);
  const runtime = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
  assert.equal(runtime.port, info.port);
  assert.equal(runtime.app, "novadesk-prompt-hub");
  assert.ok(Date.now() - Date.parse(runtime.aliveAt) < 5000);
  await service.close();
  await assert.rejects(fs.stat(runtimeFile), /ENOENT/);
});

test("端口候选与自定义端口起点", () => {
  assert.deepEqual(portCandidates(3487, 3), [3487, 3488, 3489]);
  assert.deepEqual(portCandidates(65534, 4), [65534, 65535]);
  assert.deepEqual(portCandidates(0), [0]);
  assert.deepEqual(portCandidates(3487, 1), [3487]);
});

test("单端口模式被占用时等待释放，不漂移覆盖其他端口", async (t) => {
  const blocker = http.createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/plain" });
    res.end("occupied");
  });
  await new Promise((resolve) => blocker.listen(0, "127.0.0.1", resolve));
  const blockedPort = blocker.address().port;
  t.after(() => new Promise((resolve) => blocker.close(resolve)));

  const dataDir = await tempDir();
  const downloadsDir = await tempDir();
  const service = createService({
    port: blockedPort,
    portSpan: 1,
    token: TOKEN,
    dataDir,
    downloadsDir,
    runtimeFile: null,
    logger: { error() {} },
  });
  t.after(async () => {
    await service.close();
    await cleanup(dataDir);
    await cleanup(downloadsDir);
  });

  const info = await service.start();
  assert.equal(info.listening, false);
  assert.equal(info.port, blockedPort);
  assert.deepEqual(info.candidates, [blockedPort]);

  await new Promise((resolve) => blocker.close(resolve));
  const ready = await info.ready;
  assert.equal(ready.listening, true);
  assert.equal(ready.port, blockedPort);
});
