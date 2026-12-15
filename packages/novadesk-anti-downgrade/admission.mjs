import { randomUUID } from 'node:crypto';
import { PROBE, accountKey, capHold, findCard, live } from './engine.mjs';

// Leases cover selected-account business requests, including those waiting for a probe.
// A dead gateway loses its leases after 90s; healthy requests renew every 30s.
export class Admission {
  constructor(guard, io, network) { this.guard = guard; this.io = io; this.network = network; this.leases = new Map(); this.checking = new Map(); }
  prune() { for (const [id, lease] of this.leases) if (lease.until <= this.io.now()) this.leases.delete(id); }
  activity() { this.prune(); return Object.fromEntries([...this.leases.values()].map(l => [l.user, this.io.now()])); }
  async acquire(user, id = randomUUID()) {
    if (this.leases.has(id)) throw Error('业务请求编号重复');
    this.leases.set(id, { user, until: this.io.now() + 90_000 });
    try { await this.ensure(user); return { allowed: true, lease: id }; }
    catch (e) { this.leases.delete(id); throw e; }
  }
  release(id) { this.leases.delete(id); }
  renew(id) { const lease = this.leases.get(id); if (!lease) throw Error('业务租约已失效'); lease.until = this.io.now() + 90_000; }
  async validate(id) {
    const lease = this.leases.get(id); if (!lease) throw Error('业务租约已失效');
    const g = this.guard, a = g.account(lease.user);
    if (!g.state.enabled || a.enabled === false) return { allowed: true };
    const native = (await this.io.accounts()).find(x => accountKey(x.agent, x.user) === lease.user);
    if (!a.probePassedAt && a.probeResult?.network) {
      const shared = !!(a.probeResult?.sharedNetwork || this.network?.blocked());
      throw Object.assign(Error(a.probeResult.reason || '网络连接失败，业务未发出'), { code: shared ? 'network' : 'account' });
    }
    if (!native || !live(native) || a.guardPaused || a.pausePending || a.authRequired || native.seen !== a.probeGeneration || !a.probePassedAt || this.io.now() - a.probePassedAt >= PROBE.intervalMs) throw Error('账号状态或探针结果已变化，业务未发出');
    const card = findCard(await this.io.cards(), lease.user);
    if (!card || card.error) throw Error('无法读取账号额度，业务未发出');
    const hold = capHold(card, native, this.io.now()); if (hold) throw Error(hold.reason);
    return { allowed: true };
  }
  async ensure(user, manual = false) {
    const existing = this.checking.get(user);
    if (existing) {
      if (!manual) return existing;
      const previous = this.guard.account(user).probeResult;
      await existing;
      if (this.guard.account(user).probeResult !== previous) return;
      return this.ensure(user, true);
    }
    const work = this.check(user, manual); this.checking.set(user, work);
    try { return await work; } finally { this.checking.delete(user); }
  }
  async check(user, manual) {
    const g = this.guard, a = g.account(user);
    if (a.enabled === false) {
      if (manual) throw Error('此账号未启用探针监控');
      return;
    }
    if (!manual && !g.state.enabled) return;
    const accounts = await this.io.accounts(), native = accounts.find(x => accountKey(x.agent, x.user) === user);
    if (!native || !live(native) || a.guardPaused || a.pausePending || a.authRequired) throw Error('账号已停用、暂停或需要重新登录');
    const generation = native.seen || '';
    if (!generation) throw Error('无法确认账号授权版本');
    if (a.probeGeneration !== generation) { a.probePassedAt = 0; a.probeGeneration = generation; }
    const cards = await this.io.cards(), card = findCard(cards, user);
    if (!card || card.error) throw Error('无法读取账号额度，业务未发出');
    const hold = capHold(card, native, this.io.now());
    if (hold) {
      a.admissionRetryAt = hold.until || this.io.now() + PROBE.intervalMs; a.admissionRetryKind = 'cap';
      await g.probeNote(user, '探针跳过', hold.reason, { checkedAt: new Date(this.io.now()).toISOString(), probeRoute: 'codex', probe: true });
      throw Error(hold.reason);
    }
    if (a.admissionRetryKind === 'cap') { a.admissionRetryAt = 0; a.admissionRetryKind = ''; }
    if (!manual && a.probePassedAt > 0 && this.io.now() - a.probePassedAt < PROBE.intervalMs) return;
    const outage = this.network?.blocked();
    if (outage) throw Object.assign(Error(outage.reason), { code: 'network' });
    if (!manual && this.io.now() < Number(a.admissionRetryAt || 0)) {
      const shared = !!a.probeResult?.sharedNetwork;
      throw Object.assign(Error(a.probeResult?.reason || '探针未确认，等待下次检查'), { code: shared ? 'network' : 'account' });
    }
    if (a.probeRunning) {
      await g.probePromises.get(user);
    } else {
      if (!manual) {
        this.prune();
        if (![...this.leases.values()].some(l => l.user === user)) throw Error('业务已取消，不再发起探针');
        a.activityAt = this.io.now();
      }
      g.accounts = accounts; g.cards = cards;
      a.probeRetryAt = 0;
      await g.probe(user, manual);
    }
    if (a.guardPaused || a.pausePending || a.authRequired || !a.probePassedAt || this.io.now() - a.probePassedAt >= PROBE.intervalMs) {
      const network = !!a.probeResult?.network;
      const shared = !!(a.probeResult?.sharedNetwork || this.network?.blocked());
      const skipped = a.probeResult?.kind === '探针跳过';
      a.admissionRetryAt = network ? a.probeRetryAt : skipped ? (Number(a.probeRetryAt || 0) || this.io.now() + PROBE.intervalMs) : this.io.now() + PROBE.intervalMs;
      a.admissionRetryKind = skipped ? 'cap' : 'unconfirmed';
      throw Object.assign(Error(a.probeResult?.reason || a.reason || '探针未通过，业务未发出'), { code: shared ? 'network' : 'account' });
    }
    a.admissionRetryAt = 0; a.admissionRetryKind = '';
    const after = (await this.io.accounts()).find(x => accountKey(x.agent, x.user) === user);
    if (!after || !live(after) || after.seen !== generation) { a.probePassedAt = 0; throw Error('检测期间账号授权或启用状态改变，业务未发出'); }
  }
  async tick() {
    const users = Object.keys(this.activity());
    await Promise.allSettled(users.filter(user => {
      const a = this.guard.account(user);
      return !a.guardPaused && !a.pausePending && !a.authRequired && this.io.now() >= Number(a.admissionRetryAt || 0) && (!a.probePassedAt || this.io.now() - a.probePassedAt >= PROBE.intervalMs);
    }).map(user => this.ensure(user)));
  }
}
