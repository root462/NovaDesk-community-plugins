# Open Math for NovaDesk

非官方 NovaDesk 插件：一个插件提供 Open Math 模型发现、推理和原生周额度卡片，支持多个账号。

## 安装与登录

```sh
novadesk plugin add github:sukuangllp/novadesk-openmath-quota
novadesk plugin login openmath-quota
```

每个账号各自填写：

- **Model API 密钥**：用于模型列表和模型推理。
- **Platform API 密钥**：可选；查询官方额度，与 Model API 密钥分别填写。
- **团队 UUID**：支持完整的 `o-<UUID>` 或不带 `o-` 的纯 UUID，自动补齐前缀并统一 UUID 大小写。Platform API 密钥只关联一个团队时可以留空，由插件自动识别。关联多个团队时，请填写要查看额度的团队 UUID。

需要添加第二个账号时，在 NovaDesk 中再次登录。每个账号的两把密钥、可用模型和额度卡相互独立。
如需修改显示名称，打开 **供应商 → Open Math**，点击 **账号** 列表中的名称。

在 NovaDesk 的模型列表中选择插件返回的 `openmath-quota/<模型>`。不需要手工创建 `openmath` 供应商，也不需要迁移其他供应商的模型设置。

```sh
novadesk models
novadesk quota refresh openmath-quota
```

GitHub 插件跨电脑同步并安装后，在每台电脑上分别登录；或在 NovaDesk 中明确开启 Sign-ins 同步。

## 行为与隐私

- 用各账号的 Model API 密钥读取 `https://os.openmathmodel.org/v1/models`。
- 通过 NovaDesk 的 `@ai-sdk/openai-compatible` 适配器，经 Chat Completions 发起推理；使用 Model API 密钥。
- 用 Platform API 密钥向 `POST https://os.openmathmodel.org/v1/org_model_usage` 提交 `{ "team": "<你的团队 UUID>" }`。
- 只展示官方周额度的已用/剩余、原生进度颜色及精确到分钟的重置时间，不展示 5 小时窗口。官方重置时间为空时照常显示额度，不生成倒计时；无额度上限时展示已用金额和“无上限”。
- 映射官方模型列表的上下文长度、输入模态、附件和推理档位。
- 公开仓库没有密钥、令牌、私有代理地址或真实团队 UUID；用户的凭据由 NovaDesk 登录管理器保存。
- 安装插件不会自行修改其他 Open Math 供应商。

## 测试

需要 Node.js 22 或更高版本，无第三方测试依赖：

```sh
npm test
```

MIT 许可。仓库的 `novadesk-plugin` topic 用于 NovaDesk 的 GitHub 插件搜索；官方社区列表需按 NovaDesk 的 npm/社区发布流程另行提交。
