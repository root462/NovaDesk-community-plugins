import Redis, { type RedisOptions } from 'ioredis';
import { BaseDriver, type RowEdit } from './DatabaseDriver';
import { Logger } from '../utils/Logger';
import {
  ConnectionConfig,
  QueryResult,
  ColumnHeader,
  NormalizedColumnType,
  TableInfo,
  ColumnInfo,
  IndexInfo,
  ForeignKeyInfo,
  SchemaInfo,
  DatabaseInfo,
  ServerInfo,
} from '../types';
import {
  classifyRedisCommand,
  REDIS_STATUS_REPLY,
  splitRedisCommands,
} from '../redisCommands';
import {
  isRedisGroup,
  redisTypeFromGroup,
  encodeRedisKeyTable,
  decodeRedisKeyTable,
} from './redisTableEncoding';

/** 网格编辑目标：键列表视图或单个键的条目视图。 */
type RedisEditTarget =
  | { kind: 'keys' }
  | { kind: 'entries'; type: string; key: string };

/** 行变更规划结果：待执行命令与实际应用的行数。 */
interface RedisEditPlan {
  commands: string[][];
  applied: number;
}

/**
 * Redis driver (ioredis).
 *
 * Redis has no SQL / schema / tables, so the relational interface is mapped
 * onto Redis concepts (see docs/REDIS_SUPPORT_DESIGN.md §2-§3):
 *   - database  → db index (SELECT 0..15)
 *   - table     → a key-type group (Strings / Hashes / ...)
 *   - row       → a key, or an entry inside a key
 *   - column    → fixed fields (key / value / field / score / TTL / encoding)
 *   - query     → a Redis command line (the editor is the CLI)
 */
export class RedisDriver extends BaseDriver {
  readonly driverType = 'redis';

  private client: Redis | null = null;
  private currentDbIndex = 0;

  // ── Connection lifecycle ──

  async connect(config: ConnectionConfig): Promise<void> {
    const client = this.createClient(config);
    this.client = client;

    // SELECT the configured db index (config.database reuses the db index).
    // Cluster mode has a single db0 and disallows SELECT.
    const dbIndex = this.parseDbIndex(config.database);
    this.currentDbIndex = dbIndex;
    const mode = (config.options as any)?.redisMode as string | undefined;
    if (mode !== 'cluster') {
      await this.client.select(dbIndex);
    }

    this._config = config;
    this._isConnected = true;
    Logger.getInstance().logInfo(`[redis] connected to ${config.host}:${config.port} db${dbIndex} (${mode || 'standalone'})`);
  }

  async disconnect(): Promise<void> {
    if (this.client) {
      const client = this.client;
      this.client = null;
      try {
        await client.quit();
      } catch {
        try { await client.disconnect(); } catch { /* already down */ }
      }
    }
    this._isConnected = false;
    this._config = null;
  }

  async testConnection(config: ConnectionConfig): Promise<{ success: boolean; message: string; serverInfo?: ServerInfo }> {
    const probe = this.createClient(config, true);
    try {
      const pong = await probe.ping();
      if (pong !== 'PONG') {
        return { success: false, message: `Unexpected PING response: ${pong}` };
      }
      const info = await probe.info('server');
      const version = this.parseInfoField(info, 'redis_version') || 'unknown';
      return {
        success: true,
        message: `Connected: Redis ${version}`,
        serverInfo: { version: `Redis ${version}` },
      };
    } catch (err) {
      return {
        success: false,
        message: err instanceof Error ? err.message : String(err),
      };
    } finally {
      try {
        await probe.quit();
      } catch {
        try { await probe.disconnect(); } catch { /* already down */ }
      }
    }
  }

  // ── Query execution ──

  async query(sql: string, _params?: unknown[]): Promise<QueryResult> {
    this.ensureConnected();
    const start = performance.now();
    const lines = splitRedisCommands(sql);
    if (lines.length === 0) {
      throw new Error('Empty command');
    }

    let last: QueryResult | null = null;
    const messages: string[] = [];
    for (const line of lines) {
      const res = await this.execLine(line);
      last = res;
      if (res.messages.length) {
        messages.push(...res.messages);
      }
    }

    const result = last!;
    result.executionTime = Math.round(performance.now() - start);
    if (messages.length && result.messages.length === 0) {
      result.messages = messages;
    }
    Logger.getInstance().logSQL(`[redis] ${lines.join(' | ')}`, result.executionTime);
    return result;
  }

  /** Redis scripts split by line, not by semicolon. */
  async queryMultiple(sql: string): Promise<QueryResult[]> {
    this.ensureConnected();
    const lines = splitRedisCommands(sql);
    const results: QueryResult[] = [];
    for (const line of lines) {
      results.push(await this.execLine(line));
    }
    return results;
  }

  async cancelQuery(): Promise<void> {
    // ioredis has no server-side cancellation; the UI disables cancel for Redis.
  }

  // ── Schema introspection ──

  async getDatabases(): Promise<DatabaseInfo[]> {
    this.ensureConnected();
    const info = await this.client!.config('GET', 'databases');
    // config GET returns [key, value] pairs or an object map.
    const raw = Array.isArray(info) ? (info as unknown as any[])[1] : (info as any)?.databases;
    const count = parseInt(String(raw ?? '16'), 10) || 16;
    const databases: DatabaseInfo[] = [];
    for (let i = 0; i < count; i++) {
      databases.push({ name: `db${i}` });
    }
    return databases;
  }

  async getSchemas(): Promise<SchemaInfo[]> {
    // Redis has no schemas.
    return [];
  }

  async getTables(_schema?: string): Promise<TableInfo[]> {
    this.ensureConnected();
    const counts = await this.scanTypeCounts();
    const order: Array<{ name: string; key: string }> = [
      { name: 'Strings', key: 'string' },
      { name: 'Hashes', key: 'hash' },
      { name: 'Lists', key: 'list' },
      { name: 'Sets', key: 'set' },
      { name: 'ZSets', key: 'zset' },
      { name: 'Streams', key: 'stream' },
      { name: 'Other', key: 'other' },
    ];
    return order.map(g => ({
      name: g.name,
      type: 'table',
      rowCount: counts.get(g.key) ?? 0,
      comment: `Redis ${g.key} keys (approximate, SCAN-based)`,
    }));
  }

