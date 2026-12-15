// Accounts: the sign-in form, its credential, and per-account routing.
import type { OAuthLoginCallbacks } from "@earendil-works/pi-ai";

// A signed-in account carries its own gateway routing next to its key. The
// values live in the credential (novadesk's plugin-auth.json, never tracked
// files) and reach each request as `options.env`, where pi resolves the
// `$VAR` header templates below per account. The gateway rides along as a
// courier header (ACCOUNT_HEADER_PREFIX) that streamSimple reads and strips
// before anything is sent.
export const BASE_URL_ENV = "PORTKEY_BASE_URL";
export const PROVIDER_ENV = "PORTKEY_PROVIDER";
export const ACCOUNT_HEADER_PREFIX = "x-portkey-account-";
export const BASE_URL_HEADER = `${ACCOUNT_HEADER_PREFIX}base-url`;
const FAR_FUTURE = 4_102_444_800_000; // 2100-01-01: no refresh is ever due.

// A login form's answers: what novadesk's sign-in dialog asked, one field at a time.
export interface PortkeyAccountForm {
  baseUrl: string;
  provider: string;
  apiKey: string;
  /** The name novadesk lists the account under: the user's alias, else one derived from the key. */
  name: string;
}

// The account name when the user gives no alias: enough of the key to tell
// accounts apart at a glance without showing it. Portkey keys often share a
// prefix, so both ends are kept — a prefix alone would give two accounts the
// same name, and novadesk takes two sign-ins of one name for one account.
export function keyName(apiKey: string): string {
  if (apiKey.length <= 8) return "API key";
  return `API key ${apiKey.slice(0, 4)}…${apiKey.slice(-4)}`;
}

// Decodes an account's credential back into the form that created it.
export function accountFormOf(credential: unknown): PortkeyAccountForm | undefined {
  const record = credential && typeof credential === "object" ? (credential as Record<string, unknown>) : undefined;
  if (!record) return undefined;
  const env = record.env && typeof record.env === "object" ? (record.env as Record<string, string>) : undefined;
  const key = typeof record.access === "string" && record.access ? record.access : undefined;
  const baseUrl = env?.[BASE_URL_ENV];
  const provider = env?.[PROVIDER_ENV];
  if (!key || !baseUrl || !provider) return undefined;
  const name = typeof record.accountId === "string" && record.accountId ? record.accountId : keyName(key);
  return { baseUrl, provider, apiKey: key, name };
}

// OAuthCredentials keeps `access` (the key) and any extra fields; `env`
// rides the credential so pi resolves the header templates with it on every
// request of this account. `accountId` is what novadesk names the account by —
// and how it recognises a sign-in to an account it already has: signing in
// again under the same name updates that account instead of adding one.
export function formToCredentials(form: PortkeyAccountForm) {
  return {
    access: form.apiKey,
    refresh: form.apiKey,
    expires: FAR_FUTURE,
    accountId: form.name,
    env: { [BASE_URL_ENV]: form.baseUrl, [PROVIDER_ENV]: form.provider },
  };
}

// Resolves `$VAR` header templates against an account's env map, as pi's
// provider layer does. A header whose template the env cannot answer is
// left out rather than sent as its own `$VAR` text.
export function resolveTemplateHeaders(headers: Record<string, string>, env: Record<string, string> | undefined): Record<string, string> {
  const resolved: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    let missing = false;
    const text = value.replace(/\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?/g, (_whole, name: string) => {
      const found = env?.[name];
      if (!found) missing = true;
      return found ?? "";
    });
    if (!missing) resolved[key] = text;
  }
  return resolved;
}

// Headers without the account couriers: those are this plugin's own, read
// before a request and never sent.
export function withoutCouriers(headers: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(headers).filter(([key]) => !key.toLowerCase().startsWith(ACCOUNT_HEADER_PREFIX)));
}

// Portkey's passthrough route is `{gateway}/v1/…`: the gateway drops the
// leading /v1 and sends the rest to the saved Azure provider's resource
// (https://{resource}.openai.azure.com/openai). A base URL without it
// reaches no route at all, so it is refused at sign-in rather than at the
// first request.
export function normalizeBaseUrl(value: string): string {
  const url = value.trim().replace(/\/+$/, "");
  if (!/^https?:\/\/\S+$/i.test(url)) throw new Error(`The base URL must start with http:// or https://, not ${value}`);
  if (!/\/v1$/.test(url)) {
    throw new Error(`The base URL must end in /v1, Portkey's gateway route (for example https://api.portkey.ai/v1), not ${value}`);
  }
  return url;
}

// The sign-in form novadesk renders in its dialog: each onPrompt is one GUI
// input, asked and answered in turn; no browser, no extra confirmation — the
// last answer saves the account. Three fields route the account; the
// fourth, an optional name, only labels it in novadesk's lists. Nothing of
// Azure is asked: the resource, the deployments and their credentials are
// the Portkey provider's.
//
// Placeholders never show another account's values. Only the base URL has a
// default (Portkey's public gateway).
//
// novadesk's bridge restarts a login that has already finished when the front
// end asks the method again, and the front end does ask again right after the
// last answer, before it authorizes. So after the last answer the login
// announces progress and stays in flight a moment longer: the front end's
// next round then finds it still running and waits instead of restarting it.
const FINISH_HOLD_MS = 1_000;
const DEFAULT_BASE_URL = "https://api.portkey.ai/v1";
const PROVIDER_EXAMPLE = "@your-azure-provider";

export async function portkeyLoginForm(callbacks: OAuthLoginCallbacks): Promise<PortkeyAccountForm> {
  const ask = async (message: string, placeholder: string) =>
    (await callbacks.onPrompt({ message, placeholder })).trim();

  const baseUrl = normalizeBaseUrl((await ask("Portkey gateway base URL", DEFAULT_BASE_URL)) || DEFAULT_BASE_URL);
  const provider = await ask("Portkey provider slug (x-portkey-provider)", PROVIDER_EXAMPLE);
  if (!provider) {
    throw new Error("A provider slug is required: your Azure OpenAI provider's slug in Portkey's Model Catalog, written @your-azure-provider");
  }
  const apiKey = await ask("Portkey API key", "pk-…");
  if (!apiKey) throw new Error("A Portkey API key is required");
  const derived = keyName(apiKey);
  const name = (await ask("Account name (optional, leave empty to use part of the key)", derived)) || derived;

  callbacks.onProgress?.("Saving the Portkey account…");
  await new Promise((resolve) => setTimeout(resolve, FINISH_HOLD_MS));
  return { baseUrl, provider, apiKey, name };
}
