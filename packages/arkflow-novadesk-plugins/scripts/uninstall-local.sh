#!/bin/bash
# Remove the locally installed ArkFlow plugin from NovaDesk, keeping the
# extracted copy so the exact version can be re-registered without repacking.
set -euo pipefail

repo_root="$(cd "$(dirname "$0")/.." && pwd)"
version="$(python3 - "$repo_root/package.json" <<'PY'
import json, sys
print(json.load(open(sys.argv[1]))["version"])
PY
)"
data_root="${NOVAFLOW_PLUGIN_HOME:-${XDG_DATA_HOME:-$HOME/.local/share}/novaflow-novadesk-plugin}"
target="$data_root/$version"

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

"$novadesk_bin" plugin rm "$target" || true
printf 'removed ArkFlow plugin registration for %s (files kept at %s)\n' "$version" "$target"
