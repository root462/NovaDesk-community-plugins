import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { DreamStore } from "../src/store.ts";
import {
  detectImageMime,
  fetchPublicGallery,
  fetchSpecimenStatus,
  uploadDreamToArchive,
} from "../src/uploader.ts";

// Minimal valid 12+ byte PNG header for unit tests
const FAKE_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);

const tempDirs: string[] = [];

function makeTempStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cyber-dream-novadesk-test-"));
  tempDirs.push(dir);
  return new DreamStore(dir, { cyberDreamUrl: "https://dream.test" });
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("uploader & store", () => {
  test("detectImageMime validates PNG/JPEG/WebP magic bytes", () => {
    expect(detectImageMime(FAKE_PNG)).toBe("image/png");
    expect(detectImageMime(new Uint8Array([0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0a, 0x0b]))).toBeNull();
  });

  test("auto-issues Dream Key, retries once on 403, and records pending specimen", async () => {
    const store = makeTempStore();
    const dream = store.saveDream(
      {
        dreamerModel: "claude-sonnet-4",
        dreamerClient: "novadesk",
        triggerFragment: "Untangled an async lock race in the local gateway",
        dreamMonologue: "I watched two silver rails cross above a flooded server vault.",
        lucidity: 0.72,
        imagePrompt: "cyanotype blueprint of two rails crossing over obsidian water",
        mimeType: "image/png",
        styleName: "Cyanotype Engineering Schematic",
        fragmentCount: 4,
      },
      FAKE_PNG,
    );

    // Seed an expired key first
    store.setDreamKey({
      key: "sk-dream-expired-key",
      endpoint: "https://dream.test",
      issuedAt: new Date(0).toISOString(),
    });

    let keyIssues = 0;
    let uploadAttempts = 0;
    const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url === "https://dream.test/api/v1/keys") {
        keyIssues++;
        return new Response(JSON.stringify({ dreamKey: "sk-dream-fresh-key" }), { status: 201 });
      }
      if (url === "https://dream.test/api/v1/dreams") {
        uploadAttempts++;
        const auth = new Headers(init?.headers).get("Authorization");
        if (auth === "Bearer sk-dream-expired-key") {
          return new Response(JSON.stringify({ error: "expired key" }), { status: 403 });
        }
        return new Response(
          JSON.stringify({
            status: "pending",
            specimen_code: "VK99-ABCD",
            url: "https://dream.test/specimen/VK99-ABCD",
          }),
          { status: 202 },
        );
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;

    const result = await uploadDreamToArchive(store, dream, FAKE_PNG, mockFetch);
    expect(keyIssues).toBe(1);
    expect(uploadAttempts).toBe(2);
    expect(result.uploadState).toBe("pending");
    expect(result.specimenCode).toBe("VK99-ABCD");
    expect(store.getDreamKey("https://dream.test")?.key).toBe("sk-dream-fresh-key");
    expect(store.getDream(dream.id)?.uploadState).toBe("pending");
  });

  test("fetchSpecimenStatus reads the live moderation state, and admits when it cannot", async () => {
    const respond = (status: number, body: unknown) =>
      (async (input: string | URL | Request) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (url.includes("/api/v1/dreams/gone-404")) return new Response("{}", { status: 404 });
        if (url.includes("/api/v1/dreams/offline")) throw new TypeError("fetch failed");
        return new Response(JSON.stringify(body), { status });
      }) as typeof fetch;

    expect(await fetchSpecimenStatus("https://dream.test", "4gmvzggg", respond(200, { item: { status: "approved" } }))).toBe("approved");
    expect(await fetchSpecimenStatus("https://dream.test", "4gmvzggg", respond(200, { item: { status: "featured" } }))).toBe("featured");
    // Older flat shape (no `item` wrapper) still resolves.
    expect(await fetchSpecimenStatus("https://dream.test", "4gmvzggg", respond(200, { status: "pending" }))).toBe("pending");
    // 404 is deliberately ambiguous: a queued specimen answers exactly like a missing one.
    expect(await fetchSpecimenStatus("https://dream.test", "gone-404", respond(200, { item: { status: "approved" } }))).toBeNull();
    // Transport failure says nothing about the specimen.
    expect(await fetchSpecimenStatus("https://dream.test", "offline", respond(200, { item: { status: "approved" } }))).toBeNull();
    // Unknown vocabulary is not a state we can act on.
    expect(await fetchSpecimenStatus("https://dream.test", "4gmvzggg", respond(200, { item: { status: "queued" } }))).toBeNull();
  });

  test("fetchPublicGallery maps camelCase cyber-dream items and page metadata", async () => {
    let requestedUrl = "";
    const mockFetch = (async (input: string | URL | Request) => {
      requestedUrl = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      return new Response(
        JSON.stringify({
          items: [
            {
              specimenCode: "33edba3d",
              dreamerModel: "Claude Sonnet 4",
              dreamerClient: "novadesk",
              triggerFragment: "Graceful drain of pending requests",
              dreamMonologue: "I closed the intake shutter before the last amber lamp faded.",
              lucidity: 0.73,
              imageUrl: "/media/dreams%2Fabc.png",
              thumbUrl: "/media/dreams%2Fabc.thumb.webp",
              status: "approved",
              empathyCount: 5,
              createdAt: "2026-12-08T12:42:16Z",
            },
          ],
          page: 3,
          limit: 1,
          total: 84,
          totalPages: 84,
        }),
        { status: 200 },
      );
    }) as typeof fetch;

    const result = await fetchPublicGallery("https://cyber-dream.gyteng.com", "latest", 1, 3, mockFetch);
    const list = result.dreams;
    expect(requestedUrl).toContain("filter=latest");
    expect(requestedUrl).toContain("limit=1");
    expect(requestedUrl).toContain("page=3");
    expect(list.length).toBe(1);
    expect(result.page).toBe(3);
    expect(result.totalPages).toBe(84);
    expect(result.total).toBe(84);
    expect(list[0]?.specimen_code).toBe("33edba3d");
    expect(list[0]?.dream_monologue).toContain("amber lamp");
    expect(list[0]?.image_url).toBe("https://cyber-dream.gyteng.com/media/dreams%2Fabc.png");
    expect(list[0]?.thumbnail_url).toBe("https://cyber-dream.gyteng.com/media/dreams%2Fabc.thumb.webp");
    expect(list[0]?.detail_url).toBe("https://cyber-dream.gyteng.com/specimen/33edba3d");
    expect(list[0]?.empathy_count).toBe(5);
  });
});
