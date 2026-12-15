#!/usr/bin/env node
import { json } from "node:stream/consumers";
import { runGuard } from "./bridge.mjs";

try {
  const reply = await runGuard("hook", await json(process.stdin));
  if (reply) console.log(reply);
} catch {
  // 宿主可能忽略命令异常，明确返回拒绝。
  console.log(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: "Layer Guard could not verify this event. Check the input and Python 3.13+.",
    },
  }));
}
