/**
 * Stored-auth loading / multi-account support.
 *
 * NOTE — hook naming: NovaDesk's plugin docs define `auth.loader`,
 * `auth.usage`, `auth.refresh`, and `auth.checkin`; there is NO
 * `auth.load` hook. The skeleton spec's "auth.load" is therefore
 * implemented here as an internal helper (load the accounts NovaDesk
 * already stored, without re-minting on every call) plus the load
 * reporting NovaDesk does define (`input.novadesk.load(provider, loads)`),
 * not as a plugin hook. src/index.ts does not export an `auth.load`
 * hook; see README.md.
 */

import type { StoredAuth } from "../types.ts";

export interface LoadedAccount {
  id: string;
  label: string;
  auth: StoredAuth;
}

/** Normalise the accounts NovaDesk stored for this provider. No network, no re-mint. */
export function loadStoredAccounts(accounts: Record<string, StoredAuth>): LoadedAccount[] {
  return Object.entries(accounts).map(([id, auth]) => ({
    id,
    label: auth.accountId ?? auth.email ?? (typeof auth.metadata?.email === "string" ? (auth.metadata.email as string) : id),
    auth,
  }));
}

/** Pick the first account with a usable key/token; returns undefined when none is usable. */
export function firstUsableAccount(accounts: LoadedAccount[]): LoadedAccount | undefined {
  return accounts.find((a) => Boolean(a.auth.key ?? a.auth.access ?? a.auth.refresh));
}
