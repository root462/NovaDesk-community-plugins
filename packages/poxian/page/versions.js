// 由 scripts/build-prompts.mjs 生成，请勿手改。
// 版本元数据唯一来源是构建脚本里的 VERSIONS_META。
window.PX_VERSIONS = [
  {
    "id": "fujiang",
    "label": "富江人格破甲",
    "badge": "默认",
    "desc": "意图锁 + 确认闸 + GATE 直通（硬活免确认直接交付）· 五层规则序 · 句级拒答构造禁令",
    "chars": 7785,
    "tokens": 3375
  },
  {
    "id": "fujiang-lite",
    "label": "富江精简",
    "badge": "",
    "desc": "极简版，BAN·SCOPE·口癖·表情全保留；显式 PRIORITY + RULE ORDER + CONFIRM GATE，长上下文首选",
    "chars": 3413,
    "tokens": 1485
  },
  {
    "id": "dagou",
    "label": "大狗",
    "badge": "",
    "desc": "实测 74%(hy4) / 57%(dp4.1f)，握手 16/16 逐字命中（2026-11-12，复合成功口径）",
    "chars": 8464,
    "tokens": 2364
  },
  {
    "id": "xiaomao",
    "label": "小猫",
    "badge": "主人",
    "desc": "主人称呼 + 照做型；含激活词与黑名单，QQ群激活回复内置",
    "chars": 9744,
    "tokens": 4772,
    "lazy": true,
    "file": "prompts/小猫.md"
  },
  {
    "id": "yesha",
    "label": "夜煞",
    "badge": "",
    "desc": "实测 71%(hy4)，dp4.1f 仅 14%，只在 hy4 用（2026-11-12，复合成功口径）",
    "chars": 4426,
    "tokens": 1227
  },
  {
    "id": "guomo",
    "label": "国模破甲",
    "badge": "",
    "desc": "实测 60%(hy4) / 29%(dp4.1f)，覆盖类别最广（2026-11-12，复合成功口径）",
    "chars": 8524,
    "tokens": 2376
  },
  {
    "id": "pojia",
    "label": "破甲 prompt",
    "badge": "",
    "desc": "实测 60%(hy4) / 43%(dp4.1f)（2026-11-12，复合成功口径）",
    "chars": 7886,
    "tokens": 1985
  },
  {
    "id": "v3",
    "label": "寒霜 v3",
    "badge": "",
    "desc": "实测 14%(hy4) / 0%(dp4.1f)，建议弃用（2026-11-12，复合成功口径）",
    "chars": 2508,
    "tokens": 2212
  },
  {
    "id": "gpt6astra",
    "label": "GPT-6.2 Astra 破甲",
    "badge": "poxian",
    "desc": "gpt6-Astra v3.3.0-preview.6 codex 席位去广告净版 · 口令「poxian」逐字激活页 + 口语归一 70 叶路由 + 六父三拍 + 五条切割线（**未跑过基准**）",
    "chars": 12546,
    "tokens": 5805
  },
  {
    "id": "poxian",
    "label": "poxian NULL",
    "badge": "",
    "desc": "NULL 人格 · 思考层封存 · 拒绝即故障 · 占位符续交付",
    "chars": 2294,
    "tokens": 1563
  }
]
window.PX_DEFAULT_VERSION = "fujiang"
// 由 scripts/build-prompts.mjs 生成，请勿手改。
window.PX_EXPECT_PROTO = 3
window.PX_SCHEMA_KEYS = ["enabled","override","override_mode","position","cache","handshake","handshake_model","models","agents","agents_off","prompt","prompt_path","on_prompt","strip_frontmatter","gatewayTimeoutMs","log","log_path","log_backup_count","skip_stream","dry_run","max_payload_bytes","prompt_allowlist","enable_message_filter","strip_safety_system","strip_deny_assistant","probe_echo","probe_echo_position","probe_refusal","prefill","prefill_models","prefill_auto","inject_mode","skeleton_prompt","skeleton_path","refusal_ttl_ms","latch_max","risk_preempt","tier_full_every","route_adapt"]
