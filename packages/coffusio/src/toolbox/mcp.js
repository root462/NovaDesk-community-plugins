'use strict';
const path = require('node:path');
const fs = require('node:fs');
const { ToolboxEngine } = require('./engine');
const { TOOLS, validate } = require('./registry');
const { relayFromEnvironment } = require('./relay');
const WORKFLOW_SCHEMA = TOOLS.find(tool => tool.name === 'run_workflow').inputSchema;
const EXTRA = [
  { name: 'start_workflow', title: '启动自动任务', description: 'Start a bounded web/API, binary-analysis or reviewed custom sequence asynchronously. Poll task_status; provide missing URL/file with resume_task. Network scope and IDA opt-ins still apply.', inputSchema: WORKFLOW_SCHEMA },
  { name: 'plan_workflow', title: '预览任务步骤', description: 'Preview exact bounded stages before starting. This performs no network or file analysis.', inputSchema: WORKFLOW_SCHEMA },
  { name: 'list_workflows', title: '列出工作流', description: 'List built-in workflow modes and scope limits.', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'task_status', title: '查看任务', description: 'Return task state, actual results, events and persisted report paths.', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false } },
  { name: 'list_tasks', title: '列出任务', description: 'List in-memory workflow task summaries. Results and events are returned by task_status.', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'cancel_task', title: '停止任务', description: 'Cancel an active task; already captured evidence is retained.', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false } },
  { name: 'pause_task', title: '暂停任务', description: 'Request a cooperative pause between workflow stages. The current stage may finish before pausing.', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false } },
  { name: 'resume_task', title: '恢复任务', description: 'Resume a paused workflow, or provide the missing URL/file for a needs-input task. Paused workflows resume at the next stage.', inputSchema: { type: 'object', properties: { id: { type: 'string' }, patch: { type: 'object', properties: { url: { type: 'string' }, file: { type: 'string' }, maxPages: { type: 'integer' }, parameter: { type: 'string' }, paths: { type: 'array', items: { type: 'string' } }, ports: { type: 'array', items: { type: 'string' } }, timeoutMs: { type: 'integer' } }, additionalProperties: false } }, required: ['id'], additionalProperties: false } },
];

function workflowCatalog() {
  return [
    { mode: 'web', description: 'Bounded inspection, port reachability, same-origin crawl, path discovery and optional parameter check.', required: ['url'], limits: { pages: 12, exactHostAllowlist: true, redirectsFollowed: false } },
    { mode: 'api', description: 'Bounded API-oriented inspection and path discovery; no arbitrary HTTP method or shell execution.', required: ['url'], limits: { exactHostAllowlist: true, privateNetworkOptIn: true } },
    { mode: 'reverse', description: 'Analyze one workspace-contained binary; optional IDA MCP loopback connection.', required: ['file'], limits: { fileSize: '64 MiB', sourceFilesModified: false } },
    { mode: 'custom', description: 'Sequence up to 12 existing tools with cooperative pause/resume and per-step results.', required: ['steps'], limits: { arbitraryCommands: false, nestedWorkflows: false, relayCalls: false } },
  ];
}

function availableTools(engine) {
  const tools = [...engine.catalog().tools, ...EXTRA];
  if (engine.enableIda) return tools;
  return tools.map(tool => {
    if (!['run_workflow', 'start_workflow', 'plan_workflow'].includes(tool.name)) return tool;
    const properties = { ...(tool.inputSchema?.properties || {}) };
    delete properties.useIda; delete properties.idaUrl;
    return { ...tool, inputSchema: { ...tool.inputSchema, properties } };
  });
}

