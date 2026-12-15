/**
 * Serve mode — the DEFAULT mode.
 *
 * Auth stays in the official Muse CLI: the user runs the official
 * `muse serve` process, and this plugin only points NovaDesk's gateway at
 * the local serve endpoint the user configured. No token is minted here,
 * no client id is used here, and no fingerprint is spoofed.
 *
 * Skeleton note: the exact `muse serve` endpoint / discovery mechanism
 * is NOT invented here. The user must supply `serveBaseURL` (loopback
 * only). Verify it against the official Muse CLI docs before wiring a
 * real serve endpoint; do not guess a port or path.
 */

import type { PluginConfig } from "../types.ts";
import { isLoopbackUrl } from "../fetch.ts";

export const SERVE_MODE_PLACEHOLDER_KEY = "muse-serve-local";

export function resolveServeBaseURL(config: PluginConfig): string {
  if (!config.serveBaseURL) {
    throw new Error(
      "muse plugin: serve mode (default) needs a user-supplied serveBaseURL in plugin config — the local `muse serve` endpoint. Verify it against the official Muse CLI docs; no port or path is guessed here.",
    );
  }
  if (!isLoopbackUrl(config.serveBaseURL)) {
    throw new Error("muse plugin: serveBaseURL must be a loopback URL (http://127.0.0.1:* or http://localhost:*)");
  }
  return config.serveBaseURL;
}

/**
 * Authorise serve mode: validate the configured local endpoint and
 * return a success shape for NovaDesk's auth store. The placeholder key
 * is never sent upstream — src/index.ts loader strips it for serve
 * mode, because auth lives in the official CLI process.
 */
export function authorizeServe(config: PluginConfig): {
  type: "success";
  key: string;
  metadata: { mode: "serve"; serveBaseURL: string };
} {
  const serveBaseURL = resolveServeBaseURL(config);
  return { type: "success", key: SERVE_MODE_PLACEHOLDER_KEY, metadata: { mode: "serve", serveBaseURL } };
}
