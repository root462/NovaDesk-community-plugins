import type { ColumnHeader, ColumnInfo, ConnectionConfig, QueryResult } from '../core/types';
import type { DatabaseDriver } from '../core/drivers/DatabaseDriver';
import { SecurityGuard } from '../core/mcp/SecurityGuard';
import { Logger } from '../core/utils/Logger';
import type { ConnectionService } from './connections';
import { appendWhereClauses, buildColumnFilterSql } from './grid';

/** 服务端查询分页附加的筛选与排序条件，字段含义与表网格一致。 */
export interface QueryFilterRequest {
  sortStates?: Array<{ column: number; direction: 'asc' | 'desc' }>;
  whereFilter?: string;
  columnFilters?: Array<{ column: number; operator: string; value?: string }>;
  columns?: Array<{ name: string }>;
}

export interface QueryOptions {
  maxRows?: number;
  timeoutMs?: number;
  /**
   * 服务端分页页码，从 0 开始。
   *
   * 仅对可安全改写的简单 SELECT 生效；复杂语句保持原样，由上层降级为
   * 普通取数上限模式。
   */
  page?: number;
  /** 服务端分页每页行数，实际向数据库多取一行用于判断 hasMore。 */
  pageSize?: number;
  /** 结果网格提交的服务端筛选与排序条件。 */
  filters?: QueryFilterRequest;
  /** AI 工具调用时开启安全校验。 */
  guard?: {
    readOnly: boolean;
    allowWrite: boolean;
    allowDdl?: boolean;
  };
}

/** 执行计划结果，格式与 React 计划面板的 PlanData 一致。 */
export interface ExplainResult {
  driverType: string;
  plan: {
    format: 'json' | 'text' | 'sqlite';
    raw: unknown;
  };
}

/**
 * 支持把行数上限下推为 SQL LIMIT 的驱动。
 *
 * MSSQL 使用 TOP / OFFSET FETCH 语法，改写风险高，暂不参与下推；
 * Redis、MongoDB、Elasticsearch 不走 SQL，天然不适用。
 */
const LIMIT_PUSHDOWN_DRIVERS = new Set(['mysql', 'mariadb', 'postgresql', 'sqlite', 'clickhouse']);

/**
 * 服务端分页元数据。
 *
 * applied 为 true 时 rows 只包含当前页；false 时查询保持原取数上限语义，
 * 页面仍可展示数据，但总数保持未知。
 */
export interface QueryPagination {
  applied: boolean;
  page: number;
  pageSize: number;
  /**
   * 当前页之后是否还有数据。
   *
   * daemon 向数据库多取一行，截掉这一行后根据实际取到的行数判断；
   * 前端不得再使用“本页行数等于页大小”推测下一页。
   */
  hasMore?: boolean;
  warning?: string;
}

/** 查询服务返回给 HTTP 层的分页增强结果。 */
export interface PagedQueryResult extends QueryResult {
  pagination?: QueryPagination;
}

/** SQL 安全改写结果。 */
interface SqlRewrite {
  sql: string;
  applied: boolean;
  reason?: string;
}

/**
 * 去掉 SQL 中的字符串字面量与注释，只保留语法结构。
 *
 * 用于关键字判定：避免列值里的 `limit`、注释里的 `delete` 被误判成
 * 真实语法。替换为空格并保留换行，使下标与原语句保持一致。
 */
function stripSqlNoise(sql: string, hashComment: boolean): string {
  let out = '';
  let i = 0;
  const length = sql.length;

  while (i < length) {
    const char = sql[i];
    const next = sql[i + 1];

    // 行注释：-- 始终生效；# 仅 MySQL / MariaDB 生效。
    if ((char === '-' && next === '-') || (hashComment && char === '#')) {
      while (i < length && sql[i] !== '\n') {
        out += ' ';
        i += 1;
      }
      continue;
    }

    // 块注释：保留换行，其余替换为空格。
    if (char === '/' && next === '*') {
      out += '  ';
      i += 2;
      while (i < length && !(sql[i] === '*' && sql[i + 1] === '/')) {
        out += sql[i] === '\n' ? '\n' : ' ';
        i += 1;
      }
      if (i < length) {
        out += '  ';
        i += 2;
      }
      continue;
    }

    // 字符串与标识符：单引号、双引号、反引号。
    if (char === "'" || char === '"' || char === '`') {
      const quote = char;
      out += ' ';
      i += 1;
      while (i < length) {
        if (sql[i] === '\\' && quote !== '`') {
          out += '  ';
          i += 2;
          continue;
        }
        if (sql[i] === quote) {
          // 连续两个引号表示转义后的引号，仍在字符串内部。
          if (sql[i + 1] === quote) {
            out += '  ';
            i += 2;
            continue;
          }
          out += ' ';
          i += 1;
          break;
        }
        out += sql[i] === '\n' ? '\n' : ' ';
        i += 1;
      }
      continue;
    }

    out += char;
    i += 1;
  }

  return out;
}

