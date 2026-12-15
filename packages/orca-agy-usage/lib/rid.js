import { createHash } from "node:crypto";

// 固定前缀。剔除时只认 source=reported 且 rid 符合下面整段格式的行。
export const RID_PREFIX = "orca-agy:";
export const RID_RE = /^orca-agy:[0-9a-f]{64}:[0-9]+$/;

// 去重键是 conversation id 和步骤号。槽路径不参与：Orca/orca，以及
// agy-sessions 和跨盘 sessions/<32hex>，是同一条聊天的两个目录。
export function stepKey(conversationId, step) {
  return `${conversationId}\0${step}`;
}

export function makeRid(conversationId, step) {
  const digest = createHash("sha256").update(stepKey(conversationId, step)).digest("hex");
  return `${RID_PREFIX}${digest}:${step}`;
}
