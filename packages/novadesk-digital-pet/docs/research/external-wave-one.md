# 攘外第一批：20 只已接入运行图鉴

本批已从 650 扩充为 **670 条运行图鉴**：新增 20 个正式节点、30 条有来源的进化连接（含 Leafmon 的蛋入口），与既有节点组成 9 条覆盖本机 stage 1..7 的路线。图鉴、进化树、实际喂养/试炼、孵化、召回校验与全宠物获取均读取扩充目录。旧节点 ID 和既有连接保留。

最终素材为用户已验收的重绘：**每只 8 个不同姿势，映射到 0..14 共 15 个运行槽位，162×144 RGBA，共 300 张 PNG**。原先的七帧 54×48 适配样本因画质被否决，未作为这批运行素材。桌面工作目录仍叫「攘外20只_12帧重绘」，其中「12帧」是历史名称，实际完成和验收数为 8 姿势。

## 正式登记

| ID | 物种 | 本机阶段 |
|---|---|---:|
| 1-032 | Leafmon | 1 |
| 3-086 | Pteromon | 3 |
| 3-087 | Espimon | 3 |
| 3-088 | Solarmon | 3 |
| 4-153 | Galemon | 4 |
| 4-154 | Hi-Commandramon | 4 |
| 4-155 | HoverEspimon | 4 |
| 4-156 | Icemon | 4 |
| 4-157 | Kyubimon | 4 |
| 5-151 | GrandGalemon | 5 |
| 5-152 | Tankdramon | 5 |
| 5-153 | Gigadramon | 5 |
| 5-154 | Meteormon / Insekimon | 5 |
| 5-155 | Taomon | 5 |
| 5-156 | Polarbearmon | 5 |
| 6-151 | Zephagamon | 6 |
| 6-152 | Imperialdramon (Dragon Mode) | 6 |
| 6-153 | Sakuyamon | 6 |
| 6-154 | Hydramon | 6 |
| 7-046 | Cernumon | 7 |

登记源为 `lib/pet.catalog.mjs`，属性与 PNG 映射分别在 `lib/digimon-attributes.json`、`lib/sprite-map.json`。Free 不属于疫苗/数据/病毒三角属性，因此 Imperialdramon Dragon Mode 为显式 `null`；Leafmon 幼年体亦无三角属性。后续 ID 要查最大已占用编号，不能按条目数猜：本批初探中的 `4-150..4-152` 已有旧节点，最终成人期从 `4-153` 起分配。

[路线与来源 JSON](external-wave-one-plan.json)、[逐步路径 CSV](external-wave-one-chains.csv)、[接入清单 CSV](external-wave-one-candidates.csv) 已使用正式 ID。

## 九条完整路线

粗体是新增节点；复用节点沿用原 ID。

1. Nyokimon → Yokomon → **Pteromon → Galemon → GrandGalemon → Zephagamon → Cernumon**。
2. Choromon → Kapurimon → Hagurumon → **Hi-Commandramon → Tankdramon** → Machinedramon → Chaosdramon。
3. Choromon → Kapurimon → **Espimon → HoverEspimon → Tankdramon** → Machinedramon → Chaosdramon。
4. Pabumon → Motimon → **Solarmon** → Guardromon → **Gigadramon** → Machinedramon → Chaosdramon。
5. Pabumon → Motimon → Gotsumon → **Icemon → Meteormon** → MetalGarurumon → Omnimon。
6. **Leafmon** → Minomon → Wormmon → Stingmon → Paildramon → **Imperialdramon (Dragon Mode)** → Imperialdramon: Fighter Mode → Imperialdramon: Paladin Mode。
7. Relemon → Viximon → Renamon → **Kyubimon → Taomon → Sakuyamon** → Sakuyamon X → Gallantmon X（7-016）。
8. Nyokimon → Yokomon → Palmon → Togemon → Lillymon → **Hydramon → Cernumon**。
9. YukimiBotamon → Hiyarimon → Bulucomon → Frigimon → **Polarbearmon** → MetalGarurumon → Omnimon。

路线共享节点，不能把九条路径的长度相加当作新增物种数。每条新边的 URL 与依据保留在来源 JSON 中。

本机阶段与官方形态分开记。Cernumon 的本机 stage 7 来自 EX9-045 Lv.7，其官方仍为究极体/Mega；Imperialdramon Fighter/Paladin、Gallantmon X 继续使用旧目录的阶段。Sakuyamon → Sakuyamon X 是 stage 6 的同阶段变形，Fighter → Paladin 也保留同阶段切换。

