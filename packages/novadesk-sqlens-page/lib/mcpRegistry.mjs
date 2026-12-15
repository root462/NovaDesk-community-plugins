/**
 * novadesk Library 的 MCP 条目注册。
 *
 * novadesk 从 `~/.config/novadesk/library.json` 读取 MCP 服务清单，再按
 * `applied` 下发给各助手。novadesk 加载本插件时会自动生成名为
 * `novadesk-sqlens-page` 的条目，指向 novadesk 自己的插件工具网关；本模块
 * 复用该条目，只补充请求头与下发助手，避免同一套工具出现两条记录。
 */

import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

/** Library 中使用的条目名，与 novadesk 插件自动生成的条目保持一致。 */
const ENTRY_NAME = "novadesk-sqlens-page";
/** 需要清理的历史条目名，避免同名工具重复下发。 */
const LEGACY_NAMES = new Set(["novadesk-sqlens", "sqlens-novadesk"]);
/** 新建条目时默认下发的助手。 */
const DEFAULT_AGENTS = ["claude", "codex"];

/**
 * 判断条目是否指向本机回环地址。
 *
 * 旧版本插件会写入名为 `sqlens` 的条目，指向 `127.0.0.1:37421`；这类
 * 本地条目与 novadesk 自动生成的条目工具集重复，需要清理。指向外网的
 * 同名条目不动，避免误删用户自建配置。
 *
 * @param {unknown} value 条目 URL
 * @returns {boolean} 是否为本地回环地址
 */
function isLoopbackUrl(value) {
  try {
    const url = new URL(String(value || ""));
    return ["127.0.0.1", "localhost", "::1", "[::1]"].includes(url.hostname);
  } catch {
    return false;
  }
}

/**
 * 判断条目是否由 novadesk 托管。
 *
 * novadesk 生成的条目带有 `plugin` 或 `local` 标记，URL 走 novadesk 的
 * 工具网关。这类条目只更新请求头与助手列表，不能改写传输方式与 URL，
 * 否则会破坏 novadesk 自身的工具路由。
 *
 * @param {object} entry Library 中的 MCP 条目
 * @returns {boolean} 是否为 novadesk 托管条目
 */
function isNovaDeskManaged(entry) {
  if (!entry) { return false; }
  if (entry.plugin || entry.local) { return true; }
  return /\/mcp\/novadesk\/tools\//.test(String(entry.url || ""));
}

/**
 * 返回 Library 配置文件路径。
 *
 * @returns {string} 绝对路径
 */
export function libraryFilePath() {
  if (process.env.SQLENS_LIBRARY_FILE) { return process.env.SQLENS_LIBRARY_FILE; }
  const base = process.env.XDG_CONFIG_HOME || join(homedir(), ".config");
  return join(base, "novadesk", "library.json");
}

/**
 * 读取 Library 内容。
 *
 * 文件缺失时返回空骨架；JSON 损坏时抛出错误，由调用方记录日志并跳过
 * 注册，避免覆盖用户已有配置。
 *
 * @param {string} file Library 路径
 * @returns {{data:object, text:string}} 解析结果与原始文本
 */
function readLibrary(file) {
  if (!existsSync(file)) {
    return {
      data: { instructions: "", mcp: [], skills: [], applied: {}, icons: {} },
      text: "",
    };
  }
  const text = readFileSync(file, "utf8");
  const data = JSON.parse(text);
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("Library 根节点不是对象");
  }
  return { data, text };
}

/**
 * 推断 Library 的缩进与结尾换行，写入时保持原有风格。
 *
 * @param {string} text 原始文本
 * @returns {{indent:string, trailingNewline:boolean}} 格式信息
 */
function detectFormat(text) {
  const match = /\n([ \t]+)"/.exec(text || "");
  return {
    indent: match ? match[1] : "  ",
    trailingNewline: !text || text.endsWith("\n"),
  };
}

/**
 * 以原子方式写入 Library。
 *
 * 先写同目录临时文件再重命名，避免 novadesk 读到半截 JSON。
 *
 * @param {string} file 目标路径
 * @param {string} content 完整内容
 */
function writeAtomic(file, content) {
  mkdirSync(dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, content, { mode: 0o600 });
  try { chmodSync(temp, 0o600); } catch { /* 权限收紧失败不影响写入 */ }
  renameSync(temp, file);
}

