import { afterEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { join } from "node:path";
import { needsLocalProxyBridge, startLocalProxyBridge } from "../lib/local-proxy-bridge.mjs";
import { currentSignInEgress, withSignInEgress } from "../lib/signin-egress.mjs";

const key = readFileSync(join(import.meta.dir, "fixtures", "localhost-key.pem"));
const cert = readFileSync(join(import.meta.dir, "fixtures", "localhost-cert.pem"));

const cleanups = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop();
    await fn();
  }
});

function listen(server) {
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve(server.address().port));
  });
}

function trackServer(server) {
  cleanups.push(
    () =>
      new Promise((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  );
  return server;
}

function trackBridge(bridge) {
  cleanups.push(() => bridge.close());
  return bridge;
}

function startMockSocks5({
  requireAuth = false,
  expectedUsername = "",
  expectedPassword = "",
  hangOnGreet = false,
  replyCode = 0x00,
} = {}) {
  const seen = {
    connections: 0,
    methods: [],
    auths: [],
    targets: [],
  };
  const sockets = new Set();

  const server = trackServer(
    net.createServer((client) => {
      seen.connections += 1;
      sockets.add(client);
      client.on("error", () => {});
      client.once("close", () => sockets.delete(client));

      let buffer = Buffer.alloc(0);
      let stage = "greet";
      let upstream = null;

      const onData = (chunk) => {
        buffer = Buffer.concat([buffer, chunk]);
        flush();
      };

      const flush = () => {
        if (stage === "greet" && buffer.length >= 2) {
          const nmethods = buffer[1];
          if (buffer.length < 2 + nmethods) return;
          const methods = [...buffer.subarray(2, 2 + nmethods)];
          seen.methods.push(methods);
          buffer = buffer.subarray(2 + nmethods);
          if (hangOnGreet) return;
          if (requireAuth) {
            if (!methods.includes(0x02)) {
              client.end(Buffer.from([0x05, 0xff]));
              return;
            }
            client.write(Buffer.from([0x05, 0x02]));
            stage = "auth";
          } else if (methods.includes(0x00)) {
            client.write(Buffer.from([0x05, 0x00]));
            stage = "connect";
          } else {
            client.end(Buffer.from([0x05, 0xff]));
            return;
          }
          flush();
        }

        if (stage === "auth" && buffer.length >= 2) {
          const ulen = buffer[1];
          if (buffer.length < 3 + ulen) return;
          const plen = buffer[2 + ulen];
          if (buffer.length < 3 + ulen + plen) return;
          const username = buffer.subarray(2, 2 + ulen).toString("utf8");
          const password = buffer.subarray(3 + ulen, 3 + ulen + plen).toString("utf8");
          seen.auths.push({ username, password });
          buffer = buffer.subarray(3 + ulen + plen);
          if (username !== expectedUsername || password !== expectedPassword) {
            client.end(Buffer.from([0x01, 0x01]));
            return;
          }
          client.write(Buffer.from([0x01, 0x00]));
          stage = "connect";
          flush();
        }

        if (stage === "connect" && buffer.length >= 4) {
          const atyp = buffer[3];
          let addrLen = 0;
          let host = "";
          if (atyp === 0x01) {
            if (buffer.length < 10) return;
            addrLen = 4;
            host = `${buffer[4]}.${buffer[5]}.${buffer[6]}.${buffer[7]}`;
          } else if (atyp === 0x03) {
            if (buffer.length < 5) return;
            const len = buffer[4];
            if (buffer.length < 5 + len + 2) return;
            addrLen = 1 + len;
            host = buffer.subarray(5, 5 + len).toString("utf8");
          } else if (atyp === 0x04) {
            if (buffer.length < 22) return;
            addrLen = 16;
            const groups = [];
            for (let i = 0; i < 16; i += 2) {
              groups.push(buffer.readUInt16BE(4 + i).toString(16));
            }
            host = groups.join(":");
          } else {
            client.end(Buffer.from([0x05, 0x08, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
            return;
          }
          const portOffset = 4 + addrLen;
          const port = buffer.readUInt16BE(portOffset);
          const rest = buffer.subarray(portOffset + 2);
          buffer = Buffer.alloc(0);
          seen.targets.push({ atyp, host, port });

          if (replyCode !== 0x00) {
            client.end(Buffer.from([0x05, replyCode, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
            return;
          }

          stage = "tunnel";
          client.off("data", onData);
          const connectHost = host === "localhost.test" ? "127.0.0.1" : host;
          upstream = net.connect(port, connectHost, () => {
            client.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 127, 0, 0, 1, 0, 0]));
            if (rest.length > 0) upstream.write(rest);
            client.pipe(upstream);
            upstream.pipe(client);
          });
          sockets.add(upstream);
          upstream.on("error", () => client.destroy());
          client.on("error", () => upstream?.destroy());
          upstream.once("close", () => {
            sockets.delete(upstream);
            client.destroy();
          });
          client.once("close", () => upstream?.destroy());
        }
      };

      client.on("data", onData);
    }),
  );

  cleanups.push(async () => {
    for (const s of [...sockets]) s.destroy();
  });

  return listen(server).then((port) => ({ port, seen, server, sockets }));
}

function rawHttpExchange(port, payload) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, "127.0.0.1", () => {
      socket.write(payload);
    });
    const chunks = [];
    socket.on("data", (c) => chunks.push(c));
    socket.on("end", () => resolve(Buffer.concat(chunks).toString("latin1")));
    socket.on("error", reject);
  });
}

test("needsLocalProxyBridge detects valid SOCKS5 records and rejects others", () => {
  expect(needsLocalProxyBridge({ type: "socks5", host: "127.0.0.1", port: 1080 })).toBe(true);
  expect(needsLocalProxyBridge({ type: "socks", host: "proxy.example", port: 1080 })).toBe(true);
  expect(needsLocalProxyBridge({ type: "SOCKS5", host: "[::1]", port: "1080" })).toBe(true);
  expect(needsLocalProxyBridge({ server: "socks5://127.0.0.1:1080" })).toBe(true);
  expect(needsLocalProxyBridge({ server: "socks://127.0.0.1:1080" })).toBe(true);

  expect(needsLocalProxyBridge(null)).toBe(false);
  expect(needsLocalProxyBridge(undefined)).toBe(false);
  expect(needsLocalProxyBridge("socks5://127.0.0.1:1080")).toBe(false);
  expect(needsLocalProxyBridge({ type: "http", host: "127.0.0.1", port: 8080 })).toBe(false);
  expect(needsLocalProxyBridge({ type: "https", host: "127.0.0.1", port: 8443 })).toBe(false);
  expect(needsLocalProxyBridge({ type: "socks4", host: "127.0.0.1", port: 1080 })).toBe(false);
  expect(needsLocalProxyBridge({ type: "socks5", host: "", port: 1080 })).toBe(false);
  expect(needsLocalProxyBridge({ type: "socks5", host: "bad host", port: 1080 })).toBe(false);
  expect(needsLocalProxyBridge({ type: "socks5", host: "127.0.0.1", port: 0 })).toBe(false);
  expect(needsLocalProxyBridge({ type: "socks5", host: "127.0.0.1", port: 65536 })).toBe(false);
  expect(needsLocalProxyBridge({ type: "socks5", host: "127.0.0.1", port: true })).toBe(false);
});

test("startLocalProxyBridge binds strictly to 127.0.0.1 and exposes expected shape", async () => {
  const bridge = trackBridge(
    await startLocalProxyBridge({ type: "socks5", host: "127.0.0.1", port: 1080 }),
  );
  expect(bridge.host).toBe("127.0.0.1");
  expect(Number.isInteger(bridge.port)).toBe(true);
  expect(bridge.port).toBeGreaterThan(0);
  expect(bridge.username).toBe("cl");
  expect(bridge.password).toMatch(/^[0-9a-f]{32}$/);
  expect(bridge.server).toBe(`http://127.0.0.1:${bridge.port}`);
  expect(bridge.url).toBe(`http://cl:${bridge.password}@127.0.0.1:${bridge.port}`);
});

test("rejects missing or wrong Proxy-Authorization with 407 without touching upstream SOCKS5", async () => {
  const socks = await startMockSocks5();
  const bridge = trackBridge(
    await startLocalProxyBridge({ type: "socks5", host: "127.0.0.1", port: socks.port }),
  );

  const missingHttp = await rawHttpExchange(
    bridge.port,
    "GET http://127.0.0.1:1/test HTTP/1.1\r\nHost: 127.0.0.1:1\r\nConnection: close\r\n\r\n",
  );
  expect(missingHttp).toContain("407 Proxy Authentication Required");

  const wrongCreds = Buffer.from("cl:wrongpassword").toString("base64");
  const wrongHttp = await rawHttpExchange(
    bridge.port,
    `GET http://127.0.0.1:1/test HTTP/1.1\r\nHost: 127.0.0.1:1\r\nProxy-Authorization: Basic ${wrongCreds}\r\nConnection: close\r\n\r\n`,
  );
  expect(wrongHttp).toContain("407 Proxy Authentication Required");

  const missingConnect = await rawHttpExchange(
    bridge.port,
    "CONNECT 127.0.0.1:443 HTTP/1.1\r\nHost: 127.0.0.1:443\r\n\r\n",
  );
  expect(missingConnect).toContain("407 Proxy Authentication Required");

  const wrongConnect = await rawHttpExchange(
    bridge.port,
    `CONNECT 127.0.0.1:443 HTTP/1.1\r\nHost: 127.0.0.1:443\r\nProxy-Authorization: Basic ${wrongCreds}\r\n\r\n`,
  );
  expect(wrongConnect).toContain("407 Proxy Authentication Required");

  expect(socks.seen.connections).toBe(0);
});

test("forwards plain HTTP GET and POST through no-auth SOCKS5 and strips local Proxy-Authorization", async () => {
  const seenRequests = [];
  const origin = trackServer(
    http.createServer((req, res) => {
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        seenRequests.push({
          method: req.method,
          url: req.url,
          headers: { ...req.headers },
          body: Buffer.concat(chunks).toString("utf8"),
        });
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, method: req.method }));
      });
    }),
  );
  const originPort = await listen(origin);
  const socks = await startMockSocks5({ requireAuth: false });
  const bridge = trackBridge(
    await startLocalProxyBridge({ type: "socks5", host: "127.0.0.1", port: socks.port }),
  );

  const getRes = await fetch(`http://localhost.test:${originPort}/v1/hello?x=1`, {
    proxy: bridge.url,
  });
  expect(getRes.status).toBe(200);
  expect(await getRes.json()).toEqual({ ok: true, method: "GET" });

  const postRes = await fetch(`http://127.0.0.1:${originPort}/v1/submit`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code: "123456" }),
    proxy: bridge.url,
  });
  expect(postRes.status).toBe(200);
  expect(await postRes.json()).toEqual({ ok: true, method: "POST" });

  expect(socks.seen.methods).toEqual([[0x00], [0x00]]);
  expect(socks.seen.targets).toEqual([
    { atyp: 0x03, host: "localhost.test", port: originPort },
    { atyp: 0x01, host: "127.0.0.1", port: originPort },
  ]);
  expect(seenRequests[0].url).toBe("/v1/hello?x=1");
  expect(seenRequests[0].headers["proxy-authorization"]).toBeUndefined();
  expect(seenRequests[1].body).toBe('{"code":"123456"}');
  expect(seenRequests[1].headers["proxy-authorization"]).toBeUndefined();
});