/**
 * 检查 SQL 是否允许安全改写。
 *
 * 只接受单条 SELECT/WITH 查询，排除已有分页、末尾专属子句、写操作以及
 * 非 SQL 驱动。返回拒绝原因，供分页与计数降级时记录日志。
 */
function checkSqlRewrite(sql: string, driverType: string): SqlRewrite {
  const text = String(sql ?? '').trim();
  if (!LIMIT_PUSHDOWN_DRIVERS.has(driverType)) {
    return { sql: text, applied: false, reason: 'driver' };
  }

  // 去掉末尾分号与空白，便于直接在语句末尾追加 LIMIT / OFFSET。
  const body = text.replace(/[\s;]+$/, '');
  const hashComment = driverType === 'mysql' || driverType === 'mariadb';
  const code = stripSqlNoise(body, hashComment).trim();
  if (!code) { return { sql: text, applied: false, reason: 'empty' }; }
  if (!/^(select|with)\b/i.test(code)) { return { sql: text, applied: false, reason: 'notSelect' }; }

  // 多条语句无法整体追加分页，交给驱动原样执行。
  if (code.includes(';')) { return { sql: text, applied: false, reason: 'multiStatement' }; }

  // 已有分页或末尾专属子句时不再追加，避免生成非法语法。
  if (/\b(limit|offset|fetch|into|format|settings|for\s+update|for\s+share|lock\s+in\s+share\s+mode)\b/i.test(code)) {
    return { sql: text, applied: false, reason: 'clause' };
  }

  // MySQL 的 \G 是语句结束符，后面不能再追加子句。
  if (/\\[gG]\s*$/.test(code)) { return { sql: text, applied: false, reason: 'terminator' }; }

  // 含写操作关键字（含数据修改型 CTE）时不做改写。
  if (/\b(insert|update|delete|merge|create|drop|alter|truncate|grant|revoke)\b/i.test(code)) {
    return { sql: text, applied: false, reason: 'writeKeyword' };
  }

  return { sql: body, applied: true };
}

/**
 * 把结果网格的筛选与排序条件安全下推到 SQL。
 *
 * 列名只允许来自首屏结果的 ColumnHeader，由数据库驱动统一转义；
 * 自由筛选原样加括号，避免 OR 表达式改变原语句语义。排序只接受
 * 结果列范围内的数字下标，因此不会注入任意列名。
 *
 * @param entry 当前连接对应的驱动与配置
 * @param sql 已完成安全校验的原始 SELECT
 * @param columns 首屏结果列元数据
 * @param filters 页面提交的筛选与排序条件
 * @returns 下推后的 SQL 与脱敏提示信息
 */
function applyQueryFilters(
  entry: { driver: DatabaseDriver },
  sql: string,
  columns: Array<{ name: string }>,
  filters: QueryFilterRequest | undefined,
): { sql: string; warnings: string[] } {
  const warnings: string[] = [];
  if (!filters) { return { sql, warnings }; }
  const columnNames = columns.map(column => column.name);
  const columnFilters = buildColumnFilterSql(entry.driver, columnNames, filters.columnFilters);
  let filtered = appendWhereClauses(sql, filters.whereFilter, columnFilters);
  if (filtered !== sql) { warnings.push('筛选条件已下推服务端'); }

  const sortStates = Array.isArray(filters.sortStates) ? filters.sortStates : [];
  const orderParts = sortStates.map(state => {
    if (!Number.isInteger(state?.column) || state.column < 0 || state.column >= columnNames.length) {
      return null;
    }
    const direction = state.direction === 'desc' ? 'DESC' : 'ASC';
    return `${entry.driver.escapeIdentifier(columnNames[state.column])} ${direction}`;
  }).filter(Boolean).join(', ');
  if (orderParts) {
    filtered += ` ORDER BY ${orderParts}`;
    warnings.push('排序条件已下推服务端');
  }
  return { sql: filtered, warnings };
}

