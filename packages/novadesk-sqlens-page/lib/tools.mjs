/**
 * 暴露给 novadesk 的工具定义。
 *
 * 工具参数使用 JSON Schema，由 novadesk 在调用前校验；执行时统一转发到
 * 宿主的 /api/tool/<name>，由 daemon 复用页面同一套连接与安全策略。
 */

const connectionArg = {
  type: "string",
  description: "Connection id from list_connections. Omit to use the active connection.",
};

/**
 * schema 参数说明。
 *
 * MySQL 与 ClickHouse 的库名同时充当 schema，SQLite 只有 main；
 * 明确写出差异，避免模型把数据库文件名当成 schema 传入。
 */
const schemaArg = {
  type: "string",
  description:
    "Logical schema from list_schemas. SQLite uses \"main\" (not the database file name); MySQL and ClickHouse use the database name. Omit to use the default schema.",
};

export const toolDefs = [
  {
    name: "list_connections",
    description: "List database connections available in Sqlens. Returns id, name, type and database; credentials are never returned.",
    args: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "list_databases",
    description: "List databases on an open connection. For MySQL and ClickHouse this is also the schema namespace; for SQLite it returns the database file name.",
    args: { type: "object", properties: { connectionId: connectionArg }, additionalProperties: false },
  },
  {
    name: "use_database",
    description: "Switch the current database on a connected connection. Call list_databases first to see the available databases.",
    args: {
      type: "object",
      properties: {
        connectionId: connectionArg,
        database: { type: "string", description: "Database name to switch to." },
      },
      required: ["database"],
      additionalProperties: false,
    },
  },
  {
    name: "list_schemas",
    description: "List logical schemas on an open connection. SQLite returns \"main\"; MySQL and ClickHouse return none because the database is the namespace.",
    args: {
      type: "object",
      properties: {
        connectionId: connectionArg,
        database: {
          type: "string",
          description:
            "Database name from list_databases used to scope the listing. Omit for file-based connections such as SQLite.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "list_tables",
    description: "List tables and views in a schema. Omit schema to use the default schema.",
    args: {
      type: "object",
      properties: { connectionId: connectionArg, schema: schemaArg },
      additionalProperties: false,
    },
  },
  {
    name: "describe_table",
    description: "Describe columns, primary key and indexes of a table.",
    args: {
      type: "object",
      properties: {
        connectionId: connectionArg,
        table: { type: "string", description: "Table name." },
        schema: schemaArg,
      },
      required: ["table"],
      additionalProperties: false,
    },
  },
  {
    name: "explain_query",
    description: "Get the execution plan of a read query WITHOUT executing it. SQL connections use EXPLAIN (SQLite: EXPLAIN QUERY PLAN); SQL Server uses SET STATISTICS PROFILE; MongoDB explains a find/aggregate call; Elasticsearch profiles a search request.",
    args: {
      type: "object",
      properties: {
        connectionId: connectionArg,
        sql: { type: "string", description: "The read statement or request to explain (not executed)." },
      },
      required: ["sql"],
      additionalProperties: false,
    },
  },
  {
    name: "search_schema",
    description: "Search table and column names by keyword in the current schema.",
    args: {
      type: "object",
      properties: {
        connectionId: connectionArg,
        keyword: { type: "string", description: "Table or column name fragment." },
        schema: schemaArg,
      },
      required: ["keyword"],
      additionalProperties: false,
    },
  },
  {
    name: "table_stats",
    description: "Get row count and index metadata for a table. Helps judge data volume before writing queries.",
    args: {
      type: "object",
      properties: {
        connectionId: connectionArg,
        table: { type: "string", description: "Table name." },
        schema: schemaArg,
      },
      required: ["table"],
      additionalProperties: false,
    },
  },
  {
    name: "run_query",
    description: "Run one read-only SQL statement. Results are capped by maxRows. Use LIMIT for large tables.",
    args: {
      type: "object",
      properties: {
        connectionId: connectionArg,
        sql: { type: "string" },
        maxRows: { type: "number", minimum: 1, maximum: 1000 },
      },
      required: ["sql"],
      additionalProperties: false,
    },
  },
  {
    name: "write_query",
    description: "Run one write statement. Disabled unless allowWrite is on in the plugin settings; UPDATE/DELETE must have a WHERE clause.",
    args: {
      type: "object",
      properties: { connectionId: connectionArg, sql: { type: "string" } },
      required: ["sql"],
      additionalProperties: false,
    },
  },
];

/**
 * 创建 novadesk 工具钩子对象。
 *
 * @param {{port?:number, token?:string, getEndpoint?:Function, ensureReady?:Function}} config
 *   宿主端点或端点获取函数；ensureReady 用于等待页面服务绑定完成
 * @returns {Record<string, {description:string, args:object, execute:Function}>}
 */
export function createTools(config) {
  const getEndpoint = typeof config?.getEndpoint === "function"
    ? config.getEndpoint
    : async () => config;
  const ensureReady = typeof config?.ensureReady === "function"
    ? config.ensureReady
    : async () => {};
  const tools = {};
  for (const def of toolDefs) {
    tools[def.name] = {
      description: def.description,
      args: def.args,
      /** 转发一次工具调用；novadesk 的单次工具上限为 55 秒，这里留出余量。 */
      execute: async (args, ctx) => {
        // 宿主可能仍在后台绑定端口；先等 ready，避免首次工具调用直接失败。
        await ensureReady();
        const endpoint = await getEndpoint();
        if (!endpoint || !endpoint.port || !endpoint.token) {
          throw new Error("Sqlens 页面服务尚未就绪");
        }
        // 记录发起调用的 agent 名称，供页面「AI 活动」页签展示来源；
        // 原生 MCP 端点不传 ctx，daemon 侧回退为 MCP。
        const client = typeof ctx?.agent === "string" && ctx.agent.trim()
          ? ctx.agent.trim()
          : "";
        const timeout = AbortSignal.timeout(50_000);
        const signal = ctx?.abort ? AbortSignal.any([ctx.abort, timeout]) : timeout;
        const response = await fetch(`http://127.0.0.1:${endpoint.port}/api/tool/${encodeURIComponent(def.name)}`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${endpoint.token}`,
            ...(client ? { "x-sqlens-client": client } : {}),
          },
          body: JSON.stringify(args ?? {}),
          signal,
        });
        const body = await response.text();
        if (!response.ok) {
          throw new Error(body.slice(0, 500) || `Tool failed with HTTP ${response.status}`);
        }
        try {
          return JSON.parse(body);
        } catch {
          return body;
        }
      },
    };
  }
  return tools;
}