test("forwards HTTPS CONNECT tunnel through authenticated SOCKS5 (user+pass and empty-username+pass)", async () => {
  const origin = trackServer(
    https.createServer({ key, cert }, (req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ path: req.url, authHeader: req.headers["proxy-authorization"] ?? null }));
    }),
  );
  const originPort = await listen(origin);

  const password = ["s3cr", "et!"].join("");
  const socksUserPass = await startMockSocks5({
    requireAuth: true,
    expectedUsername: "alice",
    expectedPassword: password,
  });
  const bridge1 = trackBridge(
    await startLocalProxyBridge({
      type: "socks5",
      host: "127.0.0.1",
      port: socksUserPass.port,
      username: "alice",
      password,
    }),
  );

  const res1 = await fetch(`https://localhost.test:${originPort}/oauth/token`, {
    proxy: bridge1.url,
    tls: { rejectUnauthorized: false },
  });
  expect(res1.status).toBe(200);
  expect(await res1.json()).toEqual({ path: "/oauth/token", authHeader: null });
  expect(socksUserPass.seen.methods).toEqual([[0x00, 0x02]]);
  expect(socksUserPass.seen.auths).toEqual([{ username: "alice", password }]);
  expect(socksUserPass.seen.targets).toEqual([
    { atyp: 0x03, host: "localhost.test", port: originPort },
  ]);

  const socksEmptyUser = await startMockSocks5({
    requireAuth: true,
    expectedUsername: "",
    expectedPassword: password,
  });
  const bridge2 = trackBridge(
    await startLocalProxyBridge({
      type: "socks5",
      host: "127.0.0.1",
      port: socksEmptyUser.port,
      username: "",
      password,
    }),
  );

  const res2 = await fetch(`https://127.0.0.1:${originPort}/oauth/callback`, {
    proxy: bridge2.url,
    tls: { rejectUnauthorized: false },
  });
  expect(res2.status).toBe(200);
  expect(await res2.json()).toEqual({ path: "/oauth/callback", authHeader: null });
  expect(socksEmptyUser.seen.methods).toEqual([[0x00, 0x02]]);
  expect(socksEmptyUser.seen.auths).toEqual([{ username: "", password }]);
});

