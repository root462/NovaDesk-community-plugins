/**
 * CLI import: reuse a DCA token the user already has (for example from a
 * CLIProxyAPI Meta auth file).
 *
 * Minting a fresh API key from the DCA token does NOT rotate the DCA
 * token, so the CLI and NovaDesk can work in parallel — but this skeleton
 * does not mint on its own: the mint endpoint must be user-supplied, and
 * the actual mint call is injected by the caller (see `mintApiKey`).
 * A bare API key with no DCA token is refused: without a DCA token the
 * next key cannot be minted.
 */

import type { PluginConfig } from "../types.ts";

export function isValidDcaToken(value: unknown): value is string {
  return typeof value === "string" && value.startsWith("dca:") && value.length > 8;
}

/** Extract a DCA token from a pasted CLIProxyAPI auth file (whole JSON) or a bare token. */
export function parseDcaToken(input: string): string {
  const trimmed = input.trim();
  if (isValidDcaToken(trimmed)) return trimmed;
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    const token = parsed.dca_token ?? parsed.dcaToken;
    if (isValidDcaToken(token)) return token as string;
  } catch {
    // Fall through to the error below.
  }
  throw new Error("muse plugin: import needs a DCA token (dca:...) or a CLIProxyAPI auth JSON containing one; a bare API key is refused");
}

export type MintFn = (dcaToken: string) => Promise<string>;

/**
 * Mint a fresh API key from a DCA token using an injected minter.
 * The default minter (no mintUrl configured) refuses, so the skeleton
 * never guesses a mint endpoint.
 */
export async function mintApiKey(
  config: PluginConfig,
  dcaToken: string,
  mint?: MintFn,
): Promise<string> {
  if (!isValidDcaToken(dcaToken)) throw new Error("muse plugin: invalid DCA token");
  if (!config.mintUrl) {
    throw new Error("muse plugin: minting needs a user-supplied mintUrl in plugin config (not implemented by default in this skeleton)");
  }
  if (!mint) {
    throw new Error("muse plugin: minting needs an injected mint function; no network call is made by default");
  }
  return mint(dcaToken);
}
