import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export interface SqlensSettings {
  /** AI 工具默认只读。 */
  readOnly: boolean;
  /** 是否允许 AI 执行写语句；默认关闭。 */
  allowWrite: boolean;
  /** 是否允许 AI 执行 DDL；默认关闭。 */
  allowDdl: boolean;
  /** 单次查询返回的最大行数。 */
  maxRows: number;
  /** 单次查询超时时间（毫秒）。 */
  timeoutMs: number;
  /** 工具结果中的敏感列掩码。 */
  maskSensitiveColumns: boolean;
  /** 执行写语句前是否要求页面二次确认。 */
  safeMode: boolean;
  /** 运行前是否自动保存当前 SQL 到收藏目录。 */
  autoSaveQueries: boolean;
  /** 输入时是否自动把 SQL 关键字转为大写。 */
  autoUppercaseKeywords: boolean;
  /** 结果表默认每页行数。 */
  defaultRowsPerPage: number;
  /** AI 允许使用的连接 id 或名称；为空表示全部允许。 */
  mcpAllowedConnections: string[];
  /** AI 禁止访问的表名；按名称匹配。 */
  mcpBlockedTables: string[];
  /** Redis SCAN 单批扫描数量。 */
  redisScanCount: number;
  /** Redis 值预览的最大字节数。 */
  redisMaxValuePreview: number;
  /** ClickHouse 字符串预览的最大字节数。 */
  clickhouseStringMaxBytes: number;
}

const DEFAULTS: SqlensSettings = {
  readOnly: true,
  allowWrite: false,
  allowDdl: false,
  maxRows: 1000,
  timeoutMs: 60_000,
  maskSensitiveColumns: true,
  safeMode: true,
  autoSaveQueries: false,
  autoUppercaseKeywords: false,
  defaultRowsPerPage: 100,
  mcpAllowedConnections: [],
  mcpBlockedTables: [],
  redisScanCount: 100,
  redisMaxValuePreview: 512,
  clickhouseStringMaxBytes: 512,
};

/**
 * 插件设置读取。
 *
 * 设置文件位于 ~/.config/novadesk/sqlens-page/settings.json；缺失时使用
 * 安全默认值（AI 只读、写操作关闭），不依赖 VS Code 的配置系统。
 */
export class SettingsService {
  private filePath: string;

  constructor(filePath?: string) {
    this.filePath = filePath || join(
      process.env.SQLENS_PAGE_CONFIG
        || join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'novadesk', 'sqlens-page'),
      'settings.json',
    );
  }

  /** 读取设置并与默认值合并，忽略类型不正确的字段。 */
  get(): SqlensSettings {
    const merged = { ...DEFAULTS };
    if (!existsSync(this.filePath)) {
      return merged;
    }
    try {
      const raw = JSON.parse(readFileSync(this.filePath, 'utf8')) as Record<string, unknown>;
      for (const key of Object.keys(DEFAULTS) as (keyof SqlensSettings)[]) {
        const value = raw[key];
        if (Array.isArray(DEFAULTS[key])) {
          if (Array.isArray(value)) {
            (merged as Record<string, unknown>)[key] = value
              .filter(item => typeof item === 'string')
              .map(item => item.trim())
              .filter(Boolean);
          }
          continue;
        }
        if (typeof value === typeof DEFAULTS[key]) {
          (merged as Record<string, unknown>)[key] = value;
        }
      }
    } catch {
      /* 配置损坏时沿用安全默认值 */
    }
    return merged;
  }

  /**
   * 保存设置。
   *
   * 只接受已知字段且类型与默认值一致的值；采用临时文件 + rename，
   * 避免写入中断留下半个 JSON 文件。
   */
  save(patch: Record<string, unknown>): SqlensSettings {
    const next = this.get();
    for (const key of Object.keys(DEFAULTS) as (keyof SqlensSettings)[]) {
      const value = patch[key];
      if (Array.isArray(DEFAULTS[key])) {
        if (Array.isArray(value)) {
          (next as unknown as Record<string, unknown>)[key] = value
            .filter(item => typeof item === 'string')
            .map(item => item.trim())
            .filter(Boolean);
        }
        continue;
      }
      if (value !== undefined && typeof value === typeof DEFAULTS[key]) {
        (next as unknown as Record<string, unknown>)[key] = value;
      }
    }
    if (!Number.isFinite(next.maxRows) || next.maxRows < 1) {
      next.maxRows = DEFAULTS.maxRows;
    }
    if (!Number.isFinite(next.timeoutMs) || next.timeoutMs < 1000) {
      next.timeoutMs = DEFAULTS.timeoutMs;
    }
    if (!Number.isFinite(next.defaultRowsPerPage) || next.defaultRowsPerPage < 10) {
      next.defaultRowsPerPage = DEFAULTS.defaultRowsPerPage;
    }
    if (!Number.isFinite(next.redisScanCount) || next.redisScanCount < 1) {
      next.redisScanCount = DEFAULTS.redisScanCount;
    }
    if (!Number.isFinite(next.redisMaxValuePreview) || next.redisMaxValuePreview < 0) {
      next.redisMaxValuePreview = DEFAULTS.redisMaxValuePreview;
    }
    if (!Number.isFinite(next.clickhouseStringMaxBytes) || next.clickhouseStringMaxBytes < 0) {
      next.clickhouseStringMaxBytes = DEFAULTS.clickhouseStringMaxBytes;
    }
    mkdirSync(dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.tmp`;
    writeFileSync(tmp, JSON.stringify(next, null, 2), { mode: 0o600 });
    renameSync(tmp, this.filePath);
    return next;
  }
}
