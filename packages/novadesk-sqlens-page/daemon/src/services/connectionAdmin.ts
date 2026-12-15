import { randomUUID } from 'node:crypto';
import {
  DatabaseType,
  SSLMode,
  createDefaultConnectionConfig,
  type ConnectionConfig,
  type SSHConfig,
} from '../core/types';
import { DriverFactory } from '../core/drivers';
import { loadSharedConnections, saveSharedConnections } from '../core/connection/SharedConnectionFile';
import { SSHTunnelManager } from '../core/connection/SSHTunnelManager';
import { Logger } from '../core/utils/Logger';

/** 连接持久化接口，测试时可注入临时存储。 */
export interface ConnectionStore {
  load(): ConnectionConfig[];
  save(connections: ConnectionConfig[]): void;
}

const sharedStore: ConnectionStore = {
  load: loadSharedConnections,
  save: saveSharedConnections,
};

/** 返回给页面的配置，去掉密码与 SSH 密钥口令，只保留是否已设置。 */
export type PublicConnectionConfig = Omit<ConnectionConfig, 'password' | 'ssh'> & {
  hasPassword: boolean;
  ssh: Omit<SSHConfig, 'password' | 'passphrase'> & {
    hasPassword: boolean;
    hasPassphrase: boolean;
  };
};

/** 页面提交的连接表单；空字符串表示未修改已有密钥。 */
export interface ConnectionInput {
  name?: unknown;
  type?: unknown;
  host?: unknown;
  port?: unknown;
  username?: unknown;
  password?: unknown;
  database?: unknown;
  filepath?: unknown;
  ssl?: unknown;
  ssh?: unknown;
  options?: unknown;
  group?: unknown;
  tags?: unknown;
  color?: unknown;
}

/** 连接测试结果。 */
export interface ConnectionTestResult {
  success: boolean;
  message: string;
  serverInfo?: unknown;
}

/**
 * 把任意值转换成有限数字。
 *
 * 表单里的端口来自字符串输入，非法值回退到默认端口，避免生成 NaN。
 */
function toPort(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : fallback;
}

/** 把任意值转换成去掉首尾空白的字符串。 */
function toText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** 判断字符串是否为受支持的数据库类型。 */
function isDatabaseType(value: unknown): value is DatabaseType {
  return typeof value === 'string'
    && (Object.values(DatabaseType) as string[]).includes(value);
}

/** 判断字符串是否为受支持的 SSL 模式。 */
function isSslMode(value: unknown): value is SSLMode {
  return typeof value === 'string'
    && (Object.values(SSLMode) as string[]).includes(value);
}

/**
 * 连接配置管理。
 *
 * 与 VS Code 扩展共用 ~/.config/sqlens/connections.json；写入顺序固定为
 * 读取整份文件、修改目标项、再整体写回，避免覆盖其他编辑器刚新增的连接。
 */
export class ConnectionAdminService {
  private logger = Logger.getInstance();

  /**
   * 创建管理服务。
   *
   * @param store 连接持久化实现，默认使用共享加密文件
   * @param beforeDelete 删除前钩子，用于断开仍处于打开状态的连接
   */
  constructor(
    private store: ConnectionStore = sharedStore,
    private beforeDelete: (id: string) => Promise<void> = async () => undefined,
  ) {}

  /** 列出全部连接配置，凭据只以布尔标记返回。 */
  list(): PublicConnectionConfig[] {
    return this.store.load().map(config => this.toPublic(config));
  }

  /** 读取单条连接配置；不存在时抛出明确错误。 */
  get(id: string): PublicConnectionConfig {
    const config = this.store.load().find(item => item.id === id);
    if (!config) {
      throw new Error(`Connection not found: ${id}`);
    }
    return this.toPublic(config);
  }

  /**
   * 新增连接。
   *
   * 未提供的字段使用对应数据库类型的默认值；名称必填，SQLite 必须提供文件路径。
   */
  async create(input: ConnectionInput): Promise<PublicConnectionConfig> {
    const type = isDatabaseType(input.type) ? input.type : DatabaseType.MySQL;
    const base = createDefaultConnectionConfig(type);
    const config = this.applyInput(base, input);
    config.id = randomUUID();
    config.createdAt = Date.now();
    config.updatedAt = config.createdAt;
    this.validate(config);

    const connections = this.store.load();
    connections.push(config);
    this.store.save(connections);
    this.logger.logInfo(`已新增连接 ${config.name} (${config.type})`);
    return this.toPublic(config);
  }

