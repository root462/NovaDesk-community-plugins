/**
 * i18n for the webview (React) side.
 *
 * 统一复用主页面语言模块，避免维护第二套字典；
 * 这里只保留 React 侧需要的语言常量与聚合导出。
 */

import { setLocale as applyLocale, t as translate } from '../../../web/src/locale.js';

export type Locale = 'en' | 'zh';

declare global {
  interface Window {
    __LOCALE__?: string;
  }
}

/** 读取宿主注入的语言代码，无法识别时回退英文。 */
function detectLocale(): Locale {
  const raw = (typeof window !== 'undefined' && window.__LOCALE__) || 'en';
  return raw.toLowerCase().startsWith('zh') ? 'zh' : 'en';
}

/** 初始化 React 面板语言，使其与主页面共用同一份字典。 */
export const locale: Locale = (() => {
  const next = detectLocale();
  if (typeof document !== 'undefined') { applyLocale(next); }
  return next;
})();

/** 按当前语言翻译 React 面板文案，并填充 {0}、{1} 等占位符。 */
export function t(key: string, ...args: unknown[]): string {
  return translate(key, ...args);
}

export const i18n = { locale, t };
