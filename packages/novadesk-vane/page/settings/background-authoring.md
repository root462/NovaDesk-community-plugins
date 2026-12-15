# Vane 看板背景制作规范

从 [可导入的方案模板](background-template.vane.json) 复制一份 `vane-appearance` v1 JSON，替换稳定 `id`、显示名称和 SVG 原件。可在「设置 → 外观方案 → 新增 → 选择文件」试用。[方案格式定义](appearance.schema.json)

## 画什么，交给谁播放

`effect.svg` 存放深色或两种主题共用的 SVG，`effect.lightSvg` 可提供浅色版本。两版使用相同的 `viewBox`、构图和视觉中心。为亮色单独选择暗缘或有色光晕，避免白光融入浅底。原件四周留出渐隐空间，画布透明。内嵌透出 NovaDesk 的底色，副屏底色由该场景的常规设置决定。命令参考页沿用设置页主题。

在新模板中，提供静态图形，由 `effect.response` 指定 `movement`、`speedWeight`、`maxSpeed`。`drift` 使整张图沿两轴小幅漂移，`orbit` 绕图心旋转。看板以固定相位绘制系统减少动态时的画面。作者应检查任意相位下的裁切和明暗。图库默认静帧，一次仅播放正在悬停的一张；详情预览以参考速度演示，看板按实际状态播放。

受控图片按静帧解码，内部 SMIL 与 CSS 动画停用。需要每根丝线扭转、每颗星独立闪烁等局部运动时，需提供能按看板时间采样的专门渲染器。内置霞纹和星空使用这种方式。旧版仅含 `effect.svg` 的文件仍走原有图片播放路径，导入兼容不代表其内部动画已经接入公共时钟。

## 状态、亮度与速度

| 看板状态 | 状态键 | 基准速度倍率 | 背景亮度权重 | 视觉意图 |
| --- | --- | ---: | ---: | --- |
| 空窗口 | `empty` | 0.22 | 0.62 | 保留微弱环境运动，等待请求 |
| 有记录、无活动请求 | `idle` | 0.34 | 0.73 | 缓慢呼吸，保留拓扑 |
| 发出、等待首内容 | `sending` | 0.64 | 0.89 | 从当前速度逐渐加快 |
| 回传 | `responding` | 1.00 为参考 | 1.00 | 根据可见回传的输出速度调节 |
| 历史窗口 | `history` | 0.21 | 0.56 | 降速，让记录优先 |
| 实时断开 | `offline` | 0.13 | 0.44 | 进入最安静、最暗的状态 |
| 回放 | `replay` | 0.54 | 0.84 | 使用回放节奏，保留原始事件时间 |

优先级依次为回放、断开、历史、回传、发出、空窗口或空闲。同一画面多个模型同时回传时，从已接通且在当前关注范围内的回传链路取最高有效 tok/s。各链路仍保留各自的读数与光点。到达、等待首内容、429、改道、换席、成功、失败、取消、跟踪丢失由节点和链路呈现。个别请求结束时，如其他请求仍在回传，背景继续响应回传。

52 tok/s 为参考。已测速时 `R = clamp(tok/s ÷ 52, 0.45, 2)`，有回传但缺速度时 `R = 2/3`。回传目标倍率为 `1 + speedWeight × (R − 1)`，其他状态取表中基准。再乘用户动画倍率 `settings.motionScale`，最后以 `maxSpeed` 封顶。`speedWeight` 范围为 0–1，`maxSpeed` 大于 0 且不超过 4。示例权重 0.6、上限 1.5、用户倍率 1，在 26、52、104 tok/s 时目标分别为 0.70、1.00、1.50。星空采用权重 0.5、上限 1.5；其他内置背景采用权重 1、上限 2。

速度采用 440 ms 时间常数，从当前速度指数趋近新目标，积分得到连续相位。一圈参考时间为 12 秒。亮度同样从当前值趋近状态权重，叠加用户选择的背景亮度、柔和档与作品自身的透明度。状态变化和连续改速期间不重建随机星点、路径或相位。深浅色切换沿用当前时间位置。

## 发布前逐项检查

