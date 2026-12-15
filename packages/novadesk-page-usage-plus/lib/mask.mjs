// key 的脱敏：页面永远拿不到完整 key。
// 形如 sk-6f2a…eb59：留头 4 位与尾 4 位，短到看不清就只留两位。
export function maskKey(value) {
  const s = String(value ?? "").trim();
  if (!s) return "";
  if (s.length <= 6) return s.slice(0, 1) + "…" + s.slice(-1);
  if (s.length <= 10) return s.slice(0, 2) + "…" + s.slice(-2);
  return s.slice(0, 4) + "…" + s.slice(-4);
}

// 尾 4 位是比对「配置里的 key」与「用量里的 key」的唯一依据：
// novadesk 自己脱敏的 providerKeyName（keen…e38c）与本文件规则的留头位数不同。
export function keyTail(masked) {
  const s = String(masked ?? "").trim();
  if (!s) return "";
  const cut = s.lastIndexOf("…");
  const tail = cut >= 0 ? s.slice(cut + 1) : s;
  return tail.slice(-4);
}