/**
 * 把返回行数上限下推为 SQL 的 LIMIT 子句。
 *
 * 只改写可安全追加 LIMIT 的单条只读查询：SELECT / WITH 开头，且不含
 * 多语句分隔符、写操作关键字、已有 LIMIT / OFFSET、以及 FOR UPDATE、
 * INTO、FORMAT、SETTINGS 等必须位于语句末尾的子句。改写时多取一行，
 * 用于判定结果是否被截断，保持 truncated 语义不变。
 *
 * @param sql 用户原始 SQL
 * @param maxRows 返回行数上限
 * @param driverType 驱动类型
 * @returns 改写后的 SQL 与是否发生改写
 */
export function applyLimitPushdown(
  sql: string,
  maxRows: number,
  driverType: string,
): { sql: string; applied: boolean } {
  const text = String(sql ?? '').trim();
  if (!LIMIT_PUSHDOWN_DRIVERS.has(driverType)) { return { sql: text, applied: false }; }
  if (!Number.isFinite(maxRows) || maxRows <= 0) { return { sql: text, applied: false }; }
  const rewrite = checkSqlRewrite(text, driverType);
  if (!rewrite.applied) { return { sql: text, applied: false }; }
  // 用换行分隔：语句末尾若是 `--` 行注释，直接拼接会把 LIMIT 一起注释掉。
  return { sql: `${rewrite.sql}\nLIMIT ${Math.floor(maxRows) + 1}`, applied: true };
}

/**
 * 把简单 SELECT 改写为服务端分页查询。
 *
 * 分页查询额外取一行判断 hasMore，因此 LIMIT 为 pageSize + 1。
 * 不自动注入 ORDER BY，避免改变用户 SQL 的排序语义；无 ORDER BY 时由上层
 * 提示翻页顺序可能不稳定。
 *
 * @param sql 用户原始 SQL
 * @param page 页码，从 0 开始
 * @param pageSize 每页行数
 * @param driverType 驱动类型
 * @returns 改写后的 SQL、是否改写及降级原因
 */
export function applySqlPagination(
  sql: string,
  page: number,
  pageSize: number,
  driverType: string,
): SqlRewrite {
  const rewrite = checkSqlRewrite(sql, driverType);
  if (!rewrite.applied) { return rewrite; }
  const safePage = Number.isFinite(page) && page > 0 ? Math.floor(page) : 0;
  const safePageSize = Number.isFinite(pageSize) && pageSize > 0 ? Math.floor(pageSize) : 100;
  const offset = safePage * safePageSize;
  return {
    sql: `${rewrite.sql}\nLIMIT ${safePageSize + 1} OFFSET ${offset}`,
    applied: true,
  };
}

/**
 * 构造简单 SELECT 的总数统计 SQL。
 *
 * 用子查询包裹原语句，保留 WHERE、JOIN、GROUP BY 等语义；只接受可安全
 * 改写的单条 SELECT，复杂语句返回 applied=false，由上层显示未知总数。
 *
 * @param sql 用户原始 SQL
 * @param driverType 驱动类型
 * @returns 统计 SQL、是否改写及降级原因
 */
export function buildCountSql(sql: string, driverType: string): SqlRewrite {
  const rewrite = checkSqlRewrite(sql, driverType);
  if (!rewrite.applied) { return rewrite; }
  return {
    sql: `SELECT COUNT(*) AS total FROM (${rewrite.sql}) AS __sqlens_count`,
    applied: true,
  };
}

/**
 * 把单元格值转换为可 JSON 序列化的形式。
 *
 * 与源扩展的 serializeQueryResult 保持一致：Buffer 转 UTF-8 文本，
 * BigInt 转字符串，其余对象尽量序列化为 JSON，避免 HTTP 响应阶段
 * JSON.stringify 因特殊值失败。
 */
