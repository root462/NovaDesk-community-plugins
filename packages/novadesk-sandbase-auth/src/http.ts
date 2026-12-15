import { SandBaseError } from './errors.ts';

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export interface CallOptions {
  baseUrl: string;
  apiKey: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  fetchImpl?: FetchLike;
}

const DEFAULT_TIMEOUT_MS = 120_000;

function trimBody(text: string, max = 4000): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > max ? clean.slice(0, max) + '…' : clean;
}

export async function callJson<T = unknown>(
  opts: CallOptions,
  method: string,
  path: string,
  body?: unknown,
): Promise<T> {
  const fetchImpl: FetchLike = opts.fetchImpl ?? ((url, init) => fetch(url, init));
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  opts.signal?.addEventListener('abort', onAbort);
  try {
    const headers: Record<string, string> = {
      Authorization: 'Bearer ' + opts.apiKey,
      Accept: 'application/json',
    };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    let res: Response;
    try {
      res = await fetchImpl(opts.baseUrl + path, {
        method,
        headers,
        signal: controller.signal,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
    } catch (err) {
      const aborted = controller.signal.aborted;
      throw new SandBaseError(
        aborted ? 'timeout' : 'network',
        aborted
          ? 'SandBase request timed out after ' + timeoutMs + ' ms (' + method + ' ' + path + ').'
          : 'SandBase request failed: ' + (err instanceof Error ? err.message : String(err)),
      );
    }
    const text = await res.text();
    if (res.status === 401) {
      throw new SandBaseError('auth', 'SandBase rejected the API key (HTTP 401).', 'Check SANDBASE_API_KEY; keys start with sk-.');
    }
    if (res.status === 402) {
      throw new SandBaseError('insufficient_balance', 'SandBase reports insufficient balance (HTTP 402).', 'Top up or use a capability covered by free_api_quota.');
    }
    if (!res.ok) {
      throw new SandBaseError('http_' + res.status, 'SandBase returned HTTP ' + res.status + ' for ' + method + ' ' + path + ': ' + trimBody(text));
    }
    if (!text.trim()) return {} as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new SandBaseError('bad_response', 'SandBase returned non-JSON content for ' + method + ' ' + path + ': ' + trimBody(text));
    }
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener('abort', onAbort);
  }
}
