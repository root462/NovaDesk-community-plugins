import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { Logger } from '../core/utils/Logger';

/** 历史记录最大条数，超出后丢弃最旧的记录。 */
export const MAX_HISTORY_ENTRIES = 500;

/** 单条 SQL 的最大保存长度，超出部分截断。 */
export const MAX_HISTORY_SQL_LENGTH = 10_000;

/** 一条 SQL 执行历史。 */
export interface HistoryEntry {
  id: string;
  sql: string;
  at: number;
  ms: number;
  rows: number;
  affectedRows: number;
  error: string;
  connection: string;
  database: string;
}

/**
 * 返回历史文件的默认路径。
 *
 * 历史只属于本机页面，存放在 ~/.config/novadesk/sqlens-page 下；
 * 测试与自定义部署可通过构造函数覆盖。
 */
export function defaultHistoryFile(): string {
  return join(
    process.env.SQLENS_PAGE_CONFIG
      || join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'novadesk', 'sqlens-page'),
    'history.json',
  );
}

/** 把任意输入归一化为非负有限数字。 */
function toNumber(value: unknown): number {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : 0;
}

/** 把任意输入归一化为字符串，避免历史文件出现非字符串字段。 */
function toText(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/**
 * 归一化一条历史记录。
 *
 * 缺少 id 或时间戳时补默认值；SQL 超长时截断，防止历史文件无限膨胀。
 */
function normalizeEntry(raw: Record<string, unknown>): HistoryEntry {
  const sql = toText(raw.sql);
  return {
    id: toText(raw.id) || `h-${Date.now()}-${randomBytes(4).toString('hex')}`,
    sql: sql.length > MAX_HISTORY_SQL_LENGTH ? sql.slice(0, MAX_HISTORY_SQL_LENGTH) : sql,
    at: toNumber(raw.at) || Date.now(),
    ms: toNumber(raw.ms),
    rows: toNumber(raw.rows),
    affectedRows: toNumber(raw.affectedRows),
    error: toText(raw.error),
    connection: toText(raw.connection),
    database: toText(raw.database),
  };
}

/**
 * SQL 执行历史存储服务。
 *
 * 页面与 daemon 共用一份 JSON 文件；写入采用临时文件 + rename，
 * 避免进程中断留下半个文件。读取失败时返回空列表，不阻断页面启动。
 */
export class HistoryService {
  private readonly filePath: string;
  private readonly logger = Logger.getInstance();

  /**
   * 创建历史服务实例。
   *
   * @param filePath 历史文件路径，测试时可注入临时文件
   */
  constructor(filePath: string = defaultHistoryFile()) {
    this.filePath = filePath;
  }

  /** 返回历史文件路径，便于日志与排查。 */
  getFilePath(): string {
    return this.filePath;
  }

  /** 读取全部历史，按时间从新到旧返回。 */
  list(): HistoryEntry[] {
    if (!existsSync(this.filePath)) {
      return [];
    }
    try {
      const raw = JSON.parse(readFileSync(this.filePath, 'utf8')) as unknown;
      const items = Array.isArray(raw) ? raw : [];
      return items
        .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
        .map(item => normalizeEntry(item))
        .sort((left, right) => right.at - left.at)
        .slice(0, MAX_HISTORY_ENTRIES);
    } catch (error) {
      this.logger.logError('读取执行历史失败', error);
      return [];
    }
  }

  /**
   * 追加一条历史。
   *
   * 若最新一条记录与本次 SQL 完全相同，则合并为一条并更新耗时与统计，
   * 避免连续重复执行把历史刷满。
   */
  add(input: Record<string, unknown>): HistoryEntry[] {
    const entry = normalizeEntry(input);
    const current = this.list();
    const newest = current[0];
    if (newest && newest.sql === entry.sql) {
      newest.at = entry.at;
      newest.ms = entry.ms;
      newest.rows = entry.rows;
      newest.affectedRows = entry.affectedRows;
      newest.error = entry.error;
      newest.connection = entry.connection;
      newest.database = entry.database;
    } else {
      current.unshift(entry);
    }
    const next = current.slice(0, MAX_HISTORY_ENTRIES);
    this.persist(next);
    return next;
  }

  /** 用给定记录整体覆盖历史文件，并返回归一化后的列表。 */
  replace(items: unknown[]): HistoryEntry[] {
    const next = items
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
      .map(item => normalizeEntry(item))
      .sort((left, right) => right.at - left.at)
      .slice(0, MAX_HISTORY_ENTRIES);
    this.persist(next);
    return next;
  }

  /** 删除单条历史，返回删除后的列表。 */
  remove(id: string): HistoryEntry[] {
    const next = this.list().filter(item => item.id !== id);
    this.persist(next);
    return next;
  }

  /** 清空全部历史。 */
  clear(): void {
    this.persist([]);
  }

  /** 原子写入历史文件，失败时记录日志并抛出，由路由统一转为 500。 */
  private persist(items: HistoryEntry[]): void {
    mkdirSync(dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.tmp`;
    try {
      writeFileSync(tmp, JSON.stringify(items, null, 2), { mode: 0o600 });
      renameSync(tmp, this.filePath);
    } catch (error) {
      this.logger.logError(`写入执行历史失败：${this.filePath}`, error);
      throw error;
    }
  }
}
