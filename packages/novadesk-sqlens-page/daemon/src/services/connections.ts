import { DatabaseType, ServerInfo, type ConnectionConfig } from '../core/types';
import { DriverFactory } from '../core/drivers';
import type { DatabaseDriver } from '../core/drivers';
import { loadSharedConnections } from '../core/connection/SharedConnectionFile';
import { SSHTunnelManager, type TunnelInfo } from '../core/connection/SSHTunnelManager';
import { Logger } from '../core/utils/Logger';
import type { SettingsService } from './settings';

interface ActiveConnection {
  config: ConnectionConfig;
  driver: DatabaseDriver;
  tunnel?: TunnelInfo;
}

/** 返回给页面的连接信息，绝不包含密码或 SSH 凭据。 */
export interface PublicConnection {
  id: string;
  name: string;
  type: DatabaseType;
  host: string;
  port: number;
  database?: string;
  group?: string;
  color?: string;
  connected: boolean;
  active: boolean;
}

/**
 * 连接生命周期管理。
 *
 * 连接配置直接复用 sqlens 的共享文件（~/.config/sqlens/connections.json），
 * 因此 novadesk 页面与 VS Code 扩展看到同一份连接列表，无需重复录入。
 */
export class ConnectionService {
  private active = new Map<string, ActiveConnection>();
  private tunnels = new SSHTunnelManager();
  private activeId?: string;
  /** 用户在页面里选择的数据库，重连后需要重新应用，避免回落到空库。 */
  private chosenDatabase = new Map<string, string>();
  /** 进行中的连接请求，避免页面与查询同时重连时创建两个连接池。 */
  private connecting = new Map<string, Promise<{ connection: PublicConnection; serverInfo?: ServerInfo }>>();
  private logger = Logger.getInstance();

  /**
   * 注入设置服务。
   *
   * 连接建立后把 Redis、ClickHouse 的预览参数写入驱动，保存设置时
   * 再由 applySettings 同步到已打开的连接。
   */
  constructor(private readonly settings?: SettingsService) {}

  /**
   * 把当前设置应用到已打开的驱动。
   *
   * 驱动不支持对应参数时跳过，避免不同驱动之间互相影响。
   */
  applySettings(): void {
    const current = this.settings?.get();
    if (!current) { return; }
    for (const entry of this.active.values()) {
      this.applyDriverSettings(entry.driver, current);
    }
  }

  /** 按驱动类型写入 Redis 与 ClickHouse 的预览参数。 */
  private applyDriverSettings(driver: DatabaseDriver, settings: {
    redisScanCount: number;
    redisMaxValuePreview: number;
    clickhouseStringMaxBytes: number;
  }): void {
    if (driver.driverType === 'redis') {
      const redis = driver as unknown as {
        setScanCount?(value: number): void;
        setMaxValuePreview?(value: number): void;
      };
      redis.setScanCount?.(settings.redisScanCount);
      redis.setMaxValuePreview?.(settings.redisMaxValuePreview);
      return;
    }
    if (driver.driverType === 'clickhouse') {
      const clickhouse = driver as unknown as { setStringMaxBytes?(value: number): void };
      clickhouse.setStringMaxBytes?.(settings.clickhouseStringMaxBytes);
    }
  }

  /** 读取配置文件中的全部连接，并标记连接状态。 */
  list(): PublicConnection[] {
    const configs = loadSharedConnections();
    return configs.map(config => {
      const entry = this.active.get(config.id);
      // 用运行时选中的库覆盖配置文件里的默认库，页面才能拿到真实的当前库。
      return this.toPublic(entry ? { ...config, database: entry.config.database } : config);
    });
  }

  /** 返回当前活动连接 id。 */
  getActiveId(): string | undefined {
    return this.activeId;
  }

  /** 设置活动连接，页面切换连接时调用。 */
  setActive(id: string): void {
    if (!this.active.has(id)) {
      throw new Error(`Connection is not open: ${id}`);
    }
    this.activeId = id;
  }

