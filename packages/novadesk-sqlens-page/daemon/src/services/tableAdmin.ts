import { randomUUID } from 'node:crypto';
import type { ColumnInfo, TableInfo } from '../core/types';
import type { DatabaseDriver } from '../core/drivers/DatabaseDriver';
import { Logger } from '../core/utils/Logger';
import type { ConnectionService } from './connections';

/** 建表请求中的列定义。 */
export interface TableColumnSpec {
  name: string;
  /** 数据库原生类型，例如 varchar(64)、numeric(10,2)。 */
  type: string;
  nullable?: boolean;
  /** 默认值按原始表达式写入，调用方负责保证合法。 */
  defaultValue?: string;
  isPrimaryKey?: boolean;
  isAutoIncrement?: boolean;
  comment?: string;
}

/** 建表请求。 */
export interface CreateTableRequest {
  connectionId?: string;
  table: string;
  schema?: string;
  columns: TableColumnSpec[];
  /** 可选表注释，仅 MySQL 支持。 */
  comment?: string;
}

/** 表级运维请求的公共字段。 */
export interface TableRefRequest {
  connectionId?: string;
  table: string;
  schema?: string;
}

/** 生成测试数据请求。 */
export interface TestDataRequest extends TableRefRequest {
  rowCount: number;
}

/** 支持关系型表运维的驱动类型；ClickHouse 仅保留 DDL 与数据导入导出。 */
const RELATIONAL_DRIVERS = new Set(['mysql', 'mariadb', 'postgresql', 'sqlite', 'mssql']);

/** 支持读取建表语句与数据导入导出的驱动类型。 */
const TABLE_DATA_DRIVERS = new Set([...RELATIONAL_DRIVERS, 'clickhouse']);

/** 支持在页面新建数据库的驱动类型。 */
const CREATE_DATABASE_DRIVERS = new Set(['mysql', 'mariadb', 'postgresql']);

/**
 * 表与库运维服务。
 *
 * 页面上的右键菜单与 MCP 工具共用这一入口。所有语句都在本机 daemon 内
 * 生成并执行，标识符统一交给驱动转义，避免页面拼接 SQL 造成注入。
 */
export class TableAdminService {
  private readonly logger = Logger.getInstance();

  constructor(private readonly connections: ConnectionService) {}

  /**
   * 读取表的建表语句。
   *
   * MySQL 使用 SHOW CREATE TABLE，SQLite 读取 sqlite_master，其余驱动按
   * 列元数据拼装，保证只读连接也能看到结构。
   */
  async ddl(request: TableRefRequest): Promise<{ table: string; schema?: string; ddl: string }> {
    const { driver, table, schema } = this.prepare(request, TABLE_DATA_DRIVERS);
    let ddl = '';

    if (driver.driverType === 'mysql' || driver.driverType === 'mariadb') {
      const result = await driver.query(`SHOW CREATE TABLE ${this.qualified(driver, table, schema)}`);
      ddl = String(result.rows[0]?.[1] ?? '');
    } else if (driver.driverType === 'sqlite') {
      const result = await driver.query(
        `SELECT sql FROM sqlite_master WHERE type IN ('table', 'view') AND name = ${driver.escapeValue(table)}`,
      );
      ddl = String(result.rows[0]?.[0] ?? '');
    } else if (driver.driverType === 'clickhouse') {
      const result = await driver.query(`SHOW CREATE TABLE ${this.qualified(driver, table, schema)}`);
      ddl = String(result.rows[0]?.[0] ?? '');
    } else if (driver.driverType === 'mssql') {
      ddl = await this.mssqlDdl(driver, table, schema);
    } else {
      const columns = await driver.getColumns(table, schema);
      ddl = this.buildCreateTableSql(driver, table, schema, columns.map(column => ({
        name: column.name,
        type: column.type,
        nullable: column.nullable,
        defaultValue: column.defaultValue === null || column.defaultValue === undefined
          ? undefined
          : String(column.defaultValue),
        isPrimaryKey: column.isPrimaryKey,
      })));
    }

    if (!ddl) {
      throw new Error(`无法读取 ${table} 的建表语句`);
    }
    this.logger.logInfo(`[table-admin] DDL read: ${driver.driverType} ${this.displayName(table, schema)}`);
    return { table, schema, ddl: ddl.trim().endsWith(';') ? ddl.trim() : `${ddl.trim()};` };
  }

