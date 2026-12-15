import { chmodSync, existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * 返回 Sqlens 的配置目录。
 *
 * 与设置文件保持一致：优先使用 SQLENS_PAGE_CONFIG，其次遵循
 * XDG_CONFIG_HOME，最后回落到 ~/.config/novadesk/sqlens-page。
 */
export function sqlensConfigDir(): string {
  return process.env.SQLENS_PAGE_CONFIG
    || join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'novadesk', 'sqlens-page');
}

/**
 * 确保目录存在且权限为 0700。
 *
 * 会话与 agent 配置包含对话内容，目录不允许其他用户读取；已存在的目录
 * 也统一收紧权限，避免早期版本遗留的宽松权限。
 */
export function ensurePrivateDir(dir: string): string {
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  try {
    chmodSync(dir, 0o700);
  } catch {
    /* 文件系统不支持 chmod 时保留现有权限 */
  }
  return dir;
}
