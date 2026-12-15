import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import { createService } from "../lib/service.mjs";
import { MAX_JSON_BYTES } from "../lib/limits.mjs";
import { bulkState, cleanup, tempDir } from "./helpers.mjs";

const TOKEN = "0123456789abcdef".repeat(4);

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
  const dataDir = await tempDir();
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
    await cleanup(dataDir);
    await cleanup(downloadsDir);
  });
  return { service, port: info.port, dataDir, downloadsDir, copied };
}

test("页面、主题 CSP 和静态资源", async (t) => {
  const { port } = await startService(t);
  const page = await request(port, { path: "/" });
  assert.equal(page.status, 200);
  assert.match(page.headers["content-type"], /text\/html/);
  assert.match(page.headers["content-security-policy"], /connect-src http:\/\/127\.0\.0\.1:\d+ 'self'/);
  assert.match(page.headers["content-security-policy"], /script-src http:\/\/127\.0\.0\.1:\d+ 'self'/);
  assert.match(page.text, /name="prompt-hub-token" content="[0-9a-f]{64}"/);
  assert.match(page.text, /name="prompt-hub-max-import" content="268435456"/);
  assert.ok(!page.text.includes("?token="));

  const script = await request(port, { path: "/app.js" });
  assert.equal(script.status, 200);
  assert.match(script.headers["content-type"], /javascript/);
  const search = await request(port, { path: "/search.cjs" });
  assert.equal(search.status, 200);
  assert.match(search.text, /PromptSearch/);
  assert.equal((await request(port, { path: "/style.css" })).status, 200);

  assert.equal((await request(port, { path: "/..%2fpackage.json" })).status, 404);
  assert.equal((await request(port, { path: "/api/unknown", headers: { "X-Prompt-Hub-Token": TOKEN } })).status, 404);
});

test("Host、Origin 与令牌校验", async (t) => {
  const { port } = await startService(t);
  assert.equal((await request(port, { path: "/", headers: { Host: "evil.example" } })).status, 403);
  assert.equal((await request(port, { path: "/api/state" })).status, 401);
  assert.equal(
    (await request(port, { path: "/api/state", headers: { "X-Prompt-Hub-Token": "f".repeat(64) } })).status,
    401,
  );
  assert.equal(
    (
      await request(port, {
        path: "/api/state",
        headers: { "X-Prompt-Hub-Token": TOKEN, Origin: "https://evil.example" },
      })
    ).status,
    403,
  );

  const allowed = await request(port, {
    path: "/api/state",
    headers: { "X-Prompt-Hub-Token": TOKEN, Origin: "null" },
  });
  assert.equal(allowed.status, 200);
  assert.equal(allowed.headers["access-control-allow-origin"], "null");

  const devOrigin = `http://127.0.0.1:${port}`;
  assert.equal(
    (
      await request(port, {
        path: "/api/state",
        headers: { "X-Prompt-Hub-Token": TOKEN, Origin: devOrigin },
      })
    ).status,
    200,
  );

  const preflight = await request(port, {
    method: "OPTIONS",
    path: "/api/prompts",
    headers: {
      Origin: "null",
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "x-prompt-hub-token, content-type",
      "Access-Control-Request-Private-Network": "true",
    },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers["access-control-allow-origin"], "null");
  assert.equal(preflight.headers["access-control-allow-private-network"], "true");
  assert.match(preflight.headers["access-control-allow-headers"], /X-Prompt-Hub-Token/i);
  assert.match(preflight.headers["access-control-allow-headers"], /Content-Type/i);
  assert.match(preflight.headers["access-control-allow-methods"], /POST/);

  const opaquePost = await request(port, {
    method: "POST",
    path: "/api/prompts",
    headers: {
      Origin: "null",
      "X-Prompt-Hub-Token": TOKEN,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ title: "Opaque POST", body: "content" }),
  });
  assert.equal(opaquePost.status, 201);
  assert.equal(opaquePost.headers["access-control-allow-origin"], "null");

  assert.equal(
    (
      await request(port, {
        method: "OPTIONS",
        path: "/api/prompts",
        headers: { Origin: "https://evil.example" },
      })
    ).status,
    403,
  );
});

