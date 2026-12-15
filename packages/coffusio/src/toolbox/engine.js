'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const netTools = require('./network');
const binary = require('./binary');
const { IdaConnection } = require('./ida');
const { TOOLS, validate } = require('./registry');
const { abort, digest, asUrl, redact } = require('./common');
const TERMINAL = new Set(['completed', 'partial', 'failed', 'cancelled']);
const CUSTOM_WORKFLOW_TOOLS = new Set([
  'resolve_host', 'scan_ports', 'inspect_http', 'crawl_site', 'find_paths', 'fuzz_http', 'check_web',
  'analyze_binary', 'search_bytes', 'patch_bytes', 'diff_files', 'decode_text', 'match_hash',
]);
const RUN_WORKFLOW_TOOL = TOOLS.find(tool => tool.name === 'run_workflow');

class ToolboxEngine {
  constructor({ workspace, emit = () => {}, allowedHosts = [], allowPrivateNetwork = false, allowActiveMethods = false, enableIda = false, relay = null }) {
    this.workspace = path.resolve(workspace); fs.mkdirSync(this.workspace, { recursive: true });
    this.workspace = fs.realpathSync(this.workspace); this.emit = emit; this.tasks = new Map(); this.ida = new IdaConnection();
    this.networkPolicy = { allowedHosts: new Set(allowedHosts.map(netTools.normalizeHost)), allowPrivateNetwork: Boolean(allowPrivateNetwork), allowActiveMethods: Boolean(allowActiveMethods) };
    this.enableIda = Boolean(enableIda); this.relay = relay;
  }
  catalog() {
    const tools = TOOLS.filter(tool => (this.enableIda || !['ida_connect', 'ida_call'].includes(tool.name)) && (this.relay || !tool.name.startsWith('relay_')));
    return { version: '0.4.0', runtime: 'Node.js built-ins', tools };
  }
  idaArguments(args) {
    if (!this.enableIda) throw new Error('IDA MCP tools are disabled; restart with --enable-ida to opt in');
    const url = asUrl(args.url || 'http://127.0.0.1:13337/mcp');
    const host = netTools.normalizeHost(url.hostname);
    if (!['127.0.0.1', '::1', 'localhost'].includes(host) || Number(url.port || (url.protocol === 'https:' ? 443 : 80)) !== 13337) {
      throw new Error('IDA MCP is restricted to loopback port 13337');
    }
    return { ...args, url: url.href };
  }
  directory(relative) {
    const normalized = path.relative(this.workspace, path.resolve(this.workspace, relative));
    if (normalized === '..' || normalized.startsWith('..' + path.sep) || path.isAbsolute(normalized)) throw new Error('输出目录超出当前工作目录');
    let current = this.workspace;
    for (const part of normalized.split(path.sep).filter(Boolean)) {
      const next = path.join(current, part);
      try { fs.mkdirSync(next); } catch (error) { if (error.code !== 'EEXIST') throw error; }
      const real = fs.realpathSync(next), fromRoot = path.relative(this.workspace, real);
      if (fromRoot === '..' || fromRoot.startsWith('..' + path.sep) || path.isAbsolute(fromRoot) || !fs.statSync(real).isDirectory()) throw new Error('输出目录超出当前工作目录或不是目录');
      current = real;
    }
    return current;
  }
  file(value) {
    if (typeof value !== 'string' || !value) throw new Error('指定工作目录内的文件');
    const candidate = fs.realpathSync(path.resolve(this.workspace, value)); const relative = path.relative(this.workspace, candidate);
    if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) throw new Error('文件路径超出当前工作目录');
    const stat = fs.statSync(candidate); if (!stat.isFile() || stat.size > binary.MAX_FILE) throw new Error('选择 64 MiB 以内的普通文件');
    return candidate;
  }
  read(value) { return fs.readFileSync(this.file(value)); }
  importSample(source) {
    const stat = fs.statSync(source); if (!stat.isFile() || stat.size > binary.MAX_FILE) throw new Error('选择 64 MiB 以内的普通文件');
    const data = fs.readFileSync(source), sha256 = digest(data); const name = path.basename(source).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
    const relative = path.join('samples', `${sha256.slice(0, 16)}-${name}`); const dest = path.join(this.workspace, relative);
    this.directory('samples');
    if (!fs.existsSync(dest)) fs.writeFileSync(dest, data, { flag: 'wx' });
    else if (digest(this.read(relative)) !== sha256) throw new Error('已存在的样本内容与哈希不符');
    return { file: relative, name, bytes: data.length, sha256 };
  }
  validateWorkflow(args) {
    validate(args, RUN_WORKFLOW_TOOL.inputSchema);
    if (args.useIda && !this.enableIda) throw new Error('IDA workflow support is disabled; restart with --enable-ida to opt in');
    if (args.mode === 'custom') {
      if (!Array.isArray(args.steps) || args.steps.length < 1 || args.steps.length > 12) throw new Error('custom workflow must contain 1..12 steps');
      for (const [index, step] of args.steps.entries()) {
        if (!CUSTOM_WORKFLOW_TOOLS.has(step.tool)) throw new Error(`custom step ${index + 1}: tool is not allowed; shell commands, nested workflows, IDA and relay calls are excluded`);
        const tool = TOOLS.find(item => item.name === step.tool);
        validate(step.arguments, tool.inputSchema, `steps[${index}].arguments`);
      }
    }
  }
  workflowPlan(args) {
    if (args.mode === 'web' || args.mode === 'api') {
      if (!args.url) return { mode: args.mode, needsInput: ['url'], steps: [] };
      const url = asUrl(args.url), host = url.hostname.replace(/^\[|\]$/g, '');
      const shared = { url: url.href, ...(args.timeoutMs ? { timeoutMs: args.timeoutMs } : {}) };
      const steps = [
        { key: 'resolve_host', tool: 'resolve_host', arguments: { host } },
        { key: 'scan_ports', tool: 'scan_ports', arguments: { host, ports: args.ports || String(url.port || (url.protocol === 'https:' ? 443 : 80)), timeoutMs: args.timeoutMs || 800 } },
        { key: 'inspect_http', tool: 'inspect_http', arguments: shared },
      ];
      if (args.mode === 'web') {
        steps.push({ key: 'crawl_site', tool: 'crawl_site', arguments: { ...shared, maxPages: args.maxPages || 12 }, requiresHttp: true });
      }
      steps.push({ key: 'find_paths', tool: 'find_paths', arguments: { ...shared, ...(args.paths ? { paths: args.paths } : {}) }, requiresHttp: true });
      if (args.parameter) steps.push({ key: 'check_web', tool: 'check_web', arguments: { ...shared, parameter: args.parameter }, requiresHttp: true });
      return { mode: args.mode, needsInput: [], steps };
    }
    if (args.mode === 'reverse') {
      if (!args.file) return { mode: args.mode, needsInput: ['file'], steps: [] };
      const steps = [{ key: 'analyze_binary', tool: 'analyze_binary', arguments: { file: args.file } }];
      if (args.useIda) steps.push({ key: 'ida_connect', tool: 'ida_connect', arguments: args.idaUrl ? { url: args.idaUrl } : {}, optional: true });
      return { mode: args.mode, needsInput: [], steps };
    }
    if (args.mode === 'custom') {
      return {
        mode: args.mode, needsInput: [], steps: args.steps.map((step, index) => ({
          key: `custom_${index + 1}`, tool: step.tool, arguments: step.arguments,
          label: typeof step.label === 'string' && step.label.trim() ? step.label.trim().slice(0, 100) : step.tool,
          optional: Boolean(step.optional),
        })),
      };
    }
    throw new Error('Unsupported workflow mode');
  }
  plan(args = {}) {
    this.validateWorkflow(args);
    const plan = this.workflowPlan(args);
    return {
      mode: plan.mode,
      needsInput: plan.needsInput,
      steps: plan.steps.map(({ key, tool, arguments: input, label, optional, requiresHttp }) => ({ key, tool, ...(label ? { label } : {}), optional: Boolean(optional), ...(requiresHttp ? { conditional: 'runs only if inspect_http succeeds' } : {}), arguments: redact(input) })),
      constraints: [
        'No arbitrary shell command execution.',
        'Network steps still require an exact --allow-host; private targets need --allow-private.',
        'State-changing HTTP methods remain disabled unless separately enabled.',
      ],
    };
  }
  async execute(name, args = {}, ctx = {}) {
    ctx = { ...ctx, networkPolicy: ctx.networkPolicy || this.networkPolicy };
    abort(ctx.signal); const tool = TOOLS.find(t => t.name === name);
    if (!tool) throw new Error(`未知工具 ${name}`); validate(args, tool.inputSchema);
    if (name === 'run_workflow') this.validateWorkflow(args);
    if (name === 'ida_connect' || name === 'ida_call') args = this.idaArguments(args);
    const handlers = { resolve_host: netTools.resolveHost, scan_ports: netTools.scanPorts, inspect_http: netTools.inspectHttp, crawl_site: netTools.crawlSite, find_paths: netTools.findPaths, fuzz_http: netTools.fuzzHttp, check_web: netTools.checkWeb };
    if (handlers[name]) return handlers[name](args, ctx);
    if (name === 'analyze_binary') return { file: args.file, ...binary.analyze(this.read(args.file), args) };
    if (name === 'search_bytes') return { file: args.file, ...binary.searchBytes(this.read(args.file), args.pattern) };
    if (name === 'diff_files') return binary.diffBytes(this.read(args.file), this.read(args.other));
    if (name === 'decode_text') return binary.decodeText(args);
    if (name === 'match_hash') return binary.matchHash(args);
    if (name === 'ida_connect') return this.ida.connect(args, ctx);
    if (name === 'ida_call') return this.ida.call(args, ctx);
    if (name === 'relay_status') { if (!this.relay) throw new Error('Relay is disabled; configure the optional relay environment before starting the server'); return this.relay.status(); }
    if (name === 'relay_list_models') { if (!this.relay) throw new Error('Relay is disabled; configure the optional relay environment before starting the server'); return this.relay.listModels(ctx.signal); }
    if (name === 'relay_complete') { if (!this.relay) throw new Error('Relay is disabled; configure the optional relay environment before starting the server'); return this.relay.complete(args, ctx.signal); }
    if (name === 'patch_bytes') {
      const { output, manifest } = binary.patchBytes(this.read(args.file), args.patches, args.expectedSha256);
      this.directory('patched');
      const relative = path.join('patched', `${crypto.randomUUID()}-${path.basename(args.file)}`);
      fs.writeFileSync(path.join(this.workspace, relative), output, { flag: 'wx' });
      const record = { ...manifest, source: args.file, file: relative, sourceUnchanged: true };
      fs.writeFileSync(path.join(this.workspace, relative + '.json'), JSON.stringify(record, null, 2), { flag: 'wx' });
      return record;
    }
    if (name === 'run_workflow') return this.workflow(args, ctx);
    throw new Error(`未实现工具 ${name}`);
  }
  async workflow(args, ctx = {}) {
    this.validateWorkflow(args);
    const plan = this.workflowPlan(args);
    if (plan.needsInput.length) return { mode: args.mode, status: 'needs-input', needsInput: plan.needsInput };
    const task = ctx.task;
    if (task && !task.workflowState) task.workflowState = { nextStep: 0, stages: [] };
    const state = task?.workflowState || { nextStep: 0, stages: [] };
    const byKey = new Map(state.stages.map(stage => [stage.key, stage]));
    for (let index = state.nextStep; index < plan.steps.length; index += 1) {
      if (task?.pauseRequested) {
        state.nextStep = index; if (task) task.workflowState = state;
        ctx.emit?.({ kind: 'state', state: 'paused', nextStep: index });
        return { mode: args.mode, status: 'paused', stages: state.stages, nextStep: index };
      }
      const step = plan.steps[index];
      if (step.requiresHttp && byKey.get('inspect_http')?.status !== 'completed') {
        const skipped = { key: step.key, tool: step.tool, label: step.label || step.tool, status: 'skipped', reason: 'inspect_http did not complete' };
        state.stages.push(skipped); byKey.set(step.key, skipped); state.nextStep = index + 1; continue;
      }
      ctx.emit?.({ kind: 'stage', name: step.label || step.tool, state: 'running' });
      try {
        const result = await this.execute(step.tool, step.arguments, ctx);
        const record = { key: step.key, tool: step.tool, label: step.label || step.tool, status: 'completed', result };
        state.stages.push(record); byKey.set(step.key, record); state.nextStep = index + 1;
        ctx.emit?.({ kind: 'stage', name: step.label || step.tool, state: 'completed' });
      } catch (error) {
        abort(ctx.signal);
        const record = { key: step.key, tool: step.tool, label: step.label || step.tool, status: 'failed', error: error.message, optional: Boolean(step.optional) };
        state.stages.push(record); byKey.set(step.key, record); state.nextStep = index + 1;
        ctx.emit?.({ kind: 'stage', name: step.label || step.tool, state: 'failed', error: error.message });
        if (!step.optional && args.mode === 'custom') break;
      }
      if (task) task.workflowState = state;
    }
    if (task) task.workflowState = state;
    const failed = state.stages.some(stage => stage.status === 'failed' && !stage.optional);
    const succeeded = state.stages.some(stage => stage.status === 'completed');
    const status = failed ? (succeeded ? 'partial' : 'failed') : 'completed';
    return { mode: args.mode, status, stages: state.stages };
  }
  launch(task) {
    task.controller = new AbortController(); task.pauseRequested = false; task.status = 'queued'; task.endedAt = null;
    const event = entry => { const message = { taskId: task.id, at: new Date().toISOString(), ...redact(entry) }; task.events.push(message); if (task.events.length > 300) task.events.shift(); this.emit(message); };
    task.promise = Promise.resolve().then(async () => {
      task.status = 'running'; event({ kind: 'state', state: 'running' });
      try {
        const ctx = { signal: task.controller.signal, emit: event, networkPolicy: this.networkPolicy, task };
        task.result = task.runner ? await task.runner(ctx) : await this.execute(task.name, task.input, ctx);
        abort(task.controller.signal);
        if (task.result?.status === 'paused') task.status = 'paused';
        else if (task.result?.status === 'needs-input') task.status = 'needs-input';
        else task.status = task.result?.status === 'partial' ? 'partial' : task.result?.status === 'failed' ? 'failed' : 'completed';
      } catch (error) { task.status = task.controller.signal.aborted ? 'cancelled' : 'failed'; task.error = error.message; }
      if (TERMINAL.has(task.status)) {
        task.endedAt = new Date().toISOString();
        if (!task.noReport) {
          try { this.save(task); } catch (error) { task.status = 'failed'; task.error = `报告保存失败：${error.message}`; }
        }
      }
      event({ kind: 'state', state: task.status, error: task.error || null });
      return this.get(task.id);
    });
    return this.get(task.id);
  }
  start(name, args = {}, runner) {
    if ([...this.tasks.values()].filter(t => !TERMINAL.has(t.status)).length >= 4) throw new Error('已有四个任务，先等待或停止一个');
    if (!runner) {
      const tool = TOOLS.find(t => t.name === name); if (!tool) throw new Error('未知工具'); validate(args, tool.inputSchema);
      if (name === 'run_workflow') this.validateWorkflow(args);
    }
    while (this.tasks.size >= 100) { const oldest = [...this.tasks.values()].find(t => TERMINAL.has(t.status)); if (!oldest) break; this.tasks.delete(oldest.id); }
    const id = crypto.randomUUID();
    const task = { id, name, input: args, runner, args: redact(args), status: 'queued', startedAt: new Date().toISOString(), events: [], result: null, noReport: name === 'relay_complete' };
    this.tasks.set(id, task);
    return this.launch(task);
  }
  resume(id, patch = {}) {
    const task = this.tasks.get(id); if (!task) throw new Error('任务不存在');
    if (task.name !== 'run_workflow' || !['paused', 'needs-input'].includes(task.status)) throw new Error('只有已暂停或需要补输入的工作流可以恢复');
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('patch must be an object');
    if (Object.keys(patch).length) {
      task.input = { ...task.input, ...patch }; task.args = redact(task.input); this.validateWorkflow(task.input);
      if (task.status === 'needs-input') task.workflowState = { nextStep: 0, stages: [] };
    }
    task.pauseRequested = false; task.error = null;
    return this.launch(task);
  }
  pause(id) {
    const task = this.tasks.get(id); if (!task) throw new Error('任务不存在');
    if (task.name !== 'run_workflow' || !['queued', 'running'].includes(task.status)) throw new Error('只有正在运行的工作流可以暂停');
    task.pauseRequested = true;
    return this.get(id);
  }
  get(id) {
    const task = this.tasks.get(id); if (!task) throw new Error('任务不存在');
    const { controller, promise, input, runner, ...view } = task;
    return structuredClone(view);
  }
  list() { return [...this.tasks.keys()].reverse().map(id => { const { result, events, workflowState, ...summary } = this.get(id); return summary; }); }
  async wait(id) { const task = this.tasks.get(id); if (!task) throw new Error('任务不存在'); return task.promise; }
  cancel(id) {
    const task = this.tasks.get(id); if (!task) throw new Error('任务不存在');
    if (task.status === 'paused' || task.status === 'needs-input') {
      task.status = 'cancelled'; task.endedAt = new Date().toISOString(); task.pauseRequested = false;
      if (!task.noReport) { try { this.save(task); } catch (error) { task.error = `报告保存失败：${error.message}`; } }
      return this.get(id);
    }
    if (!TERMINAL.has(task.status)) task.controller.abort(new Error('Task cancelled'));
    return this.get(id);
  }
  save(task) {
    const relative = path.join('runs', task.id); const directory = this.directory(relative);
    const { controller, promise, input, runner, noReport, ...record } = task; const json = JSON.stringify(redact(record), null, 2);
    fs.writeFileSync(path.join(directory, 'result.json'), json, { flag: 'wx' });
    const markdown = `# Coffusio 工具运行报告\n\n- 工具：${task.name}\n- 状态：${task.status}\n- 开始：${task.startedAt}\n- 结束：${task.endedAt}\n- result.json SHA-256：${digest(json)}\n\n## 输入\n\n\`\`\`json\n${JSON.stringify(task.args, null, 2)}\n\`\`\`\n\n## 结果\n\n\`\`\`json\n${JSON.stringify(redact(task.result || { error: task.error }), null, 2)}\n\`\`\`\n`;
    fs.writeFileSync(path.join(directory, 'report.md'), markdown, { flag: 'wx' });
    task.report = { directory: relative, json: path.join(relative, 'result.json'), markdown: path.join(relative, 'report.md'), sha256: digest(json) };
  }
}
module.exports = { ToolboxEngine, CUSTOM_WORKFLOW_TOOLS };