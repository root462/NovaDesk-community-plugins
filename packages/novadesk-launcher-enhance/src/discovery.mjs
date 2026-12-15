import { join } from 'node:path';
import { homedir } from 'node:os';
import { command, where, exists, resolveCommand, appInventory, processInventory, desktopRunning } from './system.mjs';

export const mappings = Object.freeze({
  'Claude Code': { id: 'claude', commands: ['claude'], kind: 'cli' },
  'Codex': { id: 'codex-cli', commands: ['codex'], kind: 'cli' },
  'Gemini CLI': { id: 'gemini', commands: ['gemini'], kind: 'cli' },
  'Antigravity CLI': { id: 'antigravity-cli', commands: ['antigravity'], kind: 'cli' },
  'OpenCode': { id: 'opencode', commands: ['opencode'], apps: ['OpenCode'], kind: 'cli' },
  'Pi': { id: 'pi', commands: ['pi'], kind: 'cli' },
  'omp': { id: 'omp', commands: ['omp'], kind: 'cli' },
  'DeepSeek Harness': { id: 'dsh', commands: ['dsh'], kind: 'cli' },
  'VS Code': { id: 'vscode', commands: ['code'], apps: ['Visual Studio Code'], paths: ['Microsoft VS Code/Code.exe'], kind: 'desktop' },
  'VS Code Insiders': { id: 'vscode-insiders', commands: ['code-insiders'], apps: ['Visual Studio Code - Insiders'], kind: 'desktop' },
  'VSCodium': { id: 'vscodium', commands: ['codium'], apps: ['VSCodium'], kind: 'desktop' },
  'ZCode': { id: 'zcode', apps: ['ZCode'], paths: ['ZCode/ZCode.exe'], kind: 'desktop' },
  'WorkBuddy AI': { id: 'workbuddy-ai', apps: ['WorkBuddy AI'], paths: ['WorkBuddyAI/WorkBuddyAI.exe'], kind: 'desktop' },
  'WorkBuddy': { id: 'workbuddy', apps: ['WorkBuddy'], kind: 'desktop' },
  'Tuanjie Cowork': { id: 'tuanjie-cowork', commands: ['codely'], apps: ['Tuanjie Cowork', 'Codely', '团结协作'], paths: ['Codely/Codely.exe', 'Tuanjie Cowork/Tuanjie Cowork.exe'], kind: 'desktop' },
  'Claude Desktop': { id: 'claude-desktop', apps: ['Claude'], paths: ['Claude/Claude.exe'], kind: 'desktop' },
  'Zed': { id: 'zed', commands: ['zed'], apps: ['Zed'], kind: 'desktop' },
  'Cursor CLI': { id: 'cursor-cli', commands: ['cursor-agent', 'agent'], kind: 'cli' },
  'Copilot CLI': { id: 'copilot', commands: ['copilot'], kind: 'cli' },
  'Kimi Code': { id: 'kimi', commands: ['kimi'], kind: 'cli' },
  'Qwen Code': { id: 'qwen', commands: ['qwen'], kind: 'cli' },
  'Goose': { id: 'goose', commands: ['goose'], kind: 'cli' },
  'Crush': { id: 'crush', commands: ['crush'], kind: 'cli' },
  'Droid': { id: 'droid', commands: ['droid'], kind: 'cli' },
  'Mistral Vibe': { id: 'vibe', commands: ['vibe'], kind: 'cli' }
});
export function parseAgents(text) {
  return text.replace(/\x1b\[[0-9;]*m/g, '').split(/\r?\n/).flatMap(line => {
    const match = /^\s{0,4}(.+?)\s{2,}(\S.*)$/.exec(line.trimEnd());
    if (!match) return [];
    return [{ name: match[1].trim(), detail: match[2].trim(), configured: !/^(?:not detected|CLI not found|未检测到|未安装)/i.test(match[2]) && /(?:[~\\/]\S|provider\s|novadesk\/)/i.test(match[2]) }];
  });
}
export function pluginSkinState(list) {
  const isSkin = p => /(?:codex[-_]dreamskin|codex-dreamskin-novadesk)/i.test(p.spec || p.name || '');
  const installed = [...(list.plugins || []), ...(list.loaded || [])].filter(isSkin);
  if (!installed.length) return 'absent';
  return (list.loaded || []).some(isSkin) || installed.some(p => p.off === false || p.enabled === true) ? 'enabled' : installed.every(p => p.off === true || p.enabled === false) ? 'disabled' : 'unreachable';
}
export async function novadeskCommand(args) {
  const files = await where('novadesk');
  const file = files.find(x => /\.com$/i.test(x)) || files.find(x => /\.exe$/i.test(x));
  if (!file) throw new Error('找不到 NovaDesk 命令行。请在 NovaDesk 设置 → 关于 → 命令行中添加 PATH。');
  return command(file, args);
}
let pluginsRetained, pluginsAt = 0, pluginsPending;
export async function plugins() {
  if (pluginsPending) return structuredClone(await pluginsPending);
  if (pluginsRetained && Date.now() - pluginsAt < 15000) return structuredClone(pluginsRetained);
  pluginsPending = novadeskCommand(['plugin', 'list', '--json']).then(JSON.parse);
  try { pluginsRetained = await pluginsPending; pluginsAt = Date.now(); return structuredClone(pluginsRetained); }
  finally { pluginsPending = undefined; }
}
function stableId(name) { return `agent-${Buffer.from(name).toString('hex')}`; }
async function resolveRow(agent, inventory) {
  const map = mappings[agent.name];
  const id = map?.id || stableId(agent.name);
  let launch = null;
  let kind = map?.kind || 'desktop';
  const apps = map?.apps || [agent.name];
  const link = (inventory.links || []).find(x => apps.some(n => n.toLowerCase() === x.name.toLowerCase()) && !x.args && /\.exe$/i.test(x.file));
  if (link && await exists(link.file)) { launch = { file: link.file, args: [] }; kind = 'desktop'; }
  if (!launch) for (const path of map?.paths || []) {
    const file = join(process.env.LOCALAPPDATA || '', 'Programs', path);
    if (await exists(file)) { launch = { file, args: [] }; break; }
  }
  if (!launch) for (const cmd of map?.commands || []) {
    launch = await resolveCommand(cmd);
    if (launch) break;
  }
  if (map?.kind === 'cli' && kind === 'desktop') {
    for (const cmd of map.commands || []) {
      const cli = await resolveCommand(cmd);
      if (cli) { launch = cli; kind = 'cli'; break; }
    }
  }
  // Claude's official standalone installer does not always add its bin directory to PATH.
  if (!launch && agent.name === 'Claude Code') {
    const file = join(homedir(), '.local', 'bin', 'claude.exe');
    if (await exists(file)) launch = { file, args: [] };
  }
  return { id, name: agent.name === 'Codex' ? 'Codex CLI' : agent.name, configured: agent.configured, installed: !!launch, kind, launch, detail: agent.detail, unavailableReason: launch ? null : map ? '未找到可验证的可执行文件；请安装应用或将命令加入 PATH。' : '没有匹配的已注册桌面程序；此智能体仍显示在列表中。' };
}
async function discoverCatalog({ getApps = appInventory, runNovaDesk = novadeskCommand } = {}) {
  const [supportedText, configuredText, apps] = await Promise.all([runNovaDesk(['agents']), runNovaDesk(['ls']), getApps()]);
  const supported = parseAgents(supportedText);
  const configured = new Map(parseAgents(configuredText).map(a => [a.name, a]));
  for (const a of configured.values()) if (!supported.some(s => s.name === a.name)) supported.push(a);
  const rows = await Promise.all(supported.filter(a => configured.has(a.name) || a.configured).map(a => resolveRow(configured.get(a.name) || a, apps)));
  const codexRoot = apps.codex?.[0]?.InstallLocation;
  const codexFiles = [];
  if (codexRoot) for (const name of ['ChatGPT.exe', 'Codex.exe']) {
    const file = join(codexRoot, 'app', name);
    if (await exists(file)) codexFiles.push(file);
  }
  const desktopLaunch = codexFiles.length ? { file: codexFiles[0], args: [], aliases: codexFiles } : null;
  rows.unshift({ id: 'codex-desktop', name: 'Codex 桌面端', configured: configured.has('Codex') && configured.get('Codex').configured, installed: !!desktopLaunch, kind: 'desktop', launch: desktopLaunch, detail: '独立桌面应用 · 支持 DreamSkin 联动', unavailableReason: desktopLaunch ? null : '未检测到 Microsoft Store Codex 桌面应用。' });
  return { rows, supportedCount: supported.length };
}
export function createDiscovery({ getApps = appInventory, getProcesses = processInventory, runNovaDesk = novadeskCommand, now = Date.now, catalogTtl = 60000, processTtl = 2000 } = {}) {
  let catalog, catalogAt = -Infinity, catalogPending;
  let processes, processesAt = -Infinity, processesPending;
  function catalogSnapshot() {
    if (!catalogPending && (!catalog || now() - catalogAt >= catalogTtl)) {
      catalogPending = discoverCatalog({ getApps, runNovaDesk }).then(value => {
        catalog = value; catalogAt = now(); return value;
      }).finally(() => { catalogPending = undefined; });
      // Keep the last catalog usable while installations/configuration refresh in the background.
      // A failed refresh is retried on the next request, never cached as a successful scan.
      if (catalog) catalogPending.catch(() => {});
    }
    return catalog || catalogPending;
  }
  function processSnapshot() {
    if (processesPending) return processesPending;
    if (processes && now() - processesAt < processTtl) return processes;
    processesPending = Promise.resolve().then(getProcesses).then(value => {
      processes = value; processesAt = now(); return value;
    }).finally(() => { processesPending = undefined; });
    return processesPending;
  }
  return async function snapshot() {
    const [catalog, processes] = await Promise.all([catalogSnapshot(), processSnapshot()]);
    const result = structuredClone({ ...catalog, processes });
    for (const row of result.rows) row.running = desktopRunning(row, result.processes);
    return result;
  };
}
const defaultDiscovery = createDiscovery();
const customDiscoveries = new WeakMap();
export async function discover(options) {
  if (!options) return defaultDiscovery();
  if (!customDiscoveries.has(options)) customDiscoveries.set(options, createDiscovery(options));
  return customDiscoveries.get(options)();
}
