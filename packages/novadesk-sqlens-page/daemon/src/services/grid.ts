import type { ColumnHeader } from '../core/types';
import type { DatabaseDriver, RowEdit } from '../core/drivers/DatabaseDriver';
import { Logger } from '../core/utils/Logger';
import type { ConnectionService } from './connections';
import { serializeQueryResult } from './query';
import type { SettingsService } from './settings';
import { decodeRedisKeyTable, isRedisGroup } from '../core/drivers/redisTableEncoding';

/** 前端提交的单行变更。 */
export interface GridRowChange {
  status: 'modified' | 'added' | 'deleted' | 'unchanged';
  data: unknown[];
  original: unknown[];
  changedCols: number[];
}

/** 预览或保存所需的上下文。 */
export interface GridEditRequest {
  connectionId?: string;
  table?: string;
  schema?: string;
  querySql?: string;
  columns: ColumnHeader[];
  rows: GridRowChange[];
}

/** 结果网格的分页与筛选条件。 */
export interface GridQueryRequest {
  connectionId?: string;
  table?: string;
  schema?: string;
  page?: number;
  pageSize?: number;
  sortStates?: Array<{ column: number; direction: 'asc' | 'desc' }>;
  whereFilter?: string;
  columnFilters?: GridColumnFilter[];
  columns?: ColumnHeader[];
}

/** 页面提交的列筛选条件。 */
export interface GridColumnFilter {
  column: number;
  operator: string;
  value?: string;
}

/** 编辑目标解析结果。 */
export interface GridEditTarget {
  tableName?: string;
  schemaName?: string;
}

type ColumnFilterOperator =
  | 'like'
  | 'startsWith'
  | 'endsWith'
  | 'eq'
  | 'neq'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'empty'
  | 'notEmpty'
  | 'null'
  | 'notNull';

/**
 * 转义 LIKE 模式中的通配符。
 *
 * 与源扩展保持一致，使用 `!` 作为 ESCAPE 字符，避免用户输入的
 * `%`、`_` 被当作通配符执行。
 */
export function escapeLikePattern(value: string): string {
  return value.replace(/[!%_]/g, match => `!${match}`);
}

/**
 * 把列筛选转换为 SQL 条件。
 *
 * 列索引来自结果集，服务端据此取列名并交给驱动转义；空值筛选
 * 不依赖输入值，其余操作符在值为空时跳过。
 */
export function buildColumnFilterSql(
  driver: DatabaseDriver,
  columns: string[],
  filters?: GridColumnFilter[],
): string[] {
  if (!Array.isArray(filters)) { return []; }
  const clauses: string[] = [];

  for (const filter of filters) {
    const colName = columns[filter.column];
    if (!colName) { continue; }
    const col = driver.escapeIdentifier(colName);
    const op = (filter.operator || 'like') as ColumnFilterOperator;
    const value = String(filter.value ?? '').trim();
    const like = (pattern: string) => `${col} LIKE ${driver.escapeValue(pattern)} ESCAPE ${driver.escapeValue('!')}`;

    if (op === 'null') { clauses.push(`${col} IS NULL`); }
    else if (op === 'notNull') { clauses.push(`${col} IS NOT NULL`); }
    else if (op === 'empty') { clauses.push(`(${col} IS NULL OR ${col} = ${driver.escapeValue('')})`); }
    else if (op === 'notEmpty') { clauses.push(`(${col} IS NOT NULL AND ${col} <> ${driver.escapeValue('')})`); }
    else {
      if (!value) { continue; }
      if (op === 'like') { clauses.push(like(`%${escapeLikePattern(value)}%`)); }
      else if (op === 'startsWith') { clauses.push(like(`${escapeLikePattern(value)}%`)); }
      else if (op === 'endsWith') { clauses.push(like(`%${escapeLikePattern(value)}`)); }
      else if (op === 'eq') { clauses.push(`${col} = ${driver.escapeValue(value)}`); }
      else if (op === 'neq') { clauses.push(`${col} <> ${driver.escapeValue(value)}`); }
      else if (op === 'gt') { clauses.push(`${col} > ${driver.escapeValue(value)}`); }
      else if (op === 'gte') { clauses.push(`${col} >= ${driver.escapeValue(value)}`); }
      else if (op === 'lt') { clauses.push(`${col} < ${driver.escapeValue(value)}`); }
      else if (op === 'lte') { clauses.push(`${col} <= ${driver.escapeValue(value)}`); }
    }
  }

  return clauses;
}