  /**
   * 激活连接；连接已失效时先自动重连。
   *
   * 页面缓存里 connected 可能已经过期（daemon 重启、连接被回收），
   * 这里以驱动真实状态为准，避免切换连接时报 "Connection is not open"。
   */
  async activate(id: string): Promise<{ connection: PublicConnection; serverInfo?: ServerInfo }> {
    const entry = this.active.get(id);
    if (!entry || !entry.driver.isConnected) {
      this.logger.logInfo(`[connections] ${id} is not open, reconnecting on activate`);
      return this.connect(id);
    }
    this.activeId = id;
    return { connection: this.toPublic(entry.config) };
  }

  /**
   * 建立连接。已有连接直接复用，避免重复创建连接池。
   * SSH 隧道在连接前建立，并把驱动指向本地转发端口。
   */
  async connect(id: string): Promise<{ connection: PublicConnection; serverInfo?: ServerInfo }> {
    const pending = this.connecting.get(id);
    if (pending) { return pending; }
    const task = this.openConnection(id);
    this.connecting.set(id, task);
    try {
      return await task;
    } finally {
      this.connecting.delete(id);
    }
  }

  /** 实际建立连接；同一连接的并发请求由 connect() 合并。 */
  private async openConnection(id: string): Promise<{ connection: PublicConnection; serverInfo?: ServerInfo }> {
    const existing = this.active.get(id);
    if (existing?.driver.isConnected) {
      this.activeId = id;
      // 复用连接时也按用户选择校准库，修复页面已选库但驱动仍是空库的情况。
      await this.applyChosenDatabase(existing);
      return { connection: this.toPublic(existing.config) };
    }

    const config = loadSharedConnections().find(item => item.id === id);
    if (!config) {
      throw new Error(`Connection not found: ${id}`);
    }

    const driver = DriverFactory.createDriver(config.type);
    if (this.settings) {
      this.applyDriverSettings(driver, this.settings.get());
    }
    const runtimeConfig: ConnectionConfig = {
      ...config,
      // 历史配置可能缺少 ssl、ssh 或 options，连接前统一补齐，避免展开 undefined。
      ssl: { ...(config.ssl || {}) } as ConnectionConfig['ssl'],
      ssh: { ...(config.ssh || {}) } as ConnectionConfig['ssh'],
      options: { ...(config.options || {}) },
      tags: [...(config.tags || [])],
    };

    let tunnel: TunnelInfo | undefined;
    if (config.ssh?.enabled) {
      tunnel = await this.tunnels.createTunnel(id, config.ssh, config.host, config.port);
      runtimeConfig.host = tunnel.localHost;
      runtimeConfig.port = tunnel.localPort;
      this.logger.logInfo(`SSH tunnel ready for ${config.name}: ${tunnel.localHost}:${tunnel.localPort}`);
    }

    try {
      await driver.connect(runtimeConfig);
    } catch (error) {
      tunnel?.close();
      this.logger.logError(`Failed to connect ${config.name}`, error);
      throw error;
    }

    const serverInfo = await driver.getServerInfo().catch(() => undefined);
    this.active.set(id, { config: runtimeConfig, driver, tunnel });
    this.activeId = id;
    // 新建立的连接按页面上次选择的库校准，daemon 重启后也能直接执行 SQL。
    await this.applyChosenDatabase({ config: runtimeConfig, driver, tunnel });
    this.logger.logInfo(`Connected ${config.name} (${config.type})`);
    return { connection: this.toPublic(runtimeConfig), serverInfo };
  }

  /** 断开连接并释放隧道。 */
  async disconnect(id: string): Promise<void> {
    const entry = this.active.get(id);
    if (!entry) { return; }
    try {
      await entry.driver.disconnect();
    } finally {
      entry.tunnel?.close();
      this.active.delete(id);
      if (this.activeId === id) {
        this.activeId = this.active.keys().next().value;
      }
      this.logger.logInfo(`Disconnected ${entry.config.name}`);
    }
  }

  /** 获取指定连接的驱动；省略 id 时使用活动连接。 */
  getDriver(id?: string): { id: string; config: ConnectionConfig; driver: DatabaseDriver } {
    const key = id && id !== 'current' ? id : this.activeId;
    if (!key) {
      throw new Error('No active connection. Open a connection first.');
    }
    const entry = this.active.get(key);
    if (!entry) {
      throw new Error(`Connection is not open: ${key}`);
    }
    return { id: key, config: entry.config, driver: entry.driver };
  }

