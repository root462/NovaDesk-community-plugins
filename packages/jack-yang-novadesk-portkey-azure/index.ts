// Portkey Azure: Azure OpenAI's Responses API through a Portkey gateway's
// passthrough route, as a pi provider. Each module holds one concern; this
// file only registers it.
import type { Api } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { formToCredentials, portkeyLoginForm } from "./src/account.ts";
import { loadConfig, readNovaDeskOptions } from "./src/config.ts";
import { discoverGatewayModels, toProviderModels } from "./src/models.ts";
import { createPortkeyStream } from "./src/stream.ts";

export { accountFormOf, keyName, normalizeBaseUrl, type PortkeyAccountForm } from "./src/account.ts";
export { CONFIG_PATH, DEFAULT_SWITCHES, NOVADESK_PLUGINS_PATH, loadConfig, readConfig, readNovaDeskOptions, type PortkeyConfig } from "./src/config.ts";
export { discoverGatewayModels, isChatModel, toProviderModels, type GatewayModelContext } from "./src/models.ts";
export { azureBaseUrl, createPortkeyStream } from "./src/stream.ts";

const PROVIDER_ID = "portkey-azure";
const API_ID = "portkey-azure-ai-sdk" as Api;
// This package's own name, as its entry in novadesk's plugins.json is titled.
const PACKAGE_NAME = "@jack-yang/novadesk-portkey-azure";

// Every request goes to its own account's gateway, so the provider has no
// endpoint of its own. pi still wants one to register with; this one is never
// meant to be contacted — `.invalid` (RFC 2606) resolves nowhere, and a
// request reaching streamSimple without an account gateway is refused before
// its key could be sent anywhere else.
const UNROUTED_BASE_URL = "https://account-gateway.invalid/v1";

export default function portkeyAzureExtension(pi: ExtensionAPI): void {
  const over = readNovaDeskOptions(undefined, PACKAGE_NAME);
  const config = loadConfig(undefined, undefined, console.error, over);
  const models = toProviderModels(config.models, config.headers);

  pi.registerProvider(PROVIDER_ID, {
    name: "Portkey Azure",
    baseUrl: UNROUTED_BASE_URL,
    api: API_ID,
    headers: config.headers,
    models,
    streamSimple: createPortkeyStream(config.headers, config),
    async refreshModels(context) {
      return await discoverGatewayModels(config, context);
    },
    oauth: {
      name: "Portkey Azure OpenAI gateway",
      async login(callbacks) {
        return formToCredentials(await portkeyLoginForm(callbacks));
      },
      // A Portkey key never expires on its own; nothing to renew. The far
      // future expiry keeps pi's refresh path from ever running.
      async refreshToken(credentials) {
        return credentials;
      },
      getApiKey(credentials) {
        return String((credentials as { access?: string }).access ?? "");
      },
    },
  });
}
