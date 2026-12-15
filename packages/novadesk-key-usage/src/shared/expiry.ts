// When a gateway key is meant to stop being used. NovaDesk keeps no expiry of
// its own for gateway keys, so the page keeps one per key (its last day,
// YYYY-MM-DD) and only reminds: nothing is turned off.

const dayNo = (k: string) => Math.round(Date.UTC(Number(k.slice(0, 4)), Number(k.slice(5, 7)) - 1, Number(k.slice(8, 10))) / 86_400_000);

// Days left counting the last day itself as usable: 0 is "ends today",
// below 0 is gone.
export function daysLeft(expiry: string, today: string): number {
  return dayNo(expiry) - dayNo(today);
}

export type ExpiryState = "ok" | "soon" | "today" | "expired";

export const SOON_DAYS = 7;

export function expiryState(expiry: string | undefined, today: string): ExpiryState | null {
  if (!expiry) return null;
  const n = daysLeft(expiry, today);
  return n < 0 ? "expired" : n === 0 ? "today" : n <= SOON_DAYS ? "soon" : "ok";
}
