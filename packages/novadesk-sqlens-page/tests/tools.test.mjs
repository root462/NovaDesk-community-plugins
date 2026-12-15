/**
 * 工具层测试：定义、参数语义与页面/daemon 两条转发链路。
 */

import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { createTools, toolDefs } from "../lib/tools.mjs";
import { importTs } from "./helpers/ts-import.mjs";

/**
 * 构造 daemon 工具上下文。
 *
 * @param {{driverType?:string, database?:string, settings?:object}} options 驱动与设置覆盖
 * @returns {{ctx:object, calls:object}} 工具上下文与调用记录
 */
function createContext(options = {}) {
  const driverType = options.driverType || "sqlite";
  const database = options.database || "/tmp/demo.db";
  const settings = {
    readOnly: true,
    allowWrite: false,
    allowDdl: false,
    maxRows: 100,
    timeoutMs: 5_000,
    maskSensitiveColumns: true,
    mcpAllowedConnections: [],
    mcpBlockedTables: [],
    ...(options.settings || {}),
  };
  const calls = {
    databases: [],
    schemas: [],
    tables: [],
    columns: [],
    primaryKeys: [],
    indexes: [],
    run: null,
    useDatabase: [],
    queries: [],
    explained: [],
  };
  const driver = {
    driverType,
    getTables: async schema => {
      calls.tables.push(schema);
      return [{ name: "users", rowCount: 42 }, { name: "orders" }];
    },
    getColumns: async (table, schema) => {
      calls.columns.push([table, schema]);
      return table === "users"
        ? [{ name: "id" }, { name: "user_name" }]
        : [{ name: "order_id" }];
    },
    getPrimaryKey: async (table, schema) => {
      calls.primaryKeys.push([table, schema]);
      return ["id"];
    },
    getIndexes: async (table, schema) => {
      calls.indexes.push([table, schema]);
      return [{ name: "idx_users_id" }];
    },
    getCurrentDatabase: async () => database,
    escapeIdentifier: name => `"${name}"`,
    query: async sql => {
      calls.queries.push(sql);
      return { columns: [{ name: "count" }], rows: [[7]] };
    },
    explainQuery: async sql => {
      calls.explained.push(sql);
      return { columns: [{ name: "plan" }], rows: [["SCAN users"]] };
    },
    explainSearch: async (index, body) => {
      calls.explained.push([index, body]);
      return { columns: [{ name: "profile" }], rows: [["{}"]] };
    },
  };
  const connections = {
    list: () => [{ id: "c1", name: "demo", type: "sqlite", database }],
    getActiveId: () => "c1",
    listDatabases: async id => {
      calls.databases.push(id);
      return [{ name: "demo.db" }];
    },
    listSchemas: async (id, db) => {
      calls.schemas.push([id, db]);
      return [{ name: "main", isDefault: true }];
    },
    listTables: async (id, schema) => {
      calls.tables.push([id, schema]);
      return [{ name: "users", schema: schema || "main" }];
    },
    useDatabase: async (id, databaseName) => {
      calls.useDatabase.push([id, databaseName]);
      return { connectionId: "c1", database: databaseName };
    },
    getDriver: () => ({
      id: "c1",
      config: { id: "c1", database },
      driver,
    }),
  };
  const queries = {
    run: async (id, sql, runOptions) => {
      calls.run = { id, sql, options: runOptions };
      return { columns: ["value"], rows: [[1]] };
    },
  };
  return { ctx: { connections, queries, settings: { get: () => settings } }, calls, settings };
}

/** 工具定义应包含 11 个唯一名称，并说明 schema 与数据库的区别。 */
test("工具定义完整且参数语义明确", async () => {
  const { toolDefinitions } = await importTs("daemon/src/tools.ts");
  const daemonTools = toolDefinitions();
  const names = daemonTools.map(tool => tool.name);
  assert.deepEqual(names, [
    "list_connections",
    "list_databases",
    "use_database",
    "list_schemas",
    "list_tables",
    "describe_table",
    "explain_query",
    "search_schema",
    "table_stats",
    "run_query",
    "write_query",
  ]);
  assert.equal(new Set(names).size, names.length);
  assert.deepEqual(toolDefs.map(tool => tool.name), names);

  const listTables = toolDefs.find(tool => tool.name === "list_tables");
  assert.match(listTables.args.properties.schema.description, /SQLite uses "main"/);
  const listSchemas = toolDefs.find(tool => tool.name === "list_schemas");
  assert.match(listSchemas.args.properties.database.description, /file-based connections/);

  const daemonListTables = daemonTools.find(tool => tool.name === "list_tables");
  assert.match(daemonListTables.parameters.properties.schema.description, /not the database file name/);
});

