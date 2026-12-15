import { randomBytes } from 'node:crypto';
import {
  existsSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { Logger } from '../core/utils/Logger';
import { ensurePrivateDir, sqlensConfigDir } from '../core/utils/configDir';

/** 对话消息，只保留渲染所需的字段。 */
export interface ConversationMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: number;
  /** 本轮调用过的工具名，用于历史回看时展示。 */
  tools?: string[];
}

/** 会话关联的连接上下文，不含任何数据库凭据。 */
export interface ConversationConnection {
  id?: string;
  name?: string;
  type?: string;
  database?: string;
  schema?: string;
}

/** 完整会话。 */
export interface Conversation {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  model: string;
  connection?: ConversationConnection;
  messages: ConversationMessage[];
}

/** 列表项，只包含元信息，避免一次读取全部消息。 */
export interface ConversationSummary {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messageCount: number;
  model: string;
  connectionName?: string;
}

/** 新建会话的输入。 */
export interface ConversationCreateInput {
  title?: string;
  model?: string;
  connection?: ConversationConnection;
}

/** 会话 id 只接受十六进制串，避免路径穿越。 */
const ID_PATTERN = /^[a-f0-9]{8,64}$/;

/** 标题最大长度，超长时截断。 */
const MAX_TITLE = 80;

/**
 * 会话存储。
 *
 * 每个会话一个 JSON 文件，位于
 * ~/.config/novadesk/sqlens-page/conversations/<id>.json；写入采用临时文件
 * 加 rename，文件权限固定为 0600。会话只在本机存在，不参与任何同步。
 */
export class ConversationService {
  private readonly dir: string;
  private readonly logger = Logger.getInstance();

  /**
   * 创建会话服务。
   *
   * 允许测试注入目录；目录在首次使用时创建并收紧为 0700。
   */
  constructor(dir?: string) {
    this.dir = dir || join(sqlensConfigDir(), 'conversations');
  }

