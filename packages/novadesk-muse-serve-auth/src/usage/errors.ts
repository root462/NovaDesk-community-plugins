/**
 * Error grading for Muse / NovaDesk.
 *
 * NovaDesk rule (docs/plugins): a 401 marks the account as signed out, and
 * failover moves to the next account/model. An account that cannot use a
 * particular model must answer 403 or 404 with the vendor's wording —
 * never 401. This module enforces that distinction so a "not entitled to
 * this model" error is never mis-mapped to 401.
 */

export type ErrorKind =
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "rate_limited"
  | "bad_request"
  | "server"
  | "unknown";

export interface GradedError {
  kind: ErrorKind;
  status?: number;
  /** True only for a genuine 401. Never true for 403/404. */
  signInExpired: boolean;
  message: string;
  retryable: boolean;
}

export function classifyError(status: number | undefined, message = ""): GradedError {
  const text = message || `Muse request failed${status ? ` (HTTP ${status})` : ""}`;
  switch (status) {
    case 401:
      return { kind: "unauthorized", status, signInExpired: true, message: text, retryable: false };
    case 403:
      return { kind: "forbidden", status, signInExpired: false, message: text, retryable: false };
    case 404:
      return { kind: "not_found", status, signInExpired: false, message: text, retryable: false };
    case 429:
      return { kind: "rate_limited", status, signInExpired: false, message: text, retryable: true };
    case 400:
      return { kind: "bad_request", status, signInExpired: false, message: text, retryable: false };
    default:
      if (status !== undefined && status >= 500) {
        return { kind: "server", status, signInExpired: false, message: text, retryable: true };
      }
      return { kind: "unknown", status, signInExpired: false, message: text, retryable: false };
  }
}

/** Classify a thrown / Response error without inventing a status code. */
export function classifyThrown(error: unknown): GradedError {
  if (error instanceof Response) {
    return classifyError(error.status, `Muse request failed (HTTP ${error.status})`);
  }
  if (error && typeof error === "object" && "status" in error) {
    return classifyError(Number((error as { status: unknown }).status), (error as Error).message);
  }
  return classifyError(undefined, error instanceof Error ? error.message : String(error));
}