/** use_database 应切换连接上的当前库，并返回连接名称。 */
test("use_database 切换当前数据库", async () => {
  const { executeTool } = await importTs("daemon/src/tools.ts");
  const { ctx, calls } = createContext();

  const result = await executeTool("use_database", { connectionId: "c1", database: "analytics" }, ctx);
  assert.deepEqual(calls.useDatabase[0], ["c1", "analytics"]);
  assert.deepEqual(result, {
    connectionId: "c1",
    connectionName: "demo",
    database: "/tmp/demo.db",
  });

  await assert.rejects(
    () => executeTool("use_database", { connectionId: "c1", database: " " }, ctx),
    /database is required/,
  );
});

/** explain_query 应按驱动类型选择 EXPLAIN 语法，并拒绝写语句。 */
test("explain_query 按驱动类型生成执行计划", async () => {
  const { executeTool } = await importTs("daemon/src/tools.ts");

  const sqlite = createContext({ driverType: "sqlite" });
  await executeTool("explain_query", { connectionId: "c1", sql: "select * from users" }, sqlite.ctx);
  assert.equal(sqlite.calls.queries[0], "EXPLAIN QUERY PLAN select * from users");

  const mysql = createContext({ driverType: "mysql" });
  await executeTool("explain_query", { connectionId: "c1", sql: "select * from users" }, mysql.ctx);
  assert.equal(mysql.calls.queries[0], "EXPLAIN select * from users");

  const mssql = createContext({ driverType: "mssql" });
  const plan = await executeTool("explain_query", { connectionId: "c1", sql: "select * from users" }, mssql.ctx);
  assert.equal(mssql.calls.explained[0], "select * from users");
  assert.equal(plan.plan, "SCAN users");

  const mongo = createContext({ driverType: "mongodb" });
  const mongoPlan = await executeTool(
    "explain_query",
    { connectionId: "c1", sql: 'db.users.find({})' },
    mongo.ctx,
  );
  assert.equal(mongoPlan.plan, "SCAN users");
  assert.match(mongoPlan.note, /aggregate/);

  const es = createContext({ driverType: "elasticsearch" });
  const esPlan = await executeTool(
    "explain_query",
    { connectionId: "c1", sql: 'GET /users/_search\n{"query":{"match_all":{}}}' },
    es.ctx,
  );
  assert.deepEqual(es.calls.explained[0][0], "users");
  assert.deepEqual(esPlan.columns, ["profile"]);

  await assert.rejects(
    () => executeTool("explain_query", { connectionId: "c1", sql: "delete from users" }, sqlite.ctx),
    /Read-only mode/,
  );
});

/** table_stats 优先使用表元数据，缺失时回退到 COUNT(*)。 */
test("table_stats 返回行数与索引信息", async () => {
  const { executeTool } = await importTs("daemon/src/tools.ts");
  const { ctx, calls } = createContext();

  const known = await executeTool("table_stats", { connectionId: "c1", table: "users" }, ctx);
  assert.equal(known.rowCount, 42);
  assert.equal(known.indexCount, 1);
  assert.equal(calls.queries.length, 0);

  const fallback = await executeTool("table_stats", { connectionId: "c1", table: "orders" }, ctx);
  assert.equal(fallback.rowCount, 7);
  assert.equal(calls.queries[0], 'SELECT COUNT(*) FROM "orders"');

  const schemaScoped = await executeTool(
    "table_stats",
    { connectionId: "c1", table: "orders", schema: "sales" },
    ctx,
  );
  assert.equal(schemaScoped.rowCount, 7);
  assert.equal(calls.queries[1], 'SELECT COUNT(*) FROM "sales"."orders"');
});

