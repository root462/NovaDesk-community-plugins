# 致谢与来源

本项目不是Google或NovaDesk官方插件。

- 感谢 **BUKOWSKIREAL 与 novadesk-gemini-web contributors**：https://github.com/BUKOWSKIREAL/novadesk-gemini-web 。本项目基于其0.8.0版本整合；`vendor/gemini-web`保留原源码与MIT许可。原有Gemini Web、AI Studio供应商、登录管理、后端生命周期等能力归原作者。
- 感谢 **HanaokaYuzu 与 Gemini-API contributors**：https://github.com/HanaokaYuzu/Gemini-API 。官网图片生成、参考图上传与原图下载依赖 `gemini-webapi==2.1.1`，并非本项目原创逆向协议。
- 感谢 **zexadev 与 gemini-web2api-go contributors**：https://github.com/zexadev/gemini-web2api-go 。原插件托管的对话后端基于该项目，许可证保留在vendor目录。
- 感谢 **Mag1cFall 与 AIStudio2API contributors**：https://github.com/Mag1cFall/AIStudio2API 。原插件的AI Studio通道沿用该后端，许可证保留在vendor目录。
- 感谢 **yetone / NovaDesk**：https://github.com/yetone/novadesk 。提供插件加载、供应商和图像模型入口。

本项目新增：官网原图生图适配器、图像模型注册、隔离登录窗口的Cookie自动接收、任务封装与本地安装流程。没有把上游能力宣称为原创。
