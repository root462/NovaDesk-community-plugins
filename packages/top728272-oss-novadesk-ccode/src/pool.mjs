import { POOL_LEAST_USED, POOL_OFF, POOL_ROUND_ROBIN } from "./constants.mjs";
import { toNumber } from "./util.mjs";

const ALIASES = {
  off: POOL_OFF,
  none: POOL_OFF,
  single: POOL_OFF,
  "round-robin": POOL_ROUND_ROBIN,
  round_robin: POOL_ROUND_ROBIN,
  roundrobin: POOL_ROUND_ROBIN,
  rr: POOL_ROUND_ROBIN,
  rotate: POOL_ROUND_ROBIN,
  "least-used": POOL_LEAST_USED,
  least_used: POOL_LEAST_USED,
  leastused: POOL_LEAST_USED,
  least: POOL_LEAST_USED,
};

export function normalizePoolMode(value) {
  const raw = String(value ?? "")
    .trim()
    .toLowerCase();
  return ALIASES[raw] ?? POOL_OFF;
}

export function score(snapshot) {
  if (!snapshot) return -1;
  if (toNumber(snapshot.backoffMsLeft, 0) > 0) return -1;
  return (
    toNumber(snapshot.slotsFree, 0) * 1000 + toNumber(snapshot.windowFree, 0)
  );
}

export function selectIndex(snapshots, { mode = POOL_OFF, cursor = 0 } = {}) {
  const list = Array.isArray(snapshots) ? snapshots : [];
  if (list.length === 0) return -1;
  const normalized = normalizePoolMode(mode);

  if (normalized === POOL_ROUND_ROBIN) {
    return Math.abs(Math.trunc(toNumber(cursor, 0))) % list.length;
  }

  if (normalized === POOL_LEAST_USED) {
    let best = -1;
    let bestScore = -Infinity;
    let bestReset = Infinity;
    for (let index = 0; index < list.length; index += 1) {
      const current = score(list[index]);
      const resetAt = toNumber(list[index]?.resetAt, 0) || Infinity;
      if (
        current > bestScore ||
        (current === bestScore && resetAt < bestReset)
      ) {
        best = index;
        bestScore = current;
        bestReset = resetAt;
      }
    }
    return best;
  }

  return 0;
}

export function nextCursor(cursor, count) {
  const size = Math.max(0, Math.trunc(toNumber(count, 0)));
  if (size === 0) return 0;
  return (Math.trunc(toNumber(cursor, 0)) + 1) % size;
}
