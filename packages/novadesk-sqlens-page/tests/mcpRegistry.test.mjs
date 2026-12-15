/**
 * Library MCP 注册测试：新增、更新、复用 novadesk 条目、清理历史条目与 applied 下发。
 */

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { registerSqlensMcp } from "../lib/mcpRegistry.mjs";

const TOKEN = "unit-test-token-1234";
const URL = "http://127.0.0.1:37421/mcp";
const GATEWAY = "http://127.0.0.1:3425/mcp/novadesk/tools/novadesk-sqlens-page";

/**
 * 创建临时 Library 文件。
 *
 * @param {object} [data] 初始内容，缺省时不创建文件
 * @returns {{file:string, read:Function, cleanup:Function}} 测试对象
 */
function tempLibrary(data) {
  const dir = mkdtempSync(join(tmpdir(), "sqlens-mcp-registry-"));
  const file = join(dir, "library.json");
  if (data !== undefined) {
    writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  }
  return {
    file,
    read: () => JSON.parse(readFileSync(file, "utf8")),
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

/** 文件不存在时创建完整骨架并写入端点与令牌。 */
test("Library 缺失时创建 novadesk-sqlens-page 条目", () => {
  const library = tempLibrary();
  try {
    const result = registerSqlensMcp({ file: library.file, url: URL, token: TOKEN });
    assert.equal(result.updated, true);
    assert.equal(result.entry.name, "novadesk-sqlens-page");
    assert.equal(result.entry.transport, "http");
    assert.equal(result.entry.url, URL);
    assert.equal(result.entry.headers.Authorization, `Bearer ${TOKEN}`);
    assert.deepEqual(result.entry.agents, ["claude", "codex"]);

    const data = library.read();
    assert.equal(data.mcp.length, 1);
    assert.deepEqual(data.applied.claude.mcp, ["novadesk-sqlens-page"]);
    assert.deepEqual(data.applied.codex.mcp, ["novadesk-sqlens-page"]);
    assert.equal(statSync(library.file).mode & 0o777, 0o600);
  } finally {
    library.cleanup();
  }
});

/** 已存在非托管条目时补齐传输信息，保留 agents、其他字段与助手配置。 */
test("更新已有条目并保留下发助手", () => {
  const library = tempLibrary({
    instructions: "keep me",
    mcp: [
      {
        name: "novadesk-sqlens-page",
        transport: "stdio",
        command: "sqlens",
        args: ["mcp"],
        env: { FOO: "1" },
        url: "http://127.0.0.1:1/mcp",
        headers: { "X-Trace": "1" },
        agents: ["copilot", "trae-cn"],
      },
      { name: "other", transport: "stdio", command: "other" },
    ],
    applied: {
      copilot: { mcp: ["other"], skills: ["s1"] },
      "trae-cn": { mcp: [] },
    },
  });
  try {
    const result = registerSqlensMcp({ file: library.file, url: URL, token: TOKEN });
    assert.equal(result.updated, true);

    const data = library.read();
    const entry = data.mcp.find(item => item.name === "novadesk-sqlens-page");
    assert.equal(entry.transport, "http");
    assert.equal(entry.url, URL);
    assert.equal(entry.headers.Authorization, `Bearer ${TOKEN}`);
    assert.equal(entry.headers["X-Trace"], "1", "应保留额外请求头");
    assert.deepEqual(entry.agents, ["copilot", "trae-cn"]);
    assert.equal(entry.command, undefined);
    assert.equal(entry.args, undefined);
    assert.equal(entry.env, undefined);

    assert.equal(data.instructions, "keep me");
    assert.equal(data.mcp.length, 2, "其他 MCP 条目不得改动");
    assert.deepEqual(data.applied.copilot.mcp, ["other", "novadesk-sqlens-page"]);
    assert.deepEqual(data.applied.copilot.skills, ["s1"]);
    assert.deepEqual(data.applied["trae-cn"].mcp, ["novadesk-sqlens-page"]);
  } finally {
    library.cleanup();
  }
});

/**
 * novadesk 托管的条目只补 headers 与 agents。
 *
 * novadesk 把插件工具挂在自家网关下，URL 与 transport 由 novadesk 维护；
 * 改写 URL 会绕过 novadesk 的工具路由，因此必须原样保留。
 */
test("复用 novadesk 托管条目且不改写 URL", () => {
  const library = tempLibrary({
    mcp: [{
      name: "novadesk-sqlens-page",
      transport: "http",
      url: GATEWAY,
      agents: ["claude"],
      local: true,
      plugin: "novadesk-sqlens-page",
    }],
    applied: { claude: { mcp: ["novadesk-sqlens-page"] } },
  });
  try {
    const result = registerSqlensMcp({ file: library.file, url: URL, token: TOKEN });
    assert.equal(result.updated, true);
    assert.equal(result.entry.url, GATEWAY, "不得覆盖 novadesk 生成的网关地址");
    assert.equal(result.entry.transport, "http");
    assert.equal(result.entry.headers.Authorization, `Bearer ${TOKEN}`);
    assert.deepEqual(result.entry.agents, ["claude"]);
    assert.equal(result.entry.local, true);
    assert.equal(result.entry.plugin, "novadesk-sqlens-page");

    const data = library.read();
    assert.equal(data.mcp.length, 1, "不得新增第二条记录");
    assert.deepEqual(data.applied.claude.mcp, ["novadesk-sqlens-page"]);
  } finally {
    library.cleanup();
  }
});

/** 历史条目名与本机旧条目会被清理，避免同名工具重复下发。 */
test("清理历史重复条目", () => {
  const library = tempLibrary({
    mcp: [
      { name: "novadesk-sqlens", transport: "stdio", command: "a" },
      { name: "sqlens-novadesk", transport: "stdio", command: "b" },
      { name: "sqlens", transport: "http", url: "http://127.0.0.1:1/mcp", agents: ["claude"] },
      { name: "sqlens-remote", transport: "http", url: "https://example.com/mcp" },
    ],
    applied: { claude: { mcp: ["novadesk-sqlens", "sqlens"] } },
  });
  try {
    const result = registerSqlensMcp({ file: library.file, url: URL, token: TOKEN });
    assert.deepEqual(result.removed.sort(), ["novadesk-sqlens", "sqlens", "sqlens-novadesk"]);

    const data = library.read();
    assert.deepEqual(
      data.mcp.map(item => item.name),
      ["sqlens-remote", "novadesk-sqlens-page"],
      "只清理本机历史条目，保留用户自建的远端同名配置",
    );
    assert.deepEqual(
      data.applied.claude.mcp,
      ["novadesk-sqlens-page"],
      "已清理条目在 applied 中的悬空引用一并剔除",
    );
  } finally {
    library.cleanup();
  }
});

/** 内容未变化时不重写文件，避免触发 novadesk 的路径监视。 */
test("重复注册内容一致时不写文件", () => {
  const library = tempLibrary();
  try {
    assert.equal(registerSqlensMcp({ file: library.file, url: URL, token: TOKEN }).updated, true);
    const before = readFileSync(library.file, "utf8");
    const result = registerSqlensMcp({ file: library.file, url: URL, token: TOKEN });
    assert.equal(result.updated, false);
    assert.equal(readFileSync(library.file, "utf8"), before);
  } finally {
    library.cleanup();
  }
});
