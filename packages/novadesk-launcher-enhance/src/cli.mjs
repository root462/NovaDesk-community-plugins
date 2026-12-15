import { connectionFor } from './storage.mjs';
import { startServer } from './server.mjs';
const port = 47824;
try {
  const connection = await connectionFor({ port });
  const app = await startServer({ port, accessKey: connection.accessKey });
  console.log(`NovaDesk Launcher 已启动：${app.url}`);
  console.log('独立运行不会触发自动启动。连接地址包含本机授权凭据，请勿分享。');
  for(const signal of ['SIGINT', 'SIGTERM']) process.once(signal, async () => { await app.close(); process.exit(0); });
} catch(error) { console.error(error.code === 'EADDRINUSE' ? '启动器已运行，请从 NovaDesk 插件页面打开。' : error.message); process.exitCode = 1; }