  /**
   * 清空表数据。
   *
   * SQLite 没有 TRUNCATE，改用 DELETE 并重置自增序列；其余 SQL 驱动使用
   * TRUNCATE TABLE。视图与外部表直接拒绝。
   */
  async truncate(request: TableRefRequest): Promise<{ ok: true; sql: string }> {
    const { driver, table, schema } = this.prepare(request, RELATIONAL_DRIVERS);
    await this.assertWritableTable(driver, table, schema);

    if (driver.driverType === 'sqlite') {
      const sql = `DELETE FROM ${this.qualified(driver, table, schema)}`;
      await driver.query(sql);
      await driver
        .query(`DELETE FROM sqlite_sequence WHERE name = ${driver.escapeValue(table)}`)
        .catch(() => undefined);
      this.logger.logInfo(`[table-admin] truncated (sqlite): ${this.displayName(table, schema)}`);
      return { ok: true, sql };
    }

    const sql = `TRUNCATE TABLE ${this.qualified(driver, table, schema)}`;
    await driver.query(sql);
    this.logger.logInfo(`[table-admin] truncated: ${this.displayName(table, schema)}`);
    return { ok: true, sql };
  }

  /**
   * 删除表。
   *
   * 该操作不可恢复，页面必须先二次确认；服务端只校验对象类型。
   */
  async drop(request: TableRefRequest): Promise<{ ok: true; sql: string }> {
    const { driver, table, schema } = this.prepare(request, RELATIONAL_DRIVERS);
    await this.assertWritableTable(driver, table, schema);

    const sql = `DROP TABLE ${this.qualified(driver, table, schema)}`;
    await driver.query(sql);
    this.logger.logInfo(`[table-admin] dropped: ${this.displayName(table, schema)}`);
    return { ok: true, sql };
  }

  /**
   * 重命名表。
   *
   * MySQL 使用 RENAME TABLE 并同时限定两端 schema；MSSQL 使用 sp_rename；
   * 其余驱动使用 ALTER TABLE ... RENAME TO。新表名只允许字母、数字、
   * 下划线与 $。
   */
  async rename(request: TableRefRequest & { newName: string }): Promise<{ ok: true; name: string; sql: string }> {
    const { driver, table, schema } = this.prepare(request, RELATIONAL_DRIVERS);
    await this.assertWritableTable(driver, table, schema);
    const newName = this.validateName(request.newName, table);

    let sql: string;
    if (driver.driverType === 'mysql' || driver.driverType === 'mariadb') {
      sql = `RENAME TABLE ${this.qualified(driver, table, schema)} TO ${this.qualified(driver, newName, schema)}`;
    } else if (driver.driverType === 'mssql') {
      // sp_rename 的旧名称需要带 schema，新名称只写对象名。
      const schemaName = schema || 'dbo';
      sql = `EXEC sp_rename ${driver.escapeValue(`${schemaName}.${table}`)}, ${driver.escapeValue(newName)}`;
    } else {
      sql = `ALTER TABLE ${this.qualified(driver, table, schema)} RENAME TO ${driver.escapeIdentifier(newName)}`;
    }
    await driver.query(sql);
    this.logger.logInfo(`[table-admin] renamed: ${this.displayName(table, schema)} -> ${newName}`);
    return { ok: true, name: newName, sql };
  }

