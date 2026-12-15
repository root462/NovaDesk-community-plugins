/**
 * ER 图扫描服务测试：多 schema、单库范围、外键映射与错误处理。
 */

import assert from "node:assert/strict";
import test from "node:test";
import { importTs } from "./helpers/ts-import.mjs";

/**
 * 构造一个返回固定结构的假驱动。
 *
 * @param {string} driverType 驱动类型
 * @param {object} options 表、列与外键数据
 * @returns {object} 假驱动
 */
function createDriver(driverType, options = {}) {
  const tables = options.tables || {};
  return {
    driverType,
    getSchemas: async () => options.schemas || [],
    getTables: async schema => (tables[schema || ""] || []).map(item => ({ ...item })),
    getColumns: async (table, schema) => {
      if (options.failTable === table) { throw new Error("permission denied"); }
      return (options.columns?.[`${schema || ""}.${table}`] || []).map(item => ({ ...item }));
    },
    getForeignKeys: async (table, schema) => (
      options.foreignKeys?.[`${schema || ""}.${table}`] || []
    ).map(item => ({ ...item })),
  };
}

/**
 * 构造注入假驱动的 ERDiagramService。
 *
 * @param {object} driver 假驱动
 * @param {string} type 连接类型
 * @returns {Promise<any>} 服务实例
 */
async function createService(driver, type = "postgresql") {
  const { ERDiagramService } = await importTs("daemon/src/services/erDiagram.ts");
  const connections = {
    getDriver: () => ({ id: "c1", config: { name: "测试库", type }, driver }),
  };
  return new ERDiagramService(connections);
}

const column = (name, extra = {}) => ({
  name,
  type: "int",
  isPrimaryKey: false,
  ...extra,
});

/** 表与字段注释应原样透传，供页面切换注释模式使用。 */
test("透传表与字段注释", async () => {
  const driver = createDriver("postgresql", {
    schemas: [{ name: "public" }],
    tables: {
      public: [{ name: "users", type: "table", comment: "用户主表" }],
    },
    columns: {
      "public.users": [
        column("id", { isPrimaryKey: true, comment: "主键" }),
        column("name", { comment: "用户名" }),
      ],
    },
  });
  const result = await (await createService(driver)).load("c1");
  const users = result.tables[0];

  assert.equal(users.comment, "用户主表");
  assert.equal(users.columns.find(item => item.name === "id").comment, "主键");
  assert.equal(users.columns.find(item => item.name === "name").comment, "用户名");
  assert.equal("comment" in users.columns.find(item => item.name === "name"), true);
});

/** PostgreSQL 应遍历全部 schema，并保留 schema 前缀。 */
test("PostgreSQL 遍历全部 schema", async () => {
  const driver = createDriver("postgresql", {
    schemas: [{ name: "public" }, { name: "sales" }],
    tables: {
      public: [{ name: "users", type: "table" }],
      sales: [{ name: "orders", type: "table" }],
    },
    columns: {
      "public.users": [column("id", { isPrimaryKey: true })],
      "sales.orders": [column("id", { isPrimaryKey: true }), column("user_id")],
    },
    foreignKeys: {
      "sales.orders": [{
        name: "fk_orders_user",
        columns: ["user_id"],
        referencedTable: "users",
        referencedColumns: ["id"],
      }],
    },
  });
  const result = await (await createService(driver)).load("c1");

  assert.equal(result.tables.length, 2);
  assert.deepEqual(result.tables.map(item => item.schema), ["public", "sales"]);
  const orders = result.tables.find(item => item.name === "orders");
  assert.equal(orders.foreignKeys.length, 1);
  assert.equal(orders.columns.find(item => item.name === "user_id").foreignKey, true);
  assert.equal(orders.columns.find(item => item.name === "id").foreignKey, undefined);
});

/** 指定 schema 时只扫描该 schema。 */
test("指定 schema 时只扫描该范围", async () => {
  const driver = createDriver("postgresql", {
    schemas: [{ name: "public" }, { name: "sales" }],
    tables: {
      public: [{ name: "users", type: "table" }],
      sales: [{ name: "orders", type: "table" }],
    },
    columns: {
      "public.users": [column("id")],
      "sales.orders": [column("id")],
    },
  });
  const result = await (await createService(driver)).load("c1", "sales");

  assert.deepEqual(result.tables.map(item => item.name), ["orders"]);
  assert.equal(result.schema, "sales");
});

/** MySQL 按数据库范围读取表，schema 由驱动回填。 */
test("MySQL 按当前数据库读取表", async () => {
  const driver = createDriver("mysql", {
    tables: {
      shop: [
        { name: "orders", schema: "shop", type: "table" },
        { name: "items", schema: "shop", type: "table" },
      ],
    },
    columns: {
      "shop.orders": [column("id", { isPrimaryKey: true })],
      "shop.items": [column("id", { isPrimaryKey: true })],
    },
  });
  const result = await (await createService(driver, "mysql")).load("c1", "shop");

  assert.equal(result.driverType, "mysql");
  assert.deepEqual(result.tables.map(item => item.name), ["orders", "items"]);
});

/** 空库应返回空列表，而不是报错。 */
test("空库返回空列表", async () => {
  const driver = createDriver("sqlite", {
    schemas: [{ name: "main" }],
    tables: { "": [] },
  });
  const result = await (await createService(driver, "sqlite")).load("c1");
  assert.deepEqual(result.tables, []);
});

/** 非关系型驱动应给出明确错误。 */
test("非关系型驱动拒绝生成 ER 图", async () => {
  const driver = createDriver("redis");
  await assert.rejects(
    (await createService(driver, "redis")).load("c1"),
    /Redis 不支持 ER 图/,
  );
});

/** 单表读取失败时应整体失败，并在错误中指明表名。 */
test("单表读取失败返回带表名的错误", async () => {
  const driver = createDriver("postgresql", {
    schemas: [{ name: "public" }],
    tables: { public: [{ name: "users", type: "table" }] },
    columns: { "public.users": [column("id")] },
    failTable: "users",
  });
  await assert.rejects(
    (await createService(driver)).load("c1"),
    /读取列失败（public\.users）：permission denied/,
  );
});