function serializeCell(value: unknown): unknown {
  if (value === null || value === undefined) { return null; }
  if (Buffer.isBuffer(value)) { return value.toString('utf8'); }
  if (typeof value === 'bigint') { return value.toString(); }
  if (typeof value === 'object') {
    try { return JSON.stringify(value); } catch { return String(value); }
  }
  return value;
}

/**
 * 序列化查询结果及其附加结果集。
 *
 * 驱动可能直接返回 Date、Buffer、BigInt 或嵌套对象；统一在此处转换，
 * 让 /query、/grid/page 等 HTTP 接口共享同一套传输格式。
 */
export function serializeQueryResult(result: QueryResult): QueryResult {
  const serializeRows = (rows: unknown[][]): unknown[][] =>
    rows.map(row => row.map(serializeCell));

  return {
    ...result,
    rows: serializeRows(result.rows),
    ...(result.resultSets
      ? { resultSets: result.resultSets.map(set => ({ columns: set.columns, rows: serializeRows(set.rows) })) }
      : {}),
  };
}

/**
 * 查询执行服务。
 *
 * 负责超时、取消、行数截断与 AI 侧安全校验；驱动本身只关心数据库协议。
 */
export class QueryService {
  private guard = new SecurityGuard();
  private logger = Logger.getInstance();

  constructor(private connections: ConnectionService) {}

  /**
   * 解析可执行的驱动。
   *
   * 真实服务实现了 ensureDriver，连接失效时会自动重连并恢复用户选择的库；
   * 单元测试的轻量桩只提供 getDriver，这里做一次兼容回退。
   */
  private async resolveEntry(
    connectionId?: string,
  ): Promise<{ id: string; config: ConnectionConfig; driver: DatabaseDriver }> {
    const service = this.connections as ConnectionService & {
      ensureDriver?: (id?: string) => Promise<{ id: string; config: ConnectionConfig; driver: DatabaseDriver }>;
    };
    if (typeof service.ensureDriver === 'function') {
      return service.ensureDriver(connectionId);
    }
    return this.connections.getDriver(connectionId);
  }

