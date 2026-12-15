import { promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Logger } from '../core/utils/Logger';

const MAX_FILE_SIZE = 2 * 1024 * 1024;

/** 收藏的 SQL 文件，sql 为去掉元数据头之后的正文。 */
export interface SavedQuery {
  connectionId: string;
  name: string;
  sql: string;
  updatedAt: number;
}

/** 按连接分组的收藏列表。 */
export interface SavedQueryGroup {
  connectionId: string;
  queries: SavedQuery[];
}

/**
 * 返回与 sqlens VS Code 扩展共用的收藏目录。
 *
 * macOS/Linux 使用 ~/.config/sqlens/saved-queries，Windows 使用
 * %APPDATA%\sqlens\saved-queries，保证两个入口读取同一份数据。
 */
export function sharedSavedQueriesDir(): string {
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appData, 'sqlens', 'saved-queries');
  }
  return path.join(os.homedir(), '.config', 'sqlens', 'saved-queries');
}

/**
 * 把显示名转换为可用的文件名。
 *
 * 规则与 sqlens-vscode 保持一致：替换文件系统非法字符、压缩空白、
 * 截断到 80 个字符；清洗后为空时使用 query。
 */
export function toQueryFileName(name: string): string {
  const cleaned = String(name ?? '')
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, ' ')
    .slice(0, 80)
    .trim();
  return cleaned || 'query';
}

/** 判断路径片段是否可以安全地拼接到收藏目录下。 */
function isSafeSegment(value: string): boolean {
  return Boolean(value)
    && value !== '.'
    && value !== '..'
    && !value.includes('\0')
    && !/[\\/]/.test(value);
}

/** 生成收藏文件的元数据头，格式与 sqlens-vscode 相同。 */
function renderFile(name: string, connectionName: string, sql: string): string {
  const header = `-- ${name}\n-- Connection: ${connectionName || 'Connection'}\n\n`;
  const body = String(sql ?? '').trimEnd();
  return body ? `${header}${body}\n` : header;
}

/**
 * 去掉收藏文件开头的名称与连接注释。
 *
 * 历史文件可能没有头部，此时原样返回；头部只用于文件存储，
 * 页面编辑器显示正文，避免重复出现名称与连接信息。
 */
function extractSql(content: string): string {
  const lines = content.split(/\r?\n/);
  if (lines[0]?.startsWith('-- ') && /^--\s*Connection:/i.test(lines[1] || '')) {
    let index = 2;
    while (index < lines.length && lines[index].trim() === '') {
      index++;
    }
    return lines.slice(index).join('\n');
  }
  return content;
}

/** 从已有文件中读取连接名，用于覆盖正文时保留头部信息。 */
function extractConnectionName(content: string): string | undefined {
  const match = /^--\s*Connection:\s*(.+)$/im.exec(content);
  return match ? match[1].trim() : undefined;
}

/**
 * 收藏 SQL 存储服务。
 *
 * 目录结构、文件名清洗和重名后缀规则全部复用 sqlens-vscode，
 * 因此页面、VS Code 及其衍生编辑器读写的是同一批 .sql 文件。
 */
export class SavedQueryService {
  private readonly root: string;
  private readonly logger = Logger.getInstance();

  /**
   * 创建服务实例。
   *
   * @param root 收藏根目录，测试时可注入临时目录
   */
  constructor(root: string = sharedSavedQueriesDir()) {
    this.root = path.resolve(root);
  }

  /** 返回收藏根目录，便于日志与排查。 */
  getRoot(): string {
    return this.root;
  }

  /** 读取全部收藏，只返回至少包含一条 SQL 的连接分组。 */
  async list(): Promise<SavedQueryGroup[]> {
    let entries;
    try {
      entries = await fs.readdir(this.root, { withFileTypes: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return [];
      }
      this.logger.logError('读取收藏 SQL 目录失败', error);
      throw error;
    }

    const groups: SavedQueryGroup[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || !isSafeSegment(entry.name)) {
        continue;
      }
      const queries = await this.listQueries(entry.name);
      if (queries.length) {
        groups.push({ connectionId: entry.name, queries });
      }
    }
    return groups;
  }

