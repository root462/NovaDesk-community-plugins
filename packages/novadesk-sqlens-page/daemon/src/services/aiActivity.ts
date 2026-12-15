import { randomBytes } from 'node:crypto';
import { Logger } from '../core/utils/Logger';

/** 活动记录最大条数，超出后丢弃最旧的记录。 */
export const MAX_AI_ACTIVITY = 200;

/** 单条参数摘要的最大长度，避免长 SQL 把内存占满。 */
const MAX_ARGS_SUMMARY = 400;

/** 一条 AI（MCP）工具调用记录。 */
export interface AiActivityEntry {
  id: string;
  timestamp: number;
  tool: string;
  client: string;
  argsSummary: string;
  sql?: string;
  connectionName?: string;
  durationMs: number;
  rowCount?: number;
  success: boolean;
  error?: string;
  blocked?: boolean;
  /** 结果页签 id；当前页面不建立结果页签，保留字段与源扩展一致。 */
  tabId?: string;
}

/** 活动快照，字段与 AiActivityView 期望的数据结构一致。 */
export interface AiActivitySnapshot {
  entries: AiActivityEntry[];
  pending: unknown[];
}

/** 新增一条活动时的输入。 */
export interface AiActivityInput {
  tool: string;
  client?: string;
  argsSummary?: string;
  sql?: string;
  connectionName?: string;
  durationMs?: number;
  rowCount?: number;
  success: boolean;
  error?: string;
  blocked?: boolean;
  tabId?: string;
}

/**
 * 把任意输入归一化为短文本。
 *
 * 工具参数与错误信息都来自外部输入，统一截断可以避免单条记录过大。
 */
function toText(value: unknown, maxLength = MAX_ARGS_SUMMARY): string {
  if (value === undefined || value === null) { return ''; }
  const text = typeof value === 'string' ? value : String(value);
  return text.length > maxLength ? `${text.slice(0, maxLength)}…` : text;
}

/** 把任意输入归一化为非负有限数字。 */
function toNumber(value: unknown): number {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : 0;
}

/**
 * AI 活动记录服务。
 *
 * 记录 novadesk 工具钩子与 MCP 端点的每一次调用，供页面「AI 活动」页签回看。
 * 数据只保存在 daemon 内存中，daemon 退出即清空；记录上限 200 条，避免
 * 长时间运行后无限增长。
 */
export class AiActivityService {
  private entries: AiActivityEntry[] = [];
  private readonly listeners = new Set<(snapshot: AiActivitySnapshot) => void>();
  private readonly logger = Logger.getInstance();

  /**
   * 创建活动记录服务。
   *
   * 记录只保存在内存中，daemon 重启后从空列表开始，不落盘。
   */
  constructor() {
    this.logger.logInfo('[ai-activity] service ready (in-memory)');
  }

  /**
   * 追加一条活动记录。
   *
   * 新记录插到列表头部，超过上限时截断尾部；写入后立即通知订阅者，
   * 页面因此可以在调用结束后 1 秒内看到结果。
   *
   * @param input 活动字段
   * @returns 归一化后的记录
   */
  add(input: AiActivityInput): AiActivityEntry {
    const entry: AiActivityEntry = {
      id: `ai-${Date.now()}-${randomBytes(4).toString('hex')}`,
      timestamp: Date.now(),
      tool: toText(input.tool, 80) || 'unknown',
      client: toText(input.client, 60) || 'MCP',
      argsSummary: toText(input.argsSummary),
      durationMs: toNumber(input.durationMs),
      success: Boolean(input.success),
      ...(input.sql ? { sql: toText(input.sql, 10_000) } : {}),
      ...(input.connectionName ? { connectionName: toText(input.connectionName, 120) } : {}),
      ...(input.rowCount === undefined ? {} : { rowCount: toNumber(input.rowCount) }),
      ...(input.error ? { error: toText(input.error, 2_000) } : {}),
      ...(input.blocked ? { blocked: true } : {}),
      ...(input.tabId ? { tabId: toText(input.tabId, 120) } : {}),
    };
    this.entries.unshift(entry);
    if (this.entries.length > MAX_AI_ACTIVITY) {
      this.entries = this.entries.slice(0, MAX_AI_ACTIVITY);
    }
    this.logger.logInfo(
      `[ai-activity] ${entry.client} -> ${entry.tool} ${entry.success ? 'ok' : 'failed'} ${entry.durationMs}ms`,
    );
    this.notify();
    return entry;
  }

  /** 返回当前活动快照，供页面首屏与重连使用。 */
  snapshot(): AiActivitySnapshot {
    return { entries: this.entries.slice(), pending: [] };
  }

  /** 返回全部活动记录。 */
  list(): AiActivityEntry[] {
    return this.entries.slice();
  }

  /** 清空全部活动记录并通知页面。 */
  clear(): void {
    this.entries = [];
    this.logger.logInfo('[ai-activity] cleared');
    this.notify();
  }

  /**
   * 订阅活动变化。
   *
   * @param listener 收到最新快照的回调
   * @returns 取消订阅函数
   */
  onDidChange(listener: (snapshot: AiActivitySnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  /** 向所有订阅者推送最新快照，单个订阅者异常不影响其他连接。 */
  private notify(): void {
    const snapshot = this.snapshot();
    for (const listener of this.listeners) {
      try {
        listener(snapshot);
      } catch (error) {
        this.logger.logError('[ai-activity] listener failed', error);
      }
    }
  }

}