  /**
   * 复制表结构与数据。
   *
   * MySQL 分两步执行 CREATE TABLE LIKE 与 INSERT SELECT；PostgreSQL、
   * SQLite 使用 CREATE TABLE AS SELECT；MSSQL 使用 SELECT INTO。
   */
  async copy(request: TableRefRequest & { newName: string }): Promise<{ ok: true; name: string; sql: string[] }> {
    const { driver, table, schema } = this.prepare(request, RELATIONAL_DRIVERS);
    await this.assertWritableTable(driver, table, schema);
    const newName = this.validateName(request.newName, table);
    const source = this.qualified(driver, table, schema);
    const target = this.qualified(driver, newName, schema);

    let statements: string[];
    if (driver.driverType === 'mysql' || driver.driverType === 'mariadb') {
      statements = [`CREATE TABLE ${target} LIKE ${source}`, `INSERT INTO ${target} SELECT * FROM ${source}`];
    } else if (driver.driverType === 'postgresql' || driver.driverType === 'sqlite') {
      statements = [`CREATE TABLE ${target} AS SELECT * FROM ${source}`];
    } else if (driver.driverType === 'mssql') {
      statements = [`SELECT * INTO ${target} FROM ${source}`];
    } else {
      throw new Error(`复制表暂不支持 ${driver.driverType} 驱动`);
    }

    for (const statement of statements) {
      await driver.query(statement);
    }
    this.logger.logInfo(`[table-admin] copied: ${this.displayName(table, schema)} -> ${newName}`);
    return { ok: true, name: newName, sql: statements };
  }

  /**
   * 创建表。
   *
   * 列定义由页面表单提交，服务端只负责标识符转义与语句拼装；
   * 空列、重复列名和非法列名直接拒绝。
   */
  async createTable(request: CreateTableRequest): Promise<{ ok: true; sql: string }> {
    const entry = this.connections.getDriver(request.connectionId);
    const driver = entry.driver;
    if (!RELATIONAL_DRIVERS.has(driver.driverType)) {
      throw new Error(`建表暂不支持 ${driver.driverType} 驱动`);
    }
    const table = this.validateName(request.table, '');
    // 列名统一去除首尾空格，后续校验、主键比较与 SQL 拼装使用同一份名称。
    const columns = (Array.isArray(request.columns) ? request.columns : []).map(column => ({
      ...column,
      name: String(column?.name ?? '').trim(),
    }));
    if (!columns.length) {
      throw new Error('至少需要一列');
    }

    const seen = new Set<string>();
    let autoIncrementCount = 0;
    let sqliteAutoIncrementColumn = '';
    for (const column of columns) {
      const name = this.validateName(column?.name, '');
      if (seen.has(name.toLowerCase())) {
        throw new Error(`列名重复：${name}`);
      }
      seen.add(name.toLowerCase());
      if (!String(column?.type || '').trim()) {
        throw new Error(`列 ${name} 缺少类型`);
      }
      if (column.isAutoIncrement) {
        autoIncrementCount += 1;
        if (autoIncrementCount > 1) {
          throw new Error('一张表最多只能有一个自增列');
        }
        // SQLite 的自增列必须是 INTEGER PRIMARY KEY，且只能内联声明。
        if (driver.driverType === 'sqlite') {
          if (String(column.type).trim().toUpperCase() !== 'INTEGER') {
            throw new Error('SQLite 自增列的类型必须是 INTEGER');
          }
          if (!column.isPrimaryKey) {
            throw new Error('SQLite 自增列必须同时设为主键');
          }
          sqliteAutoIncrementColumn = name;
        } else if (
          (driver.driverType === 'mysql' || driver.driverType === 'mariadb')
          && !column.isPrimaryKey
        ) {
          throw new Error('MySQL 自增列必须同时设为主键');
        }
      }
    }
    // SQLite 的自增列已经内联为 INTEGER PRIMARY KEY，再声明表级主键会冲突。
    if (sqliteAutoIncrementColumn) {
      const extraPrimaryKey = columns.find(column =>
        column.isPrimaryKey && column.name !== sqliteAutoIncrementColumn);
      if (extraPrimaryKey) {
        throw new Error('SQLite 存在自增主键时，其他列不能再设为主键');
      }
    }

    const sql = this.buildCreateTableSql(
      driver,
      table,
      request.schema,
      columns,
      request.comment,
    );
    await driver.query(sql);
    this.logger.logInfo(`[table-admin] created table: ${this.displayName(table, request.schema)}`);
    return { ok: true, sql };
  }