  /**
   * 更新连接。
   *
   * 密码字段留空时保留原有密码；显式传 null 才清空。连接处于打开状态时
   * 由宿主先断开，保证后续使用新配置重新建连。
   */
  async update(id: string, input: ConnectionInput): Promise<PublicConnectionConfig> {
    const connections = this.store.load();
    const index = connections.findIndex(item => item.id === id);
    if (index < 0) {
      throw new Error(`Connection not found: ${id}`);
    }

    const next = this.applyInput(connections[index], input, true);
    next.id = id;
    next.createdAt = connections[index].createdAt || Date.now();
    this.validate(next);

    const typeChanged = next.type !== connections[index].type;
    if (typeChanged || JSON.stringify(next) !== JSON.stringify(connections[index])) {
      await this.beforeDelete(id);
    }
    next.updatedAt = Date.now();
    connections[index] = next;
    this.store.save(connections);
    this.logger.logInfo(`已更新连接 ${next.name} (${next.type})`);
    return this.toPublic(next);
  }

  /** 删除连接；先断开再写回文件。 */
  async remove(id: string): Promise<void> {
    const connections = this.store.load();
    const index = connections.findIndex(item => item.id === id);
    if (index < 0) {
      throw new Error(`Connection not found: ${id}`);
    }
    await this.beforeDelete(id);
    const [removed] = connections.splice(index, 1);
    this.store.save(connections);
    this.logger.logInfo(`已删除连接 ${removed.name} (${removed.type})`);
  }

  /**
   * 测试连接。
   *
   * 传 id 时以已保存配置为底稿，表单中的非空字段覆盖它；这样编辑弹窗
   * 不必把密码回传浏览器也能复用已保存的凭据。SSH 隧道在 finally 中关闭。
   */
  async test(input: ConnectionInput, id?: string): Promise<ConnectionTestResult> {
    const saved = id ? this.store.load().find(item => item.id === id) : undefined;
    if (id && !saved) {
      throw new Error(`Connection not found: ${id}`);
    }
    const type = isDatabaseType(input.type)
      ? input.type
      : (saved?.type || DatabaseType.MySQL);
    const base = saved || createDefaultConnectionConfig(type);
    const config = this.applyInput(base, input, Boolean(saved));
    config.type = type;
    this.validate(config);

    const driver = DriverFactory.createDriver(config.type);
    const runtimeConfig: ConnectionConfig = {
      ...config,
      ssl: { ...(config.ssl || {}) } as ConnectionConfig['ssl'],
      ssh: { ...(config.ssh || {}) } as ConnectionConfig['ssh'],
      options: { ...(config.options || {}) },
      tags: [...(config.tags || [])],
    };

    let tunnel;
    try {
      if (config.ssh?.enabled) {
        const tunnels = new SSHTunnelManager();
        tunnel = await tunnels.createTunnel(
          config.id || 'test',
          config.ssh,
          config.host,
          config.port,
        );
        runtimeConfig.host = tunnel.localHost;
        runtimeConfig.port = tunnel.localPort;
      }
      const result = await driver.testConnection(runtimeConfig);
      this.logger.logInfo(`连接测试 ${config.name}: ${result.message}`);
      return result;
    } catch (error) {
      this.logger.logError(`连接测试失败：${config.name}`, error);
      throw error;
    } finally {
      tunnel?.close();
    }
  }

