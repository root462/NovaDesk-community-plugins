// The bridge novadesk serves beside every page (page/_novadesk/bridge.js).
// Only what this page calls is declared here.

interface NovaDeskOptionsApi {
  get(): Promise<unknown>;
  set(options: unknown): Promise<unknown>;
}

interface NovaDeskBridge {
  ready: Promise<unknown>;
  options: NovaDeskOptionsApi;
  read(name: string, params?: Record<string, unknown>): Promise<unknown>;
}

declare const novadesk: NovaDeskBridge | undefined;

// page/rules.js publishes the shipped list on the global object so the page
// (classic script) and the middleware (side-effect import) share one list.
declare var PROMPT_GUARD_RULES:
  | Array<{ on: boolean; find: string; replace: string; mode: "text" | "regex" }>
  | undefined;
