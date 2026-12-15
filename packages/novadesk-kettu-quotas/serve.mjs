import { start } from './lib/service.mjs'
const app = await start({ port: Number(process.env.PORT || 43827), dir: process.env.NOVADESK_KETTU_DIR })
console.log('NovaDesk · Kettu  http://127.0.0.1:' + app.port)
for (const signal of ['SIGINT','SIGTERM']) process.once(signal, async () => {
  await app.close()
  process.exit(0)
})
