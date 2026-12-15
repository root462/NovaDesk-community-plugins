# 发布方式 / Publication plan

建议独立 GitHub 仓库维护并发布 npm，再申请 NovaDesk 社区收录。仓库是源码与反馈入口，npm 是安装与版本分发入口，社区 registry.json 是市场搜索入口；三者分别完成，不能把本地安装称为上架。

Maintain an independent GitHub repository, publish to npm, then request NovaDesk community listing. GitHub hosts source/issues, npm distributes installable versions, and community registry.json enables market search. These are separate steps; local installation is not market publication.

## 已准备 / Prepared

0.2.0 源码、MIT LICENSE、网站 Logo、双语 README、CHANGELOG、54 项离线测试、语法检查、tarball 隔离加载脚本、GitHub CI 和 registry-entry.json 草案。运行时无第三方依赖。

Version 0.2.0 source, MIT LICENSE, website Logo, bilingual README, CHANGELOG, 54 offline tests, syntax checks, isolated tarball loader, GitHub CI and registry-entry.json draft. No third-party runtime dependencies.

## 发布顺序 / Release sequence

1. 确定 GitHub 仓库所有者、npm 发布账号和包名；本项目不猜账号，不使用其他主体的凭据。
2. 创建仓库，填写 package.json 的 repository.url、homepage 和 bugs.url；推送源码与 v0.2.0 标签。
3. 验证真实账号的 Key 复用；在确实无可用 Key 的授权账号中验收一次创建；验证第二个账号独立额度与签到。不得用测试结果声称完成线上验收。
4. 执行 npm run check、npm test、npm run verify:sandbox、npm pack --dry-run，并核对 npm 包名可用性及完整内容。
5. 通过所有者的 npm 登录/2FA 或已配置的可信发布执行 npm publish --access public；不要在聊天或源码中输入 npm token。prepublishOnly 会检查真实仓库元数据。
6. npm 发布后验证公开安装，再向 novadesk-community/plugins 的 registry.json 提交 PR；草案见 registry-entry.json，描述多账号和登录时创建行为。
7. 等待社区 CI、审核和合并，随后 NovaDesk 刷新登记列表，才能在市场搜索安装。不能承诺合并或刷新时间。

1. Choose the GitHub owner, npm publisher and package name; do not guess accounts or borrow another principal's credentials.
2. Create the repository, fill repository.url/homepage/bugs.url in package.json, push source and tag v0.2.0.
3. Accept real key reuse, one authorized creation only on an account that actually needs it, and separate allowance/check-in for a second account. Fixture tests are not live acceptance.
4. Run npm run check, npm test, npm run verify:sandbox and npm pack --dry-run; inspect package-name availability and every shipped file.
5. Publish with the owner's npm login/2FA or configured trusted publishing using npm publish --access public. Never paste npm tokens into chat/source. prepublishOnly requires actual repository metadata.
6. Verify installation from npm, then submit the registry.json entry to novadesk-community/plugins, describing multiple accounts and sign-in provisioning. Use registry-entry.json as a draft.
7. Wait for community CI/review/merge and NovaDesk registry refresh. Only then is it searchable; approval or refresh timing is not guaranteed.

## 发布维护 / Release maintenance

源码仓库为 https://github.com/sandro1123/novadesk-plugin-jarvisai，npm 包为 novadesk-plugin-jarvisai。发布时核对实际账号、远端 CI 和 npm 权限；本版标记为预览，真实第二账号和创建 Key 仍待验收。仅当 npm 上已有此包，社区登记 PR 才能通过包存在性检查。

Source: https://github.com/sandro1123/novadesk-plugin-jarvisai; npm package: novadesk-plugin-jarvisai. Verify publisher identity, remote CI and npm permissions at release time. This version is a preview; live second-account and key-creation acceptance remain pending. The community entry requires the package to exist on npm.

## 社区 PR 正文草案 / Community PR draft

Add an unofficial JarvisAI provider for Responses models with host-managed multiple accounts, per-account allowance/renewal/check-in and sign-in-only key reuse or provisioning. API-key input is optional; users import their own web tokens. Missing keys may be created in the selected OpenAI group, disclosed at sign-in and switchable off. Account ledgers migrate without resetting daily barriers; ambiguous writes do not repeat. No browser capture, bulk registration, invitations or CAPTCHA solving. See the package README for data paths and limits.

新增非官方 JarvisAI Responses 插件，复用宿主多账号、各账号额度/续期/签到与登录时 Key 复用/创建。API key 可选，用户导入本人网页令牌；无可用 Key 时可在目标 OpenAI 分组创建，登录明确提示并可关闭。旧记录迁移保留每日防重，未知写入结果不重复。无浏览器捕获、批量注册、邀请或验证码代解。数据路径和限制见包内 README。
