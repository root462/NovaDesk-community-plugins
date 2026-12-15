#!/bin/sh
# Roll the machine back to the state before novadesk-system-prompt-file.
#
#   sh ROLLBACK.sh
#
# It removes this plugin from novadesk's plugin list and restores the
# plugins.json that was in place before the change. The upstream
# @novadesk-community/middleware-system-prompt package is left as it was:
# its entry was already off before this change, and this script puts the
# list back byte for byte.

set -e

NOVADESK=/Applications/novadesk.app/Contents/MacOS/novadesk
PLUGINS=/Users/mac/.config/novadesk/plugins.json
PKG=/Users/mac/Documents/Codex/2026-10-26/gai/outputs/novadesk-system-prompt-file
BACKUP=/Users/mac/.config/novadesk/plugins.json.bak.pre-system-prompt-file

# 1. take the plugin out of novadesk
if [ -x "$NOVADESK" ]; then
  "$NOVADESK" plugin rm "$PKG" || true
fi

# 2. put the plugin list back
if [ -f "$BACKUP" ]; then
  cp "$BACKUP" "$PLUGINS"
  echo "restored $PLUGINS from $BACKUP"
else
  echo "no backup at $BACKUP; leaving $PLUGINS alone" >&2
fi

# 3. report
echo "--- plugins.json now:"
cat "$PLUGINS"
