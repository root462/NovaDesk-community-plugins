const API_PATH = /\/(?:v3(?:\/config)?|v2(?:\/chat\/completions)?)\/?$/i;

export function normalizeEndpoint(value) {
  let raw = String(value ?? "").trim();
  if (!raw) throw new Error("Enter the CodeBuddy Enterprise endpoint.");
  if (!/^[a-z][a-z\d+.-]*:\/\//i.test(raw)) raw = `https://${raw}`;

  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("Enter a valid HTTP(S) endpoint, for example https://codebuddy.example.com.");
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error("The endpoint must use HTTP or HTTPS.");
  }
  if (url.username || url.password) {
    throw new Error("Do not put credentials in the endpoint URL.");
  }
  if (url.search || url.hash) {
    throw new Error("The endpoint must not contain a query string or fragment.");
  }
  if (API_PATH.test(url.pathname)) {
    throw new Error("Enter the service root endpoint, without /v3/config or /v2/chat/completions.");
  }

  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
}

export function validateEndpoint(value) {
  try {
    normalizeEndpoint(value);
    return undefined;
  } catch (error) {
    return error.message;
  }
}

export function credentialsOf(auth) {
  if (auth?.type !== "api") {
    throw new Error("Sign in to CodeBuddy Enterprise with an API key first.");
  }
  const key = String(auth.key ?? "").trim();
  if (!key) throw new Error("The CodeBuddy Enterprise API key is empty. Sign in again.");
  return { key, endpoint: normalizeEndpoint(auth.metadata?.baseURL) };
}

export function configUrl(endpoint) {
  return `${endpoint}/v3/config`;
}

export function chatBaseUrl(endpoint) {
  return `${endpoint}/v2`;
}

export function chatUrl(endpoint) {
  return `${chatBaseUrl(endpoint)}/chat/completions`;
}

export function assertChatUrl(input, endpoint) {
  const href = typeof input === "string" || input instanceof URL
    ? String(input)
    : input?.url;
  let actual;
  try {
    actual = new URL(href);
  } catch {
    throw new Error("NovaDesk produced an invalid CodeBuddy chat URL.");
  }

  const expected = new URL(chatUrl(endpoint));
  if (
    actual.origin !== expected.origin ||
    actual.pathname !== expected.pathname ||
    actual.username ||
    actual.password ||
    actual.hash
  ) {
    throw new Error(`Refusing to send CodeBuddy credentials to an unexpected URL: ${actual.origin}${actual.pathname}`);
  }
}
