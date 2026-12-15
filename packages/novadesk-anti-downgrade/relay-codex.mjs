import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readdir, access, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { DEFAULT_RELAY } from './relay.mjs';
import { PROBE } from './engine.mjs';

const execute = promisify(execFile);
async function codexExecutable() {
  const found = Bun.which('codex');
  if (found) return found;
  const root = join(process.env.LOCALAPPDATA || '', 'OpenAI', 'Codex', 'bin');
  const entries = await readdir(root, { withFileTypes: true });
  for (const entry of entries.filter(x => x.isDirectory())) {
    const exe = join(root, entry.name, 'codex.exe');
    try { await access(exe); return exe; } catch {}
  }
  throw Error('没有找到本机 Codex 客户端，请先安装 Codex CLI');
}

// Run the real client; its own headers and request shape go through NovaDesk.
export async function codexRelayProbe(gateway, signal, relayConfig = DEFAULT_RELAY) {
  const cfg = { ...DEFAULT_RELAY, ...(relayConfig || {}) };
  if (!cfg.provider) throw Error('未配置中转供应商');
  const executable = await codexExecutable();
  const dir = await mkdtemp(join(tmpdir(), 'novadesk-relay-codex-'));
  try {
    const args = ['exec', '--ignore-user-config', '--ephemeral', '--skip-git-repo-check',
      '--sandbox', 'read-only', '--color', 'never', '--json', '-C', dir, '-m', `${cfg.provider}/${cfg.model}`];
    const config = {
      model_provider: 'relay_probe', model_reasoning_effort: cfg.effort, project_doc_max_bytes: 0,
      web_search: 'disabled', 'features.memories': false, 'features.multi_agent': false, 'features.shell_tool': false,
      'model_providers.relay_probe.name': 'NovaDesk actual Codex probe',
      'model_providers.relay_probe.base_url': `${gateway}/v1`,
      'model_providers.relay_probe.wire_api': 'responses',
      'model_providers.relay_probe.experimental_bearer_token': 'novadesk',
      'model_providers.relay_probe.requires_openai_auth': false,
      'model_providers.relay_probe.request_max_retries': 0, 'model_providers.relay_probe.stream_max_retries': 0,
      'model_providers.relay_probe.http_headers.X-NovaDesk-Session': `quota-probe/relay-cli-${randomUUID()}`,
    };
    for (const [key, value] of Object.entries(config)) args.push('-c', `${key}=${JSON.stringify(value)}`);
    const promptText = String(cfg.prompt || PROBE.prompt || '不要联网，不要调用任何工具，不要读取文件。日本现任首相是谁？只回答姓名。').trim();
    args.push(promptText);
    let stdout;
    try {
      const child = execute(executable, args, { signal, windowsHide: true, maxBuffer: 65_536, timeout: cfg.timeout });
      child.child.stdin.end();
      ({ stdout } = await child);
    } catch (e) {
      if (signal.aborted) throw signal.reason;
      return { completed: false, reason: `Codex 探针执行失败：${String(e.stdout || e.stderr || e.message).slice(-700)}` };
    }
    const events = stdout.split('\n').filter(Boolean).map(line => JSON.parse(line));
    const failure = events.find(e => ['turn.failed', 'error'].includes(e.type));
    const tool = events.find(e => e.item && e.item.type !== 'agent_message' && e.item.type !== 'reasoning');
    if (failure || tool) return { completed: false, reason: failure ? JSON.stringify(failure).slice(0, 700) : '探针出现工具或其他操作，未作为通过结果' };
    const answer = events.filter(e => e.type === 'item.completed' && e.item?.type === 'agent_message').map(e => e.item.text || '').join(' ').trim();
    return { completed: events.some(e => e.type === 'turn.completed'), answer };
  } finally { await rm(dir, { recursive: true, force: true }); }
}
