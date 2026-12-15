import { randomBytes, timingSafeEqual } from "node:crypto";
import http from "node:http";
import net from "node:net";

const DEFAULT_CONNECT_TIMEOUT_MS = 15_000;
const MAX_SOCKS_FIELD_BYTES = 255;

function bridgeError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function stripIpv6Brackets(host) {
  return host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
}

function parsePort(value) {
  let port = null;
  if (typeof value === "number") {
    port = value;
  } else if (typeof value === "string" && /^\d{1,5}$/.test(value.trim())) {
    port = Number(value.trim());
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  return port;
}

function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function normalizeSocks5Proxy(proxy) {
  if (!proxy || typeof proxy !== "object") return null;
  const rawType = typeof proxy.type === "string" ? proxy.type.trim().toLowerCase() : "";
  const rawServer = typeof proxy.server === "string" ? proxy.server.trim() : "";
  const lowerServer = rawServer.toLowerCase();

  const typeIsSocks5 = rawType === "socks5" || rawType === "socks";
  const serverIsSocks5 =
    !rawType && (lowerServer.startsWith("socks5://") || lowerServer.startsWith("socks://"));
  if (!typeIsSocks5 && !serverIsSocks5) return null;

  let host = "";
  let port = null;
  let username = typeof proxy.username === "string" ? proxy.username : "";
  let password = typeof proxy.password === "string" ? proxy.password : "";

  if (proxy.host !== undefined || proxy.port !== undefined) {
    const rawHost = typeof proxy.host === "string" ? proxy.host.trim() : "";
    host = stripIpv6Brackets(rawHost);
    port = parsePort(proxy.port);
  } else if (rawServer) {
    let parsed;
    try {
      parsed = new URL(rawServer);
    } catch {
      return null;
    }
    host = stripIpv6Brackets(parsed.hostname);
    port = parsePort(parsed.port);
    if (!username && parsed.username) username = safeDecode(parsed.username);
    if (!password && parsed.password) password = safeDecode(parsed.password);
  }

  if (!host || /\s/.test(host) || port === null) return null;
  return { host, port, username, password };
}

/**
 * Returns true when `proxy` is a valid SOCKS5 record that needs the local
 * HTTP-to-SOCKS5 bridge for Bun's `fetch`.
 */
export function needsLocalProxyBridge(proxy) {
  return Boolean(normalizeSocks5Proxy(proxy));
}

function ipv6ToBytes(input) {
  let address = input;
  const zone = address.indexOf("%");
  if (zone >= 0) address = address.slice(0, zone);
  const expand = (parts) => {
    const out = [];
    for (const part of parts) {
      if (part.includes(".")) {
        const v4 = part.split(".").map(Number);
        if (v4.length !== 4 || v4.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
          throw bridgeError("socks_address", "Invalid IPv6 target address.");
        }
        out.push(((v4[0] << 8) | v4[1]).toString(16), ((v4[2] << 8) | v4[3]).toString(16));
      } else {
        out.push(part);
      }
    }
    return out;
  };
  let groups;
  if (address.includes("::")) {
    const [left, right, ...extra] = address.split("::");
    if (extra.length > 0) throw bridgeError("socks_address", "Invalid IPv6 target address.");
    const leftParts = expand(left ? left.split(":") : []);
    const rightParts = expand(right ? right.split(":") : []);
    const missing = 8 - leftParts.length - rightParts.length;
    if (missing < 0) throw bridgeError("socks_address", "Invalid IPv6 target address.");
    groups = [...leftParts, ...Array(missing).fill("0"), ...rightParts];
  } else {
    groups = expand(address.split(":"));
  }
  if (groups.length !== 8) throw bridgeError("socks_address", "Invalid IPv6 target address.");
  const bytes = Buffer.alloc(16);
  for (let i = 0; i < 8; i++) {
    const value = Number.parseInt(groups[i] || "0", 16);
    if (!Number.isFinite(value) || value < 0 || value > 0xffff) {
      throw bridgeError("socks_address", "Invalid IPv6 target address.");
    }
    bytes.writeUInt16BE(value, i * 2);
  }
  return bytes;
}

function encodeSocks5Address(host, port) {
  const ipVer = net.isIP(host);
  let addr;
  if (ipVer === 4) {
    addr = Buffer.from([0x01, ...host.split(".").map(Number)]);
  } else if (ipVer === 6) {
    addr = Buffer.concat([Buffer.from([0x04]), ipv6ToBytes(host)]);
  } else {
    const domain = Buffer.from(host, "utf8");
    if (!domain.length || domain.length > MAX_SOCKS_FIELD_BYTES) {
      throw bridgeError("socks_address", "Target host name is invalid for SOCKS5.");
    }
    addr = Buffer.concat([Buffer.from([0x03, domain.length]), domain]);
  }
  const portBuf = Buffer.alloc(2);
  portBuf.writeUInt16BE(port, 0);
  return Buffer.concat([addr, portBuf]);
}

function createSocketReader(socket) {
  let buffer = Buffer.alloc(0);
  let ended = false;
  let failure = null;
  let waiters = [];

  const wake = () => {
    const list = waiters;
    waiters = [];
    for (const resolve of list) resolve();
  };
  const onData = (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    wake();
  };
  const onEnd = () => {
    ended = true;
    wake();
  };
  const onError = (error) => {
    failure = error;
    wake();
  };

  socket.on("data", onData);
  socket.on("end", onEnd);
  socket.on("close", onEnd);
  socket.on("error", onError);

  return {
    async readExact(count) {
      while (buffer.length < count) {
        if (failure) throw failure;
        if (ended) throw bridgeError("closed", "Upstream SOCKS5 socket closed unexpectedly.");
        await new Promise((resolve) => waiters.push(resolve));
      }
      const out = buffer.subarray(0, count);
      buffer = buffer.subarray(count);
      return out;
    },
    detach() {
      socket.off("data", onData);
      socket.off("end", onEnd);
      socket.off("close", onEnd);
      socket.off("error", onError);
      const rest = buffer;
      buffer = Buffer.alloc(0);
      return rest;
    },
  };
}

function trackSocket(socket, activeSockets) {
  activeSockets.add(socket);
  socket.on("error", () => {});
  socket.once("close", () => activeSockets.delete(socket));
  return socket;
}

async function connectViaSocks5(upstream, targetHost, targetPort, { timeoutMs, activeSockets, isClosed }) {
  const userBuf = Buffer.from(upstream.username, "utf8");
  const passBuf = Buffer.from(upstream.password, "utf8");
  if (userBuf.length > MAX_SOCKS_FIELD_BYTES || passBuf.length > MAX_SOCKS_FIELD_BYTES) {
    throw bridgeError("socks_auth", "SOCKS5 credentials exceed 255 bytes.");
  }

  let socket;
  let reader;
  let timer;
  try {
    socket = await new Promise((resolve, reject) => {
      if (isClosed()) {
        reject(bridgeError("closed", "Proxy bridge is closed."));
        return;
      }
      const sock = trackSocket(net.connect({ host: upstream.host, port: upstream.port }), activeSockets);
      timer = setTimeout(() => {
        const err = bridgeError("timeout", "Upstream SOCKS5 connection timed out.");
        sock.destroy(err);
        reject(err);
      }, timeoutMs);
      const onError = (err) => {
        sock.off("connect", onConnect);
        reject(err);
      };
      const onConnect = () => {
        sock.off("error", onError);
        resolve(sock);
      };
      sock.once("error", onError);
      sock.once("connect", onConnect);
    });

    if (isClosed()) {
      throw bridgeError("closed", "Proxy bridge is closed.");
    }

    reader = createSocketReader(socket);
    const hasCreds = userBuf.length > 0 || passBuf.length > 0;
    const methods = hasCreds ? [0x00, 0x02] : [0x00];
    socket.write(Buffer.from([0x05, methods.length, ...methods]));

    const greeting = await reader.readExact(2);
    if (greeting[0] !== 0x05) {
      throw bridgeError("socks_version", "Invalid SOCKS5 greeting reply.");
    }
    const method = greeting[1];
    if (method === 0x02) {
      if (!hasCreds) {
        throw bridgeError("socks_auth", "SOCKS5 server requested credentials when none were provided.");
      }
      socket.write(
        Buffer.concat([
          Buffer.from([0x01, userBuf.length]),
          userBuf,
          Buffer.from([passBuf.length]),
          passBuf,
        ]),
      );
      const authReply = await reader.readExact(2);
      if (authReply[0] !== 0x01 || authReply[1] !== 0x00) {
        throw bridgeError("socks_auth", "SOCKS5 authentication failed.");
      }
    } else if (method !== 0x00) {
      throw bridgeError("socks_method", "SOCKS5 server rejected offered authentication methods.");
    }

    const addressBlock = encodeSocks5Address(targetHost, targetPort);
    socket.write(Buffer.concat([Buffer.from([0x05, 0x01, 0x00]), addressBlock]));

    const reply = await reader.readExact(4);
    if (reply[0] !== 0x05) {
      throw bridgeError("socks_version", "Invalid SOCKS5 connect reply.");
    }
    if (reply[1] !== 0x00) {
      throw bridgeError("socks_refused", `SOCKS5 connect failed with reply code ${reply[1]}.`);
    }

    const atyp = reply[3];
    if (atyp === 0x01) {
      await reader.readExact(4);
    } else if (atyp === 0x04) {
      await reader.readExact(16);
    } else if (atyp === 0x03) {
      const len = (await reader.readExact(1))[0];
      await reader.readExact(len);
    } else {
      throw bridgeError("socks_address", "SOCKS5 server returned an unsupported address type.");
    }
    await reader.readExact(2);

    const rest = reader.detach();
    reader = null;
    if (rest.length > 0) socket.unshift(rest);
    return socket;
  } catch (error) {
    if (reader) reader.detach();
    if (socket && !socket.destroyed) socket.destroy();
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function parseAuthority(authority) {
  if (typeof authority !== "string") return null;
  const trimmed = authority.trim();
  if (!trimmed) return null;
  let host = "";
  let portText = "";
  if (trimmed.startsWith("[")) {
    const end = trimmed.indexOf("]");
    if (end <= 1 || trimmed[end + 1] !== ":") return null;
    host = trimmed.slice(1, end);
    portText = trimmed.slice(end + 2);
  } else {
    const colon = trimmed.lastIndexOf(":");
    if (colon <= 0) return null;
    host = trimmed.slice(0, colon);
    if (host.includes(":")) return null;
    portText = trimmed.slice(colon + 1);
  }
  if (!host || /\s/.test(host)) return null;
  const port = parsePort(portText);
  if (port === null) return null;
  return { host, port };
}

function isProxyAuthorized(headers, expectedAuthBuf) {
  const raw = headers?.["proxy-authorization"];
  if (typeof raw !== "string") return false;
  const match = /^Basic\s+([A-Za-z0-9+/=]+)$/i.exec(raw.trim());
  if (!match) return false;
  const decoded = Buffer.from(match[1], "base64");
  if (decoded.length !== expectedAuthBuf.length) return false;
  return timingSafeEqual(decoded, expectedAuthBuf);
}

function writeSocketError(socket, status, reason, extraHeaders = "") {
  if (socket.destroyed || !socket.writable) return;
  socket.end(
    `HTTP/1.1 ${status} ${reason}\r\n${extraHeaders}Connection: close\r\nContent-Length: 0\r\n\r\n`,
  );
}

function writeHttp407(res) {
  if (res.headersSent || res.destroyed) return;
  res.writeHead(407, {
    "Proxy-Authenticate": 'Basic realm="clean-login"',
    Connection: "close",
    "Content-Length": "0",
  });
  res.end();
}

/**
 * Starts an on-demand loopback HTTP-to-SOCKS5 forwarding bridge bound strictly to
 * `127.0.0.1:0` and protected by a per-bridge random `Proxy-Authorization` credential.
 */
export async function startLocalProxyBridge(proxy, { connectTimeoutMs = DEFAULT_CONNECT_TIMEOUT_MS } = {}) {
  const upstream = normalizeSocks5Proxy(proxy);
  if (!upstream) {
    throw bridgeError("invalid_proxy", "A valid SOCKS5 proxy record is required.");
  }

  const timeoutMs =
    Number.isFinite(Number(connectTimeoutMs)) && Number(connectTimeoutMs) > 0
      ? Math.round(Number(connectTimeoutMs))
      : DEFAULT_CONNECT_TIMEOUT_MS;

  const username = "cl";
  const password = randomBytes(16).toString("hex");
  const expectedAuthBuf = Buffer.from(`${username}:${password}`, "utf8");
  const activeSockets = new Set();
  let closed = false;
  let closePromise = null;

  const server = http.createServer(async (req, res) => {
    if (!isProxyAuthorized(req.headers, expectedAuthBuf)) {
      writeHttp407(res);
      return;
    }

    let parsed;
    try {
      parsed = new URL(req.url || "");
    } catch {
      res.writeHead(400, { Connection: "close", "Content-Length": "0" });
      res.end();
      return;
    }
    if (parsed.protocol !== "http:") {
      res.writeHead(400, { Connection: "close", "Content-Length": "0" });
      res.end();
      return;
    }
    const targetHost = stripIpv6Brackets(parsed.hostname);
    const targetPort = parsed.port ? parsePort(parsed.port) : 80;
    if (!targetHost || /\s/.test(targetHost) || targetPort === null) {
      res.writeHead(400, { Connection: "close", "Content-Length": "0" });
      res.end();
      return;
    }

    req.pause();
    let clientAborted = false;
    const onClientClose = () => {
      clientAborted = true;
    };
    res.once("close", onClientClose);

    let upstreamSocket;
    try {
      upstreamSocket = await connectViaSocks5(upstream, targetHost, targetPort, {
        timeoutMs,
        activeSockets,
        isClosed: () => closed || clientAborted || res.destroyed,
      });
    } catch (error) {
      res.off("close", onClientClose);
      if (!res.headersSent && !res.destroyed) {
        const status = error?.code === "timeout" ? 504 : 502;
        res.writeHead(status, { Connection: "close", "Content-Length": "0" });
        res.end();
      }
      return;
    }

    res.off("close", onClientClose);
    if (closed || clientAborted || res.destroyed) {
      upstreamSocket.destroy();
      return;
    }

    const forwardHeaders = { ...req.headers };
    delete forwardHeaders["proxy-authorization"];
    delete forwardHeaders["proxy-connection"];
    forwardHeaders.connection = "close";
    if (!forwardHeaders.host) forwardHeaders.host = parsed.host;

    const upReq = http.request(
      {
        // Pass an IP literal so Bun's ClientRequest never performs local DNS
        // when `createConnection` supplies the already-connected SOCKS5 socket.
        hostname: "127.0.0.1",
        port: targetPort,
        path: `${parsed.pathname || "/"}${parsed.search || ""}`,
        method: req.method,
        headers: forwardHeaders,
        agent: false,
        createConnection: () => upstreamSocket,
      },
      (upRes) => {
        const resHeaders = { ...upRes.headers };
        delete resHeaders["proxy-connection"];
        if (!res.headersSent && !res.destroyed) {
          res.writeHead(upRes.statusCode || 502, upRes.statusMessage, resHeaders);
        }
        upRes.pipe(res);
        upRes.once("end", () => upstreamSocket.destroy());
        upRes.on("error", () => {
          upstreamSocket.destroy();
          if (!res.destroyed) res.destroy();
        });
      },
    );

    upReq.on("error", () => {
      upstreamSocket.destroy();
      if (!res.headersSent && !res.destroyed) {
        res.writeHead(502, { Connection: "close", "Content-Length": "0" });
        res.end();
      } else if (!res.destroyed) {
        res.destroy();
      }
    });

    res.once("close", () => {
      upReq.destroy();
      upstreamSocket.destroy();
    });

    if (req.readableEnded && req.readableLength === 0) {
      upReq.end();
    } else {
      req.pipe(upReq);
    }
  });

  server.on("connection", (socket) => {
    trackSocket(socket, activeSockets);
  });

  server.on("connect", async (req, clientSocket, head) => {
    trackSocket(clientSocket, activeSockets);
    if (!isProxyAuthorized(req.headers, expectedAuthBuf)) {
      writeSocketError(
        clientSocket,
        407,
        "Proxy Authentication Required",
        'Proxy-Authenticate: Basic realm="clean-login"\r\n',
      );
      return;
    }

    const target = parseAuthority(req.url);
    if (!target) {
      writeSocketError(clientSocket, 400, "Bad Request");
      return;
    }

    let clientGone = clientSocket.destroyed;
    const onClientGone = () => {
      clientGone = true;
    };
    clientSocket.once("close", onClientGone);

    let upstreamSocket;
    try {
      upstreamSocket = await connectViaSocks5(upstream, target.host, target.port, {
        timeoutMs,
        activeSockets,
        isClosed: () => closed || clientGone || clientSocket.destroyed,
      });
    } catch (error) {
      clientSocket.off("close", onClientGone);
      const status = error?.code === "timeout" ? 504 : 502;
      const reason = error?.code === "timeout" ? "Gateway Timeout" : "Bad Gateway";
      writeSocketError(clientSocket, status, reason);
      return;
    }

    clientSocket.off("close", onClientGone);
    if (closed || clientGone || clientSocket.destroyed) {
      upstreamSocket.destroy();
      return;
    }

    clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    if (head && head.length > 0) upstreamSocket.write(head);

    clientSocket.pipe(upstreamSocket);
    upstreamSocket.pipe(clientSocket);

    const teardown = () => {
      if (!clientSocket.destroyed) clientSocket.destroy();
      if (!upstreamSocket.destroyed) upstreamSocket.destroy();
    };
    clientSocket.once("error", teardown);
    upstreamSocket.once("error", teardown);
    clientSocket.once("close", teardown);
    upstreamSocket.once("close", teardown);
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });

  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;

  const close = () => {
    if (closePromise) return closePromise;
    closed = true;
    closePromise = (async () => {
      for (const socket of [...activeSockets]) {
        socket.destroy();
      }
      activeSockets.clear();
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(() => resolve()));
    })();
    return closePromise;
  };

  return {
    host: "127.0.0.1",
    port,
    server: `http://127.0.0.1:${port}`,
    username,
    password,
    url: `http://${username}:${password}@127.0.0.1:${port}`,
    close,
  };
}
