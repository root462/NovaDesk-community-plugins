import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { toolDefinitions } from '../tools';
import type { SettingsService } from './settings';

/** Library 中一条 MCP 服务配置的只读视图。 */
interface LibraryMcpEntry {
  url: string;
  headers: Record<string, string>;
  agents: string[];
}

export interface McpToolSummary {
  name: string;
  description: string;
}

export interface McpStatus {
  /** 工具已由 novadesk 注册到 Library，页面视为可用。 */
  running: boolean;
  endpoint: string;
  port: number;
  transport: string;
  /** 脱敏后的 Authorization 头，仅用于展示。 */
  tokenMasked: string;
  hasToken: boolean;
  readOnly: boolean;
  allowWrite: boolean;
  allowDdl: boolean;
  writeMode: 'readonly' | 'write' | 'ddl';
  maxRows: number;
  allowedConnections: string[];
  blockedTables: string[];
  toolCount: number;
  tools: McpToolSummary[];
  /** 展示用配置路径，家目录折叠为 ~。 */
  configPath: string;
  /** endpoint 来自 Library 配置还是内置默认值。 */
  source: 'library' | 'default';
}

export interface McpConfigPayload {
  mcpServers: Record<string, {
    type: string;
    url: string;
    headers?: Record<string, string>;
  }>;
}

/**
 * 读取 Library 配置文件路径。
 *
 * 与 novadesk 主程序保持一致，支持 XDG_CONFIG_HOME 覆盖；测试可用
 * SQLENS_LIBRARY_FILE 指向临时文件。
 */
function libraryFilePath(): string {
  if (process.env.SQLENS_LIBRARY_FILE) { return process.env.SQLENS_LIBRARY_FILE; }
  const base = process.env.XDG_CONFIG_HOME || join(homedir(), '.config');
  return join(base, 'novadesk', 'library.json');
}

/**
 * 把家目录替换为 ~，避免页面展示完整用户名。
 *
 * @param path 绝对路径
 * @returns 展示用路径
 */
function displayPath(path: string): string {
  const home = homedir();
  return home && path.startsWith(home) ? `~${path.slice(home.length)}` : path;
}

/**
 * 从 Authorization 头提取令牌并脱敏。
 *
 * 只保留方案前缀与末四位，中间用圆点替代；没有令牌时返回空串。
 *
 * @param headers Library 中的请求头
 * @returns 脱敏后的展示文本
 */
function maskAuthorization(headers: Record<string, string>): string {
  const raw = headers?.Authorization || headers?.authorization || '';
  const match = /^(Bearer\s+)?(.+)$/i.exec(String(raw).trim());
  if (!match) { return ''; }
  const scheme = match[1] || '';
  const secret = match[2];
  const tail = secret.length > 4 ? secret.slice(-4) : secret;
  return `${scheme}${'•'.repeat(12)}${tail}`;
}

/**
 * 解析 endpoint 端口。
 *
 * URL 非法或没有显式端口时回退到 37421，与 sqlens-vscode 的共享 MCP
 * 端口保持一致，保证页面始终有可展示的端口。
 *
 * @param endpoint MCP 端点地址
 * @returns 端口号
 */
function endpointPort(endpoint: string): number {
  try {
    const url = new URL(endpoint);
    return Number(url.port) || 37421;
  } catch {
    return 37421;
  }
}

/**
 * MCP 配置状态聚合。
 *
 * 本插件的 MCP 端点由插件进程在 127.0.0.1:37421 提供，工具由 novadesk
 * 宿主注册，端点与令牌同时写入 Library 的 `mcp[]` 条目。这里把运行
 * 状态、端点、访问策略与工具清单汇总成页面可直接渲染的对象，令牌始终
 * 脱敏。
 */
export class McpStatusService {
  private settings: SettingsService;
  private serverName: string;
  private configPath: string;

  /**
   * @param settings 设置服务，提供只读、写入与行数上限
   * @param serverName Library 中的 MCP 条目名
   */
  constructor(settings: SettingsService, serverName = 'novadesk-sqlens-page') {
    this.settings = settings;
    this.serverName = serverName;
    this.configPath = libraryFilePath();
  }

  /**
   * 读取 Library 中本插件的 MCP 条目。
   *
   * 文件缺失、JSON 损坏或条目不存在时返回 null，由调用方回退到默认
   * 端点；任何情况下都不把异常抛给页面。
   *
   * @returns 条目视图或 null
   */
  private readLibraryEntry(): LibraryMcpEntry | null {
    if (!existsSync(this.configPath)) { return null; }
    try {
      const raw = JSON.parse(readFileSync(this.configPath, 'utf8')) as {
        mcp?: Array<Record<string, unknown>>;
      };
      const list = Array.isArray(raw?.mcp) ? raw.mcp : [];
      const entry = list.find(item => item?.name === this.serverName);
      if (!entry) { return null; }
      const headers = (entry.headers && typeof entry.headers === 'object')
        ? entry.headers as Record<string, string>
        : {};
      const agents = Array.isArray(entry.agents)
        ? entry.agents.filter((item): item is string => typeof item === 'string')
        : [];
      return {
        url: typeof entry.url === 'string' ? entry.url : '',
        headers,
        agents,
      };
    } catch {
      return null;
    }
  }

  /**
   * 生成页面展示用的 MCP 状态。
   *
   * 端点优先取 Library 配置，缺失时回退到本机默认端口；写入模式按
   * readOnly、allowWrite、allowDdl 三级降级，与工具侧判定一致。
   *
   * @returns 状态对象
   */
  getStatus(): McpStatus {
    const settings = this.settings.get();
    const entry = this.readLibraryEntry();
    const endpoint = entry?.url || `http://127.0.0.1:${process.env.SQLENS_MCP_PORT || 37421}/mcp`;
    const definitions = toolDefinitions();
    const writeMode: McpStatus['writeMode'] = settings.readOnly
      ? 'readonly'
      : (settings.allowDdl ? 'ddl' : (settings.allowWrite ? 'write' : 'readonly'));
    return {
      running: true,
      endpoint,
      port: endpointPort(endpoint),
      transport: 'http',
      tokenMasked: maskAuthorization(entry?.headers || {}),
      hasToken: Boolean(entry?.headers?.Authorization || entry?.headers?.authorization),
      readOnly: settings.readOnly,
      allowWrite: settings.allowWrite,
      allowDdl: settings.allowDdl,
      writeMode,
      maxRows: settings.maxRows,
      allowedConnections: settings.mcpAllowedConnections,
      blockedTables: settings.mcpBlockedTables,
      toolCount: definitions.length,
      tools: definitions.map(item => ({ name: item.name, description: item.description })),
      configPath: displayPath(this.configPath),
      source: entry?.url ? 'library' : 'default',
    };
  }

  /**
   * 生成可复制的 MCP 客户端配置。
   *
   * 仅在用户点击「复制配置」时调用，返回完整令牌；页面只把它写入
   * 剪贴板，不再回显。Library 缺少令牌时省略 headers。
   *
   * @returns MCP 客户端配置对象
   */
  getConfig(): McpConfigPayload {
    const entry = this.readLibraryEntry();
    const endpoint = entry?.url || `http://127.0.0.1:${process.env.SQLENS_MCP_PORT || 37421}/mcp`;
    const headers = entry?.headers && Object.keys(entry.headers).length > 0
      ? entry.headers
      : undefined;
    return {
      mcpServers: {
        [this.serverName]: {
          type: 'http',
          url: endpoint,
          ...(headers ? { headers } : {}),
        },
      },
    };
  }
}
