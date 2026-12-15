/**
 * MCP 状态服务测试：写入模式判定、令牌脱敏、Library 缺失回退与配置复制。
 */

import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { importTs } from "./helpers/ts-import.mjs";

const TOKEN = "sk-sqlens-test-token-9f3a";

/**
 * 构造状态服务与临时 Library 文件。
 *
 * @param {object} [options] Library 内容与设置覆盖
 * @returns {Promise<{service:any, settings:any, libraryFile:string}>} 测试对象
 */
async function createService(options = {}) {
  const { McpStatusService } = await importTs("daemon/src/services/mcpStatus.ts");
  const { SettingsService } = await importTs("daemon/src/services/settings.ts");
  const dir = mkdtempSync(join(tmpdir(), "sqlens-mcp-"));
  const libraryFile = join(dir, "library.json");
  const settingsFile = join(dir, "settings.json");
  if (options.library) {
    writeFileSync(libraryFile, JSON.stringify(options.library), "utf8");
  }
  const previous = process.env.SQLENS_LIBRARY_FILE;
  process.env.SQLENS_LIBRARY_FILE = libraryFile;
  const settings = new SettingsService(settingsFile);
  if (options.settings) { settings.save(options.settings); }
  return { service: new McpStatusService(settings), settings, libraryFile, previous };
}

/** 恢复环境变量，避免用例之间互相影响。 */
function restore(previous) {
  if (previous === undefined) { delete process.env.SQLENS_LIBRARY_FILE; }
  else { process.env.SQLENS_LIBRARY_FILE = previous; }
}

/** 默认设置下应为只读模式。 */
test("默认设置返回只读写入模式", async () => {
  const ctx = await createService();
  try {
    const status = ctx.service.getStatus();
    assert.equal(status.readOnly, true);
    assert.equal(status.writeMode, "readonly");
    assert.equal(status.source, "default");
    assert.equal(status.port, 37421);
    assert.equal(status.endpoint, "http://127.0.0.1:37421/mcp");
    assert.ok(status.toolCount > 0);
  } finally {
    restore(ctx.previous);
  }
});

/** 关闭只读并允许写入时为 write 模式。 */
test("关闭只读并允许写入返回 write 模式", async () => {
  const ctx = await createService({ settings: { readOnly: false, allowWrite: true } });
  try {
    assert.equal(ctx.service.getStatus().writeMode, "write");
  } finally {
    restore(ctx.previous);
  }
});

/** 再开启 DDL 时为 ddl 模式。 */
test("允许 DDL 时返回 ddl 模式", async () => {
  const ctx = await createService({
    settings: { readOnly: false, allowWrite: true, allowDdl: true },
  });
  try {
    assert.equal(ctx.service.getStatus().writeMode, "ddl");
  } finally {
    restore(ctx.previous);
  }
});

/** Library 存在时读取端点，且令牌只保留末四位。 */
test("Library 端点生效且令牌脱敏", async () => {
  const ctx = await createService({
    library: {
      mcp: [{
        name: "novadesk-sqlens-page",
        url: "http://127.0.0.1:37421/mcp",
        headers: { Authorization: `Bearer ${TOKEN}` },
        agents: ["codex"],
      }],
    },
  });
  try {
    const status = ctx.service.getStatus();
    assert.equal(status.endpoint, "http://127.0.0.1:37421/mcp");
    assert.equal(status.port, 37421);
    assert.equal(status.source, "library");
    assert.equal(status.hasToken, true);
    assert.ok(!status.tokenMasked.includes(TOKEN), "脱敏结果不应包含原始令牌");
    assert.ok(status.tokenMasked.endsWith(TOKEN.slice(-4)), "脱敏结果应保留末四位");
    assert.ok(status.configPath.endsWith("library.json"), "配置路径应指向 Library 文件");
  } finally {
    restore(ctx.previous);
  }
});

/** 复制配置必须携带完整令牌，供客户端直接使用。 */
test("复制配置返回完整 Authorization", async () => {
  const ctx = await createService({
    library: {
      mcp: [{
        name: "novadesk-sqlens-page",
        url: "http://127.0.0.1:37421/mcp",
        headers: { Authorization: `Bearer ${TOKEN}` },
        agents: [],
      }],
    },
  });
  try {
    const config = ctx.service.getConfig();
    assert.equal(config.mcpServers["novadesk-sqlens-page"].type, "http");
    assert.equal(config.mcpServers["novadesk-sqlens-page"].url, "http://127.0.0.1:37421/mcp");
    assert.equal(config.mcpServers["novadesk-sqlens-page"].headers.Authorization, `Bearer ${TOKEN}`);
  } finally {
    restore(ctx.previous);
  }
});
