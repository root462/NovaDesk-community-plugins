#!/bin/bash
set -eu
bridge_source="$(cd -- "$(dirname -- "$0")" && pwd)"
case "${1:-setup}" in
  --help|-h) echo 'Usage: bash setup.command [setup|status|uninstall|--version]'; exit 0 ;;
esac
# NovaDesk downloads its managed Bun when installing a plugin. No extra Node installation.
bridge_bun_root="${XDG_CACHE_HOME:-$HOME/.cache}/novadesk/bun"
bridge_runtime="${NOVADESK_BUN:-}"
if [ -z "$bridge_runtime" ] && [ -x "$bridge_source/bin/runtime" ]; then
  bridge_runtime="$bridge_source/bin/runtime"
fi
if [ -z "$bridge_runtime" ]; then
  for bridge_candidate in "$bridge_bun_root"/*/novadesk-bun; do
    if [ -x "$bridge_candidate" ]; then
      bridge_runtime="$bridge_candidate"
      break
    fi
  done
fi
if [ -z "$bridge_runtime" ] || [ ! -x "$bridge_runtime" ]; then
  echo '找不到 NovaDesk 的运行环境。请先在 NovaDesk 中安装此插件，再运行初始化。便携版可通过 NOVADESK_BUN 指定运行环境。' >&2
  exit 1
fi
# Prefer the version NovaDesk currently uses, resolving the state as JSON (never shell code).
if [ -z "${NOVADESK_BUN:-}" ] && [ "$bridge_runtime" != "$bridge_source/bin/runtime" ]; then
  bridge_runtime="$("$bridge_runtime" -e 'const fs=require("fs"),p=require("path");let result=process.execPath;try{const root=process.argv[1],v=JSON.parse(fs.readFileSync(p.join(root,"state.json"))).current;if(/^\d+\.\d+\.\d+$/.test(v)){const candidate=p.join(root,v,"novadesk-bun");fs.accessSync(candidate,fs.constants.X_OK);result=candidate}}catch{}console.log(result)' "$bridge_bun_root")"
fi
exec "$bridge_runtime" "$bridge_source/install.js" "$@"
