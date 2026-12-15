export function debug(provider, event) {
  if (!/^(1|true|yes|on)$/i.test(process.env.NOVADESK_CLOUD_AGENTS_DEBUG?.trim() ?? "")) return
  try { console.error(`[novadesk-cloud-agents] ${provider}: ${event}`) } catch {}
}
