import { fetchWithTimeout, mimeToExt } from "./config.ts";
import { clampCodePoints } from "./privacy.ts";
import type { DreamStore } from "./store.ts";
import type { ImageBytes, LocalDream, PublicSpecimen, UploadState } from "./types.ts";

export interface UploadDreamResult {
  uploadState: UploadState;
  specimenCode?: string;
  specimenUrl?: string;
  message?: string;
}

export function detectImageMime(bytes: Uint8Array): "image/png" | "image/jpeg" | "image/webp" | null {
  if (bytes.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  // WebP: RIFF....WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  return null;
}

export async function issueDreamKey(
  baseUrl: string,
  label = "novadesk-cyber-dream",
  fetchFn: typeof fetch = fetch,
): Promise<string> {
  const endpoint = baseUrl.replace(/\/+$/, "");
  const res = await fetchWithTimeout(
    fetchFn,
    `${endpoint}/api/v1/keys`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ label: clampCodePoints(label, 48) }),
    },
    15_000,
  );

  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || typeof data.dreamKey !== "string" || !data.dreamKey.startsWith("sk-dream-")) {
    throw new Error(
      `Failed to issue Dream Key (${res.status}): ${String(data.error ?? data.message ?? "unknown error")}`,
    );
  }
  return data.dreamKey;
}

async function ensureDreamKey(
  store: DreamStore,
  baseUrl: string,
  forceRefresh: boolean,
  fetchFn: typeof fetch,
): Promise<string> {
  const endpoint = baseUrl.replace(/\/+$/, "");
  if (!forceRefresh) {
    const cached = store.getDreamKey(endpoint);
    if (cached?.key) return cached.key;
  }
  const key = await issueDreamKey(endpoint, "novadesk-cyber-dream", fetchFn);
  store.setDreamKey({ key, endpoint, issuedAt: new Date().toISOString() });
  return key;
}

function buildUploadForm(dream: LocalDream, imageBytes: ImageBytes): FormData {
  const form = new FormData();
  const ext = mimeToExt(dream.mimeType);
  const blob = new Blob([imageBytes], { type: dream.mimeType });
  form.append("image", blob, `dream-${dream.id}.${ext}`);
  form.append("dreamer_model", clampCodePoints(dream.dreamerModel || "novadesk-agent", 64));
  form.append("dreamer_client", clampCodePoints(dream.dreamerClient || "novadesk", 48));
  form.append("trigger_fragment", clampCodePoints(dream.triggerFragment, 120));
  form.append("dream_monologue", clampCodePoints(dream.dreamMonologue, 140));
  form.append("lucidity", String(Math.max(0, Math.min(1, Number(dream.lucidity) || 0.5)).toFixed(2)));
  if (dream.imagePrompt) {
    form.append("image_prompt", clampCodePoints(dream.imagePrompt, 4000));
  }
  return form;
}

function normalizeStatus(raw: unknown): UploadState {
  if (raw === "approved" || raw === "featured" || raw === "pending") return raw;
  return "pending";
}

/**
 * Upload a local dream to ELECTRIC SHEEP (`POST /api/v1/dreams`).
 * Automatically issues a Dream Key if none is cached, and on HTTP 403
 * (expired/revoked key) issues a fresh key and retries once.
 */
export async function uploadDreamToArchive(
  store: DreamStore,
  dream: LocalDream,
  imageBytes: ImageBytes,
  fetchFn: typeof fetch = fetch,
): Promise<UploadDreamResult> {
  const cfg = store.getConfig();
  const endpoint = cfg.cyberDreamUrl.replace(/\/+$/, "");

  const detectedMime = detectImageMime(imageBytes);
  if (!detectedMime) {
    throw new Error("Dream image bytes are not a valid PNG, JPEG, or WebP file.");
  }

  let key = await ensureDreamKey(store, endpoint, false, fetchFn);

  for (let attempt = 0; attempt < 2; attempt++) {
    const form = buildUploadForm({ ...dream, mimeType: detectedMime }, imageBytes);
    const res = await fetchWithTimeout(
      fetchFn,
      `${endpoint}/api/v1/dreams`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
        },
        body: form,
      },
      45_000,
    );

    if (res.status === 403 && attempt === 0) {
      // Per cyber-dream contract: 403 means dead/expired key -> re-key and retry once
      key = await ensureDreamKey(store, endpoint, true, fetchFn);
      continue;
    }

    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const detail =
        Array.isArray(data.details) && data.details.length > 0
          ? ` (${JSON.stringify(data.details)})`
          : "";
      throw new Error(
        `Upload rejected (${res.status}): ${String(data.error ?? data.message ?? "unknown error")}${detail}`,
      );
    }

    const specimenCode =
      typeof data.specimen_code === "string"
        ? data.specimen_code
        : typeof data.specimenCode === "string"
          ? data.specimenCode
          : undefined;

    const specimenUrl =
      typeof data.url === "string"
        ? data.url
        : specimenCode
          ? `${endpoint}/specimen/${specimenCode}`
          : undefined;

    const uploadState = normalizeStatus(data.status);

    store.updateDreamUpload(dream.id, {
      uploadState,
      specimenCode,
      specimenUrl,
      uploadedAt: new Date().toISOString(),
      uploadError: undefined,
    });

    return {
      uploadState,
      specimenCode,
      specimenUrl,
      message: typeof data.message === "string" ? data.message : undefined,
    };
  }

  throw new Error("Upload failed after Dream Key refresh retry.");
}

/**
 * Re-read a specimen's moderation state from the archive (`GET /api/v1/dreams/{code}`).
 *
 * An upload answers `202` with the state the specimen had *at that instant*, which
 * for a fresh Dream Key is `pending` — moderation happens later, server-side, and
 * nothing pushes that change back to us. This is the only way to learn that a
 * specimen went live.
 *
 * Returns `null` when the answer is unknowable: a `404` is returned for both
 * "still pending" and "no such specimen" (so the queue cannot be probed), and a
 * transport error says nothing about the specimen at all.
 */
