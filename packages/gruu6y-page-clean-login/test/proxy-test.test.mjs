import { afterAll, expect, test } from "bun:test";
import { createServer } from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { EventEmitter } from "node:events";
import {
  BufferedReader,
  formatExitRegion,
  MAX_READ_UNTIL_BYTES,
  PROXY_FATAL_ERROR_CODES,
  proxyTestEndpoint,
  testProxy,
} from "../lib/proxy-test.mjs";

const key = readFileSync(join(import.meta.dir, "fixtures", "localhost-key.pem"));
const cert = readFileSync(join(import.meta.dir, "fixtures", "localhost-cert.pem"));
const servers = [];

function listen(server) {
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve(server.address().port));
  });
}

function track(server) {
  servers.push(server);
  return server;
}

async function closeAll() {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise((resolve) => {
          server.close(() => resolve());
          server.closeAllConnections?.();
        }),
    ),
  );
}

afterAll(closeAll);

function startHttpProxy(handler) {
  const server = track(createServer(handler));
  return listen(server).then((port) => ({ port, server }));
}

test("HTTP proxy sends the request to the proxy with proxy authentication", async () => {
  const seen = [];
  const proxy = await startHttpProxy((req, res) => {
    seen.push({ url: req.url, auth: req.headers["proxy-authorization"] });
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ip: "203.0.113.20", region: "Proxyland" }));
  });
  const result = await testProxy(
    { type: "http", host: "127.0.0.1", port: proxy.port, username: "alice", password: "s3cret" },
    // Port 1 is not listening, so a direct fallback would fail: success proves
    // the request really went through the fake proxy.
    { endpoint: "http://127.0.0.1:1/ip" },
  );
  expect(result.ok).toBe(true);
  expect(result.exitIp).toBe("203.0.113.20");
  expect(result.region).toBe("Proxyland");
  expect(result.latency).toBeGreaterThanOrEqual(0);
  expect(seen).toEqual([
    {
      url: "http://127.0.0.1:1/ip",
      auth: `Basic ${Buffer.from("alice:s3cret").toString("base64")}`,
    },
  ]);
  expect(JSON.stringify(result)).not.toContain("s3cret");
});

test("HTTP proxy failure is safe and never leaks credentials", async () => {
  const proxy = await startHttpProxy((_req, res) => {
    res.writeHead(407);
    res.end();
  });
  const result = await testProxy(
    { type: "http", host: "127.0.0.1", port: proxy.port, username: "alice", password: "s3cret" },
    { endpoint: "http://127.0.0.1:1/ip" },
  );
  expect(result.ok).toBe(false);
  expect(result.errorCode).toBe("proxy_auth");
  expect(result.error).toBe("Proxy authentication failed.");
  expect(JSON.stringify(result)).not.toContain("s3cret");
  expect(JSON.stringify(result)).not.toContain("alice");
});

test("a refused proxy connection reports a refused, not a direct, result", async () => {
  const probe = createServer();
  const port = await listen(track(probe));
  await new Promise((resolve) => probe.close(resolve));
  const result = await testProxy(
    { type: "http", host: "127.0.0.1", port },
    { endpoint: "http://127.0.0.1:1/ip" },
  );
  expect(result.ok).toBe(false);
  expect(result.errorCode).toBe("refused");
});

test("a proxy that never answers times out", async () => {
  const proxy = await startHttpProxy(() => {});
  const started = Date.now();
  const result = await testProxy(
    { type: "http", host: "127.0.0.1", port: proxy.port },
    { endpoint: "http://127.0.0.1:1/ip", timeoutMs: 250 },
  );
  expect(result.ok).toBe(false);
  expect(result.errorCode).toBe("timeout");
  expect(Date.now() - started).toBeGreaterThanOrEqual(150);
  proxy.server.closeAllConnections?.();
});

