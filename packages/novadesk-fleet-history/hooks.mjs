// Read-only gateway hooks. They change nothing; a finished reply just makes
// sure the engine is running (the host may load hooks before any page opens).
import { start } from "./index.mjs";

export function onRequest() {
  return undefined;
}

export function onResponse(_reply, ctx = {}) {
  try {
    start({}, ctx?.options || {});
  } catch {}
  return undefined;
}