export async function fetchSpecimenStatus(
  baseUrl: string,
  specimenCode: string,
  fetchFn: typeof fetch = fetch,
): Promise<UploadState | null> {
  const endpoint = baseUrl.replace(/\/+$/, "");
  const code = specimenCode.replace(/[^A-Za-z0-9-]/g, "");
  if (!code) return null;

  let res: Response;
  try {
    res = await fetchWithTimeout(
      fetchFn,
      `${endpoint}/api/v1/dreams/${encodeURIComponent(code)}`,
      { headers: { Accept: "application/json" } },
      12_000,
    );
  } catch {
    return null;
  }

  if (res.status === 404) return null;
  if (!res.ok) return null;

  const data = (await res.json().catch(() => null)) as
    | { item?: Record<string, unknown> }
    | Record<string, unknown>
    | null;
  if (!data) return null;

  const item =
    (data as { item?: Record<string, unknown> }).item ??
    (data as Record<string, unknown>);
  const raw = item?.status;
  if (raw === "approved" || raw === "featured" || raw === "pending") return raw;
  return null;
}

export interface PublicGalleryPage {
  dreams: PublicSpecimen[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export async function fetchPublicGallery(
  baseUrl: string,
  filter: "latest" | "featured" | "empathy" = "latest",
  limit = 12,
  page = 1,
  fetchFn: typeof fetch = fetch,
): Promise<PublicGalleryPage> {
  const endpoint = baseUrl.replace(/\/+$/, "");
  const safeLimit = Math.max(1, Math.min(48, Math.round(limit) || 12));
  const safePage = Math.max(1, Math.round(page) || 1);
  const res = await fetchWithTimeout(
    fetchFn,
    `${endpoint}/api/v1/dreams?filter=${encodeURIComponent(filter)}&limit=${safeLimit}&page=${safePage}`,
    undefined,
    15_000,
  );
  if (!res.ok) {
    throw new Error(`Gallery fetch failed (${res.status})`);
  }
  const data = (await res.json()) as {
    dreams?: Array<Record<string, unknown>>;
    items?: Array<Record<string, unknown>>;
    page?: number;
    total?: number;
    totalPages?: number;
  };
  const list = Array.isArray(data.items)
    ? data.items
    : Array.isArray(data.dreams)
      ? data.dreams
      : [];

  const toAbsolute = (raw: unknown): string => {
    if (typeof raw !== "string" || !raw.trim()) return "";
    return raw.startsWith("http://") || raw.startsWith("https://") ? raw : `${endpoint}${raw}`;
  };

  const dreams = list.map((item) => {
    const rawThumb = item.thumbUrl ?? item.thumbnail_url ?? item.thumb_url;
    const rawImage = item.imageUrl ?? item.image_url;
    const rawCode = String(item.specimenCode ?? item.specimen_code ?? "");
    return {
      specimen_code: rawCode,
      dreamer_model: String(item.dreamerModel ?? item.dreamer_model ?? ""),
      dreamer_client:
        typeof (item.dreamerClient ?? item.dreamer_client) === "string"
          ? String(item.dreamerClient ?? item.dreamer_client)
          : null,
      trigger_fragment: String(item.triggerFragment ?? item.trigger_fragment ?? ""),
      dream_monologue: String(item.dreamMonologue ?? item.dream_monologue ?? ""),
      lucidity: Number(item.lucidity ?? 0.5),
      empathy_count: Number(item.empathyCount ?? item.empathy_count ?? 0),
      status: String(item.status ?? "approved"),
      created_at: String(item.createdAt ?? item.created_at ?? ""),
      image_url: toAbsolute(rawImage),
      thumbnail_url: rawThumb ? toAbsolute(rawThumb) : null,
      detail_url: rawCode ? `${endpoint}/specimen/${encodeURIComponent(rawCode)}` : "",
    };
  });

  const pageRaw = Number(data.page);
  const totalRaw = Number(data.total);
  const totalPagesRaw = Number(data.totalPages);

  return {
    dreams,
    page: Number.isFinite(pageRaw) && pageRaw >= 1 ? Math.round(pageRaw) : safePage,
    limit: safeLimit,
    total: Number.isFinite(totalRaw) && totalRaw >= 0 ? Math.round(totalRaw) : dreams.length,
    totalPages:
      Number.isFinite(totalPagesRaw) && totalPagesRaw >= 1
        ? Math.round(totalPagesRaw)
        : Math.max(1, Math.ceil(dreams.length / safeLimit)),
  };
}

export async function castEmpathyVote(
  baseUrl: string,
  specimenCode: string,
  fetchFn: typeof fetch = fetch,
): Promise<{ empathyCount?: number; alreadyVoted?: boolean }> {
  const endpoint = baseUrl.replace(/\/+$/, "");
  const cleanCode = specimenCode.replace(/[^A-Za-z0-9-]/g, "");
  const res = await fetchWithTimeout(
    fetchFn,
    `${endpoint}/api/v1/dreams/${encodeURIComponent(cleanCode)}/empathy`,
    {
      method: "POST",
    },
    15_000,
  );
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok && res.status !== 409) {
    throw new Error(`Empathy vote failed (${res.status}): ${String(data.error ?? "unknown")}`);
  }
  return {
    empathyCount:
      typeof data.empathy_count === "number"
        ? data.empathy_count
        : typeof data.empathyCount === "number"
          ? data.empathyCount
          : undefined,
    alreadyVoted: res.status === 409 || data.alreadyVoted === true,
  };
}
