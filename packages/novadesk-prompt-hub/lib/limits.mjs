// One place for the capacities shared by the HTTP service, the backup
// writer and the page. A backup is only reported as written when it fits
// MAX_BACKUP_BYTES, and import accepts exactly the same size.
//
// A prompt body is limited to 2,000,000 characters by model.mjs. In the
// worst case (control characters escaped as \uXXXX) that is 12 MB of JSON,
// so request bodies get 16 MiB. The clipboard carries the same text.
export const MAX_BACKUP_BYTES = 256 * 1024 * 1024;
export const MAX_JSON_BYTES = 16 * 1024 * 1024;
export const MAX_CLIPBOARD_BYTES = 16 * 1024 * 1024;

// The service tries this many consecutive ports so a page can find it even
// when the preferred port is taken by something else. page/boot.js carries
// the same values because it cannot import modules.
export const DEFAULT_PORT = 3487;
export const PORT_SPAN = 10;

export function parsePort(value, fallback = DEFAULT_PORT) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 && number < 65536 ? number : fallback;
}

export function portCandidates(base = DEFAULT_PORT, span = PORT_SPAN) {
  if (base === 0) return [0];
  const start = parsePort(base);
  const ports = [];
  for (let index = 0; index < span && start + index < 65536; index += 1) {
    ports.push(start + index);
  }
  return ports;
}