  /** Columns for a key-type group (the "table"). */
  async getColumns(table: string, _schema?: string): Promise<ColumnInfo[]> {
    const fixed: Record<string, ColumnInfo[]> = {
      Strings: [this.keyCol(), this.col('value', NormalizedColumnType.String, false), this.col('ttl', NormalizedColumnType.Integer, true), this.col('bytes', NormalizedColumnType.Integer, true)],
      Hashes: [this.keyCol(), this.col('field', NormalizedColumnType.String, false), this.col('value', NormalizedColumnType.String, false), this.col('ttl', NormalizedColumnType.Integer, true)],
      Lists: [this.keyCol(), this.col('index', NormalizedColumnType.Integer, false), this.col('value', NormalizedColumnType.String, false), this.col('ttl', NormalizedColumnType.Integer, true)],
      Sets: [this.keyCol(), this.col('member', NormalizedColumnType.String, false), this.col('ttl', NormalizedColumnType.Integer, true)],
      ZSets: [this.keyCol(), this.col('member', NormalizedColumnType.String, false), this.col('score', NormalizedColumnType.Float, false), this.col('ttl', NormalizedColumnType.Integer, true)],
      Streams: [this.keyCol(), this.col('id', NormalizedColumnType.String, false), this.col('fields', NormalizedColumnType.JSON, false), this.col('ttl', NormalizedColumnType.Integer, true)],
      Other: [this.keyCol(), this.col('type', NormalizedColumnType.String, false), this.col('value', NormalizedColumnType.String, false), this.col('ttl', NormalizedColumnType.Integer, true)],
    };
    return fixed[table] ?? [this.keyCol(), this.col('value', NormalizedColumnType.String, false)];
  }

  async getIndexes(): Promise<IndexInfo[]> { return []; }
  async getForeignKeys(): Promise<ForeignKeyInfo[]> { return []; }
  async getPrimaryKey(): Promise<string[]> { return []; }

  // ── Database operations ──

  async switchDatabase(database: string): Promise<void> {
    this.ensureConnected();
    const idx = this.parseDbIndex(database);
    await this.client!.select(idx);
    this.currentDbIndex = idx;
  }

  async getServerInfo(): Promise<ServerInfo> {
    this.ensureConnected();
    const info = await this.client!.info();
    const version = this.parseInfoField(info, 'redis_version') || 'unknown';
    const usedMemory = this.parseInfoField(info, 'used_memory');
    return {
      version: `Redis ${version}`,
      uptime: this.parseInfoField(info, 'uptime_in_seconds') ? parseInt(this.parseInfoField(info, 'uptime_in_seconds')!, 10) : undefined,
      maxConnections: undefined,
      currentConnections: this.parseInfoField(info, 'connected_clients') ? parseInt(this.parseInfoField(info, 'connected_clients')!, 10) : undefined,
    };
  }

  async getCurrentDatabase(): Promise<string> {
    return `db${this.currentDbIndex}`;
  }

  async getCurrentSchema(): Promise<string | undefined> {
    return undefined;
  }

  // ── Utilities ──

  escapeIdentifier(name: string): string {
    return name;
  }

  escapeValue(value: unknown): string {
    return value === null || value === undefined ? '' : String(value);
  }

  paginationSQL(): string {
    // Redis pagination uses SCAN cursors, not LIMIT/OFFSET.
    return '';
  }

  // ── Redis grid data APIs (SchemaTree + DataGrid) ──

  /**
   * 为通用数据网格生成 Redis 原生读取命令。
   *
   * 单键视图使用官方读取命令，键列表分组使用 SCAN；该命令只供
   * /grid/page 调用，不生成 SQL，也不改变驱动自身的数据读取实现。
   */
  pageQuery(table: string, limit: number, _schema?: string, offset = 0): string {
    const decoded = decodeRedisKeyTable(table);
    const count = Math.max(1, limit);
    if (decoded) {
      const { type, key } = decoded;
      if (type === 'string') { return `GET ${key}`; }
      if (type === 'hash') { return `HSCAN ${key} 0 COUNT ${count}`; }
      if (type === 'list') { return `LRANGE ${key} ${offset} ${offset + count - 1}`; }
      if (type === 'set') { return `SMEMBERS ${key}`; }
      if (type === 'zset') { return `ZRANGE ${key} ${offset} ${offset + count - 1} WITHSCORES`; }
      if (type === 'stream') { return `XRANGE ${key} - + COUNT ${count}`; }
      return `TYPE ${key}`;
    }
    if (isRedisGroup(table)) { return `SCAN ${offset} COUNT ${count}`; }
    return `GET ${table}`;
  }

  /** Columns for the key-list grid (group view). */
  getKeyListColumns(): { columns: ColumnHeader[]; primaryKey: string } {
    const columns: ColumnHeader[] = [
      this.header('key', NormalizedColumnType.String),
      this.header('type', NormalizedColumnType.String),
      this.header('ttl', NormalizedColumnType.Integer),
      this.header('size', NormalizedColumnType.Integer),
    ];
    columns[0].isPrimaryKey = true;
    columns[0].nullable = false;
    return { columns, primaryKey: 'key' };
  }

  /** Columns for the entry grid of a single key. */
  getEntryColumns(type: string): ColumnHeader[] {
    const ttlCol = () => this.header('ttl', NormalizedColumnType.Integer);
    switch (type) {
      case 'string':
        return [this.header('key', NormalizedColumnType.String), this.header('value', NormalizedColumnType.String), ttlCol()];
      case 'hash':
        return [this.header('field', NormalizedColumnType.String), this.header('value', NormalizedColumnType.String), ttlCol()];
      case 'list':
        return [this.header('index', NormalizedColumnType.Integer), this.header('value', NormalizedColumnType.String), ttlCol()];
      case 'set':
        return [this.header('member', NormalizedColumnType.String), ttlCol()];
      case 'zset':
        return [this.header('member', NormalizedColumnType.String), this.header('score', NormalizedColumnType.Float), ttlCol()];
      case 'stream':
        return [this.header('id', NormalizedColumnType.String), this.header('fields', NormalizedColumnType.JSON), ttlCol()];
      default:
        return [this.header('key', NormalizedColumnType.String), this.header('value', NormalizedColumnType.String), ttlCol()];
    }
  }

  /** PK column name for the entry grid of a given type. */
  private entryPkColumn(type: string): string {
    switch (type) {
      case 'string': return 'key';
      case 'hash': return 'field';
      case 'list': return 'index';
      case 'set': case 'zset': return 'member';
      case 'stream': return 'id';
      default: return 'key';
    }
  }

