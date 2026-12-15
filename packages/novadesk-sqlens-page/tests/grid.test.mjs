/**
 * 网格编辑服务测试：目标表解析与 DML 生成。
 */

import assert from "node:assert/strict";
import test from "node:test";
import { importTs } from "./helpers/ts-import.mjs";

/**
 * 构造一个只记录 SQL 的假驱动。
 *
 * @param {string} driverType 驱动类型
 * @returns {{driver:object,executed:string[]}} 假驱动与执行记录
 */
function createDriver(driverType = "postgres") {
  const executed = [];
  return {
    executed,
    driver: {
      driverType,
      escapeIdentifier: name => `"${name}"`,
      escapeValue: value => {
        if (value === null || value === undefined) { return "NULL"; }
        if (typeof value === "number") { return String(value); }
        return `'${String(value).replace(/'/g, "''")}'`;
      },
      query: async sql => {
        executed.push(sql);
        return { columns: [], rows: [], affectedRows: 1, executionTime: 1, truncated: false, messages: [] };
      },
    },
  };
}

/**
 * 构造使用假驱动的 GridService。
 *
 * @param {object} driver 假驱动
 * @returns {Promise<any>} GridService 实例
 */
async function createGrid(driver) {
  const { GridService } = await importTs("daemon/src/services/grid.ts");
  const { SettingsService } = await importTs("daemon/src/services/settings.ts");
  const connections = { getDriver: () => ({ id: "c1", config: {}, driver }) };
  return new GridService(connections, new SettingsService("/nonexistent/sqlens-settings.json"));
}

const columns = [
  { name: "id", isPrimaryKey: true, isAutoIncrement: true },
  { name: "name", isPrimaryKey: false, isAutoIncrement: false },
];

/** 简单单表 SELECT 应解析出表名与 schema。 */
test("解析单表 SELECT 的目标表", async () => {
  const { extractSingleTableFromQuery, resolveGridEditTarget } = await importTs("daemon/src/services/grid.ts");
  assert.equal(extractSingleTableFromQuery("SELECT * FROM public.users WHERE id = 1"), "public.users");
  assert.equal(extractSingleTableFromQuery("SELECT * FROM `users`"), "users");
  assert.equal(extractSingleTableFromQuery("SELECT * FROM a JOIN b ON a.id = b.id"), undefined);
  assert.equal(extractSingleTableFromQuery("SELECT DISTINCT name FROM users"), undefined);
  assert.deepEqual(
    resolveGridEditTarget(undefined, undefined, "SELECT * FROM sales.orders"),
    { tableName: "orders", schemaName: "sales" },
  );
});

/** 修改行应按主键生成 UPDATE。 */
test("预览修改行生成 UPDATE", async () => {
  const { driver } = createDriver();
  const grid = await createGrid(driver);
  const preview = grid.preview({
    querySql: "SELECT * FROM public.users",
    columns,
    rows: [{ status: "modified", data: [1, "new"], original: [1, "old"], changedCols: [1] }],
  });
  assert.equal(preview.count, 1);
  assert.match(preview.sql, /UPDATE "public"\."users" SET "name" = 'new' WHERE "id" = 1/);
});

/** 插入行应跳过 null 列。 */
test("预览新增行跳过 null 列", async () => {
  const { driver } = createDriver();
  const grid = await createGrid(driver);
  const preview = grid.preview({
    table: "users",
    schema: "public",
    columns,
    rows: [{ status: "added", data: [null, "alice"], original: [], changedCols: [] }],
  });
  assert.match(preview.sql, /INSERT INTO "public"\."users" \("name"\) VALUES \('alice'\)/);
});

/** 删除行应使用原始值定位。 */
test("预览删除行生成 DELETE", async () => {
  const { driver } = createDriver();
  const grid = await createGrid(driver);
  const preview = grid.preview({
    table: "users",
    columns,
    rows: [{ status: "deleted", data: [], original: [7, "bob"], changedCols: [] }],
  });
  assert.match(preview.sql, /DELETE FROM "users" WHERE "id" = 7/);
});

/** 保存时应逐条执行生成的语句。 */
test("应用变更执行 DML", async () => {
  const { driver, executed } = createDriver();
  const grid = await createGrid(driver);
  const result = await grid.apply({
    table: "users",
    columns,
    rows: [
      { status: "modified", data: [1, "new"], original: [1, "old"], changedCols: [1] },
      { status: "deleted", data: [], original: [2, "gone"], changedCols: [] },
    ],
  });
  assert.equal(result.applied, 2);
  assert.equal(executed.length, 2);
});

/** 驱动实现 applyRowEdits 时应优先使用驱动能力。 */
test("驱动行编辑优先于生成 DML", async () => {
  const { driver, executed } = createDriver("mongodb");
  driver.applyRowEdits = async () => 3;
  const grid = await createGrid(driver);
  const result = await grid.apply({
    table: "users",
    columns,
    rows: [{ status: "modified", data: [1, "new"], original: [1, "old"], changedCols: [1] }],
  });
  assert.equal(result.applied, 3);
  assert.equal(executed.length, 0);
});

/** 复杂查询应拒绝编辑。 */
test("复杂查询拒绝编辑", async () => {
  const { driver } = createDriver();
  const grid = await createGrid(driver);
  assert.throws(() => grid.preview({
    querySql: "SELECT * FROM a JOIN b ON a.id = b.id",
    columns,
    rows: [{ status: "deleted", data: [], original: [1, "x"], changedCols: [] }],
  }), /简单单表查询/);
});

/** Redis 原生网格分页不得生成 SQL。 */
test("Redis 网格分页使用原生读取接口", async () => {
  const { driver, executed } = createDriver("redis");
  driver.getKeyList = async () => ({
    hasMore: false,
    result: { columns: [{ name: "key" }], rows: [["k1"]], affectedRows: 0, executionTime: 0, truncated: false, messages: [] },
  });
  driver.getEntryList = async () => ({
    hasMore: false,
    result: { columns: [{ name: "value" }], rows: [["v1"]], affectedRows: 0, executionTime: 0, truncated: false, messages: [] },
  });
  const grid = await createGrid(driver);
  const groupPage = await grid.page({ table: "Strings", page: 0, pageSize: 10 });
  assert.equal(groupPage.result.rows[0][0], "k1");
  assert.match(groupPage.querySql, /SCAN/);
  const encoded = "rk:" + Buffer.from("string\u0000k1").toString("base64url");
  const entryPage = await grid.page({ table: encoded, page: 0, pageSize: 10 });
  assert.equal(entryPage.result.rows[0][0], "v1");
  assert.match(entryPage.querySql, /STRING k1/);
  assert.equal(executed.length, 0);
});