  /**
   * 创建数据库。
   *
   * MySQL、MariaDB、PostgreSQL 使用 CREATE DATABASE；SQLite 为文件型
   * 连接，ClickHouse 与 MSSQL 未提供页面建库能力，直接返回明确错误。
   */
  async createDatabase(request: { connectionId?: string; database: string }): Promise<{ ok: true; sql: string }> {
    const entry = this.connections.getDriver(request.connectionId);
    const driver = entry.driver;
    const database = this.validateName(request.database, '');
    if (driver.driverType === 'sqlite') {
      throw new Error('SQLite 为文件型数据库，请在连接管理中新建连接');
    }
    if (!CREATE_DATABASE_DRIVERS.has(driver.driverType)) {
      throw new Error(`建库暂不支持 ${driver.driverType} 驱动`);
    }

    const sql = `CREATE DATABASE ${driver.escapeIdentifier(database)}`;
    await driver.query(sql);
    this.logger.logInfo(`[table-admin] created database: ${database}`);
    return { ok: true, sql };
  }

  /**
   * 生成测试数据 INSERT 语句。
   *
   * 只生成文本、不执行，交由页面放入编辑器由用户复核后运行；
   * 自增列与生成列跳过。
   */
  async generateTestData(request: TestDataRequest): Promise<{ sql: string; statements: number }> {
    const { driver, table, schema } = this.prepare(request, RELATIONAL_DRIVERS);
    const rowCount = Number(request.rowCount);
    if (!Number.isInteger(rowCount) || rowCount < 1 || rowCount > 1000) {
      throw new Error('生成行数需在 1 到 1000 之间');
    }

    const columns = await driver.getColumns(table, schema);
    const writable = columns.filter(column => !column.isAutoIncrement);
    if (!writable.length) {
      throw new Error('该表没有可写入的列');
    }

    const target = this.qualified(driver, table, schema);
    const columnList = writable.map(column => driver.escapeIdentifier(column.name)).join(', ');
    const statements: string[] = [];
    for (let row = 0; row < rowCount; row += 1) {
      const values = writable.map(column => driver.escapeValue(this.sampleValue(column, row)));
      statements.push(`INSERT INTO ${target} (${columnList}) VALUES (${values.join(', ')});`);
    }
    this.logger.logInfo(`[table-admin] generated test data: ${this.displayName(table, schema)} x ${rowCount}`);
    return { sql: statements.join('\n'), statements: statements.length };
  }

  /**
   * 导入数据。
   *
   * 页面按批提交已经解析好的行对象；SQLite 逐行写入并用事务保证批次
   * 原子性，其余驱动使用多行 INSERT。列名取自首批数据的键。
   */
  async importData(request: TableRefRequest & { rows: Record<string, unknown>[] }): Promise<{
    inserted: number;
    errors: string[];
  }> {
    const { driver, table, schema } = this.prepare(request, TABLE_DATA_DRIVERS);
    await this.assertWritableTable(driver, table, schema);
    const rows = Array.isArray(request.rows) ? request.rows : [];
    if (!rows.length) {
      throw new Error('没有可导入的数据行');
    }
    if (rows.length > 500) {
      throw new Error('单次导入不能超过 500 行');
    }

    const headers = Object.keys(rows[0] || {}).filter(name => name.trim());
    if (!headers.length) {
      throw new Error('导入数据缺少列名');
    }

    const target = this.qualified(driver, table, schema);
    const columnList = headers.map(name => driver.escapeIdentifier(name)).join(', ');
    let inserted = 0;
    const errors: string[] = [];

    if (driver.driverType === 'sqlite') {
      // SQLite 通过 sql.js 执行，事务内逐行写入可以准确定位失败行。
      try {
        await driver.query('BEGIN TRANSACTION');
        for (const row of rows) {
          const values = headers.map(name => driver.escapeValue(row[name] ?? null));
          await driver.query(`INSERT INTO ${target} (${columnList}) VALUES (${values.join(', ')})`);
          inserted += 1;
        }
        await driver.query('COMMIT');
      } catch (error) {
        await driver.query('ROLLBACK').catch(() => undefined);
        errors.push(`本批写入失败：${error instanceof Error ? error.message : String(error)}`);
        inserted = 0;
      }
    } else {
      try {
        const values = rows.map(row =>
          `(${headers.map(name => driver.escapeValue(row[name] ?? null)).join(', ')})`);
        await driver.query(`INSERT INTO ${target} (${columnList}) VALUES ${values.join(', ')}`);
        inserted = rows.length;
      } catch (error) {
        errors.push(`本批写入失败：${error instanceof Error ? error.message : String(error)}`);
      }
    }

    this.logger.logInfo(`[table-admin] imported: ${this.displayName(table, schema)} ${inserted}/${rows.length}`);
    return { inserted, errors };
  }

