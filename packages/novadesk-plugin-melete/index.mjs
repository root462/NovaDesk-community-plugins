import { startServer } from './lib/server.mjs';

let started = null;

async function startWithFallback(preferredPort) {
  try {
    return await startServer({ port: preferredPort });
  } catch (e) {
    if (e?.code !== 'EADDRINUSE') throw e;
    // NovaDesk recycles plugin hosts via rolling restart (new host starts before the old host exits).
    // Fall back immediately to an ephemeral loopback port so boot never deadlocks on loadWait.
    return await startServer({ port: 0 });
  }
}

export default {
  id: 'melete',
  server: async (_input, options) => {
    if (!started) {
      const port = Number(options?.port) || 3497;
      started = startWithFallback(port).catch(err => {
        started = null;
        console.error('[melete] Local service unavailable:', err?.message || err);
        throw err;
      });
    }
    await started;
    return {};
  },
  close: async () => {
    const cur = started;
    started = null;
    if (cur) {
      const app = await cur.catch(() => null);
      await app?.close?.();
    }
  },
};
