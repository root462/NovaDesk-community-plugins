import { startService } from './src/server/lifecycle.mjs';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createWorkspace } from './src/server/workspace.mjs';
import { loadSources } from './src/projects/sources.mjs';
import { createExecutor, novadeskExecutable } from './src/projects/novadesk-cli.mjs';

const key = Symbol.for('novadesk.project-rules.service.v1');
const pendingKey = Symbol.for('novadesk.project-rules.starting.v1');
export default async function ProjectRules(input, options = {}) {
  const port = options.servicePort ?? 3497;
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('插件服务端口无效。');
  const publish = async ready => {
    const file = new URL(`./page/runtime-${port}.js`, import.meta.url);
    const content = `globalThis.rulesRuntime = ${JSON.stringify({ ready, port })};\n`;
    if (await readFile(file, 'utf8').catch(() => '') !== content) await writeFile(file, content);
  };
  const previous = globalThis[pendingKey] ?? Promise.resolve();
  const next = previous.catch(() => {}).then(async () => {
    const active = globalThis[key];
    try {
      if (active?.port === port && active.server.listening) { await publish(true); return {}; }
      const config = input?.directory && path.isAbsolute(input.directory) ? input.directory : process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
      const workspace = await createWorkspace({ stateDir: path.join(config, 'plugin-data', 'novadesk-project-rules'), sourceLoader: () => loadSources(createExecutor(novadeskExecutable(options.novadeskPath))) });
      const candidate = await startService({ port, workspace });
      try { await publish(true); } catch (error) { await candidate.close(); throw error; }
      await active?.close();
      globalThis[key] = candidate;
      return {};
    } catch (error) { await publish(false).catch(() => {}); throw error; }
  });
  globalThis[pendingKey] = next;
  try { return await next; }
  finally { if (globalThis[pendingKey] === next) delete globalThis[pendingKey]; }
}
