export const SIGN_IN_HEADER = 'X-NovaDesk-Sign-In';
export const UNREACHABLE_HEADER = 'X-Ujn-Web-Upstream';

export const CATEGORY = Object.freeze({
  EXPIRED: 'expired',
  MODEL: 'model_unavailable',
  RATE_LIMITED: 'rate_limited',
  UNREACHABLE: 'unreachable',
  UNSUPPORTED: 'unsupported',
  OTHER: 'other',
});

const CODE_BY_STATUS = {
  400: 'invalid_request_error',
  401: 'unauthorized',
  403: 'forbidden',
  404: 'not_found',
  408: 'request_timeout',
  429: 'rate_limited',
  500: 'api_error',
  502: 'bad_gateway',
  504: 'gateway_timeout',
};

const LOGIN_PAGE = /<!doctype html/i;

/**
 * Classify an upstream answer. The raw body matters: a 5xx whose body is the
 * campus login page means the session died, not that the model broke.
 */
export function classifyUpstream(status, bodyText = '') {
  if (status === 302 || status === 401 || status === 403) return CATEGORY.EXPIRED;
  if (status >= 500 && LOGIN_PAGE.test(bodyText)) return CATEGORY.EXPIRED;
  if (status === 429) return CATEGORY.RATE_LIMITED;
  if (status === 400 || status === 404) return CATEGORY.MODEL;
  return CATEGORY.OTHER;
}

export function openAIError(status, message, extraHeaders = {}) {
  const body = {
    error: {
      message,
      type: status >= 500 ? 'api_error' : 'invalid_request_error',
      param: null,
      code: CODE_BY_STATUS[status] || 'error',
    },
  };
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...extraHeaders },
  });
}

/** 401 + the header NovaDesk reads to mark the account as needing a new sign-in. */
export function signInExpiredResponse(message) {
  return openAIError(401, message, { [SIGN_IN_HEADER]: 'expired' });
}

export function unreachableResponse(message, status = 502) {
  return openAIError(status, message, { [UNREACHABLE_HEADER]: 'unreachable' });
}

export function expiredError(message) {
  return Object.assign(new Error(message), { signIn: 'expired' });
}