  /**
   * 读取整表数据用于导出。
   *
   * 与页面预览不同，这里不追加 LIMIT，返回全部行；调用方负责序列化。
   */
  async exportTable(request: TableRefRequest): Promise<{
    columns: string[];
    rows: unknown[][];
  }> {
    const { driver, table, schema } = this.prepare(request, TABLE_DATA_DRIVERS);
    const result = await driver.query(`SELECT * FROM ${this.qualified(driver, table, schema)}`);
    this.logger.logInfo(`[table-admin] exported: ${this.displayName(table, schema)} ${result.rows.length} rows`);
    return {
      columns: result.columns.map(column => column.name),
      rows: result.rows,
    };
  }

  /** 校验请求并返回驱动与表名。 */
  private prepare(request: TableRefRequest, allowed: Set<string>): {
    driver: DatabaseDriver;
    table: string;
    schema?: string;
  } {
    const table = String(request.table ?? '').trim();
    if (!table) {
      throw new Error('table is required');
    }
    const entry = this.connections.getDriver(request.connectionId);
    if (!allowed.has(entry.driver.driverType)) {
      throw new Error(`表运维暂不支持 ${entry.driver.driverType} 驱动`);
    }
    return { driver: entry.driver, table, schema: request.schema || undefined };
  }

  /**
   * 校验目标是否为可写的物理表。
   *
   * 视图、物化视图与外部表不参与清空、删除与重命名，避免误操作。
   */
  private async assertWritableTable(driver: DatabaseDriver, table: string, schema?: string): Promise<void> {
    let tables: TableInfo[] = [];
    try {
      tables = await driver.getTables(schema);
    } catch {
      /* 元数据不可用时交由数据库自身校验 */
      return;
    }
    const hit = tables.find(item => item.name === table);
    if (hit && hit.type !== 'table') {
      throw new Error(`${table} 不是普通表，无法执行该操作`);
    }
  }

  /** 拼装 CREATE TABLE 语句，供建表与 DDL 回退共用。 */
  private buildCreateTableSql(
    driver: DatabaseDriver,
    table: string,
    schema: string | undefined,
    columns: TableColumnSpec[],
    comment?: string,
  ): string {
    const lines = columns.map(column => {
      // SQLite 的自增主键必须写成列内联形式，不能再用表级 PRIMARY KEY 追加。
      if (driver.driverType === 'sqlite' && column.isAutoIncrement) {
        return `  ${driver.escapeIdentifier(column.name)} INTEGER PRIMARY KEY AUTOINCREMENT`;
      }
      const parts = [driver.escapeIdentifier(column.name), String(column.type).trim()];
      if (column.isAutoIncrement) {
        parts.push(this.autoIncrementClause(driver));
      }
      if (column.nullable === false) {
        parts.push('NOT NULL');
      }
      if (column.defaultValue !== undefined && String(column.defaultValue).trim() !== '') {
        parts.push(`DEFAULT ${String(column.defaultValue).trim()}`);
      }
      return `  ${parts.join(' ')}`;
    });
    const inlinePrimaryKey = driver.driverType === 'sqlite'
      && columns.some(column => column.isAutoIncrement);
    // 自增列已经内联声明主键时，不再生成表级 PRIMARY KEY，避免 SQLite 报错。
    const primaryKey = inlinePrimaryKey
      ? []
      : columns
      .filter(column => column.isPrimaryKey)
      .map(column => driver.escapeIdentifier(column.name));
    if (primaryKey.length) {
      lines.push(`  PRIMARY KEY (${primaryKey.join(', ')})`);
    }
    const suffix = comment && (driver.driverType === 'mysql' || driver.driverType === 'mariadb')
      ? ` COMMENT=${driver.escapeValue(comment)}`
      : '';
    return `CREATE TABLE ${this.qualified(driver, table, schema)} (\n${lines.join(',\n')}\n)${suffix}`;
  }

