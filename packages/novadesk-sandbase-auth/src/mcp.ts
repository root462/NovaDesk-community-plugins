import { SandBaseError } from './errors.ts';

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export interface McpOptions {
  baseUrl: string;
  apiKey: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  fetchImpl?: FetchLike;
}

const DEFAULT_MCP_TIMEOUT_MS = 180_000;

interface JsonRpcResponse {
  id?: number;
  jsonrpc?: string;
  result?: unknown;
  error?: { code?: number; message?: string };
}

interface McpToolResult {
  content?: Array<{ type?: string; text?: string }>;
  structuredContent?: unknown;
  isError?: boolean;
}

/**
 * 单次 JSON-RPC 调用。sessionId 可选：带 mcp-session-id 头时服务端才认会话。
 */
async function rpc(opts: McpOptions, method: string, params: Record<string, unknown>, sessionId?: string): Promise<JsonRpcResponse> {
  const fetchImpl = opts.fetchImpl ?? ((url: string, init: RequestInit) => fetch(url, init));
  const timeoutMs = opts.timeoutMs ?? DEFAULT_MCP_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  opts.signal?.addEventListener('abort', onAbort);
  try {
    const headers: Record<string, string> = {
      Authorization: 'Bearer ' + opts.apiKey,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    };
    if (sessionId) headers['mcp-session-id'] = sessionId;
    const res = await fetchImpl(opts.baseUrl + '/v1/mcp', {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    const text = await res.text();
    if (!res.ok) {
      throw new SandBaseError('http_' + res.status, 'SandBase MCP gateway returned HTTP ' + res.status + ': ' + text.slice(0, 500));
    }
    const payload = text.trim().replace(/^data:\s*/gm, '');
    const lastLine = payload.split('\n').filter((line) => line.trim().startsWith('{')).pop() ?? payload;
    const parsed = JSON.parse(lastLine) as JsonRpcResponse;
    if (parsed.error) {
      throw new SandBaseError('mcp_error', 'SandBase MCP gateway error (' + (parsed.error.code ?? '?') + '): ' + (parsed.error.message ?? ''));
    }
    return parsed;
  } catch (err) {
    if (err instanceof SandBaseError) throw err;
    if (opts.signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
      throw new SandBaseError('aborted', 'SandBase MCP call aborted: ' + method);
    }
    throw new SandBaseError('network', 'SandBase MCP call failed: ' + (err instanceof Error ? err.message : String(err)),
      'A handshake (initialize + mcp-session-id) is required for every /v1/mcp session.');
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener('abort', onAbort);
  }
}

/**
 * initialize 握手：拿 mcp-session-id。服务端要求会话内先 initialize 再 tools/call。
 */
async function initialize(opts: McpOptions): Promise<string> {
  const res = await rpc(opts, 'initialize', {
    protocolVersion: '2025-03-26',
    capabilities: {},
    clientInfo: { name: 'agent2api-sandbase-plugin', version: '0.1.0' },
  });
  const result = res.result as { protocolVersion?: string } | undefined;
  if (!result) {
    throw new SandBaseError('mcp_error', 'SandBase MCP initialize returned no result.');
  }
  return String((res as JsonRpcResponse & { sessionId?: string }).sessionId ?? '');
}

// 每个 API key 一个会话缓存；会话可能被服务端回收，失效时重新握手。
let cachedSession: { key: string; id: string } | null = null;

async function ensureSession(opts: McpOptions): Promise<string> {
  if (cachedSession && cachedSession.key === opts.apiKey) return cachedSession.id;
  const id = await initialize(opts);
  cachedSession = { key: opts.apiKey, id };
  return id;
}

/**
 * 带 initialize 握手的 tools/call。Session 失效（服务端回收）时重握手一次。
 */
export async function mcpCall(opts: McpOptions, tool: string, args: Record<string, unknown>): Promise<unknown> {
  const sessionId = await ensureSession(opts);
  let res: JsonRpcResponse;
  try {
    res = await rpc(opts, 'tools/call', { name: tool, arguments: args }, sessionId);
  } catch (err) {
    if (err instanceof SandBaseError && (err.code === 'http_404' || err.code === 'http_400' || err.code === 'mcp_error')) {
      // 会话可能被回收：重握手一次。
      cachedSession = null;
      const retrySession = await ensureSession(opts);
      res = await rpc(opts, 'tools/call', { name: tool, arguments: args }, retrySession);
    } else {
      throw err;
    }
  }
  const result = res.result as McpToolResult | undefined;
  if (result?.isError) {
    const text = Array.isArray(result.content) ? result.content.map((p) => p.text ?? '').join('') : '';
    throw new SandBaseError('tool_error', text || 'SandBase reported a tool error.');
  }
  if (result?.structuredContent !== undefined) return result.structuredContent;
  const text = Array.isArray(result?.content) ? result.content!.map((p) => p.text ?? '').join('') : '';
  if (!text) return result ?? {};
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

/**
 * sandbase_account：REST balance + MCP free_api_quota 合并。
 * 免费次数只在 MCP sandbase_account 里返回，REST /v1/account/balance 没有。
 */
export async function mcpAccount(opts: McpOptions): Promise<Record<string, unknown>> {
  const account = await mcpCall(opts, 'sandbase_account', {});
  return (account ?? {}) as Record<string, unknown>;
}