/** list_* 工具应把连接、库名与 schema 原样传给服务层。 */
test("数据库与 schema 查询正确转发", async () => {
  const { executeTool } = await importTs("daemon/src/tools.ts");
  const { ctx, calls } = createContext();

  assert.deepEqual(await executeTool("list_connections", {}, ctx), {
    connections: [{ id: "c1", name: "demo", type: "sqlite", database: "/tmp/demo.db" }],
  });
  assert.deepEqual(await executeTool("list_databases", { connectionId: "c1" }, ctx), {
    databases: [{ name: "demo.db" }],
  });
  assert.equal(calls.databases[0], "c1");

  await executeTool("list_schemas", { connectionId: "c1", database: "demo.db" }, ctx);
  assert.deepEqual(calls.schemas[0], ["c1", "demo.db"]);

  const tables = await executeTool("list_tables", { connectionId: "c1", schema: "main" }, ctx);
  assert.deepEqual(calls.tables.at(-1), ["c1", "main"]);
  assert.deepEqual(tables, { tables: [{ name: "users", schema: "main" }] });
});

/** SQLite 把数据库文件名误传为 schema 时应忽略，回退到默认 schema。 */
test("SQLite 忽略数据库文件名形式的 schema", async () => {
  const { executeTool } = await importTs("daemon/src/tools.ts");
  const { ctx, calls } = createContext({ database: "/tmp/llm-gateway.db" });

  await executeTool("list_tables", { connectionId: "c1", schema: "llm-gateway.db" }, ctx);
  assert.deepEqual(calls.tables.at(-1), ["c1", undefined]);

  await executeTool("describe_table", { table: "users", schema: "llm-gateway.db" }, ctx);
  assert.deepEqual(calls.columns.at(-1), ["users", undefined]);
});

/** describe_table 应并行读取列、主键与索引。 */
test("describe_table 返回列、主键与索引", async () => {
  const { executeTool } = await importTs("daemon/src/tools.ts");
  const { ctx, calls } = createContext();
  const result = await executeTool("describe_table", { connectionId: "c1", table: "users" }, ctx);

  assert.equal(result.table, "users");
  assert.equal(result.schema, undefined);
  assert.deepEqual(result.columns, [{ name: "id" }, { name: "user_name" }]);
  assert.deepEqual(result.primaryKey, ["id"]);
  assert.deepEqual(result.indexes, [{ name: "idx_users_id" }]);
  assert.deepEqual(calls.primaryKeys[0], ["users", undefined]);
});

/** search_schema 应同时匹配表名与列名，并拒绝空关键词。 */
test("search_schema 匹配表名与列名", async () => {
  const { executeTool } = await importTs("daemon/src/tools.ts");
  const { ctx } = createContext();

  const byTable = await executeTool("search_schema", { connectionId: "c1", keyword: "ORD" }, ctx);
  assert.deepEqual(byTable, { keyword: "ord", matches: [{ table: "orders", columns: [] }] });

  const byColumn = await executeTool("search_schema", { connectionId: "c1", keyword: "name" }, ctx);
  assert.deepEqual(byColumn.matches, [{ table: "users", columns: ["user_name"] }]);

  await assert.rejects(
    () => executeTool("search_schema", { connectionId: "c1", keyword: "  " }, ctx),
    /keyword is required/,
  );
});

/** run_query 必须强制只读，并使用调用方给出的行数上限。 */
test("run_query 强制只读并传递行数上限", async () => {
  const { executeTool } = await importTs("daemon/src/tools.ts");
  const { ctx, calls } = createContext();

  await executeTool("run_query", { connectionId: "c1", sql: "select 1", maxRows: 20 }, ctx);
  assert.equal(calls.run.id, "c1");
  assert.equal(calls.run.sql, "select 1");
  assert.equal(calls.run.options.maxRows, 20);
  assert.deepEqual(calls.run.options.guard, { readOnly: true, allowWrite: false });

  await executeTool("run_query", { connectionId: "c1", sql: "select 2" }, ctx);
  assert.equal(calls.run.options.maxRows, 100);
});

