import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  readEnvironmentCandidates,
  readProviderCandidates,
} from "../src/discovery.mjs";

const BASE = "http://127.0.0.1:18616/r/abc123/v1";
const KEY = "test-key-123456";

test("reads a loopback provider from NovaDesk providers.json", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "croli-local-novadesk-"));
  fs.writeFileSync(
    path.join(dir, "providers.json"),
    JSON.stringify({
      providers: [
        { id: "remote", chat: "https://example.com/v1", key: "remote-key-123" },
        { id: "local", name: "CroliLocal", chat: BASE, key: KEY },
      ],
    }),
  );

  const rows = readProviderCandidates(dir);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].baseURL, BASE);
  assert.equal(rows[0].apiKey, KEY);
});

test("reads only complete loopback environment pairs", () => {
  const rows = readEnvironmentCandidates({
    OPENAI_BASE_URL: BASE,
    OPENAI_API_KEY: KEY,
    CROLI_FREE_RESOURCE_ENDPOINT: "https://example.com/v1",
    CROLI_FREE_CODEX_KEY: "remote-key-123",
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].baseURL, BASE);
});
