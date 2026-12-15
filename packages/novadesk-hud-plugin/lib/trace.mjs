// trace 增量响应合并：纯函数，输入原始响应与上一状态，输出新状态。

/** 创建空 trace 状态。 */
export function createTraceState() {
  return { pid: null, seq: -1, routes: new Map() };
}

/**
 * 合并一次 trace 响应。
 * - pid 变化或 seq 变小 → 清空重建；
 * - 按 id 覆盖更新；
 * - ids[] 之外的条目删除。
 * @param {{ pid: any, seq: number, routes: Map<any, object> }} state 上一状态
 * @param {object} response 原始 trace 响应（含 pid/seq/ids/routes）
 * @returns {{ pid: any, seq: number, routes: Map<any, object> }} 新状态
 */
export function mergeTrace(state, response) {
  const pid = response?.pid;
  const seq = Number(response?.seq ?? -1);

  if (pid !== state.pid || seq < state.seq) {
    const routes = new Map();
    for (const route of response?.routes ?? []) {
      if (route && route.id != null) routes.set(route.id, route);
    }
    return { pid, seq, routes };
  }

  const routes = new Map(state.routes);
  for (const route of response?.routes ?? []) {
    if (route && route.id != null) routes.set(route.id, route);
  }
  const ids = response?.ids ?? [];
  for (const key of [...routes.keys()]) {
    if (!ids.includes(key)) routes.delete(key);
  }
  return { pid, seq, routes };
}

/** 取进行中（done 非 true）的路由列表。 */
export function activeRoutes(state) {
  return [...state.routes.values()].filter((route) => route.done !== true);
}