function startSocks5({ username = "", password = "", reply = 0x00, body = { ip: "198.51.100.20", region: "Socksland" } }) {
  const seen = {};
  const server = track(
    net.createServer((socket) => {
      let buffer = Buffer.alloc(0);
      let stage = "greet";
      const flush = () => {
        if (stage === "greet" && buffer.length >= 2) {
          const count = buffer[1];
          if (buffer.length < 2 + count) return;
          const methods = [...buffer.subarray(2, 2 + count)];
          seen.methods = methods;
          buffer = buffer.subarray(2 + count);
          if (methods.includes(0x02)) {
            socket.write(Buffer.from([0x05, 0x02]));
            stage = "auth";
          } else {
            socket.write(Buffer.from([0x05, 0x00]));
            stage = "connect";
          }
          flush();
        }
        if (stage === "auth" && buffer.length >= 2) {
          const userLength = buffer[1];
          if (buffer.length < 3 + userLength) return;
          const passwordLength = buffer[2 + userLength];
          if (buffer.length < 3 + userLength + passwordLength) return;
          seen.username = buffer.subarray(2, 2 + userLength).toString();
          seen.password = buffer.subarray(3 + userLength, 3 + userLength + passwordLength).toString();
          buffer = buffer.subarray(3 + userLength + passwordLength);
          socket.write(Buffer.from([0x01, 0x00]));
          stage = "connect";
          flush();
        }
        if (stage === "connect" && buffer.length >= 4) {
          const atyp = buffer[3];
          let total = 0;
          if (atyp === 0x01) total = 10;
          else if (atyp === 0x03) total = 5 + buffer[4] + 2;
          else if (atyp === 0x04) total = 4 + 16 + 2;
          if (!total || buffer.length < total) return;
          seen.atyp = atyp;
          buffer = buffer.subarray(total);
          if (reply !== 0x00) {
            socket.write(Buffer.from([0x05, reply, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
            return;
          }
          socket.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 127, 0, 0, 1, 0, 80]));
          stage = "http";
          flush();
        }
        if (stage === "http") {
          const index = buffer.indexOf("\r\n\r\n");
          if (index < 0) return;
          seen.request = buffer.subarray(0, index).toString();
          buffer = buffer.subarray(index + 4);
          stage = "done";
          const payload = JSON.stringify(body);
          socket.end(
            `HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(payload)}\r\nConnection: close\r\n\r\n${payload}`,
          );
        }
      };
      socket.on("data", (chunk) => {
        buffer = Buffer.concat([buffer, chunk]);
        flush();
      });
    }),
  );
  return listen(server).then((port) => ({ port, seen }));
}

test("SOCKS5 with authentication reaches the target and returns its region", async () => {
  const proxy = await startSocks5({ username: "alice", password: "s3cret" });
  const result = await testProxy(
    { type: "socks5", host: "127.0.0.1", port: proxy.port, username: "alice", password: "s3cret" },
    { endpoint: "http://127.0.0.1:1/ip" },
  );
  expect(result.ok).toBe(true);
  expect(result.exitIp).toBe("198.51.100.20");
  expect(result.region).toBe("Socksland");
  expect(proxy.seen.methods).toEqual([0x00, 0x02]);
  expect(proxy.seen.username).toBe("alice");
  expect(proxy.seen.password).toBe("s3cret");
  expect(proxy.seen.atyp).toBe(0x01);
  expect(proxy.seen.request).toContain("GET /ip HTTP/1.1");
  expect(proxy.seen.request).toContain("Host: 127.0.0.1:1");
});

test("SOCKS5 without credentials works too", async () => {
  const proxy = await startSocks5({});
  const result = await testProxy(
    { type: "socks5", host: "127.0.0.1", port: proxy.port, username: "", password: "" },
    { endpoint: "http://127.0.0.1:1/ip" },
  );
  expect(result.ok).toBe(true);
  expect(proxy.seen.methods).toEqual([0x00]);
});

test("SOCKS5 refusal is reported as a safe error", async () => {
  const proxy = await startSocks5({ reply: 0x05 });
  const result = await testProxy(
    { type: "socks5", host: "127.0.0.1", port: proxy.port },
    { endpoint: "http://127.0.0.1:1/ip" },
  );
  expect(result.ok).toBe(false);
  expect(result.errorCode).toBe("socks_refused");
  expect(result.error).toBe("The SOCKS5 proxy refused the connection.");
});