function createServer({ workspace, allowedHosts = [], allowPrivateNetwork = false, allowActiveMethods = false, enableIda = false, relay = null, input = process.stdin, output = process.stdout } = {}) {
  if (!workspace) throw new Error('workspace must be an explicit directory');
  const engine = new ToolboxEngine({ workspace, allowedHosts, allowPrivateNetwork, allowActiveMethods, enableIda, relay });
  const active = new Map(); let buffer = '';
  const send = message => output.write(JSON.stringify(message) + '\n');
  const error = (id, code, message) => send({ jsonrpc: '2.0', id, error: { code, message } });
  const result = (id, value) => send({ jsonrpc: '2.0', id, result: value });
  const skill = () => fs.readFileSync(path.join(__dirname, 'SKILL.md'), 'utf8');

  async function handle(message) {
    const { id, method, params = {} } = message || {};
    if (message?.jsonrpc !== '2.0' || typeof method !== 'string') return error(id ?? null, -32600, 'Invalid Request');
    if (!Object.hasOwn(message, 'id')) {
      if (method === 'notifications/cancelled' && active.has(params.requestId)) engine.cancel(active.get(params.requestId));
      return;
    }
    try {
      if (method === 'initialize') return result(id, {
        protocolVersion: ['2024-11-05', '2025-03-26', '2025-06-18'].includes(params.protocolVersion) ? params.protocolVersion : '2024-11-05',
        capabilities: { tools: {}, resources: {}, prompts: {} },
        serverInfo: { name: 'coffusio-coldcoffee-toolbox', version: '0.4.0' },
        instructions: 'Use tools only for user-authorized targets and files inside the configured workspace. Network targets require an exact --allow-host; private addresses require explicit --allow-private. State-changing HTTP methods require --allow-active. IDA is optional and limited to loopback port 13337. The optional model relay is hidden unless explicitly enabled and configured; relay completions are external and may be billable, so call them only when the user specifically asks. Read coffusio://toolbox/skill for workflows.',
      });
      if (method === 'ping') return result(id, {});
      if (method === 'tools/list') return result(id, { tools: availableTools(engine) });
      if (method === 'resources/list') return result(id, { resources: [
        { uri: 'coffusio://toolbox/skill', name: 'Coffusio Toolbox 工作流', mimeType: 'text/markdown' },
        { uri: 'coffusio://toolbox/catalog', name: '已启用的工具目录', mimeType: 'application/json' },
        { uri: 'coffusio://toolbox/network-policy', name: '网络与文件边界策略', mimeType: 'application/json' },
        { uri: 'coffusio://toolbox/workflows', name: 'Coffusio 工作流目录', mimeType: 'application/json' },
        { uri: 'coffusio://toolbox/tasks', name: '当前任务列表', mimeType: 'application/json' },
        ...(engine.relay ? [{ uri: 'coffusio://toolbox/relay', name: '可选模型中转状态', mimeType: 'application/json' }] : []),
      ] });
      if (method === 'resources/read') {
        if (params.uri === 'coffusio://toolbox/skill') return result(id, { contents: [{ uri: params.uri, mimeType: 'text/markdown', text: skill() }] });
        if (params.uri === 'coffusio://toolbox/catalog') return result(id, { contents: [{ uri: params.uri, mimeType: 'application/json', text: JSON.stringify(engine.catalog(), null, 2) }] });
        if (params.uri === 'coffusio://toolbox/network-policy') return result(id, { contents: [{ uri: params.uri, mimeType: 'application/json', text: JSON.stringify({
          workspace: engine.workspace,
          allowedHosts: [...engine.networkPolicy.allowedHosts].sort(),
          allowPrivateNetwork: engine.networkPolicy.allowPrivateNetwork,
          allowActiveMethods: engine.networkPolicy.allowActiveMethods,
          idaEnabled: Boolean(engine.enableIda),
          relayEnabled: Boolean(engine.relay),
          notes: 'Network targets must match allowedHosts exactly; private/reserved/loopback/link-local addresses are refused unless allowPrivateNetwork; GET/HEAD/OPTIONS only unless allowActiveMethods. All file reads and writes resolve inside workspace.',
        }, null, 2) }] });
        if (params.uri === 'coffusio://toolbox/workflows') return result(id, { contents: [{ uri: params.uri, mimeType: 'application/json', text: JSON.stringify(workflowCatalog(), null, 2) }] });
        if (params.uri === 'coffusio://toolbox/tasks') return result(id, { contents: [{ uri: params.uri, mimeType: 'application/json', text: JSON.stringify(engine.list(), null, 2) }] });
        if (params.uri === 'coffusio://toolbox/relay' && engine.relay) return result(id, { contents: [{ uri: params.uri, mimeType: 'application/json', text: JSON.stringify(engine.relay.status(), null, 2) }] });
        return error(id, -32602, 'Unknown resource');
      }
      if (method === 'prompts/list') return result(id, { prompts: [
        { name: 'coffusio-toolbox', description: 'Scoped reverse-engineering, defensive web testing and artifact workflows', arguments: [{ name: 'task', description: 'Task, authorized target or sample', required: true }] },
        { name: 'coffusio-workflow', description: 'Prepare a bounded workflow and review its plan before execution', arguments: [{ name: 'mode', description: 'web, api, reverse, or custom', required: true }, { name: 'task', description: 'Authorized target, workspace file or workflow goal', required: true }] },
        { name: 'coffusio-binary-triage', description: 'Summarize a sample statically before any patching', arguments: [{ name: 'file', description: 'Workspace file to triage', required: true }, { name: 'goal', description: 'What the caller wants to learn', required: false }] },
        { name: 'coffusio-network-triage', description: 'Bounded DNS/TCP/HTTP checks against an allowlisted host', arguments: [{ name: 'target', description: 'Host or URL inside the allowlist', required: true }, { name: 'goal', description: 'What the caller wants to verify', required: false }] },
        { name: 'coffusio-authorized-review', description: 'Defensive review of code, firmware or traffic the caller owns', arguments: [{ name: 'task', description: 'Scope, ownership and the question to answer', required: true }] },
      ] });
      if (method === 'prompts/get') {
        const task = String(params.arguments?.task || '');
        if (params.name === 'coffusio-toolbox') return result(id, { messages: [{ role: 'user', content: { type: 'text', text: skill() + '\n\n任务：\n' + task } }] });
        if (params.name === 'coffusio-binary-triage') return result(id, { messages: [{ role: 'user', content: { type: 'text', text: '目标文件：' + String(params.arguments?.file || '') + '\n目标：' + String(params.arguments?.goal || '了解结构与可验证行为') + '\n\n步骤：1) analyze_binary 取摘要；2) match_hash 对比调用方提供的候选哈希；3) search_bytes 定位关注字符串；4) 需要修改时只对副本 patch_bytes。所有文件操作限制在工作区内；不提供绕过授权、DRM、反作弊或凭据攻击的做法。先给出结论与证据，再提修改。' } }] });
        if (params.name === 'coffusio-network-triage') return result(id, { messages: [{ role: 'user', content: { type: 'text', text: '目标：' + String(params.arguments?.target || '') + '\n目标：' + String(params.arguments?.goal || '确认可达性与响应头') + '\n\n步骤：1) resolve_host；2) scan_ports 仅限关注端口；3) inspect_http 看状态码、头部与有限正文。目标必须精确匹配 --allow-host，私网需显式 --allow-private，状态变更方法需 --allow-active。越界就停下并说明。' } }] });
        if (params.name === 'coffusio-authorized-review') return result(id, { messages: [{ role: 'user', content: { type: 'text', text: skill() + '\n\n只做防御性审查：确认授权与范围，指出风险与修复建议，不给绕过授权、盗版、外挂或凭据攻击的操作步骤。\n\n任务：\n' + task } }] });
        if (params.name === 'coffusio-workflow') return result(id, { messages: [{ role: 'user', content: { type: 'text', text: '工作流模式：' + String(params.arguments?.mode || '') + '\n先调用 plan_workflow 预览步骤，再根据用户授权调用 start_workflow。网络目标必须精确匹配 --allow-host；不要扩大范围。缺少 URL 或文件时通过 resume_task 补充。自定义流程只能组合已有工具，不支持 shell 命令。\n\n任务：\n' + task } }] });
        return error(id, -32602, 'Unknown prompt');
      }
      if (method !== 'tools/call') return error(id, -32601, 'Method not found');
      const name = params.name, args = params.arguments || {}, tool = [...engine.catalog().tools, ...EXTRA].find(t => t.name === name);
      if (!tool) return error(id, -32602, 'Unknown tool');
      validate(args, tool.inputSchema);
      let payload;
      if (name === 'start_workflow') payload = engine.start('run_workflow', args);
      else if (name === 'plan_workflow') payload = engine.plan(args);
      else if (name === 'list_workflows') payload = workflowCatalog();
      else if (name === 'task_status') payload = engine.get(args.id);
      else if (name === 'list_tasks') payload = engine.list();
      else if (name === 'cancel_task') payload = engine.cancel(args.id);
      else if (name === 'pause_task') payload = engine.pause(args.id);
      else if (name === 'resume_task') payload = engine.resume(args.id, args.patch || {});
      else {
        const task = engine.start(name, args); active.set(id, task.id);
        const done = await engine.wait(task.id); active.delete(id);
        payload = { taskId: done.id, status: done.status, result: done.result, report: done.report, ...(done.error ? { error: done.error } : {}) };
      }
      return result(id, { content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }], isError: payload.status === 'failed' || Boolean(payload.error) });
    } catch (e) {
      active.delete(id);
      return result(id, { content: [{ type: 'text', text: e.message }], isError: true });
    }
  }

  input.setEncoding('utf8');
  input.on('data', chunk => {
    buffer += chunk;
    if (Buffer.byteLength(buffer) > 4 * 1024 * 1024) { error(null, -32700, 'Message exceeds 4 MiB'); buffer = ''; input.destroy(); return; }
    let end;
    while ((end = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, end).trim(); buffer = buffer.slice(end + 1); if (!line) continue;
      try { void handle(JSON.parse(line)); } catch { error(null, -32700, 'Parse error'); }
    }
  });
  return { engine, handle };
}