  /** 返回各驱动的自增列写法。 */
  private autoIncrementClause(driver: DatabaseDriver): string {
    switch (driver.driverType) {
      case 'mysql':
      case 'mariadb':
        return 'AUTO_INCREMENT';
      case 'postgresql':
        return 'GENERATED BY DEFAULT AS IDENTITY';
      case 'mssql':
        return 'IDENTITY(1,1)';
      case 'clickhouse':
        return '';
      default:
        return 'AUTOINCREMENT';
    }
  }

  /** 从 MSSQL 系统表读取列定义并拼装建表语句。 */
  private async mssqlDdl(driver: DatabaseDriver, table: string, schema?: string): Promise<string> {
    const schemaName = schema || 'dbo';
    const result = await driver.query(`
      SELECT c.name, t.name AS type_name, c.max_length, c.precision, c.scale,
             c.is_nullable, c.is_identity, dc.definition
      FROM sys.columns c
      JOIN sys.types t ON t.user_type_id = c.user_type_id
      JOIN sys.tables tb ON tb.object_id = c.object_id
      JOIN sys.schemas s ON s.schema_id = tb.schema_id
      LEFT JOIN sys.default_constraints dc ON dc.object_id = c.default_object_id
      WHERE tb.name = ${driver.escapeValue(table)} AND s.name = ${driver.escapeValue(schemaName)}
      ORDER BY c.column_id
    `);
    if (!result.rows.length) { return ''; }
    const columns: TableColumnSpec[] = result.rows.map(row => ({
      name: String(row[0]),
      type: String(row[1]),
      nullable: Boolean(row[5]),
      isAutoIncrement: Boolean(row[6]),
      defaultValue: row[7] === null || row[7] === undefined ? undefined : String(row[7]),
    }));
    return this.buildCreateTableSql(driver, table, schemaName, columns);
  }

  /** 校验标识符：只允许字母、数字、下划线与 $。 */
  private validateName(value: unknown, current: string): string {
    const name = String(value ?? '').trim();
    if (!name) {
      throw new Error('名称不能为空');
    }
    if (name === current) {
      throw new Error('请输入不同的名称');
    }
    if (!/^[\w$]+$/.test(name)) {
      throw new Error('名称只能包含字母、数字、下划线与 $');
    }
    return name;
  }

  /** 生成 schema.table 形式的完整表名。 */
  private qualified(driver: DatabaseDriver, table: string, schema?: string): string {
    return schema
      ? `${driver.escapeIdentifier(schema)}.${driver.escapeIdentifier(table)}`
      : driver.escapeIdentifier(table);
  }

  /** 日志中使用的可读名称。 */
  private displayName(table: string, schema?: string): string {
    return schema ? `${schema}.${table}` : table;
  }

  /** 按列类型生成一行测试值。 */
  private sampleValue(column: ColumnInfo, row: number): unknown {
    const type = String(column.normalizedType);
    switch (type) {
      case 'integer':
        return 1000 + row;
      case 'float':
      case 'decimal':
        return Number((10 + row * 1.5).toFixed(2));
      case 'boolean':
        return row % 2 === 0;
      case 'date':
        return new Date(Date.now() + row * 86_400_000).toISOString().slice(0, 10);
      case 'datetime':
      case 'timestamp':
        return new Date(Date.now() + row * 3_600_000).toISOString().replace('T', ' ').slice(0, 19);
      case 'uuid':
        return randomUUID();
      case 'json':
      case 'array':
        return '{}';
      case 'enum':
        return column.enumValues?.length
          ? column.enumValues[row % column.enumValues.length]
          : `value_${row + 1}`;
      case 'binary':
        return null;
      default:
        return `${column.name}_${row + 1}`;
    }
  }
}
