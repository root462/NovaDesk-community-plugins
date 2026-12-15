import { PROBE } from './engine.mjs';

export const DEFAULT_RELAY = Object.freeze({
  provider: '',
  title: '中转探针',
  model: 'gpt-6.1-sol',
  effort: 'low',
  every: 180_000,
  valid: 300_000,
  timeout: 60_000,
  history: 86_400_000,
});

// This state never contains a provider key or a business request body.
export class RelayMonitor {
  constructor(state, io, config = null) {
    this.state = state;
    this.io = io;
    this.config = { ...DEFAULT_RELAY, ...(config && typeof config === 'object' ? config : {}) };
    this.configured = Boolean(String(this.config.provider || '').trim());
    this.work = null;
    this.abort = null;
    this.epoch = 0;
    this.closed = false;
    state.bypass ??= false;
    state.enabled ??= false;
    state.turnLimitSwitch ??= true;
    state.history ??= [];
    state.passedAt = 0;
    state.running = false;
    state.nextAt = 0;
    state.reason = !this.configured ? '未配置中转供应商' : state.enabled ? '重新启动，等待新探针' : '监测未开启';
  }
  prune() {
    const n = this.state.history.length;
    this.state.history = this.state.history.filter(h => h.at >= this.io.now() - this.config.history);
    return n !== this.state.history.length;
  }
  async enabled(value) {
    if (!this.configured) throw Error('未配置中转供应商');
    this.epoch++; this.abort?.abort(); this.state.enabled = value; this.state.passedAt = 0;
    this.state.nextAt = 0; this.state.reason = value ? '等待首次探针' : '监测已关闭，等待中的业务将取消';
    await this.io.save(this.state);
    if (value) void this.tick();
  }
  async bypass(value) {
    if (!this.configured) throw Error('未配置中转供应商');
    this.epoch++; this.abort?.abort(); this.state.bypass = value; this.state.passedAt = 0;
    this.state.nextAt = 0; this.state.reason = value ? '直接通过，已跳过中转检测' : '已恢复中转检测';
    await this.io.save(this.state);
    if (!value && this.state.enabled) void this.tick();
  }
  async turnLimitSwitch(value) {
    this.state.turnLimitSwitch = value;
    await this.io.save(this.state);
  }
  updateConfig(nextConfig) {
    this.epoch++;
    this.abort?.abort();
    this.config = { ...DEFAULT_RELAY, ...(nextConfig && typeof nextConfig === 'object' ? nextConfig : {}) };
    this.configured = Boolean(String(this.config.provider || '').trim());
    this.state.passedAt = 0;
    this.state.nextAt = 0;
    this.state.reason = !this.configured ? '未配置中转供应商' : this.state.enabled ? '配置已更新，等待新探针' : '监测未开启';
  }
  async status() {
    if (!this.configured) {
      return {
        configured: false,
        provider: '',
        title: this.config.title,
        bypass: true,
        enabled: false,
        turnLimitSwitch: false,
        active: false,
        generation: '',
        ready: true,
        running: false,
        passedAt: 0,
        nextAt: 0,
        reason: '',
        model: this.config.model,
        effort: this.config.effort,
        every: this.config.every,
        history: [],
      };
    }
    if (this.prune()) await this.io.save(this.state);
    const target = await this.io.target();
    if (target.generation !== this.state.generation || !target.active) {
      this.state.passedAt = 0; this.state.generation = target.generation;
      this.state.nextAt = 0;
      if (!target.active) { this.abort?.abort(); this.state.reason = `${this.config.provider} 供应商未启用或没有可用 Key`; }
    }
    return {
      configured: true,
      provider: this.config.provider,
      title: this.config.title,
      bypass: this.state.bypass,
      enabled: this.state.enabled,
      turnLimitSwitch: this.state.turnLimitSwitch !== false,
      active: target.active,
      generation: target.generation,
      ready: !!(target.active && (this.state.bypass || this.state.enabled && this.state.passedAt && this.io.now() - this.state.passedAt < this.config.valid)),
      running: this.state.running,
      passedAt: this.state.passedAt,
      nextAt: this.state.nextAt,
      reason: this.state.reason,
      model: this.config.model,
      effort: this.config.effort,
      every: this.config.every,
      history: this.state.history,
    };
  }
  async tick(force = false) {
    if (!this.configured || this.closed || this.work) return this.work;
    const view = await this.status();
    if (view.bypass || !view.enabled || !view.active || !force && this.io.now() < this.state.nextAt) return;
    if (this.work || this.state.bypass || !this.state.enabled || this.closed) return this.work;
    const work = this.check(view.generation); this.work = work;
    try { await work; } finally { if (this.work === work) this.work = null; }
  }
  async check(generation) {
    const epoch = this.epoch, started = this.io.now(); this.abort = new AbortController();
    this.state.running = true; this.state.reason = '探针检查中';
    this.state.nextAt = started + this.config.every;
    try {
      const result = await this.io.probe(AbortSignal.any([this.abort.signal, AbortSignal.timeout(this.config.timeout)]));
      const target = await this.io.target();
      if (this.closed || epoch !== this.epoch || !this.state.enabled || !target.active || target.generation !== generation) return;
      const answer = String(result.answer || '').trim();
      const passed = result.completed === true && answer.replace(/[\s，。、“”‘’：:！？!?.,]/g, '') === PROBE.answer;
      const reason = passed ? '探针通过，可以执行' : result.reason || `探针回答未通过：${answer || '未取得回答'}`;
      this.state.passedAt = passed ? this.io.now() : 0; this.state.reason = reason;
      this.state.history.unshift({
        at: this.io.now(), model: this.config.model, effort: this.config.effort, passed,
        answer: answer.slice(0, 500), reason: String(reason).slice(0, 700), ms: this.io.now() - started,
      });
    } catch (e) {
      if (!this.closed && epoch === this.epoch && this.state.enabled) {
        this.state.passedAt = 0;
        const reason = e.name === 'TimeoutError' ? '探针等待超过60秒' : `探针连接失败：${String(e.message || e).slice(0, 500)}`;
        this.state.reason = reason;
        this.state.history.unshift({
          at: this.io.now(), model: this.config.model, effort: this.config.effort, passed: false,
          answer: '', reason, ms: this.io.now() - started,
        });
      }
    } finally {
      this.state.running = false; this.abort = null; this.prune(); await this.io.save(this.state);
    }
  }
  async close() { this.closed = true; this.epoch++; this.abort?.abort(); await this.work; }
}
