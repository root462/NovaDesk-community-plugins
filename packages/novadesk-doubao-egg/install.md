<!-- SPDX-FileCopyrightText: 2026 novadesk-doubao-egg contributors -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# 安装与迁移

## 一、安装到 NovaDesk

```sh
novadesk plugin add github:ksmord/novadesk-doubao-egg
```

或本地目录安装：

```sh
novadesk plugin add /storage/emulated/0/M/novadesk-doubao-egg
```

安装后在 NovaDesk 供应商列表里会出现 **Doubao Work Egg**。

## 二、首次使用

1. 在 NovaDesk 供应商列表添加 **Doubao Work Egg**。供应商页只挂 provider，**没有账号添加入口，也不需要填 Key**（`auth.methods` 为 `keyless`）。
2. 打开插件面板 **`http://127.0.0.1:43862`**（或 NovaDesk 侧栏「豆包 Egg」），在「账号」页添加账号：浏览器登录、粘贴 Cookie，或导入 `doubao-accounts-*.json`。
3. 账号加好后回到 NovaDesk 正常调用；只有绕开 NovaDesk 直连 `http://127.0.0.1:43861/v1` 时，才在面板「密钥」页签一把 `sk-de-` Key 放进 `Authorization`。

## 三、从旧版数据结构迁移

### 3.1 旧 Key 前缀

旧库里若残留 `/path/to/old/data` 下的 `sk-dw-` 前缀 Key，运行迁移脚本改成 `sk-de-`：

```sh
node scripts/migrate-keys.mjs --data-dir "/path/to/old/data" --dry-run
node scripts/migrate-keys.mjs --data-dir "/path/to/old/data"
```

脚本幂等，可重复执行；`--dry-run` 只打印变更清单不落盘。

### 3.2 账号数据迁移

账号数据存在 `dataDir` 下的加密库里。**把旧 `dataDir` 指给新插件即可，但必须放在应用私有目录，不能放 `/sdcard`**：

- 默认 `dataDir` 为 `~/.config/novadesk/doubaoegg`（`os.homedir()` 下），落在应用私有区
- 若在 `package.json` 的 `novadesk.options.dataDir` 手动指定，**切勿填 `/sdcard` 或 `/storage/emulated/...`**：Android FUSE 无法设私有权限，`store.mjs` 的 `assertPrivate` 二次启动会失败。插件会显式拒绝这类路径并报错提示
- `native/store.mjs` 的 `FORMAT='doubao-work-vault/v1'` 保持不变，旧库能直接解密
- 账号记录里的 `provider:'doubaowork'` 由 `native/services.mjs` 兼容读取（同时接受 `doubaoegg` 与 `doubaowork`）
- `native/migration.mjs` 从旧 OpenCode 库导入时仍按 `provider='doubaowork'` 匹配历史数据

在 `package.json` 的 `novadesk.options.dataDir` 里填旧数据目录绝对路径即可。

### 3.3 云端反代

外部反代鉴权头为 `x-doubao-egg-token`。
若你配了外部反代，需同步改这个请求头名。

## 四、验证

```sh
node --check index.mjs
node --test --test-isolation=none test/*.test.mjs
node test/smoke-plugin.test.mjs
```

冒烟测试会真起内嵌网关、真发 HTTP 请求，验证 `/v1/models` 200、错误 Key 401、带 origin 头 403、loader 剥离后 200。

## 五、常见问题

| 现象 | 原因 | 处理 |
|---|---|---|
| 供应商显示「未登录」 | 面板里还没有可用账号 | 打开 `http://127.0.0.1:43862` 的「账号」页添加账号 |
| 请求 401 `invalid_api_key` | Key 不是本网关签发的 | 用面板重新签发 `sk-de-` Key |
| 请求 403 | 请求带了 `origin` 头 | 走插件 `loader.fetch` 会自动剥离；直连网关需自行去掉 |
| 端口被占 | 43861/43862 冲突 | 插件自动 +1 探测，也可在 options 里改 `modelPort`/`panelPort` |
| 旧 Key 失效 | 前缀已改为 `sk-de-` | 跑 `scripts/migrate-keys.mjs` |