test("encodes IPv6 targets with ATYP 0x04 in SOCKS5 CONNECT", async () => {
  const socks = await startMockSocks5({ requireAuth: false, replyCode: 0x05 });
  const bridge = trackBridge(
    await startLocalProxyBridge({ type: "socks5", host: "127.0.0.1", port: socks.port }),
  );
  const auth = Buffer.from(`${bridge.username}:${bridge.password}`).toString("base64");
  const resp = await rawHttpExchange(
    bridge.port,
    `CONNECT [::1]:8443 HTTP/1.1\r\nHost: [::1]:8443\r\nProxy-Authorization: Basic ${auth}\r\n\r\n`,
  );
  expect(resp).toContain("502 Bad Gateway");
  expect(socks.seen.targets).toEqual([{ atyp: 0x04, host: "0:0:0:0:0:0:0:1", port: 8443 }]);
});

test("connectTimeoutMs bounds hanging upstream SOCKS5 handshakes", async () => {
  const socks = await startMockSocks5({ hangOnGreet: true });
  const bridge = trackBridge(
    await startLocalProxyBridge(
      { type: "socks5", host: "127.0.0.1", port: socks.port },
      { connectTimeoutMs: 120 },
    ),
  );
  const auth = Buffer.from(`${bridge.username}:${bridge.password}`).toString("base64");
  const resp = await rawHttpExchange(
    bridge.port,
    `CONNECT 127.0.0.1:443 HTTP/1.1\r\nHost: 127.0.0.1:443\r\nProxy-Authorization: Basic ${auth}\r\n\r\n`,
  );
  expect(resp).toContain("504 Gateway Timeout");
});

