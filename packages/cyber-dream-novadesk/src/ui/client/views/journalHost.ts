import { $ } from "../boot.ts";

/**
 * Where a journal plate belongs right now.
 *
 * The journal switches containers with its density: a small archive mounts
 * plates straight into `#dreamGrid`, a grouped one mounts them into a `.grid`
 * per month. The in-flight placeholder and the empty-state check both have to
 * land in the container the next paint will look at, otherwise a dream would
 * render outside the month the user is actually watching.
 */
export function journalCardHost(): HTMLElement | null {
  const grid = $("dreamGrid");
  if (!grid) return null;
  return grid.querySelector<HTMLElement>(".month-grid") || grid;
}

/** Plates currently mounted, across every month section. */
export function mountedPlateCount(): number {
  const grid = $("dreamGrid");
  if (!grid) return 0;
  return grid.querySelectorAll(".card").length;
}
