import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { ConnectionService } from './services/connections';
import { ConnectionAdminService } from './services/connectionAdmin';
import { QueryService } from './services/query';
import { SettingsService } from './services/settings';
import { SavedQueryService, type SavedQuery } from './services/savedQueries';
import { HistoryService } from './services/history';
import { GridService } from './services/grid';
import { ConnectionTransferService } from './services/connectionTransfer';
import { TableAdminService } from './services/tableAdmin';
import { DashboardService } from './services/dashboard';
import { ERDiagramService } from './services/erDiagram';
import { ExportResultsService } from './services/exportResults';
import { McpStatusService } from './services/mcpStatus';
import { AiActivityService } from './services/aiActivity';
import { AssistantAgentService } from './services/assistantAgent';
import { AssistantService } from './services/assistant';
import { ConversationService } from './services/conversations';
import { recordToolActivity } from './services/toolActivity';
import { executeTool } from './tools';
import { Logger } from './core/utils/Logger';
import { ensurePrivateDir, sqlensConfigDir } from './core/utils/configDir';
import { loadSharedConnections, saveSharedConnections } from './core/connection/SharedConnectionFile';

const HOST = '127.0.0.1';
const MAX_BODY = 1.5 * 1024 * 1024;
/** 导出请求携带完整结果集，单独放宽请求体上限。 */
const EXPORT_MAX_BODY = 64 * 1024 * 1024;

const token = process.env.SQLENS_DAEMON_TOKEN || randomBytes(24).toString('hex');
const settings = new SettingsService();
const connections = new ConnectionService(settings);
const connectionAdmin = new ConnectionAdminService(
  undefined,
  async id => connections.disconnect(id),
);
const queries = new QueryService(connections);
const savedQueries = new SavedQueryService();
const history = new HistoryService();
const grid = new GridService(connections, settings);
const tableAdmin = new TableAdminService(connections);
const dashboards = new DashboardService();
const erDiagram = new ERDiagramService(connections);
const exportResults = new ExportResultsService();
const mcpStatus = new McpStatusService(settings);
const aiActivity = new AiActivityService();
const assistantAgent = new AssistantAgentService();
const conversations = new ConversationService();
const assistant = new AssistantService({
  agent: assistantAgent,
  conversations,
  aiActivity,
  tools: { connections, queries, settings },
});
const connectionTransfer = new ConnectionTransferService({
  load: loadSharedConnections,
  save: saveSharedConnections,
});
const logger = Logger.getInstance();

// 清理旧版本页面初始化时自动落盘的空会话，避免历史列表长期堆积「新会话」。
const removedEmptyConversations = conversations.removeDefaultEmpty();
if (removedEmptyConversations > 0) {
  logger.logInfo(`[conversations] 启动清理默认空会话 ${removedEmptyConversations} 个`);
}

// daemon 启动时先建好插件配置目录并收紧权限，保证首次配置模型前目录已存在。
ensurePrivateDir(sqlensConfigDir());

/**
 * 从请求头解析发起调用的客户端名称。
 *
 * novadesk 工具钩子会把 agent 名称写入 x-sqlens-client；原生 MCP 端点没有
 * 该头时回退为 MCP，保证活动列表始终有可读来源。
 */
function clientOf(req: http.IncomingMessage): string {
  const value = req.headers['x-sqlens-client'];
  const text = Array.isArray(value) ? value[0] : value;
  return String(text || '').trim() || 'MCP';
}

/** 读取并解析 JSON 请求体，超过指定上限时拒绝。 */
async function readJson(
  req: http.IncomingMessage,
  limit = MAX_BODY,
): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) {
      throw new Error('Request body is too large');
    }
    chunks.push(chunk as Buffer);
  }
  if (!chunks.length) { return {}; }
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    throw new Error('Request body must be JSON');
  }
}

/** 统一发送 JSON 响应。 */
function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
  });
  res.end(payload);
}