test("close() destroys active tunnels and closes listener idempotently", async () => {
  const origin = trackServer(
    net.createServer((s) => {
      s.on("error", () => {});
    }),
  );
  const originPort = await listen(origin);
  const socks = await startMockSocks5({ requireAuth: false });
  const bridge = await startLocalProxyBridge({
    type: "socks5",
    host: "127.0.0.1",
    port: socks.port,
  });

  const auth = Buffer.from(`${bridge.username}:${bridge.password}`).toString("base64");
  const client = net.connect(bridge.port, "127.0.0.1");
  await new Promise((resolve, reject) => {
    client.once("error", reject);
    client.write(
      `CONNECT 127.0.0.1:${originPort} HTTP/1.1\r\nHost: 127.0.0.1:${originPort}\r\nProxy-Authorization: Basic ${auth}\r\n\r\n`,
    );
    let buf = "";
    const onData = (c) => {
      buf += c.toString("latin1");
      if (buf.includes("\r\n\r\n")) {
        client.off("data", onData);
        resolve();
      }
    };
    client.on("data", onData);
  });

  const clientClosed = new Promise((resolve) => client.once("close", resolve));
  await Promise.all([bridge.close(), bridge.close()]);
  await clientClosed;

  await expect(
    new Promise((resolve, reject) => {
      const probe = net.connect(bridge.port, "127.0.0.1", () => {
        probe.destroy();
        resolve("connected");
      });
      probe.once("error", reject);
    }),
  ).rejects.toThrow();
});

test("withSignInEgress routes real fetch over SOCKS5 via the bridge and tears down after", async () => {
  const origin = trackServer(
    https.createServer({ key, cert }, (req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ viaSocks5: true, url: req.url }));
    }),
  );
  const originPort = await listen(origin);
  const password = ["egress", "pass"].join("-");
  const socks = await startMockSocks5({
    requireAuth: true,
    expectedUsername: "",
    expectedPassword: password,
  });

  let bridgeUrl;
  const payload = await withSignInEgress(
    { type: "socks5", host: "127.0.0.1", port: socks.port, username: "", password },
    async () => {
      bridgeUrl = currentSignInEgress();
      const res = await fetch(`https://localhost.test:${originPort}/egress-e2e`, {
        tls: { rejectUnauthorized: false },
      });
      expect(res.status).toBe(200);
      return res.json();
    },
  );

  expect(payload).toEqual({ viaSocks5: true, url: "/egress-e2e" });
  expect(socks.seen.auths).toEqual([{ username: "", password }]);
  expect(currentSignInEgress()).toBeUndefined();
  await expect(
    new Promise((resolve, reject) => {
      const probe = net.connect(Number(new URL(bridgeUrl).port), "127.0.0.1", () => {
        probe.destroy();
        resolve("connected");
      });
      probe.once("error", reject);
    }),
  ).rejects.toThrow();
});
