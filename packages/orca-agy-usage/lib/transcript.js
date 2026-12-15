const RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

// 与 readAgyCalls 一样：只看带 output_tokens 的行。同一 step_index 后写的覆盖先写的。
export function parseTranscript(text) {
  const byStep = new Map();
  for (const line of String(text).split("\n")) {
    const raw = line.trim();
    if (!raw || !raw.includes('"output_tokens"')) continue;
    let row;
    try {
      row = JSON.parse(raw);
    } catch {
      continue;
    }
    if (!row || row.source !== "MODEL" || !Number.isInteger(row.step_index)) continue;
    if (!Number.isInteger(row.input_tokens) || !Number.isInteger(row.output_tokens)) continue;
    byStep.set(row.step_index, row);
  }
  return [...byStep.values()].sort((a, b) => a.step_index - b.step_index);
}

// status 还不是 DONE 时先不报。reported 行不能改，早报会把半截 token 锁死。
export function stepReady(row) {
  if (row.status && row.status !== "DONE") return false;
  const cache = Number.isInteger(row.cache_read_tokens) ? row.cache_read_tokens : 0;
  if (row.input_tokens < 0 || row.output_tokens < 0 || cache < 0) return false;
  if (row.input_tokens === 0 && row.output_tokens === 0 && cache === 0) return false;
  return RFC3339.test(row.created_at) && !Number.isNaN(Date.parse(row.created_at));
}

export function stepTimeOk(createdAt, now) {
  const t = Date.parse(createdAt);
  const earliest = Date.parse("2000-01-01T00:00:00Z");
  return t >= earliest && t <= now + 60 * 60 * 1000;
}
