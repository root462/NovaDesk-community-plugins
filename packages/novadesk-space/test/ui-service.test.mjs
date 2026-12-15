import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createUiService, UI_TOKEN_HEADER } from "../src/ui-service.mjs";

function makeBackend() {
  let state = {
    cliVersion: "1.2.3",
    loggedIn: true,
    accountLabel: "current@example.test",
    toolCount: 3,
    selectedSpaceId: "space-a",
    access: "read",
    spaces: [
      { id: "space-a", name: "Research" },
      { id: "space-b", name: "Writing" },
    ],
  };
  return {
    calls: [],
    failures: {},
    testResult: { ok: true, message: "Space is reachable." },
    async getUiState() {
      this.calls.push({ method: "getUiState" });
      if (this.failures.getUiState) throw this.failures.getUiState;
      return structuredClone(state);
    },
    async refreshSpaces() {
      this.calls.push({ method: "refreshSpaces" });
      if (this.failures.refreshSpaces) throw this.failures.refreshSpaces;
      state = {
        ...state,
        spaces: [...state.spaces, { id: "space-c", name: "Fresh Space" }],
      };
      return structuredClone(state);
    },
    async saveSelection(selection) {
      this.calls.push({ method: "saveSelection", selection: structuredClone(selection) });
      if (this.failures.saveSelection) throw this.failures.saveSelection;
      state = { ...state, selectedSpaceId: selection.spaceId, access: selection.access };
      return structuredClone(state);
    },
    async testConnection(spaceId) {
      this.calls.push({ method: "testConnection", spaceId });
      if (this.failures.testConnection) throw this.failures.testConnection;
      return structuredClone(this.testResult);
    },
  };
}

