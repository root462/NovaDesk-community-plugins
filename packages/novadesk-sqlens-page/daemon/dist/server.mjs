import { createRequire as __createRequire } from 'node:module';
const require = __createRequire(import.meta.url);
var __require = /* @__PURE__ */ ((x) => typeof require !== "undefined" ? require : typeof Proxy !== "undefined" ? new Proxy(x, {
  get: (a, b) => (typeof require !== "undefined" ? require : a)[b]
}) : x)(function(x) {
  if (typeof require !== "undefined") return require.apply(this, arguments);
  throw Error('Dynamic require of "' + x + '" is not supported');
});

// daemon/src/server.ts
import http from "node:http";
import { randomBytes as randomBytes7 } from "node:crypto";

// daemon/src/core/drivers/DatabaseDriver.ts
var BaseDriver = class {
  _isConnected = false;
  _config = null;
  get isConnected() {
    return this._isConnected;
  }
  async queryMultiple(sql) {
    const statements = this.splitStatements(sql);
    const results = [];
    for (const stmt of statements) {
      const trimmed = stmt.trim();
      if (trimmed) {
        results.push(await this.query(trimmed));
      }
    }
    return results;
  }
  paginationSQL(limit, offset) {
    return `LIMIT ${limit} OFFSET ${offset}`;
  }
  /**
   * Split SQL text into individual statements by semicolons.
   * Respects string literals and comments.
   */
  splitStatements(sql) {
    const statements = [];
    let current = "";
    let inSingleQuote = false;
    let inDoubleQuote = false;
    let inLineComment = false;
    let inBlockComment = false;
    for (let i = 0; i < sql.length; i++) {
      const char = sql[i];
      const next = sql[i + 1];
      if (inLineComment) {
        current += char;
        if (char === "\n") {
          inLineComment = false;
        }
        continue;
      }
      if (inBlockComment) {
        current += char;
        if (char === "*" && next === "/") {
          current += "/";
          i++;
          inBlockComment = false;
        }
        continue;
      }
      if (inSingleQuote) {
        current += char;
        if (char === "'" && next === "'") {
          current += "'";
          i++;
        } else if (char === "'") {
          inSingleQuote = false;
        }
        continue;
      }
      if (inDoubleQuote) {
        current += char;
        if (char === '"') {
          inDoubleQuote = false;
        }
        continue;
      }
      if (char === "-" && next === "-") {
        current += "--";
        i++;
        inLineComment = true;
        continue;
      }
      if (char === "/" && next === "*") {
        current += "/*";
        i++;
        inBlockComment = true;
        continue;
      }
      if (char === "'") {
        inSingleQuote = true;
        current += char;
        continue;
      }
      if (char === '"') {
        inDoubleQuote = true;
        current += char;
        continue;
      }
      if (char === ";") {
        const trimmed2 = current.trim();
        if (trimmed2) {
          statements.push(trimmed2);
        }
        current = "";
        continue;
      }
      current += char;
    }
    const trimmed = current.trim();
    if (trimmed) {
      statements.push(trimmed);
    }
    return statements;
  }
  ensureConnected() {
    if (!this._isConnected) {
      throw new Error("Not connected to database");
    }
  }
};

// daemon/src/core/drivers/MySQLDriver.ts
import * as mysql from "mysql2/promise";

// daemon/src/core/utils/Logger.ts
var Logger = class _Logger {
  static instance;
  logs = [];
  listeners = /* @__PURE__ */ new Set();
  /** 取全局单例，保证各驱动写入同一份日志。 */
  static getInstance() {
    if (!_Logger.instance) {
      _Logger.instance = new _Logger();
    }
    return _Logger.instance;
  }
  /** 订阅新日志，供 daemon 推送到页面。 */
  onDidAddLog(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  /** 记录普通信息。 */
  logInfo(message) {
    this.addEntry({ timestamp: /* @__PURE__ */ new Date(), type: "info", message });
  }
  /** 记录异常，保留堆栈便于定位驱动问题。 */
  logError(message, error) {
    const details = error instanceof Error ? error.stack || error.message : String(error);
    this.addEntry({ timestamp: /* @__PURE__ */ new Date(), type: "error", message, details });
  }
  /** 记录 SQL 及其耗时。 */
  logSQL(sql, executionTime, error) {
    this.addEntry({ timestamp: /* @__PURE__ */ new Date(), type: "sql", message: sql, executionTime, details: error });
  }
  /** 返回最近的日志副本，避免调用方修改内部数组。 */
  getLogs() {
    return this.logs.slice();
  }
  /** 清空内存日志。 */
  clear() {
    this.logs = [];
  }
  /** 兼容原接口；独立进程没有输出面板可打开。 */
  showOutput() {
  }
  /** 写入一条日志并通知订阅者，最多保留 1000 条。 */
  addEntry(entry) {
    this.logs.unshift(entry);
    if (this.logs.length > 1e3) {
      this.logs.pop();
    }
    for (const listener of this.listeners) {
      try {
        listener(entry);
      } catch {
      }
    }
  }
};

// daemon/src/core/types.ts
var DatabaseType = /* @__PURE__ */ ((DatabaseType2) => {
  DatabaseType2["MySQL"] = "mysql";
  DatabaseType2["PostgreSQL"] = "postgresql";
  DatabaseType2["SQLite"] = "sqlite";
  DatabaseType2["Redis"] = "redis";
  DatabaseType2["MongoDB"] = "mongodb";
  DatabaseType2["MSSQL"] = "mssql";
  DatabaseType2["MariaDB"] = "mariadb";
  DatabaseType2["ClickHouse"] = "clickhouse";
  DatabaseType2["Elasticsearch"] = "elasticsearch";
  return DatabaseType2;
})(DatabaseType || {});
var SSLMode = /* @__PURE__ */ ((SSLMode2) => {
  SSLMode2["Disabled"] = "disabled";
  SSLMode2["Preferred"] = "preferred";
  SSLMode2["Required"] = "required";
  SSLMode2["VerifyCA"] = "verify-ca";
  SSLMode2["VerifyFull"] = "verify-full";
  return SSLMode2;
})(SSLMode || {});
function createDefaultConnectionConfig(type) {
  const defaults = {
    ["mysql" /* MySQL */]: { host: "127.0.0.1", port: 3306, username: "root" },
    ["postgresql" /* PostgreSQL */]: { host: "127.0.0.1", port: 5432, username: "postgres" },
    ["sqlite" /* SQLite */]: { host: "", port: 0, username: "" },
    ["redis" /* Redis */]: { host: "127.0.0.1", port: 6379, username: "" },
    ["mongodb" /* MongoDB */]: { host: "127.0.0.1", port: 27017, username: "" },
    ["mssql" /* MSSQL */]: { host: "127.0.0.1", port: 1433, username: "sa" },
    ["mariadb" /* MariaDB */]: { host: "127.0.0.1", port: 3306, username: "root" },
    ["clickhouse" /* ClickHouse */]: { host: "127.0.0.1", port: 8123, username: "default" },
    ["elasticsearch" /* Elasticsearch */]: { host: "127.0.0.1", port: 9200, username: "" }
  };
  const now = Date.now();
  return {
    id: "",
    name: "",
    type,
    host: "127.0.0.1",
    port: 3306,
    username: "",
    database: "",
    ssl: { mode: "preferred" /* Preferred */ },
    ssh: { enabled: false, host: "", port: 22, username: "", authMethod: "password", privateKeyPath: "~/.ssh/id_rsa" },
    options: {},
    tags: [],
    createdAt: now,
    updatedAt: now,
    ...defaults[type]
  };
}

// daemon/src/core/drivers/MySQLDriver.ts
var MySQLDriver = class extends BaseDriver {
  driverType = "mysql";
  pool = null;
  currentDb = "";
  /** Connection thread running the active query, for KILL QUERY cancellation. */
  activeThreadId;
  /** 当前库名；连接服务据此判断是否需要重新应用用户选择的库。 */
  get currentDatabase() {
    return this.currentDb;
  }
  async connect(config) {
    const poolConfig = {
      host: config.host,
      port: config.port,
      user: config.username,
      password: config.password,
      database: config.database || void 0,
      waitForConnections: true,
      connectionLimit: 5,
      queueLimit: 0,
      connectTimeout: 1e4,
      multipleStatements: true,
      dateStrings: true
    };
    if (config.ssl.mode !== "disabled") {
      poolConfig.ssl = this.buildSSLOptions(config);
    }
    try {
      this.pool = mysql.createPool(poolConfig);
      const conn = await this.pool.getConnection();
      conn.release();
    } catch (err) {
      if (config.ssl.mode === "preferred" && err instanceof Error && (err.message.includes("does not support secure connection") || err.message.includes("SSL"))) {
        Logger.getInstance().logInfo("MySQL server does not support secure connection. Falling back to unencrypted connection.");
        delete poolConfig.ssl;
        if (this.pool) {
          await this.pool.end().catch(() => {
          });
        }
        this.pool = mysql.createPool(poolConfig);
        const conn = await this.pool.getConnection();
        conn.release();
      } else {
        throw err;
      }
    }
    this.currentDb = config.database || "";
    this._config = config;
    this._isConnected = true;
  }
  async disconnect() {
    if (this.pool) {
      await this.pool.end();
      this.pool = null;
    }
    this._isConnected = false;
    this._config = null;
  }
  async testConnection(config) {
    let testPool = null;
    try {
      const poolConfig = {
        host: config.host,
        port: config.port,
        user: config.username,
        password: config.password,
        database: config.database || void 0,
        connectTimeout: 1e4,
        connectionLimit: 1
      };
      if (config.ssl.mode !== "disabled") {
        poolConfig.ssl = this.buildSSLOptions(config);
      }
      let conn;
      try {
        testPool = mysql.createPool(poolConfig);
        conn = await testPool.getConnection();
      } catch (err) {
        if (config.ssl.mode === "preferred" && err instanceof Error && (err.message.includes("does not support secure connection") || err.message.includes("SSL"))) {
          Logger.getInstance().logInfo("MySQL server does not support secure connection during test. Falling back to unencrypted connection.");
          delete poolConfig.ssl;
          if (testPool) {
            await testPool.end().catch(() => {
            });
          }
          testPool = mysql.createPool(poolConfig);
          conn = await testPool.getConnection();
        } else {
          throw err;
        }
      }
      const [versionRows] = await conn.query("SELECT VERSION() as version");
      const version = versionRows[0]?.version || "unknown";
      conn.release();
      return {
        success: true,
        message: `Connected to MySQL ${version}`,
        serverInfo: { version }
      };
    } catch (err) {
      return {
        success: false,
        message: err instanceof Error ? err.message : String(err)
      };
    } finally {
      if (testPool) {
        await testPool.end().catch(() => {
        });
      }
    }
  }
  async query(sql, params) {
    this.ensureConnected();
    const start = performance.now();
    const conn = await this.pool.getConnection();
    try {
      const targetDb = this.currentDb || this._config?.database || "";
      if (targetDb) {
        try {
          await conn.query(`USE ${this.escapeIdentifier(targetDb)}`);
        } catch (dbError) {
          Logger.getInstance().logInfo(
            `[mysql] USE ${targetDb} failed: ${dbError instanceof Error ? dbError.message : String(dbError)}`
          );
          if (this.currentDb) {
            this.currentDb = "";
          }
          throw dbError;
        }
      }
      this.activeThreadId = conn.threadId;
      const [rows, fields] = await conn.query(sql, params);
      const executionTime = Math.round(performance.now() - start);
      if (!Array.isArray(rows)) {
        const result = rows;
        const queryRes2 = {
          columns: [],
          rows: [],
          affectedRows: result.affectedRows || 0,
          executionTime,
          truncated: false,
          messages: [result.info || ""].filter(Boolean)
        };
        Logger.getInstance().logSQL(sql, executionTime);
        return queryRes2;
      }
      const columns = fields.map((f) => ({
        name: f.name,
        type: this.fieldTypeToString(f.type),
        normalizedType: this.normalizeType(f.type, f.flags),
        nullable: !(f.flags & 1),
        // NOT_NULL_FLAG
        isPrimaryKey: !!(f.flags & 2),
        // PRI_KEY_FLAG
        isAutoIncrement: !!(f.flags & 512),
        // AUTO_INCREMENT_FLAG
        defaultValue: null,
        // NOTE: f.length is a byte budget, not the declared length, so it is
        // deliberately not used here. The declared type is resolved from
        // information_schema when the source table is known.
        rawType: this.fieldTypeToString(f.type),
        table: f.table,
        schema: f.db
      }));
      const dataRows = rows.map(
        (row) => columns.map((col) => row[col.name])
      );
      const queryRes = {
        columns,
        rows: dataRows,
        affectedRows: 0,
        executionTime,
        truncated: false,
        messages: []
      };
      Logger.getInstance().logSQL(sql, executionTime);
      return queryRes;
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      Logger.getInstance().logSQL(sql, void 0, errMsg);
      throw err;
    } finally {
      this.activeThreadId = void 0;
      conn.release();
    }
  }
  /** Cancel the running statement with KILL QUERY on a second connection. */
  async cancelQuery() {
    const threadId = this.activeThreadId;
    if (!this.pool || !threadId) {
      return;
    }
    try {
      await this.pool.query(`KILL QUERY ${Number(threadId)}`);
    } catch {
    }
  }
  async getDatabases() {
    this.ensureConnected();
    const result = await this.query("SHOW DATABASES");
    return result.rows.map((row) => ({
      name: row[0]
    }));
  }
  async getSchemas() {
    return [];
  }
  /**
   * Fast, stats-free table listing (`SHOW FULL TABLES`). On MySQL-compatible
   * distributed databases (e.g. OceanBase) information_schema.TABLES can take
   * many seconds because it aggregates internal statistics; this query returns
   * in milliseconds so UIs can render the list immediately and hydrate the
   * stats afterwards via getTables().
   *
   * `FULL` is what makes views discoverable up front: it adds a
   * `Tables_in_<db>` / `Table_type` pair (BASE TABLE | VIEW), so a view lands in
   * its own group instead of sitting under "Tables" until the stats query
   * corrects its type.
   */
  async getTableNames(schema) {
    this.ensureConnected();
    const db = schema || this.currentDb;
    if (!db) {
      return [];
    }
    const result = await this.query(`SHOW FULL TABLES FROM ${this.escapeIdentifier(db)}`);
    return result.rows.map((row) => ({
      name: row[0],
      type: String(row[1] ?? "").toUpperCase() === "VIEW" ? "view" : "table"
    }));
  }
  async getTables(schema) {
    this.ensureConnected();
    const db = schema || this.currentDb;
    if (!db) {
      return [];
    }
    const result = await this.query(`
      SELECT
        TABLE_NAME as name,
        TABLE_TYPE as type,
        ENGINE as engine,
        TABLE_ROWS as row_count,
        DATA_LENGTH as data_size,
        TABLE_COMMENT as comment
      FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = ?
      ORDER BY TABLE_NAME
    `, [db]);
    return result.rows.map((row) => ({
      name: row[0],
      schema: db,
      type: row[1] === "VIEW" ? "view" : "table",
      engine: row[2],
      rowCount: row[3],
      dataSize: row[4],
      comment: row[5]
    }));
  }
  async getColumns(table, schema) {
    this.ensureConnected();
    const db = schema || this.currentDb;
    const result = await this.query(`
      SELECT
        COLUMN_NAME,
        COLUMN_TYPE,
        DATA_TYPE,
        IS_NULLABLE,
        COLUMN_DEFAULT,
        COLUMN_KEY,
        EXTRA,
        CHARACTER_MAXIMUM_LENGTH,
        NUMERIC_PRECISION,
        NUMERIC_SCALE,
        COLUMN_COMMENT,
        ORDINAL_POSITION
      FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
      ORDER BY ORDINAL_POSITION
    `, [db, table]);
    return result.rows.map((row) => ({
      name: row[0],
      type: row[1],
      normalizedType: this.normalizeDataType(row[2]),
      nullable: row[3] === "YES",
      defaultValue: row[4],
      isPrimaryKey: row[5] === "PRI",
      isAutoIncrement: (row[6] || "").includes("auto_increment"),
      isUnique: row[5] === "UNI",
      maxLength: row[7],
      precision: row[8],
      scale: row[9],
      comment: row[10],
      ordinalPosition: row[11]
    }));
  }
  async getIndexes(table, schema) {
    this.ensureConnected();
    const db = schema || this.currentDb;
    const result = await this.query(`
      SELECT
        INDEX_NAME,
        GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) as columns,
        NON_UNIQUE,
        INDEX_TYPE,
        INDEX_COMMENT
      FROM information_schema.STATISTICS
      WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
      GROUP BY INDEX_NAME, NON_UNIQUE, INDEX_TYPE, INDEX_COMMENT
      ORDER BY INDEX_NAME
    `, [db, table]);
    return result.rows.map((row) => ({
      name: row[0],
      columns: row[1].split(","),
      unique: row[2] === 0,
      type: row[3],
      comment: row[4]
    }));
  }
  async getForeignKeys(table, schema) {
    this.ensureConnected();
    const db = schema || this.currentDb;
    const result = await this.query(`
      SELECT
        kcu.CONSTRAINT_NAME,
        GROUP_CONCAT(kcu.COLUMN_NAME ORDER BY kcu.ORDINAL_POSITION) as columns,
        kcu.REFERENCED_TABLE_NAME,
        kcu.REFERENCED_TABLE_SCHEMA,
        GROUP_CONCAT(kcu.REFERENCED_COLUMN_NAME ORDER BY kcu.ORDINAL_POSITION) as ref_columns,
        rc.DELETE_RULE,
        rc.UPDATE_RULE
      FROM information_schema.KEY_COLUMN_USAGE kcu
      JOIN information_schema.REFERENTIAL_CONSTRAINTS rc
        ON kcu.CONSTRAINT_NAME = rc.CONSTRAINT_NAME
        AND kcu.TABLE_SCHEMA = rc.CONSTRAINT_SCHEMA
      WHERE kcu.TABLE_SCHEMA = ? AND kcu.TABLE_NAME = ?
        AND kcu.REFERENCED_TABLE_NAME IS NOT NULL
      GROUP BY kcu.CONSTRAINT_NAME, kcu.REFERENCED_TABLE_NAME,
               kcu.REFERENCED_TABLE_SCHEMA, rc.DELETE_RULE, rc.UPDATE_RULE
    `, [db, table]);
    return result.rows.map((row) => ({
      name: row[0],
      columns: row[1].split(","),
      referencedTable: row[2],
      referencedSchema: row[3],
      referencedColumns: row[4].split(","),
      onDelete: row[5],
      onUpdate: row[6]
    }));
  }
  async getPrimaryKey(table, schema) {
    this.ensureConnected();
    const db = schema || this.currentDb;
    const result = await this.query(`
      SELECT COLUMN_NAME
      FROM information_schema.KEY_COLUMN_USAGE
      WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND CONSTRAINT_NAME = 'PRIMARY'
      ORDER BY ORDINAL_POSITION
    `, [db, table]);
    return result.rows.map((row) => row[0]);
  }
  async switchDatabase(database) {
    this.ensureConnected();
    const conn = await this.pool.getConnection();
    try {
      await conn.query(`USE ${this.escapeIdentifier(database)}`);
    } finally {
      conn.release();
    }
    this.currentDb = database;
    if (this._config) {
      this._config.database = database;
    }
    Logger.getInstance().logInfo(`[mysql] switched database to ${database}`);
  }
  async getServerInfo() {
    this.ensureConnected();
    const result = await this.query("SELECT VERSION() as v, @@max_connections as mc");
    const row = result.rows[0];
    return {
      version: row[0],
      maxConnections: row[1]
    };
  }
  async getCurrentDatabase() {
    if (!this._isConnected) {
      return "";
    }
    const result = await this.query("SELECT DATABASE() as db");
    return result.rows[0]?.[0] || "";
  }
  async getCurrentSchema() {
    return void 0;
  }
  escapeIdentifier(name) {
    return "`" + name.replace(/`/g, "``") + "`";
  }
  escapeValue(value) {
    if (value === null || value === void 0) {
      return "NULL";
    }
    if (typeof value === "number") {
      return String(value);
    }
    if (typeof value === "boolean") {
      return value ? "1" : "0";
    }
    return "'" + String(value).replace(/'/g, "''") + "'";
  }
  // ── Private helpers ──
  buildSSLOptions(config) {
    const ssl = {};
    if (config.ssl.mode === "preferred" || config.ssl.mode === "required") {
      ssl.rejectUnauthorized = false;
    } else if (config.ssl.mode === "verify-ca" || config.ssl.mode === "verify-full") {
      ssl.rejectUnauthorized = true;
    }
    if (config.ssl.caPath) {
      ssl.ca = config.ssl.caPath;
    }
    if (config.ssl.certPath) {
      ssl.cert = config.ssl.certPath;
    }
    if (config.ssl.keyPath) {
      ssl.key = config.ssl.keyPath;
    }
    return ssl;
  }
  fieldTypeToString(type) {
    const map = {
      0: "DECIMAL",
      1: "TINYINT",
      2: "SMALLINT",
      3: "INT",
      4: "FLOAT",
      5: "DOUBLE",
      6: "NULL",
      7: "TIMESTAMP",
      8: "BIGINT",
      9: "MEDIUMINT",
      10: "DATE",
      11: "TIME",
      12: "DATETIME",
      13: "YEAR",
      14: "NEWDATE",
      15: "VARCHAR",
      16: "BIT",
      245: "JSON",
      246: "NEWDECIMAL",
      247: "ENUM",
      248: "SET",
      249: "TINY_BLOB",
      250: "MEDIUM_BLOB",
      251: "LONG_BLOB",
      252: "BLOB",
      253: "VAR_STRING",
      254: "STRING",
      255: "GEOMETRY"
    };
    return map[type ?? -1] || "UNKNOWN";
  }
  normalizeType(type, flags) {
    if (flags && flags & 512) {
    }
    switch (type) {
      case 1:
      case 2:
      case 3:
      case 8:
      case 9:
      case 13:
        return "integer" /* Integer */;
      case 0:
      case 246:
        return "decimal" /* Decimal */;
      case 4:
      case 5:
        return "float" /* Float */;
      case 10:
      case 14:
        return "date" /* Date */;
      case 7:
      case 12:
        return "datetime" /* DateTime */;
      case 11:
        return "time" /* Time */;
      case 16:
        return "integer" /* Integer */;
      case 245:
        return "json" /* JSON */;
      case 247:
        return "enum" /* Enum */;
      case 249:
      case 250:
      case 251:
      case 252:
        return "binary" /* Binary */;
      case 15:
      case 253:
      case 254:
        return "string" /* String */;
      default:
        return "unknown" /* Unknown */;
    }
  }
  normalizeDataType(dataType) {
    const lower = dataType.toLowerCase();
    if (["int", "tinyint", "smallint", "mediumint", "bigint", "year"].includes(lower)) {
      return "integer" /* Integer */;
    }
    if (["decimal", "numeric"].includes(lower)) {
      return "decimal" /* Decimal */;
    }
    if (["float", "double", "real"].includes(lower)) {
      return "float" /* Float */;
    }
    if (["date"].includes(lower)) {
      return "date" /* Date */;
    }
    if (["datetime", "timestamp"].includes(lower)) {
      return "datetime" /* DateTime */;
    }
    if (["time"].includes(lower)) {
      return "time" /* Time */;
    }
    if (["json"].includes(lower)) {
      return "json" /* JSON */;
    }
    if (["enum"].includes(lower)) {
      return "enum" /* Enum */;
    }
    if (["binary", "varbinary", "blob", "tinyblob", "mediumblob", "longblob"].includes(lower)) {
      return "binary" /* Binary */;
    }
    if (["char", "varchar", "text", "tinytext", "mediumtext", "longtext"].includes(lower)) {
      return "string" /* String */;
    }
    if (["bit", "boolean", "bool"].includes(lower)) {
      return "boolean" /* Boolean */;
    }
    return "unknown" /* Unknown */;
  }
};

// daemon/src/core/drivers/PostgreSQLDriver.ts
import { Client, Pool, types } from "pg";
types.setTypeParser(1082, (val) => val);
types.setTypeParser(1114, (val) => val);
types.setTypeParser(1184, (val) => val);
types.setTypeParser(1083, (val) => val);
types.setTypeParser(1266, (val) => val);
types.setTypeParser(20, (val) => val);
var PostgreSQLDriver = class extends BaseDriver {
  driverType = "postgresql";
  pool = null;
  currentDb = "";
  currentSchema = "public";
  /** Client running the active query, so cancelQuery() can target its pid. */
  activeClient = null;
  async connect(config) {
    const poolConfig = {
      host: config.host,
      port: config.port,
      user: config.username,
      password: config.password,
      database: config.database || "postgres",
      max: 5,
      idleTimeoutMillis: 6e4,
      connectionTimeoutMillis: 1e4,
      ssl: this.buildSSLConfig(config)
    };
    try {
      this.pool = new Pool(poolConfig);
      const client = await this.pool.connect();
      client.release();
    } catch (err) {
      if (config.ssl.mode === "preferred" && err instanceof Error && (err.message.includes("does not support SSL") || err.message.includes("secure connection"))) {
        Logger.getInstance().logInfo("PostgreSQL server does not support secure connection. Falling back to unencrypted connection.");
        delete poolConfig.ssl;
        if (this.pool) {
          await this.pool.end().catch(() => {
          });
        }
        this.pool = new Pool(poolConfig);
        const client = await this.pool.connect();
        client.release();
      } else {
        throw err;
      }
    }
    this.currentDb = config.database || "postgres";
    this._config = config;
    this._isConnected = true;
  }
  async disconnect() {
    if (this.pool) {
      await this.pool.end();
      this.pool = null;
    }
    this._isConnected = false;
    this._config = null;
  }
  async testConnection(config) {
    let client = null;
    try {
      try {
        client = new Client({
          host: config.host,
          port: config.port,
          user: config.username,
          password: config.password,
          database: config.database || "postgres",
          connectionTimeoutMillis: 1e4,
          ssl: this.buildSSLConfig(config)
        });
        await client.connect();
      } catch (err) {
        if (config.ssl.mode === "preferred" && err instanceof Error && (err.message.includes("does not support SSL") || err.message.includes("secure connection"))) {
          Logger.getInstance().logInfo("PostgreSQL server does not support secure connection during test. Falling back to unencrypted connection.");
          if (client) {
            await client.end().catch(() => {
            });
          }
          client = new Client({
            host: config.host,
            port: config.port,
            user: config.username,
            password: config.password,
            database: config.database || "postgres",
            connectionTimeoutMillis: 1e4,
            ssl: false
          });
          await client.connect();
        } else {
          throw err;
        }
      }
      const res = await client.query("SELECT version()");
      const version = res.rows[0]?.version || "unknown";
      return {
        success: true,
        message: `Connected: ${version}`,
        serverInfo: { version }
      };
    } catch (err) {
      return {
        success: false,
        message: err instanceof Error ? err.message : String(err)
      };
    } finally {
      if (client) {
        await client.end().catch(() => {
        });
      }
    }
  }
  async query(sql, params) {
    this.ensureConnected();
    const start = performance.now();
    const client = await this.pool.connect();
    this.activeClient = client;
    try {
      const result = await client.query(sql, params);
      const executionTime = Math.round(performance.now() - start);
      if (!result.fields || result.fields.length === 0) {
        const queryRes2 = {
          columns: [],
          rows: [],
          affectedRows: result.rowCount || 0,
          executionTime,
          truncated: false,
          messages: result.command ? [`${result.command}: ${result.rowCount} rows`] : []
        };
        Logger.getInstance().logSQL(sql, executionTime);
        return queryRes2;
      }
      const columns = result.fields.map((f) => ({
        name: f.name,
        type: this.oidToType(f.dataTypeID),
        normalizedType: this.normalizeOid(f.dataTypeID),
        nullable: true,
        isPrimaryKey: false,
        isAutoIncrement: false,
        defaultValue: null,
        rawType: this.oidToType(f.dataTypeID),
        // table holds the pg_class OID; columnId holds pg_attribute.attnum.
        // Both are resolved to a real declared type on demand.
        table: f.tableID ? String(f.tableID) : void 0,
        columnId: f.columnID
      }));
      const dataRows = result.rows.map(
        (row) => columns.map((col) => row[col.name])
      );
      const queryRes = {
        columns,
        rows: dataRows,
        affectedRows: 0,
        executionTime,
        truncated: false,
        messages: []
      };
      Logger.getInstance().logSQL(sql, executionTime);
      return queryRes;
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      Logger.getInstance().logSQL(sql, void 0, errMsg);
      throw err;
    } finally {
      this.activeClient = null;
      client.release();
    }
  }
  /**
   * Cancel the running query through `pg_cancel_backend` on a second
   * connection (PostgreSQL has no out-of-band cancel in the pg driver).
   */
  async cancelQuery() {
    const client = this.activeClient;
    if (!client || !this.pool) {
      return;
    }
    try {
      const pid = client.processID;
      if (pid) {
        await this.pool.query("SELECT pg_cancel_backend($1)", [pid]);
      }
    } catch {
    }
  }
  async getDatabases() {
    this.ensureConnected();
    const result = await this.query(`
      SELECT datname, pg_database_size(datname) as size, pg_encoding_to_char(encoding) as encoding
      FROM pg_database
      WHERE datistemplate = false
      ORDER BY datname
    `);
    return result.rows.map((row) => ({
      name: row[0],
      size: row[1],
      encoding: row[2]
    }));
  }
  async getSchemas() {
    this.ensureConnected();
    const result = await this.query(`
      SELECT schema_name
      FROM information_schema.schemata
      WHERE schema_name NOT IN ('pg_catalog', 'information_schema', 'pg_toast')
      ORDER BY schema_name
    `);
    return result.rows.map((row) => ({
      name: row[0],
      isDefault: row[0] === "public"
    }));
  }
  async getTables(schema) {
    this.ensureConnected();
    const s = schema || this.currentSchema;
    const result = await this.query(`
      SELECT
        t.table_name,
        t.table_type,
        COALESCE(pg_stat.n_live_tup, 0) as row_count,
        pg_total_relation_size(quote_ident(t.table_schema) || '.' || quote_ident(t.table_name))::bigint as data_size,
        obj_description((quote_ident(t.table_schema) || '.' || quote_ident(t.table_name))::regclass, 'pg_class') as comment
      FROM information_schema.tables t
      LEFT JOIN pg_stat_user_tables pg_stat
        ON pg_stat.schemaname = t.table_schema AND pg_stat.relname = t.table_name
      WHERE t.table_schema = $1
      ORDER BY t.table_name
    `, [s]);
    return result.rows.map((row) => ({
      name: row[0],
      schema: s,
      type: this.mapTableType(row[1]),
      rowCount: row[2],
      dataSize: row[3],
      comment: row[4]
    }));
  }
  async getColumns(table, schema) {
    this.ensureConnected();
    const s = schema || this.currentSchema;
    const result = await this.query(`
      SELECT
        c.column_name,
        c.data_type,
        c.udt_name,
        c.is_nullable,
        c.column_default,
        c.character_maximum_length,
        c.numeric_precision,
        c.numeric_scale,
        c.ordinal_position,
        col_description((quote_ident($1) || '.' || quote_ident($2))::regclass, c.ordinal_position) as comment,
        CASE WHEN pk.column_name IS NOT NULL THEN true ELSE false END as is_pk,
        CASE WHEN c.column_default LIKE 'nextval%' THEN true ELSE false END as is_serial
      FROM information_schema.columns c
      LEFT JOIN (
        SELECT ku.column_name
        FROM information_schema.table_constraints tc
        JOIN information_schema.key_column_usage ku
          ON tc.constraint_name = ku.constraint_name AND tc.table_schema = ku.table_schema
        WHERE tc.table_schema = $1 AND tc.table_name = $2 AND tc.constraint_type = 'PRIMARY KEY'
      ) pk ON pk.column_name = c.column_name
      WHERE c.table_schema = $1 AND c.table_name = $2
      ORDER BY c.ordinal_position
    `, [s, table]);
    return result.rows.map((row) => {
      const dataType = row[1];
      const udtName = row[2];
      return {
        name: row[0],
        type: dataType === "USER-DEFINED" ? udtName : dataType,
        normalizedType: this.normalizeDataType(dataType, udtName),
        nullable: row[3] === "YES",
        defaultValue: row[4],
        isPrimaryKey: row[10],
        isAutoIncrement: row[11],
        isUnique: false,
        maxLength: row[5],
        precision: row[6],
        scale: row[7],
        comment: row[9],
        ordinalPosition: row[8]
      };
    });
  }
  async getIndexes(table, schema) {
    this.ensureConnected();
    const s = schema || this.currentSchema;
    const result = await this.query(`
      SELECT
        i.relname as index_name,
        array_to_string(array_agg(a.attname ORDER BY k.ordinality), ',') as columns,
        ix.indisunique as is_unique,
        am.amname as index_type,
        obj_description(i.oid) as comment
      FROM pg_index ix
      JOIN pg_class i ON i.oid = ix.indexrelid
      JOIN pg_class t ON t.oid = ix.indrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
      JOIN pg_am am ON am.oid = i.relam
      CROSS JOIN LATERAL unnest(ix.indkey) WITH ORDINALITY AS k(attnum, ordinality)
      JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = k.attnum
      WHERE n.nspname = $1 AND t.relname = $2
      GROUP BY i.relname, ix.indisunique, am.amname, i.oid
      ORDER BY i.relname
    `, [s, table]);
    return result.rows.map((row) => ({
      name: row[0],
      columns: row[1].split(","),
      unique: row[2],
      type: row[3],
      comment: row[4]
    }));
  }
  async getForeignKeys(table, schema) {
    this.ensureConnected();
    const s = schema || this.currentSchema;
    const result = await this.query(`
      SELECT
        tc.constraint_name,
        string_agg(kcu.column_name, ',' ORDER BY kcu.ordinal_position) as columns,
        ccu.table_name as ref_table,
        ccu.table_schema as ref_schema,
        string_agg(ccu.column_name, ',' ORDER BY kcu.ordinal_position) as ref_columns,
        rc.delete_rule,
        rc.update_rule
      FROM information_schema.table_constraints tc
      JOIN information_schema.key_column_usage kcu
        ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
      JOIN information_schema.constraint_column_usage ccu
        ON ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema
      JOIN information_schema.referential_constraints rc
        ON rc.constraint_name = tc.constraint_name AND rc.constraint_schema = tc.table_schema
      WHERE tc.table_schema = $1 AND tc.table_name = $2 AND tc.constraint_type = 'FOREIGN KEY'
      GROUP BY tc.constraint_name, ccu.table_name, ccu.table_schema, rc.delete_rule, rc.update_rule
    `, [s, table]);
    return result.rows.map((row) => ({
      name: row[0],
      columns: row[1].split(","),
      referencedTable: row[2],
      referencedSchema: row[3],
      referencedColumns: row[4].split(","),
      onDelete: row[5],
      onUpdate: row[6]
    }));
  }
  async getPrimaryKey(table, schema) {
    this.ensureConnected();
    const s = schema || this.currentSchema;
    const result = await this.query(`
      SELECT ku.column_name
      FROM information_schema.table_constraints tc
      JOIN information_schema.key_column_usage ku
        ON tc.constraint_name = ku.constraint_name AND tc.table_schema = ku.table_schema
      WHERE tc.table_schema = $1 AND tc.table_name = $2 AND tc.constraint_type = 'PRIMARY KEY'
      ORDER BY ku.ordinal_position
    `, [s, table]);
    return result.rows.map((row) => row[0]);
  }
  async switchDatabase(database) {
    if (!this._config) {
      throw new Error("No connection config");
    }
    await this.disconnect();
    await this.connect({ ...this._config, database });
    this.currentDb = database;
  }
  async getServerInfo() {
    this.ensureConnected();
    const result = await this.query(`
      SELECT version(),
             current_setting('max_connections')::int,
             (SELECT count(*) FROM pg_stat_activity)::int as current_connections
    `);
    const row = result.rows[0];
    return {
      version: row[0],
      maxConnections: row[1],
      currentConnections: row[2]
    };
  }
  async getCurrentDatabase() {
    if (!this._isConnected) {
      return "";
    }
    const result = await this.query("SELECT current_database()");
    return result.rows[0]?.[0] || "";
  }
  async getCurrentSchema() {
    if (!this._isConnected) {
      return void 0;
    }
    const result = await this.query("SELECT current_schema()");
    return result.rows[0]?.[0] || "public";
  }
  escapeIdentifier(name) {
    return '"' + name.replace(/"/g, '""') + '"';
  }
  escapeValue(value) {
    if (value === null || value === void 0) {
      return "NULL";
    }
    if (typeof value === "number") {
      return String(value);
    }
    if (typeof value === "boolean") {
      return value ? "TRUE" : "FALSE";
    }
    return "'" + String(value).replace(/'/g, "''") + "'";
  }
  // ── Private helpers ──
  buildSSLConfig(config) {
    switch (config.ssl.mode) {
      case "disabled":
        return false;
      case "preferred":
        return { rejectUnauthorized: false };
      case "required":
        return { rejectUnauthorized: false };
      case "verify-ca":
        return { rejectUnauthorized: true, ca: config.ssl.caPath };
      case "verify-full":
        return { rejectUnauthorized: true, ca: config.ssl.caPath, cert: config.ssl.certPath, key: config.ssl.keyPath };
      default:
        return void 0;
    }
  }
  mapTableType(pgType) {
    switch (pgType) {
      case "VIEW":
        return "view";
      case "FOREIGN TABLE":
        return "foreignTable";
      default:
        return "table";
    }
  }
  oidToType(oid) {
    const map = {
      16: "bool",
      20: "int8",
      21: "int2",
      23: "int4",
      25: "text",
      26: "oid",
      700: "float4",
      701: "float8",
      1042: "bpchar",
      1043: "varchar",
      1082: "date",
      1083: "time",
      1114: "timestamp",
      1184: "timestamptz",
      1266: "timetz",
      1700: "numeric",
      2950: "uuid",
      3802: "jsonb",
      114: "json",
      17: "bytea",
      1015: "varchar[]",
      1009: "text[]",
      1007: "int4[]"
    };
    return map[oid] || `oid:${oid}`;
  }
  normalizeOid(oid) {
    switch (oid) {
      case 16:
        return "boolean" /* Boolean */;
      case 20:
      case 21:
      case 23:
      case 26:
        return "integer" /* Integer */;
      case 700:
      case 701:
        return "float" /* Float */;
      case 1700:
        return "decimal" /* Decimal */;
      case 25:
      case 1042:
      case 1043:
        return "string" /* String */;
      case 1082:
        return "date" /* Date */;
      case 1114:
      case 1184:
        return "datetime" /* DateTime */;
      case 1083:
      case 1266:
        return "time" /* Time */;
      case 2950:
        return "uuid" /* UUID */;
      case 114:
      case 3802:
        return "json" /* JSON */;
      case 17:
        return "binary" /* Binary */;
      default:
        return "unknown" /* Unknown */;
    }
  }
  normalizeDataType(dataType, udtName) {
    const dt = dataType.toLowerCase();
    if (["integer", "smallint", "bigint", "serial", "bigserial", "smallserial"].includes(dt)) {
      return "integer" /* Integer */;
    }
    if (["numeric", "decimal", "money"].includes(dt)) {
      return "decimal" /* Decimal */;
    }
    if (["real", "double precision"].includes(dt)) {
      return "float" /* Float */;
    }
    if (dt === "boolean") {
      return "boolean" /* Boolean */;
    }
    if (["character varying", "character", "text"].includes(dt)) {
      return "string" /* String */;
    }
    if (dt === "date") {
      return "date" /* Date */;
    }
    if (dt.includes("timestamp")) {
      return "datetime" /* DateTime */;
    }
    if (dt.includes("time")) {
      return "time" /* Time */;
    }
    if (dt === "uuid") {
      return "uuid" /* UUID */;
    }
    if (["json", "jsonb"].includes(dt)) {
      return "json" /* JSON */;
    }
    if (dt === "bytea") {
      return "binary" /* Binary */;
    }
    if (dt === "ARRAY") {
      return "array" /* Array */;
    }
    if (dt === "USER-DEFINED" && udtName === "geometry") {
      return "unknown" /* Unknown */;
    }
    return "unknown" /* Unknown */;
  }
};

// daemon/src/core/drivers/SQLiteDriver.ts
import * as path from "path";
var SQLiteDriver = class extends BaseDriver {
  driverType = "sqlite";
  db = null;
  filePath = "";
  SQL = null;
  async connect(config) {
    const filePath = config.filepath || config.database || "";
    if (!filePath) {
      throw new Error("SQLite file path is required");
    }
    const initSqlJs = await this.loadSqlJs();
    this.SQL = initSqlJs;
    const fs4 = await import("fs");
    if (fs4.existsSync(filePath)) {
      const fileBuffer = fs4.readFileSync(filePath);
      this.db = new this.SQL.Database(fileBuffer);
    } else {
      this.db = new this.SQL.Database();
    }
    this.db.run("PRAGMA journal_mode=WAL");
    this.db.run("PRAGMA foreign_keys=ON");
    this.filePath = filePath;
    this._config = config;
    this._isConnected = true;
  }
  async disconnect() {
    if (this.db) {
      await this.saveToFile();
      this.db.close();
      this.db = null;
    }
    this._isConnected = false;
    this._config = null;
  }
  async testConnection(config) {
    try {
      const filePath = config.filepath || config.database || "";
      if (!filePath) {
        return { success: false, message: "File path is required" };
      }
      const fs4 = await import("fs");
      if (!fs4.existsSync(filePath)) {
        return {
          success: true,
          message: "File does not exist yet. A new database will be created.",
          serverInfo: { version: "SQLite (new)" }
        };
      }
      const initSqlJs = await this.loadSqlJs();
      const fileBuffer = fs4.readFileSync(filePath);
      const testDb = new initSqlJs.Database(fileBuffer);
      const result = testDb.exec("SELECT sqlite_version()");
      const version = result[0]?.values[0]?.[0] || "unknown";
      testDb.close();
      return {
        success: true,
        message: `Connected to SQLite ${version}`,
        serverInfo: { version: `SQLite ${version}` }
      };
    } catch (err) {
      return {
        success: false,
        message: err instanceof Error ? err.message : String(err)
      };
    }
  }
  async query(sql, params) {
    this.ensureConnected();
    const start = performance.now();
    try {
      const trimmed = sql.trim().toUpperCase();
      const isSelect = trimmed.startsWith("SELECT") || trimmed.startsWith("PRAGMA") || trimmed.startsWith("EXPLAIN") || trimmed.startsWith("WITH");
      if (isSelect) {
        const results = this.db.exec(sql, params);
        const executionTime = Math.round(performance.now() - start);
        if (results.length === 0) {
          const queryRes2 = {
            columns: [],
            rows: [],
            affectedRows: 0,
            executionTime,
            truncated: false,
            messages: []
          };
          Logger.getInstance().logSQL(sql, executionTime);
          return queryRes2;
        }
        const result = results[0];
        const columns = result.columns.map((name) => ({
          name,
          type: "TEXT",
          // SQLite is dynamically typed
          normalizedType: "string" /* String */,
          nullable: true,
          isPrimaryKey: false,
          isAutoIncrement: false,
          defaultValue: null,
          rawType: "TEXT"
        }));
        const queryRes = {
          columns,
          rows: result.values,
          affectedRows: 0,
          executionTime,
          truncated: false,
          messages: []
        };
        Logger.getInstance().logSQL(sql, executionTime);
        return queryRes;
      } else {
        this.db.run(sql, params);
        const affectedRows = this.db.getRowsModified();
        const executionTime = Math.round(performance.now() - start);
        await this.saveToFile();
        const queryRes = {
          columns: [],
          rows: [],
          affectedRows,
          executionTime,
          truncated: false,
          messages: [`${affectedRows} rows affected`]
        };
        Logger.getInstance().logSQL(sql, executionTime);
        return queryRes;
      }
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      Logger.getInstance().logSQL(sql, void 0, errMsg);
      throw new Error(`SQLite error: ${errMsg}`);
    }
  }
  /**
   * sql.js runs synchronously in-process, so a statement cannot be
   * interrupted mid-flight — cancellation is a no-op by design.
   */
  async cancelQuery() {
  }
  async getDatabases() {
    return [{ name: path.basename(this.filePath) }];
  }
  async getSchemas() {
    return [{ name: "main", isDefault: true }];
  }
  async getTables(schema) {
    this.ensureConnected();
    const result = await this.query(`
      SELECT name, type
      FROM sqlite_master
      WHERE type IN ('table', 'view')
        AND name NOT LIKE 'sqlite_%'
      ORDER BY name
    `);
    return result.rows.map((row) => ({
      name: row[0],
      schema: schema || "main",
      type: row[1] === "view" ? "view" : "table"
    }));
  }
  async getColumns(table) {
    this.ensureConnected();
    const result = await this.query(`PRAGMA table_info(${this.escapeIdentifier(table)})`);
    return result.rows.map((row) => ({
      name: row[1],
      type: row[2],
      normalizedType: this.normalizeSQLiteType(row[2]),
      nullable: !row[3],
      defaultValue: row[4],
      isPrimaryKey: !!row[5],
      isAutoIncrement: false,
      // Need to check separately
      isUnique: false,
      ordinalPosition: row[0] + 1
    }));
  }
  async getIndexes(table) {
    this.ensureConnected();
    const result = await this.query(`PRAGMA index_list(${this.escapeIdentifier(table)})`);
    const indexes = [];
    for (const row of result.rows) {
      const indexName = row[1];
      const colResult = await this.query(`PRAGMA index_info(${this.escapeIdentifier(indexName)})`);
      indexes.push({
        name: indexName,
        columns: colResult.rows.map((r) => r[2]),
        unique: !!row[2],
        type: "BTREE"
      });
    }
    return indexes;
  }
  async getForeignKeys(table) {
    this.ensureConnected();
    const result = await this.query(`PRAGMA foreign_key_list(${this.escapeIdentifier(table)})`);
    const fkMap = /* @__PURE__ */ new Map();
    for (const row of result.rows) {
      const id = row[0];
      if (!fkMap.has(id)) {
        fkMap.set(id, {
          name: `fk_${table}_${id}`,
          columns: [],
          referencedTable: row[2],
          referencedColumns: [],
          onUpdate: row[5],
          onDelete: row[6]
        });
      }
      const fk = fkMap.get(id);
      fk.columns.push(row[3]);
      fk.referencedColumns.push(row[4]);
    }
    return Array.from(fkMap.values());
  }
  async getPrimaryKey(table) {
    const columns = await this.getColumns(table);
    return columns.filter((c) => c.isPrimaryKey).map((c) => c.name);
  }
  async switchDatabase() {
    throw new Error("SQLite does not support database switching");
  }
  async getServerInfo() {
    this.ensureConnected();
    const result = await this.query("SELECT sqlite_version()");
    return {
      version: `SQLite ${result.rows[0]?.[0] || "unknown"}`
    };
  }
  async getCurrentDatabase() {
    return path.basename(this.filePath);
  }
  async getCurrentSchema() {
    return "main";
  }
  escapeIdentifier(name) {
    return '"' + name.replace(/"/g, '""') + '"';
  }
  escapeValue(value) {
    if (value === null || value === void 0) {
      return "NULL";
    }
    if (typeof value === "number") {
      return String(value);
    }
    if (typeof value === "boolean") {
      return value ? "1" : "0";
    }
    return "'" + String(value).replace(/'/g, "''") + "'";
  }
  // ── Private helpers ──
  async loadSqlJs() {
    const initSqlJs = __require("sql.js");
    return await initSqlJs({
      locateFile: (file) => __require.resolve(`sql.js/dist/${file}`)
    });
  }
  async saveToFile() {
    if (!this.db || !this.filePath) {
      return;
    }
    try {
      const fs4 = await import("fs");
      const data = this.db.export();
      const buffer = Buffer.from(data);
      fs4.writeFileSync(this.filePath, buffer);
    } catch (err) {
      console.error("Failed to save SQLite database:", err);
    }
  }
  normalizeSQLiteType(type) {
    const upper = type.toUpperCase();
    if (upper.includes("INT")) {
      return "integer" /* Integer */;
    }
    if (upper.includes("REAL") || upper.includes("FLOAT") || upper.includes("DOUBLE")) {
      return "float" /* Float */;
    }
    if (upper.includes("DECIMAL") || upper.includes("NUMERIC")) {
      return "decimal" /* Decimal */;
    }
    if (upper.includes("BOOL")) {
      return "boolean" /* Boolean */;
    }
    if (upper.includes("DATE") && !upper.includes("DATETIME")) {
      return "date" /* Date */;
    }
    if (upper.includes("DATETIME") || upper.includes("TIMESTAMP")) {
      return "datetime" /* DateTime */;
    }
    if (upper.includes("TIME")) {
      return "time" /* Time */;
    }
    if (upper.includes("BLOB")) {
      return "binary" /* Binary */;
    }
    if (upper.includes("JSON")) {
      return "json" /* JSON */;
    }
    if (upper.includes("TEXT") || upper.includes("CHAR") || upper.includes("CLOB") || upper.includes("VARCHAR")) {
      return "string" /* String */;
    }
    return "unknown" /* Unknown */;
  }
};

// daemon/src/core/drivers/ClickHouseDriver.ts
import { createClient } from "@clickhouse/client";

// daemon/src/core/utils/settings.ts
function driverSetting(name, fallback) {
  try {
    const vscode = __require("vscode");
    const value = vscode.workspace?.getConfiguration?.("sqlens")?.get?.(name);
    return coerceSetting(value, fallback);
  } catch {
    return fallback;
  }
}
function coerceSetting(value, fallback) {
  if (value === void 0 || value === null) {
    return fallback;
  }
  if (Array.isArray(fallback)) {
    return Array.isArray(value) ? value : fallback;
  }
  const expected = typeof fallback;
  if (expected === "number" || expected === "boolean" || expected === "string") {
    return typeof value === expected ? value : fallback;
  }
  return value;
}
function driverSettingOrOption(name, optionValue, fallback) {
  if (optionValue !== void 0 && optionValue !== null) {
    return optionValue;
  }
  return driverSetting(name, fallback);
}

// daemon/src/core/drivers/ClickHouseDriver.ts
var ClickHouseDriver = class extends BaseDriver {
  driverType = "clickhouse";
  client = null;
  currentDb = "";
  /** Id of the in-flight result-set query, for KILL QUERY cancellation. */
  lastQueryId;
  /** Sorting key per `db.table`, captured by getPrimaryKey for stable paging. */
  sortKeyCache = /* @__PURE__ */ new Map();
  /** 页面设置中的字符串预览上限；未设置时沿用 sqlens 配置。 */
  stringMaxBytes;
  /** 设置字符串预览的最大字节数，供页面设置即时覆盖。 */
  setStringMaxBytes(bytes) {
    if (Number.isFinite(bytes) && bytes >= 0) {
      this.stringMaxBytes = bytes;
    }
  }
  async connect(config) {
    this.client = createClient(this.buildClientConfig(config));
    try {
      await this.client.query({ query: "SELECT 1", format: "JSONEachRow" }).then((r) => r.text());
    } catch (err) {
      await this.client.close().catch(() => {
      });
      this.client = null;
      throw err;
    }
    this.currentDb = config.database || "default";
    this._config = config;
    this._isConnected = true;
  }
  async disconnect() {
    if (this.client) {
      await this.client.close().catch(() => {
      });
      this.client = null;
    }
    this._isConnected = false;
    this._config = null;
  }
  async testConnection(config) {
    let testClient = null;
    try {
      testClient = createClient({ ...this.buildClientConfig(config), request_timeout: 1e4 });
      const result = await testClient.query({
        query: "SELECT version() AS version, uptime() AS uptime",
        format: "JSONEachRow"
      });
      const rows = (await result.text()).split("\n").filter(Boolean).map((line) => JSON.parse(line));
      const version = rows[0]?.version || "unknown";
      return {
        success: true,
        message: `Connected to ClickHouse ${version}`,
        serverInfo: { version, uptime: Number(rows[0]?.uptime) || void 0 }
      };
    } catch (err) {
      return {
        success: false,
        message: err instanceof Error ? err.message : String(err)
      };
    } finally {
      if (testClient) {
        await testClient.close().catch(() => {
        });
      }
    }
  }
  async query(sql, _params) {
    this.ensureConnected();
    const start = performance.now();
    const stmt = sql.trim().replace(/;\s*$/, "");
    try {
      if (RESULT_SET_RE.test(stmt)) {
        const res = await this.runResultSet(stmt);
        res.executionTime = Math.round(performance.now() - start);
        Logger.getInstance().logSQL(sql, res.executionTime);
        return res;
      }
      const command = await this.client.command({ query: stmt });
      const executionTime = Math.round(performance.now() - start);
      const written = Number(command.summary?.written_rows ?? 0) || 0;
      Logger.getInstance().logSQL(sql, executionTime);
      return {
        columns: [],
        rows: [],
        affectedRows: written,
        executionTime,
        truncated: false,
        messages: [`OK. ${written} row(s) affected (mutations are asynchronous in ClickHouse).`]
      };
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      Logger.getInstance().logSQL(sql, void 0, errMsg);
      throw err;
    }
  }
  async cancelQuery() {
    if (!this.client || !this.lastQueryId) {
      return;
    }
    try {
      await this.client.command({ query: `KILL QUERY WHERE query_id = ${this.escapeValue(this.lastQueryId)}` });
    } catch {
    }
  }
  // ── Schema introspection ──
  async getDatabases() {
    this.ensureConnected();
    const res = await this.query("SELECT name FROM system.databases ORDER BY name");
    const names = res.rows.map((row) => row[0]);
    const showSystem = driverSetting("clickhouse.showSystemDatabase", false);
    return names.filter((name) => showSystem || !SYSTEM_DATABASES.has(name.toLowerCase())).map((name) => ({ name }));
  }
  async getSchemas() {
    return [];
  }
  // ── In-grid editing (RowEditCapable) ──
  /**
   * Load one page of a table. ClickHouse pages need an ORDER BY to be stable,
   * so the sorting key is applied when the setting asks for it.
   */
  pageQuery(table, limit, schema, offset = 0) {
    const db = schema || this.currentDb;
    const requireOrder = driverSetting("clickhouse.requireOrderByPagination", true);
    const order = requireOrder ? this.sortKeyClause(table, db) : "";
    return `SELECT * FROM ${this.escapeIdentifier(db)}.${this.escapeIdentifier(table)}${order} LIMIT ${limit} OFFSET ${offset}`;
  }
  /** ` ORDER BY <sorting key>` when the sorting key is known, else ''. */
  sortKeyClause(table, db) {
    const names = this.sortKeyCache.get(`${db}.${table}`) || [];
    return names.length > 0 ? ` ORDER BY ${names.map((n) => this.escapeIdentifier(n)).join(", ")}` : "";
  }
  /**
   * Apply grid changes as ClickHouse mutations (`ALTER TABLE ... UPDATE/DELETE`)
   * plus plain INSERTs. Mutations are asynchronous and cannot be rolled back,
   * so editing is opt-in via `sqlens.clickhouse.allowMutations`.
   */
  async applyRowEdits(table, rows, columns, pkColumns, schema) {
    this.ensureConnected();
    if (!driverSetting("clickhouse.allowMutations", false)) {
      throw new Error('In-grid editing is disabled for ClickHouse. Enable "sqlens.clickhouse.allowMutations" to use mutations (asynchronous, not reversible).');
    }
    const target = `${this.escapeIdentifier(schema || this.currentDb)}.${this.escapeIdentifier(table)}`;
    const pk = pkColumns.length > 0 ? pkColumns : columns;
    const whereFor = (values) => pk.map((col) => {
      const i = columns.indexOf(col);
      const v = values[i];
      return v === null || v === void 0 ? `${this.escapeIdentifier(col)} IS NULL` : `${this.escapeIdentifier(col)} = ${this.escapeValue(v)}`;
    }).join(" AND ");
    let applied = 0;
    for (const row of rows) {
      if (row.status === "modified") {
        const sets = row.changedCols.filter((ci) => !pk.includes(columns[ci])).map((ci) => `${this.escapeIdentifier(columns[ci])} = ${this.escapeValue(row.data[ci])}`).join(", ");
        if (!sets) {
          continue;
        }
        await this.query(`ALTER TABLE ${target} UPDATE ${sets} WHERE ${whereFor(row.original)}`);
        applied++;
      } else if (row.status === "deleted") {
        await this.query(`ALTER TABLE ${target} DELETE WHERE ${whereFor(row.original)}`);
        applied++;
      } else if (row.status === "added") {
        const pairs = columns.map((name, i) => ({ name, value: row.data[i] })).filter((pair) => pair.value !== null && pair.value !== void 0);
        if (pairs.length === 0) {
          continue;
        }
        await this.query(
          `INSERT INTO ${target} (${pairs.map((p) => this.escapeIdentifier(p.name)).join(", ")}) VALUES (${pairs.map((p) => this.escapeValue(p.value)).join(", ")})`
        );
        applied++;
      }
    }
    return applied;
  }
  /**
   * Export a table (or a query) as text in the given ClickHouse FORMAT —
   * `JSONEachRow` (default), `CSV`, `TSV`, etc. (P4 Dump).
   */
  async exportTable(table, format = "JSONEachRow", schema) {
    this.ensureConnected();
    const db = schema || this.currentDb;
    const query = `SELECT * FROM ${this.escapeIdentifier(db)}.${this.escapeIdentifier(table)} FORMAT ${sanitizeFormat(format)}`;
    const { stream } = await this.client.exec({ query });
    let text = "";
    for await (const chunk of stream) {
      text += Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk);
    }
    return text;
  }
  /**
   * Fast table/view name listing for progressive tree loading: only names and
   * engines (no row counts / sizes), so the tree renders immediately.
   */
  async getTableNames(schema) {
    this.ensureConnected();
    const db = schema || this.currentDb;
    if (!db) {
      return [];
    }
    const res = await this.query(`
      SELECT name, engine FROM system.tables
      WHERE database = ${this.escapeValue(db)}
      ORDER BY name
    `);
    return res.rows.map((row) => ({
      name: row[0],
      type: isViewEngine(row[1]) ? "view" : "table"
    }));
  }
  async getTables(schema) {
    this.ensureConnected();
    const db = schema || this.currentDb;
    if (!db) {
      return [];
    }
    const res = await this.query(`
      SELECT name, engine, total_rows, total_bytes, comment
      FROM system.tables
      WHERE database = ${this.escapeValue(db)}
      ORDER BY name
    `);
    return res.rows.map((row) => ({
      name: row[0],
      schema: db,
      type: isViewEngine(row[1]) ? "view" : "table",
      engine: row[1],
      rowCount: toNumber(row[2]),
      dataSize: toNumber(row[3]),
      comment: row[4] || void 0
    }));
  }
  async getColumns(table, schema) {
    this.ensureConnected();
    const db = schema || this.currentDb;
    const res = await this.query(`
      SELECT name, type, default_expression, is_in_primary_key, comment, position
      FROM system.columns
      WHERE database = ${this.escapeValue(db)} AND table = ${this.escapeValue(table)}
      ORDER BY position
    `);
    return res.rows.map((row) => {
      const rawType = row[1];
      return {
        name: row[0],
        type: rawType,
        normalizedType: normalizeClickHouseType(rawType),
        nullable: rawType.startsWith("Nullable("),
        defaultValue: row[2] || null,
        isPrimaryKey: Number(row[3]) === 1,
        isAutoIncrement: false,
        isUnique: false,
        comment: row[4] || void 0,
        ordinalPosition: Number(row[5]) || 0
      };
    });
  }
  async getIndexes(table, schema) {
    this.ensureConnected();
    const db = schema || this.currentDb;
    const res = await this.query(`
      SELECT name, expr, type
      FROM system.data_skipping_indices
      WHERE database = ${this.escapeValue(db)} AND table = ${this.escapeValue(table)}
      ORDER BY name
    `);
    return res.rows.map((row) => ({
      name: row[0],
      columns: [row[1] || ""],
      unique: false,
      type: row[2] || "skip_index"
    }));
  }
  async getForeignKeys(_table, _schema) {
    return [];
  }
  async getPrimaryKey(table, schema) {
    this.ensureConnected();
    const db = schema || this.currentDb;
    const res = await this.query(`
      SELECT name
      FROM system.columns
      WHERE database = ${this.escapeValue(db)} AND table = ${this.escapeValue(table)} AND is_in_primary_key = 1
      ORDER BY position
    `);
    const keys = res.rows.map((row) => row[0]);
    if (keys.length > 0) {
      this.sortKeyCache.set(`${db}.${table}`, keys);
    }
    return keys;
  }
  // ── Database operations ──
  async switchDatabase(database) {
    this.ensureConnected();
    if (database === this.currentDb) {
      return;
    }
    this.currentDb = database;
    if (this._config) {
      await this.client?.close().catch(() => {
      });
      this.client = createClient(this.buildClientConfig({ ...this._config, database }));
    }
  }
  async getServerInfo() {
    this.ensureConnected();
    const res = await this.query("SELECT version() AS v, uptime() AS uptime");
    const row = res.rows[0];
    return {
      version: row?.[0] || "unknown",
      uptime: Number(row?.[1]) || void 0
    };
  }
  async getCurrentDatabase() {
    return this.currentDb;
  }
  async getCurrentSchema() {
    return void 0;
  }
  escapeIdentifier(name) {
    if (driverSetting("clickhouse.useBackticks", true)) {
      return "`" + name.replace(/`/g, "``") + "`";
    }
    return '"' + name.replace(/"/g, '""') + '"';
  }
  escapeValue(value) {
    if (value === null || value === void 0) {
      return "NULL";
    }
    if (typeof value === "number") {
      return String(value);
    }
    if (typeof value === "boolean") {
      return value ? "true" : "false";
    }
    return "'" + String(value).replace(/\\/g, "\\\\").replace(/'/g, "\\'") + "'";
  }
  // ── Private helpers ──
  buildClientConfig(config) {
    const tls = config.options?.tls === true;
    return {
      url: `${tls ? "https" : "http"}://${config.host}:${config.port}`,
      username: config.username || "default",
      password: config.password || "",
      database: config.database || void 0,
      request_timeout: 3e4
    };
  }
  /**
   * Run a result-set statement and build the QueryResult from a single
   * JSONCompactEachRowWithNamesAndTypes response: line 1 = column names,
   * line 2 = column types, the rest = data rows (JSON-typed values, so
   * Array/Map/Tuple columns arrive pre-parsed).
   */
  async runResultSet(stmt) {
    const query = stmt.replace(FORMAT_CLAUSE_RE, "");
    const result = await this.client.query({
      query,
      format: "JSONCompactEachRowWithNamesAndTypes"
    });
    this.lastQueryId = result.query_id;
    const text = await result.text();
    const lines = text.split("\n").filter((line) => line.trim() !== "");
    const names = lines.length > 0 ? JSON.parse(lines[0]) : [];
    const types2 = lines.length > 1 ? JSON.parse(lines[1]) : [];
    const dataRows = lines.slice(2).map((line) => JSON.parse(line));
    const columns = names.map((name, i) => {
      const rawType = types2[i] ?? "String";
      return {
        name,
        type: rawType,
        normalizedType: normalizeClickHouseType(rawType),
        nullable: rawType.startsWith("Nullable("),
        isPrimaryKey: false,
        isAutoIncrement: false,
        defaultValue: null,
        rawType
      };
    });
    const maxBytes = this.stringMaxBytes ?? driverSetting("clickhouse.stringMaxBytes", 512);
    const stringCols = columns.map((c, i) => ({ c, i })).filter(({ c }) => /^(Nullable\()?(LowCardinality\()?(Fixed)?String/.test(c.rawType)).map(({ i }) => i);
    const cappedRows = stringCols.length === 0 ? dataRows : dataRows.map((row) => {
      const copy = [...row];
      for (const i of stringCols) {
        const v = copy[i];
        if (typeof v === "string" && Buffer.byteLength(v, "utf8") > maxBytes) {
          copy[i] = `${truncateUtf8(v, maxBytes)}\u2026 [truncated]`;
        }
      }
      return copy;
    });
    return {
      columns,
      rows: cappedRows,
      affectedRows: 0,
      executionTime: 0,
      truncated: false,
      messages: []
    };
  }
};
function sanitizeFormat(format) {
  const clean = (format || "JSONEachRow").replace(/[^A-Za-z0-9]/g, "");
  return clean || "JSONEachRow";
}
var SYSTEM_DATABASES = /* @__PURE__ */ new Set(["system", "information_schema", "information_schema_1", "information_schema_2"]);
var RESULT_SET_RE = /^\s*(SELECT|WITH|SHOW|DESCRIBE|DESC|EXPLAIN|EXISTS|CHECK)\b/i;
var FORMAT_CLAUSE_RE = /\bFORMAT\s+\w+\s*$/i;
function isViewEngine(engine) {
  return !!engine && /View$/i.test(engine);
}
function truncateUtf8(value, maxBytes) {
  const buf = Buffer.from(value, "utf8");
  if (buf.length <= maxBytes) {
    return value;
  }
  let end = maxBytes;
  while (end > 0 && (buf[end] & 192) === 128) {
    end--;
  }
  return buf.subarray(0, end).toString("utf8");
}
function toNumber(v) {
  if (v === null || v === void 0) {
    return void 0;
  }
  const n = Number(v);
  return Number.isFinite(n) ? n : void 0;
}
function normalizeClickHouseType(rawType) {
  let type = rawType.trim();
  for (const wrapper of ["Nullable(", "LowCardinality("]) {
    while (type.startsWith(wrapper)) {
      const inner = type.slice(wrapper.length, -1);
      let depth = 1;
      let end = -1;
      for (let i = 0; i < inner.length; i++) {
        if (inner[i] === "(") {
          depth++;
        }
        if (inner[i] === ")") {
          depth--;
          if (depth === 0) {
            end = i;
            break;
          }
        }
      }
      type = end >= 0 ? inner.slice(0, end) : inner;
    }
  }
  const base = type.replace(/\(.*/, "").toLowerCase();
  if (/^(u?int\d*)$/.test(base)) {
    return "integer" /* Integer */;
  }
  if (base === "float" || base === "float32" || base === "float64") {
    return "float" /* Float */;
  }
  if (base === "decimal" || base.startsWith("decimal")) {
    return "decimal" /* Decimal */;
  }
  if (base === "bool" || base === "boolean") {
    return "boolean" /* Boolean */;
  }
  if (base === "date" || base === "date32") {
    return "date" /* Date */;
  }
  if (base === "datetime" || base === "datetime64" || base === "time") {
    return "datetime" /* DateTime */;
  }
  if (base === "uuid") {
    return "uuid" /* UUID */;
  }
  if (base === "enum8" || base === "enum16") {
    return "enum" /* Enum */;
  }
  if (["string", "fixedstring", "ipv4", "ipv6"].includes(base)) {
    return "string" /* String */;
  }
  if (["array", "tuple", "map", "nested", "json", "object", "aggregatefunction", "ring", "polygon", "point"].includes(base)) {
    return base === "array" ? "array" /* Array */ : "json" /* JSON */;
  }
  return "unknown" /* Unknown */;
}

// daemon/src/core/drivers/ElasticsearchDriver.ts
var ElasticsearchDriver = class extends BaseDriver {
  driverType = "elasticsearch";
  client = null;
  clusterName = "";
  /** search_after cursor per index, advanced as the grid pages forward. */
  cursorCache = /* @__PURE__ */ new Map();
  /** Test/diagnostic override for the from+size window. */
  maxResultWindowOverride;
  /** Override the deep-pagination window (0 keeps the setting). */
  setMaxResultWindow(n) {
    if (n > 0) {
      this.maxResultWindowOverride = n;
    }
  }
  // ── In-grid document editing (RowEditCapable) ──
  /**
   * Load one grid page. Pages inside the `from + size` window use plain
   * paging; a page beyond it continues from the cached `search_after` cursor
   * (kept per index while the user pages forward in order).
   */
  pageQuery(table, limit, _schema, offset = 0) {
    const window = this.maxResultWindowOverride ?? driverSetting("es.maxResultWindow", 1e4);
    if (offset + limit <= window) {
      return `GET /${table}/_search
{"from": ${offset}, "size": ${limit}, "sort": [{"_doc": "asc"}]}`;
    }
    const cursor = this.cursorCache.get(table);
    if (cursor && cursor.nextOffset === offset && cursor.sort) {
      return `POST /${table}/_search
${JSON.stringify({
        size: limit,
        query: { match_all: {} },
        sort: [{ _doc: "asc" }],
        search_after: cursor.sort
      })}`;
    }
    throw new Error(
      `Page ${Math.floor(offset / limit) + 1} is beyond the ${window} result window and no cursor is available. Page forward in order (a search_after cursor is kept automatically), or narrow the query.`
    );
  }
  /**
   * Apply grid changes as document operations: PUT _doc/<_id> replaces a
   * document, DELETE _doc/<_id> removes it, POST _doc inserts a new one.
   */
  async applyRowEdits(table, rows, columns, pkColumns) {
    this.ensureConnected();
    const idCol = pkColumns.includes("_id") ? columns.indexOf("_id") : 0;
    let applied = 0;
    for (const row of rows) {
      if (row.status === "modified") {
        const id = row.original[idCol];
        const doc = {};
        for (const ci of row.changedCols) {
          setNested(doc, columns[ci], row.data[ci]);
        }
        await this.query(`POST /${table}/_update/${encodeURIComponent(String(id))}
${JSON.stringify({ doc })}`);
        applied++;
      } else if (row.status === "deleted") {
        const id = row.original[idCol];
        await this.query(`DELETE /${table}/_doc/${encodeURIComponent(String(id))}`);
        applied++;
      } else if (row.status === "added") {
        const doc = {};
        columns.forEach((name, ci) => {
          if (name !== "_id" && row.data[ci] !== null && row.data[ci] !== void 0) {
            setNested(doc, name, row.data[ci]);
          }
        });
        await this.query(`POST /${table}/_doc
${JSON.stringify(doc)}`);
        applied++;
      }
    }
    return applied;
  }
  async connect(config) {
    this.client = createEsClient(this.buildClientOptions(config));
    try {
      const info = await this.client.info();
      this.clusterName = info.cluster_name || "elasticsearch";
    } catch (err) {
      await this.client.close().catch(() => {
      });
      this.client = null;
      throw err;
    }
    this._config = config;
    this._isConnected = true;
  }
  async disconnect() {
    if (this.client) {
      await this.client.close().catch(() => {
      });
      this.client = null;
    }
    this._isConnected = false;
    this._config = null;
  }
  async testConnection(config) {
    let testClient = null;
    try {
      testClient = createEsClient(this.buildClientOptions(config));
      const info = await testClient.info();
      const version = info.version?.number || "unknown";
      let clusterStatus = "";
      try {
        const health = await testClient.cluster.health();
        clusterStatus = health.status || "";
      } catch {
      }
      return {
        success: true,
        message: `Connected to Elasticsearch ${version}${clusterStatus ? ` (${clusterStatus})` : ""}`,
        serverInfo: { version }
      };
    } catch (err) {
      return {
        success: false,
        message: err instanceof Error ? err.message : String(err)
      };
    } finally {
      if (testClient) {
        await testClient.close().catch(() => {
        });
      }
    }
  }
  /**
   * Execute a REST request text (or a bare JSON search body) and wrap the
   * response into a QueryResult.
   */
  async query(text, _params) {
    this.ensureConnected();
    const start = performance.now();
    const parsedRequest = parseRequestText(text);
    const method = parsedRequest.method;
    const path5 = parsedRequest.path;
    let body = parsedRequest.body;
    if (/_search\b/.test(path5) && body && typeof body === "object") {
      const limit = driverSetting("es.maxResultWindow", 1e4);
      const from = Number(body.from ?? 0) || 0;
      const size = Number(body.size ?? 10) || 10;
      if (from + size > limit) {
        throw new Error(
          `from + size (${from + size}) exceeds the ${limit} result window. Use "search_after" with a "sort" for deep pagination.`
        );
      }
    }
    try {
      const options = typeof body === "string" ? { headers: { "content-type": "application/x-ndjson" } } : {};
      if (typeof body === "string" && !body.endsWith("\n")) {
        body = `${body}
`;
      }
      const response = await this.client.transport.request(
        { method, path: path5, body },
        options
      );
      const executionTime = Math.round(performance.now() - start);
      const result = this.wrapResponse(path5, response);
      result.executionTime = executionTime;
      this.updateCursor(path5, body, response);
      Logger.getInstance().logSQL(`${method} ${path5}`, executionTime);
      return result;
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      Logger.getInstance().logSQL(`${method} ${path5}`, void 0, errMsg);
      const meta = err.meta;
      const reason = meta?.body?.error?.reason;
      throw new Error(reason ? `${errMsg} \u2014 ${reason}` : errMsg);
    }
  }
  /**
   * Split a request text into blocks at `METHOD /path` line boundaries
   * (semicolons are valid JSON content, so BaseDriver's SQL splitter cannot
   * be reused here).
   */
  async queryMultiple(text) {
    const blocks = splitRequestBlocks(text);
    const results = [];
    for (const block of blocks) {
      if (block.trim()) {
        results.push(await this.query(block));
      }
    }
    return results;
  }
  /**
   * Elasticsearch searches are cancellable through the tasks API, but only
   * when the request is sent with `wait_for_completion=false`; plain
   * requests are left to the server timeout.
   */
  async cancelQuery() {
  }
  // ── Schema introspection ──
  async getDatabases() {
    this.ensureConnected();
    return [{ name: this.clusterName || "elasticsearch" }];
  }
  async getSchemas() {
    return [];
  }
  // ── Index management + bulk transfer (P4) ──
  /** Create an index; `mappingJson` is an optional JSON mappings body. */
  async createIndex(name, mappingJson) {
    this.ensureConnected();
    const body = mappingJson?.trim() ? `
${mappingJson.trim()}` : "";
    await this.query(`PUT /${name}${body}`);
  }
  async deleteIndex(name) {
    this.ensureConnected();
    await this.query(`DELETE /${name}`);
  }
  /** Export documents as NDJSON so the file can be fed back into `_bulk`. */
  async exportNdjson(index, limit = 1e4) {
    this.ensureConnected();
    const res = await this.client.search({
      index,
      size: Math.min(limit, 1e4),
      body: { query: { match_all: {} } }
    });
    const hits = res.hits?.hits || [];
    return hits.length ? `${hits.map((hit) => JSON.stringify(hit._source ?? {})).join("\n")}
` : "";
  }
  /** Bulk-index NDJSON lines (plain documents or `_bulk` action pairs). */
  async importNdjson(index, ndjson) {
    this.ensureConnected();
    const lines = ndjson.split("\n").map((l) => l.trim()).filter(Boolean);
    if (lines.length === 0) {
      return 0;
    }
    const hasActionLines = /^\{"(index|create|update|delete)"/.test(lines[0]);
    const body = hasActionLines ? lines.join("\n") : lines.flatMap((doc) => [`{"index":{}}`, doc]).join("\n");
    await this.query(`POST /${index}/_bulk?refresh=true
${body}`);
    return hasActionLines ? body.split("\n").length / 2 : lines.length;
  }
  /** Run a search body with `profile: true` in the body (P4 EXPLAIN). */
  async explainSearch(index, bodyJson) {
    this.ensureConnected();
    let body = { query: { match_all: {} } };
    if (bodyJson?.trim()) {
      try {
        body = JSON.parse(bodyJson);
      } catch {
        body = { query: { match_all: {} } };
      }
    }
    body.profile = true;
    return this.query(`POST /${index}/_search
${JSON.stringify(body)}`);
  }
  /** Fast index name listing for progressive tree loading. */
  async getTableNames() {
    this.ensureConnected();
    const showSystem = driverSettingOrOption("es.showSystemIndices", this._config?.options?.showSystemIndices, false);
    const res = await this.client.cat.indices({ format: "json" });
    return (res || []).filter((idx) => idx.index && (showSystem || !idx.index.startsWith("."))).map((idx) => ({ name: idx.index, type: "table" }));
  }
  async getTables(_schema) {
    this.ensureConnected();
    const showSystem = driverSettingOrOption("es.showSystemIndices", this._config?.options?.showSystemIndices, false);
    const res = await this.client.cat.indices({ format: "json" });
    const indices = res;
    return (indices || []).filter((idx) => idx.index && (showSystem || !idx.index.startsWith("."))).map((idx) => ({
      name: idx.index,
      type: "table",
      engine: idx.health || void 0,
      rowCount: toNumber2(idx["docs.count"]),
      dataSize: parseByteSize(idx["store.size"]),
      comment: idx.status || void 0
    }));
  }
  async getColumns(index, _schema) {
    this.ensureConnected();
    const res = await this.client.indices.getMapping({ index });
    const mappings = Object.values(res)[0]?.mappings?.properties || {};
    const columns = [];
    let position = 0;
    const walk = (props, prefix) => {
      for (const [name, field] of Object.entries(props)) {
        const path5 = prefix ? `${prefix}.${name}` : name;
        position++;
        columns.push({
          name: path5,
          type: field.type || "object",
          normalizedType: normalizeEsType(field.type),
          nullable: true,
          defaultValue: null,
          isPrimaryKey: false,
          isAutoIncrement: false,
          isUnique: false,
          ordinalPosition: position
        });
        if (field.properties) {
          walk(field.properties, path5);
        }
      }
    };
    walk(mappings, "");
    return columns;
  }
  async getIndexes(_table, _schema) {
    return [];
  }
  async getForeignKeys(_table, _schema) {
    return [];
  }
  async getPrimaryKey(_table, _schema) {
    return ["_id"];
  }
  // ── Database operations ──
  async switchDatabase() {
  }
  async getServerInfo() {
    this.ensureConnected();
    const info = await this.client.info();
    const version = info.version?.number || "unknown";
    let currentConnections;
    try {
      const health = await this.client.cluster.health();
      currentConnections = void 0;
    } catch {
    }
    return { version, currentConnections };
  }
  async getCurrentDatabase() {
    return this.clusterName || "elasticsearch";
  }
  async getCurrentSchema() {
    return void 0;
  }
  escapeIdentifier(name) {
    return name;
  }
  escapeValue(value) {
    if (value === null || value === void 0) {
      return "null";
    }
    if (typeof value === "string") {
      return JSON.stringify(value);
    }
    return String(value);
  }
  // ── Private helpers ──
  buildClientOptions(config) {
    const node = config.host.startsWith("http") ? `${config.host.replace(/\/$/, "")}:${config.port}` : `http://${config.host}:${config.port}`;
    const options = {
      node,
      requestTimeout: driverSettingOrOption("es.requestTimeout", config.options?.requestTimeout, 3e4)
    };
    const cloudId = typeof config.options?.cloudId === "string" ? config.options.cloudId.trim() : "";
    if (cloudId) {
      options.cloud = { id: cloudId };
    }
    if (config.options?.apiKey) {
      options.auth = { apiKey: String(config.options.apiKey) };
    } else if (config.username) {
      options.auth = { username: config.username, password: config.password || "" };
    }
    if (config.options?.tlsVerify === false) {
      options.tls = { rejectUnauthorized: false };
    }
    return options;
  }
  /** Track the search_after cursor for a search response. */
  updateCursor(path5, body, response) {
    const index = path5.match(/^\/?([^/?]+)\/_search/)?.[1];
    if (!index) {
      return;
    }
    const hitsWrapper = response.hits;
    const hits = hitsWrapper?.hits || [];
    if (hits.length === 0) {
      return;
    }
    const bodyObj = body && typeof body === "object" ? body : {};
    const lastHit = hits[hits.length - 1];
    const sort = Array.isArray(lastHit.sort) ? lastHit.sort : void 0;
    const previous = this.cursorCache.get(index);
    const start = typeof bodyObj.from === "number" ? bodyObj.from : bodyObj.search_after ? previous?.nextOffset ?? 0 : 0;
    this.cursorCache.set(index, { sort: sort ?? previous?.sort, nextOffset: start + hits.length });
  }
  /** Wrap an ES response body into a QueryResult (§3.5 of the design doc). */
  wrapResponse(path5, body) {
    if (path5.includes("_search") && body && typeof body === "object" && "hits" in body) {
      const hits = body.hits?.hits || [];
      const rows = hits.map((hit) => {
        const source = flatten(hit._source || {});
        return { _id: hit._id, ...source };
      });
      const aggs = body.aggregations ?? body.aggs;
      if (rows.length === 0 && aggs && Object.keys(aggs).length > 0) {
        const aggRows = aggregationRows(aggs);
        if (aggRows.length > 0) {
          return objectRowsToResult(aggRows);
        }
      }
      return objectRowsToResult(rows);
    }
    if (Array.isArray(body)) {
      return objectRowsToResult(body);
    }
    if (body && typeof body === "object") {
      return objectRowsToResult([flatten(body)]);
    }
    return {
      columns: [],
      rows: [],
      affectedRows: 0,
      executionTime: 0,
      truncated: false,
      messages: [JSON.stringify(body)]
    };
  }
};
var REQUEST_LINE_RE = /^\s*(GET|POST|PUT|DELETE|HEAD)\s+\/(\S*)\s*$/im;
function parseRequestText(text) {
  const match = text.match(REQUEST_LINE_RE);
  if (!match) {
    const bodyText2 = text.trim();
    let body2;
    if (bodyText2) {
      try {
        body2 = JSON.parse(bodyText2);
      } catch {
        body2 = bodyText2;
      }
    }
    return { method: "POST", path: "_search", body: body2 };
  }
  const method = match[1].toUpperCase();
  const path5 = match[2];
  const bodyText = text.slice(match[0].length).trim();
  let body;
  if (bodyText) {
    try {
      body = JSON.parse(bodyText);
    } catch {
      body = bodyText;
    }
  }
  return { method, path: path5, body };
}
function splitRequestBlocks(text) {
  const blocks = [];
  let current = [];
  for (const line of text.split("\n")) {
    if (REQUEST_LINE_RE.test(line) && current.length > 0) {
      blocks.push(current.join("\n"));
      current = [];
    }
    current.push(line);
  }
  if (current.length > 0) {
    blocks.push(current.join("\n"));
  }
  return blocks;
}
function flatten(obj, prefix = "", depth = 0) {
  const out = {};
  for (const [key, value] of Object.entries(obj)) {
    const path5 = prefix ? `${prefix}.${key}` : key;
    if (value !== null && typeof value === "object" && !Array.isArray(value) && depth < 5) {
      Object.assign(out, flatten(value, path5, depth + 1));
    } else if (Array.isArray(value) || value !== null && typeof value === "object") {
      out[path5] = JSON.stringify(value);
    } else {
      out[path5] = value;
    }
  }
  return out;
}
function objectRowsToResult(rows) {
  const names = [];
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      if (!names.includes(key)) {
        names.push(key);
      }
    }
  }
  const columns = names.map((name) => {
    const value = rows.find((row) => row[name] !== null && row[name] !== void 0)?.[name];
    return {
      name,
      type: typeof value === "number" ? "number" : typeof value === "boolean" ? "boolean" : "string",
      normalizedType: inferNormalizedType(value),
      nullable: true,
      isPrimaryKey: name === "_id",
      isAutoIncrement: false,
      defaultValue: null,
      rawType: typeof value
    };
  });
  return {
    columns,
    rows: rows.map((row) => names.map((name) => row[name] ?? null)),
    affectedRows: 0,
    executionTime: 0,
    truncated: false,
    messages: []
  };
}
function inferNormalizedType(value) {
  switch (typeof value) {
    case "number":
      return Number.isInteger(value) ? "integer" /* Integer */ : "float" /* Float */;
    case "boolean":
      return "boolean" /* Boolean */;
    default:
      return "string" /* String */;
  }
}
function normalizeEsType(type) {
  switch (type) {
    case "long":
    case "integer":
    case "short":
    case "byte":
      return "integer" /* Integer */;
    case "double":
    case "float":
    case "half_float":
    case "scaled_float":
      return "float" /* Float */;
    case "boolean":
      return "boolean" /* Boolean */;
    case "date":
    case "date_nanos":
      return "datetime" /* DateTime */;
    case "keyword":
    case "text":
    case "wildcard":
    case "search_as_you_type":
    case "ip":
      return "string" /* String */;
    case "object":
    case "nested":
    case "flattened":
    case "join":
      return "json" /* JSON */;
    default:
      return type ? "string" /* String */ : "unknown" /* Unknown */;
  }
}
function createEsClient(options) {
  const { Client: EsClient } = __require("@elastic/elasticsearch");
  return new EsClient(options);
}
function aggregationRows(aggs, prefix = "") {
  const rows = [];
  for (const [name, value] of Object.entries(aggs)) {
    const label = prefix ? `${prefix}.${name}` : name;
    if (value === null || typeof value !== "object") {
      continue;
    }
    const node = value;
    if (Array.isArray(node.buckets)) {
      const counts = node.buckets.map((b) => Number(b.doc_count) || 0);
      const maxCount = Math.max(1, ...counts);
      for (const bucket of node.buckets) {
        const count = Number(bucket.doc_count) || 0;
        const bars = Math.max(1, Math.round(count / maxCount * 30));
        const row = {
          aggregation: label,
          key: bucket.key_as_string ?? bucket.key,
          doc_count: count,
          bar: "\u2588".repeat(bars)
        };
        for (const [k, v] of Object.entries(bucket)) {
          if (["key", "key_as_string", "doc_count"].includes(k)) {
            continue;
          }
          if (v && typeof v === "object" && "value" in v) {
            row[k] = v.value;
          } else if (v && typeof v === "object" && Array.isArray(v.buckets)) {
            for (const nested of aggregationRows({ [k]: v }, label)) {
              rows.push(nested);
            }
            row[k] = `(${v.buckets.length} buckets)`;
          } else {
            row[k] = v;
          }
        }
        rows.push(row);
      }
      continue;
    }
    if ("value" in node) {
      rows.push({ aggregation: label, value: node.value, doc_count: node.doc_count });
    }
  }
  return rows;
}
function setNested(target, path5, value) {
  const parts = path5.split(".");
  let node = target;
  for (let i = 0; i < parts.length - 1; i++) {
    const key = parts[i];
    if (typeof node[key] !== "object" || node[key] === null) {
      node[key] = {};
    }
    node = node[key];
  }
  node[parts[parts.length - 1]] = value;
}
function toNumber2(v) {
  if (v === null || v === void 0) {
    return void 0;
  }
  const n = Number(v);
  return Number.isFinite(n) ? n : void 0;
}
function parseByteSize(v) {
  if (!v) {
    return void 0;
  }
  const match = v.match(/^([\d.]+)\s*(b|kb|mb|gb|tb|pb)?$/i);
  if (!match) {
    return void 0;
  }
  const units = { b: 1, kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3, tb: 1024 ** 4, pb: 1024 ** 5 };
  return Math.round(parseFloat(match[1]) * (units[(match[2] || "b").toLowerCase()] || 1));
}

// daemon/src/core/drivers/MongoDBDriver.ts
import { MongoClient, ObjectId } from "mongodb";
var MongoDBDriver = class extends BaseDriver {
  driverType = "mongodb";
  client = null;
  currentDb = "";
  /** Row cap applied by MCP (find without .limit(), aggregate gets a $limit). */
  rowLimit;
  /** `_id` range cursor per collection, advanced as the grid pages forward. */
  cursorCache = /* @__PURE__ */ new Map();
  /** Test/diagnostic override for the deep-skip threshold. */
  deepSkipOverride;
  /** Override the deep-skip threshold (0 keeps the default). */
  setDeepSkipThreshold(n) {
    if (n > 0) {
      this.deepSkipOverride = n;
    }
  }
  // ── In-grid document editing (RowEditCapable) ──
  /**
   * Load one grid page. Shallow pages use skip/limit; beyond the deep-skip
   * threshold the `_id` range cursor is used instead (fast and stable) when
   * the previous page was loaded in order.
   */
  pageQuery(table, limit, _schema, offset = 0) {
    const DEEP_SKIP = this.deepSkipOverride ?? 1e4;
    if (offset > DEEP_SKIP) {
      const cursor = this.cursorCache.get(table);
      if (cursor && cursor.nextOffset === offset && cursor.lastId !== void 0) {
        const id = typeof cursor.lastId === "string" && /^[0-9a-fA-F]{24}$/.test(cursor.lastId) ? `ObjectId('${cursor.lastId}')` : JSON.stringify(cursor.lastId);
        return `db.${table}.find({ _id: { $gt: ${id} } }).limit(${limit})`;
      }
    }
    const skip = offset > 0 ? `.skip(${offset})` : "";
    return `db.${table}.find({})${skip}.limit(${limit})`;
  }
  /**
   * Apply grid changes with $set (never whole-document replace, so concurrent
   * edits to other fields survive), insertOne and deleteOne.
   */
  async applyRowEdits(table, rows, columns, pkColumns) {
    this.ensureConnected();
    const coll = this.db().collection(table);
    const idCol = pkColumns.includes("_id") ? columns.indexOf("_id") : 0;
    let applied = 0;
    for (const row of rows) {
      if (row.status === "modified") {
        const idValue = row.original[idCol];
        const set = {};
        for (const ci of row.changedCols) {
          if (columns[ci] === "_id") {
            continue;
          }
          set[columns[ci]] = row.data[ci];
        }
        if (Object.keys(set).length === 0) {
          continue;
        }
        await coll.updateOne({ _id: toMongoId(idValue) }, { $set: set });
        applied++;
      } else if (row.status === "deleted") {
        await coll.deleteOne({ _id: toMongoId(row.original[idCol]) });
        applied++;
      } else if (row.status === "added") {
        const doc = {};
        columns.forEach((name, ci) => {
          if (name !== "_id" && row.data[ci] !== null && row.data[ci] !== void 0) {
            doc[name] = row.data[ci];
          }
        });
        await coll.insertOne(doc);
        applied++;
      }
    }
    return applied;
  }
  /** MCP maxRows → query limit for reads. */
  setRowLimit(n) {
    if (n > 0) {
      this.rowLimit = n;
    }
  }
  async connect(config) {
    this.client = new MongoClient(this.buildUri(config), { serverSelectionTimeoutMS: 1e4 });
    try {
      await this.client.connect();
      await this.client.db("admin").command({ ping: 1 });
    } catch (err) {
      await this.client.close().catch(() => {
      });
      this.client = null;
      throw err;
    }
    this.currentDb = config.database || "test";
    this._config = config;
    this._isConnected = true;
  }
  async disconnect() {
    if (this.client) {
      await this.client.close().catch(() => {
      });
      this.client = null;
    }
    this._isConnected = false;
    this._config = null;
  }
  async testConnection(config) {
    let testClient = null;
    try {
      testClient = new MongoClient(this.buildUri(config), { serverSelectionTimeoutMS: 1e4 });
      await testClient.connect();
      const build = await testClient.db("admin").command({ buildInfo: 1 });
      const version = build.version || "unknown";
      return {
        success: true,
        message: `Connected to MongoDB ${version}`,
        serverInfo: { version }
      };
    } catch (err) {
      return {
        success: false,
        message: err instanceof Error ? err.message : String(err)
      };
    } finally {
      if (testClient) {
        await testClient.close().catch(() => {
        });
      }
    }
  }
  /**
   * Execute a mongosh-style method call text, parsed structurally (no eval).
   */
  async query(text, _params) {
    this.ensureConnected();
    const start = performance.now();
    const parsed = parseMongoCall(text);
    const executionTime = () => Math.round(performance.now() - start);
    try {
      if (parsed.kind === "use") {
        await this.switchDatabase(parsed.database ?? "");
        Logger.getInstance().logSQL(text, executionTime());
        return {
          columns: [{ name: "result", type: "string", normalizedType: "string" /* String */, nullable: false, isPrimaryKey: false, isAutoIncrement: false, defaultValue: null, rawType: "string" }],
          rows: [[`Switched to db ${parsed.database}`]],
          affectedRows: 0,
          executionTime: executionTime(),
          truncated: false,
          messages: []
        };
      }
      const db = parsed.database ? this.client.db(parsed.database) : this.db();
      const coll = db.collection(parsed.collection);
      let result;
      switch (parsed.method) {
        case "find": {
          let cursor = coll.find(parsed.args[0] ?? {}, parsed.args[1] ? { projection: parsed.args[1] } : void 0);
          const opts = parsed.chain;
          if (opts.sort) {
            cursor = cursor.sort(opts.sort);
          }
          if (opts.skip !== void 0) {
            cursor = cursor.skip(opts.skip);
          }
          const limit = opts.limit ?? this.rowLimit;
          if (limit !== void 0) {
            cursor = cursor.limit(limit);
          }
          const docs = await cursor.toArray();
          result = docsToResult(docs);
          const lastDoc = docs[docs.length - 1];
          if (lastDoc?._id !== void 0) {
            this.cursorCache.set(parsed.collection, {
              lastId: lastDoc._id instanceof ObjectId ? lastDoc._id.toHexString() : lastDoc._id,
              nextOffset: (opts.skip ?? 0) + docs.length
            });
          }
          if ((opts.skip ?? 0) > 1e4) {
            result.messages.push("Deep pagination: skip becomes slow \u2014 paging forward in order switches to a fast _id range cursor automatically.");
          }
          break;
        }
        case "findOne": {
          const doc = await coll.findOne(parsed.args[0]);
          result = docsToResult(doc ? [doc] : []);
          break;
        }
        case "countDocuments": {
          const n = await coll.countDocuments(parsed.args[0] ?? {});
          result = {
            columns: [{ name: "count", type: "number", normalizedType: "integer" /* Integer */, nullable: false, isPrimaryKey: false, isAutoIncrement: false, defaultValue: null, rawType: "number" }],
            rows: [[n]],
            affectedRows: 0,
            executionTime: 0,
            truncated: false,
            messages: []
          };
          break;
        }
        case "distinct": {
          const values = await coll.distinct(parsed.args[0], parsed.args[1]);
          result = {
            columns: [{ name: `distinct ${parsed.args[0]}`, type: "string", normalizedType: "string" /* String */, nullable: true, isPrimaryKey: false, isAutoIncrement: false, defaultValue: null, rawType: "array" }],
            rows: [values.map((v) => bsonToGrid(v))],
            affectedRows: 0,
            executionTime: 0,
            truncated: false,
            messages: []
          };
          break;
        }
        case "aggregate": {
          const pipeline = [...parsed.args[0] ?? []];
          if (this.rowLimit && !pipeline.some((stage) => stage && typeof stage === "object" && "$limit" in stage)) {
            pipeline.push({ $limit: this.rowLimit });
          }
          const docs = await coll.aggregate(pipeline).toArray();
          result = docsToResult(docs);
          break;
        }
        case "insertOne": {
          const r = await coll.insertOne(parsed.args[0]);
          result = ackToResult(`Inserted ${r.acknowledged ? "1" : "0"} document`, [{ insertedId: r.insertedId.toString() }]);
          break;
        }
        case "insertMany": {
          const r = await coll.insertMany(parsed.args[0]);
          result = ackToResult(`Inserted ${r.insertedCount} documents`, [{ insertedCount: r.insertedCount }]);
          break;
        }
        case "updateOne":
        case "updateMany": {
          const r = await (parsed.method === "updateOne" ? coll.updateOne(parsed.args[0], parsed.args[1]) : coll.updateMany(parsed.args[0], parsed.args[1]));
          result = ackToResult(`Matched ${r.matchedCount}, modified ${r.modifiedCount}`, [
            { matchedCount: r.matchedCount, modifiedCount: r.modifiedCount }
          ]);
          break;
        }
        case "replaceOne": {
          const r = await coll.replaceOne(parsed.args[0], parsed.args[1]);
          result = ackToResult(`Matched ${r.matchedCount}, modified ${r.modifiedCount}`, [
            { matchedCount: r.matchedCount, modifiedCount: r.modifiedCount }
          ]);
          break;
        }
        case "deleteOne":
        case "deleteMany": {
          const r = parsed.method === "deleteOne" ? await coll.deleteOne(parsed.args[0]) : await coll.deleteMany(parsed.args[0]);
          result = ackToResult(`Deleted ${r.deletedCount} document(s)`, [{ deletedCount: r.deletedCount }]);
          break;
        }
        default:
          throw new Error(`Unsupported method: ${parsed.method}. Supported: find, findOne, countDocuments, distinct, aggregate, insertOne, insertMany, updateOne, updateMany, replaceOne, deleteOne, deleteMany, use <db>`);
      }
      result.executionTime = executionTime();
      Logger.getInstance().logSQL(text, result.executionTime);
      return result;
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      Logger.getInstance().logSQL(text, void 0, errMsg);
      throw err;
    }
  }
  /** Split multiple mongosh calls — semicolons are valid inside JSON, so a
   *  line-boundary based split on `db.` / `use ` statements is used. */
  async queryMultiple(text) {
    const blocks = splitMongoStatements(text);
    const results = [];
    for (const block of blocks) {
      if (block.trim()) {
        results.push(await this.query(block));
      }
    }
    return results;
  }
  /**
   * MongoDB cancellation needs the server-side operation id (killOp), which
   * the driver only exposes via currentOp lookups; the query is left to time
   * out server-side instead.
   */
  async cancelQuery() {
  }
  // ── Collection management, transfer, explain (P4) ──
  async createCollection(name) {
    this.ensureConnected();
    await this.db().createCollection(name);
  }
  /** Create an index from a JSON key spec, e.g. `{ "status": 1 }`. */
  async createIndex(collection, keyJson, unique = false) {
    this.ensureConnected();
    let keys;
    try {
      keys = JSON.parse(keyJson);
    } catch {
      throw new Error(`Index key must be JSON, e.g. { "field": 1 }. Got: ${keyJson.slice(0, 60)}`);
    }
    return this.db().collection(collection).createIndex(keys, unique ? { unique: true } : {});
  }
  /** Export documents (optionally filtered) as plain JSON documents. */
  async exportJson(collection, filterJson, limit = 1e3) {
    this.ensureConnected();
    let filter = {};
    if (filterJson?.trim()) {
      try {
        filter = JSON.parse(filterJson);
      } catch {
        throw new Error(`Filter must be JSON, e.g. { "status": "PAID" }. Got: ${filterJson.slice(0, 60)}`);
      }
    }
    return this.db().collection(collection).find(filter).limit(limit).toArray();
  }
  async importJson(collection, docs) {
    this.ensureConnected();
    if (!Array.isArray(docs) || docs.length === 0) {
      return 0;
    }
    const result = await this.db().collection(collection).insertMany(docs);
    return result.insertedCount;
  }
  /** Explain a mongosh read call — `db.<coll>.find({...})` etc. */
  async explainQuery(text) {
    this.ensureConnected();
    const parsed = parseMongoCall(text);
    if (parsed.kind !== "call" || !parsed.collection || !parsed.method) {
      throw new Error('EXPLAIN needs a mongosh call, e.g. db.orders.find({ status: "PAID" }).');
    }
    const coll = this.db(parsed.database || void 0).collection(parsed.collection);
    let cursor;
    switch (parsed.method) {
      case "find":
      case "countDocuments":
        cursor = coll.find(parsed.args[0] ?? {});
        break;
      case "aggregate":
        cursor = coll.aggregate(parsed.args[0]);
        break;
      default:
        throw new Error(`EXPLAIN is not supported for ${parsed.method}. Use find/aggregate.`);
    }
    const plan = await cursor.explain();
    return {
      columns: [{
        name: "plan",
        type: "json",
        normalizedType: "json" /* JSON */,
        nullable: false,
        isPrimaryKey: false,
        isAutoIncrement: false,
        defaultValue: null,
        rawType: "json"
      }],
      rows: [[JSON.stringify(plan, null, 2)]],
      affectedRows: 0,
      executionTime: 0,
      truncated: false,
      messages: []
    };
  }
  /**
   * Extra mongosh methods beyond the structured subset, gated by
   * `sqlens.mongo.allowShellEval` (never an arbitrary JS evaluator — only the
   * whitelist below is translated to driver calls).
   */
  async evalShell(text) {
    this.ensureConnected();
    if (!driverSetting("mongo.allowShellEval", false)) {
      throw new Error('Full mongosh passthrough is disabled. Set "sqlens.mongo.allowShellEval" to true to enable the extended method whitelist.');
    }
    const match = text.trim().match(/^db\.([\w$.-]+)\.(\w+)\(([\s\S]*)\)$/);
    if (!match) {
      throw new Error("Passthrough expects `db.<collection>.<method>(...)`.");
    }
    const [, collection, method, rawArgs] = match;
    const coll = this.db().collection(collection);
    const rows = [];
    let columns = ["result"];
    switch (method.toLowerCase()) {
      case "stats": {
        const stats = await coll.aggregate([{ $collStats: { storageStats: {} } }]).toArray();
        columns = ["stats"];
        rows.push([JSON.stringify(stats[0] ?? {}, null, 2)]);
        break;
      }
      case "listindexes":
      case "indexes": {
        const indexes = await coll.listIndexes().toArray();
        columns = ["indexes"];
        rows.push([JSON.stringify(indexes, null, 2)]);
        break;
      }
      case "validate": {
        const validated = await this.db().command({ validate: collection });
        columns = ["validate"];
        rows.push([JSON.stringify(validated, null, 2)]);
        break;
      }
      case "drop": {
        await coll.drop();
        rows.push(["collection dropped"]);
        break;
      }
      case "renamecollection": {
        const target = JSON.parse(rawArgs.replace(/([{,]\s*)([A-Za-z_$][\w$]*)(\s*:)/g, '$1"$2"$3').replace(/'/g, '"') || "{}");
        await this.db().renameCollection(collection, String(target.to ?? ""), { dropTarget: false });
        rows.push([`renamed to ${target.to ?? "?"}`]);
        break;
      }
      default:
        throw new Error(`Method "${method}" is not in the passthrough whitelist (stats, listIndexes, validate, drop, renameCollection).`);
    }
    const columnHeaders = columns.map((name) => ({
      name,
      type: "json",
      normalizedType: "json" /* JSON */,
      nullable: false,
      isPrimaryKey: false,
      isAutoIncrement: false,
      defaultValue: null,
      rawType: "json"
    }));
    return {
      columns: columnHeaders,
      rows,
      affectedRows: 0,
      executionTime: 0,
      truncated: false,
      messages: []
    };
  }
  // ── Schema introspection ──
  async getDatabases() {
    this.ensureConnected();
    const res = await this.client.db("admin").command({ listDatabases: 1 });
    return (res.databases || []).map((d) => ({ name: d.name }));
  }
  async getSchemas() {
    return [];
  }
  /** Fast collection name listing for progressive tree loading. */
  async getTableNames(schema) {
    this.ensureConnected();
    const collections = await this.db(schema || void 0).listCollections().toArray();
    return collections.map((coll) => ({
      name: coll.name,
      type: coll.type === "view" ? "view" : "table"
    }));
  }
  async getTables(schema) {
    this.ensureConnected();
    const db = this.db(schema || void 0);
    const collections = await db.listCollections().toArray();
    return Promise.all(collections.map(async (coll) => {
      let rowCount;
      if (coll.type !== "view") {
        try {
          const stats = await db.collection(coll.name).aggregate([{ $collStats: { count: {} } }]).toArray();
          rowCount = stats[0]?.count;
        } catch {
          rowCount = void 0;
        }
      }
      return {
        name: coll.name,
        schema: schema || this.currentDb,
        type: coll.type === "view" ? "view" : "table",
        engine: coll.type === "view" ? "view" : "collection",
        rowCount
      };
    }));
  }
  /**
   * Sample documents and derive the field union (dot paths) with types —
   * MongoDB has no fixed schema.
   */
  async getColumns(collection, schema) {
    this.ensureConnected();
    const sampleSize = driverSettingOrOption("mongo.sampleSize", this._config?.options?.sampleSize, 100);
    const docs = await this.db(schema || void 0).collection(collection).find({}).limit(sampleSize).toArray();
    const fieldTypes = /* @__PURE__ */ new Map();
    for (const doc of docs) {
      collectFieldTypes(doc, "", fieldTypes);
    }
    return [...fieldTypes.entries()].map(([name, type], i) => ({
      name,
      type,
      normalizedType: bsonTypeNameToNormalized(type),
      nullable: true,
      defaultValue: null,
      isPrimaryKey: name === "_id",
      isAutoIncrement: false,
      isUnique: false,
      ordinalPosition: i + 1
    }));
  }
  async getIndexes(collection, schema) {
    this.ensureConnected();
    const indexes = await this.db(schema || void 0).collection(collection).listIndexes().toArray();
    return indexes.map((idx) => ({
      name: idx.name || "",
      columns: Object.keys(idx.key || {}),
      unique: !!idx.unique,
      type: "index"
    }));
  }
  async getForeignKeys(_table, _schema) {
    return [];
  }
  async getPrimaryKey(_table, _schema) {
    return ["_id"];
  }
  // ── Database operations ──
  async switchDatabase(database) {
    this.ensureConnected();
    this.currentDb = database;
  }
  async getServerInfo() {
    this.ensureConnected();
    const build = await this.client.db("admin").command({ buildInfo: 1 });
    const host = await this.client.db("admin").command({ hostInfo: 1 }).catch(() => null);
    return {
      version: build.version || "unknown",
      platform: host ? String(host.system?.osName ?? "") || void 0 : void 0
    };
  }
  async getCurrentDatabase() {
    return this.currentDb;
  }
  async getCurrentSchema() {
    return void 0;
  }
  escapeIdentifier(name) {
    return name;
  }
  escapeValue(value) {
    return JSON.stringify(value);
  }
  // ── Private helpers ──
  buildUri(config) {
    const explicit = typeof config.options?.connectionString === "string" ? config.options.connectionString.trim() : "";
    if (explicit) {
      return explicit;
    }
    if (config.host.startsWith("mongodb://") || config.host.startsWith("mongodb+srv://")) {
      return config.host;
    }
    const auth = config.username ? `${encodeURIComponent(config.username)}:${encodeURIComponent(config.password || "")}@` : "";
    const authSource = config.options?.authSource ? `/?authSource=${config.options.authSource}` : "/?authSource=admin";
    return `mongodb://${auth}${config.host}:${config.port}${authSource}`;
  }
  db(name) {
    return this.client.db(name || this.currentDb);
  }
};
function toMongoId(value) {
  if (typeof value === "string" && /^[0-9a-fA-F]{24}$/.test(value)) {
    try {
      return new ObjectId(value);
    } catch {
      return value;
    }
  }
  return value;
}
function docsToResult(docs) {
  const rows = docs.map((doc) => {
    const flat = flattenDoc(doc);
    return { _id: doc?._id?.toString(), ...flat };
  });
  const names = [];
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      if (!names.includes(key)) {
        names.push(key);
      }
    }
  }
  const columns = names.map((name) => {
    const sample = rows.find((row) => row[name] !== null && row[name] !== void 0)?.[name];
    const t = typeof sample;
    return {
      name,
      type: name === "_id" ? "objectId" : t,
      normalizedType: inferNormalizedType2(sample),
      nullable: true,
      isPrimaryKey: name === "_id",
      isAutoIncrement: false,
      defaultValue: null,
      rawType: t
    };
  });
  return {
    columns,
    rows: rows.map((row) => names.map((name) => row[name] ?? null)),
    affectedRows: 0,
    executionTime: 0,
    truncated: false,
    messages: []
  };
}
function ackToResult(message, row) {
  const names = Object.keys(row[0] || {});
  return {
    columns: [
      { name: "result", type: "string", normalizedType: "string" /* String */, nullable: false, isPrimaryKey: false, isAutoIncrement: false, defaultValue: null, rawType: "string" },
      ...names.map((name) => ({
        name,
        type: "number",
        normalizedType: "integer" /* Integer */,
        nullable: true,
        isPrimaryKey: false,
        isAutoIncrement: false,
        defaultValue: null,
        rawType: "number"
      }))
    ],
    rows: row.map((r) => [message, ...names.map((n) => r[n])]),
    affectedRows: 0,
    executionTime: 0,
    truncated: false,
    messages: [message]
  };
}
function flattenDoc(obj, prefix = "", depth = 0) {
  const out = {};
  for (const [key, value] of Object.entries(obj)) {
    const path5 = prefix ? `${prefix}.${key}` : key;
    if (key === "_id") {
      out[path5] = bsonToGrid(value);
      continue;
    }
    if (value !== null && typeof value === "object" && !Array.isArray(value) && !isBsonValue(value) && depth < 5) {
      Object.assign(out, flattenDoc(value, path5, depth + 1));
    } else {
      out[path5] = bsonToGrid(value);
    }
  }
  return out;
}
function isBsonValue(value) {
  return value instanceof ObjectId || value instanceof Date || "toHexString" in value;
}
function bsonToGrid(value) {
  if (value === null || value === void 0) {
    return null;
  }
  if (value instanceof ObjectId) {
    return value.toHexString();
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === "object") {
    if (Array.isArray(value)) {
      return capPreview(JSON.stringify(value.map(bsonToGrid)));
    }
    if (typeof value.toString === "function" && value.constructor?.name !== "Object") {
      const s = value.toString();
      return s === "[object Object]" ? capPreview(JSON.stringify(value)) : s;
    }
    return capPreview(JSON.stringify(value));
  }
  if (typeof value === "string") {
    return capPreview(value);
  }
  return value;
}
function capPreview(text) {
  const max = driverSetting("mongo.maxValuePreview", 512);
  if (Buffer.byteLength(text, "utf8") <= max) {
    return text;
  }
  const buf = Buffer.from(text, "utf8").subarray(0, max);
  let end = buf.length;
  while (end > 0 && (buf[end] & 192) === 128) {
    end--;
  }
  return `${buf.subarray(0, end).toString("utf8")}\u2026 [truncated]`;
}
function collectFieldTypes(value, prefix, out) {
  if (value === null || typeof value !== "object") {
    if (prefix) {
      out.set(prefix, typeof value === "object" ? "null" : typeof value);
    }
    return;
  }
  if (value instanceof ObjectId) {
    out.set(prefix, "objectId");
    return;
  }
  if (value instanceof Date) {
    out.set(prefix, "date");
    return;
  }
  if (Array.isArray(value)) {
    out.set(prefix, "array");
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    collectFieldTypes(child, prefix ? `${prefix}.${key}` : key, out);
  }
}
function bsonTypeNameToNormalized(type) {
  switch (type) {
    case "objectId":
      return "uuid" /* UUID */;
    case "date":
      return "datetime" /* DateTime */;
    case "number":
      return "integer" /* Integer */;
    case "boolean":
      return "boolean" /* Boolean */;
    case "array":
      return "array" /* Array */;
    case "object":
      return "json" /* JSON */;
    default:
      return "string" /* String */;
  }
}
function inferNormalizedType2(value) {
  if (typeof value === "number") {
    return Number.isInteger(value) ? "integer" /* Integer */ : "float" /* Float */;
  }
  if (typeof value === "boolean") {
    return "boolean" /* Boolean */;
  }
  return "string" /* String */;
}
var SUPPORTED_CHAIN = /* @__PURE__ */ new Set(["sort", "skip", "limit"]);
var SUPPORTED_METHODS = /* @__PURE__ */ new Set([
  "find",
  "findOne",
  "countDocuments",
  "distinct",
  "aggregate",
  "insertOne",
  "insertMany",
  "updateOne",
  "updateMany",
  "replaceOne",
  "deleteOne",
  "deleteMany"
]);
function parseMongoCall(text) {
  const trimmed = text.trim().replace(/;\s*$/, "");
  const useMatch = trimmed.match(/^use\s+(\S+)$/i);
  if (useMatch) {
    return { kind: "use", database: useMatch[1], args: [], chain: {} };
  }
  const callMatch = trimmed.match(/^db\s*\.\s*([A-Za-z0-9_$-]+)\s*\.\s*([A-Za-z0-9_$]+)\s*\(/);
  if (!callMatch) {
    throw new Error("Cannot parse command. Expected `db.<collection>.<method>(...)` or `use <db>`.");
  }
  const collection = callMatch[1];
  const method = callMatch[2];
  if (!SUPPORTED_METHODS.has(method)) {
    throw new Error(`Unsupported method: ${method}. Supported: ${[...SUPPORTED_METHODS].join(", ")}`);
  }
  const argsStart = callMatch.index + callMatch[0].length - 1;
  const { content: argsText, end } = extractBalanced(trimmed, argsStart);
  const args = splitTopLevel(argsText).map(parseArg).filter((a) => a !== void 0);
  const chain = {};
  let pos = end;
  while (pos < trimmed.length) {
    const chainMatch = trimmed.slice(pos).match(/^\s*\.\s*([A-Za-z0-9_$]+)\s*\(/);
    if (!chainMatch) {
      break;
    }
    const helper = chainMatch[1];
    if (!SUPPORTED_CHAIN.has(helper)) {
      throw new Error(`Unsupported chained helper: .${helper}(). Supported: ${[...SUPPORTED_CHAIN].join(", ")}`);
    }
    const helperStart = pos + chainMatch.index + chainMatch[0].length - 1;
    const helperBody = extractBalanced(trimmed, helperStart);
    const helperArgs = splitTopLevel(helperBody.content).map(parseArg);
    if (helper === "sort") {
      chain.sort = helperArgs[0];
    }
    if (helper === "skip") {
      chain.skip = Number(helperArgs[0]) || 0;
    }
    if (helper === "limit") {
      chain.limit = Number(helperArgs[0]) || 0;
    }
    pos = helperBody.end;
  }
  return { kind: "call", collection, method, args, chain };
}
function extractBalanced(text, openIndex) {
  let depth = 0;
  let inString = null;
  for (let i = openIndex; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (ch === "\\") {
        i++;
        continue;
      }
      if (ch === inString) {
        inString = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      inString = ch;
      continue;
    }
    if (ch === "(" || ch === "{" || ch === "[") {
      depth++;
    }
    if (ch === ")" || ch === "}" || ch === "]") {
      depth--;
      if (depth === 0) {
        return { content: text.slice(openIndex + 1, i), end: i + 1 };
      }
    }
  }
  throw new Error("Unbalanced parentheses in command.");
}
function splitTopLevel(text) {
  const parts = [];
  let depth = 0;
  let inString = null;
  let current = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      current += ch;
      if (ch === "\\") {
        current += text[++i] ?? "";
        continue;
      }
      if (ch === inString) {
        inString = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      inString = ch;
      current += ch;
      continue;
    }
    if (ch === "(" || ch === "{" || ch === "[") {
      depth++;
    }
    if (ch === ")" || ch === "}" || ch === "]") {
      depth--;
    }
    if (ch === "," && depth === 0) {
      parts.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  if (current.trim()) {
    parts.push(current);
  }
  return parts.map((p) => p.trim()).filter(Boolean);
}
function parseArg(text) {
  if (!text) {
    return void 0;
  }
  const bson = [];
  let normalized = normalizeJsLiteral(text);
  normalized = normalized.replace(
    /ObjectId\(\s*(['"])([^'"]*)\1\s*\)|ISODate\(\s*(['"])([^'"]*)\3\s*\)|new Date\(\s*(['"])([^'"]*)\5\s*\)/g,
    (_m, _q1, oid, _q2, iso1, _q3, iso2) => {
      const index = bson.length;
      if (oid !== void 0) {
        bson.push(new ObjectId(oid));
      } else {
        bson.push(new Date(iso1 ?? iso2));
      }
      return `"__BSON_${index}__"`;
    }
  );
  let parsed;
  try {
    parsed = JSON.parse(normalized);
  } catch {
    throw new Error(`Cannot parse argument as JSON: ${text.slice(0, 80)}${text.length > 80 ? "\u2026" : ""}`);
  }
  return restoreBson(parsed, bson);
}
function normalizeJsLiteral(text) {
  let out = "";
  let inString = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (inString) {
      if (ch === "\\") {
        out += ch + (next ?? "");
        i++;
        continue;
      }
      if (ch === inString) {
        inString = null;
        out += '"';
        continue;
      }
      if (inString === "'" && ch === '"') {
        out += '\\"';
        continue;
      }
      out += ch;
      continue;
    }
    if (ch === "'") {
      inString = "'";
      out += '"';
      continue;
    }
    if (ch === '"') {
      inString = '"';
      out += ch;
      continue;
    }
    if (ch === "/" && next === "/") {
      while (i < text.length && text[i] !== "\n") {
        i++;
      }
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) {
        i++;
      }
      i++;
      continue;
    }
    out += ch;
  }
  out = out.replace(/([{,]\s*)([A-Za-z_$][\w$]*)(\s*:)/g, '$1"$2"$3');
  out = out.replace(/,(\s*[}\]])/g, "$1");
  return out;
}
function restoreBson(value, bson) {
  if (typeof value === "string") {
    const m = value.match(/^__BSON_(\d+)__$/);
    if (m) {
      return bson[Number(m[1])];
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((v) => restoreBson(v, bson));
  }
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = restoreBson(v, bson);
    }
    return out;
  }
  return value;
}
function splitMongoStatements(text) {
  const blocks = [];
  let current = [];
  let depth = 0;
  for (const line of text.split("\n")) {
    const startsStatement = depth === 0 && /^\s*(db\s*\.|use\s)/.test(line) && current.length > 0;
    if (startsStatement) {
      blocks.push(current.join("\n"));
      current = [];
    }
    current.push(line);
    for (const ch of line) {
      if (ch === "{" || ch === "[") {
        depth++;
      }
      if (ch === "}" || ch === "]") {
        depth = Math.max(0, depth - 1);
      }
    }
  }
  if (current.length > 0) {
    blocks.push(current.join("\n"));
  }
  return blocks;
}

// daemon/src/core/drivers/MSSQLDriver.ts
import * as mssql from "mssql";
import { spawn } from "child_process";
var MSSQLDriver = class extends BaseDriver {
  driverType = "mssql";
  pool = null;
  currentDb = "";
  /** Primary key per `schema.table`, captured by getPrimaryKey for paging. */
  pkCache = /* @__PURE__ */ new Map();
  /** In-flight request, cancellable through tedious. */
  activeRequest;
  async connect(config) {
    try {
      this.pool = await new mssql.ConnectionPool(this.buildPoolConfig(config)).connect();
    } catch (err) {
      this.pool = null;
      throw err;
    }
    this.currentDb = config.database || "master";
    this._config = config;
    this._isConnected = true;
  }
  async disconnect() {
    if (this.pool) {
      await this.pool.close().catch(() => {
      });
      this.pool = null;
    }
    this._isConnected = false;
    this._config = null;
  }
  async testConnection(config) {
    let testPool = null;
    try {
      testPool = await new mssql.ConnectionPool({
        ...this.buildPoolConfig(config),
        requestTimeout: 1e4
      }).connect();
      const res = await testPool.request().query("SELECT @@VERSION AS v");
      const version = res.recordset?.[0]?.v?.split("\n")[0] || "unknown";
      return {
        success: true,
        message: `Connected to SQL Server ${version}`,
        serverInfo: { version }
      };
    } catch (err) {
      return {
        success: false,
        message: err instanceof Error ? err.message : String(err)
      };
    } finally {
      if (testPool) {
        await testPool.close().catch(() => {
        });
      }
    }
  }
  async query(sql, _params) {
    this.ensureConnected();
    const start = performance.now();
    const request = this.pool.request();
    this.activeRequest = request;
    try {
      const res = await request.query(sql);
      const executionTime = Math.round(performance.now() - start);
      Logger.getInstance().logSQL(sql, executionTime);
      const recordset = res.recordset;
      if (!recordset || recordset.length === 0) {
        return {
          columns: [],
          rows: [],
          affectedRows: res.rowsAffected?.reduce((a, b) => a + b, 0) ?? 0,
          executionTime,
          truncated: false,
          messages: res.rowsAffected?.length ? [`${res.rowsAffected.length} result set(s), ${res.rowsAffected.reduce((a, b) => a + b, 0)} row(s) affected`] : []
        };
      }
      const meta = res.recordset.columns;
      const ordered = meta ? Object.values(meta).sort((a, b) => a.index - b.index) : null;
      const columns = ordered ? ordered.map((col) => {
        const declaration = col.type?.declaration || col.type?.name || "unknown";
        const base = declaration.split(/[\s(]/)[0].toLowerCase();
        return {
          name: col.name || `column${col.index + 1}`,
          type: declaration,
          normalizedType: normalizeSqlType(base),
          nullable: true,
          isPrimaryKey: false,
          isAutoIncrement: false,
          defaultValue: null,
          rawType: declaration
        };
      }) : Object.entries(recordset[0]).map(([name, value]) => ({
        name,
        type: typeof value === "number" ? "number" : typeof value === "boolean" ? "boolean" : typeof value === "object" && value instanceof Date ? "datetime" : "string",
        normalizedType: inferNormalizedType3(value),
        nullable: true,
        isPrimaryKey: false,
        isAutoIncrement: false,
        defaultValue: null,
        rawType: value === null || value === void 0 ? "unknown" : value instanceof Date ? "datetime" : typeof value
      }));
      const mainRows = recordset.map((row) => columns.map((col) => normalizeCell(row[col.name])));
      const extraSets = [];
      const recordsets = res.recordsets || [];
      for (let i = 1; i < recordsets.length; i++) {
        const set = recordsets[i];
        const setColumns = set.columns ? Object.values(set.columns).sort((a, b) => a.index - b.index).map((col) => {
          const declaration = col.type?.declaration || col.type?.name || "unknown";
          const base = declaration.split(/[\s(]/)[0].toLowerCase();
          return {
            name: col.name || `column${col.index + 1}`,
            type: declaration,
            normalizedType: normalizeSqlType(base),
            nullable: true,
            isPrimaryKey: false,
            isAutoIncrement: false,
            defaultValue: null,
            rawType: declaration
          };
        }) : columns;
        extraSets.push({
          columns: setColumns,
          rows: set.map((row) => setColumns.map((col) => normalizeCell(row[col.name])))
        });
      }
      return {
        columns,
        rows: mainRows,
        affectedRows: 0,
        executionTime,
        truncated: false,
        messages: extraSets.length > 0 ? [`${extraSets.length + 1} result sets returned \u2014 see the additional tabs.`] : [],
        ...extraSets.length > 0 ? { resultSets: extraSets } : {}
      };
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      Logger.getInstance().logSQL(sql, void 0, errMsg);
      throw err;
    } finally {
      this.activeRequest = void 0;
    }
  }
  /**
   * Split on `GO` batch separators (a client-side keyword on its own line)
   * first, then on semicolons — GO must not leak into the server.
   */
  async queryMultiple(sql) {
    const results = [];
    for (const batch of splitBatches(sql)) {
      results.push(...await super.queryMultiple(batch));
    }
    return results;
  }
  /** Cancel the running request (tedious supports out-of-band cancellation). */
  async cancelQuery() {
    try {
      this.activeRequest?.cancel();
    } catch {
    }
  }
  // ── Schema introspection ──
  async getDatabases() {
    this.ensureConnected();
    const res = await this.query(
      `SELECT name FROM sys.databases WHERE state_desc = 'ONLINE' ORDER BY name`
    );
    return res.rows.map((row) => ({ name: row[0] }));
  }
  async getSchemas() {
    this.ensureConnected();
    const res = await this.query(`
      SELECT name FROM sys.schemas
      WHERE name NOT IN ('guest', 'INFORMATION_SCHEMA', 'sys',
                         'db_accessadmin', 'db_backupoperator', 'db_datareader',
                         'db_datawriter', 'db_ddladmin', 'db_denydatareader',
                         'db_denydatawriter', 'db_owner', 'db_securityadmin')
      ORDER BY name
    `);
    return res.rows.map((row) => ({ name: row[0], isDefault: row[0] === "dbo" }));
  }
  /**
   * High-speed table export through the SQL Server `bcp` utility (P4). Throws
   * with an actionable message when the command-line tools are not installed.
   */
  async exportBcp(table, filePath, schema) {
    this.ensureConnected();
    const cfg = this._config;
    const target = `${this.escapeIdentifier(schema || "dbo")}.${this.escapeIdentifier(table)}`;
    const args = [
      `SELECT * FROM ${target}`,
      "queryout",
      filePath,
      "-S",
      `${cfg.host},${cfg.port || 1433}`,
      "-U",
      cfg.username,
      "-P",
      cfg.password || "",
      "-c",
      "-t",
      "	",
      "-r",
      "\n"
    ];
    if (driverSettingOrOption("mssql.trustServerCertificate", cfg.options?.trustServerCertificate, false)) {
      args.push("-C");
    }
    await new Promise((resolve2, reject) => {
      const child = spawn("bcp", args, { windowsHide: true });
      let stderr = "";
      child.stderr.on("data", (chunk) => {
        stderr += chunk.toString();
      });
      child.on("error", (err) => {
        reject(new Error(err.code === "ENOENT" ? "bcp was not found on PATH. Install the SQL Server command-line tools (mssql-tools) to use high-speed export." : `bcp failed to start: ${err.message}`));
      });
      child.on("close", (code) => {
        if (code === 0) {
          resolve2();
        } else {
          reject(new Error(`bcp exited with code ${code}: ${stderr.trim().slice(0, 300) || "unknown error"}`));
        }
      });
    });
  }
  /**
   * Load one grid page. OFFSET/FETCH requires ORDER BY, so the primary key is
   * used when it can be resolved, otherwise `(SELECT NULL)` keeps the query
   * valid (page order is then not guaranteed).
   */
  pageQuery(table, limit, schema, offset = 0) {
    const sch = schema || "dbo";
    const target = `${this.escapeIdentifier(sch)}.${this.escapeIdentifier(table)}`;
    const order = this.cachedOrderBy(table, sch) ?? "ORDER BY (SELECT NULL)";
    return `SELECT * FROM ${target} ${order} OFFSET ${offset} ROWS FETCH NEXT ${limit} ROWS ONLY`;
  }
  /** Primary-key ORDER BY captured during introspection, if any. */
  cachedOrderBy(table, schema) {
    const pk = this.pkCache?.get(`${schema}.${table}`);
    return pk && pk.length > 0 ? `ORDER BY ${pk.map((c) => this.escapeIdentifier(c)).join(", ")}` : void 0;
  }
  /**
   * Run a statement with SET STATISTICS PROFILE ON so the plan/profile rows
   * come back as a result set (P4 EXPLAIN).
   */
  async explainQuery(sql) {
    this.ensureConnected();
    const stmt = sql.trim().replace(/;\s*$/, "");
    return this.query(`SET STATISTICS PROFILE ON;
${stmt}`);
  }
  /**
   * Fast name listing for progressive tree loading (sys catalog only — the
   * dm_db_partition_stats / extended-properties hydration happens after).
   */
  async getTableNames(schema) {
    this.ensureConnected();
    const sch = schema || "dbo";
    const res = await this.query(`
      SELECT t.name, 0 AS is_view FROM sys.tables t
      JOIN sys.schemas s ON s.schema_id = t.schema_id AND s.name = ${this.escapeValue(sch)}
      UNION ALL
      SELECT v.name, 1 AS is_view FROM sys.views v
      JOIN sys.schemas s ON s.schema_id = v.schema_id AND s.name = ${this.escapeValue(sch)}
      ORDER BY 1
    `);
    return res.rows.map((row) => ({
      name: row[0],
      type: Number(row[1]) === 1 ? "view" : "table"
    }));
  }
  async getTables(schema) {
    this.ensureConnected();
    const sch = schema || "dbo";
    const res = await this.query(`
      SELECT
        t.name AS name,
        CASE WHEN t.is_view = 1 THEN 'view' ELSE 'table' END AS kind,
        ISNULL(p.row_count, 0) AS row_count,
        ISNULL(p.reserved_kb * 1024, 0) AS size_bytes,
        ISNULL(ep.value, '') AS comment
      FROM (
        SELECT name, 0 AS is_view, object_id, schema_id FROM sys.tables
        UNION ALL
        SELECT name, 1 AS is_view, object_id, schema_id FROM sys.views
      ) t
      JOIN sys.schemas s ON s.schema_id = t.schema_id AND s.name = ${this.escapeValue(sch)}
      LEFT JOIN (
        SELECT object_id,
               SUM(row_count) AS row_count,
               SUM(reserved_page_count) * 8 AS reserved_kb
        FROM sys.dm_db_partition_stats
        WHERE index_id IN (0, 1)
        GROUP BY object_id
      ) p ON p.object_id = t.object_id
      LEFT JOIN sys.extended_properties ep
        ON ep.major_id = t.object_id AND ep.minor_id = 0 AND ep.name = 'MS_Description'
      ORDER BY t.name
    `);
    return res.rows.map((row) => ({
      name: row[0],
      schema: sch,
      type: row[1] === "view" ? "view" : "table",
      engine: void 0,
      rowCount: Number(row[2]) || void 0,
      dataSize: Number(row[3]) || void 0,
      comment: row[4] || void 0
    }));
  }
  async getColumns(table, schema) {
    this.ensureConnected();
    const sch = schema || "dbo";
    const res = await this.query(`
      SELECT
        c.name,
        ty.name AS type_name,
        c.is_nullable,
        dc.definition,
        c.is_identity,
        c.precision,
        c.scale,
        c.max_length,
        ep.value AS comment,
        c.column_id
      FROM sys.columns c
      JOIN sys.tables t ON t.object_id = c.object_id
      JOIN sys.schemas s ON s.schema_id = t.schema_id AND s.name = ${this.escapeValue(sch)}
      JOIN sys.types ty ON ty.user_type_id = c.user_type_id
      LEFT JOIN sys.default_constraints dc ON dc.parent_object_id = c.object_id AND dc.parent_column_id = c.column_id
      LEFT JOIN sys.extended_properties ep ON ep.major_id = c.object_id AND ep.minor_id = c.column_id AND ep.name = 'MS_Description'
      WHERE t.name = ${this.escapeValue(table)}
      ORDER BY c.column_id
    `);
    return res.rows.map((row) => ({
      name: row[0],
      type: row[1],
      normalizedType: normalizeSqlType(row[1]),
      nullable: row[2] === true,
      defaultValue: row[3] ?? null,
      isPrimaryKey: false,
      isAutoIncrement: row[4] === true,
      isUnique: false,
      precision: row[5] === null || row[5] === void 0 ? void 0 : Number(row[5]),
      scale: row[6] === null || row[6] === void 0 ? void 0 : Number(row[6]),
      maxLength: row[7] === null || row[7] === void 0 ? void 0 : Number(row[7]),
      comment: row[8] || void 0,
      ordinalPosition: Number(row[9]) || 0
    }));
  }
  async getIndexes(table, schema) {
    this.ensureConnected();
    const sch = schema || "dbo";
    const res = await this.query(`
      SELECT
        i.name,
        i.is_unique,
        i.type_desc,
        STUFF((
          SELECT ',' + c.name
          FROM sys.index_columns ic
          JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
          WHERE ic.object_id = i.object_id AND ic.index_id = i.index_id AND ic.is_included_column = 0
          ORDER BY ic.key_ordinal
          FOR XML PATH('')
        ), 1, 1, '') AS columns
      FROM sys.indexes i
      JOIN sys.tables t ON t.object_id = i.object_id
      JOIN sys.schemas s ON s.schema_id = t.schema_id AND s.name = ${this.escapeValue(sch)}
      WHERE t.name = ${this.escapeValue(table)} AND i.name IS NOT NULL
      ORDER BY i.index_id
    `);
    return res.rows.map((row) => ({
      name: row[0],
      columns: (row[3] || "").split(",").filter(Boolean),
      unique: row[1] === true,
      type: row[2] || "INDEX"
    }));
  }
  async getForeignKeys(table, schema) {
    this.ensureConnected();
    const sch = schema || "dbo";
    const res = await this.query(`
      SELECT
        fk.name,
        STUFF((
          SELECT ',' + pc.name
          FROM sys.foreign_key_columns fkc
          JOIN sys.columns pc ON pc.object_id = fkc.parent_object_id AND pc.column_id = fkc.parent_column_id
          WHERE fkc.constraint_object_id = fk.object_id
          ORDER BY fkc.constraint_column_id
          FOR XML PATH('')
        ), 1, 1, '') AS columns,
        OBJECT_NAME(fk.referenced_object_id) AS ref_table,
        STUFF((
          SELECT ',' + rc.name
          FROM sys.foreign_key_columns fkc
          JOIN sys.columns rc ON rc.object_id = fkc.referenced_object_id AND rc.column_id = fkc.referenced_column_id
          WHERE fkc.constraint_object_id = fk.object_id
          ORDER BY fkc.constraint_column_id
          FOR XML PATH('')
        ), 1, 1, '') AS ref_columns
      FROM sys.foreign_keys fk
      JOIN sys.tables t ON t.object_id = fk.parent_object_id
      JOIN sys.schemas s ON s.schema_id = t.schema_id AND s.name = ${this.escapeValue(sch)}
      WHERE t.name = ${this.escapeValue(table)}
      ORDER BY fk.name
    `);
    return res.rows.map((row) => ({
      name: row[0],
      columns: (row[1] || "").split(",").filter(Boolean),
      referencedTable: row[2],
      referencedColumns: (row[3] || "").split(",").filter(Boolean),
      onDelete: "",
      onUpdate: ""
    }));
  }
  async getPrimaryKey(table, schema) {
    this.ensureConnected();
    const sch = schema || "dbo";
    const res = await this.query(`
      SELECT c.name
      FROM sys.key_constraints kc
      JOIN sys.index_columns ic ON ic.object_id = kc.parent_object_id AND ic.index_id = kc.unique_index_id
      JOIN sys.columns c ON c.object_id = kc.parent_object_id AND c.column_id = ic.column_id
      JOIN sys.tables t ON t.object_id = kc.parent_object_id
      JOIN sys.schemas s ON s.schema_id = t.schema_id AND s.name = ${this.escapeValue(sch)}
      WHERE kc.type = 'PK' AND t.name = ${this.escapeValue(table)}
      ORDER BY ic.key_ordinal
    `);
    const columns = res.rows.map((row) => row[0]);
    if (columns.length > 0) {
      this.pkCache.set(`${sch}.${table}`, columns);
    }
    return columns;
  }
  // ── Database operations ──
  async switchDatabase(database) {
    this.ensureConnected();
    await this.query(`USE ${this.escapeIdentifier(database)}`);
    this.currentDb = database;
  }
  async getServerInfo() {
    this.ensureConnected();
    const res = await this.query(`
      SELECT
        @@VERSION AS v,
        CAST(SERVERPROPERTY('ProductLevel') AS NVARCHAR(64)) AS level,
        (SELECT COUNT(*) FROM sys.dm_exec_sessions WHERE is_user_process = 1) AS sessions
    `);
    const row = res.rows[0];
    return {
      version: (row?.[0] || "").split("\n")[0] || "unknown",
      platform: row?.[1] || void 0,
      currentConnections: row?.[2] === null || row?.[2] === void 0 ? void 0 : Number(row[2])
    };
  }
  async getCurrentDatabase() {
    if (!this._isConnected) {
      return "";
    }
    const res = await this.query("SELECT DB_NAME()");
    return res.rows[0]?.[0] || "";
  }
  async getCurrentSchema() {
    if (!this._isConnected) {
      return void 0;
    }
    const res = await this.query("SELECT SCHEMA_NAME()");
    return res.rows[0]?.[0] || void 0;
  }
  /**
   * T-SQL pagination clause. OFFSET/FETCH requires ORDER BY — the grid is
   * expected to sort by primary key before appending this clause.
   */
  paginationSQL(limit, offset) {
    return `OFFSET ${offset} ROWS FETCH NEXT ${limit} ROWS ONLY`;
  }
  escapeIdentifier(name) {
    return `[${name.replace(/\]/g, "]]")}]`;
  }
  escapeValue(value) {
    if (value === null || value === void 0) {
      return "NULL";
    }
    if (typeof value === "number") {
      return String(value);
    }
    if (typeof value === "boolean") {
      return value ? "1" : "0";
    }
    if (value instanceof Date) {
      return `'${value.toISOString()}'`;
    }
    return `N'${String(value).replace(/'/g, "''")}'`;
  }
  // ── Private helpers ──
  buildPoolConfig(config) {
    const options = {
      encrypt: driverSettingOrOption("mssql.encrypt", config.options?.encrypt, true) !== false,
      trustServerCertificate: driverSettingOrOption("mssql.trustServerCertificate", config.options?.trustServerCertificate, false) === true
    };
    const authType = String(config.options?.authentication ?? "");
    let authentication;
    if (authType === "ntlm") {
      options.domain = String(config.options?.domain ?? "");
      authentication = {
        type: "ntlm",
        options: {
          domain: String(config.options?.domain ?? ""),
          userName: config.username,
          password: config.password || ""
        }
      };
    } else if (authType.startsWith("azure-active-directory")) {
      authentication = {
        type: authType,
        options: {
          clientId: String(config.options?.clientId ?? ""),
          clientSecret: String(config.options?.clientSecret ?? ""),
          tenantId: String(config.options?.tenantId ?? "")
        }
      };
    }
    return {
      server: config.host,
      port: config.port || 1433,
      user: config.username,
      password: config.password || "",
      database: config.database || void 0,
      connectionTimeout: 1e4,
      requestTimeout: driverSettingOrOption("mssql.requestTimeout", config.options?.requestTimeout, 3e4),
      options,
      ...authentication ? { authentication } : {}
    };
  }
};
function splitBatches(sql) {
  return sql.split(/^\s*GO\s*$/gim).map((batch) => batch.trim()).filter(Boolean);
}
function normalizeCell(value) {
  if (value === null || value === void 0) {
    return null;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (Buffer.isBuffer(value)) {
    return `0x${value.toString("hex").slice(0, 256)}`;
  }
  if (typeof value === "object") {
    return JSON.stringify(value);
  }
  return value;
}
function inferNormalizedType3(value) {
  if (typeof value === "number") {
    return Number.isInteger(value) ? "integer" /* Integer */ : "float" /* Float */;
  }
  if (typeof value === "boolean") {
    return "boolean" /* Boolean */;
  }
  if (value instanceof Date) {
    return "datetime" /* DateTime */;
  }
  return "string" /* String */;
}
function normalizeSqlType(typeName) {
  switch (typeName) {
    case "bigint":
    case "int":
    case "smallint":
    case "tinyint":
    case "bit":
      return "integer" /* Integer */;
    case "decimal":
    case "numeric":
    case "money":
    case "smallmoney":
      return "decimal" /* Decimal */;
    case "float":
    case "real":
      return "float" /* Float */;
    case "date":
      return "date" /* Date */;
    case "datetime":
    case "datetime2":
    case "smalldatetime":
    case "datetimeoffset":
      return "datetime" /* DateTime */;
    case "time":
      return "time" /* Time */;
    case "uniqueidentifier":
      return "uuid" /* UUID */;
    case "varbinary":
    case "binary":
    case "image":
    case "timestamp":
      return "binary" /* Binary */;
    case "xml":
      return "json" /* JSON */;
    case "char":
    case "nchar":
    case "varchar":
    case "nvarchar":
    case "text":
    case "ntext":
      return "string" /* String */;
    default:
      return "unknown" /* Unknown */;
  }
}

// daemon/src/core/drivers/RedisDriver.ts
import Redis from "ioredis";

// daemon/src/core/redisCommands.ts
var REDIS_READ = /* @__PURE__ */ new Set([
  "GET",
  "MGET",
  "STRLEN",
  "HGET",
  "HGETALL",
  "HMGET",
  "HLEN",
  "HKEYS",
  "HVALS",
  "LRANGE",
  "LLEN",
  "LINDEX",
  "SMEMBERS",
  "SSCAN",
  "SCARD",
  "SISMEMBER",
  "ZRANGE",
  "ZRANGEBYSCORE",
  "ZSCORE",
  "ZCARD",
  "ZCOUNT",
  "ZRANK",
  "ZREVRANK",
  "SCAN",
  "TYPE",
  "TTL",
  "PTTL",
  "EXISTS",
  "DBSIZE",
  "INFO",
  "PING",
  "MEMORY",
  "RANDOMKEY",
  "OBJECT",
  "GETBIT",
  "BITCOUNT",
  "BITFIELD",
  "HSCAN",
  "LSCAN",
  "ZSCAN",
  "HSTRLEN",
  "GEOHASH",
  "GEOPOS",
  "GEODIST",
  "GEORADIUS",
  "GEORADIUSBYMEMBER",
  "XINFO",
  "XLEN",
  "XRANGE",
  "XREVRANGE"
]);
var REDIS_WRITE = /* @__PURE__ */ new Set([
  "SET",
  "MSET",
  "SETNX",
  "GETSET",
  "SETEX",
  "PSETEX",
  "APPEND",
  "INCR",
  "INCRBY",
  "DECR",
  "DECRBY",
  "INCRBYFLOAT",
  "HSET",
  "HMSET",
  "HDEL",
  "HINCRBY",
  "HINCRBYFLOAT",
  "LPUSH",
  "RPUSH",
  "LPOP",
  "RPOP",
  "LSET",
  "LREM",
  "LTRIM",
  "LINSERT",
  "RPOPLPUSH",
  "SADD",
  "SREM",
  "SMOVE",
  "ZADD",
  "ZINCRBY",
  "ZREM",
  "ZREMRANGEBYRANK",
  "ZREMRANGEBYSCORE",
  "EXPIRE",
  "PEXPIRE",
  "EXPIREAT",
  "PEXPIREAT",
  "PERSIST",
  "RENAME",
  "RENAMENX",
  "UNLINK",
  "DEL",
  "SETBIT",
  "BITOP",
  "GEOADD",
  "XADD",
  "XTRIM",
  "XDEL",
  "XACK",
  "XGROUP",
  "XREADGROUP"
]);
var REDIS_DANGER = /* @__PURE__ */ new Set([
  "FLUSHALL",
  "FLUSHDB",
  "SHUTDOWN",
  "CONFIG",
  "DEBUG",
  "KEYS",
  "MIGRATE",
  "SLAVEOF",
  "REPLICAOF",
  "MONITOR",
  "SUBSCRIBE",
  "PUBLISH",
  "MODULE",
  "SWAPDB",
  "FAILOVER",
  "RESET",
  // Scripts can execute arbitrary commands and bypass the per-command checks.
  "EVAL",
  "EVALSHA",
  "EVAL_RO",
  "EVALSHA_RO",
  "SCRIPT",
  "FUNCTION",
  "FCALL",
  "FCALL_RO"
]);
var REDIS_STATUS_REPLY = /* @__PURE__ */ new Set([
  "SET",
  "SETEX",
  "PSETEX",
  "MSET",
  "MSETNX",
  "RENAME",
  "RESTORE",
  "LSET",
  "LTRIM",
  "HMSET",
  "AUTH",
  "SELECT",
  "QUIT",
  "WATCH",
  "UNWATCH",
  "MULTI",
  "DISCARD",
  "SAVE",
  "BGSAVE",
  "BGREWRITEAOF",
  "XGROUP",
  "PING"
]);
function classifyRedisCommand(line) {
  const trimmed = line.trim();
  if (!trimmed) {
    return "other";
  }
  const cmd = trimmed.split(/\s+/)[0].toUpperCase();
  if (REDIS_DANGER.has(cmd)) {
    return "danger";
  }
  if (REDIS_WRITE.has(cmd)) {
    return "write";
  }
  if (REDIS_READ.has(cmd)) {
    return "read";
  }
  return "write";
}
function splitRedisCommands(text) {
  return text.split("\n").map((l) => l.trim()).filter((l) => l.length > 0 && !l.startsWith("#"));
}

// daemon/src/core/drivers/redisTableEncoding.ts
var REDIS_GROUPS = ["Strings", "Hashes", "Lists", "Sets", "ZSets", "Streams", "Other"];
var GROUP_TO_TYPE = {
  Strings: "string",
  Hashes: "hash",
  Lists: "list",
  Sets: "set",
  ZSets: "zset",
  Streams: "stream",
  Other: "other"
};
function isRedisGroup(name) {
  return REDIS_GROUPS.includes(name);
}
function redisTypeFromGroup(group) {
  return GROUP_TO_TYPE[group];
}
function decodeRedisKeyTable(table) {
  if (!table.startsWith("rk:")) {
    return null;
  }
  try {
    const dec = b64urlDecode(table.slice(3));
    const idx = dec.indexOf("\0");
    if (idx < 0) {
      return null;
    }
    return { type: dec.slice(0, idx), key: dec.slice(idx + 1) };
  } catch {
    return null;
  }
}
function b64urlDecode(s) {
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - s.length % 4);
  const b = s.replace(/-/g, "+").replace(/_/g, "/") + pad;
  return Buffer.from(b, "base64").toString("utf8");
}

// daemon/src/core/drivers/RedisDriver.ts
var RedisDriver = class extends BaseDriver {
  driverType = "redis";
  client = null;
  currentDbIndex = 0;
  // ── Connection lifecycle ──
  async connect(config) {
    const client = this.createClient(config);
    this.client = client;
    const dbIndex = this.parseDbIndex(config.database);
    this.currentDbIndex = dbIndex;
    const mode = config.options?.redisMode;
    if (mode !== "cluster") {
      await this.client.select(dbIndex);
    }
    this._config = config;
    this._isConnected = true;
    Logger.getInstance().logInfo(`[redis] connected to ${config.host}:${config.port} db${dbIndex} (${mode || "standalone"})`);
  }
  async disconnect() {
    if (this.client) {
      const client = this.client;
      this.client = null;
      try {
        await client.quit();
      } catch {
        try {
          await client.disconnect();
        } catch {
        }
      }
    }
    this._isConnected = false;
    this._config = null;
  }
  async testConnection(config) {
    const probe = this.createClient(config, true);
    try {
      const pong = await probe.ping();
      if (pong !== "PONG") {
        return { success: false, message: `Unexpected PING response: ${pong}` };
      }
      const info = await probe.info("server");
      const version = this.parseInfoField(info, "redis_version") || "unknown";
      return {
        success: true,
        message: `Connected: Redis ${version}`,
        serverInfo: { version: `Redis ${version}` }
      };
    } catch (err) {
      return {
        success: false,
        message: err instanceof Error ? err.message : String(err)
      };
    } finally {
      try {
        await probe.quit();
      } catch {
        try {
          await probe.disconnect();
        } catch {
        }
      }
    }
  }
  // ── Query execution ──
  async query(sql, _params) {
    this.ensureConnected();
    const start = performance.now();
    const lines = splitRedisCommands(sql);
    if (lines.length === 0) {
      throw new Error("Empty command");
    }
    let last = null;
    const messages = [];
    for (const line of lines) {
      const res = await this.execLine(line);
      last = res;
      if (res.messages.length) {
        messages.push(...res.messages);
      }
    }
    const result = last;
    result.executionTime = Math.round(performance.now() - start);
    if (messages.length && result.messages.length === 0) {
      result.messages = messages;
    }
    Logger.getInstance().logSQL(`[redis] ${lines.join(" | ")}`, result.executionTime);
    return result;
  }
  /** Redis scripts split by line, not by semicolon. */
  async queryMultiple(sql) {
    this.ensureConnected();
    const lines = splitRedisCommands(sql);
    const results = [];
    for (const line of lines) {
      results.push(await this.execLine(line));
    }
    return results;
  }
  async cancelQuery() {
  }
  // ── Schema introspection ──
  async getDatabases() {
    this.ensureConnected();
    const info = await this.client.config("GET", "databases");
    const raw = Array.isArray(info) ? info[1] : info?.databases;
    const count = parseInt(String(raw ?? "16"), 10) || 16;
    const databases = [];
    for (let i = 0; i < count; i++) {
      databases.push({ name: `db${i}` });
    }
    return databases;
  }
  async getSchemas() {
    return [];
  }
  async getTables(_schema) {
    this.ensureConnected();
    const counts = await this.scanTypeCounts();
    const order = [
      { name: "Strings", key: "string" },
      { name: "Hashes", key: "hash" },
      { name: "Lists", key: "list" },
      { name: "Sets", key: "set" },
      { name: "ZSets", key: "zset" },
      { name: "Streams", key: "stream" },
      { name: "Other", key: "other" }
    ];
    return order.map((g) => ({
      name: g.name,
      type: "table",
      rowCount: counts.get(g.key) ?? 0,
      comment: `Redis ${g.key} keys (approximate, SCAN-based)`
    }));
  }
  /** Columns for a key-type group (the "table"). */
  async getColumns(table, _schema) {
    const fixed = {
      Strings: [this.keyCol(), this.col("value", "string" /* String */, false), this.col("ttl", "integer" /* Integer */, true), this.col("bytes", "integer" /* Integer */, true)],
      Hashes: [this.keyCol(), this.col("field", "string" /* String */, false), this.col("value", "string" /* String */, false), this.col("ttl", "integer" /* Integer */, true)],
      Lists: [this.keyCol(), this.col("index", "integer" /* Integer */, false), this.col("value", "string" /* String */, false), this.col("ttl", "integer" /* Integer */, true)],
      Sets: [this.keyCol(), this.col("member", "string" /* String */, false), this.col("ttl", "integer" /* Integer */, true)],
      ZSets: [this.keyCol(), this.col("member", "string" /* String */, false), this.col("score", "float" /* Float */, false), this.col("ttl", "integer" /* Integer */, true)],
      Streams: [this.keyCol(), this.col("id", "string" /* String */, false), this.col("fields", "json" /* JSON */, false), this.col("ttl", "integer" /* Integer */, true)],
      Other: [this.keyCol(), this.col("type", "string" /* String */, false), this.col("value", "string" /* String */, false), this.col("ttl", "integer" /* Integer */, true)]
    };
    return fixed[table] ?? [this.keyCol(), this.col("value", "string" /* String */, false)];
  }
  async getIndexes() {
    return [];
  }
  async getForeignKeys() {
    return [];
  }
  async getPrimaryKey() {
    return [];
  }
  // ── Database operations ──
  async switchDatabase(database) {
    this.ensureConnected();
    const idx = this.parseDbIndex(database);
    await this.client.select(idx);
    this.currentDbIndex = idx;
  }
  async getServerInfo() {
    this.ensureConnected();
    const info = await this.client.info();
    const version = this.parseInfoField(info, "redis_version") || "unknown";
    const usedMemory = this.parseInfoField(info, "used_memory");
    return {
      version: `Redis ${version}`,
      uptime: this.parseInfoField(info, "uptime_in_seconds") ? parseInt(this.parseInfoField(info, "uptime_in_seconds"), 10) : void 0,
      maxConnections: void 0,
      currentConnections: this.parseInfoField(info, "connected_clients") ? parseInt(this.parseInfoField(info, "connected_clients"), 10) : void 0
    };
  }
  async getCurrentDatabase() {
    return `db${this.currentDbIndex}`;
  }
  async getCurrentSchema() {
    return void 0;
  }
  // ── Utilities ──
  escapeIdentifier(name) {
    return name;
  }
  escapeValue(value) {
    return value === null || value === void 0 ? "" : String(value);
  }
  paginationSQL() {
    return "";
  }
  // ── Redis grid data APIs (SchemaTree + DataGrid) ──
  /**
   * 为通用数据网格生成 Redis 原生读取命令。
   *
   * 单键视图使用官方读取命令，键列表分组使用 SCAN；该命令只供
   * /grid/page 调用，不生成 SQL，也不改变驱动自身的数据读取实现。
   */
  pageQuery(table, limit, _schema, offset = 0) {
    const decoded = decodeRedisKeyTable(table);
    const count = Math.max(1, limit);
    if (decoded) {
      const { type, key } = decoded;
      if (type === "string") {
        return `GET ${key}`;
      }
      if (type === "hash") {
        return `HSCAN ${key} 0 COUNT ${count}`;
      }
      if (type === "list") {
        return `LRANGE ${key} ${offset} ${offset + count - 1}`;
      }
      if (type === "set") {
        return `SMEMBERS ${key}`;
      }
      if (type === "zset") {
        return `ZRANGE ${key} ${offset} ${offset + count - 1} WITHSCORES`;
      }
      if (type === "stream") {
        return `XRANGE ${key} - + COUNT ${count}`;
      }
      return `TYPE ${key}`;
    }
    if (isRedisGroup(table)) {
      return `SCAN ${offset} COUNT ${count}`;
    }
    return `GET ${table}`;
  }
  /** Columns for the key-list grid (group view). */
  getKeyListColumns() {
    const columns = [
      this.header("key", "string" /* String */),
      this.header("type", "string" /* String */),
      this.header("ttl", "integer" /* Integer */),
      this.header("size", "integer" /* Integer */)
    ];
    columns[0].isPrimaryKey = true;
    columns[0].nullable = false;
    return { columns, primaryKey: "key" };
  }
  /** Columns for the entry grid of a single key. */
  getEntryColumns(type) {
    const ttlCol = () => this.header("ttl", "integer" /* Integer */);
    switch (type) {
      case "string":
        return [this.header("key", "string" /* String */), this.header("value", "string" /* String */), ttlCol()];
      case "hash":
        return [this.header("field", "string" /* String */), this.header("value", "string" /* String */), ttlCol()];
      case "list":
        return [this.header("index", "integer" /* Integer */), this.header("value", "string" /* String */), ttlCol()];
      case "set":
        return [this.header("member", "string" /* String */), ttlCol()];
      case "zset":
        return [this.header("member", "string" /* String */), this.header("score", "float" /* Float */), ttlCol()];
      case "stream":
        return [this.header("id", "string" /* String */), this.header("fields", "json" /* JSON */), ttlCol()];
      default:
        return [this.header("key", "string" /* String */), this.header("value", "string" /* String */), ttlCol()];
    }
  }
  /** PK column name for the entry grid of a given type. */
  entryPkColumn(type) {
    switch (type) {
      case "string":
        return "key";
      case "hash":
        return "field";
      case "list":
        return "index";
      case "set":
      case "zset":
        return "member";
      case "stream":
        return "id";
      default:
        return "key";
    }
  }
  /**
   * List keys of a type group (SCAN TYPE, paginated). Returns a QueryResult
   * whose rows are [key, type, ttl, size].
   */
  async getKeyList(group, page = 0, pageSize = 100, filter) {
    this.ensureConnected();
    const redisType = redisTypeFromGroup(group);
    const match = filter && filter.trim() ? filter.trim() : "*";
    const need = page * pageSize + pageSize + 1;
    const seen = /* @__PURE__ */ new Set();
    const keys = [];
    let cursor = "0";
    let guard = 0;
    do {
      const res = redisType && redisType !== "other" ? await this.client.scan(cursor, "MATCH", match, "COUNT", pageSize + 1, "TYPE", redisType) : await this.client.scan(cursor, "MATCH", match, "COUNT", pageSize + 1);
      cursor = res[0];
      for (const k of res[1]) {
        if (!seen.has(k)) {
          seen.add(k);
          keys.push(k);
        }
      }
      guard++;
    } while (cursor !== "0" && keys.length < need && guard < 1e3);
    let filtered = keys;
    if (group === "Other") {
      const pipe2 = this.client.pipeline();
      for (const k of keys) {
        pipe2.type(k);
      }
      const types2 = await pipe2.exec() ?? [];
      const MAIN = /* @__PURE__ */ new Set(["string", "hash", "list", "set", "zset", "stream"]);
      filtered = keys.filter((k, i) => {
        const t = types2[i]?.[1];
        return !!t && !MAIN.has(String(t));
      });
    }
    const start = page * pageSize;
    const pageKeys = filtered.slice(start, start + pageSize + 1);
    const hasMore = filtered.length > start + pageSize;
    const pipe = this.client.pipeline();
    for (const k of pageKeys) {
      pipe.ttl(k);
      pipe.type(k);
      pipe.strlen(k);
    }
    const out = await pipe.exec() ?? [];
    const rows = pageKeys.map((k, i) => {
      const ttl = out[i * 3]?.[1];
      const type = out[i * 3 + 1]?.[1] ?? redisType ?? "unknown";
      const size = out[i * 3 + 2]?.[1];
      return [k, String(type), typeof ttl === "number" ? ttl : -1, typeof size === "number" ? size : 0];
    });
    const { columns } = this.getKeyListColumns();
    return {
      hasMore,
      result: { columns, rows, affectedRows: 0, executionTime: 0, truncated: false, messages: hasMore ? ["SCAN-based approximate pagination"] : [] }
    };
  }
  /** List entries of a single key (entry grid). */
  async getEntryList(type, key, page = 0, pageSize = 100) {
    this.ensureConnected();
    const columns = this.getEntryColumns(type);
    const ttl = await this.client.ttl(key).catch(() => -1);
    const count = pageSize + 1;
    if (type === "string") {
      const raw = await this.client.get(key);
      const preview = raw == null ? "" : this.truncate(String(raw));
      return {
        hasMore: false,
        result: { columns, rows: raw == null ? [] : [[key, preview, ttl]], affectedRows: 0, executionTime: 0, truncated: !!raw && raw.length > this.previewBytes(), messages: [] }
      };
    }
    if (type === "hash") {
      const len = await this.client.hlen(key);
      const capped = len > 1e3 ? 1e3 : len;
      const res = await this.client.hscan(key, 0, "COUNT", Math.max(count, capped));
      const pairs = this.pairsFromFlat(res[1]).slice(0, count);
      const rows = pairs.map(([f, v]) => [f, this.truncate(v), ttl]);
      return { hasMore: res[0] !== "0" || len > count, result: { columns, rows, affectedRows: 0, executionTime: 0, truncated: len > count, messages: len > count ? [`HASH truncated to ${count} of ${len} fields`] : [] } };
    }
    if (type === "list") {
      const start = page * pageSize;
      const arr = await this.client.lrange(key, start, start + pageSize);
      const rows = arr.map((v, i) => [start + i, this.truncate(v), ttl]);
      return { hasMore: arr.length > pageSize, result: { columns, rows, affectedRows: 0, executionTime: 0, truncated: false, messages: [] } };
    }
    if (type === "set") {
      const members = await this.client.smembers(key);
      const slice = members.slice(page * pageSize, page * pageSize + count);
      const rows = slice.map((m) => [m, ttl]);
      return { hasMore: members.length > page * pageSize + pageSize, result: { columns, rows, affectedRows: 0, executionTime: 0, truncated: false, messages: [] } };
    }
    if (type === "zset") {
      const start = page * pageSize;
      const flat = await this.client.zrange(key, start, start + pageSize, "WITHSCORES");
      const rows = [];
      for (let i = 0; i + 1 < flat.length; i += 2) {
        rows.push([flat[i], flat[i + 1], ttl]);
      }
      return { hasMore: flat.length > pageSize * 2, result: { columns, rows, affectedRows: 0, executionTime: 0, truncated: false, messages: [] } };
    }
    if (type === "stream") {
      const entries = await this.client.xrange(key, "-", "+", "COUNT", count);
      const rows = entries.slice(0, count).map((e) => {
        const fields = this.streamFields(e);
        return [e?.[0] ?? "", JSON.stringify(fields), ttl];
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
  async applyRowEdits(table, rows, columns, _pkColumns, schema) {
    this.ensureConnected();
    const target = this.resolveEditTarget(table, schema);
    if (target.kind === "entries" && target.type === "other") {
      target.type = String(await this.client.type(target.key));
    }
    const plan = this.planRedisEdits(target, rows, columns);
    for (const command of plan.commands) {
      await this.client.call(command[0], ...command.slice(1));
    }
    Logger.getInstance().logInfo(
      `[redis] grid edits applied: target=${target.kind === "keys" ? "key-list" : `${target.type}:${target.key}`} rows=${plan.applied} commands=${plan.commands.length}`
    );
    return plan.applied;
  }
  /**
   * 生成 Redis 行编辑的命令预览文本。
   *
   * 与 applyRowEdits 共用同一套命令规划逻辑，避免预览与实际执行不一致。
   */
  previewRowEdits(table, rows, columns, _pkColumns, schema) {
    const target = this.resolveEditTarget(table, schema);
    const plan = this.planRedisEdits(target, rows, columns);
    if (!plan.commands.length) {
      return { text: "", count: 0 };
    }
    const lines = plan.commands.map((command) => command.map((arg) => /[\s"']/.test(arg) || arg === "" ? JSON.stringify(arg) : arg).join(" "));
    return { text: `-- Redis edits: ${plan.applied} change(s)

${lines.join("\n")}
`, count: plan.applied };
  }
  /**
   * 解析网格编辑目标。
   *
   * 支持三种来源：rk: 编码表名、前端键条目视图的 schema=分组/table=键名、
   * 以及键列表视图的 table=分组名。schema 与 table 同时为分组名时按
   * 键列表处理，保证左栏分组网格仍可删除键和调整 TTL。
   */
  resolveEditTarget(table, schema) {
    const decoded = decodeRedisKeyTable(table);
    if (decoded) {
      return { kind: "entries", type: decoded.type, key: decoded.key };
    }
    if (schema && isRedisGroup(schema) && !isRedisGroup(table)) {
      return { kind: "entries", type: redisTypeFromGroup(schema) ?? "string", key: table };
    }
    if (isRedisGroup(table)) {
      return { kind: "keys" };
    }
    const type = schema && isRedisGroup(schema) ? redisTypeFromGroup(schema) ?? "string" : "string";
    return { kind: "entries", type, key: table };
  }
  /**
   * 把行变更规划为 Redis 命令序列。
   *
   * 规划阶段不访问服务端，便于预览与执行复用；列表删除使用唯一占位值
   * 配合 LSET + LREM 精确删除指定索引，避免 LREM 按值误删重复元素。
   */
  planRedisEdits(target, rows, columns) {
    const commands = [];
    let applied = 0;
    const indexOf = (name) => columns.indexOf(name);
    const ttlIdx = indexOf("ttl");
    const changed = (row, idx) => idx >= 0 && (row.changedCols ?? []).includes(idx);
    if (target.kind === "keys") {
      const keyIdx = Math.max(0, indexOf("key"));
      for (const row of rows) {
        if (row.status === "unchanged") {
          continue;
        }
        const key2 = row.status === "deleted" ? row.original?.[keyIdx] ?? row.data?.[keyIdx] : row.data?.[keyIdx] ?? row.original?.[keyIdx];
        if (key2 == null || key2 === "") {
          continue;
        }
        if (row.status === "deleted") {
          commands.push(["UNLINK", String(key2)]);
          applied++;
        } else if (row.status === "modified" && changed(row, ttlIdx)) {
          const ttlCommands2 = this.ttlCommands(String(key2), row.data?.[ttlIdx]);
          if (ttlCommands2.length) {
            commands.push(...ttlCommands2);
            applied++;
          }
        }
      }
      return { commands, applied };
    }
    const { type, key } = target;
    const valueIdx = indexOf("value");
    const ttlCommands = (ttlValue) => this.ttlCommands(key, ttlValue);
    const appendTtlIfChanged = (row) => {
      if (changed(row, ttlIdx)) {
        commands.push(...ttlCommands(row.data?.[ttlIdx]));
      }
    };
    if (type === "string") {
      const keyIdx = indexOf("key");
      for (const row of rows) {
        if (row.status === "unchanged") {
          continue;
        }
        const rowKey = String(row.data?.[keyIdx] ?? row.original?.[keyIdx] ?? key);
        if (row.status === "deleted") {
          commands.push(["UNLINK", rowKey]);
          applied++;
          continue;
        }
        if (row.status === "added") {
          commands.push(["SET", rowKey, String(row.data?.[valueIdx] ?? "")]);
          const ttl = Number(row.data?.[ttlIdx]);
          if (Number.isFinite(ttl) && ttl > 0) {
            commands.push(...ttlCommands(ttl));
          }
          applied++;
          continue;
        }
        if (row.status === "modified" && !(row.changedCols ?? []).length) {
          continue;
        }
        const before = commands.length;
        if (changed(row, valueIdx)) {
          commands.push(["SET", rowKey, String(row.data?.[valueIdx] ?? ""), "KEEPTTL"]);
        }
        if (changed(row, ttlIdx)) {
          commands.push(...ttlCommands(row.data?.[ttlIdx]));
        }
        if (commands.length > before) {
          applied++;
        }
      }
      return { commands, applied };
    }
    if (type === "hash") {
      const fieldIdx = indexOf("field");
      for (const row of rows) {
        if (row.status === "unchanged") {
          continue;
        }
        const oldField = row.original?.[fieldIdx];
        const field = row.data?.[fieldIdx] ?? oldField;
        if (field == null || field === "") {
          continue;
        }
        if (row.status === "modified" && !(row.changedCols ?? []).length) {
          continue;
        }
        if (row.status === "deleted") {
          if (oldField != null) {
            commands.push(["HDEL", key, String(oldField)]);
            applied++;
          }
          continue;
        }
        commands.push(["HSET", key, String(field), String(row.data?.[valueIdx] ?? "")]);
        if (oldField != null && String(oldField) !== String(field)) {
          commands.push(["HDEL", key, String(oldField)]);
        }
        appendTtlIfChanged(row);
        applied++;
      }
      return { commands, applied };
    }
    if (type === "list") {
      const indexIdx = indexOf("index");
      for (const row of rows) {
        if (row.status === "unchanged") {
          continue;
        }
        const oldIndex = Number(row.original?.[indexIdx]);
        if (row.status === "deleted") {
          if (!Number.isInteger(oldIndex) || oldIndex < 0) {
            continue;
          }
          const sentinel = `__sqlens_deleted_${Date.now()}_${Math.random().toString(36).slice(2)}`;
          commands.push(["LSET", key, String(oldIndex), sentinel]);
          commands.push(["LREM", key, "1", sentinel]);
          applied++;
          continue;
        }
        if (row.status === "added") {
          const value = String(row.data?.[valueIdx] ?? "");
          const rawAt = row.data?.[indexIdx];
          const at = rawAt === null || rawAt === void 0 || rawAt === "" ? NaN : Number(rawAt);
          if (Number.isInteger(at) && at >= 0) {
            commands.push(["LINSERT", key, "BEFORE", String(at), value]);
          } else {
            commands.push(["RPUSH", key, value]);
          }
          appendTtlIfChanged(row);
          applied++;
          continue;
        }
        if (!Number.isInteger(oldIndex) || oldIndex < 0) {
          continue;
        }
        if (changed(row, valueIdx)) {
          commands.push(["LSET", key, String(oldIndex), String(row.data?.[valueIdx] ?? "")]);
          applied++;
        }
        appendTtlIfChanged(row);
      }
      return { commands, applied };
    }
    if (type === "set") {
      const memberIdx = indexOf("member");
      for (const row of rows) {
        if (row.status === "unchanged") {
          continue;
        }
        const oldMember = row.original?.[memberIdx];
        const member = row.data?.[memberIdx] ?? oldMember;
        if (member == null || member === "") {
          continue;
        }
        if (row.status === "modified" && !(row.changedCols ?? []).length) {
          continue;
        }
        if (row.status === "deleted") {
          if (oldMember != null) {
            commands.push(["SREM", key, String(oldMember)]);
            applied++;
          }
          continue;
        }
        commands.push(["SADD", key, String(member)]);
        if (oldMember != null && String(oldMember) !== String(member)) {
          commands.push(["SREM", key, String(oldMember)]);
        }
        appendTtlIfChanged(row);
        applied++;
      }
      return { commands, applied };
    }
    if (type === "zset") {
      const memberIdx = indexOf("member");
      const scoreIdx = indexOf("score");
      for (const row of rows) {
        if (row.status === "unchanged") {
          continue;
        }
        const oldMember = row.original?.[memberIdx];
        const member = row.data?.[memberIdx] ?? oldMember;
        if (member == null || member === "") {
          continue;
        }
        if (row.status === "modified" && !(row.changedCols ?? []).length) {
          continue;
        }
        if (row.status === "deleted") {
          if (oldMember != null) {
            commands.push(["ZREM", key, String(oldMember)]);
            applied++;
          }
          continue;
        }
        const score = Number(row.data?.[scoreIdx]);
        if (!Number.isFinite(score)) {
          continue;
        }
        commands.push(["ZADD", key, String(score), String(member)]);
        if (oldMember != null && String(oldMember) !== String(member)) {
          commands.push(["ZREM", key, String(oldMember)]);
        }
        appendTtlIfChanged(row);
        applied++;
      }
      return { commands, applied };
    }
    if (type === "stream") {
      const idIdx = indexOf("id");
      const fieldsIdx = indexOf("fields");
      for (const row of rows) {
        if (row.status === "unchanged") {
          continue;
        }
        if (row.status === "deleted") {
          const id = row.original?.[idIdx];
          if (id != null && id !== "") {
            commands.push(["XDEL", key, String(id)]);
            applied++;
          }
          continue;
        }
        if (row.status === "added") {
          const fields = this.parseStreamFields(row.data?.[fieldsIdx]);
          if (!fields) {
            continue;
          }
          const id = String(row.data?.[idIdx] ?? "*") || "*";
          commands.push(["XADD", key, id, ...this.flattenFields(fields)]);
          appendTtlIfChanged(row);
          applied++;
          continue;
        }
        if (row.status === "modified" && !(row.changedCols ?? []).length) {
          continue;
        }
        const before = commands.length;
        appendTtlIfChanged(row);
        if (commands.length > before) {
          applied++;
        }
      }
      return { commands, applied };
    }
    for (const row of rows) {
      if (row.status === "unchanged") {
        continue;
      }
      if (row.status === "deleted") {
        commands.push(["UNLINK", key]);
        applied++;
      } else if (row.status === "modified" && changed(row, ttlIdx)) {
        if (row.status === "modified" && !(row.changedCols ?? []).length) {
          continue;
        }
        const before = commands.length;
        commands.push(...ttlCommands(row.data?.[ttlIdx]));
        if (commands.length > before) {
          applied++;
        }
      }
    }
    return { commands, applied };
  }
  /** 把 TTL 单元格转换为 PERSIST/EXPIRE 命令；非数字值忽略。 */
  ttlCommands(key, ttlValue) {
    const ttl = Number(ttlValue);
    if (!Number.isFinite(ttl)) {
      return [];
    }
    if (ttl <= 0) {
      return [["PERSIST", key]];
    }
    return [["EXPIRE", key, String(Math.floor(ttl))]];
  }
  /** 解析流条目的 fields JSON，失败时返回 null。 */
  parseStreamFields(raw) {
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      const out = {};
      for (const [k, v] of Object.entries(raw)) {
        out[k] = String(v);
      }
      return out;
    }
    if (typeof raw === "string" && raw.trim()) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          const out = {};
          for (const [k, v] of Object.entries(parsed)) {
            out[k] = String(v);
          }
          return out;
        }
      } catch {
        return null;
      }
    }
    return null;
  }
  /** Export all keys (matching filter) as a plain JSON object for dump. */
  async exportKeys(filter, scanCount = 500) {
    this.ensureConnected();
    const match = filter && filter.trim() ? filter.trim() : "*";
    const out = {};
    let cursor = "0";
    let guard = 0;
    do {
      const res = await this.client.scan(cursor, "MATCH", match, "COUNT", scanCount);
      cursor = res[0];
      const keys = res[1];
      const pipe = this.client.pipeline();
      for (const k of keys) {
        pipe.type(k);
      }
      const types2 = await pipe.exec() ?? [];
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        const type = String(types2[i]?.[1] ?? "string");
        const ttl = await this.client.ttl(k);
        const entry = { type, ttl };
        if (type === "string") {
          entry.value = await this.client.get(k);
        } else if (type === "hash") {
          entry.value = await this.client.hgetall(k);
        } else if (type === "list") {
          entry.value = await this.client.lrange(k, 0, -1);
        } else if (type === "set") {
          entry.value = await this.client.smembers(k);
        } else if (type === "zset") {
          entry.value = await this.client.zrange(k, 0, -1, "WITHSCORES");
        } else if (type === "stream") {
          entry.value = (await this.client.xrange(k, "-", "+")).map((e) => ({ id: e[0], fields: this.streamFields(e) }));
        } else {
          entry.value = await this.client.get(k);
        }
        out[k] = entry;
      }
      guard++;
    } while (cursor !== "0" && guard < 5e3);
    return out;
  }
  /** Import keys from an export object produced by exportKeys(). */
  async importKeys(data) {
    this.ensureConnected();
    let n = 0;
    for (const [key, entry] of Object.entries(data)) {
      const type = entry.type ?? "string";
      const value = entry.value;
      const ttl = entry.ttl;
      switch (type) {
        case "string":
          await this.client.set(key, value ?? "");
          break;
        case "hash":
          await this.client.del(key);
          if (value) {
            await this.client.hset(key, value);
          }
          break;
        case "list":
          await this.client.del(key);
          if (Array.isArray(value)) {
            for (const v of value) {
              await this.client.rpush(key, v);
            }
          }
          break;
        case "set":
          await this.client.del(key);
          if (Array.isArray(value)) {
            for (const v of value) {
              await this.client.sadd(key, v);
            }
          }
          break;
        case "zset":
          await this.client.del(key);
          if (Array.isArray(value)) {
            for (let i = 0; i + 1 < value.length; i += 2) {
              await this.client.zadd(key, Number(value[i + 1]), value[i]);
            }
          }
          break;
        case "stream":
          await this.client.del(key);
          if (Array.isArray(value)) {
            for (const e of value) {
              await this.client.xadd(key, e.id, ...this.flattenFields(e.fields));
            }
          }
          break;
        default:
          await this.client.set(key, String(value ?? ""));
      }
      if (typeof ttl === "number" && ttl > 0) {
        await this.client.expire(key, ttl);
      }
      n++;
    }
    return n;
  }
  setScanCount(n) {
    if (n > 0) {
      this.overrideScanCount = n;
    }
  }
  /** 设置值预览的最大字节数；页面设置保存后立即生效。 */
  setMaxValuePreview(n) {
    if (Number.isFinite(n) && n >= 0) {
      this.overrideMaxValuePreview = n;
    }
  }
  overrideScanCount;
  overrideMaxValuePreview;
  previewBytes() {
    return this.overrideMaxValuePreview ?? vscode_Setting("redis.maxValuePreview", 512);
  }
  truncate(v) {
    const max = this.previewBytes();
    return v.length > max ? `${v.slice(0, max)}\u2026` : v;
  }
  pairsFromFlat(flat) {
    const pairs = [];
    for (let i = 0; i + 1 < flat.length; i += 2) {
      pairs.push([String(flat[i]), String(flat[i + 1])]);
    }
    return pairs;
  }
  streamFields(e) {
    if (e && typeof e === "object" && e.message && typeof e.message === "object") {
      const out = {};
      for (const [k, v] of Object.entries(e.message)) {
        out[k] = String(v);
      }
      return out;
    }
    if (Array.isArray(e) && e.length >= 2 && Array.isArray(e[1])) {
      const out = {};
      const flat = e[1];
      for (let i = 0; i + 1 < flat.length; i += 2) {
        out[String(flat[i])] = String(flat[i + 1]);
      }
      return out;
    }
    return {};
  }
  flattenFields(fields) {
    const out = [];
    for (const [k, v] of Object.entries(fields ?? {})) {
      out.push(k, String(v));
    }
    return out;
  }
  // ── Private helpers ──
  async execLine(line) {
    const tokens = this.tokenize(line);
    if (tokens.length === 0) {
      throw new Error("Empty command");
    }
    const cmd = tokens[0];
    const upper = cmd.toUpperCase();
    const category = classifyRedisCommand(cmd);
    if (category === "danger") {
      Logger.getInstance().logInfo(`[redis] blocked dangerous command: ${upper}`);
      throw new Error(`Command ${cmd} is blocked for safety.`);
    }
    const blocked = this.blockedCommands();
    if (blocked.has(upper)) {
      Logger.getInstance().logInfo(`[redis] blocked command by setting: ${upper}`);
      throw new Error(`Command ${cmd} is blocked by sqlens.redis.blockedCommands.`);
    }
    const args = tokens.slice(1);
    const raw = await this.client.call(upper, ...args);
    return this.formatReply(upper, args, raw);
  }
  /**
   * Convert a raw ioredis reply into the tabular QueryResult shape.
   *
   * Status replies stay in messages; bulk strings and arrays become rows so
   * GET/TYPE/XADD/SCAN and similar commands remain visible in the grid.
   */
  formatReply(cmd, args, raw) {
    const empty = (msg) => ({
      columns: [],
      rows: [],
      affectedRows: 0,
      executionTime: 0,
      truncated: false,
      messages: [msg]
    });
    if (raw === null || raw === void 0) {
      return empty("(nil)");
    }
    if (typeof raw === "string") {
      if (cmd === "INFO") {
        return this.formatInfoReply(raw);
      }
      if (this.isStatusReply(cmd, args)) {
        return empty(raw);
      }
      return {
        columns: [this.header("value", "string" /* String */)],
        rows: [[raw]],
        affectedRows: 0,
        executionTime: 0,
        truncated: false,
        messages: []
      };
    }
    if (typeof raw === "number" || typeof raw === "boolean") {
      return {
        columns: [{ ...this.header("value", "integer" /* Integer */) }],
        rows: [[raw === true ? 1 : raw === false ? 0 : raw]],
        affectedRows: 0,
        executionTime: 0,
        truncated: false,
        messages: []
      };
    }
    if (Buffer.isBuffer(raw)) {
      return {
        columns: [{ ...this.header("value", "string" /* String */) }],
        rows: [[raw.toString("utf8")]],
        affectedRows: 0,
        executionTime: 0,
        truncated: false,
        messages: []
      };
    }
    if (Array.isArray(raw)) {
      if (cmd === "SCAN" || cmd === "HSCAN" || cmd === "SSCAN" || cmd === "ZSCAN") {
        return this.formatScanReply(cmd, raw);
      }
      if (cmd === "XINFO" && args.length > 0) {
        return this.formatXInfoReply(args[0].toUpperCase(), raw);
      }
      if (cmd === "XRANGE" || cmd === "XREVRANGE") {
        const rows2 = raw.map((e) => [e?.[0] ?? "", JSON.stringify(this.streamFields(e))]);
        return {
          columns: [this.header("id", "string" /* String */), this.header("fields", "string" /* String */)],
          rows: rows2,
          affectedRows: 0,
          executionTime: 0,
          truncated: false,
          messages: []
        };
      }
      if (cmd === "HGETALL") {
        const rows2 = [];
        for (let i = 0; i + 1 < raw.length; i += 2) {
          rows2.push([raw[i], this.decode(raw[i + 1])]);
        }
        return {
          columns: [this.header("field", "string" /* String */), this.header("value", "string" /* String */)],
          rows: rows2,
          affectedRows: 0,
          executionTime: 0,
          truncated: false,
          messages: []
        };
      }
      const withScores = args.some((a) => a.toUpperCase() === "WITHSCORES");
      if ((cmd === "ZRANGE" || cmd === "ZREVRANGE" || cmd === "ZRANGEBYSCORE" || cmd === "ZREVRANGEBYSCORE") && withScores) {
        const rows2 = [];
        for (let i = 0; i + 1 < raw.length; i += 2) {
          rows2.push([raw[i], this.decode(raw[i + 1])]);
        }
        return {
          columns: [this.header("member", "string" /* String */), this.header("score", "float" /* Float */)],
          rows: rows2,
          affectedRows: 0,
          executionTime: 0,
          truncated: false,
          messages: []
        };
      }
      if (cmd === "ZPOPMIN" || cmd === "ZPOPMAX") {
        const rows2 = [];
        for (let i = 0; i + 1 < raw.length; i += 2) {
          rows2.push([raw[i], this.decode(raw[i + 1])]);
        }
        return {
          columns: [this.header("member", "string" /* String */), this.header("score", "float" /* Float */)],
          rows: rows2,
          affectedRows: 0,
          executionTime: 0,
          truncated: false,
          messages: []
        };
      }
      const rows = raw.map((r) => [this.decode(r)]);
      return {
        columns: [this.header("value", "string" /* String */)],
        rows,
        affectedRows: 0,
        executionTime: 0,
        truncated: false,
        messages: []
      };
    }
    if (typeof raw === "object") {
      const entries = Object.entries(raw);
      const rows = entries.map(([k, v]) => [k, this.decode(v)]);
      return {
        columns: [this.header("field", "string" /* String */), this.header("value", "string" /* String */)],
        rows,
        affectedRows: 0,
        executionTime: 0,
        truncated: false,
        messages: []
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
  isStatusReply(cmd, args) {
    if (cmd === "SET" && args.some((a) => a.toUpperCase() === "GET")) {
      return false;
    }
    if (cmd === "CLIENT") {
      const sub = (args[0] ?? "").toUpperCase();
      return !["LIST", "GETNAME", "ID", "INFO", "TRACKINGINFO"].includes(sub);
    }
    return REDIS_STATUS_REPLY.has(cmd);
  }
  /**
   * Parse INFO text into field/value rows, skipping section headers.
   */
  formatInfoReply(text) {
    const rows = [];
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) {
        continue;
      }
      const idx = trimmed.indexOf(":");
      if (idx <= 0) {
        continue;
      }
      rows.push([trimmed.slice(0, idx), trimmed.slice(idx + 1)]);
    }
    return {
      columns: [this.header("field", "string" /* String */), this.header("value", "string" /* String */)],
      rows,
      affectedRows: 0,
      executionTime: 0,
      truncated: false,
      messages: []
    };
  }
  /**
   * Format SCAN-family replies as cursor plus one row per returned entry.
   */
  formatScanReply(cmd, raw) {
    const cursor = String(raw[0] ?? "0");
    const payload = Array.isArray(raw[1]) ? raw[1] : [];
    if (cmd === "SCAN") {
      const rows2 = payload.length ? payload.map((k) => [cursor, this.decode(k)]) : [[cursor, null]];
      return {
        columns: [this.header("cursor", "string" /* String */), this.header("key", "string" /* String */)],
        rows: rows2,
        affectedRows: 0,
        executionTime: 0,
        truncated: false,
        messages: []
      };
    }
    if (cmd === "SSCAN") {
      const rows2 = payload.length ? payload.map((v) => [cursor, this.decode(v)]) : [[cursor, null]];
      return {
        columns: [this.header("cursor", "string" /* String */), this.header("member", "string" /* String */)],
        rows: rows2,
        affectedRows: 0,
        executionTime: 0,
        truncated: false,
        messages: []
      };
    }
    if (cmd === "HSCAN") {
      const rows2 = [];
      for (let i = 0; i + 1 < payload.length; i += 2) {
        rows2.push([cursor, this.decode(payload[i]), this.decode(payload[i + 1])]);
      }
      return {
        columns: [this.header("cursor", "string" /* String */), this.header("field", "string" /* String */), this.header("value", "string" /* String */)],
        rows: rows2.length ? rows2 : [[cursor, null, null]],
        affectedRows: 0,
        executionTime: 0,
        truncated: false,
        messages: []
      };
    }
    const rows = [];
    for (let i = 0; i + 1 < payload.length; i += 2) {
      rows.push([cursor, this.decode(payload[i]), this.decode(payload[i + 1])]);
    }
    return {
      columns: [this.header("cursor", "string" /* String */), this.header("member", "string" /* String */), this.header("score", "float" /* Float */)],
      rows: rows.length ? rows : [[cursor, null, null]],
      affectedRows: 0,
      executionTime: 0,
      truncated: false,
      messages: []
    };
  }
  /**
   * Format XINFO replies: STREAM is a flat pair list, while GROUPS and
   * CONSUMERS return one flat pair list per entry.
   */
  formatXInfoReply(sub, raw) {
    if (sub === "GROUPS" || sub === "CONSUMERS") {
      const rows2 = [];
      raw.forEach((entry, index) => {
        const pairs = Array.isArray(entry) ? this.pairsFromFlat(entry) : [];
        const name = pairs.find(([k]) => k === "name")?.[1] ?? String(index + 1);
        for (const [k, v] of pairs) {
          rows2.push([name, k, v]);
        }
      });
      return {
        columns: [this.header("name", "string" /* String */), this.header("field", "string" /* String */), this.header("value", "string" /* String */)],
        rows: rows2,
        affectedRows: 0,
        executionTime: 0,
        truncated: false,
        messages: []
      };
    }
    const rows = [];
    for (let i = 0; i + 1 < raw.length; i += 2) {
      rows.push([String(raw[i]), this.formatXInfoValue(raw[i + 1])]);
    }
    return {
      columns: [this.header("field", "string" /* String */), this.header("value", "string" /* String */)],
      rows,
      affectedRows: 0,
      executionTime: 0,
      truncated: false,
      messages: []
    };
  }
  /**
   * Render a nested XINFO value (first-entry/last-entry) as readable JSON.
   */
  formatXInfoValue(v) {
    if (Array.isArray(v)) {
      const id = String(v[0] ?? "");
      const fields = this.streamFields([id, v.slice(1)]);
      return JSON.stringify({ id, fields });
    }
    if (v !== null && typeof v === "object") {
      return JSON.stringify(v);
    }
    return String(v);
  }
  decode(v) {
    if (Buffer.isBuffer(v)) {
      return v.toString("utf8");
    }
    if (Array.isArray(v) || v !== null && typeof v === "object") {
      try {
        return JSON.stringify(v, (_k, val) => Buffer.isBuffer(val) ? val.toString("utf8") : val);
      } catch {
        return String(v);
      }
    }
    return v;
  }
  header(name, normalizedType) {
    return {
      name,
      type: name,
      normalizedType,
      nullable: true,
      isPrimaryKey: false,
      isAutoIncrement: false,
      defaultValue: null,
      rawType: name
    };
  }
  keyCol() {
    return {
      name: "key",
      type: "key",
      normalizedType: "string" /* String */,
      nullable: false,
      defaultValue: null,
      isPrimaryKey: true,
      isAutoIncrement: false,
      isUnique: true,
      ordinalPosition: 1
    };
  }
  col(name, normalizedType, nullable) {
    return {
      name,
      type: name,
      normalizedType,
      nullable,
      defaultValue: null,
      isPrimaryKey: false,
      isAutoIncrement: false,
      isUnique: false,
      ordinalPosition: 1
    };
  }
  /** Scan the whole db, counting keys per type. Bounded to avoid runaway scans. */
  async scanTypeCounts() {
    const counts = /* @__PURE__ */ new Map([
      ["string", 0],
      ["hash", 0],
      ["list", 0],
      ["set", 0],
      ["zset", 0],
      ["stream", 0],
      ["other", 0]
    ]);
    const scanCount = this.overrideScanCount ?? vscode_Setting("redis.scanCount", 100);
    const cap = 5e5;
    let cursor = "0";
    let examined = 0;
    try {
      do {
        const res = await this.client.scan(cursor, "COUNT", scanCount);
        cursor = res[0];
        const keys = res[1];
        if (keys.length === 0) {
          continue;
        }
        const pipeline = this.client.pipeline();
        for (const k of keys) {
          pipeline.type(k);
        }
        const results = await pipeline.exec();
        for (const r of results ?? []) {
          const type = Array.isArray(r) ? r[1] : void 0;
          const bucket = type && counts.has(type) ? type : "other";
          counts.set(bucket, (counts.get(bucket) ?? 0) + 1);
        }
        examined += keys.length;
      } while (cursor !== "0" && examined < cap);
    } catch (err) {
      Logger.getInstance().logError(`[redis] scanTypeCounts failed: ${err}`);
    }
    return counts;
  }
  createClient(config, lazy = false) {
    const dbIndex = this.parseDbIndex(config.database);
    const useTls = config.options?.tls === true || config.options?.scheme === "rediss";
    const maxReconnect = vscode_Setting("mcp.maxReconnectAttempts", 3);
    const base = {
      host: config.host,
      port: config.port || 6379,
      db: dbIndex,
      password: config.password || void 0,
      username: config.username || void 0,
      lazyConnect: lazy,
      // Stop silent reconnect loops: give up after maxReconnectAttempts.
      retryStrategy: (times) => {
        if (times > maxReconnect) {
          return null;
        }
        return Math.min(times * 200, 2e3);
      }
    };
    if (useTls) {
      base.tls = {};
    }
    const mode = config.options?.redisMode;
    const nodes = config.options?.redisNodes;
    const sentinelName = config.options?.redisSentinelName;
    if (mode === "cluster" && Array.isArray(nodes) && nodes.length > 0) {
      return new Redis.Cluster(
        nodes.map((n) => this.parseHostPort(n)),
        { redisOptions: { ...base, lazyConnect: lazy }, lazyConnect: lazy }
      );
    }
    if (mode === "sentinel" && Array.isArray(nodes) && nodes.length > 0 && sentinelName) {
      return new Redis({ ...base, sentinels: nodes.map((n) => this.parseHostPort(n)), name: sentinelName });
    }
    return new Redis(base);
  }
  parseHostPort(s) {
    const [h, p] = s.split(":");
    return { host: h, port: p ? parseInt(p, 10) || 6379 : 6379 };
  }
  /**
   * 解析数据库标识为 Redis 库索引。
   *
   * 页面数据库列表使用 db0、db1 这样的名称，连接配置也可能直接填写数字，
   * 两种形式都转换为索引；无法识别时回退到 db0。
   */
  parseDbIndex(database) {
    const matched = /^(?:db)?(\d+)$/i.exec(String(database ?? "").trim());
    if (!matched) {
      return 0;
    }
    const n = parseInt(matched[1], 10);
    return Number.isNaN(n) || n < 0 ? 0 : n;
  }
  blockedCommands() {
    const list = vscode_Setting("redis.blockedCommands", []);
    return new Set(list.map((c) => c.toUpperCase()));
  }
  parseInfoField(info, field) {
    const m = new RegExp(`(?:^|\\r?\\n)${field}:(.+)(?:\\r?\\n|$)`).exec(info);
    return m ? m[1].trim() : void 0;
  }
  /** Tokenize a single command line, respecting single/double quotes. */
  tokenize(line) {
    const tokens = [];
    let cur = "";
    let quote = null;
    let hasToken = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (quote) {
        if (ch === quote) {
          quote = null;
        } else if (ch === "\\" && quote === '"' && i + 1 < line.length) {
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
      if (ch === " " || ch === "	") {
        if (hasToken) {
          tokens.push(cur);
          cur = "";
          hasToken = false;
        }
        continue;
      }
      cur += ch;
      hasToken = true;
    }
    if (hasToken) {
      tokens.push(cur);
    }
    return tokens;
  }
};
function vscode_Setting(name, fallback) {
  try {
    const vscode = __require("vscode");
    const val = vscode.workspace.getConfiguration("sqlens").get(name, fallback);
    return val;
  } catch {
    return fallback;
  }
}

// daemon/src/core/drivers/DriverFactory.ts
var DriverFactory = class {
  static driverMap = {
    ["mysql" /* MySQL */]: MySQLDriver,
    ["mariadb" /* MariaDB */]: MySQLDriver,
    ["postgresql" /* PostgreSQL */]: PostgreSQLDriver,
    ["sqlite" /* SQLite */]: SQLiteDriver,
    ["redis" /* Redis */]: RedisDriver,
    ["clickhouse" /* ClickHouse */]: ClickHouseDriver,
    ["elasticsearch" /* Elasticsearch */]: ElasticsearchDriver,
    ["mongodb" /* MongoDB */]: MongoDBDriver,
    ["mssql" /* MSSQL */]: MSSQLDriver
  };
  static createDriver(type) {
    const DriverClass = this.driverMap[type];
    if (!DriverClass) {
      throw new Error(`Unsupported database type: ${type}. Supported: ${Object.keys(this.driverMap).join(", ")}`);
    }
    return new DriverClass();
  }
  static isSupported(type) {
    return type in this.driverMap;
  }
  static getSupportedTypes() {
    return Object.keys(this.driverMap);
  }
};

// daemon/src/core/connection/SharedConnectionFile.ts
import * as crypto from "crypto";
import * as fs from "fs";
import * as os from "os";
import * as path2 from "path";
var SHARED_FILE_VERSION = 1;
var ENC_PREFIX = "enc:v1:";
function getSharedConnectionsFilePath() {
  if (process.platform === "win32") {
    const appData = process.env.APPDATA || path2.join(os.homedir(), "AppData", "Roaming");
    return path2.join(appData, "sqlens", "connections.json");
  }
  return path2.join(os.homedir(), ".config", "sqlens", "connections.json");
}
function getKeyFilePath() {
  return path2.join(path2.dirname(getSharedConnectionsFilePath()), ".key");
}
function loadOrCreateKey() {
  const keyFile = getKeyFilePath();
  try {
    const hex = fs.readFileSync(keyFile, "utf8").trim();
    if (/^[0-9a-fA-F]{64}$/.test(hex)) {
      return Buffer.from(hex, "hex");
    }
  } catch {
  }
  const key = crypto.randomBytes(32);
  fs.mkdirSync(path2.dirname(keyFile), { recursive: true });
  fs.writeFileSync(keyFile, `${key.toString("hex")}
`, { mode: 384 });
  if (process.platform !== "win32") {
    try {
      fs.chmodSync(keyFile, 384);
    } catch {
    }
  }
  return key;
}
function encryptSecret(plain) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", loadOrCreateKey(), iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return ENC_PREFIX + [
    iv.toString("base64"),
    cipher.getAuthTag().toString("base64"),
    data.toString("base64")
  ].join(":");
}
function decryptSecret(value) {
  if (!value.startsWith(ENC_PREFIX)) {
    return value;
  }
  try {
    const parts = value.slice(ENC_PREFIX.length).split(":");
    if (parts.length !== 3) {
      return "";
    }
    const [ivB64, tagB64, dataB64] = parts;
    const decipher = crypto.createDecipheriv("aes-256-gcm", loadOrCreateKey(), Buffer.from(ivB64, "base64"));
    decipher.setAuthTag(Buffer.from(tagB64, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(dataB64, "base64")), decipher.final()]).toString("utf8");
  } catch {
    return "";
  }
}
function withSecrets(config, transform) {
  const next = { ...config, ssh: { ...config.ssh || {} } };
  if (typeof next.password === "string" && next.password) {
    next.password = transform(next.password);
  }
  if (typeof next.ssh.password === "string" && next.ssh.password) {
    next.ssh.password = transform(next.ssh.password);
  }
  if (typeof next.ssh.passphrase === "string" && next.ssh.passphrase && next.ssh.passphrase !== "<ask>") {
    next.ssh.passphrase = transform(next.ssh.passphrase);
  }
  return next;
}
function loadSharedConnections() {
  const file = getSharedConnectionsFilePath();
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    if (parsed && Array.isArray(parsed.connections)) {
      return parsed.connections.map((c) => withSecrets(c, decryptSecret));
    }
  } catch {
  }
  return [];
}
function saveSharedConnections(connections2) {
  const file = getSharedConnectionsFilePath();
  const encrypted = connections2.map((c) => withSecrets(c, encryptSecret));
  fs.mkdirSync(path2.dirname(file), { recursive: true });
  const payload = { version: SHARED_FILE_VERSION, connections: encrypted };
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), { mode: 384 });
  fs.renameSync(tmp, file);
  if (process.platform !== "win32") {
    try {
      fs.chmodSync(file, 384);
    } catch {
    }
  }
}

// daemon/src/core/connection/SSHTunnelManager.ts
import * as net from "net";
import { Client as SSHClient } from "ssh2";
import * as fs2 from "fs";
import * as path3 from "path";
import * as os2 from "os";
function expandTilde(filepath) {
  if (filepath.startsWith("~/") || filepath === "~") {
    return path3.join(os2.homedir(), filepath.slice(1));
  }
  return filepath;
}
var SSHTunnelManager = class {
  tunnels = /* @__PURE__ */ new Map();
  /**
   * Create an SSH tunnel that forwards localPort → remoteHost:remotePort
   * through the SSH server.
   * 
   * @returns TunnelInfo with the local host/port to connect to
   */
  async createTunnel(connectionId, sshConfig, remoteHost, remotePort) {
    this.closeTunnel(connectionId);
    return new Promise((resolve2, reject) => {
      const sshClient = new SSHClient();
      let isResolved = false;
      const connectConfig = {
        host: sshConfig.host,
        port: sshConfig.port,
        username: sshConfig.username,
        readyTimeout: 15e3,
        keepaliveInterval: 1e4,
        keepaliveCountMax: 3
      };
      switch (sshConfig.authMethod) {
        case "password":
          connectConfig.password = sshConfig.password;
          Logger.getInstance().logInfo(`SSH Tunnel: Authenticating with password for ${sshConfig.username}@${sshConfig.host}`);
          break;
        case "privateKey": {
          const rawPath = sshConfig.privateKeyPath || "~/.ssh/id_rsa";
          const resolvedPath = expandTilde(rawPath);
          try {
            connectConfig.privateKey = fs2.readFileSync(resolvedPath);
            if (sshConfig.passphrase) {
              connectConfig.passphrase = sshConfig.passphrase;
            }
            Logger.getInstance().logInfo(`SSH Tunnel: Authenticating with key ${rawPath} for ${sshConfig.username}@${sshConfig.host}`);
          } catch (err) {
            const errorMsg = `Failed to read SSH private key: ${rawPath} (${resolvedPath})`;
            Logger.getInstance().logError(errorMsg, err);
            reject(new Error(errorMsg));
            return;
          }
          break;
        }
        case "agent":
          connectConfig.agent = process.env.SSH_AUTH_SOCK;
          Logger.getInstance().logInfo(`SSH Tunnel: Authenticating with SSH agent for ${sshConfig.username}@${sshConfig.host}`);
          break;
      }
      const server2 = net.createServer((socket) => {
        sshClient.forwardOut(
          socket.remoteAddress || "127.0.0.1",
          socket.remotePort || 0,
          remoteHost,
          remotePort,
          (err, stream) => {
            if (err) {
              Logger.getInstance().logError(`SSH Tunnel: Forwarding failed for ${remoteHost}:${remotePort}: ${err.message}`, err);
              socket.destroy();
              return;
            }
            socket.pipe(stream).pipe(socket);
            socket.on("error", () => stream.destroy());
            stream.on("error", () => socket.destroy());
          }
        );
      });
      server2.on("error", (err) => {
        sshClient.end();
        if (!isResolved) {
          isResolved = true;
          reject(new Error(`SSH tunnel server error: ${err.message}`));
        } else {
          Logger.getInstance().logError(`SSH Tunnel local server error: ${err.message}`, err);
        }
      });
      sshClient.on("ready", () => {
        Logger.getInstance().logInfo(`SSH Tunnel connection established to ${sshConfig.username}@${sshConfig.host}`);
        server2.listen(0, "127.0.0.1", () => {
          const addr = server2.address();
          const tunnelInfo = {
            localHost: "127.0.0.1",
            localPort: addr.port,
            close: () => {
              server2.close();
              sshClient.end();
              this.tunnels.delete(connectionId);
            }
          };
          this.tunnels.set(connectionId, tunnelInfo);
          isResolved = true;
          resolve2(tunnelInfo);
        });
      });
      sshClient.on("error", (err) => {
        server2.close();
        if (!isResolved) {
          isResolved = true;
          reject(new Error(`SSH connection error: ${err.message}`));
        } else {
          Logger.getInstance().logError(`SSH Tunnel connection error: ${err.message}`, err);
        }
      });
      sshClient.on("close", () => {
        server2.close();
        this.tunnels.delete(connectionId);
      });
      sshClient.connect(connectConfig);
    });
  }
  closeTunnel(connectionId) {
    const tunnel = this.tunnels.get(connectionId);
    if (tunnel) {
      tunnel.close();
    }
  }
  closeAll() {
    for (const [id] of this.tunnels) {
      this.closeTunnel(id);
    }
  }
  hasTunnel(connectionId) {
    return this.tunnels.has(connectionId);
  }
  getTunnel(connectionId) {
    return this.tunnels.get(connectionId);
  }
};

// daemon/src/services/connections.ts
var ConnectionService = class {
  /**
   * 注入设置服务。
   *
   * 连接建立后把 Redis、ClickHouse 的预览参数写入驱动，保存设置时
   * 再由 applySettings 同步到已打开的连接。
   */
  constructor(settings2) {
    this.settings = settings2;
  }
  active = /* @__PURE__ */ new Map();
  tunnels = new SSHTunnelManager();
  activeId;
  /** 用户在页面里选择的数据库，重连后需要重新应用，避免回落到空库。 */
  chosenDatabase = /* @__PURE__ */ new Map();
  /** 进行中的连接请求，避免页面与查询同时重连时创建两个连接池。 */
  connecting = /* @__PURE__ */ new Map();
  logger = Logger.getInstance();
  /**
   * 把当前设置应用到已打开的驱动。
   *
   * 驱动不支持对应参数时跳过，避免不同驱动之间互相影响。
   */
  applySettings() {
    const current = this.settings?.get();
    if (!current) {
      return;
    }
    for (const entry of this.active.values()) {
      this.applyDriverSettings(entry.driver, current);
    }
  }
  /** 按驱动类型写入 Redis 与 ClickHouse 的预览参数。 */
  applyDriverSettings(driver, settings2) {
    if (driver.driverType === "redis") {
      const redis = driver;
      redis.setScanCount?.(settings2.redisScanCount);
      redis.setMaxValuePreview?.(settings2.redisMaxValuePreview);
      return;
    }
    if (driver.driverType === "clickhouse") {
      const clickhouse = driver;
      clickhouse.setStringMaxBytes?.(settings2.clickhouseStringMaxBytes);
    }
  }
  /** 读取配置文件中的全部连接，并标记连接状态。 */
  list() {
    const configs = loadSharedConnections();
    return configs.map((config) => {
      const entry = this.active.get(config.id);
      return this.toPublic(entry ? { ...config, database: entry.config.database } : config);
    });
  }
  /** 返回当前活动连接 id。 */
  getActiveId() {
    return this.activeId;
  }
  /** 设置活动连接，页面切换连接时调用。 */
  setActive(id) {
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
  async activate(id) {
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
  async connect(id) {
    const pending = this.connecting.get(id);
    if (pending) {
      return pending;
    }
    const task = this.openConnection(id);
    this.connecting.set(id, task);
    try {
      return await task;
    } finally {
      this.connecting.delete(id);
    }
  }
  /** 实际建立连接；同一连接的并发请求由 connect() 合并。 */
  async openConnection(id) {
    const existing = this.active.get(id);
    if (existing?.driver.isConnected) {
      this.activeId = id;
      await this.applyChosenDatabase(existing);
      return { connection: this.toPublic(existing.config) };
    }
    const config = loadSharedConnections().find((item) => item.id === id);
    if (!config) {
      throw new Error(`Connection not found: ${id}`);
    }
    const driver = DriverFactory.createDriver(config.type);
    if (this.settings) {
      this.applyDriverSettings(driver, this.settings.get());
    }
    const runtimeConfig = {
      ...config,
      // 历史配置可能缺少 ssl、ssh 或 options，连接前统一补齐，避免展开 undefined。
      ssl: { ...config.ssl || {} },
      ssh: { ...config.ssh || {} },
      options: { ...config.options || {} },
      tags: [...config.tags || []]
    };
    let tunnel;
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
    const serverInfo = await driver.getServerInfo().catch(() => void 0);
    this.active.set(id, { config: runtimeConfig, driver, tunnel });
    this.activeId = id;
    await this.applyChosenDatabase({ config: runtimeConfig, driver, tunnel });
    this.logger.logInfo(`Connected ${config.name} (${config.type})`);
    return { connection: this.toPublic(runtimeConfig), serverInfo };
  }
  /** 断开连接并释放隧道。 */
  async disconnect(id) {
    const entry = this.active.get(id);
    if (!entry) {
      return;
    }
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
  getDriver(id) {
    const key = id && id !== "current" ? id : this.activeId;
    if (!key) {
      throw new Error("No active connection. Open a connection first.");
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
  async ensureDriver(id) {
    const key = id && id !== "current" ? id : this.activeId;
    if (!key) {
      throw new Error("No active connection. Open a connection first.");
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
  async listDatabases(id) {
    const { driver } = await this.ensureDriver(id);
    return driver.getDatabases();
  }
  /** 切换当前数据库。 */
  async useDatabase(id, database) {
    const entry = await this.ensureDriver(id);
    this.activeId = entry.id;
    await entry.driver.switchDatabase(database);
    this.chosenDatabase.set(entry.id, database);
    entry.config.database = database;
    this.logger.logInfo(`[connections] ${entry.id} switched to database ${database}`);
    return { connectionId: entry.id, database };
  }
  /** 列出 schema。 */
  async listSchemas(id, database) {
    const { driver } = await this.ensureDriver(id);
    return driver.getSchemas(database);
  }
  /** 列出表。 */
  async listTables(id, schema) {
    const { driver } = await this.ensureDriver(id);
    return driver.getTables(schema);
  }
  /** 列出列。 */
  async listColumns(id, table, schema) {
    const { driver } = await this.ensureDriver(id);
    return driver.getColumns(table, schema);
  }
  /** 关闭所有连接，daemon 退出前调用。 */
  async closeAll() {
    for (const id of [...this.active.keys()]) {
      await this.disconnect(id).catch(() => void 0);
    }
  }
  /**
   * 把 remembered 库重新应用到驱动。
   *
   * 驱动没有真正切换过时不重复执行 USE，避免每次查询多一次往返。
   */
  async applyChosenDatabase(entry) {
    const database = this.chosenDatabase.get(entry.config.id);
    if (!database) {
      return;
    }
    if (entry.driver.driverType === "redis") {
      return;
    }
    const current = entry.driver.currentDatabase;
    if (current === database) {
      return;
    }
    try {
      await entry.driver.switchDatabase(database);
      entry.config.database = database;
      this.logger.logInfo(`[connections] restored database ${database} for ${entry.config.id}`);
    } catch (error) {
      this.logger.logError(`[connections] failed to restore database ${database}`, error);
    }
  }
  /** 把内部配置转换为不含凭据的页面数据结构。 */
  toPublic(config) {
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
      active: this.activeId === config.id
    };
  }
};

// daemon/src/services/connectionAdmin.ts
import { randomUUID } from "node:crypto";
var sharedStore = {
  load: loadSharedConnections,
  save: saveSharedConnections
};
function toPort(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : fallback;
}
function toText(value) {
  return typeof value === "string" ? value.trim() : "";
}
function isDatabaseType(value) {
  return typeof value === "string" && Object.values(DatabaseType).includes(value);
}
function isSslMode(value) {
  return typeof value === "string" && Object.values(SSLMode).includes(value);
}
var ConnectionAdminService = class {
  /**
   * 创建管理服务。
   *
   * @param store 连接持久化实现，默认使用共享加密文件
   * @param beforeDelete 删除前钩子，用于断开仍处于打开状态的连接
   */
  constructor(store = sharedStore, beforeDelete = async () => void 0) {
    this.store = store;
    this.beforeDelete = beforeDelete;
  }
  logger = Logger.getInstance();
  /** 列出全部连接配置，凭据只以布尔标记返回。 */
  list() {
    return this.store.load().map((config) => this.toPublic(config));
  }
  /** 读取单条连接配置；不存在时抛出明确错误。 */
  get(id) {
    const config = this.store.load().find((item) => item.id === id);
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
  async create(input) {
    const type = isDatabaseType(input.type) ? input.type : "mysql" /* MySQL */;
    const base = createDefaultConnectionConfig(type);
    const config = this.applyInput(base, input);
    config.id = randomUUID();
    config.createdAt = Date.now();
    config.updatedAt = config.createdAt;
    this.validate(config);
    const connections2 = this.store.load();
    connections2.push(config);
    this.store.save(connections2);
    this.logger.logInfo(`\u5DF2\u65B0\u589E\u8FDE\u63A5 ${config.name} (${config.type})`);
    return this.toPublic(config);
  }
  /**
   * 更新连接。
   *
   * 密码字段留空时保留原有密码；显式传 null 才清空。连接处于打开状态时
   * 由宿主先断开，保证后续使用新配置重新建连。
   */
  async update(id, input) {
    const connections2 = this.store.load();
    const index = connections2.findIndex((item) => item.id === id);
    if (index < 0) {
      throw new Error(`Connection not found: ${id}`);
    }
    const next = this.applyInput(connections2[index], input, true);
    next.id = id;
    next.createdAt = connections2[index].createdAt || Date.now();
    this.validate(next);
    const typeChanged = next.type !== connections2[index].type;
    if (typeChanged || JSON.stringify(next) !== JSON.stringify(connections2[index])) {
      await this.beforeDelete(id);
    }
    next.updatedAt = Date.now();
    connections2[index] = next;
    this.store.save(connections2);
    this.logger.logInfo(`\u5DF2\u66F4\u65B0\u8FDE\u63A5 ${next.name} (${next.type})`);
    return this.toPublic(next);
  }
  /** 删除连接；先断开再写回文件。 */
  async remove(id) {
    const connections2 = this.store.load();
    const index = connections2.findIndex((item) => item.id === id);
    if (index < 0) {
      throw new Error(`Connection not found: ${id}`);
    }
    await this.beforeDelete(id);
    const [removed] = connections2.splice(index, 1);
    this.store.save(connections2);
    this.logger.logInfo(`\u5DF2\u5220\u9664\u8FDE\u63A5 ${removed.name} (${removed.type})`);
  }
  /**
   * 测试连接。
   *
   * 传 id 时以已保存配置为底稿，表单中的非空字段覆盖它；这样编辑弹窗
   * 不必把密码回传浏览器也能复用已保存的凭据。SSH 隧道在 finally 中关闭。
   */
  async test(input, id) {
    const saved = id ? this.store.load().find((item) => item.id === id) : void 0;
    if (id && !saved) {
      throw new Error(`Connection not found: ${id}`);
    }
    const type = isDatabaseType(input.type) ? input.type : saved?.type || "mysql" /* MySQL */;
    const base = saved || createDefaultConnectionConfig(type);
    const config = this.applyInput(base, input, Boolean(saved));
    config.type = type;
    this.validate(config);
    const driver = DriverFactory.createDriver(config.type);
    const runtimeConfig = {
      ...config,
      ssl: { ...config.ssl || {} },
      ssh: { ...config.ssh || {} },
      options: { ...config.options || {} },
      tags: [...config.tags || []]
    };
    let tunnel;
    try {
      if (config.ssh?.enabled) {
        const tunnels = new SSHTunnelManager();
        tunnel = await tunnels.createTunnel(
          config.id || "test",
          config.ssh,
          config.host,
          config.port
        );
        runtimeConfig.host = tunnel.localHost;
        runtimeConfig.port = tunnel.localPort;
      }
      const result = await driver.testConnection(runtimeConfig);
      this.logger.logInfo(`\u8FDE\u63A5\u6D4B\u8BD5 ${config.name}: ${result.message}`);
      return result;
    } catch (error) {
      this.logger.logError(`\u8FDE\u63A5\u6D4B\u8BD5\u5931\u8D25\uFF1A${config.name}`, error);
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
  applyInput(base, input, preserveBlankSecrets = false) {
    const next = {
      ...base,
      ssl: { ...base.ssl || {} },
      ssh: { ...base.ssh || {} },
      options: { ...base.options || {} },
      tags: [...base.tags || []]
    };
    if (isDatabaseType(input.type)) {
      next.type = input.type;
    }
    if (input.name !== void 0) {
      next.name = toText(input.name);
    }
    if (input.host !== void 0) {
      next.host = toText(input.host);
    }
    if (input.port !== void 0) {
      next.port = toPort(input.port, next.port);
    }
    if (input.username !== void 0) {
      next.username = toText(input.username);
    }
    if (input.database !== void 0) {
      next.database = toText(input.database);
    }
    if (input.filepath !== void 0) {
      next.filepath = toText(input.filepath);
    }
    if (input.group !== void 0) {
      next.group = toText(input.group);
    }
    if (input.color !== void 0) {
      const color = toText(input.color);
      next.color = /^#[0-9a-f]{3,8}$/i.test(color) ? color : void 0;
    }
    if (input.tags !== void 0) {
      next.tags = Array.isArray(input.tags) ? input.tags.map((tag) => String(tag).trim()).filter(Boolean) : [];
    }
    if (input.options !== void 0 && input.options && typeof input.options === "object") {
      next.options = { ...input.options };
    }
    if (input.password !== void 0) {
      next.password = this.mergeSecret(input.password, next.password, preserveBlankSecrets);
    }
    if (input.ssl !== void 0 && input.ssl && typeof input.ssl === "object") {
      const ssl = input.ssl;
      next.ssl = {
        ...next.ssl,
        mode: isSslMode(ssl.mode) ? ssl.mode : next.ssl.mode,
        caPath: ssl.caPath !== void 0 ? toText(ssl.caPath) : next.ssl.caPath,
        certPath: ssl.certPath !== void 0 ? toText(ssl.certPath) : next.ssl.certPath,
        keyPath: ssl.keyPath !== void 0 ? toText(ssl.keyPath) : next.ssl.keyPath,
        rejectUnauthorized: typeof ssl.rejectUnauthorized === "boolean" ? ssl.rejectUnauthorized : next.ssl.rejectUnauthorized
      };
    }
    if (input.ssh !== void 0 && input.ssh && typeof input.ssh === "object") {
      const ssh = input.ssh;
      const authMethod = ssh.authMethod === "privateKey" || ssh.authMethod === "agent" ? ssh.authMethod : ssh.authMethod === "password" ? "password" : next.ssh.authMethod;
      next.ssh = {
        enabled: typeof ssh.enabled === "boolean" ? ssh.enabled : next.ssh.enabled,
        host: ssh.host !== void 0 ? toText(ssh.host) : next.ssh.host,
        port: ssh.port !== void 0 ? toPort(ssh.port, next.ssh.port || 22) : next.ssh.port,
        username: ssh.username !== void 0 ? toText(ssh.username) : next.ssh.username,
        authMethod,
        password: ssh.password !== void 0 ? this.mergeSecret(ssh.password, next.ssh.password, preserveBlankSecrets) : next.ssh.password,
        privateKeyPath: ssh.privateKeyPath !== void 0 ? toText(ssh.privateKeyPath) : next.ssh.privateKeyPath,
        passphrase: ssh.passphrase !== void 0 ? this.mergeSecret(ssh.passphrase, next.ssh.passphrase, preserveBlankSecrets) : next.ssh.passphrase
      };
    }
    if (next.type === "sqlite" /* SQLite */) {
      next.host = "";
      next.port = 0;
      next.username = "";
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
  mergeSecret(value, current, preserveBlankSecrets) {
    if (value === null) {
      return void 0;
    }
    const text = String(value);
    if (preserveBlankSecrets && text === "") {
      return current;
    }
    return text;
  }
  /** 校验必填字段，错误信息直接展示给页面。 */
  validate(config) {
    if (!config.name) {
      throw new Error("\u8FDE\u63A5\u540D\u79F0\u4E0D\u80FD\u4E3A\u7A7A");
    }
    if (config.type === "sqlite" /* SQLite */ && !config.filepath && !config.database) {
      throw new Error("SQLite \u8FDE\u63A5\u9700\u8981\u586B\u5199\u6570\u636E\u5E93\u6587\u4EF6\u8DEF\u5F84");
    }
    if (config.type !== "sqlite" /* SQLite */ && !config.host) {
      throw new Error("\u4E3B\u673A\u5730\u5740\u4E0D\u80FD\u4E3A\u7A7A");
    }
    if (!Number.isFinite(config.port)) {
      throw new Error("\u7AEF\u53E3\u5FC5\u987B\u662F\u6570\u5B57");
    }
  }
  /** 去掉凭据后返回页面可用的配置。 */
  toPublic(config) {
    const { password, ssh, ...rest } = config;
    return {
      ...rest,
      hasPassword: Boolean(password),
      ssh: {
        enabled: Boolean(ssh?.enabled),
        host: ssh?.host || "",
        port: ssh?.port || 22,
        username: ssh?.username || "",
        authMethod: ssh?.authMethod || "password",
        privateKeyPath: ssh?.privateKeyPath,
        hasPassword: Boolean(ssh?.password),
        hasPassphrase: Boolean(ssh?.passphrase && ssh.passphrase !== "<ask>")
      }
    };
  }
};

// daemon/src/core/mcp/StatementClassifiers.ts
var SQL_READ = /^(select|show|describe|desc|explain|with|use|exists|check|values|table)\b/i;
var SQL_WRITE = /^(insert|update|delete|merge|replace|upsert|load)\b/i;
var SQL_DDL = /^(create|alter|drop|truncate|rename|grant|revoke|comment|vacuum|analyze|call|lock|set|optimize|attach|detach|kill|backup|restore)\b/i;
var SQL_DANGER = [
  // Destructive DDL stays refused even when auto-approve writes is enabled:
  // the point of that mode is INSERT/UPDATE/DELETE/ALTER, not dropping objects.
  { pattern: /^drop\b/i, reason: "DROP is refused for AI calls." },
  { pattern: /^truncate\b/i, reason: "TRUNCATE is refused for AI calls." },
  { pattern: /\binto\s+(outfile|dumpfile)\b/i, reason: "INTO OUTFILE/DUMPFILE is not allowed" },
  { pattern: /\bload_file\s*\(/i, reason: "LOAD_FILE is not allowed" },
  { pattern: /\bload_data\b/i, reason: "LOAD DATA is not allowed" },
  { pattern: /\bpg_read_file\b|\bpg_ls_dir\b|\bcopy\s+.*\bfrom\s+program\b/i, reason: "Server file access functions are not allowed" },
  { pattern: /\bsleep\s*\(|\bbenchmark\s*\(/i, reason: "Sleep/benchmark functions are not allowed" }
];
var sqlClassifier = {
  driverType: "sql",
  split: splitSqlStatements,
  classify(stmt) {
    const clean = stmt.trim();
    for (const { pattern, reason } of SQL_DANGER) {
      if (pattern.test(clean)) {
        return { text: stmt, category: "danger", reason };
      }
    }
    if (SQL_READ.test(clean)) {
      if (/^with\b/i.test(clean) && /\b(insert|update|delete)\b/i.test(
        clean.replace(/^with\b[\s\S]*?\bselect\b[\s\S]*?\)\s*/i, "")
      )) {
        return { text: stmt, category: "write" };
      }
      return { text: stmt, category: "read" };
    }
    if (SQL_WRITE.test(clean)) {
      return { text: stmt, category: "write" };
    }
    if (SQL_DDL.test(clean)) {
      return { text: stmt, category: "ddl" };
    }
    return { text: stmt, category: "ddl", reason: "Unrecognised statement \u2014 treated as DDL and refused." };
  }
};
var clickHouseClassifier = {
  driverType: "clickhouse",
  split: splitSqlStatements,
  classify(stmt) {
    const clean = stmt.trim();
    const upper = clean.toUpperCase();
    if (/^DROP\s+(DATABASE|TABLE|DICTIONARY)\b/i.test(clean)) {
      return { text: stmt, category: "danger", reason: "DROP DATABASE/TABLE is refused for AI calls." };
    }
    if (/^TRUNCATE\b/i.test(clean)) {
      return { text: stmt, category: "danger", reason: "TRUNCATE is refused for AI calls." };
    }
    if (/^ATTACH\b/i.test(clean) || /^DETACH\b/i.test(clean)) {
      return { text: stmt, category: "danger", reason: "ATTACH/DETACH is refused for AI calls." };
    }
    if (/^ALTER\s+TABLE[\s\S]*\bDELETE\s+WHERE\s+(1|true)\b/i.test(clean)) {
      return { text: stmt, category: "danger", reason: "ALTER ... DELETE WHERE 1 removes the whole table." };
    }
    if (/^ALTER\s+TABLE[\s\S]*\b(UPDATE|DELETE)\b/i.test(clean)) {
      return { text: stmt, category: "write", reason: "ClickHouse mutation (asynchronous, cannot be rolled back)." };
    }
    if (/^(SYSTEM|OPTIMIZE|KILL)\b/i.test(clean)) {
      return { text: stmt, category: "ddl", reason: "Administrative ClickHouse commands are refused for AI calls." };
    }
    return sqlClassifier.classify(stmt);
  }
};
var mssqlClassifier = {
  driverType: "mssql",
  split: splitSqlStatements,
  classify(stmt) {
    const clean = stmt.trim();
    if (/\bxp_cmdshell\b/i.test(clean)) {
      return { text: stmt, category: "danger", reason: "xp_cmdshell is refused." };
    }
    if (/^SHUTDOWN\b/i.test(clean)) {
      return { text: stmt, category: "danger", reason: "SHUTDOWN is refused." };
    }
    if (/\bsp_configure\b/i.test(clean)) {
      return { text: stmt, category: "danger", reason: "sp_configure is refused." };
    }
    if (/^TRUNCATE\s+TABLE\b/i.test(clean)) {
      return { text: stmt, category: "danger", reason: "TRUNCATE TABLE (no WHERE) is refused for AI calls." };
    }
    if (/^BULK\s+INSERT\b/i.test(clean)) {
      return { text: stmt, category: "danger", reason: "BULK INSERT is refused." };
    }
    if (/^DROP\s+(DATABASE|TABLE)\b/i.test(clean)) {
      return { text: stmt, category: "danger", reason: "DROP DATABASE/TABLE is refused for AI calls." };
    }
    if (/^(BACKUP|RESTORE)\b/i.test(clean)) {
      return { text: stmt, category: "danger", reason: "BACKUP/RESTORE is refused." };
    }
    if (/^KILL\b/i.test(clean)) {
      return { text: stmt, category: "danger", reason: "KILL is refused." };
    }
    if (/^SET\s+STATISTICS\b/i.test(clean)) {
      return { text: stmt, category: "read" };
    }
    return sqlClassifier.classify(stmt);
  }
};
var redisClassifier = {
  driverType: "redis",
  split: splitRedisCommands,
  classify(stmt) {
    const category = classifyRedisCommand(stmt);
    const command = stmt.trim().split(/\s+/)[0]?.toUpperCase() ?? "";
    if (category === "danger") {
      return { text: stmt, category: "danger", reason: `Command "${command}" is blocked (destructive / administrative).` };
    }
    return { text: stmt, category: category === "write" ? "write" : "read" };
  }
};
var ES_READ_PATHS = /\/(_search|_count|_msearch|_mget|_explain|_field_caps|_cat\/|_analyze|_validate)(\/|\?|$)/;
var ES_DANGER_PATHS = /\/(_delete_by_query|_close|_flush|_cache\/clear|_cluster\/|_reindex|_forcemerge|_shrink|_snapshot\/)/;
var elasticsearchClassifier = {
  driverType: "elasticsearch",
  split: splitEsRequests,
  classify(stmt) {
    const { method, path: path5 } = parseEsRequest(stmt);
    if (ES_DANGER_PATHS.test(path5)) {
      return { text: stmt, category: "danger", reason: `Endpoint "${path5}" is refused for AI calls.` };
    }
    if (method === "DELETE") {
      if (/_doc\//.test(path5)) {
        return { text: stmt, category: "write" };
      }
      return { text: stmt, category: "danger", reason: `DELETE ${path5} is refused for AI calls.` };
    }
    if (method === "GET" || method === "HEAD") {
      return { text: stmt, category: "read" };
    }
    if (method === "POST" && ES_READ_PATHS.test(path5)) {
      return { text: stmt, category: "read" };
    }
    if ((method === "POST" || method === "PUT") && /(_doc|_update|_bulk|_index|_create)\b/.test(path5)) {
      return { text: stmt, category: "write" };
    }
    if (method === "PUT") {
      return { text: stmt, category: "write", reason: "Index creation/update." };
    }
    return { text: stmt, category: "write", reason: "Unrecognised request \u2014 treated as write." };
  }
};
var MONGO_READ_METHODS = /* @__PURE__ */ new Set(["find", "findone", "countdocuments", "estimateddocumentcount", "distinct", "aggregate", "explain"]);
var MONGO_DANGER_METHODS = /* @__PURE__ */ new Set(["dropdatabase", "drop", "eval", "shutdownserver", "mapreduce"]);
var mongodbClassifier = {
  driverType: "mongodb",
  split: splitMongoStatements2,
  classify(stmt) {
    const clean = stmt.trim();
    const match = clean.match(/^db\s*\.\s*([A-Za-z0-9_$-]+)\s*\.\s*([A-Za-z0-9_$]+)\s*\(([\s\S]*)\)\s*$/);
    if (!match) {
      if (/^use\s+\S+$/i.test(clean)) {
        return { text: stmt, category: "read", reason: "Database context switch." };
      }
      return { text: stmt, category: "write", reason: "Unrecognised command \u2014 treated as write." };
    }
    const method = match[2].toLowerCase();
    const args = match[3];
    if (MONGO_DANGER_METHODS.has(method)) {
      return { text: stmt, category: "danger", reason: `Method "${match[2]}" is refused for AI calls.` };
    }
    if (method === "aggregate" && /\$(out|merge)\b/.test(args)) {
      return { text: stmt, category: "write", reason: "Aggregation pipeline writes via $out/$merge." };
    }
    if ((method === "deletemany" || method === "updatemany") && /^\s*\{\s*\}\s*(,|\)|$)/.test(args)) {
      return { text: stmt, category: "danger", reason: `"${match[2]}" with an empty filter affects the whole collection.` };
    }
    if (MONGO_READ_METHODS.has(method)) {
      return { text: stmt, category: "read" };
    }
    return { text: stmt, category: "write" };
  }
};
var REGISTRY = /* @__PURE__ */ new Map();
function register(classifier, ...types2) {
  for (const type of types2) {
    REGISTRY.set(type, classifier);
  }
}
register(sqlClassifier, "mysql", "mariadb", "postgresql", "sqlite");
register(clickHouseClassifier, "clickhouse");
register(mssqlClassifier, "mssql");
register(redisClassifier, "redis");
register(elasticsearchClassifier, "elasticsearch");
register(mongodbClassifier, "mongodb");
function getClassifier(driverType) {
  if (driverType && REGISTRY.has(driverType)) {
    return REGISTRY.get(driverType);
  }
  return sqlClassifier;
}
function splitSqlStatements(sql) {
  const statements = [];
  let current = "";
  let inSingle = false;
  let inDouble = false;
  let inBacktick = false;
  let inLineComment = false;
  let inBlockComment = false;
  let inDollarQuote = null;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (inLineComment) {
      current += ch;
      if (ch === "\n") {
        inLineComment = false;
      }
      continue;
    }
    if (inBlockComment) {
      current += ch;
      if (ch === "*" && next === "/") {
        current += "/";
        i++;
        inBlockComment = false;
      }
      continue;
    }
    if (inSingle) {
      current += ch;
      if (ch === "'" && next === "'") {
        current += "'";
        i++;
      } else if (ch === "\\") {
        current += next ?? "";
        i++;
      } else if (ch === "'") {
        inSingle = false;
      }
      continue;
    }
    if (inDouble) {
      current += ch;
      if (ch === '"' && next === '"') {
        current += '"';
        i++;
      } else if (ch === '"') {
        inDouble = false;
      }
      continue;
    }
    if (inBacktick) {
      current += ch;
      if (ch === "`") {
        inBacktick = false;
      }
      continue;
    }
    if (inDollarQuote) {
      current += ch;
      if (sql.startsWith(inDollarQuote, i)) {
        current += inDollarQuote.slice(1);
        i += inDollarQuote.length - 1;
        inDollarQuote = null;
      }
      continue;
    }
    if (ch === "-" && next === "-") {
      current += "--";
      i++;
      inLineComment = true;
      continue;
    }
    if (ch === "/" && next === "*") {
      current += "/*";
      i++;
      inBlockComment = true;
      continue;
    }
    if (ch === ";") {
      if (current.trim()) {
        statements.push(current.trim());
      }
      current = "";
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      current += ch;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      current += ch;
      continue;
    }
    if (ch === "`") {
      inBacktick = true;
      current += ch;
      continue;
    }
    if (ch === "$") {
      const m = /^\$[A-Za-z_]*\$/.exec(sql.slice(i));
      if (m) {
        inDollarQuote = m[0];
        current += m[0];
        i += m[0].length - 1;
        continue;
      }
    }
    current += ch;
  }
  if (current.trim()) {
    statements.push(current.trim());
  }
  return statements;
}
function splitEsRequests(text) {
  const blocks = [];
  let current = [];
  for (const line of text.split("\n")) {
    if (/^\s*(GET|POST|PUT|DELETE|HEAD)\s+\//i.test(line) && current.length > 0) {
      blocks.push(current.join("\n"));
      current = [];
    }
    current.push(line);
  }
  if (current.length > 0) {
    blocks.push(current.join("\n"));
  }
  return blocks.map((b) => b.trim()).filter(Boolean);
}
function parseEsRequest(text) {
  const match = text.match(/^\s*(GET|POST|PUT|DELETE|HEAD)\s+(\/\S*)/i);
  if (!match) {
    return { method: "POST", path: "/_search" };
  }
  return { method: match[1].toUpperCase(), path: match[2] };
}
function splitMongoStatements2(text) {
  const blocks = [];
  let current = [];
  let depth = 0;
  for (const line of text.split("\n")) {
    const starts = depth === 0 && /^\s*(db\s*\.|use\s)/.test(line) && current.length > 0;
    if (starts) {
      blocks.push(current.join("\n"));
      current = [];
    }
    current.push(line);
    for (const ch of line) {
      if (ch === "{" || ch === "[") {
        depth++;
      }
      if (ch === "}" || ch === "]") {
        depth = Math.max(0, depth - 1);
      }
    }
  }
  if (current.length > 0) {
    blocks.push(current.join("\n"));
  }
  return blocks.map((b) => b.trim()).filter(Boolean);
}

// daemon/src/core/mcp/SecurityGuard.ts
function stripComments(sql) {
  return splitSqlStatements(sql).join("; ");
}
var SecurityGuard = class {
  /**
   * Validate a statement before execution.
   * @param readOnly when true, only read statements pass.
   * @param allowWrite when true (write mode), INSERT/UPDATE/DELETE pass but DDL does not.
   * @param allowDdl when true (auto-approve writes), CREATE/ALTER also pass.
   *   Statements classified as `danger` (DROP, TRUNCATE, server file/admin
   *   access) are refused no matter what.
   * @param driverType driver-aware classification (SQL / redis / es / mongo / ...).
   */
  validate(text, opts) {
    const classifier = getClassifier(opts.driverType);
    const statements = classifier.split(text);
    if (statements.length === 0) {
      return { ok: false, reason: "Empty statement" };
    }
    if (classifier.driverType === "sql" && statements.length > 1) {
      return { ok: false, reason: "Multiple statements are not allowed. Execute one statement at a time." };
    }
    const classified = statements.map((stmt) => classifier.classify(stmt));
    const danger = classified.find((c) => c.category === "danger");
    if (danger) {
      return { ok: false, reason: danger.reason ?? "Blocked statement." };
    }
    if (opts.readOnly) {
      const offending = classified.find((c) => c.category !== "read");
      if (offending) {
        const label = firstToken(offending.text);
        return { ok: false, reason: `Read-only mode: "${label}" (${offending.category}) is not allowed.` };
      }
      return { ok: true, statements };
    }
    const ddl = classified.find((c) => c.category === "ddl");
    if (ddl && !opts.allowDdl) {
      return { ok: false, reason: ddl.reason ?? "DDL statements (CREATE/ALTER/DROP/TRUNCATE...) are not allowed via AI tools. Use the Sqlens UI instead." };
    }
    const hasWrite = classified.some((c) => c.category === "write");
    if (hasWrite && !opts.allowWrite) {
      return { ok: false, reason: 'Write statements are not allowed (sqlens.mcp.writeMode = "deny").' };
    }
    if (!hasWrite && !(ddl && opts.allowDdl)) {
      return { ok: false, reason: "Statement is not allowed." };
    }
    if (classifier.driverType === "sql") {
      const unbounded = statements.find((s) => /^(update|delete)\b/i.test(s.trim()) && !/\bwhere\b/i.test(s));
      if (unbounded) {
        return { ok: false, reason: "UPDATE/DELETE without a WHERE clause is not allowed." };
      }
    }
    if (classifier.driverType === "clickhouse") {
      const unbounded = statements.find((s) => /^ALTER\s+TABLE[\s\S]*\b(UPDATE|DELETE)\b/i.test(s.trim()) && !/\bwhere\b/i.test(s));
      if (unbounded) {
        return { ok: false, reason: "ClickHouse mutations require a WHERE clause." };
      }
    }
    if (classifier.driverType === "mssql") {
      const unbounded = statements.find((s) => /^(update|delete)\b/i.test(s.trim()) && !/\bwhere\b/i.test(s));
      if (unbounded) {
        return { ok: false, reason: "UPDATE/DELETE without a WHERE clause is not allowed." };
      }
    }
    return { ok: true, statements };
  }
  /** Mask values of columns that look sensitive. */
  maskRows(columns, rows) {
    const sensitive = /pass|pwd|secret|token|salt|api[_-]?key|private[_-]?key|credential/i;
    const maskIdx = /* @__PURE__ */ new Set();
    columns.forEach((c, i) => {
      if (sensitive.test(c)) {
        maskIdx.add(i);
      }
    });
    if (maskIdx.size === 0) {
      return { columns, rows, maskedCount: 0 };
    }
    const masked = rows.map((row) => row.map((v, i) => maskIdx.has(i) && v != null && v !== "" ? "***" : v));
    return { columns, rows: masked, maskedCount: maskIdx.size };
  }
  /** Extract a leading table name for activity display (best effort). */
  extractTable(sql) {
    const m = /(?:from|into|update|join|table)\s+([`"[]?[\w$]+[`"\]]?(?:\s*\.\s*[`"[]?[\w$]+[`"\]]?)?)/i.exec(stripComments(sql));
    return m ? m[1].replace(/[`"[\]]/g, "") : void 0;
  }
};
function firstToken(text) {
  return text.trim().split(/[\s(]/)[0]?.slice(0, 40) ?? text.slice(0, 40);
}

// daemon/src/services/grid.ts
function escapeLikePattern(value) {
  return value.replace(/[!%_]/g, (match) => `!${match}`);
}
function buildColumnFilterSql(driver, columns, filters) {
  if (!Array.isArray(filters)) {
    return [];
  }
  const clauses = [];
  for (const filter of filters) {
    const colName = columns[filter.column];
    if (!colName) {
      continue;
    }
    const col = driver.escapeIdentifier(colName);
    const op = filter.operator || "like";
    const value = String(filter.value ?? "").trim();
    const like = (pattern) => `${col} LIKE ${driver.escapeValue(pattern)} ESCAPE ${driver.escapeValue("!")}`;
    if (op === "null") {
      clauses.push(`${col} IS NULL`);
    } else if (op === "notNull") {
      clauses.push(`${col} IS NOT NULL`);
    } else if (op === "empty") {
      clauses.push(`(${col} IS NULL OR ${col} = ${driver.escapeValue("")})`);
    } else if (op === "notEmpty") {
      clauses.push(`(${col} IS NOT NULL AND ${col} <> ${driver.escapeValue("")})`);
    } else {
      if (!value) {
        continue;
      }
      if (op === "like") {
        clauses.push(like(`%${escapeLikePattern(value)}%`));
      } else if (op === "startsWith") {
        clauses.push(like(`${escapeLikePattern(value)}%`));
      } else if (op === "endsWith") {
        clauses.push(like(`%${escapeLikePattern(value)}`));
      } else if (op === "eq") {
        clauses.push(`${col} = ${driver.escapeValue(value)}`);
      } else if (op === "neq") {
        clauses.push(`${col} <> ${driver.escapeValue(value)}`);
      } else if (op === "gt") {
        clauses.push(`${col} > ${driver.escapeValue(value)}`);
      } else if (op === "gte") {
        clauses.push(`${col} >= ${driver.escapeValue(value)}`);
      } else if (op === "lt") {
        clauses.push(`${col} < ${driver.escapeValue(value)}`);
      } else if (op === "lte") {
        clauses.push(`${col} <= ${driver.escapeValue(value)}`);
      }
    }
  }
  return clauses;
}
function appendWhereClauses(sql, whereFilter, columnFilterClauses) {
  const clauses = [];
  if (whereFilter && whereFilter.trim()) {
    clauses.push(`(${whereFilter})`);
  }
  clauses.push(...columnFilterClauses.map((clause) => `(${clause})`));
  return clauses.length > 0 ? `${sql} WHERE ${clauses.join(" AND ")}` : sql;
}
function csvEscape(value) {
  const text = value === null || value === void 0 ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
  return text.includes(",") || /["\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
function tsvEscape(value) {
  const text = value === null || value === void 0 ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
  return text.includes("	") || /["\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
function extractSingleTableFromQuery(sql) {
  if (!sql) {
    return void 0;
  }
  const cleaned = sql.replace(/--[^\n]*/g, " ").replace(/\/\*[\s\S]*?\*\//g, " ");
  if (/\b(join|union|group\s+by|having|distinct|intersect|except)\b/i.test(cleaned)) {
    return void 0;
  }
  const ident = '(?:`[^`]+`|"[^"]+"|\\[[^\\]]+\\]|[A-Za-z_][\\w$]*)';
  const match = cleaned.match(new RegExp(`\\bfrom\\s+(${ident}(?:\\s*\\.\\s*${ident})?)`, "i"));
  if (!match) {
    return void 0;
  }
  return match[1].replace(/[`"[\]]/g, "");
}
function resolveGridEditTarget(tableName, schemaName, querySql) {
  if (tableName) {
    return { tableName, schemaName };
  }
  const parsed = extractSingleTableFromQuery(querySql);
  if (!parsed) {
    return { tableName: void 0, schemaName };
  }
  if (parsed.includes(".")) {
    const [schema, table] = parsed.split(".");
    return { tableName: table, schemaName: schema };
  }
  return { tableName: parsed, schemaName };
}
var GridService = class {
  constructor(connections2, settings2) {
    this.connections = connections2;
    this.settings = settings2;
  }
  logger = Logger.getInstance();
  /**
   * 读取一页网格数据。
   *
   * 优先使用驱动自身的分页查询（Elasticsearch、MongoDB 等），该路径与
   * 源扩展一致，不追加筛选和排序；SQL 驱动则按表名生成 SELECT，并用
   * limit + 1 判断是否还有下一页。
   */
  async page(request) {
    if (this.isRedisGridRequest(request)) {
      return this.redisPage(request);
    }
    const { driver, table, schema, columns } = this.prepareQuery(request);
    const pageSize = this.pageSize(request.pageSize);
    const page = Math.max(0, Math.floor(Number(request.page) || 0));
    const pageAware = driver;
    if (typeof pageAware.pageQuery === "function") {
      const querySql = pageAware.pageQuery(table, pageSize + 1, schema, page * pageSize);
      const result2 = serializeQueryResult(await driver.query(querySql));
      const hasMore2 = result2.rows.length > pageSize;
      const pageResult2 = hasMore2 ? { ...result2, rows: result2.rows.slice(0, pageSize) } : result2;
      this.logger.logInfo(`[grid] page via driver: ${driver.driverType} ${this.displayName(table, schema)} page=${page}`);
      return { page, hasMore: hasMore2, pageSize, querySql, result: pageResult2 };
    }
    let sql = `SELECT * FROM ${this.qualified(driver, table, schema)}`;
    const columnNames = columns.map((column) => column.name);
    const columnFilterClauses = buildColumnFilterSql(driver, columnNames, request.columnFilters);
    sql = appendWhereClauses(sql, request.whereFilter, columnFilterClauses);
    const sortStates = Array.isArray(request.sortStates) ? request.sortStates : [];
    if (sortStates.length > 0) {
      const orderParts = sortStates.map((state) => {
        const colName = columnNames[state.column];
        if (!colName) {
          return null;
        }
        return `${driver.escapeIdentifier(colName)} ${state.direction === "desc" ? "DESC" : "ASC"}`;
      }).filter(Boolean).join(", ");
      if (orderParts) {
        sql += ` ORDER BY ${orderParts}`;
      }
    }
    sql += ` ${driver.paginationSQL(pageSize + 1, page * pageSize)}`;
    const result = serializeQueryResult(await driver.query(sql));
    const hasMore = result.rows.length > pageSize;
    const pageResult = hasMore ? { ...result, rows: result.rows.slice(0, pageSize) } : result;
    this.logger.logInfo(`[grid] page: ${driver.driverType} ${this.displayName(table, schema)} page=${page} size=${pageSize}`);
    return { page, hasMore, pageSize, querySql: sql, result: pageResult };
  }
  /**
   * 统计筛选后的总行数。
   *
   * 与源扩展一致，只统计物理表；查询结果页签不提供总数。
   */
  async count(request) {
    const { driver, table, schema, columns } = this.prepareQuery(request);
    let sql = `SELECT COUNT(*) AS total FROM ${this.qualified(driver, table, schema)}`;
    const columnFilterClauses = buildColumnFilterSql(
      driver,
      columns.map((column) => column.name),
      request.columnFilters
    );
    sql = appendWhereClauses(sql, request.whereFilter, columnFilterClauses);
    const result = serializeQueryResult(await driver.query(sql));
    const firstRow = result.rows[0];
    const totalRows = Array.isArray(firstRow) ? Number(firstRow[0] ?? 0) : Number(firstRow?.total ?? firstRow?.TOTAL ?? 0);
    this.logger.logInfo(`[grid] count: ${driver.driverType} ${this.displayName(table, schema)} total=${totalRows}`);
    return { totalRows, querySql: sql };
  }
  /**
   * 导出整表筛选结果用于复制。
   *
   * 复制走服务端是为了拿到全部筛选结果，而不是页面当前页；返回文本
   * 由页面写入剪贴板，服务端不接触系统剪贴板。
   */
  async copy(request) {
    const { driver, table, schema, columns } = this.prepareQuery(request);
    const format = request.format === "tsv" ? "tsv" : "csv";
    const includeHeader = request.includeHeader !== false;
    const separator = format === "tsv" ? "	" : ",";
    const escapeCell = format === "tsv" ? tsvEscape : csvEscape;
    let sql = `SELECT * FROM ${this.qualified(driver, table, schema)}`;
    const columnNames = columns.map((column) => column.name);
    const columnFilterClauses = buildColumnFilterSql(driver, columnNames, request.columnFilters);
    sql = appendWhereClauses(sql, request.whereFilter, columnFilterClauses);
    const sortStates = Array.isArray(request.sortStates) ? request.sortStates : [];
    if (sortStates.length > 0) {
      const orderParts = sortStates.map((state) => {
        const colName = columnNames[state.column];
        if (!colName) {
          return null;
        }
        return `${driver.escapeIdentifier(colName)} ${state.direction === "desc" ? "DESC" : "ASC"}`;
      }).filter(Boolean).join(", ");
      if (orderParts) {
        sql += ` ORDER BY ${orderParts}`;
      }
    }
    const result = await driver.query(sql);
    const header = columnNames.map((name) => escapeCell(name)).join(separator);
    const body = result.rows.map((row) => row.map(escapeCell).join(separator)).join("\n");
    const text = includeHeader ? `${header}
${body}` : body;
    this.logger.logInfo(`[grid] copy: ${driver.driverType} ${this.displayName(table, schema)} rows=${result.rows.length} format=${format}`);
    return { text, rowCount: result.rows.length, querySql: sql };
  }
  /**
   * 校验网格查询请求并解析驱动、表名与列信息。
   *
   * 分页、计数和复制都只针对物理表，因此表名缺失时直接拒绝；列信息
   * 用于列筛选与排序，缺失时允许继续，但相关条件会被忽略。
   */
  prepareQuery(request) {
    const table = String(request.table ?? "").trim();
    if (!table) {
      throw new Error("table is required");
    }
    const schema = request.schema ? String(request.schema) : void 0;
    const columns = Array.isArray(request.columns) ? request.columns : [];
    const { driver } = this.connections.getDriver(request.connectionId);
    return { driver, table, schema, columns };
  }
  /** 读取请求页大小，非法值回退到设置或 1000。 */
  pageSize(value) {
    const requested = Number(value);
    if (Number.isFinite(requested) && requested > 0) {
      return Math.floor(requested);
    }
    const configured = Number(this.settings.get().defaultRowsPerPage);
    return Number.isFinite(configured) && configured > 0 ? Math.floor(configured) : 1e3;
  }
  /**
   * 判断网格请求是否对应 Redis 的原生数据视图。
   *
   * Redis 的键分组与编码键名不是 SQL 表，交给通用分页会生成 SELECT，
   * 因此这里单独识别，后续按驱动提供的原生读取接口分页。
   */
  isRedisGridRequest(request) {
    const { driver } = this.connections.getDriver(request.connectionId);
    if (driver.driverType !== "redis") {
      return false;
    }
    return Boolean(
      request.table && isRedisGroup(request.table) || request.table && decodeRedisKeyTable(request.table)
    );
  }
  /**
   * 读取 Redis 原生网格的一页数据。
   *
   * 键分组走 SCAN，单键条目走 GET/HSCAN/LRANGE 等官方命令，
   * 保持与左栏键浏览、编辑器命令执行同一套结果结构。
   */
  async redisPage(request) {
    const { driver } = this.connections.getDriver(request.connectionId);
    const redis = driver;
    if (typeof redis.getKeyList !== "function" || typeof redis.getEntryList !== "function") {
      throw new Error("\u5F53\u524D Redis \u9A71\u52A8\u4E0D\u652F\u6301\u539F\u751F\u7F51\u683C\u5206\u9875");
    }
    const pageSize = this.pageSize(request.pageSize);
    const page = Math.max(0, Math.floor(Number(request.page) || 0));
    const table = String(request.table ?? "");
    const decoded = decodeRedisKeyTable(table);
    const data = decoded ? await redis.getEntryList(decoded.type, decoded.key, page, pageSize) : await redis.getKeyList(table, page, pageSize, request.whereFilter || void 0);
    const result = serializeQueryResult(data.result);
    const command = decoded ? `${decoded.type.toUpperCase()} ${decoded.key}` : `SCAN ${page} MATCH ${request.whereFilter || "*"}`;
    this.logger.logInfo(`[grid] page via redis driver: ${this.displayName(table, request.schema)} page=${page}`);
    return { page, hasMore: data.hasMore, pageSize, querySql: command, result };
  }
  /** 生成带 schema 的转义表名。 */
  qualified(driver, table, schema) {
    return schema ? `${driver.escapeIdentifier(schema)}.${driver.escapeIdentifier(table)}` : driver.escapeIdentifier(table);
  }
  /** 生成日志中的表显示名。 */
  displayName(table, schema) {
    return schema ? `${schema}.${table}` : table;
  }
  /**
   * 生成变更预览 SQL。
   *
   * 只做字符串拼接，不执行任何语句；目标表无法确定时直接报错。
   */
  preview(request) {
    const { driver, target, columns, rows } = this.prepare(request);
    const rowPreviewer = driver;
    if (typeof rowPreviewer.previewRowEdits === "function") {
      const pkColumns = columns.filter((column) => column.isPrimaryKey).map((column) => column.name);
      const preview = rowPreviewer.previewRowEdits(
        target.tableName,
        rows,
        columns.map((column) => column.name),
        pkColumns,
        target.schemaName
      );
      this.logger.logInfo(`[grid] preview via driver: ${driver.driverType} ${preview.count} change(s)`);
      return { sql: preview.text, count: preview.count };
    }
    const statements = this.buildStatements(driver, target, columns, rows);
    const sql = statements.length ? `-- Preview: ${statements.length} changes

${statements.join("\n\n")}
` : "";
    return { sql, count: statements.length };
  }
  /**
   * 应用变更。
   *
   * 驱动实现 applyRowEdits 时优先使用驱动能力；否则逐条执行生成的 DML。
   * 返回实际执行的语句数与驱动报告的应用行数。
   */
  async apply(request) {
    const { driver, target, columns, rows } = this.prepare(request);
    const rowEditor = driver;
    if (typeof rowEditor.applyRowEdits === "function") {
      const pkColumns = columns.filter((column) => column.isPrimaryKey).map((column) => column.name);
      const applied = await rowEditor.applyRowEdits(
        target.tableName,
        rows,
        columns.map((column) => column.name),
        pkColumns,
        target.schemaName
      );
      this.logger.logInfo(`Grid edits applied by driver: ${applied} row(s)`);
      return { applied, statements: applied, sql: "" };
    }
    const statements = this.buildStatements(driver, target, columns, rows);
    if (!statements.length) {
      return { applied: 0, statements: 0, sql: "" };
    }
    for (const statement of statements) {
      await driver.query(statement);
    }
    this.logger.logInfo(`Grid edits applied: ${statements.length} statement(s)`);
    return { applied: statements.length, statements: statements.length, sql: statements.join("\n\n") };
  }
  /** 校验请求并解析连接、驱动与目标表。 */
  prepare(request) {
    const columns = Array.isArray(request.columns) ? request.columns : [];
    const rows = Array.isArray(request.rows) ? request.rows : [];
    if (!columns.length) {
      throw new Error("\u7ED3\u679C\u5217\u4FE1\u606F\u7F3A\u5931\uFF0C\u65E0\u6CD5\u7F16\u8F91");
    }
    if (!rows.length) {
      throw new Error("\u6CA1\u6709\u9700\u8981\u4FDD\u5B58\u7684\u53D8\u66F4");
    }
    const target = resolveGridEditTarget(request.table, request.schema, request.querySql);
    if (!target.tableName) {
      throw new Error("\u4EC5\u652F\u6301\u7B80\u5355\u5355\u8868\u67E5\u8BE2\uFF08\u4E0D\u542B JOIN / UNION / GROUP BY\uFF09\u7684\u7ED3\u679C\u7F16\u8F91");
    }
    const { driver } = this.connections.getDriver(request.connectionId);
    return {
      driver,
      target: { ...target, tableName: target.tableName },
      columns,
      rows
    };
  }
  /**
   * 把行变更转换为 DML 语句。
   *
   * 修改与删除优先使用主键定位；无主键时退回全部列，并要求原始值
   * 完整匹配。插入跳过 null 列，让数据库使用默认值。
   */
  buildStatements(driver, target, columns, rows) {
    const tableName = target.tableName;
    const escapedTable = target.schemaName ? `${driver.escapeIdentifier(target.schemaName)}.${driver.escapeIdentifier(tableName)}` : driver.escapeIdentifier(tableName);
    const columnNames = columns.map((column) => column.name);
    const pkColumns = columns.filter((column) => column.isPrimaryKey).map((column) => column.name);
    const identityColumns = columns.filter((column) => column.isAutoIncrement).map((column) => column.name);
    const whereColumns = pkColumns.length > 0 ? pkColumns : columnNames;
    const statements = [];
    for (const row of rows) {
      if (row.status === "modified") {
        const sets = (row.changedCols || []).filter((index) => Number.isInteger(index) && index >= 0 && index < columnNames.length).map((index) => `${driver.escapeIdentifier(columnNames[index])} = ${driver.escapeValue(row.data[index])}`).join(", ");
        if (!sets) {
          continue;
        }
        statements.push(`UPDATE ${escapedTable} SET ${sets} WHERE ${this.buildWhere(driver, whereColumns, columnNames, row.original)}`);
      } else if (row.status === "added") {
        const values = columnNames.map((name, index) => ({ name, value: row.data[index] })).filter((item) => item.value !== null && item.value !== void 0);
        if (!values.length) {
          continue;
        }
        const insert = `INSERT INTO ${escapedTable} (${values.map((item) => driver.escapeIdentifier(item.name)).join(", ")}) VALUES (${values.map((item) => driver.escapeValue(item.value)).join(", ")})`;
        const writesIdentity = driver.driverType === "mssql" && values.some((item) => identityColumns.includes(item.name));
        if (writesIdentity) {
          statements.push(`SET IDENTITY_INSERT ${escapedTable} ON`);
          statements.push(insert);
          statements.push(`SET IDENTITY_INSERT ${escapedTable} OFF`);
        } else {
          statements.push(insert);
        }
      } else if (row.status === "deleted") {
        statements.push(`DELETE FROM ${escapedTable} WHERE ${this.buildWhere(driver, whereColumns, columnNames, row.original)}`);
      }
    }
    return statements;
  }
  /** 按定位列生成 WHERE 子句，null 使用 IS NULL。 */
  buildWhere(driver, whereColumns, columnNames, original) {
    return whereColumns.map((column) => {
      const index = columnNames.indexOf(column);
      const value = original?.[index];
      return value === null || value === void 0 ? `${driver.escapeIdentifier(column)} IS NULL` : `${driver.escapeIdentifier(column)} = ${driver.escapeValue(value)}`;
    }).join(" AND ");
  }
};

// daemon/src/services/query.ts
var LIMIT_PUSHDOWN_DRIVERS = /* @__PURE__ */ new Set(["mysql", "mariadb", "postgresql", "sqlite", "clickhouse"]);
function stripSqlNoise(sql, hashComment) {
  let out = "";
  let i = 0;
  const length = sql.length;
  while (i < length) {
    const char = sql[i];
    const next = sql[i + 1];
    if (char === "-" && next === "-" || hashComment && char === "#") {
      while (i < length && sql[i] !== "\n") {
        out += " ";
        i += 1;
      }
      continue;
    }
    if (char === "/" && next === "*") {
      out += "  ";
      i += 2;
      while (i < length && !(sql[i] === "*" && sql[i + 1] === "/")) {
        out += sql[i] === "\n" ? "\n" : " ";
        i += 1;
      }
      if (i < length) {
        out += "  ";
        i += 2;
      }
      continue;
    }
    if (char === "'" || char === '"' || char === "`") {
      const quote = char;
      out += " ";
      i += 1;
      while (i < length) {
        if (sql[i] === "\\" && quote !== "`") {
          out += "  ";
          i += 2;
          continue;
        }
        if (sql[i] === quote) {
          if (sql[i + 1] === quote) {
            out += "  ";
            i += 2;
            continue;
          }
          out += " ";
          i += 1;
          break;
        }
        out += sql[i] === "\n" ? "\n" : " ";
        i += 1;
      }
      continue;
    }
    out += char;
    i += 1;
  }
  return out;
}
function checkSqlRewrite(sql, driverType) {
  const text = String(sql ?? "").trim();
  if (!LIMIT_PUSHDOWN_DRIVERS.has(driverType)) {
    return { sql: text, applied: false, reason: "driver" };
  }
  const body = text.replace(/[\s;]+$/, "");
  const hashComment = driverType === "mysql" || driverType === "mariadb";
  const code = stripSqlNoise(body, hashComment).trim();
  if (!code) {
    return { sql: text, applied: false, reason: "empty" };
  }
  if (!/^(select|with)\b/i.test(code)) {
    return { sql: text, applied: false, reason: "notSelect" };
  }
  if (code.includes(";")) {
    return { sql: text, applied: false, reason: "multiStatement" };
  }
  if (/\b(limit|offset|fetch|into|format|settings|for\s+update|for\s+share|lock\s+in\s+share\s+mode)\b/i.test(code)) {
    return { sql: text, applied: false, reason: "clause" };
  }
  if (/\\[gG]\s*$/.test(code)) {
    return { sql: text, applied: false, reason: "terminator" };
  }
  if (/\b(insert|update|delete|merge|create|drop|alter|truncate|grant|revoke)\b/i.test(code)) {
    return { sql: text, applied: false, reason: "writeKeyword" };
  }
  return { sql: body, applied: true };
}
function applyQueryFilters(entry, sql, columns, filters) {
  const warnings = [];
  if (!filters) {
    return { sql, warnings };
  }
  const columnNames = columns.map((column) => column.name);
  const columnFilters = buildColumnFilterSql(entry.driver, columnNames, filters.columnFilters);
  let filtered = appendWhereClauses(sql, filters.whereFilter, columnFilters);
  if (filtered !== sql) {
    warnings.push("\u7B5B\u9009\u6761\u4EF6\u5DF2\u4E0B\u63A8\u670D\u52A1\u7AEF");
  }
  const sortStates = Array.isArray(filters.sortStates) ? filters.sortStates : [];
  const orderParts = sortStates.map((state) => {
    if (!Number.isInteger(state?.column) || state.column < 0 || state.column >= columnNames.length) {
      return null;
    }
    const direction = state.direction === "desc" ? "DESC" : "ASC";
    return `${entry.driver.escapeIdentifier(columnNames[state.column])} ${direction}`;
  }).filter(Boolean).join(", ");
  if (orderParts) {
    filtered += ` ORDER BY ${orderParts}`;
    warnings.push("\u6392\u5E8F\u6761\u4EF6\u5DF2\u4E0B\u63A8\u670D\u52A1\u7AEF");
  }
  return { sql: filtered, warnings };
}
function applyLimitPushdown(sql, maxRows, driverType) {
  const text = String(sql ?? "").trim();
  if (!LIMIT_PUSHDOWN_DRIVERS.has(driverType)) {
    return { sql: text, applied: false };
  }
  if (!Number.isFinite(maxRows) || maxRows <= 0) {
    return { sql: text, applied: false };
  }
  const rewrite = checkSqlRewrite(text, driverType);
  if (!rewrite.applied) {
    return { sql: text, applied: false };
  }
  return { sql: `${rewrite.sql}
LIMIT ${Math.floor(maxRows) + 1}`, applied: true };
}
function serializeCell(value) {
  if (value === null || value === void 0) {
    return null;
  }
  if (Buffer.isBuffer(value)) {
    return value.toString("utf8");
  }
  if (typeof value === "bigint") {
    return value.toString();
  }
  if (typeof value === "object") {
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return value;
}
function serializeQueryResult(result) {
  const serializeRows = (rows) => rows.map((row) => row.map(serializeCell));
  return {
    ...result,
    rows: serializeRows(result.rows),
    ...result.resultSets ? { resultSets: result.resultSets.map((set) => ({ columns: set.columns, rows: serializeRows(set.rows) })) } : {}
  };
}
var QueryService = class {
  constructor(connections2) {
    this.connections = connections2;
  }
  guard = new SecurityGuard();
  logger = Logger.getInstance();
  /**
   * 解析可执行的驱动。
   *
   * 真实服务实现了 ensureDriver，连接失效时会自动重连并恢复用户选择的库；
   * 单元测试的轻量桩只提供 getDriver，这里做一次兼容回退。
   */
  async resolveEntry(connectionId) {
    const service = this.connections;
    if (typeof service.ensureDriver === "function") {
      return service.ensureDriver(connectionId);
    }
    return this.connections.getDriver(connectionId);
  }
  /**
   * 执行一条语句。
   *
   * guard 存在时按只读/可写策略校验，并对敏感列做掩码；
   * 页面手动执行不传 guard，保持与 VS Code 扩展一致的直接执行体验。
   */
  async run(connectionId, sql, options = {}) {
    const entry = await this.resolveEntry(connectionId);
    const trimmed = String(sql ?? "").trim();
    if (!trimmed) {
      throw new Error("SQL is empty");
    }
    if (options.guard) {
      const verdict = this.guard.validate(trimmed, {
        readOnly: options.guard.readOnly,
        allowWrite: options.guard.allowWrite,
        allowDdl: options.guard.allowDdl,
        driverType: entry.driver.driverType
      });
      if (!verdict.ok) {
        throw new Error(verdict.reason || "Statement blocked by security policy");
      }
    }
    const timeoutMs = Number.isFinite(options.timeoutMs) && Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 6e4;
    const maxRows = Number.isFinite(options.maxRows) && Number(options.maxRows) > 0 ? Math.floor(Number(options.maxRows)) : 1e3;
    const started = Date.now();
    let executedSql = trimmed;
    let pagination;
    if (!options.guard) {
      const wantsPage = options.page !== void 0 || options.pageSize !== void 0;
      if (wantsPage) {
        const page = Number.isFinite(options.page) && options.page > 0 ? Math.floor(options.page) : 0;
        const pageSize = Number.isFinite(options.pageSize) && options.pageSize > 0 ? Math.floor(options.pageSize) : maxRows;
        const rewrite = checkSqlRewrite(trimmed, entry.driver.driverType);
        if (rewrite.applied) {
          const filtered = applyQueryFilters(
            entry,
            rewrite.sql,
            options.filters?.columns || [],
            options.filters
          );
          const offset = page * pageSize;
          executedSql = `${filtered.sql}
LIMIT ${pageSize + 1} OFFSET ${offset}`;
          pagination = { applied: true, page, pageSize };
          if (!/\b(order\s+by)\b/i.test(rewrite.sql)) {
            pagination.warning = "\u5206\u9875\u672A\u68C0\u6D4B\u5230 ORDER BY\uFF0C\u7FFB\u9875\u987A\u5E8F\u53EF\u80FD\u4E0D\u7A33\u5B9A";
          }
          if (filtered.warnings.length > 0) {
            pagination.warning = [pagination.warning, ...filtered.warnings].filter(Boolean).join("\uFF1B");
          }
          this.logger.logInfo(`[query] server pagination page=${page} pageSize=${pageSize} sql=${executedSql}`);
        } else {
          pagination = { applied: false, page, pageSize, warning: "\u590D\u6742\u8BED\u53E5\u65E0\u6CD5\u5B89\u5168\u5206\u9875\uFF0C\u5DF2\u6309\u5355\u6B21\u53D6\u6570\u4E0A\u9650\u6267\u884C" };
          this.logger.logInfo(`[query] pagination skipped reason=${rewrite.reason || "unknown"}`);
        }
      } else {
        const pushdown = applyLimitPushdown(trimmed, maxRows, entry.driver.driverType);
        if (pushdown.applied) {
          executedSql = pushdown.sql;
          this.logger.logInfo(`[query] limit pushdown maxRows=${maxRows} sql=${executedSql}`);
        }
      }
    }
    let result;
    try {
      result = await this.withTimeout(entry.driver.query(executedSql), timeoutMs, () => entry.driver.cancelQuery());
    } catch (error) {
      this.logger.logError(`Query failed on ${entry.config.name}`, error);
      throw error;
    }
    this.logger.logSQL(executedSql, Date.now() - started);
    const rowCap = pagination?.applied ? pagination.pageSize : maxRows;
    const fetchedRows = result.rows.length;
    if (result.rows.length > rowCap) {
      const pageResult = { ...result, rows: result.rows.slice(0, rowCap), truncated: !pagination?.applied };
      result = pagination?.applied ? { ...pageResult, truncated: false } : pageResult;
    }
    if (pagination?.applied) {
      pagination = { ...pagination, hasMore: fetchedRows > rowCap };
    }
    if (options.guard) {
      const columnNames = result.columns.map((column) => column.name);
      const masked = this.guard.maskRows(columnNames, result.rows);
      if (masked.maskedCount > 0) {
        result = { ...result, rows: masked.rows };
      }
    }
    result = await this.enrichColumnMeta(entry.driver, result);
    return serializeQueryResult(pagination ? { ...result, pagination } : result);
  }
  /**
   * 统计简单 SELECT 的真实总行数。
   *
   * 计数独立于页面查询执行，失败时返回可降级结果而不抛异常；使用较短超时
   * 且没有 guard，避免后台统计阻塞首屏，也不复用连接级取消路径。
   *
   * @param connectionId 连接标识
   * @param sql 用户原始 SQL
   * @returns 总数、统计 SQL 与是否可用
   */
  async count(connectionId, sql, filters) {
    const entry = await this.resolveEntry(connectionId);
    const text = String(sql ?? "").trim();
    const rewrite = checkSqlRewrite(text, entry.driver.driverType);
    if (!rewrite.applied) {
      this.logger.logInfo(`[query] count skipped reason=${rewrite.reason || "unknown"}`);
      return { available: false, totalRows: 0, querySql: text, reason: rewrite.reason };
    }
    const countFilters = filters ? { ...filters, sortStates: [] } : void 0;
    const filtered = applyQueryFilters(entry, rewrite.sql, filters?.columns || [], countFilters);
    const countSql = `SELECT COUNT(*) AS total FROM (${filtered.sql}) AS __sqlens_count`;
    const started = Date.now();
    try {
      const result = await Promise.race([
        entry.driver.query(countSql),
        new Promise((_, reject) => {
          const timer = setTimeout(() => reject(new Error("Count timed out")), 8e3);
          timer.unref?.();
        })
      ]);
      this.logger.logSQL(countSql, Date.now() - started);
      const firstRow = result.rows[0];
      const totalRows = Array.isArray(firstRow) ? Number(firstRow[0] ?? 0) : Number(firstRow?.total ?? firstRow?.TOTAL ?? 0);
      const safeTotal = Number.isFinite(totalRows) && totalRows >= 0 ? Math.floor(totalRows) : 0;
      this.logger.logInfo(`[query] count total=${safeTotal}`);
      return {
        available: true,
        totalRows: safeTotal,
        querySql: countSql
      };
    } catch (error) {
      this.logger.logError("[query] count failed", error);
      return { available: false, totalRows: 0, querySql: countSql, reason: "failed" };
    }
  }
  /**
   * 为查询结果列补齐数据库目录元数据。
   *
   * 补齐声明类型、精度与注释：PostgreSQL 的结果列只带 pg_class OID
   * 与 attnum，需直接查询 pg_attribute；其他关系型驱动按来源表读取
   * 列定义后按列名匹配。取不到来源表或读取失败时保留原列头。
   */
  async enrichColumnMeta(driver, result) {
    if (!result.columns?.length) {
      return result;
    }
    try {
      const cache = /* @__PURE__ */ new Map();
      const enriched = await this.resolveColumnMeta(driver, result.columns, cache);
      const resultSets = result.resultSets?.length ? await Promise.all(result.resultSets.map(async (set) => ({
        ...set,
        columns: await this.resolveColumnMeta(driver, set.columns, cache)
      }))) : result.resultSets;
      return { ...result, columns: enriched, ...resultSets ? { resultSets } : {} };
    } catch (error) {
      this.logger.logError("[query] enrich column meta failed", error);
      return result;
    }
  }
  /**
   * 按驱动类型解析列元数据。
   *
   * PostgreSQL 使用 OID 与 attnum 精确匹配；MySQL、MSSQL 等驱动在
   * 列头中带来源表名，读取该表的列定义后按名称匹配。
   */
  async resolveColumnMeta(driver, columns, cache) {
    if (driver.driverType === "postgresql") {
      return this.resolvePostgresMeta(driver, columns);
    }
    if (driver.driverType === "sqlite") {
      return columns;
    }
    const loadColumns = async (table, schema) => {
      const key = `${schema || ""}.${table}`;
      let cached = cache.get(key);
      if (!cached) {
        try {
          cached = await driver.getColumns(table, schema);
        } catch {
          cached = [];
        }
        cache.set(key, cached);
      }
      return cached;
    };
    const enriched = [];
    for (const column of columns) {
      if (!column.table) {
        enriched.push(column);
        continue;
      }
      const candidates = await loadColumns(column.table, column.schema);
      const info = candidates.find((item) => item.name.toLowerCase() === column.name.toLowerCase());
      if (!info) {
        enriched.push(column);
        continue;
      }
      enriched.push({
        ...column,
        type: info.type || column.type,
        rawType: info.type || column.rawType,
        normalizedType: info.normalizedType || column.normalizedType,
        maxLength: info.maxLength ?? column.maxLength,
        precision: info.precision ?? column.precision,
        scale: info.scale ?? column.scale,
        comment: info.comment || column.comment
      });
    }
    const commentCount = enriched.filter((column) => column.comment).length;
    if (commentCount > 0) {
      this.logger.logInfo(`[query] column meta resolved: ${driver.driverType} comments=${commentCount}/${columns.length}`);
    }
    return enriched;
  }
  /**
   * 通过 PostgreSQL 系统目录补齐列类型与注释。
   *
   * 结果列头中的 table 为 pg_class OID，columnId 为 attnum，两者
   * 组合可唯一确定字段，format_type 给出声明类型，col_description
   * 给出注释。
   */
  async resolvePostgresMeta(driver, columns) {
    const targets = columns.filter((column) => column.table && Number.isFinite(Number(column.table)) && column.columnId !== void 0);
    if (targets.length === 0) {
      return columns;
    }
    const oids = [...new Set(targets.map((column) => Number(column.table)))];
    const meta = /* @__PURE__ */ new Map();
    const res = await driver.query(
      `SELECT a.attrelid::text AS oid, a.attnum::text AS attnum,
              format_type(a.atttypid, a.atttypmod) AS type,
              col_description(a.attrelid, a.attnum) AS comment
       FROM pg_attribute a
       WHERE a.attrelid = ANY($1::oid[]) AND a.attnum > 0 AND NOT a.attisdropped`,
      [oids]
    );
    for (const row of res.rows) {
      meta.set(`${row[0]}:${row[1]}`, {
        type: typeof row[2] === "string" ? row[2] : "",
        comment: typeof row[3] === "string" ? row[3] : ""
      });
    }
    const enriched = columns.map((column) => {
      if (!column.table || column.columnId === void 0) {
        return column;
      }
      const info = meta.get(`${column.table}:${column.columnId}`);
      if (!info) {
        return column;
      }
      return {
        ...column,
        type: info.type || column.type,
        rawType: info.type || column.rawType,
        comment: info.comment || column.comment
      };
    });
    if (meta.size > 0) {
      this.logger.logInfo(`[query] postgres column meta resolved: ${meta.size}`);
    }
    return enriched;
  }
  /**
   * 依次执行多条语句。
   *
   * 结构编辑生成的 DDL 往往包含多条语句，逐条执行可精确到失败的那一步；
   * 任一条失败立即中止并抛出原始错误，由页面提示用户。
   */
  async runMultiple(connectionId, sql, options = {}) {
    const entry = await this.resolveEntry(connectionId);
    const text = String(sql ?? "").trim();
    if (!text) {
      throw new Error("SQL is empty");
    }
    if (options.guard) {
      const verdict = this.guard.validate(text, {
        readOnly: options.guard.readOnly,
        allowWrite: options.guard.allowWrite,
        allowDdl: options.guard.allowDdl,
        driverType: entry.driver.driverType
      });
      if (!verdict.ok) {
        throw new Error(verdict.reason || "Statement blocked by security policy");
      }
    }
    const timeoutMs = Number.isFinite(options.timeoutMs) && Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 6e4;
    const started = Date.now();
    let results;
    try {
      results = await this.withTimeout(
        entry.driver.queryMultiple(text),
        timeoutMs,
        () => entry.driver.cancelQuery()
      );
    } catch (error) {
      this.logger.logError(`Batch execution failed on ${entry.config.name}`, error);
      throw error;
    }
    this.logger.logSQL(text, Date.now() - started);
    return results.map((result) => serializeQueryResult(result));
  }
  /**
   * 生成执行计划。
   *
   * 各驱动的 EXPLAIN 语法不同：PostgreSQL 与 MySQL 优先取 JSON 计划，
   * 失败时回退到文本；MSSQL、MongoDB 与 Elasticsearch 调用驱动专用方法；
   * SQLite 使用 EXPLAIN QUERY PLAN，供计划面板绘制树形结构。
   */
  async explain(connectionId, sql, options = {}) {
    const entry = await this.resolveEntry(connectionId);
    const text = String(sql ?? "").trim();
    if (!text) {
      throw new Error("SQL is empty");
    }
    const driverType = entry.driver.driverType;
    const timeoutMs = Number.isFinite(options.timeoutMs) && Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 6e4;
    const started = Date.now();
    const runSql = (statement) => this.withTimeout(entry.driver.query(statement), timeoutMs, () => entry.driver.cancelQuery());
    const textPlan = (result) => result.rows.map((row) => row.map((value) => String(value)).join(" | ")).join("\n");
    try {
      let plan;
      switch (driverType) {
        case "postgresql": {
          try {
            const result = await runSql(`EXPLAIN (FORMAT JSON) ${text}`);
            plan = { format: "json", raw: result.rows[0]?.[0] };
          } catch {
            const result = await runSql(`EXPLAIN ${text}`);
            plan = { format: "text", raw: result.rows.map((row) => row[0]).join("\n") };
          }
          break;
        }
        case "mysql":
        case "mariadb": {
          try {
            const result = await runSql(`EXPLAIN FORMAT=JSON ${text}`);
            plan = { format: "json", raw: result.rows[0]?.[0] || result.rows[0]?.[1] };
          } catch {
            const result = await runSql(`EXPLAIN ${text}`);
            plan = { format: "text", raw: result.rows.map((row) => JSON.stringify(row)).join("\n") };
          }
          break;
        }
        case "mssql": {
          const result = await entry.driver.explainQuery(text);
          plan = { format: "text", raw: textPlan(result) };
          break;
        }
        case "mongodb": {
          const result = await entry.driver.explainQuery(text);
          plan = { format: "json", raw: result.rows[0]?.[0] };
          break;
        }
        case "elasticsearch": {
          const index = text.match(/^\s*(?:GET|POST)\s+\/?([^/\s?]+)\/_search/i)?.[1] || "_all";
          const body = text.match(/\{[\s\S]*\}\s*$/)?.[0] || "";
          const result = await entry.driver.explainSearch(index, body);
          plan = { format: "json", raw: result.rows[0]?.[0] };
          break;
        }
        case "sqlite": {
          const result = await runSql(`EXPLAIN QUERY PLAN ${text}`);
          plan = { format: "sqlite", raw: result.rows };
          break;
        }
        case "clickhouse": {
          const result = await runSql(`EXPLAIN ${text}`);
          plan = { format: "text", raw: textPlan(result) };
          break;
        }
        default:
          throw new Error(`\u5F53\u524D\u8FDE\u63A5\u7C7B\u578B ${driverType} \u6682\u4E0D\u652F\u6301\u6267\u884C\u8BA1\u5212`);
      }
      this.logger.logSQL(`EXPLAIN ${text}`, Date.now() - started);
      return { driverType, plan };
    } catch (error) {
      this.logger.logError(`EXPLAIN failed on ${entry.config.name}`, error);
      throw error;
    }
  }
  /** 取消指定连接上正在执行的语句。 */
  async cancel(connectionId) {
    const entry = this.connections.getDriver(connectionId);
    await entry.driver.cancelQuery();
  }
  /** 超过时限后触发驱动取消，并把超时错误抛给调用方。 */
  async withTimeout(task, timeoutMs, cancel) {
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => {
        void cancel().catch(() => void 0);
        reject(new Error(`Query timed out after ${timeoutMs} ms`));
      }, timeoutMs);
    });
    try {
      return await Promise.race([task, timeout]);
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
    }
  }
};

// daemon/src/services/settings.ts
import { existsSync as existsSync2, mkdirSync as mkdirSync2, readFileSync as readFileSync3, renameSync as renameSync2, writeFileSync as writeFileSync2 } from "node:fs";
import { homedir as homedir3 } from "node:os";
import { dirname as dirname2, join as join3 } from "node:path";
var DEFAULTS = {
  readOnly: true,
  allowWrite: false,
  allowDdl: false,
  maxRows: 1e3,
  timeoutMs: 6e4,
  maskSensitiveColumns: true,
  safeMode: true,
  autoSaveQueries: false,
  autoUppercaseKeywords: false,
  defaultRowsPerPage: 100,
  mcpAllowedConnections: [],
  mcpBlockedTables: [],
  redisScanCount: 100,
  redisMaxValuePreview: 512,
  clickhouseStringMaxBytes: 512
};
var SettingsService = class {
  filePath;
  constructor(filePath) {
    this.filePath = filePath || join3(
      process.env.SQLENS_PAGE_CONFIG || join3(process.env.XDG_CONFIG_HOME || join3(homedir3(), ".config"), "novadesk", "sqlens-page"),
      "settings.json"
    );
  }
  /** 读取设置并与默认值合并，忽略类型不正确的字段。 */
  get() {
    const merged = { ...DEFAULTS };
    if (!existsSync2(this.filePath)) {
      return merged;
    }
    try {
      const raw = JSON.parse(readFileSync3(this.filePath, "utf8"));
      for (const key of Object.keys(DEFAULTS)) {
        const value = raw[key];
        if (Array.isArray(DEFAULTS[key])) {
          if (Array.isArray(value)) {
            merged[key] = value.filter((item) => typeof item === "string").map((item) => item.trim()).filter(Boolean);
          }
          continue;
        }
        if (typeof value === typeof DEFAULTS[key]) {
          merged[key] = value;
        }
      }
    } catch {
    }
    return merged;
  }
  /**
   * 保存设置。
   *
   * 只接受已知字段且类型与默认值一致的值；采用临时文件 + rename，
   * 避免写入中断留下半个 JSON 文件。
   */
  save(patch) {
    const next = this.get();
    for (const key of Object.keys(DEFAULTS)) {
      const value = patch[key];
      if (Array.isArray(DEFAULTS[key])) {
        if (Array.isArray(value)) {
          next[key] = value.filter((item) => typeof item === "string").map((item) => item.trim()).filter(Boolean);
        }
        continue;
      }
      if (value !== void 0 && typeof value === typeof DEFAULTS[key]) {
        next[key] = value;
      }
    }
    if (!Number.isFinite(next.maxRows) || next.maxRows < 1) {
      next.maxRows = DEFAULTS.maxRows;
    }
    if (!Number.isFinite(next.timeoutMs) || next.timeoutMs < 1e3) {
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
    mkdirSync2(dirname2(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.tmp`;
    writeFileSync2(tmp, JSON.stringify(next, null, 2), { mode: 384 });
    renameSync2(tmp, this.filePath);
    return next;
  }
};

// daemon/src/services/savedQueries.ts
import { promises as fs3 } from "node:fs";
import * as os3 from "node:os";
import * as path4 from "node:path";
var MAX_FILE_SIZE = 2 * 1024 * 1024;
function sharedSavedQueriesDir() {
  if (process.platform === "win32") {
    const appData = process.env.APPDATA || path4.join(os3.homedir(), "AppData", "Roaming");
    return path4.join(appData, "sqlens", "saved-queries");
  }
  return path4.join(os3.homedir(), ".config", "sqlens", "saved-queries");
}
function toQueryFileName(name) {
  const cleaned = String(name ?? "").trim().replace(/[\\/:*?"<>|]+/g, "-").replace(/\s+/g, " ").slice(0, 80).trim();
  return cleaned || "query";
}
function isSafeSegment(value) {
  return Boolean(value) && value !== "." && value !== ".." && !value.includes("\0") && !/[\\/]/.test(value);
}
function renderFile(name, connectionName, sql) {
  const header = `-- ${name}
-- Connection: ${connectionName || "Connection"}

`;
  const body = String(sql ?? "").trimEnd();
  return body ? `${header}${body}
` : header;
}
function extractSql(content) {
  const lines = content.split(/\r?\n/);
  if (lines[0]?.startsWith("-- ") && /^--\s*Connection:/i.test(lines[1] || "")) {
    let index = 2;
    while (index < lines.length && lines[index].trim() === "") {
      index++;
    }
    return lines.slice(index).join("\n");
  }
  return content;
}
function extractConnectionName(content) {
  const match = /^--\s*Connection:\s*(.+)$/im.exec(content);
  return match ? match[1].trim() : void 0;
}
var SavedQueryService = class {
  root;
  logger = Logger.getInstance();
  /**
   * 创建服务实例。
   *
   * @param root 收藏根目录，测试时可注入临时目录
   */
  constructor(root = sharedSavedQueriesDir()) {
    this.root = path4.resolve(root);
  }
  /** 返回收藏根目录，便于日志与排查。 */
  getRoot() {
    return this.root;
  }
  /** 读取全部收藏，只返回至少包含一条 SQL 的连接分组。 */
  async list() {
    let entries;
    try {
      entries = await fs3.readdir(this.root, { withFileTypes: true });
    } catch (error) {
      if (error.code === "ENOENT") {
        return [];
      }
      this.logger.logError("\u8BFB\u53D6\u6536\u85CF SQL \u76EE\u5F55\u5931\u8D25", error);
      throw error;
    }
    const groups = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || !isSafeSegment(entry.name)) {
        continue;
      }
      const queries2 = await this.listQueries(entry.name);
      if (queries2.length) {
        groups.push({ connectionId: entry.name, queries: queries2 });
      }
    }
    return groups;
  }
  /** 读取某个连接下的全部收藏，按名称排序。 */
  async listQueries(connectionId) {
    const dir = this.connectionDir(connectionId);
    let entries;
    try {
      entries = await fs3.readdir(dir, { withFileTypes: true });
    } catch (error) {
      if (error.code === "ENOENT") {
        return [];
      }
      this.logger.logError(`\u8BFB\u53D6\u8FDE\u63A5 ${connectionId} \u7684\u6536\u85CF\u76EE\u5F55\u5931\u8D25`, error);
      throw error;
    }
    const queries2 = [];
    for (const entry of entries) {
      if (!entry.isFile() || !/\.sql$/i.test(entry.name)) {
        continue;
      }
      const name = entry.name.replace(/\.sql$/i, "");
      try {
        const file = this.queryPath(connectionId, name);
        const stat = await fs3.stat(file);
        if (stat.size > MAX_FILE_SIZE) {
          this.logger.logError(`\u6536\u85CF SQL \u6587\u4EF6\u8FC7\u5927\uFF0C\u5DF2\u8DF3\u8FC7\uFF1A${file}`);
          continue;
        }
        const content = await fs3.readFile(file, "utf8");
        queries2.push({
          connectionId,
          name,
          sql: extractSql(content),
          updatedAt: stat.mtimeMs
        });
      } catch (error) {
        this.logger.logError(`\u8BFB\u53D6\u6536\u85CF SQL \u5931\u8D25\uFF1A${entry.name}`, error);
      }
    }
    return queries2.sort((left, right) => left.name.localeCompare(right.name));
  }
  /** 读取单条收藏；文件不存在时抛出错误。 */
  async read(connectionId, name) {
    const file = this.queryPath(connectionId, name);
    const stat = await fs3.stat(file);
    if (stat.size > MAX_FILE_SIZE) {
      throw new Error("\u6536\u85CF SQL \u6587\u4EF6\u8FC7\u5927\uFF0C\u65E0\u6CD5\u6253\u5F00");
    }
    const content = await fs3.readFile(file, "utf8");
    return {
      connectionId,
      name,
      sql: extractSql(content),
      updatedAt: stat.mtimeMs
    };
  }
  /**
   * 新建收藏。
   *
   * 同名文件已存在时依次追加 2、3 等后缀，避免覆盖已有收藏。
   * 写入使用 wx 标志，保证并发创建也不会互相覆盖。
   */
  async create(connectionId, connectionName, name, sql) {
    const dir = this.connectionDir(connectionId);
    await fs3.mkdir(dir, { recursive: true });
    const stem = toQueryFileName(name);
    const content = renderFile(stem, connectionName, sql);
    for (let suffix = 1; suffix <= 1e3; suffix++) {
      const fileName = suffix === 1 ? stem : `${stem} ${suffix}`;
      const file = this.queryPath(connectionId, fileName);
      try {
        await fs3.writeFile(file, content, { encoding: "utf8", flag: "wx" });
        const stat = await fs3.stat(file);
        this.logger.logInfo(`\u6536\u85CF SQL \u5DF2\u521B\u5EFA\uFF1A${file}`);
        return {
          connectionId,
          name: fileName,
          sql: String(sql ?? "").trimEnd(),
          updatedAt: stat.mtimeMs
        };
      } catch (error) {
        if (error.code !== "EEXIST") {
          this.logger.logError(`\u521B\u5EFA\u6536\u85CF SQL \u5931\u8D25\uFF1A${file}`, error);
          throw error;
        }
      }
    }
    throw new Error("\u540C\u540D\u6536\u85CF\u8FC7\u591A\uFF0C\u8BF7\u66F4\u6362\u540D\u79F0");
  }
  /** 重命名收藏文件；目标已存在时拒绝覆盖。 */
  async rename(connectionId, name, nextName) {
    const source = this.queryPath(connectionId, name);
    const stem = toQueryFileName(nextName);
    const target = this.queryPath(connectionId, stem);
    if (source === target) {
      return this.read(connectionId, name);
    }
    try {
      await fs3.access(target);
      throw new Error(`\u6536\u85CF\u300C${stem}\u300D\u5DF2\u5B58\u5728`);
    } catch (error) {
      if (error.code !== "ENOENT") {
        throw error;
      }
    }
    await fs3.rename(source, target);
    this.logger.logInfo(`\u6536\u85CF SQL \u5DF2\u91CD\u547D\u540D\uFF1A${source} -> ${target}`);
    return this.read(connectionId, stem);
  }
  /** 覆盖收藏正文，保留原有的连接名头部。 */
  async update(connectionId, name, sql) {
    const file = this.queryPath(connectionId, name);
    const current = await fs3.readFile(file, "utf8");
    const connectionName = extractConnectionName(current) || "Connection";
    await fs3.writeFile(file, renderFile(name, connectionName, sql), "utf8");
    this.logger.logInfo(`\u6536\u85CF SQL \u5DF2\u66F4\u65B0\uFF1A${file}`);
    return this.read(connectionId, name);
  }
  /** 删除一条收藏文件；文件不存在时抛出错误。 */
  async remove(connectionId, name) {
    const file = this.queryPath(connectionId, name);
    await fs3.unlink(file);
    this.logger.logInfo(`\u6536\u85CF SQL \u5DF2\u5220\u9664\uFF1A${file}`);
  }
  /** 拼出连接目录，并校验目录仍在收藏根目录内。 */
  connectionDir(connectionId) {
    if (!isSafeSegment(connectionId)) {
      throw new Error("\u975E\u6CD5\u7684\u8FDE\u63A5 ID");
    }
    const dir = path4.resolve(this.root, connectionId);
    this.assertInsideRoot(dir);
    return dir;
  }
  /** 拼出收藏文件路径，并校验路径没有越出收藏根目录。 */
  queryPath(connectionId, name) {
    if (!isSafeSegment(name)) {
      throw new Error("\u975E\u6CD5\u7684\u6536\u85CF\u540D\u79F0");
    }
    const file = path4.resolve(this.connectionDir(connectionId), `${name}.sql`);
    this.assertInsideRoot(file);
    return file;
  }
  /** 拒绝任何指向收藏根目录之外的路径。 */
  assertInsideRoot(target) {
    const relative2 = path4.relative(this.root, target);
    if (relative2.startsWith("..") || path4.isAbsolute(relative2)) {
      throw new Error("\u6536\u85CF\u8DEF\u5F84\u8D85\u51FA\u5141\u8BB8\u8303\u56F4");
    }
  }
};

// daemon/src/services/history.ts
import { existsSync as existsSync3, mkdirSync as mkdirSync3, readFileSync as readFileSync4, renameSync as renameSync3, writeFileSync as writeFileSync3 } from "node:fs";
import { homedir as homedir5 } from "node:os";
import { dirname as dirname3, join as join5 } from "node:path";
import { randomBytes as randomBytes2 } from "node:crypto";
var MAX_HISTORY_ENTRIES = 500;
var MAX_HISTORY_SQL_LENGTH = 1e4;
function defaultHistoryFile() {
  return join5(
    process.env.SQLENS_PAGE_CONFIG || join5(process.env.XDG_CONFIG_HOME || join5(homedir5(), ".config"), "novadesk", "sqlens-page"),
    "history.json"
  );
}
function toNumber3(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : 0;
}
function toText2(value) {
  return typeof value === "string" ? value : "";
}
function normalizeEntry(raw) {
  const sql = toText2(raw.sql);
  return {
    id: toText2(raw.id) || `h-${Date.now()}-${randomBytes2(4).toString("hex")}`,
    sql: sql.length > MAX_HISTORY_SQL_LENGTH ? sql.slice(0, MAX_HISTORY_SQL_LENGTH) : sql,
    at: toNumber3(raw.at) || Date.now(),
    ms: toNumber3(raw.ms),
    rows: toNumber3(raw.rows),
    affectedRows: toNumber3(raw.affectedRows),
    error: toText2(raw.error),
    connection: toText2(raw.connection),
    database: toText2(raw.database)
  };
}
var HistoryService = class {
  filePath;
  logger = Logger.getInstance();
  /**
   * 创建历史服务实例。
   *
   * @param filePath 历史文件路径，测试时可注入临时文件
   */
  constructor(filePath = defaultHistoryFile()) {
    this.filePath = filePath;
  }
  /** 返回历史文件路径，便于日志与排查。 */
  getFilePath() {
    return this.filePath;
  }
  /** 读取全部历史，按时间从新到旧返回。 */
  list() {
    if (!existsSync3(this.filePath)) {
      return [];
    }
    try {
      const raw = JSON.parse(readFileSync4(this.filePath, "utf8"));
      const items = Array.isArray(raw) ? raw : [];
      return items.filter((item) => Boolean(item) && typeof item === "object").map((item) => normalizeEntry(item)).sort((left, right) => right.at - left.at).slice(0, MAX_HISTORY_ENTRIES);
    } catch (error) {
      this.logger.logError("\u8BFB\u53D6\u6267\u884C\u5386\u53F2\u5931\u8D25", error);
      return [];
    }
  }
  /**
   * 追加一条历史。
   *
   * 若最新一条记录与本次 SQL 完全相同，则合并为一条并更新耗时与统计，
   * 避免连续重复执行把历史刷满。
   */
  add(input) {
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
  replace(items) {
    const next = items.filter((item) => Boolean(item) && typeof item === "object").map((item) => normalizeEntry(item)).sort((left, right) => right.at - left.at).slice(0, MAX_HISTORY_ENTRIES);
    this.persist(next);
    return next;
  }
  /** 删除单条历史，返回删除后的列表。 */
  remove(id) {
    const next = this.list().filter((item) => item.id !== id);
    this.persist(next);
    return next;
  }
  /** 清空全部历史。 */
  clear() {
    this.persist([]);
  }
  /** 原子写入历史文件，失败时记录日志并抛出，由路由统一转为 500。 */
  persist(items) {
    mkdirSync3(dirname3(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.tmp`;
    try {
      writeFileSync3(tmp, JSON.stringify(items, null, 2), { mode: 384 });
      renameSync3(tmp, this.filePath);
    } catch (error) {
      this.logger.logError(`\u5199\u5165\u6267\u884C\u5386\u53F2\u5931\u8D25\uFF1A${this.filePath}`, error);
      throw error;
    }
  }
};

// daemon/src/services/connectionTransfer.ts
import { randomUUID as randomUUID2 } from "node:crypto";

// daemon/src/core/connection/import/normalizer.ts
var TYPE_ALIASES = {
  mysql: "mysql" /* MySQL */,
  mariadb: "mariadb" /* MariaDB */,
  postgres: "postgresql" /* PostgreSQL */,
  postgresql: "postgresql" /* PostgreSQL */,
  pg: "postgresql" /* PostgreSQL */,
  sqlite: "sqlite" /* SQLite */,
  sqlite3: "sqlite" /* SQLite */,
  redis: "redis" /* Redis */,
  mongodb: "mongodb" /* MongoDB */,
  mongo: "mongodb" /* MongoDB */,
  mssql: "mssql" /* MSSQL */,
  sqlserver: "mssql" /* MSSQL */,
  clickhouse: "clickhouse" /* ClickHouse */,
  elasticsearch: "elasticsearch" /* Elasticsearch */,
  es: "elasticsearch" /* Elasticsearch */
};
var PORT_HINTS = {
  3306: "mysql" /* MySQL */,
  5432: "postgresql" /* PostgreSQL */,
  6379: "redis" /* Redis */,
  27017: "mongodb" /* MongoDB */,
  1433: "mssql" /* MSSQL */,
  8123: "clickhouse" /* ClickHouse */,
  9200: "elasticsearch" /* Elasticsearch */
};
function normalizeType(raw) {
  return TYPE_ALIASES[String(raw || "").trim().toLowerCase()];
}
function inferTypeFromPort(port) {
  if (port === void 0 || !Number.isFinite(port)) {
    return void 0;
  }
  return PORT_HINTS[port];
}
function normalizeConnection(input) {
  const issues = [...input.extraIssues || []];
  const { partial, format, line, raw } = input;
  let type;
  if (typeof partial.type === "string") {
    type = normalizeType(partial.type);
    if (!type) {
      issues.push({ severity: "error", message: `Unknown database type "${partial.type}"`, line });
    }
  }
  if (!type && partial.port !== void 0) {
    const inferred = inferTypeFromPort(Number(partial.port));
    if (inferred) {
      type = inferred;
      issues.push({ severity: "warning", message: `Type inferred as "${inferred}" from port ${partial.port}`, line });
    }
  }
  if (!type) {
    issues.push({ severity: "error", message: 'Missing or unresolvable "type"', line });
    return { issues };
  }
  const base = createDefaultConnectionConfig(type);
  const draft = {
    ...base,
    ...partial,
    type,
    id: "",
    name: partial.name || "",
    ssl: { ...base.ssl, ...partial.ssl || {} },
    ssh: { ...base.ssh, ...partial.ssh || {} },
    options: { ...base.options, ...partial.options || {} },
    tags: [...partial.tags || []]
  };
  if (type === "sqlite" /* SQLite */) {
    if (!draft.filepath) {
      issues.push({ severity: "error", message: 'SQLite connection requires a "filepath"', line });
      return { issues };
    }
  } else if (!draft.host) {
    issues.push({ severity: "error", message: 'Missing "host"', line });
    return { issues };
  }
  if (draft.port !== void 0 && draft.port !== 0) {
    const port = Number(draft.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      issues.push({ severity: "warning", message: `Invalid port ${draft.port}, reset to default`, line });
      draft.port = base.port;
    } else {
      draft.port = port;
    }
  }
  if (!draft.name) {
    draft.name = type === "sqlite" /* SQLite */ ? draft.filepath.split("/").pop() || "SQLite" : `${draft.host}${draft.port ? `:${draft.port}` : ""}${draft.database ? `/${draft.database}` : ""} (${type})`;
  }
  return {
    parsed: { draft, source: { format, line, raw }, issues },
    issues
  };
}
function normalizeBatch(items) {
  const connections2 = [];
  const droppedIssues = [];
  for (const item of items) {
    const { parsed, issues } = normalizeConnection(item);
    if (parsed) {
      connections2.push(parsed);
    } else {
      droppedIssues.push(...issues);
    }
  }
  return { connections: connections2, droppedIssues };
}
function mapSslMode(raw) {
  const v = String(raw || "").trim().toLowerCase();
  switch (v) {
    case "disable":
    case "disabled":
    case "false":
      return "disabled" /* Disabled */;
    case "prefer":
    case "preferred":
      return "preferred" /* Preferred */;
    case "require":
    case "required":
    case "true":
    case "yes":
      return "required" /* Required */;
    case "verify-ca":
    case "verify_ca":
      return "verify-ca" /* VerifyCA */;
    case "verify-full":
    case "verify_full":
      return "verify-full" /* VerifyFull */;
    default:
      return void 0;
  }
}

// daemon/src/core/connection/import/dbeaverParser.ts
var PROVIDER_TYPES = {
  mysql: "mysql" /* MySQL */,
  mariadb: "mariadb" /* MariaDB */,
  postgresql: "postgresql" /* PostgreSQL */,
  postgres: "postgresql" /* PostgreSQL */,
  sqlite: "sqlite" /* SQLite */,
  sqlserver: "mssql" /* MSSQL */,
  mssql: "mssql" /* MSSQL */,
  mongo: "mongodb" /* MongoDB */,
  mongodb: "mongodb" /* MongoDB */,
  redis: "redis" /* Redis */,
  clickhouse: "clickhouse" /* ClickHouse */,
  elastic: "elasticsearch" /* Elasticsearch */,
  elasticsearch: "elasticsearch" /* Elasticsearch */
};
function parseJdbcUrl(url) {
  const m = url.match(/^jdbc:[a-z0-9]+:\/\/([^/:?]+)(?::(\d+))?(?:\/([^?]*))?/i);
  if (!m) {
    return {};
  }
  return {
    host: m[1],
    port: m[2] ? Number(m[2]) : void 0,
    database: m[3] || void 0
  };
}
var NO_PASSWORD_ISSUE = {
  severity: "warning",
  message: "DBeaver stores passwords in an encrypted credentials file \u2014 the password was not imported, fill it in before connecting"
};
var DBeaverParser = class {
  get format() {
    return "dbeaver";
  }
  probe(text) {
    const trimmed = text.trim();
    if (!trimmed.startsWith("{")) {
      return 0;
    }
    try {
      const parsed = JSON.parse(trimmed);
      return parsed && typeof parsed === "object" && parsed["data-sources"] && typeof parsed["data-sources"] === "object" ? 1 : 0;
    } catch {
      return 0;
    }
  }
  parse(text) {
    let parsed;
    try {
      parsed = JSON.parse(text.trim());
    } catch {
      return [];
    }
    const sources = parsed["data-sources"];
    if (!sources || typeof sources !== "object") {
      return [];
    }
    const items = [];
    let index = 0;
    for (const entry of Object.values(sources)) {
      index++;
      if (!entry || typeof entry !== "object") {
        continue;
      }
      const type = PROVIDER_TYPES[String(entry.provider || "").toLowerCase()];
      if (!type) {
        continue;
      }
      const cfg = entry.configuration || {};
      const partial = {
        type,
        name: entry.name,
        host: cfg.host,
        port: cfg.port !== void 0 && cfg.port !== "" ? Number(cfg.port) : void 0,
        username: cfg.user || cfg.userName || void 0,
        database: cfg.database || void 0
      };
      if (type === "sqlite" /* SQLite */) {
        partial.filepath = cfg.path || cfg.database;
        delete partial.host;
        delete partial.port;
        delete partial.username;
        delete partial.database;
      } else if (!partial.host && cfg.url) {
        Object.assign(partial, parseJdbcUrl(String(cfg.url)));
      }
      items.push({
        partial,
        format: "dbeaver",
        line: index,
        raw: entry.name,
        extraIssues: [NO_PASSWORD_ISSUE]
      });
    }
    return normalizeBatch(items).connections;
  }
};

// daemon/src/core/connection/import/dataGripParser.ts
var PRODUCT_TYPES = {
  MYSQL: "mysql" /* MySQL */,
  MARIADB: "mariadb" /* MariaDB */,
  POSTGRESQL: "postgresql" /* PostgreSQL */,
  SQLITE: "sqlite" /* SQLite */,
  SQLSERVER: "mssql" /* MSSQL */,
  MONGO: "mongodb" /* MongoDB */,
  MONGODB: "mongodb" /* MongoDB */,
  REDIS: "redis" /* Redis */,
  CLICKHOUSE: "clickhouse" /* ClickHouse */,
  ELASTICSEARCH: "elasticsearch" /* Elasticsearch */
};
var NO_PASSWORD_ISSUE2 = {
  severity: "warning",
  message: "DataGrip does not export passwords \u2014 fill it in before connecting"
};
var JDBC_URL_RE = /^jdbc:([a-z0-9]+):\/\/([^/?]+)/i;
var PARAMS_RE = /\?([^#]*)/;
var DataGripParser = class {
  get format() {
    return "datagrip";
  }
  probe(text) {
    return /#DataSourceSettings#/.test(text) && /<data-source\b/.test(text) ? 1 : 0;
  }
  parse(text) {
    const items = [];
    for (const block of this.extractBlocks(text)) {
      const parsed = this.parseBlock(block.xml);
      if (parsed) {
        items.push(parsed);
      }
    }
    return normalizeBatch(items).connections;
  }
  /** One item per <data-source> element (a copied block may hold several). */
  extractBlocks(text) {
    const blocks = [];
    const re = /<data-source\b[^>]*>[\s\S]*?<\/data-source>|<data-source\b[^/>]*\/>/g;
    for (const m of text.matchAll(re)) {
      blocks.push({ xml: m[0] });
    }
    return blocks;
  }
  attr(xml, attr) {
    const m = xml.match(new RegExp(`${attr}="([^"]*)"`));
    return m ? m[1] : void 0;
  }
  parseBlock(xml) {
    const product = (this.attr(xml, "product") || this.attr(xml, "dbms") || "").toUpperCase();
    const type = PRODUCT_TYPES[product];
    if (!type) {
      return void 0;
    }
    const jdbcUrl = this.decodeEntities(this.attr(xml, "jdbc-url") || this.element(xml, "jdbc-url") || "");
    const partial = {
      type,
      name: this.attr(xml, "name"),
      username: this.element(xml, "user-name") || void 0
    };
    const urlMatch = jdbcUrl.match(JDBC_URL_RE);
    if (urlMatch) {
      const authority = urlMatch[2];
      const pathStart = jdbcUrl.indexOf("/", jdbcUrl.indexOf("//") + 2);
      const queryStart = jdbcUrl.indexOf("?", pathStart);
      const db = pathStart >= 0 ? decodeURIComponent(jdbcUrl.slice(pathStart + 1, queryStart >= 0 ? queryStart : void 0)) : "";
      if (authority.startsWith("[")) {
        const close = authority.indexOf("]");
        partial.host = authority.slice(1, close >= 0 ? close : void 0);
        const tail = close >= 0 ? authority.slice(close + 1) : "";
        if (tail.startsWith(":")) {
          partial.port = Number(tail.slice(1));
        }
      } else {
        const colon = authority.lastIndexOf(":");
        if (colon > 0 && /^\d+$/.test(authority.slice(colon + 1))) {
          partial.host = authority.slice(0, colon);
          partial.port = Number(authority.slice(colon + 1));
        } else {
          partial.host = authority;
        }
      }
      if (db) {
        partial.database = db;
      }
    } else if (jdbcUrl) {
      const fallback = parseJdbcUrl(jdbcUrl);
      Object.assign(partial, fallback.host ? fallback : {});
      if (type === "sqlite" /* SQLite */ && !partial.filepath) {
        partial.filepath = jdbcUrl.replace(/^jdbc:sqlite:/i, "");
      }
    }
    const paramsMatch = jdbcUrl.match(PARAMS_RE);
    const ssl = {};
    if (paramsMatch) {
      const options = {};
      for (const pair of paramsMatch[1].split("&")) {
        const eq = pair.indexOf("=");
        const key = eq >= 0 ? pair.slice(0, eq) : pair;
        const value = eq >= 0 ? pair.slice(eq + 1) : "";
        const lower = key.toLowerCase();
        if (lower === "usessl") {
          if (value === "false") {
            ssl.mode = "disabled" /* Disabled */;
          } else if (value === "true" || value === "required") {
            ssl.mode = "required" /* Required */;
          }
          continue;
        }
        if (lower === "sslmode") {
          if (value === "disable" || value === "disabled") {
            ssl.mode = "disabled" /* Disabled */;
          } else if (value === "require" || value === "required") {
            ssl.mode = "required" /* Required */;
          } else if (value === "verify-ca" || value === "verify-ca-full" || value === "verify-full") {
            ssl.mode = value === "verify-full" ? "verify-full" /* VerifyFull */ : "verify-ca" /* VerifyCA */;
          }
          continue;
        }
        options[key] = value;
      }
      if (Object.keys(options).length > 0) {
        partial.options = options;
      }
    }
    if (Object.keys(ssl).length > 0) {
      partial.ssl = ssl;
    }
    return {
      partial,
      format: "datagrip",
      raw: this.attr(xml, "name"),
      extraIssues: [NO_PASSWORD_ISSUE2]
    };
  }
  element(xml, tag) {
    const m = xml.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
    return m ? this.decodeEntities(m[1].trim()) : void 0;
  }
  /** Resolve the XML entities DataGrip uses inside element values (&amp; etc.). */
  decodeEntities(value) {
    return value.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
  }
};

// daemon/src/core/connection/import/uriUtils.ts
var URI_SCHEMES = {
  "mysql": { type: "mysql" /* MySQL */, aliases: [], defaultPort: 3306 },
  "mariadb": { type: "mariadb" /* MariaDB */, aliases: [], defaultPort: 3306 },
  "postgres": { type: "postgresql" /* PostgreSQL */, aliases: ["postgresql"], defaultPort: 5432 },
  "sqlite": { type: "sqlite" /* SQLite */, aliases: [], defaultPort: 0 },
  "redis": { type: "redis" /* Redis */, aliases: [], defaultPort: 6379 },
  "rediss": { type: "redis" /* Redis */, aliases: [], defaultPort: 6379 },
  "mongodb": { type: "mongodb" /* MongoDB */, aliases: [], defaultPort: 27017 },
  "mongodb+srv": { type: "mongodb" /* MongoDB */, aliases: [], defaultPort: 27017 },
  "sqlserver": { type: "mssql" /* MSSQL */, aliases: ["mssql"], defaultPort: 1433 },
  "clickhouse": { type: "clickhouse" /* ClickHouse */, aliases: ["clickhousedb"], defaultPort: 8123 },
  "es": { type: "elasticsearch" /* Elasticsearch */, aliases: ["elastic", "elasticsearch"], defaultPort: 9200 }
};
function schemeToType(scheme) {
  const s = String(scheme || "").trim().toLowerCase();
  for (const key of Object.keys(URI_SCHEMES)) {
    const info = URI_SCHEMES[key];
    if (s === key || info.aliases.includes(s)) {
      return info.type;
    }
  }
  return void 0;
}
function typeToScheme(type) {
  switch (type) {
    case "mysql" /* MySQL */:
      return "mysql";
    case "mariadb" /* MariaDB */:
      return "mariadb";
    case "postgresql" /* PostgreSQL */:
      return "postgres";
    case "sqlite" /* SQLite */:
      return "sqlite";
    case "redis" /* Redis */:
      return "redis";
    case "mongodb" /* MongoDB */:
      return "mongodb";
    case "mssql" /* MSSQL */:
      return "sqlserver";
    case "clickhouse" /* ClickHouse */:
      return "clickhouse";
    case "elasticsearch" /* Elasticsearch */:
      return "es";
  }
}
var SSL_MODE_TO_PARAM = {
  ["disabled" /* Disabled */]: "disabled",
  ["preferred" /* Preferred */]: "preferred",
  ["required" /* Required */]: "required",
  ["verify-ca" /* VerifyCA */]: "verify-ca",
  ["verify-full" /* VerifyFull */]: "verify-full"
};
function buildConnectionUri(config, opts = {}) {
  const scheme = typeToScheme(config.type);
  if (config.type === "sqlite" /* SQLite */) {
    return `sqlite://${config.filepath ?? ""}`;
  }
  let auth = "";
  if (config.username) {
    auth = encodeURIComponent(config.username);
    if (opts.includePassword && config.password) {
      auth += `:${encodeURIComponent(config.password)}`;
    }
    auth += "@";
  }
  let hostPart = config.host || "";
  if (hostPart.includes(":") && !hostPart.startsWith("[")) {
    hostPart = `[${hostPart}]`;
  }
  const port = config.port && config.port !== URI_SCHEMES[scheme]?.defaultPort ? `:${config.port}` : "";
  const database = config.database ? `/${config.database}` : "";
  const params = [];
  if (config.ssl && config.ssl.mode && config.ssl.mode !== "preferred" /* Preferred */) {
    params.push(`sslmode=${SSL_MODE_TO_PARAM[config.ssl.mode]}`);
  }
  if (opts.includeSsh && config.ssh?.enabled && config.ssh.host) {
    params.push(`ssh=true`);
    params.push(`ssh_host=${encodeURIComponent(config.ssh.host)}`);
    if (config.ssh.port && config.ssh.port !== 22) {
      params.push(`ssh_port=${config.ssh.port}`);
    }
    if (config.ssh.username) {
      params.push(`ssh_user=${encodeURIComponent(config.ssh.username)}`);
    }
    if (opts.includePassword && config.ssh.password) {
      params.push(`ssh_pass=${encodeURIComponent(config.ssh.password)}`);
    }
  }
  const query = params.length > 0 ? `?${params.join("&")}` : "";
  return `${scheme}://${auth}${hostPart}${port}${database}${query}`;
}

// daemon/src/core/connection/import/uriParser.ts
var SCHEME_RE = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\//;
var UriParser = class {
  get format() {
    return "connection-uri";
  }
  probe(text) {
    const lines = this.candidateLines(text);
    if (lines.length === 0) {
      return 0;
    }
    const recognized = lines.filter((line) => {
      const m = line.match(SCHEME_RE);
      return !!m && schemeToType(m[1]) !== void 0;
    }).length;
    const ratio = recognized / lines.length;
    return ratio >= 0.5 ? 0.5 + 0.5 * ratio : ratio * 0.4;
  }
  parse(text) {
    const items = [];
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line || line.startsWith("#")) {
        continue;
      }
      const parsed = this.parseUri(line);
      if (!parsed) {
        continue;
      }
      items.push({ partial: parsed.partial, format: "connection-uri", line: i + 1, raw: line, ...parsed.extra });
    }
    return normalizeBatch(items).connections;
  }
  /** Split into meaningful lines for probing (ignores blanks and comments). */
  candidateLines(text) {
    return text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
  }
  parseUri(raw) {
    const schemeMatch = raw.match(SCHEME_RE);
    if (!schemeMatch) {
      return void 0;
    }
    const type = schemeToType(schemeMatch[1]);
    if (!type) {
      return void 0;
    }
    const scheme = schemeMatch[1].toLowerCase();
    let rest = raw.slice(schemeMatch[0].length);
    const queryIndex = rest.indexOf("?");
    let query = "";
    if (queryIndex >= 0) {
      query = rest.slice(queryIndex + 1);
      rest = rest.slice(0, queryIndex);
    }
    let userinfo = "";
    const at = rest.lastIndexOf("@");
    let hostPart = rest;
    if (at >= 0 && rest.slice(0, at).indexOf("/") === -1) {
      userinfo = rest.slice(0, at);
      hostPart = rest.slice(at + 1);
    }
    const slash = hostPart.indexOf("/");
    let database = "";
    if (slash >= 0) {
      database = decodeURIComponent(hostPart.slice(slash + 1));
      hostPart = hostPart.slice(0, slash);
    }
    let username = "";
    let password = "";
    if (userinfo) {
      const colon = userinfo.indexOf(":");
      if (colon >= 0) {
        username = decodeURIComponent(userinfo.slice(0, colon));
        password = decodeURIComponent(userinfo.slice(colon + 1));
      } else {
        username = decodeURIComponent(userinfo);
      }
    }
    let host = "";
    let port;
    if (hostPart.startsWith("[")) {
      const close = hostPart.indexOf("]");
      host = hostPart.slice(1, close >= 0 ? close : void 0);
      const tail = close >= 0 ? hostPart.slice(close + 1) : "";
      if (tail.startsWith(":")) {
        port = Number(tail.slice(1));
      }
    } else {
      const colon = hostPart.lastIndexOf(":");
      if (colon >= 0 && /^\d+$/.test(hostPart.slice(colon + 1))) {
        host = hostPart.slice(0, colon);
        port = Number(hostPart.slice(colon + 1));
      } else {
        host = hostPart;
      }
    }
    const options = {};
    const ssl = {};
    const ssh = {};
    const params = new URLSearchParams(query);
    for (const [key, value] of params) {
      const k = key.toLowerCase();
      switch (k) {
        case "sslmode":
        case "ssl_mode": {
          const mode = mapSslMode(value);
          if (mode) {
            ssl.mode = mode;
          }
          break;
        }
        case "ssl_ca":
        case "sslca":
          ssl.caPath = value;
          break;
        case "ssl_cert":
        case "sslcert":
          ssl.certPath = value;
          break;
        case "ssl_key":
        case "sslkey":
          ssl.keyPath = value;
          break;
        case "ssh":
          if (value === "true" || value === "1") {
            ssh.enabled = true;
          }
          break;
        case "ssh_host":
          ssh.enabled = true;
          ssh.host = value;
          break;
        case "ssh_port":
          ssh.port = Number(value) || 22;
          break;
        case "ssh_user":
          ssh.username = value;
          break;
        case "ssh_pass":
          ssh.password = value;
          break;
        case "ssh_key":
          ssh.privateKeyPath = value;
          break;
        default:
          options[k] = value;
      }
    }
    if (scheme === "rediss") {
      ssl.mode = ssl.mode ?? "required" /* Required */;
    }
    if (scheme === "mongodb+srv") {
      options.srv = true;
    }
    if (String(type) === "sqlite") {
      const path5 = raw.slice(`${scheme}://`.length).split("?")[0];
      return { partial: { type, filepath: decodeURIComponent(path5), name: path5.split("/").pop() || "SQLite" } };
    }
    const partial = {
      type,
      host,
      port,
      username,
      password: password || void 0,
      database: database || void 0
    };
    if (Object.keys(ssl).length > 0) {
      partial.ssl = ssl;
    }
    if (Object.keys(ssh).length > 0) {
      partial.ssh = ssh;
    }
    if (Object.keys(options).length > 0) {
      partial.options = options;
    }
    return { partial };
  }
};

// daemon/src/core/connection/import/envParser.ts
var PREFIX_TYPES = [
  ["MYSQL", "mysql" /* MySQL */],
  ["MARIA", "mariadb" /* MariaDB */],
  ["POSTGRES", "postgresql" /* PostgreSQL */],
  ["PG", "postgresql" /* PostgreSQL */],
  ["SQLITE", "sqlite" /* SQLite */],
  ["REDIS", "redis" /* Redis */],
  ["MONGO", "mongodb" /* MongoDB */],
  ["MSSQL", "mssql" /* MSSQL */],
  ["SQLSERVER", "mssql" /* MSSQL */],
  ["CLICKHOUSE", "clickhouse" /* ClickHouse */],
  ["ELASTIC", "elasticsearch" /* Elasticsearch */],
  ["ES", "elasticsearch" /* Elasticsearch */]
];
var SUFFIX_FIELDS = [
  ["HOST", "host"],
  ["PORT", "port"],
  ["USER", "username"],
  ["USERNAME", "username"],
  ["PASSWORD", "password"],
  ["PASS", "password"],
  ["DB", "database"],
  ["DATABASE", "database"],
  ["NAME", "database"],
  ["FILE", "filepath"],
  ["PATH", "filepath"]
];
var EnvParser = class {
  get format() {
    return "dotenv";
  }
  probe(text) {
    const entries = this.entries(text);
    if (entries.length === 0) {
      return 0;
    }
    const interesting = entries.filter((e) => this.isConnectionKey(e.key));
    const ratio = interesting.length / entries.length;
    return ratio >= 0.5 ? 0.5 + 0.5 * ratio : ratio * 0.4;
  }
  parse(text) {
    const entries = this.entries(text);
    if (entries.length === 0) {
      return [];
    }
    const items = [];
    const urlEntries = entries.filter((e) => /(_URL|_DSN|_URI)$/.test(e.key) || e.key === "DATABASE_URL");
    const consumed = new Set(urlEntries.map((e) => e.line));
    for (const entry of urlEntries) {
      const parsed = new UriParser().parse(entry.value);
      if (parsed.length > 0) {
        const first = parsed[0];
        items.push({ partial: first.draft, format: "dotenv", line: entry.line, raw: entry.value });
      }
    }
    const groups = /* @__PURE__ */ new Map();
    for (const entry of entries) {
      if (consumed.has(entry.line)) {
        continue;
      }
      const prefix = this.prefixOf(entry.key);
      if (!prefix) {
        continue;
      }
      const bucket = groups.get(prefix) || [];
      bucket.push(entry);
      groups.set(prefix, bucket);
    }
    for (const [prefix, bucket] of groups) {
      const partial = {};
      const hintType = normalizeType(prefix.toLowerCase());
      for (const entry of bucket) {
        const field = this.fieldOf(entry.key);
        if (field === "port") {
          const n = Number(entry.value);
          if (Number.isFinite(n)) {
            partial.port = n;
          }
        } else if (field) {
          partial[field] = entry.value;
        }
        if (hintType) {
          partial.type = hintType;
        }
      }
      if (Object.keys(partial).length > 0) {
        items.push({ partial, format: "dotenv", line: bucket[0].line });
      }
    }
    return normalizeBatch(items).connections;
  }
  entries(text) {
    const out = [];
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      let line = lines[i].trim();
      if (!line || line.startsWith("#")) {
        continue;
      }
      line = line.replace(/^export\s+/, "");
      const eq = line.indexOf("=");
      if (eq <= 0) {
        continue;
      }
      const key = line.slice(0, eq).trim();
      let value = line.slice(eq + 1).trim();
      if (value.startsWith('"') && value.endsWith('"') || value.startsWith("'") && value.endsWith("'")) {
        value = value.slice(1, -1);
      }
      out.push({ key, value, line: i + 1 });
    }
    return out;
  }
  isConnectionKey(key) {
    return /(_URL|_DSN|_URI)$/.test(key) || this.fieldOf(key) !== void 0;
  }
  /** MYSQL_HOST → MYSQL; DB_HOST → DB; HOST → '' (no group). */
  prefixOf(key) {
    const upper = key.toUpperCase();
    for (const [prefix] of PREFIX_TYPES) {
      if (upper === prefix) {
        return prefix;
      }
      if (upper.startsWith(`${prefix}_`)) {
        return prefix;
      }
    }
    if (/^(DB|DATABASE)_/.test(upper)) {
      return upper.split("_")[0];
    }
    return "";
  }
  /** MYSQL_HOST → 'host'; unknown suffix → undefined. */
  fieldOf(key) {
    const upper = key.toUpperCase();
    const prefix = this.prefixOf(upper);
    const tail = prefix && upper.startsWith(`${prefix}_`) ? upper.slice(prefix.length + 1) : upper;
    for (const [suffix, field] of SUFFIX_FIELDS) {
      if (tail === suffix) {
        return field;
      }
    }
    return void 0;
  }
};

// daemon/src/core/connection/import/gridParser.ts
var HEADER_ALIASES = [
  {
    keys: ["name", "\u540D\u79F0", "\u8FDE\u63A5\u540D", "\u8FDE\u63A5\u540D\u79F0"],
    set: (p, v) => {
      p.name = v;
    }
  },
  {
    keys: ["type", "\u7C7B\u578B", "db", "\u6570\u636E\u5E93\u7C7B\u578B"],
    set: (p, v) => {
      p.type = v;
    }
  },
  {
    keys: ["host", "\u4E3B\u673A", "\u5730\u5740", "\u670D\u52A1\u5668", "server", "ip"],
    set: (p, v) => {
      p.host = v;
    }
  },
  {
    keys: ["port", "\u7AEF\u53E3"],
    set: (p, v) => {
      const n = Number(v);
      if (v && Number.isFinite(n)) {
        p.port = n;
      }
    }
  },
  {
    keys: ["user", "username", "\u7528\u6237\u540D", "\u7528\u6237", "\u8D26\u53F7"],
    set: (p, v) => {
      p.username = v;
    }
  },
  {
    keys: ["password", "\u5BC6\u7801", "pwd"],
    set: (p, v) => {
      p.password = v || void 0;
    }
  },
  {
    keys: ["database", "db", "\u6570\u636E\u5E93", "\u5E93\u540D"],
    set: (p, v) => {
      p.database = v || void 0;
    }
  },
  {
    keys: ["filepath", "path", "\u6587\u4EF6", "\u6587\u4EF6\u8DEF\u5F84", "file"],
    set: (p, v) => {
      p.filepath = v || void 0;
    }
  },
  {
    keys: ["group", "\u5206\u7EC4", "\u7EC4"],
    set: (p, v) => {
      p.group = v || void 0;
    }
  },
  {
    keys: ["tags", "\u6807\u7B7E"],
    set: (p, v) => {
      p.tags = v ? v.split(/[;|,，、]/).map((t) => t.trim()).filter(Boolean) : [];
    }
  },
  {
    keys: ["ssl", "sslmode", "ssl\u6A21\u5F0F"],
    set: (p, v) => {
      const mode = mapSslMode(v);
      if (mode) {
        p.ssl = { ...p.ssl || {}, mode };
      }
    }
  },
  {
    keys: ["ssh_host", "ssh\u4E3B\u673A", "\u8DF3\u677F\u673A", "\u8DF3\u677F\u4E3B\u673A"],
    set: (p, v) => {
      p.ssh = { ...p.ssh || {}, enabled: true, host: v };
    }
  },
  {
    keys: ["ssh_user", "ssh\u7528\u6237"],
    set: (p, v) => {
      p.ssh = { ...p.ssh || {}, username: v };
    }
  },
  {
    keys: ["ssh_port"],
    set: (p, v) => {
      const n = Number(v);
      if (Number.isFinite(n)) {
        p.ssh = { ...p.ssh || {}, port: n };
      }
    }
  },
  {
    keys: ["ssh_password", "ssh\u5BC6\u7801", "ssh_pass"],
    set: (p, v) => {
      p.ssh = { ...p.ssh || {}, password: v || void 0 };
    }
  },
  {
    keys: ["ssh_key", "ssh\u79C1\u94A5"],
    set: (p, v) => {
      p.ssh = { ...p.ssh || {}, privateKeyPath: v || void 0, authMethod: "privateKey" };
    }
  },
  {
    keys: ["color", "\u989C\u8272"],
    set: (p, v) => {
      p.color = v || void 0;
    }
  },
  {
    keys: ["comment", "\u5907\u6CE8", "\u8BF4\u660E"],
    set: (p, v) => {
      p.options = { ...p.options || {}, comment: v };
    }
  }
];
var HEADER_LOOKUP = (() => {
  const map = /* @__PURE__ */ new Map();
  for (const alias of HEADER_ALIASES) {
    for (const key of alias.keys) {
      map.set(key.toLowerCase(), alias.set);
    }
  }
  return map;
})();
var GridParser = class {
  get format() {
    return "csv";
  }
  probe(text) {
    const firstLine = text.split(/\r?\n/, 1)[0];
    if (!firstLine) {
      return 0;
    }
    if (firstLine.includes("	")) {
      return this.headerScore(firstLine.split("	")) > 0 ? 0.8 : 0.35;
    }
    const lines = text.split(/\r?\n/).filter((l) => l.trim());
    if (lines.length >= 2 && firstLine.includes(",")) {
      const score = this.headerScore(this.splitCsvLine(firstLine));
      return score > 0 ? 0.8 : 0;
    }
    return 0;
  }
  parse(text) {
    const firstLine = text.split(/\r?\n/, 1)[0] || "";
    const isTsv = firstLine.includes("	");
    const delimiter = isTsv ? "	" : ",";
    const rows = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (rows.length === 0) {
      return [];
    }
    const split = (line) => isTsv ? line.split("	") : this.splitCsvLine(line);
    const headers = split(rows[0]).map((h) => h.trim());
    const matched = headers.filter((h) => HEADER_LOOKUP.has(h.toLowerCase())).length;
    if (matched === 0) {
      return [];
    }
    const items = [];
    for (let i = 1; i < rows.length; i++) {
      const cells = split(rows[i]);
      const partial = {};
      headers.forEach((header, col) => {
        const setter = HEADER_LOOKUP.get(header.toLowerCase());
        const value = (cells[col] ?? "").trim();
        if (setter && value) {
          setter(partial, value);
        }
      });
      items.push({ partial, format: isTsv ? "tsv" : "csv", line: i + 1, raw: rows[i] });
    }
    return normalizeBatch(items).connections;
  }
  headerScore(cells) {
    return cells.filter((c) => HEADER_LOOKUP.has(c.trim().toLowerCase())).length;
  }
  /** RFC-4180-ish CSV line splitter handling quotes and embedded delimiters. */
  splitCsvLine(line) {
    const cells = [];
    let current = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inQuotes) {
        if (ch === '"') {
          if (line[i + 1] === '"') {
            current += '"';
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          current += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ",") {
        cells.push(current);
        current = "";
      } else {
        current += ch;
      }
    }
    cells.push(current);
    return cells;
  }
};

// daemon/src/core/connection/import/jsonParser.ts
var JsonParser = class {
  get format() {
    return "sqlens-json";
  }
  probe(text) {
    const trimmed = text.trim();
    if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) {
      return 0;
    }
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return this.looksLikeConnectionArray(parsed) ? 0.9 : 0;
      }
      if (parsed && typeof parsed === "object") {
        if (Array.isArray(parsed.connections)) {
          return 1;
        }
        if (typeof parsed.dataSources !== "undefined") {
          return 0;
        }
        return 0;
      }
      return 0;
    } catch {
      return 0;
    }
  }
  parse(text) {
    let parsed;
    try {
      parsed = JSON.parse(text.trim());
    } catch {
      return [];
    }
    const entries = this.extractEntries(parsed);
    const { connections: connections2 } = normalizeBatch(
      entries.map((entry, i) => ({
        partial: { ...entry, type: entry.type },
        format: Array.isArray(parsed) ? "json-array" : "sqlens-json",
        raw: JSON.stringify(entry),
        line: Array.isArray(parsed) ? i + 1 : void 0
      }))
    );
    return connections2;
  }
  extractEntries(parsed) {
    const list = Array.isArray(parsed) ? parsed : parsed && typeof parsed === "object" && Array.isArray(parsed.connections) ? parsed.connections : [];
    return list.filter(
      (entry) => !!entry && typeof entry === "object" && typeof entry.name === "string" && typeof entry.type === "string" && Object.values(DatabaseType).includes(entry.type)
    );
  }
  looksLikeConnectionArray(arr) {
    return arr.some(
      (entry) => !!entry && typeof entry === "object" && typeof entry.type === "string" && Object.values(DatabaseType).includes(entry.type)
    );
  }
};

// daemon/src/core/connection/import/navicatParser.ts
var PROVIDER_TYPES2 = {
  mysql: "mysql" /* MySQL */,
  mariadb: "mariadb" /* MariaDB */,
  postgresql: "postgresql" /* PostgreSQL */,
  pgsql: "postgresql" /* PostgreSQL */,
  sqlite: "sqlite" /* SQLite */,
  sqlserver: "mssql" /* MSSQL */,
  mssql: "mssql" /* MSSQL */,
  mongodb: "mongodb" /* MongoDB */,
  mongo: "mongodb" /* MongoDB */,
  redis: "redis" /* Redis */,
  clickhouse: "clickhouse" /* ClickHouse */,
  elasticsearch: "elasticsearch" /* Elasticsearch */
};
var NO_PASSWORD_ISSUE3 = {
  severity: "warning",
  message: "Navicat encrypts stored passwords \u2014 the password was not imported, fill it in before connecting"
};
var ATTRIBUTE_ALIASES = {
  name: ["ConnectionName", "Name", "connectionName"],
  host: ["Host", "ServerName", "host"],
  port: ["Port", "port"],
  username: ["UserName", "User", "userName", "username"],
  database: ["Database", "InitialCatalog", "database"],
  filepath: ["DatabaseFilePath", "DatabaseFile", "filePath"]
};
var NavicatParser = class {
  get format() {
    return "navicat";
  }
  probe(text) {
    if (!/<NavicatConnection|<navicat/i.test(text)) {
      return 0;
    }
    const providerTags = Object.keys(PROVIDER_TYPES2).map((k) => `<${k}\\b`).join("|");
    return new RegExp(providerTags, "i").test(text) || /<server\b|<general\b/i.test(text) ? 0.9 : 0;
  }
  parse(text) {
    const items = [];
    for (const [provider, type] of Object.entries(PROVIDER_TYPES2)) {
      const re = new RegExp(`<${provider}\\b([^>]*)/>|<${provider}\\b[^>]*>([\\s\\S]*?)</${provider}>`, "gi");
      for (const m of text.matchAll(re)) {
        const attrs = m[1] ?? m[2] ?? "";
        items.push(this.build(type, attrs));
      }
    }
    if (items.length === 0) {
      for (const m of text.matchAll(/<(?:general|server)\b([^>]*)>/gi)) {
        const attrs = m[1] || "";
        const typeValue = this.attr(attrs, "ConnectionType") || this.attr(attrs, "connectionType") || this.attr(attrs, "Type");
        const type = PROVIDER_TYPES2[String(typeValue || "").toLowerCase()];
        if (type) {
          items.push(this.build(type, attrs));
        }
      }
    }
    return normalizeBatch(items).connections;
  }
  build(type, attrs) {
    const partial = {
      type,
      name: this.firstAttr(attrs, ATTRIBUTE_ALIASES.name),
      username: this.firstAttr(attrs, ATTRIBUTE_ALIASES.username) || void 0
    };
    if (type === "sqlite" /* SQLite */) {
      partial.filepath = this.firstAttr(attrs, ATTRIBUTE_ALIASES.filepath) || this.firstAttr(attrs, ATTRIBUTE_ALIASES.database) || void 0;
    } else {
      partial.host = this.firstAttr(attrs, ATTRIBUTE_ALIASES.host);
      const port = Number(this.firstAttr(attrs, ATTRIBUTE_ALIASES.port));
      if (Number.isFinite(port) && port > 0) {
        partial.port = port;
      }
      partial.database = this.firstAttr(attrs, ATTRIBUTE_ALIASES.database) || void 0;
    }
    return {
      partial,
      format: "navicat",
      raw: this.firstAttr(attrs, ATTRIBUTE_ALIASES.name),
      extraIssues: [NO_PASSWORD_ISSUE3]
    };
  }
  firstAttr(attrs, names) {
    for (const name of names) {
      const value = this.attr(attrs, name);
      if (value !== void 0 && value !== "") {
        return value;
      }
    }
    return void 0;
  }
  attr(attrs, name) {
    const m = attrs.match(new RegExp(`${name}="([^"]*)"`));
    return m ? this.decodeEntities(m[1]) : void 0;
  }
  decodeEntities(value) {
    return value.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
  }
};

// daemon/src/core/connection/import/tablePlusParser.ts
var KEY_ALIASES = {
  name: ["name", "connectionName", "displayName"],
  type: ["database", "driver", "type", "connectionType"],
  host: ["host", "server", "hostname"],
  port: ["port"],
  username: ["user", "username", "login"],
  database: ["databaseName", "initialDatabase", "dbName"],
  filepath: ["path", "file", "sqliteFile"],
  ssl: ["ssl", "sslEnabled", "useSSL", "useTls"],
  sshHost: ["sshHost", "sshServer"],
  sshPort: ["sshPort"],
  sshUser: ["sshUser", "sshUsername"]
};
var TYPE_ALIASES2 = {
  mysql: "mysql" /* MySQL */,
  mariadb: "mariadb" /* MariaDB */,
  postgres: "postgresql" /* PostgreSQL */,
  postgresql: "postgresql" /* PostgreSQL */,
  pgsql: "postgresql" /* PostgreSQL */,
  sqlite: "sqlite" /* SQLite */,
  sqlite3: "sqlite" /* SQLite */,
  sqlserver: "mssql" /* MSSQL */,
  mssql: "mssql" /* MSSQL */,
  mongodb: "mongodb" /* MongoDB */,
  mongo: "mongodb" /* MongoDB */,
  redis: "redis" /* Redis */,
  rediss: "redis" /* Redis */,
  clickhouse: "clickhouse" /* ClickHouse */,
  elasticsearch: "elasticsearch" /* Elasticsearch */
};
var NO_PASSWORD_ISSUE4 = {
  severity: "warning",
  message: "TablePlus keeps passwords in the system keychain \u2014 the password was not imported, fill it in before connecting"
};
var IGNORED_TYPES = /* @__PURE__ */ new Set(["cassandra", "h2", "derby"]);
var TablePlusParser = class {
  get format() {
    return "tableplus";
  }
  probe(text) {
    const trimmed = text.trim();
    if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) {
      return 0;
    }
    try {
      const parsed = JSON.parse(trimmed);
      const list = Array.isArray(parsed) ? parsed : parsed?.Connections;
      if (!Array.isArray(list)) {
        return 0;
      }
      return list.some(
        (entry) => entry && typeof entry === "object" && typeof entry.database === "string" && TYPE_ALIASES2[entry.database.toLowerCase()] !== void 0
      ) ? 0.95 : 0;
    } catch {
      return 0;
    }
  }
  parse(text) {
    let parsed;
    try {
      parsed = JSON.parse(text.trim());
    } catch {
      return [];
    }
    const list = Array.isArray(parsed) ? parsed : parsed && typeof parsed === "object" && Array.isArray(parsed.Connections) ? parsed.Connections : [];
    const items = [];
    list.forEach((entry, i) => {
      const item = this.build(entry);
      if (item) {
        items.push({ ...item, line: i + 1 });
      }
    });
    return normalizeBatch(items).connections;
  }
  build(entry) {
    if (!entry || typeof entry !== "object") {
      return void 0;
    }
    const record = entry;
    const typeKey = this.first(record, KEY_ALIASES.type) || "";
    const type = TYPE_ALIASES2[String(typeKey).toLowerCase()];
    if (!type || IGNORED_TYPES.has(String(typeKey).toLowerCase())) {
      return void 0;
    }
    const partial = {
      type,
      name: this.first(record, KEY_ALIASES.name),
      username: this.first(record, KEY_ALIASES.username) || void 0
    };
    if (type === "sqlite" /* SQLite */) {
      partial.filepath = this.first(record, KEY_ALIASES.filepath) || void 0;
    } else {
      partial.host = this.first(record, KEY_ALIASES.host) || void 0;
      const port = Number(this.first(record, KEY_ALIASES.port));
      if (Number.isFinite(port) && port > 0) {
        partial.port = port;
      }
      partial.database = this.first(record, KEY_ALIASES.database) || void 0;
    }
    const sslValue = String(this.first(record, KEY_ALIASES.ssl) || "").toLowerCase();
    if (sslValue === "true" || sslValue === "1" || sslValue === "required") {
      partial.ssl = { mode: "required" };
    }
    const sshHost = this.first(record, KEY_ALIASES.sshHost);
    if (sshHost) {
      const sshPort = Number(this.first(record, KEY_ALIASES.sshPort));
      partial.ssh = {
        enabled: true,
        host: sshHost,
        port: Number.isFinite(sshPort) && sshPort > 0 ? sshPort : 22,
        username: this.first(record, KEY_ALIASES.sshUser) || ""
      };
    }
    return {
      partial,
      format: "tableplus",
      raw: this.first(record, KEY_ALIASES.name),
      extraIssues: [NO_PASSWORD_ISSUE4]
    };
  }
  /** First defined, non-empty value among the alias keys (case-insensitive). */
  first(record, aliases) {
    const lowerMap = /* @__PURE__ */ new Map();
    for (const [key, value] of Object.entries(record)) {
      lowerMap.set(key.toLowerCase(), value);
    }
    for (const alias of aliases) {
      const value = lowerMap.get(alias.toLowerCase());
      if (value !== void 0 && value !== null && String(value) !== "") {
        return String(value);
      }
    }
    return void 0;
  }
};

// daemon/src/core/connection/import/springConfigParser.ts
var DIALECT_TYPES = {
  mysql: "mysql" /* MySQL */,
  mariadb: "mariadb" /* MariaDB */,
  postgresql: "postgresql" /* PostgreSQL */,
  postgres: "postgresql" /* PostgreSQL */,
  sqlite: "sqlite" /* SQLite */,
  sqlserver: "mssql" /* MSSQL */,
  mssql: "mssql" /* MSSQL */,
  clickhouse: "clickhouse" /* ClickHouse */
};
var PREFIX_TYPES2 = {
  "spring.redis": "redis" /* Redis */,
  "spring.data.redis": "redis" /* Redis */,
  redis: "redis" /* Redis */,
  "spring.mongodb": "mongodb" /* MongoDB */,
  "spring.data.mongodb": "mongodb" /* MongoDB */,
  "spring.elasticsearch": "elasticsearch" /* Elasticsearch */,
  "spring.elasticsearch.rest": "elasticsearch" /* Elasticsearch */
};
var SUFFIX_FIELDS2 = {
  host: "host",
  node: "host",
  port: "port",
  username: "username",
  user: "username",
  password: "password",
  database: "database",
  uris: "uris",
  url: "url"
};
var JDBC_RE = /^jdbc:([a-z0-9]+):\/\/([^/?]+)(?:\/([^?]*))?(?:\?(.*))?$/i;
var SpringConfigParser = class {
  get format() {
    return "spring";
  }
  probe(text) {
    if (/jdbc:[a-z0-9]+:\/\//i.test(text)) {
      return /(^|\n)\s*[\w.-]*datasource|spring\.datasource|jdbc-url/i.test(text) ? 1 : 0.7;
    }
    if (/^\s*(spring\.)?(data\.)?(datasource|redis|mongodb|elasticsearch)\b/m.test(text) && /^\s*[\w.-]*(host|url|uris|port)\s*[:=]/mi.test(text)) {
      return 0.8;
    }
    return 0;
  }
  parse(text) {
    const items = [];
    const isProperties = /^[ \t]*[\w.-]+\s*=[^>]/m.test(text) && !/^\s*[\w-]+:\s*$/m.test(text);
    if (isProperties) {
      const pairs = this.propertiesPairs(text);
      items.push(...this.jdbcGroups(pairs));
      items.push(...this.splitKeyGroups(pairs));
    } else {
      items.push(...this.parseYamlJdbcBlocks(text));
      items.push(...this.splitKeyGroups(this.flattenYamlKeys(text)));
    }
    return normalizeBatch(items).connections;
  }
  /** YAML: consecutive `url: jdbc:...` + username/password lines. */
  parseYamlJdbcBlocks(text) {
    const items = [];
    const lines = text.split(/\r?\n/);
    let current;
    let urlIndent = -1;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const urlMatch = line.match(/^(\s*)url\s*:\s*(\S+)/);
      if (urlMatch && /^jdbc:/i.test(urlMatch[2])) {
        const partial = this.fromJdbcUrl(this.unquote(urlMatch[2]));
        if (partial) {
          current = partial;
          urlIndent = urlMatch[1].length;
          items.push({ partial, format: "spring", line: i + 1, raw: urlMatch[2] });
        } else {
          current = void 0;
        }
        continue;
      }
      if (!current) {
        continue;
      }
      const indent = line.length - line.trimStart().length;
      if (indent < urlIndent) {
        current = void 0;
        continue;
      }
      const userMatch = line.match(/^\s*(?:username|user)\s*:\s*(\S+)/);
      if (userMatch) {
        current.username = this.unquote(userMatch[1]);
        continue;
      }
      const passMatch = line.match(/^\s*password\s*:\s*(\S+)/);
      if (passMatch) {
        current.password = this.unquote(passMatch[1]);
        continue;
      }
      const dbMatch = line.match(/^\s*database\s*:\s*(\S+)/);
      if (dbMatch && !current.database) {
        current.database = this.unquote(dbMatch[1]);
      }
    }
    return items;
  }
  /** Flatten YAML nesting into `spring.redis.host`-style full keys. */
  flattenYamlKeys(text) {
    const out = [];
    const stack = [];
    for (const raw of text.split(/\r?\n/)) {
      if (/^\s*#/.test(raw) || !raw.trim()) {
        continue;
      }
      const indent = raw.length - raw.trimStart().length;
      const m = raw.trim().match(/^([\w.-]+)\s*:\s*(.*)$/);
      if (!m) {
        continue;
      }
      while (stack.length > 0 && stack[stack.length - 1].indent >= indent) {
        stack.pop();
      }
      const key = m[1];
      const value = m[2].trim();
      if (value === "" || value === "|" || value === ">") {
        stack.push({ indent, key });
        continue;
      }
      const fullKey = [...stack.map((s) => s.key), key].join(".").toLowerCase();
      out.push([fullKey, this.unquote(value)]);
    }
    return out;
  }
  propertiesPairs(text) {
    const out = [];
    for (const line of text.split(/\r?\n/)) {
      const m = line.match(/^\s*([\w.-]+)\s*=\s*(.*?)\s*$/);
      if (m) {
        out.push([m[1].toLowerCase(), this.unquote(m[2])]);
      }
    }
    return out;
  }
  /** Groups with a JDBC url (spring.datasource.url=jdbc:...). */
  jdbcGroups(pairs) {
    const items = [];
    const groups = /* @__PURE__ */ new Map();
    for (const [key, value] of pairs) {
      const dot = key.lastIndexOf(".");
      if (dot <= 0) {
        continue;
      }
      const prefix = key.slice(0, dot);
      const field = key.slice(dot + 1);
      if (!["url", "jdbc-url", "username", "user", "password", "database"].includes(field)) {
        continue;
      }
      const group = groups.get(prefix) || {};
      group[field] = value;
      groups.set(prefix, group);
    }
    for (const [prefix, group] of groups) {
      const url = group["url"] || group["jdbc-url"];
      if (!url || !/^jdbc:/i.test(url)) {
        continue;
      }
      const partial = this.fromJdbcUrl(url);
      if (!partial) {
        continue;
      }
      if (group.username) {
        partial.username = group.username;
      }
      if (group.password) {
        partial.password = group.password;
      }
      if (group.database && !partial.database) {
        partial.database = group.database;
      }
      items.push({ partial, format: "spring", raw: prefix });
    }
    return items;
  }
  /** redis/mongo/es split keys (spring.redis.host=…, mongodb.uris=…). */
  splitKeyGroups(pairs) {
    const items = [];
    const groups = /* @__PURE__ */ new Map();
    for (const [key, value] of pairs) {
      for (const prefix of Object.keys(PREFIX_TYPES2)) {
        const p = prefix.toLowerCase();
        if (key !== p && !key.startsWith(`${p}.`)) {
          continue;
        }
        const suffix = key === p ? "" : key.slice(p.length + 1);
        if (suffix === "url" && /^jdbc:/i.test(value)) {
          break;
        }
        const field = suffix ? SUFFIX_FIELDS2[suffix] : void 0;
        if (!field) {
          break;
        }
        const group = groups.get(prefix) || {};
        group[field] = value;
        groups.set(prefix, group);
        break;
      }
    }
    for (const [prefix, group] of groups) {
      const type = PREFIX_TYPES2[prefix];
      if (!type || Object.keys(group).length === 0) {
        continue;
      }
      const partial = { type };
      if (group.uris) {
        Object.assign(partial, this.parseHttpUri(group.uris.split(",")[0].trim()));
      } else if (group.url) {
        Object.assign(partial, this.parseHttpUri(group.url));
      } else {
        if (group.host) {
          partial.host = group.host;
        }
        if (group.port) {
          const n = Number(group.port);
          if (Number.isFinite(n)) {
            partial.port = n;
          }
        }
      }
      if (group.username) {
        partial.username = group.username;
      }
      if (group.password) {
        partial.password = group.password;
      }
      if (Object.keys(partial).length > 1) {
        items.push({ partial, format: "spring", raw: prefix });
      }
    }
    return items;
  }
  /** jdbc:mysql://host:port/db?useSSL=false → partial config. */
  fromJdbcUrl(url) {
    const m = url.match(JDBC_RE);
    if (!m) {
      return void 0;
    }
    const dialect = m[1].toLowerCase();
    const type = DIALECT_TYPES[dialect];
    if (!type) {
      return void 0;
    }
    const partial = { type };
    if (type === "sqlite" /* SQLite */) {
      partial.filepath = url.replace(/^jdbc:sqlite:/i, "");
      return partial;
    }
    const authority = m[2];
    const colon = authority.lastIndexOf(":");
    if (colon > 0 && /^\d+$/.test(authority.slice(colon + 1))) {
      partial.host = authority.slice(0, colon);
      partial.port = Number(authority.slice(colon + 1));
    } else {
      partial.host = authority;
    }
    if (m[3]) {
      const db = decodeURIComponent(m[3]);
      if (db) {
        partial.database = db;
      }
    }
    const ssl = {};
    const options = {};
    if (m[4]) {
      for (const pair of m[4].split("&")) {
        const eq = pair.indexOf("=");
        const key = eq >= 0 ? pair.slice(0, eq) : pair;
        const value = eq >= 0 ? pair.slice(eq + 1) : "";
        const lower = key.toLowerCase();
        if (lower === "usessl") {
          if (value === "false") {
            ssl.mode = "disabled" /* Disabled */;
          } else if (value === "true" || value === "required") {
            ssl.mode = "required" /* Required */;
          }
        } else if (lower === "sslmode") {
          if (value === "disable" || value === "disabled") {
            ssl.mode = "disabled" /* Disabled */;
          } else if (value === "require" || value === "required") {
            ssl.mode = "required" /* Required */;
          }
        } else {
          options[key] = value;
        }
      }
    }
    if (Object.keys(ssl).length > 0) {
      partial.ssl = ssl;
    }
    if (Object.keys(options).length > 0) {
      partial.options = options;
    }
    return partial;
  }
  /** http://host:9200 style URI (redis/es over plain URLs). */
  parseHttpUri(uri) {
    const m = uri.match(/^[a-z]+:\/\/([^/:?]+)(?::(\d+))?/i);
    if (!m) {
      return {};
    }
    return {
      host: m[1],
      port: m[2] ? Number(m[2]) : void 0
    };
  }
  unquote(value) {
    return value.replace(/^["']|["']$/g, "");
  }
};

// daemon/src/core/connection/import/index.ts
var PARSERS = [
  new JsonParser(),
  new DBeaverParser(),
  new DataGripParser(),
  new NavicatParser(),
  new TablePlusParser(),
  new SpringConfigParser(),
  new EnvParser(),
  new GridParser(),
  new UriParser()
];
function parseConnections(text) {
  const trimmed = (text || "").trim();
  if (!trimmed) {
    return { format: "unknown", connections: [], droppedIssues: [], error: "Empty input" };
  }
  let best;
  for (const parser of PARSERS) {
    const score = parser.probe(trimmed);
    if (score > 0 && (!best || score > best.score)) {
      best = { parser, score };
    }
  }
  if (!best) {
    return { format: "unknown", connections: [], droppedIssues: [], error: "Unrecognized format \u2014 expected sqlens JSON, connection URIs, CSV/TSV or .env content" };
  }
  const connections2 = best.parser.parse(trimmed);
  const format = connections2[0]?.source.format ?? best.parser.format;
  if (connections2.length === 0) {
    const hint = format === "csv" || format === "tsv" ? " \u2014 the first row must be a header (e.g. name, host, port, username, password, database, type)" : "";
    return { format, connections: connections2, droppedIssues: [], error: `No valid connections found in ${format} input${hint}` };
  }
  return { format, connections: connections2, droppedIssues: [] };
}
function formatLabel(format) {
  switch (format) {
    case "sqlens-json":
      return "sqlens JSON";
    case "json-array":
      return "JSON array";
    case "connection-uri":
      return "connection URI";
    case "csv":
      return "CSV";
    case "tsv":
      return "TSV";
    case "dotenv":
      return ".env";
    case "dbeaver":
      return "DBeaver";
    case "datagrip":
      return "DataGrip";
    case "navicat":
      return "Navicat";
    case "tableplus":
      return "TablePlus";
    case "spring":
      return "Spring config";
    default:
      return "unknown";
  }
}

// daemon/src/services/connectionTransfer.ts
function isEncryptedValue(value) {
  return typeof value === "string" && value.startsWith("enc:");
}
function sanitizeForExport(config, includeSecrets) {
  const options = { ...config.options || {} };
  delete options.sqlensProjectConfig;
  delete options.sqlensWorkspaceRoot;
  delete options.sqlensSourceFile;
  return {
    ...config,
    password: includeSecrets ? config.password : void 0,
    ssh: {
      ...config.ssh,
      password: includeSecrets ? config.ssh?.password : void 0,
      passphrase: includeSecrets ? config.ssh?.passphrase : void 0
    },
    options
  };
}
var ConnectionTransferService = class {
  /** 创建服务；存储默认由路由层注入共享连接文件。 */
  constructor(store) {
    this.store = store;
  }
  logger = Logger.getInstance();
  /**
   * 导出指定连接。
   *
   * @param ids 需要导出的连接 id；为空时导出全部
   * @param includePasswords 是否写入明文密码，默认关闭
   */
  exportConnections(ids = [], includePasswords = false) {
    const all = this.store.load();
    const selected = ids.length ? all.filter((item) => ids.includes(item.id)) : all;
    if (!selected.length) {
      throw new Error("\u6CA1\u6709\u53EF\u5BFC\u51FA\u7684\u8FDE\u63A5");
    }
    const connections2 = selected.map((item) => sanitizeForExport(item, includePasswords));
    const payload = {
      version: 1,
      source: "sqlens",
      exportedAt: (/* @__PURE__ */ new Date()).toISOString(),
      includePasswords,
      connections: connections2
    };
    const date = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10).replace(/-/g, "");
    this.logger.logInfo(`\u5DF2\u5BFC\u51FA ${connections2.length} \u4E2A\u8FDE\u63A5\uFF0C\u5305\u542B\u5BC6\u7801\uFF1A${includePasswords}`);
    return {
      filename: `sqlens-connections-${date}.json`,
      content: JSON.stringify(payload, null, 2),
      count: connections2.length,
      includePasswords
    };
  }
  /**
   * 解析导入文本并生成脱敏预览。
   *
   * 解析失败时返回空列表与错误信息，由页面直接展示；警告保留在每条
   * 连接上，便于用户确认后再提交。
   */
  previewImport(text) {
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
        host: connection.draft.host || void 0,
        port: connection.draft.port || void 0,
        username: connection.draft.username || void 0,
        hasPassword: Boolean(connection.draft.password),
        database: connection.draft.database || void 0,
        filepath: connection.draft.filepath || void 0,
        group: connection.draft.group,
        issues: connection.issues.filter((issue) => issue.severity === "warning").map((issue) => issue.message)
      })),
      droppedIssues: result.droppedIssues.map((issue) => issue.message)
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
  commitImport(text, picks) {
    const result = parseConnections(text);
    if (result.error || !result.connections.length) {
      throw new Error(result.error || "\u6CA1\u6709\u53EF\u5BFC\u5165\u7684\u8FDE\u63A5");
    }
    const existing = this.store.load();
    const existingIds = new Set(existing.map((item) => item.id));
    const existingNames = new Set(existing.map((item) => item.name.toLowerCase()));
    const incoming = [];
    for (const pick of picks) {
      const parsed = result.connections[pick.index];
      if (!parsed) {
        continue;
      }
      const draft = parsed.draft;
      const id = !draft.id || existingIds.has(draft.id) ? randomUUID2() : draft.id;
      const name = this.uniqueName(
        String(pick.name ?? draft.name ?? "").trim() || "\u672A\u547D\u540D\u8FDE\u63A5",
        existingNames
      );
      incoming.push({
        ...draft,
        id,
        name,
        group: String(pick.group ?? draft.group ?? "").trim() || void 0,
        password: isEncryptedValue(draft.password) ? void 0 : draft.password,
        ssh: {
          ...draft.ssh,
          password: isEncryptedValue(draft.ssh?.password) ? void 0 : draft.ssh?.password,
          passphrase: isEncryptedValue(draft.ssh?.passphrase) ? void 0 : draft.ssh?.passphrase
        },
        createdAt: Date.now(),
        updatedAt: Date.now()
      });
      existingIds.add(id);
    }
    if (!incoming.length) {
      throw new Error("\u6CA1\u6709\u53EF\u5BFC\u5165\u7684\u8FDE\u63A5");
    }
    this.store.save([...existing, ...incoming]);
    this.logger.logInfo(`\u5DF2\u5BFC\u5165 ${incoming.length} \u4E2A\u8FDE\u63A5`);
    return incoming.length;
  }
  /**
   * 生成连接 URI，默认不包含密码。
   *
   * @param id 连接 id
   * @param includePassword 是否包含明文密码
   * @param includeSsh 是否附带 SSH 隧道参数
   */
  connectionUri(id, includePassword = false, includeSsh = false) {
    const config = this.store.load().find((item) => item.id === id);
    if (!config) {
      throw new Error(`Connection not found: ${id}`);
    }
    return buildConnectionUri(config, { includePassword, includeSsh });
  }
  /** 生成不重复的显示名称，重复时追加 ` (2)`、` (3)` 等序号。 */
  uniqueName(name, used) {
    if (!used.has(name.toLowerCase())) {
      used.add(name.toLowerCase());
      return name;
    }
    let suffix = 2;
    while (used.has(`${name} (${suffix})`.toLowerCase())) {
      suffix++;
    }
    const unique = `${name} (${suffix})`;
    used.add(unique.toLowerCase());
    return unique;
  }
};

// daemon/src/services/tableAdmin.ts
import { randomUUID as randomUUID3 } from "node:crypto";
var RELATIONAL_DRIVERS = /* @__PURE__ */ new Set(["mysql", "mariadb", "postgresql", "sqlite", "mssql"]);
var TABLE_DATA_DRIVERS = /* @__PURE__ */ new Set([...RELATIONAL_DRIVERS, "clickhouse"]);
var CREATE_DATABASE_DRIVERS = /* @__PURE__ */ new Set(["mysql", "mariadb", "postgresql"]);
var TableAdminService = class {
  constructor(connections2) {
    this.connections = connections2;
  }
  logger = Logger.getInstance();
  /**
   * 读取表的建表语句。
   *
   * MySQL 使用 SHOW CREATE TABLE，SQLite 读取 sqlite_master，其余驱动按
   * 列元数据拼装，保证只读连接也能看到结构。
   */
  async ddl(request) {
    const { driver, table, schema } = this.prepare(request, TABLE_DATA_DRIVERS);
    let ddl = "";
    if (driver.driverType === "mysql" || driver.driverType === "mariadb") {
      const result = await driver.query(`SHOW CREATE TABLE ${this.qualified(driver, table, schema)}`);
      ddl = String(result.rows[0]?.[1] ?? "");
    } else if (driver.driverType === "sqlite") {
      const result = await driver.query(
        `SELECT sql FROM sqlite_master WHERE type IN ('table', 'view') AND name = ${driver.escapeValue(table)}`
      );
      ddl = String(result.rows[0]?.[0] ?? "");
    } else if (driver.driverType === "clickhouse") {
      const result = await driver.query(`SHOW CREATE TABLE ${this.qualified(driver, table, schema)}`);
      ddl = String(result.rows[0]?.[0] ?? "");
    } else if (driver.driverType === "mssql") {
      ddl = await this.mssqlDdl(driver, table, schema);
    } else {
      const columns = await driver.getColumns(table, schema);
      ddl = this.buildCreateTableSql(driver, table, schema, columns.map((column) => ({
        name: column.name,
        type: column.type,
        nullable: column.nullable,
        defaultValue: column.defaultValue === null || column.defaultValue === void 0 ? void 0 : String(column.defaultValue),
        isPrimaryKey: column.isPrimaryKey
      })));
    }
    if (!ddl) {
      throw new Error(`\u65E0\u6CD5\u8BFB\u53D6 ${table} \u7684\u5EFA\u8868\u8BED\u53E5`);
    }
    this.logger.logInfo(`[table-admin] DDL read: ${driver.driverType} ${this.displayName(table, schema)}`);
    return { table, schema, ddl: ddl.trim().endsWith(";") ? ddl.trim() : `${ddl.trim()};` };
  }
  /**
   * 清空表数据。
   *
   * SQLite 没有 TRUNCATE，改用 DELETE 并重置自增序列；其余 SQL 驱动使用
   * TRUNCATE TABLE。视图与外部表直接拒绝。
   */
  async truncate(request) {
    const { driver, table, schema } = this.prepare(request, RELATIONAL_DRIVERS);
    await this.assertWritableTable(driver, table, schema);
    if (driver.driverType === "sqlite") {
      const sql2 = `DELETE FROM ${this.qualified(driver, table, schema)}`;
      await driver.query(sql2);
      await driver.query(`DELETE FROM sqlite_sequence WHERE name = ${driver.escapeValue(table)}`).catch(() => void 0);
      this.logger.logInfo(`[table-admin] truncated (sqlite): ${this.displayName(table, schema)}`);
      return { ok: true, sql: sql2 };
    }
    const sql = `TRUNCATE TABLE ${this.qualified(driver, table, schema)}`;
    await driver.query(sql);
    this.logger.logInfo(`[table-admin] truncated: ${this.displayName(table, schema)}`);
    return { ok: true, sql };
  }
  /**
   * 删除表。
   *
   * 该操作不可恢复，页面必须先二次确认；服务端只校验对象类型。
   */
  async drop(request) {
    const { driver, table, schema } = this.prepare(request, RELATIONAL_DRIVERS);
    await this.assertWritableTable(driver, table, schema);
    const sql = `DROP TABLE ${this.qualified(driver, table, schema)}`;
    await driver.query(sql);
    this.logger.logInfo(`[table-admin] dropped: ${this.displayName(table, schema)}`);
    return { ok: true, sql };
  }
  /**
   * 重命名表。
   *
   * MySQL 使用 RENAME TABLE 并同时限定两端 schema；MSSQL 使用 sp_rename；
   * 其余驱动使用 ALTER TABLE ... RENAME TO。新表名只允许字母、数字、
   * 下划线与 $。
   */
  async rename(request) {
    const { driver, table, schema } = this.prepare(request, RELATIONAL_DRIVERS);
    await this.assertWritableTable(driver, table, schema);
    const newName = this.validateName(request.newName, table);
    let sql;
    if (driver.driverType === "mysql" || driver.driverType === "mariadb") {
      sql = `RENAME TABLE ${this.qualified(driver, table, schema)} TO ${this.qualified(driver, newName, schema)}`;
    } else if (driver.driverType === "mssql") {
      const schemaName = schema || "dbo";
      sql = `EXEC sp_rename ${driver.escapeValue(`${schemaName}.${table}`)}, ${driver.escapeValue(newName)}`;
    } else {
      sql = `ALTER TABLE ${this.qualified(driver, table, schema)} RENAME TO ${driver.escapeIdentifier(newName)}`;
    }
    await driver.query(sql);
    this.logger.logInfo(`[table-admin] renamed: ${this.displayName(table, schema)} -> ${newName}`);
    return { ok: true, name: newName, sql };
  }
  /**
   * 复制表结构与数据。
   *
   * MySQL 分两步执行 CREATE TABLE LIKE 与 INSERT SELECT；PostgreSQL、
   * SQLite 使用 CREATE TABLE AS SELECT；MSSQL 使用 SELECT INTO。
   */
  async copy(request) {
    const { driver, table, schema } = this.prepare(request, RELATIONAL_DRIVERS);
    await this.assertWritableTable(driver, table, schema);
    const newName = this.validateName(request.newName, table);
    const source = this.qualified(driver, table, schema);
    const target = this.qualified(driver, newName, schema);
    let statements;
    if (driver.driverType === "mysql" || driver.driverType === "mariadb") {
      statements = [`CREATE TABLE ${target} LIKE ${source}`, `INSERT INTO ${target} SELECT * FROM ${source}`];
    } else if (driver.driverType === "postgresql" || driver.driverType === "sqlite") {
      statements = [`CREATE TABLE ${target} AS SELECT * FROM ${source}`];
    } else if (driver.driverType === "mssql") {
      statements = [`SELECT * INTO ${target} FROM ${source}`];
    } else {
      throw new Error(`\u590D\u5236\u8868\u6682\u4E0D\u652F\u6301 ${driver.driverType} \u9A71\u52A8`);
    }
    for (const statement of statements) {
      await driver.query(statement);
    }
    this.logger.logInfo(`[table-admin] copied: ${this.displayName(table, schema)} -> ${newName}`);
    return { ok: true, name: newName, sql: statements };
  }
  /**
   * 创建表。
   *
   * 列定义由页面表单提交，服务端只负责标识符转义与语句拼装；
   * 空列、重复列名和非法列名直接拒绝。
   */
  async createTable(request) {
    const entry = this.connections.getDriver(request.connectionId);
    const driver = entry.driver;
    if (!RELATIONAL_DRIVERS.has(driver.driverType)) {
      throw new Error(`\u5EFA\u8868\u6682\u4E0D\u652F\u6301 ${driver.driverType} \u9A71\u52A8`);
    }
    const table = this.validateName(request.table, "");
    const columns = (Array.isArray(request.columns) ? request.columns : []).map((column) => ({
      ...column,
      name: String(column?.name ?? "").trim()
    }));
    if (!columns.length) {
      throw new Error("\u81F3\u5C11\u9700\u8981\u4E00\u5217");
    }
    const seen = /* @__PURE__ */ new Set();
    let autoIncrementCount = 0;
    let sqliteAutoIncrementColumn = "";
    for (const column of columns) {
      const name = this.validateName(column?.name, "");
      if (seen.has(name.toLowerCase())) {
        throw new Error(`\u5217\u540D\u91CD\u590D\uFF1A${name}`);
      }
      seen.add(name.toLowerCase());
      if (!String(column?.type || "").trim()) {
        throw new Error(`\u5217 ${name} \u7F3A\u5C11\u7C7B\u578B`);
      }
      if (column.isAutoIncrement) {
        autoIncrementCount += 1;
        if (autoIncrementCount > 1) {
          throw new Error("\u4E00\u5F20\u8868\u6700\u591A\u53EA\u80FD\u6709\u4E00\u4E2A\u81EA\u589E\u5217");
        }
        if (driver.driverType === "sqlite") {
          if (String(column.type).trim().toUpperCase() !== "INTEGER") {
            throw new Error("SQLite \u81EA\u589E\u5217\u7684\u7C7B\u578B\u5FC5\u987B\u662F INTEGER");
          }
          if (!column.isPrimaryKey) {
            throw new Error("SQLite \u81EA\u589E\u5217\u5FC5\u987B\u540C\u65F6\u8BBE\u4E3A\u4E3B\u952E");
          }
          sqliteAutoIncrementColumn = name;
        } else if ((driver.driverType === "mysql" || driver.driverType === "mariadb") && !column.isPrimaryKey) {
          throw new Error("MySQL \u81EA\u589E\u5217\u5FC5\u987B\u540C\u65F6\u8BBE\u4E3A\u4E3B\u952E");
        }
      }
    }
    if (sqliteAutoIncrementColumn) {
      const extraPrimaryKey = columns.find((column) => column.isPrimaryKey && column.name !== sqliteAutoIncrementColumn);
      if (extraPrimaryKey) {
        throw new Error("SQLite \u5B58\u5728\u81EA\u589E\u4E3B\u952E\u65F6\uFF0C\u5176\u4ED6\u5217\u4E0D\u80FD\u518D\u8BBE\u4E3A\u4E3B\u952E");
      }
    }
    const sql = this.buildCreateTableSql(
      driver,
      table,
      request.schema,
      columns,
      request.comment
    );
    await driver.query(sql);
    this.logger.logInfo(`[table-admin] created table: ${this.displayName(table, request.schema)}`);
    return { ok: true, sql };
  }
  /**
   * 创建数据库。
   *
   * MySQL、MariaDB、PostgreSQL 使用 CREATE DATABASE；SQLite 为文件型
   * 连接，ClickHouse 与 MSSQL 未提供页面建库能力，直接返回明确错误。
   */
  async createDatabase(request) {
    const entry = this.connections.getDriver(request.connectionId);
    const driver = entry.driver;
    const database = this.validateName(request.database, "");
    if (driver.driverType === "sqlite") {
      throw new Error("SQLite \u4E3A\u6587\u4EF6\u578B\u6570\u636E\u5E93\uFF0C\u8BF7\u5728\u8FDE\u63A5\u7BA1\u7406\u4E2D\u65B0\u5EFA\u8FDE\u63A5");
    }
    if (!CREATE_DATABASE_DRIVERS.has(driver.driverType)) {
      throw new Error(`\u5EFA\u5E93\u6682\u4E0D\u652F\u6301 ${driver.driverType} \u9A71\u52A8`);
    }
    const sql = `CREATE DATABASE ${driver.escapeIdentifier(database)}`;
    await driver.query(sql);
    this.logger.logInfo(`[table-admin] created database: ${database}`);
    return { ok: true, sql };
  }
  /**
   * 生成测试数据 INSERT 语句。
   *
   * 只生成文本、不执行，交由页面放入编辑器由用户复核后运行；
   * 自增列与生成列跳过。
   */
  async generateTestData(request) {
    const { driver, table, schema } = this.prepare(request, RELATIONAL_DRIVERS);
    const rowCount = Number(request.rowCount);
    if (!Number.isInteger(rowCount) || rowCount < 1 || rowCount > 1e3) {
      throw new Error("\u751F\u6210\u884C\u6570\u9700\u5728 1 \u5230 1000 \u4E4B\u95F4");
    }
    const columns = await driver.getColumns(table, schema);
    const writable = columns.filter((column) => !column.isAutoIncrement);
    if (!writable.length) {
      throw new Error("\u8BE5\u8868\u6CA1\u6709\u53EF\u5199\u5165\u7684\u5217");
    }
    const target = this.qualified(driver, table, schema);
    const columnList = writable.map((column) => driver.escapeIdentifier(column.name)).join(", ");
    const statements = [];
    for (let row = 0; row < rowCount; row += 1) {
      const values = writable.map((column) => driver.escapeValue(this.sampleValue(column, row)));
      statements.push(`INSERT INTO ${target} (${columnList}) VALUES (${values.join(", ")});`);
    }
    this.logger.logInfo(`[table-admin] generated test data: ${this.displayName(table, schema)} x ${rowCount}`);
    return { sql: statements.join("\n"), statements: statements.length };
  }
  /**
   * 导入数据。
   *
   * 页面按批提交已经解析好的行对象；SQLite 逐行写入并用事务保证批次
   * 原子性，其余驱动使用多行 INSERT。列名取自首批数据的键。
   */
  async importData(request) {
    const { driver, table, schema } = this.prepare(request, TABLE_DATA_DRIVERS);
    await this.assertWritableTable(driver, table, schema);
    const rows = Array.isArray(request.rows) ? request.rows : [];
    if (!rows.length) {
      throw new Error("\u6CA1\u6709\u53EF\u5BFC\u5165\u7684\u6570\u636E\u884C");
    }
    if (rows.length > 500) {
      throw new Error("\u5355\u6B21\u5BFC\u5165\u4E0D\u80FD\u8D85\u8FC7 500 \u884C");
    }
    const headers = Object.keys(rows[0] || {}).filter((name) => name.trim());
    if (!headers.length) {
      throw new Error("\u5BFC\u5165\u6570\u636E\u7F3A\u5C11\u5217\u540D");
    }
    const target = this.qualified(driver, table, schema);
    const columnList = headers.map((name) => driver.escapeIdentifier(name)).join(", ");
    let inserted = 0;
    const errors = [];
    if (driver.driverType === "sqlite") {
      try {
        await driver.query("BEGIN TRANSACTION");
        for (const row of rows) {
          const values = headers.map((name) => driver.escapeValue(row[name] ?? null));
          await driver.query(`INSERT INTO ${target} (${columnList}) VALUES (${values.join(", ")})`);
          inserted += 1;
        }
        await driver.query("COMMIT");
      } catch (error) {
        await driver.query("ROLLBACK").catch(() => void 0);
        errors.push(`\u672C\u6279\u5199\u5165\u5931\u8D25\uFF1A${error instanceof Error ? error.message : String(error)}`);
        inserted = 0;
      }
    } else {
      try {
        const values = rows.map((row) => `(${headers.map((name) => driver.escapeValue(row[name] ?? null)).join(", ")})`);
        await driver.query(`INSERT INTO ${target} (${columnList}) VALUES ${values.join(", ")}`);
        inserted = rows.length;
      } catch (error) {
        errors.push(`\u672C\u6279\u5199\u5165\u5931\u8D25\uFF1A${error instanceof Error ? error.message : String(error)}`);
      }
    }
    this.logger.logInfo(`[table-admin] imported: ${this.displayName(table, schema)} ${inserted}/${rows.length}`);
    return { inserted, errors };
  }
  /**
   * 读取整表数据用于导出。
   *
   * 与页面预览不同，这里不追加 LIMIT，返回全部行；调用方负责序列化。
   */
  async exportTable(request) {
    const { driver, table, schema } = this.prepare(request, TABLE_DATA_DRIVERS);
    const result = await driver.query(`SELECT * FROM ${this.qualified(driver, table, schema)}`);
    this.logger.logInfo(`[table-admin] exported: ${this.displayName(table, schema)} ${result.rows.length} rows`);
    return {
      columns: result.columns.map((column) => column.name),
      rows: result.rows
    };
  }
  /** 校验请求并返回驱动与表名。 */
  prepare(request, allowed) {
    const table = String(request.table ?? "").trim();
    if (!table) {
      throw new Error("table is required");
    }
    const entry = this.connections.getDriver(request.connectionId);
    if (!allowed.has(entry.driver.driverType)) {
      throw new Error(`\u8868\u8FD0\u7EF4\u6682\u4E0D\u652F\u6301 ${entry.driver.driverType} \u9A71\u52A8`);
    }
    return { driver: entry.driver, table, schema: request.schema || void 0 };
  }
  /**
   * 校验目标是否为可写的物理表。
   *
   * 视图、物化视图与外部表不参与清空、删除与重命名，避免误操作。
   */
  async assertWritableTable(driver, table, schema) {
    let tables = [];
    try {
      tables = await driver.getTables(schema);
    } catch {
      return;
    }
    const hit = tables.find((item) => item.name === table);
    if (hit && hit.type !== "table") {
      throw new Error(`${table} \u4E0D\u662F\u666E\u901A\u8868\uFF0C\u65E0\u6CD5\u6267\u884C\u8BE5\u64CD\u4F5C`);
    }
  }
  /** 拼装 CREATE TABLE 语句，供建表与 DDL 回退共用。 */
  buildCreateTableSql(driver, table, schema, columns, comment) {
    const lines = columns.map((column) => {
      if (driver.driverType === "sqlite" && column.isAutoIncrement) {
        return `  ${driver.escapeIdentifier(column.name)} INTEGER PRIMARY KEY AUTOINCREMENT`;
      }
      const parts = [driver.escapeIdentifier(column.name), String(column.type).trim()];
      if (column.isAutoIncrement) {
        parts.push(this.autoIncrementClause(driver));
      }
      if (column.nullable === false) {
        parts.push("NOT NULL");
      }
      if (column.defaultValue !== void 0 && String(column.defaultValue).trim() !== "") {
        parts.push(`DEFAULT ${String(column.defaultValue).trim()}`);
      }
      return `  ${parts.join(" ")}`;
    });
    const inlinePrimaryKey = driver.driverType === "sqlite" && columns.some((column) => column.isAutoIncrement);
    const primaryKey = inlinePrimaryKey ? [] : columns.filter((column) => column.isPrimaryKey).map((column) => driver.escapeIdentifier(column.name));
    if (primaryKey.length) {
      lines.push(`  PRIMARY KEY (${primaryKey.join(", ")})`);
    }
    const suffix = comment && (driver.driverType === "mysql" || driver.driverType === "mariadb") ? ` COMMENT=${driver.escapeValue(comment)}` : "";
    return `CREATE TABLE ${this.qualified(driver, table, schema)} (
${lines.join(",\n")}
)${suffix}`;
  }
  /** 返回各驱动的自增列写法。 */
  autoIncrementClause(driver) {
    switch (driver.driverType) {
      case "mysql":
      case "mariadb":
        return "AUTO_INCREMENT";
      case "postgresql":
        return "GENERATED BY DEFAULT AS IDENTITY";
      case "mssql":
        return "IDENTITY(1,1)";
      case "clickhouse":
        return "";
      default:
        return "AUTOINCREMENT";
    }
  }
  /** 从 MSSQL 系统表读取列定义并拼装建表语句。 */
  async mssqlDdl(driver, table, schema) {
    const schemaName = schema || "dbo";
    const result = await driver.query(`
      SELECT c.name, t.name AS type_name, c.max_length, c.precision, c.scale,
             c.is_nullable, c.is_identity, dc.definition
      FROM sys.columns c
      JOIN sys.types t ON t.user_type_id = c.user_type_id
      JOIN sys.tables tb ON tb.object_id = c.object_id
      JOIN sys.schemas s ON s.schema_id = tb.schema_id
      LEFT JOIN sys.default_constraints dc ON dc.object_id = c.default_object_id
      WHERE tb.name = ${driver.escapeValue(table)} AND s.name = ${driver.escapeValue(schemaName)}
      ORDER BY c.column_id
    `);
    if (!result.rows.length) {
      return "";
    }
    const columns = result.rows.map((row) => ({
      name: String(row[0]),
      type: String(row[1]),
      nullable: Boolean(row[5]),
      isAutoIncrement: Boolean(row[6]),
      defaultValue: row[7] === null || row[7] === void 0 ? void 0 : String(row[7])
    }));
    return this.buildCreateTableSql(driver, table, schemaName, columns);
  }
  /** 校验标识符：只允许字母、数字、下划线与 $。 */
  validateName(value, current) {
    const name = String(value ?? "").trim();
    if (!name) {
      throw new Error("\u540D\u79F0\u4E0D\u80FD\u4E3A\u7A7A");
    }
    if (name === current) {
      throw new Error("\u8BF7\u8F93\u5165\u4E0D\u540C\u7684\u540D\u79F0");
    }
    if (!/^[\w$]+$/.test(name)) {
      throw new Error("\u540D\u79F0\u53EA\u80FD\u5305\u542B\u5B57\u6BCD\u3001\u6570\u5B57\u3001\u4E0B\u5212\u7EBF\u4E0E $");
    }
    return name;
  }
  /** 生成 schema.table 形式的完整表名。 */
  qualified(driver, table, schema) {
    return schema ? `${driver.escapeIdentifier(schema)}.${driver.escapeIdentifier(table)}` : driver.escapeIdentifier(table);
  }
  /** 日志中使用的可读名称。 */
  displayName(table, schema) {
    return schema ? `${schema}.${table}` : table;
  }
  /** 按列类型生成一行测试值。 */
  sampleValue(column, row) {
    const type = String(column.normalizedType);
    switch (type) {
      case "integer":
        return 1e3 + row;
      case "float":
      case "decimal":
        return Number((10 + row * 1.5).toFixed(2));
      case "boolean":
        return row % 2 === 0;
      case "date":
        return new Date(Date.now() + row * 864e5).toISOString().slice(0, 10);
      case "datetime":
      case "timestamp":
        return new Date(Date.now() + row * 36e5).toISOString().replace("T", " ").slice(0, 19);
      case "uuid":
        return randomUUID3();
      case "json":
      case "array":
        return "{}";
      case "enum":
        return column.enumValues?.length ? column.enumValues[row % column.enumValues.length] : `value_${row + 1}`;
      case "binary":
        return null;
      default:
        return `${column.name}_${row + 1}`;
    }
  }
};

// daemon/src/services/dashboard.ts
import { existsSync as existsSync4, mkdirSync as mkdirSync4, readFileSync as readFileSync5, renameSync as renameSync4, writeFileSync as writeFileSync4 } from "node:fs";
import { homedir as homedir6 } from "node:os";
import { dirname as dirname4, join as join6 } from "node:path";
import { randomBytes as randomBytes3 } from "node:crypto";
var WIDGET_KINDS = ["table", "bar", "line", "pie"];
function defaultDashboardFile() {
  return join6(
    process.env.SQLENS_PAGE_CONFIG || join6(process.env.XDG_CONFIG_HOME || join6(homedir6(), ".config"), "novadesk", "sqlens-page"),
    "dashboards.json"
  );
}
function newId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${randomBytes3(3).toString("hex")}`;
}
function toText3(value) {
  return typeof value === "string" ? value : "";
}
function toWidgetKind(value) {
  return WIDGET_KINDS.includes(value) ? value : "table";
}
function toMeasures(value) {
  if (!Array.isArray(value)) {
    return void 0;
  }
  const items = value.map((item) => toText3(item).trim()).filter(Boolean);
  return items.length > 0 ? items : void 0;
}
function normalizeWidget(raw) {
  const widget = {
    id: toText3(raw.id) || newId("w"),
    title: toText3(raw.title).trim() || "Query",
    connectionId: toText3(raw.connectionId),
    sql: toText3(raw.sql),
    kind: toWidgetKind(raw.kind)
  };
  const x = toText3(raw.x).trim();
  if (x) {
    widget.x = x;
  }
  const y = toMeasures(raw.y);
  if (y) {
    widget.y = y;
  }
  return widget;
}
function normalizeDashboard(raw) {
  const widgets = Array.isArray(raw.widgets) ? raw.widgets.filter((item) => Boolean(item) && typeof item === "object").map((item) => normalizeWidget(item)).filter((item) => item.sql.length > 0) : [];
  return {
    id: toText3(raw.id) || newId("dash"),
    name: toText3(raw.name).trim() || "Dashboard",
    widgets
  };
}
var DashboardService = class {
  filePath;
  logger = Logger.getInstance();
  /**
   * 创建仪表盘服务实例。
   *
   * @param filePath 仪表盘文件路径，测试时可注入临时文件
   */
  constructor(filePath = defaultDashboardFile()) {
    this.filePath = filePath;
  }
  /** 返回仪表盘文件路径，便于日志与排查。 */
  getFilePath() {
    return this.filePath;
  }
  /** 读取全部仪表盘；文件缺失或损坏时返回空列表。 */
  list() {
    if (!existsSync4(this.filePath)) {
      return [];
    }
    try {
      const raw = JSON.parse(readFileSync5(this.filePath, "utf8"));
      const items = Array.isArray(raw) ? raw : raw && typeof raw === "object" && Array.isArray(raw.dashboards) ? raw.dashboards : [];
      return items.filter((item) => Boolean(item) && typeof item === "object").map((item) => normalizeDashboard(item));
    } catch (error) {
      this.logger.logError(`\u8BFB\u53D6\u4EEA\u8868\u76D8\u5931\u8D25\uFF1A${this.filePath}`, error);
      return [];
    }
  }
  /** 按 id 读取单个仪表盘。 */
  get(id) {
    return this.list().find((item) => item.id === id);
  }
  /**
   * 新建仪表盘。
   *
   * 名称留空时使用默认名称；创建后立即落盘。
   */
  create(name) {
    const list = this.list();
    const dashboard = {
      id: newId("dash"),
      name: toText3(name).trim() || "Dashboard",
      widgets: []
    };
    list.push(dashboard);
    this.persist(list);
    this.logger.logInfo(`\u65B0\u5EFA\u4EEA\u8868\u76D8\uFF1A${dashboard.name}\uFF08${dashboard.id}\uFF09`);
    return dashboard;
  }
  /**
   * 向仪表盘追加一张卡片。
   *
   * 追加不覆盖已有卡片；仪表盘不存在时返回 undefined，由路由转为 404。
   */
  addWidget(dashboardId, input) {
    const list = this.list();
    const dashboard = list.find((item) => item.id === dashboardId);
    if (!dashboard) {
      return void 0;
    }
    const widget = normalizeWidget({ ...input, id: void 0 });
    dashboard.widgets.push(widget);
    this.persist(list);
    this.logger.logInfo(`\u4EEA\u8868\u76D8 ${dashboardId} \u6DFB\u52A0\u5361\u7247\uFF1A${widget.title}`);
    return dashboard;
  }
  /**
   * 删除仪表盘中的一张卡片。
   *
   * 卡片不存在时保持原状并返回当前仪表盘，便于页面幂等刷新。
   */
  removeWidget(dashboardId, widgetId) {
    const list = this.list();
    const dashboard = list.find((item) => item.id === dashboardId);
    if (!dashboard) {
      return void 0;
    }
    const before = dashboard.widgets.length;
    dashboard.widgets = dashboard.widgets.filter((item) => item.id !== widgetId);
    if (dashboard.widgets.length !== before) {
      this.persist(list);
      this.logger.logInfo(`\u4EEA\u8868\u76D8 ${dashboardId} \u5220\u9664\u5361\u7247\uFF1A${widgetId}`);
    }
    return dashboard;
  }
  /** 删除整个仪表盘。 */
  remove(dashboardId) {
    const list = this.list();
    const next = list.filter((item) => item.id !== dashboardId);
    if (next.length === list.length) {
      return false;
    }
    this.persist(next);
    this.logger.logInfo(`\u5220\u9664\u4EEA\u8868\u76D8\uFF1A${dashboardId}`);
    return true;
  }
  /** 原子写入仪表盘文件，失败时记录日志并抛出，由路由统一转为 500。 */
  persist(items) {
    mkdirSync4(dirname4(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.tmp`;
    try {
      writeFileSync4(tmp, JSON.stringify({ version: 1, dashboards: items }, null, 2), { mode: 384 });
      renameSync4(tmp, this.filePath);
    } catch (error) {
      this.logger.logError(`\u5199\u5165\u4EEA\u8868\u76D8\u5931\u8D25\uFF1A${this.filePath}`, error);
      throw error;
    }
  }
};

// daemon/src/services/erDiagram.ts
var ER_DIAGRAM_TYPES = /* @__PURE__ */ new Set(["mysql", "mariadb", "postgresql", "sqlite", "mssql"]);
var TYPE_LABELS = {
  mysql: "MySQL",
  mariadb: "MariaDB",
  postgresql: "PostgreSQL",
  sqlite: "SQLite",
  mssql: "SQL Server",
  redis: "Redis",
  mongodb: "MongoDB",
  clickhouse: "ClickHouse",
  elasticsearch: "Elasticsearch"
};
var ERDiagramService = class {
  /**
   * 创建 ER 图服务。
   *
   * @param connections 连接服务，用于取得已打开的驱动
   */
  constructor(connections2) {
    this.connections = connections2;
  }
  logger = Logger.getInstance();
  /**
   * 扫描指定连接的 ER 图数据。
   *
   * @param connectionId 连接 id
   * @param schema 可选范围：MySQL 为数据库名，PostgreSQL、SQL Server 为 schema 名
   */
  async load(connectionId, schema) {
    const entry = this.connections.getDriver(connectionId);
    const driver = entry.driver;
    const driverType = driver.driverType;
    if (!ER_DIAGRAM_TYPES.has(driverType)) {
      const label = TYPE_LABELS[driverType] || driverType;
      throw new Error(`${label} \u4E0D\u652F\u6301 ER \u56FE\uFF0C\u8BF7\u9009\u62E9\u5173\u7CFB\u578B\u6570\u636E\u5E93\u8FDE\u63A5`);
    }
    const scope = schema?.trim() || void 0;
    const started = Date.now();
    this.logger.logInfo(
      `\u5F00\u59CB\u626B\u63CF ER \u56FE\uFF1A${entry.config.name}\uFF08${driverType}${scope ? `\uFF0C\u8303\u56F4 ${scope}` : ""}\uFF09`
    );
    try {
      const tables = await this.listTables(driver, scope);
      const result = [];
      for (const table of tables) {
        result.push(await this.readTable(driver, table));
      }
      this.logger.logInfo(
        `ER \u56FE\u626B\u63CF\u5B8C\u6210\uFF1A${entry.config.name}\uFF0C${result.length} \u5F20\u8868\uFF0C\u8017\u65F6 ${Date.now() - started} ms`
      );
      return { tables: result, driverType, schema: scope };
    } catch (error) {
      this.logger.logError(`ER \u56FE\u626B\u63CF\u5931\u8D25\uFF1A${entry.config.name}`, error);
      throw error;
    }
  }
  /**
   * 按驱动类型列出参与绘图的对象。
   *
   * PostgreSQL 与 SQL Server 逐 schema 读取；MySQL 的 schema 即数据库；
   * SQLite 只有 main。
   */
  async listTables(driver, schema) {
    if (driver.driverType === "postgresql" || driver.driverType === "mssql") {
      const names = schema ? [schema] : await this.schemaNames(driver);
      if (!names.length) {
        return driver.getTables(schema);
      }
      const tables = [];
      for (const name of names) {
        const items = await driver.getTables(name);
        tables.push(...items.map((item) => ({ ...item, schema: item.schema || name })));
      }
      return tables;
    }
    return driver.getTables(schema);
  }
  /** 读取非系统 schema 名称；驱动未提供时返回空列表。 */
  async schemaNames(driver) {
    const schemas = await driver.getSchemas();
    return schemas.map((item) => typeof item === "string" ? item : item?.name).filter((name) => Boolean(name));
  }
  /** 读取单张表的列与外键，并转换为绘图结构。 */
  async readTable(driver, table) {
    const columns = await this.guardTable(table, "\u8BFB\u53D6\u5217", () => driver.getColumns(table.name, table.schema));
    const foreignKeys = await this.guardTable(table, "\u8BFB\u53D6\u5916\u952E", () => driver.getForeignKeys(table.name, table.schema));
    return {
      name: table.name,
      schema: table.schema,
      ...table.comment ? { comment: table.comment } : {},
      columns: this.mapColumns(columns, foreignKeys),
      foreignKeys: foreignKeys.map((item) => ({
        name: item.name,
        columns: item.columns,
        referencedTable: item.referencedTable,
        referencedColumns: item.referencedColumns
      }))
    };
  }
  /**
   * 为单表读取补充上下文后重新抛出。
   *
   * 页面只展示一条错误，指明是哪张表失败比裸驱动错误更易排查。
   */
  async guardTable(table, action, run) {
    try {
      return await run();
    } catch (error) {
      const label = table.schema ? `${table.schema}.${table.name}` : table.name;
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`${action}\u5931\u8D25\uFF08${label}\uFF09\uFF1A${message}`);
    }
  }
  /** 把驱动列映射为 ER 图列，并标记参与外键的列。 */
  mapColumns(columns, foreignKeys) {
    const foreignKeyColumns = new Set(foreignKeys.flatMap((item) => item.columns));
    return columns.map((column) => ({
      name: column.name,
      type: column.type,
      isPrimaryKey: Boolean(column.isPrimaryKey),
      ...column.comment ? { comment: column.comment } : {},
      ...foreignKeyColumns.has(column.name) ? { foreignKey: true } : {}
    }));
  }
};

// daemon/src/services/exportResults.ts
import { execFileSync } from "node:child_process";
import * as fsModule from "node:fs";
import { mkdirSync as mkdirSync5, writeFileSync as writeFileSync5 } from "node:fs";
import { homedir as homedir7 } from "node:os";
import { basename as basename2, extname, join as join7 } from "node:path";
var ALLOWED_EXTENSIONS = /* @__PURE__ */ new Set([".csv", ".tsv", ".json", ".xml", ".sql", ".txt", ".png"]);
var PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
var PNG_COPY_COMMAND = "/usr/bin/osascript";
function cellText(value) {
  if (value === null || value === void 0) {
    return "";
  }
  if (typeof value === "object") {
    const text = JSON.stringify(value);
    return text === void 0 ? String(value) : text;
  }
  return String(value);
}
function renderDelimited(columns, rows, format) {
  const delimiter = format === "tsv" ? "	" : ",";
  const escape = (value) => {
    const text = cellText(value);
    return text.includes(delimiter) || /["\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const lines = [columns.map(escape).join(delimiter)];
  for (const row of rows) {
    lines.push(columns.map((_, index) => escape(row[index])).join(delimiter));
  }
  return lines.join(delimiter === "	" ? "\n" : "\r\n");
}
function renderJson(columns, rows) {
  const records = rows.map((row) => {
    const record = {};
    columns.forEach((name, index) => {
      record[name] = row[index] ?? null;
    });
    return record;
  });
  return JSON.stringify(records, null, 2);
}
function sqlLiteral(value) {
  if (value === null || value === void 0) {
    return "NULL";
  }
  if (typeof value === "number") {
    return String(value);
  }
  if (typeof value === "boolean") {
    return value ? "TRUE" : "FALSE";
  }
  const text = typeof value === "object" ? JSON.stringify(value) : String(value);
  return `'${text.replace(/'/g, "''")}'`;
}
function renderSql(columns, rows, tableName) {
  return rows.map((row) => `INSERT INTO ${tableName} (${columns.join(", ")}) VALUES (${row.map(sqlLiteral).join(", ")});`).join("\n");
}
function normalizeFormat(value) {
  const text = String(value ?? "").toLowerCase();
  return text === "tsv" || text === "json" || text === "sql" ? text : "csv";
}
function fileBase(tableName) {
  const raw = String(tableName ?? "").trim() || "query-result";
  const cleaned = raw.replace(/[^\p{L}\p{N}._-]+/gu, "_").replace(/^[._]+/, "").slice(0, 80);
  return cleaned || "query-result";
}
function safeFilename(value) {
  const raw = String(value ?? "").trim();
  const name = basename2(raw).replace(/[^\p{L}\p{N}._ ()-]+/gu, "_").replace(/^[._]+/, "").slice(0, 120);
  const candidate = name || "query-result.txt";
  return ALLOWED_EXTENSIONS.has(extname(candidate).toLowerCase()) ? candidate : `${candidate}.txt`;
}
function decodePngDataUrl(value) {
  const match = /^data:image\/png;base64,([A-Za-z0-9+/=\s]+)$/i.exec(value.trim());
  if (!match) {
    throw new Error("\u4EC5\u652F\u6301 PNG data URL");
  }
  const payload = match[1].replace(/\s+/g, "");
  if (!payload || payload.length % 4 !== 0) {
    throw new Error("PNG base64 \u5185\u5BB9\u4E0D\u5408\u6CD5");
  }
  const buffer = Buffer.from(payload, "base64");
  if (buffer.length <= PNG_SIGNATURE.length || !buffer.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
    throw new Error("PNG \u6587\u4EF6\u5934\u4E0D\u5408\u6CD5");
  }
  return buffer;
}
function copyPngToClipboard(buffer) {
  if (process.platform !== "darwin") {
    return false;
  }
  const tempFile = join7(
    process.env.TMPDIR || "/tmp",
    `sqlens-clipboard-${process.pid}-${Date.now()}.png`
  );
  writeFileSync5(tempFile, buffer, { mode: 384 });
  try {
    const script = `set the clipboard to (read (POSIX file "${tempFile}") as \xABclass PNGf\xBB)`;
    execFileSync(PNG_COPY_COMMAND, ["-e", script], { stdio: "ignore", timeout: 1e4 });
    return true;
  } catch (error) {
    Logger.getInstance().logError(
      `\u590D\u5236 PNG \u5230\u7CFB\u7EDF\u526A\u8D34\u677F\u5931\u8D25\uFF1A${error instanceof Error ? error.message : String(error)}`,
      error
    );
    return false;
  } finally {
    try {
      const { unlinkSync: unlinkSync2 } = requireNodeFs();
      unlinkSync2(tempFile);
    } catch {
    }
  }
}
function requireNodeFs() {
  return fsModule;
}
function writeUnique(directory, filename, content) {
  const extension = extname(filename);
  const stem = basename2(filename, extension);
  for (let index = 0; index < 1e3; index += 1) {
    const candidate = index === 0 ? filename : `${stem} (${index})${extension}`;
    const target = join7(directory, candidate);
    try {
      if (typeof content === "string") {
        writeFileSync5(target, content, { encoding: "utf8", flag: "wx" });
      } else {
        writeFileSync5(target, content, { flag: "wx" });
      }
      return { filename: candidate, path: target };
    } catch (error) {
      if (error.code !== "EEXIST") {
        throw error;
      }
    }
  }
  throw new Error("\u65E0\u6CD5\u751F\u6210\u552F\u4E00\u7684\u5BFC\u51FA\u6587\u4EF6\u540D");
}
var ExportResultsService = class {
  logger = Logger.getInstance();
  /**
   * 把查询结果写入本机下载目录。
   *
   * @param input 页面传来的格式、列名、行数据与表名
   * @param directory 目标目录，测试可显式传入；默认使用系统下载目录
   */
  save(input, directory) {
    const clipboard = input.clipboard === true;
    if (clipboard && typeof input.base64 === "string") {
      const buffer = decodePngDataUrl(input.base64);
      const copiedToClipboard = copyPngToClipboard(buffer);
      if (!copiedToClipboard) {
        throw new Error("\u5F53\u524D\u7CFB\u7EDF\u4E0D\u652F\u6301\u76F4\u63A5\u590D\u5236\u56FE\u7247");
      }
      this.logger.logInfo(`\u590D\u5236\u56FE\u8868 PNG \u5230\u7CFB\u7EDF\u526A\u8D34\u677F\uFF08${buffer.length} \u5B57\u8282\uFF09`);
      return {
        filename: safeFilename(input.filename || "chart.png"),
        path: "",
        directory: "",
        bytes: buffer.length,
        rowCount: 0,
        copiedToClipboard: true
      };
    }
    const targetDir = directory || process.env.SQLENS_EXPORT_DIR || join7(homedir7(), "Downloads");
    mkdirSync5(targetDir, { recursive: true });
    const providedBase64 = typeof input.base64 === "string" ? input.base64 : null;
    if (providedBase64 !== null) {
      const buffer = decodePngDataUrl(providedBase64);
      const targetName = safeFilename(input.filename || "chart.png");
      if (extname(targetName).toLowerCase() !== ".png") {
        throw new Error("\u56FE\u8868\u5BFC\u51FA\u4EC5\u652F\u6301 .png \u6587\u4EF6");
      }
      const { filename: filename2, path: path6 } = writeUnique(targetDir, targetName, buffer);
      this.logger.logInfo(`\u5BFC\u51FA\u56FE\u8868 PNG\uFF1A${path6}\uFF08${buffer.length} \u5B57\u8282\uFF09`);
      return { filename: filename2, path: path6, directory: targetDir, bytes: buffer.length, rowCount: 0 };
    }
    const providedText = typeof input.text === "string" ? input.text : null;
    if (providedText !== null) {
      const targetName = safeFilename(input.filename);
      const { filename: filename2, path: path6 } = writeUnique(targetDir, targetName, providedText);
      const bytes2 = Buffer.byteLength(providedText, "utf8");
      this.logger.logInfo(`\u5BFC\u51FA\u7ED3\u679C\u6587\u672C\uFF1A${path6}\uFF08${bytes2} \u5B57\u8282\uFF09`);
      return { filename: filename2, path: path6, directory: targetDir, bytes: bytes2, rowCount: 0 };
    }
    const columns = Array.isArray(input.columns) ? input.columns.map((column) => String(column ?? "")).filter(Boolean) : [];
    const rows = Array.isArray(input.rows) ? input.rows.filter((row) => Array.isArray(row)) : [];
    const format = normalizeFormat(input.format);
    const tableName = String(input.tableName ?? "").trim() || "query-result";
    const base = fileBase(tableName);
    let text = "";
    if (format === "json") {
      text = renderJson(columns, rows);
    } else if (format === "sql") {
      text = renderSql(columns, rows, tableName);
    } else {
      text = renderDelimited(columns, rows, format);
    }
    const { filename, path: path5 } = writeUnique(targetDir, `${base}.${format}`, text);
    const bytes = Buffer.byteLength(text, "utf8");
    this.logger.logInfo(`\u5BFC\u51FA\u67E5\u8BE2\u7ED3\u679C\uFF1A${path5}\uFF08${rows.length} \u884C\uFF0C${bytes} \u5B57\u8282\uFF09`);
    return { filename, path: path5, directory: targetDir, bytes, rowCount: rows.length };
  }
};

// daemon/src/services/mcpStatus.ts
import { existsSync as existsSync5, readFileSync as readFileSync6 } from "node:fs";
import { homedir as homedir8 } from "node:os";
import { join as join8 } from "node:path";

// daemon/src/tools.ts
var SQL_DRIVER_TYPES = /* @__PURE__ */ new Set([
  "mysql",
  "mariadb",
  "postgresql",
  "sqlite",
  "mssql",
  "clickhouse"
]);
var securityGuard = new SecurityGuard();
var logger = Logger.getInstance();
function resolveConnectionName(ctx, connectionId) {
  try {
    return ctx.connections.list().find((item) => item.id === connectionId)?.name;
  } catch {
    return void 0;
  }
}
function normalizeSchema(ctx, connectionId, schema) {
  const value = typeof schema === "string" ? schema.trim() : "";
  if (!value) {
    return void 0;
  }
  try {
    const entry = ctx.connections.getDriver(connectionId);
    if (entry.driver.driverType === "sqlite") {
      const database = entry.config.database;
      const fileName = database ? database.split(/[\\/]/).pop() : void 0;
      if (value === database || value === fileName) {
        return void 0;
      }
    }
  } catch {
  }
  return value;
}
function isConnectionAllowed(ctx, connectionId) {
  const allowed = ctx.settings.get().mcpAllowedConnections || [];
  if (!allowed.length) {
    return true;
  }
  const entry = ctx.connections.list().find((item) => item.id === connectionId);
  const names = new Set(
    allowed.map((item) => String(item).trim().toLowerCase()).filter(Boolean)
  );
  if (connectionId && names.has(connectionId.toLowerCase())) {
    return true;
  }
  return Boolean(entry && names.has(entry.name.toLowerCase()));
}
function effectiveConnectionId(ctx, connectionId) {
  if (connectionId) {
    return connectionId;
  }
  return ctx.connections.getActiveId?.();
}
function assertConnectionAllowed(ctx, connectionId) {
  const target = effectiveConnectionId(ctx, connectionId);
  if (isConnectionAllowed(ctx, target)) {
    return;
  }
  const name = target ? resolveConnectionName(ctx, target) : void 0;
  const label = name ? `${name} (${target})` : target || "active connection";
  throw new Error(`Connection ${label} is not allowed by mcpAllowedConnections`);
}
function normalizeTableName(value) {
  return String(value ?? "").trim().replace(/^[`"\[]|[`"\]]$/g, "").toLowerCase();
}
function isTableBlocked(ctx, table, schema) {
  const blocked = ctx.settings.get().mcpBlockedTables || [];
  if (!blocked.length) {
    return false;
  }
  const tableName = normalizeTableName(table);
  if (!tableName) {
    return false;
  }
  const schemaName = normalizeTableName(schema);
  const qualified = schemaName ? `${schemaName}.${tableName}` : tableName;
  return blocked.some((item) => {
    const value = normalizeTableName(item);
    if (!value) {
      return false;
    }
    if (!value.includes(".")) {
      return value === tableName;
    }
    return schemaName ? value === qualified : value.endsWith(`.${tableName}`);
  });
}
function assertTableAllowed(ctx, table, schema) {
  if (!isTableBlocked(ctx, table, schema)) {
    return;
  }
  throw new Error(`Table ${String(table)} is not allowed by mcpBlockedTables`);
}
function referencedTables(sql) {
  const pattern = /\b(?:from|join|update|into)\s+([`"[]?[\w$.#-]+[`"\]]?(?:\s*\.\s*[`"[]?[\w$.#-]+[`"\]]?)?)/gi;
  const names = /* @__PURE__ */ new Set();
  let match;
  while ((match = pattern.exec(sql)) !== null) {
    const value = match[1].replace(/\s+/g, "");
    if (value) {
      names.add(value);
    }
  }
  return [...names];
}
function assertSqlTablesAllowed(ctx, sql) {
  for (const name of referencedTables(sql)) {
    const parts = name.split(".");
    const table = parts.pop();
    const schema = parts.length ? parts[parts.length - 1] : void 0;
    assertTableAllowed(ctx, table, schema);
  }
}
function toolDefinitions() {
  const connectionArg = {
    type: "string",
    description: "Connection id from list_connections. Omit to use the active connection."
  };
  const schemaArg = {
    type: "string",
    description: 'Logical schema from list_schemas. SQLite uses "main" (not the database file name); MySQL and ClickHouse use the database name. Omit to use the default schema.'
  };
  return [
    {
      name: "list_connections",
      description: "List database connections available in Sqlens. Returns id, name, type and database; credentials are never returned.",
      parameters: { type: "object", properties: {}, additionalProperties: false }
    },
    {
      name: "list_databases",
      description: "List databases on an open connection. Call connect first when the connection is closed. For MySQL and ClickHouse this is also the schema namespace; for SQLite it returns the database file name.",
      parameters: {
        type: "object",
        properties: { connectionId: connectionArg },
        additionalProperties: false
      }
    },
    {
      name: "use_database",
      description: "Switch the current database on a connected connection. Call list_databases first to see the available databases.",
      parameters: {
        type: "object",
        properties: {
          connectionId: connectionArg,
          database: { type: "string", description: "Database name to switch to." }
        },
        required: ["database"],
        additionalProperties: false
      }
    },
    {
      name: "list_schemas",
      description: 'List logical schemas on an open connection. SQLite returns "main"; MySQL and ClickHouse return none because the database is the namespace.',
      parameters: {
        type: "object",
        properties: {
          connectionId: connectionArg,
          database: {
            type: "string",
            description: "Database name from list_databases used to scope the listing. Omit for file-based connections such as SQLite."
          }
        },
        additionalProperties: false
      }
    },
    {
      name: "list_tables",
      description: "List tables and views in a schema. Omit schema to use the default schema.",
      parameters: {
        type: "object",
        properties: { connectionId: connectionArg, schema: schemaArg },
        additionalProperties: false
      }
    },
    {
      name: "describe_table",
      description: "Describe columns, primary key and indexes of a table.",
      parameters: {
        type: "object",
        properties: {
          connectionId: connectionArg,
          table: { type: "string", description: "Table name." },
          schema: schemaArg
        },
        required: ["table"],
        additionalProperties: false
      }
    },
    {
      name: "explain_query",
      description: "Get the execution plan of a read query WITHOUT executing it. SQL connections use EXPLAIN (SQLite: EXPLAIN QUERY PLAN); SQL Server uses SET STATISTICS PROFILE; MongoDB explains a find/aggregate call; Elasticsearch profiles a search request.",
      parameters: {
        type: "object",
        properties: {
          connectionId: connectionArg,
          sql: { type: "string", description: "The read statement or request to explain (not executed)." }
        },
        required: ["sql"],
        additionalProperties: false
      }
    },
    {
      name: "search_schema",
      description: "Search table and column names by keyword in the current schema.",
      parameters: {
        type: "object",
        properties: {
          connectionId: connectionArg,
          keyword: { type: "string", description: "Table or column name fragment." },
          schema: schemaArg
        },
        required: ["keyword"],
        additionalProperties: false
      }
    },
    {
      name: "table_stats",
      description: "Get row count and index metadata for a table. Helps judge data volume before writing queries.",
      parameters: {
        type: "object",
        properties: {
          connectionId: connectionArg,
          table: { type: "string", description: "Table name." },
          schema: schemaArg
        },
        required: ["table"],
        additionalProperties: false
      }
    },
    {
      name: "run_query",
      description: "Run one read-only SQL statement. Results are capped by maxRows. Use LIMIT for large tables.",
      parameters: {
        type: "object",
        properties: {
          connectionId: connectionArg,
          sql: { type: "string" },
          maxRows: { type: "number", minimum: 1, maximum: 1e3 }
        },
        required: ["sql"],
        additionalProperties: false
      }
    },
    {
      name: "write_query",
      description: "Run one write statement. Disabled unless writes or DDL are enabled in the plugin settings; UPDATE/DELETE must have a WHERE clause.",
      parameters: {
        type: "object",
        properties: { connectionId: connectionArg, sql: { type: "string" } },
        required: ["sql"],
        additionalProperties: false
      }
    }
  ];
}
async function executeTool(name, args, ctx) {
  const connectionId = typeof args.connectionId === "string" ? args.connectionId : void 0;
  if (name !== "list_connections") {
    assertConnectionAllowed(ctx, connectionId);
  }
  switch (name) {
    case "list_connections": {
      const settings2 = ctx.settings.get();
      const connections2 = ctx.connections.list().filter((item) => isConnectionAllowed(ctx, item.id));
      if (settings2.mcpAllowedConnections?.length && !connections2.length) {
        logger.logInfo("MCP list_connections: no connection matches mcpAllowedConnections");
      }
      return { connections: connections2 };
    }
    case "list_databases":
      return { databases: await ctx.connections.listDatabases(connectionId) };
    case "use_database": {
      const database = String(args.database ?? "").trim();
      if (!database) {
        throw new Error("database is required");
      }
      const switched = await ctx.connections.useDatabase(connectionId, database);
      const entry = ctx.connections.getDriver(switched.connectionId);
      const current = await entry.driver.getCurrentDatabase().catch(() => database);
      logger.logInfo(`MCP use_database: ${entry.config.name} -> ${current}`);
      return {
        connectionId: switched.connectionId,
        connectionName: resolveConnectionName(ctx, switched.connectionId),
        database: current
      };
    }
    case "list_schemas":
      return {
        schemas: await ctx.connections.listSchemas(
          connectionId,
          typeof args.database === "string" ? args.database : void 0
        )
      };
    case "list_tables": {
      const schema = normalizeSchema(ctx, connectionId, args.schema);
      const tables = await ctx.connections.listTables(connectionId, schema);
      return {
        tables: tables.filter((table) => !isTableBlocked(ctx, table.name, table.schema || schema))
      };
    }
    case "describe_table": {
      const table = String(args.table ?? "");
      if (!table) {
        throw new Error("table is required");
      }
      const schema = normalizeSchema(ctx, connectionId, args.schema);
      assertTableAllowed(ctx, table, schema);
      const entry = ctx.connections.getDriver(connectionId);
      const [columns, primaryKey, indexes] = await Promise.all([
        entry.driver.getColumns(table, schema),
        entry.driver.getPrimaryKey(table, schema),
        entry.driver.getIndexes(table, schema)
      ]);
      return { table, schema, columns, primaryKey, indexes };
    }
    case "explain_query": {
      const text = String(args.sql ?? "").trim();
      if (!text) {
        throw new Error("sql is required");
      }
      const entry = ctx.connections.getDriver(connectionId);
      const driverType = entry.driver.driverType;
      const verdict = securityGuard.validate(text, {
        readOnly: true,
        allowWrite: false,
        driverType
      });
      if (!verdict.ok) {
        throw new Error(verdict.reason || "Statement blocked by security policy");
      }
      const statement = driverType === "mongodb" || driverType === "elasticsearch" ? text : verdict.statements?.[0] ?? text;
      logger.logInfo(`MCP explain_query: ${entry.config.name} (${driverType})`);
      switch (driverType) {
        case "mssql": {
          const result = await entry.driver.explainQuery(statement);
          return { plan: result.rows.map((row) => row.map((value) => String(value)).join(" | ")).join("\n") };
        }
        case "mongodb": {
          const result = await entry.driver.explainQuery(statement);
          return {
            plan: result.rows[0]?.[0],
            note: "Use db.<coll>.find(...) or .aggregate(...)."
          };
        }
        case "elasticsearch": {
          const index = statement.match(/^\s*(?:GET|POST)\s+\/?([^/\s?]+)\/_search/i)?.[1] || "_all";
          const body = statement.match(/\{[\s\S]*\}\s*$/)?.[0] || "";
          const result = await entry.driver.explainSearch(index, body);
          return { plan: result.rows[0]?.[0], columns: result.columns.map((column) => column.name) };
        }
        default: {
          const prefix = driverType === "sqlite" ? "EXPLAIN QUERY PLAN " : "EXPLAIN ";
          const result = await entry.driver.query(`${prefix}${statement}`);
          return { columns: result.columns.map((column) => column.name), rows: result.rows };
        }
      }
    }
    case "search_schema": {
      const keyword = String(args.keyword ?? "").trim().toLowerCase();
      if (!keyword) {
        throw new Error("keyword is required");
      }
      const schema = normalizeSchema(ctx, connectionId, args.schema);
      const entry = ctx.connections.getDriver(connectionId);
      const tables = await entry.driver.getTables(schema);
      const hits = [];
      for (const table of tables) {
        if (isTableBlocked(ctx, table.name, table.schema || schema)) {
          continue;
        }
        if (table.name.toLowerCase().includes(keyword)) {
          hits.push({ table: table.name, columns: [] });
          continue;
        }
        const columns = await entry.driver.getColumns(table.name, schema).catch(() => []);
        const matched = columns.filter((column) => column.name.toLowerCase().includes(keyword)).map((column) => column.name);
        if (matched.length) {
          hits.push({ table: table.name, columns: matched });
        }
      }
      return { keyword, matches: hits.slice(0, 50) };
    }
    case "table_stats": {
      const table = String(args.table ?? "").trim();
      if (!table) {
        throw new Error("table is required");
      }
      const schema = normalizeSchema(ctx, connectionId, args.schema);
      assertTableAllowed(ctx, table, schema);
      const entry = ctx.connections.getDriver(connectionId);
      const driverType = entry.driver.driverType;
      let rowCount;
      try {
        const tables = await entry.driver.getTables(schema);
        rowCount = tables.find((item) => item.name === table)?.rowCount;
      } catch {
      }
      if (rowCount == null && SQL_DRIVER_TYPES.has(driverType)) {
        const target = schema ? `${entry.driver.escapeIdentifier(schema)}.${entry.driver.escapeIdentifier(table)}` : entry.driver.escapeIdentifier(table);
        const result = await entry.driver.query(`SELECT COUNT(*) FROM ${target}`);
        const first = result.rows[0]?.[0];
        const count = typeof first === "number" ? first : Number(first);
        rowCount = Number.isFinite(count) ? count : void 0;
      }
      const indexes = await entry.driver.getIndexes(table, schema).catch(() => []);
      logger.logInfo(`MCP table_stats: ${entry.config.name}.${table}, rows=${rowCount ?? "unknown"}`);
      return { table, rowCount, indexCount: indexes.length, indexes };
    }
    case "run_query":
      assertSqlTablesAllowed(ctx, String(args.sql ?? ""));
      return ctx.queries.run(connectionId, String(args.sql ?? ""), {
        maxRows: typeof args.maxRows === "number" ? args.maxRows : ctx.settings.get().maxRows,
        timeoutMs: ctx.settings.get().timeoutMs,
        guard: { readOnly: true, allowWrite: false }
      });
    case "write_query": {
      const settings2 = ctx.settings.get();
      assertSqlTablesAllowed(ctx, String(args.sql ?? ""));
      return ctx.queries.run(connectionId, String(args.sql ?? ""), {
        maxRows: settings2.maxRows,
        timeoutMs: settings2.timeoutMs,
        guard: {
          readOnly: false,
          allowWrite: settings2.allowWrite,
          allowDdl: settings2.allowDdl
        }
      });
    }
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

// daemon/src/services/mcpStatus.ts
function libraryFilePath() {
  if (process.env.SQLENS_LIBRARY_FILE) {
    return process.env.SQLENS_LIBRARY_FILE;
  }
  const base = process.env.XDG_CONFIG_HOME || join8(homedir8(), ".config");
  return join8(base, "novadesk", "library.json");
}
function displayPath(path5) {
  const home = homedir8();
  return home && path5.startsWith(home) ? `~${path5.slice(home.length)}` : path5;
}
function maskAuthorization(headers) {
  const raw = headers?.Authorization || headers?.authorization || "";
  const match = /^(Bearer\s+)?(.+)$/i.exec(String(raw).trim());
  if (!match) {
    return "";
  }
  const scheme = match[1] || "";
  const secret = match[2];
  const tail = secret.length > 4 ? secret.slice(-4) : secret;
  return `${scheme}${"\u2022".repeat(12)}${tail}`;
}
function endpointPort(endpoint) {
  try {
    const url = new URL(endpoint);
    return Number(url.port) || 37421;
  } catch {
    return 37421;
  }
}
var McpStatusService = class {
  settings;
  serverName;
  configPath;
  /**
   * @param settings 设置服务，提供只读、写入与行数上限
   * @param serverName Library 中的 MCP 条目名
   */
  constructor(settings2, serverName = "novadesk-sqlens-page") {
    this.settings = settings2;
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
  readLibraryEntry() {
    if (!existsSync5(this.configPath)) {
      return null;
    }
    try {
      const raw = JSON.parse(readFileSync6(this.configPath, "utf8"));
      const list = Array.isArray(raw?.mcp) ? raw.mcp : [];
      const entry = list.find((item) => item?.name === this.serverName);
      if (!entry) {
        return null;
      }
      const headers = entry.headers && typeof entry.headers === "object" ? entry.headers : {};
      const agents = Array.isArray(entry.agents) ? entry.agents.filter((item) => typeof item === "string") : [];
      return {
        url: typeof entry.url === "string" ? entry.url : "",
        headers,
        agents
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
  getStatus() {
    const settings2 = this.settings.get();
    const entry = this.readLibraryEntry();
    const endpoint = entry?.url || `http://127.0.0.1:${process.env.SQLENS_MCP_PORT || 37421}/mcp`;
    const definitions = toolDefinitions();
    const writeMode = settings2.readOnly ? "readonly" : settings2.allowDdl ? "ddl" : settings2.allowWrite ? "write" : "readonly";
    return {
      running: true,
      endpoint,
      port: endpointPort(endpoint),
      transport: "http",
      tokenMasked: maskAuthorization(entry?.headers || {}),
      hasToken: Boolean(entry?.headers?.Authorization || entry?.headers?.authorization),
      readOnly: settings2.readOnly,
      allowWrite: settings2.allowWrite,
      allowDdl: settings2.allowDdl,
      writeMode,
      maxRows: settings2.maxRows,
      allowedConnections: settings2.mcpAllowedConnections,
      blockedTables: settings2.mcpBlockedTables,
      toolCount: definitions.length,
      tools: definitions.map((item) => ({ name: item.name, description: item.description })),
      configPath: displayPath(this.configPath),
      source: entry?.url ? "library" : "default"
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
  getConfig() {
    const entry = this.readLibraryEntry();
    const endpoint = entry?.url || `http://127.0.0.1:${process.env.SQLENS_MCP_PORT || 37421}/mcp`;
    const headers = entry?.headers && Object.keys(entry.headers).length > 0 ? entry.headers : void 0;
    return {
      mcpServers: {
        [this.serverName]: {
          type: "http",
          url: endpoint,
          ...headers ? { headers } : {}
        }
      }
    };
  }
};

// daemon/src/services/aiActivity.ts
import { randomBytes as randomBytes4 } from "node:crypto";
var MAX_AI_ACTIVITY = 200;
var MAX_ARGS_SUMMARY = 400;
function toText4(value, maxLength = MAX_ARGS_SUMMARY) {
  if (value === void 0 || value === null) {
    return "";
  }
  const text = typeof value === "string" ? value : String(value);
  return text.length > maxLength ? `${text.slice(0, maxLength)}\u2026` : text;
}
function toNumber4(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : 0;
}
var AiActivityService = class {
  entries = [];
  listeners = /* @__PURE__ */ new Set();
  logger = Logger.getInstance();
  /**
   * 创建活动记录服务。
   *
   * 记录只保存在内存中，daemon 重启后从空列表开始，不落盘。
   */
  constructor() {
    this.logger.logInfo("[ai-activity] service ready (in-memory)");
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
  add(input) {
    const entry = {
      id: `ai-${Date.now()}-${randomBytes4(4).toString("hex")}`,
      timestamp: Date.now(),
      tool: toText4(input.tool, 80) || "unknown",
      client: toText4(input.client, 60) || "MCP",
      argsSummary: toText4(input.argsSummary),
      durationMs: toNumber4(input.durationMs),
      success: Boolean(input.success),
      ...input.sql ? { sql: toText4(input.sql, 1e4) } : {},
      ...input.connectionName ? { connectionName: toText4(input.connectionName, 120) } : {},
      ...input.rowCount === void 0 ? {} : { rowCount: toNumber4(input.rowCount) },
      ...input.error ? { error: toText4(input.error, 2e3) } : {},
      ...input.blocked ? { blocked: true } : {},
      ...input.tabId ? { tabId: toText4(input.tabId, 120) } : {}
    };
    this.entries.unshift(entry);
    if (this.entries.length > MAX_AI_ACTIVITY) {
      this.entries = this.entries.slice(0, MAX_AI_ACTIVITY);
    }
    this.logger.logInfo(
      `[ai-activity] ${entry.client} -> ${entry.tool} ${entry.success ? "ok" : "failed"} ${entry.durationMs}ms`
    );
    this.notify();
    return entry;
  }
  /** 返回当前活动快照，供页面首屏与重连使用。 */
  snapshot() {
    return { entries: this.entries.slice(), pending: [] };
  }
  /** 返回全部活动记录。 */
  list() {
    return this.entries.slice();
  }
  /** 清空全部活动记录并通知页面。 */
  clear() {
    this.entries = [];
    this.logger.logInfo("[ai-activity] cleared");
    this.notify();
  }
  /**
   * 订阅活动变化。
   *
   * @param listener 收到最新快照的回调
   * @returns 取消订阅函数
   */
  onDidChange(listener) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  /** 向所有订阅者推送最新快照，单个订阅者异常不影响其他连接。 */
  notify() {
    const snapshot = this.snapshot();
    for (const listener of this.listeners) {
      try {
        listener(snapshot);
      } catch (error) {
        this.logger.logError("[ai-activity] listener failed", error);
      }
    }
  }
};

// daemon/src/services/assistantAgent.ts
import { existsSync as existsSync7, readFileSync as readFileSync7, statSync } from "node:fs";
import { join as join10 } from "node:path";

// daemon/src/core/utils/configDir.ts
import { chmodSync as chmodSync2, existsSync as existsSync6, mkdirSync as mkdirSync6 } from "node:fs";
import { homedir as homedir9 } from "node:os";
import { join as join9 } from "node:path";
function sqlensConfigDir() {
  return process.env.SQLENS_PAGE_CONFIG || join9(process.env.XDG_CONFIG_HOME || join9(homedir9(), ".config"), "novadesk", "sqlens-page");
}
function ensurePrivateDir(dir) {
  if (!existsSync6(dir)) {
    mkdirSync6(dir, { recursive: true, mode: 448 });
  }
  try {
    chmodSync2(dir, 448);
  } catch {
  }
  return dir;
}

// daemon/src/services/assistantAgent.ts
var DISABLED_NOTICE = "\u8BF7\u5230 novadesk Agents \u9875\u9762\u542F\u7528 Sqlens \u5E76\u9009\u62E9\u6A21\u578B";
var AssistantAgentService = class {
  filePath;
  logger = Logger.getInstance();
  cachedMtime = -1;
  cached = null;
  /**
   * 创建配置读取服务。
   *
   * 允许测试注入配置路径，默认指向 novadesk 的 sqlens-page 配置目录。
   */
  constructor(filePath) {
    this.filePath = filePath || join10(sqlensConfigDir(), "agent.json");
  }
  /**
   * 读取可下发的配置。
   *
   * 未启用、文件缺失或解析失败时返回 enabled: false，并给出统一引导，
   * 不静默回退到 novadesk 的全量模型。
   */
  getConfig() {
    const connection = this.connection();
    if (!connection || !connection.models.length) {
      return { enabled: false, models: [], notice: DISABLED_NOTICE };
    }
    return {
      enabled: true,
      models: connection.models,
      defaultModel: connection.models[0]?.id
    };
  }
  /**
   * 读取网关连接配置。
   *
   * 仅由对话代理调用；页面接口必须使用 getConfig()，避免密钥外泄。
   */
  connection() {
    let mtime = -1;
    try {
      if (!existsSync7(this.filePath)) {
        this.cached = null;
        this.cachedMtime = -1;
        return null;
      }
      mtime = statSync(this.filePath).mtimeMs;
    } catch (error) {
      this.logger.logError("[assistant] \u8BFB\u53D6 agent \u914D\u7F6E\u72B6\u6001\u5931\u8D25", error);
      return this.cached;
    }
    if (this.cached && mtime === this.cachedMtime) {
      return this.cached;
    }
    try {
      const raw = JSON.parse(readFileSync7(this.filePath, "utf8"));
      const parsed = this.parse(raw);
      this.cached = parsed;
      this.cachedMtime = mtime;
      this.logger.logInfo(
        `[assistant] agent \u914D\u7F6E\u5DF2\u52A0\u8F7D\uFF1A${parsed ? `${parsed.models.length} \u4E2A\u6A21\u578B` : "\u672A\u542F\u7528"}`
      );
      return parsed;
    } catch (error) {
      this.logger.logError("[assistant] agent \u914D\u7F6E\u89E3\u6790\u5931\u8D25", error);
      this.cached = null;
      this.cachedMtime = mtime;
      return null;
    }
  }
  /**
   * 校验并裁剪 agent 配置字段。
   *
   * baseURL 必须是 http(s) 地址；模型必须有非空 id，其余字段缺失时补默认值。
   */
  parse(raw) {
    const baseURL = typeof raw.baseURL === "string" ? raw.baseURL.trim() : "";
    const gatewayKey = typeof raw.gatewayKey === "string" ? raw.gatewayKey.trim() : "";
    if (!/^https?:\/\//i.test(baseURL) || !gatewayKey) {
      this.logger.logInfo("[assistant] agent \u914D\u7F6E\u7F3A\u5C11 baseURL \u6216 gatewayKey\uFF0C\u6309\u672A\u542F\u7528\u5904\u7406");
      return null;
    }
    const models = Array.isArray(raw.models) ? raw.models.filter((item) => Boolean(item) && typeof item === "object").map((item) => ({
      id: String(item.id ?? "").trim(),
      name: String(item.name ?? item.id ?? "").trim(),
      ...typeof item.context === "number" ? { context: item.context } : {},
      ...typeof item.output === "number" ? { output: item.output } : {},
      ...typeof item.images === "boolean" ? { images: item.images } : {},
      ...Array.isArray(item.efforts) ? { efforts: item.efforts } : {}
    })).filter((model) => Boolean(model.id)) : [];
    return { baseURL: baseURL.replace(/\/+$/, ""), gatewayKey, models };
  }
};

// daemon/src/services/assistant.ts
import { randomBytes as randomBytes5 } from "node:crypto";

// daemon/src/services/toolActivity.ts
function summarizeToolArgs(name, args) {
  const sql = typeof args.sql === "string" ? args.sql.trim() : "";
  if (sql) {
    return sql.replace(/\s+/g, " ").slice(0, 300);
  }
  const pairs = Object.entries(args).filter(([, value]) => value !== void 0 && value !== null && value !== "").map(([key, value]) => `${key}=${typeof value === "object" ? JSON.stringify(value) : String(value)}`);
  if (!pairs.length) {
    return name;
  }
  return pairs.join(", ");
}
function recordToolActivity(input) {
  const { connections: connections2, aiActivity: aiActivity2, name, args, client, startedAt, output, error } = input;
  const connectionId = typeof args.connectionId === "string" ? args.connectionId : void 0;
  let connectionName;
  try {
    connectionName = connections2.list().find((item) => item.id === connectionId)?.name;
  } catch {
    connectionName = void 0;
  }
  const result = output;
  const rowCount = Array.isArray(result?.rows) ? result.rows.length : typeof result?.affectedRows === "number" ? result.affectedRows : void 0;
  const errorText = error instanceof Error ? error.message : error ? String(error) : "";
  const blocked = /blocked|not allowed|read-only|read only|Multiple statements/i.test(errorText);
  aiActivity2.add({
    tool: name,
    client,
    argsSummary: summarizeToolArgs(name, args),
    ...typeof args.sql === "string" && args.sql.trim() ? { sql: String(args.sql) } : {},
    ...connectionName ? { connectionName } : {},
    durationMs: Date.now() - startedAt,
    ...rowCount === void 0 ? {} : { rowCount },
    success: !error,
    ...errorText ? { error: errorText } : {},
    ...blocked ? { blocked: true } : {}
  });
}

// daemon/src/services/assistant.ts
var MAX_TOOL_ROUNDS = 100;
var TOOL_RESULT_ROWS = 20;
var TOOL_RESULT_CHARS = 12e3;
var CONTEXT_CHARS = 4e3;
var HISTORY_MESSAGES = 20;
var BASE_ALLOWED_TOOLS = /* @__PURE__ */ new Set([
  "list_connections",
  "list_databases",
  "list_schemas",
  "list_tables",
  "search_schema",
  "describe_table",
  "table_stats",
  "explain_query",
  "run_query"
]);
var WRITE_TOOL = "write_query";
var AssistantService = class {
  agent;
  conversations;
  aiActivity;
  tools;
  logger = Logger.getInstance();
  /**
   * 创建对话服务。
   *
   * 工具执行复用 daemon 的统一入口，因此 MCP 的连接与表白名单、
   * 只读限制和行数上限都会同样生效。
   */
  constructor(dependencies) {
    this.agent = dependencies.agent;
    this.conversations = dependencies.conversations;
    this.aiActivity = dependencies.aiActivity;
    this.tools = dependencies.tools;
  }
  /**
   * 处理一次流式对话请求。
   *
   * 校验会话与模型后写入用户消息，随后按轮次调用网关；工具调用结果回填
   * 给模型继续生成，最终把助手消息持久化。所有事件都通过 SSE 发送，
   * 客户端断开时中止上游请求。
   */
  async stream(body, req, res) {
    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store",
      connection: "keep-alive",
      "x-accel-buffering": "no"
    });
    const controller = new AbortController();
    res.on("close", () => {
      if (!res.writableEnded) {
        this.logger.logInfo("[assistant] \u5BA2\u6237\u7AEF\u65AD\u5F00\uFF0C\u4E2D\u6B62\u4E0A\u6E38\u8BF7\u6C42");
        controller.abort();
      }
    });
    const send = (event) => {
      if (res.destroyed || res.writableEnded) {
        return;
      }
      try {
        res.write(`data: ${JSON.stringify(event)}

`);
      } catch {
      }
    };
    const conversationId = String(body.conversationId || "").trim();
    const conversation = conversationId ? this.conversations.get(conversationId) : null;
    if (!conversation) {
      send({ type: "error", message: "\u4F1A\u8BDD\u4E0D\u5B58\u5728\uFF0C\u8BF7\u65B0\u5EFA\u4F1A\u8BDD\u540E\u91CD\u8BD5" });
      res.end();
      return;
    }
    const connection = this.agent.connection();
    if (!connection || !connection.models.length) {
      send({ type: "error", message: "\u8BF7\u5230 novadesk Agents \u9875\u9762\u542F\u7528 Sqlens \u5E76\u9009\u62E9\u6A21\u578B" });
      res.end();
      return;
    }
    const model = String(body.model || conversation.model || connection.models[0]?.id || "").trim();
    if (!connection.models.some((item) => item.id === model)) {
      send({ type: "error", message: "\u6240\u9009\u6A21\u578B\u672A\u5728 novadesk Agents \u9875\u9762\u6388\u6743\u7ED9 Sqlens" });
      res.end();
      return;
    }
    const message = String(body.message || "").trim();
    if (!message) {
      send({ type: "error", message: "\u6D88\u606F\u4E0D\u80FD\u4E3A\u7A7A" });
      res.end();
      return;
    }
    const context = this.normalizeContext(body.context);
    const userMessage = this.message("user", message);
    this.conversations.update(conversation.id, {
      model,
      ...context ? { connection: this.connectionOf(context) } : {}
    });
    this.conversations.appendMessages(conversation.id, [userMessage]);
    this.logger.logInfo(
      `[assistant] \u5BF9\u8BDD\u5F00\u59CB\uFF1A${conversation.id}\uFF0C\u6A21\u578B ${model}\uFF0C\u8FDE\u63A5 ${context?.name || context?.connectionId || "\u65E0"}`
    );
    const writePolicy = this.writePolicy();
    this.logger.logInfo(
      `[assistant] \u5199\u5DE5\u5177${writePolicy.enabled ? "\u5DF2\u5F00\u653E" : "\u672A\u5F00\u653E"}\uFF0C\u5199\u8BED\u53E5${writePolicy.canWrite ? "\u5141\u8BB8" : "\u7981\u6B62"}\uFF0CDDL${writePolicy.canDdl ? "\u5141\u8BB8" : "\u7981\u6B62"}`
    );
    const history2 = conversation.messages.filter((item) => item.role === "user" || item.role === "assistant").slice(-HISTORY_MESSAGES).map((item) => ({ role: item.role, content: item.content }));
    const messages = [
      { role: "system", content: this.systemPrompt(context) },
      ...history2,
      { role: "user", content: message }
    ];
    let visible = "";
    const usedTools = [];
    let toolRounds = 0;
    try {
      while (true) {
        const result = await this.callUpstream(
          connection,
          model,
          messages,
          controller.signal,
          (delta) => {
            visible += delta;
            send({ type: "delta", content: delta });
          }
        );
        if (!result.toolCalls.length) {
          break;
        }
        if (toolRounds >= MAX_TOOL_ROUNDS) {
          this.logger.logInfo(`[assistant] \u5DF2\u8FBE\u5230\u5DE5\u5177\u8F6E\u6B21\u4E0A\u9650\uFF1A${conversation.id}`);
          send({ type: "notice", message: "\u5DF2\u8FBE\u5230\u5DE5\u5177\u8C03\u7528\u4E0A\u9650\uFF0C\u4EE5\u4E0B\u4E3A\u5F53\u524D\u7ED3\u8BBA" });
          break;
        }
        toolRounds += 1;
        messages.push({
          role: "assistant",
          content: result.content || null,
          tool_calls: result.toolCalls
        });
        for (const call of result.toolCalls) {
          usedTools.push(call.function.name);
          const output = await this.runTool(call, send);
          messages.push({
            role: "tool",
            tool_call_id: call.id,
            content: output
          });
        }
      }
      if (visible.trim()) {
        const assistantMessage = this.message("assistant", visible.trim(), usedTools);
        this.conversations.appendMessages(conversation.id, [assistantMessage]);
      }
      const latest = this.conversations.get(conversation.id);
      send({
        type: "done",
        messageId: randomBytes5(4).toString("hex"),
        title: latest?.title,
        tools: usedTools,
        toolRounds
      });
    } catch (error) {
      if (controller.signal.aborted) {
        if (visible.trim()) {
          this.conversations.appendMessages(conversation.id, [
            this.message("assistant", visible.trim(), usedTools)
          ]);
        }
        this.logger.logInfo(`[assistant] \u5BF9\u8BDD\u88AB\u4E2D\u65AD\uFF1A${conversation.id}`);
      } else {
        const messageText = error instanceof Error ? error.message : String(error);
        this.logger.logError("[assistant] \u5BF9\u8BDD\u5931\u8D25", error);
        send({ type: "error", message: messageText });
      }
    } finally {
      if (!res.writableEnded) {
        res.end();
      }
    }
  }
  /**
   * 调用网关的流式 Chat Completions 接口。
   *
   * 逐块解析 SSE，内容通过回调实时下发；工具调用的参数可能分片到达，
   * 需要按 index 累积后再 JSON 解析。
   */
  async callUpstream(connection, model, messages, signal, onDelta) {
    const allowedTools = this.allowedTools();
    const tools = toolDefinitions().filter((item) => allowedTools.has(item.name)).map((item) => ({
      type: "function",
      function: {
        name: item.name,
        description: item.description,
        parameters: item.parameters
      }
    }));
    const response = await fetch(`${connection.baseURL}/chat/completions`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${connection.gatewayKey}`,
        "content-type": "application/json",
        accept: "text/event-stream"
      },
      body: JSON.stringify({
        model,
        messages,
        stream: true,
        ...tools.length ? { tools } : {}
      }),
      signal
    });
    if (!response.ok) {
      const detail = (await response.text().catch(() => "")).slice(0, 500);
      throw new Error(`\u6A21\u578B\u7F51\u5173\u8FD4\u56DE ${response.status}${detail ? `\uFF1A${detail}` : ""}`);
    }
    if (!response.body) {
      throw new Error("\u6A21\u578B\u7F51\u5173\u6CA1\u6709\u8FD4\u56DE\u6570\u636E\u6D41");
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const toolCalls = /* @__PURE__ */ new Map();
    let content = "";
    let finishReason = "";
    let buffer = "";
    const consume = (block) => {
      const payload = block.split("\n").filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim()).join("\n").trim();
      if (!payload || payload === "[DONE]") {
        return;
      }
      let chunk;
      try {
        chunk = JSON.parse(payload);
      } catch {
        return;
      }
      for (const choice of chunk.choices || []) {
        const delta = choice.delta || {};
        if (delta.content) {
          content += delta.content;
          onDelta(delta.content);
        }
        for (const item of delta.tool_calls || []) {
          const index = Number(item.index) || 0;
          const current = toolCalls.get(index) || {
            id: "",
            type: "function",
            function: { name: "", arguments: "" }
          };
          if (item.id) {
            current.id = item.id;
          }
          if (item.function?.name) {
            current.function.name += item.function.name;
          }
          if (item.function?.arguments) {
            current.function.arguments += item.function.arguments;
          }
          toolCalls.set(index, current);
        }
        if (choice.finish_reason) {
          finishReason = choice.finish_reason;
        }
      }
    };
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      let boundary = buffer.indexOf("\n\n");
      while (boundary >= 0) {
        consume(buffer.slice(0, boundary));
        buffer = buffer.slice(boundary + 2);
        boundary = buffer.indexOf("\n\n");
      }
    }
    if (buffer.trim()) {
      consume(buffer);
    }
    return {
      content,
      finishReason,
      toolCalls: [...toolCalls.entries()].sort((left, right) => left[0] - right[0]).map(([, call]) => call).filter((call) => Boolean(call.function.name))
    };
  }
  /**
   * 执行一次模型工具调用。
   *
   * 白名单之外的工具直接返回错误文本，让模型自行修正；执行结果按行数
   * 与字符数截断后回填，完整数据仍进入 AI 活动记录。
   */
  async runTool(call, send) {
    const name = call.function.name;
    let args;
    try {
      args = this.parseArguments(call.function.arguments);
    } catch {
      const summary2 = summarizeToolArgs(name, {});
      send({ type: "tool", name, status: "error", summary: summary2, message: "\u53C2\u6570\u4E0D\u662F\u5408\u6CD5 JSON" });
      return JSON.stringify({ error: "Tool arguments must be a JSON object" });
    }
    const summary = summarizeToolArgs(name, args);
    if (!this.allowedTools().has(name)) {
      this.logger.logInfo(`[assistant] \u5DE5\u5177\u88AB MCP \u6743\u9650\u62E6\u622A\uFF1A${name}`);
      send({ type: "tool", name, status: "error", summary, message: "\u5DE5\u5177\u4E0D\u5728\u5141\u8BB8\u8303\u56F4\u5185" });
      return JSON.stringify({ error: `Tool ${name} is not allowed` });
    }
    send({ type: "tool", name, status: "running", summary });
    const startedAt = Date.now();
    try {
      const output = await executeTool(name, args, this.tools);
      recordToolActivity({
        connections: this.tools.connections,
        aiActivity: this.aiActivity,
        name,
        args,
        client: "Sqlens AI",
        startedAt,
        output
      });
      send({ type: "tool", name, status: "ok", summary, durationMs: Date.now() - startedAt });
      this.logger.logInfo(`[assistant] \u5DE5\u5177\u5B8C\u6210\uFF1A${name} ${Date.now() - startedAt}ms`);
      return JSON.stringify(this.compactOutput(output));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      recordToolActivity({
        connections: this.tools.connections,
        aiActivity: this.aiActivity,
        name,
        args,
        client: "Sqlens AI",
        startedAt,
        error
      });
      send({ type: "tool", name, status: "error", summary, message, durationMs: Date.now() - startedAt });
      this.logger.logError(`[assistant] \u5DE5\u5177\u5931\u8D25\uFF1A${name}`, error);
      return JSON.stringify({ error: message });
    }
  }
  /**
   * 把工具结果裁剪为适合回填模型的结构。
   *
   * 表格结果保留列名、总行数与前 20 行；其他结果序列化后按字符数截断。
   */
  compactOutput(output) {
    if (output && typeof output === "object") {
      const result = output;
      if (Array.isArray(result.rows)) {
        return {
          columns: result.columns ?? [],
          rowCount: result.rows.length,
          rows: result.rows.slice(0, TOOL_RESULT_ROWS),
          truncated: result.rows.length > TOOL_RESULT_ROWS
        };
      }
    }
    let text = "";
    try {
      text = JSON.stringify(output);
    } catch {
      text = String(output);
    }
    if (!text) {
      return null;
    }
    return text.length > TOOL_RESULT_CHARS ? { truncated: true, preview: text.slice(0, TOOL_RESULT_CHARS) } : output;
  }
  /** 解析工具参数；非 JSON 对象时返回空对象，由执行层给出明确错误。 */
  parseArguments(raw) {
    if (!raw.trim()) {
      return {};
    }
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  }
  /**
   * 生成系统提示。
   *
   * 提示词只描述当前编辑器上下文与输出格式，不预置表结构；模型需要
   * 先调用工具确认字段，避免凭猜测生成不存在的列。
   */
  systemPrompt(context) {
    const type = String(context?.type || "").toLowerCase();
    const format = this.outputFormat(type);
    const writePolicy = this.writePolicy();
    const selection = String(context?.selection || "").trim().slice(0, CONTEXT_CHARS);
    const sql = String(context?.sql || "").trim().slice(0, CONTEXT_CHARS);
    const lines = [
      "\u4F60\u662F Sqlens \u7684\u6570\u636E\u5E93\u52A9\u624B\uFF0C\u5E2E\u52A9\u7528\u6237\u7F16\u5199\u53EF\u5728\u5F53\u524D\u7F16\u8F91\u5668\u4E2D\u6267\u884C\u7684\u67E5\u8BE2\u8BED\u53E5\u3002",
      "\u6D89\u53CA\u8868\u540D\u3001\u5B57\u6BB5\u540D\u6216\u6570\u636E\u89C4\u6A21\u65F6\uFF0C\u5148\u8C03\u7528\u5DE5\u5177\u786E\u8BA4\uFF0C\u4E0D\u8981\u731C\u6D4B\uFF1B\u5DE5\u5177\u7ED3\u679C\u53EA\u5305\u542B\u524D 20 \u884C\u3002",
      this.writePrompt(writePolicy),
      "\u9700\u8981\u9A8C\u8BC1\u8BED\u53E5\u65F6\u53EF\u4EE5\u4F7F\u7528 run_query\uFF0C\u4F46\u5E94\u4F7F\u7528 LIMIT \u63A7\u5236\u8FD4\u56DE\u884C\u6570\u3002",
      `\u5355\u6B21\u56DE\u7B54\u6700\u591A\u6267\u884C ${MAX_TOOL_ROUNDS} \u8F6E\u5DE5\u5177\u8C03\u7528\u3002`,
      "\u751F\u6210\u7ED3\u679C\u5FC5\u987B\u653E\u5728\u5E26\u8BED\u8A00\u6807\u8BB0\u7684\u4EE3\u7801\u5757\u4E2D\uFF0C\u4EE3\u7801\u5757\u5185\u53EA\u653E\u53EF\u76F4\u63A5\u6267\u884C\u7684\u8BED\u53E5\u3002",
      "\u56DE\u7B54\u4F7F\u7528\u7B80\u4F53\u4E2D\u6587\uFF0C\u5148\u7ED9\u7ED3\u8BBA\uFF0C\u518D\u7ED9\u5FC5\u8981\u8BF4\u660E\u3002",
      `\u8F93\u51FA\u683C\u5F0F\uFF1A${format}`
    ];
    if (context?.name || context?.connectionId) {
      lines.push(`\u5F53\u524D\u8FDE\u63A5\uFF1A${context.name || context.connectionId}`);
    }
    if (type) {
      lines.push(`\u9A71\u52A8\u7C7B\u578B\uFF1A${type}`);
    }
    if (context?.database) {
      lines.push(`\u5F53\u524D\u6570\u636E\u5E93\uFF1A${context.database}`);
    }
    if (context?.schema) {
      lines.push(`\u5F53\u524D schema\uFF1A${context.schema}`);
    }
    if (sql) {
      lines.push("\u5F53\u524D\u7F16\u8F91\u5668\u5185\u5BB9\uFF1A");
      lines.push("```");
      lines.push(sql);
      lines.push("```");
    }
    if (selection) {
      lines.push("\u5F53\u524D\u9009\u533A\uFF08\u7528\u6237\u5E0C\u671B\u4F18\u5148\u5904\u7406\uFF09\uFF1A");
      lines.push("```");
      lines.push(selection);
      lines.push("```");
    }
    return lines.join("\n");
  }
  /**
   * 按当前 MCP 设置计算写工具权限。
   *
   * 权限语义与 SecurityGuard 保持一致：只读模式优先；allowWrite 控制
   * INSERT/UPDATE/DELETE；allowDdl 独立控制 CREATE/ALTER。
   */
  writePolicy() {
    const settings2 = this.tools.settings.get();
    const writable = !settings2.readOnly;
    const canWrite = writable && Boolean(settings2.allowWrite);
    const canDdl = writable && Boolean(settings2.allowDdl);
    return {
      enabled: canWrite || canDdl,
      canWrite,
      canDdl
    };
  }
  /** 返回当前对话可用的工具名集合，写工具跟随 MCP 设置实时变化。 */
  allowedTools() {
    const allowed = new Set(BASE_ALLOWED_TOOLS);
    if (this.writePolicy().enabled) {
      allowed.add(WRITE_TOOL);
    }
    return allowed;
  }
  /** 生成与当前 MCP 权限一致的系统提示，避免模型调用必然被拒绝的工具。 */
  writePrompt(policy) {
    if (policy.canDdl) {
      return policy.canWrite ? "\u5F53\u524D MCP \u5DF2\u5141\u8BB8\u5199\u8BED\u53E5\u4E0E DDL\u3002\u7528\u6237\u660E\u786E\u8981\u6C42\u4FEE\u6539\u6570\u636E\u6216\u7ED3\u6784\u65F6\uFF0C\u53EF\u4EE5\u8C03\u7528 write_query \u6267\u884C\uFF1BDROP\u3001TRUNCATE \u7B49\u5371\u9669\u8BED\u53E5\u4ECD\u88AB\u7981\u6B62\u3002" : "\u5F53\u524D MCP \u5DF2\u5141\u8BB8 DDL\uFF0C\u4F46\u672A\u5141\u8BB8\u5199\u6570\u636E\u3002\u7528\u6237\u660E\u786E\u8981\u6C42\u4FEE\u6539\u8868\u7ED3\u6784\u65F6\u53EF\u4EE5\u8C03\u7528 write_query \u6267\u884C CREATE/ALTER\uFF1BINSERT/UPDATE/DELETE \u4ECD\u88AB\u7981\u6B62\uFF0CDROP\u3001TRUNCATE \u7B49\u5371\u9669\u8BED\u53E5\u4E5F\u59CB\u7EC8\u62D2\u7EDD\u3002";
    }
    if (policy.canWrite) {
      return "\u5F53\u524D MCP \u5DF2\u5141\u8BB8 INSERT/UPDATE/DELETE\u3002\u7528\u6237\u660E\u786E\u8981\u6C42\u4FEE\u6539\u6570\u636E\u65F6\uFF0C\u53EF\u4EE5\u8C03\u7528 write_query \u6267\u884C\uFF1BDDL\u3001DROP\u3001TRUNCATE \u4ECD\u88AB\u7981\u6B62\u3002";
    }
    return "\u5F53\u524D MCP \u4E3A\u53EA\u8BFB\u914D\u7F6E\u3002\u53EF\u4EE5\u751F\u6210\u5199\u8BED\u53E5\u6216 DDL \u4F9B\u7528\u6237\u9884\u89C8\uFF0C\u4F46\u4E0D\u8981\u8C03\u7528 write_query\uFF1B\u9700\u8981\u6267\u884C\u65F6\u7531\u7528\u6237\u5728 MCP \u914D\u7F6E\u4E2D\u5F00\u653E\u5199\u6743\u9650\u3002";
  }
  /** 按驱动类型返回输出格式约束。 */
  outputFormat(type) {
    if (type === "redis") {
      return "\u4F7F\u7528 ```redis \u4EE3\u7801\u5757\uFF0C\u6BCF\u884C\u4E00\u6761 redis-cli \u547D\u4EE4\uFF0C\u4E0D\u8981\u6DFB\u52A0\u884C\u53F7\u6216\u63D0\u793A\u7B26\u3002";
    }
    if (type === "elasticsearch") {
      return "\u4F7F\u7528 ```http \u4EE3\u7801\u5757\uFF0C\u6309 Kibana Console \u683C\u5F0F\u4E66\u5199\uFF1A\u9996\u884C METHOD /path?query\uFF0C\u7A7A\u884C\u540E\u63A5 JSON \u8BF7\u6C42\u4F53\u3002";
    }
    if (type === "mongodb") {
      return "\u4F7F\u7528 ```javascript \u4EE3\u7801\u5757\uFF0C\u6309 mongosh \u8BED\u6CD5\u4E66\u5199\u3002";
    }
    return "\u4F7F\u7528 ```sql \u4EE3\u7801\u5757\uFF0C\u8BED\u53E5\u4EE5\u5206\u53F7\u7ED3\u5C3E\uFF0C\u6807\u8BC6\u7B26\u5F15\u7528\u65B9\u5F0F\u4E0E\u5F53\u524D\u9A71\u52A8\u4E00\u81F4\u3002";
  }
  /** 归一化页面传入的连接上下文，只保留展示与提示所需字段。 */
  normalizeContext(input) {
    if (!input || typeof input !== "object") {
      return void 0;
    }
    const text = (value) => String(value ?? "").trim();
    const context = {
      ...text(input.connectionId) ? { connectionId: text(input.connectionId) } : {},
      ...text(input.name) ? { name: text(input.name) } : {},
      ...text(input.type) ? { type: text(input.type) } : {},
      ...text(input.database) ? { database: text(input.database) } : {},
      ...text(input.schema) ? { schema: text(input.schema) } : {},
      ...text(input.sql) ? { sql: text(input.sql) } : {},
      ...text(input.selection) ? { selection: text(input.selection) } : {}
    };
    return Object.keys(context).length ? context : void 0;
  }
  /** 把对话上下文转换为会话文件中的连接元信息。 */
  connectionOf(context) {
    return {
      ...context.connectionId ? { id: context.connectionId } : {},
      ...context.name ? { name: context.name } : {},
      ...context.type ? { type: context.type } : {},
      ...context.database ? { database: context.database } : {},
      ...context.schema ? { schema: context.schema } : {}
    };
  }
  /** 构造一条待持久化的消息。 */
  message(role, content, tools) {
    return {
      id: randomBytes5(8).toString("hex"),
      role,
      content,
      createdAt: Date.now(),
      ...tools?.length ? { tools: [...new Set(tools)] } : {}
    };
  }
};

// daemon/src/services/conversations.ts
import { randomBytes as randomBytes6 } from "node:crypto";
import {
  existsSync as existsSync8,
  readdirSync,
  readFileSync as readFileSync8,
  renameSync as renameSync5,
  unlinkSync,
  writeFileSync as writeFileSync6
} from "node:fs";
import { join as join11 } from "node:path";
var ID_PATTERN = /^[a-f0-9]{8,64}$/;
var MAX_TITLE = 80;
var ConversationService = class {
  dir;
  logger = Logger.getInstance();
  /**
   * 创建会话服务。
   *
   * 允许测试注入目录；目录在首次使用时创建并收紧为 0700。
   */
  constructor(dir) {
    this.dir = dir || join11(sqlensConfigDir(), "conversations");
  }
  /**
   * 列出会话元信息。
   *
   * 按更新时间倒序返回，支持 offset/limit 分页；单个文件损坏时跳过，
   * 不影响其余会话展示。
   */
  list(offset = 0, limit = 50) {
    const start = Number.isFinite(offset) ? Math.max(0, Math.floor(offset)) : 0;
    const size = Number.isFinite(limit) ? Math.min(200, Math.max(1, Math.floor(limit))) : 50;
    const items = [];
    let files = [];
    try {
      files = readdirSync(this.directory()).filter((name) => ID_PATTERN.test(name.replace(/\.json$/, "")) && name.endsWith(".json"));
    } catch (error) {
      this.logger.logError("[conversations] \u8BFB\u53D6\u4F1A\u8BDD\u76EE\u5F55\u5931\u8D25", error);
      return { total: 0, items: [] };
    }
    for (const file of files) {
      try {
        const parsed = JSON.parse(readFileSync8(join11(this.directory(), file), "utf8"));
        const id = String(parsed.id || file.replace(/\.json$/, ""));
        if (!ID_PATTERN.test(id)) {
          continue;
        }
        items.push({
          id,
          title: typeof parsed.title === "string" && parsed.title.trim() ? parsed.title : "\u65B0\u4F1A\u8BDD",
          createdAt: Number(parsed.createdAt) || 0,
          updatedAt: Number(parsed.updatedAt) || 0,
          messageCount: Array.isArray(parsed.messages) ? parsed.messages.length : 0,
          model: typeof parsed.model === "string" ? parsed.model : "",
          ...parsed.connection?.name ? { connectionName: parsed.connection.name } : {}
        });
      } catch (error) {
        this.logger.logInfo(`[conversations] \u8DF3\u8FC7\u635F\u574F\u6587\u4EF6 ${file}`);
      }
    }
    items.sort((left, right) => right.updatedAt - left.updatedAt);
    return { total: items.length, items: items.slice(start, start + size) };
  }
  /**
   * 创建空会话。
   *
   * id 使用 16 字节随机十六进制串，文件名与 id 一致，便于页面直接引用。
   */
  create(input = {}) {
    const now = Date.now();
    const conversation = {
      id: randomBytes6(8).toString("hex"),
      title: this.cleanTitle(input.title) || "\u65B0\u4F1A\u8BDD",
      createdAt: now,
      updatedAt: now,
      model: String(input.model || ""),
      ...input.connection ? { connection: input.connection } : {},
      messages: []
    };
    this.write(conversation);
    this.logger.logInfo(`[conversations] \u65B0\u5EFA\u4F1A\u8BDD ${conversation.id}`);
    return conversation;
  }
  /** 读取单个会话；id 非法或文件缺失时返回 null。 */
  get(id) {
    if (!ID_PATTERN.test(id)) {
      return null;
    }
    const file = this.pathOf(id);
    if (!existsSync8(file)) {
      return null;
    }
    try {
      const parsed = JSON.parse(readFileSync8(file, "utf8"));
      return {
        ...parsed,
        id,
        messages: Array.isArray(parsed.messages) ? parsed.messages : []
      };
    } catch (error) {
      this.logger.logError(`[conversations] \u8BFB\u53D6\u4F1A\u8BDD\u5931\u8D25 ${id}`, error);
      return null;
    }
  }
  /**
   * 更新会话元信息。
   *
   * 只接受标题、模型与连接上下文；消息内容通过 appendMessages 追加，
   * 避免整段覆盖造成并发写入丢失。
   */
  update(id, patch) {
    const current = this.get(id);
    if (!current) {
      return null;
    }
    if (patch.title !== void 0) {
      current.title = this.cleanTitle(patch.title) || current.title;
    }
    if (patch.model !== void 0) {
      current.model = String(patch.model || "");
    }
    if (patch.connection) {
      current.connection = { ...patch.connection };
    }
    current.updatedAt = Date.now();
    this.write(current);
    this.logger.logInfo(`[conversations] \u66F4\u65B0\u4F1A\u8BDD ${id}`);
    return current;
  }
  /**
   * 追加消息并刷新标题。
   *
   * 首条用户消息自动作为标题，后续消息不再改写标题，除非用户显式重命名。
   */
  appendMessages(id, messages) {
    const current = this.get(id);
    if (!current) {
      return null;
    }
    if (!messages.length) {
      return current;
    }
    const hasUserMessage = current.messages.some((item) => item.role === "user");
    current.messages.push(...messages);
    current.updatedAt = Date.now();
    if (!hasUserMessage) {
      const first = messages.find((item) => item.role === "user");
      if (first?.content) {
        current.title = this.cleanTitle(first.content) || current.title;
      }
    }
    this.write(current);
    this.logger.logInfo(`[conversations] \u4F1A\u8BDD ${id} \u8FFD\u52A0 ${messages.length} \u6761\u6D88\u606F`);
    return current;
  }
  /** 删除会话文件；不存在时返回 false。 */
  remove(id) {
    if (!ID_PATTERN.test(id)) {
      return false;
    }
    try {
      unlinkSync(this.pathOf(id));
      this.logger.logInfo(`[conversations] \u5220\u9664\u4F1A\u8BDD ${id}`);
      return true;
    } catch {
      return false;
    }
  }
  /**
   * 清空全部会话。
   *
   * 只删除会话目录中符合 id 规则的 JSON 文件，忽略其他文件与损坏项；
   * 返回实际删除的文件数量。
   */
  clear() {
    let files = [];
    try {
      files = readdirSync(this.directory()).filter((name) => name.endsWith(".json") && ID_PATTERN.test(name.replace(/\.json$/, "")));
    } catch (error) {
      this.logger.logError("[conversations] \u8BFB\u53D6\u4F1A\u8BDD\u76EE\u5F55\u5931\u8D25", error);
      return 0;
    }
    let removed = 0;
    for (const file of files) {
      try {
        unlinkSync(join11(this.directory(), file));
        removed += 1;
      } catch (error) {
        this.logger.logInfo(`[conversations] \u6E05\u7A7A\u4F1A\u8BDD\u65F6\u8DF3\u8FC7 ${file}`);
      }
    }
    this.logger.logInfo(`[conversations] \u6E05\u7A7A\u4F1A\u8BDD ${removed} \u4E2A`);
    return removed;
  }
  /**
   * 清理早期版本自动创建的默认空会话。
   *
   * 仅删除标题仍为「新会话」且消息为空的记录，避免历史列表被无意义
   * 条目占满；用户重命名过的空会话以及已有消息的会话均保留。
   */
  removeDefaultEmpty() {
    let files = [];
    try {
      files = readdirSync(this.directory()).filter((name) => name.endsWith(".json") && ID_PATTERN.test(name.replace(/\.json$/, "")));
    } catch (error) {
      this.logger.logError("[conversations] \u8BFB\u53D6\u4F1A\u8BDD\u76EE\u5F55\u5931\u8D25", error);
      return 0;
    }
    let removed = 0;
    for (const file of files) {
      try {
        const parsed = JSON.parse(readFileSync8(join11(this.directory(), file), "utf8"));
        const title = String(parsed.title || "\u65B0\u4F1A\u8BDD").trim();
        const empty = Array.isArray(parsed.messages) && parsed.messages.length === 0;
        if (!empty || title !== "\u65B0\u4F1A\u8BDD") {
          continue;
        }
        unlinkSync(join11(this.directory(), file));
        removed += 1;
      } catch (error) {
        this.logger.logInfo(`[conversations] \u6E05\u7406\u9ED8\u8BA4\u7A7A\u4F1A\u8BDD\u65F6\u8DF3\u8FC7 ${file}`);
      }
    }
    if (removed) {
      this.logger.logInfo(`[conversations] \u6E05\u7406\u9ED8\u8BA4\u7A7A\u4F1A\u8BDD ${removed} \u4E2A`);
    }
    return removed;
  }
  /** 返回会话目录，首次调用时创建并收紧权限。 */
  directory() {
    if (!existsSync8(this.dir)) {
      ensurePrivateDir(this.dir);
    }
    return this.dir;
  }
  /** 返回会话文件路径。 */
  pathOf(id) {
    return join11(this.directory(), `${id}.json`);
  }
  /**
   * 原子写入会话文件。
   *
   * 先写同目录临时文件，再 rename 覆盖；中断时最多留下临时文件，
   * 不会破坏已有会话。
   */
  write(conversation) {
    const file = this.pathOf(conversation.id);
    const tmp = `${file}.tmp`;
    writeFileSync6(tmp, JSON.stringify(conversation, null, 2), { mode: 384 });
    renameSync5(tmp, file);
  }
  /** 归一化标题：压缩空白并按字符截断。 */
  cleanTitle(value) {
    const text = String(value ?? "").replace(/\s+/g, " ").trim();
    if (!text) {
      return "";
    }
    const chars = Array.from(text);
    return chars.length > MAX_TITLE ? `${chars.slice(0, MAX_TITLE).join("")}\u2026` : text;
  }
};

// daemon/src/server.ts
var HOST = "127.0.0.1";
var MAX_BODY = 1.5 * 1024 * 1024;
var EXPORT_MAX_BODY = 64 * 1024 * 1024;
var token = process.env.SQLENS_DAEMON_TOKEN || randomBytes7(24).toString("hex");
var settings = new SettingsService();
var connections = new ConnectionService(settings);
var connectionAdmin = new ConnectionAdminService(
  void 0,
  async (id) => connections.disconnect(id)
);
var queries = new QueryService(connections);
var savedQueries = new SavedQueryService();
var history = new HistoryService();
var grid = new GridService(connections, settings);
var tableAdmin = new TableAdminService(connections);
var dashboards = new DashboardService();
var erDiagram = new ERDiagramService(connections);
var exportResults = new ExportResultsService();
var mcpStatus = new McpStatusService(settings);
var aiActivity = new AiActivityService();
var assistantAgent = new AssistantAgentService();
var conversations = new ConversationService();
var assistant = new AssistantService({
  agent: assistantAgent,
  conversations,
  aiActivity,
  tools: { connections, queries, settings }
});
var connectionTransfer = new ConnectionTransferService({
  load: loadSharedConnections,
  save: saveSharedConnections
});
var logger2 = Logger.getInstance();
var removedEmptyConversations = conversations.removeDefaultEmpty();
if (removedEmptyConversations > 0) {
  logger2.logInfo(`[conversations] \u542F\u52A8\u6E05\u7406\u9ED8\u8BA4\u7A7A\u4F1A\u8BDD ${removedEmptyConversations} \u4E2A`);
}
ensurePrivateDir(sqlensConfigDir());
function clientOf(req) {
  const value = req.headers["x-sqlens-client"];
  const text = Array.isArray(value) ? value[0] : value;
  return String(text || "").trim() || "MCP";
}
async function readJson(req, limit = MAX_BODY) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) {
      throw new Error("Request body is too large");
    }
    chunks.push(chunk);
  }
  if (!chunks.length) {
    return {};
  }
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    throw new Error("Request body must be JSON");
  }
}
function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
    "cache-control": "no-store"
  });
  res.end(payload);
}
function authorized(req) {
  const header = req.headers["x-sqlens-daemon-token"];
  const bearer = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  return header === token || bearer === token;
}
async function handle(req, res) {
  if (!authorized(req)) {
    sendJson(res, 401, { error: "Unauthorized" });
    return;
  }
  const url = new URL(req.url || "/", `http://${HOST}`);
  const path5 = url.pathname;
  const method = req.method || "GET";
  if (method === "GET" && path5 === "/health") {
    sendJson(res, 200, { ok: true, pid: process.pid });
    return;
  }
  if (method === "GET" && path5 === "/assistant/config") {
    sendJson(res, 200, assistantAgent.getConfig());
    return;
  }
  if (method === "GET" && path5 === "/assistant/conversations") {
    const offset = Number(url.searchParams.get("offset") || 0);
    const limit = Number(url.searchParams.get("limit") || 50);
    sendJson(res, 200, conversations.list(offset, limit));
    return;
  }
  if (method === "POST" && path5 === "/assistant/conversations") {
    const body = await readJson(req);
    sendJson(res, 200, { conversation: conversations.create(body) });
    return;
  }
  if (method === "DELETE" && path5 === "/assistant/conversations") {
    sendJson(res, 200, { ok: true, removed: conversations.clear() });
    return;
  }
  const conversationMatch = /^\/assistant\/conversations\/([^/]+)$/.exec(path5);
  if (conversationMatch) {
    const id = decodeURIComponent(conversationMatch[1]);
    if (method === "GET") {
      const conversation = conversations.get(id);
      if (!conversation) {
        sendJson(res, 404, { error: "Conversation not found" });
        return;
      }
      sendJson(res, 200, { conversation });
      return;
    }
    if (method === "PUT") {
      const body = await readJson(req);
      const conversation = conversations.update(id, body);
      if (!conversation) {
        sendJson(res, 404, { error: "Conversation not found" });
        return;
      }
      sendJson(res, 200, { conversation });
      return;
    }
    if (method === "DELETE") {
      if (!conversations.remove(id)) {
        sendJson(res, 404, { error: "Conversation not found" });
        return;
      }
      sendJson(res, 200, { ok: true });
      return;
    }
  }
  if (method === "POST" && path5 === "/assistant/chat") {
    const body = await readJson(req);
    await assistant.stream(body, req, res);
    return;
  }
  if (method === "GET" && path5 === "/connections") {
    sendJson(res, 200, { connections: connections.list(), activeId: connections.getActiveId() });
    return;
  }
  if (method === "POST" && path5 === "/connections") {
    const body = await readJson(req);
    const connection = await connectionAdmin.create(body);
    sendJson(res, 200, { connection });
    return;
  }
  if (method === "POST" && path5 === "/connections/test") {
    const body = await readJson(req);
    const id = typeof body.id === "string" && body.id.trim() ? body.id.trim() : void 0;
    const result = await connectionAdmin.test(body, id);
    sendJson(res, 200, result);
    return;
  }
  if (method === "GET" && path5 === "/connections/export") {
    const ids = (url.searchParams.get("ids") || "").split(",").map((item) => item.trim()).filter(Boolean);
    const includePasswords = url.searchParams.get("includePasswords") === "true";
    sendJson(res, 200, connectionTransfer.exportConnections(ids, includePasswords));
    return;
  }
  if (method === "POST" && path5 === "/connections/import/preview") {
    const body = await readJson(req);
    sendJson(res, 200, connectionTransfer.previewImport(String(body.text ?? "")));
    return;
  }
  if (method === "POST" && path5 === "/connections/import") {
    const body = await readJson(req);
    const picks = Array.isArray(body.picks) ? body.picks.filter((item) => Boolean(item) && typeof item === "object").map((item) => ({
      index: Number(item.index),
      name: typeof item.name === "string" ? item.name : void 0,
      group: typeof item.group === "string" ? item.group : void 0
    })).filter((item) => Number.isInteger(item.index) && item.index >= 0) : [];
    const count = connectionTransfer.commitImport(String(body.text ?? ""), picks);
    sendJson(res, 200, { count });
    return;
  }
  const connectionIdMatch = /^\/connections\/([^/]+)$/.exec(path5);
  if (connectionIdMatch) {
    const id = decodeURIComponent(connectionIdMatch[1]);
    if (method === "GET") {
      sendJson(res, 200, { connection: connectionAdmin.get(id) });
      return;
    }
    if (method === "PUT") {
      const body = await readJson(req);
      const connection = await connectionAdmin.update(id, body);
      sendJson(res, 200, { connection });
      return;
    }
    if (method === "DELETE") {
      await connectionAdmin.remove(id);
      sendJson(res, 200, { ok: true });
      return;
    }
  }
  const connectionUriMatch = /^\/connections\/([^/]+)\/uri$/.exec(path5);
  if (method === "GET" && connectionUriMatch) {
    const id = decodeURIComponent(connectionUriMatch[1]);
    const uri = connectionTransfer.connectionUri(
      id,
      url.searchParams.get("includePassword") === "true",
      url.searchParams.get("includeSsh") === "true"
    );
    sendJson(res, 200, { uri });
    return;
  }
  if (method === "GET" && path5 === "/saved-queries") {
    const groups = await savedQueries.list();
    const connectionList = connections.list();
    const connectionNames = new Map(connectionList.map((item) => [item.id, item.name]));
    const connectionOrder = new Map(connectionList.map((item, index) => [item.id, index]));
    const ordered = groups.map((group) => ({
      connectionId: group.connectionId,
      connectionName: connectionNames.get(group.connectionId) || group.connectionId,
      queries: group.queries
    })).sort((left, right) => (connectionOrder.get(left.connectionId) ?? Number.MAX_SAFE_INTEGER) - (connectionOrder.get(right.connectionId) ?? Number.MAX_SAFE_INTEGER));
    sendJson(res, 200, {
      root: savedQueries.getRoot(),
      groups: ordered
    });
    return;
  }
  if (method === "GET" && path5 === "/dashboards") {
    sendJson(res, 200, { dashboards: dashboards.list() });
    return;
  }
  if (method === "POST" && path5 === "/dashboards") {
    const body = await readJson(req);
    sendJson(res, 200, { dashboard: dashboards.create(body.name) });
    return;
  }
  const dashboardWidgetsMatch = /^\/dashboards\/([^/]+)\/widgets$/.exec(path5);
  if (method === "POST" && dashboardWidgetsMatch) {
    const id = decodeURIComponent(dashboardWidgetsMatch[1]);
    const body = await readJson(req);
    const dashboard = dashboards.addWidget(id, body);
    if (!dashboard) {
      sendJson(res, 404, { error: "Dashboard not found" });
      return;
    }
    sendJson(res, 200, { dashboard });
    return;
  }
  const dashboardWidgetMatch = /^\/dashboards\/([^/]+)\/widgets\/([^/]+)$/.exec(path5);
  if (method === "DELETE" && dashboardWidgetMatch) {
    const id = decodeURIComponent(dashboardWidgetMatch[1]);
    const widgetId = decodeURIComponent(dashboardWidgetMatch[2]);
    const dashboard = dashboards.removeWidget(id, widgetId);
    if (!dashboard) {
      sendJson(res, 404, { error: "Dashboard not found" });
      return;
    }
    sendJson(res, 200, { dashboard });
    return;
  }
  const dashboardMatch = /^\/dashboards\/([^/]+)$/.exec(path5);
  if (method === "DELETE" && dashboardMatch) {
    const id = decodeURIComponent(dashboardMatch[1]);
    if (!dashboards.remove(id)) {
      sendJson(res, 404, { error: "Dashboard not found" });
      return;
    }
    sendJson(res, 200, { ok: true });
    return;
  }
  if (method === "POST" && path5 === "/saved-queries") {
    const body = await readJson(req);
    const connectionId = String(body.connectionId ?? "").trim();
    if (!connectionId) {
      throw new Error("connectionId is required");
    }
    const connectionName = String(body.connectionName ?? "").trim() || connections.list().find((item) => item.id === connectionId)?.name || connectionId;
    const query = await savedQueries.create(
      connectionId,
      connectionName,
      String(body.name ?? ""),
      String(body.sql ?? "")
    );
    sendJson(res, 200, { query });
    return;
  }
  const savedQueryMatch = /^\/saved-queries\/([^/]+)\/([^/]+)$/.exec(path5);
  if (savedQueryMatch) {
    const connectionId = decodeURIComponent(savedQueryMatch[1]);
    const name = decodeURIComponent(savedQueryMatch[2]);
    if (method === "PATCH") {
      const body = await readJson(req);
      let query;
      let currentName = name;
      const nextName = typeof body.name === "string" ? body.name.trim() : "";
      if (nextName) {
        query = await savedQueries.rename(connectionId, currentName, nextName);
        currentName = query.name;
      }
      if (typeof body.sql === "string") {
        query = await savedQueries.update(connectionId, currentName, body.sql);
      }
      if (!query) {
        query = await savedQueries.read(connectionId, currentName);
      }
      sendJson(res, 200, { query });
      return;
    }
    if (method === "DELETE") {
      await savedQueries.remove(connectionId, name);
      sendJson(res, 200, { ok: true });
      return;
    }
  }
  const tableRef = (id, body) => ({
    connectionId: typeof body.connectionId === "string" ? body.connectionId : id,
    table: String(body.table ?? ""),
    schema: typeof body.schema === "string" && body.schema ? body.schema : void 0
  });
  const tableDdlMatch = /^\/connections\/([^/]+)\/tables\/ddl$/.exec(path5);
  if (method === "GET" && tableDdlMatch) {
    const id = decodeURIComponent(tableDdlMatch[1]);
    const table = url.searchParams.get("table");
    if (!table) {
      throw new Error("table is required");
    }
    sendJson(res, 200, await tableAdmin.ddl({
      connectionId: id,
      table,
      schema: url.searchParams.get("schema") || void 0
    }));
    return;
  }
  const tableStructureMatch = /^\/connections\/([^/]+)\/tables\/structure$/.exec(path5);
  if (method === "GET" && tableStructureMatch) {
    const id = decodeURIComponent(tableStructureMatch[1]);
    const table = url.searchParams.get("table");
    if (!table) {
      throw new Error("table is required");
    }
    const schema = url.searchParams.get("schema") || void 0;
    const entry = connections.getDriver(id);
    const [columns, indexes, foreignKeys] = await Promise.all([
      entry.driver.getColumns(table, schema),
      entry.driver.getIndexes(table, schema).catch(() => []),
      entry.driver.getForeignKeys(table, schema).catch(() => [])
    ]);
    const ddl = await tableAdmin.ddl({ connectionId: id, table, schema }).then((result) => result.ddl).catch(() => "");
    sendJson(res, 200, { table, schema, columns, indexes, foreignKeys, ddl });
    return;
  }
  const tableExportMatch = /^\/connections\/([^/]+)\/tables\/export$/.exec(path5);
  if (method === "GET" && tableExportMatch) {
    const id = decodeURIComponent(tableExportMatch[1]);
    const table = url.searchParams.get("table");
    if (!table) {
      throw new Error("table is required");
    }
    sendJson(res, 200, await tableAdmin.exportTable({
      connectionId: id,
      table,
      schema: url.searchParams.get("schema") || void 0
    }));
    return;
  }
  const erDiagramMatch = /^\/connections\/([^/]+)\/er-diagram$/.exec(path5);
  if (method === "GET" && erDiagramMatch) {
    const id = decodeURIComponent(erDiagramMatch[1]);
    sendJson(res, 200, await erDiagram.load(id, url.searchParams.get("schema") || void 0));
    return;
  }
  const tableActionMatch = /^\/connections\/([^/]+)\/tables\/(truncate|drop|rename|copy|create|test-data|import)$/.exec(path5);
  if (method === "POST" && tableActionMatch) {
    const id = decodeURIComponent(tableActionMatch[1]);
    const action = tableActionMatch[2];
    const body = await readJson(req);
    if (action === "create") {
      sendJson(res, 200, await tableAdmin.createTable({
        connectionId: id,
        table: String(body.table ?? ""),
        schema: typeof body.schema === "string" && body.schema ? body.schema : void 0,
        comment: typeof body.comment === "string" && body.comment ? body.comment : void 0,
        columns: Array.isArray(body.columns) ? body.columns : []
      }));
      return;
    }
    if (action === "test-data") {
      sendJson(res, 200, await tableAdmin.generateTestData({
        ...tableRef(id, body),
        rowCount: Number(body.rowCount)
      }));
      return;
    }
    if (action === "import") {
      sendJson(res, 200, await tableAdmin.importData({
        ...tableRef(id, body),
        rows: Array.isArray(body.rows) ? body.rows : []
      }));
      return;
    }
    if (action === "rename" || action === "copy") {
      sendJson(res, 200, await tableAdmin[action]({
        ...tableRef(id, body),
        newName: String(body.newName ?? "")
      }));
      return;
    }
    sendJson(res, 200, await tableAdmin[action](tableRef(id, body)));
    return;
  }
  const createDatabaseMatch = /^\/connections\/([^/]+)\/databases$/.exec(path5);
  if (method === "POST" && createDatabaseMatch) {
    const id = decodeURIComponent(createDatabaseMatch[1]);
    const body = await readJson(req);
    sendJson(res, 200, await tableAdmin.createDatabase({
      connectionId: id,
      database: String(body.database ?? "")
    }));
    return;
  }
  const redisKeysMatch = /^\/connections\/([^/]+)\/keys$/.exec(path5);
  if (method === "GET" && redisKeysMatch) {
    const id = decodeURIComponent(redisKeysMatch[1]);
    const entry = connections.getDriver(id);
    if (entry.driver.driverType !== "redis") {
      throw new Error("Key \u6D4F\u89C8\u4EC5\u652F\u6301 Redis \u8FDE\u63A5");
    }
    const redis = entry.driver;
    const key = url.searchParams.get("key");
    if (key) {
      const type = url.searchParams.get("type") || "string";
      const page2 = Math.max(0, Number(url.searchParams.get("page") || 0));
      sendJson(res, 200, await redis.getEntryList(type, key, page2, 100));
      return;
    }
    const group = url.searchParams.get("group") || "Strings";
    const page = Math.max(0, Number(url.searchParams.get("page") || 0));
    sendJson(res, 200, await redis.getKeyList(group, page, 100, url.searchParams.get("filter") || void 0));
    return;
  }
  const connectMatch = /^\/connections\/([^/]+)\/(connect|disconnect|activate|databases|database|schemas|tables|columns)$/.exec(path5);
  if (connectMatch) {
    const id = decodeURIComponent(connectMatch[1]);
    const action = connectMatch[2];
    if (method === "POST" && action === "connect") {
      sendJson(res, 200, await connections.connect(id));
      return;
    }
    if (method === "POST" && action === "disconnect") {
      await connections.disconnect(id);
      sendJson(res, 200, { ok: true });
      return;
    }
    if (method === "POST" && action === "activate") {
      await connections.activate(id);
      sendJson(res, 200, { ok: true, activeId: id });
      return;
    }
    if (method === "POST" && action === "database") {
      const body = await readJson(req);
      const database = String(body.database ?? "").trim();
      if (!database) {
        throw new Error("database is required");
      }
      sendJson(res, 200, await connections.useDatabase(id, database));
      return;
    }
    if (method === "GET" && action === "databases") {
      sendJson(res, 200, { databases: await connections.listDatabases(id) });
      return;
    }
    if (method === "GET" && action === "schemas") {
      sendJson(res, 200, { schemas: await connections.listSchemas(id, url.searchParams.get("database") || void 0) });
      return;
    }
    if (method === "GET" && action === "tables") {
      sendJson(res, 200, { tables: await connections.listTables(id, url.searchParams.get("schema") || void 0) });
      return;
    }
    if (method === "GET" && action === "columns") {
      const table = url.searchParams.get("table");
      if (!table) {
        throw new Error("table is required");
      }
      sendJson(res, 200, {
        columns: await connections.listColumns(id, table, url.searchParams.get("schema") || void 0)
      });
      return;
    }
  }
  if (method === "POST" && path5 === "/query") {
    const body = await readJson(req);
    const result = await queries.run(
      typeof body.connectionId === "string" ? body.connectionId : void 0,
      String(body.sql ?? ""),
      {
        maxRows: typeof body.maxRows === "number" ? body.maxRows : settings.get().maxRows,
        timeoutMs: settings.get().timeoutMs,
        page: typeof body.page === "number" ? body.page : void 0,
        pageSize: typeof body.pageSize === "number" ? body.pageSize : void 0,
        filters: {
          sortStates: Array.isArray(body.sortStates) ? body.sortStates : void 0,
          whereFilter: typeof body.whereFilter === "string" ? body.whereFilter : void 0,
          columnFilters: Array.isArray(body.columnFilters) ? body.columnFilters : void 0,
          columns: Array.isArray(body.columns) ? body.columns : void 0
        }
      }
    );
    sendJson(res, 200, { result });
    return;
  }
  if (method === "POST" && path5 === "/query/count") {
    const body = await readJson(req);
    const count = await queries.count(
      typeof body.connectionId === "string" ? body.connectionId : void 0,
      String(body.sql ?? ""),
      {
        sortStates: Array.isArray(body.sortStates) ? body.sortStates : void 0,
        whereFilter: typeof body.whereFilter === "string" ? body.whereFilter : void 0,
        columnFilters: Array.isArray(body.columnFilters) ? body.columnFilters : void 0,
        columns: Array.isArray(body.columns) ? body.columns : void 0
      }
    );
    sendJson(res, 200, count);
    return;
  }
  if (method === "POST" && path5 === "/explain") {
    const body = await readJson(req);
    const explain = await queries.explain(
      typeof body.connectionId === "string" ? body.connectionId : void 0,
      String(body.sql ?? ""),
      { timeoutMs: settings.get().timeoutMs }
    );
    sendJson(res, 200, explain);
    return;
  }
  const executeMatch = /^\/connections\/([^/]+)\/execute$/.exec(path5);
  if (method === "POST" && executeMatch) {
    const id = decodeURIComponent(executeMatch[1]);
    const body = await readJson(req);
    const results = await queries.runMultiple(
      id,
      String(body.sql ?? ""),
      {
        maxRows: typeof body.maxRows === "number" ? body.maxRows : settings.get().maxRows,
        timeoutMs: settings.get().timeoutMs
      }
    );
    sendJson(res, 200, { results });
    return;
  }
  if (method === "POST" && path5 === "/grid/preview") {
    const body = await readJson(req);
    sendJson(res, 200, grid.preview(body));
    return;
  }
  if (method === "POST" && path5 === "/grid/page") {
    const body = await readJson(req);
    sendJson(res, 200, await grid.page(body));
    return;
  }
  if (method === "POST" && path5 === "/grid/count") {
    const body = await readJson(req);
    sendJson(res, 200, await grid.count(body));
    return;
  }
  if (method === "POST" && path5 === "/grid/copy") {
    const body = await readJson(req);
    sendJson(res, 200, await grid.copy(body));
    return;
  }
  if (method === "POST" && path5 === "/grid/apply") {
    const body = await readJson(req);
    sendJson(res, 200, await grid.apply(body));
    return;
  }
  if (method === "POST" && path5 === "/export/results") {
    const body = await readJson(req, EXPORT_MAX_BODY);
    sendJson(res, 200, { export: exportResults.save(body) });
    return;
  }
  if (method === "POST" && path5 === "/cancel") {
    const body = await readJson(req);
    await queries.cancel(typeof body.connectionId === "string" ? body.connectionId : void 0);
    sendJson(res, 200, { ok: true });
    return;
  }
  const toolMatch = /^\/tool\/([^/]+)$/.exec(path5);
  if (method === "POST" && toolMatch) {
    const body = await readJson(req);
    const name = decodeURIComponent(toolMatch[1]);
    const client = clientOf(req);
    const startedAt = Date.now();
    let output;
    try {
      output = await executeTool(name, body, { connections, queries, settings });
    } catch (error) {
      recordToolActivity({
        connections,
        aiActivity,
        name,
        args: body,
        client,
        startedAt,
        error
      });
      throw error;
    }
    recordToolActivity({
      connections,
      aiActivity,
      name,
      args: body,
      client,
      startedAt,
      output
    });
    sendJson(res, 200, output);
    return;
  }
  if (method === "GET" && path5 === "/ai-activity") {
    sendJson(res, 200, aiActivity.snapshot());
    return;
  }
  if (method === "DELETE" && path5 === "/ai-activity") {
    aiActivity.clear();
    sendJson(res, 200, { ok: true });
    return;
  }
  if (method === "GET" && path5 === "/ai-activity/stream") {
    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store",
      connection: "keep-alive",
      "x-accel-buffering": "no"
    });
    const send = (snapshot) => {
      if (res.destroyed || res.writableEnded) {
        return;
      }
      try {
        res.write(`data: ${JSON.stringify(snapshot)}

`);
      } catch {
      }
    };
    send(aiActivity.snapshot());
    const off = aiActivity.onDidChange(send);
    const timer = setInterval(() => {
      if (!res.destroyed && !res.writableEnded) {
        res.write(": ping\n\n");
      }
    }, 15e3);
    const cleanup = () => {
      clearInterval(timer);
      off();
    };
    req.on("close", cleanup);
    res.on("close", cleanup);
    return;
  }
  if (method === "GET" && path5 === "/settings") {
    sendJson(res, 200, settings.get());
    return;
  }
  if (method === "GET" && path5 === "/mcp/status") {
    const status = mcpStatus.getStatus();
    logger2.logInfo(`MCP \u72B6\u6001\u67E5\u8BE2\uFF1A${status.toolCount} \u4E2A\u5DE5\u5177\uFF0C${status.writeMode}`);
    sendJson(res, 200, status);
    return;
  }
  if (method === "GET" && path5 === "/mcp/config") {
    logger2.logInfo("\u751F\u6210 MCP \u5BA2\u6237\u7AEF\u914D\u7F6E");
    sendJson(res, 200, mcpStatus.getConfig());
    return;
  }
  if (method === "GET" && path5 === "/history") {
    sendJson(res, 200, { history: history.list() });
    return;
  }
  if (method === "POST" && path5 === "/history") {
    const body = await readJson(req);
    sendJson(res, 200, { history: history.add(body) });
    return;
  }
  if (method === "PUT" && path5 === "/history") {
    const body = await readJson(req);
    const items = Array.isArray(body.history) ? body.history : [];
    sendJson(res, 200, { history: history.replace(items) });
    return;
  }
  if (method === "DELETE" && path5 === "/history") {
    history.clear();
    sendJson(res, 200, { ok: true });
    return;
  }
  const historyIdMatch = /^\/history\/([^/]+)$/.exec(path5);
  if (method === "DELETE" && historyIdMatch) {
    const id = decodeURIComponent(historyIdMatch[1]);
    sendJson(res, 200, { history: history.remove(id) });
    return;
  }
  if (method === "PUT" && path5 === "/settings") {
    const body = await readJson(req);
    const next = settings.save(body);
    connections.applySettings();
    sendJson(res, 200, { settings: next });
    return;
  }
  if (method === "GET" && path5 === "/logs/stream") {
    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store",
      connection: "keep-alive",
      "x-accel-buffering": "no"
    });
    const send = (entry) => {
      if (res.destroyed || res.writableEnded) {
        return;
      }
      try {
        res.write(`data: ${JSON.stringify(entry)}

`);
      } catch {
      }
    };
    for (const entry of logger2.getLogs().slice(0, 50).reverse()) {
      send(entry);
    }
    const off = logger2.onDidAddLog(send);
    const timer = setInterval(() => {
      if (!res.destroyed && !res.writableEnded) {
        res.write(": ping\n\n");
      }
    }, 15e3);
    const cleanup = () => {
      clearInterval(timer);
      off();
    };
    req.on("close", cleanup);
    res.on("close", cleanup);
    return;
  }
  if (method === "GET" && path5 === "/logs") {
    sendJson(res, 200, { logs: logger2.getLogs().slice(0, 200) });
    return;
  }
  if (method === "DELETE" && path5 === "/logs") {
    logger2.clear();
    sendJson(res, 200, { ok: true });
    return;
  }
  sendJson(res, 404, { error: `Unknown route: ${method} ${path5}` });
}
var server = http.createServer((req, res) => {
  handle(req, res).catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    logger2.logError("Daemon request failed", error);
    if (!res.headersSent) {
      sendJson(res, 500, { error: message });
    } else {
      res.end();
    }
  });
});
var requestedPort = Number(process.env.SQLENS_DAEMON_PORT || 0);
server.listen(Number.isFinite(requestedPort) ? requestedPort : 0, HOST, () => {
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  process.stdout.write(`${JSON.stringify({ event: "ready", port, token })}
`);
});
async function shutdown() {
  await connections.closeAll().catch(() => void 0);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref();
}
process.on("SIGTERM", () => {
  void shutdown();
});
process.on("SIGINT", () => {
  void shutdown();
});
process.stdin.on("end", () => {
  void shutdown();
});
process.stdin.resume();