  /**
   * 执行一条语句。
   *
   * guard 存在时按只读/可写策略校验，并对敏感列做掩码；
   * 页面手动执行不传 guard，保持与 VS Code 扩展一致的直接执行体验。
   */
  async run(connectionId: string | undefined, sql: string, options: QueryOptions = {}): Promise<PagedQueryResult> {
    const entry = await this.resolveEntry(connectionId);
    const trimmed = String(sql ?? '').trim();
    if (!trimmed) {
      throw new Error('SQL is empty');
    }

    if (options.guard) {
      const verdict = this.guard.validate(trimmed, {
        readOnly: options.guard.readOnly,
        allowWrite: options.guard.allowWrite,
        allowDdl: options.guard.allowDdl,
        driverType: entry.driver.driverType,
      });
      if (!verdict.ok) {
        throw new Error(verdict.reason || 'Statement blocked by security policy');
      }
    }

    const timeoutMs = Number.isFinite(options.timeoutMs) && Number(options.timeoutMs) > 0
      ? Number(options.timeoutMs)
      : 60_000;
    const maxRows = Number.isFinite(options.maxRows) && Number(options.maxRows) > 0
      ? Math.floor(Number(options.maxRows))
      : 1000;
    const started = Date.now();
    // 页面手动执行时把行数上限下推为 SQL LIMIT，避免数据库全表扫描后再截断。
    // AI 工具调用带 guard，保持原语句语义，不做改写。
    let executedSql = trimmed;
    let pagination: QueryPagination | undefined;
    if (!options.guard) {
      const wantsPage = options.page !== undefined || options.pageSize !== undefined;
      if (wantsPage) {
        const page = Number.isFinite(options.page) && options.page! > 0 ? Math.floor(options.page!) : 0;
        const pageSize = Number.isFinite(options.pageSize) && options.pageSize! > 0
          ? Math.floor(options.pageSize!)
          : maxRows;
        const rewrite = checkSqlRewrite(trimmed, entry.driver.driverType);
        if (rewrite.applied) {
          const filtered = applyQueryFilters(
            entry,
            rewrite.sql,
            options.filters?.columns || [],
            options.filters,
          );
          const offset = page * pageSize;
          executedSql = `${filtered.sql}\nLIMIT ${pageSize + 1} OFFSET ${offset}`;
          pagination = { applied: true, page, pageSize };
          if (!/\b(order\s+by)\b/i.test(rewrite.sql)) {
            pagination.warning = '分页未检测到 ORDER BY，翻页顺序可能不稳定';
          }
          if (filtered.warnings.length > 0) {
            pagination.warning = [pagination.warning, ...filtered.warnings].filter(Boolean).join('；');
          }
          this.logger.logInfo(`[query] server pagination page=${page} pageSize=${pageSize} sql=${executedSql}`);
        } else {
          pagination = { applied: false, page, pageSize, warning: '复杂语句无法安全分页，已按单次取数上限执行' };
          this.logger.logInfo(`[query] pagination skipped reason=${rewrite.reason || 'unknown'}`);
        }
      } else {
        const pushdown = applyLimitPushdown(trimmed, maxRows, entry.driver.driverType);
        if (pushdown.applied) {
          executedSql = pushdown.sql;
          this.logger.logInfo(`[query] limit pushdown maxRows=${maxRows} sql=${executedSql}`);
        }
      }
    }
    let result: QueryResult;

    try {
      result = await this.withTimeout(entry.driver.query(executedSql), timeoutMs, () => entry.driver.cancelQuery());
    } catch (error) {
      this.logger.logError(`Query failed on ${entry.config.name}`, error);
      throw error;
    }

    this.logger.logSQL(executedSql, Date.now() - started);

    // 服务端分页与普通下推都多取一行，此处据此判定是否还有下一页或发生截断。
    const rowCap = pagination?.applied ? pagination.pageSize : maxRows;
    const fetchedRows = result.rows.length;
    if (result.rows.length > rowCap) {
      const pageResult = { ...result, rows: result.rows.slice(0, rowCap), truncated: !pagination?.applied };
      result = pagination?.applied ? { ...pageResult, truncated: false } : pageResult;
    }
    if (pagination?.applied) {
      // 用截断前的行数判断是否还有下一页，避免恰好一页时误判。
      pagination = { ...pagination, hasMore: fetchedRows > rowCap };
    }

    if (options.guard) {
      const columnNames = result.columns.map(column => column.name);
      const masked = this.guard.maskRows(columnNames, result.rows);
      if (masked.maskedCount > 0) {
        result = { ...result, rows: masked.rows };
      }
    }

    // 驱动返回的列头通常只有协议层的通用类型（如 MySQL 的 VAR_STRING），
    // 注释与声明类型都在数据库目录中，序列化前统一补齐，供结果表头展示。
    result = await this.enrichColumnMeta(entry.driver, result);

    return serializeQueryResult(pagination ? { ...result, pagination } : result) as PagedQueryResult;
  }

  /**
   * 统计简单 SELECT 的真实总行数。
   *
   * 计数独立于页面查询执行，失败时返回可降级结果而不抛异常；使用较短超时
   * 且没有 guard，避免后台统计阻塞首屏，也不复用连接级取消路径。
   *
   * @param connectionId 连接标识
   * @param sql 用户原始 SQL
   * @returns 总数、统计 SQL 与是否可用
   */
  async count(
    connectionId: string | undefined,
    sql: string,
    filters?: QueryFilterRequest,
  ): Promise<{ available: boolean; totalRows: number; querySql: string; reason?: string }> {
    const entry = await this.resolveEntry(connectionId);
    const text = String(sql ?? '').trim();
    const rewrite = checkSqlRewrite(text, entry.driver.driverType);
    if (!rewrite.applied) {
      this.logger.logInfo(`[query] count skipped reason=${rewrite.reason || 'unknown'}`);
      return { available: false, totalRows: 0, querySql: text, reason: rewrite.reason };
    }
    // 总数只受筛选影响，排序不改变行数；去掉排序避免部分数据库
    // 拒绝无 LIMIT 的子查询 ORDER BY。
    const countFilters = filters ? { ...filters, sortStates: [] } : undefined;
    const filtered = applyQueryFilters(entry, rewrite.sql, filters?.columns || [], countFilters);
    const countSql = `SELECT COUNT(*) AS total FROM (${filtered.sql}) AS __sqlens_count`;

    const started = Date.now();
    try {
      // 后台统计只做 best-effort：使用短超时，不调用 cancelQuery，避免
      // 取消当前连接上正在进行的用户查询。
      const result = await Promise.race([
        entry.driver.query(countSql),
        new Promise<never>((_, reject) => {
          const timer = setTimeout(() => reject(new Error('Count timed out')), 8_000);
          timer.unref?.();
        }),
      ]);
      this.logger.logSQL(countSql, Date.now() - started);
      const firstRow = result.rows[0] as unknown[] | Record<string, unknown> | undefined;
      const totalRows = Array.isArray(firstRow)
        ? Number(firstRow[0] ?? 0)
        : Number((firstRow as Record<string, unknown> | undefined)?.total
          ?? (firstRow as Record<string, unknown> | undefined)?.TOTAL
          ?? 0);
      const safeTotal = Number.isFinite(totalRows) && totalRows >= 0 ? Math.floor(totalRows) : 0;
      this.logger.logInfo(`[query] count total=${safeTotal}`);
      return {
        available: true,
        totalRows: safeTotal,
        querySql: countSql,
      };
    } catch (error) {
      this.logger.logError('[query] count failed', error);
      return { available: false, totalRows: 0, querySql: countSql, reason: 'failed' };
    }
  }

