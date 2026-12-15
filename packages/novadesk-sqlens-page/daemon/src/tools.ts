import type { ConnectionService } from './services/connections';
import type { QueryService } from './services/query';
import type { SettingsService } from './services/settings';
import { SecurityGuard } from './core/mcp/SecurityGuard';
import { Logger } from './core/utils/Logger';

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ToolContext {
  connections: ConnectionService;
  queries: QueryService;
  settings: SettingsService;
}

/** SQL 家族驱动，供表统计与 EXPLAIN 分支复用。 */
const SQL_DRIVER_TYPES = new Set([
  'mysql',
  'mariadb',
  'postgresql',
  'sqlite',
  'mssql',
  'clickhouse',
]);

const securityGuard = new SecurityGuard();
const logger = Logger.getInstance();

/**
 * 解析连接名称。
 *
 * 工具返回值需要同时给出 id 与可读名称，便于 AI 在会话中引用；
 * 连接列表读取失败时返回 undefined，不影响主流程。
 */
function resolveConnectionName(ctx: ToolContext, connectionId: string): string | undefined {
  try {
    return ctx.connections.list().find(item => item.id === connectionId)?.name;
  } catch {
    return undefined;
  }
}

/**
 * 规范化 schema 参数。
 *
 * SQLite 的 schema 只有 main，模型容易把数据库文件名当作 schema；
 * 当取值等于当前数据库文件名时直接忽略，回退到驱动默认 schema。
 */
function normalizeSchema(
  ctx: ToolContext,
  connectionId: string | undefined,
  schema: unknown,
): string | undefined {
  const value = typeof schema === 'string' ? schema.trim() : '';
  if (!value) { return undefined; }
  try {
    const entry = ctx.connections.getDriver(connectionId);
    if (entry.driver.driverType === 'sqlite') {
      const database = entry.config.database;
      const fileName = database ? database.split(/[\\/]/).pop() : undefined;
      if (value === database || value === fileName) {
        // 文件名不是 schema，忽略后让 SQLite 使用 main。
        return undefined;
      }
    }
  } catch {
    /* 连接未打开时保留原值，由后续调用返回明确错误 */
  }
  return value;
}

/**
 * 判断连接是否在 AI 允许范围内。
 *
 * 白名单为空表示不限制；配置项可以填连接 id 或连接名称，便于用户在
 * 设置页直接使用可读名称。
 */
function isConnectionAllowed(ctx: ToolContext, connectionId: string | undefined): boolean {
  const allowed = ctx.settings.get().mcpAllowedConnections || [];
  if (!allowed.length) { return true; }
  const entry = ctx.connections.list().find(item => item.id === connectionId);
  const names = new Set(
    allowed.map(item => String(item).trim().toLowerCase()).filter(Boolean),
  );
  if (connectionId && names.has(connectionId.toLowerCase())) { return true; }
  return Boolean(entry && names.has(entry.name.toLowerCase()));
}

/**
 * 返回当前生效的连接 id。
 *
 * 工具参数省略 connectionId 时由驱动使用活动连接，访问控制也需要按同一
 * 连接判断，避免通过省略参数绕过白名单。
 */
function effectiveConnectionId(ctx: ToolContext, connectionId: string | undefined): string | undefined {
  if (connectionId) { return connectionId; }
  return ctx.connections.getActiveId?.();
}

/**
 * 校验连接访问权限。
 *
 * 连接未打开时无法解析名称，此时按 id 判断；id 不在白名单内直接拒绝，
 * 并给出可执行的配置提示。
 */
function assertConnectionAllowed(ctx: ToolContext, connectionId: string | undefined): void {
  const target = effectiveConnectionId(ctx, connectionId);
  if (isConnectionAllowed(ctx, target)) { return; }
  const name = target ? resolveConnectionName(ctx, target) : undefined;
  const label = name ? `${name} (${target})` : (target || 'active connection');
  throw new Error(`Connection ${label} is not allowed by mcpAllowedConnections`);
}

