/**
 * 本地开发入口。
 *
 * 不经过 novadesk 宿主，直接启动页面服务与 daemon，便于在普通浏览器里
 * 调试界面与接口。页面仍然需要令牌，脚本会把完整地址打印出来。
 */

process.env.SQLENS_DEV = "1";

const { startHost } = await import("../lib/host.mjs");

const port = Number(process.argv[2] || process.env.SQLENS_PAGE_PORT || 3488);
const host = startHost({ port });

await host.ready;
console.log(`[sqlens] dev page: ${host.openUrl}`);
console.log("[sqlens] 修改 daemon 需要重新执行 npm run build；修改 web 后刷新页面即可。");

/** 退出时释放服务、daemon 与临时会话文件。 */
async function shutdown() {
  await host.close();
  process.exit(0);
}

process.on("SIGINT", () => { void shutdown(); });
process.on("SIGTERM", () => { void shutdown(); });
