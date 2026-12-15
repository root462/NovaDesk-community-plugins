import type { AiActivityService } from './aiActivity';
import type { ConnectionService } from './connections';

/**
 * 生成工具调用的参数摘要。
 *
 * 页面与 AI 活动页签只需要一眼看清调用意图，因此优先展示 SQL，其余
 * 参数压缩为键值对；超长内容由活动服务统一截断。
 */
export function summarizeToolArgs(name: string, args: Record<string, unknown>): string {
  const sql = typeof args.sql === 'string' ? args.sql.trim() : '';
  if (sql) { return sql.replace(/\s+/g, ' ').slice(0, 300); }
  const pairs = Object.entries(args)
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([key, value]) => `${key}=${typeof value === 'object' ? JSON.stringify(value) : String(value)}`);
  if (!pairs.length) { return name; }
  return pairs.join(', ');
}

/** 记录一次工具调用所需的上下文。 */
export interface ToolActivityInput {
  connections: ConnectionService;
  aiActivity: AiActivityService;
  name: string;
  args: Record<string, unknown>;
  client: string;
  startedAt: number;
  output?: unknown;
  error?: unknown;
}

/**
 * 记录一次工具调用结果。
 *
 * 从返回值中提取行数与 SQL，失败时写入错误信息；连接名按 connectionId
 * 反查，便于用户在活动列表里直接定位数据库。
 */
export function recordToolActivity(input: ToolActivityInput): void {
  const { connections, aiActivity, name, args, client, startedAt, output, error } = input;
  const connectionId = typeof args.connectionId === 'string' ? args.connectionId : undefined;
  let connectionName: string | undefined;
  try {
    connectionName = connections.list().find(item => item.id === connectionId)?.name;
  } catch {
    connectionName = undefined;
  }
  const result = output as { rows?: unknown[]; affectedRows?: number } | undefined;
  const rowCount = Array.isArray(result?.rows)
    ? result.rows.length
    : (typeof result?.affectedRows === 'number' ? result.affectedRows : undefined);
  const errorText = error instanceof Error ? error.message : (error ? String(error) : '');
  // 被安全策略拦截的调用单独标记，页面据此显示锁图标而不是普通失败。
  const blocked = /blocked|not allowed|read-only|read only|Multiple statements/i.test(errorText);
  aiActivity.add({
    tool: name,
    client,
    argsSummary: summarizeToolArgs(name, args),
    ...(typeof args.sql === 'string' && args.sql.trim() ? { sql: String(args.sql) } : {}),
    ...(connectionName ? { connectionName } : {}),
    durationMs: Date.now() - startedAt,
    ...(rowCount === undefined ? {} : { rowCount }),
    success: !error,
    ...(errorText ? { error: errorText } : {}),
    ...(blocked ? { blocked: true } : {}),
  });
}
