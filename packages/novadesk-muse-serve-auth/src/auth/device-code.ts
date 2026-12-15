/**
 * Device-code OAuth (RFC 8628 shape, generic).
 *
 * This module implements the standard device-code flow using ONLY
 * user-supplied endpoints and client id from PluginConfig. It contains no
 * hardcoded Meta client id, no Meta URL, and no build fingerprint.
 * With no config supplied, every entry point fails with a clear message
 * instead of guessing an endpoint.
 */

import type { PluginConfig } from "../types.ts";

export interface DeviceCodeRequest {
  deviceCodeUrl: string;
  clientId: string;
  scope?: string;
}

export function buildDeviceCodeRequest(config: PluginConfig): DeviceCodeRequest {
  if (!config.deviceCodeUrl) {
    throw new Error("muse plugin: device-code mode needs a user-supplied deviceCodeUrl in plugin config");
  }
  if (!config.clientId) {
    throw new Error("muse plugin: device-code mode needs a user-supplied clientId in plugin config (never committed as a default)");
  }
  return { deviceCodeUrl: config.deviceCodeUrl, clientId: config.clientId };
}

export interface DeviceCodeResponse {
  device_code: string;
  user_code: string;
  verification_uri: string;
  verification_uri_complete?: string;
  expires_in: number;
  interval?: number;
}

/** Request a device code from the user-supplied endpoint. No Meta URL is assumed. */
export async function requestDeviceCode(
  config: PluginConfig,
  transport: typeof fetch = fetch,
): Promise<DeviceCodeResponse> {
  const req = buildDeviceCodeRequest(config);
  const res = await transport(req.deviceCodeUrl, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: req.clientId, scope: req.scope ?? "" }),
  });
  if (!res.ok) throw new Error(`muse plugin: device-code request failed (HTTP ${res.status})`);
  return (await res.json()) as DeviceCodeResponse;
}

/**
 * Poll the user-supplied token endpoint until the user authorises the
 * device code. Standard RFC 8628 polling; `signal` aborts the wait.
 * Skeleton note: NovaDesk calls this through `auth.methods[].authorize`
 * in src/index.ts; it is not run during tests or CI.
 */
export async function pollForToken(
  config: PluginConfig,
  deviceCode: string,
  transport: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<{ access_token: string; refresh_token?: string; expires_in?: number }> {
  if (!config.tokenUrl) throw new Error("muse plugin: device-code mode needs a user-supplied tokenUrl in plugin config");
  if (!config.clientId) throw new Error("muse plugin: device-code mode needs a user-supplied clientId in plugin config");
  const intervalMs = 5000;
  for (;;) {
    if (signal?.aborted) throw new Error("muse plugin: device-code authorisation aborted");
    const res = await transport(config.tokenUrl, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:device_code",
        device_code: deviceCode,
        client_id: config.clientId,
      }),
      signal,
    });
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (res.ok && typeof body.access_token === "string") {
      return body as { access_token: string; refresh_token?: string; expires_in?: number };
    }
    if (body.error === "authorization_pending" || body.error === "slow_down") {
      await new Promise((resolve) => setTimeout(resolve, body.error === "slow_down" ? intervalMs * 2 : intervalMs));
      continue;
    }
    throw new Error(`muse plugin: device-code authorisation failed: ${String(body.error ?? `HTTP ${res.status}`)}`);
  }
}
