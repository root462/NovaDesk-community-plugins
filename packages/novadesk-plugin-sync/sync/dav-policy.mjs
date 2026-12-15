// Keep only known categories. A runtime error may contain the URL or request headers.
const messages = {
  dns: '无法解析 WebDAV 服务器域名，请检查 DNS。',
  tls: 'WebDAV TLS 握手或证书验证失败，请检查证书和系统时间。',
  refused: 'WebDAV 服务器拒绝连接，请检查服务和端口。',
  timeout: 'WebDAV 请求超时。',
  interrupted: 'WebDAV 连接中断。',
  network: '无法连接 WebDAV 服务器，请检查网络。',
};
function category(error, signal, downloading) {
  const detail = [error, error?.cause]
    .map((e) => `${e?.name} ${e?.code} ${e?.message}`)
    .join(' ')
    .replace(/https?:\/\/\S+/gi, '');
  if (signal.aborted || /timeout|timed? ?out/i.test(detail)) return 'timeout';
  if (/certificate|cert_|tls|ssl|self.signed|issuer|altname/i.test(detail)) return 'tls';
  if (/enotfound|eai_|dns|getaddrinfo|could not resolve/i.test(detail)) return 'dns';
  if (/econnrefused|connection ?refused/i.test(detail)) return 'refused';
  if (downloading || /econnreset|econnaborted|epipe|socket|connection ?(closed|reset)|terminated/i.test(detail))
    return 'interrupted';
  return 'network';
}
const delays = [300, 900];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const transient = new Set([408, 500, 502, 503, 504]);

export function davPolicy({ record, wait = sleep } = {}) {
  return async (method, stage, send, readBody) => {
    const readOnly = method === 'GET' || method === 'PROPFIND';
    const started = Date.now();
    const failures = [];
    async function report(retries, status) {
      if (!record || !failures.length) return;
      try {
        await record({
          at: started,
          method,
          stage,
          failures,
          retries,
          elapsedMs: Math.max(0, Date.now() - started),
          status,
        });
      } catch {
        /* A local diagnostic failure must not affect the remote transaction. */
      }
    }
    for (let attempt = 0; ; attempt++) {
      const signal = AbortSignal.timeout(15_000);
      let response, bytes, failure;
      try {
        response = await send(signal);
        if (readBody && response.status === 200) bytes = await readBody(response);
      } catch (e) {
        if (e?.code === 'DAV_BODY_LIMIT') throw e;
        failure = category(e, signal, !!response);
      }
      const status = response?.status ?? null;
      if (failure) failures.push(response ? `body-${failure}` : failure);
      else if (
        status >= 300 &&
        !(stage === 'snapshot' && method === 'GET' && status === 404) &&
        !(stage === 'probe' && [412, 423].includes(status))
      )
        failures.push(`http-${status}`);
      const retryable = failure
        ? failure !== 'tls'
        : transient.has(status) && !response.headers.has('retry-after');
      if (readOnly && retryable && attempt < delays.length) {
        if (!failure) await response.body?.cancel().catch(() => {});
        await wait(delays[attempt]);
        continue;
      }
      await report(attempt, status);
      if (failure) {
        const suffix = attempt ? `已重试 ${attempt} 次。` : '';
        throw Object.assign(Error(messages[failure] + suffix), { status: 502 });
      }
      return { response, bytes };
    }
  };
}