  /**
   * 列出会话元信息。
   *
   * 按更新时间倒序返回，支持 offset/limit 分页；单个文件损坏时跳过，
   * 不影响其余会话展示。
   */
  list(offset = 0, limit = 50): { total: number; items: ConversationSummary[] } {
    const start = Number.isFinite(offset) ? Math.max(0, Math.floor(offset)) : 0;
    const size = Number.isFinite(limit) ? Math.min(200, Math.max(1, Math.floor(limit))) : 50;
    const items: ConversationSummary[] = [];
    let files: string[] = [];
    try {
      files = readdirSync(this.directory()).filter(name => ID_PATTERN.test(name.replace(/\.json$/, '')) && name.endsWith('.json'));
    } catch (error) {
      this.logger.logError('[conversations] 读取会话目录失败', error);
      return { total: 0, items: [] };
    }
    for (const file of files) {
      try {
        const parsed = JSON.parse(readFileSync(join(this.directory(), file), 'utf8')) as Conversation;
        const id = String(parsed.id || file.replace(/\.json$/, ''));
        if (!ID_PATTERN.test(id)) { continue; }
        items.push({
          id,
          title: typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title : '新会话',
          createdAt: Number(parsed.createdAt) || 0,
          updatedAt: Number(parsed.updatedAt) || 0,
          messageCount: Array.isArray(parsed.messages) ? parsed.messages.length : 0,
          model: typeof parsed.model === 'string' ? parsed.model : '',
          ...(parsed.connection?.name ? { connectionName: parsed.connection.name } : {}),
        });
      } catch (error) {
        this.logger.logInfo(`[conversations] 跳过损坏文件 ${file}`);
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
  create(input: ConversationCreateInput = {}): Conversation {
    const now = Date.now();
    const conversation: Conversation = {
      id: randomBytes(8).toString('hex'),
      title: this.cleanTitle(input.title) || '新会话',
      createdAt: now,
      updatedAt: now,
      model: String(input.model || ''),
      ...(input.connection ? { connection: input.connection } : {}),
      messages: [],
    };
    this.write(conversation);
    this.logger.logInfo(`[conversations] 新建会话 ${conversation.id}`);
    return conversation;
  }

  /** 读取单个会话；id 非法或文件缺失时返回 null。 */
  get(id: string): Conversation | null {
    if (!ID_PATTERN.test(id)) { return null; }
    const file = this.pathOf(id);
    if (!existsSync(file)) { return null; }
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as Conversation;
      return {
        ...parsed,
        id,
        messages: Array.isArray(parsed.messages) ? parsed.messages : [],
      };
    } catch (error) {
      this.logger.logError(`[conversations] 读取会话失败 ${id}`, error);
      return null;
    }
  }

  /**
   * 更新会话元信息。
   *
   * 只接受标题、模型与连接上下文；消息内容通过 appendMessages 追加，
   * 避免整段覆盖造成并发写入丢失。
   */
  update(id: string, patch: { title?: string; model?: string; connection?: ConversationConnection }): Conversation | null {
    const current = this.get(id);
    if (!current) { return null; }
    if (patch.title !== undefined) {
      current.title = this.cleanTitle(patch.title) || current.title;
    }
    if (patch.model !== undefined) {
      current.model = String(patch.model || '');
    }
    if (patch.connection) {
      // 页面每次提交的是当前连接的完整快照，直接替换避免切换连接后残留旧元信息。
      current.connection = { ...patch.connection };
    }
    current.updatedAt = Date.now();
    this.write(current);
    this.logger.logInfo(`[conversations] 更新会话 ${id}`);
    return current;
  }

  /**
   * 追加消息并刷新标题。
   *
   * 首条用户消息自动作为标题，后续消息不再改写标题，除非用户显式重命名。
   */
  appendMessages(id: string, messages: ConversationMessage[]): Conversation | null {
    const current = this.get(id);
    if (!current) { return null; }
    if (!messages.length) { return current; }
    const hasUserMessage = current.messages.some(item => item.role === 'user');
    current.messages.push(...messages);
    current.updatedAt = Date.now();
    if (!hasUserMessage) {
      const first = messages.find(item => item.role === 'user');
      if (first?.content) { current.title = this.cleanTitle(first.content) || current.title; }
    }
    this.write(current);
    this.logger.logInfo(`[conversations] 会话 ${id} 追加 ${messages.length} 条消息`);
    return current;
  }

  /** 删除会话文件；不存在时返回 false。 */
  remove(id: string): boolean {
    if (!ID_PATTERN.test(id)) { return false; }
    try {
      unlinkSync(this.pathOf(id));
      this.logger.logInfo(`[conversations] 删除会话 ${id}`);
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
  clear(): number {
    let files: string[] = [];
    try {
      files = readdirSync(this.directory())
        .filter(name => name.endsWith('.json') && ID_PATTERN.test(name.replace(/\.json$/, '')));
    } catch (error) {
      this.logger.logError('[conversations] 读取会话目录失败', error);
      return 0;
    }
    let removed = 0;
    for (const file of files) {
      try {
        unlinkSync(join(this.directory(), file));
        removed += 1;
      } catch (error) {
        this.logger.logInfo(`[conversations] 清空会话时跳过 ${file}`);
      }
    }
    this.logger.logInfo(`[conversations] 清空会话 ${removed} 个`);
    return removed;
  }

  /**
   * 清理早期版本自动创建的默认空会话。
   *
   * 仅删除标题仍为「新会话」且消息为空的记录，避免历史列表被无意义
   * 条目占满；用户重命名过的空会话以及已有消息的会话均保留。
   */
  removeDefaultEmpty(): number {
    let files: string[] = [];
    try {
      files = readdirSync(this.directory())
        .filter(name => name.endsWith('.json') && ID_PATTERN.test(name.replace(/\.json$/, '')));
    } catch (error) {
      this.logger.logError('[conversations] 读取会话目录失败', error);
      return 0;
    }
    let removed = 0;
    for (const file of files) {
      try {
        const parsed = JSON.parse(readFileSync(join(this.directory(), file), 'utf8')) as Conversation;
        const title = String(parsed.title || '新会话').trim();
        const empty = Array.isArray(parsed.messages) && parsed.messages.length === 0;
        if (!empty || title !== '新会话') { continue; }
        unlinkSync(join(this.directory(), file));
        removed += 1;
      } catch (error) {
        this.logger.logInfo(`[conversations] 清理默认空会话时跳过 ${file}`);
      }
    }
    if (removed) {
      this.logger.logInfo(`[conversations] 清理默认空会话 ${removed} 个`);
    }
    return removed;
  }

  /** 返回会话目录，首次调用时创建并收紧权限。 */
  private directory(): string {
    if (!existsSync(this.dir)) {
      ensurePrivateDir(this.dir);
    }
    return this.dir;
  }

  /** 返回会话文件路径。 */
  private pathOf(id: string): string {
    return join(this.directory(), `${id}.json`);
  }

  /**
   * 原子写入会话文件。
   *
   * 先写同目录临时文件，再 rename 覆盖；中断时最多留下临时文件，
   * 不会破坏已有会话。
   */
  private write(conversation: Conversation): void {
    const file = this.pathOf(conversation.id);
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify(conversation, null, 2), { mode: 0o600 });
    renameSync(tmp, file);
  }

  /** 归一化标题：压缩空白并按字符截断。 */
  private cleanTitle(value: unknown): string {
    const text = String(value ?? '').replace(/\s+/g, ' ').trim();
    if (!text) { return ''; }
    const chars = Array.from(text);
    return chars.length > MAX_TITLE ? `${chars.slice(0, MAX_TITLE).join('')}…` : text;
  }
}
