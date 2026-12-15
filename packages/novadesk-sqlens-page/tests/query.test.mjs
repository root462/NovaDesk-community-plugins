/**
 * 查询服务测试：行数上限下推为 SQL LIMIT。
 */

import assert from "node:assert/strict";
import test from "node:test";
import { importTs } from "./helpers/ts-import.mjs";

/**
 * 构造记录执行 SQL 的假驱动。
 *
 * @param {string} driverType 驱动类型
 * @param {number} rowCount 每次查询返回的行数
 * @returns {{driver:object,executed:string[]}} 假驱动与执行记录
 */
function createDriver(driverType = "mysql", rowCount = 0) {
  const executed = [];
  return {
    executed,
    driver: {
      driverType,
      query: async sql => {
        executed.push(sql);
        const rows = Array.from({ length: rowCount }, (_, index) => [index]);
        return { columns: [], rows, affectedRows: 0, executionTime: 1, truncated: false, messages: [] };
      },
      cancelQuery: () => {},
    },
  };
}

/**
 * 构造使用假驱动的 QueryService。
 *
 * @param {object} driver 假驱动
 * @returns {Promise<any>} QueryService 实例
 */
async function createService(driver) {
  const { QueryService } = await importTs("daemon/src/services/query.ts");
  const connections = { getDriver: () => ({ id: "c1", config: { name: "local" }, driver }) };
  return new QueryService(connections);
}

/** 普通 SELECT 应追加 LIMIT，且多取一行用于判定截断。 */
test("SELECT 追加 LIMIT 并截断结果", async () => {
  const { driver, executed } = createDriver("mysql", 20);
  const service = await createService(driver);
  const result = await service.run("c1", "select * from kb_knowledge_collect_raw;", { maxRows: 10 });
  assert.equal(executed[0], "select * from kb_knowledge_collect_raw\nLIMIT 11");
  assert.equal(result.rows.length, 10);
  assert.equal(result.truncated, true);
});

/** 已含 LIMIT 的语句保持原样。 */
test("已含 LIMIT 时不改写", async () => {
  const { applyLimitPushdown } = await importTs("daemon/src/services/query.ts");
  const sql = "select * from t limit 5";
  assert.deepEqual(applyLimitPushdown(sql, 10, "mysql"), { sql, applied: false });
});

/** 写操作、多语句与非 SQL 驱动不改写。 */
test("写操作、多语句与非 SQL 驱动不改写", async () => {
  const { applyLimitPushdown } = await importTs("daemon/src/services/query.ts");
  assert.equal(applyLimitPushdown("update t set a = 1", 10, "mysql").applied, false);
  assert.equal(applyLimitPushdown("select 1; select 2;", 10, "mysql").applied, false);
  assert.equal(applyLimitPushdown("select * from t", 10, "redis").applied, false);
  assert.equal(applyLimitPushdown("select * from t", 10, "mssql").applied, false);
});

/** 字符串与注释中的关键字不应影响判定。 */
test("字符串与注释中的关键字不误判", async () => {
  const { applyLimitPushdown } = await importTs("daemon/src/services/query.ts");
  const sql = "select * from t where name = 'limit 1' -- delete from t";
  const rewritten = applyLimitPushdown(sql, 10, "mysql");
  assert.equal(rewritten.applied, true);
  assert.match(rewritten.sql, /LIMIT 11$/);
});

/** WITH 查询同样可以追加 LIMIT。 */
test("WITH 查询追加 LIMIT", async () => {
  const { applyLimitPushdown } = await importTs("daemon/src/services/query.ts");
  const rewritten = applyLimitPushdown("with c as (select 1) select * from c", 20, "postgresql");
  assert.equal(rewritten.applied, true);
  assert.match(rewritten.sql, /LIMIT 21$/);
});

/** AI 工具调用带 guard，不做下推，保持原语义。 */
test("guard 调用保持原语句", async () => {
  const { driver, executed } = createDriver("mysql", 3);
  const service = await createService(driver);
  await service.run("c1", "select * from t", {
    maxRows: 10,
    guard: { readOnly: true, allowWrite: false },
  });
  assert.equal(executed[0], "select * from t");
});

/** 简单 SELECT 应改写为服务端分页，并通过多取一行判断 hasMore。 */
test("简单 SELECT 服务端分页", async () => {
  const { applySqlPagination } = await importTs("daemon/src/services/query.ts");
  assert.deepEqual(applySqlPagination("select * from t", 2, 10, "mysql"), {
    sql: "select * from t\nLIMIT 11 OFFSET 20",
    applied: true,
  });
});

/** 服务端分页应根据多取的一行精确判断 hasMore。 */
test("服务端分页精确判断 hasMore", async () => {
  const moreDriver = createDriver("mysql", 11);
  const moreService = await createService(moreDriver.driver);
  const moreResult = await moreService.run("c1", "select * from t", { maxRows: 10, page: 0, pageSize: 10 });
  assert.equal(moreResult.rows.length, 10);
  assert.equal(moreResult.pagination.hasMore, true);

  const exactDriver = createDriver("mysql", 10);
  const exactService = await createService(exactDriver.driver);
  const exactResult = await exactService.run("c1", "select * from t", { maxRows: 10, page: 0, pageSize: 10 });
  assert.equal(exactResult.rows.length, 10);
  assert.equal(exactResult.pagination.hasMore, false);
});

/** 已有 LIMIT 的复杂 SQL 不改写，返回可降级原因。 */
test("复杂 SQL 不服务端分页", async () => {
  const { applySqlPagination } = await importTs("daemon/src/services/query.ts");
  const rewritten = applySqlPagination("select * from t limit 5", 0, 10, "mysql");
  assert.equal(rewritten.applied, false);
  assert.equal(rewritten.reason, "clause");
});

/** 总数统计使用子查询包裹原 SQL，成功时返回真实数量。 */
test("简单 SELECT 异步统计总数", async () => {
  const { buildCountSql } = await importTs("daemon/src/services/query.ts");
  assert.deepEqual(buildCountSql("select * from t where a = 1", "postgresql"), {
    sql: "SELECT COUNT(*) AS total FROM (select * from t where a = 1) AS __sqlens_count",
    applied: true,
  });

  const { driver } = createDriver("mysql", 0);
  driver.query = async () => ({
    columns: [], rows: [[123]], affectedRows: 0, executionTime: 1, truncated: false, messages: [],
  });
  const service = await createService(driver);
  assert.deepEqual(await service.count("c1", "select * from t"), {
    available: true,
    totalRows: 123,
    querySql: "SELECT COUNT(*) AS total FROM (select * from t) AS __sqlens_count",
  });
});

/** 服务端分页应按首屏列元数据下推筛选与排序。 */
test("服务端分页下推筛选与排序", async () => {
  const { driver, executed } = createDriver("mysql", 1);
  driver.escapeIdentifier = name => `\`${name}\``;
  driver.escapeValue = value => `'${value}'`;
  const service = await createService(driver);
  await service.run("c1", "select * from t", {
    page: 1,
    pageSize: 10,
    filters: {
      columns: [{ name: "id" }, { name: "name" }],
      whereFilter: "status = 1",
      columnFilters: [{ column: 1, operator: "like", value: "abc" }],
      sortStates: [{ column: 0, direction: "desc" }],
    },
  });
  assert.equal(
    executed[0],
    "select * from t WHERE (status = 1) AND (`name` LIKE '%abc%' ESCAPE '!') ORDER BY `id` DESC\nLIMIT 11 OFFSET 10",
  );
});
