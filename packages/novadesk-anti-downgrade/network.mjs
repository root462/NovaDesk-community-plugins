export const NETWORK_WINDOW_MS = 60_000;
export const networkError = error => /\bEOF\b|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket|closed unexpectedly|timed?\s*out|timeout|network error|fetch failed/i.test(String(error?.message || error || ''));

// Distinct accounts establish a shared outage; retain a brief cooldown on reload.
export class ProbeNetwork {
  constructor(state, now) { this.state = state; this.now = now; }
  failure(user, reason) {
    const at = this.now(), previous = this.state.probeNetwork || {};
    const recent = (previous.recent || []).filter(x => at - x.at < NETWORK_WINDOW_MS && x.user !== user);
    recent.push({ user, at });
    const shared = recent.length >= 2;
    const result = { at, recent, shared, until: at + (shared ? 60_000 : 15_000), reason: `${shared ? '公共网络故障' : '网络连接失败'}：${String(reason).slice(0, 300)}；账号未暂停` };
    this.state.probeNetwork = result; return result;
  }
  blocked() { const n = this.state.probeNetwork; return n?.shared && n?.until > this.now() ? n : null; }
}