明确采用卡牌分支的连接包括：Zephagamon/Hydramon → Cernumon（绿色 Lv.6 → EX9-045 Lv.7）、HoverEspimon → Tankdramon（黑色 Lv.4 → 黑色 Lv.5）、Lillymon → Hydramon（绿色 Lv.5 → EX3-045 Lv.6）、Polarbearmon → MetalGarurumon（蓝色 Lv.5 → 蓝色 Lv.6）。这些是有资料的通常进化条件，不冒充 Liberator 原作故事主线，也没有偷换 DNA/合体消耗条件。Zephagamon 的故事后续 Vortexdramon、HoverEspimon 的 Oblivimon、Polarbearmon 的 Skadimon 未纳入本批。

## 运行接入

上游 `@jcendal/opencode-digital-pet@0.18.0` 在模块加载时生成冻结的内部目录；只增加导出数据或复制 PNG 会出现「页面有 670，实际 set/喂养仍不认识新 ID」。本插件现在通过以下通道装配：

```text
pet.catalog.mjs（节点、边） + 属性 JSON
  → pet.engine.mjs 读取固定版本的外部依赖
  → pet.catalog-hook.mjs 在内存调整目录构造与新边路由
  → 引擎 factory（含新增节点与 normal/careMask=15 路由）
  → pet.adapter.mjs → 实际喂养/命令 + 服务端/CLI 图鉴
```

转换只发生在内存；`node_modules` 文件、共享 OpenCode 设置、上游数据库迁移与回执处理代码均未改写。原包直接导出的目录继续是 650 条；业务应使用 adapter 提供的扩充目录。版本和两处转换锚点都有检查，上游升级时需要重新验证。新增节点的内部战斗数值沿用上游缺省中性值；本插件现有相克试炼继续按三角属性规则运行。

目录扩充不改变已有伙伴的归属或出战指针。新物种通过正常孵化/进化取得；本批没有在真实存档上执行全宠物获取。

## 最终素材与来源

- 17 张整套图由 `gpt-image-2.6` 生成，身份参考与画风参考分开传入；Tankdramon、Espimon、Cernumon 使用用户提供并验收的整套图，其生成模型未记录。
- 本地重绘不署名为 omnipet/Anderson Porto。角色设计权归原权利人，插件 Apache-2.0 许可不授予角色设计权，详情见 `NOTICE`。
- 原始整套图保存在桌面「攘外20只_12帧重绘/sheets」，运行图在 `sprites/<物种>/0.png..14.png`。
- [最终素材来源与散列](external-wave-one-sprites.json) 记录整图 SHA256、300 张运行 PNG 的 SHA256、模型、身份参考、尺寸及槽位映射。
- 切帧：格线附近找空白，洋红扣除与色边清理，每只共用缩放倍率，最近邻缩放，水平居中、底部对齐。维护 skill 中已保存可复用 `scripts/slice-sprites.py`，并对两套原图复现了与运行文件逐字节相同的 30 张 PNG。
- 八姿势到槽位的映射：`{0:0,1:1,2:2,3:3,4:2,5:4,6:4,7:4,8:5,9:2,10:3,11:6,12:6,13:7,14:7}`。15 张文件不代表 15 个独立姿势。

原素材调查仍可追溯：[260 包 omnipet 审计](external-wave-one-omnipet-audit.json)、[46 包 UP 审计](external-wave-one-UP-audit.json)、[早期适配帧审计](external-wave-one-frame-audit.json)。这些记录描述调查阶段的原始素材/失败适配，最终运行素材以上述重绘来源文件为准。既有 650 条内部素材整顿继续遵从用户另行指定的范围，本批没有扩展该任务。

## 验证证据

`tests/pet-catalog.test.mjs` 覆盖原有 650 个身份及旧边保留、20 个新节点、30 条可用新边、九条完整路径、300 张图片和散列；在临时库逐只做 set、真实喂养、回执去重、同阶段对手、API 试炼进化、重开继续喂养，且实际孵出 Leafmon。另用原版引擎创建并喂过的旧库验证兼容，检查旧个体/代次/回执保留，原外部包文件不变。

`pet-server-care.test.mjs` 在临时库验证全 670 条授予、图鉴/背包一致及重建后还能喂。`e2e-page.test.mjs` 已用现有 Playwright Core/Edge 完成 1440px、820px 页面和照顾按钮验收。

重载后只读核对真实 3571 服务：670 条图鉴、全部新增 ID 和双向连接、20 套首尾帧（40 张）均正常。重载前后真实库 27 只伙伴的身份、代次、出战指针、名字、冻结与历史保留；没有使用真实库做伪造喂食、进化或全宠物获取测试。