  /**
   * 为查询结果列补齐数据库目录元数据。
   *
   * 补齐声明类型、精度与注释：PostgreSQL 的结果列只带 pg_class OID
   * 与 attnum，需直接查询 pg_attribute；其他关系型驱动按来源表读取
   * 列定义后按列名匹配。取不到来源表或读取失败时保留原列头。
   */
  private async enrichColumnMeta(
    driver: DatabaseDriver,
    result: QueryResult,
  ): Promise<QueryResult> {
    if (!result.columns?.length) { return result; }

    try {
      // 同一结果集的多个结果分片共享列定义缓存，避免重复查询目录。
      const cache = new Map<string, ColumnInfo[]>();
      const enriched = await this.resolveColumnMeta(driver, result.columns, cache);
      const resultSets = result.resultSets?.length
        ? await Promise.all(result.resultSets.map(async set => ({
          ...set,
          columns: await this.resolveColumnMeta(driver, set.columns, cache),
        })))
        : result.resultSets;
      return { ...result, columns: enriched, ...(resultSets ? { resultSets } : {}) };
    } catch (error) {
      this.logger.logError('[query] enrich column meta failed', error);
      return result;
    }
  }

  /**
   * 按驱动类型解析列元数据。
   *
   * PostgreSQL 使用 OID 与 attnum 精确匹配；MySQL、MSSQL 等驱动在
   * 列头中带来源表名，读取该表的列定义后按名称匹配。
   */
  private async resolveColumnMeta(
    driver: DatabaseDriver,
    columns: ColumnHeader[],
    cache: Map<string, ColumnInfo[]>,
  ): Promise<ColumnHeader[]> {
    if (driver.driverType === 'postgresql') {
      return this.resolvePostgresMeta(driver, columns);
    }

    // SQLite 的 PRAGMA 不提供列注释，来源表解析也没有可用注释。
    if (driver.driverType === 'sqlite') { return columns; }

    const loadColumns = async (table: string, schema?: string): Promise<ColumnInfo[]> => {
      const key = `${schema || ''}.${table}`;
      let cached = cache.get(key);
      if (!cached) {
        try {
          cached = await driver.getColumns(table, schema);
        } catch {
          cached = [];
        }
        cache.set(key, cached);
      }
      return cached;
    };

    const enriched: ColumnHeader[] = [];
    for (const column of columns) {
      if (!column.table) {
        enriched.push(column);
        continue;
      }
      const candidates = await loadColumns(column.table, column.schema);
      const info = candidates.find(item => item.name.toLowerCase() === column.name.toLowerCase());
      if (!info) {
        enriched.push(column);
        continue;
      }
      enriched.push({
        ...column,
        type: info.type || column.type,
        rawType: info.type || column.rawType,
        normalizedType: info.normalizedType || column.normalizedType,
        maxLength: info.maxLength ?? column.maxLength,
        precision: info.precision ?? column.precision,
        scale: info.scale ?? column.scale,
        comment: info.comment || column.comment,
      });
    }

    const commentCount = enriched.filter(column => column.comment).length;
    if (commentCount > 0) {
      this.logger.logInfo(`[query] column meta resolved: ${driver.driverType} comments=${commentCount}/${columns.length}`);
    }
    return enriched;
  }

