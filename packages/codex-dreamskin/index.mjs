import { writeFile, rename, unlink } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { startServer } from './src/server.mjs';
import { connectionFor } from './src/connection.mjs';
import { updateShortcutRegistration } from './src/shortcut.mjs';

const connection = fileURLToPath(new URL('./page/connection.js', import.meta.url));
const defaultPort = 47823;
let instance;

async function publish(app) {
  const temporary = `${connection}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, `window.dreamSkinConnection = ${JSON.stringify(app.url)};\n`, { flag: 'wx', mode: 0o600 });
    await rename(temporary, connection);
  } finally {
    await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }
}

async function existingConnection(url) {
  try {
    const result = await fetch(new URL('api/identity', url), { signal: AbortSignal.timeout(1000), redirect: 'error' });
    return result.ok && (await result.json()).product === 'codex-dreamskin';
  } catch { return false; }
}


export default async function CodexDreamSkin(_input = {}, options = {}) {
  if (instance) return instance;
  instance = (async () => {
    const port = options.port ?? defaultPort;
    const session = await connectionFor({ port, legacyFile: connection });
    await updateShortcutRegistration();
    let checking = false;
    let app;
    async function connect() {
      if (app || checking) return;
      checking = true;
      try {
        try { app = await startServer({ port, accessKey: session.accessKey }); }
        catch (error) {
          if (error.code === 'EADDRINUSE' && await existingConnection(session.url)) {
            await publish(session);
            return;
          }
          if (error.code === 'EADDRINUSE') return;
          throw error;
        }
        try { await publish(app); }
        catch (error) {
          await app.close();
          app = undefined;
          throw error;
        }
      } finally { checking = false; }
    }
    await connect();
    if (!app) {
      const timer = setInterval(() => {
        connect().then(() => { if (app) clearInterval(timer); }).catch(error => console.error(`Codex DreamSkin: ${error.message}`));
      }, 2000);
      timer.unref?.();
    }
    return {};
  })();
  try { return await instance; }
  catch (error) { instance = undefined; throw error; }
}
