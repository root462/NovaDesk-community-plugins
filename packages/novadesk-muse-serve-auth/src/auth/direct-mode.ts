/**
 * Direct mode — explicit-consent only.
 *
 * Direct mode is the reviewed plugin's approach (device-code OAuth with
 * the Muse CLI's own client, then a minted API key sent straight to
 * Meta's Responses API). It bypasses the official CLI, which Meta's
 * terms describe as Muse Code subscription use only for the Muse Code
 * CLI, and it can produce 403 (client_attestation_denied) or account
 * action. It must therefore never be the default, and it must never run
 * without the user's explicit, informed consent.
 *
 * This module only validates config and consent. It contains no
 * hardcoded client id, mint URL, build user-agent, or token.
 */

import type { PluginConfig } from "../types.ts";

export const DIRECT_MODE_TOS_WARNING =
  "Direct mode signs in with the Muse CLI's own OAuth client and calls Meta's model API directly, bypassing the official CLI. " +
  "Meta's terms say the Muse Code subscription is for Muse Code CLI use only; this may lead to 403 (client_attestation_denied) or account action. " +
  "Prefer serve mode (the default) unless you accept this risk.";

export interface DirectModeConsent {
  consent: boolean;
  understoodTosRisk?: boolean;
}

export function requireDirectModeConsent(inputs: unknown): void {
  const consent = (inputs as DirectModeConsent | undefined)?.consent;
  const understood = (inputs as DirectModeConsent | undefined)?.understoodTosRisk;
  if (consent !== true || understood !== true) {
    throw new Error(`muse plugin: direct mode refused — explicit consent is required. ${DIRECT_MODE_TOS_WARNING}`);
  }
}

export function validateDirectModeConfig(config: PluginConfig): void {
  if (!config.clientId) throw new Error("muse plugin: direct mode needs a user-supplied clientId in plugin config");
  if (!config.deviceCodeUrl) throw new Error("muse plugin: direct mode needs a user-supplied deviceCodeUrl in plugin config");
  if (!config.tokenUrl) throw new Error("muse plugin: direct mode needs a user-supplied tokenUrl in plugin config");
  if (!config.mintUrl) throw new Error("muse plugin: direct mode needs a user-supplied mintUrl in plugin config");
}