  /**
   * 通过 PostgreSQL 系统目录补齐列类型与注释。
   *
   * 结果列头中的 table 为 pg_class OID，columnId 为 attnum，两者
   * 组合可唯一确定字段，format_type 给出声明类型，col_description
   * 给出注释。
   */
  private async resolvePostgresMeta(
    driver: DatabaseDriver,
    columns: ColumnHeader[],
  ): Promise<ColumnHeader[]> {
    const targets = columns.filter(column =>
      column.table && Number.isFinite(Number(column.table)) && column.columnId !== undefined);
    if (targets.length === 0) { return columns; }

    const oids = [...new Set(targets.map(column => Number(column.table)))];
    const meta = new Map<string, { type: string; comment: string }>();
    const res = await driver.query(
      `SELECT a.attrelid::text AS oid, a.attnum::text AS attnum,
              format_type(a.atttypid, a.atttypmod) AS type,
              col_description(a.attrelid, a.attnum) AS comment
       FROM pg_attribute a
       WHERE a.attrelid = ANY($1::oid[]) AND a.attnum > 0 AND NOT a.attisdropped`,
      [oids],
    );
    for (const row of res.rows as unknown as unknown[][]) {
      meta.set(`${row[0]}:${row[1]}`, {
        type: typeof row[2] === 'string' ? row[2] : '',
        comment: typeof row[3] === 'string' ? row[3] : '',
      });
    }

    const enriched = columns.map(column => {
      if (!column.table || column.columnId === undefined) { return column; }
      const info = meta.get(`${column.table}:${column.columnId}`);
      if (!info) { return column; }
      return {
        ...column,
        type: info.type || column.type,
        rawType: info.type || column.rawType,
        comment: info.comment || column.comment,
      };
    });
    if (meta.size > 0) {
      this.logger.logInfo(`[query] postgres column meta resolved: ${meta.size}`);
    }
    return enriched;
  }

  /**
   * 依次执行多条语句。
   *
   * 结构编辑生成的 DDL 往往包含多条语句，逐条执行可精确到失败的那一步；
   * 任一条失败立即中止并抛出原始错误，由页面提示用户。
   */
  async runMultiple(connectionId: string | undefined, sql: string, options: QueryOptions = {}): Promise<QueryResult[]> {
    const entry = await this.resolveEntry(connectionId);
    const text = String(sql ?? '').trim();
    if (!text) {
      throw new Error('SQL is empty');
    }

    if (options.guard) {
      const verdict = this.guard.validate(text, {
        readOnly: options.guard.readOnly,
        allowWrite: options.guard.allowWrite,
        allowDdl: options.guard.allowDdl,
        driverType: entry.driver.driverType,
      });
      if (!verdict.ok) {
        throw new Error(verdict.reason || 'Statement blocked by security policy');
      }
    }

    const timeoutMs = Number.isFinite(options.timeoutMs) && Number(options.timeoutMs) > 0
      ? Number(options.timeoutMs)
      : 60_000;
    const started = Date.now();
    let results: QueryResult[];

    try {
      results = await this.withTimeout(
        entry.driver.queryMultiple(text),
        timeoutMs,
        () => entry.driver.cancelQuery(),
      );
    } catch (error) {
      this.logger.logError(`Batch execution failed on ${entry.config.name}`, error);
      throw error;
    }

    this.logger.logSQL(text, Date.now() - started);
    return results.map(result => serializeQueryResult(result));
  }

