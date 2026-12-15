import { execFileSync } from 'node:child_process';
import * as fsModule from 'node:fs';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, extname, join } from 'node:path';
import { Logger } from '../core/utils/Logger';

export interface ExportRequest {
  format?: unknown;
  columns?: unknown;
  rows?: unknown;
  tableName?: unknown;
  text?: unknown;
  base64?: unknown;
  filename?: unknown;
  clipboard?: unknown;
}

export interface ExportFile {
  filename: string;
  path: string;
  directory: string;
  bytes: number;
  rowCount: number;
  copiedToClipboard?: boolean;
}

type ExportFormat = 'csv' | 'tsv' | 'json' | 'sql';

/** 允许写入下载目录的导出扩展名。 */
const ALLOWED_EXTENSIONS = new Set(['.csv', '.tsv', '.json', '.xml', '.sql', '.txt', '.png']);

/** PNG 文件头，用于拒绝伪装成图片的任意内容。 */
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** macOS 剪贴板图片写入命令，独立于浏览器沙箱权限。 */
const PNG_COPY_COMMAND = '/usr/bin/osascript';

/** 把单元格值转换为导出文本，对象按 JSON 序列化。 */
function cellText(value: unknown): string {
  if (value === null || value === undefined) { return ''; }
  if (typeof value === 'object') {
    const text = JSON.stringify(value);
    return text === undefined ? String(value) : text;
  }
  return String(value);
}

