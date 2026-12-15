import { spawn } from 'node:child_process';
import { accessSync, constants, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, isAbsolute, join } from 'node:path';

// Verified against codex-cli 0.170.0 (`codex app-server generate-ts`). The stdio
// transport carries one JSON-RPC message per line and has no network listener.
const MAX_LINE_BYTES = 64 * 1024 * 1024;

/**
 * Capabilities a phone session must not inherit from the Mac user's Codex setup:
 * plugins and apps, hooks, sub-agents, browser and computer use, image generation,
 * memory writes, goals and automatic tool installation. Names are from
 * `codex features list` in 0.170.0; the host reads the effective values back.
 */
export const restrictedFeatures = [
  'apps', 'plugins', 'remote_plugin', 'hooks', 'multi_agent', 'multi_agent_v2', 'image_generation',
  'browser_use', 'browser_use_external', 'computer_use', 'memories', 'goals',
  'skill_mcp_dependency_install', 'tool_suggest',
];

/** Session flags that keep the phone's app-server to the sandboxed shell tools. */
export function lockdownArgs(disabledMcpServers = []) {
  return [
    '-c', 'web_search="disabled"',
    // `notify` runs a program of the user's choosing after each turn.
    '-c', 'notify=[]',
    ...restrictedFeatures.flatMap((feature) => ['-c', `features.${feature}=false`]),
    ...disabledMcpServers.flatMap((name) => ['-c', `mcp_servers.${name}.enabled=false`]),
  ];
}

function executable(path) {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** An explicit path never falls back to a search, so a typo cannot select another binary. */
export function resolveCodexBin({ env = process.env, configuredBin } = {}) {
  const explicit = env.NOVADESK_CODEX_BIN || configuredBin;
  if (explicit) return isAbsolute(explicit) && executable(explicit) ? explicit : null;
  const directories = [
    ...(env.PATH ?? '').split(delimiter).filter((entry) => isAbsolute(entry)),
    // A background service does not inherit the login shell's PATH.
    '/opt/homebrew/bin', '/usr/local/bin', join(homedir(), '.local', 'bin'),
    join(homedir(), '.local', 'share', 'fnm', 'aliases', 'default', 'bin'),
  ];
  for (const directory of directories) {
    const candidate = join(directory, 'codex');
    if (executable(candidate)) return candidate;
  }
  return null;
}

export class AppServerError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/**
 * Starts `codex app-server` and completes `initialize`. `onServerRequest` must
 * return `{ result }` or `{ error }` synchronously; nothing is approved by default.
 */
export function startAppServer({ bin, args = [], env = process.env, onNotification, onServerRequest, onExit }) {
  const child = spawn(bin, ['app-server', ...args], {
    // The npm launcher is a `#!/usr/bin/env node` script next to its Node binary.
    env: { ...env, PATH: [dirname(bin), env.PATH].filter(Boolean).join(delimiter) },
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  const pending = new Map();
  let nextId = 1;
  let exited = false;
  let buffered = Buffer.alloc(0);
  // Resolves when the process is gone, so a caller can wait before reusing its files.
  const closed = new Promise((resolve) => {
    child.once('exit', resolve);
    child.once('error', resolve);
  });

  function fail(error) {
    if (exited) return;
    exited = true;
    for (const { reject, timer } of pending.values()) {
      clearTimeout(timer);
      reject(error);
    }
    pending.clear();
    child.kill();
    onExit?.(error);
  }

  function write(message) {
    if (exited || !child.stdin.writable) throw new AppServerError('agent_exited', 'Codex app-server is not running');
    child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  function dispatch(line) {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (!message || typeof message !== 'object') return;
    if (typeof message.method === 'string' && message.id !== undefined) {
      let reply;
      try {
        reply = onServerRequest?.(message.method, message.params ?? {});
      } catch {
        reply = undefined;
      }
      reply ??= { error: { code: -32601, message: 'Not supported by NovaDesk phone sessions' } };
      try { write({ id: message.id, ...reply }); } catch { /* the exit handler reports it */ }
    } else if (typeof message.method === 'string') {
      try { onNotification?.(message.method, message.params ?? {}); } catch { /* keep reading */ }
    } else if (message.id !== undefined) {
      const waiter = pending.get(message.id);
      if (!waiter) return;
      pending.delete(message.id);
      clearTimeout(waiter.timer);
      if (message.error) {
        waiter.reject(new AppServerError('agent_error', String(message.error.message ?? 'Codex request failed')));
      } else {
        waiter.resolve(message.result);
      }
    }
  }

  child.stdout.on('data', (chunk) => {
    buffered = buffered.length ? Buffer.concat([buffered, chunk]) : chunk;
    let newline;
    while ((newline = buffered.indexOf(0x0a)) !== -1) {
      const line = buffered.subarray(0, newline).toString('utf8');
      buffered = buffered.subarray(newline + 1);
      if (line.trim()) dispatch(line);
    }
    if (buffered.length > MAX_LINE_BYTES) fail(new AppServerError('agent_error', 'Codex response too large'));
  });
  child.stdin.on('error', () => fail(new AppServerError('agent_exited', 'Codex app-server closed its input')));
  child.on('error', () => fail(new AppServerError('agent_exited', 'Could not start Codex app-server')));
  child.on('exit', () => fail(new AppServerError('agent_exited', 'Codex app-server exited')));

  function request(method, params, { timeoutMs = 20000 } = {}) {
    return new Promise((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new AppServerError('agent_timeout', `Codex did not answer ${method}`));
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      try {
        write({ method, id, params });
      } catch (error) {
        pending.delete(id);
        clearTimeout(timer);
        reject(error);
      }
    });
  }

  const ready = request('initialize', {
    clientInfo: { name: 'novadesk-connect-phone', title: 'NovaDesk Connect Phone', version: '0.1.0' },
    capabilities: { experimentalApi: false, requestAttestation: false },
  }).then((result) => {
    write({ method: 'initialized' });
    return { userAgent: String(result?.userAgent ?? '') };
  });
  ready.catch(() => fail(new AppServerError('agent_exited', 'Codex app-server did not initialize')));

  return {
    ready,
    request,
    isRunning: () => !exited,
    /** Ends the process: stdin EOF stops the stdio transport, then TERM, then KILL. */
    stop() {
      if (exited) return closed;
      exited = true;
      for (const { reject, timer } of pending.values()) {
        clearTimeout(timer);
        reject(new AppServerError('agent_exited', 'Codex app-server stopped'));
      }
      pending.clear();
      child.stdin.end();
      child.kill();
      const force = setTimeout(() => child.kill('SIGKILL'), 3000);
      force.unref?.();
      void closed.then(() => clearTimeout(force));
      return closed;
    },
  };
}
