import type { PublicSpecimen } from "../../../types.ts";
import { api } from "../api.ts";
import { $, h, I18N, type EmpathyResponse, type GalleryResponse } from "../boot.ts";
import { showToast } from "../toast.ts";

let galleryFilter = "latest";
let galleryPage = 1;
let galleryTotalPages = 1;
let galleryRequestSeq = 0;
let galleryLoading = false;

// The public list API has no per-visitor "voted" flag, so this browser
// remembers which specimens it already gave empathy to.
const EMPATHY_STORAGE_KEY = "cyber-dream.empathy.v1";
let votedCodes = new Set<string>();
try {
  const stored: unknown = JSON.parse(localStorage.getItem(EMPATHY_STORAGE_KEY) || "[]");
  if (Array.isArray(stored)) {
    votedCodes = new Set(stored.filter((c): c is string => typeof c === "string"));
  }
} catch {
  votedCodes = new Set<string>();
}

function rememberVote(code: string): void {
  votedCodes.add(code);
  try {
    localStorage.setItem(EMPATHY_STORAGE_KEY, JSON.stringify([...votedCodes]));
  } catch {
    // Private mode / storage disabled: the UI still updates for this session
  }
}

// Empathy renders as heart + count only; a zero count shows the heart alone.
function markEmpathyVoted(btn: HTMLButtonElement): void {
  btn.classList.add("is-voted");
  btn.disabled = true;
  const heart = btn.querySelector(".heart");
  if (heart) heart.textContent = "♥";
}

function setEmpathyCount(btn: HTMLButtonElement, rawCount: number): void {
  const count = Number(rawCount) || 0;
  let span = btn.querySelector(".empathy-count");
  if (count > 0) {
    if (!span) {
      span = h("span", { className: "empathy-count" });
      btn.appendChild(span);
    }
    span.textContent = String(count);
  } else if (span) {
    span.remove();
  }
  btn.setAttribute("aria-label", I18N.empathyLabel + (count > 0 ? " " + count : ""));
}

function updateGalleryPager(): void {
  const total = Math.max(1, galleryTotalPages);
  const text = galleryPage + " / " + total;
  const disablePrev = galleryLoading || galleryPage <= 1;
  const disableNext = galleryLoading || galleryPage >= total;

  const label = $("galleryPageLabel");
  const prev = $<HTMLButtonElement>("btnGalleryPrev");
  const next = $<HTMLButtonElement>("btnGalleryNext");
  if (label) label.textContent = text;
  if (prev) prev.disabled = disablePrev;
  if (next) next.disabled = disableNext;

  const bottomWrap = $("galleryPagerBottom");
  const labelB = $("galleryPageLabelBottom");
  const prevB = $<HTMLButtonElement>("btnGalleryPrevBottom");
  const nextB = $<HTMLButtonElement>("btnGalleryNextBottom");
  if (bottomWrap) bottomWrap.hidden = total <= 1;
  if (labelB) labelB.textContent = text;
  if (prevB) prevB.disabled = disablePrev;
  if (nextB) nextB.disabled = disableNext;

  const grid = $("galleryGrid");
  const loadingBox = $("galleryLoading");
  const reloadBtn = $<HTMLButtonElement>("btnReloadGallery");
  const hasCards = Boolean(grid && grid.children.length > 0);
  if (grid) grid.classList.toggle("is-loading", galleryLoading && hasCards);
  if (loadingBox) loadingBox.hidden = !(galleryLoading && !hasCards);
  if (reloadBtn) {
    reloadBtn.classList.toggle("is-loading", galleryLoading);
    reloadBtn.disabled = galleryLoading;
  }
}

