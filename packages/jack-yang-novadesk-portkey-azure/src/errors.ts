// Error text: what failed, and for blocked responses, why.
import type { FinishReason } from "ai";

// Name the cause so a blocked response is not mistaken for a gateway outage.
// Azure ends a response its content filter stopped as incomplete with reason
// content_filter; the model's own refusal arrives as a refusal part.
export function finishErrorMessage(reason: FinishReason | undefined, raw: string | undefined, refusal?: string): string {
  const detail = raw ? ` (reason: ${raw})` : "";
  if (reason === "content-filter" && refusal) {
    return `The model declined to answer: ${refusal.replace(/\s+/g, " ").trim().slice(0, 300)}. This is its content policy, not a gateway failure; the same request will likely be declined again.`;
  }
  if (reason === "content-filter") {
    return `Response blocked by Azure OpenAI content filtering${detail}. ` +
      "This is a content policy decision, not a gateway failure; retrying the same request will likely be blocked again. " +
      "The filter's settings are on the Azure deployment.";
  }
  if (reason === "error") return `Azure OpenAI ended the response with an error${detail}.`;
  return `Azure OpenAI ended the response without a usable stop reason${detail}.`;
}

// What a refusal from the gateway was. Portkey's own carry a code but no
// reason ("Portkey Error: Forbidden!. Error Code: 033"); Azure's carry an
// error.code (DeploymentNotFound, content_filter, 401…). Two more are an
// organization's policy rather than a fault:
// - "blocked": its Block Inline Configs setting refuses a request that names
//   a provider, config, host or forwarded headers inline, with a 400 whose
//   error.code says which (inline_provider_blocked, inline_config_blocked…).
// - "guardrail": a 446, a guardrail that denied the request. One kind is a
//   start hook refusing x-portkey-debug false, to keep clients from turning
//   off request logging.
export type GatewayRefusal =
  | { kind: "deployment"; status: number }
  | { kind: "filter"; status: number; quoted: string }
  | { kind: "version"; status: number; quoted: string }
  | { kind: "portkey"; status: number; quoted: string }
  | { kind: "blocked"; code: string; quoted: string }
  | { kind: "guardrail"; debug: boolean; quoted: string }
  | { kind: "unknown"; status: number; quoted: string };

export function readGatewayRefusal(status: number, body: unknown): GatewayRefusal {
  const text = typeof body === "string" ? body : body == null ? "" : JSON.stringify(body);
  let object = body;
  if (typeof body === "string") {
    try { object = JSON.parse(body); } catch { object = undefined; }
  }
  const error = typeof object === "object" && object !== null
    ? (object as { error?: { message?: unknown; code?: unknown } }).error
    : undefined;
  const said = typeof error?.message === "string" ? error.message : typeof (object as { message?: unknown })?.message === "string" ? (object as { message: string }).message : text;
  // The resource name is the organization's: an error message gets copied
  // into chats, so it is left out.
  const quoted = said.replace(/[a-z0-9-]+\.openai\.azure\.com/gi, "<resource>.openai.azure.com").replace(/\s+/g, " ").trim().slice(0, 300).replace(/[.。]+$/, "");
  const code = typeof error?.code === "string" ? error.code : undefined;
  if (code === "DeploymentNotFound") return { kind: "deployment", status };
  if (code === "content_filter" || /content management policy|content_filter/i.test(code ?? "")) return { kind: "filter", status, quoted };
  if (status === 400 && /API version not supported/i.test(said)) return { kind: "version", status, quoted };
  if (status === 400 && code && /^inline_[a-z_]+_blocked$/.test(code)) return { kind: "blocked", code, quoted };
  if (status === 446) return { kind: "guardrail", debug: /x-portkey-debug/i.test(text), quoted };
  if (status === 401 || status === 403 || status === 412) return { kind: "portkey", status, quoted };
  return { kind: "unknown", status, quoted };
}

function blockedAdvice(code: string): string {
  switch (code) {
    case "inline_provider_blocked":
      return "This organization accepts only saved providers: sign in again with the provider's Model Catalog slug, written @your-provider, in place of a plain name such as azure-openai.";
    case "inline_config_blocked":
      return "This organization accepts only saved configs: give configId a saved config's id (pc-…) rather than a config object, and take any x-portkey-config out of headers.";
    case "inline_custom_host_blocked":
    case "inline_provider_url_blocked":
      return "This organization accepts only the endpoint set on a saved provider: take the custom host or provider URL out of headers and set it on the provider in Portkey.";
    case "inline_forward_headers_blocked":
      return "This organization does not let a request forward headers: take x-portkey-forward-headers out of headers, and have forward_headers set on the saved provider instead.";
    default:
      return "This organization accepts only saved resources: reference saved providers and configs by their slug or id.";
  }
}