  /**
   * 生成执行计划。
   *
   * 各驱动的 EXPLAIN 语法不同：PostgreSQL 与 MySQL 优先取 JSON 计划，
   * 失败时回退到文本；MSSQL、MongoDB 与 Elasticsearch 调用驱动专用方法；
   * SQLite 使用 EXPLAIN QUERY PLAN，供计划面板绘制树形结构。
   */
  async explain(
    connectionId: string | undefined,
    sql: string,
    options: QueryOptions = {},
  ): Promise<ExplainResult> {
    const entry = await this.resolveEntry(connectionId);
    const text = String(sql ?? '').trim();
    if (!text) {
      throw new Error('SQL is empty');
    }

    const driverType = entry.driver.driverType;
    const timeoutMs = Number.isFinite(options.timeoutMs) && Number(options.timeoutMs) > 0
      ? Number(options.timeoutMs)
      : 60_000;
    const started = Date.now();

    /** 执行一条 EXPLAIN 语句，并复用查询超时与取消逻辑。 */
    const runSql = (statement: string): Promise<QueryResult> =>
      this.withTimeout(entry.driver.query(statement), timeoutMs, () => entry.driver.cancelQuery());

    /** 把二维行拼成便于阅读的文本计划。 */
    const textPlan = (result: QueryResult): string =>
      result.rows.map(row => row.map(value => String(value)).join(' | ')).join('\n');

    try {
      let plan: ExplainResult['plan'];
      switch (driverType) {
        case 'postgresql': {
          try {
            const result = await runSql(`EXPLAIN (FORMAT JSON) ${text}`);
            plan = { format: 'json', raw: result.rows[0]?.[0] };
          } catch {
            const result = await runSql(`EXPLAIN ${text}`);
            plan = { format: 'text', raw: result.rows.map(row => row[0]).join('\n') };
          }
          break;
        }
        case 'mysql':
        case 'mariadb': {
          try {
            const result = await runSql(`EXPLAIN FORMAT=JSON ${text}`);
            plan = { format: 'json', raw: result.rows[0]?.[0] || result.rows[0]?.[1] };
          } catch {
            const result = await runSql(`EXPLAIN ${text}`);
            plan = { format: 'text', raw: result.rows.map(row => JSON.stringify(row)).join('\n') };
          }
          break;
        }
        case 'mssql': {
          const result = await (entry.driver as unknown as {
            explainQuery: (statement: string) => Promise<QueryResult>;
          }).explainQuery(text);
          plan = { format: 'text', raw: textPlan(result) };
          break;
        }
        case 'mongodb': {
          const result = await (entry.driver as unknown as {
            explainQuery: (statement: string) => Promise<QueryResult>;
          }).explainQuery(text);
          plan = { format: 'json', raw: result.rows[0]?.[0] };
          break;
        }
        case 'elasticsearch': {
          const index = text.match(/^\s*(?:GET|POST)\s+\/?([^/\s?]+)\/_search/i)?.[1] || '_all';
          const body = text.match(/\{[\s\S]*\}\s*$/)?.[0] || '';
          const result = await (entry.driver as unknown as {
            explainSearch: (index: string, bodyJson: string) => Promise<QueryResult>;
          }).explainSearch(index, body);
          plan = { format: 'json', raw: result.rows[0]?.[0] };
          break;
        }
        case 'sqlite': {
          const result = await runSql(`EXPLAIN QUERY PLAN ${text}`);
          plan = { format: 'sqlite', raw: result.rows };
          break;
        }
        case 'clickhouse': {
          const result = await runSql(`EXPLAIN ${text}`);
          plan = { format: 'text', raw: textPlan(result) };
          break;
        }
        default:
          throw new Error(`当前连接类型 ${driverType} 暂不支持执行计划`);
      }

      this.logger.logSQL(`EXPLAIN ${text}`, Date.now() - started);
      return { driverType, plan };
    } catch (error) {
      this.logger.logError(`EXPLAIN failed on ${entry.config.name}`, error);
      throw error;
    }
  }

  /** 取消指定连接上正在执行的语句。 */
  async cancel(connectionId?: string): Promise<void> {
    // 连接已关闭时没有可取消的语句，保持原驱动查找语义即可。
    const entry = this.connections.getDriver(connectionId);
    await entry.driver.cancelQuery();
  }

  /** 超过时限后触发驱动取消，并把超时错误抛给调用方。 */
  private async withTimeout<T>(task: Promise<T>, timeoutMs: number, cancel: () => Promise<void>): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        void cancel().catch(() => undefined);
        reject(new Error(`Query timed out after ${timeoutMs} ms`));
      }, timeoutMs);
    });
    try {
      return await Promise.race([task, timeout]);
    } finally {
      if (timer) { clearTimeout(timer); }
    }
  }
}
