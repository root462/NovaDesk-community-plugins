import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { GeminiSearchPlugin, _internal } from "./index.mjs";

let server;
let port;
let routes;

function startMockServer(r) {
  routes = r;
  return new Promise((resolve) => {
    server = http.createServer((req, res) => {
      let chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const body = Buffer.concat(chunks).toString("utf-8");
        const handler = routes[req.url] || routes["*"];
        if (handler) handler(req, res, body);
        else { res.writeHead(404); res.end("nf"); }
      });
    });
    server.listen(0, "127.0.0.1", () => { port = server.address().port; resolve(port); });
  });
}

function closeServer() {
  return new Promise((resolve) => {
    if (server) { server.closeAllConnections?.(); server.close(() => resolve()); }
    else resolve();
  });
}

beforeEach(async () => { await startMockServer({}); });
afterEach(async () => { await closeServer(); });

describe("novadesk-gemini-search", () => {
  it("exports exactly 1 function from index.mjs", async () => {
    const mod = await import("./index.mjs");
    const functions = Object.keys(mod).filter((k) => typeof mod[k] === "function");
    assert.equal(functions.length, 1);
    assert.equal(functions[0], "GeminiSearchPlugin");
  });

  it("returns search hook with correct metadata", async () => {
    const plugin = await GeminiSearchPlugin({}, { baseUrl: `http://127.0.0.1:${port}` });
    assert.ok(plugin.search);
    assert.ok(plugin.search["gemini-grounding"]);
    assert.equal(plugin.search["gemini-grounding"].name, "Google Search Grounding (AI Studio)");
    assert.equal(plugin.search["gemini-grounding"].keysURL, "https://aistudio.google.com/apikey");
    assert.equal(plugin.search["gemini-grounding"].keyOptional, false);
    assert.equal(plugin.search["gemini-grounding"].url, false);
  });

  it("execute returns grounding results with real Google API structure", async () => {
    routes["*"] = (req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        candidates: [{
          content: { parts: [{ text: "Search results summary" }] },
          groundingMetadata: {
            groundingChunks: [
              { web: { uri: "https://example.com/a", title: "Example A" } },
              { web: { uri: "https://example.com/b", title: "Example B" } },
            ],
            groundingSupports: [
              { segment: { text: "Snippet about topic A" }, groundingChunkIndices: [0] },
              { segment: { text: "Snippet about topic B" }, groundingChunkIndices: [1] },
            ],
          },
        }],
      }));
    };
    const plugin = await GeminiSearchPlugin({}, { baseUrl: `http://127.0.0.1:${port}` });
    const hook = plugin.search["gemini-grounding"];
    const results = await hook.execute({ query: "test", key: "fake-key" }, {});
    assert.ok(Array.isArray(results));
    assert.equal(results.length, 2);
    assert.equal(results[0].title, "Example A");
    assert.equal(results[0].url, "https://example.com/a");
    assert.equal(results[0].text, "Snippet about topic A");
    assert.equal(results[1].title, "Example B");
    assert.equal(results[1].text, "Snippet about topic B");
  });

  it("chunk without corresponding support gets title as text fallback", async () => {
    routes["*"] = (req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        candidates: [{
          content: { parts: [{ text: "Summary" }] },
          groundingMetadata: {
            groundingChunks: [
              { web: { uri: "https://example.com/a", title: "Example A" } },
              { web: { uri: "https://example.com/b", title: "Example B" } },
            ],
            groundingSupports: [
              { segment: { text: "Only about A" }, groundingChunkIndices: [0] },
            ],
          },
        }],
      }));
    };
    const plugin = await GeminiSearchPlugin({}, { baseUrl: `http://127.0.0.1:${port}` });
    const hook = plugin.search["gemini-grounding"];
    const results = await hook.execute({ query: "test", key: "fake" }, {});
    assert.equal(results.length, 2);
    assert.equal(results[0].text, "Only about A");
    assert.equal(results[1].text, "Example B");
  });

  it("second parameter options are used", async () => {
    routes["*"] = (req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        candidates: [{ content: { parts: [{ text: "summary only" }] } }],
      }));
    };
    const plugin = await GeminiSearchPlugin({}, { model: "gemini-3.8-flash", includeSummary: true, baseUrl: `http://127.0.0.1:${port}` });
    const hook = plugin.search["gemini-grounding"];
    const results = await hook.execute({ query: "test", key: "fake" }, {});
    assert.equal(results.length, 1);
    assert.equal(results[0].title, "Summary");
  });

  it("throws error with .status on non-2xx response", async () => {
    routes["*"] = (req, res) => {
      res.writeHead(429);
      res.end();
    };
    const plugin = await GeminiSearchPlugin({}, { baseUrl: `http://127.0.0.1:${port}` });
    const hook = plugin.search["gemini-grounding"];
    await assert.rejects(
      () => hook.execute({ query: "test", key: "k1,k2" }, {}),
      (err) => err.status === 429
    );
  });

  it("multi-key failover switches to second key on 429", async () => {
    let callCount = 0;
    routes["*"] = (req, res) => {
      callCount++;
      const authKey = req.headers["x-goog-api-key"];
      if (authKey === "k1") {
        res.writeHead(429);
        res.end();
      } else {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          candidates: [{ content: { parts: [{ text: "ok" }] }, groundingMetadata: { groundingChunks: [{ web: { uri: "https://ok.com", title: "OK" } }] } }],
        }));
      }
    };
    const plugin = await GeminiSearchPlugin({}, { baseUrl: `http://127.0.0.1:${port}` });
    const hook = plugin.search["gemini-grounding"];
    const results = await hook.execute({ query: "test", key: "k1,k2" }, {});
    assert.ok(results.length >= 1);
    assert.ok(callCount >= 2);
  });

  it("groundingSupports segment.text aggregated into corresponding chunk result text", async () => {
    routes["*"] = (req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        candidates: [{
          content: { parts: [{ text: "Summary" }] },
          groundingMetadata: {
            groundingChunks: [
              { web: { uri: "https://example.com/1", title: "Source 1" } },
              { web: { uri: "https://example.com/2", title: "Source 2" } },
            ],
            groundingSupports: [
              { segment: { text: "Statement 1" }, groundingChunkIndices: [0] },
              { segment: { text: "Statement 2" }, groundingChunkIndices: [1] },
            ],
          },
        }],
      }));
    };
    const plugin = await GeminiSearchPlugin({}, { baseUrl: `http://127.0.0.1:${port}` });
    const hook = plugin.search["gemini-grounding"];
    const results = await hook.execute({ query: "test", key: "fake" }, {});
    assert.ok(results.length >= 2);
    assert.equal(results[0].text, "Statement 1");
    assert.equal(results[1].text, "Statement 2");
  });

  it("no grounding chunks falls back to summary when includeSummary=true", async () => {
    routes["*"] = (req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: "This is a fallback summary text" }] } }] }));
    };
    const plugin = await GeminiSearchPlugin({}, { baseUrl: `http://127.0.0.1:${port}`, includeSummary: true });
    const hook = plugin.search["gemini-grounding"];
    const results = await hook.execute({ query: "test", key: "fake" }, {});
    assert.equal(results.length, 1);
    assert.equal(results[0].title, "Summary");
    assert.ok(results[0].text.includes("fallback summary"));
  });

  it("resolveRedirects HEAD resolves grounding-api-redirect URL in parallel", async () => {
    routes["*"] = (req, res) => {
      if (req.method === "HEAD" && req.url.includes("grounding-api-redirect")) {
        res.writeHead(302, { Location: `http://127.0.0.1:${port}/resolved-final` });
        res.end();
      } else {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          candidates: [{
            content: { parts: [{ text: "ok" }] },
            groundingMetadata: {
              groundingChunks: [
                { web: { uri: `http://127.0.0.1:${port}/grounding-api-redirect?dest=a`, title: "Redirect A" } },
                { web: { uri: `http://127.0.0.1:${port}/grounding-api-redirect?dest=b`, title: "Redirect B" } },
              ],
            },
          }],
        }));
      }
    };
    const plugin = await GeminiSearchPlugin({}, { baseUrl: `http://127.0.0.1:${port}`, resolveRedirects: true });
    const hook = plugin.search["gemini-grounding"];
    const results = await hook.execute({ query: "test", key: "fake" }, {});
    assert.ok(results.length >= 2);
    assert.equal(results[0].url, `http://127.0.0.1:${port}/resolved-final`);
    assert.equal(results[1].url, `http://127.0.0.1:${port}/resolved-final`);
  });

  it("duplicate URL dedup maintains correct chunkIndexToResult mapping", async () => {
    routes["*"] = (req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        candidates: [{
          content: { parts: [{ text: "Summary" }] },
          groundingMetadata: {
            groundingChunks: [
              { web: { uri: "https://example.com/a", title: "Source A (first)" } },
              { web: { uri: "https://example.com/b", title: "Source B" } },
              { web: { uri: "https://example.com/a", title: "Source A (dup)" } },
              { web: { uri: "https://example.com/c", title: "Source C" } },
            ],
            groundingSupports: [
              { segment: { text: "About source B" }, groundingChunkIndices: [1] },
              { segment: { text: "About source C" }, groundingChunkIndices: [3] },
            ],
          },
        }],
      }));
    };
    const plugin = await GeminiSearchPlugin({}, { baseUrl: `http://127.0.0.1:${port}` });
    const hook = plugin.search["gemini-grounding"];
    const results = await hook.execute({ query: "test", key: "fake" }, {});
    assert.equal(results.length, 3);
    assert.equal(results[0].url, "https://example.com/a");
    assert.equal(results[0].title, "Source A (first)");
    assert.equal(results[1].url, "https://example.com/b");
    assert.equal(results[1].text, "About source B");
    assert.equal(results[2].url, "https://example.com/c");
    assert.equal(results[2].text, "About source C");
  });

  it("missing chunk.web is skipped and does not shift chunkIndexToResult", async () => {
    routes["*"] = (req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        candidates: [{
          content: { parts: [{ text: "Summary" }] },
          groundingMetadata: {
            groundingChunks: [
              { web: { uri: "https://example.com/a", title: "Source A" } },
              {},
              { web: { uri: "https://example.com/c", title: "Source C" } },
            ],
            groundingSupports: [
              { segment: { text: "About source C" }, groundingChunkIndices: [2] },
            ],
          },
        }],
      }));
    };
    const plugin = await GeminiSearchPlugin({}, { baseUrl: `http://127.0.0.1:${port}` });
    const hook = plugin.search["gemini-grounding"];
    const results = await hook.execute({ query: "test", key: "fake" }, {});
    assert.equal(results.length, 2);
    assert.equal(results[0].url, "https://example.com/a");
    assert.equal(results[1].url, "https://example.com/c");
    assert.equal(results[1].text, "About source C");
  });
});
