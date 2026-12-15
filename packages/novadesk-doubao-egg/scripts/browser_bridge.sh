#!/system/bin/sh
# SPDX-FileCopyrightText: 2026 novadesk-doubao-egg contributors
# SPDX-License-Identifier: AGPL-3.0-only
# 宿主侧浏览器桥：轮询 /repo/.browser_request，执行 am start，写回 /repo/.browser_result。
# 由 root 常驻运行；proot 内的面板只负责写请求文件。
BRIDGE_DIR="${DW_BROWSER_BRIDGE:-/storage/emulated/0/M/novadesk-doubao-egg}"
REQ="$BRIDGE_DIR/.browser_request"
RES="$BRIDGE_DIR/.browser_result"
LOG="$BRIDGE_DIR/.browser_bridge.log"
INTERVAL="${DW_BROWSER_POLL_MS:-150}"

# 毫秒级 sleep 用 toybox 的 sleep 支持小数秒
SLEEP_SEC=$(awk "BEGIN{printf \"%.3f\", $INTERVAL/1000}" 2>/dev/null || echo 0.2)

log() { echo "$(date '+%Y-%m-%d %H:%M:%S') $*" >> "$LOG"; }

log "bridge start dir=$BRIDGE_DIR interval=${INTERVAL}ms"
while :; do
  if [ -f "$REQ" ]; then
    TOKEN=$(sed -n '1p' "$REQ" 2>/dev/null)
    URL=$(sed -n '2p' "$REQ" 2>/dev/null)
    rm -f "$REQ" 2>/dev/null
    if [ -n "$TOKEN" ] && [ -n "$URL" ]; then
      OUT=$(/system/bin/su -c "/system/bin/am start --user 0 -a android.intent.action.VIEW -d '$URL'" 2>&1)
      RC=$?
      if [ "$RC" -eq 0 ] && ! echo "$OUT" | grep -qEi 'error|exception'; then
        printf '%s\nok\n' "$TOKEN" > "$RES"
        log "ok token=$TOKEN url=$URL"
      else
        printf '%s\nerr\n' "$TOKEN" > "$RES"
        log "err rc=$RC token=$TOKEN url=$URL out=$(echo "$OUT" | tr '\n' ' ')"
      fi
    fi
  fi
  sleep "$SLEEP_SEC"
done
