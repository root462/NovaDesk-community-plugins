/**
 * 设置服务测试：默认值、类型校验、数值下限与持久化。
 */

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { importTs } from "./helpers/ts-import.mjs";

/**
 * 创建独立设置文件与服务实例。
 *
 * @returns {Promise<{settings:object, file:string}>} 服务实例与文件路径
 */
async function createSettings() {
  const { SettingsService } = await importTs("daemon/src/services/settings.ts");
  const dir = mkdtempSync(join(tmpdir(), "sqlens-settings-"));
  const file = join(dir, "settings.json");
  return { settings: new SettingsService(file), file };
}

/** 首次运行应返回只读、禁写的安全默认值。 */
test("缺失设置文件时返回安全默认值", async () => {
  const { settings } = await createSettings();
  assert.deepEqual(settings.get(), {
    readOnly: true,
    allowWrite: false,
    allowDdl: false,
    maxRows: 1000,
    timeoutMs: 60_000,
    maskSensitiveColumns: true,
    safeMode: true,
    autoSaveQueries: false,
    autoUppercaseKeywords: false,
    defaultRowsPerPage: 100,
    mcpAllowedConnections: [],
    mcpBlockedTables: [],
    redisScanCount: 100,
    redisMaxValuePreview: 512,
    clickhouseStringMaxBytes: 512,
  });
});

/** 保存后应写入文件，并能被新实例读取。 */
test("保存设置并持久化", async () => {
  const { settings, file } = await createSettings();
  const saved = settings.save({ allowWrite: true, maxRows: 50, timeoutMs: 5_000 });

  assert.equal(saved.allowWrite, true);
  assert.equal(saved.maxRows, 50);
  assert.equal(saved.timeoutMs, 5_000);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), saved);

  const { SettingsService } = await importTs("daemon/src/services/settings.ts");
  assert.deepEqual(new SettingsService(file).get(), saved);
});

/** 类型不正确的字段应被忽略，保留原值。 */
test("忽略类型不正确的字段", async () => {
  const { settings } = await createSettings();
  settings.save({ allowWrite: true });
  const saved = settings.save({
    allowWrite: "yes",
    maxRows: "100",
    unknown: true,
  });

  assert.equal(saved.allowWrite, true);
  assert.equal(saved.maxRows, 1000);
  assert.equal(saved.unknown, undefined);
});

/** 数值低于下限时应回退默认值，避免查询失控。 */
test("数值下限保护", async () => {
  const { settings } = await createSettings();
  const saved = settings.save({ maxRows: 0, timeoutMs: 10 });
  assert.equal(saved.maxRows, 1000);
  assert.equal(saved.timeoutMs, 60_000);
});

/** 配置文件损坏时应回退默认值，并在下次保存时重写。 */
test("配置文件损坏时回退默认值", async () => {
  const { settings, file } = await createSettings();
  writeFileSync(file, "{not json", "utf8");

  assert.equal(settings.get().readOnly, true);
  const saved = settings.save({ maxRows: 200 });
  assert.equal(saved.maxRows, 200);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), saved);
});

/** 数组字段应接受字符串数组，并去除空白与空项。 */
test("数组字段规范化并忽略非字符串项", async () => {
  const { settings } = await createSettings();
  const saved = settings.save({
    mcpAllowedConnections: [" local ", "", 42, "prod"],
    mcpBlockedTables: "users",
  });

  assert.deepEqual(saved.mcpAllowedConnections, ["local", "prod"]);
  assert.deepEqual(saved.mcpBlockedTables, []);
});

/** 新增数值项低于下限时应回退默认值。 */
test("新增数值项下限保护", async () => {
  const { settings } = await createSettings();
  const saved = settings.save({
    defaultRowsPerPage: 1,
    redisScanCount: 0,
    redisMaxValuePreview: -1,
    clickhouseStringMaxBytes: -5,
  });

  assert.equal(saved.defaultRowsPerPage, 100);
  assert.equal(saved.redisScanCount, 100);
  assert.equal(saved.redisMaxValuePreview, 512);
  assert.equal(saved.clickhouseStringMaxBytes, 512);
});
