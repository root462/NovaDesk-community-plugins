#!/usr/bin/env sh
set -eu

REPO='github:zonsunny/novadesk-agent-dbx'

if command -v novadesk >/dev/null 2>&1; then
  NOVADESK='novadesk'
elif [ -x '/Applications/novadesk.app/Contents/MacOS/novadesk' ]; then
  NOVADESK='/Applications/novadesk.app/Contents/MacOS/novadesk'
else
  echo 'novadesk not found on PATH (nor /Applications/novadesk.app).' >&2
  echo "Install NovaDesk first, then run: novadesk plugin add $REPO" >&2
  exit 1
fi

echo "Installing $REPO ..."
"$NOVADESK" plugin add "$REPO"
echo 'Done. Open NovaDesk Agents page (or run `novadesk ls`) and pick a model for DBX.'
