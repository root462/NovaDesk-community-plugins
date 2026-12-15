#!/usr/bin/env bash
# Install novadesk-key-usage on the server that runs novadesk.
# Run it ON THE SERVER, as the user novadesk runs as:
#   bash scripts/install-on-server.sh            # from a clone of the repo
#   bash install-on-server.sh [path/to.tgz]      # beside an uploaded .tgz
# NOVADESK=/path/to/novadesk overrides where novadesk is looked for.
# CHECK_ONLY=1 only finds novadesk and says what it would do.
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$SCRIPT_DIR/.." && pwd)"
TGZ="${1:-$(ls -1 novadesk-key-usage-*.tgz 2>/dev/null | sort -V | tail -1)}"
# Run from a clone with no .tgz given: install the clone's own files.
if [ -z "$TGZ" ] && [ -f "$REPO/package.json" ] && grep -q '"name": "novadesk-key-usage"' "$REPO/package.json"; then
  SRC_DIR="$REPO"
else
  SRC_DIR=""
fi
DEST="${NOVADESK_KEY_USAGE_HOME:-$HOME/.local/share/novadesk-key-usage}"
PORT="${NOVADESK_KEY_USAGE_PORT:-3517}"
ME="$(id -un)"

say() { printf '== %s\n' "$*"; }
die() { printf '!! %s\n' "$*" >&2; exit 1; }

# ---- find novadesk ------------------------------------------------------------
# A command over ssh runs a non-interactive shell, which skips ~/.bashrc: a
# novadesk on a PATH set there isn't seen. Look where installs put it, ask a
# login shell, and look at the running process.
find_novadesk() {
  local c
  if [ -n "${NOVADESK:-}" ] && [ -x "$NOVADESK" ]; then echo "$NOVADESK"; return; fi
  c="$(command -v novadesk 2>/dev/null)" && [ -n "$c" ] && { echo "$c"; return; }
  for c in "$HOME/.local/bin/novadesk" "$HOME/bin/novadesk" "$HOME/.novadesk/bin/novadesk" \
           /usr/local/bin/novadesk /usr/bin/novadesk /opt/novadesk/novadesk /opt/novadesk/bin/novadesk \
           /snap/bin/novadesk "$HOME/.cargo/bin/novadesk" "$HOME/go/bin/novadesk"; do
    [ -x "$c" ] && { echo "$c"; return; }
  done
  c="$(bash -lc 'command -v novadesk' 2>/dev/null)" && [ -n "$c" ] && { echo "$c"; return; }
  c="$(bash -ic 'command -v novadesk' 2>/dev/null | tail -1)" && [ -x "$c" ] && { echo "$c"; return; }
  # the running gateway's own executable, when this user may read it
  local pid
  for pid in $(pgrep -x novadesk 2>/dev/null; pgrep -f '(^|/)novadesk( |$)' 2>/dev/null); do
    c="$(readlink -f "/proc/$pid/exe" 2>/dev/null)" && [ -x "$c" ] && { echo "$c"; return; }
  done
  return 1
}

# Who the running novadesk (gateway / web) runs as, if it runs.
running_user() {
  local pid
  pid="$( { pgrep -x novadesk; pgrep -f '(^|/)novadesk (serve|web|daemon|tui|tray)'; } 2>/dev/null | head -1)"
  [ -n "$pid" ] && ps -o user= -p "$pid" 2>/dev/null | tr -d ' '
}

NOVADESK_BIN="$(find_novadesk)" || NOVADESK_BIN=""
RUN_AS="$(running_user || true)"

say "当前用户: $ME"
[ -n "$RUN_AS" ] && say "正在运行的 novadesk 属于用户: $RUN_AS" || say "没看到正在运行的 novadesk 进程"

if [ -z "$NOVADESK_BIN" ]; then
  echo
  echo "!! 没找到 novadesk 可执行文件。可以这样排查："
  echo "   1) 交互式登录后执行：  command -v novadesk"
  echo "   2) 看进程：            ps -eo user,pid,args | grep -i [m]agpie"
  echo "   找到路径后这样运行：   NOVADESK=/那个/路径/novadesk bash $0"
  exit 1
fi
say "novadesk: $NOVADESK_BIN ($("$NOVADESK_BIN" --version 2>/dev/null | head -1))"