  /** 读取某个连接下的全部收藏，按名称排序。 */
  async listQueries(connectionId: string): Promise<SavedQuery[]> {
    const dir = this.connectionDir(connectionId);
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return [];
      }
      this.logger.logError(`读取连接 ${connectionId} 的收藏目录失败`, error);
      throw error;
    }

    const queries: SavedQuery[] = [];
    for (const entry of entries) {
      if (!entry.isFile() || !/\.sql$/i.test(entry.name)) {
        continue;
      }
      const name = entry.name.replace(/\.sql$/i, '');
      try {
        const file = this.queryPath(connectionId, name);
        const stat = await fs.stat(file);
        if (stat.size > MAX_FILE_SIZE) {
          this.logger.logError(`收藏 SQL 文件过大，已跳过：${file}`);
          continue;
        }
        const content = await fs.readFile(file, 'utf8');
        queries.push({
          connectionId,
          name,
          sql: extractSql(content),
          updatedAt: stat.mtimeMs,
        });
      } catch (error) {
        this.logger.logError(`读取收藏 SQL 失败：${entry.name}`, error);
      }
    }

    return queries.sort((left, right) => left.name.localeCompare(right.name));
  }

  /** 读取单条收藏；文件不存在时抛出错误。 */
  async read(connectionId: string, name: string): Promise<SavedQuery> {
    const file = this.queryPath(connectionId, name);
    const stat = await fs.stat(file);
    if (stat.size > MAX_FILE_SIZE) {
      throw new Error('收藏 SQL 文件过大，无法打开');
    }
    const content = await fs.readFile(file, 'utf8');
    return {
      connectionId,
      name,
      sql: extractSql(content),
      updatedAt: stat.mtimeMs,
    };
  }

  /**
   * 新建收藏。
   *
   * 同名文件已存在时依次追加 2、3 等后缀，避免覆盖已有收藏。
   * 写入使用 wx 标志，保证并发创建也不会互相覆盖。
   */
  async create(connectionId: string, connectionName: string, name: string, sql: string): Promise<SavedQuery> {
    const dir = this.connectionDir(connectionId);
    await fs.mkdir(dir, { recursive: true });

    const stem = toQueryFileName(name);
    const content = renderFile(stem, connectionName, sql);
    for (let suffix = 1; suffix <= 1000; suffix++) {
      const fileName = suffix === 1 ? stem : `${stem} ${suffix}`;
      const file = this.queryPath(connectionId, fileName);
      try {
        await fs.writeFile(file, content, { encoding: 'utf8', flag: 'wx' });
        const stat = await fs.stat(file);
        this.logger.logInfo(`收藏 SQL 已创建：${file}`);
        return {
          connectionId,
          name: fileName,
          sql: String(sql ?? '').trimEnd(),
          updatedAt: stat.mtimeMs,
        };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
          this.logger.logError(`创建收藏 SQL 失败：${file}`, error);
          throw error;
        }
      }
    }
    throw new Error('同名收藏过多，请更换名称');
  }

  /** 重命名收藏文件；目标已存在时拒绝覆盖。 */
  async rename(connectionId: string, name: string, nextName: string): Promise<SavedQuery> {
    const source = this.queryPath(connectionId, name);
    const stem = toQueryFileName(nextName);
    const target = this.queryPath(connectionId, stem);
    if (source === target) {
      return this.read(connectionId, name);
    }
    try {
      await fs.access(target);
      throw new Error(`收藏「${stem}」已存在`);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error;
      }
    }
    await fs.rename(source, target);
    this.logger.logInfo(`收藏 SQL 已重命名：${source} -> ${target}`);
    return this.read(connectionId, stem);
  }

  /** 覆盖收藏正文，保留原有的连接名头部。 */
  async update(connectionId: string, name: string, sql: string): Promise<SavedQuery> {
    const file = this.queryPath(connectionId, name);
    const current = await fs.readFile(file, 'utf8');
    const connectionName = extractConnectionName(current) || 'Connection';
    await fs.writeFile(file, renderFile(name, connectionName, sql), 'utf8');
    this.logger.logInfo(`收藏 SQL 已更新：${file}`);
    return this.read(connectionId, name);
  }

  /** 删除一条收藏文件；文件不存在时抛出错误。 */
  async remove(connectionId: string, name: string): Promise<void> {
    const file = this.queryPath(connectionId, name);
    await fs.unlink(file);
    this.logger.logInfo(`收藏 SQL 已删除：${file}`);
  }

  /** 拼出连接目录，并校验目录仍在收藏根目录内。 */
  private connectionDir(connectionId: string): string {
    if (!isSafeSegment(connectionId)) {
      throw new Error('非法的连接 ID');
    }
    const dir = path.resolve(this.root, connectionId);
    this.assertInsideRoot(dir);
    return dir;
  }

  /** 拼出收藏文件路径，并校验路径没有越出收藏根目录。 */
  private queryPath(connectionId: string, name: string): string {
    if (!isSafeSegment(name)) {
      throw new Error('非法的收藏名称');
    }
    const file = path.resolve(this.connectionDir(connectionId), `${name}.sql`);
    this.assertInsideRoot(file);
    return file;
  }

  /** 拒绝任何指向收藏根目录之外的路径。 */
  private assertInsideRoot(target: string): void {
    const relative = path.relative(this.root, target);
    if (relative.startsWith('..') || path.isAbsolute(relative)) {
      throw new Error('收藏路径超出允许范围');
    }
  }
}
