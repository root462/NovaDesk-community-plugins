# 安装与配置 NovaDesk 路由线路图

目标是在用户平时打开的 NovaDesk Web 里看到最新配置。密钥、登录链接、完整配置和快照留在本机，不要贴到对话中。

## 安装插件

**1.0.0 起需要迁移密钥。** 从 0.x 升级前，按[配置本机快照](#配置本机快照)准备密钥文件并移除旧环境变量。手动采集也使用同一文件。保留网关地址、原数据卷、插件选项及 `schemaVersion: 1` 快照。没有有效密钥文件时仍能打开已有快照和示例，刷新与自定义日期查询会失败。

### 首次安装

1. 登录 NovaDesk Web 管理后台，打开 **插件 → 发现**，搜索 `novadesk-routing-map`。如果先显示其他 npm 包，等「正在 GitHub 上查找」结束。
2. 核对包名、作者 `ren2019` 和[项目仓库](https://github.com/ren2019/novadesk-routing-map)，点一次 **安装**。「未审核」表示该条目尚未通过社区审核。
3. 显示「正在下载 Bun」或「正在安装」时，等按钮结束。到 **插件 → 已安装** 查看 Routing Map 的实际版本，再从侧栏打开 **路由线路图**，按[快照说明](#让用户看到自己的配置)核对数据。

该条目的 **安装** 按钮会安装 npm 的正式版（`latest`）。卡片可能仍显示预览版。已有旧版请看[升级或切换来源](#升级或切换来源)。指定版本时，在包名后加完整版本号，例如 `novadesk-routing-map@1.0.0`。预览版发布到 `next`，试用时从 [GitHub Releases](https://github.com/ren2019/novadesk-routing-map/releases) 选定预览版的完整版本号。

若「发现」提示无法连接 GitHub，先点 **重试**。仍搜不到正确条目时，确认尚未登记后，可在目标环境从公共 npm 安装。

```sh
novadesk plugin add npm:novadesk-routing-map
```

指定 GitHub 来源时，改用 `novadesk plugin add github:ren2019/novadesk-routing-map`。选择一种方式即可。命令执行后在[目标实例](#找到目标实例)复查登记与加载。核对各一条后，按[快照说明](#让用户看到自己的配置)打开页面。

如需离线准备插件，可在能访问 npm 的机器上用 `npm pack novadesk-routing-map@latest --ignore-scripts` 取得公开包，再按[本地安装](#从本地安装)操作。目标环境仍需准备 Bun 和 Python。

### 找到目标实例

用命令安装或排查前，先将用户常用的 Web 地址与进程、端口和配置目录对上。地址只需协议、主机、端口和必要的路径。反向代理后有多个实例时，核对转发目标。无法唯一确定时，先请用户指明实例。

主机上找不到 `novadesk` 时，先查 Docker。插件列表原始 JSON 可能含凭据。以下命令用主机上的 `jq` 只显示来源，请勿分享原始输出。检查插件时，NovaDesk 可能会下载运行插件所需的 Bun。

```sh
docker ps --format '{{.Names}}  {{.Image}}  {{.Ports}}'
container='替换为目标容器名'
docker inspect --format '{{range .Mounts}}{{println .Destination .Type}}{{end}}' "$container"
docker exec "$container" novadesk version
docker exec "$container" novadesk plugin list --json | jq 'if type == "array" then map(.spec) else {plugins:[.plugins[]?.spec],loaded:[.loaded[]?.spec]} end'
```

后文的 `novadesk` 命令都在运行 Web 的账户、配置目录和环境中执行。

- Docker 部署用 `docker exec "$container" novadesk …`，也可以在终端用 `docker exec -it "$container" sh` 进入容器。官方镜像 v0.1.6199 默认把配置和数据放在 `/config` 下。重建前确认挂载的是原来的卷，自定义目录和本地插件路径也要持久化。
- 原生部署省去前面的 `docker exec "$container"`，保留过滤管道。

### 判断是否需要安装

在 v0.1.6199 中，空列表可显示为 `[]`。有插件时，对照 `plugins`（已登记）和 `loaded`（已加载）中的 `spec`。留意 npm 包名、`github:ren2019/novadesk-routing-map` 和本地目录三种来源。本地目录用其中的 `package.json` 确认包名。

| 检查结果 | 操作 |
| --- | --- |
| 没有路由图登记，也没有侧栏入口 | 按[首次安装](#首次安装)操作。 |
| 已登记，`loaded` 为空或没有对应项 | 按[安装报错后怎样重试](#安装报错后怎样重试)处理原登记。 |
| 已加载且侧栏只有一个入口 | 核对来源和实际文件。与目标一致就保留，不一致按下方升级。 |
| 侧栏和列表对不上，或有多条登记 | 复查实例、账户和配置目录，确认要保留的来源后再操作。 |

### 升级或切换来源

1. 记下旧 `spec`、实际版本和来源。确定目标版本，保留用户指定的版本约束。在有 npm 的机器上可用 `npm view novadesk-routing-map@latest version dist.integrity` 查询默认版本及校验值。
2. 核实实际内容。官方镜像中 npm 或 GitHub 安装可查看 `/config/novadesk/plugins/bun.lock` 的对应条目和 `/config/novadesk/plugins/node_modules/novadesk-routing-map/package.json`。GitHub 核对解析到的提交，npm 核对锁定版本和完整性值。遇到同版本不同构建或来源不明，将目标包单独解压，逐文件比较清单、页面、服务和采集器。发现本地改动先确认是否保留。
3. 替换前保留可恢复的旧包或固定提交、插件登记与选项，以及[快照目录](#读取的数据和保存位置)。按部署方式备份。共享实例如需停服冷备或重建，先说明影响范围、预计中断时间和回退办法，取得授权再动手。持久配置应写入部署使用的卷或配置文件。
4. 按目标选择一种升级方式。v0.1.6199 的 `novadesk plugin update` 会更新所有插件。

   - **从 npm 更新到最新版。** 仅在允许跟随 `latest` 时使用。在 **插件 → 已安装** 找到 Routing Map，核对可用版本，点该行的 **更新**，然后执行第 5 步。NovaDesk Web v0.1.6199 的单项更新会把固定版本改成 `novadesk-routing-map@latest`。登记来源和自动更新开关是两项设置。
   - **固定版本或切换来源。** 只替换确认过的那条登记。下面以从 GitHub 预览版切到 npm 正式版为例。移除时使用列表中的完整旧 `spec`（例如 `novadesk-routing-map@latest`），添加时指定目标版本。

   ```sh
   novadesk plugin rm 'github:ren2019/novadesk-routing-map#v0.2.0-preview.4'
   novadesk plugin list --json | jq 'if type == "array" then map(.spec) else {plugins:[.plugins[]?.spec],loaded:[.loaded[]?.spec]} end'
   ```

   确认旧登记已消失，再添加目标版本。

   ```sh
   novadesk plugin add novadesk-routing-map@1.0.0
   novadesk plugin list --json | jq 'if type == "array" then map(.spec) else {plugins:[.plugins[]?.spec],loaded:[.loaded[]?.spec]} end'
   ```

5. 复查登记和加载各一条，按第 2 步核对新版本和来源。若移除过旧登记，打开页面前先从备份恢复插件选项，例如自定义服务端口。确认服务状态后打开页面，核对旧快照与采集时间，再按[验收步骤](#让用户看到自己的配置)刷新并重开。

升级失败时先检查登记状态，按需移除本次新增的条目，恢复原版本、选项和服务状态。若原登记为 `@latest`，回退时用备份或升级前记录的确切版本，以免再次装到新版。回退到 `0.2.0-preview.4` 时，还要在 NovaDesk Web 的启动环境中恢复原 `NOVADESK_ROUTING_MAP_ACCESS_KEY`。让 Web 服务加载旧环境变量后，再打开页面并用原访问密钥解锁。仅在快照损坏或丢失时恢复私有备份。不要清空整个插件目录。

### 安装报错后怎样重试

显示「正在下载 Bun」或「正在安装」时，等当前操作完成。报错或侧栏没有入口时，打开 **插件 → 已安装** 查看 Routing Map。命令行报错后也要按[目标实例](#找到目标实例)中的命令复查登记和加载。

- **已登记且已加载。** 重新打开侧栏的 **路由线路图**，按[快照说明](#让用户看到自己的配置)刷新并核对。
- **已登记但未加载。** 请管理员检查插件是否已停用，以及 Bun 下载和插件加载的报错。看到 `Bun runtime not ready` 时，检查宿主到 Bun 下载地址的网络、存储空间和写权限。恢复后先重新打开管理后台。仍未加载时请管理员用原来的完整 `spec` 重试，避免改用另一来源。
- **尚未登记。** 恢复宿主联网。若仍提示无法读取社区插件列表，等约一分钟再刷新 NovaDesk Web。到 **插件 → 发现** 确认作者和包名后点一次 **安装**。仍失败时，给管理员提供脱敏报错及 **已安装** 的状态。

页面提示缺少网关地址或专用管理 Key 时，按[服务端配置](#配置本机快照)处理。

### 从本地安装

使用用户提供的源码或发行包。检查根目录的 `package.json`，确认包名为 `novadesk-routing-map`，页面入口为 `page/index.html`。

如果拿到的是源码，在仓库根目录运行 `npm pack`。这一步需要 npm 和 Python 3.10 或更新版本。已有 `.tgz` 包可直接解压。

展开 [README 安装部分](README.md#安装)中的「本地安装与卸载」，按说明安装并核对路由图。

## 让用户看到自己的配置

确认用户已授权读取目标网关。优先使用已有的专用管理 Key。缺少授权时，请用户在本机授予权限。需要创建管理 Key、更改服务配置或重启共享服务时，先说明影响并取得授权。保留现有路由、供应商和其他插件配置。

要定期查看配置，可启用本机快照。只需查看一次，也可生成 JSON 后在页面打开。

**验收时，先确认侧栏只有一个路由线路图入口。** 在已登录的管理后台打开插件。没有本机快照时会自动采集一次。选择 **刷新**，看到 **路由线路图已刷新** 后，点 **更新于** 核对完整时间和时区，再核对一把熟悉的 Key。关闭页面再打开，无需输入密钥，核对刚才的时间和名称。手动导入时重新打开同一份新采集的文件。空实例应提示没有已配置的节点。示例图或刷新失败后保留的旧图都不能证明已读到最新配置。

告诉用户以后从哪里打开和刷新。如果无法操作浏览器，给出侧栏入口和上述核对步骤，说明页面尚未验证。

两种方式都要求采集端能访问 NovaDesk 网关，并使用 Python 3.10 或更新版本。页面快照服务还需要在 Linux 或 macOS 上运行的 NovaDesk Web 和 Bun 插件宿主。

### 配置本机快照

**管理 Key 的权限。** NovaDesk 的管理 Key 可以增删供应商、账号和网关 Key。采集器只发 GET 请求。请在「网关」中创建或选用专用 Key，在高级选项中仅允许本机管理，或运行 `novadesk gateway-key admin <id> local`。不要复用 Web 登录密钥或插件的 `routingMapSecret`。同一系统账户下的其他进程仍可能读到文件。

1. 在 NovaDesk Web 启动环境设置 `NOVADESK_ROUTING_MAP_GATEWAY_URL`，例如 `http://127.0.0.1:3425`。HTTP 仅用于回环地址，其他地址使用可信证书的 HTTPS。Docker 部署请在容器内以运行 Web 的账户操作，并保留数据卷。
2. 在该账户的 `$XDG_DATA_HOME/novadesk/routing-map/` 目录创建 `admin.key`。未设置 `XDG_DATA_HOME` 时使用 `~/.local/share` 作为数据根目录。目录权限为 `0700`，文件权限为 `0600`，两者都须归运行账户所有。备份整个目录会包含管理 Key，分享时只导出检查过的快照。只写一行密钥。不要使用链接。以下命令从终端隐藏输入，文件已存在时会停止，避免覆盖。

   ```sh
   python3 -c '
   import getpass, os, pathlib, stat, warnings
   warnings.simplefilter("error", getpass.GetPassWarning)
   os.umask(0o077)
   root = pathlib.Path(os.environ.get("XDG_DATA_HOME") or pathlib.Path.home() / ".local/share")
   folder = root / "novadesk/routing-map"
   if not folder.is_absolute():
       raise SystemExit("XDG_DATA_HOME must be absolute")
   folder.mkdir(mode=0o700, parents=True, exist_ok=True)
   info = folder.lstat()
   if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.geteuid() or stat.S_IMODE(info.st_mode) != 0o700:
       raise SystemExit("Check directory ownership and mode 0700")
   key = getpass.getpass("NovaDesk admin key: ")
   if not key or len(key) > 4095 or not all(33 <= ord(c) <= 126 for c in key):
       raise SystemExit("Invalid key")
   with (folder / "admin.key").open("x") as out:
       print(key, file=out)
   '
   ```

3. 从启动配置、容器环境和相关环境文件中移除 `NOVADESK_ROUTING_MAP_ADMIN_KEY`。旧值可能已被宿主启动的插件或代理继承，建议换新 Key 并在验证后撤销旧 Key。先备份旧包和配置，再在维护窗口升级并重启 Web。Docker 需按更新后的配置重建容器，保留原卷。只更新密钥文件时，下次采集会重新读取。
4. 登录管理后台，确认侧栏只有一个入口，打开旧快照并核对采集时间。刷新，检查时间更新和内容，再重开页面。删除快照不会删除密钥文件。卸载时如不再使用，请撤销专用 Key 并移除该文件。

如需回退，恢复备份的旧包及其插件选项。0.x 无法使用密钥文件，可先用旧快照查看。旧版在线采集依赖旧环境变量，恢复它会重新引入凭据继承风险。

**权限范围。** 完整图供该实例的管理后台使用。只持有普通或只读网关 Key、登录个人页均不能打开完整图。每个实例使用各自的插件配置和数据目录，网关地址与专用管理 Key 必须指向该实例。不要跨实例复制选项或共享快照卷。若改接另一网关，先隔离原有快照。网关管理 Key 始终留在服务端。

首次打开时自动生成随机凭据，保存在 NovaDesk 的插件选项 `routingMapSecret` 中。升级保留原有快照，插件已停用 `NOVADESK_ROUTING_MAP_ACCESS_KEY`。NovaDesk Web 代理本机页面服务，默认监听 `127.0.0.1:18765`。读取、刷新和删除时，页面通过已登录的管理后台取用插件凭据，每次只提交一次性签名。旧链接和已使用的签名都不能单独打开快照。

**凭据保护。** 退出后台后，页面无法再次取用凭据，下一次检查登录状态时会隐藏本机图。之前有意复制的完整插件凭据仍能生成新签名，直到更换。保护插件配置、原始列表和备份。如果泄露，请在获准的维护窗口备份配置、停止宿主，仅移除该插件的 `routingMapSecret` 选项，保留其他设置。重启后从管理后台重新打开以生成新凭据，核对读取与刷新。

查看本实例保存的图时，选择 **更多 → 设置 → 删除服务器上的快照**，确认后当前图会消失。删除只影响插件保存的副本，不影响 NovaDesk 配置、历史用量或手动导入的文件。下次打开插件时会再次尝试自动采集。

### 手动导入快照

按[配置本机快照](#配置本机快照)为运行命令的账户准备 `admin.key`。在解压后的 `package` 目录运行以下命令，将示例地址和端口改成采集器实际访问的网关地址。请把输出放在用户的私有目录，避免覆盖已有快照。

```sh
snapshot_dir=$(mktemp -d) || exit 1
python3 generator/collect_routing_map.py --gateway-url http://127.0.0.1:3425 > "$snapshot_dir/routing-snapshot.json" &&
    printf '%s\n' "$snapshot_dir/routing-snapshot.json"
```

采集成功后，在 **路由线路图** 中选择 **更多 → 打开快照**，再选 `routing-snapshot.json`。导入的数据保留在当前页面内存中。选择 **返回本实例** 可查看原先保存的图。没有已保存的图时，选 **退出预览** 返回引导页。命令生成的 JSON 由你保管和删除。

已验证页面能打开 0.2.0-preview.3 采集器生成的 `schemaVersion: 1` 示例快照。缺少供应商状态或计费信息时仍可看图。当 `snapshot.usage` 为 `{}` 时，页面提示用量暂不可用。缺少 `usage`、`details` 或 `groups` 时，页面会拒绝导入并保留上一次的图。

采集器向标准输出写入 JSON。`schemaVersion` 是格式版本，`source` 记录来源、宿主版本、时区和采集时间，`capabilities` 标明各项数据是否可用，`snapshot` 包含路由图数据。

| CLI `status` | 退出码 | 含义 |
| --- | --- | --- |
| `ok` | 0 | 已读取路由配置。 |
| `empty` | 0 | 网关已连接，路由配置为空。 |
| `unconfigured` | 2 | 缺少可用的网关地址或管理 Key。 |
| `unauthorized` | 3 | NovaDesk 拒绝采集器的凭据。 |
| `unavailable` | 4 | 无法连接，或关键接口未返回可用数据。 |

### 根据页面提示排查

| 页面提示 | 下一步 |
| --- | --- |
| 请重新登录 NovaDesk Web 并打开路由线路图。 | 使用管理后台会话重新打开。仍失败时检查插件选项是否可读写、凭据是否损坏。 |
| 提示在服务端配置网关地址和专用管理 Key。 | 按[服务端配置说明](#配置本机快照)设置网关地址和密钥文件，使 Web 服务加载后，从侧栏重新打开 **路由线路图**，再点 **刷新**。 |
| 无法采集快照。 | 在 NovaDesk Web 的运行环境中检查网关连接、Python 3.10 或更新版本，以及数据目录（0700）和密钥文件（0600）的权限。排除故障后点 **刷新**。 |
| 连线图加载失败或刷新失败，请重试或检查插件服务。 | 点 **刷新**。仍失败时检查路由图插件服务是否已加载。 |
| NovaDesk 拒绝了采集器使用的凭据。 | 核对网关地址、`admin.key` 和本机管理权限。 |
| 当前没有可显示的路由图。 | 首次在已登录的管理后台打开插件。没有本机快照时会自动采集一次。选择 **刷新**、**更多 → 打开快照** 或 **查看示例**。 |
| 此配置中没有可显示的 Key、路由组、供应商或模型。 | 网关已连接。检查目标实例的路由配置。 |
| 此连线图已超过 24 小时。 | 重新采集或打开较新的文件。 |
| 无法将此文件作为路由线路图快照打开。 | 选择采集器输出的 JSON 文件。原始示例 `examples/demo.json` 仅用于生成演示数据。 |

## 读取的数据和保存位置

采集器只向网关发送 GET 请求。插件对 NovaDesk 配置和用量是只读的。刷新和删除操作只改动插件快照。NovaDesk 的读取处理器可能自行迁移旧版 LAN Key 或维护账号目录。

| NovaDesk 接口 | 快照保留的数据 |
| --- | --- |
| `GET /v1/novadesk/admin/routing-groups` | 路由组、自动组、成员、规则、模型目录及网关时区。 |
| `GET /v1/novadesk/admin/gateway-keys` | Key 显示名称、授权关系、父级关系及账号组限制。 |
| `GET /v1/novadesk/admin/providers` | 供应商及模型元数据。 |
| `GET /v1/novadesk/quotas?kept=1&holds=0` | NovaDesk 缓存的额度。 |
| `GET /v1/novadesk/usage?period=…` | Key 和模型的历史调用量和 Token 量。 |
| `GET /` | 网关报告的 NovaDesk 版本。 |

快照保留经过筛选的字段，排除网关管理凭据、原始 Key、账号邮件、请求正文和上游原始响应。真实快照仍会保留自定义名称、备注和规则。分享快照或截图前，检查这些字段是否包含私有信息。

服务把快照保存到 `$XDG_DATA_HOME/novadesk/routing-map/routing-snapshot.json`。`XDG_DATA_HOME` 未设置时使用 `~/.local/share`。快照目录权限为 `0700`，文件权限为 `0600`。采集和校验成功后才替换旧快照。刷新失败时保留上次成功保存的快照。

采集器读取今天、近 7 天和近 30 天的 Key 和模型用量。页面默认显示近 7 天的 Token 量。额度或用量缺失时，仍可查看配置。受限的 Key 可能只能读取部分汇总。路由组用量只在示例中提供。采集器不提供逐请求路径和全局识图设置。

点时段选择旁的 **统计时区** 可查看快照记录的时区。从 NovaDesk 采集时，快照会记录网关报告的时区。插件直接使用 NovaDesk 网关返回的历史用量。若 NovaDesk 单独设置了时区或每日起始时间，统计日的边界可能与网关系统的午夜不同。

查看本实例保存的路由图时，点 **自定义日期**，选择开始和结束日期并应用。网关按其统计时区计算，包含起止两天。页面临时显示网关当前的路由配置和所选日期的用量。切换回预置时段可返回已保存的图。示例和导入的快照使用文件中已有的预置用量。

「更新于」和节点详情中的时间默认跟随浏览器。NovaDesk Web v0.1.6199 的[内嵌插件](https://github.com/yetone/novadesk/blob/v0.1.6199/internal/gui/assets/tzshim.js#L1-L11)不会继承主页面单独设置的时区。要改用其他时区，打开 **更多 → 设置**，输入 IANA 时区名称（如 `Asia/Shanghai`），点 **应用**。这只改变时间显示，不会重新统计用量。点 **使用自动时区** 可恢复浏览器时区。

网关管理权限和可用接口见 [NovaDesk v0.1.6199 管理 API](https://github.com/yetone/novadesk/blob/v0.1.6199/docs/reference.md#management-api)。

## 更新示例和检查发行包

修改示例后，在源码目录运行以下命令。

```sh
npm run build
npm test
npm pack
```

打包时会校验内置示例与 [`examples/demo.json`](examples/demo.json) 一致。包内包含代码、合成示例和 README 中的截图。打包清单排除真实快照、私有配置和本地生成的 `map.html`。

可用 `python3 generator/collect_routing_map.py --demo` 离线生成可导入的合成快照。