describe("Space UI service", () => {
  let backend;
  let service;
  let pageToken;

  beforeEach(async () => {
    backend = makeBackend();
    service = createUiService({ backend, port: 0 });
    await service.start();
    pageToken = "";
  });

  afterEach(async () => {
    await service.close();
  });

  async function getPageToken() {
    if (pageToken) return pageToken;
    const response = await fetch(`${service.url}/`);
    expect(response.status).toBe(200);
    const html = await response.text();
    const match = /<meta name="novadesk-space-token" content="([a-f0-9]{64})">/.exec(html);
    expect(match).not.toBeNull();
    pageToken = match[1];
    return pageToken;
  }

  async function request(path, {
    method = "GET",
    token,
    origin,
    host,
    body,
    rawBody,
    contentType,
  } = {}) {
    const headers = { accept: "application/json" };
    if (token !== null) headers[UI_TOKEN_HEADER] = token ?? await getPageToken();
    if (origin !== undefined) headers.origin = origin;
    if (host !== undefined) headers.host = host;
    let payload;
    if (body !== undefined) {
      headers["content-type"] = "application/json";
      payload = JSON.stringify(body);
    } else if (rawBody !== undefined) {
      headers["content-type"] = contentType || "application/json";
      payload = rawBody;
    }
    const response = await fetch(`${service.url}${path}`, { method, headers, body: payload });
    const data = await response.json();
    return { response, data };
  }

  test("serves the token-bearing UI on loopback and returns backend state", async () => {
    expect(service.server.address()).toMatchObject({ address: "127.0.0.1" });
    expect(service.port).toBeGreaterThan(0);

    const root = await fetch(`${service.url}/`);
    const html = await root.text();
    expect(root.headers.get("access-control-allow-origin")).toBeNull();
    expect(root.headers.get("content-security-policy")).toContain("connect-src");
    expect(html).not.toContain("__NOVADESK_SPACE_UI_TOKEN__");
    expect(html).toContain('value="read" checked disabled');

    const denied = await request("/api/state", { token: null });
    expect(denied.response.status).toBe(403);
    expect(denied.data.code).toBe("unauthorized");

    const { response, data } = await request("/api/state");
    expect(response.status).toBe(200);
    expect(data).toEqual({
      cliVersion: "1.2.3",
      loggedIn: true,
      accountLabel: "current@example.test",
      toolCount: 3,
      selectedSpaceId: "space-a",
      access: "read",
      spaces: [
        { id: "space-a", name: "Research" },
        { id: "space-b", name: "Writing" },
      ],
    });
  });

  test("refreshes Spaces for an opaque NovaDesk origin and supports preflight", async () => {
    const token = await getPageToken();
    const preflight = await fetch(`${service.url}/api/refresh`, {
      method: "OPTIONS",
      headers: {
        origin: "null",
        "access-control-request-method": "POST",
        "access-control-request-headers": `content-type, ${UI_TOKEN_HEADER}`,
      },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe("null");
    expect(preflight.headers.get("access-control-allow-headers")).toContain(UI_TOKEN_HEADER);
    expect(backend.calls).toHaveLength(0);

    const { response, data } = await request("/api/refresh", { method: "POST", token, origin: "null" });
    expect(response.status).toBe(200);
    expect(data.spaces.at(-1)).toEqual({ id: "space-c", name: "Fresh Space" });
    expect(backend.calls.map((call) => call.method)).toEqual(["refreshSpaces"]);
  });

  test("saves a validated selection and returns connection results", async () => {
    const saved = await request("/api/selection", {
      method: "POST",
      body: { spaceId: "space-b", access: "sensitive" },
    });
    expect(saved.response.status).toBe(200);
    expect(saved.data.selectedSpaceId).toBe("space-b");
    expect(saved.data.access).toBe("sensitive");
    expect(backend.calls[0]).toEqual({
      method: "saveSelection",
      selection: { spaceId: "space-b", access: "sensitive" },
    });

    const connected = await request("/api/test", { method: "POST", body: { spaceId: "space-b" } });
    expect(connected.response.status).toBe(200);
    expect(connected.data).toEqual({ ok: true, message: "Space is reachable." });

    backend.testResult = { ok: false, message: "Codex could not open this Space." };
    const failed = await request("/api/test", { method: "POST", body: { spaceId: "space-b" } });
    expect(failed.response.status).toBe(200);
    expect(failed.data).toEqual({ ok: false, message: "Codex could not open this Space." });
  });

  test("allows private mode without requiring an existing Space", async () => {
    const saved = await request("/api/selection", {
      method: "POST",
      body: { spaceId: "", access: "write" },
    });
    expect(saved.response.status).toBe(200);
    expect(saved.data.selectedSpaceId).toBe("");
    expect(saved.data.access).toBe("write");
    expect(backend.calls[0]).toEqual({
      method: "saveSelection",
      selection: { spaceId: "", access: "write" },
    });
  });

  test("rejects malformed requests and invalid Space selections without calling writes", async () => {
    const cases = [
      ["/api/test", {}, "invalid_space_id"],
      ["/api/test", { spaceId: "" }, "invalid_space_id"],
      ["/api/test", { spaceId: 42 }, "invalid_space_id"],
      ["/api/selection", { spaceId: "space-a" }, "invalid_access"],
      ["/api/selection", { spaceId: "space-a", access: "admin" }, "invalid_access"],
      ["/api/selection", { spaceId: " ", access: "read" }, "invalid_space_id"],
    ];
    for (const [path, body, code] of cases) {
      const { response, data } = await request(path, { method: "POST", body });
      expect(response.status).toBe(400);
      expect(data.code).toBe(code);
    }

    const malformed = await request("/api/selection", { method: "POST", rawBody: "{" });
    expect(malformed.response.status).toBe(400);
    expect(malformed.data.code).toBe("invalid_json");

    const primitive = await request("/api/test", { method: "POST", rawBody: "null" });
    expect(primitive.response.status).toBe(400);
    expect(primitive.data.code).toBe("invalid_body");

    const media = await request("/api/selection", { method: "POST", rawBody: "{}", contentType: "text/plain" });
    expect(media.response.status).toBe(415);
    expect(media.data.code).toBe("unsupported_media_type");

    const missing = await request("/api/test", { method: "POST" });
    expect(missing.response.status).toBe(400);
    expect(missing.data.code).toBe("missing_body");

    expect(backend.calls.filter((call) => ["saveSelection", "testConnection"].includes(call.method))).toHaveLength(0);
  });

  test("rejects missing and incorrect tokens on every write", async () => {
    const writes = [
      ["/api/refresh", undefined],
      ["/api/test", { spaceId: "space-a" }],
      ["/api/selection", { spaceId: "space-a", access: "write" }],
    ];
    for (const [path, body] of writes) {
      const anonymous = await request(path, { method: "POST", token: null, body });
      expect(anonymous.response.status).toBe(403);
      expect(anonymous.data.code).toBe("unauthorized");
      expect(anonymous.data.reload).toBe(true);
    }

    const wrong = await request("/api/selection", {
      method: "POST",
      token: "0".repeat(64),
      body: { spaceId: "space-a", access: "write" },
    });
    expect(wrong.response.status).toBe(403);
    expect(wrong.data.code).toBe("unauthorized");
    expect(backend.calls).toHaveLength(0);
  });

  test("rejects foreign-origin and DNS-rebound writes even with the page token", async () => {
    for (const [path, body] of [
      ["/api/refresh", undefined],
      ["/api/test", { spaceId: "space-a" }],
      ["/api/selection", { spaceId: "space-a", access: "write" }],
    ]) {
      const { response, data } = await request(path, {
        method: "POST",
        origin: "https://attacker.example",
        body,
      });
      expect(response.status).toBe(403);
      expect(data.code).toBe("forbidden_origin");
    }

    const rebound = await request("/api/selection", {
      method: "POST",
      host: "attacker.example",
      body: { spaceId: "space-a", access: "write" },
    });
    expect(rebound.response.status).toBe(403);
    expect(rebound.data.code).toBe("forbidden_host");
    expect(backend.calls).toHaveLength(0);
  });

  test("returns explicit JSON errors when the backend fails", async () => {
    backend.failures.getUiState = new Error("Codex is offline");
    const state = await request("/api/state");
    expect(state.response.status).toBe(502);
    expect(state.data.code).toBe("backend_error");
    expect(state.data.error).toContain("Codex is offline");

    backend.failures.saveSelection = new Error("permission denied");
    const saved = await request("/api/selection", {
      method: "POST",
      body: { spaceId: "space-a", access: "write" },
    });
    expect(saved.response.status).toBe(502);
    expect(saved.data.code).toBe("backend_error");
    expect(saved.data.error).toContain("Could not save Space selection");
  });
});