function refusalLine(refusal: GatewayRefusal): string {
  switch (refusal.kind) {
    case "deployment":
      return `Azure OpenAI has no deployment of this name on the Portkey provider's resource (HTTP ${refusal.status} DeploymentNotFound)`;
    case "filter":
      return `Azure OpenAI's content filter blocked the request (HTTP ${refusal.status})${quote(refusal.quoted)}`;
    case "version":
      return `Azure OpenAI refused the API version (HTTP ${refusal.status})${quote(refusal.quoted)}`;
    case "portkey":
      return refusal.status === 412
        ? `Portkey stopped the request: a budget is exhausted (HTTP 412)${quote(refusal.quoted)}`
        : `Portkey refused the request (HTTP ${refusal.status})${quote(refusal.quoted)}`;
    case "blocked":
      return `Portkey refused the request: ${refusal.code} (HTTP 400)${quote(refusal.quoted)}`;
    case "guardrail":
      return `A Portkey guardrail denied the request (HTTP 446)${quote(refusal.quoted)}`;
    default:
      return `Portkey answered HTTP ${refusal.status}${quote(refusal.quoted)}`;
  }
}

function guardrailAdvice(refusal: { debug: boolean }): string {
  return refusal.debug
    ? "Your organization requires request logging: turn the log switch on (novadesk's Options for this plugin, or log in its config.json)."
    : "It is your organization's policy, not a failure: sending it again is denied again. Portkey's logs name the guardrail that fired.";
}

function quote(quoted: string): string {
  return quoted ? ` ${quoted}` : "";
}

// For the model list: refused, the catalog stands in and the user is told
// what would make the list work. Anything else is only reported.
export function modelListRefusal(status: number, body: unknown): string {
  const refusal = readGatewayRefusal(status, body);
  if (refusal.kind === "unknown" || refusal.kind === "deployment" || refusal.kind === "filter" || refusal.kind === "version") {
    return `${refusalLine(refusal)}. Chat is unaffected; the built-in catalog stays.`;
  }
  if (refusal.kind === "blocked") return `${refusalLine(refusal)}. The built-in catalog stays. ${blockedAdvice(refusal.code)}`;
  if (refusal.kind === "guardrail") return `${refusalLine(refusal)}. The built-in catalog stays. ${guardrailAdvice(refusal)}`;
  const advice = refusal.status === 412
    ? "Raise or wait for the budget of this API key or provider."
    : "Check that the API key may list models (the completions.write scope) and that the provider slug belongs to the key's workspace.";
  return `${refusalLine(refusal)}. Chat may be unaffected; the built-in catalog stays. ${advice}`;
}

// For the request itself. Nothing is returned for a failure that is no
// refusal the gateway owns: the SDK's own account of it is then the better one.
export function requestRefusal(status: number, body: unknown): string | undefined {
  const refusal = readGatewayRefusal(status, body);
  switch (refusal.kind) {
    case "unknown":
      return undefined;
    case "deployment":
      return `${refusalLine(refusal)}. The model is not deployed there: deploy it in Azure and add it to the provider in Portkey, or pick one the provider lists.`;
    case "filter":
      return `${refusalLine(refusal)}. This is a content policy decision, not a gateway failure; the same request will likely be blocked again.`;
    case "version":
      return `${refusalLine(refusal)}. This plugin calls Azure's v1 API with api-version=preview; a resource that does not offer the v1 API cannot be reached this way.`;
    case "blocked":
      return `${refusalLine(refusal)}. ${blockedAdvice(refusal.code)}`;
    case "guardrail":
      return `${refusalLine(refusal)}. ${guardrailAdvice(refusal)}`;
    default:
      return `${refusalLine(refusal)}. ${refusal.status === 412
        ? "Raise or wait for the budget of this API key or provider."
        : "Check the API key's scopes and that the provider slug belongs to the key's workspace."}`;
  }
}

export function formatError(error: unknown): string {
  // The SDK reports an error the API sends inside the stream as a plain
  // object (message, type, code), not as an Error.
  if (error instanceof Error || (error && typeof error === "object" && typeof (error as { message?: unknown }).message === "string")) {
    const apiError = error as Error & { responseBody?: unknown; statusCode?: number; type?: unknown; code?: unknown };
    const responseBody =
      typeof apiError.responseBody === "string"
        ? apiError.responseBody
        : apiError.responseBody === undefined
          ? undefined
          : JSON.stringify(apiError.responseBody);
    const message = apiError.message || "API request failed";
    const kind = typeof apiError.code === "string" ? apiError.code : typeof apiError.type === "string" ? apiError.type : undefined;
    return [
      kind && !message.startsWith(kind) ? `Azure OpenAI ${kind}: ${message}` : message,
      apiError.statusCode ? `(HTTP ${apiError.statusCode})` : undefined,
      responseBody?.replace(/[a-z0-9-]+\.openai\.azure\.com/gi, "<resource>.openai.azure.com"),
    ]
      .filter(Boolean)
      .join(" ");
  }
  if (typeof error === "string") return error;
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}