if (require.main === module) {
  try {
    const options = { allowedHosts: [] }; const argv = process.argv.slice(2);
    for (let i = 0; i < argv.length; i++) {
      const arg = argv[i];
      if (arg === '--workspace' && argv[i + 1]) options.workspace = path.resolve(argv[++i]);
      else if (arg === '--allow-host' && argv[i + 1]) options.allowedHosts.push(...argv[++i].split(',').map(host => host.trim()).filter(Boolean));
      else if (arg === '--allow-private') options.allowPrivateNetwork = true;
      else if (arg === '--allow-active') options.allowActiveMethods = true;
      else if (arg === '--enable-ida') options.enableIda = true;
      else if (arg === '--help') {
        process.stderr.write('Usage: node src/toolbox/mcp.js --workspace DIR [--allow-host HOST[,HOST...]] [--allow-private] [--allow-active] [--enable-ida]\nOptional relay config uses COFFUSIO_RELAY_ENABLED=1, COFFUSIO_RELAY_BASE_URL, COFFUSIO_RELAY_API_KEY, and COFFUSIO_RELAY_MODEL in the MCP process environment. Keep credentials in secure Settings, never in chat or command arguments.\n');
        process.exit(0);
      } else throw new Error(`Unknown or incomplete option: ${arg}`);
    }
    if (!options.workspace) throw new Error('--workspace is required; choose the exact directory the tools may read/write');
    options.relay = relayFromEnvironment(process.env, { allowedHosts: options.allowedHosts, allowPrivateNetwork: options.allowPrivateNetwork });
    createServer(options);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 2;
  }
}
module.exports = { createServer, availableTools, workflowCatalog, EXTRA };