import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, readFile } from 'node:fs/promises';
import http from 'node:http';
import { createConnection } from 'node:net';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { pipeline, Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';

const binary = process.platform === 'darwin' ? './.build/XIPU AI.app/Contents/MacOS/companion'
  : process.platform === 'win32' ? './.build/bin/companion.exe' : './.build/bin/companion';
const companion = fileURLToPath(new URL(binary, import.meta.url));
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export const isProfile = value => typeof value === 'string' && value.length === 36 && uuid.test(value);
export const signInMessage = 'The XIPU browser session has ended. Sign in to XIPU AI in NovaDesk again.';

export function requireSession(auth) {
  const started = Number(auth?.metadata?.signedInAt);
  const age = Date.now() - started;
  if (auth?.type !== 'api' || !isProfile(auth?.key) || !Number.isSafeInteger(started) || started <= 0 || age < 0 || age >= 12 * 3600_000) {
    throw Object.assign(new Error(signInMessage), { signIn: 'expired' });
  }
  return auth.key;
}

function launchError(error) {
  if (error.code === 'ENOENT') return new Error('Run npm run build in the XIPU plugin directory first.', { cause: error });
  const code = error.code ? ' (' + error.code + ')' : '';
  const hint = process.platform === 'win32' ? ' Check executable permissions and the Windows Code Integrity event log.' : '';
  return new Error('The XIPU companion could not start' + code + '.' + hint, { cause: error });
}

export async function withSessionLock(action) {
  let child;
  try {
    child = spawn(companion, ['session-lock'], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  } catch (error) { throw launchError(error); }
  let failed;
  child.on('error', error => { failed = launchError(error); });
  const closed = new Promise(resolve => child.once('close', resolve));
  try {
    let line = '';
    for await (const chunk of child.stdout) line += chunk;
    if (failed) throw failed;
    const reply = line && JSON.parse(line);
    if (!reply?.dir || !isAbsolute(reply.dir)) throw new Error(reply?.error || 'Could not acquire the XIPU sign-in lock.');
    return await action(reply.dir);
  } finally {
    child.stdin.end();
    await closed;
  }
}

export async function signIn(profile, frontend, signal) {
  signal?.throwIfAborted();
  let child;
  try {
    child = spawn(companion, [profile, frontend], {
      detached: true, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore']
    });
  } catch (error) {
    throw launchError(error);
  }
  const closed = new Promise(resolve => child.once('close', resolve));
  async function discard() {
    child.ref();
    if (child.exitCode !== null || child.signalCode !== null) return;
    child.kill('SIGTERM');
    // Allow the worker grace period and Linux descendant reaping before forcing the companion out.
    const force = setTimeout(() => child.kill('SIGKILL'), 10000);
    try { await closed; } finally { clearTimeout(force); }
  }
  return new Promise((resolve, reject) => {
    let received = '', settled = false;
    const timer = setTimeout(() => finish(new Error('School sign-in timed out.')), 575_000);
    const abort = () => finish(new Error('School sign-in was cancelled.'));
    function finish(error, models) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      child.stdout.destroy();
      if (error) {
        discard().then(() => reject(error), reject);
      } else {
        child.unref();
        resolve({ models, discard });
      }
    }
    signal?.addEventListener('abort', abort, { once: true });
    child.on('error', error => finish(launchError(error)));
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      received += chunk;
      if (received.length > 1024 * 1024) return finish(new Error('The sign-in reply exceeded the size limit.'));
      const end = received.indexOf('\n');
      if (end < 0) return;
      try {
        const reply = JSON.parse(received.slice(0, end));
        if (!reply.ready || !Array.isArray(reply.models) || !reply.models.length) throw new Error(reply.error || 'School sign-in did not return a model list.');
        finish(null, reply.models);
      } catch (error) { finish(error); }
    });
    child.stdout.on('end', () => finish(new Error('The XIPU login window closed before sign-in finished.')));
    child.stdout.on('error', () => finish(new Error('The XIPU sign-in connection closed.')));
  });
}

export function linuxCache(home = homedir(), env = process.env) {
  return env.XDG_CACHE_HOME && isAbsolute(env.XDG_CACHE_HOME) ? env.XDG_CACHE_HOME : join(home, '.cache');
}

export const isLinuxCache = cache => typeof cache === 'string' && isAbsolute(cache) && !cache.includes('\0');
const temporarySocket = Symbol('per-user temporary socket');
const shortSocket = profile => join('/tmp', 'novadesk-xipu-' + process.geteuid(), profile + '.sock');

export function sessionSocket(profile, platform = process.platform, home = homedir(), env = process.env) {
  if (!isProfile(profile)) throw new Error('Invalid XIPU profile identifier.');
  if (platform === 'win32') {
    const tag = createHash('sha256').update(profile).digest('hex').slice(0, 32);
    return '\\\\.\\pipe\\novadesk-xipu-' + tag;
  }
  const cache = platform === 'darwin' ? join(home, 'Library', 'Caches')
    : linuxCache(home, env);
  const name = profile + '.sock';
  const path = join(cache, 'XIPU-NovaDesk', name);
  const capacity = platform === 'darwin' ? 104 : 108;
  return Buffer.byteLength(path) < capacity ? path : shortSocket(profile);
}

