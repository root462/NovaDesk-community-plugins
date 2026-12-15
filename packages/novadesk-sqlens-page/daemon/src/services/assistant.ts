import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { Logger } from '../core/utils/Logger';
import { executeTool, toolDefinitions, type ToolContext } from '../tools';
import type { AiActivityService } from './aiActivity';
import type { AssistantAgentService, AssistantGatewayConnection } from './assistantAgent';
import type {
  Conversation,
  ConversationConnection,
  ConversationMessage,
  ConversationService,
} from './conversations';
import { recordToolActivity, summarizeToolArgs } from './toolActivity';

/** 单次对话允许执行工具的最大轮次。 */
export const MAX_TOOL_ROUNDS = 100;

/** 回填给模型的单次工具结果行数上限。 */
const TOOL_RESULT_ROWS = 20;

/** 回填给模型的非表格结果字符上限。 */
const TOOL_RESULT_CHARS = 12_000;

/** 系统提示中编辑器内容与选区的字符上限。 */
const CONTEXT_CHARS = 4_000;

/** 从历史会话带入网关的最大消息条数。 */
const HISTORY_MESSAGES = 20;

/** 对话时可自动调用的基础工具白名单；写工具按 MCP 设置动态加入。 */
const BASE_ALLOWED_TOOLS = new Set([
  'list_connections',
  'list_databases',
  'list_schemas',
  'list_tables',
  'search_schema',
  'describe_table',
  'table_stats',
  'explain_query',
  'run_query',
]);

/** 由 MCP 写权限控制的工具名。 */
const WRITE_TOOL = 'write_query';

/** 当前 MCP 设置映射出的写操作权限。 */
interface WriteToolPolicy {
  /** 是否向模型声明 write_query。 */
  enabled: boolean;
  /** 是否允许 INSERT/UPDATE/DELETE。 */
  canWrite: boolean;
  /** 是否允许 CREATE/ALTER 等 DDL。 */
  canDdl: boolean;
}

/** 页面提交的当前编辑器上下文。 */
interface AssistantContext {
  connectionId?: string;
  name?: string;
  type?: string;
  database?: string;
  schema?: string;
  sql?: string;
  selection?: string;
}

/** 对话请求体。 */
export interface AssistantChatBody {
  conversationId?: string;
  model?: string;
  message?: string;
  context?: AssistantContext;
}

/** OpenAI 兼容的对话消息。 */
interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: ChatToolCall[];
  tool_call_id?: string;
}

/** 上游返回的工具调用。 */
interface ChatToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

/** 一轮上游流式调用的结果。 */
interface UpstreamResult {
  content: string;
  toolCalls: ChatToolCall[];
  finishReason: string;
}

/** 对话服务依赖。 */
export interface AssistantDependencies {
  agent: AssistantAgentService;
  conversations: ConversationService;
  aiActivity: AiActivityService;
  tools: ToolContext;
}

/**
 * Sqlens AI 对话服务。
 *
 * 负责把页面消息转成网关请求、按白名单执行工具，并通过 SSE 把增量内容
 * 回传页面。网关密钥只在本服务内使用，不进入任何响应。
 */
export class AssistantService {
  private readonly agent: AssistantAgentService;
  private readonly conversations: ConversationService;
  private readonly aiActivity: AiActivityService;
  private readonly tools: ToolContext;
  private readonly logger = Logger.getInstance();

  /**
   * 创建对话服务。
   *
   * 工具执行复用 daemon 的统一入口，因此 MCP 的连接与表白名单、
   * 只读限制和行数上限都会同样生效。
   */
  constructor(dependencies: AssistantDependencies) {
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
  async stream(body: AssistantChatBody, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });

    const controller = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) {
        this.logger.logInfo('[assistant] 客户端断开，中止上游请求');
        controller.abort();
      }
    });

    const send = (event: unknown) => {
      if (res.destroyed || res.writableEnded) { return; }
      try {
        res.write(`data: ${JSON.stringify(event)}\n\n`);
      } catch {
        /* 页面已关闭 */
      }
    };

    const conversationId = String(body.conversationId || '').trim();
    const conversation = conversationId ? this.conversations.get(conversationId) : null;
    if (!conversation) {
      send({ type: 'error', message: '会话不存在，请新建会话后重试' });
      res.end();
      return;
    }

    const connection = this.agent.connection();
    if (!connection || !connection.models.length) {
      send({ type: 'error', message: '请到 novadesk Agents 页面启用 Sqlens 并选择模型' });
      res.end();
      return;
    }

    const model = String(body.model || conversation.model || connection.models[0]?.id || '').trim();
    if (!connection.models.some(item => item.id === model)) {
      send({ type: 'error', message: '所选模型未在 novadesk Agents 页面授权给 Sqlens' });
      res.end();
      return;
    }

    const message = String(body.message || '').trim();
    if (!message) {
      send({ type: 'error', message: '消息不能为空' });
      res.end();
      return;
    }

    const context = this.normalizeContext(body.context);
    const userMessage = this.message('user', message);
    this.conversations.update(conversation.id, {
      model,
      ...(context ? { connection: this.connectionOf(context) } : {}),
    });
    this.conversations.appendMessages(conversation.id, [userMessage]);

    this.logger.logInfo(
      `[assistant] 对话开始：${conversation.id}，模型 ${model}，连接 ${context?.name || context?.connectionId || '无'}`,
    );
    const writePolicy = this.writePolicy();
    this.logger.logInfo(
      `[assistant] 写工具${writePolicy.enabled ? '已开放' : '未开放'}，写语句${writePolicy.canWrite ? '允许' : '禁止'}，DDL${writePolicy.canDdl ? '允许' : '禁止'}`,
    );

    const history = conversation.messages
      .filter(item => item.role === 'user' || item.role === 'assistant')
      .slice(-HISTORY_MESSAGES)
      .map(item => ({ role: item.role, content: item.content }) as ChatMessage);
    const messages: ChatMessage[] = [
      { role: 'system', content: this.systemPrompt(context) },
      ...history,
      { role: 'user', content: message },
    ];

    let visible = '';
    const usedTools: string[] = [];
    let toolRounds = 0;

    try {
      while (true) {
        const result = await this.callUpstream(
          connection,
          model,
          messages,
          controller.signal,
          delta => {
            visible += delta;
            send({ type: 'delta', content: delta });
          },
        );

        if (!result.toolCalls.length) {
          break;
        }

        if (toolRounds >= MAX_TOOL_ROUNDS) {
          this.logger.logInfo(`[assistant] 已达到工具轮次上限：${conversation.id}`);
          send({ type: 'notice', message: '已达到工具调用上限，以下为当前结论' });
          break;
        }

        toolRounds += 1;
        messages.push({
          role: 'assistant',
          content: result.content || null,
          tool_calls: result.toolCalls,
        });

        for (const call of result.toolCalls) {
          usedTools.push(call.function.name);
          const output = await this.runTool(call, send);
          messages.push({
            role: 'tool',
            tool_call_id: call.id,
            content: output,
          });
        }
      }

      if (visible.trim()) {
        const assistantMessage = this.message('assistant', visible.trim(), usedTools);
        this.conversations.appendMessages(conversation.id, [assistantMessage]);
      }
      const latest = this.conversations.get(conversation.id);
      send({
        type: 'done',
        messageId: randomBytes(4).toString('hex'),
        title: latest?.title,
        tools: usedTools,
        toolRounds,
      });
    } catch (error) {
      if (controller.signal.aborted) {
        if (visible.trim()) {
          this.conversations.appendMessages(conversation.id, [
            this.message('assistant', visible.trim(), usedTools),
          ]);
        }
        this.logger.logInfo(`[assistant] 对话被中断：${conversation.id}`);
      } else {
        const messageText = error instanceof Error ? error.message : String(error);
        this.logger.logError('[assistant] 对话失败', error);
        send({ type: 'error', message: messageText });
      }
    } finally {
      if (!res.writableEnded) { res.end(); }
    }
  }

  /**
   * 调用网关的流式 Chat Completions 接口。
   *
   * 逐块解析 SSE，内容通过回调实时下发；工具调用的参数可能分片到达，
   * 需要按 index 累积后再 JSON 解析。
   */
  private async callUpstream(
    connection: AssistantGatewayConnection,
    model: string,
    messages: ChatMessage[],
    signal: AbortSignal,
    onDelta: (delta: string) => void,
  ): Promise<UpstreamResult> {
    const allowedTools = this.allowedTools();
    const tools = toolDefinitions()
      .filter(item => allowedTools.has(item.name))
      .map(item => ({
        type: 'function',
        function: {
          name: item.name,
          description: item.description,
          parameters: item.parameters,
        },
      }));

    const response = await fetch(`${connection.baseURL}/chat/completions`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${connection.gatewayKey}`,
        'content-type': 'application/json',
        accept: 'text/event-stream',
      },
      body: JSON.stringify({
        model,
        messages,
        stream: true,
        ...(tools.length ? { tools } : {}),
      }),
      signal,
    });

    if (!response.ok) {
      const detail = (await response.text().catch(() => '')).slice(0, 500);
      throw new Error(`模型网关返回 ${response.status}${detail ? `：${detail}` : ''}`);
    }
    if (!response.body) {
      throw new Error('模型网关没有返回数据流');
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const toolCalls = new Map<number, ChatToolCall>();
    let content = '';
    let finishReason = '';
    let buffer = '';

    const consume = (block: string) => {
      const payload = block
        .split('\n')
        .filter(line => line.startsWith('data:'))
        .map(line => line.slice(5).trim())
        .join('\n')
        .trim();
      if (!payload || payload === '[DONE]') { return; }
      let chunk: {
        choices?: Array<{
          delta?: {
            content?: string;
            tool_calls?: Array<{
              index?: number;
              id?: string;
              function?: { name?: string; arguments?: string };
            }>;
          };
          finish_reason?: string;
        }>;
      };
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
            id: '',
            type: 'function',
            function: { name: '', arguments: '' },
          };
          if (item.id) { current.id = item.id; }
          if (item.function?.name) { current.function.name += item.function.name; }
          if (item.function?.arguments) {
            current.function.arguments += item.function.arguments;
          }
          toolCalls.set(index, current);
        }
        if (choice.finish_reason) { finishReason = choice.finish_reason; }
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) { break; }
      buffer += decoder.decode(value, { stream: true });
      let boundary = buffer.indexOf('\n\n');
      while (boundary >= 0) {
        consume(buffer.slice(0, boundary));
        buffer = buffer.slice(boundary + 2);
        boundary = buffer.indexOf('\n\n');
      }
    }
    if (buffer.trim()) { consume(buffer); }

    return {
      content,
      finishReason,
      toolCalls: [...toolCalls.entries()]
        .sort((left, right) => left[0] - right[0])
        .map(([, call]) => call)
        .filter(call => Boolean(call.function.name)),
    };
  }

  /**
   * 执行一次模型工具调用。
   *
   * 白名单之外的工具直接返回错误文本，让模型自行修正；执行结果按行数
   * 与字符数截断后回填，完整数据仍进入 AI 活动记录。
   */
  private async runTool(
    call: ChatToolCall,
    send: (event: unknown) => void,
  ): Promise<string> {
    const name = call.function.name;
    let args: Record<string, unknown>;
    try {
      args = this.parseArguments(call.function.arguments);
    } catch {
      const summary = summarizeToolArgs(name, {});
      send({ type: 'tool', name, status: 'error', summary, message: '参数不是合法 JSON' });
      return JSON.stringify({ error: 'Tool arguments must be a JSON object' });
    }
    const summary = summarizeToolArgs(name, args);
    if (!this.allowedTools().has(name)) {
      this.logger.logInfo(`[assistant] 工具被 MCP 权限拦截：${name}`);
      send({ type: 'tool', name, status: 'error', summary, message: '工具不在允许范围内' });
      return JSON.stringify({ error: `Tool ${name} is not allowed` });
    }

    send({ type: 'tool', name, status: 'running', summary });
    const startedAt = Date.now();
    try {
      const output = await executeTool(name, args, this.tools);
      recordToolActivity({
        connections: this.tools.connections,
        aiActivity: this.aiActivity,
        name,
        args,
        client: 'Sqlens AI',
        startedAt,
        output,
      });
      send({ type: 'tool', name, status: 'ok', summary, durationMs: Date.now() - startedAt });
      this.logger.logInfo(`[assistant] 工具完成：${name} ${Date.now() - startedAt}ms`);
      return JSON.stringify(this.compactOutput(output));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      recordToolActivity({
        connections: this.tools.connections,
        aiActivity: this.aiActivity,
        name,
        args,
        client: 'Sqlens AI',
        startedAt,
        error,
      });
      send({ type: 'tool', name, status: 'error', summary, message, durationMs: Date.now() - startedAt });
      this.logger.logError(`[assistant] 工具失败：${name}`, error);
      return JSON.stringify({ error: message });
    }
  }

  /**
   * 把工具结果裁剪为适合回填模型的结构。
   *
   * 表格结果保留列名、总行数与前 20 行；其他结果序列化后按字符数截断。
   */
  private compactOutput(output: unknown): unknown {
    if (output && typeof output === 'object') {
      const result = output as { columns?: unknown; rows?: unknown[] };
      if (Array.isArray(result.rows)) {
        return {
          columns: result.columns ?? [],
          rowCount: result.rows.length,
          rows: result.rows.slice(0, TOOL_RESULT_ROWS),
          truncated: result.rows.length > TOOL_RESULT_ROWS,
        };
      }
    }
    let text = '';
    try {
      text = JSON.stringify(output);
    } catch {
      text = String(output);
    }
    if (!text) { return null; }
    return text.length > TOOL_RESULT_CHARS
      ? { truncated: true, preview: text.slice(0, TOOL_RESULT_CHARS) }
      : output;
  }

  /** 解析工具参数；非 JSON 对象时返回空对象，由执行层给出明确错误。 */
  private parseArguments(raw: string): Record<string, unknown> {
    if (!raw.trim()) { return {}; }
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : {};
  }

  /**
   * 生成系统提示。
   *
   * 提示词只描述当前编辑器上下文与输出格式，不预置表结构；模型需要
   * 先调用工具确认字段，避免凭猜测生成不存在的列。
   */
  private systemPrompt(context?: AssistantContext): string {
    const type = String(context?.type || '').toLowerCase();
    const format = this.outputFormat(type);
    const writePolicy = this.writePolicy();
    const selection = String(context?.selection || '').trim().slice(0, CONTEXT_CHARS);
    const sql = String(context?.sql || '').trim().slice(0, CONTEXT_CHARS);
    const lines = [
      '你是 Sqlens 的数据库助手，帮助用户编写可在当前编辑器中执行的查询语句。',
      '涉及表名、字段名或数据规模时，先调用工具确认，不要猜测；工具结果只包含前 20 行。',
      this.writePrompt(writePolicy),
      '需要验证语句时可以使用 run_query，但应使用 LIMIT 控制返回行数。',
      `单次回答最多执行 ${MAX_TOOL_ROUNDS} 轮工具调用。`,
      '生成结果必须放在带语言标记的代码块中，代码块内只放可直接执行的语句。',
      '回答使用简体中文，先给结论，再给必要说明。',
      `输出格式：${format}`,
    ];
    if (context?.name || context?.connectionId) {
      lines.push(`当前连接：${context.name || context.connectionId}`);
    }
    if (type) { lines.push(`驱动类型：${type}`); }
    if (context?.database) { lines.push(`当前数据库：${context.database}`); }
    if (context?.schema) { lines.push(`当前 schema：${context.schema}`); }
    if (sql) {
      lines.push('当前编辑器内容：');
      lines.push('```');
      lines.push(sql);
      lines.push('```');
    }
    if (selection) {
      lines.push('当前选区（用户希望优先处理）：');
      lines.push('```');
      lines.push(selection);
      lines.push('```');
    }
    return lines.join('\n');
  }

  /**
   * 按当前 MCP 设置计算写工具权限。
   *
   * 权限语义与 SecurityGuard 保持一致：只读模式优先；allowWrite 控制
   * INSERT/UPDATE/DELETE；allowDdl 独立控制 CREATE/ALTER。
   */
  private writePolicy(): WriteToolPolicy {
    const settings = this.tools.settings.get();
    const writable = !settings.readOnly;
    const canWrite = writable && Boolean(settings.allowWrite);
    const canDdl = writable && Boolean(settings.allowDdl);
    return {
      enabled: canWrite || canDdl,
      canWrite,
      canDdl,
    };
  }

  /** 返回当前对话可用的工具名集合，写工具跟随 MCP 设置实时变化。 */
  private allowedTools(): Set<string> {
    const allowed = new Set(BASE_ALLOWED_TOOLS);
    if (this.writePolicy().enabled) {
      allowed.add(WRITE_TOOL);
    }
    return allowed;
  }

  /** 生成与当前 MCP 权限一致的系统提示，避免模型调用必然被拒绝的工具。 */
  private writePrompt(policy: WriteToolPolicy): string {
    if (policy.canDdl) {
      return policy.canWrite
        ? '当前 MCP 已允许写语句与 DDL。用户明确要求修改数据或结构时，可以调用 write_query 执行；DROP、TRUNCATE 等危险语句仍被禁止。'
        : '当前 MCP 已允许 DDL，但未允许写数据。用户明确要求修改表结构时可以调用 write_query 执行 CREATE/ALTER；INSERT/UPDATE/DELETE 仍被禁止，DROP、TRUNCATE 等危险语句也始终拒绝。';
    }
    if (policy.canWrite) {
      return '当前 MCP 已允许 INSERT/UPDATE/DELETE。用户明确要求修改数据时，可以调用 write_query 执行；DDL、DROP、TRUNCATE 仍被禁止。';
    }
    return '当前 MCP 为只读配置。可以生成写语句或 DDL 供用户预览，但不要调用 write_query；需要执行时由用户在 MCP 配置中开放写权限。';
  }

  /** 按驱动类型返回输出格式约束。 */
  private outputFormat(type: string): string {
    if (type === 'redis') {
      return '使用 ```redis 代码块，每行一条 redis-cli 命令，不要添加行号或提示符。';
    }
    if (type === 'elasticsearch') {
      return '使用 ```http 代码块，按 Kibana Console 格式书写：首行 METHOD /path?query，空行后接 JSON 请求体。';
    }
    if (type === 'mongodb') {
      return '使用 ```javascript 代码块，按 mongosh 语法书写。';
    }
    return '使用 ```sql 代码块，语句以分号结尾，标识符引用方式与当前驱动一致。';
  }

  /** 归一化页面传入的连接上下文，只保留展示与提示所需字段。 */
  private normalizeContext(input?: AssistantContext): AssistantContext | undefined {
    if (!input || typeof input !== 'object') { return undefined; }
    const text = (value: unknown) => String(value ?? '').trim();
    const context: AssistantContext = {
      ...(text(input.connectionId) ? { connectionId: text(input.connectionId) } : {}),
      ...(text(input.name) ? { name: text(input.name) } : {}),
      ...(text(input.type) ? { type: text(input.type) } : {}),
      ...(text(input.database) ? { database: text(input.database) } : {}),
      ...(text(input.schema) ? { schema: text(input.schema) } : {}),
      ...(text(input.sql) ? { sql: text(input.sql) } : {}),
      ...(text(input.selection) ? { selection: text(input.selection) } : {}),
    };
    return Object.keys(context).length ? context : undefined;
  }

  /** 把对话上下文转换为会话文件中的连接元信息。 */
  private connectionOf(context: AssistantContext): ConversationConnection {
    return {
      ...(context.connectionId ? { id: context.connectionId } : {}),
      ...(context.name ? { name: context.name } : {}),
      ...(context.type ? { type: context.type } : {}),
      ...(context.database ? { database: context.database } : {}),
      ...(context.schema ? { schema: context.schema } : {}),
    };
  }

  /** 构造一条待持久化的消息。 */
  private message(role: ConversationMessage['role'], content: string, tools?: string[]): ConversationMessage {
    return {
      id: randomBytes(8).toString('hex'),
      role,
      content,
      createdAt: Date.now(),
      ...(tools?.length ? { tools: [...new Set(tools)] } : {}),
    };
  }
}