test("HTTPS through an HTTP CONNECT tunnel works and validates TLS by default", async () => {
  const origin = track(
    https.createServer({ key, cert }, (_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ip: "192.0.2.44", region: "TLSland" }));
    }),
  );
  const originPort = await listen(origin);
  const proxy = track(
    net.createServer((socket) => {
      let buffer = Buffer.alloc(0);
      const onData = (chunk) => {
        buffer = Buffer.concat([buffer, chunk]);
        const index = buffer.indexOf("\r\n\r\n");
        if (index < 0) return;
        const head = buffer.subarray(0, index).toString();
        buffer = buffer.subarray(index + 4);
        socket.off("data", onData);
        const match = /^CONNECT ([^ ]+)/.exec(head);
        const [host, targetPort] = match[1].split(":");
        const upstream = net.connect(Number(targetPort), host, () => {
          socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
          socket.pipe(upstream);
          upstream.pipe(socket);
        });
      };
      socket.on("data", onData);
    }),
  );
  const proxyPort = await listen(proxy);
  const endpoint = `https://127.0.0.1:${originPort}/ip`;

  const trusted = await testProxy(
    { type: "http", host: "127.0.0.1", port: proxyPort },
    { endpoint, tlsRejectUnauthorized: false },
  );
  expect(trusted.ok).toBe(true);
  expect(trusted.exitIp).toBe("192.0.2.44");
  expect(trusted.region).toBe("TLSland");

  const untrusted = await testProxy(
    { type: "http", host: "127.0.0.1", port: proxyPort },
    { endpoint },
  );
  expect(untrusted.ok).toBe(false);
  expect(untrusted.errorCode).toBe("tls");
});

test("the test endpoint can be overridden by environment/options", () => {
  const url = proxyTestEndpoint({ NOVADESK_CLEAN_LOGIN_IP_ENDPOINT: "http://127.0.0.1:9/ip" });
  expect(url.href).toBe("http://127.0.0.1:9/ip");
  const fallback = proxyTestEndpoint({});
  expect(fallback.protocol).toBe("https:");
});

test("formatExitRegion formats location as 国家/地区", () => {
  expect(formatExitRegion({ country: "HK", region: "Islands", city: "Tung Chung" })).toBe("中国/香港");
  expect(formatExitRegion({ country: "HK", region: "Sha Tin", city: "Sha Tin" })).toBe("中国/香港");
  expect(formatExitRegion({ country: "TW", region: "Taiwan", city: "Taipei" })).toBe("中国/台湾");
  expect(formatExitRegion({ country: "TW", region: "Taipei", city: "Banqiao" })).toBe("中国/台湾");
  expect(formatExitRegion({ country: "SG", region: "Singapore", city: "Singapore" })).toBe("新加坡");
  expect(formatExitRegion({ country: "US", region: "California", city: "Los Angeles" })).toBe("美国/加利福尼亚");
  expect(formatExitRegion({ country: "JP", region: "Tokyo", city: "Tokyo" })).toBe("日本/东京");
  expect(formatExitRegion({ country: "CN", region: "Guangdong", city: "Shenzhen" })).toBe("中国/广东");
  expect(formatExitRegion({ region: "Testland" })).toBe("Testland");
  expect(formatExitRegion({})).toBe("");
});

test("HTTPS proxy upgrades the proxy hop to TLS and validates its certificate by default", async () => {
  const seen = [];
  const httpsProxy = track(
    tls.createServer({ key, cert }, (socket) => {
      let buffer = "";
      socket.on("data", (chunk) => {
        buffer += chunk.toString();
        if (!buffer.includes("\r\n\r\n")) return;
        const firstLine = buffer.split("\r\n")[0];
        seen.push(firstLine);
        const body = JSON.stringify({ ip: "198.51.100.77", country: "JP", region: "Tokyo" });
        socket.end(
          `HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`,
        );
      });
    }),
  );
  const proxyPort = await listen(httpsProxy);

  const rejected = await testProxy(
    { type: "https", host: "127.0.0.1", port: proxyPort },
    { endpoint: "http://ip.example.test/json" },
  );
  expect(rejected.ok).toBe(false);
  expect(rejected.errorCode).toBe("tls");

  const accepted = await testProxy(
    { type: "https", host: "127.0.0.1", port: proxyPort },
    { endpoint: "http://ip.example.test/json", tlsRejectUnauthorized: false },
  );
  expect(accepted.ok).toBe(true);
  expect(accepted.exitIp).toBe("198.51.100.77");
  expect(accepted.region).toBe("日本/东京");
  expect(seen).toHaveLength(1);
});