test("提示词的创建、编辑、冲突、收藏和删除", async (t) => {
  const { port } = await startService(t);
  const headers = { "X-Prompt-Hub-Token": TOKEN, "Content-Type": "application/json" };
  const body = "第一行\n\n  保留空格 **Markdown**\n\tTab";

  const created = await request(port, {
    method: "POST",
    path: "/api/prompts",
    headers,
    body: JSON.stringify({ title: "中文标题", body, tags: ["写作", "写作", " "], favorite: false }),
  });
  assert.equal(created.status, 201);
  const prompt = json(created);
  assert.equal(prompt.body, body);
  assert.deepEqual(prompt.tags, ["写作"]);

  const second = await request(port, {
    method: "POST",
    path: "/api/prompts",
    headers,
    body: JSON.stringify({ title: "中文标题", body: "同名可以存在" }),
  });
  assert.equal(second.status, 201);
  assert.notEqual(json(second).id, prompt.id);

  const updated = await request(port, {
    method: "PUT",
    path: `/api/prompts/${encodeURIComponent(prompt.id)}`,
    headers,
    body: JSON.stringify({ title: "改名", expectedUpdatedAt: prompt.updatedAt }),
  });
  assert.equal(updated.status, 200);
  assert.equal(json(updated).body, body);

  const conflict = await request(port, {
    method: "PUT",
    path: `/api/prompts/${encodeURIComponent(prompt.id)}`,
    headers,
    body: JSON.stringify({ title: "再次改名", expectedUpdatedAt: prompt.updatedAt }),
  });
  assert.equal(conflict.status, 409);
  assert.equal(json(conflict).error.code, "conflict");
  assert.equal(json(conflict).error.current.title, "改名");

  const favorite = await request(port, {
    method: "PATCH",
    path: `/api/prompts/${encodeURIComponent(prompt.id)}`,
    headers,
    body: JSON.stringify({ favorite: true }),
  });
  assert.equal(favorite.status, 200);
  assert.equal(json(favorite).favorite, true);

  const state = json(await request(port, { path: "/api/state", headers }));
  assert.equal(state.prompts.length, 2);

  assert.equal(
    (
      await request(port, {
        method: "POST",
        path: "/api/prompts",
        headers,
        body: JSON.stringify({ title: "", body: "x" }),
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await request(port, {
        method: "POST",
        path: "/api/prompts",
        headers,
        body: JSON.stringify({ title: "x", body: "   " }),
      })
    ).status,
    400,
  );

  const deleted = await request(port, {
    method: "DELETE",
    path: `/api/prompts/${encodeURIComponent(prompt.id)}`,
    headers,
  });
  assert.equal(deleted.status, 200);
  assert.equal(
    json(await request(port, { path: "/api/state", headers })).prompts.length,
    1,
  );
});

test("分类接口与分类引用校验", async (t) => {
  const { port } = await startService(t);
  const headers = { "X-Prompt-Hub-Token": TOKEN, "Content-Type": "application/json" };

  const created = await request(port, {
    method: "POST",
    path: "/api/categories",
    headers,
    body: JSON.stringify({ name: "工作" }),
  });
  assert.equal(created.status, 201);
  const category = json(created);

  assert.equal(
    (
      await request(port, {
        method: "POST",
        path: "/api/categories",
        headers,
        body: JSON.stringify({ name: "工作" }),
      })
    ).status,
    409,
  );

  const prompt = json(
    await request(port, {
      method: "POST",
      path: "/api/prompts",
      headers,
      body: JSON.stringify({ title: "分类中的提示词", body: "正文", categoryId: category.id }),
    }),
  );
  assert.equal(prompt.categoryId, category.id);

  assert.equal(
    (
      await request(port, {
        method: "POST",
        path: "/api/prompts",
        headers,
        body: JSON.stringify({ title: "坏分类", body: "正文", categoryId: "missing" }),
      })
    ).status,
    400,
  );

  const removed = await request(port, {
    method: "DELETE",
    path: `/api/categories/${encodeURIComponent(category.id)}`,
    headers,
  });
  assert.equal(removed.status, 200);
  assert.equal(json(removed).affected, 1);
  const state = json(await request(port, { path: "/api/state", headers }));
  assert.equal(state.prompts[0].categoryId, null);
});

test("剪贴板按正文调用，失败返回 502", async (t) => {
  const { port, copied } = await startService(t);
  const headers = { "X-Prompt-Hub-Token": TOKEN, "Content-Type": "application/json" };
  const text = "第一行\r\n  缩进\n\tTab 😀";
  const result = await request(port, {
    method: "POST",
    path: "/api/clipboard",
    headers,
    body: JSON.stringify({ text }),
  });
  assert.equal(result.status, 200);
  assert.equal(json(result).ok, true);
  assert.equal(copied[0], text);

  assert.equal(
    (
      await request(port, {
        method: "POST",
        path: "/api/clipboard",
        headers,
        body: JSON.stringify({ text: "" }),
      })
    ).status,
    400,
  );

  const failing = await startService(t, {
    clipboard: async () => ({ ok: false, error: "no clipboard tool" }),
  });
  const failed = await request(failing.port, {
    method: "POST",
    path: "/api/clipboard",
    headers,
    body: JSON.stringify({ text }),
  });
  assert.equal(failed.status, 502);
  assert.equal(json(failed).error.code, "clipboard_failed");
  assert.match(json(failed).error.message, /no clipboard tool/);
});

test("导出写入 Downloads，文件名不覆盖", async (t) => {
  const { port, downloadsDir } = await startService(t);
  const headers = { "X-Prompt-Hub-Token": TOKEN, "Content-Type": "application/json" };
  await request(port, {
    method: "POST",
    path: "/api/prompts",
    headers,
    body: JSON.stringify({ title: "一", body: "第一条" }),
  });
  await request(port, {
    method: "POST",
    path: "/api/prompts",
    headers,
    body: JSON.stringify({ title: "二", body: "第二条" }),
  });

  const first = json(await request(port, { method: "POST", path: "/api/backup/export", headers }));
  const second = json(await request(port, { method: "POST", path: "/api/backup/export", headers }));
  assert.equal(first.prompts, 2);
  assert.notEqual(first.path, second.path);
  assert.equal(path.dirname(first.path), downloadsDir);
  assert.match(path.basename(first.path), /^novadesk-prompt-hub-\d{8}-\d{6}(-\d+)?\.json$/);

  const snapshot = JSON.parse(await fs.readFile(first.path, "utf8"));
  assert.equal(snapshot.schemaVersion, 1);
  assert.equal(snapshot.prompts.length, 2);
  assert.equal(snapshot.prompts[0].body, "第一条");
});

test("导入预览、确认、重复导入与坏文件", async (t) => {
  const source = await startService(t);
  const headers = { "X-Prompt-Hub-Token": TOKEN, "Content-Type": "application/json" };
  await request(source.port, {
    method: "POST",
    path: "/api/prompts",
    headers,
    body: JSON.stringify({ title: "备份一", body: "第一行\n\n  保留" }),
  });
  await request(source.port, {
    method: "POST",
    path: "/api/prompts",
    headers,
    body: JSON.stringify({ title: "备份二", body: "另一条" }),
  });
  const exported = json(
    await request(source.port, { method: "POST", path: "/api/backup/export", headers }),
  );
  const text = await fs.readFile(exported.path, "utf8");

  const target = await startService(t);
  const preview = await request(target.port, {
    method: "POST",
    path: "/api/backup/import/preview",
    headers: { "X-Prompt-Hub-Token": TOKEN, "Content-Type": "application/json" },
    body: text,
  });
  assert.equal(preview.status, 200);
  const previewBody = json(preview);
  assert.equal(previewBody.summary.promptsAdded, 2);

  const applied = await request(target.port, {
    method: "POST",
    path: "/api/backup/import/apply",
    headers: { "X-Prompt-Hub-Token": TOKEN, "Content-Type": "application/json" },
    body: JSON.stringify({ previewId: previewBody.previewId }),
  });
  assert.equal(applied.status, 200);
  assert.equal(json(applied).summary.promptsAdded, 2);
  assert.equal(
    json(await request(target.port, { path: "/api/state", headers })).prompts.length,
    2,
  );

  const again = json(
    await request(target.port, {
      method: "POST",
      path: "/api/backup/import/preview",
      headers: { "X-Prompt-Hub-Token": TOKEN, "Content-Type": "application/json" },
      body: text,
    }),
  );
  assert.equal(again.summary.promptsAdded, 0);
  assert.equal(again.summary.promptsSkipped, 2);
  const againApplied = json(
    await request(target.port, {
      method: "POST",
      path: "/api/backup/import/apply",
      headers: { "X-Prompt-Hub-Token": TOKEN, "Content-Type": "application/json" },
      body: JSON.stringify({ previewId: again.previewId }),
    }),
  );
  assert.equal(againApplied.summary.promptsAdded, 0);
  assert.equal(
    json(await request(target.port, { path: "/api/state", headers })).prompts.length,
    2,
  );

  assert.equal(
    (
      await request(target.port, {
        method: "POST",
        path: "/api/backup/import/preview",
        headers: { "X-Prompt-Hub-Token": TOKEN, "Content-Type": "application/json" },
        body: "{ broken",
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await request(target.port, {
        method: "POST",
        path: "/api/backup/import/preview",
        headers: { "X-Prompt-Hub-Token": TOKEN, "Content-Type": "application/json" },
        body: JSON.stringify({ schemaVersion: 2, categories: [], prompts: [] }),
      })
    ).status,
    422,
  );
  assert.equal(
    (
      await request(target.port, {
        method: "POST",
        path: "/api/backup/import/apply",
        headers: { "X-Prompt-Hub-Token": TOKEN, "Content-Type": "application/json" },
        body: JSON.stringify({ previewId: "missing" }),
      })
    ).status,
    410,
  );
});

test("数据文件损坏时 API 报错且不覆盖原文件", async (t) => {
  const dataDir = await tempDir();
  t.after(() => cleanup(dataDir));
  const file = path.join(dataDir, "prompts.json");
  await fs.writeFile(file, "{ broken", "utf8");

  const { port } = await startService(t, { dataDir });
  const headers = { "X-Prompt-Hub-Token": TOKEN, "Content-Type": "application/json" };
  const state = await request(port, { path: "/api/state", headers });
  assert.equal(state.status, 500);
  assert.equal(json(state).error.code, "data_corrupt");

  const write = await request(port, {
    method: "POST",
    path: "/api/prompts",
    headers,
    body: JSON.stringify({ title: "不应写入", body: "正文" }),
  });
  assert.equal(write.status, 500);
  assert.equal(await fs.readFile(file, "utf8"), "{ broken");
});

test("并发 API 写入不丢记录，请求体过大被拒绝", async (t) => {
  const { port } = await startService(t);
  const headers = { "X-Prompt-Hub-Token": TOKEN, "Content-Type": "application/json" };
  const results = await Promise.all(
    Array.from({ length: 20 }, (_, index) =>
      request(port, {
        method: "POST",
        path: "/api/prompts",
        headers,
        body: JSON.stringify({ title: `并发 ${index}`, body: `正文 ${index}` }),
      }),
    ),
  );
  assert.ok(results.every((result) => result.status === 201));
  assert.equal(json(await request(port, { path: "/api/state", headers })).prompts.length, 20);

  const huge = "x".repeat(MAX_JSON_BYTES + 1024);
  const tooLarge = await request(port, {
    method: "POST",
    path: "/api/prompts",
    headers,
    body: JSON.stringify({ title: "太大", body: huge }),
  });
  assert.equal(tooLarge.status, 413);
});

test("300 条记录可搜索、导出并完整导入", async (t) => {
  const source = await startService(t);
  const state = bulkState(300);
  await fs.writeFile(
    path.join(source.dataDir, "prompts.json"),
    JSON.stringify(state, null, 2),
    "utf8",
  );

  const headers = { "X-Prompt-Hub-Token": TOKEN, "Content-Type": "application/json" };
  const loaded = json(await request(source.port, { path: "/api/state", headers }));
  assert.equal(loaded.prompts.length, 300);

  const exported = json(
    await request(source.port, { method: "POST", path: "/api/backup/export", headers }),
  );
  assert.equal(exported.prompts, 300);
  const text = await fs.readFile(exported.path, "utf8");

  const target = await startService(t);
  const preview = json(
    await request(target.port, {
      method: "POST",
      path: "/api/backup/import/preview",
      headers,
      body: text,
    }),
  );
  assert.equal(preview.summary.promptsAdded, 300);
  const applied = json(
    await request(target.port, {
      method: "POST",
      path: "/api/backup/import/apply",
      headers,
      body: JSON.stringify({ previewId: preview.previewId }),
    }),
  );
  assert.equal(applied.summary.promptsAdded, 300);
  const restored = json(await request(target.port, { path: "/api/state", headers }));
  assert.equal(restored.prompts.length, 300);
  assert.equal(restored.prompts[149].body, state.prompts[149].body);
});

test("主题偏好默认跟随、保存、清除并在新服务实例恢复", async (t) => {
  const { port, dataDir } = await startService(t);
  const headers = { "X-Prompt-Hub-Token": TOKEN, "Content-Type": "application/json" };

  assert.deepEqual(json(await request(port, { path: "/api/preferences", headers })), {
    theme: null,
  });

  const created = await request(port, {
    method: "POST",
    path: "/api/prompts",
    headers,
    body: JSON.stringify({ title: "偏好不影响提示词", body: "正文" }),
  });
  assert.equal(created.status, 201);

  const saved = await request(port, {
    method: "PUT",
    path: "/api/preferences",
    headers,
    body: JSON.stringify({ theme: "dark" }),
  });
  assert.equal(saved.status, 200);
  assert.deepEqual(json(saved), { theme: "dark" });
  assert.equal(
    json(await request(port, { path: "/api/preferences", headers })).theme,
    "dark",
  );
  assert.equal(
    json(await request(port, { path: "/api/state", headers })).prompts[0].title,
    "偏好不影响提示词",
  );

  const downloads = await tempDir();
  const restarted = createService({
    port: 0,
    token: TOKEN,
    dataDir,
    downloadsDir: downloads,
    runtimeFile: null,
    logger: { error() {} },
  });
  const restartedInfo = await restarted.start();
  t.after(async () => {
    await restarted.close();
    await cleanup(downloads);
  });
  assert.equal(
    json(
      await request(restartedInfo.port, { path: "/api/preferences", headers }),
    ).theme,
    "dark",
  );
  const cleared = await request(restartedInfo.port, {
    method: "PUT",
    path: "/api/preferences",
    headers,
    body: JSON.stringify({ theme: null }),
  });
  assert.deepEqual(json(cleared), { theme: null });
  assert.deepEqual(json(await request(restartedInfo.port, { path: "/api/preferences", headers })), {
    theme: null,
  });
});

test("主题偏好 API 拒绝未授权、缺失字段和非法值", async (t) => {
  const { port } = await startService(t);
  const headers = { "X-Prompt-Hub-Token": TOKEN, "Content-Type": "application/json" };

  assert.equal((await request(port, { path: "/api/preferences" })).status, 401);
  assert.equal(
    (
      await request(port, {
        path: "/api/preferences",
        headers: { "X-Prompt-Hub-Token": TOKEN, Origin: "https://evil.example" },
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await request(port, {
        path: "/api/preferences",
        headers: { "X-Prompt-Hub-Token": TOKEN, Origin: "null" },
      })
    ).status,
    200,
  );
  for (const body of [
    "{}",
    JSON.stringify({ theme: "sepia" }),
    JSON.stringify({ theme: true }),
    JSON.stringify({ theme: 1 }),
    JSON.stringify({ theme: [] }),
  ]) {
    const response = await request(port, {
      method: "PUT",
      path: "/api/preferences",
      headers,
      body,
    });
    assert.equal(response.status, 400, body);
  }
});

test("主题偏好写入失败返回真实错误且保留旧值", async (t) => {
  if (typeof process.getuid === "function" && process.getuid() === 0) {
    t.skip("以 root 运行时无法用权限位模拟写入失败");
    return;
  }
  const { port, dataDir } = await startService(t);
  const headers = { "X-Prompt-Hub-Token": TOKEN, "Content-Type": "application/json" };
  await request(port, {
    method: "PUT",
    path: "/api/preferences",
    headers,
    body: JSON.stringify({ theme: "dark" }),
  });

  await fs.chmod(dataDir, 0o500);
  try {
    const failed = await request(port, {
      method: "PUT",
      path: "/api/preferences",
      headers,
      body: JSON.stringify({ theme: "light" }),
    });
    assert.equal(failed.status, 500);
    assert.equal(json(failed).error.code, "preferences_write_failed");
  } finally {
    await fs.chmod(dataDir, 0o700);
  }
  assert.deepEqual(json(await request(port, { path: "/api/preferences", headers })), {
    theme: "dark",
  });
});

test("损坏或未知版本的偏好文件不会被普通 PUT 覆盖", async (t) => {
  const { port, dataDir } = await startService(t);
  const headers = { "X-Prompt-Hub-Token": TOKEN, "Content-Type": "application/json" };
  const file = path.join(dataDir, "preferences.json");

  const created = await request(port, {
    method: "POST",
    path: "/api/prompts",
    headers,
    body: JSON.stringify({ title: "偏好损坏时仍保留", body: "正文" }),
  });
  assert.equal(created.status, 201);

  const cases = [
    ["{ broken", "preferences_corrupt"],
    [JSON.stringify({ schemaVersion: 2, theme: "dark" }), "preferences_version"],
  ];
  for (const [content, code] of cases) {
    await fs.writeFile(file, content, "utf8");
    const read = await request(port, { path: "/api/preferences", headers });
    assert.equal(read.status, 500);
    assert.equal(json(read).error.code, code);

    for (const theme of ["light", null]) {
      const response = await request(port, {
        method: "PUT",
        path: "/api/preferences",
        headers,
        body: JSON.stringify({ theme }),
      });
      assert.equal(response.status, 500, `${code} / ${String(theme)}`);
      assert.equal(json(response).error.code, code);
      assert.equal(await fs.readFile(file, "utf8"), content);
    }
  }

  assert.equal(
    json(await request(port, { path: "/api/state", headers })).prompts[0].title,
    "偏好损坏时仍保留",
  );
});
