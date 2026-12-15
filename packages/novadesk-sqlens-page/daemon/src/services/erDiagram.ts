import { Logger } from '../core/utils/Logger';
import type { DatabaseDriver } from '../core/drivers';
import type { ColumnInfo, ForeignKeyInfo, TableInfo } from '../core/types';
import type { ConnectionService } from './connections';

/** ER 图中的一列，只保留绘图需要的字段。 */
export interface ERDiagramColumn {
  name: string;
  type: string;
  isPrimaryKey: boolean;
  /** 该列是否参与外键，用于列内的链接图标。 */
  foreignKey?: boolean;
  /** 字段注释，用于注释展示模式。 */
  comment?: string;
}

/** ER 图中的一条外键关系。 */
export interface ERDiagramForeignKey {
  name: string;
  columns: string[];
  referencedTable: string;
  referencedColumns: string[];
}

/** ER 图中的一张表。 */
export interface ERDiagramTable {
  name: string;
  schema?: string;
  /** 表注释，用于注释展示模式。 */
  comment?: string;
  columns: ERDiagramColumn[];
  foreignKeys: ERDiagramForeignKey[];
}

/** ER 图接口的返回结构。 */
export interface ERDiagramResult {
  tables: ERDiagramTable[];
  driverType: string;
  schema?: string;
}

/** 支持 ER 图的驱动类型；MariaDB 复用 MySQL 驱动。 */
const ER_DIAGRAM_TYPES = new Set(['mysql', 'mariadb', 'postgresql', 'sqlite', 'mssql']);

/** 驱动类型对应的可读名称，用于错误提示。 */
const TYPE_LABELS: Record<string, string> = {
  mysql: 'MySQL',
  mariadb: 'MariaDB',
  postgresql: 'PostgreSQL',
  sqlite: 'SQLite',
  mssql: 'SQL Server',
  redis: 'Redis',
  mongodb: 'MongoDB',
  clickhouse: 'ClickHouse',
  elasticsearch: 'Elasticsearch',
};

/**
 * ER 图扫描服务。
 *
 * 按连接类型枚举表，再逐表读取列与外键。单表读取失败时整体失败并返回
 * 可读错误，避免残缺的图误导用户。
 */
export class ERDiagramService {
  private readonly logger = Logger.getInstance();

  /**
   * 创建 ER 图服务。
   *
   * @param connections 连接服务，用于取得已打开的驱动
   */
  constructor(private readonly connections: ConnectionService) {}

  /**
   * 扫描指定连接的 ER 图数据。
   *
   * @param connectionId 连接 id
   * @param schema 可选范围：MySQL 为数据库名，PostgreSQL、SQL Server 为 schema 名
   */
  async load(connectionId: string, schema?: string): Promise<ERDiagramResult> {
    const entry = this.connections.getDriver(connectionId);
    const driver = entry.driver;
    const driverType = driver.driverType;
    if (!ER_DIAGRAM_TYPES.has(driverType)) {
      const label = TYPE_LABELS[driverType] || driverType;
      throw new Error(`${label} 不支持 ER 图，请选择关系型数据库连接`);
    }

    const scope = schema?.trim() || undefined;
    const started = Date.now();
    this.logger.logInfo(
      `开始扫描 ER 图：${entry.config.name}（${driverType}${scope ? `，范围 ${scope}` : ''}）`,
    );

    try {
      const tables = await this.listTables(driver, scope);
      const result: ERDiagramTable[] = [];
      for (const table of tables) {
        result.push(await this.readTable(driver, table));
      }
      this.logger.logInfo(
        `ER 图扫描完成：${entry.config.name}，${result.length} 张表，耗时 ${Date.now() - started} ms`,
      );
      return { tables: result, driverType, schema: scope };
    } catch (error) {
      this.logger.logError(`ER 图扫描失败：${entry.config.name}`, error);
      throw error;
    }
  }

  /**
   * 按驱动类型列出参与绘图的对象。
   *
   * PostgreSQL 与 SQL Server 逐 schema 读取；MySQL 的 schema 即数据库；
   * SQLite 只有 main。
   */
  private async listTables(driver: DatabaseDriver, schema?: string): Promise<TableInfo[]> {
    if (driver.driverType === 'postgresql' || driver.driverType === 'mssql') {
      const names = schema ? [schema] : await this.schemaNames(driver);
      if (!names.length) {
        return driver.getTables(schema);
      }
      const tables: TableInfo[] = [];
      for (const name of names) {
        const items = await driver.getTables(name);
        // 部分驱动不回填 schema，这里补齐，保证跨 schema 同名表可以区分。
        tables.push(...items.map(item => ({ ...item, schema: item.schema || name })));
      }
      return tables;
    }
    return driver.getTables(schema);
  }

  /** 读取非系统 schema 名称；驱动未提供时返回空列表。 */
  private async schemaNames(driver: DatabaseDriver): Promise<string[]> {
    const schemas = await driver.getSchemas();
    return schemas
      .map(item => (typeof item === 'string' ? item : item?.name))
      .filter((name): name is string => Boolean(name));
  }

  /** 读取单张表的列与外键，并转换为绘图结构。 */
  private async readTable(driver: DatabaseDriver, table: TableInfo): Promise<ERDiagramTable> {
    const columns = await this.guardTable(table, '读取列', () => driver.getColumns(table.name, table.schema));
    const foreignKeys = await this.guardTable(table, '读取外键', () => driver.getForeignKeys(table.name, table.schema));
    return {
      name: table.name,
      schema: table.schema,
      ...(table.comment ? { comment: table.comment } : {}),
      columns: this.mapColumns(columns, foreignKeys),
      foreignKeys: foreignKeys.map(item => ({
        name: item.name,
        columns: item.columns,
        referencedTable: item.referencedTable,
        referencedColumns: item.referencedColumns,
      })),
    };
  }

  /**
   * 为单表读取补充上下文后重新抛出。
   *
   * 页面只展示一条错误，指明是哪张表失败比裸驱动错误更易排查。
   */
  private async guardTable<T>(
    table: TableInfo,
    action: string,
    run: () => Promise<T>,
  ): Promise<T> {
    try {
      return await run();
    } catch (error) {
      const label = table.schema ? `${table.schema}.${table.name}` : table.name;
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`${action}失败（${label}）：${message}`);
    }
  }

  /** 把驱动列映射为 ER 图列，并标记参与外键的列。 */
  private mapColumns(columns: ColumnInfo[], foreignKeys: ForeignKeyInfo[]): ERDiagramColumn[] {
    const foreignKeyColumns = new Set(foreignKeys.flatMap(item => item.columns));
    return columns.map(column => ({
      name: column.name,
      type: column.type,
      isPrimaryKey: Boolean(column.isPrimaryKey),
      ...(column.comment ? { comment: column.comment } : {}),
      ...(foreignKeyColumns.has(column.name) ? { foreignKey: true } : {}),
    }));
  }
}
