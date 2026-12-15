/** 语言模块的类型声明，供 React 面板以 TypeScript 方式复用。 */

export const SUPPORTED_LOCALES: readonly string[];
export const DEFAULT_LOCALE: string;
export const messages: Readonly<Record<string, string>>;
export const sourceAliases: Readonly<Record<string, string>>;

/** 将语言代码归一化为受支持的语言包。 */
export function normalizeLocale(raw: unknown): string;

/** 从当前页面 hash 读取语言代码。 */
export function localeFromHash(): string;

/** 读取当前页面语言。 */
export function getLocale(): string;

/** 设置当前页面语言。 */
export function setLocale(locale: unknown): string;

/** 按当前语言翻译文案并填充占位符。 */
export function t(key: unknown, ...args: unknown[]): string;