/**
 * 规范化表名，统一去除标识符引号并转小写。
 *
 * 黑名单按名称匹配，需要兼容 `schema.table`、带引号以及大小写差异。
 */
function normalizeTableName(value: unknown): string {
  return String(value ?? '')
    .trim()
    .replace(/^[`"\[]|[`"\]]$/g, '')
    .toLowerCase();
}

/**
 * 判断表是否被 AI 访问策略禁用。
 *
 * 黑名单项可以只写表名，也可以写成 schema.table；只写表名时匹配任意
 * schema 下的同名表。
 */
function isTableBlocked(ctx: ToolContext, table: unknown, schema?: unknown): boolean {
  const blocked = ctx.settings.get().mcpBlockedTables || [];
  if (!blocked.length) { return false; }
  const tableName = normalizeTableName(table);
  if (!tableName) { return false; }
  const schemaName = normalizeTableName(schema);
  const qualified = schemaName ? `${schemaName}.${tableName}` : tableName;
  return blocked.some(item => {
    const value = normalizeTableName(item);
    if (!value) { return false; }
    if (!value.includes('.')) { return value === tableName; }
    return schemaName ? value === qualified : value.endsWith(`.${tableName}`);
  });
}

/**
 * 校验单张表是否允许 AI 访问。
 *
 * 命中黑名单时直接拒绝，错误信息包含表名，便于模型调整后续调用。
 */
function assertTableAllowed(ctx: ToolContext, table: unknown, schema?: unknown): void {
  if (!isTableBlocked(ctx, table, schema)) { return; }
  throw new Error(`Table ${String(table)} is not allowed by mcpBlockedTables`);
}

/**
 * 从 SQL 中提取显式引用的表名。
 *
 * 仅覆盖常见的 FROM、JOIN、UPDATE、INSERT INTO、DELETE FROM 形式，
 * 用于在执行前拦截对禁用表的直接访问；子查询与复杂表达式由数据库
 * 自身权限控制兜底。
 */
function referencedTables(sql: string): string[] {
  const pattern = /\b(?:from|join|update|into)\s+([`"[]?[\w$.#-]+[`"\]]?(?:\s*\.\s*[`"[]?[\w$.#-]+[`"\]]?)?)/gi;
  const names = new Set<string>();
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(sql)) !== null) {
    const value = match[1].replace(/\s+/g, '');
    if (value) { names.add(value); }
  }
  return [...names];
}

/**
 * 校验 SQL 中没有显式引用被禁用的表。
 *
 * 同时检查 `schema.table` 与裸表名两种写法，命中任一黑名单项即拒绝。
 */
function assertSqlTablesAllowed(ctx: ToolContext, sql: string): void {
  for (const name of referencedTables(sql)) {
    const parts = name.split('.');
    const table = parts.pop();
    const schema = parts.length ? parts[parts.length - 1] : undefined;
    assertTableAllowed(ctx, table, schema);
  }
}

/**
 * 插件向 novadesk 暴露的工具集合。
 *
 * 与 sqlens 自带 MCP 的命名保持一致，便于已有提示词直接迁移；
 * 由 novadesk 自动注册到 Library 的 MCP 页签，无需手写 mcp.json。
 */
export function toolDefinitions(): ToolDefinition[] {
  const connectionArg = {
    type: 'string',
    description: 'Connection id from list_connections. Omit to use the active connection.',
  };
  const schemaArg = {
    type: 'string',
    description:
      'Logical schema from list_schemas. SQLite uses "main" (not the database file name); MySQL and ClickHouse use the database name. Omit to use the default schema.',
  };
  return [
    {
      name: 'list_connections',
      description: 'List database connections available in Sqlens. Returns id, name, type and database; credentials are never returned.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
    {
      name: 'list_databases',
      description: 'List databases on an open connection. Call connect first when the connection is closed. For MySQL and ClickHouse this is also the schema namespace; for SQLite it returns the database file name.',
      parameters: {
        type: 'object',
        properties: { connectionId: connectionArg },
        additionalProperties: false,
      },
    },
    {
      name: 'use_database',
      description: 'Switch the current database on a connected connection. Call list_databases first to see the available databases.',
      parameters: {
        type: 'object',
        properties: {
          connectionId: connectionArg,
          database: { type: 'string', description: 'Database name to switch to.' },
        },
        required: ['database'],
        additionalProperties: false,
      },
    },
    {
      name: 'list_schemas',
      description: 'List logical schemas on an open connection. SQLite returns "main"; MySQL and ClickHouse return none because the database is the namespace.',
      parameters: {
        type: 'object',
        properties: {
          connectionId: connectionArg,
          database: {
            type: 'string',
            description:
              'Database name from list_databases used to scope the listing. Omit for file-based connections such as SQLite.',
          },
        },
        additionalProperties: false,
      },
    },
    {
      name: 'list_tables',
      description: 'List tables and views in a schema. Omit schema to use the default schema.',
      parameters: {
        type: 'object',
        properties: { connectionId: connectionArg, schema: schemaArg },
        additionalProperties: false,
      },
    },
    {
      name: 'describe_table',
      description: 'Describe columns, primary key and indexes of a table.',
      parameters: {
        type: 'object',
        properties: {
          connectionId: connectionArg,
          table: { type: 'string', description: 'Table name.' },
          schema: schemaArg,
        },
        required: ['table'],
        additionalProperties: false,
      },
    },
    {
      name: 'explain_query',
      description: 'Get the execution plan of a read query WITHOUT executing it. SQL connections use EXPLAIN (SQLite: EXPLAIN QUERY PLAN); SQL Server uses SET STATISTICS PROFILE; MongoDB explains a find/aggregate call; Elasticsearch profiles a search request.',
      parameters: {
        type: 'object',
        properties: {
          connectionId: connectionArg,
          sql: { type: 'string', description: 'The read statement or request to explain (not executed).' },
        },
        required: ['sql'],
        additionalProperties: false,
      },
    },
    {
      name: 'search_schema',
      description: 'Search table and column names by keyword in the current schema.',
      parameters: {
        type: 'object',
        properties: {
          connectionId: connectionArg,
          keyword: { type: 'string', description: 'Table or column name fragment.' },
          schema: schemaArg,
        },
        required: ['keyword'],
        additionalProperties: false,
      },
    },
    {
      name: 'table_stats',
      description: 'Get row count and index metadata for a table. Helps judge data volume before writing queries.',
      parameters: {
        type: 'object',
        properties: {
          connectionId: connectionArg,
          table: { type: 'string', description: 'Table name.' },
          schema: schemaArg,
        },
        required: ['table'],
        additionalProperties: false,
      },
    },
    {
      name: 'run_query',
      description: 'Run one read-only SQL statement. Results are capped by maxRows. Use LIMIT for large tables.',
      parameters: {
        type: 'object',
        properties: {
          connectionId: connectionArg,
          sql: { type: 'string' },
          maxRows: { type: 'number', minimum: 1, maximum: 1000 },
        },
        required: ['sql'],
        additionalProperties: false,
      },
    },
    {
      name: 'write_query',
      description: 'Run one write statement. Disabled unless writes or DDL are enabled in the plugin settings; UPDATE/DELETE must have a WHERE clause.',
      parameters: {
        type: 'object',
        properties: { connectionId: connectionArg, sql: { type: 'string' } },
        required: ['sql'],
        additionalProperties: false,
      },
    },
  ];
}

/**
 * 执行一个工具调用。
 *
 * novadesk 工具钩子与 MCP 调用共用这一入口，保证调用行为一致。
 */
export async function executeTool(name: string, args: Record<string, unknown>, ctx: ToolContext): Promise<unknown> {
  const connectionId = typeof args.connectionId === 'string' ? args.connectionId : undefined;
  if (name !== 'list_connections') {
    assertConnectionAllowed(ctx, connectionId);
  }
  switch (name) {
    case 'list_connections': {
      const settings = ctx.settings.get();
      const connections = ctx.connections.list().filter(item => isConnectionAllowed(ctx, item.id));
      if (settings.mcpAllowedConnections?.length && !connections.length) {
        logger.logInfo('MCP list_connections: no connection matches mcpAllowedConnections');
      }
      return { connections };
    }
    case 'list_databases':
      return { databases: await ctx.connections.listDatabases(connectionId) };
    case 'use_database': {
      const database = String(args.database ?? '').trim();
      if (!database) { throw new Error('database is required'); }
      const switched = await ctx.connections.useDatabase(connectionId, database);
      const entry = ctx.connections.getDriver(switched.connectionId);
      const current = await entry.driver.getCurrentDatabase().catch(() => database);
      logger.logInfo(`MCP use_database: ${entry.config.name} -> ${current}`);
      return {
        connectionId: switched.connectionId,
        connectionName: resolveConnectionName(ctx, switched.connectionId),
        database: current,
      };
    }
    case 'list_schemas':
      return {
        schemas: await ctx.connections.listSchemas(
          connectionId,
          typeof args.database === 'string' ? args.database : undefined,
        ),
      };
    case 'list_tables': {
      const schema = normalizeSchema(ctx, connectionId, args.schema);
      const tables = await ctx.connections.listTables(connectionId, schema);
      return {
        tables: tables.filter(table => !isTableBlocked(ctx, table.name, table.schema || schema)),
      };
    }
    case 'describe_table': {
      const table = String(args.table ?? '');
      if (!table) { throw new Error('table is required'); }
      const schema = normalizeSchema(ctx, connectionId, args.schema);
      assertTableAllowed(ctx, table, schema);
      const entry = ctx.connections.getDriver(connectionId);
      const [columns, primaryKey, indexes] = await Promise.all([
        entry.driver.getColumns(table, schema),
        entry.driver.getPrimaryKey(table, schema),
        entry.driver.getIndexes(table, schema),
      ]);
      return { table, schema, columns, primaryKey, indexes };
    }
    case 'explain_query': {
      const text = String(args.sql ?? '').trim();
      if (!text) { throw new Error('sql is required'); }
      const entry = ctx.connections.getDriver(connectionId);
      const driverType = entry.driver.driverType;
      const verdict = securityGuard.validate(text, {
        readOnly: true,
        allowWrite: false,
        driverType,
      });
      if (!verdict.ok) {
        throw new Error(verdict.reason || 'Statement blocked by security policy');
      }
      const statement = driverType === 'mongodb' || driverType === 'elasticsearch'
        ? text
        : (verdict.statements?.[0] ?? text);
      logger.logInfo(`MCP explain_query: ${entry.config.name} (${driverType})`);

      switch (driverType) {
        case 'mssql': {
          const result = await (entry.driver as unknown as { explainQuery(sql: string): Promise<{ rows: unknown[][] }> })
            .explainQuery(statement);
          return { plan: result.rows.map(row => row.map(value => String(value)).join(' | ')).join('\n') };
        }
        case 'mongodb': {
          const result = await (entry.driver as unknown as { explainQuery(sql: string): Promise<{ rows: unknown[][] }> })
            .explainQuery(statement);
          return {
            plan: result.rows[0]?.[0],
            note: 'Use db.<coll>.find(...) or .aggregate(...).',
          };
        }
        case 'elasticsearch': {
          const index = statement.match(/^\s*(?:GET|POST)\s+\/?([^/\s?]+)\/_search/i)?.[1] || '_all';
          const body = statement.match(/\{[\s\S]*\}\s*$/)?.[0] || '';
          const result = await (entry.driver as unknown as {
            explainSearch(index: string, bodyJson: string): Promise<{
              columns: Array<{ name: string }>;
              rows: unknown[][];
            }>;
          }).explainSearch(index, body);
          return { plan: result.rows[0]?.[0], columns: result.columns.map(column => column.name) };
        }
        default: {
          const prefix = driverType === 'sqlite' ? 'EXPLAIN QUERY PLAN ' : 'EXPLAIN ';
          const result = await entry.driver.query(`${prefix}${statement}`);
          return { columns: result.columns.map(column => column.name), rows: result.rows };
        }
      }
    }
    case 'search_schema': {
      const keyword = String(args.keyword ?? '').trim().toLowerCase();
      if (!keyword) { throw new Error('keyword is required'); }
      const schema = normalizeSchema(ctx, connectionId, args.schema);
      const entry = ctx.connections.getDriver(connectionId);
      const tables = await entry.driver.getTables(schema);
      const hits: Array<{ table: string; columns: string[] }> = [];
      for (const table of tables) {
        if (isTableBlocked(ctx, table.name, table.schema || schema)) { continue; }
        if (table.name.toLowerCase().includes(keyword)) {
          hits.push({ table: table.name, columns: [] });
          continue;
        }
        const columns = await entry.driver.getColumns(table.name, schema).catch(() => []);
        const matched = columns.filter(column => column.name.toLowerCase().includes(keyword)).map(column => column.name);
        if (matched.length) {
          hits.push({ table: table.name, columns: matched });
        }
      }
      return { keyword, matches: hits.slice(0, 50) };
    }
    case 'table_stats': {
      const table = String(args.table ?? '').trim();
      if (!table) { throw new Error('table is required'); }
      const schema = normalizeSchema(ctx, connectionId, args.schema);
      assertTableAllowed(ctx, table, schema);
      const entry = ctx.connections.getDriver(connectionId);
      const driverType = entry.driver.driverType;
      let rowCount: number | undefined;
      try {
        const tables = await entry.driver.getTables(schema);
        rowCount = tables.find(item => item.name === table)?.rowCount;
      } catch {
        /* 统计信息不可用时回退到 COUNT(*) */
      }
      if (rowCount == null && SQL_DRIVER_TYPES.has(driverType)) {
        const target = schema
          ? `${entry.driver.escapeIdentifier(schema)}.${entry.driver.escapeIdentifier(table)}`
          : entry.driver.escapeIdentifier(table);
        const result = await entry.driver.query(`SELECT COUNT(*) FROM ${target}`);
        const first = result.rows[0]?.[0];
        const count = typeof first === 'number' ? first : Number(first);
        rowCount = Number.isFinite(count) ? count : undefined;
      }
      const indexes = await entry.driver.getIndexes(table, schema).catch(() => []);
      logger.logInfo(`MCP table_stats: ${entry.config.name}.${table}, rows=${rowCount ?? 'unknown'}`);
      return { table, rowCount, indexCount: indexes.length, indexes };
    }
    case 'run_query':
      assertSqlTablesAllowed(ctx, String(args.sql ?? ''));
      return ctx.queries.run(connectionId, String(args.sql ?? ''), {
        maxRows: typeof args.maxRows === 'number' ? args.maxRows : ctx.settings.get().maxRows,
        timeoutMs: ctx.settings.get().timeoutMs,
        guard: { readOnly: true, allowWrite: false },
      });
    case 'write_query': {
      const settings = ctx.settings.get();
      assertSqlTablesAllowed(ctx, String(args.sql ?? ''));
      return ctx.queries.run(connectionId, String(args.sql ?? ''), {
        maxRows: settings.maxRows,
        timeoutMs: settings.timeoutMs,
        guard: {
          readOnly: false,
          allowWrite: settings.allowWrite,
          allowDdl: settings.allowDdl,
        },
      });
    }
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}
