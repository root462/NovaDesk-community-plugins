import { dataDir, initialize } from "./storage.mjs";

const [command, argument, task] = process.argv.slice(2);
if (command === "recover-legacy-lock") {
  if (argument !== "--confirm-all-stopped" || task !== undefined) throw new Error("先停止所有共用此数据目录的后台，再运行：bun cli.mjs recover-legacy-lock --confirm-all-stopped");
  const { recoverLegacyLock } = await import("./server.mjs");
  console.log(`已备份旧版后台锁：${recoverLegacyLock(dataDir)}。现在可以启动新版后台。`);
} else if (["status", "board", "run", "pause", "resume"].includes(command)) {
  initialize();
  const { WorkBuddyPlusPlugin } = await import("./index.mjs");
  const { tool } = await WorkBuddyPlusPlugin();
  const result = command === "status" ? await tool.status.execute({}) : command === "board" ? await tool.board.execute({}) : command === "run" ? await tool.run.execute({ action: argument || "all", ...(task ? { task } : {}) }) : await tool.schedules.execute({ enabled: command === "resume", intlEnabled: command === "resume" });
  console.log(JSON.stringify(result, null, 2));
} else throw new Error("用法：bun cli.mjs status | board | run [all|activity|tasks|sweep|task <任务码>|travel|bonus|night|web|inspect] | pause | resume（同时暂停或开启国内版与国际版的定时）");
