import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';

function failure(code) {
  return Object.assign(new Error(code), { code });
}

function cliFailure(output) {
  if (/gemini api key|\bGEMINI_API_KEY\b/i.test(output)) return failure('api_key');
  if (/disabled in this account|permission_denied|not eligible|\b(?:status|code|http)"?\s*[:=(]?\s*403\b/i.test(output)) return failure('access_denied');
  if (/not (?:logged|signed) in|(?:sign|log)[ -]?in required|please (?:sign|log) in|no (?:active|saved) (?:account|session)|unauthenticated|\b(?:status|code|http)"?\s*[:=(]?\s*401\b/i.test(output)) {
    return failure('sign_in');
  }
  if (/\bRESOURCE_EXHAUSTED\b|\b(?:status|code|http)"?\s*[:=(]?\s*429\b|too many requests/i.test(output)) {
    return failure('rate_limited');
  }
  if (/\bUNAVAILABLE\b/.test(output) || /\b(?:status|code|http)"?\s*[:=(]?\s*50[0234]\b|service unavailable/i.test(output)) {
    return failure('service_unavailable');
  }
  if (/\b(?:EOF|ECONNRESET|ECONNABORTED|ETIMEDOUT|i\/o timeout|connection reset|remote end closed|deadline exceeded)\b/i.test(output)) {
    return failure('network');
  }
  if (/eligibility check failed/i.test(output)) return failure('access_denied');
  return failure('cli_failed');
}

function label(value) {
  return typeof value === 'string' ? value.trim().slice(0, 120) : '';
}

export function parseUsage(output) {
  let parsed;
  try {
    parsed = JSON.parse(output.replace(/^\uFEFF/, ''));
  } catch {
    throw failure('bad_output');
  }
  if (typeof parsed?.status === 'string' && parsed.status.toUpperCase() !== 'SUCCESS') {
    const detail = typeof parsed.error === 'string' ? parsed.error : parsed.error?.message ?? '';
    throw cliFailure(`code ${parsed.error?.code ?? ''}\n${detail}\n${parsed.response ?? ''}`);
  }
  const groups = parsed?.command?.data?.groups;
  if (parsed?.command?.name !== 'usage' || !Array.isArray(groups)) throw failure('bad_output');

  const quotas = [];
  for (const group of groups) {
    const name = label(group?.name);
    if (!name || !Array.isArray(group.buckets)) continue;
    const windows = [];
    for (const bucket of group.buckets) {
      if (!bucket) continue;
      const window = label(bucket.window);
      const name = label(bucket.name) || window;
      const remaining = bucket.remaining;
      const fraction = bucket.remaining_fraction ?? bucket.remainingFraction
        ?? remaining?.remaining_fraction ?? remaining?.remainingFraction
        ?? (remaining?.case === 'remainingFraction' ? remaining.value : undefined);
      const rawCount = bucket.remaining_count ?? bucket.remainingCount
        ?? remaining?.remaining_count ?? remaining?.remainingCount
        ?? (remaining?.case === 'remainingCount' ? remaining.value : undefined);
      const count = Number.isSafeInteger(rawCount) && rawCount >= 0 ? rawCount : null;
      const percent = Number.isFinite(fraction) && fraction >= 0 && fraction <= 1
        ? Math.round(fraction * 10_000) / 100 : null;
      if (!name || (percent === null && count === null)) continue;

      const time = bucket.reset_time ?? bucket.resetTime;
      const resetMs = typeof time === 'string' ? Date.parse(time) : NaN;
      const resetAt = Number.isFinite(resetMs) && resetMs > 0 ? new Date(resetMs).toISOString() : null;
      windows.push({ window, name, percent, count, resetAt });
    }
    if (windows.length) quotas.push({ name, windows });
  }
  return quotas;
}

async function findAgy() {
  const windows = process.platform === 'win32';
  const filename = windows ? 'agy.exe' : 'agy';
  const installDir = windows
    ? join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'agy', 'bin')
    : join(homedir(), '.local', 'bin');
  const dirs = [installDir, ...(process.env.PATH ?? '').split(delimiter)];
  for (const dir of dirs) {
    if (!isAbsolute(dir)) continue;
    const candidate = join(dir, filename);
    try {
      await access(candidate, windows ? constants.F_OK : constants.X_OK);
      return candidate;
    } catch {
      // The official binary may be installed in another PATH directory.
    }
  }
  throw failure('missing_cli');
}

function agy(binary, args, timeout) {
  return new Promise((resolve, reject) => {
    const child = execFile(binary, args, {
      cwd: homedir(), windowsHide: true, timeout, maxBuffer: 1024 * 1024,
    }, (error, stdout, stderr) => {
      if (!error) return resolve(stdout);
      if (error.killed || error.signal) return reject(failure('timeout'));
      return reject(cliFailure(`${stdout}\n${stderr}`));
    });
    child.stdin?.end();
  });
}

let verifiedBinary;

async function verifyAgyVersion(binary) {
  const { dev, ino, size, mtimeNs, ctimeNs } = await stat(binary, { bigint: true });
  const identity = [binary, dev, ino, size, mtimeNs, ctimeNs].join('\0');
  if (identity === verifiedBinary) return;
  const version = (await agy(binary, ['--version'], 5_000)).match(/\b(\d+)\.(\d+)\.(\d+)\b/);
  if (!version) throw failure('unknown_version');
  const [major, minor, patch] = version.slice(1).map(Number);
  if (major === 0 || (major === 1 && (minor < 5 || (minor === 5 && patch < 22)))) {
    throw failure('old_cli');
  }
  verifiedBinary = identity;
}

export async function readOfficialQuota() {
  const binary = await findAgy();
  await verifyAgyVersion(binary);
  const deadline = performance.now() + 30_000;
  const query = async (timeout) => parseUsage(await agy(binary, ['usage', '--json'], timeout));
  try {
    return await query(30_000);
  } catch (error) {
    const remaining = Math.floor(deadline - performance.now());
    if (remaining < 8_000 || !['network', 'service_unavailable'].includes(error?.code)) throw error;
    return query(remaining);
  }
}
