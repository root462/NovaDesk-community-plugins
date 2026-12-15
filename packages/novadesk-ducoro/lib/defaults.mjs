import "../ui/defaults.js";
export const DEFAULTS = {
  ...structuredClone(globalThis.DucoroDefaultOptions),
  cli: "ducoro-cli",
  servicePort: 3487,
  connectionName: "NovaDesk gateway",
  syncLibraryMcp: true,
  // Legacy options are only used to identify an old owned aggregate for removal.
  syncPluginTools: false,
  mcpToolsSlug: "novadesk-tools",
  mcpToolsName: "NovaDesk plugin tools",
  mcpPrefix: "novadesk-",
  intervalMs: 120_000,
  dryRun: false,
}