- 按实际发光范围设置 SVG `filter` 的区域，给模糊边缘留足空间。大面积柔光可先试用径向渐变。多级模糊、湍流和位移组合用预期的最大副屏尺寸及设备像素比实测。相同文件在图库缩略图与全屏播放时的内存开销可能相差很大。
- 在副屏持续播放、打开图库、切换多个方案再返回。检查画面中仅选中效果播放，关闭图库后释放预览画布。对包含独立动画的旧文件，另在零请求时观察局部图形是否持续运动。
- 用透明内嵌与有底色副屏分别检查深浅两套，在横屏及竖屏观察标签、节点、线条和画布四边。
- 从空闲进入发出、回传，连续切换 26 → 104 → 52 tok/s，未完成过渡时再改速。检查无跳帧复位，缺速或并发不会把背景倍率相加。
- 回传中断开，再进入历史、回放并返回实时。检查旧轨迹与显示数据，确认动画倍率只改变视觉时间。
- 暂停和隐藏时冻结相位，恢复时接着走；系统减少动态允许静态状态更新。关闭背景光时隐藏背景，节点数据仍可读。
- 同一方案在选择器、详情、看板验证两套配色。导出完整方案、重导并回退修订，读回浅色原件、运动方式、权重和上限。旧文件缺省时检查兼容路径。

## 通过 NovaDesk CLI 配置

运行 `novadesk tools` 核对安装实例暴露的工具名。`appearance_schema` 提供字段定义、制作规范和可导入的示例。模板用渐变和一条曲线描述双主题原件，由看板移动整张图。`appearance_save` 的预检可核对合并后的配置。省略 `lightSvg` 时，两种主题共用 `svg`。

```sh
novadesk tools
novadesk tool novadesk-vane_appearance_schema
novadesk tool novadesk-vane_appearance_save --id mist-study --file ./background-template.vane.json --dry_run true
novadesk tool novadesk-vane_appearance_save --id mist-study --file ./background-template.vane.json
novadesk tool novadesk-vane_appearance_get --id mist-study --revision 1
novadesk tool novadesk-vane_appearance_activate --id mist-study --revision 1 --scope standalone
```

示例的修订 1 对应新建方案，操作已有方案时使用实际读回的修订号。修改权重用 `--base_revision` 做并发校验，再局部更新对象。导出 `profile` 携带两种主题、状态响应和外观参数；单独导出 SVG 用于分享画稿。

```sh
novadesk tool novadesk-vane_appearance_save --id mist-study --base_revision 1 --patch '{"effect":{"response":{"speedWeight":0.4,"maxSpeed":1.2}}}' --dry_run true
novadesk tool novadesk-vane_appearance_export --id mist-study --format profile
```

## 外观组合与兼容

0.5.0 的 `vane-appearance` v2 可以随同 `settings`、`tokens` 与 `effect` 保存五类组合字段。详见同目录的 `appearance.schema.json`。只使用旧字段的方案仍可导出为 v1。

| 字段 | 归属 |
| --- | --- |
| `bird` | 中心形象或奶蛙的基础动作，默认喜鹊 `classic` |
| `poseBindings` | 每个形象的基础动作、动画和过渡倍率及细分请求状态覆盖 |
| `nodes` | 节点样式，默认琉璃 `glass` |
| `nodeMotion` | 按样式保存的速度、亮度、速率与并发响应倍率 |
| `backgroundTuning` | 相对整体动效速度的背景倍率 `speed` 及相对预设权重的 `response` |

内置预设包含回澜、流岚、霞纹、月晕、星空与深蓝。深蓝权重 0.42、上限 1.45，星空权重 0.5、上限 1.5。深蓝的鱼群和海草选项随已知的本地效果原件保存。月相、无限星区与动态海缸由随包渲染器绘制，单独导出的 SVG 提供可移植的基本画面。只有与随包原件精确匹配的内容使用相关渲染器。

用 `novadesk tools` 查询本机工具名，再用 `appearance_schema` 核对背景、形象与节点标识。`appearance_part_apply` 可指定 `scope`、`category`、`id` 和可选 `revision`。加 `dry_run` 预检后再应用。核对 `appearance_list` 的两端启用项和 `appearance_get` 读回。变更多项或细调参数使用 `appearance_save`。

### 0.5.2 形象动作

`poseBindings` 按形象保存。`switchMode` 接受 `instant`（即时响应）、`natural`（自然切换）、`complete`（完整播放，默认）。旧 `fullResult: false` 只让结果在就位后约 900 毫秒返回。修改方式时移除旧字段，两者不能并存。`autonomy` 控制自主动作，`busyActions` 允许请求中穿插，两个开关均默认开启。`frequency` 的 `low`、`normal`、`high` 分别等待 40–75、15–40、6–15 秒。`idleActions` 为所属形象的动作 ID 数组，省略时排除其他结果动作，空数组表示只按绑定播放。原有细分绑定继续生效。导出包含以上新字段的方案时，请在 Vane 0.5.2 或更新版本导入。
