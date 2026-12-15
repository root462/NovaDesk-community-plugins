import { test } from "node:test";
import assert from "node:assert/strict";
import { maskKey, keyTail } from "../lib/mask.mjs";

test("maskKey 留头 4 尾 4，短 key 也不会露全", () => {
  assert.equal(maskKey("sk-demo-3333"), "sk-d…3333");
  assert.equal(maskKey("tvly-demo-1111"), "tvly…1111");
  assert.equal(maskKey("short"), "s…t");
  assert.equal(maskKey(""), "");
});

test("keyTail 只看尾 4 位：novadesk 自己的脱敏与本文件的脱敏能对上", () => {
  // novadesk 给的 providerKeyName 留头位数与本文件的 maskKey 不同，尾巴一致
  assert.equal(keyTail("keen…0001"), "0001");
  assert.equal(keyTail(maskKey("as-demo-0002")), "0002");
  assert.equal(keyTail("plain-no-ellipsis-0003"), "0003");
  assert.equal(keyTail(""), "");
});