if [ -n "$RUN_AS" ] && [ "$RUN_AS" != "$ME" ]; then
  echo
  echo "!! novadesk 是以用户 '$RUN_AS' 运行的，而你现在是 '$ME'。"
  echo "   插件要装进 '$RUN_AS' 的 ~/.config/novadesk 才会被它加载。请改用："
  ARG="${TGZ:+$(cd "$(dirname "$TGZ")" && pwd)/$(basename "$TGZ")}"
  echo "     sudo -iu $RUN_AS bash $SCRIPT_DIR/$(basename "$0") $ARG"
  echo "   （如果 $RUN_AS 是 root：  sudo -i bash $SCRIPT_DIR/$(basename "$0") $ARG ）"
  exit 1
fi

say "novadesk 数据目录："
"$NOVADESK_BIN" data 2>/dev/null | head -4 || true

if [ -n "$SRC_DIR" ]; then
  say "从仓库目录安装: $SRC_DIR"
else
  [ -n "$TGZ" ] && [ -f "$TGZ" ] || die "没找到插件包 $TGZ：请在仓库或上传目录里运行，或把 .tgz 路径作为第一个参数"
  say "插件包: $TGZ"
fi

if [ "${CHECK_ONLY:-}" = "1" ]; then
  say "CHECK_ONLY=1：检查完毕，未做任何改动。将会把插件解压到 $DEST 并执行 '$NOVADESK_BIN plugin add $DEST'"
  exit 0
fi

# ---- install ----------------------------------------------------------------
mkdir -p "$DEST" || die "无法创建 $DEST"
# a clean folder: no file of an older version left behind
find "$DEST" -mindepth 1 -maxdepth 1 -exec rm -rf {} + 2>/dev/null
if [ -n "$SRC_DIR" ]; then
  # the built plugin is committed (dist/): no Node build step on the server
  [ -f "$SRC_DIR/dist/plugin.js" ] && [ -f "$SRC_DIR/dist/ui/index.html" ] || die "仓库里没有构建好的 dist/：请拉取最新代码，或在仓库里运行 npm install && npm run build"
  for f in package.json README.md LICENSE dist page; do
    [ -e "$SRC_DIR/$f" ] && cp -R "$SRC_DIR/$f" "$DEST/"
  done
  say "已复制到 $DEST"
else
  tar -xzf "$TGZ" -C "$DEST" --strip-components=1 || die "解压失败"
  say "已解压到 $DEST"
fi

if "$NOVADESK_BIN" plugin list 2>/dev/null | grep -q "novadesk-key-usage"; then
  say "已装过旧版，先移除"
  "$NOVADESK_BIN" plugin rm novadesk-key-usage || true
fi
"$NOVADESK_BIN" plugin add "$DEST" || die "novadesk plugin add 失败（上面是它的报错）"
"$NOVADESK_BIN" plugin on novadesk-key-usage >/dev/null 2>&1 || true

# Tell the plugin where novadesk is: its host may run with a PATH without it.
OPTS="{\"port\":$PORT,\"novadesk\":\"$NOVADESK_BIN\",\"dir\":\"\",\"currency\":\"auto\",\"allowHosts\":\"\",\"trustProxy\":true}"
"$NOVADESK_BIN" plugin options novadesk-key-usage "$OPTS" >/dev/null 2>&1 && say "插件选项已设置: $OPTS" || say "（没能设置插件选项，可以稍后在 Plugins 页里设置 novadesk 路径）"

say "已安装的插件："
"$NOVADESK_BIN" plugin list 2>/dev/null | grep -i -E "key-usage|NAME" || "$NOVADESK_BIN" plugin list

# ---- check ------------------------------------------------------------------
say "等待插件服务 127.0.0.1:$PORT 启动…"
ok=""
for _ in $(seq 1 20); do
  if curl -fsS -m 2 "http://127.0.0.1:$PORT/healthz" 2>/dev/null; then ok=1; echo; break; fi
  sleep 1
done
if [ -n "$ok" ]; then
  say "插件服务已启动。打开 novadesk web，侧边栏「插件」下就有「Key 用量」。"
else
  say "插件服务还没响应。如果 novadesk 是用 daemon 运行的，请执行："
  echo "     $NOVADESK_BIN daemon restart"
  echo "   然后：curl http://127.0.0.1:$PORT/healthz"
  echo "   还不行的话，把这个命令的输出发给我：$NOVADESK_BIN log -n 60"
fi

say "数据源自检（novadesk usage today）："
"$NOVADESK_BIN" usage today 2>&1 | head -3