/** write_query 必须把设置里的写权限与 DDL 开关交给安全策略。 */
test("write_query 传递写权限设置", async () => {
  const { executeTool } = await importTs("daemon/src/tools.ts");
  const { ctx, calls } = createContext({
    settings: { allowWrite: true, allowDdl: true },
  });

  await executeTool("write_query", { connectionId: "c1", sql: "update users set name = 'a' where id = 1" }, ctx);
  assert.deepEqual(calls.run.options.guard, {
    readOnly: false,
    allowWrite: true,
    allowDdl: true,
  });
});

/** 未知工具与缺少必填参数应给出可读错误。 */
test("工具参数校验与未知工具报错", async () => {
  const { executeTool } = await importTs("daemon/src/tools.ts");
  const { ctx } = createContext();

  await assert.rejects(() => executeTool("missing_tool", {}, ctx), /Unknown tool/);
  await assert.rejects(() => executeTool("describe_table", {}, ctx), /table is required/);
});

/**
 * 启动一次性 HTTP 服务。
 *
 * @param {(req:http.IncomingMessage, body:string) => {status:number, body:string}} handler 响应处理
 * @returns {Promise<{port:number, close:Function}>} 监听端口与关闭函数
 */
async function listen(handler) {
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", chunk => { body += chunk; });
    req.on("end", () => {
      const result = handler(req, body);
      res.writeHead(result.status, { "content-type": "application/json" });
      res.end(result.body);
    });
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  return {
    port: address.port,
    close: () => new Promise(resolve => server.close(resolve)),
  };
}

/** novadesk 工具钩子应携带 Bearer 令牌并解析 JSON 响应。 */
test("createTools 转发请求并携带页面令牌", async () => {
  let captured;
  const endpoint = await listen((req, body) => {
    captured = { url: req.url, auth: req.headers.authorization, body: JSON.parse(body) };
    return { status: 200, body: JSON.stringify({ ok: true }) };
  });
  try {
    const tools = createTools({ port: endpoint.port, token: "page-token" });
    assert.equal(Object.keys(tools).length, 11);
    const result = await tools.list_tables.execute({ schema: "main" }, {});
    assert.deepEqual(result, { ok: true });
    assert.equal(captured.url, "/api/tool/list_tables");
    assert.equal(captured.auth, "Bearer page-token");
    assert.deepEqual(captured.body, { schema: "main" });
  } finally {
    await endpoint.close();
  }
});

/** 非 2xx 响应应转换为异常，供 novadesk 展示。 */
test("createTools 将 HTTP 错误转换为异常", async () => {
  const endpoint = await listen(() => ({ status: 500, body: "database is locked" }));
  try {
    const tools = createTools({ port: endpoint.port, token: "t" });
    await assert.rejects(
      () => tools.run_query.execute({ sql: "select 1" }, {}),
      /database is locked/,
    );
  } finally {
    await endpoint.close();
  }
});

/** MCP 白名单应同时过滤连接列表与拒绝越权连接。 */
test("mcpAllowedConnections 过滤连接并拒绝越权访问", async () => {
  const { executeTool } = await importTs("daemon/src/tools.ts");
  const { ctx } = createContext({ settings: { mcpAllowedConnections: ["demo"] } });

  const listed = await executeTool("list_connections", {}, ctx);
  assert.deepEqual(listed.connections.map(item => item.id), ["c1"]);

  await assert.rejects(
    () => executeTool("list_tables", { connectionId: "other" }, ctx),
    /not allowed by mcpAllowedConnections/,
  );
});

/** 表黑名单应从结构列表隐藏，并阻止查询显式引用。 */
test("mcpBlockedTables 过滤表并阻止查询访问", async () => {
  const { executeTool } = await importTs("daemon/src/tools.ts");
  const { ctx, calls } = createContext({ settings: { mcpBlockedTables: ["main.users"] } });

  const listed = await executeTool("list_tables", { connectionId: "c1" }, ctx);
  assert.deepEqual(listed.tables, []);

  await assert.rejects(
    () => executeTool("describe_table", { connectionId: "c1", table: "users" }, ctx),
    /not allowed by mcpBlockedTables/,
  );
  await assert.rejects(
    () => executeTool("run_query", { connectionId: "c1", sql: "select * from main.users" }, ctx),
    /not allowed by mcpBlockedTables/,
  );
  assert.equal(calls.run, null);
});
