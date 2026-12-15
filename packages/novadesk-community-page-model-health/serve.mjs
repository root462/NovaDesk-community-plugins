// 独立运行：node serve.mjs。重复执行会退出，不抢已有服务的端口。
import { startServer } from "./lib/server.mjs";

const base = Number(process.env.NOVADESK_HEALTH_PORT || 3486);
for (const port of [base, base + 1, base + 2, base + 3]) {
  try {
    const ping = await fetch(`http://127.0.0.1:${port}/api/ping`, { signal: AbortSignal.timeout(800) });
    if (!ping.ok) continue;
    const body = await ping.json();
    if (body?.service === "novadesk-model-health") {
      console.log(`模型体检服务已在 http://127.0.0.1:${body.port} 运行`);
      process.exit(0);
    }
  } catch { /* 没有旧实例 */ }
}

try {
  const info = await startServer();
  console.log(`模型体检：http://127.0.0.1:${info.port}`);
  console.log("按 Ctrl+C 停止。只有点击“开始体检”才会调用模型。");
} catch (error) {
  console.error("无法启动模型体检服务：", error?.message || error);
  process.exitCode = 1;
}
