#!/system/bin/sh
# ============================================================================
# scripts/test-android.sh — 在 Android(Operit/KernelSU root) 上跑 poxian 全量测试
#
# 为什么需要这个脚本：
#   1. 普通 app 身份下 SELinux 挡 rootfs 二进制的 execve，必须 root。
#   2. 必须走 proot 才能拿到完整 Ubuntu userland(glibc/动态库)。
#   3. 本版 node(v24) 的 `node --test <dir>` 会把目录当入口模块报
#      "Cannot find module '/repo/test'"，所以必须用 shell 展开的 glob
#      `test/*.test.mjs`，让它拿到具体文件列表。
#
# 用法（需 root）：
#   su -c 'sh scripts/test-android.sh'
#   su -c 'sh scripts/test-android.sh --quick'   # 只跑 cases.json 快照
#
# 可覆盖的环境变量：
#   OPERIT_FILES  默认为 Operit 的 files 目录
#   POXIAN_ROOT   默认为本脚本所在仓库根(sdcard 路径)
# ============================================================================
set -u

# --- 定位仓库根（脚本在 <root>/scripts/ 下） ---
SELF_DIR=$(cd "$(dirname "$0")" && pwd)
REPO=${POXIAN_ROOT:-$(cd "$SELF_DIR/.." && pwd)}

# --- 定位 Operit 运行时 ---
FILES=${OPERIT_FILES:-/data/data/com.ai.assistance.operit.kong/files}
PROOT=$FILES/usr/bin/proot
ROOTFS=$FILES/usr/var/lib/proot-distro/installed-rootfs/ubuntu
TMPD=$FILES/tmp

if [ ! -x "$PROOT" ]; then
  echo "✗ 找不到 proot: $PROOT" >&2
  exit 1
fi
if [ ! -d "$ROOTFS" ]; then
  echo "✗ 找不到 rootfs: $ROOTFS" >&2
  exit 1
fi
mkdir -p "$TMPD" 2>/dev/null

# --- 组装 proot 调用：把仓库挂到容器内 /repo ---
# 注意：这里带 --link2symlink 是**故意的** —— npm/node 展开依赖需要它。
# 但它会把 link() 换成符号链接，在 sdcardfs 上必失败，所以**绝不能用这个脚本跑 git**。
# 要跑 git（commit / fetch / hash-object）请用 scripts/git-android.sh，
# 那边不带 --link2symlink。两个用途分离，别合并。
run_in_proot() {
  LD_LIBRARY_PATH= TMPDIR="$TMPD" PROOT_TMP_DIR="$TMPD" \
  "$PROOT" -0 -r "$ROOTFS" --link2symlink \
    -b /dev -b /proc -b /sys \
    -b "$REPO:/repo" \
    -w /repo \
    /usr/bin/env -i \
      HOME=/root \
      PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
      TERM=xterm LANG=C.UTF-8 \
      /bin/bash -c "$1"
}

QUICK=0
[ "${1:-}" = "--quick" ] && QUICK=1

RC=0

echo "▸ repo   = $REPO"
echo "▸ rootfs = $ROOTFS"
echo

echo "=== [1/2] cases.json 快照回归 (poxian.test.mjs) ==="
run_in_proot 'node poxian.test.mjs' || RC=1
echo

if [ "$QUICK" -eq 0 ]; then
  echo "=== [2/2] 单元测试 (test/*.test.mjs) ==="
  # 注意：必须用 glob，不能传目录；见文件头说明。
  run_in_proot 'node --test test/*.test.mjs' || RC=1
  echo
fi

if [ "$RC" -eq 0 ]; then
  echo "✓ 全部通过"
else
  echo "✗ 有失败，见上方输出" >&2
fi
exit "$RC"