function buildGalleryCard(s: PublicSpecimen): HTMLElement {
  const thumbSrc = s.thumbnail_url ? "api/gallery-image?url=" + encodeURIComponent(s.thumbnail_url) : "";
  const fullSrc = s.image_url ? "api/gallery-image?url=" + encodeURIComponent(s.image_url) : "";
  const imgSrc = thumbSrc || fullSrc;
  const code = s.specimen_code || "";
  const empathyCount = Number(s.empathy_count || 0);
  const voted = votedCodes.has(code);
  const heart = voted ? "♥" : "♡";
  const detailUrl = s.detail_url || "";

  const imgTag = h("img", {
    attrs: {
      src: imgSrc,
      alt: code,
      loading: "lazy",
    },
    dataset: { fallback: fullSrc },
    on: {
      error: (ev) => {
        const img = ev.currentTarget as HTMLImageElement;
        const fb = img.dataset.fallback;
        if (fb && img.getAttribute("src") !== fb) {
          img.removeAttribute("data-fallback");
          img.src = fb;
        }
      },
    },
  });

  // The plate links to its public specimen page, e.g. /specimen/33edba3d
  const media = detailUrl
    ? h(
        "a",
        {
          className: "img-link",
          dataset: { external: detailUrl },
          attrs: { href: detailUrl, target: "_blank", rel: "noopener" },
        },
        imgTag,
      )
    : imgTag;

  return h(
    "article",
    { className: "card" },
    h(
      "div",
      { className: "img-wrap" },
      media,
      // The specimen code is a lookup handle, not a label anyone reads at a
      // glance: it waits in the corner and only steps forward on hover (or
      // keyboard focus), so the plate itself stays the only thing in view.
      h(
        "div",
        { className: "badge-row is-hover-only" },
        h("span", { className: "badge", text: code }),
      ),
    ),
    h(
      "div",
      { className: "card-body" },
      h("p", { className: "monologue", text: `“${s.dream_monologue}”` }),
      h("p", { className: "trigger", text: s.trigger_fragment }),
      h(
        "div",
        { className: "card-actions" },
        h(
          "button",
          {
            className: `btn btn-empathy${voted ? " is-voted" : ""}`,
            disabled: voted,
            dataset: { empathy: code },
            attrs: {
              title: I18N.empathyLabel,
              "aria-label": I18N.empathyLabel,
            },
          },
          h("span", { className: "heart", text: heart, attrs: { "aria-hidden": "true" } }),
          empathyCount > 0 ? h("span", { className: "empathy-count", text: String(empathyCount) }) : null,
        ),
      ),
    ),
  );
}

export async function loadGallery(page?: number): Promise<void> {
  const target = Math.max(1, Math.round(Number(page) || galleryPage));
  const previousPage = galleryPage;
  const seq = ++galleryRequestSeq;
  galleryLoading = true;
  updateGalleryPager();
  const grid = $("galleryGrid");
  const empty = $("galleryEmpty");
  if (!grid || !empty) return;

  // Keep the current page visible while the next one loads, so a slow
  // upstream never collapses the layout or blanks the grid mid-fetch.
  empty.hidden = true;
  try {
    const data = await api<GalleryResponse>(
      "api/gallery?filter=" + encodeURIComponent(galleryFilter) + "&limit=12&page=" + target,
    );
    if (seq !== galleryRequestSeq) return;
    const items = data.dreams || [];
    galleryPage = Number(data.page) || target;
    galleryTotalPages = Math.max(1, Number(data.totalPages) || 1);
    galleryLoading = false;
    updateGalleryPager();
    if (items.length === 0) {
      grid.replaceChildren();
      empty.hidden = false;
      return;
    }
    grid.replaceChildren(...items.map(buildGalleryCard));
    // Switching pages should start at the top of the new page,
    // otherwise the grid looks unchanged while you're staring at mid-page.
    if (previousPage !== galleryPage) {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  } catch (err) {
    if (seq !== galleryRequestSeq) return;
    galleryLoading = false;
    updateGalleryPager();
    const message = err instanceof Error ? err.message : String(err);
    showToast(I18N.msgGalleryFail + message, "error");
  }
}

export function bindArchiveEvents(): void {
  $("btnReloadGallery")?.addEventListener("click", () => {
    void loadGallery(galleryPage);
  });
  $("btnGalleryPrev")?.addEventListener("click", () => {
    void loadGallery(galleryPage - 1);
  });
  $("btnGalleryNext")?.addEventListener("click", () => {
    void loadGallery(galleryPage + 1);
  });
  $("btnGalleryPrevBottom")?.addEventListener("click", () => {
    void loadGallery(galleryPage - 1);
  });
  $("btnGalleryNextBottom")?.addEventListener("click", () => {
    void loadGallery(galleryPage + 1);
  });

  document.querySelectorAll<HTMLElement>("[data-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      galleryFilter = btn.dataset.filter || "latest";
      galleryPage = 1;
      document.querySelectorAll("[data-filter]").forEach((b) => b.classList.toggle("active", b === btn));
      void loadGallery(1);
    });
  });

  $("galleryGrid")?.addEventListener("click", async (ev) => {
    const target = ev.target;
    if (!(target instanceof Element)) return;
    const empBtn = target.closest<HTMLButtonElement>("[data-empathy]");
    if (!empBtn) return;
    const code = empBtn.dataset.empathy || "";
    empBtn.disabled = true;
    try {
      const res = await api<EmpathyResponse>("api/gallery/" + encodeURIComponent(code) + "/empathy", {
        method: "POST",
      });
      if (typeof res.empathyCount === "number") {
        setEmpathyCount(empBtn, res.empathyCount);
      }
      rememberVote(code);
      markEmpathyVoted(empBtn);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      showToast(I18N.msgEmpathyFail + message, "error");
      empBtn.disabled = false;
    }
  });
}
