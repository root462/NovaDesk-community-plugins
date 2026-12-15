/**
 * Token refresh (auth.refresh).
 *
 * NovaDesk calls refresh when an OAuth account's `expires` is within
 * `refreshLead` (default 5 minutes) of now, at most once at a time and
 * for at most 15 seconds. Returning nothing means "nothing to renew".
 *
 * Serve mode: nothing to renew here — auth stays in the official CLI.
 * Direct / device-code / cli-import modes: renewal is a re-mint from
 * the stored DCA token, which needs a user-supplied mintUrl and an
 * injected minter. Without either, this returns undefined (no renewal
 * attempted, no network call) instead of guessing an endpoint.
 */

import type { PluginConfig, StoredAuth } from "../types.ts";
import { isValidDcaToken, type MintFn } from "./cli-import.ts";

export interface RefreshResult {
  key?: string;
  access?: string;
  expires?: number;
}

/** Refresh one account. Pure decision + injected mint; no default network call. */
export async function refreshAccount(
  auth: StoredAuth,
  config: PluginConfig,
  mint?: MintFn,
): Promise<RefreshResult | undefined> {
  if (auth.metadata?.mode === "serve") return undefined;
  const dcaToken = typeof auth.metadata?.dcaToken === "string" ? (auth.metadata.dcaToken as string) : undefined;
  if (!dcaToken || !isValidDcaToken(dcaToken)) return undefined;
  if (!config.mintUrl || !mint) return undefined;
  const key = await mint(dcaToken);
  return { key };
}
