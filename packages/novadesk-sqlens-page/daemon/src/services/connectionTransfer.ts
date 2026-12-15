import { randomUUID } from 'node:crypto';
import type { ConnectionConfig } from '../core/types';
import { parseConnections, formatLabel, buildConnectionUri } from '../core/connection/import';
import { Logger } from '../core/utils/Logger';
import type { ConnectionStore } from './connectionAdmin';

/** 导入预览条目；只返回脱敏字段，密码仅以布尔值表示。 */
export interface ImportPreviewItem {
  index: number;
  name: string;
  type: string;
  host?: string;
  port?: number;
  username?: string;
  hasPassword: boolean;
  database?: string;
  filepath?: string;
  group?: string;
  issues: string[];
}

/** 导入预览结果。 */
export interface ImportPreview {
  format: string;
  formatLabel: string;
  error?: string;
  items: ImportPreviewItem[];
  droppedIssues: string[];
}

/** 导入提交时每条连接允许覆盖的字段。 */
export interface ImportPick {
  index: number;
  name?: string;
  group?: string;
}

/** 导出结果；内容由调用方决定是否落盘。 */
export interface ExportResult {
  filename: string;
  content: string;
  count: number;
  includePasswords: boolean;
}

/** 判断值是否为共享连接文件中的本机加密凭据。 */
function isEncryptedValue(value: unknown): boolean {
  return typeof value === 'string' && value.startsWith('enc:');
}

/**
 * 去掉不适合跨机器迁移的字段。
 *
 * 工作区绑定信息只对导出机器有效；未勾选包含密码时，主密码、SSH 密码
 * 与私钥口令全部剥离，避免默认导出泄露凭据。
 */
function sanitizeForExport(config: ConnectionConfig, includeSecrets: boolean): ConnectionConfig {
  const options = { ...(config.options || {}) };
  delete options.sqlensProjectConfig;
  delete options.sqlensWorkspaceRoot;
  delete options.sqlensSourceFile;

  return {
    ...config,
    password: includeSecrets ? config.password : undefined,
    ssh: {
      ...config.ssh,
      password: includeSecrets ? config.ssh?.password : undefined,
      passphrase: includeSecrets ? config.ssh?.passphrase : undefined,
    },
    options,
  };
}

/**
 * 连接导入导出服务。
 *
 * 与 VS Code 扩展共用同一份连接文件；所有写入都遵循“整份读取、修改、
 * 整体写回”，并复用已有的多格式解析器。
 */
export class ConnectionTransferService {
  private logger = Logger.getInstance();

  /** 创建服务；存储默认由路由层注入共享连接文件。 */
  constructor(private store: ConnectionStore) {}

  /**
   * 导出指定连接。
   *
   * @param ids 需要导出的连接 id；为空时导出全部
   * @param includePasswords 是否写入明文密码，默认关闭
   */
  exportConnections(ids: string[] = [], includePasswords = false): ExportResult {
    const all = this.store.load();
    const selected = ids.length
      ? all.filter(item => ids.includes(item.id))
      : all;
    if (!selected.length) {
      throw new Error('没有可导出的连接');
    }

    const connections = selected.map(item => sanitizeForExport(item, includePasswords));
    const payload = {
      version: 1,
      source: 'sqlens',
      exportedAt: new Date().toISOString(),
      includePasswords,
      connections,
    };
    const date = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    this.logger.logInfo(`已导出 ${connections.length} 个连接，包含密码：${includePasswords}`);
    return {
      filename: `sqlens-connections-${date}.json`,
      content: JSON.stringify(payload, null, 2),
      count: connections.length,
      includePasswords,
    };
  }

  /**
   * 解析导入文本并生成脱敏预览。
   *
   * 解析失败时返回空列表与错误信息，由页面直接展示；警告保留在每条
   * 连接上，便于用户确认后再提交。
   */
  previewImport(text: string): ImportPreview {
    const result = parseConnections(text);
    const label = formatLabel(result.format);
    if (result.error) {
      return { format: result.format, formatLabel: label, error: result.error, items: [], droppedIssues: [] };
    }
    return {
      format: result.format,
      formatLabel: label,
      items: result.connections.map((connection, index) => ({
        index,
        name: connection.draft.name,
        type: connection.draft.type,
        host: connection.draft.host || undefined,
        port: connection.draft.port || undefined,
        username: connection.draft.username || undefined,
        hasPassword: Boolean(connection.draft.password),
        database: connection.draft.database || undefined,
        filepath: connection.draft.filepath || undefined,
        group: connection.draft.group,
        issues: connection.issues
          .filter(issue => issue.severity === 'warning')
          .map(issue => issue.message),
      })),
      droppedIssues: result.droppedIssues.map(issue => issue.message),
    };
  }

  /**
   * 提交导入。
   *
   * 重新解析原文后按索引取连接，保证预览与提交使用同一份数据；写入时
   * 丢弃本机加密凭据、为重复 id 重新生成、为重复名称追加序号。
   *
   * @param text 导入原文
   * @param picks 用户勾选的条目及可选的名称、分组覆盖
   * @returns 实际写入的连接数量
   */
  commitImport(text: string, picks: ImportPick[]): number {
    const result = parseConnections(text);
    if (result.error || !result.connections.length) {
      throw new Error(result.error || '没有可导入的连接');
    }

    const existing = this.store.load();
    const existingIds = new Set(existing.map(item => item.id));
    const existingNames = new Set(existing.map(item => item.name.toLowerCase()));
    const incoming: ConnectionConfig[] = [];

    for (const pick of picks) {
      const parsed = result.connections[pick.index];
      if (!parsed) { continue; }
      const draft = parsed.draft;
      const id = !draft.id || existingIds.has(draft.id) ? randomUUID() : draft.id;
      const name = this.uniqueName(
        String(pick.name ?? draft.name ?? '').trim() || '未命名连接',
        existingNames,
      );
      incoming.push({
        ...draft,
        id,
        name,
        group: String(pick.group ?? draft.group ?? '').trim() || undefined,
        password: isEncryptedValue(draft.password) ? undefined : draft.password,
        ssh: {
          ...draft.ssh,
          password: isEncryptedValue(draft.ssh?.password) ? undefined : draft.ssh?.password,
          passphrase: isEncryptedValue(draft.ssh?.passphrase) ? undefined : draft.ssh?.passphrase,
        },
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
      existingIds.add(id);
    }

    if (!incoming.length) {
      throw new Error('没有可导入的连接');
    }
    this.store.save([...existing, ...incoming]);
    this.logger.logInfo(`已导入 ${incoming.length} 个连接`);
    return incoming.length;
  }

  /**
   * 生成连接 URI，默认不包含密码。
   *
   * @param id 连接 id
   * @param includePassword 是否包含明文密码
   * @param includeSsh 是否附带 SSH 隧道参数
   */
  connectionUri(id: string, includePassword = false, includeSsh = false): string {
    const config = this.store.load().find(item => item.id === id);
    if (!config) {
      throw new Error(`Connection not found: ${id}`);
    }
    return buildConnectionUri(config, { includePassword, includeSsh });
  }

  /** 生成不重复的显示名称，重复时追加 ` (2)`、` (3)` 等序号。 */
  private uniqueName(name: string, used: Set<string>): string {
    if (!used.has(name.toLowerCase())) {
      used.add(name.toLowerCase());
      return name;
    }
    let suffix = 2;
    while (used.has(`${name} (${suffix})`.toLowerCase())) { suffix++; }
    const unique = `${name} (${suffix})`;
    used.add(unique.toLowerCase());
    return unique;
  }
}
