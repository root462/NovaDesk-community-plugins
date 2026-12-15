#!/bin/bash
# Install the packed ArkFlow plugin into NovaDesk from a local tarball.
#
# NovaDesk 0.1.2032 accepts a directory (or a single JS file) as a local plugin
# spec; it does not import a .tgz directly. This script extracts the packed
# artifact into a stable, versioned directory and registers that directory so
# upgrades are a re-run and rollbacks are just the previous version directory.
set -euo pipefail

repo_root="$(cd "$(dirname "$0")/.." && pwd)"
version="$(python3 - "$repo_root/package.json" <<'PY'
import json, sys
print(json.load(open(sys.argv[1]))["version"])
PY
)"
archive="${1:-$repo_root/arkflow-novadesk-plugins-$version.tgz}"
data_root="${NOVAFLOW_PLUGIN_HOME:-${XDG_DATA_HOME:-$HOME/.local/share}/novaflow-novadesk-plugin}"
target="$data_root/$version"

if [[ ! -f "$archive" ]]; then
  printf 'missing plugin archive: %s\nrun `npm pack` first\n' "$archive" >&2
  exit 1
fi

find_novadesk() {
  if [[ -n "${NOVADESK_BIN:-}" ]]; then
    printf '%s\n' "$NOVADESK_BIN"
    return
  fi
  if command -v novadesk >/dev/null 2>&1; then
    command -v novadesk
    return
  fi
  if [[ -x /Applications/novadesk.app/Contents/MacOS/novadesk ]]; then
    printf '%s\n' /Applications/novadesk.app/Contents/MacOS/novadesk
    return
  fi
  printf 'novadesk not found; set NOVADESK_BIN to the novadesk executable\n' >&2
  exit 1
}

novadesk_bin="$(find_novadesk)"

mkdir -p "$target"
tar -xzf "$archive" -C "$target" --strip-components=1
chmod 700 "$data_root" "$target" 2>/dev/null || true

"$novadesk_bin" plugin add "$target"
printf '\ninstalled ArkFlow plugin %s from %s\n' "$version" "$target"
printf 'Open ArkFlow in the NovaDesk sidebar to sign in.\n'
