#!/bin/bash
# Build a local-development package; registration requires --register.
# Production source remains pinned to https://www.ycnovaflow.vip.
set -euo pipefail

repo_root="$(cd "$(dirname "$0")/.." && pwd)"
target="$(NOVAFLOW_DEV_ARTIFACT=stock-company node "$repo_root/scripts/build-local-dev.mjs")"

if [[ "${1:-}" != "--register" ]]; then
  printf 'built stock-NovaDesk development plugin: %s\n' "$target"
  printf 'install it from NovaDesk → Plugins → Discover; pass --register to modify NovaDesk configuration with the CLI\n'
  exit 0
fi

if [[ -n "${NOVADESK_BIN:-}" ]]; then
  novadesk_bin="$NOVADESK_BIN"
elif command -v novadesk >/dev/null 2>&1; then
  novadesk_bin="$(command -v novadesk)"
elif [[ -x /Applications/novadesk.app/Contents/MacOS/novadesk ]]; then
  novadesk_bin=/Applications/novadesk.app/Contents/MacOS/novadesk
else
  printf 'novadesk not found; set NOVADESK_BIN to the novadesk executable\n' >&2
  exit 1
fi

"$novadesk_bin" plugin add "$target"
printf '\ninstalled local-development ArkFlow plugin from %s\n' "$target"
printf 'development package origin: https://www.ycnovaflow.vip\n'