  /**
   * 获取可执行的驱动；连接已关闭时自动重连并恢复用户选择的库。
   *
   * 查询入口必须使用该方法，页面缓存的连接状态过期时也能自动恢复，
   * 避免用户看到 "Connection is not open" 后还要手动重连。
   */
  async ensureDriver(id?: string): Promise<{ id: string; config: ConnectionConfig; driver: DatabaseDriver }> {
    const key = id && id !== 'current' ? id : this.activeId;
    if (!key) {
      throw new Error('No active connection. Open a connection first.');
    }
    let entry = this.active.get(key);
    if (!entry || !entry.driver.isConnected) {
      this.logger.logInfo(`[connections] ${key} is not open, reconnecting before use`);
      await this.connect(key);
      entry = this.active.get(key);
    }
    if (!entry) {
      throw new Error(`Connection is not open: ${key}`);
    }
    await this.applyChosenDatabase(entry);
    return { id: key, config: entry.config, driver: entry.driver };
  }

  /** 列出连接上的数据库。 */
  async listDatabases(id?: string) {
    // 元数据接口同样按需重连，daemon 重启后左栏不必手动重连即可恢复。
    const { driver } = await this.ensureDriver(id);
    return driver.getDatabases();
  }

  /** 切换当前数据库。 */
  async useDatabase(id: string | undefined, database: string) {
    const entry = await this.ensureDriver(id);
    this.activeId = entry.id;
    await entry.driver.switchDatabase(database);
    // 记录用户选择并同步到运行时配置：重连、重新激活时都要回到同一个库。
    this.chosenDatabase.set(entry.id, database);
    entry.config.database = database;
    this.logger.logInfo(`[connections] ${entry.id} switched to database ${database}`);
    return { connectionId: entry.id, database };
  }

  /** 列出 schema。 */
  async listSchemas(id?: string, database?: string) {
    const { driver } = await this.ensureDriver(id);
    return driver.getSchemas(database);
  }

  /** 列出表。 */
  async listTables(id?: string, schema?: string) {
    const { driver } = await this.ensureDriver(id);
    return driver.getTables(schema);
  }

  /** 列出列。 */
  async listColumns(id: string | undefined, table: string, schema?: string) {
    const { driver } = await this.ensureDriver(id);
    return driver.getColumns(table, schema);
  }

  /** 关闭所有连接，daemon 退出前调用。 */
  async closeAll(): Promise<void> {
    for (const id of [...this.active.keys()]) {
      await this.disconnect(id).catch(() => undefined);
    }
  }

  /**
   * 把 remembered 库重新应用到驱动。
   *
   * 驱动没有真正切换过时不重复执行 USE，避免每次查询多一次往返。
   */
  private async applyChosenDatabase(entry: ActiveConnection): Promise<void> {
    const database = this.chosenDatabase.get(entry.config.id);
    if (!database) { return; }
    // Redis 的库切换由页面下拉框自行处理，这里只校准 SQL 类驱动。
    if (entry.driver.driverType === 'redis') { return; }
    const current = (entry.driver as unknown as { currentDatabase?: string }).currentDatabase;
    if (current === database) { return; }
    try {
      await entry.driver.switchDatabase(database);
      entry.config.database = database;
      this.logger.logInfo(`[connections] restored database ${database} for ${entry.config.id}`);
    } catch (error) {
      // 恢复失败不阻断连接：库可能已被删除，执行 SQL 时再暴露真实错误。
      this.logger.logError(`[connections] failed to restore database ${database}`, error);
    }
  }

  /** 把内部配置转换为不含凭据的页面数据结构。 */
  private toPublic(config: ConnectionConfig): PublicConnection {
    return {
      id: config.id,
      name: config.name,
      type: config.type,
      host: config.host,
      port: config.port,
      database: config.database,
      group: config.group,
      color: config.color,
      connected: this.active.get(config.id)?.driver.isConnected === true,
      active: this.activeId === config.id,
    };
  }
}
