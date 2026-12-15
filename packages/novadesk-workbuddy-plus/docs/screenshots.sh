#!/bin/sh
# Retakes the README screenshots from the page itself, with made-up accounts
# (docs/demo-data.mjs), in NovaDesk's light and dark theme, through headless
# Chrome at 2x:
#   sh docs/screenshots.sh            (needs bun and Google Chrome)
set -e
requested="$*" # Optional output names, e.g. list usage dark.
root=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/_novadesk"
cp "$root"/page/index.html "$root"/page/app.js "$root"/page/requests.js "$root"/page/board.js "$root"/page/board.css "$root"/page/style.css "$root"/page/usage.js "$root"/page/usage.css "$root"/page/icon.svg "$work/"
cp "$root/docs/screenshot-bridge.js" "$work/_novadesk/bridge.js"
${BUN:-bun} "$root/docs/demo-data.mjs" "$work"
chrome=${CHROME:-"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"}
shot() {
  case " $requested " in "  "|*" $1 "*) ;; *) return 0 ;; esac
  "$chrome" --headless=new --disable-gpu --hide-scrollbars --disable-background-networking --force-device-scale-factor=2 --window-size=1100,${3:-760} \
    --virtual-time-budget=4000 --user-data-dir="$work/profile" --screenshot="$root/docs/images/$1.png" "file://$work/index.html?$2" >/dev/null 2>&1
  echo "docs/images/$1.png"
}
shot list "view=list"
shot tasks "tab=tasks" 1400
shot accounts "tab=accounts" 900
shot rings "view=rings"
shot widgets "view=widgets"
shot usage "tab=usage" 1060
shot usage-curves 'tab=usage&dark=1&click=[data-usage-control="chart-mode:curve"]' 1060
shot alerts "view=list&to=.wb-alert-footer&click=.wb-alert-toggle" 360
shot models-cn "tab=models&realm=cn"
shot models-intl "tab=models&realm=intl"
shot models-ent "tab=models&realm=ent"
shot dark "view=list&dark=1"

shot queue "tab=schedule" 960
shot runs "tab=schedule&click=[data-work-tab=runs],.wb-execution-record[data-job=demo-failed]>summary&to=.wb-workbench" 960
shot logs "tab=schedule&click=[data-work-tab=logs]&to=.wb-workbench" 960
