#!/bin/sh
# Install Levin Harness for novadesk from GitHub in one command, and pin the model entry
# novadesk may write.
#
#   sh install.sh                  pin an existing Levin Harness model entry that goes to novadesk
#   sh install.sh --create         add one first (quit Levin Harness before this)
#   sh install.sh --list           only list the entries and their ids
#   sh install.sh --link           also put a `novadesk` command on PATH (~/.local/bin/novadesk)
#
# macOS and Linux use this script; Windows uses install.ps1. All three Levin
# builds exist (arm64 dmg/zip, x64 exe, amd64 deb/rpm/AppImage), and the Linux
# path is tested on Debian 13 with novadesk-cli-linux-amd64.
#
# Why a script at all: novadesk runs agent plugins in moejs, with no fs and no
# process.env, so a plugin cannot look at Levin's config to find out which entry
# to write — and novadesk's JSON editor only replaces key paths that already
# exist, so a wrong or missing choice destroys the whole llmConfigs array. This
# script does the one part a plugin cannot: read the config, choose an entry,
# and pin its id into the installed copy of slot.js.
#
# Everything is idempotent: running it twice re-pins and reloads, nothing else.
set -eu

SPEC=${SPEC:-github:YaoYinYing/levin-harness-connector}
NAME=levin-harness-connector
# novadesk CLI takes the agent id for model commands, the package name for plugin commands
AGENT=levin-harness
PIN_FLAGS=""
LINK=no
for arg in "$@"; do
  case $arg in
    --create | --list | --dry-run) PIN_FLAGS="$PIN_FLAGS $arg" ;;
    --link) LINK=yes ;;
    -h | --help)
      # the usage block at the top of this file, up to its first blank comment line
      awk 'NR>1 && /^#/ {sub(/^# ?/, ""); print; next} NR>1 {exit}' "$0"
      exit 0
      ;;
    *) echo "install.sh: unknown option $arg" >&2; exit 2 ;;
  esac
done

say() { printf '%s\n' "$*"; }
die() {
  printf 'install.sh: %s\n' "$*" >&2
  exit 1
}

# novadesk installed from a .dmg is an app, and its command line lives inside the
# bundle: `novadesk` is often not on PATH at all. Look where it can be.
resolve_novadesk() {
  if [ -n "${NOVADESK:-}" ]; then
    [ -x "$NOVADESK" ] || die "NOVADESK=$NOVADESK is not executable"
    printf '%s' "$NOVADESK"
    return
  fi
  for cmd in novadesk novadesk-cli; do
    if command -v "$cmd" >/dev/null 2>&1; then
      command -v "$cmd"
      return
    fi
  done
  for app in "$HOME/Applications/novadesk.app" /Applications/novadesk.app \
    /Applications/NovaDesk.app "$HOME/Applications/NovaDesk.app" \
    /Applications/Utilities/novadesk.app /opt/homebrew/bin/novadesk /usr/local/bin/novadesk \
    "$HOME/.local/bin/novadesk" "$HOME/.local/bin/novadesk-cli"; do
    if [ -x "$app/Contents/MacOS/novadesk" ]; then
      printf '%s' "$app/Contents/MacOS/novadesk"
      return
    fi
    if [ -f "$app" ] && [ -x "$app" ]; then
      printf '%s' "$app"
      return
    fi
  done
  return 1
}

command -v node >/dev/null 2>&1 || die "node is not on PATH — install Node.js 18 or newer, then run this again"

if ! NOVADESK=$(resolve_novadesk); then
  die "no novadesk found. Looked on PATH, then in /Applications/novadesk.app and
  ~/Applications/novadesk.app. If it lives elsewhere:
      NOVADESK=/path/to/novadesk.app/Contents/MacOS/novadesk sh install.sh"
fi
say "→ novadesk: $NOVADESK"

if [ "$LINK" = yes ]; then
  # A symlink, not a copy: the app keeps updating its own binary.
  BIN_DIR=${NOVADESK_BIN_DIR:-$HOME/.local/bin}
  mkdir -p "$BIN_DIR"
  ln -sf "$NOVADESK" "$BIN_DIR/novadesk"
  say "→ linked $BIN_DIR/novadesk → $NOVADESK"
  case ":$PATH:" in
    *":$BIN_DIR:"*) ;;
    *) say "  note: $BIN_DIR is not on PATH in this shell; add it to use plain 'novadesk'" ;;
  esac
fi

say "→ installing $SPEC"
"$NOVADESK" plugin add "$SPEC" </dev/null || die "novadesk plugin add failed"

# The installed copy, not the clone: novadesk loads plugins from its own folder,
# so that is the slot.js novadesk reads.
CFG=${NOVADESK_CONFIG_DIR:-${XDG_CONFIG_HOME:-$HOME/.config}/novadesk}
PLUGIN_DIR=$(node -e '
const { readdirSync, readFileSync } = require("node:fs");
const { join } = require("node:path");
const [root, wanted] = process.argv.slice(1);
const hits = [];
try {
  const nm = join(root, "plugins", "node_modules");
  for (const name of readdirSync(nm)) {
    try {
      const pkg = JSON.parse(readFileSync(join(nm, name, "package.json"), "utf8"));
      if (pkg.name === wanted) hits.push(join(nm, name));
    } catch {}
  }
} catch {}
process.stdout.write(hits[0] ?? "");
' "$CFG" "$NAME" 2>/dev/null) || true

[ -n "$PLUGIN_DIR" ] && [ -d "$PLUGIN_DIR" ] || die "could not find the installed $NAME under $CFG/plugins/node_modules"

say "→ plugin lives at $PLUGIN_DIR"
say "→ pinning the Levin Harness model entry novadesk may write"
node "$PLUGIN_DIR/tools/pin-slot.mjs" $PIN_FLAGS || die "pinning failed (see above)"

case " $PIN_FLAGS " in
  *" --list "* | *" --dry-run "*) exit 0 ;;
esac

# A plugin's agent module is compiled when novadesk starts, so a new pin is only
# read after the plugin is loaded again.
"$NOVADESK" plugin off "$NAME" </dev/null >/dev/null 2>&1 || true
"$NOVADESK" plugin on "$NAME" </dev/null >/dev/null 2>&1 || true

say ""
say "Done. In novadesk → Agents → the Levin Harness row, pick a model."
say "Levin Harness reads its model when a chat starts: send the next message or open a new chat."
say "Undo: pick Levin Harness's previous model in that row, or '$NOVADESK' $AGENT default."
