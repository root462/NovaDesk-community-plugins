// Proxy lines as people paste them, made into URLs novadesk takes.
//
// Accepted, one per line:
//   host:port
//   host:port:user:pass            (ProxyLane's default export)
//   user:pass@host:port
//   http://user:pass@host:port     (also https://, socks5://, socks5h://)
// Blank lines and lines starting with # are skipped.

const SCHEMES = new Set(["http:", "https:", "socks5:", "socks5h:"]);

/**
 * @param {string} line
 * @returns {{url: string, host: string, port: number, scheme: string, user: string} | null}
 */
export function parseProxyLine(line) {
  const raw = String(line ?? "").trim();
  if (!raw || raw.startsWith("#")) {
    return null;
  }
  let candidate = raw;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(candidate)) {
    const parts = candidate.split(":");
    if (parts.length === 4 && /^\d{1,5}$/.test(parts[1])) {
      const [host, port, user, pass] = parts;
      candidate = `http://${encodeURIComponent(user)}:${encodeURIComponent(pass)}@${host}:${port}`;
    } else {
      candidate = `http://${candidate}`;
    }
  }
  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }
  // URL drops a scheme's default port (http's 80, https's 443)
  const port = parsed.port ? Number(parsed.port) : { "http:": 80, "https:": 443 }[parsed.protocol] ?? 0;
  if (!SCHEMES.has(parsed.protocol) || !parsed.hostname || !Number.isInteger(port) || port < 1 || port > 65535) {
    return null;
  }
  const auth = parsed.username ? `${parsed.username}${parsed.password ? `:${parsed.password}` : ""}@` : "";
  return {
    url: `${parsed.protocol}//${auth}${parsed.hostname}:${port}`,
    host: parsed.hostname,
    port,
    scheme: parsed.protocol.slice(0, -1),
    user: decodeURIComponent(parsed.username),
  };
}

/**
 * @param {string} text
 * @returns {{proxies: Array<ReturnType<typeof parseProxyLine>>, rejected: string[]}}
 */
export function parseProxyList(text) {
  const proxies = [];
  const rejected = [];
  const seen = new Set();
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }
    const proxy = parseProxyLine(trimmed);
    if (!proxy) {
      rejected.push(trimmed);
      continue;
    }
    if (!seen.has(proxy.url)) {
      seen.add(proxy.url);
      proxies.push(proxy);
    }
  }
  return { proxies, rejected };
}

/** A proxy URL with its password hidden, for showing on screen. */
export function maskProxy(value) {
  return String(value ?? "").replace(/^([a-z0-9+.-]+:\/\/[^:@/]*:)[^@/]*@/i, "$1••••@");
}
