import type { LocalDream, MemoryFragment, PluginConfig, PublicSpecimen, RuntimeStatus } from "../../types.ts";
import type { UiStrings } from "../i18n.ts";

export interface SensitivityPreset {
  minFragments: number;
  minSessions: number;
  minSpanMinutes: number;
  idleMinutes: number;
  sessionGapMinutes: number;
}

export interface BootConfig {
  i18n: UiStrings;
  sensitivityPresets: Record<string, SensitivityPreset>;
  clientToken: string;
  clientTokenParam: string;
  /** The service build this document was rendered from. */
  buildId?: string;
}

export interface StateResponse {
  /** The service's current build; differs from BOOT.buildId after a reload. */
  build?: string;
  status: RuntimeStatus;
  config: PluginConfig;
  novadeskDefaults?: { imageModel?: string };
  dreams?: LocalDream[];
  fragments?: MemoryFragment[];
}

export interface HealthResponse {
  ok: boolean;
  build?: string;
  status?: RuntimeStatus;
}

export interface GalleryResponse {
  dreams?: PublicSpecimen[];
  page?: number;
  totalPages?: number;
}

export interface ModelsResponse {
  models?: Array<{ id: string; kind?: string }>;
}

export interface UploadResponse {
  dream?: { specimenCode?: string };
}

export interface EmpathyResponse {
  empathyCount?: number;
}

function readBootConfig(): BootConfig {
  const el = document.getElementById("boot-config");
  if (!el || !el.textContent) {
    throw new Error("Missing #boot-config");
  }
  return JSON.parse(el.textContent) as BootConfig;
}

export const BOOT = readBootConfig();
export const I18N = BOOT.i18n;
export const SENSITIVITY_PRESETS = BOOT.sensitivityPresets;

export function $<T extends HTMLElement = HTMLElement>(id: string): T | null {
  return document.getElementById(id) as T | null;
}

/**
 * Spin a button's reload icon for the life of `task`, without changing the
 * icon's footprint: only `transform` animates, so the horizontal layout never
 * shifts. Nested calls share one spinner via a per-button counter, and it is
 * always released — even if `task` throws.
 */
export async function withReloadSpin<T>(id: string, task: () => Promise<T>): Promise<T> {
  const btn = $<HTMLButtonElement>(id);
  if (!btn) return task();
  const pending = Number(btn.dataset.reloadPending || "0");
  btn.dataset.reloadPending = String(pending + 1);
  btn.classList.add("is-loading");
  btn.setAttribute("aria-busy", "true");
  try {
    return await task();
  } finally {
    const left = Math.max(0, Number(btn.dataset.reloadPending || "1") - 1);
    btn.dataset.reloadPending = String(left);
    if (left === 0) {
      btn.classList.remove("is-loading");
      btn.setAttribute("aria-busy", "false");
    }
  }
}

export type Child = Node | string | number | false | null | undefined;

export interface ElementProps {
  className?: string;
  id?: string;
  text?: string;
  disabled?: boolean;
  hidden?: boolean;
  attrs?: Record<string, string | number | boolean | undefined>;
  dataset?: Record<string, string | undefined>;
  style?: Partial<CSSStyleDeclaration>;
  on?: Partial<{ [K in keyof HTMLElementEventMap]: (ev: HTMLElementEventMap[K]) => void }>;
}

/**
 * Safe DOM element builder. Text always goes through `createTextNode` / `textContent`,
 * avoiding manual `innerHTML` string concatenation and escaping bugs.
 */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props?: ElementProps | null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (props) {
    if (props.className) el.className = props.className;
    if (props.id) el.id = props.id;
    if (props.text !== undefined) el.textContent = props.text;
    if (props.disabled !== undefined && "disabled" in el) {
      (el as HTMLButtonElement).disabled = props.disabled;
    }
    if (props.hidden !== undefined) el.hidden = props.hidden;
    if (props.attrs) {
      for (const [k, v] of Object.entries(props.attrs)) {
        if (v === undefined || v === false) continue;
        el.setAttribute(k, v === true ? "" : String(v));
      }
    }
    if (props.dataset) {
      for (const [k, v] of Object.entries(props.dataset)) {
        if (v !== undefined) el.dataset[k] = v;
      }
    }
    if (props.style) {
      Object.assign(el.style, props.style);
    }
    if (props.on) {
      for (const [ev, handler] of Object.entries(props.on)) {
        if (handler) el.addEventListener(ev, handler as EventListener);
      }
    }
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    el.appendChild(typeof child === "string" || typeof child === "number" ? document.createTextNode(String(child)) : child);
  }
  return el;
}

// The service emits UTC ISO strings; everything on screen must be the
// host's local clock, otherwise "next REM window" reads hours off.
export function formatLocalStamp(iso: string | null | undefined): string {
  const d = new Date(iso || "");
  if (!Number.isFinite(d.getTime())) return "";
  try {
    return d.toLocaleString(undefined, {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZoneName: "short",
    });
  } catch {
    return String(iso).slice(0, 16).replace("T", " ");
  }
}

export function formatLocalClock(iso: string | null | undefined): string {
  const d = new Date(iso || "");
  if (!Number.isFinite(d.getTime())) return "";
  try {
    return d.toLocaleTimeString(undefined, {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });
  } catch {
    return String(iso).slice(11, 19);
  }
}
