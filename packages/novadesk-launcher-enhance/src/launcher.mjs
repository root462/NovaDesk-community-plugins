import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { discover } from './discovery.mjs';
import { SkinBridge } from './skin.mjs';
import { dataDirectory, readJson, writeJson, validateSettings, claimSession } from './storage.mjs';
import { powershell, where, safeLaunchSpec, spawnDetached, desktopSession, processInventory } from './system.mjs';
export function cliLaunchArgs(row, receipt, runner = fileURLToPath(new URL('../scripts/terminal.ps1', import.meta.url))) {
  safeLaunchSpec(row.launch);
  const payload = Buffer.from(JSON.stringify({ id: row.id, ...row.launch, receipt })).toString('base64');
  return ['-NoLogo', '-NoProfile', '-ExecutionPolicy', 'RemoteSigned', '-File', runner, '-Spec', payload];
}
export class Launcher {
  constructor({ directory = dataDirectory(), inventory = discover, skin = new SkinBridge(), spawn = spawnDetached, processes = processInventory, commandPaths = where } = {}) {
    Object.assign(this, { directory, inventory, skin, spawn, processes, commandPaths });
    this.inflight = new Map(); this.pending = new Map(); this.results = new Map(); this.owned = new Map(); this.startup = { phase: 'manual', message: '独立运行；不会触发 NovaDesk 桌面自动启动。' };
  }
  async settings() {
    const s = await readJson(join(this.directory, 'settings.json'), { schemaVersion: 1, autostart: [] });
    if (s.schemaVersion !== 1) throw new Error('启动器设置版本不受支持。');
    return validateSettings({ autostart: s.autostart });
  }
  async save(input) {
    const settings = validateSettings(input);
    const { rows } = await this.inventory();
    const ids = new Set(rows.map(r => r.id));
    if (settings.autostart.some(id => !ids.has(id))) throw new Error('列表已变化，请刷新后重新保存。');
    await writeJson(join(this.directory, 'settings.json'), settings);
    return settings;
  }
  async receipt(id, processes) {
    const r = await readJson(join(this.directory, `launch-${id}.json`), null);
    if (!r) return null;
    if (r.status === 'running' && !processes.some(p => p.ProcessId === r.pid && p.Started === r.started)) return { ...r, status: 'exited' };
    return r;
  }
  async status() {
    const [{ rows, processes, supportedCount }, settings, skin] = await Promise.all([this.inventory(), this.settings(), this.skin.status()]);
    for (const row of rows) {
      const r = await this.receipt(row.id, processes);
      row.running ||= r?.status === 'running';
      row.result = this.results.get(row.id) || this.startup.results?.find(result => result.id === row.id) || (r?.status === 'error' ? { outcome: 'error', message: r.message } : r?.status === 'exited' && r.exitCode ? { outcome: 'error', message: `上次运行退出码：${r.exitCode}` } : null);
      row.busy = this.inflight.has(row.id);
      row.autostart = settings.autostart.includes(row.id);
      // Executable paths, command arguments and credentials remain on the server.
      delete row.launch;
    }
    return { rows, settings, skin, startup: this.startup, supportedCount };
  }
  launch(id, { automatic = false, restartToken } = {}) {
    if (!/^[a-z0-9-]{1,300}$/.test(id)) return Promise.reject(new Error('智能体标识无效。'));
    if (this.inflight.has(id)) return Promise.reject(new Error('该智能体正在启动，请稍候。'));
    const operation = this.launchNow(id, { automatic, restartToken }).then(result => { this.results.set(id, result); return result; }, error => { this.results.set(id, { outcome: 'error', message: error.message }); throw error; }).finally(() => this.inflight.delete(id));
    this.inflight.set(id, operation);
    return operation;
  }
  async launchNow(id, { automatic, restartToken }) {
    const { rows, processes } = await this.inventory();
    const row = rows.find(r => r.id === id);
    if (!row) throw new Error('智能体不在当前 NovaDesk 配置列表中。');
    if (!row.installed || !row.launch) throw new Error(row.unavailableReason || '找不到智能体程序。');
    if (automatic && !row.configured) return { outcome: 'skipped', message: '尚未配置；自动启动已跳过。' };
    if (id === 'codex-desktop') {
      const state = await this.skin.status();
      if (state.availability === 'reachable' && state.enabled === true) {
        if (automatic && state.phase === 'applied' && state.processRunning && state.cdpReady && state.watcherRunning) return { outcome: 'already-running', message: 'Codex 已运行且主题已应用，已跳过重复启动。' };
        if (restartToken) {
          const confirmation = this.pending.get(id);
          this.pending.delete(id);
          if (automatic || !confirmation || confirmation.token !== restartToken || Date.now() >= confirmation.expires) throw new Error('重启确认已失效，请重新点击启动。');
        }
        const result = await this.skin.enable(restartToken ? { restartToken } : {});
        if (result.outcome === 'restart-required') {
          if (!automatic && typeof result.restartToken === 'string') this.pending.set(id, { token: result.restartToken, expires: Date.now() + 60000 });
          return { outcome: 'restart-required', ...(automatic ? {} : { restartToken: result.restartToken }), message: automatic ? 'Codex 已运行，但需重启后应用主题；自动启动不会重启，请手动启动并确认。' : 'Codex 当前未开启主题连接。重启会关闭现有 Codex 窗口，请先保存工作。是否立即重启并应用主题？' };
        }
        return { outcome: result.outcome || 'started', message: result.message || '已通过 DreamSkin 启动 Codex，主题正在恢复。' };
      }
      if (!['absent', 'disabled'].includes(state.availability) && !(state.availability === 'reachable' && state.enabled === false)) throw new Error(state.message || '无法确认 DreamSkin 是否启用；请先恢复 DreamSkin 服务。');
      if (restartToken) throw new Error('主题状态已变化，未执行重启。');
    } else if (restartToken) throw new Error('此应用不支持重启确认。');
    const receipt = await this.receipt(id, processes);
    if (row.running || receipt?.status === 'running') return { outcome: 'already-running', message: '已经运行，已跳过重复启动。' };
    const owned = this.owned.get(id);
    if (owned && Date.now() - owned < 10000) return { outcome: 'starting', message: '启动请求已发送，正在等待程序就绪。' };
    safeLaunchSpec(row.launch);
    if (row.kind === 'desktop') {
      const env = { ...process.env, ...row.launch.env };
      // Runtime flags inherited from a plugin/CLI host can turn Electron apps into Node processes.
      delete env.ELECTRON_RUN_AS_NODE;
      delete env.NODE_OPTIONS;
      delete env.NODE_PATH;
      await this.spawn(row.launch.file, row.launch.args, { env });
    } else {
      const receiptFile = join(this.directory, `launch-${id}.json`);
      await writeJson(receiptFile, { status: 'starting', agentId: id });
      const args = cliLaunchArgs(row, receiptFile);
      const wt = (await this.commandPaths('wt')).find(x => /\.exe$/i.test(x));
      if (wt) await this.spawn(wt, ['-w', 'new', 'new-tab', '--title', row.name, powershell, ...args]);
      else await this.spawn(powershell, args);
    }
    this.owned.set(id, Date.now());
    return { outcome: 'started', message: row.kind === 'cli' ? '已发送终端启动请求；运行状态将在刷新后更新。' : '已发送桌面应用启动请求；运行状态将在刷新后更新。' };
  }
  async autostart(session) {
    if (!session) return this.startup;
    if (!await claimSession(this.directory, session)) {
      const previous = await readJson(join(this.directory, 'startup-result.json'), null);
      this.startup = { phase: 'already-handled', message: '当前 NovaDesk 桌面会话已处理自动启动。', sessionId: session.id, ...(previous?.sessionId === session.id ? { results: previous.results } : {}) };
      return this.startup;
    }
    this.startup = { phase: 'running', message: '正在启动所选智能体…', sessionId: session.id };
    const settings = await this.settings();
    const results = [];
    for (const id of settings.autostart) {
      try { results.push({ id, ...await this.launch(id, { automatic: true }) }); }
      catch(error) { results.push({ id, outcome: 'error', message: error.message }); }
    }
    this.startup = { phase: 'complete', message: settings.autostart.length ? '本次 NovaDesk 桌面会话自动启动已处理。' : '本次未选择自动启动智能体。', sessionId: session.id, results };
    await writeJson(join(this.directory, 'startup-result.json'), this.startup);
    return this.startup;
  }
  async detectSession(pid = process.pid) { return desktopSession(await this.processes(), pid); }
}
