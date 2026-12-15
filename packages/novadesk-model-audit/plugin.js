import { ROOT, servicePort, startService } from './service.js';

// A replacement NovaDesk host may attach before the old host releases the port.
export async function superviseService(options = {}, interval = 1000) {
  const port = servicePort(options.port);
  let owned, pending, closed = false, lastError = '';
  async function healthy() {
    if (port === 0) return false;
    let response;
    try {
      response = await fetch(`http://127.0.0.1:${port}/health`, {
        signal: AbortSignal.timeout(1500), redirect: 'error',
      });
    } catch { return false; }
    const health = await response.json();
    if (response.ok && health.app === 'novadesk-model-audit' && health.root === (options.root ?? ROOT)) return true;
    throw new Error(`Port ${port} belongs to another service`);
  }
  async function recover() {
    if (closed || owned || await healthy()) return;
    try { owned = await startService({ ...options, port }); }
    catch (error) {
      if (error.code === 'EADDRINUSE' && await healthy()) return;
      throw error;
    }
    if (closed) { owned.stop(); owned = undefined; }
  }
  const ensure = () => pending ??= recover().finally(() => { pending = undefined; });
  await ensure();
  const timer = setInterval(() => {
    ensure().then(() => { lastError = ''; }).catch(error => {
      if (error.message !== lastError) console.warn(`Model audit service recovery: ${error.message}`);
      lastError = error.message;
    });
  }, interval);
  timer.unref();
  return { async close() { closed = true; clearInterval(timer); await pending; owned?.stop(); } };
}

let ready;
export default {
  id: 'novadesk-model-audit',
  async server(_input, options = {}) {
    ready ??= superviseService({ port: options.port, mode: options.mode }).catch(error => { ready = undefined; throw error; });
    await ready;
    return {};
  },
};