/** 生成 CSV 或 TSV 文本，按分隔符与换行规则转义。 */
function renderDelimited(columns: string[], rows: unknown[][], format: ExportFormat): string {
  const delimiter = format === 'tsv' ? '\t' : ',';
  const escape = (value: unknown): string => {
    const text = cellText(value);
    return text.includes(delimiter) || /["\r\n]/.test(text)
      ? `"${text.replace(/"/g, '""')}"`
      : text;
  };
  const lines = [columns.map(escape).join(delimiter)];
  for (const row of rows) {
    lines.push(columns.map((_, index) => escape(row[index])).join(delimiter));
  }
  return lines.join(delimiter === '\t' ? '\n' : '\r\n');
}

/** 生成 JSON 记录数组，列名作为对象键。 */
function renderJson(columns: string[], rows: unknown[][]): string {
  const records = rows.map(row => {
    const record: Record<string, unknown> = {};
    columns.forEach((name, index) => { record[name] = row[index] ?? null; });
    return record;
  });
  return JSON.stringify(records, null, 2);
}

/** 把值转换为 SQL 字面量，字符串统一转义单引号。 */
function sqlLiteral(value: unknown): string {
  if (value === null || value === undefined) { return 'NULL'; }
  if (typeof value === 'number') { return String(value); }
  if (typeof value === 'boolean') { return value ? 'TRUE' : 'FALSE'; }
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
  return `'${text.replace(/'/g, "''")}'`;
}

/** 生成逐行 INSERT 语句。 */
function renderSql(columns: string[], rows: unknown[][], tableName: string): string {
  return rows
    .map(row => `INSERT INTO ${tableName} (${columns.join(', ')}) VALUES (${row.map(sqlLiteral).join(', ')});`)
    .join('\n');
}

/** 规范化导出格式，未知格式回退为 CSV。 */
function normalizeFormat(value: unknown): ExportFormat {
  const text = String(value ?? '').toLowerCase();
  return text === 'tsv' || text === 'json' || text === 'sql' ? text : 'csv';
}

/** 生成不含路径分隔符的导出文件名前缀。 */
function fileBase(tableName: unknown): string {
  const raw = String(tableName ?? '').trim() || 'query-result';
  const cleaned = raw
    .replace(/[^\p{L}\p{N}._-]+/gu, '_')
    .replace(/^[._]+/, '')
    .slice(0, 80);
  return cleaned || 'query-result';
}

/**
 * 规范化页面提供的导出文件名。
 *
 * 旧外壳会先在页面侧完成 CSV、TSV、XML 等格式的序列化，只把文本交给
 * daemon 写盘；这里去掉路径分隔符并限制扩展名，避免写出下载目录。
 */
function safeFilename(value: unknown): string {
  const raw = String(value ?? '').trim();
  const name = basename(raw)
    .replace(/[^\p{L}\p{N}._ ()-]+/gu, '_')
    .replace(/^[._]+/, '')
    .slice(0, 120);
  const candidate = name || 'query-result.txt';
  return ALLOWED_EXTENSIONS.has(extname(candidate).toLowerCase())
    ? candidate
    : `${candidate}.txt`;
}

/**
 * 解析图表导出的 PNG data URL。
 *
 * 页面只允许传 `data:image/png;base64,`，并校验解码后的文件头，避免把
 * 任意二进制内容写进下载目录。
 */
function decodePngDataUrl(value: string): Buffer {
  const match = /^data:image\/png;base64,([A-Za-z0-9+/=\s]+)$/i.exec(value.trim());
  if (!match) {
    throw new Error('仅支持 PNG data URL');
  }
  const payload = match[1].replace(/\s+/g, '');
  if (!payload || payload.length % 4 !== 0) {
    throw new Error('PNG base64 内容不合法');
  }
  const buffer = Buffer.from(payload, 'base64');
  if (buffer.length <= PNG_SIGNATURE.length || !buffer.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
    throw new Error('PNG 文件头不合法');
  }
  return buffer;
}

/**
 * 把 PNG 数据直接写入 macOS 系统剪贴板。
 *
 * 页面运行在受限 iframe 中，clipboard-write 与 execCommand 均可能被拒绝；
 * daemon 以本机进程身份调用系统命令，保证“复制图片”真正写入剪贴板。
 *
 * @param buffer PNG 二进制内容
 * @returns 是否写入成功；非 macOS 或系统命令失败时返回 false
 */
function copyPngToClipboard(buffer: Buffer): boolean {
  if (process.platform !== 'darwin') { return false; }
  const tempFile = join(
    process.env.TMPDIR || '/tmp',
    `sqlens-clipboard-${process.pid}-${Date.now()}.png`,
  );
  writeFileSync(tempFile, buffer, { mode: 0o600 });
  try {
    const script = `set the clipboard to (read (POSIX file "${tempFile}") as «class PNGf»)`;
    execFileSync(PNG_COPY_COMMAND, ['-e', script], { stdio: 'ignore', timeout: 10_000 });
    return true;
  } catch (error) {
    Logger.getInstance().logError(
      `复制 PNG 到系统剪贴板失败：${error instanceof Error ? error.message : String(error)}`,
      error,
    );
    return false;
  } finally {
    try {
      const { unlinkSync } = requireNodeFs();
      unlinkSync(tempFile);
    } catch {
      /* 临时文件清理失败不影响复制结果 */
    }
  }
}

/**
 * 返回 Node 文件系统模块，供动态清理临时剪贴板文件。
 *
 * 顶层已经导入 mkdirSync 与 writeFileSync，这里只补充 unlinkSync，避免
 * 改变现有导入结构。
 */
function requireNodeFs() {
  return fsModule;
}

/** 在目标目录内生成不覆盖已有文件的路径，并以独占方式写入文本或二进制内容。 */
function writeUnique(
  directory: string,
  filename: string,
  content: string | Buffer,
): { filename: string; path: string } {
  const extension = extname(filename);
  const stem = basename(filename, extension);
  for (let index = 0; index < 1000; index += 1) {
    const candidate = index === 0 ? filename : `${stem} (${index})${extension}`;
    const target = join(directory, candidate);
    try {
      if (typeof content === 'string') {
        writeFileSync(target, content, { encoding: 'utf8', flag: 'wx' });
      } else {
        writeFileSync(target, content, { flag: 'wx' });
      }
      return { filename: candidate, path: target };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') { throw error; }
    }
  }
  throw new Error('无法生成唯一的导出文件名');
}

/**
 * 查询结果导出服务。
 *
 * 宿主页面运行在受限 iframe 中，浏览器侧的 `<a download>` 可能被静默丢弃，
 * 页面无法判断文件是否真正生成。这里由本机 daemon 直接写入下载目录，再把
 * 真实路径返回页面，确保“导出成功”与磁盘文件一致。
 */
export class ExportResultsService {
  private readonly logger = Logger.getInstance();

  /**
   * 把查询结果写入本机下载目录。
   *
   * @param input 页面传来的格式、列名、行数据与表名
   * @param directory 目标目录，测试可显式传入；默认使用系统下载目录
   */
  save(input: ExportRequest, directory?: string): ExportFile {
    const clipboard = input.clipboard === true;
    if (clipboard && typeof input.base64 === 'string') {
      const buffer = decodePngDataUrl(input.base64);
      const copiedToClipboard = copyPngToClipboard(buffer);
      if (!copiedToClipboard) {
        throw new Error('当前系统不支持直接复制图片');
      }
      this.logger.logInfo(`复制图表 PNG 到系统剪贴板（${buffer.length} 字节）`);
      return {
        filename: safeFilename(input.filename || 'chart.png'),
        path: '',
        directory: '',
        bytes: buffer.length,
        rowCount: 0,
        copiedToClipboard: true,
      };
    }
    const targetDir = directory || process.env.SQLENS_EXPORT_DIR || join(homedir(), 'Downloads');
    mkdirSync(targetDir, { recursive: true });

    const providedBase64 = typeof input.base64 === 'string' ? input.base64 : null;
    if (providedBase64 !== null) {
      const buffer = decodePngDataUrl(providedBase64);
      const targetName = safeFilename(input.filename || 'chart.png');
      if (extname(targetName).toLowerCase() !== '.png') {
        throw new Error('图表导出仅支持 .png 文件');
      }
      const { filename, path } = writeUnique(targetDir, targetName, buffer);
      this.logger.logInfo(`导出图表 PNG：${path}（${buffer.length} 字节）`);
      return { filename, path, directory: targetDir, bytes: buffer.length, rowCount: 0 };
    }

    const providedText = typeof input.text === 'string' ? input.text : null;
    if (providedText !== null) {
      const targetName = safeFilename(input.filename);
      const { filename, path } = writeUnique(targetDir, targetName, providedText);
      const bytes = Buffer.byteLength(providedText, 'utf8');
      this.logger.logInfo(`导出结果文本：${path}（${bytes} 字节）`);
      return { filename, path, directory: targetDir, bytes, rowCount: 0 };
    }

    const columns = Array.isArray(input.columns)
      ? input.columns.map(column => String(column ?? '')).filter(Boolean)
      : [];
    const rows = Array.isArray(input.rows)
      ? input.rows.filter((row): row is unknown[] => Array.isArray(row))
      : [];
    const format = normalizeFormat(input.format);
    const tableName = String(input.tableName ?? '').trim() || 'query-result';
    const base = fileBase(tableName);

    let text = '';
    if (format === 'json') {
      text = renderJson(columns, rows);
    } else if (format === 'sql') {
      text = renderSql(columns, rows, tableName);
    } else {
      text = renderDelimited(columns, rows, format);
    }

    const { filename, path } = writeUnique(targetDir, `${base}.${format}`, text);
    const bytes = Buffer.byteLength(text, 'utf8');
    this.logger.logInfo(`导出查询结果：${path}（${rows.length} 行，${bytes} 字节）`);
    return { filename, path, directory: targetDir, bytes, rowCount: rows.length };
  }
}
