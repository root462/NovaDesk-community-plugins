import { startServer } from './server.mjs';

const app = await startServer();
console.log(`Codex DreamSkin ${app.url}`);
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, async () => {
    await app.close();
    process.exit(0);
  });
}