  /**
   * List keys of a type group (SCAN TYPE, paginated). Returns a QueryResult
   * whose rows are [key, type, ttl, size].
   */
  async getKeyList(group: string, page = 0, pageSize = 100, filter?: string): Promise<{ result: QueryResult; hasMore: boolean }> {
    this.ensureConnected();
    const redisType = redisTypeFromGroup(group);
    const match = filter && filter.trim() ? filter.trim() : '*';
    const need = page * pageSize + pageSize + 1;
    const seen = new Set<string>();
    const keys: string[] = [];
    let cursor = '0';
    let guard = 0;
    do {
      const res = (redisType && redisType !== 'other')
        ? await this.client!.scan(cursor, 'MATCH', match, 'COUNT', pageSize + 1, 'TYPE', redisType)
        : await this.client!.scan(cursor, 'MATCH', match, 'COUNT', pageSize + 1);
      cursor = res[0];
      for (const k of res[1]) {
        if (!seen.has(k)) { seen.add(k); keys.push(k); }
      }
      guard++;
    } while (cursor !== '0' && keys.length < need && guard < 1000);

    let filtered = keys;
    if (group === 'Other') {
      const pipe = this.client!.pipeline();
      for (const k of keys) { pipe.type(k); }
      const types = (await pipe.exec()) ?? [];
      const MAIN = new Set(['string', 'hash', 'list', 'set', 'zset', 'stream']);
      filtered = keys.filter((k, i) => {
        const t = types[i]?.[1];
        return !!t && !MAIN.has(String(t));
      });
    }

    const start = page * pageSize;
    const pageKeys = filtered.slice(start, start + pageSize + 1);
    const hasMore = filtered.length > start + pageSize;

    const pipe = this.client!.pipeline();
    for (const k of pageKeys) { pipe.ttl(k); pipe.type(k); pipe.strlen(k); }
    const out = (await pipe.exec()) ?? [];

    const rows: unknown[][] = pageKeys.map((k, i) => {
      const ttl = out[i * 3]?.[1];
      const type = out[i * 3 + 1]?.[1] ?? redisType ?? 'unknown';
      const size = out[i * 3 + 2]?.[1];
      return [k, String(type), typeof ttl === 'number' ? ttl : -1, typeof size === 'number' ? size : 0];
    });

    const { columns } = this.getKeyListColumns();
    return {
      hasMore,
      result: { columns, rows, affectedRows: 0, executionTime: 0, truncated: false, messages: hasMore ? ['SCAN-based approximate pagination'] : [] },
    };
  }

  /** List entries of a single key (entry grid). */
  async getEntryList(type: string, key: string, page = 0, pageSize = 100): Promise<{ result: QueryResult; hasMore: boolean }> {
    this.ensureConnected();
    const columns = this.getEntryColumns(type);
    const ttl = await this.client!.ttl(key).catch(() => -1);
    const count = pageSize + 1;

    if (type === 'string') {
      const raw = await this.client!.get(key);
      const preview = raw == null ? '' : this.truncate(String(raw));
      return {
        hasMore: false,
        result: { columns, rows: raw == null ? [] : [[key, preview, ttl]], affectedRows: 0, executionTime: 0, truncated: !!raw && raw.length > this.previewBytes(), messages: [] },
      };
    }

    if (type === 'hash') {
      const len = await this.client!.hlen(key);
      const capped = len > 1000 ? 1000 : len;
      const res = await this.client!.hscan(key, 0, 'COUNT', Math.max(count, capped));
      const pairs = this.pairsFromFlat(res[1]).slice(0, count);
      const rows = pairs.map(([f, v]) => [f, this.truncate(v), ttl]);
      return { hasMore: res[0] !== '0' || len > count, result: { columns, rows, affectedRows: 0, executionTime: 0, truncated: len > count, messages: len > count ? [`HASH truncated to ${count} of ${len} fields`] : [] } };
    }

    if (type === 'list') {
      const start = page * pageSize;
      const arr = await this.client!.lrange(key, start, start + pageSize);
      const rows = arr.map((v: string, i: number) => [start + i, this.truncate(v), ttl]);
      return { hasMore: arr.length > pageSize, result: { columns, rows, affectedRows: 0, executionTime: 0, truncated: false, messages: [] } };
    }

    if (type === 'set') {
      const members = await this.client!.smembers(key);
      const slice = members.slice(page * pageSize, page * pageSize + count);
      const rows = slice.map((m: string) => [m, ttl]);
      return { hasMore: members.length > page * pageSize + pageSize, result: { columns, rows, affectedRows: 0, executionTime: 0, truncated: false, messages: [] } };
    }

    if (type === 'zset') {
      const start = page * pageSize;
      const flat = await this.client!.zrange(key, start, start + pageSize, 'WITHSCORES');
      const rows: unknown[][] = [];
      for (let i = 0; i + 1 < flat.length; i += 2) {
        rows.push([flat[i], flat[i + 1], ttl]);
      }
      return { hasMore: flat.length > pageSize * 2, result: { columns, rows, affectedRows: 0, executionTime: 0, truncated: false, messages: [] } };
    }

    if (type === 'stream') {
      const entries = await this.client!.xrange(key, '-', '+', 'COUNT', count);
      const rows = entries.slice(0, count).map((e: any) => {
        const fields = this.streamFields(e);
        // ioredis 的 XRANGE 返回 [id, [field, value, ...]] 数组，ID 取首元素。
        return [e?.[0] ?? '', JSON.stringify(fields), ttl];
      });
      return { hasMore: entries.length > pageSize, result: { columns, rows, affectedRows: 0, executionTime: 0, truncated: false, messages: [] } };
    }

    return { hasMore: false, result: { columns, rows: [], affectedRows: 0, executionTime: 0, truncated: false, messages: [] } };
  }

  /**
   * 应用网格行编辑。
   *
   * Redis 没有 SQL DML，键列表视图只支持删除与 TTL 调整；单键条目视图
   * 按数据类型翻译为 HSET/HDEL、LSET/LREM、SADD/SREM、ZADD/ZREM、
   * XADD/XDEL 等命令。返回实际产生命令的行数。
   */
  async applyRowEdits(
    table: string,
    rows: RowEdit[],
    columns: string[],
    _pkColumns: string[],
    schema?: string,
  ): Promise<number> {
    this.ensureConnected();
    const target = this.resolveEditTarget(table, schema);
    // Other 分组中的键类型未知，执行前按实际 TYPE 选择对应命令。
    if (target.kind === 'entries' && target.type === 'other') {
      target.type = String(await this.client!.type(target.key));
    }
    const plan = this.planRedisEdits(target, rows, columns);
    for (const command of plan.commands) {
      await (this.client as any).call(command[0], ...command.slice(1));
    }
    Logger.getInstance().logInfo(
      `[redis] grid edits applied: target=${target.kind === 'keys' ? 'key-list' : `${target.type}:${target.key}`} rows=${plan.applied} commands=${plan.commands.length}`,
    );
    return plan.applied;
  }

