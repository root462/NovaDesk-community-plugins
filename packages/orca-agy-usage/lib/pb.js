// 与 NovaDesk internal/sessions/antigravity_app.go 的 pbWalk 相同：
// 只展开 varint 和 length-delimited，定宽字段跳过。

export function pbWalk(input, field) {
  const b = Buffer.isBuffer(input) ? input : Buffer.from(input ?? []);
  let i = 0;
  while (i < b.length) {
    const tag = readUvarint(b, i);
    if (tag.n <= 0 || tag.v < 8) return false;
    i += tag.n;
    const num = Number(tag.v >> 3n);
    const wire = Number(tag.v & 7n);
    if (wire === 0) {
      const v = readUvarint(b, i);
      if (v.n <= 0) return false;
      i += v.n;
      field(num, v.v, null);
    } else if (wire === 1) {
      if (i + 8 > b.length) return false;
      i += 8;
    } else if (wire === 2) {
      const len = readUvarint(b, i);
      if (len.n <= 0 || len.v > BigInt(b.length - (i + len.n))) return false;
      i += len.n;
      const end = i + Number(len.v);
      field(num, 0n, b.subarray(i, end));
      i = end;
    } else if (wire === 5) {
      if (i + 4 > b.length) return false;
      i += 4;
    } else {
      return false;
    }
  }
  return true;
}

function readUvarint(b, i) {
  let x = 0n;
  let s = 0n;
  let n = 0;
  while (i + n < b.length && n < 10) {
    const c = b[i + n];
    n++;
    x |= BigInt(c & 0x7f) << s;
    if ((c & 0x80) === 0) return { v: x, n };
    s += 7n;
  }
  return { v: 0n, n: 0 };
}

// google.protobuf.Timestamp。没有秒，或秒、纳秒超出范围，视为未知。
export function pbTime(buf) {
  let sec = 0n;
  let nanos = 0n;
  if (!pbWalk(buf, (num, v, d) => {
    if (d) return;
    if (num === 1) sec = v;
    else if (num === 2) nanos = v;
  })) return null;
  if (sec === 0n || sec > 1n << 40n || nanos >= 1_000_000_000n) return null;
  return Number(sec) * 1000 + Number(nanos) / 1e6;
}

// 部署名 gemini-3.8-flash-n / gemini-4-argon-d 还原成模型 id。
export function geminiDeployment(m) {
  const i = m.lastIndexOf("-");
  if (i < 0 || m.length - i !== 2) return m;
  const ch = m.charCodeAt(i + 1);
  if (ch < 97 || ch > 122) return m;
  const base = m.slice(0, i);
  if (!base.startsWith("gemini-") || base.length === "gemini-".length) return m;
  return base;
}

// gen_metadata.data 的模型名：field 1 里的 19，否则 21，否则 22。
export function agAppModel(buf) {
  const named = ["", "", ""];
  pbWalk(buf, (num, _v, d) => {
    if (num !== 1 || !d) return;
    pbWalk(d, (n, _v2, inner) => {
      if (!inner) return;
      if (n === 19) named[0] = inner.toString("utf8").trim();
      else if (n === 21) named[1] = inner.toString("utf8").trim();
      else if (n === 22) named[2] = inner.toString("utf8").trim();
    });
  });
  for (const m of named) {
    if (m && m.length <= 200) return geminiDeployment(m);
  }
  return "";
}

// field 1.20 的 last_step_index n 对应步骤 n+1。
export function agyGenStep(buf) {
  let step = null;
  pbWalk(buf, (num, _v, d) => {
    if (num !== 1 || !d) return;
    pbWalk(d, (n, _v2, inner) => {
      if (n !== 20 || !inner) return;
      let key = "";
      let val = "";
      pbWalk(inner, (nn, _vv, dd) => {
        if (!dd) return;
        if (nn === 1) key = dd.toString("utf8");
        else if (nn === 2) val = dd.toString("utf8");
      });
      if (key === "last_step_index") {
        const i = Number.parseInt(val.trim(), 10);
        if (Number.isInteger(i) && i >= 0) step = i + 1;
      }
    });
  });
  return step;
}

export function stepGenerator(buf) {
  let gen = 0;
  pbWalk(buf, (num, _v, d) => {
    if (num !== 20 || !d) return;
    pbWalk(d, (n, v, inner) => {
      if (n === 3 && !inner) gen = Number(v);
    });
  });
  return gen;
}

// 步骤 metadata 的 1 开始、6 首个内容、7 结束，毫秒。未知则为 0。
export function stepTimes(buf) {
  let start = null;
  let first = null;
  let end = null;
  pbWalk(buf, (num, _v, d) => {
    if (!d) return;
    if (num === 1) start = pbTime(d);
    else if (num === 6) first = pbTime(d);
    else if (num === 7) end = pbTime(d);
  });
  if (start == null || end == null || end < start) return { ms: 0, ttft: 0 };
  const ms = Math.max(Math.round(end - start), 1);
  let ttft = 0;
  if (first != null && first >= start && first <= end) ttft = Math.max(Math.round(first - start), 1);
  return { ms, ttft };
}
