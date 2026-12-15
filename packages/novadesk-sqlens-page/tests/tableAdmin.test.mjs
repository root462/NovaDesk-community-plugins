/**
 * 表运维服务测试：驱动能力、SQL 方言与数据导入导出。
 */

import assert from "node:assert/strict";
import test from "node:test";
import { importTs } from "./helpers/ts-import.mjs";

/**
 * 构造只记录 SQL 的假驱动。
 *
 * @param {string} driverType 驱动类型
 * @param {object} [options] 查询结果与列信息覆盖
 * @returns {{driver:object,executed:string[]}} 假驱动与执行记录
 */
function createDriver(driverType, options = {}) {
  const executed = [];
  const columns = options.columns || [
    { name: "id", type: "INTEGER", nullable: false, isPrimaryKey: true, isAutoIncrement: true },
    { name: "name", type: "TEXT", nullable: true },
  ];
  return {
    executed,
    driver: {
      driverType,
      escapeIdentifier: name => `"${String(name).replace(/"/g, '""')}"`,
      escapeValue: value => {
        if (value === null || value === undefined) { return "NULL"; }
        if (typeof value === "number") { return String(value); }
        if (typeof value === "boolean") { return value ? "TRUE" : "FALSE"; }
        return `'${String(value).replace(/'/g, "''")}'`;
      },
      getTables: async () => [{ name: "users", type: "table" }],
      getColumns: async () => columns,
      query: async sql => {
        executed.push(sql);
        if (/^SELECT \* FROM/.test(sql)) {
          return {
            columns: [{ name: "id" }, { name: "name" }],
            rows: [[1, "alice"], [2, "bob"]],
          };
        }
        return { columns: [], rows: [], affectedRows: 1 };
      },
    },
  };
}

/**
 * 构造使用假驱动的表运维服务。
 *
 * @param {object} driver 假驱动
 * @returns {Promise<any>} TableAdminService 实例
 */
async function createService(driver) {
  const { TableAdminService } = await importTs("daemon/src/services/tableAdmin.ts");
  const connections = { getDriver: () => ({ id: "c1", config: {}, driver }) };
  return new TableAdminService(connections);
}

/** SQLite 自增列内联声明后不再生成表级主键。 */
test("SQLite 自增主键不生成表级 PRIMARY KEY", async () => {
  const { driver, executed } = createDriver("sqlite");
  const service = await createService(driver);
  await service.createTable({
    table: "users",
    columns: [
      { name: "id", type: "INTEGER", isPrimaryKey: true, isAutoIncrement: true },
      { name: "name", type: "TEXT" },
    ],
  });
  assert.match(executed[0], /"id" INTEGER PRIMARY KEY AUTOINCREMENT/);
  assert.doesNotMatch(executed[0], /PRIMARY KEY \(/);
});

/** SQLite 存在自增列时，其他列不能再设主键。 */
test("SQLite 拒绝第二个主键列", async () => {
  const { driver } = createDriver("sqlite");
  const service = await createService(driver);
  await assert.rejects(
    () => service.createTable({
      table: "users",
      columns: [
        { name: "id", type: "INTEGER", isPrimaryKey: true, isAutoIncrement: true },
        { name: "name", type: "TEXT", isPrimaryKey: true },
      ],
    }),
    /SQLite 存在自增主键时/,
  );
});

/** 列名首尾空格先归一化，再判断 SQLite 自增主键与第二主键。 */
test("SQLite 列名空格不影响主键判断", async () => {
  const { driver, executed } = createDriver("sqlite");
  const service = await createService(driver);
  await service.createTable({
    table: "users",
    columns: [
      { name: " id ", type: "INTEGER", isPrimaryKey: true, isAutoIncrement: true },
      { name: " name ", type: "TEXT" },
    ],
  });
  assert.match(executed[0], /"id" INTEGER PRIMARY KEY AUTOINCREMENT/);
  assert.match(executed[0], /"name" TEXT/);
  assert.doesNotMatch(executed[0], /PRIMARY KEY \(/);
  await assert.rejects(
    () => service.createTable({
      table: "users",
      columns: [
        { name: " id ", type: "INTEGER", isPrimaryKey: true, isAutoIncrement: true },
        { name: " name ", type: "TEXT", isPrimaryKey: true },
      ],
    }),
    /SQLite 存在自增主键时/,
  );
});

/** ClickHouse 只允许 DDL 与数据导入导出，不允许建表与建库。 */
test("ClickHouse 拒绝建表与建库", async () => {
  const { driver } = createDriver("clickhouse");
  const service = await createService(driver);
  await assert.rejects(
    () => service.createTable({ table: "users", columns: [{ name: "id", type: "UInt64" }] }),
    /建表暂不支持 clickhouse/,
  );
  await assert.rejects(
    () => service.createDatabase({ database: "demo" }),
    /建库暂不支持 clickhouse/,
  );
});

/** MSSQL 重命名与复制使用各自的方言。 */
test("MSSQL 重命名与复制使用方言", async () => {
  const { driver, executed } = createDriver("mssql");
  const service = await createService(driver);
  await service.rename({ table: "users", schema: "dbo", newName: "users_old" });
  await service.copy({ table: "users", schema: "dbo", newName: "users_copy" });
  assert.match(executed[0], /^EXEC sp_rename 'dbo\.users', 'users_old'$/);
  assert.match(executed[1], /^SELECT \* INTO "dbo"\."users_copy" FROM "dbo"\."users"$/);
});

/** 导入按列名生成多行 INSERT，并统计写入行数。 */
test("导入使用多行 INSERT", async () => {
  const { driver, executed } = createDriver("postgresql");
  const service = await createService(driver);
  const result = await service.importData({
    table: "users",
    rows: [{ id: 1, name: "alice" }, { id: 2, name: "bob" }],
  });
  assert.equal(result.inserted, 2);
  assert.deepEqual(result.errors, []);
  assert.match(executed[0], /^INSERT INTO "users" \("id", "name"\) VALUES \(1, 'alice'\), \(2, 'bob'\)$/);
});

/** 整表导出不追加 LIMIT，返回全部行。 */
test("整表导出不追加 LIMIT", async () => {
  const { driver, executed } = createDriver("postgresql");
  const service = await createService(driver);
  const result = await service.exportTable({ table: "users" });
  assert.equal(executed[0], 'SELECT * FROM "users"');
  assert.deepEqual(result.columns, ["id", "name"]);
  assert.equal(result.rows.length, 2);
});
