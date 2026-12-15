#!/usr/bin/env sh
set -eu

REPO='github:d0ngyu/novadesk-agent-bruno'

if command -v novadesk >/dev/null 2>&1; then
  NOVADESK='novadesk'
elif [ -x '/Applications/novadesk.app/Contents/MacOS/novadesk' ]; then
  NOVADESK='/Applications/novadesk.app/Contents/MacOS/novadesk'
elif [ -x '/Applications/NovaDesk.app/Contents/MacOS/novadesk' ]; then
  NOVADESK='/Applications/NovaDesk.app/Contents/MacOS/novadesk'
else
  echo 'novadesk not found on PATH (nor /Applications/novadesk.app).' >&2
  echo "Install NovaDesk first, then run: novadesk plugin add $REPO" >&2
  exit 1
fi

echo "Installing $REPO ..."
"$NOVADESK" plugin add "$REPO"
echo 'Done. Open NovaDesk -> Agents -> Bruno and pick a model, then restart Bruno.'

