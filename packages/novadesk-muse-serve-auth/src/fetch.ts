/**
 * Custom fetch for the Muse provider.
 *
 * Allowlist rule (skeleton spec): only the Meta Responses endpoint, plus —
 * in serve mode only — a user-supplied loopback `muse serve` base URL.
 * Any other destination is refused BEFORE a token is read, so a token can
 * never be sent to an unexpected host. The response stream is passed
 * through unchanged; this module does not rewrite bodies.
 */

export const META_RESPONSES_URL = "https://api.meta.ai/v1/responses";

const AUTHISH_HEADERS = new Set([
  "authorization",
  "x-api-key",
  "x-goog-api-key",
  "cookie",
  "x-client-id",
]);

export function isLoopbackUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      (url.hostname === "127.0.0.1" || url.hostname === "localhost" || url.hostname === "::1")
    );
  } catch {
    return false;
  }
}

/** True when `target` is exactly the Meta Responses URL or under an allowed loopback serve base URL. */
export function isAllowedDestination(target: string, serveBaseURL?: string): boolean {
  let url: URL;
  try {
    url = new URL(target);
  } catch {
    return false;
  }
  if (target === META_RESPONSES_URL) return true;
  if (serveBaseURL && isLoopbackUrl(serveBaseURL)) {
    const base = new URL(serveBaseURL);
    if (url.origin === base.origin && url.pathname.startsWith(base.pathname)) return true;
  }
  return false;
}

export interface RestrictedFetchOptions {
  /** Called only after the destination passed the allowlist. Must not be called on refusal. */
  getToken: () => string | undefined;
  serveBaseURL?: string;
  /** Injectable transport for tests; defaults to the global fetch. */
  transport?: typeof fetch;
}

/**
 * Build the provider fetch. Refusals throw before `getToken` is invoked.
 * Auth-ish headers from the gateway are stripped; a Bearer token is set
 * only for the Meta endpoint (serve mode sends no bearer token — auth
 * stays inside the official CLI / local serve process).
 */
export function createRestrictedFetch(options: RestrictedFetchOptions): typeof fetch {
  const transport = options.transport ?? fetch;
  return async (input: any, init?: any): Promise<Response> => {
    const target = typeof input === "string" ? input : input instanceof URL ? input.toString() : String(input?.url ?? "");
    if (!isAllowedDestination(target, options.serveBaseURL)) {
      throw new Error(`muse plugin: refused destination before reading a token: ${target}`);
    }
    const token = options.getToken();
    const headers = new Headers(init?.headers ?? {});
    for (const name of [...headers.keys()]) {
      if (AUTHISH_HEADERS.has(name.toLowerCase())) headers.delete(name);
    }
    const isServe = options.serveBaseURL ? target.startsWith(options.serveBaseURL) : false;
    if (!isServe && token) headers.set("Authorization", `Bearer ${token}`);
    // Do not set any Meta build user-agent / client fingerprint here.
    // Fingerprint spoofing was the fragile part of the reviewed plugin;
    // serve mode avoids it entirely, and direct mode must supply any
    // required headers via explicit user config (not committed defaults).
    return transport(target, { ...init, headers });
  };
}
