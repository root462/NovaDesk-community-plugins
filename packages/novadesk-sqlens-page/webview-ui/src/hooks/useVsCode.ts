/**
 * Bridge for communicating with the Sqlens page host.
 *
 * The original implementation wrapped acquireVsCodeApi(); the NovaDesk page
 * exposes the same three operations through window.__SQLENS_PANEL__ so the
 * panels can run unchanged in a normal browser tab.
 */

interface PanelApi {
  postMessage(message: unknown): void;
  getState(): unknown;
  setState(state: unknown): void;
}

declare global {
  interface Window {
    __SQLENS_PANEL__?: PanelApi;
  }
}

const STATE_PREFIX = 'sqlens.reactPanel.';

/**
 * 返回宿主桥接对象。
 *
 * 页面脚本先于 React 产物加载，正常情况下对象一定存在；缺失时退化为
 * 空实现，避免单个面板因宿主未就绪而崩溃。
 */
function getApi(): PanelApi {
  const api = typeof window !== 'undefined' ? window.__SQLENS_PANEL__ : undefined;
  if (api) {
    return api;
  }
  return {
    postMessage: () => undefined,
    getState: () => undefined,
    setState: () => undefined,
  };
}

/** 把消息发送给页面桥接层，再由桥接层转交 daemon 或旧壳。 */
export function postMessage(message: unknown): void {
  getApi().postMessage(message);
}

/** 读取当前面板持久化的状态。 */
export function getState<T>(): T | undefined {
  return getApi().getState() as T | undefined;
}

/** 持久化当前面板状态，供重新挂载后恢复列布局等偏好。 */
export function setState<T>(state: T): void {
  getApi().setState(state);
}

/**
 * Subscribe to messages from the page host.
 * Returns an unsubscribe function.
 */
export function onMessage(handler: (message: any) => void): () => void {
  const api = getApi() as PanelApi & { subscribe?: (fn: (message: any) => void) => () => void };
  if (typeof api.subscribe === 'function') {
    return api.subscribe(handler);
  }
  const listener = (event: MessageEvent) => {
    handler(event.data);
  };
  window.addEventListener('message', listener);
  return () => window.removeEventListener('message', listener);
}

/** 读取按面板实例隔离的本地状态，避免多个页签互相覆盖。 */
export function readPanelState<T>(instanceId: string): T | undefined {
  try {
    const raw = sessionStorage.getItem(`${STATE_PREFIX}${instanceId}`);
    return raw ? JSON.parse(raw) as T : undefined;
  } catch {
    return undefined;
  }
}

/** 写入按面板实例隔离的本地状态。 */
export function writePanelState<T>(instanceId: string, state: T): void {
  try {
    sessionStorage.setItem(`${STATE_PREFIX}${instanceId}`, JSON.stringify(state));
  } catch {
    /* 存储不可用时忽略 */
  }
}
