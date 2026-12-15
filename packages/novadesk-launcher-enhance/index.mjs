import { writeFile, rename, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { connectionFor } from './src/storage.mjs';
import { startServer } from './src/server.mjs';
import { Launcher } from './src/launcher.mjs';
let instance;
async function publish(url) {
  const file = fileURLToPath(new URL('./page/connection.js', import.meta.url));
  const temp = `${file}.${randomUUID()}.tmp`;
  try { await writeFile(temp, `window.novadeskLauncherConnection = ${JSON.stringify(url)};\n`, { mode: 0o600, flag: 'wx' }); await rename(temp, file); }
  finally { await unlink(temp).catch(e => { if(e.code !== 'ENOENT') throw e; }); }
}
export default async function NovaDeskLauncherEnhance(_input = {}, options = {}) {
  if (instance) return instance;
  instance = (async () => {
    if (process.platform !== 'win32') throw new Error('NovaDesk_Launcher_Enhance 当前支持 Windows。');
    const port = options.port ?? 47824;
    const connection = await connectionFor({ port });
    const launcher = new Launcher();
    const desktopReady = launcher.detectSession().catch(error => {
      console.error(`NovaDesk Launcher session: ${error.message}`);
      return null;
    });
    let desktop;
    let app;
    let checking = false;
    let registered = false;
    async function registerDesktop() {
      if (!desktop || registered) return;
      const response = await fetch(new URL('api/desktop-session', connection.url), { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: new URL(connection.url).origin }, body: JSON.stringify({ hostPid: process.pid }), signal: AbortSignal.timeout(5000), redirect: 'error' });
      if (!response.ok) throw new Error('无法向启动器登记 NovaDesk 桌面会话。');
      registered = true;
    }
    async function connect() {
      if (app || checking) return false;
      checking = true;
      try {
        try { app = await startServer({ port, accessKey: connection.accessKey, launcher }); }
        catch(error) {
          if (error.code !== 'EADDRINUSE') throw error;
          let reachable = false;
          try {
            const response = await fetch(new URL('api/identity', connection.url), { signal: AbortSignal.timeout(1500), redirect: 'error' });
            reachable = response.ok && (await response.json()).product === 'novadesk-launcher-enhance';
          } catch { /* A transient host may be exiting; reconnect when its port is released. */ }
          if (!reachable) return false;
          await publish(connection.url);
          registerDesktop().catch(error => console.error(`NovaDesk Launcher: ${error.message}`));
          return true;
        }
        try { await publish(app.url); }
        catch(error) { await app.close(); app = undefined; throw error; }
        app.unref();
        if (desktop) launcher.autostart(desktop).catch(error => console.error(`NovaDesk Launcher: ${error.message}`));
        return true;
      } finally { checking = false; }
    }
    const connected = await connect();
    // Transient list/add/update plugin hosts do not own long-lived desktop startup work.
    desktopReady.then(async session => {
      desktop = session;
      if (!desktop) return;
      if (app) await launcher.autostart(desktop);
      else if (connected) await registerDesktop();
      if (!app) {
        const timer = setInterval(() => {
          connect().then(() => { if (app) clearInterval(timer); }).catch(error => console.error(`NovaDesk Launcher: ${error.message}`));
        }, 2000);
        timer.unref?.();
      }
    }).catch(error => console.error(`NovaDesk Launcher: ${error.message}`));
    return {};
  })();
  try { return await instance; } catch(e) { instance = undefined; throw e; }
}