async function verifyLinuxEndpoint(path) {
  try {
    const dir = await lstat(dirname(path));
    if (!dir.isDirectory() || dir.uid !== process.geteuid() || (dir.mode & 0o777) !== 0o700) throw new Error();
    const socket = await lstat(path);
    if (!socket.isSocket() || socket.uid !== process.geteuid() || (socket.mode & 0o777) !== 0o600) throw new Error();
  } catch (error) {
    if (error.code === 'ENOENT') throw Object.assign(new Error(signInMessage), { signIn: 'expired' });
    throw new Error('Could not verify the private Linux XIPU session endpoint.');
  }
}

// Only pre-registry accounts lack the cache scope of the process that created their socket.
export async function legacyLinuxCache(profile) {
  const unavailable = () => new Error('Could not verify the previous Linux XIPU session. Retry from its original cache environment or restore access to /proc/net/unix.');
  let rows;
  try {
    rows = (await readFile('/proc/net/unix', 'utf8')).split('\n');
    if (!/^Num\s+RefCount\s+Protocol\s+Flags\s+Type\s+St\s+Inode\s+Path\s*$/.test(rows.shift())) throw new Error();
  } catch {
    // With no socket table, only a live authenticated response proves that this cache is the right one.
    const cache = linuxCache();
    try {
      const res = await bridgeRequest(profile, '/health', { signal: AbortSignal.timeout(1000) }, cache);
      if (res.status === 200 && (await res.json()).ok === true) return cache;
    } catch { /* No verified incumbent in the caller's environment. */ }
    throw unavailable();
  }
  let found;
  for (const row of rows) {
    if (!row.endsWith('/' + profile + '.sock')) continue;
    // Match the seven kernel fields of a listening stream socket; the pathname may contain spaces.
    const fields = /^[\da-f]+:\s+[\da-f]+\s+[\da-f]+\s+([\da-f]+)\s+([\da-f]+)\s+([\da-f]+)\s+\d+\s+([\s\S]*)$/i.exec(row);
    if (!fields) throw unavailable();
    const [, flags, type, state, path] = fields;
    if (flags !== '00010000' || type !== '0001' || state !== '01' || !isAbsolute(path)) continue;
    const cache = path === shortSocket(profile) ? temporarySocket : dirname(dirname(path));
    if (cache !== temporarySocket && sessionSocket(profile, 'linux', homedir(), { XDG_CACHE_HOME: cache }) !== path) continue;
    if (found !== undefined) throw unavailable();
    await verifyLinuxEndpoint(path);
    found = cache;
  }
  return found;
}

// Forward only the OpenAI payload to the account's private socket. Gateway headers may contain other credentials.
export async function bridgeRequest(profile, path, { method = 'GET', body, signal } = {}, cache) {
  if (cache !== undefined && cache !== temporarySocket && !isLinuxCache(cache)) throw new Error('Invalid Linux XIPU session cache.');
  const socketPath = cache === temporarySocket ? shortSocket(profile)
    : sessionSocket(profile, process.platform, homedir(), cache === undefined ? process.env : { XDG_CACHE_HOME: cache });
  if (cache !== undefined && process.platform === 'linux') await verifyLinuxEndpoint(socketPath);
  // Normalize Fetch bodies that http.request cannot write directly, before opening the socket.
  const upload = body != null && typeof body !== 'string' && !(body instanceof Uint8Array)
    ? Readable.fromWeb(new Response(body).body) : null;
  return new Promise((resolve, reject) => {
    const request = http.request({ socketPath, path, method, signal, agent: false,
      headers: { host: 'localhost', authorization: 'Bearer ' + profile, 'content-type': 'application/json' }
    }, incoming => {
      const headers = new Headers();
      for (const [name, value] of Object.entries(incoming.headers)) {
        if (typeof value === 'string' && !['connection', 'transfer-encoding', 'keep-alive'].includes(name)) headers.set(name, value);
      }
      // Destroy the socket as soon as a stream consumer cancels, including before its first delta.
      const stream = incoming.statusCode === 204 ? null : Readable.toWeb(incoming);
      if (!stream) incoming.resume();
      resolve(new Response(stream, { status: incoming.statusCode, headers }));
    });
    request.on('error', async error => {
      // Bun HTTP hides the OS error. Its net client distinguishes an absent listener from access failures.
      const missing = error.code === 'FailedToOpenSocket' && !signal?.aborted && await new Promise(resolve => {
        const probe = createConnection({ path: socketPath, signal: AbortSignal.timeout(500) });
        probe.once('connect', () => { probe.destroy(); resolve(false); });
        probe.once('error', cause => resolve(cause.code === 'ENOENT' || cause.code === 'ECONNREFUSED'));
      }).catch(() => false);
      if (missing || error.code === 'ENOENT' || error.code === 'ECONNREFUSED') reject(Object.assign(new Error(signInMessage), { signIn: 'expired' }));
      else if (error.message?.includes(profile)) reject(Object.assign(new Error('Could not reach the private XIPU session endpoint.'), { code: error.code }));
      else reject(error);
    });
    if (upload) {
      pipeline(upload, request, error => { if (error) reject(error); });
    } else {
      request.end(body);
    }
  });
}