/**
 * 把额外筛选条件追加到 SELECT 语句。
 *
 * 自由筛选与列筛选都加括号，避免 OR 条件改变原有语义。
 */
export function appendWhereClauses(
  sql: string,
  whereFilter: string | undefined,
  columnFilterClauses: string[],
): string {
  const clauses: string[] = [];
  if (whereFilter && whereFilter.trim()) { clauses.push(`(${whereFilter})`); }
  clauses.push(...columnFilterClauses.map(clause => `(${clause})`));
  return clauses.length > 0 ? `${sql} WHERE ${clauses.join(' AND ')}` : sql;
}

/** CSV 单元格转义。 */
export function csvEscape(value: unknown): string {
  const text = value === null || value === undefined
    ? ''
    : typeof value === 'object' ? JSON.stringify(value) : String(value);
  return text.includes(',') || /["\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** TSV 单元格转义；制表符与换行需要加引号。 */
export function tsvEscape(value: unknown): string {
  const text = value === null || value === undefined
    ? ''
    : typeof value === 'object' ? JSON.stringify(value) : String(value);
  return text.includes('\t') || /["\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * 从简单单表 SELECT 中解析目标表。
 *
 * 只要语句包含 JOIN、UNION、GROUP BY、HAVING、DISTINCT、INTERSECT
 * 或 EXCEPT，就无法确定行与物理表的对应关系，直接返回 undefined。
 */
export function extractSingleTableFromQuery(sql: string | undefined): string | undefined {
  if (!sql) { return undefined; }
  const cleaned = sql
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ');
  if (/\b(join|union|group\s+by|having|distinct|intersect|except)\b/i.test(cleaned)) {
    return undefined;
  }
  const ident = '(?:`[^`]+`|"[^"]+"|\\[[^\\]]+\\]|[A-Za-z_][\\w$]*)';
  const match = cleaned.match(new RegExp(`\\bfrom\\s+(${ident}(?:\\s*\\.\\s*${ident})?)`, 'i'));
  if (!match) { return undefined; }
  return match[1].replace(/[`"[\]]/g, '');
}

/**
 * 解析网格编辑对应的物理表。
 *
 * 表页签直接携带表名；临时查询页签只有 SQL，此时从单表 SELECT 中解析。
 */
export function resolveGridEditTarget(
  tableName: string | undefined,
  schemaName: string | undefined,
  querySql: string | undefined,
): GridEditTarget {
  if (tableName) { return { tableName, schemaName }; }
  const parsed = extractSingleTableFromQuery(querySql);
  if (!parsed) { return { tableName: undefined, schemaName }; }
  if (parsed.includes('.')) {
    const [schema, table] = parsed.split('.');
    return { tableName: table, schemaName: schema };
  }
  return { tableName: parsed, schemaName };
}

/**
 * 网格编辑服务。
 *
 * 负责把页面提交的变更转换为 UPDATE/INSERT/DELETE，或交给驱动自身的
 * 行编辑实现；预览与保存共用同一套目标解析和 SQL 生成逻辑，保证两者
 * 始终一致。
 */
export class GridService {
  private readonly logger = Logger.getInstance();

  constructor(
    private readonly connections: ConnectionService,
    private readonly settings: SettingsService,
  ) {}

  /**
   * 读取一页网格数据。
   *
   * 优先使用驱动自身的分页查询（Elasticsearch、MongoDB 等），该路径与
   * 源扩展一致，不追加筛选和排序；SQL 驱动则按表名生成 SELECT，并用
   * limit + 1 判断是否还有下一页。
   */
  async page(request: GridQueryRequest): Promise<{
    page: number;
    hasMore: boolean;
    pageSize: number;
    querySql: string;
    result: unknown;
  }> {
    if (this.isRedisGridRequest(request)) {
      return this.redisPage(request);
    }
    const { driver, table, schema, columns } = this.prepareQuery(request);
    const pageSize = this.pageSize(request.pageSize);
    const page = Math.max(0, Math.floor(Number(request.page) || 0));
    const pageAware = driver as DatabaseDriver & {
      pageQuery?: (table: string, limit: number, schema?: string, offset?: number) => string;
    };

    if (typeof pageAware.pageQuery === 'function') {
      const querySql = pageAware.pageQuery(table, pageSize + 1, schema, page * pageSize);
      const result = serializeQueryResult(await driver.query(querySql));
      const hasMore = result.rows.length > pageSize;
      const pageResult = hasMore ? { ...result, rows: result.rows.slice(0, pageSize) } : result;
      this.logger.logInfo(`[grid] page via driver: ${driver.driverType} ${this.displayName(table, schema)} page=${page}`);
      return { page, hasMore, pageSize, querySql, result: pageResult };
    }

    let sql = `SELECT * FROM ${this.qualified(driver, table, schema)}`;
    const columnNames = columns.map(column => column.name);
    const columnFilterClauses = buildColumnFilterSql(driver, columnNames, request.columnFilters);
    sql = appendWhereClauses(sql, request.whereFilter, columnFilterClauses);

    const sortStates = Array.isArray(request.sortStates) ? request.sortStates : [];
    if (sortStates.length > 0) {
      const orderParts = sortStates.map(state => {
        const colName = columnNames[state.column];
        if (!colName) { return null; }
        return `${driver.escapeIdentifier(colName)} ${state.direction === 'desc' ? 'DESC' : 'ASC'}`;
      }).filter(Boolean).join(', ');
      if (orderParts) { sql += ` ORDER BY ${orderParts}`; }
    }

    sql += ` ${driver.paginationSQL(pageSize + 1, page * pageSize)}`;
    const result = serializeQueryResult(await driver.query(sql));
    const hasMore = result.rows.length > pageSize;
    const pageResult = hasMore ? { ...result, rows: result.rows.slice(0, pageSize) } : result;
    this.logger.logInfo(`[grid] page: ${driver.driverType} ${this.displayName(table, schema)} page=${page} size=${pageSize}`);
    return { page, hasMore, pageSize, querySql: sql, result: pageResult };
  }

  /**
   * 统计筛选后的总行数。
   *
   * 与源扩展一致，只统计物理表；查询结果页签不提供总数。
   */
  async count(request: GridQueryRequest): Promise<{ totalRows: number; querySql: string }> {
    const { driver, table, schema, columns } = this.prepareQuery(request);
    let sql = `SELECT COUNT(*) AS total FROM ${this.qualified(driver, table, schema)}`;
    const columnFilterClauses = buildColumnFilterSql(
      driver,
      columns.map(column => column.name),
      request.columnFilters,
    );
    sql = appendWhereClauses(sql, request.whereFilter, columnFilterClauses);
    const result = serializeQueryResult(await driver.query(sql));
    const firstRow = result.rows[0] as unknown[] | Record<string, unknown> | undefined;
    const totalRows = Array.isArray(firstRow)
      ? Number(firstRow[0] ?? 0)
      : Number((firstRow as Record<string, unknown> | undefined)?.total
        ?? (firstRow as Record<string, unknown> | undefined)?.TOTAL
        ?? 0);
    this.logger.logInfo(`[grid] count: ${driver.driverType} ${this.displayName(table, schema)} total=${totalRows}`);
    return { totalRows, querySql: sql };
  }

  /**
   * 导出整表筛选结果用于复制。
   *
   * 复制走服务端是为了拿到全部筛选结果，而不是页面当前页；返回文本
   * 由页面写入剪贴板，服务端不接触系统剪贴板。
   */
  async copy(request: GridQueryRequest & {
    format?: 'csv' | 'tsv';
    includeHeader?: boolean;
  }): Promise<{ text: string; rowCount: number; querySql: string }> {
    const { driver, table, schema, columns } = this.prepareQuery(request);
    const format = request.format === 'tsv' ? 'tsv' : 'csv';
    const includeHeader = request.includeHeader !== false;
    const separator = format === 'tsv' ? '\t' : ',';
    const escapeCell = format === 'tsv' ? tsvEscape : csvEscape;

    let sql = `SELECT * FROM ${this.qualified(driver, table, schema)}`;
    const columnNames = columns.map(column => column.name);
    const columnFilterClauses = buildColumnFilterSql(driver, columnNames, request.columnFilters);
    sql = appendWhereClauses(sql, request.whereFilter, columnFilterClauses);

    const sortStates = Array.isArray(request.sortStates) ? request.sortStates : [];
    if (sortStates.length > 0) {
      const orderParts = sortStates.map(state => {
        const colName = columnNames[state.column];
        if (!colName) { return null; }
        return `${driver.escapeIdentifier(colName)} ${state.direction === 'desc' ? 'DESC' : 'ASC'}`;
      }).filter(Boolean).join(', ');
      if (orderParts) { sql += ` ORDER BY ${orderParts}`; }
    }

    const result = await driver.query(sql);
    const header = columnNames.map(name => escapeCell(name)).join(separator);
    const body = result.rows.map(row => row.map(escapeCell).join(separator)).join('\n');
    const text = includeHeader ? `${header}\n${body}` : body;
    this.logger.logInfo(`[grid] copy: ${driver.driverType} ${this.displayName(table, schema)} rows=${result.rows.length} format=${format}`);
    return { text, rowCount: result.rows.length, querySql: sql };
  }

  /**
   * 校验网格查询请求并解析驱动、表名与列信息。
   *
   * 分页、计数和复制都只针对物理表，因此表名缺失时直接拒绝；列信息
   * 用于列筛选与排序，缺失时允许继续，但相关条件会被忽略。
   */
  private prepareQuery(request: GridQueryRequest): {
    driver: DatabaseDriver;
    table: string;
    schema?: string;
    columns: ColumnHeader[];
  } {
    const table = String(request.table ?? '').trim();
    if (!table) {
      throw new Error('table is required');
    }
    const schema = request.schema ? String(request.schema) : undefined;
    const columns = Array.isArray(request.columns) ? request.columns : [];
    const { driver } = this.connections.getDriver(request.connectionId);
    return { driver, table, schema, columns };
  }

  /** 读取请求页大小，非法值回退到设置或 1000。 */
  private pageSize(value: unknown): number {
    const requested = Number(value);
    if (Number.isFinite(requested) && requested > 0) {
      return Math.floor(requested);
    }
    const configured = Number(this.settings.get().defaultRowsPerPage);
    return Number.isFinite(configured) && configured > 0 ? Math.floor(configured) : 1000;
  }

  /**
   * 判断网格请求是否对应 Redis 的原生数据视图。
   *
   * Redis 的键分组与编码键名不是 SQL 表，交给通用分页会生成 SELECT，
   * 因此这里单独识别，后续按驱动提供的原生读取接口分页。
   */
  private isRedisGridRequest(request: GridQueryRequest): boolean {
    const { driver } = this.connections.getDriver(request.connectionId);
    if (driver.driverType !== 'redis') { return false; }
    return Boolean(
      (request.table && isRedisGroup(request.table))
      || (request.table && decodeRedisKeyTable(request.table)),
    );
  }

  /**
   * 读取 Redis 原生网格的一页数据。
   *
   * 键分组走 SCAN，单键条目走 GET/HSCAN/LRANGE 等官方命令，
   * 保持与左栏键浏览、编辑器命令执行同一套结果结构。
   */
  private async redisPage(request: GridQueryRequest): Promise<{
    page: number;
    hasMore: boolean;
    pageSize: number;
    querySql: string;
    result: unknown;
  }> {
    const { driver } = this.connections.getDriver(request.connectionId);
    const redis = driver as DatabaseDriver & {
      getKeyList?: (group: string, page: number, pageSize: number, filter?: string) => Promise<{ result: QueryResult; hasMore: boolean }>;
      getEntryList?: (type: string, key: string, page: number, pageSize: number) => Promise<{ result: QueryResult; hasMore: boolean }>;
    };
    if (typeof redis.getKeyList !== 'function' || typeof redis.getEntryList !== 'function') {
      throw new Error('当前 Redis 驱动不支持原生网格分页');
    }
    const pageSize = this.pageSize(request.pageSize);
    const page = Math.max(0, Math.floor(Number(request.page) || 0));
    const table = String(request.table ?? '');
    const decoded = decodeRedisKeyTable(table);
    const data = decoded
      ? await redis.getEntryList(decoded.type, decoded.key, page, pageSize)
      : await redis.getKeyList(table, page, pageSize, request.whereFilter || undefined);
    const result = serializeQueryResult(data.result);
    const command = decoded
      ? `${decoded.type.toUpperCase()} ${decoded.key}`
      : `SCAN ${page} MATCH ${request.whereFilter || '*'}`;
    this.logger.logInfo(`[grid] page via redis driver: ${this.displayName(table, request.schema)} page=${page}`);
    return { page, hasMore: data.hasMore, pageSize, querySql: command, result };
  }

  /** 生成带 schema 的转义表名。 */
  private qualified(driver: DatabaseDriver, table: string, schema?: string): string {
    return schema
      ? `${driver.escapeIdentifier(schema)}.${driver.escapeIdentifier(table)}`
      : driver.escapeIdentifier(table);
  }

  /** 生成日志中的表显示名。 */
  private displayName(table: string, schema?: string): string {
    return schema ? `${schema}.${table}` : table;
  }

  /**
   * 生成变更预览 SQL。
   *
   * 只做字符串拼接，不执行任何语句；目标表无法确定时直接报错。
   */
  preview(request: GridEditRequest): { sql: string; count: number } {
    const { driver, target, columns, rows } = this.prepare(request);
    // 非 SQL 驱动（Redis 等）用自身语法生成预览，避免把键名拼成 UPDATE。
    const rowPreviewer = driver as DatabaseDriver & {
      previewRowEdits?: (
        table: string,
        changes: RowEdit[],
        columns: string[],
        pkColumns: string[],
        schema?: string,
      ) => { text: string; count: number };
    };
    if (typeof rowPreviewer.previewRowEdits === 'function') {
      const pkColumns = columns.filter(column => column.isPrimaryKey).map(column => column.name);
      const preview = rowPreviewer.previewRowEdits(
        target.tableName as string,
        rows as RowEdit[],
        columns.map(column => column.name),
        pkColumns,
        target.schemaName,
      );
      this.logger.logInfo(`[grid] preview via driver: ${driver.driverType} ${preview.count} change(s)`);
      return { sql: preview.text, count: preview.count };
    }
    const statements = this.buildStatements(driver, target, columns, rows);
    const sql = statements.length
      ? `-- Preview: ${statements.length} changes\n\n${statements.join('\n\n')}\n`
      : '';
    return { sql, count: statements.length };
  }

  /**
   * 应用变更。
   *
   * 驱动实现 applyRowEdits 时优先使用驱动能力；否则逐条执行生成的 DML。
   * 返回实际执行的语句数与驱动报告的应用行数。
   */
  async apply(request: GridEditRequest): Promise<{ applied: number; statements: number; sql: string }> {
    const { driver, target, columns, rows } = this.prepare(request);
    const rowEditor = driver as DatabaseDriver & {
      applyRowEdits?: (
        table: string,
        changes: RowEdit[],
        columns: string[],
        pkColumns: string[],
        schema?: string,
      ) => Promise<number>;
    };

    if (typeof rowEditor.applyRowEdits === 'function') {
      const pkColumns = columns.filter(column => column.isPrimaryKey).map(column => column.name);
      const applied = await rowEditor.applyRowEdits(
        target.tableName as string,
        rows as RowEdit[],
        columns.map(column => column.name),
        pkColumns,
        target.schemaName,
      );
      this.logger.logInfo(`Grid edits applied by driver: ${applied} row(s)`);
      return { applied, statements: applied, sql: '' };
    }

    const statements = this.buildStatements(driver, target, columns, rows);
    if (!statements.length) {
      return { applied: 0, statements: 0, sql: '' };
    }
    for (const statement of statements) {
      await driver.query(statement);
    }
    this.logger.logInfo(`Grid edits applied: ${statements.length} statement(s)`);
    return { applied: statements.length, statements: statements.length, sql: statements.join('\n\n') };
  }

  /** 校验请求并解析连接、驱动与目标表。 */
  private prepare(request: GridEditRequest): {
    driver: DatabaseDriver;
    target: Required<Pick<GridEditTarget, 'tableName'>> & GridEditTarget;
    columns: ColumnHeader[];
    rows: GridRowChange[];
  } {
    const columns = Array.isArray(request.columns) ? request.columns : [];
    const rows = Array.isArray(request.rows) ? request.rows : [];
    if (!columns.length) {
      throw new Error('结果列信息缺失，无法编辑');
    }
    if (!rows.length) {
      throw new Error('没有需要保存的变更');
    }
    const target = resolveGridEditTarget(request.table, request.schema, request.querySql);
    if (!target.tableName) {
      throw new Error('仅支持简单单表查询（不含 JOIN / UNION / GROUP BY）的结果编辑');
    }
    const { driver } = this.connections.getDriver(request.connectionId);
    return {
      driver,
      target: { ...target, tableName: target.tableName },
      columns,
      rows,
    };
  }

  /**
   * 把行变更转换为 DML 语句。
   *
   * 修改与删除优先使用主键定位；无主键时退回全部列，并要求原始值
   * 完整匹配。插入跳过 null 列，让数据库使用默认值。
   */
  private buildStatements(
    driver: DatabaseDriver,
    target: GridEditTarget,
    columns: ColumnHeader[],
    rows: GridRowChange[],
  ): string[] {
    const tableName = target.tableName as string;
    const escapedTable = target.schemaName
      ? `${driver.escapeIdentifier(target.schemaName)}.${driver.escapeIdentifier(tableName)}`
      : driver.escapeIdentifier(tableName);
    const columnNames = columns.map(column => column.name);
    const pkColumns = columns.filter(column => column.isPrimaryKey).map(column => column.name);
    const identityColumns = columns.filter(column => column.isAutoIncrement).map(column => column.name);
    const whereColumns = pkColumns.length > 0 ? pkColumns : columnNames;
    const statements: string[] = [];

    for (const row of rows) {
      if (row.status === 'modified') {
        const sets = (row.changedCols || [])
          .filter(index => Number.isInteger(index) && index >= 0 && index < columnNames.length)
          .map(index => `${driver.escapeIdentifier(columnNames[index])} = ${driver.escapeValue(row.data[index])}`)
          .join(', ');
        if (!sets) { continue; }
        statements.push(`UPDATE ${escapedTable} SET ${sets} WHERE ${this.buildWhere(driver, whereColumns, columnNames, row.original)}`);
      } else if (row.status === 'added') {
        const values = columnNames
          .map((name, index) => ({ name, value: row.data[index] }))
          .filter(item => item.value !== null && item.value !== undefined);
        if (!values.length) { continue; }
        const insert = `INSERT INTO ${escapedTable} (${values.map(item => driver.escapeIdentifier(item.name)).join(', ')}) VALUES (${values.map(item => driver.escapeValue(item.value)).join(', ')})`;
        const writesIdentity = driver.driverType === 'mssql'
          && values.some(item => identityColumns.includes(item.name));
        if (writesIdentity) {
          statements.push(`SET IDENTITY_INSERT ${escapedTable} ON`);
          statements.push(insert);
          statements.push(`SET IDENTITY_INSERT ${escapedTable} OFF`);
        } else {
          statements.push(insert);
        }
      } else if (row.status === 'deleted') {
        statements.push(`DELETE FROM ${escapedTable} WHERE ${this.buildWhere(driver, whereColumns, columnNames, row.original)}`);
      }
    }
    return statements;
  }

  /** 按定位列生成 WHERE 子句，null 使用 IS NULL。 */
  private buildWhere(
    driver: DatabaseDriver,
    whereColumns: string[],
    columnNames: string[],
    original: unknown[],
  ): string {
    return whereColumns.map(column => {
      const index = columnNames.indexOf(column);
      const value = original?.[index];
      return value === null || value === undefined
        ? `${driver.escapeIdentifier(column)} IS NULL`
        : `${driver.escapeIdentifier(column)} = ${driver.escapeValue(value)}`;
    }).join(' AND ');
  }
}
