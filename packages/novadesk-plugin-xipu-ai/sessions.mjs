import { randomUUID } from 'node:crypto';
import { lstat, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { bridgeRequest, isLinuxCache, isProfile, legacyLinuxCache, linuxCache, signIn, withSessionLock } from './transport.mjs';

async function retire(profile, cache) {
  let refused = false;
  try {
    try {
      const res = await bridgeRequest(profile, '/retire', { method: 'POST', signal: AbortSignal.timeout(1500) }, cache);
      refused = res.status !== 204;
      await res.body?.cancel();
    } catch (error) {
      if (error.signIn === 'expired') return;
      // A reset can lose the acknowledgement after the companion received the retirement.
    }
    // A successful replacement means a new client can no longer use the old pipe.
    const signal = AbortSignal.timeout(2500);
    while (true) {
      try {
        const probe = await bridgeRequest(profile, '/health', { signal }, cache);
        await probe.body?.cancel();
      } catch (error) {
        if (error.signIn === 'expired') return;
      }
      if (refused) throw new Error();
      await delay(25, undefined, { signal });
    }
  } catch (error) {
    if (error.signIn === 'expired') return;
    throw new Error('Could not confirm retirement of the previous XIPU session. Try signing in again.');
  }
}

export async function replaceSession(frontend, signal, predecessor) {
  return withSessionLock(async dir => {
    const profile = randomUUID();
    const marker = join(dir, profile);
    const previous = new Map();
    const host = await predecessor();
    if (isProfile(host?.key)) previous.set(host.key, process.platform === 'linux' ? host.metadata?.linuxCache : undefined);
    let incumbent;
    for (const entry of (await readdir(dir)).filter(isProfile)) {
      try {
        const path = join(dir, entry);
        const st = await lstat(path);
        if (!st.isFile() || st.size > 16384) throw new Error();
        const record = JSON.parse(await readFile(path, 'utf8'));
        if (record.platform !== process.platform || (process.platform === 'linux' && !isLinuxCache(record.cache))) throw new Error();
        if (entry === host?.key) incumbent = record;
        else previous.set(entry, record.cache);
      } catch { throw new Error('Could not read a valid private XIPU session record.'); }
    }
    // Keep the registered NovaDesk account alive if an abandoned login refuses retirement.
    if (incumbent) {
      previous.delete(host.key);
      previous.set(host.key, incumbent.cache);
    }
    if (process.platform === 'linux' && previous.has(host?.key) && previous.get(host.key) === undefined) {
      const cache = await legacyLinuxCache(host.key);
      if (cache === undefined) previous.delete(host.key);
      else previous.set(host.key, cache);
    }
    signal?.throwIfAborted();
    // A crash leaves the identity of any detached companion available to the next login.
    const record = { platform: process.platform, cache: process.platform === 'linux' ? linuxCache() : undefined };
    const temp = join(dir, '.pending-' + randomUUID());
    try {
      await writeFile(temp, JSON.stringify(record), { flag: 'wx', mode: 0o600 });
      await rename(temp, marker);
    } catch {
      await rm(temp, { force: true }).catch(() => {});
      throw new Error('Could not record the XIPU session in the private session directory.');
    }
    let candidate;
    try {
      candidate = await signIn(profile, frontend, signal);
      signal?.throwIfAborted();
      // Once retirement starts, the ready replacement must survive even if the host cancels.
      for (const [old, cache] of previous) {
        await retire(old, cache);
        // A stale marker is safe to retry once the endpoint is gone.
        await rm(join(dir, old), { force: true }).catch(() => {});
      }
      const metadata = { frontend, signedInAt: String(Date.now()), catalog: JSON.stringify(candidate.models) };
      if (record.cache !== undefined) metadata.linuxCache = record.cache;
      return { type: 'success', key: profile, metadata };
    } catch (error) {
      if (candidate) await candidate.discard();
      await rm(marker, { force: true }).catch(() => {});
      throw error;
    }
  });
}
