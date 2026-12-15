# 0.1.1 变更 / Changes

- 修复默认图标：账号图标改用网站首页实际链接的 PNG，保存在 icon.png；市场元数据也指向该 Logo。Logo 归 JarvisAI 网站所有，仅用于非官方接入的服务识别。
- Replace the generic account icon with the actual website PNG bundled as icon.png, and reference it in market metadata. The Logo belongs to JarvisAI and identifies this unofficial integration.
- 网页会话登录的 API key 改为可选。经身份检查后，只读读取 GET /api/v1/keys?page=1&page_size=100，复用唯一有效候选；多个、缺失、被遮罩、过期或不完整分页时提示手选。没有创建、删除或重绑 Key 的请求。
- Make the web-session API-key field optional. After checking identity, read GET /api/v1/keys?page=1&page_size=100 and reuse a sole valid candidate. Ambiguous, missing, masked, expired, or incompletely paginated lists require manual selection. No key creation, deletion, or rebinding requests are made.
- 保留网页令牌导入方式；尚未实现星驰那种浏览器点击登录自动提取会话的流程。已有登录不会因此重新认证或替换 Key。
- Retain manual web-token import. A browser-driven session-capture login like Xingchi's has not been implemented. Existing sign-ins are not reauthenticated or assigned a different key by this change.
- 额度图表仍是 NovaDesk 读数绘图，不是网站完整消费记录；本次不新增网站仪表盘。
- Allowance charts remain NovaDesk's reading history rather than the site's complete usage history; no site dashboard is added.
- 新增自动 Key 读取测试，离线测试共 37 项；打包验证新增 icon.png 检查。真实自动 Key 发现尚未用账户重新登录验证。
- Add automatic key-read tests for a total of 37 offline tests, plus icon.png package verification. Automatic key discovery has not yet been verified by signing into a live account again.

发布状态 / Publication status: 本地插件更新，不代表公开市场发布；GitHub、npm 和社区登记均未提交。 / Local plugin update only; no public GitHub/npm publication or community registry submission has occurred.