  /**
   * 把表单字段合并到连接配置，未提供的字段保持原值。
   *
   * @param base 已保存配置或数据库类型默认值
   * @param input 页面提交的表单字段
   * @param preserveBlankSecrets 为 true 时，空字符串表示保留原凭据，
   *        只有显式 null 才清空；新增连接时传 false，允许设置空密码
   */
  private applyInput(
    base: ConnectionConfig,
    input: ConnectionInput,
    preserveBlankSecrets = false,
  ): ConnectionConfig {
    const next: ConnectionConfig = {
      ...base,
      ssl: { ...(base.ssl || {}) } as ConnectionConfig['ssl'],
      ssh: { ...(base.ssh || {}) } as ConnectionConfig['ssh'],
      options: { ...(base.options || {}) },
      tags: [...(base.tags || [])],
    };

    if (isDatabaseType(input.type)) {
      next.type = input.type;
    }
    if (input.name !== undefined) {
      next.name = toText(input.name);
    }
    if (input.host !== undefined) {
      next.host = toText(input.host);
    }
    if (input.port !== undefined) {
      next.port = toPort(input.port, next.port);
    }
    if (input.username !== undefined) {
      next.username = toText(input.username);
    }
    if (input.database !== undefined) {
      next.database = toText(input.database);
    }
    if (input.filepath !== undefined) {
      next.filepath = toText(input.filepath);
    }
    if (input.group !== undefined) {
      next.group = toText(input.group);
    }
    if (input.color !== undefined) {
      const color = toText(input.color);
      next.color = /^#[0-9a-f]{3,8}$/i.test(color) ? color : undefined;
    }
    if (input.tags !== undefined) {
      next.tags = Array.isArray(input.tags)
        ? input.tags.map(tag => String(tag).trim()).filter(Boolean)
        : [];
    }
    if (input.options !== undefined && input.options && typeof input.options === 'object') {
      next.options = { ...(input.options as Record<string, unknown>) };
    }
    if (input.password !== undefined) {
      next.password = this.mergeSecret(input.password, next.password, preserveBlankSecrets);
    }
    if (input.ssl !== undefined && input.ssl && typeof input.ssl === 'object') {
      const ssl = input.ssl as Record<string, unknown>;
      next.ssl = {
        ...next.ssl,
        mode: isSslMode(ssl.mode) ? ssl.mode : next.ssl.mode,
        caPath: ssl.caPath !== undefined ? toText(ssl.caPath) : next.ssl.caPath,
        certPath: ssl.certPath !== undefined ? toText(ssl.certPath) : next.ssl.certPath,
        keyPath: ssl.keyPath !== undefined ? toText(ssl.keyPath) : next.ssl.keyPath,
        rejectUnauthorized: typeof ssl.rejectUnauthorized === 'boolean'
          ? ssl.rejectUnauthorized
          : next.ssl.rejectUnauthorized,
      };
    }
    if (input.ssh !== undefined && input.ssh && typeof input.ssh === 'object') {
      const ssh = input.ssh as Record<string, unknown>;
      const authMethod = ssh.authMethod === 'privateKey' || ssh.authMethod === 'agent'
        ? ssh.authMethod
        : (ssh.authMethod === 'password' ? 'password' : next.ssh.authMethod);
      next.ssh = {
        enabled: typeof ssh.enabled === 'boolean' ? ssh.enabled : next.ssh.enabled,
        host: ssh.host !== undefined ? toText(ssh.host) : next.ssh.host,
        port: ssh.port !== undefined ? toPort(ssh.port, next.ssh.port || 22) : next.ssh.port,
        username: ssh.username !== undefined ? toText(ssh.username) : next.ssh.username,
        authMethod,
        password: ssh.password !== undefined
          ? this.mergeSecret(ssh.password, next.ssh.password, preserveBlankSecrets)
          : next.ssh.password,
        privateKeyPath: ssh.privateKeyPath !== undefined
          ? toText(ssh.privateKeyPath)
          : next.ssh.privateKeyPath,
        passphrase: ssh.passphrase !== undefined
          ? this.mergeSecret(ssh.passphrase, next.ssh.passphrase, preserveBlankSecrets)
          : next.ssh.passphrase,
      };
    }

    if (next.type === DatabaseType.SQLite) {
      next.host = '';
      next.port = 0;
      next.username = '';
      // 旧配置可能只写了 database，新建/编辑时统一落到 filepath。
      if (!next.filepath && next.database) {
        next.filepath = next.database;
      }
      if (next.filepath) {
        next.database = next.filepath;
      }
    }
    return next;
  }

  /**
   * 合并密码类字段。
   *
   * 编辑场景中浏览器不回填密码，空字符串必须解释为“保留原值”；
   * 显式 null 才代表用户主动清除。
   */
  private mergeSecret(
    value: unknown,
    current: string | undefined,
    preserveBlankSecrets: boolean,
  ): string | undefined {
    if (value === null) {
      return undefined;
    }
    const text = String(value);
    if (preserveBlankSecrets && text === '') {
      return current;
    }
    return text;
  }

  /** 校验必填字段，错误信息直接展示给页面。 */
  private validate(config: ConnectionConfig): void {
    if (!config.name) {
      throw new Error('连接名称不能为空');
    }
    if (config.type === DatabaseType.SQLite && !config.filepath && !config.database) {
      throw new Error('SQLite 连接需要填写数据库文件路径');
    }
    if (config.type !== DatabaseType.SQLite && !config.host) {
      throw new Error('主机地址不能为空');
    }
    if (!Number.isFinite(config.port)) {
      throw new Error('端口必须是数字');
    }
  }

  /** 去掉凭据后返回页面可用的配置。 */
  private toPublic(config: ConnectionConfig): PublicConnectionConfig {
    const { password, ssh, ...rest } = config;
    return {
      ...rest,
      hasPassword: Boolean(password),
      ssh: {
        enabled: Boolean(ssh?.enabled),
        host: ssh?.host || '',
        port: ssh?.port || 22,
        username: ssh?.username || '',
        authMethod: ssh?.authMethod || 'password',
        privateKeyPath: ssh?.privateKeyPath,
        hasPassword: Boolean(ssh?.password),
        hasPassphrase: Boolean(ssh?.passphrase && ssh.passphrase !== '<ask>'),
      },
    };
  }
}