/** 校验 daemon 令牌，只接受带正确令牌的本机请求。 */
function authorized(req: http.IncomingMessage): boolean {
  const header = req.headers['x-sqlens-daemon-token'];
  const bearer = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  return header === token || bearer === token;
}

/**
 * 路由分发。
 *
 * 路径保持扁平，便于宿主代理直接透传；所有写操作都在本机回环地址上执行。
 */
async function handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  if (!authorized(req)) {
    sendJson(res, 401, { error: 'Unauthorized' });
    return;
  }

  const url = new URL(req.url || '/', `http://${HOST}`);
  const path = url.pathname;
  const method = req.method || 'GET';

  if (method === 'GET' && path === '/health') {
    sendJson(res, 200, { ok: true, pid: process.pid });
    return;
  }

  if (method === 'GET' && path === '/assistant/config') {
    // 只下发启用状态与模型列表，网关密钥始终留在 daemon 进程内。
    sendJson(res, 200, assistantAgent.getConfig());
    return;
  }

  if (method === 'GET' && path === '/assistant/conversations') {
    const offset = Number(url.searchParams.get('offset') || 0);
    const limit = Number(url.searchParams.get('limit') || 50);
    sendJson(res, 200, conversations.list(offset, limit));
    return;
  }

  if (method === 'POST' && path === '/assistant/conversations') {
    const body = await readJson(req);
    sendJson(res, 200, { conversation: conversations.create(body as never) });
    return;
  }

  if (method === 'DELETE' && path === '/assistant/conversations') {
    // 清空全部会话，返回实际删除数量，便于页面提示。
    sendJson(res, 200, { ok: true, removed: conversations.clear() });
    return;
  }

  const conversationMatch = /^\/assistant\/conversations\/([^/]+)$/.exec(path);
  if (conversationMatch) {
    const id = decodeURIComponent(conversationMatch[1]);
    if (method === 'GET') {
      const conversation = conversations.get(id);
      if (!conversation) {
        sendJson(res, 404, { error: 'Conversation not found' });
        return;
      }
      sendJson(res, 200, { conversation });
      return;
    }
    if (method === 'PUT') {
      const body = await readJson(req);
      const conversation = conversations.update(id, body as never);
      if (!conversation) {
        sendJson(res, 404, { error: 'Conversation not found' });
        return;
      }
      sendJson(res, 200, { conversation });
      return;
    }
    if (method === 'DELETE') {
      if (!conversations.remove(id)) {
        sendJson(res, 404, { error: 'Conversation not found' });
        return;
      }
      sendJson(res, 200, { ok: true });
      return;
    }
  }

  if (method === 'POST' && path === '/assistant/chat') {
    const body = await readJson(req);
    // 对话服务自行写出 SSE 响应头并结束响应，这里不再经过 sendJson。
    await assistant.stream(body as never, req, res);
    return;
  }

  if (method === 'GET' && path === '/connections') {
    sendJson(res, 200, { connections: connections.list(), activeId: connections.getActiveId() });
    return;
  }

  if (method === 'POST' && path === '/connections') {
    const body = await readJson(req);
    const connection = await connectionAdmin.create(body);
    sendJson(res, 200, { connection });
    return;
  }

  if (method === 'POST' && path === '/connections/test') {
    const body = await readJson(req);
    const id = typeof body.id === 'string' && body.id.trim() ? body.id.trim() : undefined;
    const result = await connectionAdmin.test(body, id);
    sendJson(res, 200, result);
    return;
  }

  if (method === 'GET' && path === '/connections/export') {
    const ids = (url.searchParams.get('ids') || '')
      .split(',')
      .map(item => item.trim())
      .filter(Boolean);
    const includePasswords = url.searchParams.get('includePasswords') === 'true';
    sendJson(res, 200, connectionTransfer.exportConnections(ids, includePasswords));
    return;
  }

  if (method === 'POST' && path === '/connections/import/preview') {
    const body = await readJson(req);
    sendJson(res, 200, connectionTransfer.previewImport(String(body.text ?? '')));
    return;
  }

  if (method === 'POST' && path === '/connections/import') {
    const body = await readJson(req);
    const picks = Array.isArray(body.picks)
      ? body.picks
        .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
        .map(item => ({
          index: Number(item.index),
          name: typeof item.name === 'string' ? item.name : undefined,
          group: typeof item.group === 'string' ? item.group : undefined,
        }))
        .filter(item => Number.isInteger(item.index) && item.index >= 0)
      : [];
    const count = connectionTransfer.commitImport(String(body.text ?? ''), picks);
    sendJson(res, 200, { count });
    return;
  }

  const connectionIdMatch = /^\/connections\/([^/]+)$/.exec(path);
  if (connectionIdMatch) {
    const id = decodeURIComponent(connectionIdMatch[1]);
    if (method === 'GET') {
      sendJson(res, 200, { connection: connectionAdmin.get(id) });
      return;
    }
    if (method === 'PUT') {
      const body = await readJson(req);
      const connection = await connectionAdmin.update(id, body);
      sendJson(res, 200, { connection });
      return;
    }
    if (method === 'DELETE') {
      await connectionAdmin.remove(id);
      sendJson(res, 200, { ok: true });
      return;
    }
  }

  const connectionUriMatch = /^\/connections\/([^/]+)\/uri$/.exec(path);
  if (method === 'GET' && connectionUriMatch) {
    const id = decodeURIComponent(connectionUriMatch[1]);
    const uri = connectionTransfer.connectionUri(
      id,
      url.searchParams.get('includePassword') === 'true',
      url.searchParams.get('includeSsh') === 'true',
    );
    sendJson(res, 200, { uri });
    return;
  }

  if (method === 'GET' && path === '/saved-queries') {
    const groups = await savedQueries.list();
    const connectionList = connections.list();
    const connectionNames = new Map(connectionList.map(item => [item.id, item.name]));
    const connectionOrder = new Map(connectionList.map((item, index) => [item.id, index]));
    const ordered = groups
      .map(group => ({
        connectionId: group.connectionId,
        connectionName: connectionNames.get(group.connectionId) || group.connectionId,
        queries: group.queries,
      }))
      .sort((left, right) =>
        (connectionOrder.get(left.connectionId) ?? Number.MAX_SAFE_INTEGER)
        - (connectionOrder.get(right.connectionId) ?? Number.MAX_SAFE_INTEGER));
    sendJson(res, 200, {
      root: savedQueries.getRoot(),
      groups: ordered,
    });
    return;
  }

  if (method === 'GET' && path === '/dashboards') {
    sendJson(res, 200, { dashboards: dashboards.list() });
    return;
  }

  if (method === 'POST' && path === '/dashboards') {
    const body = await readJson(req);
    sendJson(res, 200, { dashboard: dashboards.create(body.name) });
    return;
  }

  const dashboardWidgetsMatch = /^\/dashboards\/([^/]+)\/widgets$/.exec(path);
  if (method === 'POST' && dashboardWidgetsMatch) {
    const id = decodeURIComponent(dashboardWidgetsMatch[1]);
    const body = await readJson(req);
    const dashboard = dashboards.addWidget(id, body);
    if (!dashboard) {
      sendJson(res, 404, { error: 'Dashboard not found' });
      return;
    }
    sendJson(res, 200, { dashboard });
    return;
  }

  const dashboardWidgetMatch = /^\/dashboards\/([^/]+)\/widgets\/([^/]+)$/.exec(path);
  if (method === 'DELETE' && dashboardWidgetMatch) {
    const id = decodeURIComponent(dashboardWidgetMatch[1]);
    const widgetId = decodeURIComponent(dashboardWidgetMatch[2]);
    const dashboard = dashboards.removeWidget(id, widgetId);
    if (!dashboard) {
      sendJson(res, 404, { error: 'Dashboard not found' });
      return;
    }
    sendJson(res, 200, { dashboard });
    return;
  }

  const dashboardMatch = /^\/dashboards\/([^/]+)$/.exec(path);
  if (method === 'DELETE' && dashboardMatch) {
    const id = decodeURIComponent(dashboardMatch[1]);
    if (!dashboards.remove(id)) {
      sendJson(res, 404, { error: 'Dashboard not found' });
      return;
    }
    sendJson(res, 200, { ok: true });
    return;
  }

  if (method === 'POST' && path === '/saved-queries') {
    const body = await readJson(req);
    const connectionId = String(body.connectionId ?? '').trim();
    if (!connectionId) {
      throw new Error('connectionId is required');
    }
    const connectionName = String(body.connectionName ?? '').trim()
      || connections.list().find(item => item.id === connectionId)?.name
      || connectionId;
    const query = await savedQueries.create(
      connectionId,
      connectionName,
      String(body.name ?? ''),
      String(body.sql ?? ''),
    );
    sendJson(res, 200, { query });
    return;
  }

  const savedQueryMatch = /^\/saved-queries\/([^/]+)\/([^/]+)$/.exec(path);
  if (savedQueryMatch) {
    const connectionId = decodeURIComponent(savedQueryMatch[1]);
    const name = decodeURIComponent(savedQueryMatch[2]);
    if (method === 'PATCH') {
      const body = await readJson(req);
      let query: SavedQuery | undefined;
      let currentName = name;
      const nextName = typeof body.name === 'string' ? body.name.trim() : '';
      if (nextName) {
        query = await savedQueries.rename(connectionId, currentName, nextName);
        currentName = query.name;
      }
      if (typeof body.sql === 'string') {
        query = await savedQueries.update(connectionId, currentName, body.sql);
      }
      if (!query) {
        query = await savedQueries.read(connectionId, currentName);
      }
      sendJson(res, 200, { query });
      return;
    }
    if (method === 'DELETE') {
      await savedQueries.remove(connectionId, name);
      sendJson(res, 200, { ok: true });
      return;
    }
  }

  const tableRef = (id: string, body: Record<string, unknown>) => ({
    connectionId: typeof body.connectionId === 'string' ? body.connectionId : id,
    table: String(body.table ?? ''),
    schema: typeof body.schema === 'string' && body.schema ? body.schema : undefined,
  });

  const tableDdlMatch = /^\/connections\/([^/]+)\/tables\/ddl$/.exec(path);
  if (method === 'GET' && tableDdlMatch) {
    const id = decodeURIComponent(tableDdlMatch[1]);
    const table = url.searchParams.get('table');
    if (!table) { throw new Error('table is required'); }
    // DDL 只读，直接复用表运维服务；Redis、Mongo 等无 DDL 概念时由服务端拒绝。
    sendJson(res, 200, await tableAdmin.ddl({
      connectionId: id,
      table,
      schema: url.searchParams.get('schema') || undefined,
    }));
    return;
  }

  const tableStructureMatch = /^\/connections\/([^/]+)\/tables\/structure$/.exec(path);
  if (method === 'GET' && tableStructureMatch) {
    const id = decodeURIComponent(tableStructureMatch[1]);
    const table = url.searchParams.get('table');
    if (!table) { throw new Error('table is required'); }
    const schema = url.searchParams.get('schema') || undefined;
    const entry = connections.getDriver(id);
    // 结构与 DDL 合并返回，页面打开一次弹窗即可展示完整信息。
    const [columns, indexes, foreignKeys] = await Promise.all([
      entry.driver.getColumns(table, schema),
      entry.driver.getIndexes(table, schema).catch(() => []),
      entry.driver.getForeignKeys(table, schema).catch(() => []),
    ]);
    const ddl = await tableAdmin
      .ddl({ connectionId: id, table, schema })
      .then(result => result.ddl)
      .catch(() => '');
    sendJson(res, 200, { table, schema, columns, indexes, foreignKeys, ddl });
    return;
  }

  const tableExportMatch = /^\/connections\/([^/]+)\/tables\/export$/.exec(path);
  if (method === 'GET' && tableExportMatch) {
    const id = decodeURIComponent(tableExportMatch[1]);
    const table = url.searchParams.get('table');
    if (!table) { throw new Error('table is required'); }
    // 整表导出不追加 LIMIT，由页面负责序列化与下载。
    sendJson(res, 200, await tableAdmin.exportTable({
      connectionId: id,
      table,
      schema: url.searchParams.get('schema') || undefined,
    }));
    return;
  }

  const erDiagramMatch = /^\/connections\/([^/]+)\/er-diagram$/.exec(path);
  if (method === 'GET' && erDiagramMatch) {
    const id = decodeURIComponent(erDiagramMatch[1]);
    // ER 图需要逐表读取列与外键，耗时随表数量增长；页面收到 ready 后才发起。
    sendJson(res, 200, await erDiagram.load(id, url.searchParams.get('schema') || undefined));
    return;
  }

  const tableActionMatch = /^\/connections\/([^/]+)\/tables\/(truncate|drop|rename|copy|create|test-data|import)$/.exec(path);
  if (method === 'POST' && tableActionMatch) {
    const id = decodeURIComponent(tableActionMatch[1]);
    const action = tableActionMatch[2];
    const body = await readJson(req);
    if (action === 'create') {
      sendJson(res, 200, await tableAdmin.createTable({
        connectionId: id,
        table: String(body.table ?? ''),
        schema: typeof body.schema === 'string' && body.schema ? body.schema : undefined,
        comment: typeof body.comment === 'string' && body.comment ? body.comment : undefined,
        columns: Array.isArray(body.columns) ? body.columns as never : [],
      }));
      return;
    }
    if (action === 'test-data') {
      sendJson(res, 200, await tableAdmin.generateTestData({
        ...tableRef(id, body),
        rowCount: Number(body.rowCount),
      }));
      return;
    }
    if (action === 'import') {
      sendJson(res, 200, await tableAdmin.importData({
        ...tableRef(id, body),
        rows: Array.isArray(body.rows) ? body.rows as Record<string, unknown>[] : [],
      }));
      return;
    }
    if (action === 'rename' || action === 'copy') {
      sendJson(res, 200, await tableAdmin[action]({
        ...tableRef(id, body),
        newName: String(body.newName ?? ''),
      }));
      return;
    }
    sendJson(res, 200, await tableAdmin[action](tableRef(id, body)));
    return;
  }

  const createDatabaseMatch = /^\/connections\/([^/]+)\/databases$/.exec(path);
  if (method === 'POST' && createDatabaseMatch) {
    const id = decodeURIComponent(createDatabaseMatch[1]);
    const body = await readJson(req);
    sendJson(res, 200, await tableAdmin.createDatabase({
      connectionId: id,
      database: String(body.database ?? ''),
    }));
    return;
  }

  const redisKeysMatch = /^\/connections\/([^/]+)\/keys$/.exec(path);
  if (method === 'GET' && redisKeysMatch) {
    const id = decodeURIComponent(redisKeysMatch[1]);
    const entry = connections.getDriver(id);
    if (entry.driver.driverType !== 'redis') {
      throw new Error('Key 浏览仅支持 Redis 连接');
    }
    const redis = entry.driver as unknown as {
      getKeyList(group: string, page?: number, pageSize?: number, filter?: string): Promise<{
        result: { columns: unknown[]; rows: unknown[][] };
        hasMore: boolean;
      }>;
      getEntryList(type: string, key: string, page?: number, pageSize?: number): Promise<{
        result: { columns: unknown[]; rows: unknown[][] };
        hasMore: boolean;
      }>;
    };
    const key = url.searchParams.get('key');
    if (key) {
      const type = url.searchParams.get('type') || 'string';
      const page = Math.max(0, Number(url.searchParams.get('page') || 0));
      sendJson(res, 200, await redis.getEntryList(type, key, page, 100));
      return;
    }
    const group = url.searchParams.get('group') || 'Strings';
    const page = Math.max(0, Number(url.searchParams.get('page') || 0));
    sendJson(res, 200, await redis.getKeyList(group, page, 100, url.searchParams.get('filter') || undefined));
    return;
  }

  const connectMatch = /^\/connections\/([^/]+)\/(connect|disconnect|activate|databases|database|schemas|tables|columns)$/.exec(path);
  if (connectMatch) {
    const id = decodeURIComponent(connectMatch[1]);
    const action = connectMatch[2];
    if (method === 'POST' && action === 'connect') {
      sendJson(res, 200, await connections.connect(id));
      return;
    }
    if (method === 'POST' && action === 'disconnect') {
      await connections.disconnect(id);
      sendJson(res, 200, { ok: true });
      return;
    }
    if (method === 'POST' && action === 'activate') {
      // 页面缓存的连接状态可能已过期，activate 内部会按驱动真实状态决定是否重连。
      await connections.activate(id);
      sendJson(res, 200, { ok: true, activeId: id });
      return;
    }
    if (method === 'POST' && action === 'database') {
      const body = await readJson(req);
      const database = String(body.database ?? '').trim();
      if (!database) { throw new Error('database is required'); }
      sendJson(res, 200, await connections.useDatabase(id, database));
      return;
    }
    if (method === 'GET' && action === 'databases') {
      sendJson(res, 200, { databases: await connections.listDatabases(id) });
      return;
    }
    if (method === 'GET' && action === 'schemas') {
      sendJson(res, 200, { schemas: await connections.listSchemas(id, url.searchParams.get('database') || undefined) });
      return;
    }
    if (method === 'GET' && action === 'tables') {
      sendJson(res, 200, { tables: await connections.listTables(id, url.searchParams.get('schema') || undefined) });
      return;
    }
    if (method === 'GET' && action === 'columns') {
      const table = url.searchParams.get('table');
      if (!table) { throw new Error('table is required'); }
      sendJson(res, 200, {
        columns: await connections.listColumns(id, table, url.searchParams.get('schema') || undefined),
      });
      return;
    }
  }

  if (method === 'POST' && path === '/query') {
    const body = await readJson(req);
    const result = await queries.run(
      typeof body.connectionId === 'string' ? body.connectionId : undefined,
      String(body.sql ?? ''),
      {
        maxRows: typeof body.maxRows === 'number' ? body.maxRows : settings.get().maxRows,
        timeoutMs: settings.get().timeoutMs,
        page: typeof body.page === 'number' ? body.page : undefined,
        pageSize: typeof body.pageSize === 'number' ? body.pageSize : undefined,
        filters: {
          sortStates: Array.isArray(body.sortStates) ? body.sortStates : undefined,
          whereFilter: typeof body.whereFilter === 'string' ? body.whereFilter : undefined,
          columnFilters: Array.isArray(body.columnFilters) ? body.columnFilters : undefined,
          columns: Array.isArray(body.columns) ? body.columns : undefined,
        },
      },
    );
    sendJson(res, 200, { result });
    return;
  }

  if (method === 'POST' && path === '/query/count') {
    const body = await readJson(req);
    const count = await queries.count(
      typeof body.connectionId === 'string' ? body.connectionId : undefined,
      String(body.sql ?? ''),
      {
        sortStates: Array.isArray(body.sortStates) ? body.sortStates : undefined,
        whereFilter: typeof body.whereFilter === 'string' ? body.whereFilter : undefined,
        columnFilters: Array.isArray(body.columnFilters) ? body.columnFilters : undefined,
        columns: Array.isArray(body.columns) ? body.columns : undefined,
      },
    );
    sendJson(res, 200, count);
    return;
  }

  if (method === 'POST' && path === '/explain') {
    const body = await readJson(req);
    const explain = await queries.explain(
      typeof body.connectionId === 'string' ? body.connectionId : undefined,
      String(body.sql ?? ''),
      { timeoutMs: settings.get().timeoutMs },
    );
    sendJson(res, 200, explain);
    return;
  }

  const executeMatch = /^\/connections\/([^/]+)\/execute$/.exec(path);
  if (method === 'POST' && executeMatch) {
    const id = decodeURIComponent(executeMatch[1]);
    const body = await readJson(req);
    // 结构编辑一次生成多条 DDL，按顺序执行并返回全部结果。
    const results = await queries.runMultiple(
      id,
      String(body.sql ?? ''),
      {
        maxRows: typeof body.maxRows === 'number' ? body.maxRows : settings.get().maxRows,
        timeoutMs: settings.get().timeoutMs,
      },
    );
    sendJson(res, 200, { results });
    return;
  }

  if (method === 'POST' && path === '/grid/preview') {
    const body = await readJson(req);
    sendJson(res, 200, grid.preview(body as never));
    return;
  }

  if (method === 'POST' && path === '/grid/page') {
    const body = await readJson(req);
    sendJson(res, 200, await grid.page(body as never));
    return;
  }

  if (method === 'POST' && path === '/grid/count') {
    const body = await readJson(req);
    sendJson(res, 200, await grid.count(body as never));
    return;
  }

  if (method === 'POST' && path === '/grid/copy') {
    const body = await readJson(req);
    sendJson(res, 200, await grid.copy(body as never));
    return;
  }

  if (method === 'POST' && path === '/grid/apply') {
    const body = await readJson(req);
    sendJson(res, 200, await grid.apply(body as never));
    return;
  }

  if (method === 'POST' && path === '/export/results') {
    // 结果导出由 daemon 直接写盘：WKWebView 可能静默丢弃页面侧的下载，
    // 只有服务端写入成功后才能向用户提示导出完成。
    const body = await readJson(req, EXPORT_MAX_BODY);
    sendJson(res, 200, { export: exportResults.save(body) });
    return;
  }

  if (method === 'POST' && path === '/cancel') {
    const body = await readJson(req);
    await queries.cancel(typeof body.connectionId === 'string' ? body.connectionId : undefined);
    sendJson(res, 200, { ok: true });
    return;
  }

  const toolMatch = /^\/tool\/([^/]+)$/.exec(path);
  if (method === 'POST' && toolMatch) {
    const body = await readJson(req);
    const name = decodeURIComponent(toolMatch[1]);
    const client = clientOf(req);
    const startedAt = Date.now();
    let output: unknown;
    try {
      output = await executeTool(name, body as Record<string, unknown>, { connections, queries, settings });
    } catch (error) {
      // 失败调用同样进入活动列表，用户才能看到被策略拦截的请求。
      recordToolActivity({
        connections,
        aiActivity,
        name,
        args: body as Record<string, unknown>,
        client,
        startedAt,
        error,
      });
      throw error;
    }
    recordToolActivity({
      connections,
      aiActivity,
      name,
      args: body as Record<string, unknown>,
      client,
      startedAt,
      output,
    });
    sendJson(res, 200, output);
    return;
  }

  if (method === 'GET' && path === '/ai-activity') {
    sendJson(res, 200, aiActivity.snapshot());
    return;
  }

  if (method === 'DELETE' && path === '/ai-activity') {
    aiActivity.clear();
    sendJson(res, 200, { ok: true });
    return;
  }

  if (method === 'GET' && path === '/ai-activity/stream') {
    // 页面订阅活动变化；首帧先回放当前快照，避免打开页签时列表为空。
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    const send = (snapshot: unknown) => {
      if (res.destroyed || res.writableEnded) { return; }
      try { res.write(`data: ${JSON.stringify(snapshot)}\n\n`); } catch { /* 页面已关闭 */ }
    };
    send(aiActivity.snapshot());
    const off = aiActivity.onDidChange(send);
    const timer = setInterval(() => {
      if (!res.destroyed && !res.writableEnded) { res.write(': ping\n\n'); }
    }, 15_000);
    const cleanup = () => {
      clearInterval(timer);
      off();
    };
    req.on('close', cleanup);
    res.on('close', cleanup);
    return;
  }

  if (method === 'GET' && path === '/settings') {
    sendJson(res, 200, settings.get());
    return;
  }

  if (method === 'GET' && path === '/mcp/status') {
    // 令牌在服务层脱敏，页面只拿到状态与末四位。
    const status = mcpStatus.getStatus();
    logger.logInfo(`MCP 状态查询：${status.toolCount} 个工具，${status.writeMode}`);
    sendJson(res, 200, status);
    return;
  }

  if (method === 'GET' && path === '/mcp/config') {
    // 仅响应显式复制请求，返回完整 bearer 令牌供客户端配置使用。
    logger.logInfo('生成 MCP 客户端配置');
    sendJson(res, 200, mcpStatus.getConfig());
    return;
  }

  if (method === 'GET' && path === '/history') {
    sendJson(res, 200, { history: history.list() });
    return;
  }

  if (method === 'POST' && path === '/history') {
    const body = await readJson(req);
    sendJson(res, 200, { history: history.add(body) });
    return;
  }

  if (method === 'PUT' && path === '/history') {
    const body = await readJson(req);
    const items = Array.isArray(body.history) ? body.history : [];
    sendJson(res, 200, { history: history.replace(items) });
    return;
  }

  if (method === 'DELETE' && path === '/history') {
    history.clear();
    sendJson(res, 200, { ok: true });
    return;
  }

  const historyIdMatch = /^\/history\/([^/]+)$/.exec(path);
  if (method === 'DELETE' && historyIdMatch) {
    const id = decodeURIComponent(historyIdMatch[1]);
    sendJson(res, 200, { history: history.remove(id) });
    return;
  }

  if (method === 'PUT' && path === '/settings') {
    const body = await readJson(req);
    const next = settings.save(body);
    // 已打开的 Redis、ClickHouse 连接需要立即应用新的预览参数。
    connections.applySettings();
    sendJson(res, 200, { settings: next });
    return;
  }

  if (method === 'GET' && path === '/logs/stream') {
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    const send = (entry: unknown) => {
      if (res.destroyed || res.writableEnded) { return; }
      try { res.write(`data: ${JSON.stringify(entry)}\n\n`); } catch { /* 页面已关闭 */ }
    };
    for (const entry of logger.getLogs().slice(0, 50).reverse()) { send(entry); }
    const off = logger.onDidAddLog(send);
    const timer = setInterval(() => {
      if (!res.destroyed && !res.writableEnded) { res.write(': ping\n\n'); }
    }, 15_000);
    const cleanup = () => {
      clearInterval(timer);
      off();
    };
    req.on('close', cleanup);
    res.on('close', cleanup);
    return;
  }

  if (method === 'GET' && path === '/logs') {
    sendJson(res, 200, { logs: logger.getLogs().slice(0, 200) });
    return;
  }

  if (method === 'DELETE' && path === '/logs') {
    logger.clear();
    sendJson(res, 200, { ok: true });
    return;
  }

  sendJson(res, 404, { error: `Unknown route: ${method} ${path}` });
}

const server = http.createServer((req, res) => {
  handle(req, res).catch(error => {
    const message = error instanceof Error ? error.message : String(error);
    logger.logError('Daemon request failed', error);
    if (!res.headersSent) {
      sendJson(res, 500, { error: message });
    } else {
      res.end();
    }
  });
});

const requestedPort = Number(process.env.SQLENS_DAEMON_PORT || 0);
server.listen(Number.isFinite(requestedPort) ? requestedPort : 0, HOST, () => {
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  process.stdout.write(`${JSON.stringify({ event: 'ready', port, token })}\n`);
});

/** 关闭连接与进程，宿主退出或收到信号时调用。 */
async function shutdown(): Promise<void> {
  await connections.closeAll().catch(() => undefined);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref();
}

process.on('SIGTERM', () => { void shutdown(); });
process.on('SIGINT', () => { void shutdown(); });
process.stdin.on('end', () => { void shutdown(); });
process.stdin.resume();