  /**
   * 生成 Redis 行编辑的命令预览文本。
   *
   * 与 applyRowEdits 共用同一套命令规划逻辑，避免预览与实际执行不一致。
   */
  previewRowEdits(
    table: string,
    rows: RowEdit[],
    columns: string[],
    _pkColumns: string[],
    schema?: string,
  ): { text: string; count: number } {
    const target = this.resolveEditTarget(table, schema);
    const plan = this.planRedisEdits(target, rows, columns);
    if (!plan.commands.length) { return { text: '', count: 0 }; }
    const lines = plan.commands.map(command => command
      .map(arg => (/[\s"']/.test(arg) || arg === '' ? JSON.stringify(arg) : arg))
      .join(' '));
    return { text: `-- Redis edits: ${plan.applied} change(s)\n\n${lines.join('\n')}\n`, count: plan.applied };
  }

  /**
   * 解析网格编辑目标。
   *
   * 支持三种来源：rk: 编码表名、前端键条目视图的 schema=分组/table=键名、
   * 以及键列表视图的 table=分组名。schema 与 table 同时为分组名时按
   * 键列表处理，保证左栏分组网格仍可删除键和调整 TTL。
   */
  private resolveEditTarget(table: string, schema?: string): RedisEditTarget {
    const decoded = decodeRedisKeyTable(table);
    if (decoded) { return { kind: 'entries', type: decoded.type, key: decoded.key }; }
    if (schema && isRedisGroup(schema) && !isRedisGroup(table)) {
      return { kind: 'entries', type: redisTypeFromGroup(schema) ?? 'string', key: table };
    }
    if (isRedisGroup(table)) { return { kind: 'keys' }; }
    const type = schema && isRedisGroup(schema) ? redisTypeFromGroup(schema) ?? 'string' : 'string';
    return { kind: 'entries', type, key: table };
  }

  /**
   * 把行变更规划为 Redis 命令序列。
   *
   * 规划阶段不访问服务端，便于预览与执行复用；列表删除使用唯一占位值
   * 配合 LSET + LREM 精确删除指定索引，避免 LREM 按值误删重复元素。
   */
  private planRedisEdits(target: RedisEditTarget, rows: RowEdit[], columns: string[]): RedisEditPlan {
    const commands: string[][] = [];
    let applied = 0;
    const indexOf = (name: string) => columns.indexOf(name);
    const ttlIdx = indexOf('ttl');
    const changed = (row: RowEdit, idx: number) => idx >= 0 && (row.changedCols ?? []).includes(idx);

    if (target.kind === 'keys') {
      const keyIdx = Math.max(0, indexOf('key'));
      for (const row of rows) {
        if (row.status === 'unchanged') { continue; }
        const key = row.status === 'deleted'
          ? row.original?.[keyIdx] ?? row.data?.[keyIdx]
          : row.data?.[keyIdx] ?? row.original?.[keyIdx];
        if (key == null || key === '') { continue; }
        if (row.status === 'deleted') {
          commands.push(['UNLINK', String(key)]);
          applied++;
        } else if (row.status === 'modified' && changed(row, ttlIdx)) {
          const ttlCommands = this.ttlCommands(String(key), row.data?.[ttlIdx]);
          if (ttlCommands.length) { commands.push(...ttlCommands); applied++; }
        }
      }
      return { commands, applied };
    }

    const { type, key } = target;
    const valueIdx = indexOf('value');
    const ttlCommands = (ttlValue: unknown) => this.ttlCommands(key, ttlValue);
    const appendTtlIfChanged = (row: RowEdit) => {
      if (changed(row, ttlIdx)) { commands.push(...ttlCommands(row.data?.[ttlIdx])); }
    };

    if (type === 'string') {
      const keyIdx = indexOf('key');
      for (const row of rows) {
        if (row.status === 'unchanged') { continue; }
        const rowKey = String(row.data?.[keyIdx] ?? row.original?.[keyIdx] ?? key);
        if (row.status === 'deleted') {
          commands.push(['UNLINK', rowKey]);
          applied++;
          continue;
        }
        if (row.status === 'added') {
          commands.push(['SET', rowKey, String(row.data?.[valueIdx] ?? '')]);
          const ttl = Number(row.data?.[ttlIdx]);
          if (Number.isFinite(ttl) && ttl > 0) { commands.push(...ttlCommands(ttl)); }
          applied++;
          continue;
        }
        if (row.status === 'modified' && !(row.changedCols ?? []).length) { continue; }
        const before = commands.length;
        if (changed(row, valueIdx)) {
          commands.push(['SET', rowKey, String(row.data?.[valueIdx] ?? ''), 'KEEPTTL']);
        }
        if (changed(row, ttlIdx)) {
          commands.push(...ttlCommands(row.data?.[ttlIdx]));
        }
        if (commands.length > before) { applied++; }
      }
      return { commands, applied };
    }

    if (type === 'hash') {
      const fieldIdx = indexOf('field');
      for (const row of rows) {
        if (row.status === 'unchanged') { continue; }
        const oldField = row.original?.[fieldIdx];
        const field = row.data?.[fieldIdx] ?? oldField;
        if (field == null || field === '') { continue; }
        if (row.status === 'modified' && !(row.changedCols ?? []).length) { continue; }
        if (row.status === 'deleted') {
          if (oldField != null) { commands.push(['HDEL', key, String(oldField)]); applied++; }
          continue;
        }
        commands.push(['HSET', key, String(field), String(row.data?.[valueIdx] ?? '')]);
        if (oldField != null && String(oldField) !== String(field)) {
          commands.push(['HDEL', key, String(oldField)]);
        }
        appendTtlIfChanged(row);
        applied++;
      }
      return { commands, applied };
    }

    if (type === 'list') {
      const indexIdx = indexOf('index');
      for (const row of rows) {
        if (row.status === 'unchanged') { continue; }
        const oldIndex = Number(row.original?.[indexIdx]);
        if (row.status === 'deleted') {
          if (!Number.isInteger(oldIndex) || oldIndex < 0) { continue; }
          const sentinel = `__sqlens_deleted_${Date.now()}_${Math.random().toString(36).slice(2)}`;
          commands.push(['LSET', key, String(oldIndex), sentinel]);
          commands.push(['LREM', key, '1', sentinel]);
          applied++;
          continue;
        }
        if (row.status === 'added') {
          const value = String(row.data?.[valueIdx] ?? '');
          const rawAt = row.data?.[indexIdx];
          const at = rawAt === null || rawAt === undefined || rawAt === '' ? NaN : Number(rawAt);
          if (Number.isInteger(at) && at >= 0) {
            // 索引 0 表示列表头部，其余索引插入到该位置之前。
            commands.push(['LINSERT', key, 'BEFORE', String(at), value]);
          } else {
            commands.push(['RPUSH', key, value]);
          }
          appendTtlIfChanged(row);
          applied++;
          continue;
        }
        if (!Number.isInteger(oldIndex) || oldIndex < 0) { continue; }
        if (changed(row, valueIdx)) {
          commands.push(['LSET', key, String(oldIndex), String(row.data?.[valueIdx] ?? '')]);
          applied++;
        }
        appendTtlIfChanged(row);
      }
      return { commands, applied };
    }

    if (type === 'set') {
      const memberIdx = indexOf('member');
      for (const row of rows) {
        if (row.status === 'unchanged') { continue; }
        const oldMember = row.original?.[memberIdx];
        const member = row.data?.[memberIdx] ?? oldMember;
        if (member == null || member === '') { continue; }
        if (row.status === 'modified' && !(row.changedCols ?? []).length) { continue; }
        if (row.status === 'deleted') {
          if (oldMember != null) { commands.push(['SREM', key, String(oldMember)]); applied++; }
          continue;
        }
        commands.push(['SADD', key, String(member)]);
        if (oldMember != null && String(oldMember) !== String(member)) {
          commands.push(['SREM', key, String(oldMember)]);
        }
        appendTtlIfChanged(row);
        applied++;
      }
      return { commands, applied };
    }

    if (type === 'zset') {
      const memberIdx = indexOf('member');
      const scoreIdx = indexOf('score');
      for (const row of rows) {
        if (row.status === 'unchanged') { continue; }
        const oldMember = row.original?.[memberIdx];
        const member = row.data?.[memberIdx] ?? oldMember;
        if (member == null || member === '') { continue; }
        if (row.status === 'modified' && !(row.changedCols ?? []).length) { continue; }
        if (row.status === 'deleted') {
          if (oldMember != null) { commands.push(['ZREM', key, String(oldMember)]); applied++; }
          continue;
        }
        const score = Number(row.data?.[scoreIdx]);
        if (!Number.isFinite(score)) { continue; }
        commands.push(['ZADD', key, String(score), String(member)]);
        if (oldMember != null && String(oldMember) !== String(member)) {
          commands.push(['ZREM', key, String(oldMember)]);
        }
        appendTtlIfChanged(row);
        applied++;
      }
      return { commands, applied };
    }

    if (type === 'stream') {
      const idIdx = indexOf('id');
      const fieldsIdx = indexOf('fields');
      for (const row of rows) {
        if (row.status === 'unchanged') { continue; }
        if (row.status === 'deleted') {
          const id = row.original?.[idIdx];
          if (id != null && id !== '') { commands.push(['XDEL', key, String(id)]); applied++; }
          continue;
        }
        if (row.status === 'added') {
          const fields = this.parseStreamFields(row.data?.[fieldsIdx]);
          if (!fields) { continue; }
          const id = String(row.data?.[idIdx] ?? '*') || '*';
          commands.push(['XADD', key, id, ...this.flattenFields(fields)]);
          appendTtlIfChanged(row);
          applied++;
          continue;
        }
        // 流条目不可原地修改，仅允许调整键的 TTL。
        if (row.status === 'modified' && !(row.changedCols ?? []).length) { continue; }
        const before = commands.length;
        appendTtlIfChanged(row);
        if (commands.length > before) { applied++; }
      }
      return { commands, applied };
    }

    // 未识别的类型（bitmap、HLL、geo 等）仅支持删除与 TTL。
    for (const row of rows) {
      if (row.status === 'unchanged') { continue; }
      if (row.status === 'deleted') {
        commands.push(['UNLINK', key]);
        applied++;
      } else if (row.status === 'modified' && changed(row, ttlIdx)) {
        if (row.status === 'modified' && !(row.changedCols ?? []).length) { continue; }
        const before = commands.length;
        commands.push(...ttlCommands(row.data?.[ttlIdx]));
        if (commands.length > before) { applied++; }
      }
    }
    return { commands, applied };
  }

  /** 把 TTL 单元格转换为 PERSIST/EXPIRE 命令；非数字值忽略。 */
  private ttlCommands(key: string, ttlValue: unknown): string[][] {
    const ttl = Number(ttlValue);
    if (!Number.isFinite(ttl)) { return []; }
    if (ttl <= 0) { return [['PERSIST', key]]; }
    return [['EXPIRE', key, String(Math.floor(ttl))]];
  }

  /** 解析流条目的 fields JSON，失败时返回 null。 */
  private parseStreamFields(raw: unknown): Record<string, string> | null {
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(raw as Record<string, unknown>)) { out[k] = String(v); }
      return out;
    }
    if (typeof raw === 'string' && raw.trim()) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          const out: Record<string, string> = {};
          for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) { out[k] = String(v); }
          return out;
        }
      } catch {
        return null;
      }
    }
    return null;
  }

  /** Export all keys (matching filter) as a plain JSON object for dump. */
  async exportKeys(filter?: string, scanCount = 500): Promise<Record<string, unknown>> {
    this.ensureConnected();
    const match = filter && filter.trim() ? filter.trim() : '*';
    const out: Record<string, any> = {};
    let cursor = '0';
    let guard = 0;
    do {
      const res = await this.client!.scan(cursor, 'MATCH', match, 'COUNT', scanCount);
      cursor = res[0];
      const keys = res[1];
      const pipe = this.client!.pipeline();
      for (const k of keys) { pipe.type(k); }
      const types = (await pipe.exec()) ?? [];
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        const type = String(types[i]?.[1] ?? 'string');
        const ttl = await this.client!.ttl(k);
        const entry: any = { type, ttl };
        if (type === 'string') { entry.value = await this.client!.get(k); }
        else if (type === 'hash') { entry.value = await this.client!.hgetall(k); }
        else if (type === 'list') { entry.value = await this.client!.lrange(k, 0, -1); }
        else if (type === 'set') { entry.value = await this.client!.smembers(k); }
        else if (type === 'zset') { entry.value = await this.client!.zrange(k, 0, -1, 'WITHSCORES'); }
        else if (type === 'stream') { entry.value = (await this.client!.xrange(k, '-', '+')).map(e => ({ id: e[0], fields: this.streamFields(e) })); }
        else { entry.value = await this.client!.get(k); }
        out[k] = entry;
      }
      guard++;
    } while (cursor !== '0' && guard < 5000);
    return out;
  }

  /** Import keys from an export object produced by exportKeys(). */
  async importKeys(data: Record<string, any>): Promise<number> {
    this.ensureConnected();
    let n = 0;
    for (const [key, entry] of Object.entries(data)) {
      const type = entry.type ?? 'string';
      const value = entry.value;
      const ttl = entry.ttl;
      switch (type) {
        case 'string': await this.client!.set(key, value ?? ''); break;
        case 'hash': await this.client!.del(key); if (value) { await this.client!.hset(key, value); } break;
        case 'list': await this.client!.del(key); if (Array.isArray(value)) { for (const v of value) { await this.client!.rpush(key, v); } } break;
        case 'set': await this.client!.del(key); if (Array.isArray(value)) { for (const v of value) { await this.client!.sadd(key, v); } } break;
        case 'zset': await this.client!.del(key); if (Array.isArray(value)) { for (let i = 0; i + 1 < value.length; i += 2) { await this.client!.zadd(key, Number(value[i + 1]), value[i]); } } break;
        case 'stream': await this.client!.del(key); if (Array.isArray(value)) { for (const e of value) { await this.client!.xadd(key, e.id, ...this.flattenFields(e.fields)); } } break;
        default: await this.client!.set(key, String(value ?? ''));
      }
      if (typeof ttl === 'number' && ttl > 0) { await this.client!.expire(key, ttl); }
      n++;
    }
    return n;
  }

  setScanCount(n: number): void {
    if (n > 0) { this.overrideScanCount = n; }
  }

  /** 设置值预览的最大字节数；页面设置保存后立即生效。 */
  setMaxValuePreview(n: number): void {
    if (Number.isFinite(n) && n >= 0) { this.overrideMaxValuePreview = n; }
  }

  private overrideScanCount?: number;
  private overrideMaxValuePreview?: number;

  private previewBytes(): number {
    return this.overrideMaxValuePreview ?? vscode_Setting('redis.maxValuePreview', 512);
  }

  private truncate(v: string): string {
    const max = this.previewBytes();
    return v.length > max ? `${v.slice(0, max)}…` : v;
  }

  private pairsFromFlat(flat: unknown[]): [string, string][] {
    const pairs: [string, string][] = [];
    for (let i = 0; i + 1 < flat.length; i += 2) {
      pairs.push([String(flat[i]), String(flat[i + 1])]);
    }
    return pairs;
  }

  private streamFields(e: any): Record<string, string> {
    if (e && typeof e === 'object' && e.message && typeof e.message === 'object') {
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(e.message as Record<string, unknown>)) { out[k] = String(v); }
      return out;
    }
    if (Array.isArray(e) && e.length >= 2 && Array.isArray(e[1])) {
      const out: Record<string, string> = {};
      const flat = e[1] as unknown[];
      for (let i = 0; i + 1 < flat.length; i += 2) { out[String(flat[i])] = String(flat[i + 1]); }
      return out;
    }
    return {};
  }

  private flattenFields(fields: Record<string, unknown>): string[] {
    const out: string[] = [];
    for (const [k, v] of Object.entries(fields ?? {})) { out.push(k, String(v)); }
    return out;
  }

  // ── Private helpers ──

  private async execLine(line: string): Promise<QueryResult> {
    const tokens = this.tokenize(line);
    if (tokens.length === 0) {
      throw new Error('Empty command');
    }
    const cmd = tokens[0];
    const upper = cmd.toUpperCase();
    const category = classifyRedisCommand(cmd);
    if (category === 'danger') {
      Logger.getInstance().logInfo(`[redis] blocked dangerous command: ${upper}`);
      throw new Error(`Command ${cmd} is blocked for safety.`);
    }
    const blocked = this.blockedCommands();
    if (blocked.has(upper)) {
      Logger.getInstance().logInfo(`[redis] blocked command by setting: ${upper}`);
      throw new Error(`Command ${cmd} is blocked by sqlens.redis.blockedCommands.`);
    }
    const args = tokens.slice(1);
    const raw = await (this.client as any).call(upper, ...args);
    return this.formatReply(upper, args, raw);
  }

  /**
   * Convert a raw ioredis reply into the tabular QueryResult shape.
   *
   * Status replies stay in messages; bulk strings and arrays become rows so
   * GET/TYPE/XADD/SCAN and similar commands remain visible in the grid.
   */
  private formatReply(cmd: string, args: string[], raw: unknown): QueryResult {
    const empty = (msg: string): QueryResult => ({
      columns: [], rows: [], affectedRows: 0, executionTime: 0, truncated: false, messages: [msg],
    });

    if (raw === null || raw === undefined) {
      return empty('(nil)');
    }

    // Status replies (e.g. "OK", "QUEUED") → report as message; bulk strings
    // (GET, TYPE, XADD, ...) → a single value row.
    if (typeof raw === 'string') {
      if (cmd === 'INFO') {
        return this.formatInfoReply(raw);
      }
      if (this.isStatusReply(cmd, args)) {
        return empty(raw);
      }
      return {
        columns: [this.header('value', NormalizedColumnType.String)],
        rows: [[raw]], affectedRows: 0, executionTime: 0, truncated: false, messages: [],
      };
    }

    if (typeof raw === 'number' || typeof raw === 'boolean') {
      return {
        columns: [{ ...this.header('value', NormalizedColumnType.Integer) }],
        rows: [[raw === true ? 1 : raw === false ? 0 : raw]], affectedRows: 0, executionTime: 0, truncated: false, messages: [],
      };
    }

    if (Buffer.isBuffer(raw)) {
      return {
        columns: [{ ...this.header('value', NormalizedColumnType.String) }],
        rows: [[raw.toString('utf8')]], affectedRows: 0, executionTime: 0, truncated: false, messages: [],
      };
    }

    if (Array.isArray(raw)) {
      // SCAN / HSCAN / SSCAN / ZSCAN → cursor plus the returned entries.
      if (cmd === 'SCAN' || cmd === 'HSCAN' || cmd === 'SSCAN' || cmd === 'ZSCAN') {
        return this.formatScanReply(cmd, raw);
      }
      // XINFO STREAM is a flat field/value array; GROUPS/CONSUMERS contain
      // one flat array per entry.
      if (cmd === 'XINFO' && args.length > 0) {
        return this.formatXInfoReply(args[0].toUpperCase(), raw);
      }
      // XRANGE / XREVRANGE → id + fields object.
      if (cmd === 'XRANGE' || cmd === 'XREVRANGE') {
        const rows = raw.map((e: any) => [e?.[0] ?? '', JSON.stringify(this.streamFields(e))]);
        return {
          columns: [this.header('id', NormalizedColumnType.String), this.header('fields', NormalizedColumnType.String)],
          rows, affectedRows: 0, executionTime: 0, truncated: false, messages: [],
        };
      }
      // HGETALL → field/value pairs.
      if (cmd === 'HGETALL') {
        const rows: unknown[][] = [];
        for (let i = 0; i + 1 < raw.length; i += 2) {
          rows.push([raw[i], this.decode(raw[i + 1])]);
        }
        return {
          columns: [this.header('field', NormalizedColumnType.String), this.header('value', NormalizedColumnType.String)],
          rows, affectedRows: 0, executionTime: 0, truncated: false, messages: [],
        };
      }
      // ZRANGE ... WITHSCORES → member/score pairs.
      const withScores = args.some(a => a.toUpperCase() === 'WITHSCORES');
      if ((cmd === 'ZRANGE' || cmd === 'ZREVRANGE' || cmd === 'ZRANGEBYSCORE' || cmd === 'ZREVRANGEBYSCORE') && withScores) {
        const rows: unknown[][] = [];
        for (let i = 0; i + 1 < raw.length; i += 2) {
          rows.push([raw[i], this.decode(raw[i + 1])]);
        }
        return {
          columns: [this.header('member', NormalizedColumnType.String), this.header('score', NormalizedColumnType.Float)],
          rows, affectedRows: 0, executionTime: 0, truncated: false, messages: [],
        };
      }
      // ZPOPMIN / ZPOPMAX → member/score pairs.
      if (cmd === 'ZPOPMIN' || cmd === 'ZPOPMAX') {
        const rows: unknown[][] = [];
        for (let i = 0; i + 1 < raw.length; i += 2) {
          rows.push([raw[i], this.decode(raw[i + 1])]);
        }
        return {
          columns: [this.header('member', NormalizedColumnType.String), this.header('score', NormalizedColumnType.Float)],
          rows, affectedRows: 0, executionTime: 0, truncated: false, messages: [],
        };
      }
      // Generic list/set → one value column.
      const rows = raw.map(r => [this.decode(r)]);
      return {
        columns: [this.header('value', NormalizedColumnType.String)],
        rows, affectedRows: 0, executionTime: 0, truncated: false, messages: [],
      };
    }

    // Object replies (e.g. XINFO) → key/value rows.
    if (typeof raw === 'object') {
      const entries = Object.entries(raw as Record<string, unknown>);
      const rows = entries.map(([k, v]) => [k, this.decode(v)]);
      return {
        columns: [this.header('field', NormalizedColumnType.String), this.header('value', NormalizedColumnType.String)],
        rows, affectedRows: 0, executionTime: 0, truncated: false, messages: [],
      };
    }

    return empty(String(raw));
  }

  /**
   * Decide whether a string reply is a RESP status message rather than data.
   *
   * ioredis returns both status and bulk strings as JS strings, so the
   * command name is the only reliable signal.
   */
  private isStatusReply(cmd: string, args: string[]): boolean {
    // SET ... GET returns the previous value, not a status message.
    if (cmd === 'SET' && args.some(a => a.toUpperCase() === 'GET')) {
      return false;
    }
    // CLIENT LIST/GETNAME/ID return data; the remaining subcommands reply OK.
    if (cmd === 'CLIENT') {
      const sub = (args[0] ?? '').toUpperCase();
      return !['LIST', 'GETNAME', 'ID', 'INFO', 'TRACKINGINFO'].includes(sub);
    }
    return REDIS_STATUS_REPLY.has(cmd);
  }

  /**
   * Parse INFO text into field/value rows, skipping section headers.
   */
  private formatInfoReply(text: string): QueryResult {
    const rows: unknown[][] = [];
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) { continue; }
      const idx = trimmed.indexOf(':');
      if (idx <= 0) { continue; }
      rows.push([trimmed.slice(0, idx), trimmed.slice(idx + 1)]);
    }
    return {
      columns: [this.header('field', NormalizedColumnType.String), this.header('value', NormalizedColumnType.String)],
      rows, affectedRows: 0, executionTime: 0, truncated: false, messages: [],
    };
  }

  /**
   * Format SCAN-family replies as cursor plus one row per returned entry.
   */
  private formatScanReply(cmd: string, raw: unknown[]): QueryResult {
    const cursor = String(raw[0] ?? '0');
    const payload = Array.isArray(raw[1]) ? raw[1] as unknown[] : [];
    if (cmd === 'SCAN') {
      const rows = payload.length ? payload.map(k => [cursor, this.decode(k)]) : [[cursor, null]];
      return {
        columns: [this.header('cursor', NormalizedColumnType.String), this.header('key', NormalizedColumnType.String)],
        rows, affectedRows: 0, executionTime: 0, truncated: false, messages: [],
      };
    }
    if (cmd === 'SSCAN') {
      const rows = payload.length ? payload.map(v => [cursor, this.decode(v)]) : [[cursor, null]];
      return {
        columns: [this.header('cursor', NormalizedColumnType.String), this.header('member', NormalizedColumnType.String)],
        rows, affectedRows: 0, executionTime: 0, truncated: false, messages: [],
      };
    }
    if (cmd === 'HSCAN') {
      const rows: unknown[][] = [];
      for (let i = 0; i + 1 < payload.length; i += 2) {
        rows.push([cursor, this.decode(payload[i]), this.decode(payload[i + 1])]);
      }
      return {
        columns: [this.header('cursor', NormalizedColumnType.String), this.header('field', NormalizedColumnType.String), this.header('value', NormalizedColumnType.String)],
        rows: rows.length ? rows : [[cursor, null, null]], affectedRows: 0, executionTime: 0, truncated: false, messages: [],
      };
    }
    // ZSCAN returns flat member/score pairs.
    const rows: unknown[][] = [];
    for (let i = 0; i + 1 < payload.length; i += 2) {
      rows.push([cursor, this.decode(payload[i]), this.decode(payload[i + 1])]);
    }
    return {
      columns: [this.header('cursor', NormalizedColumnType.String), this.header('member', NormalizedColumnType.String), this.header('score', NormalizedColumnType.Float)],
      rows: rows.length ? rows : [[cursor, null, null]], affectedRows: 0, executionTime: 0, truncated: false, messages: [],
    };
  }

  /**
   * Format XINFO replies: STREAM is a flat pair list, while GROUPS and
   * CONSUMERS return one flat pair list per entry.
   */
  private formatXInfoReply(sub: string, raw: unknown[]): QueryResult {
    if (sub === 'GROUPS' || sub === 'CONSUMERS') {
      const rows: unknown[][] = [];
      raw.forEach((entry, index) => {
        const pairs = Array.isArray(entry) ? this.pairsFromFlat(entry) : [];
        const name = pairs.find(([k]) => k === 'name')?.[1] ?? String(index + 1);
        for (const [k, v] of pairs) { rows.push([name, k, v]); }
      });
      return {
        columns: [this.header('name', NormalizedColumnType.String), this.header('field', NormalizedColumnType.String), this.header('value', NormalizedColumnType.String)],
        rows, affectedRows: 0, executionTime: 0, truncated: false, messages: [],
      };
    }
    const rows: unknown[][] = [];
    for (let i = 0; i + 1 < raw.length; i += 2) {
      rows.push([String(raw[i]), this.formatXInfoValue(raw[i + 1])]);
    }
    return {
      columns: [this.header('field', NormalizedColumnType.String), this.header('value', NormalizedColumnType.String)],
      rows, affectedRows: 0, executionTime: 0, truncated: false, messages: [],
    };
  }

  /**
   * Render a nested XINFO value (first-entry/last-entry) as readable JSON.
   */
  private formatXInfoValue(v: unknown): string {
    if (Array.isArray(v)) {
      const id = String(v[0] ?? '');
      const fields = this.streamFields([id, v.slice(1)]);
      return JSON.stringify({ id, fields });
    }
    if (v !== null && typeof v === 'object') {
      return JSON.stringify(v);
    }
    return String(v);
  }

  private decode(v: unknown): unknown {
    if (Buffer.isBuffer(v)) { return v.toString('utf8'); }
    if (Array.isArray(v) || (v !== null && typeof v === 'object')) {
      try {
        return JSON.stringify(v, (_k, val) => (Buffer.isBuffer(val) ? val.toString('utf8') : val));
      } catch { return String(v); }
    }
    return v;
  }

  private header(name: string, normalizedType: NormalizedColumnType): ColumnHeader {
    return {
      name,
      type: name,
      normalizedType,
      nullable: true,
      isPrimaryKey: false,
      isAutoIncrement: false,
      defaultValue: null,
      rawType: name,
    };
  }

  private keyCol(): ColumnInfo {
    return {
      name: 'key', type: 'key', normalizedType: NormalizedColumnType.String, nullable: false,
      defaultValue: null, isPrimaryKey: true, isAutoIncrement: false, isUnique: true,
      ordinalPosition: 1,
    };
  }

  private col(name: string, normalizedType: NormalizedColumnType, nullable: boolean): ColumnInfo {
    return {
      name, type: name, normalizedType, nullable,
      defaultValue: null, isPrimaryKey: false, isAutoIncrement: false, isUnique: false,
      ordinalPosition: 1,
    };
  }

  /** Scan the whole db, counting keys per type. Bounded to avoid runaway scans. */
  private async scanTypeCounts(): Promise<Map<string, number>> {
    const counts = new Map<string, number>([
      ['string', 0], ['hash', 0], ['list', 0], ['set', 0], ['zset', 0], ['stream', 0], ['other', 0],
    ]);
    const scanCount = this.overrideScanCount ?? vscode_Setting('redis.scanCount', 100);
    const cap = 500_000; // safety cap on keys examined for the count
    let cursor = '0';
    let examined = 0;
    try {
      do {
        const res = await this.client!.scan(cursor, 'COUNT', scanCount);
        cursor = res[0];
        const keys: string[] = res[1];
        if (keys.length === 0) { continue; }
        // Batch TYPE lookups via pipeline.
        const pipeline = this.client!.pipeline();
        for (const k of keys) { pipeline.type(k); }
        const results = await pipeline.exec();
        for (const r of results ?? []) {
          const type = (Array.isArray(r) ? r[1] : undefined) as string | undefined;
          const bucket = type && counts.has(type) ? type : 'other';
          counts.set(bucket, (counts.get(bucket) ?? 0) + 1);
        }
        examined += keys.length;
      } while (cursor !== '0' && examined < cap);
    } catch (err) {
      Logger.getInstance().logError(`[redis] scanTypeCounts failed: ${err}`);
    }
    return counts;
  }

  private createClient(config: ConnectionConfig, lazy = false): Redis {
    const dbIndex = this.parseDbIndex(config.database);
    const useTls = config.options?.tls === true || config.options?.scheme === 'rediss';
    const maxReconnect = vscode_Setting('mcp.maxReconnectAttempts', 3);
    const base: RedisOptions = {
      host: config.host,
      port: config.port || 6379,
      db: dbIndex,
      password: config.password || undefined,
      username: config.username || undefined,
      lazyConnect: lazy,
      // Stop silent reconnect loops: give up after maxReconnectAttempts.
      retryStrategy: (times: number) => {
        if (times > maxReconnect) { return null; }
        return Math.min(times * 200, 2000);
      },
    };
    if (useTls) {
      base.tls = {};
    }

    const mode = (config.options as any)?.redisMode as string | undefined;
    const nodes = (config.options as any)?.redisNodes as string[] | undefined;
    const sentinelName = (config.options as any)?.redisSentinelName as string | undefined;

    if (mode === 'cluster' && Array.isArray(nodes) && nodes.length > 0) {
      return new Redis.Cluster(
        nodes.map(n => this.parseHostPort(n)),
        { redisOptions: { ...base, lazyConnect: lazy }, lazyConnect: lazy },
      ) as unknown as Redis;
    }
    if (mode === 'sentinel' && Array.isArray(nodes) && nodes.length > 0 && sentinelName) {
      return new Redis({ ...base, sentinels: nodes.map(n => this.parseHostPort(n)), name: sentinelName });
    }
    return new Redis(base);
  }

  private parseHostPort(s: string): { host: string; port: number } {
    const [h, p] = s.split(':');
    return { host: h, port: p ? parseInt(p, 10) || 6379 : 6379 };
  }

  /**
   * 解析数据库标识为 Redis 库索引。
   *
   * 页面数据库列表使用 db0、db1 这样的名称，连接配置也可能直接填写数字，
   * 两种形式都转换为索引；无法识别时回退到 db0。
   */
  private parseDbIndex(database: string | undefined): number {
    const matched = /^(?:db)?(\d+)$/i.exec(String(database ?? '').trim());
    if (!matched) { return 0; }
    const n = parseInt(matched[1], 10);
    return Number.isNaN(n) || n < 0 ? 0 : n;
  }

  private blockedCommands(): Set<string> {
    const list = vscode_Setting<string[]>('redis.blockedCommands', []);
    return new Set(list.map(c => c.toUpperCase()));
  }

  private parseInfoField(info: string, field: string): string | undefined {
    const m = new RegExp(`(?:^|\\r?\\n)${field}:(.+)(?:\\r?\\n|$)`).exec(info);
    return m ? m[1].trim() : undefined;
  }

  /** Tokenize a single command line, respecting single/double quotes. */
  private tokenize(line: string): string[] {
    const tokens: string[] = [];
    let cur = '';
    let quote: '"' | "'" | null = null;
    let hasToken = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (quote) {
        if (ch === quote) {
          quote = null;
        } else if (ch === '\\' && quote === '"' && i + 1 < line.length) {
          cur += line[++i];
        } else {
          cur += ch;
        }
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        hasToken = true;
        continue;
      }
      if (ch === ' ' || ch === '\t') {
        if (hasToken) {
          tokens.push(cur);
          cur = '';
          hasToken = false;
        }
        continue;
      }
      cur += ch;
      hasToken = true;
    }
    // Keep explicitly quoted empty strings (SET key "").
    if (hasToken) {
      tokens.push(cur);
    }
    return tokens;
  }
}

/**
 * Read a sqlens.redis.* / sqlens.mcp.* setting without importing vscode at the
 * top level (kept lazy so the module loads in tests / non-VS Code contexts).
 */
function vscode_Setting<T>(name: string, fallback: T): T {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const vscode = require('vscode');
    const val = vscode.workspace.getConfiguration('sqlens').get(name, fallback);
    return val as T;
  } catch {
    return fallback;
  }
}
