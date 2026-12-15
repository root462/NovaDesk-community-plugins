import { randomBytes, timingSafeEqual } from 'node:crypto';
import { Problem } from '../errors.mjs';

export function createAuth(port) {
  const token = randomBytes(32).toString('hex');
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  return {
    token,
    check(request, api = false) {
      const origin = request.headers.origin;
      if (!hosts.has(request.headers.host) || (origin !== undefined && origin !== 'null' && ![...hosts].some(host => origin === `http://${host}`))) {
        throw new Problem('forbidden', 403, '不允许的请求来源。');
      }
      if (api && request.method !== 'OPTIONS') {
        const received = Buffer.from(String(request.headers['x-rules-token'] || ''));
        const expected = Buffer.from(token);
        if (received.length !== expected.length || !timingSafeEqual(received, expected)) throw new Problem('unauthorized', 401, '页面会话已失效，请重新打开插件。');
      }
    },
    cors(request) {
      return request.headers.origin === undefined ? {} : {
        'access-control-allow-origin': request.headers.origin,
        'access-control-allow-headers': 'content-type,x-rules-token',
        'access-control-allow-methods': 'GET,POST,PUT,OPTIONS',
        'access-control-expose-headers': 'x-rules-epoch',
        vary: 'Origin',
      };
    },
  };
}
