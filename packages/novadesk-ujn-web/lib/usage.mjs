import { CATEGORY, classifyUpstream } from './errors.mjs';
import { t } from './i18n.mjs';
import { normalizeBaseURL } from './url.mjs';
import { upstreamHeaders } from './upstream.mjs';

const MAX_IDENTITY_LENGTH = 200;

function clean(value) {
  return String(value).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, MAX_IDENTITY_LENGTH);
}

/**
 * Ask the campus app who the session belongs to. The endpoint is not
 * guaranteed to exist; any non-200 answer falls back to the token's own id.
 */
export async function readIdentity(session, options = {}) {
  const { timeoutMs = 10000, signal, fetchFn = globalThis.fetch } = options;
  let url;
  try {
    url = `${normalizeBaseURL(session.baseURL)}/v1/auths/?${session.hostQuery}`;
  } catch {
    return { identity: '', category: CATEGORY.OTHER };
  }
  const timeout = AbortSignal.timeout(timeoutMs);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let response;
  try {
    response = await fetchFn(url, {
      method: 'GET',
      headers: upstreamHeaders(session),
      redirect: 'manual',
      signal: combined,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    return { identity: '', category: CATEGORY.UNREACHABLE };
  }
  if (response.status !== 200) {
    await response.body?.cancel();
    return { identity: '', category: classifyUpstream(response.status, '') };
  }
  let payload;
  try {
    payload = await response.json();
  } catch {
    return { identity: '', category: CATEGORY.OTHER };
  }
  const identity = [payload?.name, payload?.email, payload?.id].find(
    (value) => typeof value === 'string' && clean(value),
  );
  return { identity: identity ? clean(identity) : '', category: null };
}

/**
 * The account card. The campus side publishes no quota, so this never returns
 * a window, a balance or any usage number — only what a real request can back.
 */
export async function usageFor(session, options = {}) {
  const probe = await readIdentity(session, options);
  if (probe.category === CATEGORY.EXPIRED) {
    return {
      user: session.identity,
      signIn: 'expired',
      error: t(
        'The campus sign-in is no longer valid. Sign in again and paste a fresh Cookie header.',
        '校园登录状态已失效。请重新登录并粘贴新的 Cookie 请求头。',
      ),
      windows: [],
    };
  }
  if (probe.category === CATEGORY.UNREACHABLE) {
    return {
      user: session.identity,
      signIn: 'kept',
      error: t(
        'Could not reach the campus service. Check the campus network and proxy settings.',
        '无法连接校园服务。请检查校园网络与代理设置。',
      ),
      windows: [],
    };
  }
  return { user: probe.identity || session.identity, signIn: 'kept', error: '', windows: [] };
}
