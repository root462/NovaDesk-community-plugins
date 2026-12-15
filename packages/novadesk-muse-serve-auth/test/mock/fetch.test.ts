import { describe, test, expect } from "bun:test";
import { createRestrictedFetch, META_RESPONSES_URL, isAllowedDestination } from "../../src/fetch.ts";

describe("restricted fetch allowlist", () => {
  test("refuses any other destination before reading a token", async () => {
    let tokenRead = false;
    const fetchFn = createRestrictedFetch({
      getToken: () => {
        tokenRead = true;
        return "secret";
      },
      transport: async () => new Response("ok"),
    });
    await expect(fetchFn("https://evil.example/v1/responses")).rejects.toThrow(/refused destination/);
    expect(tokenRead).toBe(false);
    await expect(fetchFn("https://api.meta.ai/v1/chat/completions")).rejects.toThrow(/refused destination/);
    expect(tokenRead).toBe(false);
  });

  test("allows the Meta Responses URL and sets a Bearer token", async () => {
    let seenAuth: string | null = null;
    const fetchFn = createRestrictedFetch({
      getToken: () => "tok-123",
      transport: async (_url: any, init: any) => {
        seenAuth = new Headers(init.headers).get("authorization");
        return new Response("ok");
      },
    });
    const res = await fetchFn(META_RESPONSES_URL, { method: "POST", body: "{}" });
    expect(await res.text()).toBe("ok");
    expect(seenAuth).toBe("Bearer tok-123");
  });

  test("strips auth-ish headers from the gateway and streams the response through", async () => {
    const fetchFn = createRestrictedFetch({
      getToken: () => "tok-123",
      transport: async (_url: any, init: any) => {
        const headers = new Headers(init.headers);
        expect(headers.get("cookie")).toBeNull();
        expect(headers.get("x-api-key")).toBeNull();
        return new Response("streamed-body");
      },
    });
    const res = await fetchFn(META_RESPONSES_URL, {
      method: "POST",
      headers: { cookie: "session=abc", "x-api-key": "leaked" },
    });
    expect(await res.text()).toBe("streamed-body");
  });

  test("serve mode: loopback serve URL is allowed, non-loopback is not", () => {
    expect(isAllowedDestination("http://127.0.0.1:3425/v1/responses", "http://127.0.0.1:3425")).toBe(true);
    expect(isAllowedDestination("http://127.0.0.1:3425/v1/responses")).toBe(false);
    expect(isAllowedDestination("https://api.meta.ai/v1/responses", "http://127.0.0.1:3425")).toBe(true);
  });
});