/**
 * 把端点与令牌注册到 Library。
 *
 * 已存在 `novadesk-sqlens-page` 条目时，novadesk 托管的条目只更新 headers
 * 与 agents，保留 URL 与传输方式；非托管条目才补齐 transport、url，
 * 并清理与 http 互斥的旧字段。最后把条目名追加到各助手的
 * `applied[agent].mcp`，保证 novadesk 会真正下发配置。
 *
 * @param {{url:string, token:string, file?:string, agents?:string[]}} options 注册参数
 * @returns {{updated:boolean, file:string, entry:object|null, removed:string[]}} 注册结果
 */
export function registerSqlensMcp(options) {
  const file = options.file || libraryFilePath();
  const url = String(options.url || "").trim();
  const token = String(options.token || "").trim();
  if (!url || !token) {
    return { updated: false, file, entry: null, removed: [] };
  }

  const { data, text } = readLibrary(file);
  const before = JSON.stringify(data);
  const format = detectFormat(text);

  if (!Array.isArray(data.mcp)) { data.mcp = []; }
  if (!Array.isArray(data.skills)) { data.skills = []; }
  if (!data.applied || typeof data.applied !== "object" || Array.isArray(data.applied)) {
    data.applied = {};
  }

  const removed = [];
  data.mcp = data.mcp.filter(item => {
    if (!item || typeof item !== "object") { return true; }
    // 历史条目名直接清理；旧版插件写入的本地 `sqlens` 条目同样清理，
    // 但只限回环地址，避免误删用户自建的同名远端配置。
    const legacyLocal = item.name === "sqlens" && isLoopbackUrl(item.url);
    if (LEGACY_NAMES.has(item.name) || legacyLocal) {
      removed.push(item.name);
      return false;
    }
    return true;
  });

  let entry = data.mcp.find(item => item?.name === ENTRY_NAME);
  if (!entry) {
    entry = {
      name: ENTRY_NAME,
      transport: "http",
      url,
      headers: {},
      agents: Array.isArray(options.agents) && options.agents.length > 0
        ? [...options.agents]
        : [...DEFAULT_AGENTS],
    };
    data.mcp.push(entry);
  }

  // novadesk 托管的条目由 novadesk 维护 URL 与传输方式，这里只补 headers
  // 与 agents，避免把工具网关地址改成本插件的直连地址。
  if (!isNovaDeskManaged(entry)) {
    entry.transport = "http";
    entry.url = url;
    // 旧的 stdio 配置字段与 http 传输互斥，迁移时一并清理。
    delete entry.command;
    delete entry.args;
    delete entry.env;
  }
  entry.headers = { ...(entry.headers && typeof entry.headers === "object" ? entry.headers : {}) };
  entry.headers.Authorization = `Bearer ${token}`;

  const agents = Array.isArray(entry.agents) && entry.agents.length > 0
    ? entry.agents.filter(item => typeof item === "string" && item)
    : [...DEFAULT_AGENTS];
  entry.agents = agents;

  for (const agent of agents) {
    const applied = data.applied[agent] && typeof data.applied[agent] === "object"
      ? data.applied[agent]
      : (data.applied[agent] = {});
    if (!Array.isArray(applied.mcp)) { applied.mcp = []; }
    if (!applied.mcp.includes(ENTRY_NAME)) { applied.mcp.push(ENTRY_NAME); }
  }

  // 条目被清理后，各助手 `applied` 中仍可能留有悬空引用；保留下来会让
  // novadesk 下发一个不存在的条目，因此一并剔除。
  if (removed.length > 0) {
    for (const agent of Object.keys(data.applied)) {
      const applied = data.applied[agent];
      if (!applied || typeof applied !== "object" || !Array.isArray(applied.mcp)) { continue; }
      applied.mcp = applied.mcp.filter(name => !removed.includes(name));
    }
  }

  if (JSON.stringify(data) === before) {
    return { updated: false, file, entry, removed };
  }

  const body = JSON.stringify(data, null, format.indent);
  writeAtomic(file, format.trailingNewline ? `${body}\n` : body);
  return { updated: true, file, entry, removed };
}
