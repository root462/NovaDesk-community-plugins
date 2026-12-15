#!/system/bin/sh
# ============================================================================
# scripts/git-android.sh — 在 Android(sdcardfs + proot) 上跑 git 的正确姿势
#
# ── 为什么需要这个包装 ──────────────────────────────────────────────
# 这个仓库在 /sdcard 上，而 /sdcard 是 FUSE/sdcardfs。**任何 `link()` 在
# sdcardfs 上都返回 ENOENT**（实测，v24.23.0 + Android 13/14）：
#
#   touch /sdcard/a          → OK
#   ln /sdcard/a /sdcard/b   → ln: failed to access '/sdcard/a': No such file or directory
#   node fs.linkSync(a, b)   → ENOENT
#
# git 写 loose object 用的是「写临时文件 → link() 到正式名 → unlink 临时文件」，
# 一旦 link() 失败就是：
#
#   error: unable to write file .git/objects/10/57c1093...: No such file or directory
#   fatal: failed to write object
#
# 于是一切会**写对象**的操作（commit / fetch / hash-object / merge / rebase）
# 在原生 git 下全废，只剩读操作能用。这就是本仓库历史上一直靠
# scripts/git-pull-api.mjs（走 GitHub REST API 自己拼对象）绕过远端对齐的原因。
#
# 而 proot 的 `--link2symlink` 参数把这个坑**放大**而不是修好：它把
# link() 换成「建符号链接」，符号链接在 sdcardfs 上同样落不下去，报错一模一样。
# 实测对照（同一个命令、同一个 rootfs）：
#
#   proot --link2symlink ... git hash-object -w README.md → RC=128 写失败
#   proot                ... git hash-object -w README.md → RC=0，对象落地
#
# 所以本脚本做的事就一件：**不带 --link2symlink** 进 proot 跑 git。
# （test-android.sh 保留 --link2symlink 是为了 npm/node 的依赖展开，那边不写 git 对象。）
#
# ── 用法 ──────────────────────────────────────────────────────────
#   su -c 'sh scripts/git-android.sh status'
#   su -c 'sh scripts/git-android.sh log --oneline -5'
#   su -c 'sh scripts/git-android.sh add -A && sh scripts/git-android.sh commit -m "msg"'
#   su -c 'sh scripts/git-android.sh push origin main'
#
# 必须 root：普通 app 身份下 SELinux 挡住 rootfs 二进制的 execve。
#
# ── 可覆盖的环境变量 ──────────────────────────────────────────────
#   OPERIT_FILES  默认为 Operit 的 files 目录
#   POXIAN_ROOT   默认为本脚本所在仓库根(sdcard 路径)
#   GIT_SAFE      传 1 时自动带 -c safe.directory（本脚本默认就带）
# ============================================================================
set -u

SELF_DIR=$(cd "$(dirname "$0")" && pwd)
REPO=${POXIAN_ROOT:-$(cd "$SELF_DIR/.." && pwd)}
FILES=${OPERIT_FILES:-/data/data/com.ai.assistance.operit.kong/files}
PROOT=$FILES/usr/bin/proot
ROOTFS=$FILES/usr/var/lib/proot-distro/installed-rootfs/ubuntu
TMPD=$FILES/tmp

if [ ! -x "$PROOT" ]; then
  echo "x 找不到 proot: $PROOT" >&2
  exit 1
fi
if [ ! -d "$ROOTFS" ]; then
  echo "x 找不到 rootfs: $ROOTFS" >&2
  exit 1
fi
mkdir -p "$TMPD" 2>/dev/null

# sdcard 上 root 与 app 属主不一致，git 会以 dubious ownership 直接拒跑。
# 两种路径写法都登记：同一目录经 /sdcard 与 /storage/emulated/0 进入时
# git 看到的是不同的字面路径，只写一条会漏。
SAFE1="-c"
SAFE2="safe.directory=$REPO"
SDCARD_REPO=/sdcard/M/poxian

# 仓库在容器内的挂载点。/repo 是约定名，test-android.sh 也用同一个。
# 注意：**不带 --link2symlink**，这是本脚本存在的全部理由。
#
# 不能写成 bash -c "git $*"：参数一旦带空格（如 -m "a b"）就会被二次拆词。
# 直接把 git 作为 env 的被执行命令，并用 "$@" 原样透传。
LD_LIBRARY_PATH= TMPDIR="$TMPD" PROOT_TMP_DIR="$TMPD" \
"$PROOT" -0 -r "$ROOTFS" \
  -b /dev -b /proc -b /sys \
  -b "$REPO:/repo" \
  -w /repo \
  /usr/bin/env -i \
    HOME=/root \
    PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
    TERM=xterm LANG=C.UTF-8 \
    /usr/bin/git "$SAFE1" "$SAFE2" -c "safe.directory=$SDCARD_REPO" "$@"

RC=$?
exit $RC