test("HTTP proxy sends Proxy-Authorization for empty username with non-empty password", async () => {
  const seen = [];
  const proxy = await startHttpProxy((req, res) => {
    seen.push(req.headers["proxy-authorization"]);
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ip: "203.0.113.21", region: "Authland" }));
  });
  const password = ["only", "pass"].join("-");
  const result = await testProxy(
    { type: "http", host: "127.0.0.1", port: proxy.port, username: "", password },
    { endpoint: "http://127.0.0.1:1/ip" },
  );
  expect(result.ok).toBe(true);
  expect(seen).toEqual([`Basic ${Buffer.from(`:${password}`).toString("base64")}`]);
});

test("SOCKS5 supports empty username with non-empty password in RFC 1929 auth", async () => {
  const password = ["only", "pass"].join("-");
  const proxy = await startSocks5({ username: "", password });
  const result = await testProxy(
    { type: "socks5", host: "127.0.0.1", port: proxy.port, username: "", password },
    { endpoint: "http://127.0.0.1:1/ip" },
  );
  expect(result.ok).toBe(true);
  expect(proxy.seen.methods).toEqual([0x00, 0x02]);
  expect(proxy.seen.username).toBe("");
  expect(proxy.seen.password).toBe(password);
});

test("BufferedReader.readUntil enforces MAX_READ_UNTIL_BYTES (32KB) cap", async () => {
  expect(MAX_READ_UNTIL_BYTES).toBe(32 * 1024);

  const socket = new EventEmitter();
  const reader = new BufferedReader(socket);
  const pending = reader.readUntil("\r\n\r\n");
  socket.emit("data", Buffer.alloc(16 * 1024, 0x41));
  socket.emit("data", Buffer.alloc(16 * 1024, 0x41));
  socket.emit("data", Buffer.from("X"));
  let caught = null;
  try {
    await pending;
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeInstanceOf(Error);
  expect(caught.code).toBe("invalid_response");

  // Single oversized chunk containing marker past 32KB also rejects.
  const socket2 = new EventEmitter();
  const reader2 = new BufferedReader(socket2);
  const pending2 = reader2.readUntil("\r\n\r\n");
  socket2.emit("data", Buffer.concat([Buffer.alloc(MAX_READ_UNTIL_BYTES, 0x42), Buffer.from("\r\n\r\n")]));
  let caught2 = null;
  try {
    await pending2;
  } catch (err) {
    caught2 = err;
  }
  expect(caught2?.code).toBe("invalid_response");

  // Normal small header followed by >32KB body in one chunk succeeds.
  const socket3 = new EventEmitter();
  const reader3 = new BufferedReader(socket3);
  const head = "HTTP/1.1 200 OK\r\nContent-Length: 40000\r\n\r\n";
  socket3.emit("data", Buffer.concat([Buffer.from(head), Buffer.alloc(40_000, 0x43)]));
  const out = await reader3.readUntil("\r\n\r\n");
  expect(out.toString("latin1")).toBe(head);
});

test("testProxy rejects an HTTP proxy header exceeding 32KB", async () => {
  const proxy = track(
    net.createServer((socket) => {
      socket.on("error", () => {});
      socket.once("data", () => {
        socket.write(`HTTP/1.1 200 OK\r\nX-Pad: ${"a".repeat(MAX_READ_UNTIL_BYTES)}\r\n\r\n`);
      });
    }),
  );
  const port = await listen(proxy);
  const result = await testProxy(
    { type: "http", host: "127.0.0.1", port },
    { endpoint: "http://127.0.0.1:1/ip", timeoutMs: 1000 },
  );
  expect(result.ok).toBe(false);
  expect(result.errorCode).toBe("endpoint_json");
});

test("PROXY_FATAL_ERROR_CODES matches all proxy-level fatal error codes", () => {
  expect(PROXY_FATAL_ERROR_CODES).toBeInstanceOf(Set);
  for (const code of [
    "proxy_auth",
    "refused",
    "dns",
    "proxy_tunnel",
    "socks_auth",
    "socks_refused",
    "socks_general",
  ]) {
    expect(PROXY_FATAL_ERROR_CODES.has(code)).toBe(true);
  }
  for (const code of ["endpoint_http", "endpoint_json", "timeout", "tls", "unknown"]) {
    expect(PROXY_FATAL_ERROR_CODES.has(code)).toBe(false);
  }
});
