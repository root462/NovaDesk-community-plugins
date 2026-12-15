/**
 * 独立进程中的日志实现。
 *
 * 原 sqlens 的 Logger 依赖 VS Code 的 OutputChannel；novadesk 插件的
 * Node 侧没有该对象，因此保留相同的调用接口，把日志保存在内存中，
 * 由 daemon 通过 /logs 提供给页面控制台。
 */

export interface LogEntry {
  timestamp: Date;
  type: 'info' | 'error' | 'sql';
  message: string;
  details?: string;
  executionTime?: number;
}

type LogListener = (entry: LogEntry) => void;

export class Logger {
  private static instance: Logger;
  private logs: LogEntry[] = [];
  private listeners = new Set<LogListener>();

  /** 取全局单例，保证各驱动写入同一份日志。 */
  static getInstance(): Logger {
    if (!Logger.instance) {
      Logger.instance = new Logger();
    }
    return Logger.instance;
  }

  /** 订阅新日志，供 daemon 推送到页面。 */
  onDidAddLog(listener: LogListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** 记录普通信息。 */
  logInfo(message: string): void {
    this.addEntry({ timestamp: new Date(), type: 'info', message });
  }

  /** 记录异常，保留堆栈便于定位驱动问题。 */
  logError(message: string, error?: unknown): void {
    const details = error instanceof Error ? error.stack || error.message : String(error);
    this.addEntry({ timestamp: new Date(), type: 'error', message, details });
  }

  /** 记录 SQL 及其耗时。 */
  logSQL(sql: string, executionTime?: number, error?: string): void {
    this.addEntry({ timestamp: new Date(), type: 'sql', message: sql, executionTime, details: error });
  }

  /** 返回最近的日志副本，避免调用方修改内部数组。 */
  getLogs(): LogEntry[] {
    return this.logs.slice();
  }

  /** 清空内存日志。 */
  clear(): void {
    this.logs = [];
  }

  /** 兼容原接口；独立进程没有输出面板可打开。 */
  showOutput(): void {
    /* no-op */
  }

  /** 写入一条日志并通知订阅者，最多保留 1000 条。 */
  private addEntry(entry: LogEntry): void {
    this.logs.unshift(entry);
    if (this.logs.length > 1000) {
      this.logs.pop();
    }
    for (const listener of this.listeners) {
      try {
        listener(entry);
      } catch {
        /* 订阅者异常不影响日志写入 */
      }
    }
  }
}
