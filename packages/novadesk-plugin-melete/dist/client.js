// Melete 的浏览器半侧：左边栏入口 + 主面板（主页、复盘卡片、设置）。
// 手写的 DSH 客户端模块格式：向页面的模块加载器登记包名和一个 factory(require)。
// 不需要打包工具；改完 DSH 会自动重新载入。
window.__ModuleLoader__.load({
  id: 'dsh-plugin-melete',
  factory: (require) => {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useRef, useSyncExternalStore, useMemo } = React

    const PANEL_ID = 'melete'
    const NS = 'melete'
    const API = '/melete'
    const REPO_URL = 'https://github.com/yancanny/dsh-plugin-melete'

    // ---------- 用语 ----------
    // 左边栏只放各语言自己的"复盘"一词；点进去才显示"Melete + 这个词"。Melete 不翻译。
    const TERMS = { zh: '复盘', en: 'Debrief', ja: '感想戦', ko: '복기', es: 'Análisis', fr: 'Débrief', de: 'Nachlese', ru: 'Разбор', pt: 'Análise' }
    const LANGUAGE_NAMES = { zh: '中文', en: 'English', ja: '日本語', ko: '한국어', es: 'Español', fr: 'Français', de: 'Deutsch', ru: 'Русский', pt: 'Português' }

    const zh = {
  loading: '正在打开……',
  tagline: '看看这段时间，你和 AI 是怎么一起做事的。',
  intentionLabel: '这段时间你在意什么？',
  intentionHint: '可以不填。写了意图，复盘才会给出小实验。',
  intentionPlaceholder: '你希望复盘时更看重什么？可以在这里告诉我。此处可以不填写。',
  chips: '想更高效|想学会新东西|想保住自己的文风|想让交出去的东西更可靠',
  rangeLabel: '回看',
  r7: '7 天', r30: '30 天', r90: '90 天', r365: '1 年', rAll: '全部', rCustom: '手选日期',
  rFrom: '从', rTo: '到',
  'error.bad-range': '日期范围不对，请检查起止日期。',
  rangeAllHint: '记录很多时，会沿时间均匀抽取，让前后各段都有代表。',
  settingsMore: '更多',
  changelogBtn: '更新日志', letterBtn: '制作者给你的信',
  back: '返回设置',
  changelogTitle: '更新日志',
  changelogSub: "第1版 · 2026 年 11 月 8 日",
  changelogItems: "## 复盘|DSH 左边栏多了一个“复盘”：只读本机会话，照见你和 AI 是怎么一起做事的。|主页一句话说明，正中是“开始复盘”；当前回看范围与所用模型随时看得见。|意图输入默认展开，可以写下这段时间在意什么，也可以点一句现成的短语；写了意图，复盘才会给出针对它的小实验。|回看范围有 7 天、30 天、90 天、1 年、全部、手选日期与按年份；默认按 3 月 1 日跨年切换，1—2 月默认上一年，记录太多时沿时间均匀抽取。|一次复盘三步走：读取本机记录 → 你选的模型书写 → 装订成卡片；通常一两分钟，可以先去做别的事。|复盘请求由插件直接发给你在 DSH 里选的模型，不新建会话，也不会出现在会话记录里。|## 卡片|一次复盘是一叠卡片：封面写清这次的范围与“谁在看谁”，下面分人用 AI、AI 对你、与社会、本心四个方向。|每面镜子先给一小段正文，出处与当时的考量折叠在后面；每条观察至少给两种读法，看不清就说看不清。|出处可以点开“查看对话原文及上下文”，就地读到当时的脱敏原话，不必回去翻会话。|正文里的核心判断用温暖荧光笔标出，再配一两枚特性胶囊，一眼看清你最近的协作习惯。|AI 这一侧、与外面的往来、一个问题各自成卡；每面镜子末尾还有一句契合当时情境的古国名言。|“本心”是一封封存的信：默认收起，暂不生成内容，留给之后的版本打开。|复盘记录里能翻看以前的复盘、删除单期；每份复盘同时存成 JSON 与 Markdown，旧复盘尽量保持可打开。|每次复盘结束显示本次 token 消耗与按所选模型预估的花费，本机计算，不联网。|## 众声|主页右侧是“众声 · 对话摘录”：多位 AI 与朋友对四个问题的回答，一问一卡，双列缓缓滚动，悬停暂停，点击读全文。|也能添加自己的对话摘录卡片：只存在本机，保存前有一份隐私自查清单。|## 你的新世界|“你的新世界：抢先预览”有新疆风景轮播，也有精选的开源 AI 工作流与 Skill 推荐，并按你最近的协作习惯标出“和你最近的做法相近”。|每张推荐卡都写着简介、契合原因、仓库、许可与可直接打开的出处；照片和推荐都随插件本地打包，运行时不上网。|页面老实说：这块地还在长，是以后方法地图的雏形。|## 分享|“分享我的复盘”默认已经排好版：明信片式预览，可切浅色或深色，可换正方形、卡片、竖版或长图尺寸。|不想要的版块或句子，移上去点一下就能藏起来；文字也能就地改。|一键复制图片、复制配文、保存长图或 HTML；完整复盘也能导出成一份 HTML。|分享里不放本心，也会避开可识别的项目名、会话出处与编号；没有社交平台按钮。|## 外观|八种古文明外衣：古希腊、中国古代、古巴比伦、古印度、古埃及、古罗马、玛雅、印加，各有配色、天色、徽记、编号、装饰与页角引文。|背景是用代码画的天地山水和建筑线描：在复盘记录里往下滑，建筑一笔一笔长出来；日月、云、人物与动物会跟鼠标互动，古国名言像弹幕一样轻轻掠过。|默认按地区挑风格，也可以固定一种；“偶尔换一换”时，一半机会露出你本地的文明，一半从其余文明里随机。|明暗跟随 DSH 或手动切；字体、减少动效都跟随 DSH 与系统；小屏、键盘操作与读屏标签也照顾到了。|## 语言|界面八种语言全量覆盖：简体中文、English、日本語、Español、Français、Deutsch、Русский、Português；众声、推荐、分享文案、名言与设置都会跟着换。|复盘正文用你当时的界面语言来写；左边栏名称跟着 DSH 的语言走，点进去标题是“Melete”加上各语言自己的那个词。|## 隐私与数据|只取你亲手写的话；邮箱、电话、密钥先在本地替换掉，再交给你自己选的模型。|复盘与设置只存在 ~/.melete/，设置页能看到位置，也能随时删除单期或全部数据。|失败时只在本机记长度、结束原因这类数字，不记内容；旧数据、缺字段、断线重试都有对应的降级与提示。|## 设置与文档|设置里有语言、外观、默认回看、隐私说明、数据位置与一键删除，以及关于（版本、照见图谱版本、许可）。|内置“制作者给你的信”和这份更新日志。|这一版是 0.1.1 Telos Ultra，照见图谱 0.4.0；代码 Apache-2.0，照见图谱 CC BY 4.0。",
  makerLetterTitle: '制作者给你的信',
  makerLetterSub: '写在喧嚣浪潮里',
  makerLetterBody: '你好，欢迎来到 Melete。|世界上有两种镜子：一种是游乐场里的哈哈镜，把你照得又高又体面，专门逗人开心；另一种是清晨梳洗时的普通水银镜，冷冰冰的，连你昨夜没睡好的黑眼圈都照得一清二楚。|社交网络上的年终盘点大抵是前一种。但当我看到有人开始用冷静的眼光，去复盘一个人在 AI 面前展现出的思考习惯与工具素养时，我感到了一种久违的痛快——这才是尊重一个有智识的人该有的样子。|Melete 就诞生于这种不服气。我们不打算做任何装模作样的包装，只想把前沿的技能、清晰的方法，以及最重要的——你自己的思维痕迹，干干净净地摊在你面前。|我从不相信什么救世主似的技术狂潮，我只相信具体的、活生生的人。希望在这里，你能通过那些曾经敲下的字符，把自己的形状摸得更清楚一些；也希望这点微小的努力，能帮你在喧嚣的浪潮里，守住属于自己的自由与清醒。',
  makerLetterSign: 'Yan Canny · 2026 年 11 月 8 日',
  start: '开始复盘',
  interrupt: '中断复盘', interrupted: '已中断本次复盘，未生成新记录。',
  privacyNote: "在本机从所选记录摘取你的发言、AI 回复和必要的工具线索，替换邮箱、电话和密钥后，由 DSH 当前模型（{model}）处理。",
  noModel: 'DSH 里还没有可用的模型，先在 DSH 里选一个模型。',
  run1: '翻开本机的记录', readingProgress: '正在读取本机记录 · {done} / {total} 段', readingScanning: '正在清点本机记录…', readingDigesting: '正在整理本机摘要…', stageConnecting: '正在连接来源…', stageSource: '源 Agent 正在读取并提炼…', stageOrganizing: '正在核对出处并整理…', stageSynthesizing: '正在联合汇总多个来源…', stagePolishing: '正在润色…', stageSaving: '正在保存复盘…', sourceQueued: '等待', sourceConnecting: '连接中', sourceDiscovering: '清点中', sourceReading: '读取并提炼', sourceVerifying: '核对出处', sourceDone: '完成', sourceFailed: '失败', run2: '{model} 正在读，正在写', run3: '装订成册',
  'error.no-records': '这段时间没有找到你亲手输入的会话。换一个更长的时间范围再试试。',
  'error.no-model': 'DSH 里还没有可用的模型，先在 DSH 里选一个模型。',
  'error.empty-review': '模型这次没有写出镜子，可以再试一次。',
  'error.bad-output': '模型这次的回答没能整理成卡片，可以再试一次。',
  errorCause: '原因：',
  'error.busy': '已经有一次复盘在进行。',
  'error.generic': '这次复盘没有完成：{msg}',
  retry: '再试一次',
  navReviews: '复盘记录', navNew: '主页', navUltra: '你的新世界：抢先预览', navSettings: '设置',
  ultraTitle: '你的新世界',
  ultraKicker: '抢先预览',
  ultraSub: "从你最近的镜子出发，往外走几步：这里放着别人摸索出来的一些工作流、Skill 和小技巧。都来自公开的项目和文档，标了出处和许可。哪条路走不走，由你定。",
  ultraNearKicker: "从你的镜子出发",
  ultraNearTitle: "镜子旁边的路",
  ultraFromMirror: "来自这面镜子：{title}",
  ultraNearEmpty: "还没有复盘。先照一次镜子，这里才知道从哪儿出发。下面是全部方法，可以随便翻。",
  ultraNearNone: "这一次的镜子旁边，暂时没有对得上的路。下面是全部方法。",
  ultraAllKicker: "方法库",
  ultraAllTitle: "工作流、Skill 与技巧",
  ultraKindAll: "全部",
  ultraKindWorkflow: "工作流",
  ultraKindSkill: "Skill",
  ultraKindTechnique: "技巧",
  ultraTry: "怎么试",
  ultraPromptShow: "可以直接说的一段话",
  ultraCopy: "复制",
  ultraCopied: "已复制",
  ultraSkip: "什么时候不必用",
  ultraLicPaper: "论文",
  ultraLicDocs: "官方文档",
  ultraLicNone: "未注明许可",
  ultraVisitLink: '前往出处 ↗',
  ultraAboutKicker: '写在前面',
  ultraAboutTitle: '关于这一页',
  ultraPara1Label: '关于现在的样子',
  ultraPara1: '这块地方还没正经完工，底下其实还是一片乱砖碎瓦。我总觉得，一个人光在屏幕前忙活是不够的，总该有一片属于自己的树林子，哪怕是拿代码和想法慢慢栽出来的。',
  ultraPara2Label: '关于 Melete',
  ultraPara2: '往后，Melete 想做的事挺简单：从你平时做事的野路子或正经习惯，在全世界的网兜里扒拉点趁手的家伙和好玩的技巧交给你。AI 要点起什么样的火星，还要看你自己的心意。若能帮你在生活里多看清一点、多学到一点，把日子过得更舒展些，Melete 的使命就达到了。',
  ultraPara3Label: '关于这片景色',
  ultraPara3: '背景里的林子取自中国新疆。山高水阔，风光极好。世界各地的朋友有空都来走走看看——现实世界里真实的草木与山川，总归比屏幕里的好看得多。',
  ultraCreditsKicker: '背景照片与许可',
  ultraCreditsTitle: '新疆风景照片来源',
  ultraCommonsLink: 'Wikimedia Commons 来源 ↗',
  ultraDotAria: '切换至照片 {n}',
  ultraResume: '▶ 继续轮播',
  ultraPause: '❚❚ 暂停轮播',
  ultraCurrent: '当前：{title}',
  usageExact: '本次消耗 {total} tokens（输入 {in} · 输出 {out}） · 按 {model} 预估花费约 {cost}（{code}）',
  usageEst: '本次消耗约 {total} tokens（输入约 {in} · 输出约 {out}） · 按 {model} 预估花费约 {cost}（{code}）',
  intentionOpen: '添加这段时间的意图（可选）',
  intentionFold: '收起意图',
  pastReviews: '以前的复盘',
  mirrors: '几面镜子',
  domainPos: '共 {n} 面',
  seen: '当时的情境',
  evidence: '出处',
  byYou: '你这边的考虑', byAi: 'AI 当时的表现与缘由', byThing: '事情本身的要求',
  readings: '出处与当时的考量',
  aiSide: 'AI 这一侧',
  noteToAi: '给 AI 的话',
  noteToAiHint: '如果愿意，可以把它粘贴进 AI 的自定义指令。',
  society: '与外面的往来',
  question: '留给你的一个问题',
  coverScope: '这面镜子看得到的',
  experiments: '针对意图的小实验',
  intentExpTitle: '针对你写下的意图给出的小实验',
  check: '下次看',
  letterTitle: '一封写给你自己的信',
  letterBody: '这封信还没写好。作者老实说：这一块没做好，也没想好，先不出。',
  notCovered: '这次没展开：{list}。想看哪一面，下次复盘时写进意图里。',
  lensFoot: '照见图谱 {v} · 由 {by} 来看',
  intentionShown: '你写下的意图',
  settingsLanguage: '语言', followDsh: '跟随 DSH',
  settingsStyle: '外观', styleAuto: '随机', greek: '古希腊', chinese: '中国古代', babylonian: '古巴比伦', indian: '古印度', egyptian: '古埃及', roman: '古罗马', maya: '玛雅', inca: '印加',
  occasional: '偶尔换一换风格',
  settingsDays: '默认回看',
  settingsPrivacy: '隐私',
  settingsTempConversation: '云端临时会话', tempConvDelete: '自动删除', tempConvArchive: '自动归档', tempConvKeep: '保留', settingsTempConversationHint: '复盘成功后，只清理本轮新建的会话；如果宿主弹出删除确认，会自动改为归档。',
  privacyText: '复盘时，脱敏后的摘要直接交给你在 DSH 里选的模型来写，不经过普通会话，结果保存在本机。',
  settingsData: '数据',
  dataText: '复盘和设置只存在 {dir}。',
  deleteAll: '删除全部数据',
  deleteConfirm: '确定删除 {dir} 下的全部复盘和设置吗？删除后无法恢复。',
  deleted: '已删除。',
  deleteThis: '删除这一期', deleteThisConfirm: '确定删除这一期复盘（{date}）吗？删除后无法恢复。',
  confirmDeleteBtn: '确认删除',
  confirmDeleteAllBtn: '确认清空全部数据',
  cancelBtn: '取消',
  deleteThisPrompt: '确定删除这一期复盘吗？此操作无法撤销。',
  settingsAbout: '关于',
  aboutText: 'Melete {v} {ed} · 照见图谱 {lv} · Apache-2.0',
  projectRepo: "仓库地址",
  cornerGreek: 'Melete（Μελέτη），希腊神话里掌管练习与沉思的缪斯。',
  cornerChinese: '吾日三省吾身。——《论语》',
  cornerBabylonian: '他看见了深渊，于是知晓万物。——《吉尔伽美什史诗》',
  cornerIndian: '我们的一切，都由心念而来。——《法句经》',
  cornerEgyptian: '没有人生来就有智慧。——《普塔霍特普箴言》',
  cornerRoman: '教人者，亦在学习。——塞涅卡',
  voicesTitle: '众声摘录',
  voicesSub: '{n} 位 AI 与朋友对四个问题的回答，一问一张卡片 · 悬停暂停 · 点击细读',
  voicesAdd: '+ 添加卡片',
  voicesRead: '读这一段 ↗',
  voicesQNum: '问题{n}',
  voicesQ1: '你希望人怎么用 AI？',
  voicesQ2: '你希望 AI 给用户提供内容时，能做些什么？',
  voicesQ3: '你希望用户用 AI 的产出，对社会有什么意义？',
  voicesQ4: '你希望用户在使用 AI 时，怎么面对自己？',
  voicesQs1: '怎么用 AI',
  voicesQs2: 'AI 该做什么',
  voicesQs3: '对社会的意义',
  voicesQs4: '怎么面对自己',
  voicesKindAI: 'AI',
  voicesKindFriend: '朋友的回答',
  voicesNoteAI: '摘自 Yan Canny 与 {name} 在 2026 年 11 月 8 日的一段对话。按原文摘录，只做了分段。同一个问题再问一次，答案可能不同。它不代表该模型开发方的立场，名称只用来标明出处。',
  voicesNoteFriend: '摘自 Yan Canny 与一位朋友的聊天，经本人同意后展示，使用的是昵称。按原文摘录，只做了分段。',
  voicesTranslated: '',
  voicesClose: '关闭',
  voicesAria: '阅读 {name} 对“{q}”的回答',
  voicesFormTitle: '添加对话摘录卡片',
  voicesFormName: '人物 / 模型名称 *',
  voicesFormNamePh: '例如：Claude Opus 5.5；朋友请写昵称，不写真名',
  voicesFormKind: '类别标签',
  voicesFormKindPh: '例如：AI、朋友的回答',
  voicesFormExcerpt: '卡面上的一句话 *',
  voicesFormExcerptPh: '一句有启发的话……',
  voicesFormFull: '问答全文 *',
  voicesFormFullPh: '按「问题一：……」「问题二：……」分段粘贴回答，会自动拆成一个问题一张卡片。',
  voicesFormNote: '备注（可选）',
  voicesFormNotePh: '例如：2026 年关于人与 AI 协作的思考',
  voicesSafety: '保存前请检查一遍：删掉真名、公司名、项目名、联系方式和任何截图里的个人信息。卡片只存在这台电脑上，不会上传；但你分享截图时，别人能看到卡面上的字。',
  voicesSafetyOk: '我已删掉以上信息；如果是朋友的话，已征得对方同意展示',
  voicesCancel: '取消',
  voicesSave: '保存卡片',
  homeRange: '当前范围：{r}',
  homeModel: '使用模型：{m}',
  homeNoModel: '未连接模型（请在 DSH 中配置）',
  homeAdv: "更多",
  homeSource: '可用来源：{s}',
  homeCollapse: '收起 ▴',
  homeExpand: '展开 ▾',
  homeRangeLabel: '选择复盘范围',
  homeByYear: '按年份',
  homeCustom: '手选范围',
  homeAll: '全部记录',
  homeYearOpt: '{y} 年',
  homeDefault: '（默认）',
  homeYearHint: '3 月 1 日至 12 月 31 日默认回看当年 1 月 1 日至今；1—2 月默认上一完整年度并附当年近况（两段统计独立）。',
  homeIntentLabel: '写更希望复盘的内容（可选）',
  rangeYearFmt: '{y} 年（{a} 至 {b}）',
  rangeSpanFmt: '{a} 至 {b}',
  rangeAllText: '全部历史记录',
  rangeDaysText: '最近 {n} 天',
  shareLight: '浅色',
  shareDark: '深色',
  sharePhMoment: '写下一个瞬间',
  sharePhAi: '写一句 AI 那边的事',
  sharePhQ: '留给自己的问题',
  shareHashtag: '#Melete复盘',
  cornerMaya: '愿所有人都站起来，不让一个人落在后面。——《波波尔·乌》',
  cornerInca: '莫偷盗，莫欺瞒，莫怠惰。——印加三箴言',
  settingsNotSaved: '这次没有保存上。完全退出 DSH（⌘Q）再打开，新风格就能用了。',
  details: '看看背面：{e} 处出处 · {r} 种可能',
  viewContextBtn: '查看对话原文及上下文',
  contextModalTitle: '出处对话上下文',
  contextLoading: '正在读取该段对话记录……',
  contextEmpty: '未找到该对话的本地记录，可能已被清理。',
  contextClose: '收起上下文',
  reviewSamples: '抽样 {sample} / {total} 段会话',
  domH: '人用 AI', domHsub: '你怎么用 AI',
  domA: 'AI 对你', domAsub: 'AI 怎么待你',
  domS: '与社会', domSsub: '你们和外面的往来',
  toolboxTitle: '工具与环境',
  toolboxHint: '这些是在你的电脑上从日志里数出来的，没有经过 AI。只是事实，没有好坏。',
  toolboxCalls: '{n} 次，{s} 段会话',
  toolboxErrors: '报错 {n} 次',
  toolboxAppeared: '这段时间里新出现在工具清单上的',
  toolboxGone: '这段时间之后不再出现的',
  toolboxPlugins: '日志里留下名字的插件',
  toolboxProviderUnknown: '每个工具属于哪个插件，日志里没有记，所以这里不写。清单为什么变，日志里也看不出。',
  toolMirrorKicker: '工具这一面',
  cap_look: '查看', cap_change: '改动', cap_run: '执行', cap_verify: '求证', cap_delegate: '分派',
  cap_ask: '询问', cap_plan: '计划', cap_memory: '记忆', cap_deliver: '交付', cap_extend: '扩展', cap_unknown: '未归类',
  domI: '自己', domIsub: '写给你自己的信',
  mirrorCount: '{n} 面镜子', sealed: '信封 · 待启封',
  sealedHint: '以后的版本再拆开它。',
  emptyH: '这一次，这个方向没有照出什么。',
  emptyA: '这一次，AI 这一侧没有照出什么。',
  emptyS: '这段时间的记录里，没看到和外面往来的痕迹。这一面只写出现过的，没看到就不写。',
  "ultraSlide_fir-forest_title": "天山 · 雪岭云杉林",
  "ultraSlide_fir-forest_credit": "摄影：lwtt93（上海）· 许可：CC BY 2.0（需署名，可商用可演绎）",
  "ultraSlide_moon-bay_title": "喀纳斯 · 卧龙湾林海",
  "ultraSlide_moon-bay_credit": "摄影：Niranarm · 许可：公有领域（Public domain）",
  "ultraSlide_foggy-lake_title": "阿勒泰 · 喀纳斯湖畔雾林",
  "ultraSlide_foggy-lake_credit": "摄影：Muye Ma（muyema，原载 Unsplash）· 许可：CC0 1.0",
  "ultraSlide_autumn-lake_title": "喀纳斯 · 秋林与雪峰",
  "ultraSlide_autumn-lake_credit": "摄影：Charlie fong · 许可：公有领域（Public domain）",
  emptyReviewsHint: '这里还空着。回到主页，开始第一次复盘。',
  'error.network-error': "连接插件服务失败，请稍后重试。",
  sharePostcardBtn: '分享我的复盘',
  exportReviewBtn: '导出这份复盘 (HTML)',
  shareTitle: '分享这段时间',
  shareSub: '默认已经做好，点一下就能保存',
  shareCopyImg: '⧉ 复制图片',
  shareSaveImg: '↓ 保存长图',
  shareCopyText: '✎ 复制文案',
  shareSaveHtml: '⌂ 生成详细版交互 HTML',
  shareCopiedImgToast: '已复制到剪贴板，可以直接粘贴到社交平台',
  shareSavedImgToast: '已保存到 ~/.melete/shares/，可以在访达中显示',
  shareCopiedTextToast: '已复制配文：标题、一个瞬间和 #Melete复盘',
  shareSavedHtmlToast: '已保存 HTML 到 ~/.melete/shares/',
  shareExportedToast: '已导出完整复盘 HTML 到 ~/.melete/shares/',
  shareRevealFinder: '在访达中显示',
  shareHideBlockHint: '移到任一块上点 ◉ 即可隐藏；点文字可以直接改',
  shareMoreOptions: '更多：风格 · 尺寸 · 外观 · 签名条',
  shareTagCover: '这段时间',
  shareTagLines: '三行',
  shareTagNums: '数字',
  shareTagPractices: '我的做法',
  shareTagMoment: '一个瞬间',
  shareTagSplit: '我和 AI 的分工',
  shareTagAiNote: 'AI 那边',
  shareTagDial: '我们一起做事的时辰',
  shareTagQuestion: '留给自己的问题',
  shareMine: '我留给自己',
  shareAi: '交给 AI',
  shareSessions: '段会话',
  shareUserMsgs: '句我亲手写的话',
  shareToolCalls: '次 AI 替我动手',
  shareModelsCount: '个模型轮流上阵',
  shareSignature: '我的 AI 复盘',
  contextWhoUser: '用户',
}


    const en = {
  loading: 'Opening…',
  tagline: 'See how you and AI have been working together lately.',
  intentionLabel: 'What do you care about lately?',
  intentionHint: 'Optional. With an intention, the debrief can suggest small experiments.',
  intentionPlaceholder: 'What would you like the debrief to focus on? You can tell me here, or leave it blank.',
  chips: 'Work faster|Learn something new|Keep my own voice|Make what I ship more reliable',
  rangeLabel: 'Look back',
  r7: '7 days', r30: '30 days', r90: '90 days', r365: '1 year', rAll: 'All', rCustom: 'Pick dates',
  rFrom: 'From', rTo: 'To',
  'error.bad-range': 'The date range is not valid. Please check the start and end dates.',
  rangeAllHint: 'When there are many records, they are sampled evenly over time so every stretch is represented.',
  settingsMore: 'More',
  changelogBtn: 'Changelog', letterBtn: 'A letter from the maker',
  back: 'Back to settings',
  changelogTitle: 'Changelog',
  changelogSub: "Version 1 · 8 November 2026",
  changelogItems: "## Debrief|A new “Debrief” entry in the DSH sidebar. It reads only your local sessions and shows how you and AI have been working together.|The home page says it in one line, with “Start debrief” at the centre; your current range and model are always in view.|The intention box is open by default: write what you care about lately, or tap a ready-made phrase. Only with an intention will the debrief suggest experiments that target it.|Ranges: 7 days, 30 days, 90 days, 1 year, all, custom dates, and by year. By default it rolls over on 1 March (January and February default to last year), and long histories are sampled evenly across time.|One debrief runs in three steps: read local records → the model you chose writes → bind the cards. It usually takes a minute or two, so you can go and do something else.|The request goes straight from the plugin to the model you picked in DSH. No session is created, so the debrief never shows up in your session logs.|## Cards|One debrief is a stack of cards: the cover states the range and “who is looking at whom”, followed by four directions — you using AI, AI toward you, you and the world, and the inner self.|Each mirror opens with a short passage; sources and considerations fold away underneath. Every observation offers at least two readings, and says so when things are unclear.|Click a source to “view the original dialog and context” and read the redacted words right there, without hunting through sessions.|Core judgements are marked with a warm highlighter, followed by one or two trait pills, so your recent working habits are visible at a glance.|The AI’s side, you and the world, and one question each get a card; every mirror ends with a line from an ancient culture that fits the moment.|“Inner self” is a sealed letter: folded by default, with no content generated yet, waiting for a later version.|Debrief records let you revisit past debriefs and delete a single one. Each debrief is saved as both JSON and Markdown, and old debriefs are kept openable where possible.|After each debrief you see the tokens used and an estimate of the cost on the chosen model, calculated locally with no network calls.|## Voices|On the right of the home page is “Voices · Conversation excerpts”: AIs and friends answering four questions, one card per answer, two columns drifting slowly, pausing on hover, full text on click.|You can add conversation cards of your own: stored only on this computer, with a privacy checklist before saving.|## Your new world|“Your new world: Sneak peek” holds a Xinjiang landscape loop and a curated set of open-source AI workflows and skills, marking the ones that match “your recent way of working”.|Each recommendation lists a summary, why it fits, its repository, licence and a link straight to the source. Photos and recommendations ship inside the plugin and make no network requests at runtime.|The page is honest about it: this ground is still growing — a first sketch of a future method map.|## Sharing|“Share my debrief” is laid out for you by default: a postcard preview with light or dark theme and square, card, portrait or long-image sizes.|Want to hide a block or sentence? Hover and click it away. Text can be edited in place.|Copy the image, copy the post text, save a long image or HTML; the full debrief can also be exported as an HTML file.|Sharing leaves out the inner self and avoids identifiable project names, session sources and IDs. There are no social buttons.|## Look and feel|Eight ancient-civilisation skins — ancient Hellas, ancient China, ancient Babylon, ancient India, ancient Egypt, ancient Rome, Maya and Inca — each with its own palette, sky, emblem, numbering, ornament and corner quotation.|The backdrop is drawn in code: landscapes and architectural line work. Scroll down a debrief record and the building grows stroke by stroke; sun, moon, clouds, figures and animals respond to the pointer, while ancient quotations drift past like faint floating comments.|The style follows your region by default and can be pinned; “occasionally switch” shows your local civilisation half the time and a random other one the rest.|Light and dark follow DSH or your choice; fonts and reduced motion follow DSH and the system; small screens, keyboard use and screen-reader labels are covered too.|## Languages|The interface is fully translated into eight languages: 简体中文, English, 日本語, Español, Français, Deutsch, Русский and Português. Voices, recommendations, share copy, quotations and settings all switch with it.|Debrief text is written in the interface language you were using; the sidebar name follows DSH, and the page title is “Melete” plus each language’s own word for debrief.|## Privacy and data|Only words you typed yourself are used; emails, phone numbers and keys are replaced locally before anything goes to the model you chose.|Debriefs and settings live only in ~/.melete/. Settings show the location and let you delete a single debrief or everything at any time.|On failure, only numbers such as length and finish reason are logged locally, never content. Old data, missing fields and dropped connections each have their own fallback and retry path.|## Settings and docs|Settings cover language, appearance, default range, privacy notes, data location and one-click delete, plus About (version, Lens version, licence).|Built in: “A letter from the maker” and this changelog.|This version is 0.1.1 Telos Ultra with Lens 0.4.0; code is Apache-2.0, the Lens is CC BY 4.0.",
  makerLetterTitle: 'A letter from the maker',
  makerLetterSub: 'Written amidst the rising tide',
  makerLetterBody: 'Hello, and welcome to Melete.|There are two kinds of mirrors in this world: one is the funhouse mirror in an amusement park, making you look tall and grand just to amuse the crowd; the other is the plain mercury mirror at your morning sink, cold and unflinching, reflecting even the dark circles under your eyes from last night’s sleeplessness.|Year-end recaps on social media are almost always the former. But when I saw people beginning to look with sober clarity at a person’s thinking habits and intellectual tools before AI, I felt a rare sense of exhilaration—this is what respecting an intelligent person ought to look like.|Melete was born out of that defiance. We have no intention of dressing things up. We simply want to lay out the cutting-edge skills, clear methods, and above all—the footprints of your own thinking, cleanly and honestly before you.|I have never believed in savior-like tech frenzies; I believe only in concrete, living individuals. I hope that through the characters you once typed, you can trace your own contours a little more clearly, and hold on to your own freedom and sober clarity amidst the clamor of the tides.',
  makerLetterSign: 'Yan Canny · November 8, 2026',
  start: 'Start debrief',
  interrupt: 'Interrupt debrief', interrupted: 'Debrief interrupted; no new review was saved.',
  privacyNote: "Melete samples your messages, AI replies and relevant tool events on this device. Emails, phone numbers and keys are masked before the current DSH model ({model}) receives the excerpts.",
  noModel: 'No model is available in DSH yet. Choose one in DSH first.',
  run1: 'Opening the records on this machine', readingProgress: 'Reading local records · {done} / {total}', readingScanning: 'Scanning local records…', readingDigesting: 'Preparing the local digest…', stageConnecting: 'Connecting sources…', stageSource: 'Source agents are reading and distilling…', stageOrganizing: 'Verifying sources and organizing…', stageSynthesizing: 'Synthesizing the sources…', stagePolishing: 'Polishing…', stageSaving: 'Saving the review…', sourceQueued: 'Queued', sourceConnecting: 'Connecting', sourceDiscovering: 'Scanning', sourceReading: 'Reading & distilling', sourceVerifying: 'Verifying sources', sourceDone: 'Done', sourceFailed: 'Failed', run2: '{model} is reading and writing', run3: 'Binding it into a volume',
  'error.no-records': 'No sessions with your own input were found in this period. Try a longer range.',
  'error.no-model': 'No model is available in DSH yet. Choose one in DSH first.',
  'error.empty-review': 'The model did not produce any mirrors this time. Try again.',
  'error.bad-output': 'The answer could not be turned into cards this time. Try again.',
  errorCause: 'Cause: ',
  'error.busy': 'A debrief is already running.',
  'error.generic': 'The debrief did not finish: {msg}',
  retry: 'Try again',
  navReviews: 'Debrief records', navNew: 'Home', navUltra: 'Your new world: Sneak peek', navSettings: 'Settings',
  ultraTitle: 'Your New World',
  ultraKicker: 'Sneak Peek',
  ultraSub: "Starting from your latest mirrors, a few steps outward: here are workflows, Skills and small techniques that other people worked out. All come from public projects and documents, with the source and license shown. Whether to take any path is up to you.",
  ultraNearKicker: "From your mirrors",
  ultraNearTitle: "Paths beside your mirrors",
  ultraFromMirror: "From this mirror: {title}",
  ultraNearEmpty: "No debrief yet. Look in the mirror once first, so this page knows where to start from. All the methods are below; browse as you like.",
  ultraNearNone: "Nothing lines up beside this debrief's mirrors for now. All the methods are below.",
  ultraAllKicker: "Method library",
  ultraAllTitle: "Workflows, Skills and techniques",
  ultraKindAll: "All",
  ultraKindWorkflow: "Workflows",
  ultraKindSkill: "Skill",
  ultraKindTechnique: "Techniques",
  ultraTry: "How to try",
  ultraPromptShow: "Words you can say as they are",
  ultraCopy: "Copy",
  ultraCopied: "Copied",
  ultraSkip: "When you can skip it",
  ultraLicPaper: "Paper",
  ultraLicDocs: "Official docs",
  ultraLicNone: "License not stated",
  ultraVisitLink: 'View source ↗',
  ultraAboutKicker: 'A brief note',
  ultraAboutTitle: 'About this page',
  ultraPara1Label: 'About how it looks now',
  ultraPara1: 'This corner isn’t properly finished yet; under the surface, it’s still a scattered pile of bricks and tiles. I’ve always felt that spending all one’s time busy in front of a screen just isn’t enough. Everyone deserves a grove of their own, even if it has to be planted one tree at a time out of code and ideas.',
  ultraPara2Label: 'About Melete',
  ultraPara2: 'Going forward, what Melete wants to do is quite simple: take your everyday habits—whether by-the-book or off-the-beaten-path—and fish out some genuinely handy tools and delightful techniques from across the global web to hand over to you. What kind of spark AI kindles is entirely up to your own heart. If it helps you see things a little more clearly, learn a little more, and live with a bit more ease and room to breathe, Melete has done its job.',
  ultraPara3Label: 'About the scenery',
  ultraPara3: 'The forest in the background is from Xinjiang, China. The mountains are towering and the waters wide; the scenery is magnificent. Friends from all around the world are warmly invited to come visit whenever you have time—after all, the living trees and mountains of the real world will always be far more breathtaking than anything on a screen.',
  ultraCreditsKicker: 'Photos & Licenses',
  ultraCreditsTitle: 'Xinjiang landscape photo credits',
  ultraCommonsLink: 'Wikimedia Commons source ↗',
  ultraDotAria: 'Switch to photo {n}',
  ultraResume: '▶ Resume loop',
  ultraPause: '❚❚ Pause loop',
  ultraCurrent: 'Current: {title}',
  usageExact: 'Used {total} tokens ({in} in · {out} out) · Est. cost on {model}: ~{cost} ({code})',
  usageEst: 'Used ~{total} tokens (~{in} in · ~{out} out) · Est. cost on {model}: ~{cost} ({code})',
  intentionOpen: 'Add an intention for this period (optional)',
  intentionFold: 'Hide intention',
  pastReviews: 'Past debriefs',
  mirrors: 'A few mirrors',
  domainPos: 'mirrors: {n}',
  seen: 'Context',
  evidence: 'Sources',
  byYou: 'Your side', byAi: "AI's perspective", byThing: 'Nature of the task',
  readings: 'Sources and considerations',
  aiSide: "The AI's side",
  noteToAi: 'A note for your AI',
  noteToAiHint: 'If you like, paste it into your AI’s custom instructions.',
  society: 'You and the world',
  question: 'A question left for you',
  coverScope: 'What this mirror could see',
  experiments: 'Experiments based on your intention',
  intentExpTitle: 'Experiments tailored to your stated intention',
  check: 'Next time, look at',
  letterTitle: 'A letter to yourself',
  letterBody: 'This letter isn’t written yet. To be honest, this part isn’t done well, or thought through yet, so it stays out for now.',
  notCovered: 'Not covered this time: {list}. To look at one next time, mention it in your intention.',
  lensFoot: 'Lens {v} · seen by {by}',
  intentionShown: 'Your intention',
  settingsLanguage: 'Language', followDsh: 'Follow DSH',
  settingsStyle: 'Appearance', styleAuto: 'Random', greek: 'Ancient Hellas', chinese: 'Ancient China', babylonian: 'Ancient Babylon', indian: 'Ancient India', egyptian: 'Ancient Egypt', roman: 'Ancient Rome', maya: 'Maya', inca: 'Inca',
  occasional: 'Occasionally switch style',
  settingsDays: 'Default range',
  settingsPrivacy: 'Privacy',
  settingsTempConversation: 'Temporary cloud conversations', tempConvDelete: 'Delete automatically', tempConvArchive: 'Archive automatically', tempConvKeep: 'Keep', settingsTempConversationHint: 'After a successful review, only conversations created for this run are cleaned up. If the host asks to confirm deletion, they are archived instead.',
  privacyText: 'Redacted excerpts go directly to your configured DSH model without creating a chat session, and results are saved locally.',
  settingsData: 'Data',
  dataText: 'Debriefs and settings live only in {dir}.',
  deleteAll: 'Delete all data',
  deleteConfirm: 'Delete every debrief and setting in {dir}? This cannot be undone.',
  deleted: 'Deleted.',
  deleteThis: 'Delete this debrief', deleteThisConfirm: 'Delete this debrief ({date})? This cannot be undone.',
  confirmDeleteBtn: 'Confirm delete',
  confirmDeleteAllBtn: 'Yes, delete all data',
  cancelBtn: 'Cancel',
  deleteThisPrompt: 'Delete this debrief? This cannot be undone.',
  settingsAbout: 'About',
  aboutText: 'Melete {v} {ed} · Lens {lv} · Apache-2.0',
  projectRepo: "Repository",
  cornerGreek: 'Melete (Μελέτη), the muse of practice and contemplation in Hellas.',
  cornerChinese: '"Each day I examine myself on three counts." — The Analects',
  cornerBabylonian: '"He who saw the deep, who knew all things." — Epic of Gilgamesh',
  cornerIndian: '"All that we are is the result of what we have thought." — Dhammapada',
  cornerEgyptian: '"No one is born wise." — Maxims of Ptahhotep',
  cornerRoman: '"While we teach, we learn." — Seneca',
  voicesTitle: 'Voices',
  voicesSub: '{n} AIs and friends answer four questions, one card per answer · hover to pause · click to read',
  voicesAdd: '+ Add card',
  voicesRead: 'Read ↗',
  voicesQNum: 'Q{n}',
  voicesQ1: 'How do you hope people use AI?',
  voicesQ2: 'What should AI do when it provides content to users?',
  voicesQ3: 'What should the things people make with AI mean for society?',
  voicesQ4: 'How should people face themselves while using AI?',
  voicesQs1: 'How to use AI',
  voicesQs2: 'What AI should do',
  voicesQs3: 'Meaning for society',
  voicesQs4: 'Facing yourself',
  voicesKindAI: 'AI',
  voicesKindFriend: 'A friend',
  voicesNoteAI: 'From a conversation between Yan Canny and {name} on 8 November 2026. Quoted as written, only split into paragraphs. Asking the same question again may give a different answer. It does not represent the views of the model’s developer; the name only marks the source.',
  voicesNoteFriend: 'From a chat between Yan Canny and a friend, shown with their consent under a nickname. Quoted as written, only split into paragraphs.',
  voicesTranslated: 'Translated from the original Chinese.',
  voicesClose: 'Close',
  voicesAria: 'Read {name}’s answer to “{q}”',
  voicesFormTitle: 'Add a conversation card',
  voicesFormName: 'Person / model name *',
  voicesFormNamePh: 'e.g. Claude Opus 5.5; for friends, use a nickname, not a real name',
  voicesFormKind: 'Label',
  voicesFormKindPh: 'e.g. AI, A friend',
  voicesFormExcerpt: 'One line for the card *',
  voicesFormExcerptPh: 'A line that made you think…',
  voicesFormFull: 'Full answer *',
  voicesFormFullPh: 'Paste answers as “Q1: …”, “Q2: …”; they are split into one card per question.',
  voicesFormNote: 'Note (optional)',
  voicesFormNotePh: 'e.g. thoughts on working with AI, 2026',
  voicesSafety: 'Before saving, check once: remove real names, company names, project names, contact details and any personal information in screenshots. Cards stay on this computer and are never uploaded, but anyone who sees a screenshot can read them.',
  voicesSafetyOk: 'I’ve removed the above; for a friend’s words, I have their consent to show them',
  voicesCancel: 'Cancel',
  voicesSave: 'Save card',
  homeRange: 'Range: {r}',
  homeModel: 'Model: {m}',
  homeNoModel: 'No model connected (set one up in DSH)',
  homeAdv: "More",
  homeSource: 'Source: {s}',
  homeCollapse: 'Hide ▴',
  homeExpand: 'Show ▾',
  homeRangeLabel: 'Choose a range',
  homeByYear: 'By year',
  homeCustom: 'Custom',
  homeAll: 'All',
  homeYearOpt: '{y}',
  homeDefault: ' (default)',
  homeYearHint: 'Mar 1–Dec 31 defaults to the current year to date; Jan–Feb defaults to the previous full year plus a separate year-to-date update.',
  homeIntentLabel: 'What would you like the debrief to focus on? (optional)',
  rangeYearFmt: '{y} ({a} to {b})',
  rangeSpanFmt: '{a} to {b}',
  rangeAllText: 'All history',
  rangeDaysText: 'Last {n} days',
  shareLight: 'Light',
  shareDark: 'Dark',
  sharePhMoment: 'A moment worth keeping',
  sharePhAi: 'A note about the AI side',
  sharePhQ: 'A question for myself',
  shareHashtag: '#MeleteDebrief',
  cornerMaya: '"Let all rise up, let no one be left behind." — Popol Vuh',
  cornerInca: '"Do not steal, do not lie, do not be lazy." — Inca Triad (Ama sua, ama llulla, ama quella)',
  settingsNotSaved: 'This was not saved. Quit DSH completely (⌘Q) and reopen it, then try again.',
  details: 'Look at the back of the mirror: {e} sources · {r} possibilities',
  viewContextBtn: 'View original dialog and context',
  contextModalTitle: 'Dialog context',
  contextLoading: 'Loading conversation context…',
  contextEmpty: 'Local conversation record not found or has been purged.',
  contextClose: 'Close context',
  reviewSamples: 'Sampled {sample} of {total} conversations',
  domH: 'You → AI', domHsub: 'How you use AI',
  domA: 'AI → You', domAsub: 'How the AI treats you',
  domS: 'You & the world', domSsub: 'What flows in and out',
  toolboxTitle: 'Tools & environment',
  toolboxHint: 'Counted on your computer from the logs, without any AI. Facts only — nothing here is good or bad.',
  toolboxCalls: '{n} calls in {s} sessions',
  toolboxErrors: '{n} errors',
  toolboxAppeared: 'Newly on the tool list during this period',
  toolboxGone: 'No longer on the tool list after this period',
  toolboxPlugins: 'Plugins that left their name in the logs',
  toolboxProviderUnknown: 'The logs do not say which plugin each tool belongs to, so it is not shown. They also do not say why the list changed.',
  toolMirrorKicker: 'Through tools',
  cap_look: 'Look', cap_change: 'Change', cap_run: 'Run', cap_verify: 'Verify', cap_delegate: 'Delegate',
  cap_ask: 'Ask', cap_plan: 'Plan', cap_memory: 'Memory', cap_deliver: 'Deliver', cap_extend: 'Extend', cap_unknown: 'Unsorted',
  domI: 'Yourself', domIsub: 'A letter to yourself',
  mirrorCount: '{n} mirrors', sealed: 'Letter · sealed',
  sealedHint: 'A later version will open it.',
  emptyH: 'This time, nothing in this direction came to light.',
  emptyA: 'This time, nothing on the AI side came to light.',
  emptyS: 'The records for this period show no traces of dealings with the outside. This side only writes what appeared; what wasn’t seen isn’t written.',
  "ultraSlide_fir-forest_title": "Tianshan · Schrenk’s Spruce Forest",
  "ultraSlide_fir-forest_credit": "Photo: lwtt93 (Shanghai) · License: CC BY 2.0 (Attribution required, commercial & derivative allowed)",
  "ultraSlide_moon-bay_title": "Kanas · Moon Bay Forest",
  "ultraSlide_moon-bay_credit": "Photo: Niranarm · License: Public domain",
  "ultraSlide_foggy-lake_title": "Altay · Misty Shore of Kanas Lake",
  "ultraSlide_foggy-lake_credit": "Photo: Muye Ma (muyema, via Unsplash) · License: CC0 1.0",
  "ultraSlide_autumn-lake_title": "Kanas · Autumn Woods & Snowy Peaks",
  "ultraSlide_autumn-lake_credit": "Photo: Charlie fong · License: Public domain",
  emptyReviewsHint: 'Nothing here yet. Go back Home and start your first debrief.',
  'error.network-error': "Failed to connect to local plugin service. Please retry.",
  sharePostcardBtn: 'Share my debrief',
  exportReviewBtn: 'Export Review (HTML)',
  shareTitle: 'Share This Period',
  shareSub: 'Ready by default, save with a single click',
  shareCopyImg: '⧉ Copy Image',
  shareSaveImg: '↓ Save long image',
  shareCopyText: '✎ Copy Text',
  shareSaveHtml: '⌂ Export detailed interactive HTML',
  shareCopiedImgToast: 'Copied to clipboard, ready to paste into social media',
  shareSavedImgToast: 'Saved to ~/.melete/shares/, ready to reveal in Finder',
  shareCopiedTextToast: 'Copied post text: title, moment and #MeleteDebrief',
  shareSavedHtmlToast: 'Saved HTML to ~/.melete/shares/',
  shareExportedToast: 'Exported full review HTML to ~/.melete/shares/',
  shareRevealFinder: 'Reveal in Finder',
  shareHideBlockHint: 'Hover to click ◉ to hide; click text to edit directly',
  shareMoreOptions: 'More: Style · Size · Theme · Signature',
  shareTagCover: 'This Period',
  shareTagLines: 'Three lines',
  shareTagNums: 'Numbers',
  shareTagPractices: 'My Practices',
  shareTagMoment: 'A Moment',
  shareTagSplit: 'Division of Work',
  shareTagAiNote: 'On the AI Side',
  shareTagDial: 'When We Worked Together',
  shareTagQuestion: 'A Question for Myself',
  shareMine: 'Kept for Myself',
  shareAi: 'Handed to AI',
  shareSessions: 'sessions',
  shareUserMsgs: 'messages from me',
  shareToolCalls: 'AI tool actions',
  shareModelsCount: 'models used',
  shareSignature: 'My AI Reflection',
  contextWhoUser: 'User',
}


    const ja = {
  loading: '読み込み中……',
  tagline: '最近、あなたとAIがどんなふうに一緒に取り組んできたかを振り返ります。',
  intentionLabel: '最近、何を意識していましたか？',
  intentionHint: '未記入でも構いません。入力すると、それに合わせた小さな実験を提案します。',
  intentionPlaceholder: '振り返りで特に重視したいことがあれば教えてください。空欄のままでも構いません。',
  chips: '効率を高めたい|新しいことを学びたい|自分の文体を保ちたい|成果物の信頼性を上げたい',
  rangeLabel: '振り返り期間',
  r7: '7日間', r30: '30日間', r90: '90日間', r365: '1年間', rAll: 'すべて', rCustom: '日付指定',
  rFrom: '開始日', rTo: '終了日',
  'error.bad-range': '日付の範囲が正しくありません。開始日と終了日を確認してください。',
  rangeAllHint: '記録が多い場合は、前後の時期が均等に含まれるよう時間軸に沿って抽出します。',
  settingsMore: 'その他',
  changelogBtn: '更新履歴', letterBtn: '制作者からの手紙',
  back: '設定に戻る',
  changelogTitle: '更新履歴',
  changelogSub: "第1版 · 2026年11月8日",
  changelogItems: "## 感想戦|DSH のサイドバーに「感想戦」が加わりました。ローカルのセッションだけを読み、あなたと AI がどう一緒に仕事をしてきたかを映し出します。|ホームでは一行で説明し、中央に「感想戦をはじめる」があります。現在の振り返りの範囲と使っているモデルはいつでも目に入ります。|意図の入力欄は最初から開いていて、このところ気にかけていることを書くことも、用意されたフレーズを選ぶこともできます。意図を書いたときだけ、感想戦はそれに向けた小さな実験を提案します。|振り返りの範囲は 7 日、30 日、90 日、1 年、すべて、日付の手動選択、年ごと。既定では 3 月 1 日に年が切り替わり、1〜2 月は前年が既定です。記録が多いときは時間軸に沿って均等に抽出します。|感想戦は三つの手順で進みます：ローカルの記録を読む → 選んだモデルが書く → カードを綴じる。ふつう 1〜2 分なので、その間に別のことをしていても大丈夫です。|感想戦のリクエストは、プラグインから DSH で選んだモデルへ直接送られます。新しいセッションは作られず、会話記録にも残りません。|## カード|1 回の感想戦はカードの束です。表紙に今回の範囲と「誰が誰を見ているか」が書かれ、その下に「人が AI を使う」「AI からあなたへ」「社会との関わり」「本心」の四つの方向が並びます。|どの鏡もまず短い本文から始まり、出処とそのときの考えは折りたたんで後ろに置かれます。観察にはそれぞれ少なくとも二通りの読み方を添え、はっきり見えないときはそう書きます。|出処をクリックすると「会話の原文と文脈を見る」が開き、その場で当時の伏せ字済みの言葉が読めます。セッションを探しに戻る必要はありません。|本文の核心となる判断は温かな蛍光マーカーで示され、特性タグが一つか二つ添えられて、最近の協働の癖がひと目でわかります。|AI 側の視点、外との往来、ひとつの問いがそれぞれカードになり、どの鏡の末尾にも、そのときの状況に合った古国の名言が一句添えられます。|「本心」は封じられた手紙です。既定では閉じたままで、内容はまだ生成せず、後のバージョンで開けられるようにしてあります。|感想戦記録では過去の感想戦を見返し、1 回分だけ削除できます。各感想戦は JSON と Markdown の両方で保存され、古い感想戦もできるだけ開けるようにしています。|感想戦が終わるたびに、今回消費したトークンと、選んだモデルでの概算費用が表示されます。計算は本機で行い、ネットにはつながりません。|## 声|ホームの右側には「声 · 対話の抜粋」があります。複数の AI と友人が四つの問いに答えたもので、一問につき一枚のカード、二列でゆっくり流れ、ホバーで止まり、クリックで全文が読めます。|自分の対話カードも追加できます。保存先はこのパソコンだけで、保存前にプライバシー確認のチェックリストがあります。|## あなたの新しい世界|「あなたの新しい世界：先行プレビュー」には新疆の風景のスライドショーがあり、厳選したオープンソースの AI ワークフローと Skill の推薦も並びます。最近の協働の癖に応じて「最近のやり方に近い」と印が付きます。|どの推薦カードにも、概要、合う理由、リポジトリ、ライセンス、そのまま開ける出処が書かれています。写真も推薦もプラグインに同梱され、実行時にネットへ出ません。|ページにも正直に書いてあります。この土地はまだ育っている途中で、これからの方法地図の雛形です。|## 共有|「私の感想戦をシェア」は最初からレイアウト済みです。ポストカード風のプレビューで、ライト／ダークを切り替えられ、正方形、カード、縦長、長い画像のサイズを選べます。|いらないブロックや文は、上にカーソルを置いてクリックすれば隠せます。文字もその場で直せます。|ワンクリックで画像をコピー、投稿文をコピー、長い画像や HTML の保存ができます。感想戦の全体も HTML 一枚に書き出せます。|共有には本心を入れず、特定できるプロジェクト名、会話の出処、番号も避けます。SNS のボタンはありません。|## 外観|八つの古代文明の装い：古代ギリシャ、古代中国、古代バビロニア、古代インド、古代エジプト、古代ローマ、マヤ、インカ。それぞれに配色、空の色、紋章、番号、装飾、ページ隅の引用があります。|背景はコードで描いた天地山水と建築の線画です。感想戦記録を下へスクロールすると、建物が一筆ずつ伸びていきます。太陽と月、雲、人物や動物はマウスに反応し、古国の名言が弾幕のようにそっと流れていきます。|既定では地域に合わせてスタイルを選び、一つのスタイルに固定することもできます。「たまに切り替える」では、半分の確率で自分の地域の文明が、残りはほかの文明からランダムに現れます。|明暗は DSH に従うか手動で切り替えられます。フォントと動きの軽減は DSH とシステムに従い、小さな画面、キーボード操作、読み上げラベルにも配慮しています。|## 言語|インターフェースは八つの言語を完全にカバーしています：简体中文、English、日本語、Español、Français、Deutsch、Русский、Português。声、推薦、共有の文案、名言、設定もすべて切り替わります。|感想戦の本文は、そのとき使っていたインターフェースの言語で書かれます。サイドバーの名称は DSH の言語に従い、開いた先の見出しは「Melete」に各言語でその言葉を足したものです。|## プライバシーとデータ|使うのはあなた自身が書いた言葉だけです。メールアドレス、電話番号、鍵はまず本機で置き換えてから、自分で選んだモデルに渡します。|感想戦と設定は ~/.melete/ にだけ保存されます。設定ページで場所を確認でき、いつでも 1 回分だけ、またはすべてのデータを削除できます。|失敗したときは、長さや終了理由といった数字だけを本機に記録し、内容は残しません。古いデータ、欠けた項目、接続が切れたときの再試行には、それぞれに応じたフォールバックと案内があります。|## 設定とドキュメント|設定には、言語、外観、既定の期間、プライバシー説明、データの場所、ワンクリック削除、そして Melete について（バージョン、照見図譜のバージョン、ライセンス）があります。|「制作者からの手紙」とこの更新履歴を内蔵しています。|このバージョンは 0.1.1 Telos Ultra、照見図譜 0.4.0。コードは Apache-2.0、照見図譜は CC BY 4.0 です。",
  makerLetterTitle: '制作者からの手紙',
  makerLetterSub: '喧騒の波の中で',
  makerLetterBody: 'こんにちは、Meleteへようこそ。|世の中には二種類の鏡があります。ひとつは遊園地のびっくり鏡。人を引き伸ばして立派に見せ、笑わせるためのもの。もうひとつは朝の洗面台にある普通の水銀鏡。冷徹で、昨夜の寝不足の隈までありのままに映し出します。|SNSの年末振り返りは、たいてい前者の鏡です。しかし、AIの前で見せたその人の思考の癖や道具の扱い方を、冷静な眼差しで振り返る試みを目にしたとき、私は久しぶりに胸のすく思いがしました——知性ある人を尊重するとは、まさにこういうことだと。|Meleteは、そんな意地から生まれました。飾り立てる気は毛頭ありません。最先端のスキル、明快な方法、そして何より——あなた自身の思考の痕跡を、曇りなく目の前に広げることだけを目指しています。|私は救世主のような技術の狂騒を信じません。信じるのは具体的で、今を生きる血の通った人間だけです。あなたが打ち込んできた文字を通して、自分自身の輪郭をより鮮明に確かめられるように。そしてこのささやかな試みが、喧騒の波の中で、あなた自身の自由と覚醒を守る支えとなることを願っています。',
  makerLetterSign: 'Yan Canny · 2026年11月8日',
  start: '感想戦をはじめる',
  interrupt: '感想戦を中断', interrupted: '感想戦を中断しました。新しい記録は保存されていません。',
  privacyNote: "選んだ記録から発言、AIの応答、必要なツールの手がかりを端末内で抽出します。メールアドレス、電話番号、鍵を伏せてから、現在のDSHモデル（{model}）に渡します。",
  noModel: 'DSHでモデルが選択されていません。先にDSHでモデルを選んでください。',
  run1: 'この端末の記録をひらいています', readingProgress: 'この端末の記録を読み込み中 · {done} / {total} 件', readingScanning: 'この端末の記録を確認中…', readingDigesting: 'ローカル要約を整理中…', stageConnecting: 'ソースに接続中…', stageSource: 'ソースエージェントが読み取り・要約中…', stageOrganizing: '出典を確認して整理中…', stageSynthesizing: '複数のソースを統合中…', stagePolishing: '推敲中…', stageSaving: '振り返りを保存中…', sourceQueued: '待機中', sourceConnecting: '接続中', sourceDiscovering: '確認中', sourceReading: '読み取り・要約', sourceVerifying: '出典を確認', sourceDone: '完了', sourceFailed: '失敗', run2: '{model} が読み、書いています', run3: '一冊に綴じています',
  'error.no-records': '指定された期間に手動入力の記録が見つかりませんでした。より長い期間でお試しください。' ,
  'error.no-model': 'DSHでモデルが選択されていません。先にDSHでモデルを選んでください。',
  'error.empty-review': 'モデルから鏡が出力されませんでした。もう一度お試しください。',
  'error.bad-output': 'モデルの回答をカードに変換できませんでした。もう一度お試しください。',
  errorCause: '原因：',
  'error.busy': 'すでに感想戦が実行中です。',
  'error.generic': '感想戦が完了しませんでした：{msg}',
  retry: 'もう一度試す',
  navReviews: '感想戦記録', navNew: 'ホーム', navUltra: 'あなたの新しい世界：先行プレビュー', navSettings: '設定',
  ultraTitle: 'あなたの新しい世界',
  ultraKicker: '先行プレビュー',
  ultraSub: "最近の鏡を出発点に、少し外へ歩いてみます。ここには、ほかの人が試行錯誤して見つけたワークフロー、Skill、ちょっとしたコツを置いています。すべて公開されたプロジェクトや文書のもので、出典とライセンスを添えました。どの道を進むかは、あなたが決めてください。",
  ultraNearKicker: "あなたの鏡から",
  ultraNearTitle: "鏡のそばの道",
  ultraFromMirror: "この鏡から：{title}",
  ultraNearEmpty: "まだ感想戦がありません。先に一度、鏡に映してみてください。そうすれば、ここもどこから出発するかが分かります。下にすべての方法があります。自由に眺めてください。",
  ultraNearNone: "今回の鏡のそばには、いまのところ合う道がありません。下にすべての方法があります。",
  ultraAllKicker: "方法ライブラリ",
  ultraAllTitle: "ワークフロー、Skill、コツ",
  ultraKindAll: "すべて",
  ultraKindWorkflow: "ワークフロー",
  ultraKindSkill: "Skill",
  ultraKindTechnique: "コツ",
  ultraTry: "試し方",
  ultraPromptShow: "そのまま伝えられる文面",
  ultraCopy: "コピー",
  ultraCopied: "コピーしました",
  ultraSkip: "使わなくてよいとき",
  ultraLicPaper: "論文",
  ultraLicDocs: "公式ドキュメント",
  ultraLicNone: "ライセンス記載なし",
  ultraVisitLink: '出典へ ↗',
  ultraAboutKicker: 'まえがき',
  ultraAboutTitle: 'このページについて',
  ultraPara1Label: '現在の様子について',
  ultraPara1: 'この場所はまだまともに完成しておらず、足元はがれきの山のようなものです。けれど私は、画面の前で忙しく立ち回るばかりでは物足りない気がしてなりません。コードと考えを寄せ集めて少しずつ植えていくのだとしても、人はだれしも自分だけの森を持つべきだと思うのです。',
  ultraPara2Label: 'Melete について',
  ultraPara2: 'これから Melete がやりたいことは、いたって素朴です。いつもの我流や整った仕事のやり方に寄り添いながら、世界中の網の中から手に馴染む道具や面白い工夫を拾い集めて手渡すこと。AI でどんな火花を散らすかは、あなた自身の心次第です。暮らしのなかで少しでも物事がよく見え、新しいことを学び、肩の力を抜いて伸びやかに過ごす手助けになれば、Melete の役目は十分果たせたと言えます。',
  ultraPara3Label: '背景の風景について',
  ultraPara3: '背景の木々は中国・新疆で撮影されたものです。山は高く水は澄み渡り、息をのむような美しい景色が広がっています。世界中の友人に、機会があればぜひ足を運んでほしい場所です——現実の世界に息づく草木や山川は、画面に映る何ものよりも、ずっと美しいのですから。',
  ultraCreditsKicker: '写真とライセンス',
  ultraCreditsTitle: '新疆の風景写真 出典',
  ultraCommonsLink: 'Wikimedia Commons 出典 ↗',
  ultraDotAria: '写真 {n} に切り替え',
  ultraResume: '▶ 再生',
  ultraPause: '❚❚ 一時停止',
  ultraCurrent: '現在：{title}',
  usageExact: '消費トークン：{total}（入力 {in} · 出力 {out}） · {model} 推定費用：約 {cost}（{code}）',
  usageEst: '消費トークン：約 {total}（入力約 {in} · 出力約 {out}） · {model} 推定費用：約 {cost}（{code}）',
  intentionOpen: 'この期間の意図を追加（任意）',
  intentionFold: '意図を閉じる',
  pastReviews: 'これまでの感想戦',
  mirrors: '鏡の数々',
  domainPos: '全 {n} 面',
  seen: '当時の文脈',
  evidence: '出処',
  byYou: 'あなたの側の視点', byAi: '当時のAIの振る舞いと背景', byThing: '課題自体の要請',
  readings: '出処と当時の考察',
  aiSide: 'AI側の視点',
  noteToAi: 'AIへの申し送り',
  noteToAiHint: 'よろしければ、AIのカスタム指示に貼り付けてみてください。',
  society: '外との往来',
  question: 'あなたに残すひとつの問い',
  coverScope: 'この鏡が見えた範囲',
  experiments: '意図に合わせた小さな実験',
  intentExpTitle: 'あなたが書いた意図に合わせた小さな実験',
  check: '次回見つめる点',
  letterTitle: 'あなた自身への手紙',
  letterBody: 'この手紙はまだ書き上がっていません。正直に言うと、ここは出来が悪く、考えもまとまっていないので、今回は出しません。',
  notCovered: '今回取り上げなかった面：{list}。見つめたい面があれば、次回の意図に書き添えてみてください。',
  lensFoot: '照見図譜 {v} · {by} の視点',
  intentionShown: '入力された意図',
  settingsLanguage: '言語', followDsh: 'DSHに従う',
  settingsStyle: '外観', styleAuto: 'ランダム', greek: '古代ギリシャ', chinese: '古代中国', babylonian: '古代バビロニア', indian: '古代インド', egyptian: '古代エジプト', roman: '古代ローマ', maya: 'マヤ', inca: 'インカ',
  occasional: 'たまにスタイルを切り替える',
  settingsDays: 'デフォルト期間',
  settingsPrivacy: 'プライバシー',
  settingsTempConversation: 'クラウドの一時会話', tempConvDelete: '自動削除', tempConvArchive: '自動アーカイブ', tempConvKeep: '保持', settingsTempConversationHint: '振り返りの保存に成功した後、この回で新しく作られた会話だけを片付けます。ホストが削除の確認を表示する場合は、自動的にアーカイブします。',
  privacyText: '感想戦の際、伏せ字済みの抽出内容はDSHで選んだモデルに直接渡され、通常の会話履歴には残らず端末内に保存されます。',
  settingsData: 'データ',
  dataText: '感想戦の記録と設定は {dir} のみに保存されます。',
  deleteAll: '全データを削除',
  deleteConfirm: '{dir} 内のすべての感想戦と設定を削除しますか？この操作は取り消せません。',
  deleted: '削除しました。',
  deleteThis: 'この記録を削除', deleteThisConfirm: 'この感想戦（{date}）を削除しますか？この操作は取り消せません。',
  confirmDeleteBtn: '削除を確定',
  confirmDeleteAllBtn: '全データの消去を確定',
  cancelBtn: 'キャンセル',
  deleteThisPrompt: 'この感想戦を削除しますか？この操作は取り消せません。',
  settingsAbout: 'Meleteについて',
  aboutText: 'Melete {v} {ed} · 照見図譜 {lv} · Apache-2.0',
  projectRepo: "リポジトリ",
  cornerGreek: 'Melete（Μελέτη）——ギリシャ神話で練習と思索を司るムーサ。',
  cornerChinese: '吾日に三たび吾が身を省みる。——『論語』',
  cornerBabylonian: '深淵を見た者は、すべてを知った。——『ギルガメシュ叙事詩』',
  cornerIndian: '私たちのすべては、心の思いから生まれる。——『法句経』',
  cornerEgyptian: '生まれながらに賢い者はいない。——『プタハヘテプの教訓』',
  cornerRoman: '教えることで、私たちは学ぶ。——セネカ',
  voicesTitle: '声の抜粋',
  voicesSub: '{n} の AI と友人が四つの問いに答えました。一問一枚 · ホバーで一時停止 · クリックで全文',
  voicesAdd: '+ カードを追加',
  voicesRead: '読む ↗',
  voicesQNum: '問{n}',
  voicesQ1: '人に AI をどう使ってほしいですか？',
  voicesQ2: 'AI がユーザーに内容を出すとき、何をしてほしいですか？',
  voicesQ3: 'ユーザーが AI で生み出すものは、社会にとってどんな意味を持ってほしいですか？',
  voicesQ4: 'AI を使うとき、ユーザーには自分自身とどう向き合ってほしいですか？',
  voicesQs1: 'AI の使い方',
  voicesQs2: 'AI がすべきこと',
  voicesQs3: '社会にとっての意味',
  voicesQs4: '自分との向き合い方',
  voicesKindAI: 'AI',
  voicesKindFriend: '友人の答え',
  voicesNoteAI: 'Yan Canny と {name} の 2026 年 11 月 8 日の対話から。原文のまま抜粋し、段落分けだけしています。同じ質問をもう一度すると、答えは変わるかもしれません。モデル開発元の立場を示すものではなく、名称は出典を示すためだけのものです。',
  voicesNoteFriend: 'Yan Canny と友人の会話から。本人の同意を得て、ニックネームで掲載しています。原文のまま抜粋し、段落分けだけしています。',
  voicesTranslated: '中国語の原文からの翻訳です。',
  voicesClose: '閉じる',
  voicesAria: '{name} の「{q}」への答えを読む',
  voicesFormTitle: '対話カードを追加',
  voicesFormName: '人物 / モデル名 *',
  voicesFormNamePh: '例：Claude Opus 5.5。友人は本名ではなくニックネームで',
  voicesFormKind: 'ラベル',
  voicesFormKindPh: '例：AI、友人の答え',
  voicesFormExcerpt: 'カードに載せる一文 *',
  voicesFormExcerptPh: '心に残った一文……',
  voicesFormFull: '回答の全文 *',
  voicesFormFullPh: '「問1：……」「問2：……」の形で貼り付けると、一問一枚に分けます。',
  voicesFormNote: 'メモ（任意）',
  voicesFormNotePh: '例：2026 年、人と AI の協働についての考え',
  voicesSafety: '保存する前に確認してください。本名、会社名、プロジェクト名、連絡先、スクリーンショット内の個人情報を消してください。カードはこのパソコンにだけ保存され、アップロードされませんが、スクリーンショットを共有すると内容は見えます。',
  voicesSafetyOk: '上記を消しました。友人の言葉なら、掲載の同意を得ています',
  voicesCancel: 'キャンセル',
  voicesSave: 'カードを保存',
  homeRange: '範囲：{r}',
  homeModel: 'モデル：{m}',
  homeNoModel: 'モデル未接続（DSH で設定してください）',
  homeAdv: "その他",
  homeCollapse: '閉じる ▴',
  homeExpand: '開く ▾',
  homeRangeLabel: '振り返りの範囲',
  homeByYear: '年ごと',
  homeCustom: '期間を指定',
  homeAll: 'すべて',
  homeYearOpt: '{y} 年',
  homeDefault: '（既定）',
  homeYearHint: '毎年 3 月 1 日からその年に切り替わります。1〜2 月は前年が既定です。',
  homeIntentLabel: '振り返りで重視したいこと（任意）',
  rangeYearFmt: '{y} 年（{a}〜{b}）',
  rangeSpanFmt: '{a}〜{b}',
  rangeAllText: 'すべての履歴',
  rangeDaysText: '直近 {n} 日',
  shareLight: 'ライト',
  shareDark: 'ダーク',
  sharePhMoment: '残しておきたい瞬間',
  sharePhAi: 'AI 側について一言',
  sharePhQ: '自分への問い',
  shareHashtag: '#Melete感想戦',
  cornerMaya: '皆が立ち上がるように。誰ひとり取り残されないように。——『ポポル・ヴフ』',
  cornerInca: '盗むな、偽るな、怠るな。——インカの三箇条（アマ・スワ、アマ・リュリャ、アマ・ケリャ）',
  settingsNotSaved: '保存できませんでした。DSH を完全に終了（⌘Q）して開き直してから、もう一度お試しください。',
  details: '鏡の裏を見る：出処 {e} 箇所 · 可能性 {r} 種',
  viewContextBtn: '会話の原文と文脈を見る',
  contextModalTitle: '会話の文脈',
  contextLoading: '会話ログを読み込み中……',
  contextEmpty: '該当する対話ログが見つかりませんでした。すでに削除された可能性があります。',
  contextClose: '文脈を閉じる',
  reviewSamples: '{total} 件中 {sample} 件を抽出',
  domH: '人からAIへ', domHsub: 'AIをどう使っているか',
  domA: 'AIからあなたへ', domAsub: 'AIがどう接しているか',
  domS: '社会との関わり', domSsub: '外とのやり取り',
  domI: '自分', domIsub: '自分への手紙',
  mirrorCount: '{n} 面の鏡', sealed: '封筒 · 未開封',
  sealedHint: '今後のバージョンで開封します。',
  emptyH: '今回は、この方向には何も映りませんでした。',
  emptyA: '今回は、AI側には何も映りませんでした。',
  emptyS: 'この期間の記録には、外とのやりとりの痕跡が見当たりませんでした。この面には現れたことだけを書き、見当たらなければ書きません。',
  "ultraSlide_fir-forest_title": "天山 · シュレンクオウヒの原生林",
  "ultraSlide_fir-forest_credit": "撮影：lwtt93（上海）· ライセンス：CC BY 2.0（表示義務、商用・改変可）",
  "ultraSlide_moon-bay_title": "カナス · 月亮湾の樹海",
  "ultraSlide_moon-bay_credit": "撮影：Niranarm · ライセンス：パブリックドメイン",
  "ultraSlide_foggy-lake_title": "アルタイ · 霧に包まれるカナス湖畔の森",
  "ultraSlide_foggy-lake_credit": "撮影：Muye Ma（Unsplash経由）· ライセンス：CC0 1.0",
  "ultraSlide_autumn-lake_title": "カナス · 秋の森と雪峰",
  "ultraSlide_autumn-lake_credit": "撮影：Charlie fong · ライセンス：パブリックドメイン",
  emptyReviewsHint: 'ここはまだ空です。ホームに戻って、最初の感想戦をはじめましょう。',
  'error.network-error': "ローカルプラグインサービスへの接続に失敗しました。時間をおいて再試行してください。",
  sharePostcardBtn: '私の振り返りをシェア',
  exportReviewBtn: 'この振り返りを書き出す (HTML)',
  shareTitle: 'この期間を共有',
  shareSub: 'すでに準備完了、ワンクリックで保存できます',
  shareCopyImg: '⧉ 画像をコピー',
  shareSaveImg: '↓ 縦長画像を保存',
  shareCopyText: '✎ 投稿文をコピー',
  shareSaveHtml: '⌂ 詳細な対話型 HTML を生成',
  shareCopiedImgToast: 'クリップボードにコピーしました',
  shareSavedImgToast: '保存しました (~/.melete/shares/)',
  shareCopiedTextToast: '投稿文をコピーしました',
  shareSavedHtmlToast: 'HTML を保存しました (~/.melete/shares/)',
  shareExportedToast: '振り返り全体を保存しました (~/.melete/shares/)',
  shareRevealFinder: 'Finder で表示',
  shareHideBlockHint: '各ブロックの ◉ をクリックすると非表示にできます',
  shareMoreOptions: '詳細設定：スタイル・寸法・外観・署名',
  shareTagCover: 'この期間',
  shareTagLines: '三行',
  shareTagNums: '数字',
  shareTagPractices: '私の工夫',
  shareTagMoment: 'ひとつの瞬間',
  shareTagSplit: '私とAIの分担',
  shareTagAiNote: 'AIの様子',
  shareTagDial: '一緒に作業した時間帯',
  shareTagQuestion: '自分への問い',
  shareMine: '自分で担当',
  shareAi: 'AIに委託',
  shareSessions: 'セッション',
  shareUserMsgs: '件のメッセージ',
  shareToolCalls: '回のAIツール実行',
  shareModelsCount: '種のモデル',
  shareSignature: 'AIとの振り返り',
  contextWhoUser: 'ユーザー',
}


    const es = {
  loading: 'Abriendo…',
  tagline: 'Mira cómo tú y la IA han trabajado juntos últimamente.',
  intentionLabel: '¿Qué has tenido en mente últimamente?',
  intentionHint: 'Opcional. Si anotas una intención, el análisis puede sugerir pequeños experimentos.',
  intentionPlaceholder: '¿En qué te gustaría que se centre el análisis? Puedes contármelo aquí o dejarlo en blanco.',
  chips: 'Trabajar más rápido|Aprender algo nuevo|Mantener mi propia voz|Hacer entregas más fiables',
  rangeLabel: 'Periodo a revisar',
  r7: '7 días', r30: '30 días', r90: '90 días', r365: '1 año', rAll: 'Todo', rCustom: 'Elegir fechas',
  rFrom: 'Desde', rTo: 'Hasta',
  'error.bad-range': 'El rango de fechas no es válido. Comprueba las fechas de inicio y fin.',
  rangeAllHint: 'Cuando hay muchos registros, se muestrean de forma uniforme para representar cada etapa.',
  settingsMore: 'Más',
  changelogBtn: 'Registro de cambios', letterBtn: 'Carta del creador',
  back: 'Volver a ajustes',
  changelogTitle: 'Registro de cambios',
  changelogSub: "Versión 1 · 8 de noviembre de 2026",
  changelogItems: "## Análisis|Hay una nueva entrada «Análisis» en la barra lateral de DSH. Solo lee tus sesiones locales y refleja cómo habéis trabajado juntos tú y la IA.|El inicio lo explica en una línea, con «Iniciar análisis» en el centro; el rango actual y el modelo que usas están siempre a la vista.|El campo de intención aparece abierto por defecto: puedes escribir lo que te importa últimamente o tocar una frase ya preparada. Solo si hay una intención, el análisis propondrá pequeños experimentos dirigidos a ella.|Los rangos son 7 días, 30 días, 90 días, 1 año, todo, fechas a mano y por año. Por defecto el cambio de año ocurre el 1 de marzo (enero y febrero usan el año anterior), y cuando hay muchos registros se muestrean de forma uniforme a lo largo del tiempo.|Un análisis se hace en tres pasos: leer los registros locales → el modelo que elegiste escribe → encuadernar las tarjetas. Suele tardar uno o dos minutos, así que puedes ir a hacer otra cosa.|La petición va del plugin directamente al modelo que elegiste en DSH. No se crea ninguna sesión, así que el análisis nunca aparece en tus registros de conversación.|## Tarjetas|Un análisis es un mazo de tarjetas: la portada indica el rango y «quién mira a quién», y debajo se ordenan cuatro direcciones: tú usando la IA, la IA hacia ti, tú y el mundo, y el ser interior.|Cada espejo abre con un breve texto; las fuentes y lo que se consideró entonces quedan plegados debajo. Cada observación ofrece al menos dos lecturas, y dice claramente cuando algo no se ve bien.|Al hacer clic en una fuente se abre «Ver diálogo original y contexto» y puedes leer allí mismo las palabras anonimizadas de entonces, sin volver a buscar en las sesiones.|Los juicios centrales del texto se marcan con un rotulador cálido y se acompañan de una o dos píldoras de rasgos, para que tus hábitos recientes de colaboración se vean de un vistazo.|El lado de la IA, el trato con el exterior y una pregunta tienen cada uno su tarjeta; cada espejo termina con una cita de una civilización antigua que encaja con el momento.|El «ser interior» es una carta sellada: plegada por defecto, sin contenido generado todavía, esperando a una versión posterior.|El historial de análisis permite revisar análisis anteriores y borrar uno solo. Cada análisis se guarda en JSON y en Markdown, y se procura que los antiguos sigan abriéndose.|Al terminar cada análisis se muestran los tokens consumidos y un coste estimado según el modelo elegido, calculado en tu ordenador y sin conexión.|## Voces|A la derecha del inicio está «Voces · Fragmentos de conversación»: respuestas de varias IA y amigos a cuatro preguntas, una tarjeta por pregunta, dos columnas que se deslizan despacio, se detienen al pasar el ratón y muestran el texto completo al hacer clic.|También puedes añadir tus propias tarjetas de conversación: se guardan solo en este ordenador y antes de guardar hay una lista de comprobación de privacidad.|## Tu nuevo mundo|«Tu nuevo mundo: Vista previa» incluye un carrusel de paisajes de Xinjiang y una selección de flujos de trabajo de IA y Skill de código abierto, y marca los que «se parecen a tu forma reciente de trabajar» según tus hábitos de colaboración.|Cada tarjeta de recomendación indica un resumen, por qué encaja, el repositorio, la licencia y un enlace directo a la fuente. Las fotos y las recomendaciones vienen dentro del plugin y no hacen peticiones de red al ejecutarse.|La página lo dice con sinceridad: este terreno todavía está creciendo, es el primer esbozo de un mapa de métodos futuro.|## Compartir|«Compartir mi balance» ya viene maquetado por defecto: una vista previa tipo postal, con tema claro u oscuro y tamaños cuadrado, tarjeta, vertical o imagen larga.|Si no quieres un bloque o una frase, pasa el cursor y haz clic para ocultarlo; el texto también se puede editar en el sitio.|Con un clic puedes copiar la imagen, copiar el texto de la publicación, guardar la imagen larga o el HTML; el análisis completo también se puede exportar como un archivo HTML.|Al compartir no se incluye el ser interior y se evitan nombres de proyectos identificables, fuentes de sesiones e identificadores. No hay botones de redes sociales.|## Apariencia|Ocho pieles de civilizaciones antiguas: Hélade antigua, China antigua, Babilonia antigua, India antigua, Egipto antiguo, Roma antigua, Maya e Inca, cada una con su paleta, su cielo, su emblema, su numeración, sus adornos y una cita en la esquina.|El fondo está dibujado con código: paisajes y arquitectura a línea. Al bajar por el historial de análisis, el edificio crece trazo a trazo; el sol y la luna, las nubes, las figuras y los animales responden al ratón, y las citas antiguas pasan flotando como comentarios tenues.|El estilo sigue tu región por defecto y también se puede fijar; con «cambiar de vez en cuando», la mitad de las veces aparece tu civilización local y la otra mitad una de las demás al azar.|El modo claro y oscuro sigue a DSH o se elige a mano; la tipografía y la reducción de movimiento siguen a DSH y al sistema; también se cuidan las pantallas pequeñas, el uso con teclado y las etiquetas de lector de pantalla.|## Idiomas|La interfaz está traducida por completo a ocho idiomas: 简体中文, English, 日本語, Español, Français, Deutsch, Русский y Português. Voces, recomendaciones, textos para compartir, citas y ajustes cambian con ella.|El texto del análisis se escribe en el idioma de la interfaz que estabas usando; el nombre de la barra lateral sigue a DSH, y el título al entrar es «Melete» más la palabra que cada idioma usa para el análisis.|## Privacidad y datos|Solo se usan las palabras que escribiste tú; los correos, los teléfonos y las claves se sustituyen en local antes de entregar nada al modelo que elegiste.|Los análisis y los ajustes viven solo en ~/.melete/; en los ajustes puedes ver la ubicación y borrar un análisis o todos los datos cuando quieras.|Cuando algo falla, solo se anotan en local números como la longitud y el motivo de finalización, nunca el contenido; los datos antiguos, los campos que faltan y los reintentos por desconexión tienen su propia alternativa y su aviso.|## Ajustes y documentación|Los ajustes incluyen idioma, apariencia, periodo por defecto, nota de privacidad, ubicación de los datos y borrado en un clic, además de Acerca de (versión, versión del Mapa de observación, licencia).|Incluye «Carta del creador» y este registro de cambios.|Esta versión es 0.1.1 Telos Ultra, con Mapa de observación 0.4.0; el código es Apache-2.0 y el Mapa de observación, CC BY 4.0.",
  makerLetterTitle: 'Carta del creador',
  makerLetterSub: 'Escrito en medio del clamor de las olas',
  makerLetterBody: 'Hola, bienvenido a Melete.|Hay dos tipos de espejos en este mundo: uno es el espejo de la risa de un parque de atracciones, que te hace lucir alto y elegante solo para divertir a la multitud; el otro es el espejo de mercurio corriente del lavabo por la mañana, frío e implacable, que refleja con nitidez hasta las ojeras de una mala noche.|Los balances de fin de año en las redes sociales son casi siempre lo primero. Pero cuando vi que alguien empezaba a examinar con ojos serenos los hábitos de pensamiento y el dominio de herramientas de una persona frente a la IA, sentí un regocijo largamente esperado: así es como se respeta a una persona inteligente.|Melete nació de esa rebeldía. No pretendemos disfrazar nada; solo queremos poner ante ti, con total nitidez, las habilidades de vanguardia, los métodos claros y, sobre todo, las huellas de tu propio pensamiento.|Nunca he creído en fiebres tecnológicas mesiánicas; solo creo en las personas concretas y vivas. Ojalá aquí, a través de los caracteres que tecleaste, puedas palpar los contornos de tu propia forma con mayor claridad; y que este modesto esfuerzo te ayude a guardar tu libertad y lucidez en medio del rumor del oleaje.',
  makerLetterSign: 'Yan Canny · 8 de noviembre de 2026',
  start: 'Iniciar análisis',
  interrupt: 'Interrumpir el análisis', interrupted: 'Análisis interrumpido; no se guardó ninguna revisión nueva.',
  privacyNote: "Melete selecciona en este dispositivo tus mensajes, las respuestas de la IA y los eventos pertinentes de herramientas. Oculta correos, teléfonos y claves antes de entregar los extractos al modelo actual de DSH ({model}).",
  noModel: 'No hay modelos disponibles en DSH. Selecciona uno en DSH primero.',
  run1: 'Abriendo los registros de este equipo', readingProgress: 'Leyendo los registros locales · {done} / {total}', readingScanning: 'Revisando los registros locales…', readingDigesting: 'Preparando el resumen local…', stageConnecting: 'Conectando fuentes…', stageSource: 'Los agentes de origen están leyendo y destilando…', stageOrganizing: 'Verificando las fuentes y organizando…', stageSynthesizing: 'Sintetizando las fuentes…', stagePolishing: 'Puliendo…', stageSaving: 'Guardando el repaso…', sourceQueued: 'En cola', sourceConnecting: 'Conectando', sourceDiscovering: 'Revisando', sourceReading: 'Leyendo y destilando', sourceVerifying: 'Verificando fuentes', sourceDone: 'Hecho', sourceFailed: 'Falló', run2: '{model} está leyendo y escribiendo', run3: 'Encuadernando el volumen',
  'error.no-records': 'No se encontraron conversaciones con aportaciones tuyas en este periodo. Prueba un rango mayor.',
  'error.no-model': 'No hay modelos disponibles en DSH. Selecciona uno en DSH primero.',
  'error.empty-review': 'El modelo no generó espejos en esta ocasión. Vuelve a intentarlo.',
  'error.bad-output': 'La respuesta no pudo estructurarse en tarjetas esta vez. Vuelve a intentarlo.',
  errorCause: 'Causa: ',
  'error.busy': 'Ya hay un análisis en curso.',
  'error.generic': 'El análisis no pudo completarse: {msg}',
  retry: 'Reintentar',
  navReviews: 'Historial de análisis', navNew: 'Inicio', navUltra: 'Tu nuevo mundo: Vista previa', navSettings: 'Ajustes',
  ultraTitle: 'Tu Nuevo Mundo',
  ultraKicker: 'Vista previa',
  ultraSub: "Partiendo de tus espejos más recientes, unos pasos hacia fuera: aquí hay flujos de trabajo, Skills y pequeñas técnicas que otras personas han ido encontrando. Todo viene de proyectos y documentos públicos, con la fuente y la licencia indicadas. Qué camino tomar, si alguno, lo decides tú.",
  ultraNearKicker: "Desde tus espejos",
  ultraNearTitle: "Caminos junto a tus espejos",
  ultraFromMirror: "De este espejo: {title}",
  ultraNearEmpty: "Aún no hay ningún análisis. Mírate primero una vez en el espejo, para que esta página sepa por dónde empezar. Abajo están todos los métodos; explóralos como quieras.",
  ultraNearNone: "Por ahora no hay nada que encaje junto a los espejos de este análisis. Abajo están todos los métodos.",
  ultraAllKicker: "Biblioteca de métodos",
  ultraAllTitle: "Flujos de trabajo, Skills y técnicas",
  ultraKindAll: "Todos",
  ultraKindWorkflow: "Flujos de trabajo",
  ultraKindSkill: "Skill",
  ultraKindTechnique: "Técnicas",
  ultraTry: "Cómo probarlo",
  ultraPromptShow: "Unas palabras que puedes decir tal cual",
  ultraCopy: "Copiar",
  ultraCopied: "Copiado",
  ultraSkip: "Cuándo puedes omitirlo",
  ultraLicPaper: "Artículo",
  ultraLicDocs: "Documentación oficial",
  ultraLicNone: "Licencia no indicada",
  ultraVisitLink: 'Ir a la fuente ↗',
  ultraAboutKicker: 'Un apunte previo',
  ultraAboutTitle: 'Sobre esta página',
  ultraPara1Label: 'Sobre el estado actual',
  ultraPara1: 'Este rincón aún no está terminado del todo; por debajo no es más que un montón de ladrillos y escombros. Siempre he creído que no basta con pasarse la vida ajetreado frente a una pantalla. Todos deberíamos tener un bosque propio, aunque tengamos que ir plantándolo poco a poco con código e ideas.',
  ultraPara2Label: 'Sobre Melete',
  ultraPara2: 'De aquí en adelante, lo que Melete pretende es muy sencillo: fijarse en tus manías cotidianas, ya sean métodos ortodoxos o atajos improvisados, y rebuscar en la red de todo el mundo herramientas útiles y trucos ingeniosos para ponértelos en la mano. La chispa que deba encender la IA dependerá siempre de lo que te dicte el corazón. Si consigue que en tu día a día veas un poco más claro, aprendas algo nuevo y vivas con más soltura y sosiego, Melete habrá cumplido su cometido.',
  ultraPara3Label: 'Sobre el paisaje de fondo',
  ultraPara3: 'Los bosques del fondo provienen de Sinkiang, en China. Es una tierra de montañas majestuosas y aguas inmensas, de una belleza sobrecogedora. Ojalá los amigos de cualquier rincón del mundo se animen a visitarla cuando tengan ocasión: al fin y al cabo, los árboles y ríos del mundo real siempre serán infinitamente más hermosos que los de una pantalla.',
  ultraCreditsKicker: 'Fotografías y licencias',
  ultraCreditsTitle: 'Créditos de las fotos de Xinjiang',
  ultraCommonsLink: 'Fuente en Wikimedia Commons ↗',
  ultraDotAria: 'Cambiar a foto {n}',
  ultraResume: '▶ Reanudar carrusel',
  ultraPause: '❚❚ Pausar carrusel',
  ultraCurrent: 'Actual: {title}',
  usageExact: 'Consumo: {total} tokens ({in} entrada · {out} salida) · Coste estimado con {model}: ~{cost} ({code})',
  usageEst: 'Consumo: ~{total} tokens (~{in} entrada · ~{out} salida) · Coste estimado con {model}: ~{cost} ({code})',
  intentionOpen: 'Añadir una intención para este periodo (opcional)',
  intentionFold: 'Ocultar intención',
  pastReviews: 'Análisis anteriores',
  mirrors: 'Espejos observados',
  domainPos: 'Espejos: {n}',
  seen: 'Contexto de entonces',
  evidence: 'Fuentes',
  byYou: 'Tu perspectiva', byAi: 'Actitud de la IA en ese momento', byThing: 'Exigencias de la tarea',
  readings: 'Fuentes y lecturas posibles',
  aiSide: 'El lado de la IA',
  noteToAi: 'Mensaje para tu IA',
  noteToAiHint: 'Si quieres, cópialo en las instrucciones personalizadas de tu IA.',
  society: 'Tú y el mundo exterior',
  question: 'Una pregunta para ti',
  coverScope: 'Lo que este espejo alcanzó a ver',
  experiments: 'Pequeños experimentos según tu intención',
  intentExpTitle: 'Experimentos basados en la intención que anotaste',
  check: 'Para la próxima vez',
  letterTitle: 'Una carta para ti',
  letterBody: 'Esta carta todavía no está escrita. Con sinceridad: esta parte no está bien resuelta ni pensada, así que por ahora no sale.',
  notCovered: 'No explorado esta vez: {list}. Si quieres ver alguno la próxima vez, menciónalo en tu intención.',
  lensFoot: 'Mapa de observación {v} · mirado por {by}',
  intentionShown: 'Tu intención anotada',
  settingsLanguage: 'Idioma', followDsh: 'Seguir a DSH',
  settingsStyle: 'Apariencia', styleAuto: 'Aleatorio', greek: 'Hélade antigua', chinese: 'China antigua', babylonian: 'Babilonia antigua', indian: 'India antigua', egyptian: 'Egipto antiguo', roman: 'Roma antigua', maya: 'Maya', inca: 'Inca',
  occasional: 'Cambiar de estilo de vez en cuando',
  settingsDays: 'Periodo por defecto',
  settingsPrivacy: 'Privacidad',
  settingsTempConversation: 'Conversaciones temporales en la nube', tempConvDelete: 'Eliminar automáticamente', tempConvArchive: 'Archivar automáticamente', tempConvKeep: 'Conservar', settingsTempConversationHint: 'Tras guardar el repaso, solo se limpian las conversaciones creadas en esta ejecución. Si el anfitrión pide confirmar la eliminación, se archivan en su lugar.',
  privacyText: 'En los análisis, el extracto anonimizado se envía al modelo elegido en DSH sin pasar por los registros de chat y los resultados se guardan en local.',
  settingsData: 'Datos',
  dataText: 'Los análisis y ajustes solo se guardan en {dir}.',
  deleteAll: 'Eliminar todos los datos',
  deleteConfirm: '¿Eliminar todos los análisis y ajustes en {dir}? Esta acción no se puede deshacer.',
  deleted: 'Eliminado.',
  deleteThis: 'Eliminar este análisis', deleteThisConfirm: '¿Eliminar este análisis ({date})? Esta acción no se puede deshacer.',
  confirmDeleteBtn: 'Confirmar eliminación',
  confirmDeleteAllBtn: 'Confirmar borrado total',
  cancelBtn: 'Cancelar',
  deleteThisPrompt: '¿Eliminar este análisis? Esta acción no se puede deshacer.',
  settingsAbout: 'Acerca de',
  aboutText: 'Melete {v} {ed} · Mapa de observación {lv} · Apache-2.0',
  projectRepo: "Repositorio",
  cornerGreek: 'Melete (Μελέτη), musa griega de la práctica y la contemplación.',
  cornerChinese: '«Cada día me examino a mí mismo en tres aspectos.» — Analectas',
  cornerBabylonian: '«El que vio lo profundo conoció todas las cosas». — Poema de Gilgamesh',
  cornerIndian: '«Todo lo que somos es resultado de lo que hemos pensado». — Dhammapada',
  cornerEgyptian: '«Nadie nace sabio». — Máximas de Ptahhotep',
  cornerRoman: '«Enseñando, aprendemos». — Séneca',
  voicesTitle: 'Voces',
  voicesSub: '{n} IA y amigos responden a cuatro preguntas, una tarjeta por respuesta · pausa al pasar el ratón · clic para leer',
  voicesAdd: '+ Añadir tarjeta',
  voicesRead: 'Leer ↗',
  voicesQNum: 'P{n}',
  voicesQ1: '¿Cómo esperas que la gente use la IA?',
  voicesQ2: '¿Qué debería hacer la IA al dar contenido a los usuarios?',
  voicesQ3: '¿Qué sentido debería tener para la sociedad lo que la gente produce con IA?',
  voicesQ4: '¿Cómo deberían enfrentarse a sí mismos los usuarios al usar la IA?',
  voicesQs1: 'Cómo usar la IA',
  voicesQs2: 'Qué debe hacer la IA',
  voicesQs3: 'Sentido para la sociedad',
  voicesQs4: 'Mirarse a uno mismo',
  voicesKindAI: 'IA',
  voicesKindFriend: 'Un amigo',
  voicesNoteAI: 'De una conversación entre Yan Canny y {name} el 8 de noviembre de 2026. Citado tal cual, solo dividido en párrafos. Si se repite la pregunta, la respuesta puede cambiar. No representa la postura del desarrollador del modelo; el nombre solo indica la fuente.',
  voicesNoteFriend: 'De una charla entre Yan Canny y un amigo, mostrada con su consentimiento y con un apodo. Citado tal cual, solo dividido en párrafos.',
  voicesTranslated: 'Traducido del original en chino.',
  voicesClose: 'Cerrar',
  voicesAria: 'Leer la respuesta de {name} a «{q}»',
  voicesFormTitle: 'Añadir una tarjeta de conversación',
  voicesFormName: 'Persona / modelo *',
  voicesFormNamePh: 'p. ej.: Claude Opus 5.5; para amigos, un apodo, no el nombre real',
  voicesFormKind: 'Etiqueta',
  voicesFormKindPh: 'p. ej.: IA, un amigo',
  voicesFormExcerpt: 'Una frase para la tarjeta *',
  voicesFormExcerptPh: 'Una frase que te hizo pensar…',
  voicesFormFull: 'Respuesta completa *',
  voicesFormFullPh: 'Pega las respuestas como «P1: …», «P2: …»; se dividen en una tarjeta por pregunta.',
  voicesFormNote: 'Nota (opcional)',
  voicesFormNotePh: 'p. ej.: reflexiones de 2026 sobre trabajar con IA',
  voicesSafety: 'Antes de guardar, revisa: quita nombres reales, empresas, proyectos, datos de contacto y cualquier dato personal en capturas. Las tarjetas se quedan en este ordenador y no se suben, pero quien vea una captura podrá leerlas.',
  voicesSafetyOk: 'He quitado lo anterior; si son palabras de un amigo, tengo su consentimiento',
  voicesCancel: 'Cancelar',
  voicesSave: 'Guardar tarjeta',
  homeRange: 'Rango: {r}',
  homeModel: 'Modelo: {m}',
  homeNoModel: 'Sin modelo conectado (configúralo en DSH)',
  homeAdv: "Más",
  homeCollapse: 'Ocultar ▴',
  homeExpand: 'Mostrar ▾',
  homeRangeLabel: 'Elige el rango',
  homeByYear: 'Por año',
  homeCustom: 'Personalizado',
  homeAll: 'Todo',
  homeYearOpt: '{y}',
  homeDefault: ' (predeterminado)',
  homeYearHint: 'Desde el 1 de marzo pasa al año en curso; en enero y febrero se usa el año anterior.',
  homeIntentLabel: '¿En qué quieres que se centre el análisis? (opcional)',
  rangeYearFmt: '{y} ({a} a {b})',
  rangeSpanFmt: '{a} a {b}',
  rangeAllText: 'Todo el historial',
  rangeDaysText: 'Últimos {n} días',
  shareLight: 'Claro',
  shareDark: 'Oscuro',
  sharePhMoment: 'Un momento que guardar',
  sharePhAi: 'Una nota sobre la IA',
  sharePhQ: 'Una pregunta para mí',
  shareHashtag: '#MeleteAnálisis',
  cornerMaya: '«Que se levanten todos, que no se quede nadie atrás». — Popol Vuh',
  cornerInca: '«Ama sua, ama llulla, ama quella (No robes, no mientas, no seas ocioso)». — Sabiduría inca',
  settingsNotSaved: 'No se guardó. Cierra DSH por completo (⌘Q), vuelve a abrirlo e inténtalo de nuevo.',
  details: 'Mira el reverso del espejo: {e} fuentes · {r} posibilidades',
  viewContextBtn: 'Ver diálogo original y contexto',
  contextModalTitle: 'Contexto del diálogo',
  contextLoading: 'Cargando conversación original…',
  contextEmpty: 'No se encontró el registro local del diálogo; puede que se haya borrado.',
  contextClose: 'Cerrar contexto',
  reviewSamples: 'Muestra de {sample} de {total} conversaciones',
  domH: 'Tú → IA', domHsub: 'Cómo usas la IA',
  domA: 'IA → Ti', domAsub: 'Cómo te trata la IA',
  domS: 'Tú y el mundo', domSsub: 'Lo que fluye hacia afuera y adentro',
  domI: 'Tú', domIsub: 'Una carta escrita para ti',
  mirrorCount: '{n} espejos', sealed: 'Carta · sin abrir',
  sealedHint: 'Una versión posterior la abrirá.',
  emptyH: 'Esta vez, este ámbito no reflejó nada.',
  emptyA: 'Esta vez, el lado de la IA no reflejó nada.',
  emptyS: 'En los registros de este periodo no se ve rastro de trato con el exterior. Este lado solo escribe lo que apareció; lo que no se vio, no se escribe.',
  "ultraSlide_fir-forest_title": "Tianshan · Bosque de abetos de Schrenk",
  "ultraSlide_fir-forest_credit": "Fotografía: lwtt93 (Shanghái) · Licencia: CC BY 2.0 (Atribución requerida, comercial y obras derivadas permitidas)",
  "ultraSlide_moon-bay_title": "Kanas · Bosque de Moon Bay",
  "ultraSlide_moon-bay_credit": "Fotografía: Niranarm · Licencia: Dominio público",
  "ultraSlide_foggy-lake_title": "Altay · Ribera brumosa del lago Kanas",
  "ultraSlide_foggy-lake_credit": "Fotografía: Muye Ma (vía Unsplash) · Licencia: CC0 1.0",
  "ultraSlide_autumn-lake_title": "Kanas · Arboleda otoñal y cumbres nevadas",
  "ultraSlide_autumn-lake_credit": "Fotografía: Charlie fong · Licencia: Dominio público",
  emptyReviewsHint: 'Aquí aún no hay nada. Vuelve al inicio y comienza tu primer análisis.',
  'error.network-error': "Error de conexión con el servicio local del plugin. Inténtalo de nuevo.",
  sharePostcardBtn: 'Compartir mi balance',
  exportReviewBtn: 'Exportar balance (HTML)',
  shareTitle: 'Compartir este período',
  shareSub: 'Listo por defecto, guarda con un clic',
  shareCopyImg: '⧉ Copiar imagen',
  shareSaveImg: '↓ Guardar imagen larga',
  shareCopyText: '✎ Copiar texto',
  shareSaveHtml: '⌂ Generar HTML interactivo detallado',
  shareCopiedImgToast: 'Copiado al portapapeles',
  shareSavedImgToast: 'Guardado en ~/.melete/shares/',
  shareCopiedTextToast: 'Texto copiado con #MeleteDebrief',
  shareSavedHtmlToast: 'HTML guardado en ~/.melete/shares/',
  shareExportedToast: 'Balance completo guardado en ~/.melete/shares/',
  shareRevealFinder: 'Mostrar en Finder',
  shareHideBlockHint: 'Haz clic en ◉ para ocultar; edita el texto directamente',
  shareMoreOptions: 'Más: Estilo · Tamaño · Tema · Firma',
  shareTagCover: 'Este período',
  shareTagLines: 'Tres líneas',
  shareTagNums: 'Cifras',
  shareTagPractices: 'Mis prácticas',
  shareTagMoment: 'Un momento',
  shareTagSplit: 'División del trabajo',
  shareTagAiNote: 'Del lado de la IA',
  shareTagDial: 'Horas de trabajo en común',
  shareTagQuestion: 'Una pregunta personal',
  shareMine: 'Hecho por mí',
  shareAi: 'Delegado a la IA',
  shareSessions: 'sesiones',
  shareUserMsgs: 'mensajes míos',
  shareToolCalls: 'acciones de herramientas',
  shareModelsCount: 'modelos usados',
  shareSignature: 'Mi balance de IA',
  contextWhoUser: 'Usuario',
}


    const fr = {
  loading: 'Ouverture…',
  tagline: 'Regardez comment vous et l’IA avez travaillé ensemble ces derniers temps.',
  intentionLabel: 'Qu’aviez-vous à cœur ces derniers temps ?',
  intentionHint: 'Facultatif. En précisant une intention, le débrief peut proposer de petites expériences.',
  intentionPlaceholder: 'Sur quoi souhaitez-vous porter votre attention ? Vous pouvez l’écrire ici, ou laisser vide.',
  chips: 'Gagner en efficacité|Apprendre du nouveau|Préserver mon style|Rendre mes livrables plus fiables',
  rangeLabel: 'Période analysée',
  r7: '7 jours', r30: '30 jours', r90: '90 jours', r365: '1 an', rAll: 'Tout', rCustom: 'Choisir les dates',
  rFrom: 'Du', rTo: 'Au',
  'error.bad-range': 'La plage de dates n’est pas valide. Vérifiez la date de début et de fin.',
  rangeAllHint: 'Quand les enregistrements sont nombreux, un échantillonnage régulier est effectué dans le temps.',
  settingsMore: 'Plus',
  changelogBtn: 'Notes de version', letterBtn: 'Lettre de l’auteur',
  back: 'Retour aux paramètres',
  changelogTitle: 'Notes de version',
  changelogSub: "Version 1 · 8 novembre 2026",
  changelogItems: "## Débrief|Une nouvelle entrée « Débrief » dans la barre latérale de DSH : elle ne lit que vos sessions locales et montre comment vous et l’IA travaillez ensemble.|La page d’accueil le résume en une phrase, avec « Démarrer le débrief » au centre ; la période et le modèle en cours restent visibles à tout moment.|Le champ d’intention est ouvert par défaut : notez ce qui vous importe en ce moment, ou cliquez sur une phrase toute prête. C’est seulement avec une intention que le débrief propose de petites expériences adaptées.|La période se choisit en 7 jours, 30 jours, 90 jours, 1 an, tout l’historique, dates manuelles ou par année ; par défaut, l’année bascule au 1er mars (janvier et février comptent l’année précédente), et les historiques volumineux sont échantillonnés uniformément dans le temps.|Un débrief se déroule en trois étapes : lire les enregistrements locaux → le modèle choisi rédige → assembler les cartes ; cela prend généralement une à deux minutes, vous pouvez vaquer à autre chose.|La requête part directement du plugin vers le modèle que vous avez choisi dans DSH. Aucune session n’est créée, le débrief n’apparaît donc jamais dans l’historique de vos sessions.|## Cartes|Un débrief, c’est une pile de cartes : la couverture indique la période et « qui regarde qui », puis quatre directions — vous avec l’IA, l’IA face à vous, vous et le monde, et le soi intérieur.|Chaque miroir commence par un court passage ; les sources et les considérations d’alors se replient juste en dessous. Chaque observation propose au moins deux lectures, et le dit quand les choses restent floues.|Un clic sur une source ouvre « Voir le dialogue original et son contexte » : vous lisez sur place les mots d’origine, anonymisés, sans avoir à fouiller vos sessions.|Les jugements essentiels sont soulignés au surligneur chaleureux, accompagnés d’une ou deux pastilles de synthèse, pour voir d’un coup d’œil vos habitudes de collaboration récentes.|Le côté IA, les échanges avec l’extérieur et une question ont chacun leur carte ; chaque miroir se termine par une citation d’une civilisation ancienne qui colle au moment.|« Soi intérieur » est une lettre scellée : repliée par défaut, sans contenu généré pour l’instant, à ouvrir dans une version ultérieure.|L’historique des débriefs permet de relire les débriefs passés et d’en supprimer un seul ; chaque débrief est enregistré en JSON et en Markdown, et les anciens restent ouvrables dans la mesure du possible.|À la fin de chaque débrief, vous voyez le nombre de jetons consommés et une estimation du coût sur le modèle choisi, calculée en local, sans réseau.|## Voix|À droite de la page d’accueil, « Voix · Extraits de conversations » : plusieurs IA et amis répondent à quatre questions, une carte par question, deux colonnes qui défilent lentement, pause au survol, texte complet au clic.|Vous pouvez aussi ajouter vos propres cartes de conversation : elles restent uniquement sur cet ordinateur, avec une liste de vérification de confidentialité avant l’enregistrement.|## Votre nouveau monde|« Votre nouveau monde : Aperçu » propose un carrousel de paysages du Xinjiang, ainsi qu’une sélection de flux de travail et de Skills open source, avec la mention « proche de votre façon de faire récente » pour ceux qui correspondent à vos habitudes.|Chaque carte de recommandation indique un résumé, la raison de la correspondance, le dépôt, la licence et un lien direct vers la source ; photos et recommandations sont embarquées dans le plugin et ne font aucun appel réseau à l’exécution.|La page le dit franchement : ce terrain pousse encore, c’est la première esquisse d’une future carte des méthodes.|## Partage|« Partager mon bilan » est déjà mis en page par défaut : un aperçu façon carte postale, en clair ou en sombre, aux formats carré, carte, portrait ou image longue.|Un bloc ou une phrase de trop ? Survolez-le et cliquez pour le masquer. Le texte se modifie aussi sur place.|En un clic : copier l’image, copier le texte de publication, enregistrer une image longue ou le HTML ; le débrief complet peut aussi être exporté en HTML.|Le partage laisse de côté le soi intérieur et évite les noms de projets, les sources de sessions et les identifiants reconnaissables ; aucun bouton de réseau social.|## Apparence|Huit habits de civilisations anciennes : Hellade antique, Chine antique, Babylone antique, Inde antique, Égypte antique, Rome antique, Maya et Inca, chacun avec sa palette, son ciel, son emblème, sa numérotation, ses ornements et sa citation en coin de page.|Le fond est dessiné en code : paysages et architectures au trait. En faisant défiler un débrief, le bâtiment pousse trait après trait ; soleil, lune, nuages, silhouettes et animaux réagissent à la souris, et les citations anciennes glissent doucement comme des commentaires défilants.|Le style suit votre région par défaut, et peut être figé ; avec « Changer de style occasionnellement », la moitié du temps votre civilisation locale apparaît, l’autre moitié une civilisation tirée au hasard parmi les autres.|Le clair et le sombre suivent DSH ou votre choix ; les polices et la réduction des animations suivent DSH et le système ; petits écrans, navigation au clavier et libellés pour lecteurs d’écran sont aussi pris en compte.|## Langues|L’interface est entièrement traduite en huit langues : 简体中文, English, 日本語, Español, Français, Deutsch, Русский, Português ; Voix, recommandations, textes de partage, citations et paramètres suivent.|Le texte du débrief est écrit dans la langue d’interface que vous utilisiez ; le nom dans la barre latérale suit DSH, et une fois ouvert, le titre est « Melete » suivi du mot propre à chaque langue.|## Confidentialité et données|Seuls les mots que vous avez écrits vous-même sont utilisés ; adresses courriel, numéros de téléphone et clés sont remplacés localement avant d’être confiés au modèle que vous avez choisi.|Les débriefs et les réglages vivent uniquement dans ~/.melete/ ; la page des paramètres montre l’emplacement et permet de supprimer un débrief ou toutes les données à tout moment.|En cas d’échec, seuls des chiffres comme la longueur et la raison de fin sont consignés en local, jamais le contenu ; données anciennes, champs manquants et reconnexions ont chacun leur repli et leur message.|## Paramètres et documentation|Les paramètres réunissent langue, apparence, période par défaut, note de confidentialité, emplacement des données et suppression en un clic, plus À propos (version, version du Miroir d’observation, licence).|On y trouve aussi la « Lettre de l’auteur » et ces notes de version.|Cette version est 0.1.1 Telos Ultra, avec le Miroir d’observation 0.4.0 ; le code est sous Apache-2.0, le Miroir d’observation sous CC BY 4.0.",
  makerLetterTitle: 'Lettre de l’auteur',
  makerLetterSub: 'Écrit dans le fracas de la marée',
  makerLetterBody: 'Bonjour et bienvenue sur Melete.|Il existe deux sortes de miroirs en ce monde : le premier est le miroir déformant des fêtes foraines, qui vous grandit et vous donne belle allure pour amuser la galerie ; le second est le miroir ordinaire au réveil, froid et impitoyable, qui révèle sans fard jusqu’aux cernes d’une nuit sans sommeil.|Les rétrospectives de fin d’année sur les réseaux sociaux relèvent presque toujours du premier. Mais en voyant des regards sereins se poser enfin sur les habitudes de réflexion et la maîtrise des outils d’un être face à l’IA, j’ai éprouvé un soulagement rare : voilà enfin ce que signifie respecter l’intelligence d’une personne.|Melete est né de ce refus du faux-semblant. Nous n’avons nulle intention de travestir quoi que ce soit : nous voulons simplement poser sous vos yeux les compétences de pointe, les méthodes limpides et, avant tout, les empreintes de votre propre pensée.|Je n’ai jamais cru aux déferlantes technologiques providentielles ; je ne crois qu’aux êtres concrets et vivants. J’espère qu’à travers ces mots que vous avez frappés, vous discernerez un peu plus nettement vos propres contours, et que ce modeste effort vous aidera à préserver votre liberté et votre lucidité au cœur du tumulte.',
  makerLetterSign: 'Yan Canny · 8 novembre 2026',
  start: 'Démarrer le débrief',
  interrupt: 'Interrompre le débrief', interrupted: 'Débrief interrompu ; aucune nouvelle révision n’a été enregistrée.',
  privacyNote: "Melete extrait sur cet appareil vos messages, les réponses de l’IA et les événements utiles liés aux outils. Les adresses courriel, les numéros et les clés sont masqués avant transmission au modèle DSH actuel ({model}).",
  noModel: 'Aucun modèle disponible dans DSH. Choisissez-en un d’abord dans DSH.',
  run1: 'Ouverture des traces de cet appareil', readingProgress: 'Lecture des enregistrements locaux · {done} / {total}', readingScanning: 'Repérage des enregistrements locaux…', readingDigesting: 'Préparation du résumé local…', stageConnecting: 'Connexion aux sources…', stageSource: 'Les agents sources lisent et synthétisent…', stageOrganizing: 'Vérification des sources et organisation…', stageSynthesizing: 'Synthèse des sources…', stagePolishing: 'Peaufinage…', stageSaving: 'Enregistrement du bilan…', sourceQueued: 'En attente', sourceConnecting: 'Connexion', sourceDiscovering: 'Repérage', sourceReading: 'Lecture et synthèse', sourceVerifying: 'Vérification des sources', sourceDone: 'Terminé', sourceFailed: 'Échec', run2: '{model} lit et écrit', run3: 'Mise en volume',
  'error.no-records': 'Aucune session avec vos propres saisies trouvée sur cette période. Essayez une durée plus large.',
  'error.no-model': 'Aucun modèle disponible dans DSH. Choisissez-en un d’abord dans DSH.',
  'error.empty-review': 'Le modèle n’a pas produit de miroirs cette fois-ci. Réessayez.',
  'error.bad-output': 'La réponse n’a pas pu être convertie en cartes cette fois-ci. Réessayez.',
  errorCause: 'Cause : ',
  'error.busy': 'Un débrief est déjà en cours.',
  'error.generic': 'Le débrief n’a pas pu aboutir : {msg}',
  retry: 'Réessayer',
  navReviews: 'Historique des débriefs', navNew: 'Accueil', navUltra: 'Votre nouveau monde : Aperçu', navSettings: 'Paramètres',
  ultraTitle: 'Votre Nouveau Monde',
  ultraKicker: 'Aperçu',
  ultraSub: "À partir de vos miroirs les plus récents, quelques pas vers l'extérieur : voici des workflows, des Skills et de petites techniques que d'autres ont mis au point. Tout vient de projets et de documents publics, avec la source et la licence indiquées. Prendre ou non un chemin, c'est à vous de le décider.",
  ultraNearKicker: "À partir de vos miroirs",
  ultraNearTitle: "Des chemins à côté de vos miroirs",
  ultraFromMirror: "De ce miroir : {title}",
  ultraNearEmpty: "Pas encore de débrief. Regardez-vous d'abord une fois dans le miroir, pour que cette page sache par où partir. Toutes les méthodes sont ci-dessous ; parcourez-les à votre guise.",
  ultraNearNone: "Pour l'instant, rien ne correspond à côté des miroirs de ce débrief. Toutes les méthodes sont ci-dessous.",
  ultraAllKicker: "Bibliothèque de méthodes",
  ultraAllTitle: "Workflows, Skills et techniques",
  ultraKindAll: "Tout",
  ultraKindWorkflow: "Workflows",
  ultraKindSkill: "Skill",
  ultraKindTechnique: "Techniques",
  ultraTry: "Comment essayer",
  ultraPromptShow: "Des mots à dire tels quels",
  ultraCopy: "Copier",
  ultraCopied: "Copié",
  ultraSkip: "Quand vous pouvez vous en passer",
  ultraLicPaper: "Article",
  ultraLicDocs: "Documentation officielle",
  ultraLicNone: "Licence non indiquée",
  ultraVisitLink: 'Voir la source ↗',
  ultraAboutKicker: 'Un mot d’introduction',
  ultraAboutTitle: 'À propos de cette page',
  ultraPara1Label: 'À propos de l’état actuel',
  ultraPara1: 'Cet endroit n’est pas encore tout à fait fini ; sous la surface, ce n’est encore qu’un amas de gravats et de briques. J’ai toujours pensé qu’on ne pouvait se contenter de s’agiter devant un écran. Chacun devrait avoir un petit bout de forêt à soi, quitte à le faire pousser arbre après arbre, avec quelques lignes de code et des idées.',
  ultraPara2Label: 'À propos de Melete',
  ultraPara2: 'Pour la suite, le souhait de Melete est très simple : partir de vos habitudes quotidiennes — qu’elles soient méthodiques ou tout à fait buissonnières — pour dénicher sur la vaste toile mondiale des outils commodes et des tours de main ingénieux à vous glisser entre les mains. Quelle étincelle l’IA doit allumer, cela ne dépend que de votre propre cœur. Si cela peut vous aider à y voir un peu plus clair, à apprendre un peu plus et à vivre avec un peu plus d’aisance et de souffle, Melete aura rempli sa mission.',
  ultraPara3Label: 'À propos du paysage',
  ultraPara3: 'La forêt en arrière-plan a été photographiée dans le Xinjiang, en Chine. Les montagnes y sont grandioses et les eaux immenses ; le paysage y est d’une beauté saisissante. Que les amis du monde entier n’hésitent pas à venir s’y promener à l’occasion — les arbres et les rivières du monde réel restent, après tout, infiniment plus beaux que tout ce que peut montrer un écran.',
  ultraCreditsKicker: 'Photographies et licences',
  ultraCreditsTitle: 'Crédits photographiques du Xinjiang',
  ultraCommonsLink: 'Source Wikimedia Commons ↗',
  ultraDotAria: 'Afficher la photo {n}',
  ultraResume: '▶ Reprendre le défilement',
  ultraPause: '❚❚ Suspendre le défilement',
  ultraCurrent: 'Actuel : {title}',
  usageExact: 'Consommation : {total} jetons ({in} entrée · {out} sortie) · Coût estimé ({model}) : ~{cost} ({code})',
  usageEst: 'Consommation : ~{total} jetons (~{in} entrée · ~{out} sortie) · Coût estimé ({model}) : ~{cost} ({code})',
  intentionOpen: 'Ajouter une intention pour cette période (facultatif)',
  intentionFold: 'Masquer l’intention',
  pastReviews: 'Débriefs passés',
  mirrors: 'Quelques miroirs',
  domainPos: 'Miroirs : {n}',
  seen: 'Le contexte d’alors',
  evidence: 'Sources',
  byYou: 'Votre angle de vue', byAi: 'L’attitude de l’IA à ce moment', byThing: 'Ce que demandait le sujet',
  readings: 'Sources et lectures envisageables',
  aiSide: 'Du côté de l’IA',
  noteToAi: 'Un mot pour votre IA',
  noteToAiHint: 'Si vous le souhaitez, insérez ce mot dans les instructions personnalisées de votre IA.',
  society: 'Vous et le monde extérieur',
  question: 'Une question laissée pour vous',
  coverScope: 'Ce que ce miroir pouvait voir',
  experiments: 'Petites expériences selon votre intention',
  intentExpTitle: 'Expériences adaptées à l’intention que vous avez notée',
  check: 'À observer la prochaine fois',
  letterTitle: 'Une lettre pour vous-même',
  letterBody: 'Cette lettre n’est pas encore écrite. En toute honnêteté : cette partie n’est ni aboutie ni réfléchie, elle ne sort donc pas pour l’instant.',
  notCovered: 'Non abordé cette fois-ci : {list}. Si vous souhaitez explorer un aspect particulier, mentionnez-le dans votre prochaine intention.',
  lensFoot: 'Miroir d’observation {v} · examiné par {by}',
  intentionShown: 'Votre intention formulée',
  settingsLanguage: 'Langue', followDsh: 'Suivre DSH',
  settingsStyle: 'Apparence', styleAuto: 'Aléatoire', greek: 'Hellade antique', chinese: 'Chine antique', babylonian: 'Babylone antique', indian: 'Inde antique', egyptian: 'Égypte antique', roman: 'Rome antique', maya: 'Maya', inca: 'Inca',
  occasional: 'Changer de style occasionnellement',
  settingsDays: 'Période par défaut',
  settingsPrivacy: 'Confidentialité',
  settingsTempConversation: 'Conversations temporaires dans le cloud', tempConvDelete: 'Supprimer automatiquement', tempConvArchive: 'Archiver automatiquement', tempConvKeep: 'Conserver', settingsTempConversationHint: 'Une fois le bilan enregistré, seules les conversations créées pour cette exécution sont nettoyées. Si l’hôte demande une confirmation de suppression, elles sont archivées à la place.',
  privacyText: 'Lors d’un débrief, l’extrait masqué est transmis au modèle choisi dans DSH sans passer par vos fils de discussion ordinaires, et les résultats restent sur votre appareil.',
  settingsData: 'Données',
  dataText: 'Les débriefs et réglages sont stockés exclusivement dans {dir}.',
  deleteAll: 'Supprimer toutes les données',
  deleteConfirm: 'Supprimer tous les débriefs et réglages dans {dir} ? Cette action est irréversible.',
  deleted: 'Données supprimées.',
  deleteThis: 'Supprimer ce débrief', deleteThisConfirm: 'Supprimer ce débrief ({date}) ? Cette action est irréversible.',
  confirmDeleteBtn: 'Confirmer la suppression',
  confirmDeleteAllBtn: 'Confirmer la suppression totale',
  cancelBtn: 'Annuler',
  deleteThisPrompt: 'Supprimer ce débrief ? Cette action est irréversible.',
  settingsAbout: 'À propos',
  aboutText: 'Melete {v} {ed} · Miroir d’observation {lv} · Apache-2.0',
  projectRepo: "Dépôt",
  cornerGreek: 'Melete (Μελέτη), muse grecque de la pratique et de la méditation.',
  cornerChinese: '« Chaque jour, je m’examine sur trois points. » — Entretiens de Confucius',
  cornerBabylonian: '« Celui qui a vu les profondeurs connut toute chose. » — Épopée de Gilgamesh',
  cornerIndian: '« Tout ce que nous sommes naît de nos pensées. » — Dhammapada',
  cornerEgyptian: '« Nul ne naît sage. » — Maximes de Ptahhotep',
  cornerRoman: '« En enseignant, nous apprenons. » — Sénèque',
  voicesTitle: 'Voix',
  voicesSub: '{n} IA et amis répondent à quatre questions, une carte par réponse · survol pour mettre en pause · clic pour lire',
  voicesAdd: '+ Ajouter une carte',
  voicesRead: 'Lire ↗',
  voicesQNum: 'Q{n}',
  voicesQ1: 'Comment espérez-vous que les gens utilisent l’IA ?',
  voicesQ2: 'Que devrait faire l’IA quand elle fournit du contenu aux utilisateurs ?',
  voicesQ3: 'Que devrait signifier pour la société ce que les gens produisent avec l’IA ?',
  voicesQ4: 'Comment les utilisateurs devraient-ils se regarder eux-mêmes en utilisant l’IA ?',
  voicesQs1: 'Utiliser l’IA',
  voicesQs2: 'Le rôle de l’IA',
  voicesQs3: 'Sens pour la société',
  voicesQs4: 'Se regarder soi-même',
  voicesKindAI: 'IA',
  voicesKindFriend: 'Un ami',
  voicesNoteAI: 'Extrait d’une conversation entre Yan Canny et {name} le 8 novembre 2026. Cité tel quel, seulement découpé en paragraphes. La même question reposée peut donner une autre réponse. Cela ne représente pas la position de l’éditeur du modèle ; le nom indique seulement la source.',
  voicesNoteFriend: 'Extrait d’une discussion entre Yan Canny et un ami, publiée avec son accord sous un pseudonyme. Cité tel quel, seulement découpé en paragraphes.',
  voicesTranslated: 'Traduit de l’original chinois.',
  voicesClose: 'Fermer',
  voicesAria: 'Lire la réponse de {name} à « {q} »',
  voicesFormTitle: 'Ajouter une carte de conversation',
  voicesFormName: 'Personne / modèle *',
  voicesFormNamePh: 'ex. : Claude Opus 5.5 ; pour un ami, un pseudo, pas son vrai nom',
  voicesFormKind: 'Étiquette',
  voicesFormKindPh: 'ex. : IA, un ami',
  voicesFormExcerpt: 'Une phrase pour la carte *',
  voicesFormExcerptPh: 'Une phrase qui fait réfléchir…',
  voicesFormFull: 'Réponse complète *',
  voicesFormFullPh: 'Collez les réponses sous la forme « Q1 : … », « Q2 : … » ; elles sont réparties en une carte par question.',
  voicesFormNote: 'Note (facultatif)',
  voicesFormNotePh: 'ex. : réflexions de 2026 sur le travail avec l’IA',
  voicesSafety: 'Avant d’enregistrer, vérifiez : retirez vrais noms, entreprises, projets, coordonnées et toute info personnelle dans les captures. Les cartes restent sur cet ordinateur et ne sont jamais envoyées, mais une capture partagée les rend lisibles.',
  voicesSafetyOk: 'J’ai retiré ces informations ; pour les mots d’un ami, j’ai son accord',
  voicesCancel: 'Annuler',
  voicesSave: 'Enregistrer',
  homeRange: 'Période : {r}',
  homeModel: 'Modèle : {m}',
  homeNoModel: 'Aucun modèle connecté (à configurer dans DSH)',
  homeAdv: "Plus",
  homeCollapse: 'Masquer ▴',
  homeExpand: 'Afficher ▾',
  homeRangeLabel: 'Choisir la période',
  homeByYear: 'Par année',
  homeCustom: 'Personnalisé',
  homeAll: 'Tout',
  homeYearOpt: '{y}',
  homeDefault: ' (par défaut)',
  homeYearHint: 'À partir du 1er mars, l’année en cours est choisie ; en janvier et février, l’année précédente.',
  homeIntentLabel: 'Sur quoi le débrief doit-il porter ? (facultatif)',
  rangeYearFmt: '{y} ({a} au {b})',
  rangeSpanFmt: '{a} au {b}',
  rangeAllText: 'Tout l’historique',
  rangeDaysText: '{n} derniers jours',
  shareLight: 'Clair',
  shareDark: 'Sombre',
  sharePhMoment: 'Un moment à garder',
  sharePhAi: 'Un mot sur le côté IA',
  sharePhQ: 'Une question pour moi',
  shareHashtag: '#MeleteDébrief',
  cornerMaya: '« Que tous se lèvent, que personne ne reste en arrière. » — Popol Vuh',
  cornerInca: '« Ne vole point, ne mens point, ne sois point paresseux. » — Maxime inca (Ama sua, ama llulla, ama quella)',
  settingsNotSaved: 'Non enregistré. Quittez complètement DSH (⌘Q), rouvrez-le, puis réessayez.',
  details: 'Voir l’envers du miroir : {e} sources · {r} lectures',
  viewContextBtn: 'Voir le dialogue original et son contexte',
  contextModalTitle: 'Contexte du dialogue',
  contextLoading: 'Chargement des échanges originaux…',
  contextEmpty: 'Échange local introuvable ou déjà nettoyé.',
  contextClose: 'Fermer le contexte',
  reviewSamples: 'Échantillon de {sample} conversations sur {total}',
  domH: 'Vous → IA', domHsub: 'Comment vous utilisez l’IA',
  domA: 'IA → Vous', domAsub: 'Comment l’IA agit envers vous',
  domS: 'Vous et le monde', domSsub: 'Ce qui circule avec l’extérieur',
  domI: 'Vous-même', domIsub: 'Une lettre à vous-même',
  mirrorCount: '{n} miroirs', sealed: 'Lettre · scellée',
  sealedHint: 'Une version ultérieure l’ouvrira.',
  emptyH: 'Cette fois, rien n’est apparu dans cette direction.',
  emptyA: 'Cette fois, rien n’est apparu du côté de l’IA.',
  emptyS: 'Les traces de cette période ne montrent aucun échange avec l’extérieur. Cette face n’écrit que ce qui est apparu ; ce qui n’a pas été vu n’est pas écrit.',
  "ultraSlide_fir-forest_title": "Tianshan · Forêt d’épicéas de Schrenk",
  "ultraSlide_fir-forest_credit": "Photo : lwtt93 (Shanghai) · Licence : CC BY 2.0 (Attribution requise, usage commercial et dérivés autorisés)",
  "ultraSlide_moon-bay_title": "Kanas · Forêt de Moon Bay",
  "ultraSlide_moon-bay_credit": "Photo : Niranarm · Licence : Domaine public",
  "ultraSlide_foggy-lake_title": "Altay · Rives brumeuses du lac Kanas",
  "ultraSlide_foggy-lake_credit": "Photo : Muye Ma (via Unsplash) · Licence : CC0 1.0",
  "ultraSlide_autumn-lake_title": "Kanas · Forêt d’automne et sommets enneigés",
  "ultraSlide_autumn-lake_credit": "Photo : Charlie fong · Licence : Domaine public",
  emptyReviewsHint: 'C’est encore vide ici. Retournez à l’accueil pour lancer votre premier débrief.',
  'error.network-error': "Échec de connexion au service local du plugin. Veuillez réessayer.",
  sharePostcardBtn: 'Partager mon bilan',
  exportReviewBtn: 'Exporter le bilan (HTML)',
  shareTitle: 'Partager cette période',
  shareSub: 'Prêt par défaut, enregistrez en un clic',
  shareCopyImg: '⧉ Copier l’image',
  shareSaveImg: '↓ Enregistrer l’image longue',
  shareCopyText: '✎ Copier le texte',
  shareSaveHtml: '⌂ Générer le HTML interactif détaillé',
  shareCopiedImgToast: 'Copié dans le presse-papiers',
  shareSavedImgToast: 'Enregistré dans ~/.melete/shares/',
  shareCopiedTextToast: 'Texte copié avec #MeleteDebrief',
  shareSavedHtmlToast: 'HTML enregistré dans ~/.melete/shares/',
  shareExportedToast: 'Bilan complet enregistré dans ~/.melete/shares/',
  shareRevealFinder: 'Afficher dans le Finder',
  shareHideBlockHint: 'Cliquez sur ◉ pour masquer ; cliquez sur le texte pour modifier',
  shareMoreOptions: 'Plus : Style · Format · Thème · Signature',
  shareTagCover: 'Cette période',
  shareTagLines: 'Trois lignes',
  shareTagNums: 'Chiffres',
  shareTagPractices: 'Mes pratiques',
  shareTagMoment: 'Un instant',
  shareTagSplit: 'Répartition du travail',
  shareTagAiNote: 'Du côté de l’IA',
  shareTagDial: 'Nos heures de travail',
  shareTagQuestion: 'Une question pour moi',
  shareMine: 'Gardé pour moi',
  shareAi: 'Confié à l’IA',
  shareSessions: 'sessions',
  shareUserMsgs: 'messages rédigés',
  shareToolCalls: 'actions d’outils',
  shareModelsCount: 'modèles utilisés',
  shareSignature: 'Mon bilan IA',
  contextWhoUser: 'Utilisateur',
}


    const de = {
  loading: 'Wird geöffnet…',
  tagline: 'Sieh dir an, wie du und die KI zuletzt zusammengearbeitet habt.',
  intentionLabel: 'Worauf hast du zuletzt geachtet?',
  intentionHint: 'Optional. Mit einem Vorhaben kann die Nachlese kleine Experimente vorschlagen.',
  intentionPlaceholder: 'Worauf soll die Nachlese besonders achten? Du kannst es hier notieren oder freilassen.',
  chips: 'Effizienter arbeiten|Neues lernen|Eigenen Sprachstil wahren|Ergebnisse verlässlicher machen',
  rangeLabel: 'Zeitraum',
  r7: '7 Tage', r30: '30 Tage', r90: '90 Tage', r365: '1 Jahr', rAll: 'Alles', rCustom: 'Datum wählen',
  rFrom: 'Von', rTo: 'Bis',
  'error.bad-range': 'Der Datumsbereich ist ungültig. Bitte Start- und Enddatum prüfen.',
  rangeAllHint: 'Bei vielen Einträgen wird gleichmäßig über die Zeit verteilt stichprobenartig ausgewählt.',
  settingsMore: 'Mehr',
  changelogBtn: 'Änderungsprotokoll', letterBtn: 'Brief des Entwicklers',
  back: 'Zurück zu Einstellungen',
  changelogTitle: 'Änderungsprotokoll',
  changelogSub: "Version 1 · 8. November 2026",
  changelogItems: "## Nachlese|Ein neuer Eintrag „Nachlese“ in der DSH-Seitenleiste: Er liest nur deine lokalen Sitzungen und zeigt, wie du und die KI zusammengearbeitet habt.|Die Startseite sagt es in einem Satz, in der Mitte steht „Nachlese starten“; der aktuelle Zeitraum und das Modell sind jederzeit sichtbar.|Das Feld für das Vorhaben ist standardmäßig geöffnet: Notiere, was dir in dieser Zeit wichtig ist, oder tippe auf einen fertigen Satz. Erst mit einem Vorhaben schlägt die Nachlese kleine Experimente dazu vor.|Zeiträume: 7 Tage, 30 Tage, 90 Tage, 1 Jahr, alles, frei gewählte Daten und nach Jahr; standardmäßig wechselt das Jahr am 1. März (Januar und Februar zählen zum Vorjahr), und bei sehr vielen Einträgen wird gleichmäßig über die Zeit ausgewählt.|Eine Nachlese läuft in drei Schritten: lokale Protokolle lesen → das gewählte Modell schreibt → Karten zusammenstellen; meist dauert das ein bis zwei Minuten, du kannst derweil etwas anderes tun.|Die Anfrage geht direkt vom Plugin an das Modell, das du in DSH gewählt hast. Es wird keine Sitzung angelegt, die Nachlese taucht also nie im Sitzungsverlauf auf.|## Karten|Eine Nachlese ist ein Stapel Karten: Das Deckblatt nennt den Zeitraum und „wer auf wen schaut“, darunter folgen vier Richtungen — du im Umgang mit KI, die KI dir gegenüber, du und die Welt, und das innere Selbst.|Jeder Spiegel beginnt mit einem kurzen Text; Quellen und die damaligen Überlegungen klappen darunter auf. Jede Beobachtung bietet mindestens zwei Lesarten und sagt es, wenn etwas unklar bleibt.|Ein Klick auf eine Quelle öffnet „Originaldialog und Kontext ansehen“: Du liest die damaligen Worte, lokal maskiert, direkt an Ort und Stelle, ohne in Sitzungen zu suchen.|Zentrale Einschätzungen sind mit einem warmen Textmarker hervorgehoben, dazu ein oder zwei Schlagwort-Karten, sodass deine jüngsten Arbeitsgewohnheiten auf einen Blick sichtbar sind.|Die KI-Seite, der Austausch mit der Außenwelt und eine Frage bekommen jeweils eine Karte; jeder Spiegel endet mit einem Zitat aus einer alten Kultur, das zum Moment passt.|Das „innere Selbst“ ist ein versiegelter Brief: standardmäßig zugeklappt, noch ohne Inhalt, wartet darauf, in einer späteren Version geöffnet zu werden.|In den Nachlese-Aufzeichnungen kannst du frühere Nachlesen ansehen und eine einzelne löschen; jede Nachlese wird als JSON und als Markdown gespeichert, alte bleiben nach Möglichkeit weiter zu öffnen.|Nach jeder Nachlese siehst du, wie viele Token verbraucht wurden, und eine Schätzung der Kosten für das gewählte Modell, lokal berechnet, ohne Netz.|## Stimmen|Rechts auf der Startseite steht „Stimmen · Gesprächsauszüge“: mehrere KIs und Freunde antworten auf vier Fragen, eine Karte pro Frage, zwei Spalten scrollen langsam, Hover pausiert, Klick zeigt den ganzen Text.|Du kannst auch eigene Gesprächskarten hinzufügen: Sie bleiben nur auf diesem Rechner, vor dem Speichern gibt es eine Datenschutz-Checkliste.|## Deine neue Welt|„Deine neue Welt: Vorschau“ bietet eine Diashow mit Landschaften aus Xinjiang sowie eine Auswahl an Open-Source-KI-Workflows und Skills und markiert die, die zu deinen jüngsten Gewohnheiten passen, mit „passt zu deiner jüngsten Arbeitsweise“.|Jede Empfehlungskarte nennt eine Kurzbeschreibung, den Grund der Passung, das Repository, die Lizenz und einen direkt anklickbaren Quellenlink; Fotos und Empfehlungen sind im Plugin mitgeliefert und laden zur Laufzeit nichts aus dem Netz.|Die Seite sagt es ehrlich: Dieses Stück Land wächst noch, es ist der erste Entwurf einer künftigen Methodenkarte.|## Teilen|„Meinen Rückblick teilen“ ist standardmäßig schon fertig gesetzt: eine Vorschau im Postkartenstil, hell oder dunkel, im Format quadratisch, Karte, Hochformat oder Langbild.|Ein Block oder Satz zu viel? Einfach darüberfahren und wegklicken. Auch Texte lassen sich direkt an Ort und Stelle ändern.|Mit einem Klick das Bild kopieren, den Begleittext kopieren, ein Langbild oder HTML speichern; die vollständige Nachlese lässt sich ebenfalls als HTML exportieren.|Beim Teilen bleibt das innere Selbst draußen, und erkennbare Projektnamen, Sitzungsquellen und Kennungen werden vermieden; keine Social-Media-Buttons.|## Erscheinungsbild|Acht Gewänder alter Zivilisationen: Antikes Hellas, Altes China, Altes Babylon, Altes Indien, Altes Ägypten, Antikes Rom, Maya und Inka, jedes mit eigener Farbpalette, Himmel, Emblem, Nummerierung, Ornament und Zitat in der Seitenecke.|Der Hintergrund ist im Code gezeichnet: Landschaften und Architektur-Strichzeichnungen. Scrollst du in einer Nachlese nach unten, wächst das Gebäude Strich für Strich; Sonne, Mond, Wolken, Figuren und Tiere reagieren auf die Maus, und alte Zitate ziehen wie flüchtige Kommentare vorbei.|Der Stil folgt standardmäßig deiner Region und lässt sich auch festlegen; bei „Stil gelegentlich wechseln“ erscheint zur Hälfte deine eigene Zivilisation, zur anderen Hälfte eine zufällige andere.|Hell und dunkel folgen DSH oder deiner Wahl; Schriften und reduzierte Animationen folgen DSH und dem System; kleine Bildschirme, Tastaturbedienung und Screenreader-Beschriftungen sind ebenfalls berücksichtigt.|## Sprachen|Die Oberfläche ist vollständig in acht Sprachen übersetzt: 简体中文, English, 日本語, Español, Français, Deutsch, Русский, Português; Stimmen, Empfehlungen, Texte zum Teilen, Zitate und Einstellungen wechseln mit.|Der Text der Nachlese wird in der Oberflächensprache geschrieben, die du damals verwendet hast; der Name in der Seitenleiste folgt DSH, und nach dem Öffnen lautet der Titel „Melete“ plus das jeweilige Wort der Sprache.|## Privatsphäre und Daten|Nur Worte, die du selbst geschrieben hast, werden verwendet; E-Mails, Telefonnummern und Schlüssel werden lokal ersetzt, bevor sie an das von dir gewählte Modell gehen.|Nachlesen und Einstellungen liegen nur in ~/.melete/; die Einstellungsseite zeigt den Ort und erlaubt jederzeit, eine einzelne Nachlese oder alle Daten zu löschen.|Bei einem Fehler werden lokal nur Zahlen wie Länge und Endgrund protokolliert, nie Inhalte; alte Daten, fehlende Felder und Verbindungsabbrüche haben jeweils ihre eigene Rückfallebene und ihren eigenen Hinweis.|## Einstellungen und Dokumentation|Die Einstellungen umfassen Sprache, Erscheinungsbild, Standard-Zeitraum, Datenschutzhinweis, Datenort und Löschen mit einem Klick sowie „Über Melete“ (Version, Spiegel-Kompass-Version, Lizenz).|Enthalten sind der „Brief des Entwicklers“ und dieses Änderungsprotokoll.|Diese Version ist 0.1.1 Telos Ultra mit Spiegel-Kompass 0.4.0; der Code steht unter Apache-2.0, der Spiegel-Kompass unter CC BY 4.0.",
  makerLetterTitle: 'Brief des Entwicklers',
  makerLetterSub: 'Geschrieben im Rauschen der Brandung',
  makerLetterBody: 'Hallo und willkommen bei Melete.|Es gibt zwei Arten von Spiegeln auf dieser Welt: Der eine ist das Zerrspiegelkabinett auf dem Jahrmarkt, das einen groß und stattlich wirken lässt, nur um das Publikum zu belustigen; der andere ist der schlichte Spiegel am morgendlichen Waschbecken – kalt, unbestechlich, und er zeigt selbst die Augenringe einer durchwachten Nacht schonungslos.|Jahresrückblicke in den sozialen Medien gehören fast ausnahmslos zur ersten Kategorie. Als ich jedoch sah, wie Menschen begannen, mit nüchternem Blick die Denkgewohnheiten und Werkzeugkompetenzen eines Menschen im Angesicht der KI zu reflektieren, empfand ich eine lang ersehnte Genugtuung: Genau so begegnet man denkenden Menschen mit echtem Respekt.|Aus diesem Widerspruchsgeist heraus entstand Melete. Wir haben nicht vor, irgendetwas zu beschönigen. Wir wollen Ihnen einfach die fortschrittlichsten Fähigkeiten, klare Methoden und vor allem die Spuren Ihres eigenen Denkens sauber und unverstellt vor Augen führen.|Ich habe nie an heilsbringende Technik-Räusche geglaubt; ich glaube allein an konkrete, lebendige Menschen. Ich hoffe, dass Sie anhand der Zeichen, die Sie einst getippt haben, Ihre eigenen Konturen ein Stück klarer ertasten können – und dass dieser kleine Beitrag Ihnen hilft, inmitten des tosenden Zeitgeists Ihre eigene Freiheit und Wachheit zu bewahren.',
  makerLetterSign: 'Yan Canny · 8. November 2026',
  start: 'Nachlese starten',
  interrupt: 'Nachlese unterbrechen', interrupted: 'Nachlese unterbrochen; es wurde keine neue Aufzeichnung gespeichert.',
  privacyNote: "Melete wählt auf diesem Gerät Ausschnitte deiner Nachrichten, KI-Antworten und relevanter Werkzeugereignisse aus. E-Mail-Adressen, Telefonnummern und Schlüssel werden vor der Übergabe an das aktuelle DSH-Modell ({model}) maskiert.",
  noModel: 'In DSH ist noch kein Modell gewählt. Bitte zuerst ein Modell in DSH auswählen.',
  run1: 'Die lokalen Aufzeichnungen aufschlagen', readingProgress: 'Lokale Aufzeichnungen werden gelesen · {done} / {total}', readingScanning: 'Lokale Aufzeichnungen werden erfasst…', readingDigesting: 'Lokale Zusammenfassung wird vorbereitet…', stageConnecting: 'Quellen werden verbunden…', stageSource: 'Quell-Agenten lesen und verdichten…', stageOrganizing: 'Quellen werden geprüft und geordnet…', stageSynthesizing: 'Quellen werden zusammengeführt…', stagePolishing: 'Wird ausgefeilt…', stageSaving: 'Bericht wird gespeichert…', sourceQueued: 'Wartet', sourceConnecting: 'Verbinden', sourceDiscovering: 'Erfassen', sourceReading: 'Lesen und verdichten', sourceVerifying: 'Quellen prüfen', sourceDone: 'Fertig', sourceFailed: 'Fehlgeschlagen', run2: '{model} liest und schreibt', run3: 'Zum Band binden',
  'error.no-records': 'In diesem Zeitraum wurden keine Sitzungen mit eigenen Eingaben gefunden. Wähle einen längeren Zeitraum.',
  'error.no-model': 'In DSH ist noch kein Modell gewählt. Bitte zuerst ein Modell in DSH auswählen.',
  'error.empty-review': 'Das Modell hat diesmal keine Spiegelbilder formuliert. Bitte erneut versuchen.',
  'error.bad-output': 'Die Antwort konnte diesmal nicht in Karten umgewandelt werden. Bitte erneut versuchen.',
  errorCause: 'Ursache: ',
  'error.busy': 'Eine Nachlese läuft bereits.',
  'error.generic': 'Die Nachlese konnte nicht abgeschlossen werden: {msg}',
  retry: 'Erneut versuchen',
  navReviews: 'Nachlese-Aufzeichnungen', navNew: 'Start', navUltra: 'Deine neue Welt: Vorschau', navSettings: 'Einstellungen',
  ultraTitle: 'Deine Neue Welt',
  ultraKicker: 'Vorschau',
  ultraSub: "Ausgehend von deinen letzten Spiegeln ein paar Schritte nach außen: Hier liegen Workflows, Skills und kleine Techniken, die andere sich erarbeitet haben. Alles stammt aus öffentlichen Projekten und Dokumenten, mit Quelle und Lizenz. Ob du einen Weg gehst, entscheidest du.",
  ultraNearKicker: "Von deinen Spiegeln aus",
  ultraNearTitle: "Wege neben deinen Spiegeln",
  ultraFromMirror: "Von diesem Spiegel: {title}",
  ultraNearEmpty: "Noch keine Nachlese. Sieh zuerst einmal in den Spiegel, damit diese Seite weiß, wo sie ansetzen soll. Unten stehen alle Methoden; blättere nach Belieben.",
  ultraNearNone: "Neben den Spiegeln dieser Nachlese passt im Moment nichts. Unten stehen alle Methoden.",
  ultraAllKicker: "Methodenbibliothek",
  ultraAllTitle: "Workflows, Skills und Techniken",
  ultraKindAll: "Alle",
  ultraKindWorkflow: "Workflows",
  ultraKindSkill: "Skill",
  ultraKindTechnique: "Techniken",
  ultraTry: "So probierst du es",
  ultraPromptShow: "Worte, die du direkt sagen kannst",
  ultraCopy: "Kopieren",
  ultraCopied: "Kopiert",
  ultraSkip: "Wann du es weglassen kannst",
  ultraLicPaper: "Paper",
  ultraLicDocs: "Offizielle Dokumentation",
  ultraLicNone: "Lizenz nicht angegeben",
  ultraVisitLink: 'Zur Quelle ↗',
  ultraAboutKicker: 'Ein kurzer Hinweis',
  ultraAboutTitle: 'Über diese Seite',
  ultraPara1Label: 'Über den aktuellen Zustand',
  ultraPara1: 'Dieser Winkel ist noch nicht ansatzweise fertiggestellt; darunter liegt im Grunde noch ein Haufen Schutt und Ziegel. Ich war schon immer der Meinung, dass es nicht reicht, sein Dasein nur geschäftig vor dem Bildschirm zu fristen. Jeder Mensch sollte einen eigenen Wald besitzen dürfen, und sei es einer, den man geduldig aus Zeilen von Code und Gedanken pflanzt.',
  ultraPara2Label: 'Über Melete',
  ultraPara2: 'Was Melete für die Zukunft vorhat, ist denkbar einfach: Wir schauen auf deine ganz eigenen Gewohnheiten – ob nun eigensinnige Schleichwege oder akkurate Routinen – und fischen im weltweiten Netz nach handfestem Werkzeug und klugen Kniffen, um sie dir in die Hand zu drücken. Welche Funken die KI schlagen soll, liegt ganz bei dir. Wenn es dir hilft, im Alltag etwas klarer zu sehen, ein wenig dazuzulernen und unbeschwerter durchs Leben zu gehen, hat Melete seine Bestimmung erfüllt.',
  ultraPara3Label: 'Über die Hintergrundmotive',
  ultraPara3: 'Die Wälder im Hintergrund stammen aus Xinjiang in China. Weite Wasser, ragende Berge und ein großartiger Ausblick. Freunde aus aller Welt sind herzlich eingeladen, dort vorbeizuschauen, wann immer Zeit dafür ist – denn die echten Wälder und Flüsse der greifbaren Welt sind am Ende ungleich schöner als alles, was ein Bildschirm abbilden kann.',
  ultraCreditsKicker: 'Fotos & Lizenzen',
  ultraCreditsTitle: 'Quellen der Xinjiang-Landschaftsbilder',
  ultraCommonsLink: 'Wikimedia-Commons-Quelle ↗',
  ultraDotAria: 'Zu Foto {n} wechseln',
  ultraResume: '▶ Wiedergabe fortsetzen',
  ultraPause: '❚❚ Diashow anhalten',
  ultraCurrent: 'Aktuell: {title}',
  usageExact: 'Verbrauch: {total} Token ({in} Eingabe · {out} Ausgabe) · Geschätzte Kosten mit {model}: ~{cost} ({code})',
  usageEst: 'Verbrauch: ~{total} Token (~{in} Eingabe · ~{out} Ausgabe) · Geschätzte Kosten mit {model}: ~{cost} ({code})',
  intentionOpen: 'Vorhaben für diesen Zeitraum hinzufügen (optional)',
  intentionFold: 'Vorhaben ausblenden',
  pastReviews: 'Frühere Nachlesen',
  mirrors: 'Einige Spiegel',
  domainPos: 'Spiegel: {n}',
  seen: 'Der damalige Kontext',
  evidence: 'Quellen',
  byYou: 'Deine Perspektive', byAi: 'Verhalten der KI damals', byThing: 'Anforderungen der Aufgabe',
  readings: 'Quellen und Deutungsmöglichkeiten',
  aiSide: 'Die Seite der KI',
  noteToAi: 'Hinweis für deine KI',
  noteToAiHint: 'Du kannst diesen Text bei Bedarf in die benutzerdefinierten Anweisungen deiner KI einfügen.',
  society: 'Du und die Außenwelt',
  question: 'Eine Frage, die für dich bleibt',
  coverScope: 'Was dieser Spiegel sehen konnte',
  experiments: 'Experimente passend zu deinem Vorhaben',
  intentExpTitle: 'Kleine Experimente passend zu deinem notierten Vorhaben',
  check: 'Beim nächsten Mal beachten',
  letterTitle: 'Ein Brief an dich selbst',
  letterBody: 'Dieser Brief ist noch nicht geschrieben. Ehrlich gesagt: Dieser Teil ist weder gelungen noch zu Ende gedacht, deshalb bleibt er vorerst aus.',
  notCovered: 'Diesmal nicht betrachtet: {list}. Wenn du einen Aspekt vertiefen möchtest, erwähne ihn beim nächsten Mal in deinem Vorhaben.',
  lensFoot: 'Spiegel-Kompass {v} · betrachtet von {by}',
  intentionShown: 'Dein notiertes Vorhaben',
  settingsLanguage: 'Sprache', followDsh: 'DSH folgen',
  settingsStyle: 'Erscheinungsbild', styleAuto: 'Zufällig', greek: 'Antikes Hellas', chinese: 'Altes China', babylonian: 'Altes Babylon', indian: 'Altes Indien', egyptian: 'Altes Ägypten', roman: 'Antikes Rom', maya: 'Maya', inca: 'Inka',
  occasional: 'Stil gelegentlich wechseln',
  settingsDays: 'Standard-Zeitraum',
  settingsPrivacy: 'Datenschutz',
  settingsTempConversation: 'Temporäre Cloud-Unterhaltungen', tempConvDelete: 'Automatisch löschen', tempConvArchive: 'Automatisch archivieren', tempConvKeep: 'Behalten', settingsTempConversationHint: 'Nach erfolgreichem Speichern werden nur Unterhaltungen aus diesem Lauf aufgeräumt. Verlangt der Host eine Löschbestätigung, werden sie stattdessen archiviert.',
  privacyText: 'Die bereinigte Zusammenfassung wird direkt an das gewählte DSH-Modell übergeben, taucht nicht im Chatverlauf auf und wird lokal gespeichert.',
  settingsData: 'Daten',
  dataText: 'Nachlesen und Einstellungen werden nur in {dir} gespeichert.',
  deleteAll: 'Alle Daten löschen',
  deleteConfirm: 'Alle Nachlesen und Einstellungen in {dir} unwiderruflich löschen?',
  deleted: 'Gelöscht.',
  deleteThis: 'Diesen Eintrag löschen', deleteThisConfirm: 'Diese Nachlese ({date}) unwiderruflich löschen?',
  confirmDeleteBtn: 'Löschen bestätigen',
  confirmDeleteAllBtn: 'Gesamtlöschung bestätigen',
  cancelBtn: 'Abbrechen',
  deleteThisPrompt: 'Diese Nachlese löschen? Dies kann nicht rückgängig gemacht werden.',
  settingsAbout: 'Über Melete',
  aboutText: 'Melete {v} {ed} · Spiegel-Kompass {lv} · Apache-2.0',
  projectRepo: "Repository",
  cornerGreek: 'Melete (Μελέτη), die griechische Muse der Übung und des Nachdenkens.',
  cornerChinese: '„Dreimal täglich prüfe ich mich selbst.“ — Konfuzius, Gespräche',
  cornerBabylonian: '„Der die Tiefe sah, erkannte alle Dinge.“ — Gilgamesch-Epos',
  cornerIndian: '„Alles, was wir sind, entspringt unseren Gedanken.“ — Dhammapada',
  cornerEgyptian: '„Niemand wird weise geboren.“ — Lehre des Ptahhotep',
  cornerRoman: '„Indem wir lehren, lernen wir.“ — Seneca',
  voicesTitle: 'Stimmen',
  voicesSub: '{n} KIs und Freunde beantworten vier Fragen, eine Karte pro Antwort · Hover pausiert · Klick zum Lesen',
  voicesAdd: '+ Karte hinzufügen',
  voicesRead: 'Lesen ↗',
  voicesQNum: 'F{n}',
  voicesQ1: 'Wie sollten Menschen deiner Meinung nach KI nutzen?',
  voicesQ2: 'Was sollte KI tun, wenn sie Nutzern Inhalte liefert?',
  voicesQ3: 'Was sollte das, was Menschen mit KI schaffen, für die Gesellschaft bedeuten?',
  voicesQ4: 'Wie sollten Menschen sich selbst begegnen, während sie KI nutzen?',
  voicesQs1: 'KI nutzen',
  voicesQs2: 'Was KI tun sollte',
  voicesQs3: 'Bedeutung für die Gesellschaft',
  voicesQs4: 'Sich selbst begegnen',
  voicesKindAI: 'KI',
  voicesKindFriend: 'Ein Freund',
  voicesNoteAI: 'Aus einem Gespräch zwischen Yan Canny und {name} am 8. November 2026. Wörtlich zitiert, nur in Absätze geteilt. Dieselbe Frage kann beim nächsten Mal anders beantwortet werden. Es gibt nicht die Position des Modellentwicklers wieder; der Name nennt nur die Quelle.',
  voicesNoteFriend: 'Aus einem Chat zwischen Yan Canny und einem Freund, mit dessen Zustimmung unter einem Spitznamen gezeigt. Wörtlich zitiert, nur in Absätze geteilt.',
  voicesTranslated: 'Aus dem chinesischen Original übersetzt.',
  voicesClose: 'Schließen',
  voicesAria: '{name}s Antwort auf „{q}“ lesen',
  voicesFormTitle: 'Gesprächskarte hinzufügen',
  voicesFormName: 'Person / Modell *',
  voicesFormNamePh: 'z. B. Claude Opus 5.5; bei Freunden einen Spitznamen, nicht den echten Namen',
  voicesFormKind: 'Bezeichnung',
  voicesFormKindPh: 'z. B. KI, ein Freund',
  voicesFormExcerpt: 'Ein Satz für die Karte *',
  voicesFormExcerptPh: 'Ein Satz, der zum Nachdenken bringt …',
  voicesFormFull: 'Vollständige Antwort *',
  voicesFormFullPh: 'Antworten als „F1: …“, „F2: …“ einfügen; sie werden in eine Karte pro Frage geteilt.',
  voicesFormNote: 'Notiz (optional)',
  voicesFormNotePh: 'z. B. Gedanken 2026 zur Zusammenarbeit mit KI',
  voicesSafety: 'Vor dem Speichern prüfen: echte Namen, Firmen, Projekte, Kontaktdaten und persönliche Angaben in Screenshots entfernen. Karten bleiben auf diesem Computer und werden nicht hochgeladen, aber wer einen Screenshot sieht, kann sie lesen.',
  voicesSafetyOk: 'Ich habe das entfernt; bei Worten eines Freundes habe ich seine Zustimmung',
  voicesCancel: 'Abbrechen',
  voicesSave: 'Karte speichern',
  homeRange: 'Zeitraum: {r}',
  homeModel: 'Modell: {m}',
  homeNoModel: 'Kein Modell verbunden (in DSH einrichten)',
  homeAdv: "Mehr",
  homeCollapse: 'Ausblenden ▴',
  homeExpand: 'Einblenden ▾',
  homeRangeLabel: 'Zeitraum wählen',
  homeByYear: 'Nach Jahr',
  homeCustom: 'Benutzerdefiniert',
  homeAll: 'Alles',
  homeYearOpt: '{y}',
  homeDefault: ' (Standard)',
  homeYearHint: 'Ab dem 1. März wird das laufende Jahr gewählt; im Januar und Februar das Vorjahr.',
  homeIntentLabel: 'Worauf soll der Rückblick achten? (optional)',
  rangeYearFmt: '{y} ({a} bis {b})',
  rangeSpanFmt: '{a} bis {b}',
  rangeAllText: 'Gesamter Verlauf',
  rangeDaysText: 'Letzte {n} Tage',
  shareLight: 'Hell',
  shareDark: 'Dunkel',
  sharePhMoment: 'Ein Moment zum Festhalten',
  sharePhAi: 'Eine Notiz zur KI-Seite',
  sharePhQ: 'Eine Frage an mich',
  shareHashtag: '#MeleteNachlese',
  cornerMaya: '„Mögen alle sich erheben, möge keiner zurückbleiben.“ — Popol Vuh',
  cornerInca: '„Stiehl nicht, lüge nicht, sei nicht träge.“ — Inka-Dreiheit (Ama sua, ama llulla, ama quella)',
  settingsNotSaved: 'Nicht gespeichert. Beende DSH vollständig (⌘Q), öffne es erneut und versuche es noch einmal.',
  details: 'Die Rückseite des Spiegels: {e} Belege · {r} Möglichkeiten',
  viewContextBtn: 'Originaldialog und Kontext ansehen',
  contextModalTitle: 'Dialog-Kontext',
  contextLoading: 'Lade Gesprächskontext…',
  contextEmpty: 'Kein lokales Protokoll zu diesem Dialog gefunden; womöglich bereits aufgeräumt.',
  contextClose: 'Kontext schließen',
  reviewSamples: 'Stichprobe: {sample} von {total} Gesprächen',
  domH: 'Mensch → KI', domHsub: 'Wie du die KI nutzt',
  domA: 'KI → Dich', domAsub: 'Wie die KI dir begegnet',
  domS: 'Du und die Welt', domSsub: 'Austausch mit der Außenwelt',
  domI: 'Du selbst', domIsub: 'Ein Brief an dich selbst',
  mirrorCount: '{n} Spiegel', sealed: 'Brief · versiegelt',
  sealedHint: 'Eine spätere Version öffnet ihn.',
  emptyH: 'Diesmal hat sich in dieser Richtung nichts gezeigt.',
  emptyA: 'Diesmal hat sich auf Seiten der KI nichts gezeigt.',
  emptyS: 'In den Aufzeichnungen dieses Zeitraums finden sich keine Spuren von Austausch nach außen. Diese Seite schreibt nur, was vorkam; was nicht zu sehen war, wird nicht geschrieben.',
  "ultraSlide_fir-forest_title": "Tianshan · Schrenk-Fichtenwald",
  "ultraSlide_fir-forest_credit": "Foto: lwtt93 (Shanghai) · Lizenz: CC BY 2.0 (Namensnennung, kommerziell & Bearbeitung erlaubt)",
  "ultraSlide_moon-bay_title": "Kanas · Wälder der Moon Bay",
  "ultraSlide_moon-bay_credit": "Foto: Niranarm · Lizenz: Gemeinfrei (Public Domain)",
  "ultraSlide_foggy-lake_title": "Altay · Nebliger Uferwald am Kanas-See",
  "ultraSlide_foggy-lake_credit": "Foto: Muye Ma (über Unsplash) · Lizenz: CC0 1.0",
  "ultraSlide_autumn-lake_title": "Kanas · Herbstwälder und Schneegipfel",
  "ultraSlide_autumn-lake_credit": "Foto: Charlie fong · Lizenz: Gemeinfrei (Public Domain)",
  emptyReviewsHint: 'Hier ist noch nichts. Geh zur Startseite und beginne deine erste Nachlese.',
  'error.network-error': "Verbindung zum lokalen Plugin-Dienst fehlgeschlagen. Bitte erneut versuchen.",
  sharePostcardBtn: 'Meinen Rückblick teilen',
  exportReviewBtn: 'Rückblick exportieren (HTML)',
  shareTitle: 'Diesen Zeitraum teilen',
  shareSub: 'Standardmäßig fertig, mit einem Klick speichern',
  shareCopyImg: '⧉ Bild kopieren',
  shareSaveImg: '↓ Langbild speichern',
  shareCopyText: '✎ Text kopieren',
  shareSaveHtml: '⌂ Detailliertes interaktives HTML erstellen',
  shareCopiedImgToast: 'In die Zwischenablage kopiert',
  shareSavedImgToast: 'Gespeichert unter ~/.melete/shares/',
  shareCopiedTextToast: 'Text mit #MeleteDebrief kopiert',
  shareSavedHtmlToast: 'HTML gespeichert unter ~/.melete/shares/',
  shareExportedToast: 'Vollständiger Rückblick gespeichert unter ~/.melete/shares/',
  shareRevealFinder: 'Im Finder anzeigen',
  shareHideBlockHint: 'Klicke auf ◉ zum Ausblenden; klicke auf Text zum Bearbeiten',
  shareMoreOptions: 'Mehr: Stil · Format · Design · Signatur',
  shareTagCover: 'Dieser Zeitraum',
  shareTagLines: 'Drei Zeilen',
  shareTagNums: 'Zahlen',
  shareTagPractices: 'Meine Arbeitsweisen',
  shareTagMoment: 'Ein Moment',
  shareTagSplit: 'Aufgabenteilung',
  shareTagAiNote: 'Auf Seiten der KI',
  shareTagDial: 'Unsere Arbeitszeiten',
  shareTagQuestion: 'Eine Frage an mich selbst',
  shareMine: 'Selbst übernommen',
  shareAi: 'Der KI übertragen',
  shareSessions: 'Sitzungen',
  shareUserMsgs: 'eigene Nachrichten',
  shareToolCalls: 'Werkzeugaufrufe',
  shareModelsCount: 'Modelle im Einsatz',
  shareSignature: 'Mein KI-Rückblick',
  contextWhoUser: 'Benutzer',
}


    const ru = {
  loading: 'Открываем…',
  tagline: 'Посмотрите, как вы и ИИ работали вместе в последнее время.',
  intentionLabel: 'На что вы обращали внимание в последнее время?',
  intentionHint: 'Необязательно. Если указать намерение, разбор предложит небольшие эксперименты.',
  intentionPlaceholder: 'На чём хотелось бы сделать акцент при разборе? Напишите здесь или оставьте пустым.',
  chips: 'Работать продуктивнее|Узнать новое|Сохранить свой слог|Повысить надёжность результатов',
  rangeLabel: 'Период разбора',
  r7: '7 дней', r30: '30 дней', r90: '90 дней', r365: '1 год', rAll: 'Все записи', rCustom: 'Выбрать даты',
  rFrom: 'С', rTo: 'По',
  'error.bad-range': 'Неверный диапазон дат. Проверьте даты начала и окончания.',
  rangeAllHint: 'При большом числе записей выборка распределяется равномерно по времени.',
  settingsMore: 'Ещё',
  changelogBtn: 'История изменений', letterBtn: 'Письмо автора',
  back: 'Назад к настройкам',
  changelogTitle: 'История изменений',
  changelogSub: "Версия 1 · 8 ноября 2026 г.",
  changelogItems: "## Разбор|В левой панели DSH появился «Разбор»: он читает только локальные сессии и показывает, как вы и ИИ работаете вместе.|На главной всё сказано одной строкой, в центре — «Начать разбор»; выбранный период и модель всегда на виду.|Поле намерения раскрыто по умолчанию: можно написать, что для вас важно сейчас, или выбрать готовую фразу. Только при наличии намерения разбор предложит небольшие эксперименты под него.|Периоды: 7 дней, 30 дней, 90 дней, 1 год, всё время, свои даты и по годам. По умолчанию год меняется 1 марта (январь и февраль относятся к прошлому году), а при большом объёме записей они равномерно выбираются по времени.|Один разбор идёт в три шага: чтение локальных записей → выбранная вами модель пишет → карточки оформляются. Обычно это занимает одну-две минуты, так что можно заняться другими делами.|Запрос идёт от плагина напрямую к модели, выбранной вами в DSH. Новая сессия не создаётся, и разбор не появляется в истории сессий.|## Карточки|Один разбор — это стопка карточек: на обложке указаны период и «кто на кого смотрит», а дальше четыре направления — вы → ИИ, ИИ → вам, вы и мир, внутреннее «я».|Каждая грань начинается с короткого текста, а цитаты и тогдашние соображения сложены под ним. У каждого наблюдения есть как минимум два прочтения; если что-то неясно, так и сказано.|Цитату можно раскрыть — «Посмотреть исходный диалог и контекст» — и прочитать обезличенные слова на месте, не разыскивая их по сессиям.|Ключевые суждения в тексте отмечены тёплым маркером, рядом — один-два кратких тега, чтобы привычки совместной работы были видны с первого взгляда.|Сторона ИИ, связи с внешним миром и один вопрос получают по карточке; каждая грань заканчивается цитатой древней культуры, подходящей к моменту.|«Внутреннее „я“» — это запечатанное письмо: по умолчанию сложено, содержимое пока не создаётся и ждёт следующей версии.|В записях разбора можно вернуться к прошлым разборам и удалить отдельный. Каждый разбор сохраняется сразу в JSON и Markdown, а старые разборы по возможности остаются открываемыми.|После каждого разбора видно, сколько токенов потрачено, и оценка стоимости по выбранной модели — расчёт идёт локально, без сети.|## Голоса|Справа на главной — «Голоса · Фрагменты разговоров»: ответы нескольких ИИ и друзей на четыре вопроса, один вопрос — одна карточка, две колонки медленно плывут, при наведении останавливаются, по клику открывается полный текст.|Можно добавить и свои карточки с фрагментами разговоров: они хранятся только на этом компьютере, а перед сохранением есть список для проверки приватности.|## Ваш новый мир|В «Вашем новом мире: Превью» есть карусель пейзажей Синьцзяна и подборка открытых рабочих процессов и Skill для ИИ, где отмечено «близко к вашим недавним привычкам».|У каждой рекомендации есть описание, причина соответствия, репозиторий, лицензия и ссылка прямо на источник; фотографии и рекомендации упакованы в плагин локально, во время работы сеть не используется.|Страница честно говорит: этот участок ещё растёт — это первый набросок будущей карты методов.|## Поделиться|«Поделиться моим разбором» уже свёрстано по умолчанию: превью в виде открытки, светлая или тёмная тема, размеры — квадрат, карточка, портрет или длинное изображение.|Ненужный блок или предложение можно убрать: наведите и щёлкните. Текст тоже правится на месте.|Копирование изображения, копирование текста для публикации, сохранение длинного изображения или HTML; полный разбор тоже экспортируется в HTML-файл.|В публикацию не попадает внутреннее «я», а также узнаваемые названия проектов, источники сессий и номера. Кнопок соцсетей нет.|## Оформление|Восемь обликов древних цивилизаций — Древняя Эллада, Древний Китай, Древний Вавилон, Древняя Индия, Древний Египет, Древний Рим, Майя и Инки — у каждой своя палитра, небо, эмблема, нумерация, орнамент и цитата в углу.|Фон нарисован кодом: пейзажи и линейные рисунки зданий. Если прокручивать запись разбора вниз, здание прорисовывается штрих за штрихом; солнце, луна, облака, фигуры и животные откликаются на курсор, а цитаты древних культур легко проплывают, словно летящие комментарии.|Стиль по умолчанию подбирается по региону, но его можно закрепить; в режиме «Иногда менять стиль» в половине случаев показывается ваша местная цивилизация, а в остальных — случайная из прочих.|Светлая или тёмная тема следует за DSH или выбирается вручную; шрифты и уменьшение анимации — за DSH и системой; небольшие экраны, работа с клавиатуры и подписи для программ чтения с экрана тоже учтены.|## Языки|Интерфейс полностью переведён на восемь языков: 简体中文, English, 日本語, Español, Français, Deutsch, Русский и Português; «Голоса», рекомендации, тексты для публикации, цитаты и настройки переключаются вместе с ним.|Текст разбора пишется на том языке интерфейса, который был у вас включён; название в левой панели следует за DSH, а заголовок страницы — «Melete» плюс своё слово для разбора в каждом языке.|## Приватность и данные|Используются только слова, написанные вами; почта, телефоны и ключи заменяются локально, прежде чем попасть к выбранной вами модели.|Разборы и настройки хранятся только в ~/.melete/; в настройках видно расположение, а также можно в любой момент удалить один разбор или все данные.|При сбое локально записываются только числа — длина, причина завершения, — но не содержимое; для старых данных, недостающих полей и обрывов связи есть свои запасные варианты, подсказки и повторные попытки.|## Настройки и документация|В настройках есть язык, оформление, период по умолчанию, пояснения о приватности, расположение данных и удаление в один клик, а также «О программе» (версия, версия Схемы наблюдений, лицензия).|Встроены «Письмо автора» и эта история изменений.|Это версия 0.1.1 Telos Ultra со Схемой наблюдений 0.4.0; код — Apache-2.0, Схема наблюдений — CC BY 4.0.",
  makerLetterTitle: 'Письмо автора',
  makerLetterSub: 'Написано в шуме прибоя',
  makerLetterBody: 'Здравствуйте и добро пожаловать в Melete.|В этом мире есть два рода зеркал: одно — кривое зеркало в парке аттракционов, делающее вас выше и краше лишь ради всеобщей забавы; другое — простое зеркало утреннего умывальника, холодное и неумолимое, в котором до мельчайших деталей видны даже круги под глазами после бессонной ночи.|Итоги года в социальных сетях почти всегда принадлежат к первому роду. Но когда я увидел, как люди начинают трезвым взглядом оценивать привычки мышления и владение инструментами человека перед лицом ИИ, я ощутил редкое чувство радости: именно так выглядит подлинное уважение к мыслящему существу.|Melete родился из этого внутреннего несогласия. Мы не намерены ничего приукрашивать. Мы хотим лишь положить перед вами передовые навыки, ясные методы и главное — следы вашей собственной мысли, в чистом и первозданном виде.|Я никогда не верил в мессианские волны технологий; я верю только в конкретных, живых людей. Надеюсь, что через набранные когда-то строки вы сможете отчетливее нащупать собственные очертания, а этот скромный труд поможет вам сохранить свободу и ясность ума среди шумных приливов времени.',
  makerLetterSign: 'Yan Canny · 8 ноября 2026 г.',
  start: 'Начать разбор',
  interrupt: 'Прервать разбор', interrupted: 'Разбор прерван; новая запись не сохранена.',
  privacyNote: "Melete отбирает на этом устройстве ваши сообщения, ответы ИИ и важные события инструментов. Адреса электронной почты, телефоны и ключи скрываются до передачи фрагментов текущей модели DSH ({model}).",
  noModel: 'В DSH пока не выбрана модель. Сначала укажите модель в DSH.',
  run1: 'Открываю записи на этом устройстве', readingProgress: 'Чтение локальных записей · {done} / {total}', readingScanning: 'Поиск локальных записей…', readingDigesting: 'Подготовка локальной сводки…', stageConnecting: 'Подключение источников…', stageSource: 'Исходные агенты читают и обобщают…', stageOrganizing: 'Проверка источников и систематизация…', stageSynthesizing: 'Сведение источников…', stagePolishing: 'Шлифовка…', stageSaving: 'Сохранение обзора…', sourceQueued: 'В очереди', sourceConnecting: 'Подключение', sourceDiscovering: 'Поиск', sourceReading: 'Чтение и обобщение', sourceVerifying: 'Проверка источников', sourceDone: 'Готово', sourceFailed: 'Ошибка', run2: '{model} читает и пишет', run3: 'Переплетаю в книгу',
  'error.no-records': 'За выбранный период не найдено бесед с вашими репликами. Попробуйте увеличить интервал.',
  'error.no-model': 'В DSH пока не выбрана модель. Сначала укажите модель в DSH.',
  'error.empty-review': 'Модель не выделила граней в этот раз. Попробуйте ещё раз.',
  'error.bad-output': 'Не удалось превратить ответ модели в карточки. Попробуйте ещё раз.',
  errorCause: 'Причина: ',
  'error.busy': 'Разбор уже выполняется.',
  'error.generic': 'Разбор не удалось завершить: {msg}',
  retry: 'Повторить попытку',
  navReviews: 'Записи разбора', navNew: 'Главная', navUltra: 'Ваш новый мир: Превью', navSettings: 'Настройки',
  ultraTitle: 'Ваш Новый Мир',
  ultraKicker: 'Превью',
  ultraSub: "От ваших последних зеркал сделаем несколько шагов наружу: здесь собраны рабочие процессы, Skill и небольшие приёмы, которые нашли другие люди. Всё взято из открытых проектов и документов, указаны источник и лицензия. Идти ли по какому-то пути, решаете вы.",
  ultraNearKicker: "От ваших зеркал",
  ultraNearTitle: "Пути рядом с вашими зеркалами",
  ultraFromMirror: "Из этого зеркала: {title}",
  ultraNearEmpty: "Разбора пока нет. Сначала взгляните в зеркало один раз, чтобы эта страница знала, откуда начинать. Ниже все методы, листайте как удобно.",
  ultraNearNone: "Рядом с зеркалами этого разбора пока ничего не подошло. Ниже все методы.",
  ultraAllKicker: "Библиотека методов",
  ultraAllTitle: "Рабочие процессы, Skill и приёмы",
  ultraKindAll: "Все",
  ultraKindWorkflow: "Процессы",
  ultraKindSkill: "Skill",
  ultraKindTechnique: "Приёмы",
  ultraTry: "Как попробовать",
  ultraPromptShow: "Слова, которые можно сказать как есть",
  ultraCopy: "Копировать",
  ultraCopied: "Скопировано",
  ultraSkip: "Когда можно обойтись",
  ultraLicPaper: "Статья",
  ultraLicDocs: "Официальная документация",
  ultraLicNone: "Лицензия не указана",
  ultraVisitLink: 'К источнику ↗',
  ultraAboutKicker: 'Несколько слов',
  ultraAboutTitle: 'Об этой странице',
  ultraPara1Label: 'О текущем виде',
  ultraPara1: 'Этот уголок ещё толком не достроен; под ногами здесь пока лишь груда кирпичей и щебня. Мне всегда казалось, что человеку мало просто суетиться перед экраном — у каждого должна быть собственная роща, пусть даже выращенная по крупицам из кода и мыслей.',
  ultraPara2Label: 'О Melete',
  ultraPara2: 'Впредь замысел Melete будет предельно прост: приглядеться к вашим привычкам — будь то строгие методы или окольные тропы — и выудить из мировой паутины толковые подручные инструменты и занятные приёмы, чтобы вложить их вам в руки. Какую искру высечет ИИ, зависит только от вашего собственного желания. Если это поможет чуточку яснее смотреть на вещи, узнать что-то новое и жить свободнее и спокойнее, Melete исполнит своё назначение.',
  ultraPara3Label: 'О пейзажах на фоне',
  ultraPara3: 'Леса на фоне сняты в Синьцзяне, в Китае. Высокие горы, просторные озёра и невероятные пейзажи. Друзьям со всего мира непременно стоит побывать там при первой возможности: живые травы, деревья и реки настоящего мира всё равно несравнимо краше любого изображения на экране.',
  ultraCreditsKicker: 'Фотографии и лицензии',
  ultraCreditsTitle: 'Источники фотографий Синьцзяна',
  ultraCommonsLink: 'Источник на Викискладе ↗',
  ultraDotAria: 'Перейти к фото {n}',
  ultraResume: '▶ Продолжить показ',
  ultraPause: '❚❚ Приостановить показ',
  ultraCurrent: 'Сейчас: {title}',
  usageExact: 'Расход токенов: {total} ({in} ввод · {out} вывод) · Расчётная стоимость ({model}): ~{cost} ({code})',
  usageEst: 'Расход токенов: ~{total} (~{in} ввод · ~{out} вывод) · Расчётная стоимость ({model}): ~{cost} ({code})',
  intentionOpen: 'Указать намерение на этот период (необязательно)',
  intentionFold: 'Скрыть намерение',
  pastReviews: 'Предыдущие разборы',
  mirrors: 'Грани наблюдений',
  domainPos: 'Граней: {n}',
  seen: 'Обстановка в тот момент',
  evidence: 'Цитаты',
  byYou: 'Ваш взгляд', byAi: 'Поведение ИИ в тот момент', byThing: 'Требования самой задачи',
  readings: 'Цитаты и возможные прочтения',
  aiSide: 'Со стороны ИИ',
  noteToAi: 'Памятка для вашего ИИ',
  noteToAiHint: 'При желании можно скопировать это в пользовательские инструкции вашего ИИ.',
  society: 'Связи с миром',
  question: 'Вопрос, который остаётся с вами',
  coverScope: 'Что это зеркало могло увидеть',
  experiments: 'Эксперименты под ваше намерение',
  intentExpTitle: 'Небольшие эксперименты с учётом вашего намерения',
  check: 'На что обратить внимание в следующий раз',
  letterTitle: 'Письмо самому себе',
  letterBody: 'Это письмо ещё не написано. Если честно, эта часть не доделана и не продумана, поэтому пока не выходит.',
  notCovered: 'Не затронуто в этот раз: {list}. Если хотите разобрать какую-то грань, укажите её в следующий раз в намерении.',
  lensFoot: 'Схема наблюдений {v} · взгляд: {by}',
  intentionShown: 'Ваше намерение',
  settingsLanguage: 'Язык', followDsh: 'Как в DSH',
  settingsStyle: 'Оформление', styleAuto: 'Случайно', greek: 'Древняя Эллада', chinese: 'Древний Китай', babylonian: 'Древний Вавилон', indian: 'Древняя Индия', egyptian: 'Древний Египет', roman: 'Древний Рим', maya: 'Майя', inca: 'Инки',
  occasional: 'Иногда менять стиль',
  settingsDays: 'Период по умолчанию',
  settingsPrivacy: 'Конфиденциальность',
  settingsTempConversation: 'Временные облачные беседы', tempConvDelete: 'Удалять автоматически', tempConvArchive: 'Архивировать автоматически', tempConvKeep: 'Оставить', settingsTempConversationHint: 'После успешного сохранения очищаются только беседы, созданные для этого запуска. Если хост запрашивает подтверждение удаления, они автоматически архивируются.',
  privacyText: 'При разборе обезличенная выжимка передаётся выбранной модели DSH напрямую, не сохраняется в обычных чатах, а отчёт остаётся на этом устройстве.',
  settingsData: 'Данные',
  dataText: 'Разборы и настройки хранятся только в {dir}.',
  deleteAll: 'Удалить все данные',
  deleteConfirm: 'Удалить все разборы и настройки из {dir}? Это действие нельзя отменить.',
  deleted: 'Данные удалены.',
  deleteThis: 'Удалить этот разбор', deleteThisConfirm: 'Удалить этот разбор ({date})? Это действие нельзя отменить.',
  confirmDeleteBtn: 'Подтвердить удаление',
  confirmDeleteAllBtn: 'Подтвердить полное удаление',
  cancelBtn: 'Отмена',
  deleteThisPrompt: 'Удалить этот разбор? Это действие нельзя отменить.',
  settingsAbout: 'О программе',
  aboutText: 'Melete {v} {ed} · Схема наблюдений {lv} · Apache-2.0',
  projectRepo: "Репозиторий",
  cornerGreek: 'Melete (Μελέτη) — муза упражнений и размышлений в древнегреческой мифологии.',
  cornerChinese: '«Каждый день я трижды проверяю себя.» — Конфуций, Беседы и суждения',
  cornerBabylonian: '«Тот, кто видел глубины, познал всё». — Эпос о Гильгамеше',
  cornerIndian: '«Всё, что мы есть, — плод наших мыслей». — Дхаммапада',
  cornerEgyptian: '«Никто не рождается мудрым». — Поучение Птахотепа',
  cornerRoman: '«Уча, мы учимся». — Сенека',
  voicesTitle: 'Голоса',
  voicesSub: '{n} ИИ и друзей отвечают на четыре вопроса, одна карточка на ответ · наведите для паузы · нажмите, чтобы прочесть',
  voicesAdd: '+ Добавить карточку',
  voicesRead: 'Читать ↗',
  voicesQNum: 'В{n}',
  voicesQ1: 'Как, по-вашему, людям стоит пользоваться ИИ?',
  voicesQ2: 'Что должен делать ИИ, когда даёт пользователям содержание?',
  voicesQ3: 'Что должно значить для общества то, что люди создают с ИИ?',
  voicesQ4: 'Как людям смотреть на себя, пользуясь ИИ?',
  voicesQs1: 'Как пользоваться ИИ',
  voicesQs2: 'Что делать ИИ',
  voicesQs3: 'Смысл для общества',
  voicesQs4: 'Взгляд на себя',
  voicesKindAI: 'ИИ',
  voicesKindFriend: 'Друг',
  voicesNoteAI: 'Из разговора Yan Canny и {name} 8 ноября 2026 года. Приведено дословно, только разбито на абзацы. Если задать тот же вопрос снова, ответ может быть другим. Это не позиция разработчика модели; название лишь указывает источник.',
  voicesNoteFriend: 'Из переписки Yan Canny с другом; показано с его согласия, под псевдонимом. Приведено дословно, только разбито на абзацы.',
  voicesTranslated: 'Перевод с китайского оригинала.',
  voicesClose: 'Закрыть',
  voicesAria: 'Прочитать ответ {name} на «{q}»',
  voicesFormTitle: 'Добавить карточку разговора',
  voicesFormName: 'Человек / модель *',
  voicesFormNamePh: 'например: Claude Opus 5.5; для друзей — псевдоним, не настоящее имя',
  voicesFormKind: 'Метка',
  voicesFormKindPh: 'например: ИИ, друг',
  voicesFormExcerpt: 'Одна фраза для карточки *',
  voicesFormExcerptPh: 'Фраза, которая заставила задуматься…',
  voicesFormFull: 'Полный ответ *',
  voicesFormFullPh: 'Вставьте ответы как «В1: …», «В2: …» — они разделятся по карточке на вопрос.',
  voicesFormNote: 'Примечание (необязательно)',
  voicesFormNotePh: 'например: мысли 2026 года о работе с ИИ',
  voicesSafety: 'Перед сохранением проверьте: уберите настоящие имена, названия компаний и проектов, контакты и личные данные на скриншотах. Карточки хранятся только на этом компьютере и никуда не загружаются, но на скриншоте их смогут прочесть.',
  voicesSafetyOk: 'Я убрал(а) это; если это слова друга, у меня есть его согласие',
  voicesCancel: 'Отмена',
  voicesSave: 'Сохранить',
  homeRange: 'Период: {r}',
  homeModel: 'Модель: {m}',
  homeNoModel: 'Модель не подключена (настройте в DSH)',
  homeAdv: "Ещё",
  homeCollapse: 'Скрыть ▴',
  homeExpand: 'Показать ▾',
  homeRangeLabel: 'Выберите период',
  homeByYear: 'По году',
  homeCustom: 'Свой период',
  homeAll: 'Всё',
  homeYearOpt: '{y}',
  homeDefault: ' (по умолчанию)',
  homeYearHint: 'С 1 марта выбирается текущий год; в январе и феврале — предыдущий.',
  homeIntentLabel: 'На чём сосредоточить разбор? (необязательно)',
  rangeYearFmt: '{y} ({a} — {b})',
  rangeSpanFmt: '{a} — {b}',
  rangeAllText: 'Вся история',
  rangeDaysText: 'Последние {n} дн.',
  shareLight: 'Светлая',
  shareDark: 'Тёмная',
  sharePhMoment: 'Момент, который хочется сохранить',
  sharePhAi: 'Пара слов о стороне ИИ',
  sharePhQ: 'Вопрос самому себе',
  shareHashtag: '#MeleteРазбор',
  cornerMaya: '«Пусть поднимутся все, пусть никто не останется позади». — «Пополь-Вух»',
  cornerInca: '«Не воруй, не лги, не ленись». — Триада инков (Ama sua, ama llulla, ama quella)',
  settingsNotSaved: 'Не сохранилось. Полностью закройте DSH (⌘Q), откройте снова и повторите.',
  details: 'Обратная сторона зеркала: {e} цитат · {r} версий',
  viewContextBtn: 'Посмотреть исходный диалог и контекст',
  contextModalTitle: 'Контекст диалога',
  contextLoading: 'Загрузка фрагмента беседы…',
  contextEmpty: 'Локальная запись беседы не найдена; возможно, была удалена.',
  contextClose: 'Закрыть контекст',
  reviewSamples: 'Выборка: {sample} из {total} бесед',
  domH: 'Вы → ИИ', domHsub: 'Как вы работаете с ИИ',
  domA: 'ИИ → Вам', domAsub: 'Как ИИ относится к вам',
  domS: 'Вы и мир', domSsub: 'Связи с внешним миром',
  domI: 'Вы сами', domIsub: 'Письмо самому себе',
  mirrorCount: '{n} граней', sealed: 'Письмо · запечатано',
  sealedHint: 'Одна из следующих версий его откроет.',
  emptyH: 'В этот раз в этом направлении ничего не проявилось.',
  emptyA: 'В этот раз со стороны ИИ ничего не проявилось.',
  emptyS: 'В записях за этот период нет следов обмена с внешним миром. Эта грань пишет только то, что было; чего не видно, того не пишет.',
  "ultraSlide_fir-forest_title": "Тянь-Шань · Еловый лес Шренка",
  "ultraSlide_fir-forest_credit": "Фото: lwtt93 (Шанхай) · Лицензия: CC BY 2.0 (С указанием автора, коммерческое и производное использование разрешено)",
  "ultraSlide_moon-bay_title": "Канас · Лесной залив Лунной бухты",
  "ultraSlide_moon-bay_credit": "Фото: Niranarm · Лицензия: Общественное достояние",
  "ultraSlide_foggy-lake_title": "Алтай · Туманный берег озера Канас",
  "ultraSlide_foggy-lake_credit": "Фото: Muye Ma (через Unsplash) · Лицензия: CC0 1.0",
  "ultraSlide_autumn-lake_title": "Канас · Осенний лес и снежные вершины",
  "ultraSlide_autumn-lake_credit": "Фото: Charlie fong · Лицензия: Общественное достояние",
  emptyReviewsHint: 'Здесь пока пусто. Вернитесь на главную и начните первый разбор.',
  'error.network-error': "Не удалось связаться с локальной службой плагина. Повторите попытку.",
  sharePostcardBtn: 'Поделиться моим разбором',
  exportReviewBtn: 'Экспортировать обзор (HTML)',
  shareTitle: 'Поделиться этим периодом',
  shareSub: 'Всё готово, сохранение в один клик',
  shareCopyImg: '⧉ Скопировать изображение',
  shareSaveImg: '↓ Сохранить длинное изображение',
  shareCopyText: '✎ Скопировать текст',
  shareSaveHtml: '⌂ Создать подробный интерактивный HTML',
  shareCopiedImgToast: 'Скопировано в буфер обмена',
  shareSavedImgToast: 'Сохранено в ~/.melete/shares/',
  shareCopiedTextToast: 'Текст скопирован с тегом #MeleteDebrief',
  shareSavedHtmlToast: 'HTML сохранен в ~/.melete/shares/',
  shareExportedToast: 'Полный обзор сохранен в ~/.melete/shares/',
  shareRevealFinder: 'Показать в Finder',
  shareHideBlockHint: 'Нажмите ◉ чтобы скрыть блок; текст можно редактировать',
  shareMoreOptions: 'Ещё: Стиль · Размер · Тема · Подпись',
  shareTagCover: 'Этот период',
  shareTagLines: 'Три строки',
  shareTagNums: 'Цифры',
  shareTagPractices: 'Мои подходы',
  shareTagMoment: 'Один момент',
  shareTagSplit: 'Разделение задач',
  shareTagAiNote: 'Со стороны ИИ',
  shareTagDial: 'Время нашей совместной работы',
  shareTagQuestion: 'Вопрос к себе',
  shareMine: 'Оставил себе',
  shareAi: 'Поручил ИИ',
  shareSessions: 'сессий',
  shareUserMsgs: 'моих сообщений',
  shareToolCalls: 'действий инструментов',
  shareModelsCount: 'моделей задействовано',
  shareSignature: 'Мой ИИ-обзор',
  contextWhoUser: 'Пользователь',
}


    const pt = {
  loading: 'Abrindo…',
  tagline: 'Veja como você e a IA trabalharam juntos ultimamente.',
  intentionLabel: 'Em que você esteve focado ultimamente?',
  intentionHint: 'Opcional. Com uma intenção definida, a análise pode sugerir pequenos experimentos.',
  intentionPlaceholder: 'No que você gostaria que a análise focasse? Pode anotar aqui ou deixar em branco.',
  chips: 'Trabalhar mais rápido|Aprender algo novo|Manter minha própria voz|Tornar entregas mais confiáveis',
  rangeLabel: 'Período a revisar',
  r7: '7 dias', r30: '30 dias', r90: '90 dias', r365: '1 ano', rAll: 'Tudo', rCustom: 'Escolher datas',
  rFrom: 'De', rTo: 'Até',
  'error.bad-range': 'Intervalo de datas inválido. Verifique as datas de início e fim.',
  rangeAllHint: 'Quando há muitos registros, uma amostragem equilibrada é feita ao longo do tempo.',
  settingsMore: 'Mais',
  changelogBtn: 'Notas de atualização', letterBtn: 'Carta do autor',
  back: 'Voltar às configurações',
  changelogTitle: 'Notas de atualização',
  changelogSub: "Versão 1 · 8 de novembro de 2026",
  changelogItems: "## Análise|Há uma nova entrada “Análise” na barra lateral do DSH: ela lê apenas as sessões locais e mostra como você e a IA vêm trabalhando juntos.|A página inicial explica em uma frase, com “Iniciar análise” no centro; o período e o modelo em uso ficam sempre à vista.|O campo de intenção já vem aberto: escreva o que importa para você ultimamente ou toque em uma frase pronta. Só com uma intenção a análise sugere pequenos experimentos voltados para ela.|Períodos: 7 dias, 30 dias, 90 dias, 1 ano, tudo, datas personalizadas e por ano. Por padrão, a virada acontece em 1º de março (janeiro e fevereiro contam como ano anterior), e históricos longos são amostrados de forma equilibrada ao longo do tempo.|Uma análise acontece em três etapas: ler os registros locais → o modelo que você escolheu escreve → os cartões são montados. Costuma levar um ou dois minutos, então dá para cuidar de outra coisa.|O pedido vai do plugin direto para o modelo que você escolheu no DSH. Nenhuma sessão é criada, então a análise nunca aparece no histórico de sessões.|## Cartões|Uma análise é uma pilha de cartões: a capa diz o período e “quem olha para quem”, e abaixo vêm quatro direções — você → IA, IA → você, você e o mundo, e o eu interior.|Cada espelho abre com um pequeno texto, e as fontes e considerações da época ficam recolhidas logo abaixo. Toda observação oferece pelo menos duas leituras e, quando algo não está claro, diz isso.|Dá para abrir uma fonte em “Ver diálogo original e contexto” e ler ali mesmo as palavras mascaradas, sem precisar voltar às sessões.|Os julgamentos centrais do texto ganham um marca-texto quente, seguidos de uma ou duas etiquetas, para que seus hábitos recentes de colaboração fiquem visíveis de imediato.|O lado da IA, a relação com o mundo e uma pergunta ganham um cartão cada; todo espelho termina com uma citação de uma cultura antiga que combina com o momento.|O “eu interior” é uma carta lacrada: recolhida por padrão, ainda sem conteúdo gerado, à espera de uma versão futura.|Os registros de análise permitem rever análises anteriores e excluir uma delas; cada análise é salva em JSON e Markdown, e as antigas continuam abríveis sempre que possível.|Ao fim de cada análise aparecem os tokens usados e uma estimativa de custo no modelo escolhido, calculada localmente e sem chamadas de rede.|## Vozes|À direita da página inicial fica “Vozes · Trechos de conversas”: IAs e amigos respondendo a quatro perguntas, um cartão por resposta, duas colunas deslizando devagar, pausa ao passar o mouse e texto completo ao clicar.|Também dá para adicionar seus próprios cartões de conversa: ficam só neste computador, com uma lista de checagem de privacidade antes de salvar.|## Seu novo mundo|“Seu novo mundo: Prévia” tem um carrossel de paisagens de Xinjiang e uma seleção de fluxos de trabalho e Skill de IA de código aberto, marcando o que está “próximo do seu jeito recente de trabalhar”.|Cada recomendação traz resumo, motivo da afinidade, repositório, licença e um link direto para a fonte; fotos e recomendações vêm empacotadas no plugin e não fazem requisições de rede em execução.|A página é honesta: este terreno ainda está crescendo — um primeiro esboço do futuro mapa de métodos.|## Compartilhar|“Compartilhar minha reflexão” já vem diagramado: prévia em formato de cartão-postal, tema claro ou escuro e tamanhos quadrado, cartão, retrato ou imagem longa.|Para esconder um bloco ou uma frase, basta passar o mouse e clicar; o texto também pode ser editado ali mesmo.|Copiar a imagem, copiar o texto da publicação, salvar uma imagem longa ou HTML; a análise completa também pode ser exportada como um arquivo HTML.|O compartilhamento deixa de fora o eu interior e evita nomes de projetos, origens de sessão e números identificáveis; não há botões de redes sociais.|## Aparência|Oito roupagens de civilizações antigas — Hélade antiga, China antiga, Babilônia antiga, Índia antiga, Egito antigo, Roma antiga, Maia e Inca — cada uma com paleta, céu, emblema, numeração, ornamento e citação de canto próprios.|O fundo é desenhado em código: paisagens e traços de arquitetura. Ao rolar um registro de análise para baixo, o edifício cresce traço a traço; sol, lua, nuvens, figuras e animais reagem ao ponteiro, e citações antigas passam suaves como comentários flutuantes.|O estilo segue a sua região por padrão e também pode ser fixado; em “Alternar estilo ocasionalmente”, metade das vezes mostra a civilização local e o restante sorteia entre as outras.|Claro e escuro seguem o DSH ou a sua escolha; fontes e redução de movimento seguem o DSH e o sistema; telas pequenas, uso do teclado e rótulos para leitores de tela também foram considerados.|## Idiomas|A interface está totalmente traduzida em oito idiomas: 简体中文, English, 日本語, Español, Français, Deutsch, Русский e Português; Vozes, recomendações, textos de compartilhamento, citações e configurações mudam junto.|O texto da análise é escrito no idioma em que você estava usando a interface; o nome na barra lateral segue o DSH, e o título da página é “Melete” mais a palavra de cada idioma para análise.|## Privacidade e dados|Só entram as palavras que você mesmo escreveu; e-mails, telefones e chaves são substituídos localmente antes de irem para o modelo que você escolheu.|Análises e configurações ficam só em ~/.melete/; a página de configurações mostra o local e permite excluir uma análise ou todos os dados a qualquer momento.|Em caso de falha, só números como duração e motivo de encerramento são registrados localmente, nunca o conteúdo; dados antigos, campos ausentes e conexões interrompidas têm seus próprios caminhos de contingência, avisos e nova tentativa.|## Configurações e documentação|As configurações reúnem idioma, aparência, período padrão, notas de privacidade, local dos dados e exclusão em um clique, além de “Sobre” (versão, versão do Mapa de observação, licença).|Vêm incluídos “Carta do autor” e estas notas de atualização.|Esta versão é 0.1.1 Telos Ultra com Mapa de observação 0.4.0; o código é Apache-2.0 e o Mapa de observação, CC BY 4.0.",
  makerLetterTitle: 'Carta do autor',
  makerLetterSub: 'Escrito no clamor das marés',
  makerLetterBody: 'Olá, boas-vindas ao Melete.|Existem dois tipos de espelhos neste mundo: um é o espelho de parque de diversões, que faz você parecer alto e imponente só para divertir os outros; o outro é o espelho de mercúrio da pia pela manhã, frio e implacável, que reflete até as olheiras de uma noite mal dormida.|As retrospectivas de fim de ano nas redes sociais quase sempre pertencem ao primeiro tipo. Mas quando vi alguém começar a olhar com serenidade para os hábitos de pensamento e a destreza com ferramentas de uma pessoa diante da IA, senti uma satisfação há muito esperada: é assim que se respeita um ser inteligente.|O Melete nasceu dessa inconformidade. Não temos a intenção de enfeitar nada; queremos apenas colocar diante de você, com total clareza, habilidades de ponta, métodos transparentes e, acima de tudo, as pegadas do seu próprio pensamento.|Nunca acreditei em euforias tecnológicas milagrosas; acredito apenas em pessoas concretas e vivas. Espero que, através dos caracteres que você digitou, possa sentir os contornos da sua própria forma com mais clareza; e que este pequeno esforço ajude você a preservar sua liberdade e sobriedade em meio ao rumor das marés.',
  makerLetterSign: 'Yan Canny · 8 de novembro de 2026',
  start: 'Iniciar análise',
  interrupt: 'Interromper a análise', interrupted: 'Análise interrompida; nenhum novo registro foi salvo.',
  privacyNote: "O Melete seleciona neste dispositivo suas mensagens, as respostas da IA e eventos pertinentes das ferramentas. E-mails, telefones e chaves são ocultados antes do envio dos trechos ao modelo atual do DSH ({model}).",
  noModel: 'Nenhum modelo disponível no DSH. Escolha um modelo no DSH primeiro.',
  run1: 'Abrindo os registros desta máquina', readingProgress: 'Lendo os registros locais · {done} / {total}', readingScanning: 'Verificando os registros locais…', readingDigesting: 'Preparando o resumo local…', stageConnecting: 'Conectando fontes…', stageSource: 'Os agentes de origem estão lendo e destilando…', stageOrganizing: 'Verificando as fontes e organizando…', stageSynthesizing: 'Sintetizando as fontes…', stagePolishing: 'Polindo…', stageSaving: 'Salvando a revisão…', sourceQueued: 'Na fila', sourceConnecting: 'Conectando', sourceDiscovering: 'Verificando', sourceReading: 'Lendo e destilando', sourceVerifying: 'Verificando fontes', sourceDone: 'Concluído', sourceFailed: 'Falhou', run2: '{model} está lendo e escrevendo', run3: 'Encadernando o volume',
  'error.no-records': 'Não encontramos sessões com mensagens suas neste período. Tente um intervalo maior.',
  'error.no-model': 'Nenhum modelo disponível no DSH. Escolha um modelo no DSH primeiro.',
  'error.empty-review': 'O modelo não gerou espelhos desta vez. Tente novamente.',
  'error.bad-output': 'A resposta não pôde ser convertida em cartões desta vez. Tente novamente.',
  errorCause: 'Causa: ',
  'error.busy': 'Já existe uma análise em andamento.',
  'error.generic': 'A análise não pôde ser concluída: {msg}',
  retry: 'Tentar novamente',
  navReviews: 'Registros de análise', navNew: 'Início', navUltra: 'Seu novo mundo: Prévia', navSettings: 'Configurações',
  ultraTitle: 'Seu Novo Mundo',
  ultraKicker: 'Prévia',
  ultraSub: "A partir dos seus espelhos mais recentes, alguns passos para fora: aqui estão fluxos de trabalho, Skills e pequenas técnicas que outras pessoas foram descobrindo. Tudo vem de projetos e documentos públicos, com fonte e licença indicadas. Seguir ou não um caminho é decisão sua.",
  ultraNearKicker: "A partir dos seus espelhos",
  ultraNearTitle: "Caminhos ao lado dos seus espelhos",
  ultraFromMirror: "Deste espelho: {title}",
  ultraNearEmpty: "Ainda não há nenhuma análise. Olhe primeiro uma vez no espelho, para que esta página saiba por onde começar. Abaixo estão todos os métodos; navegue como quiser.",
  ultraNearNone: "Por enquanto nada combina ao lado dos espelhos desta análise. Abaixo estão todos os métodos.",
  ultraAllKicker: "Biblioteca de métodos",
  ultraAllTitle: "Fluxos de trabalho, Skills e técnicas",
  ultraKindAll: "Todos",
  ultraKindWorkflow: "Fluxos de trabalho",
  ultraKindSkill: "Skill",
  ultraKindTechnique: "Técnicas",
  ultraTry: "Como experimentar",
  ultraPromptShow: "Palavras que você pode dizer como estão",
  ultraCopy: "Copiar",
  ultraCopied: "Copiado",
  ultraSkip: "Quando você pode dispensar",
  ultraLicPaper: "Artigo",
  ultraLicDocs: "Documentação oficial",
  ultraLicNone: "Licença não indicada",
  ultraVisitLink: 'Ver a fonte ↗',
  ultraAboutKicker: 'Uma breve nota',
  ultraAboutTitle: 'Sobre esta página',
  ultraPara1Label: 'Sobre o estado atual',
  ultraPara1: 'Este canto ainda não ficou pronto de verdade; por baixo, ainda é quase um montão de tijolos e cascalho. Sempre achei que não basta passar a vida atarefado diante de uma tela. Todo mundo deveria ter uma floresta para chamar de sua, mesmo que tenha de ser plantada aos poucos, com linhas de código e ideias.',
  ultraPara2Label: 'Sobre o Melete',
  ultraPara2: 'Daqui em diante, o que o Melete quer fazer é bem simples: olhar para o seu jeito de trabalhar — sejam atalhos improvisados ou métodos bem certinhos — e pescar na rede mundial ferramentas práticas e boas ideias para colocar nas suas mãos. A faísca que a IA vai acender depende unicamente da sua própria vontade. Se isso ajudar você a enxergar um pouco mais longe no dia a dia, aprender algo novo e viver com mais leveza e respiro, o Melete já terá cumprido a sua missão.',
  ultraPara3Label: 'Sobre a paisagem de fundo',
  ultraPara3: 'As matas do fundo foram registradas em Xinjiang, na China. Montanhas imponentes e águas sem fim; uma paisagem formidável. Amigos de todas as partes do mundo estão mais do que convidados a passear por lá quando puderem — afinal, as árvores e os rios de verdade do mundo real serão sempre infinitamente mais bonitos do que qualquer tela.',
  ultraCreditsKicker: 'Fotos e licenças',
  ultraCreditsTitle: 'Créditos das fotos de Xinjiang',
  ultraCommonsLink: 'Fonte no Wikimedia Commons ↗',
  ultraDotAria: 'Mudar para foto {n}',
  ultraResume: '▶ Retomar reprodução',
  ultraPause: '❚❚ Pausar carrossel',
  ultraCurrent: 'Atual: {title}',
  usageExact: 'Consumo: {total} tokens ({in} entrada · {out} saída) · Custo estimado com {model}: ~{cost} ({code})',
  usageEst: 'Consumo: ~{total} tokens (~{in} entrada · ~{out} saída) · Custo estimado com {model}: ~{cost} ({code})',
  intentionOpen: 'Adicionar uma intenção para este período (opcional)',
  intentionFold: 'Ocultar intenção',
  pastReviews: 'Análises anteriores',
  mirrors: 'Espelhos observados',
  domainPos: 'Espelhos: {n}',
  seen: 'Contexto da época',
  evidence: 'Fontes',
  byYou: 'Sua perspectiva', byAi: 'Atitude da IA na ocasião', byThing: 'Exigências da própria tarefa',
  readings: 'Fontes e leituras possíveis',
  aiSide: 'Do lado da IA',
  noteToAi: 'Mensagem para sua IA',
  noteToAiHint: 'Se quiser, você pode colar isso nas instruções personalizadas da sua IA.',
  society: 'Você e o mundo exterior',
  question: 'Uma pergunta para você',
  coverScope: 'O que este espelho conseguiu ver',
  experiments: 'Experimentos conforme sua intenção',
  intentExpTitle: 'Pequenos experimentos baseados na intenção registrada',
  check: 'Para observar na próxima vez',
  letterTitle: 'Uma carta para você mesmo',
  letterBody: 'Esta carta ainda não está escrita. Sendo honesto: esta parte não está bem resolvida nem pensada, por isso por enquanto não sai.',
  notCovered: 'Não abordado desta vez: {list}. Se quiser observar algum ponto na próxima vez, anote-o em sua intenção.',
  lensFoot: 'Mapa de observação {v} · visto por {by}',
  intentionShown: 'Sua intenção registrada',
  settingsLanguage: 'Idioma', followDsh: 'Seguir o DSH',
  settingsStyle: 'Aparência', styleAuto: 'Aleatório', greek: 'Hélade antiga', chinese: 'China antiga', babylonian: 'Babilônia antiga', indian: 'Índia antiga', egyptian: 'Egito antigo', roman: 'Roma antiga', maya: 'Maya', inca: 'Inca',
  occasional: 'Alternar estilo ocasionalmente',
  settingsDays: 'Período padrão',
  settingsPrivacy: 'Privacidade',
  settingsTempConversation: 'Conversas temporárias na nuvem', tempConvDelete: 'Excluir automaticamente', tempConvArchive: 'Arquivar automaticamente', tempConvKeep: 'Manter', settingsTempConversationHint: 'Depois de salvar a revisão, só são limpas as conversas criadas nesta execução. Se o anfitrião pedir confirmação para excluir, elas serão arquivadas em vez disso.',
  privacyText: 'Durante a análise, o extrato higienizado é enviado ao modelo escolhido no DSH, não fica registrado nas conversas comuns e os resultados são salvos localmente.',
  settingsData: 'Dados',
  dataText: 'Análises e configurações ficam salvas apenas em {dir}.',
  deleteAll: 'Excluir todos os dados',
  deleteConfirm: 'Excluir todas as análises e configurações em {dir}? Esta ação não pode ser desfeita.',
  deleted: 'Excluído.',
  deleteThis: 'Excluir esta análise', deleteThisConfirm: 'Excluir esta análise ({date})? Esta ação não pode ser desfeita.',
  confirmDeleteBtn: 'Confirmar exclusão',
  confirmDeleteAllBtn: 'Confirmar exclusão total',
  cancelBtn: 'Cancelar',
  deleteThisPrompt: 'Excluir esta análise? Esta ação não pode ser desfeita.',
  settingsAbout: 'Sobre',
  aboutText: 'Melete {v} {ed} · Mapa de observação {lv} · Apache-2.0',
  projectRepo: "Repositório",
  cornerGreek: 'Melete (Μελέτη), a musa grega do exercício e da contemplação.',
  cornerChinese: '“Todos os dias examino a mim mesmo em três pontos.” — Os Analectos',
  cornerBabylonian: '“Aquele que viu o abismo conheceu todas as coisas.” — Epopeia de Gilgamesh',
  cornerIndian: '“Tudo o que somos é resultado do que pensamos.” — Dhammapada',
  cornerEgyptian: '“Ninguém nasce sábio.” — Máximas de Ptahhotep',
  cornerRoman: '“Ensinando, aprendemos.” — Sêneca',
  voicesTitle: 'Vozes',
  voicesSub: '{n} IAs e amigos respondem a quatro perguntas, um cartão por resposta · passe o mouse para pausar · clique para ler',
  voicesAdd: '+ Adicionar cartão',
  voicesRead: 'Ler ↗',
  voicesQNum: 'P{n}',
  voicesQ1: 'Como você espera que as pessoas usem a IA?',
  voicesQ2: 'O que a IA deveria fazer ao fornecer conteúdo aos usuários?',
  voicesQ3: 'Que sentido deveria ter para a sociedade o que as pessoas produzem com IA?',
  voicesQ4: 'Como as pessoas deveriam encarar a si mesmas ao usar IA?',
  voicesQs1: 'Como usar a IA',
  voicesQs2: 'O que a IA deve fazer',
  voicesQs3: 'Sentido para a sociedade',
  voicesQs4: 'Encarar a si mesmo',
  voicesKindAI: 'IA',
  voicesKindFriend: 'Um amigo',
  voicesNoteAI: 'De uma conversa entre Yan Canny e {name} em 8 de novembro de 2026. Citado como escrito, apenas dividido em parágrafos. A mesma pergunta pode ter outra resposta se feita de novo. Não representa a posição do desenvolvedor do modelo; o nome só indica a fonte.',
  voicesNoteFriend: 'De uma conversa entre Yan Canny e um amigo, exibida com o consentimento dele e com apelido. Citado como escrito, apenas dividido em parágrafos.',
  voicesTranslated: 'Traduzido do original em chinês.',
  voicesClose: 'Fechar',
  voicesAria: 'Ler a resposta de {name} a “{q}”',
  voicesFormTitle: 'Adicionar cartão de conversa',
  voicesFormName: 'Pessoa / modelo *',
  voicesFormNamePh: 'ex.: Claude Opus 5.5; para amigos, use um apelido, não o nome real',
  voicesFormKind: 'Rótulo',
  voicesFormKindPh: 'ex.: IA, um amigo',
  voicesFormExcerpt: 'Uma frase para o cartão *',
  voicesFormExcerptPh: 'Uma frase que fez você pensar…',
  voicesFormFull: 'Resposta completa *',
  voicesFormFullPh: 'Cole as respostas como “P1: …”, “P2: …”; elas são divididas em um cartão por pergunta.',
  voicesFormNote: 'Nota (opcional)',
  voicesFormNotePh: 'ex.: reflexões de 2026 sobre trabalhar com IA',
  voicesSafety: 'Antes de salvar, confira: remova nomes reais, empresas, projetos, contatos e qualquer dado pessoal em capturas de tela. Os cartões ficam só neste computador e não são enviados, mas quem vir uma captura poderá lê-los.',
  voicesSafetyOk: 'Removi as informações acima; se forem palavras de um amigo, tenho o consentimento dele',
  voicesCancel: 'Cancelar',
  voicesSave: 'Salvar cartão',
  homeRange: 'Período: {r}',
  homeModel: 'Modelo: {m}',
  homeNoModel: 'Nenhum modelo conectado (configure no DSH)',
  homeAdv: "Mais",
  homeCollapse: 'Ocultar ▴',
  homeExpand: 'Mostrar ▾',
  homeRangeLabel: 'Escolha o período',
  homeByYear: 'Por ano',
  homeCustom: 'Personalizado',
  homeAll: 'Tudo',
  homeYearOpt: '{y}',
  homeDefault: ' (padrão)',
  homeYearHint: 'A partir de 1º de março, muda para o ano atual; em janeiro e fevereiro, o padrão é o ano anterior.',
  homeIntentLabel: 'No que a análise deve focar? (opcional)',
  rangeYearFmt: '{y} ({a} a {b})',
  rangeSpanFmt: '{a} a {b}',
  rangeAllText: 'Todo o histórico',
  rangeDaysText: 'Últimos {n} dias',
  shareLight: 'Claro',
  shareDark: 'Escuro',
  sharePhMoment: 'Um momento para guardar',
  sharePhAi: 'Uma nota sobre o lado da IA',
  sharePhQ: 'Uma pergunta para mim',
  shareHashtag: '#MeleteAnálise',
  cornerMaya: '“Que todos se levantem, que ninguém fique para trás.” — Popol Vuh',
  cornerInca: '“Não roubes, não mintas, não sejas preguiçoso.” — Sabedoria inca (Ama sua, ama llulla, ama quella)',
  settingsNotSaved: 'Não foi salvo. Feche o DSH por completo (⌘Q), abra de novo e tente outra vez.',
  details: 'Veja o verso do espelho: {e} fontes · {r} possibilidades',
  viewContextBtn: 'Ver diálogo original e contexto',
  contextModalTitle: 'Contexto do diálogo',
  contextLoading: 'Carregando diálogo original…',
  contextEmpty: 'Registro local da conversa não encontrado; pode ter sido excluído.',
  contextClose: 'Fechar contexto',
  reviewSamples: 'Amostra de {sample} de {total} conversas',
  domH: 'Você → IA', domHsub: 'Como você usa a IA',
  domA: 'IA → Você', domAsub: 'Como a IA trata você',
  domS: 'Você e o mundo', domSsub: 'O que flui com o exterior',
  domI: 'Você mesmo', domIsub: 'Uma carta para você mesmo',
  mirrorCount: '{n} espelhos', sealed: 'Carta · lacrada',
  sealedHint: 'Uma versão futura vai abri-la.',
  emptyH: 'Desta vez, esta vertente não refletiu nada.',
  emptyA: 'Desta vez, o lado da IA não refletiu nada.',
  emptyS: 'Nos registros deste período não há sinal de trato com o exterior. Este lado só escreve o que apareceu; o que não foi visto, não se escreve.',
  "ultraSlide_fir-forest_title": "Tianshan · Floresta de abetos de Schrenk",
  "ultraSlide_fir-forest_credit": "Foto: lwtt93 (Xangai) · Licença: CC BY 2.0 (Atribuição necessária, uso comercial e derivados permitidos)",
  "ultraSlide_moon-bay_title": "Kanas · Bosque de Moon Bay",
  "ultraSlide_moon-bay_credit": "Foto: Niranarm · Licença: Domínio público",
  "ultraSlide_foggy-lake_title": "Altay · Margens enevoadas do lago Kanas",
  "ultraSlide_foggy-lake_credit": "Foto: Muye Ma (via Unsplash) · Licença: CC0 1.0",
  "ultraSlide_autumn-lake_title": "Kanas · Bosque de outono e picos nevados",
  "ultraSlide_autumn-lake_credit": "Foto: Charlie fong · Licença: Domínio público",
  emptyReviewsHint: 'Aqui ainda não há nada. Volte ao início e comece sua primeira análise.',
  'error.network-error': "Falha na conexão com o serviço local do plugin. Tente novamente.",
  sharePostcardBtn: 'Compartilhar minha reflexão',
  exportReviewBtn: 'Exportar reflexão (HTML)',
  shareTitle: 'Compartilhar este período',
  shareSub: 'Pronto por padrão, salve com um clique',
  shareCopyImg: '⧉ Copiar imagem',
  shareSaveImg: '↓ Salvar imagem longa',
  shareCopyText: '✎ Copiar texto',
  shareSaveHtml: '⌂ Gerar HTML interativo detalhado',
  shareCopiedImgToast: 'Copiado para a área de transferência',
  shareSavedImgToast: 'Salvo em ~/.melete/shares/',
  shareCopiedTextToast: 'Texto copiado com #MeleteDebrief',
  shareSavedHtmlToast: 'HTML salvo em ~/.melete/shares/',
  shareExportedToast: 'Reflexão completa salva em ~/.melete/shares/',
  shareRevealFinder: 'Mostrar no Finder',
  shareHideBlockHint: 'Clique em ◉ para ocultar; clique no texto para editar',
  shareMoreOptions: 'Mais: Estilo · Dimensões · Tema · Assinatura',
  shareTagCover: 'Este período',
  shareTagLines: 'Três linhas',
  shareTagNums: 'Números',
  shareTagPractices: 'Minhas práticas',
  shareTagMoment: 'Um momento',
  shareTagSplit: 'Divisão de trabalho',
  shareTagAiNote: 'Do lado da IA',
  shareTagDial: 'Horas de trabalho conjunto',
  shareTagQuestion: 'Uma pergunta para mim',
  shareMine: 'Feito por mim',
  shareAi: 'Entregue à IA',
  shareSessions: 'sessões',
  shareUserMsgs: 'mensagens minhas',
  shareToolCalls: 'ações de ferramentas',
  shareModelsCount: 'modelos utilizados',
  shareSignature: 'Minha reflexão com IA',
  contextWhoUser: 'Usuário',
}


    const ko = {
  "loading": "여는 중……",
  "tagline": "지난 시간 동안 당신과 AI가 어떻게 함께 일했는지 돌아봅니다.",
  "intentionLabel": "요즘 마음에 두고 있는 것은 무엇인가요?",
  "intentionHint": "비워 두어도 됩니다. 의도를 적어야 그에 맞춘 작은 실험을 제안합니다.",
  "intentionPlaceholder": "복기에서 더 유심히 보고 싶은 점이 있다면 적어 주세요. 비워 두어도 괜찮습니다.",
  "chips": "더 효율적으로 일하고 싶다|새로운 것을 배우고 싶다|내 문체를 지키고 싶다|내보내는 결과물을 더 믿음직하게 만들고 싶다",
  "rangeLabel": "돌아볼 기간",
  "r7": "7일",
  "r30": "30일",
  "r90": "90일",
  "r365": "1년",
  "rAll": "전체",
  "rCustom": "날짜 선택",
  "rFrom": "시작",
  "rTo": "끝",
  "error.bad-range": "날짜 범위가 올바르지 않습니다. 시작일과 종료일을 확인해 주세요.",
  "rangeAllHint": "기록이 많을 때는 시간순으로 고르게 표본을 뽑아 앞뒤 기간이 모두 반영되도록 합니다.",
  "settingsMore": "더보기",
  "changelogBtn": "업데이트 기록",
  "letterBtn": "제작자의 편지",
  "back": "설정으로 돌아가기",
  "changelogTitle": "업데이트 기록",
  "changelogSub": "1판 · 2026년 11월 8일",
  "changelogItems": "## 복기|사이드바에 ‘복기’ 항목이 생겼습니다. 로컬 대화 기록만 읽어 당신과 AI가 어떻게 함께 일했는지 비춰 봅니다.|## 설정과 안내|언어, 외관, 개인정보 안내, 데이터 위치, 전체 삭제와 정보(버전, 조견 도표 버전, 라이선스)를 확인할 수 있습니다.",
  "makerLetterTitle": "제작자의 편지",
  "makerLetterSub": "소란한 물결 속에서 적다",
  "makerLetterBody": "안녕하세요, Melete에 오신 것을 환영합니다.|세상에는 두 가지 거울이 있습니다. 하나는 놀이공원의 요술 거울로, 사람을 키 크고 근사하게 비춰 기분을 띄워 줍니다. 다른 하나는 아침 세면대 앞의 평범한 수은 거울로, 차갑고 솔직하게 간밤에 잠 못 잔 눈 밑 그늘까지 그대로 비춥니다.|SNS의 연말 결산은 대개 전자에 가깝습니다. 하지만 누군가가 차분한 시선으로 AI 앞에서 드러나는 한 사람의 사고 습관과 도구 소양을 복기하기 시작했을 때, 오랜만에 통쾌함을 느꼈습니다. 지적인 한 사람을 존중하는 방식이란 본래 그래야 한다고 생각합니다.|Melete는 그런 마음에서 태어났습니다. 겉치레 포장은 하지 않고, 앞서가는 기술과 분명한 방법, 그리고 무엇보다 당신 자신의 생각의 흔적을 꾸밈없이 눈앞에 펼쳐 놓고자 합니다.|저는 구원자 같은 기술 열풍은 믿지 않습니다. 오직 구체적이고 살아 숨 쉬는 한 사람 한 사람을 믿습니다. 이곳에서 당신이 직접 써 내려간 글자들을 통해 자신의 윤곽을 조금 더 또렷이 만져 보고, 소란한 물결 속에서도 자기만의 자유와 맑은 정신을 지켜 가길 바랍니다.",
  "makerLetterSign": "Yan Canny · 2026년 11월 8일",
  "start": "복기 시작",
  "interrupt": "복기 중단", "interrupted": "복기를 중단했습니다. 새 기록은 저장되지 않았습니다.",
  "privacyNote": "이 기기에서 선택한 기록의 사용자 발언, AI 답변과 필요한 도구 단서를 발췌하고 이메일·전화번호·비밀 키를 가린 뒤, 현재 DSH 모델({model})로 처리합니다.",
  "noModel": "DSH에 아직 사용할 수 있는 모델이 없습니다. 먼저 DSH에서 모델을 선택해 주세요.",
  "run1": "이 기기의 기록을 펼치는 중",
  "readingProgress": "이 기기의 기록을 읽는 중 · {done} / {total}개", "readingScanning": "기기의 기록을 살피는 중…", "readingDigesting": "기기 요약을 정리하는 중…", "stageConnecting": "출처에 연결하는 중…", "stageSource": "출처 에이전트가 읽고 정리하는 중…", "stageOrganizing": "출처를 확인하고 정리하는 중…", "stageSynthesizing": "여러 출처를 종합하는 중…", "stagePolishing": "다듬는 중…", "stageSaving": "복기를 저장하는 중…", "sourceQueued": "대기", "sourceConnecting": "연결 중", "sourceDiscovering": "살피는 중", "sourceReading": "읽고 정리", "sourceVerifying": "출처 확인", "sourceDone": "완료", "sourceFailed": "실패",
  "run2": "{model} 모델이 읽고 정리하는 중",
  "run3": "카드로 엮는 중",
  "error.no-records": "이 기간에 직접 입력한 대화를 찾지 못했습니다. 더 긴 기간으로 다시 시도해 주세요.",
  "error.no-model": "DSH에 아직 사용할 수 있는 모델이 없습니다. 먼저 DSH에서 모델을 선택해 주세요.",
  "error.empty-review": "이번에는 모델이 관찰 카드를 만들어 내지 못했습니다. 다시 시도해 주세요.",
  "error.bad-output": "모델의 응답을 카드로 정리하지 못했습니다. 다시 시도해 주세요.",
  "errorCause": "원인: ",
  "error.busy": "이미 복기가 진행 중입니다.",
  "error.generic": "복기를 마치지 못했습니다: {msg}",
  "retry": "다시 시도",
  "navReviews": "복기 기록",
  "navNew": "홈",
  "navUltra": "당신의 신세계: 미리 보기",
  "navSettings": "설정",
  "ultraTitle": "당신의 신세계",
  "ultraKicker": "미리 보기",
  "ultraSub": "최근 복기의 거울에서 몇 걸음 바깥으로 나아가 보세요. 다른 사람들이 찾아낸 워크플로, Skill과 작은 기법을 모았습니다. 모두 공개 프로젝트와 문서에서 가져왔으며 출처와 라이선스를 함께 적었습니다. 어떤 길을 걸을지는 당신이 정합니다.",
  "ultraNearKicker": "당신의 거울에서 출발",
  "ultraNearTitle": "거울 곁의 길",
  "ultraFromMirror": "이 거울에서 이어짐: {title}",
  "ultraNearEmpty": "아직 복기 기록이 없습니다. 먼저 한 번 거울을 비춰 보아야 어디서 출발할지 알 수 있습니다. 아래에서 전체 방법을 자유롭게 둘러보세요.",
  "ultraNearNone": "이번 거울 옆에는 바로 맞닿는 길이 아직 없습니다. 아래에서 전체 방법을 둘러보세요.",
  "ultraAllKicker": "방법론 모음",
  "ultraAllTitle": "워크플로, Skill과 기법",
  "ultraKindAll": "전체",
  "ultraKindWorkflow": "워크플로",
  "ultraKindSkill": "Skill",
  "ultraKindTechnique": "기법",
  "ultraTry": "시도해 보기",
  "ultraPromptShow": "바로 건네 볼 수 있는 말",
  "ultraCopy": "복사",
  "ultraCopied": "복사됨",
  "ultraSkip": "쓰지 않아도 되는 때",
  "ultraLicPaper": "논문",
  "ultraLicDocs": "공식 문서",
  "ultraLicNone": "라이선스 미표기",
  "ultraVisitLink": "출처 열기 ↗",
  "ultraAboutKicker": "머리말",
  "ultraAboutTitle": "이 페이지에 대하여",
  "ultraPara1Label": "지금의 모습에 대해",
  "ultraPara1": "이 공간은 아직 완전히 다듬어지지 않아 바닥에 벽돌과 기와가 흩어져 있는 셈입니다. 화면 앞에서만 바쁘게 지내는 것으로는 부족하고, 코드와 생각으로 천천히 가꾼 자기만의 작은 숲 하나쯤은 있어야 한다고 늘 생각했습니다.",
  "ultraPara2Label": "Melete에 대해",
  "ultraPara2": "앞으로 Melete가 하고 싶은 일은 단순합니다. 평소 일하는 방식에서 출발해 세상의 공개 지식 가운데 손에 익는 도구와 흥미로운 기법을 골라 건네는 것입니다. AI로 어떤 불씨를 일으킬지는 결국 당신의 마음에 달려 있습니다. 삶에서 조금 더 또렷이 보고, 조금 더 배우고, 하루를 한결 여유롭게 보내는 데 보탬이 된다면 Melete의 역할은 충분합니다.",
  "ultraPara3Label": "이 풍경에 대해",
  "ultraPara3": "배경의 숲은 중국 신장의 풍경입니다. 산이 높고 물이 넓어 경치가 빼어납니다. 세계 각지의 친구들도 시간이 나면 한 번쯤 들러 보시길 바랍니다. 현실의 살아 있는 풀과 나무, 산과 강은 언제나 화면 속보다 훨씬 아름답습니다.",
  "ultraCreditsKicker": "배경 사진과 라이선스",
  "ultraCreditsTitle": "신장 풍경 사진 출처",
  "ultraCommonsLink": "Wikimedia Commons 출처 ↗",
  "ultraDotAria": "사진 {n}(으)로 전환",
  "ultraResume": "▶ 슬라이드 재개",
  "ultraPause": "❚❚ 일시 정지",
  "ultraCurrent": "현재: {title}",
  "usageExact": "이번 사용량 {total} tokens (입력 {in} · 출력 {out}) · {model} 기준 예상 비용 약 {cost} ({code})",
  "usageEst": "이번 사용량 약 {total} tokens (입력 약 {in} · 출력 약 {out}) · {model} 기준 예상 비용 약 {cost} ({code})",
  "intentionOpen": "요즘의 의도 적기 (선택)",
  "intentionFold": "의도 접기",
  "pastReviews": "이전 복기",
  "mirrors": "거울 카드",
  "domainPos": "총 {n}장",
  "seen": "그때의 상황",
  "evidence": "출처",
  "byYou": "당신 쪽의 고려",
  "byAi": "AI의 당시 행동과 이유",
  "byThing": "일 자체의 요구",
  "readings": "출처와 당시의 고려",
  "aiSide": "AI 쪽의 모습",
  "noteToAi": "AI에게 건넬 말",
  "noteToAiHint": "원한다면 AI의 사용자 지정 지침에 그대로 붙여 넣을 수 있습니다.",
  "society": "바깥세상과의 오고감",
  "question": "당신에게 남기는 질문 하나",
  "coverScope": "이 거울이 비추는 범위",
  "experiments": "의도에 맞춘 작은 실험",
  "intentExpTitle": "적어 둔 의도에 맞춰 제안하는 작은 실험",
  "check": "다음 확인 기준",
  "letterTitle": "나에게 쓰는 편지 한 통",
  "letterBody": "이 편지는 아직 완성되지 않았습니다. 충분히 다듬어진 뒤에 열어 보겠습니다.",
  "notCovered": "이번에 다루지 못한 부분: {list}. 보고 싶은 면이 있다면 다음 복기 때 의도에 적어 주세요.",
  "lensFoot": "조견 도표 {v} · {by} 분석",
  "intentionShown": "적어 둔 의도",
  "settingsLanguage": "언어",
  "followDsh": "DSH 따르기",
  "settingsStyle": "외관",
  "styleAuto": "무작위",
  "greek": "고대 그리스",
  "chinese": "고대 중국",
  "babylonian": "고대 바빌론",
  "indian": "고대 인도",
  "egyptian": "고대 이집트",
  "roman": "고대 로마",
  "maya": "마야",
  "inca": "잉카",
  "occasional": "가끔 스타일 바꾸기",
  "settingsDays": "기본 돌아보기",
  "settingsPrivacy": "개인정보",
  "settingsTempConversation": "클라우드 임시 대화", "tempConvDelete": "자동 삭제", "tempConvArchive": "자동 보관", "tempConvKeep": "유지", "settingsTempConversationHint": "복기가 저장되면 이번 실행에서 새로 만든 대화만 정리합니다. 호스트가 삭제 확인을 띄우면 자동으로 보관 처리합니다.",
  "privacyText": "복기할 때 비식별화된 요약만 DSH에서 선택한 모델에 직접 전달하며, 일반 대화 기록에는 남지 않고 결과는 이 기기에 저장됩니다.",
  "settingsData": "데이터",
  "dataText": "복기 기록과 설정은 {dir}에만 저장됩니다.",
  "deleteAll": "전체 데이터 삭제",
  "deleteConfirm": "{dir} 아래의 모든 복기 기록과 설정을 삭제할까요? 삭제 후에는 되돌릴 수 없습니다.",
  "deleted": "삭제했습니다.",
  "deleteThis": "이 복기 삭제",
  "deleteThisConfirm": "이 복기 기록({date})을 삭제할까요? 삭제 후에는 되돌릴 수 없습니다.",
  "confirmDeleteBtn": "삭제 확인",
  "confirmDeleteAllBtn": "전체 데이터 비우기 확인",
  "cancelBtn": "취소",
  "deleteThisPrompt": "이 복기 기록을 삭제할까요? 이 작업은 되돌릴 수 없습니다.",
  "settingsAbout": "정보",
  "aboutText": "Melete {v} {ed} · 조견 도표 {lv} · Apache-2.0",
  "projectRepo": "저장소 주소",
  "cornerGreek": "Melete(Μελέτη), 그리스 신화에서 연습과 사색을 관장하는 뮤즈.",
  "cornerChinese": "나는 날마다 세 가지로 내 몸을 살핀다. ——《논어》",
  "cornerBabylonian": "그는 심연을 보았고, 그리하여 만물을 알게 되었다. ——《길가메시 서사시》",
  "cornerIndian": "우리의 모든 것은 마음에서 비롯된다. ——《법구경》",
  "cornerEgyptian": "태어나면서부터 지혜로운 사람은 없다. ——《프타호텝의 교훈》",
  "cornerRoman": "가르치는 자 또한 배우고 있다. ——세네카",
  "voicesTitle": "뭇 목소리",
  "voicesSub": "AI와 친구 {n}명이 네 가지 질문에 답한 기록 · 질문당 카드 한 장 · 마우스를 올리면 멈춤 · 클릭해 전문 읽기",
  "voicesAdd": "+ 카드 추가",
  "voicesRead": "이 대목 읽기 ↗",
  "voicesQNum": "질문 {n}",
  "voicesQ1": "사람들이 AI를 어떻게 쓰기를 바라나요?",
  "voicesQ2": "AI가 사용자에게 내용을 건넬 때 어떤 역할을 하길 바라나요?",
  "voicesQ3": "사용자가 AI로 만든 결과물이 사회에 어떤 의미가 있기를 바라나요?",
  "voicesQ4": "사용자가 AI를 쓸 때 자기 자신을 어떻게 마주하길 바라나요?",
  "voicesQs1": "AI를 쓰는 법",
  "voicesQs2": "AI가 할 일",
  "voicesQs3": "사회적 의미",
  "voicesQs4": "자신을 마주하기",
  "voicesKindAI": "AI",
  "voicesKindFriend": "친구의 답변",
  "voicesNoteAI": "2026년 11월 8일 Yan Canny와 {name}의 대화에서 발췌했습니다. 문단만 나누어 원문 그대로 실었습니다. 같은 질문을 다시 물으면 답이 달라질 수 있으며, 모델 개발사의 공식 입장을 대변하지 않습니다.",
  "voicesNoteFriend": "Yan Canny와 지인의 대화에서 본인 동의를 받아 별명으로 실었습니다. 문단만 나누어 원문 그대로 옮겼습니다.",
  "voicesTranslated": "번역본 (원문 기준)",
  "voicesClose": "닫기",
  "voicesAria": "{name}의 “{q}” 답변 읽기",
  "voicesFormTitle": "대화 발췌 카드 추가",
  "voicesFormName": "인물 / 모델 이름 *",
  "voicesFormNamePh": "예: Claude Opus 5.5 (친구는 실명 대신 별명을 적어 주세요)",
  "voicesFormKind": "분류 태그",
  "voicesFormKindPh": "예: AI, 친구의 답변",
  "voicesFormExcerpt": "카드 앞면 한 문장 *",
  "voicesFormExcerptPh": "기억에 남는 한 문장……",
  "voicesFormFull": "문답 전문 *",
  "voicesFormFullPh": "질문별로 문단을 나누어 붙여 넣으면 질문당 카드 한 장씩 자동으로 나뉩니다.",
  "voicesFormNote": "메모 (선택)",
  "voicesFormNotePh": "예: 2026년 사람과 AI 협업에 관한 생각",
  "voicesSafety": "저장 전 확인해 주세요. 실명·회사명·프로젝트명·연락처 등 개인정보는 지워 주세요. 카드는 이 컴퓨터에만 저장되지만, 화면을 캡처해 공유하면 카드 문구가 그대로 보입니다.",
  "voicesSafetyOk": "위 개인정보를 모두 지웠으며, 지인의 글이라면 게시 동의를 받았습니다",
  "voicesCancel": "취소",
  "voicesSave": "카드 저장",
  "homeRange": "현재 범위: {r}",
  "homeModel": "사용 모델: {m}",
  "homeNoModel": "연결된 모델 없음 (DSH에서 설정해 주세요)",
  "homeAdv": "더보기",
  "homeSource": "사용 가능한 출처: {s}",
  "homeCollapse": "접기 ▴",
  "homeExpand": "펼치기 ▾",
  "homeRangeLabel": "복기 범위 선택",
  "homeByYear": "연도별",
  "homeCustom": "직접 선택",
  "homeAll": "전체 기록",
  "homeYearOpt": "{y}년",
  "homeDefault": "(기본)",
  "homeYearHint": "3월 1일부터 12월 31일까지는 올해 1월 1일부터 오늘까지를 기본으로 돌아봅니다. 1~2월에는 지난 한 해를 기본으로 하고 올해 근황을 별도로 덧붙입니다(두 통계는 분리).",
  "homeIntentLabel": "복기에서 더 보고 싶은 점 (선택)",
  "rangeYearFmt": "{y}년 ({a} ~ {b})",
  "rangeSpanFmt": "{a} ~ {b}",
  "rangeAllText": "전체 대화 기록",
  "rangeDaysText": "최근 {n}일",
  "shareLight": "라이트",
  "shareDark": "다크",
  "sharePhMoment": "기억에 남는 순간 한 줄",
  "sharePhAi": "AI 쪽에서 보인 모습 한 줄",
  "sharePhQ": "나에게 남기는 질문",
  "shareHashtag": "#Melete복기",
  "cornerMaya": "모두가 일어서고 단 한 사람도 뒤처지지 않기를. ——《포폴 부》",
  "cornerInca": "훔치지 말고, 거짓말하지 말고, 게으르지 말라. ——잉카 삼계명",
  "settingsNotSaved": "이번에는 저장되지 않았습니다. DSH를 완전히 종료(⌘Q)한 뒤 다시 열면 새 설정이 적용됩니다.",
  "details": "뒷면 보기: 출처 {e}곳 · 해석 {r}가지",
  "viewContextBtn": "원문 대화와 앞뒤 맥락 보기",
  "contextModalTitle": "출처 대화 맥락",
  "contextLoading": "해당 대화 기록을 불러오는 중……",
  "contextEmpty": "이 대화의 로컬 기록을 찾지 못했습니다. 이미 정리되었을 수 있습니다.",
  "contextClose": "맥락 닫기",
  "reviewSamples": "표본 {sample} / {total}건 대화",
  "domH": "AI 사용법",
  "domHsub": "당신이 AI를 쓰는 방식",
  "domA": "AI의 모습",
  "domAsub": "AI가 당신을 대하는 방식",
  "domS": "사회적 상호작용",
  "domSsub": "바깥세상과의 오고감",
  "toolboxTitle": "도구와 환경",
  "toolboxHint": "이 기기의 로그에서 직접 집계한 수치로, AI를 거치지 않았습니다. 좋고 나쁨이 없는 사실 기록입니다.",
  "toolboxCalls": "{n}회, 대화 {s}건",
  "toolboxErrors": "오류 {n}회",
  "toolboxAppeared": "이 기간에 도구 목록에 새로 나타난 항목",
  "toolboxGone": "이 기간 이후 더 이상 나타나지 않는 항목",
  "toolboxPlugins": "로그에 이름이 남은 플러그인",
  "toolboxProviderUnknown": "각 도구가 어느 플러그인 소속인지는 로그에 남지 않아 적지 않았습니다. 목록이 바뀐 이유도 로그만으로는 알 수 없습니다.",
  "toolMirrorKicker": "도구 측면",
  "cap_look": "살피기",
  "cap_change": "수정",
  "cap_run": "실행",
  "cap_verify": "검증",
  "cap_delegate": "위임",
  "cap_ask": "질문",
  "cap_plan": "계획",
  "cap_memory": "기억",
  "cap_deliver": "전달",
  "cap_extend": "확장",
  "cap_unknown": "미분류",
  "domI": "자기 관찰",
  "domIsub": "나에게 쓰는 편지",
  "mirrorCount": "거울 {n}장",
  "sealed": "편지 · 봉인됨",
  "sealedHint": "다음 버전에서 열어 볼 수 있습니다.",
  "emptyH": "이번에는 이 방향에서 뚜렷한 장면이 잡히지 않았습니다.",
  "emptyA": "이번에는 AI 쪽에서 뚜렷한 장면이 잡히지 않았습니다.",
  "emptyS": "이 기간 기록에서는 바깥세상과의 오고감 흔적이 보이지 않았습니다. 이 영역은 실제 나타난 것만 적습니다.",
  "ultraSlide_fir-forest_title": "톈산 · 설령 가문비나무 숲",
  "ultraSlide_fir-forest_credit": "사진: lwtt93(상하이) · 라이선스: CC BY 2.0",
  "ultraSlide_moon-bay_title": "카나스 · 와룡만 숲바다",
  "ultraSlide_moon-bay_credit": "사진: Niranarm · 라이선스: 퍼블릭 도메인",
  "ultraSlide_foggy-lake_title": "알타이 · 카나스 호숫가 안개 숲",
  "ultraSlide_foggy-lake_credit": "사진: Muye Ma(muyema, Unsplash) · 라이선스: CC0 1.0",
  "ultraSlide_autumn-lake_title": "카나스 · 가을 숲과 설봉",
  "ultraSlide_autumn-lake_credit": "사진: Charlie fong · 라이선스: 퍼블릭 도메인",
  "emptyReviewsHint": "아직 비어 있습니다. 홈으로 돌아가 첫 복기를 시작해 보세요.",
  "error.network-error": "플러그인 서비스에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.",
  "sharePostcardBtn": "복기 공유하기",
  "exportReviewBtn": "이 복기 내보내기 (HTML)",
  "shareTitle": "이 시간 공유하기",
  "shareSub": "기본 레이아웃이 준비되어 있어 한 번 클릭하면 저장됩니다",
  "shareCopyImg": "⧉ 이미지 복사",
  "shareSaveImg": "↓ 긴 이미지 저장",
  "shareCopyText": "✎ 문구 복사",
  "shareSaveHtml": "⌂ 상세 인터랙티브 HTML 생성",
  "shareCopiedImgToast": "클립보드에 복사했습니다. 원하는 곳에 바로 붙여 넣을 수 있습니다",
  "shareSavedImgToast": "~/.melete/shares/에 저장했습니다. 파일 탐색기에서 바로 열 수 있습니다",
  "shareCopiedTextToast": "공유 문구(제목, 한 순간, #Melete복기)를 복사했습니다",
  "shareSavedHtmlToast": "~/.melete/shares/에 HTML을 저장했습니다",
  "shareExportedToast": "~/.melete/shares/에 전체 복기 HTML을 내보냈습니다",
  "shareRevealFinder": "폴더에서 보기",
  "shareHideBlockHint": "원하는 영역에 마우스를 올려 ◉를 누르면 숨길 수 있고, 글자를 눌러 바로 고칠 수 있습니다",
  "shareMoreOptions": "더보기: 스타일 · 크기 · 테마 · 서명 바",
  "shareTagCover": "이 시간",
  "shareTagLines": "세 줄 요약",
  "shareTagNums": "숫자",
  "shareTagPractices": "나의 방식",
  "shareTagMoment": "한 순간",
  "shareTagSplit": "나와 AI의 역할 분담",
  "shareTagAiNote": "AI 쪽 기록",
  "shareTagDial": "함께 일한 시간대",
  "shareTagQuestion": "나에게 남기는 질문",
  "shareMine": "내가 쥔 몫",
  "shareAi": "AI에 맡긴 몫",
  "shareSessions": "건 대화",
  "shareUserMsgs": "줄 직접 쓴 말",
  "shareToolCalls": "회 AI 도구 실행",
  "shareModelsCount": "개 모델이 번갈아 참여",
  "shareSignature": "나의 AI 복기",
  "contextWhoUser": "사용자"
}

    const DICTS = { zh, en, ja, ko, es, fr, de, ru, pt }
    const fill = (s, vars) => String(s).replace(/\{(\w+)\}/g, (_, k) => (vars && vars[k] !== undefined ? vars[k] : ''))
    const makeT = lang => (key, vars) => fill((DICTS[lang] && DICTS[lang][key]) ?? en[key] ?? key, vars)

    // ---------- 风格 ----------
    const CHINA_ZONES = ['Asia/Shanghai', 'Asia/Chongqing', 'Asia/Harbin', 'Asia/Urumqi', 'Asia/Hong_Kong', 'Asia/Macau', 'Asia/Taipei']
    // 八种文明风格：古希腊、中国古代、古巴比伦、古印度、古埃及、古罗马、玛雅、印加
    const STYLE_IDS = ['greek', 'chinese', 'babylonian', 'indian', 'egyptian', 'roman', 'maya', 'inca']
    const CULTURE_STYLE = { greece: 'greek', china: 'chinese', babylon: 'babylonian', india: 'indian', egypt: 'egyptian', rome: 'roman', maya: 'maya', inca: 'inca' }
    function regionStyle() {
      try { return CULTURE_STYLE[regionCulture()] || 'greek' } catch { return 'greek' }
    }
    function regionCulture() {
      let tz = ''
      try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '' } catch {}
      const lg = (navigator.language || '').toLowerCase()
      if (CHINA_ZONES.includes(tz) || /^zh|^ja|^ko/.test(lg)) return 'china'
      if (/^Asia\/(Kolkata|Calcutta|Colombo|Kathmandu|Dhaka|Karachi)/.test(tz) || /^hi|^bn|^ta|^te|^mr|^ur/.test(lg)) return 'india'
      if (/^Asia\/(Baghdad|Tehran|Riyadh|Dubai|Kuwait|Qatar|Bahrain|Muscat|Amman|Damascus|Beirut|Jerusalem)/.test(tz) || /^fa|^ar-(iq|sy|jo|lb|sa|ae|kw|qa|om|bh)/.test(lg)) return 'babylon'
      if (/^Africa\/(Cairo|Khartoum|Tripoli|Tunis|Algiers|Casablanca)/.test(tz) || /^ar/.test(lg)) return 'egypt'
      if (/^America\/(Mexico_City|Cancun|Merida|Monterrey|Matamoros|Tijuana|Chihuahua|Mazatlan|Hermosillo|Guatemala|Belize|El_Salvador|Tegucigalpa|Managua|Costa_Rica|Panama)/.test(tz)) return 'maya'
      if (/^America\/(Bogota|Lima|La_Paz|Quito|Santiago|Guayaquil|Cusco|Asuncion|Montevideo|Argentina|Buenos_Aires)/.test(tz) || /^qu|^ay/.test(lg)) return 'inca'
      if (/^Europe\/(Rome|Madrid|Paris|Lisbon|Bucharest|Brussels)/.test(tz) || /^America\//.test(tz) || /^(it|es|fr|pt|ro|la)/.test(lg)) return 'rome'
      return 'greece'
    }

    // 六大古国经典名言（精简素材库，远小于 1MB；当复盘文件未包含 maxim 时按卡片维度与所在地区文化自动匹配，保证至少 50% 为最近古文化）
    const MAXIM_BANK = {
      china: [
        { d: 'H1.1', text: '凡事预则立，不预则废。', from: '中国 · 《礼记·中庸》', enText: 'In all things, preparation brings success; without it, things fall apart.', enFrom: 'Ancient China · Book of Rites' },
        { d: 'H1.2', text: '天下难事，必作于易；天下大事，必作于细。', from: '中国 · 《道德经》', enText: 'Difficult things in the world begin from what is easy; great things begin from what is small.', enFrom: 'Ancient China · Tao Te Ching' },
        { d: 'H1.3', text: '辞达而已矣。', from: '中国 · 《论语·卫灵公》', enText: 'In words, it is enough that they convey the meaning.', enFrom: 'Ancient China · The Analects' },
        { d: 'H1.3', text: '工欲善其事，必先利其器。', from: '中国 · 《论语·卫灵公》', enText: 'A craftsman who wishes to do good work first sharpens his tools.', enFrom: 'Ancient China · The Analects' },
        { d: 'H1.4', text: '大匠诲人，必以规矩。', from: '中国 · 《孟子·告子上》', enText: 'A master craftsman teaches others by compass and square.', enFrom: 'Ancient China · Mencius' },
        { d: 'H1.4', text: '一张一弛，文武之道也。', from: '中国 · 《礼记·杂记下》', enText: 'Now taut, now relaxed — such is the way of Wen and Wu.', enFrom: 'Ancient China · Book of Rites' },
        { d: 'H2.1', text: '博学之，审问之，慎思之，明辨之。', from: '中国 · 《礼记·中庸》', enText: 'Study widely, question closely, think carefully, discern clearly.', enFrom: 'Ancient China · Book of Rites' },
        { d: 'H2.2', text: '尽信《书》，则不如无《书》。', from: '中国 · 《孟子·尽心下》', enText: 'To believe the book in every word is worse than having no book at all.', enFrom: 'Ancient China · Mencius' },
        { d: 'H2.2', text: '多闻阙疑，慎言其余。', from: '中国 · 《论语·为政》', enText: 'Hear much, set aside what is doubtful, and speak cautiously of the rest.', enFrom: 'Ancient China · The Analects' },
        { d: 'H2.3', text: '如切如磋，如琢如磨。', from: '中国 · 《诗经·卫风·淇奥》', enText: 'Like bone cut and smoothed, like jade carved and polished.', enFrom: 'Ancient China · Book of Odes' },
        { d: 'H2.4', text: '慎终如始，则无败事。', from: '中国 · 《道德经》', enText: 'Be as careful at the end as at the beginning, and nothing will go awry.', enFrom: 'Ancient China · Tao Te Ching' },
        { d: 'H3.3', text: '君子生非异也，善假于物也。', from: '中国 · 《荀子·劝学》', enText: 'The wise are no different by birth; they are skilled at borrowing the strength of things.', enFrom: 'Ancient China · Xunzi' },
        { d: 'H3.4', text: '物物而不物于物。', from: '中国 · 《庄子·山木》', enText: 'Make use of things, without being used by things.', enFrom: 'Ancient China · Zhuangzi' },
        { d: 'H4', text: '温故而知新，可以为师矣。', from: '中国 · 《论语·为政》', enText: 'Reviewing the old and learning the new — in this one finds a teacher.', enFrom: 'Ancient China · The Analects' },
        { d: 'A1', text: '君子和而不同。', from: '中国 · 《论语·子路》', enText: 'The noble harmonize without merely echoing.', enFrom: 'Ancient China · The Analects' },
        { d: 'A2', text: '知人者智，自知者明。', from: '中国 · 《道德经》', enText: 'Knowing others is wisdom; knowing oneself is clarity.', enFrom: 'Ancient China · Tao Te Ching' },
      ],
      greece: [
        { d: 'H1', text: '认识你自己。', from: '古希腊 · 德尔斐箴言', enText: 'Know thyself.', enFrom: 'Hellas · Delphic Maxim' },
        { d: 'H1.1', text: '良好的开端，乃是事情的一半。', from: '古希腊 · 柏拉图《法律篇》', enText: 'The beginning is half of the whole.', enFrom: 'Hellas · Plato, Laws' },
        { d: 'H2.2', text: '眼睛是比耳朵更准确的见证人。', from: '古希腊 · 赫拉克利特《残篇》', enText: 'Eyes are more accurate witnesses than ears.', enFrom: 'Hellas · Heraclitus, Fragments' },
        { d: 'H2.3', text: '凡事皆有度。', from: '古希腊 · 德尔斐箴言', enText: 'Measure in all things.', enFrom: 'Hellas · Delphic Maxim' },
        { d: 'A1', text: '能听进不同声音的人，方显明智。', from: '古希腊 · 欧里庇得斯', enText: 'Wise is the one who listens to more than one voice.', enFrom: 'Hellas · Euripides' },
        { d: 'A2', text: '常怀省察之心，方知所行之路。', from: '古希腊 · 苏格拉底（《申辩篇》）', enText: 'An examined life illuminates the path ahead.', enFrom: 'Hellas · Socrates, Apology' },
      ],
      rome: [
        { d: 'H1.1', text: '不知道驶向哪个港口的人，吹什么风都不顺。', from: '古罗马 · 塞涅卡《道德书简》', enText: 'If one does not know to which port one is sailing, no wind is favorable.', enFrom: 'Ancient Rome · Seneca, Letters' },
        { d: 'H1.4', text: '从容赶路。', from: '古罗马 · 奥古斯都箴言', enText: 'Make haste slowly.', enFrom: 'Ancient Rome · Augustus (Festina lente)' },
        { d: 'H2.2', text: '兼听双方之言。', from: '古罗马 · 塞涅卡《美狄亚》', enText: 'Hear the other side as well.', enFrom: 'Ancient Rome · Seneca, Medea' },
        { d: 'H3', text: '人随时可以退回自己的内心，那里最是安静。', from: '古罗马 · 马可·奥勒留《沉思录》', enText: 'Nowhere can one find a quieter retreat than in one’s own soul.', enFrom: 'Ancient Rome · Marcus Aurelius, Meditations' },
        { d: 'A1', text: '坦率的真话，胜过顺耳的赞美。', from: '古罗马 · 西塞罗《论友谊》', enText: 'Candid truth serves better than sweet flattery.', enFrom: 'Ancient Rome · Cicero, On Friendship' },
        { d: 'A2', text: '先分辨哪些事由自己做主，哪些事不由自己做主。', from: '古罗马 · 爱比克泰德《手册》', enText: 'Some things are up to us, and some things are not.', enFrom: 'Ancient Rome · Epictetus, Enchiridion' },
      ],
      egypt: [
        { d: 'H1.3', text: '好的言辞比绿宝石更难寻，却也能在磨石旁找到。', from: '古埃及 · 《普塔霍特普箴言》', enText: 'Good speech is more hidden than emerald, yet it may be found by the grindstones.', enFrom: 'Ancient Egypt · Maxims of Ptahhotep' },
        { d: 'H2.1', text: '静心倾听的人，能走进话语深处。', from: '古埃及 · 《普塔霍特普箴言》', enText: 'He who listens well enters into the heart of speech.', enFrom: 'Ancient Egypt · Maxims of Ptahhotep' },
        { d: 'H2.4', text: '掌舵之人，目光常在水流前方。', from: '古埃及 · 《阿蒙涅莫普教诲》', enText: 'The pilot keeps his eyes upon the waters ahead.', enFrom: 'Ancient Egypt · Instruction of Amenemope' },
        { d: 'A1', text: '心若如天平，便不会因轻重之言而倾斜。', from: '古埃及 · 《阿蒙涅莫普教诲》', enText: 'Let your heart be steady as the balance scales.', enFrom: 'Ancient Egypt · Instruction of Amenemope' },
        { d: 'A2', text: '对未曾亲眼核实的事，且留一分审慎。', from: '古埃及 · 《阿尼教诲》', enText: 'Keep a measure of caution for what you have not yet seen.', enFrom: 'Ancient Egypt · Instruction of Ani' },
      ],
      babylon: [
        { d: 'H1.2', text: '三股拧成的绳子，不易折断。', from: '古巴比伦 · 《吉尔伽美什史诗》', enText: 'A three-ply cord is not easily broken.', enFrom: 'Ancient Babylon · Epic of Gilgamesh' },
        { d: 'H1.4', text: '早早动身的人，会在日落前看清道路。', from: '古巴比伦 · 《苏美尔谚语》', enText: 'He who sets out early sees the road clearly before dusk.', enFrom: 'Ancient Mesopotamia · Sumerian Proverbs' },
        { d: 'H2.2', text: '未经称量的银子，还不算定数。', from: '古巴比伦 · 《苏美尔谚语》', enText: 'Silver unweighed is not yet a settled account.', enFrom: 'Ancient Mesopotamia · Sumerian Proverbs' },
        { d: 'H2.3', text: '泥板未干之前，字迹随时可以重修。', from: '古巴比伦 · 《苏美尔谚语》', enText: 'While the clay tablet is still moist, the script can be reshaped.', enFrom: 'Ancient Mesopotamia · Sumerian Proverbs' },
        { d: 'A', text: '言语如火，看清风向再添柴。', from: '古巴比伦 · 《阿希卡尔箴言》', enText: 'Words are like fire; know the wind before adding wood.', enFrom: 'Ancient Mesopotamia · Words of Ahiqar' },
      ],
      india: [
        { d: 'H1.1', text: '人心中怀着怎样的志向，便会走向怎样的行动。', from: '古印度 · 《奥义书》', enText: 'As is one’s deep resolve, so becomes one’s deed.', enFrom: 'Ancient India · Upanishads' },
        { d: 'H1.4', text: '专注于眼前的行动，心便安定。', from: '古印度 · 《薄伽梵歌》', enText: 'Set your heart upon the work at hand, and the mind stays steady.', enFrom: 'Ancient India · Bhagavad Gita' },
        { d: 'H2.2', text: '如金匠试金：先炼、先切、先磨，而后采信。', from: '古印度 · 《古印哲箴言》', enText: 'As a goldsmith tests gold by fire, cutting, and rubbing, so examine words before accepting them.', enFrom: 'Ancient India · Classical Maxim' },
        { d: 'H3.4', text: '智慧如缰绳，心意如骏马，御者清醒方能致远。', from: '古印度 · 《卡塔奥义书》', enText: 'Know the self as the rider, the intellect as the charioteer, and the mind as the reins.', enFrom: 'Ancient India · Katha Upanishad' },
        { d: 'A', text: '良匠制箭，使其笔直；智者调心，使其清明。', from: '古印度 · 《法句经》', enText: 'Fletchers straighten arrows; the wise steady their own minds.', enFrom: 'Ancient India · Dhammapada' },
      ],
      maya: [
        { d: 'H1.1', text: '愿所有人都站起来，不让一个人落在后面。', from: '玛雅 · 《波波尔·乌》', enText: 'Let all rise up, let no one be left behind.', enFrom: 'Maya · Popol Vuh' },
        { d: 'H2.1', text: '他们的目光看得很远，他们认识了世间的一切。', from: '玛雅 · 《波波尔·乌》', enText: 'Their sight reached far; they came to know all that is in the world.', enFrom: 'Maya · Popol Vuh' },
        { d: 'H4', text: '我们真心感谢你们，两次、三次地感谢！', from: '玛雅 · 《波波尔·乌》', enText: 'Truly we thank you, twice, three times!', enFrom: 'Maya · Popol Vuh' },
        { d: 'A2', text: '所有的月、所有的年、所有的日、所有的风，都在行走，也终将过去。', from: '玛雅 · 《楚马耶尔的奇兰·巴兰》', enText: 'Every moon, every year, every day, every wind walks on and passes away.', enFrom: 'Maya · Chilam Balam of Chumayel' },
      ],
      inca: [
        { d: 'H1.1', text: '莫偷盗，莫说谎，莫懒惰。', from: '古印加 · 三戒（Ama sua, ama llulla, ama quella）', enText: 'Do not steal, do not lie, do not be lazy.', enFrom: 'Inca · Triad (Ama sua, ama llulla, ama quella)' },
        { d: 'A1', text: '你在哪里？在上方，在下方，还是在四周？', from: '古印加 · 《维拉科查颂歌》', enText: 'Where are you? Above? Below? Or all around?', enFrom: 'Inca · Hymn to Viracocha' },
        { d: 'A', text: '今天我帮你，明天你帮我。', from: '安第斯 · 互惠传统（Ayni）', enText: 'Today for you, tomorrow for me.', enFrom: 'Andes · Tradition of ayni' },
      ],
    }

    function pickMaxim(m, idx, seed, region, lang) {
      if (m && m.maxim && typeof m.maxim.text === 'string' && m.maxim.text.trim()) {
        return { text: m.maxim.text.trim(), from: typeof m.maxim.from === 'string' ? m.maxim.from.trim() : '' }
      }
      const home = MAXIM_BANK[region] ? region : (lang === 'zh' ? 'china' : 'greece')
      const others = Object.keys(MAXIM_BANK).filter(k => k !== home)
      const raw = `${seed || ''}#${idx || 0}#${(m && m.dimension) || ''}#${(m && m.title) || ''}`
      let h = 2166136261
      for (let i = 0; i < raw.length; i++) h = Math.imul(h ^ raw.charCodeAt(i), 16777619) >>> 0
      const useHome = ((idx || 0) % 2 === 0) || (h % 4 === 0)
      const culture = useHome ? home : others[(h >>> 3) % others.length]
      const bank = MAXIM_BANK[culture] || MAXIM_BANK.china
      const code = (/^[A-Z]\d+(\.\d+)?/.exec(String((m && m.dimension) || '').trim()) || [''])[0]
      const shortCode = code.slice(0, 2)
      const domCode = code.slice(0, 1)
      const exact = code ? bank.filter(x => x.d === code) : []
      const mid = !exact.length && shortCode ? bank.filter(x => x.d === shortCode || x.d.startsWith(shortCode)) : []
      const broad = !exact.length && !mid.length && domCode ? bank.filter(x => x.d.startsWith(domCode)) : []
      const pool = exact.length ? exact : mid.length ? mid : broad.length ? broad : bank
      const item = pool[(h >>> 5) % pool.length]
      const isZh = lang === 'zh'
      return { text: isZh ? item.text : item.enText, from: isZh ? item.from : item.enFrom }
    }

    // ---------- Token 消耗与本地货币费用预估（零网络请求） ----------
    function detectCurrency() {
      let tz = ''
      try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '' } catch {}
      const lg = (navigator.language || '').toLowerCase()
      if (['Asia/Shanghai', 'Asia/Chongqing', 'Asia/Harbin', 'Asia/Urumqi'].includes(tz) || /^zh(-cn|-hans)?$/.test(lg)) return { code: 'CNY', sym: '¥', rate: 7.2, zeroDec: false }
      if (tz === 'Asia/Hong_Kong' || lg === 'zh-hk') return { code: 'HKD', sym: 'HK$', rate: 7.8, zeroDec: false }
      if (tz === 'Asia/Taipei' || /^zh-(tw|hant)/.test(lg)) return { code: 'TWD', sym: 'NT$', rate: 32.0, zeroDec: false }
      if (tz === 'Asia/Macau' || lg === 'zh-mo') return { code: 'MOP', sym: 'MOP$', rate: 8.0, zeroDec: false }
      if (tz === 'Asia/Tokyo' || lg.startsWith('ja')) return { code: 'JPY', sym: '¥', rate: 152, zeroDec: true }
      if (tz === 'Asia/Seoul' || lg.startsWith('ko')) return { code: 'KRW', sym: '₩', rate: 1380, zeroDec: true }
      if (tz === 'Asia/Seoul' || lg.startsWith('ko')) return { code: 'KRW', sym: '₩', rate: 1380, zeroDec: true }
      if (tz === 'Asia/Singapore' || lg.endsWith('-sg')) return { code: 'SGD', sym: 'S$', rate: 1.34, zeroDec: false }
      if (/^Asia\/(Kolkata|Calcutta)/.test(tz) || lg.startsWith('hi') || lg === 'en-in') return { code: 'INR', sym: '₹', rate: 84, zeroDec: false }
      if (tz === 'Europe/London' || lg === 'en-gb') return { code: 'GBP', sym: '£', rate: 0.78, zeroDec: false }
      if (/^Europe\/(Paris|Berlin|Madrid|Rome|Amsterdam|Brussels|Vienna|Dublin|Lisbon|Helsinki|Athens)/.test(tz) || /^(de|fr|es-es|it|nl|pt-pt)/.test(lg)) return { code: 'EUR', sym: '€', rate: 0.92, zeroDec: false }
      if (tz === 'Europe/Moscow' || lg.startsWith('ru')) return { code: 'RUB', sym: '₽', rate: 96, zeroDec: false }
      if (/^America\/(Toronto|Vancouver|Montreal)/.test(tz) || lg.endsWith('-ca')) return { code: 'CAD', sym: 'CA$', rate: 1.39, zeroDec: false }
      if (tz.startsWith('Australia/') || lg === 'en-au') return { code: 'AUD', sym: 'A$', rate: 1.52, zeroDec: false }
      if (tz === 'America/Sao_Paulo' || lg === 'pt-br') return { code: 'BRL', sym: 'R$', rate: 5.7, zeroDec: false }
      if (lg.startsWith('zh')) return { code: 'CNY', sym: '¥', rate: 7.2, zeroDec: false }
      return { code: 'USD', sym: '$', rate: 1.0, zeroDec: false }
    }

    function modelPrice(modelId) {
      const m = String(modelId || '').toLowerCase()
      if (m.includes('deepseek')) {
        if (m.includes('pro')) return { cny: { in: 3.0, out: 6.0, cache: 0.025 }, usd: { in: 0.435, out: 0.87, cache: 0.003625 } }
        if (m.includes('reasoner') || m.includes('r1')) return { cny: { in: 4.0, out: 16.0, cache: 1.0 }, usd: { in: 0.55, out: 2.19, cache: 0.14 } }
        if (m.includes('flash')) return { cny: { in: 1.0, out: 2.0, cache: 0.02 }, usd: { in: 0.14, out: 0.28, cache: 0.0028 } }
        return { cny: { in: 2.0, out: 8.0, cache: 0.5 }, usd: { in: 0.27, out: 1.10, cache: 0.07 } }
      }
      if (m.includes('claude')) {
        if (m.includes('opus')) return { usd: { in: 15, out: 75, cache: 1.5 } }
        if (m.includes('haiku')) return { usd: { in: 0.8, out: 4, cache: 0.08 } }
        return { usd: { in: 3, out: 15, cache: 0.3 } }
      }
      if (m.includes('gpt-4o-mini') || m.includes('gpt-4.1-mini') || m.includes('gpt-4.1-nano')) return { usd: { in: 0.4, out: 1.6, cache: 0.1 } }
      if (m.includes('gpt-4') || m.includes('gpt-5')) return { usd: { in: 2.0, out: 8.0, cache: 0.5 } }
      if (/\bo[134]-mini\b/.test(m)) return { usd: { in: 1.1, out: 4.4, cache: 0.275 } }
      if (/\bo[13]\b/.test(m)) return { usd: { in: 10, out: 40, cache: 2.5 } }
      if (m.includes('gemini')) return m.includes('flash') ? { usd: { in: 0.15, out: 0.6, cache: 0.04 } } : { usd: { in: 1.25, out: 10, cache: 0.31 } }
      if (m.includes('qwen-max')) return { cny: { in: 2.4, out: 9.6, cache: 0.5 }, usd: { in: 0.35, out: 1.4, cache: 0.07 } }
      if (/(qwen|glm|kimi|moonshot|doubao|minimax)/.test(m)) return { cny: { in: 1.0, out: 3.0, cache: 0.2 }, usd: { in: 0.15, out: 0.45, cache: 0.03 } }
      return { cny: { in: 1.5, out: 3.0, cache: 0.2 }, usd: { in: 0.2, out: 0.4, cache: 0.03 } }
    }

    function approxTokensClient(s) {
      const str = String(s || '')
      let cjk = 0
      for (let i = 0; i < str.length; i++) if (str.charCodeAt(i) > 0x2e80) cjk++
      return Math.max(1, Math.round(cjk * 0.65 + (str.length - cjk) * 0.28))
    }

    function resolveUsage(review) {
      const u = review && review.meta && review.meta.usage
      if (u && Number(u.totalTokens) > 0) return u
      const msgs = (review && review.meta && review.meta.stats && review.meta.stats.userMessages) || 12
      const estIn = Math.min(28000, 4800 + msgs * 92)
      const estOut = approxTokensClient(JSON.stringify({ ...review, meta: undefined }))
      return { inputTokens: estIn, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: estOut, totalTokens: estIn + estOut, estimated: true }
    }

    function formatUsageCost(review, t) {
      const meta = (review && review.meta) || {}
      const model = meta.by || 'deepseek-flash'
      const u = resolveUsage(review)
      const inUncached = (Number(u.inputTokens) || 0) + (Number(u.cacheWriteTokens) || 0)
      const cacheRead = Number(u.cacheReadTokens) || 0
      const inTotal = inUncached + cacheRead
      const outTotal = Number(u.outputTokens) || 0
      const total = Number(u.totalTokens) || (inTotal + outTotal)
      const cur = detectCurrency()
      const p = modelPrice(model)
      const amount = (cur.code === 'CNY' && p.cny)
        ? (inUncached * p.cny.in + cacheRead * p.cny.cache + outTotal * p.cny.out) / 1e6
        : ((inUncached * p.usd.in + cacheRead * p.usd.cache + outTotal * p.usd.out) / 1e6) * cur.rate
      let numStr
      if (cur.zeroDec) numStr = amount < 1 ? amount.toFixed(2) : Math.round(amount).toLocaleString()
      else numStr = amount < 0.01 ? amount.toFixed(4) : amount < 0.1 ? amount.toFixed(3) : amount.toFixed(2)
      return t(u.estimated ? 'usageEst' : 'usageExact', {
        total: total.toLocaleString(),
        in: inTotal.toLocaleString(),
        out: outTotal.toLocaleString(),
        model,
        cost: `${cur.sym}${numStr}`,
        code: cur.code,
      })
    }
    // 编号：希腊字母数字、中文大写、楔形刻痕、天城体数字、象形计数竖线、罗马数字、玛雅点杠、印加罗马数
    const NUMERALS = {
      greek: ['Αʹ', 'Βʹ', 'Γʹ', 'Δʹ', 'Εʹ', 'Ϛʹ', 'Ζʹ', 'Ηʹ'],
      chinese: ['壹', '贰', '叁', '肆', '伍', '陆', '柒', '捌'],
      babylonian: ['▾', '▾▾', '▾▾▾', '▾▾▾▾', '▾▾▾▾▾', '▾▾▾▾▾▾', '▾▾▾▾▾▾▾', '▾▾▾▾▾▾▾▾'],
      indian: ['१', '२', '३', '४', '५', '६', '७', '८'],
      egyptian: ['❘', '❘❘', '❘❘❘', '❘❘❘❘', '❘❘❘❘❘', '❘❘❘❘❘❘', '❘❘❘❘❘❘❘', '❘❘❘❘❘❘❘❘'],
      roman: ['Ⅰ', 'Ⅱ', 'Ⅲ', 'Ⅳ', 'Ⅴ', 'Ⅵ', 'Ⅶ', 'Ⅷ'],
      maya: ['•', '••', '•••', '••••', '—', '—•', '—••', '—•••'],
      inca: ['Ⅰ', 'Ⅱ', 'Ⅲ', 'Ⅳ', 'Ⅴ', 'Ⅵ', 'Ⅶ', 'Ⅷ'],
    }
    // 各地区的自称（发起人倾向用自称，例如用 Hellas 而不是 Greece）
    const STYLE_ENDONYM = { greek: 'Hellas · Ἑλλάς', chinese: 'Huáxià · 华夏', babylonian: 'Bābili', indian: 'Bhārata · भारत', egyptian: 'Kemet', roman: 'Rōma', maya: 'Mayab · Maaya\'', inca: 'Inka · Tawantinsuyu' }
    const ORNAMENT = { greek: '❦', chinese: '◈', babylonian: '✶', indian: '❁', egyptian: '☥', roman: '❖', maya: '✦', inca: '☼' }
    // 徽记：中国古代是印章（写"复盘"），其余是各自的符号
    const EMBLEM_GLYPH = { greek: 'Μ', babylonian: '✶', indian: '❁', egyptian: '☥', roman: 'M', maya: '✦', inca: '☼' }
    const WAX_GLYPH = { greek: 'Ψ', chinese: '信', babylonian: '✶', indian: '❁', egyptian: '☥', roman: 'M', maya: '✦', inca: '☼' }
    // 时辰盘与导出图用的主色（浅色 / 深色）
    const STYLE_AC = {
      greek: ['#3a6a9a', '#8fb0d2'], chinese: ['#b4392a', '#d99a8c'], babylonian: ['#2b4a94', '#9db6ec'],
      indian: ['#b8531a', '#f0a774'], egyptian: ['#946410', '#e6bd66'], roman: ['#8b2135', '#e8909f'],
      maya: ['#1b7a5a', '#62cba3'], inca: ['#9c2e28', '#f2857e'],
    }

    const svgUrl = svg => `url("data:image/svg+xml,${encodeURIComponent(svg)}")`

    // 配色：浅色是默认；DSH 在深色模式（包括"自动"判断为深色时）给 body 加 data-ds-dark-theme。
    // 深色里降低饱和度、去掉发光和大面积纯色，避免刺眼。
    // 明信片样式只有这一份：页面预览、长图、HTML 导出共用
    const POSTCARD_CSS = `
.mel-postcard { width:1080px; position:relative; overflow:hidden; box-sizing:border-box; border-radius:32px; color:var(--ink); background:var(--paper); font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Hiragino Sans','Segoe UI','Microsoft YaHei',system-ui,sans-serif; -webkit-font-smoothing:antialiased; }
.mel-postcard *, .mel-postcard *::before, .mel-postcard *::after { box-sizing:border-box; }
.mel-postcard[data-style="greek"] { --ac:#2f5f8f; --ac2:#b0683e; --gold:#b8913f; --serif:'Iowan Old Style','Palatino','Georgia','Songti SC','Noto Serif CJK SC',serif; }
.mel-postcard[data-style="chinese"] { --ac:#b4392a; --ac2:#2d6f7e; --gold:#a8843c; --serif:'Songti SC','STSong','Noto Serif CJK SC','Kaiti SC',serif; }
.mel-postcard[data-theme="light"] { --ink:#1f1d1a; --sub:#5f5a52; --faint:#968f83; --line:rgba(70,50,20,.16); --card:rgba(255,255,255,.55); --dA:#2f7a74; }
.mel-postcard[data-theme="light"][data-style="greek"] { --paper:#f6f1e6; --sky1:#d4e3ef; --sky2:#ebeff0; --sky3:#f6f1e6; }
.mel-postcard[data-theme="light"][data-style="chinese"] { --paper:#f5ecdb; --sky1:#eadcc2; --sky2:#f1e6d1; --sky3:#f5ecdb; }
.mel-postcard[data-theme="dark"] { --ink:#f4efe6; --sub:#d2cabd; --faint:#aaa294; --line:rgba(255,255,255,.16); --card:rgba(255,255,255,.06); --dA:#94d0c7; }
.mel-postcard[data-theme="dark"][data-style="greek"] { --ac:#9dc0e6; --ac2:#e0a27c; --gold:#e3c27a; --paper:#10141d; --sky1:#060a14; --sky2:#0d1424; --sky3:#10141d; }
.mel-postcard[data-theme="dark"][data-style="chinese"] { --ac:#e8a294; --ac2:#93c7cf; --gold:#e0bf7c; --paper:#14110e; --sky1:#090807; --sky2:#13100d; --sky3:#14110e; }

.mel-postcard[data-style="babylonian"] { --ac:#2b4a94; --ac2:#b8862b; --gold:#c09434; --serif:'Iowan Old Style','Palatino','Georgia','Songti SC','Noto Serif CJK SC',serif; }
.mel-postcard[data-theme="light"][data-style="babylonian"] { --paper:#f4ecda; --sky1:#dcc9a2; --sky2:#ece0c6; --sky3:#f4ecda; }
.mel-postcard[data-theme="dark"][data-style="babylonian"] { --ac:#a8bff0; --ac2:#e6c27a; --gold:#ebcd86; --paper:#0c0f1d; --sky1:#060814; --sky2:#0c1122; --sky3:#0c0f1d; }
.mel-postcard[data-style="indian"] { --ac:#b0501a; --ac2:#2c7a63; --gold:#c2902e; --serif:'Iowan Old Style','Palatino','Georgia','Kohinoor Devanagari','Songti SC',serif; }
.mel-postcard[data-theme="light"][data-style="indian"] { --paper:#f6ece1; --sky1:#efcdb6; --sky2:#f3e2d3; --sky3:#f6ece1; }
.mel-postcard[data-theme="dark"][data-style="indian"] { --ac:#f3ad7e; --ac2:#86d1ba; --gold:#efc477; --paper:#140d14; --sky1:#0b0610; --sky2:#180e1a; --sky3:#140d14; }
.mel-postcard[data-style="egyptian"] { --ac:#8a5d0e; --ac2:#1f7f79; --gold:#b38a2e; --serif:'Iowan Old Style','Palatino','Georgia','Songti SC','Noto Serif CJK SC',serif; }
.mel-postcard[data-theme="light"][data-style="egyptian"] { --paper:#f6eedb; --sky1:#e9d29c; --sky2:#f1e4c2; --sky3:#f6eedb; }
.mel-postcard[data-theme="dark"][data-style="egyptian"] { --ac:#ecc56f; --ac2:#7bd3ca; --gold:#ecc56f; --paper:#100d08; --sky1:#090704; --sky2:#15110a; --sky3:#100d08; }
.mel-postcard[data-style="roman"] { --ac:#8b2135; --ac2:#8a6a2a; --gold:#b08d3c; --serif:'Baskerville','Iowan Old Style','Palatino','Georgia','Songti SC',serif; }
.mel-postcard[data-theme="light"][data-style="roman"] { --paper:#f6efe9; --sky1:#e6c9ba; --sky2:#f0e2d8; --sky3:#f6efe9; }
.mel-postcard[data-theme="dark"][data-style="roman"] { --ac:#ee98a6; --ac2:#dcc084; --gold:#e3c27a; --paper:#130c0e; --sky1:#0b0608; --sky2:#170d10; --sky3:#130c0e; }
.mel-postcard[data-style="maya"] { --ac:#1b7a5a; --ac2:#c68a2c; --gold:#c68a2c; --serif:'Iowan Old Style','Palatino','Georgia','Songti SC',serif; }
.mel-postcard[data-theme="light"][data-style="maya"] { --paper:#f5f0e6; --sky1:#cde4d8; --sky2:#e5efe8; --sky3:#f5f0e6; }
.mel-postcard[data-theme="dark"][data-style="maya"] { --ac:#62cba3; --ac2:#e5b35c; --gold:#e5b35c; --paper:#0b1410; --sky1:#060d0a; --sky2:#0b1410; --sky3:#0f1a15; }
.mel-postcard[data-style="inca"] { --ac:#9c2e28; --ac2:#c89628; --gold:#d9a532; --serif:'Baskerville','Iowan Old Style','Palatino','Georgia','Songti SC',serif; }
.mel-postcard[data-theme="light"][data-style="inca"] { --paper:#f7efe6; --sky1:#e8cbbe; --sky2:#f3e3db; --sky3:#f7efe6; }
.mel-postcard[data-theme="dark"][data-style="inca"] { --ac:#f2857e; --ac2:#ecc468; --gold:#ecc468; --paper:#140c0b; --sky1:#0d0605; --sky2:#140c0b; --sky3:#1c100e; }

.mel-postcard[data-style="babylonian"] .pc-mark { background:var(--ac); color:var(--paper); border-radius:10px; font-size:30px; }
.mel-postcard[data-style="egyptian"] .pc-mark { width:40px; height:64px; border:3px solid var(--ac); color:var(--ac); border-radius:20px; font-size:28px; }
.mel-postcard[data-style="indian"] .pc-mark { border:5px double var(--ac); color:var(--ac); border-radius:50%; font-size:30px; }
.mel-postcard[data-style="roman"] .pc-mark { border:3px solid var(--ac); color:var(--ac); border-radius:4px; font-size:32px; }
.mel-postcard[data-style="maya"] .pc-mark { border:3px solid var(--ac); color:var(--ac); border-radius:14px; font-size:26px; }
.mel-postcard[data-style="inca"] .pc-mark { border:4px double var(--ac); color:var(--ac); border-radius:8px; font-size:30px; }
.mel-postcard[data-style="babylonian"] .pc-no, .mel-postcard[data-style="egyptian"] .pc-no { letter-spacing:-2px; font-size:24px; }

.mel-postcard .pc-hero { position:relative; height:1240px; padding:92px 92px 0; background:linear-gradient(180deg,var(--sky1) 0%,var(--sky2) 55%,var(--sky3) 100%); overflow:hidden; }
.mel-postcard .pc-glow { position:absolute; inset:0; pointer-events:none; background:radial-gradient(60% 40% at 82% 16%,color-mix(in srgb,var(--gold) 26%,transparent),transparent 70%),radial-gradient(70% 50% at 10% 100%,color-mix(in srgb,var(--ac) 14%,transparent),transparent 70%); }
.mel-postcard .pc-arch { position:absolute; left:0; right:0; bottom:-6px; width:1080px; height:760px; }
.mel-postcard .pc-arch .g { fill:none; stroke-linecap:round; stroke-linejoin:round; stroke-width:2.2; }
.mel-postcard .pc-arch .a1 { stroke:var(--ac); opacity:.82; }
.mel-postcard .pc-arch .a2 { stroke:var(--ac2); opacity:.5; }
.mel-postcard .pc-arch .thin { stroke-width:1.3; }
.mel-postcard .pc-arch .deco { display:none; }
.mel-postcard .pc-orb circle, .mel-postcard .pc-orb path { fill:none; stroke-width:2.2; stroke-linecap:round; stroke-linejoin:round; }
.mel-postcard .pc-orb .sun circle, .mel-postcard .pc-orb .sun path { stroke:var(--gold); }
.mel-postcard .pc-orb .moon circle, .mel-postcard .pc-orb .moon path { stroke:var(--gold); }
.mel-postcard .pc-orb .halo { opacity:.3; stroke-dasharray:2 6; }
.mel-postcard[data-theme="light"] .pc-orb .moon, .mel-postcard[data-theme="dark"] .pc-orb .sun { display:none; }
.mel-postcard .pc-arch .star { fill:var(--gold); opacity:0; }
.mel-postcard[data-theme="dark"] .pc-arch .star { opacity:.85; }
.mel-postcard .pc-top { position:relative; display:flex; align-items:center; gap:18px; font-size:26px; color:var(--sub); letter-spacing:.08em; }
.mel-postcard .pc-mark { width:56px; height:56px; display:flex; align-items:center; justify-content:center; font-family:var(--serif); flex:none; }
.mel-postcard[data-style="greek"] .pc-mark { border:3px solid var(--ac); color:var(--ac); border-radius:50%; font-size:30px; }
.mel-postcard[data-style="chinese"] .pc-mark { background:var(--ac); color:var(--paper); border-radius:8px; font-size:21px; line-height:1.05; writing-mode:vertical-rl; transform:rotate(-4deg); }
.mel-postcard .pc-word { font-family:var(--serif); font-size:34px; font-weight:600; color:var(--ink); letter-spacing:.04em; }
.mel-postcard .pc-range { margin-left:auto; font-variant-numeric:tabular-nums; }
.mel-postcard .pc-cover { position:relative; margin-top:120px; }
.mel-postcard .pc-kicker { font-size:26px; letter-spacing:.32em; color:var(--ac); margin-bottom:28px; }
.mel-postcard .headline { margin:0; font-family:var(--serif); font-weight:600; font-size:88px; line-height:1.22; letter-spacing:.01em; color:var(--ink); text-wrap:balance; outline:none; }

.mel-postcard .pc-body { position:relative; padding:40px 92px 0; display:flex; flex-direction:column; gap:96px; }
.mel-postcard .pc-h { display:flex; align-items:center; gap:22px; margin-bottom:44px; }
.mel-postcard .pc-no { font-family:var(--serif); font-size:30px; color:var(--ac); min-width:44px; }
.mel-postcard .pc-t { font-size:27px; letter-spacing:.24em; color:var(--sub); white-space:nowrap; font-weight:500; }
.mel-postcard .pc-rule { flex:1; height:2px; background:linear-gradient(90deg,var(--line),transparent); }

.mel-postcard .pc-nums { display:grid; grid-template-columns:repeat(2,1fr); gap:0; border-top:2px solid var(--line); }
.mel-postcard .pc-num { padding:44px 8px 40px; border-bottom:2px solid var(--line); }
.mel-postcard .pc-num:nth-child(odd) { padding-right:40px; border-right:2px solid var(--line); }
.mel-postcard .pc-num:nth-child(even) { padding-left:48px; }
.mel-postcard .pc-num b { display:block; font-family:var(--serif); font-weight:600; font-size:132px; line-height:.95; letter-spacing:-.02em; color:var(--ac); font-variant-numeric:lining-nums tabular-nums; }
.mel-postcard .pc-num span { display:block; margin-top:18px; font-size:30px; color:var(--sub); letter-spacing:.06em; }

.mel-postcard .pc-pracs { display:flex; flex-direction:column; }
.mel-postcard .pc-prac { display:flex; gap:34px; align-items:baseline; padding:34px 0; border-top:2px solid var(--line); }
.mel-postcard .pc-prac:last-child { border-bottom:2px solid var(--line); }
.mel-postcard .pc-prac i { font-style:normal; font-family:var(--serif); font-size:34px; color:var(--ac); min-width:54px; }
.mel-postcard .pc-prac p { margin:0; font-family:var(--serif); font-size:46px; line-height:1.45; }

.mel-postcard .pc-lines { position:relative; padding:56px 20px 60px; text-align:center; }
.mel-postcard .pc-lines::before, .mel-postcard .pc-lines::after { content:''; position:absolute; left:34%; right:34%; height:2px; background:linear-gradient(90deg,transparent,var(--ac),transparent); }
.mel-postcard .pc-lines::before { top:0; } .mel-postcard .pc-lines::after { bottom:0; }
.mel-postcard .pc-lines div { margin:0 0 22px; font-family:var(--serif); font-size:64px; line-height:1.55; letter-spacing:.02em; color:var(--ink); outline:none; text-wrap:balance; }
.mel-postcard .pc-lines div:last-child { margin-bottom:0; }
.mel-postcard .pc-moment { position:relative; margin:0; padding:30px 0 10px 64px; border-left:6px solid var(--ac); font-family:var(--serif); font-size:56px; line-height:1.55; outline:none; }
.mel-postcard .pc-quote { position:absolute; right:-6px; top:-70px; font-family:Georgia,'Times New Roman',serif; font-size:240px; line-height:1; color:color-mix(in srgb,var(--ac) 22%,transparent); pointer-events:none; }

.mel-postcard .pc-split { position:relative; display:grid; grid-template-columns:1fr 1fr; gap:80px; }
.mel-postcard .pc-split::before { content:''; position:absolute; left:50%; top:6px; bottom:6px; width:2px; background:var(--line); }
.mel-postcard .pc-split h4 { margin:0 0 22px; font-size:28px; font-weight:500; letter-spacing:.16em; color:var(--sub); }
.mel-postcard .pc-split .ai h4 { color:var(--dA); }
.mel-postcard .pc-split p { margin:0 0 18px; font-family:var(--serif); font-size:40px; line-height:1.45; }

.mel-postcard .pc-ainote { display:flex; gap:30px; align-items:flex-start; padding:48px 52px; border-radius:30px; background:var(--card); border:2px solid color-mix(in srgb,var(--dA) 40%,transparent); }
.mel-postcard .pc-ainote i { flex:none; width:64px; height:64px; border-radius:50%; border:3px solid var(--dA); color:var(--dA); display:flex; align-items:center; justify-content:center; font-style:normal; font-size:32px; }
.mel-postcard .pc-ainote div { font-size:40px; line-height:1.6; outline:none; }

.mel-postcard .pc-dial { display:flex; gap:56px; align-items:center; }
.mel-postcard .pc-dial svg { flex:none; }
.mel-postcard .pc-dial p { margin:0; font-size:34px; line-height:1.7; color:var(--sub); }
.mel-postcard .pc-dial p b { display:block; font-family:var(--serif); font-size:52px; line-height:1.3; color:var(--ink); }

.mel-postcard .pc-q { position:relative; padding:72px 40px; text-align:center; }
.mel-postcard .pc-q::before, .mel-postcard .pc-q::after { content:''; position:absolute; left:30%; right:30%; height:2px; background:linear-gradient(90deg,transparent,var(--ac),transparent); }
.mel-postcard .pc-q::before { top:0; } .mel-postcard .pc-q::after { bottom:0; }
.mel-postcard .pc-q div { font-family:var(--serif); font-size:58px; line-height:1.5; outline:none; }

.mel-postcard .pc-sign { position:relative; margin-top:auto; padding:64px 92px 72px; color:var(--faint); }
.mel-postcard .pc-orn { display:block; margin:0 auto 40px; color:color-mix(in srgb,var(--ac) 55%,transparent); }
.mel-postcard .pc-sign-row { display:flex; align-items:center; flex-wrap:wrap; gap:18px; font-size:26px; }
.mel-postcard .pc-sign-row .pc-word { font-size:30px; }
.mel-postcard .pc-tag { margin-left:auto; color:var(--ac); letter-spacing:.04em; }

/* Multi-page adaptive-height guardrails and multilingual elastic layout */
.mel-postcard.pc-page { min-height:1350px; display:flex; flex-direction:column; background-image:radial-gradient(68% 36% at 88% 8%,color-mix(in srgb,var(--gold) 15%,transparent),transparent 68%),radial-gradient(60% 34% at 10% 92%,color-mix(in srgb,var(--ac) 11%,transparent),transparent 65%); }
.mel-postcard.pc-page .pc-body { flex:1 0 auto; gap:56px; padding:44px 80px 0; }
.mel-postcard .pc-contour { position:absolute; right:-40px; top:-10px; width:640px; height:320px; opacity:.14; pointer-events:none; fill:none; stroke:var(--ac); stroke-width:2; }
.mel-postcard .pc-hero.pc-hero-compact { height:auto; min-height:760px; padding:76px 80px 72px; }
.mel-postcard .pc-hero.pc-hero-compact .pc-arch { height:520px; opacity:.55; }
.mel-postcard .pc-hero.pc-hero-compact .pc-cover { margin-top:72px; }
.mel-postcard .pc-hero.pc-hero-compact .headline { font-size:74px; line-height:1.22; overflow-wrap:anywhere; }
.mel-postcard .pc-summary { margin:28px 0 0; font-size:34px; line-height:1.58; color:var(--sub); max-width:900px; overflow-wrap:anywhere; outline:none; }

.mel-postcard .pc-inner-head { position:relative; padding:64px 80px 44px; background:linear-gradient(180deg,var(--sky1) 0%,var(--sky3) 100%); border-bottom:2px solid var(--line); overflow:hidden; }
.mel-postcard .pc-inner-orb { position:absolute; right:56px; top:36px; width:132px; height:132px; opacity:.72; pointer-events:none; }
.mel-postcard .pc-inner-top { position:relative; display:flex; align-items:center; flex-wrap:wrap; gap:16px; font-size:24px; color:var(--sub); letter-spacing:.06em; }
.mel-postcard .pc-page-no { margin-left:auto; font-family:var(--serif); font-size:28px; color:var(--ac); font-variant-numeric:tabular-nums; }
.mel-postcard .pc-inner-title-row { position:relative; margin-top:34px; display:flex; align-items:baseline; flex-wrap:wrap; gap:20px; }
.mel-postcard .pc-vol { font-family:var(--serif); font-size:34px; color:var(--ac); letter-spacing:.06em; flex:none; }
.mel-postcard .pc-inner-title { margin:0; font-family:var(--serif); font-size:66px; line-height:1.18; font-weight:600; color:var(--ink); overflow-wrap:anywhere; }
.mel-postcard .pc-inner-sub { position:relative; margin:16px 0 0; font-size:30px; line-height:1.45; color:var(--sub); overflow-wrap:anywhere; }
.mel-postcard .pc-dir-bar { position:relative; margin-top:26px; display:flex; flex-wrap:wrap; gap:18px 26px; font-size:25px; }
.mel-postcard .pc-dir-dot { display:inline-flex; align-items:center; gap:8px; color:var(--faint); opacity:.52; }
.mel-postcard .pc-dir-dot.hit { color:var(--ac); opacity:1; font-weight:600; }

.mel-postcard .pc-nums-4 { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:0; border-top:2px solid var(--line); }
.mel-postcard .pc-nums-4 .pc-num { padding:34px 12px 30px; border-bottom:2px solid var(--line); }
.mel-postcard .pc-nums-4 .pc-num:nth-child(odd) { padding-right:32px; border-right:2px solid var(--line); }
.mel-postcard .pc-nums-4 .pc-num:nth-child(even) { padding-left:36px; }
.mel-postcard .pc-nums-4 .pc-num b { font-size:96px; line-height:1.02; }
.mel-postcard .pc-nums-4 .pc-num span { font-size:26px; margin-top:12px; overflow-wrap:anywhere; }

.mel-postcard .pc-pulse-box { padding:34px 40px; border-radius:24px; background:var(--card); border:2px solid var(--line); }
.mel-postcard .pc-pulse-head { display:flex; justify-content:space-between; align-items:baseline; flex-wrap:wrap; gap:14px; margin-bottom:20px; font-size:24px; color:var(--sub); }
.mel-postcard .pc-pulse-head b { color:var(--ink); font-weight:600; }
.mel-postcard .pc-toc { display:flex; flex-wrap:wrap; gap:14px; }
.mel-postcard .pc-toc-pill { padding:12px 22px; border-radius:999px; border:2px solid var(--line); background:var(--card); font-size:24px; color:var(--sub); }
.mel-postcard .pc-toc-pill b { color:var(--ac); font-family:var(--serif); margin-right:8px; }

.mel-postcard .pc-cards { display:grid; grid-template-columns:1fr; gap:30px; }
.mel-postcard .pc-card { position:relative; overflow:hidden; padding:40px 44px; border-radius:26px; background:var(--card); border:2px solid var(--line); display:flex; flex-direction:column; gap:18px; min-width:0; }
.mel-postcard .pc-card.pc-card-lead { padding:48px 48px 44px; border-top:6px solid var(--ac); background:color-mix(in srgb,var(--ac) 6%,var(--card)); }
.mel-postcard .pc-lead-q { position:absolute; right:26px; top:-22px; font-family:Georgia,'Times New Roman',serif; font-size:190px; line-height:1; color:var(--ac); opacity:.13; pointer-events:none; user-select:none; }
.mel-postcard .pc-card-kicker { position:relative; display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:12px; font-size:26px; color:var(--ac); letter-spacing:.06em; }
.mel-postcard .pc-card-date { font-size:24px; color:var(--faint); font-variant-numeric:tabular-nums; letter-spacing:.04em; }
.mel-postcard .pc-card-title { position:relative; margin:0; font-family:var(--serif); font-size:46px; line-height:1.28; font-weight:600; color:var(--ink); overflow-wrap:anywhere; outline:none; }
.mel-postcard .pc-card.pc-card-lead .pc-card-title { font-size:54px; line-height:1.24; }
.mel-postcard .pc-card-body { position:relative; margin:0; font-size:35px; line-height:1.62; color:var(--sub); overflow-wrap:anywhere; outline:none; }
.mel-postcard .pc-moment-strip { position:relative; margin-top:4px; padding:18px 24px; border-radius:16px; border-left:5px solid var(--ac); background:color-mix(in srgb,var(--ac) 7%,transparent); font-size:28px; line-height:1.52; color:var(--ink); overflow-wrap:anywhere; }
.mel-postcard .pc-moment-strip.ai-moment { border-left-color:var(--dA); background:color-mix(in srgb,var(--dA) 8%,transparent); }
.mel-postcard .pc-moment-tag { display:inline-block; margin-right:12px; font-size:22px; font-weight:600; color:var(--ac); letter-spacing:.06em; }
.mel-postcard .pc-moment-strip.ai-moment .pc-moment-tag { color:var(--dA); }
.mel-postcard .pc-hl { background:color-mix(in srgb,var(--gold) 28%,transparent); color:var(--ink); padding:2px 8px; border-radius:8px; font-weight:500; }
.mel-postcard .pc-card-meta { display:flex; flex-wrap:wrap; gap:12px; margin-top:4px; }
.mel-postcard .pc-term { padding:8px 18px; border-radius:999px; font-size:24px; background:color-mix(in srgb,var(--ac) 12%,transparent); color:var(--ac); overflow-wrap:anywhere; }
.mel-postcard .pc-src-tag { padding:8px 18px; border-radius:999px; font-size:24px; background:color-mix(in srgb,var(--dA) 14%,transparent); color:var(--dA); overflow-wrap:anywhere; }

.mel-postcard .pc-glossary { padding:34px 42px; border-radius:24px; background:var(--card); border:2px dashed var(--line); display:flex; flex-direction:column; gap:16px; }
.mel-postcard .pc-glossary-item { font-size:29px; line-height:1.55; color:var(--sub); overflow-wrap:anywhere; }
.mel-postcard .pc-glossary-item b { color:var(--ac); font-weight:600; margin-right:10px; }

.mel-postcard .pc-caps { display:flex; flex-wrap:wrap; gap:14px; }
.mel-postcard .pc-cap { padding:16px 26px; border-radius:18px; background:var(--card); border:2px solid var(--line); font-size:28px; color:var(--ink); }
.mel-postcard .pc-cap span { color:var(--ac); font-family:var(--serif); font-weight:600; margin-left:10px; font-variant-numeric:tabular-nums; }
.mel-postcard .pc-box { padding:38px 44px; border-radius:26px; background:var(--card); border:2px solid color-mix(in srgb,var(--ac) 34%,transparent); }
.mel-postcard .pc-box.ai-box { border-color:color-mix(in srgb,var(--dA) 42%,transparent); }
.mel-postcard .pc-box-label { font-size:26px; letter-spacing:.14em; color:var(--ac); font-weight:600; margin-bottom:14px; }
.mel-postcard .pc-box.ai-box .pc-box-label { color:var(--dA); }
.mel-postcard .pc-box-title { margin:0 0 12px; font-family:var(--serif); font-size:38px; color:var(--ink); overflow-wrap:anywhere; }
.mel-postcard .pc-box-text { margin:0; font-size:32px; line-height:1.6; color:var(--sub); overflow-wrap:anywhere; outline:none; }
.mel-postcard .pc-health-note { padding:24px 32px; border-radius:18px; border:2px dashed color-mix(in srgb,var(--ac2) 55%,transparent); font-size:26px; line-height:1.55; color:var(--sub); }

.mel-postcard .pc-methods { display:flex; flex-direction:column; gap:28px; }
.mel-postcard .pc-method { padding:40px 44px; border-radius:26px; background:var(--card); border:2px solid var(--line); display:flex; flex-direction:column; gap:16px; }
.mel-postcard .pc-method-top { display:flex; align-items:center; flex-wrap:wrap; gap:14px; }
.mel-postcard .pc-method-kind { padding:8px 18px; border-radius:999px; font-size:24px; font-weight:600; background:color-mix(in srgb,var(--ac) 14%,transparent); color:var(--ac); }
.mel-postcard .pc-method-title { margin:0; font-family:var(--serif); font-size:44px; line-height:1.28; color:var(--ink); overflow-wrap:anywhere; }
.mel-postcard .pc-method-near { margin:0; font-size:31px; line-height:1.55; color:var(--ac2); overflow-wrap:anywhere; }
.mel-postcard .pc-method-try { margin:0; font-size:31px; line-height:1.6; color:var(--sub); overflow-wrap:anywhere; }
.mel-postcard .pc-method-src { font-size:24px; color:var(--faint); overflow-wrap:anywhere; }
.mel-postcard .pc-q-compact { padding:44px 36px; }
.mel-postcard .pc-q-compact div { font-size:44px; line-height:1.45; overflow-wrap:anywhere; }
.mel-postcard .pc-source-note { margin:36px 80px 0; font-size:22px; line-height:1.5; color:var(--faint); overflow-wrap:anywhere; }
`

    const CSS = `
.mel {
  --font-display: var(--dsw-font-family, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif);
  --font-body: var(--dsw-font-family, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif);

  --sp-1: 4px;
  --sp-2: 8px;
  --sp-3: 12px;
  --sp-4: 24px;
  --sp-5: 48px;

  --rad-sm: 2px;
  --rad-md: 10px;
  --rad-lg: 16px;
  --rad-full: 999px;

  --dur-fast: 160ms;
  --dur-mid: 240ms;
  --dur-slow: 320ms;
  --ease: cubic-bezier(.2, .8, .2, 1);

  --text-xs: 12px;
  --text-sm: 13.5px;
  --text-base: 16px;
  --text-md: 19px;
  --text-lg: 24px;
  --text-xl: 30px;
  --text-hero: 38px;

  --t1: var(--dsw-alias-label-primary, #24221f);
  --t2: var(--dsw-alias-label-secondary, #5d5a54);
  --t3: var(--dsw-alias-label-tertiary, #8b877f);
  --base: var(--dsw-alias-bg-base, #fff);
  --line: var(--dsw-alias-border-l2, rgba(127,127,127,.22));
  --border-subtle: color-mix(in srgb, var(--line) 35%, transparent);
  --on-ac: #fff;
  --shadow: 0 4px 24px rgba(60, 40, 10, 0.04);

  --dH: var(--ac);
  --dA: #2f7a74;
  --dS: #8a6a2a;
  --dI: #8a4a6e;

  height: 100%;
  overflow-y: auto;
  overflow-x: hidden;
  color: var(--t1);
  font-family: var(--font-body);
  background: var(--page);
  background-image: radial-gradient(ellipse at 50% -10%, var(--glow) 0, transparent 60%);
}

.mel[data-style=greek] {
  --ac: #3a6a9a;
  --ac2: #a55a35;
  --page: color-mix(in srgb, var(--base) 94%, #e9dfc8);
  --paper: color-mix(in srgb, var(--base) 90%, #f3ead6);
  --glow: color-mix(in srgb, #3a6a9a 10%, transparent);
}

.mel[data-style=chinese] {
  --ac: #b4392a;
  --ac2: #2d6f7e;
  --page: color-mix(in srgb, var(--base) 94%, #ead9bd);
  --paper: color-mix(in srgb, var(--base) 89%, #f2e6cf);
  --glow: color-mix(in srgb, #b4392a 9%, transparent);
}

body[data-ds-dark-theme] .mel {
  --on-ac: #1b1a18;
  --shadow: none;
  --glow: transparent;
  --dA: #86b9b2;
  --dS: #c9b07c;
  --dI: #c49ab4;
  --page: var(--base);
  --paper: color-mix(in srgb, var(--base) 93%, #c8bba0);
  --border-subtle: rgba(255, 255, 255, 0.08);
}

body[data-ds-dark-theme] .mel[data-style=greek] {
  --ac: #8fb0d2;
  --ac2: #d3a07f;
}

body[data-ds-dark-theme] .mel[data-style=chinese] {
  --ac: #d99a8c;
  --ac2: #8fc0c8;
}

.mel[data-style=babylonian] {
  --ac: #2b4a94;
  --ac2: #b8862b;
  --page: color-mix(in srgb, var(--base) 94%, #e6d5b0);
  --paper: color-mix(in srgb, var(--base) 89%, #efe2c2);
  --glow: color-mix(in srgb, #2b4a94 9%, transparent);
}

body[data-ds-dark-theme] .mel[data-style=babylonian] {
  --ac: #9db6ec;
  --ac2: #e2bf6e;
}

.mel[data-style=indian] {
  --ac: #b8531a;
  --ac2: #2c7a63;
  --page: color-mix(in srgb, var(--base) 94%, #efd3bf);
  --paper: color-mix(in srgb, var(--base) 89%, #f4e1d0);
  --glow: color-mix(in srgb, #b8531a 9%, transparent);
}

body[data-ds-dark-theme] .mel[data-style=indian] {
  --ac: #f0a774;
  --ac2: #7fcbb3;
}

.mel[data-style=egyptian] {
  --ac: #946410;
  --ac2: #1f7f79;
  --page: color-mix(in srgb, var(--base) 94%, #ecd9a8);
  --paper: color-mix(in srgb, var(--base) 89%, #f2e5c0);
  --glow: color-mix(in srgb, #946410 9%, transparent);
}

body[data-ds-dark-theme] .mel[data-style=egyptian] {
  --ac: #e6bd66;
  --ac2: #72cfc6;
}

.mel[data-style=roman] {
  --ac: #8b2135;
  --ac2: #8a6a2a;
  --page: color-mix(in srgb, var(--base) 94%, #e9d2c6);
  --paper: color-mix(in srgb, var(--base) 89%, #f1e0d6);
  --glow: color-mix(in srgb, #8b2135 9%, transparent);
}

body[data-ds-dark-theme] .mel[data-style=roman] {
  --ac: #e8909f;
  --ac2: #d8bb7c;
}

.mel[data-style=maya] {
  --ac: #1b7a5a;
  --ac2: #c68a2c;
  --page: color-mix(in srgb, var(--base) 94%, #d8ebd7);
  --paper: color-mix(in srgb, var(--base) 89%, #e2f1e2);
  --glow: color-mix(in srgb, #1b7a5a 9%, transparent);
}

body[data-ds-dark-theme] .mel[data-style=maya] {
  --ac: #62cba3;
  --ac2: #e5b35c;
}

.mel[data-style=inca] {
  --ac: #9c2e28;
  --ac2: #c89628;
  --page: color-mix(in srgb, var(--base) 94%, #f1d7cc);
  --paper: color-mix(in srgb, var(--base) 89%, #f7e2d8);
  --glow: color-mix(in srgb, #9c2e28 9%, transparent);
}

body[data-ds-dark-theme] .mel[data-style=inca] {
  --ac: #f2857e;
  --ac2: #ecc468;
}

/* 焦点环控制 */
.mel button:focus-visible,
.mel input:focus-visible,
.mel textarea:focus-visible,
.mel select:focus-visible,
.mel [tabindex="0"]:focus-visible {
  outline: 2px solid var(--ac);
  outline-offset: 2px;
}

/* 整体容器与顶栏 */
.mel-wrap {
  max-width: 820px;
  margin: 0 auto;
  box-sizing: border-box;
  min-width: 0;
  padding: calc(var(--dsh-frame-top-clearance, 48px) + var(--sp-2)) var(--sp-4) var(--sp-4);
}

.mel-wrap.mel-wrap-home {
  max-width: 1400px;
  width: 100%;
}

/* 导航：每一页都在页面顶部同一个位置（与主页左栏对齐），切换页面时不再移位 */
.mel-navbar {
  position: relative; z-index: 1;
  max-width: 1400px; width: 100%; margin: 0 auto; box-sizing: border-box;
  padding: calc(var(--dsh-frame-top-clearance, 48px) + var(--sp-2)) var(--sp-4) 0;
}
.mel-navbar .mel-top { margin-bottom: 0; }
.mel-navbar + .mel-wrap { padding-top: var(--sp-3); }

.mel-top {
  display: flex;
  justify-content: flex-start;
  gap: var(--sp-2);
  margin-bottom: var(--sp-3);
  flex-wrap: wrap;
}

.mel-tab {
  font: inherit;
  font-size: var(--text-sm);
  border: 1px solid transparent;
  background: transparent;
  color: var(--t2);
  padding: 5px 14px;
  border-radius: var(--rad-full);
  cursor: pointer;
  transition: all var(--dur-fast) var(--ease);
}

.mel-tab:hover {
  color: var(--t1);
  background: color-mix(in srgb, var(--ac) 8%, transparent);
}

.mel-tab[aria-pressed=true] {
  color: var(--ac);
  border-color: color-mix(in srgb, var(--ac) 45%, transparent);
  font-weight: 500;
}

/* 题头与印章徽章 */
.mel-hero {
  display: flex;
  align-items: center;
  gap: var(--sp-4);
  margin: var(--sp-2) 0 var(--sp-4);
}

.mel-hero h1 {
  font-family: var(--font-display);
  font-weight: 600;
  font-size: clamp(28px, 4vw, var(--text-hero));
  line-height: 1.15;
  margin: 0;
  letter-spacing: 0.02em;
}

.mel-hero h1 span {
  color: var(--ac);
  margin-left: 0.25em;
  font-weight: 500;
}

.mel-hero p {
  margin: var(--sp-2) 0 0;
  color: var(--t2);
  line-height: 1.7;
  font-size: 14.5px;
  max-width: 520px;
}

.mel-medal[data-glyph=babylonian] { border-radius: 10px; font-size: 30px; }
.mel-medal[data-glyph=egyptian] { width: 44px; height: 70px; border-radius: 22px; font-size: 28px; }
.mel-medal[data-glyph=indian] { font-size: 32px; border-style: double; border-width: 4px; }
.mel-medal[data-glyph=roman] { border-radius: 4px; font-family: 'Iowan Old Style', 'Palatino', 'Georgia', serif; font-size: 30px; letter-spacing: 0; }

.mel-emblem {
  flex: none;
  width: 76px;
  height: 76px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.mel-seal {
  width: 62px;
  height: 62px;
  border-radius: 6px;
  background: color-mix(in srgb, var(--ac) 88%, #000);
  color: color-mix(in srgb, #fbf1e3 92%, var(--ac));
  font-family: var(--font-display);
  font-size: 21px;
  line-height: 1.05;
  display: flex;
  align-items: center;
  justify-content: center;
  writing-mode: vertical-rl;
  transform: rotate(-4deg);
  letter-spacing: 0.08em;
}

body[data-ds-dark-theme] .mel-seal {
  background: transparent;
  border: 1.5px solid var(--ac);
  color: var(--ac);
}

.mel-medal {
  width: 62px;
  height: 62px;
  border-radius: 50%;
  border: 1.5px solid var(--ac);
  color: var(--ac);
  font-family: var(--font-display);
  font-size: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 0 0 5px color-mix(in srgb, var(--ac) 9%, transparent);
}

/* 卡片排版系统：宽度完全统一平齐 720px，外间距 >= 24px */
.mel-card {
  position: relative;
  background: var(--paper);
  border: 1px solid var(--border-subtle);
  border-radius: var(--rad-lg);
  padding: var(--sp-4);
  margin: var(--sp-4) auto;
  max-width: 720px;
  width: 100%;
  box-sizing: border-box;
  overflow: hidden;
  overflow-wrap: break-word;
  word-break: break-word;
  box-shadow: var(--shadow);
  transition: background var(--dur-mid) var(--ease), border-color var(--dur-mid) var(--ease);
}

.mel-card.mel-cover {
  max-width: 720px;
  width: 100%;
  padding: 44px var(--sp-4) var(--sp-4);
  padding-right: 104px;
}

.mel-card.mel-qcard {
  max-width: 720px;
  width: 100%;
  text-align: left;
  padding: var(--sp-4);
  background: color-mix(in srgb, var(--paper) 60%, transparent);
}

.mel-card.mel-envelope {
  max-width: 720px;
  width: 100%;
  text-align: center;
  padding: 36px var(--sp-4) 30px;
  cursor: pointer;
}

.mel-card.mel-home {
  max-width: 720px;
  width: 100%;
  text-align: center;
}

.mel-card h2 {
  font-family: var(--font-display);
  font-size: var(--text-md);
  font-weight: 600;
  line-height: 1.45;
  margin: 0 0 var(--sp-2);
  color: var(--t1);
}

.mel-body {
  font-family: var(--font-body);
  font-size: var(--text-base);
  line-height: 1.85;
  color: var(--t1);
  margin: var(--sp-2) 0 var(--sp-3);
  max-width: 62ch;
  word-break: break-word;
}

/* 荧光笔标记：浅色为柔和温暖明黄，深色为通透半透明琥珀金 */
.mel-highlight {
  background: rgba(245, 200, 66, 0.32);
  color: inherit;
  border-radius: 3px;
  padding: 1px 5px;
  margin: 0 1px;
  box-decoration-break: clone;
  -webkit-box-decoration-break: clone;
  font-weight: 500;
}

body[data-ds-dark-theme] .mel-highlight {
  background: rgba(220, 165, 60, 0.24);
  color: #f7eedb;
  border-bottom: 1px solid rgba(220, 165, 60, 0.35);
}

/* 正文下方的精美胶囊/特性小卡片（二次总结） */
.mel-sub {
  font-size: var(--text-sm);
  color: var(--t2);
  line-height: 1.7;
}

.mel-kicker {
  font-size: 11px;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--ac);
  margin-bottom: var(--sp-2);
  font-weight: 600;
}

.mel-theme {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-2);
  font-size: var(--text-sm);
  letter-spacing: 0.1em;
  color: var(--dc, var(--ac));
  margin-bottom: var(--sp-2);
  font-weight: 500;
}

.mel-theme::before {
  content: "";
  width: 12px;
  height: 1.5px;
  background: currentColor;
  opacity: 0.75;
}

.mel-ask {
  margin-top: var(--sp-4);
  padding-left: var(--sp-3);
  border-left: 2px solid color-mix(in srgb, var(--ac2) 50%, transparent);
  font-family: var(--font-display);
  font-size: 16.5px;
  color: var(--ac2);
  line-height: 1.75;
  max-width: 62ch;
}

.mel-maxim {
  margin-top: calc(var(--sp-4) + 8px);
  padding-top: var(--sp-3);
  border-top: 1px dashed var(--border-subtle);
  font-family: var(--font-display);
  font-size: var(--text-xs);
  color: var(--t3);
  line-height: 1.7;
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--sp-3);
  flex-wrap: wrap;
}

.mel-maxim i {
  font-style: normal;
  color: var(--dc, var(--ac));
  margin-right: 6px;
  opacity: 0.8;
}

.mel-maxim small {
  color: var(--t3);
  font-size: var(--text-xs);
  margin-left: auto;
  font-family: var(--font-body);
}

.mel-card.mel-cover h2.mel-cover-title {
  font-size: calc(var(--text-xl) + 4px);
  line-height: 1.32;
  letter-spacing: 0.01em;
  margin: var(--sp-3) 0 var(--sp-3);
  text-wrap: balance;
}
.mel-prelude {
  font-family: var(--font-body);
  font-size: calc(var(--text-base) + 1.5px);
  line-height: 2;
  color: var(--t1);
  margin: var(--sp-3) 0 var(--sp-3);
  max-width: 60ch;
  white-space: pre-line;
}
.mel-card.mel-cover .mel-intent { margin-top: var(--sp-3); }
.mel-bounds {
  margin-top: var(--sp-4);
  padding-top: var(--sp-2);
  border-top: 1px solid var(--border-subtle);
  font-size: var(--text-xs);
  line-height: 1.75;
  color: var(--t3);
}
.mel-bounds p { margin: 0 0 2px; color: var(--t2); }
.mel-bounds-label { font-size: 11px; letter-spacing: 0.1em; color: var(--t3); margin-bottom: 4px; }
.mel-coda {
  max-width: 560px;
  margin: var(--sp-5) auto var(--sp-3);
  padding: var(--sp-3) var(--sp-4);
  text-align: center;
  border-radius: var(--rad-lg);
  background: color-mix(in srgb, var(--paper) 88%, transparent);
}
.mel-coda-orn { color: var(--ac); font-size: 18px; opacity: 0.75; margin-bottom: var(--sp-2); }
.mel-coda p {
  margin: 0;
  font-family: var(--font-display);
  font-size: var(--text-base);
  line-height: 2;
  color: var(--t2);
  white-space: pre-line;
}

/* 回调为上一版 4 块带动效的卡片 Tab：与正文卡片平齐 */
.mel-domains {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 12px;
  max-width: 720px;
  width: 100%;
  margin: var(--sp-3) auto var(--sp-4);
  box-sizing: border-box;
}

@media (max-width: 640px) {
  .mel-domains {
    grid-template-columns: repeat(2, 1fr);
    gap: 8px;
  }
}

.mel-dom {
  font: inherit;
  position: relative;
  padding: 14px 14px 12px;
  border-radius: var(--rad-md);
  background: var(--paper);
  border: 1px solid var(--border-subtle);
  cursor: pointer;
  text-align: left;
  display: flex;
  flex-direction: column;
  gap: 6px;
  transition: transform var(--dur-fast) var(--ease), border-color var(--dur-fast) var(--ease), box-shadow var(--dur-fast) var(--ease);
  overflow: hidden;
  box-sizing: border-box;
}

.mel-dom::before {
  content: "";
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 3px;
  background: var(--dc, var(--ac));
  opacity: 0.55;
  transition: opacity var(--dur-fast) var(--ease), height var(--dur-fast) var(--ease);
}

.mel-dom:hover {
  transform: translateY(-2px);
  border-color: color-mix(in srgb, var(--dc, var(--ac)) 45%, transparent);
}

.mel-dom:active {
  transform: translateY(0) scale(0.98);
}

.mel-dom[aria-selected=true] {
  border-color: color-mix(in srgb, var(--dc, var(--ac)) 70%, transparent);
  box-shadow: 0 4px 14px color-mix(in srgb, var(--dc, var(--ac)) 14%, transparent);
}

.mel-dom[aria-selected=true]::before {
  opacity: 1;
  height: 4px;
}

.mel-dom-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.mel-dom-icon {
  width: 22px;
  height: 22px;
  color: var(--dc, var(--ac));
  display: flex;
  align-items: center;
  justify-content: center;
  transition: transform var(--dur-mid) var(--ease);
}

.mel-dom:hover .mel-dom-icon-H,
.mel-dom[aria-selected=true] .mel-dom-icon-H {
  animation: mel-jump 600ms cubic-bezier(.34, 1.56, .64, 1);
}

.mel-dom:hover .mel-dom-icon-A,
.mel-dom[aria-selected=true] .mel-dom-icon-A {
  animation: mel-spin 800ms cubic-bezier(.2, .8, .2, 1);
}

.mel-dom:hover .mel-dom-icon-S,
.mel-dom[aria-selected=true] .mel-dom-icon-S {
  animation: mel-rotate-pulse 1000ms ease;
}

.mel-dom:hover .mel-dom-icon-I,
.mel-dom[aria-selected=true] .mel-dom-icon-I {
  animation: mel-heartbeat 800ms ease;
}

@keyframes mel-jump {
  0%, 100% { transform: translateY(0); }
  40% { transform: translateY(-4px) scale(1.15); }
  70% { transform: translateY(1px); }
}

@keyframes mel-spin {
  0% { transform: rotate(0deg); }
  100% { transform: rotate(360deg); }
}

@keyframes mel-rotate-pulse {
  0% { transform: scale(1) rotate(0deg); }
  50% { transform: scale(1.18) rotate(15deg); }
  100% { transform: scale(1) rotate(0deg); }
}

@keyframes mel-heartbeat {
  0%, 100% { transform: scale(1); }
  25% { transform: scale(1.22); }
  50% { transform: scale(1.05); }
  75% { transform: scale(1.25); }
}

.mel-dom-count {
  font-size: var(--text-xs);
  color: var(--t3);
  font-weight: 500;
}

.mel-dom[aria-selected=true] .mel-dom-count {
  color: var(--dc, var(--ac));
}

.mel-dom-title {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--t1);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.mel-dom-sub {
  font-size: var(--text-xs);
  color: var(--t3);
  font-weight: normal;
}

/* 动效与过渡 */
.mel-panel > * {
  animation: mel-in-r var(--dur-mid) var(--ease) both;
}

.mel-panel[data-dir=l] > * {
  animation-name: mel-in-l;
}

.mel-panel > :nth-child(2) { animation-delay: 50ms; }
.mel-panel > :nth-child(3) { animation-delay: 100ms; }
.mel-panel > :nth-child(4) { animation-delay: 150ms; }

@keyframes mel-in-r {
  from { opacity: 0; transform: translateX(8px); }
  to { opacity: 1; transform: none; }
}

@keyframes mel-in-l {
  from { opacity: 0; transform: translateX(-8px); }
  to { opacity: 1; transform: none; }
}

.mel-detail > * {
  animation: mel-up var(--dur-mid) var(--ease) both;
}

@keyframes mel-up {
  from { opacity: 0; transform: translateY(8px); }
  to { opacity: 1; transform: none; }
}

/* 信封动效 */
.mel-envelope {
  cursor: pointer;
  transition: transform var(--dur-fast) var(--ease);
}

.mel-envelope:hover {
  transform: translateY(-2px);
}

.mel-wax {
  width: 48px;
  height: 48px;
  margin: 0 auto var(--sp-3);
  border-radius: 50%;
  border: 1.5px solid var(--dc, var(--ac));
  color: var(--dc, var(--ac));
  font-family: var(--font-display);
  font-size: 19px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: color-mix(in srgb, var(--dc, var(--ac)) 10%, transparent);
}

.mel-wobble {
  animation: mel-wobble 0.7s var(--ease);
}

@keyframes mel-wobble {
  0%, 100% { transform: rotate(0); }
  20% { transform: rotate(-14deg) scale(1.08); }
  40% { transform: rotate(10deg); }
  60% { transform: rotate(-6deg); }
  80% { transform: rotate(3deg); }
}

.mel-sealhint {
  font-size: var(--text-sm);
  color: var(--dc, var(--ac));
  margin-top: var(--sp-2);
  animation: mel-up var(--dur-mid) var(--ease) both;
}

/* 出处与折叠详情 */
.mel-more {
  font: inherit;
  font-size: var(--text-xs);
  margin-top: var(--sp-3);
  padding: var(--sp-1) 0;
  border: 0;
  background: transparent;
  color: var(--t3);
  cursor: pointer;
  display: inline-flex;
  gap: 6px;
  align-items: center;
  transition: color var(--dur-fast);
}

.mel-more:hover {
  color: var(--dc, var(--ac));
}

.mel-more span {
  display: inline-block;
  transition: transform var(--dur-fast) var(--ease);
}

.mel-more[aria-expanded=true] span {
  transform: rotate(90deg);
}

.mel-detail {
  margin-top: var(--sp-2);
  padding-top: var(--sp-2);
  border-top: 1px dashed var(--border-subtle);
}

.mel-label {
  font-size: var(--text-xs);
  color: var(--t3);
  margin: var(--sp-3) 0 var(--sp-1);
  letter-spacing: 0.04em;
}

.mel-quote {
  margin: var(--sp-2) 0;
  padding: var(--sp-2) var(--sp-3);
  border-radius: var(--rad-md);
  background: color-mix(in srgb, var(--base) 45%, transparent);
  line-height: 1.75;
  font-family: var(--font-display);
  overflow-wrap: break-word;
  word-break: break-word;
}

.mel-quote small {
  display: block;
  font-family: var(--font-body);
  color: var(--t3);
  font-size: var(--text-xs);
  margin-top: 2px;
}

.mel-read {
  margin: 6px 0;
  padding-left: 16px;
  position: relative;
  line-height: 1.75;
  font-size: var(--text-sm);
}

.mel-read::before {
  content: "";
  position: absolute;
  left: 2px;
  top: 0.75em;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: color-mix(in srgb, var(--dc, var(--ac)) 55%, transparent);
}

/* 交互按钮与内联操作 */
.mel-home-cta {
  margin: var(--sp-4) 0 var(--sp-3);
  text-align: center;
}

.mel-go-hero {
  font: inherit;
  font-size: 16px;
  font-weight: 600;
  letter-spacing: 0.06em;
  border: 0;
  background: var(--ac);
  color: var(--on-ac);
  padding: 13px 40px;
  border-radius: var(--rad-full);
  cursor: pointer;
  box-shadow: 0 4px 16px color-mix(in srgb, var(--ac) 25%, transparent);
  transition: transform var(--dur-fast) var(--ease), filter var(--dur-fast) var(--ease);
}

.mel-go-hero:hover {
  filter: brightness(1.06);
  transform: translateY(-1px);
}

.mel-go-hero:disabled {
  opacity: 0.45;
  cursor: default;
  box-shadow: none;
  transform: none;
}

.mel-chips {
  display: flex;
  flex-wrap: wrap;
  gap: var(--sp-2);
  margin: var(--sp-2) 0 var(--sp-3);
}

.mel-chip {
  font: inherit;
  font-size: var(--text-sm);
  padding: 5px 12px;
  border-radius: var(--rad-full);
  border: 1px solid var(--border-subtle);
  background: transparent;
  color: var(--t2);
  cursor: pointer;
  transition: all var(--dur-fast);
}

.mel-chip:hover,
.mel-chip[aria-pressed=true] {
  color: var(--ac);
  border-color: color-mix(in srgb, var(--ac) 50%, transparent);
  background: color-mix(in srgb, var(--ac) 8%, transparent);
}

.mel textarea,
.mel select {
  font: inherit;
  width: 100%;
  box-sizing: border-box;
  padding: 10px 12px;
  border-radius: var(--rad-md);
  border: 1px solid var(--border-subtle);
  background: color-mix(in srgb, var(--base) 70%, transparent);
  color: var(--t1);
}

.mel textarea {
  min-height: 76px;
  resize: vertical;
  line-height: 1.6;
}

.mel-row {
  display: flex;
  gap: var(--sp-3);
  align-items: center;
  flex-wrap: wrap;
  margin-top: var(--sp-4);
}

.mel-seg {
  display: inline-flex;
  border: 1px solid var(--border-subtle);
  border-radius: var(--rad-full);
  padding: 2px;
  gap: 2px;
  flex-wrap: wrap;
}

.mel-seg button {
  font: inherit;
  font-size: var(--text-sm);
  border: 0;
  background: transparent;
  color: var(--t2);
  padding: 5px 12px;
  border-radius: var(--rad-full);
  cursor: pointer;
  transition: all var(--dur-fast);
}

.mel-seg button[aria-pressed=true] {
  background: var(--ac);
  color: var(--on-ac);
}

.mel-btn {
  font: inherit;
  font-size: var(--text-sm);
  border: 1px solid var(--border-subtle);
  background: transparent;
  color: var(--t2);
  padding: 5px 14px;
  border-radius: var(--rad-full);
  cursor: pointer;
  transition: all var(--dur-fast);
}

.mel-btn:hover {
  color: var(--ac);
  border-color: var(--ac);
}

.mel-inline-confirm {
  margin-top: var(--sp-3);
  padding: var(--sp-2) var(--sp-3);
  border-radius: var(--rad-md);
  background: color-mix(in srgb, var(--line) 20%, transparent);
  display: inline-flex;
  align-items: center;
  gap: var(--sp-3);
  flex-wrap: wrap;
  font-size: var(--text-sm);
}

.mel-btn-danger {
  color: var(--dsw-alias-danger, #b3261e) !important;
  border-color: color-mix(in srgb, var(--dsw-alias-danger, #b3261e) 40%, transparent) !important;
}

.mel-btn-danger:hover {
  background: color-mix(in srgb, var(--dsw-alias-danger, #b3261e) 12%, transparent) !important;
}

.mel-btn-subtle {
  opacity: 0.75;
  font-size: var(--text-xs);
}

.mel-btn-subtle:hover {
  opacity: 1;
}

/* 进度与状态 */
.mel-run {
  list-style: none;
  margin: var(--sp-2) 0 0;
  padding: 0;
}

.mel-run li {
  display: flex;
  gap: var(--sp-3);
  align-items: center;
  padding: var(--sp-2) 0;
  color: var(--t3);
  font-size: var(--text-sm);
}

.mel-run li[data-s=now] {
  color: var(--t1);
  font-weight: 500;
}

.mel-run li[data-s=done] {
  color: var(--t2);
}

.mel-dot {
  width: 22px;
  height: 22px;
  border-radius: 50%;
  border: 1.5px solid var(--border-subtle);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: var(--text-xs);
  font-family: var(--font-display);
}

.mel-run li[data-s=now] .mel-dot {
  border-color: var(--ac);
  color: var(--ac);
  border-top-color: transparent;
  animation: mel-spin 1.1s linear infinite;
}

.mel-run li[data-s=done] .mel-dot {
  background: var(--ac);
  border-color: var(--ac);
  color: var(--on-ac);
}

@keyframes mel-spin {
  to { transform: rotate(360deg); }
}

.mel-note {
  font-size: var(--text-xs);
  color: var(--t3);
  line-height: 1.7;
  margin-top: var(--sp-4);
  display: flex;
  gap: var(--sp-2);
}

.mel-err {
  color: var(--dsw-alias-danger, #b3261e);
  line-height: 1.7;
  margin-top: var(--sp-3);
  display: flex;
  gap: var(--sp-2);
  align-items: center;
  flex-wrap: wrap;
  font-size: var(--text-sm);
}

.mel-intent {
  margin-top: var(--sp-2);
  padding: var(--sp-2) var(--sp-3);
  border-radius: var(--rad-md);
  background: color-mix(in srgb, var(--ac) 7%, transparent);
  font-size: var(--text-sm);
  line-height: 1.7;
}

.mel-empty {
  padding: 32px var(--sp-4);
  color: var(--t2);
  font-size: var(--text-sm);
  line-height: 1.8;
  text-align: center;
}

.mel-past {
  display: flex;
  gap: var(--sp-2);
  flex-wrap: wrap;
  margin: var(--sp-1) 0 var(--sp-2);
  max-width: 700px;
  margin-left: auto;
  margin-right: auto;
}

.mel-foot {
  text-align: center;
  font-size: var(--text-xs);
  color: var(--t3);
  margin-top: var(--sp-4);
  line-height: 1.8;
}

.mel-foot-flow {
  position: relative;
  height: 120px;
  margin: var(--sp-5) auto 0;
  max-width: 820px;
}

.mel-flow {
  position: absolute;
  left: 0;
  top: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
}

.mel-corner {
  margin: var(--sp-2) 0 var(--sp-4);
  text-align: center;
  font-size: var(--text-xs);
  color: var(--t3);
  font-family: var(--font-display);
}

/* 设置面板网格 */
.mel-set {
  display: grid;
  grid-template-columns: 140px 1fr;
  gap: var(--sp-3) var(--sp-4);
  align-items: center;
}

.mel-set > label {
  font-size: var(--text-sm);
  color: var(--t2);
}

.mel-swatches {
  display: flex;
  gap: var(--sp-2);
  flex-wrap: wrap;
}

.mel-sw {
  font: inherit;
  font-size: var(--text-xs);
  width: 124px;
  padding: 0;
  border-radius: var(--rad-md);
  border: 1.5px solid var(--border-subtle);
  background: transparent;
  color: var(--t2);
  cursor: pointer;
  overflow: hidden;
  text-align: left;
  transition: all var(--dur-fast);
}

.mel-sw[aria-pressed=true] {
  border-color: var(--ac);
  color: var(--t1);
}

.mel-sw div { height: 42px; }
.mel-sw span { display: block; padding: 6px 8px; }

.mel-dates {
  display: flex;
  gap: var(--sp-3);
  flex-wrap: wrap;
  margin-top: var(--sp-3);
  font-size: var(--text-sm);
  color: var(--t2);
}

.mel-dates label {
  display: flex;
  gap: var(--sp-2);
  align-items: center;
}

.mel-dates input {
  font: inherit;
  padding: 6px 10px;
  border-radius: var(--rad-md);
  border: 1px solid var(--border-subtle);
  background: color-mix(in srgb, var(--base) 70%, transparent);
  color: var(--t1);
  color-scheme: light dark;
}

.mel-btns {
  display: flex;
  gap: var(--sp-2);
  flex-wrap: wrap;
}

.mel-ver {
  margin: var(--sp-3) 0 var(--sp-2);
  font-size: var(--text-base);
}

.mel-ver span {
  color: var(--ac);
  margin-left: 4px;
}

.mel-log {
  margin: var(--sp-2) 0 0;
  padding-left: 20px;
  line-height: 1.85;
  color: var(--t1);
  font-size: var(--text-sm);
}

.mel-log-section {
  margin-top: 24px;
}

.mel-changelog > .mel-log-section:first-child {
  margin-top: 10px;
}

.mel-log-group {
  margin: 0 0 8px;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.08em;
  color: var(--ac);
}

.mel-lead {
  font-family: var(--font-display);
  font-size: var(--text-md);
  color: var(--ac);
}

.mel-hr {
  grid-column: 1 / -1;
  height: 1px;
  background: var(--border-subtle);
  margin: var(--sp-2) 0;
}

/* 出处上下文对话浮层 / 内联展开卡片 */
.mel-context-box {
  margin-top: 10px;
  padding: 12px 14px;
  border-radius: var(--rad-md);
  background: color-mix(in srgb, var(--base) 80%, transparent);
  border: 1px solid color-mix(in srgb, var(--ac) 30%, transparent);
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.08);
  animation: mel-up var(--dur-mid) var(--ease) both;
}

.mel-context-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
  padding-bottom: 6px;
  border-bottom: 1px dashed var(--border-subtle);
}

.mel-context-title {
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--ac);
  letter-spacing: 0.04em;
}

.mel-context-close {
  background: transparent;
  border: 0;
  color: var(--t3);
  font-size: var(--text-xs);
  cursor: pointer;
  padding: 2px 6px;
  border-radius: 4px;
}

.mel-context-close:hover {
  color: var(--t1);
  background: var(--border-subtle);
}

.mel-context-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 280px;
  overflow-y: auto;
  padding-right: 4px;
}

.mel-context-item {
  padding: 6px 10px;
  border-radius: 6px;
  font-size: 13px;
  line-height: 1.6;
  background: color-mix(in srgb, var(--line) 15%, transparent);
  overflow-wrap: break-word;
  word-break: break-word;
}

.mel-context-item.is-target {
  background: color-mix(in srgb, var(--ac) 15%, transparent);
  border-left: 3px solid var(--ac);
}

.mel-context-who {
  font-size: 11px;
  font-weight: 600;
  color: var(--ac);
  margin-bottom: 2px;
}

.mel-context-btn {
  background: transparent;
  border: 1px dashed var(--border-subtle);
  color: var(--t2);
  font-size: var(--text-xs);
  border-radius: var(--rad-full);
  padding: 2px 8px;
  margin-left: 8px;
  cursor: pointer;
  transition: all var(--dur-fast);
}

.mel-context-btn:hover {
  border-color: var(--ac);
  color: var(--ac);
}

/* ========================================================
   你的新世界：抢先预览（固定深色 · 轮播 · AI 工作流推荐）
   ======================================================== */
.mel-ultra-container {
  position: relative;
  border-radius: var(--rad-lg);
  overflow: hidden;
  margin: var(--sp-2) auto var(--sp-4);
  max-width: 720px;
  width: 100%;
  box-sizing: border-box;
}

.mel-ultra-container[data-melete-ultra="fixed-dark"] {
  color-scheme: dark;
  background: #101713;
  color: #F4F1E8;
  --ink: #F4F1E8;
  --ink-2: rgba(244, 241, 232, .80);
  --ink-3: rgba(244, 241, 232, .56);
  --line: rgba(244, 241, 232, .18);
  --panel: rgba(14, 22, 18, .68);
  --accent: #CFE0B4;
  --radius: 14px;
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.35);
  border: 1px solid var(--line);
}

/* 背景轮播舞台 */
.mel-ultra-stage {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: min(100%, 1200px);
  z-index: 0;
  overflow: hidden;
  background: #101713;
}

.mel-ultra-slide {
  position: absolute;
  inset: 0;
  opacity: 0;
  transition: opacity 1.8s cubic-bezier(.4, 0, .2, 1);
}

.mel-ultra-slide.is-active {
  opacity: 1;
}

.mel-ultra-slide img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  transform: scale(1.02);
}

.mel-ultra-slide.is-active img {
  animation: mel-ultra-drift 14s ease-out forwards;
}

@keyframes mel-ultra-drift {
  from { transform: scale(1.02); }
  to { transform: scale(1.075); }
}

.mel-ultra-veil {
  position: absolute;
  inset: 0;
  background: linear-gradient(180deg, rgba(8, 14, 11, .65) 0%, rgba(8, 14, 11, .55) 40%, rgba(12, 19, 15, .9) 78%, #101713 100%);
}

.mel-ultra-page {
  position: relative;
  z-index: 1;
  padding: 36px 32px 48px;
  box-sizing: border-box;
}

.mel-ultra-hero {
  padding-bottom: 28px;
}

.mel-ultra-kicker {
  margin: 0;
  font-size: 12px;
  letter-spacing: .22em;
  color: var(--accent);
  text-transform: uppercase;
  font-weight: 600;
}

.mel-ultra-title {
  font-size: clamp(28px, 5vw, 42px);
  font-weight: 600;
  line-height: 1.18;
  letter-spacing: .02em;
  margin: 12px 0 0;
  color: var(--ink);
}

.mel-ultra-note {
  margin: 14px 0 0;
  max-width: 60ch;
  color: var(--ink-2);
  font-size: 14.5px;
  line-height: 1.8;
}

.mel-ultra-block {
  padding: 28px 0;
  border-top: 1px solid var(--line);
}

.mel-ultra-eyebrow {
  margin: 0 0 8px;
  font-size: 11.5px;
  letter-spacing: .14em;
  color: var(--accent);
  text-transform: uppercase;
  font-weight: 600;
}

.mel-ultra-h2 {
  font-size: 19px;
  font-weight: 600;
  margin: 0 0 16px;
  color: var(--ink);
}

/* 方法库：筛选胶囊 */
.mel-ultra-filters {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 20px;
}

.mel-ultra-filter {
  font: inherit;
  font-size: 12.5px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 13px;
  border-radius: 999px;
  border: 1px solid var(--line);
  background: rgba(244, 241, 232, 0.06);
  color: var(--ink-2);
  cursor: pointer;
  transition: all var(--dur-fast);
}

.mel-ultra-filter:hover,
.mel-ultra-filter.is-active {
  border-color: var(--accent);
  color: #101713;
  background: var(--accent);
  font-weight: 600;
}

.mel-ultra-count {
  font-size: 11px;
  font-weight: 500;
  opacity: .68;
  font-variant-numeric: tabular-nums;
}

.mel-ultra-filter:focus-visible,
.mel-ultra-prompt-toggle:focus-visible,
.mel-ultra-copy:focus-visible,
.mel-ultra-toggle:focus-visible,
.mel-ultra-dot:focus-visible,
.mel-ultra-link:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.mel-ultra-empty {
  margin: 0;
  padding: 16px 18px;
  background: rgba(14, 22, 18, .6);
  border: 1px dashed var(--line);
  border-radius: var(--radius);
  color: var(--ink-2);
  font-size: 14px;
  line-height: 1.85;
}

/* 方法卡片 */
.mel-ultra-grid {
  display: flex;
  flex-direction: column;
  gap: 22px;
}

.mel-ultra-method {
  min-width: 0;
  background: rgba(12, 19, 15, .86);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  padding: 20px 22px 18px;
  overflow-wrap: anywhere;
  word-break: normal;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.mel-ultra-from {
  margin: 0;
  font-size: 12px;
  line-height: 1.6;
  color: var(--accent);
  letter-spacing: .02em;
}

.mel-ultra-method-head {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  flex-wrap: wrap;
}

.mel-ultra-kind {
  flex: none;
  margin-top: 2px;
  font-size: 11px;
  line-height: 1.5;
  padding: 1px 9px;
  border-radius: 999px;
  color: var(--accent);
  border: 1px solid rgba(207, 224, 180, .6);
  letter-spacing: .04em;
}

.mel-ultra-kind.is-workflow { border-color: rgba(207, 224, 180, .85); background: rgba(207, 224, 180, .14); }
.mel-ultra-kind.is-skill { border-color: rgba(207, 224, 180, .55); }
.mel-ultra-kind.is-technique { border-color: rgba(207, 224, 180, .32); color: rgba(207, 224, 180, .88); }

.mel-ultra-method-title {
  flex: 1 1 14em;
  min-width: 0;
  margin: 0;
  font-size: 17px;
  font-weight: 600;
  line-height: 1.45;
  color: var(--ink);
  overflow-wrap: break-word;
  hyphens: auto;
}

.mel-ultra-method-what {
  margin: 0;
  font-size: 14px;
  line-height: 1.8;
  color: var(--ink-2);
}

.mel-ultra-label {
  display: block;
  margin-bottom: 3px;
  font-size: 11.5px;
  font-weight: 600;
  letter-spacing: .06em;
  color: var(--accent);
}

.mel-ultra-try {
  padding: 10px 14px 11px;
  border-left: 2px solid var(--accent);
  background: rgba(207, 224, 180, .09);
  border-radius: 0 8px 8px 0;
}

.mel-ultra-try-text {
  margin: 0;
  font-size: 14px;
  line-height: 1.8;
  color: var(--ink);
}

.mel-ultra-prompt-toggle {
  font: inherit;
  font-size: 13px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 0;
  border: 0;
  background: transparent;
  color: var(--accent);
  cursor: pointer;
  text-align: left;
}

.mel-ultra-prompt-toggle:hover {
  text-decoration: underline;
  text-underline-offset: 3px;
}

.mel-ultra-caret {
  display: inline-block;
  font-size: 12px;
  transition: transform var(--dur-fast);
}

.mel-ultra-prompt-toggle.is-open .mel-ultra-caret {
  transform: rotate(90deg);
}

.mel-ultra-discovery label { display: block; margin: 8px 0; }
.mel-ultra-discovery-field {
  display: block;
  box-sizing: border-box;
  width: 100%;
  margin-top: 6px;
  padding: 8px 10px;
  border: 1px solid rgba(255,255,255,.28);
  border-radius: 6px;
  background: rgba(0,0,0,.28);
  color: inherit;
  font: inherit;
}
textarea.mel-ultra-discovery-field { resize: vertical; }
.mel-ultra-quote {
  position: relative;
  margin-top: 8px;
  padding: 14px 16px;
  background: rgba(244, 241, 232, .07);
  border: 1px solid var(--line);
  border-radius: 10px;
}

.mel-ultra-quote-text {
  white-space: pre-wrap;
  padding-right: 64px;
  font-size: 13.5px;
  line-height: 1.8;
  color: var(--ink);
}

.mel-ultra-copy {
  position: absolute;
  top: 8px;
  right: 8px;
  font: inherit;
  font-size: 12px;
  padding: 3px 11px;
  border-radius: 999px;
  border: 1px solid var(--line);
  background: rgba(12, 19, 15, .85);
  color: var(--ink-2);
  cursor: pointer;
}

.mel-ultra-copy:hover,
.mel-ultra-copy.is-done {
  border-color: var(--accent);
  color: var(--accent);
}

.mel-ultra-sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}

.mel-ultra-skip {
  margin: 0;
  font-size: 13px;
  line-height: 1.75;
  color: rgba(244, 241, 232, .72);
}

.mel-ultra-skip .mel-ultra-label {
  display: inline;
  margin: 0 8px 0 0;
  color: rgba(244, 241, 232, .72);
}

.mel-ultra-method-foot {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  margin-top: 2px;
  padding-top: 12px;
  border-top: 1px dashed rgba(244, 241, 232, .16);
}

.mel-ultra-near {
  min-width: 0;
  margin: 0;
  font-size: 12px;
  line-height: 1.7;
  color: rgba(244, 241, 232, .68);
}

.mel-ultra-source {
  flex: 0 1 auto;
  min-width: 0;
  margin: 0;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 2px 8px;
  font-size: 12px;
  line-height: 1.7;
  color: rgba(244, 241, 232, .68);
}

.mel-ultra-source-lic::before {
  content: "· ";
}

.mel-ultra-source .mel-ultra-link {
  margin-left: 2px;
}

.mel-ultra-link {
  font-size: 12.5px;
  color: var(--accent);
  text-decoration: none;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border-bottom: 1px solid rgba(207, 224, 180, 0.35);
}

.mel-ultra-link:hover {
  border-bottom-color: var(--accent);
}

@media (max-width: 760px) {
  .mel-ultra-page { padding: 28px 18px 40px; }
  .mel-ultra-method { padding: 16px 16px 14px; }
  .mel-ultra-quote-text { padding-right: 0; padding-top: 26px; }
}

@media (prefers-reduced-motion: reduce) {
  .mel-ultra-slide { transition: none; }
  .mel-ultra-slide.is-active img { animation: none; }
  .mel-ultra-filter, .mel-ultra-caret { transition: none; }
}

/* 三段润色说明 */
.mel-ultra-prose-item {
  padding: 12px 0;
}

.mel-ultra-prose-item + .mel-ultra-prose-item {
  border-top: 1px dashed var(--line);
}

.mel-ultra-marker {
  display: block;
  font-size: 12px;
  color: var(--accent);
  margin-bottom: 4px;
  font-weight: 500;
}

.mel-ultra-prose-p {
  margin: 0;
  color: var(--ink-2);
  line-height: 1.85;
  font-size: 14px;
}

/* 版权清单列表 */
.mel-ultra-credits {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.mel-ultra-credit {
  display: grid;
  grid-template-columns: 72px 1fr;
  gap: 14px;
  align-items: center;
  padding: 8px 0;
}

.mel-ultra-credit + .mel-ultra-credit {
  border-top: 1px solid rgba(244, 241, 232, 0.1);
}

.mel-ultra-credit img {
  width: 72px;
  height: 50px;
  object-fit: cover;
  border-radius: 6px;
  border: 1px solid rgba(244, 241, 232, 0.15);
}

.mel-ultra-credit-name {
  font-size: 13.5px;
  font-weight: 500;
  color: var(--ink);
  margin: 0 0 2px;
}

.mel-ultra-credit-meta {
  font-size: 12px;
  color: var(--ink-3);
  line-height: 1.6;
  margin: 0;
}

/* 轮播控制条 */
.mel-ultra-ctrl {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-top: 24px;
  padding-top: 16px;
  border-top: 1px solid var(--line);
  font-size: 12px;
  color: var(--ink-3);
  flex-wrap: wrap;
}

.mel-ultra-dots {
  display: flex;
  gap: 8px;
}

.mel-ultra-dot {
  width: 22px;
  height: 4px;
  padding: 0;
  border: 0;
  border-radius: 2px;
  background: rgba(244, 241, 232, 0.25);
  cursor: pointer;
  transition: background var(--dur-fast);
}

.mel-ultra-dot.is-active {
  background: var(--accent);
}

.mel-ultra-toggle {
  background: transparent;
  color: var(--ink-2);
  cursor: pointer;
  border: 1px solid var(--line);
  border-radius: 999px;
  padding: 4px 12px;
  font: inherit;
  font-size: 11.5px;
}

.mel-ultra-toggle:hover {
  color: var(--ink);
  border-color: var(--accent);
}

/* 响应式断点 */
@media (max-width: 1024px) {
  .mel-wrap {
    padding-left: var(--sp-4);
    padding-right: var(--sp-4);
  }
}

@media (max-width: 700px) {
  .mel-domains {
    gap: var(--sp-3);
  }
  .mel-hero {
    flex-direction: column;
    align-items: flex-start;
    gap: var(--sp-2);
  }
  .mel-card.mel-cover {
    padding-right: var(--sp-4);
  }
  .mel-card.mel-cover .mel-emblem {
    display: none;
  }
  .mel-set {
    grid-template-columns: 1fr;
    gap: var(--sp-2);
  }
}

@media (max-width: 480px) {
  .mel-wrap {
    padding-left: var(--sp-3);
    padding-right: var(--sp-3);
  }
  .mel-card {
    padding: var(--sp-3);
    margin: var(--sp-3) auto;
  }
  .mel-seg {
    width: 100%;
    justify-content: center;
  }
  .mel-chips {
    justify-content: center;
  }
}

/* ---------- 分享明信片与抽屉面板 ---------- */
.mel-share-overlay {
  position: fixed; inset: 0; z-index: 10000;
  background: rgba(0, 0, 0, 0.6);
  backdrop-filter: blur(6px);
  display: flex; justify-content: flex-end;
  animation: melFadeIn 200ms ease;
}
.mel-share-drawer {
  width: min(880px, 94vw); height: 100vh;
  background: var(--dsw-alias-surface-panel, #fbf8f1);
  box-shadow: -10px 0 40px rgba(0,0,0,0.25);
  display: flex; flex-direction: column;
  overflow: hidden;
  animation: melSlideLeft 240ms cubic-bezier(.2, .8, .2, 1);
}
@keyframes melSlideLeft {
  from { transform: translateX(100%); }
  to { transform: translateX(0); }
}
.mel-share-head {
  padding: 14px 22px;
  display: flex; justify-content: space-between; align-items: center;
  border-bottom: 1px solid var(--border-subtle, rgba(0,0,0,0.08));
  background: var(--dsw-alias-surface-panel, #fbf8f1);
}
.mel-share-head h2 { margin: 0; font-size: 18px; font-weight: 600; font-family: var(--font-display); }
.mel-share-head-sub { font-size: 12.5px; color: var(--t2, #666); margin-top: 2px; }
.mel-share-toolbar {
  padding: 10px 22px;
  display: flex; gap: 14px; flex-wrap: wrap; align-items: center;
  border-bottom: 1px solid var(--border-subtle, rgba(0,0,0,0.08));
  background: color-mix(in srgb, var(--dsw-alias-surface-panel, #fbf8f1) 94%, transparent);
}
.mel-share-privacy {
  padding: 10px 22px; font-size: 12.5px; line-height: 1.6;
  border-bottom: 1px solid var(--border-subtle, rgba(0,0,0,0.08));
  background: color-mix(in srgb, #c9a227 8%, var(--dsw-alias-surface-panel, #fbf8f1));
  max-height: 34vh; overflow-y: auto;
}
.mel-share-privacy-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; font-weight: 600; }
.mel-share-privacy-head button { font-size: 12px; padding: 2px 8px; }
.mel-share-privacy ul { margin: 6px 0 0; padding-left: 18px; }
.mel-share-privacy li { margin: 2px 0; color: var(--t2, #666); }
.mel-share-privacy-hit { display: flex; gap: 8px; align-items: baseline; flex-wrap: wrap; padding: 4px 0; border-top: 1px dashed var(--border-subtle, rgba(0,0,0,0.08)); }
.mel-share-privacy-hit:first-of-type { border-top: 0; }
.mel-share-privacy-hit .blk-name { font-size: 11.5px; padding: 0 6px; border-radius: 4px; background: rgba(128,128,128,0.12); }
.mel-share-privacy-hit mark { background: rgba(201,162,39,0.28); color: inherit; padding: 0 2px; border-radius: 2px; }
.mel-share-privacy-hit .why { color: var(--t2, #666); }
.mel-share-privacy-hit .done { color: var(--t2, #999); font-size: 12px; }
.mel-share-privacy-hit button { font-size: 12px; padding: 1px 8px; margin-left: auto; }
.mel-share-stage {
  flex: 1; overflow-y: auto; overflow-x: hidden;
  display: flex; justify-content: center; align-items: flex-start;
  padding: 24px;
  background: repeating-conic-gradient(rgba(128,128,128,0.07) 0 25%, transparent 0 50%) 0 0/20px 20px;
}
.mel-share-actions {
  padding: 14px 22px;
  border-top: 1px solid var(--border-subtle, rgba(0,0,0,0.08));
  display: grid; grid-template-columns: 1fr 1fr; gap: 10px;
  background: var(--dsw-alias-surface-panel, #fbf8f1);
}
.mel-share-actions .mel-btn {
  padding: 10px 14px; font-size: 13.5px; font-weight: 500;
  display: flex; align-items: center; justify-content: center; gap: 6px;
}
.mel-share-footer {
  padding: 8px 22px 14px;
  display: flex; justify-content: space-between; align-items: center;
  font-size: 12px; color: var(--t2, #888);
  background: var(--dsw-alias-surface-panel, #fbf8f1);
}
.mel-share-toast-box {
  min-height: 24px; padding: 0 22px; font-size: 12.5px; color: var(--ac);
  display: flex; align-items: center; justify-content: space-between;
}
.mel-share-reveal-btn {
  font-size: 12px; padding: 2px 8px; margin-left: 8px;
}
.mel-share-bar-top {
  display: flex; gap: 10px; margin-top: 14px; align-items: center; flex-wrap: wrap;
}

/* ---------- 明信片（与导出共用） ---------- */
${POSTCARD_CSS}

/* ---------- 沉浸背景：天色 + 用代码画的建筑（2026-11-08 发起人要求） ---------- */
.mel { position: relative; background: radial-gradient(42% 36% at 84% 14%, color-mix(in srgb, var(--ac2) 16%, transparent), transparent 70%), radial-gradient(60% 50% at 8% 96%, color-mix(in srgb, var(--ac) 10%, transparent), transparent 70%), var(--sky); }
.mel[data-style=greek] { --sky: linear-gradient(180deg, color-mix(in srgb, var(--base) 62%, #b6cfe4) 0%, color-mix(in srgb, var(--base) 84%, #e9e2d0) 55%, color-mix(in srgb, var(--base) 70%, #dcc8a2) 100%); }
.mel[data-style=chinese] { --sky: linear-gradient(180deg, color-mix(in srgb, var(--base) 66%, #e2ccaa) 0%, color-mix(in srgb, var(--base) 84%, #efe2c8) 55%, color-mix(in srgb, var(--base) 70%, #d6bb8e) 100%); }
body[data-ds-dark-theme] .mel[data-style=greek] { --sky: linear-gradient(180deg, #070b15 0%, #0d1424 55%, #171a22 100%); }
body[data-ds-dark-theme] .mel[data-style=chinese] { --sky: linear-gradient(180deg, #0b0a09 0%, #14110e 55%, #1d1814 100%); }
.mel[data-style=babylonian] { --sky: linear-gradient(180deg, color-mix(in srgb, var(--base) 64%, #d9c39a) 0%, color-mix(in srgb, var(--base) 84%, #ecdfc4) 55%, color-mix(in srgb, var(--base) 70%, #cdb183) 100%); }
body[data-ds-dark-theme] .mel[data-style=babylonian] { --sky: linear-gradient(180deg, #080b1c 0%, #10152b 55%, #1b1a22 100%); }
.mel[data-style=indian] { --sky: linear-gradient(180deg, color-mix(in srgb, var(--base) 64%, #efc6ae) 0%, color-mix(in srgb, var(--base) 84%, #f3e0cf) 55%, color-mix(in srgb, var(--base) 70%, #dcb48f) 100%); }
body[data-ds-dark-theme] .mel[data-style=indian] { --sky: linear-gradient(180deg, #110a14 0%, #1a1020 55%, #211819 100%); }
.mel[data-style=egyptian] { --sky: linear-gradient(180deg, color-mix(in srgb, var(--base) 64%, #ead19a) 0%, color-mix(in srgb, var(--base) 84%, #f1e3c2) 55%, color-mix(in srgb, var(--base) 70%, #d8bb80) 100%); }
body[data-ds-dark-theme] .mel[data-style=egyptian] { --sky: linear-gradient(180deg, #0d0b07 0%, #16120b 55%, #1f1a12 100%); }
.mel[data-style=roman] { --sky: linear-gradient(180deg, color-mix(in srgb, var(--base) 64%, #e2c2b2) 0%, color-mix(in srgb, var(--base) 84%, #efe0d4) 55%, color-mix(in srgb, var(--base) 70%, #d4b29c) 100%); }
body[data-ds-dark-theme] .mel[data-style=roman] { --sky: linear-gradient(180deg, #100a0c 0%, #1a1013 55%, #1f1819 100%); }
.mel[data-style=maya] { --sky: linear-gradient(180deg, color-mix(in srgb, var(--base) 64%, #c2e2d0) 0%, color-mix(in srgb, var(--base) 84%, #e5f1ea) 55%, color-mix(in srgb, var(--base) 70%, #bcdbc9) 100%); }
body[data-ds-dark-theme] .mel[data-style=maya] { --sky: linear-gradient(180deg, #050d09 0%, #0b1712 55%, #13221b 100%); }
.mel[data-style=inca] { --sky: linear-gradient(180deg, color-mix(in srgb, var(--base) 64%, #eacdc0) 0%, color-mix(in srgb, var(--base) 84%, #f5e4dc) 55%, color-mix(in srgb, var(--base) 70%, #dfbfaf) 100%); }
body[data-ds-dark-theme] .mel[data-style=inca] { --sky: linear-gradient(180deg, #100605 0%, #170c0a 55%, #21120f 100%); }
.mel-backdrop { position: sticky; top: 0; height: 0; z-index: 0; pointer-events: none; }
.mel-backdrop-in { position: absolute; left: 0; right: 0; top: 0; height: 100vh; }
.mel-backdrop svg { position: absolute; bottom: 0; overflow: hidden; }
.mel-backdrop svg.env { left: 0; width: 100%; height: 100%; }
.mel-backdrop svg.bld { left: 0; width: 100%; height: 94%; }
.mel-backdrop svg.env .bld, .mel-backdrop svg.bld .env { display: none; }
.mel-backdrop .g { fill: none; stroke-linecap: round; stroke-linejoin: round; stroke-width: 2; stroke-dasharray: 1 1; stroke-dashoffset: 1; }
.mel-backdrop .a1 { stroke: var(--ac); opacity: .55; }
.mel-backdrop .a2 { stroke: var(--ac2); opacity: .36; }
.mel-backdrop .thin { stroke-width: 1.2; }
.mel-backdrop .star { fill: var(--ac); opacity: 0; }
body:not([data-ds-dark-theme]) .mel-backdrop .star { display: none; }
body[data-ds-dark-theme] .mel-backdrop .a1 { opacity: .6; }
body[data-ds-dark-theme] .mel-backdrop .a2 { opacity: .4; }
.mel-wrap { position: relative; z-index: 1; }
.mel .mel-card {
  background: color-mix(in srgb, var(--paper) 93%, transparent);
  border-color: color-mix(in srgb, var(--line) 45%, transparent);
  box-shadow: 0 10px 40px rgba(40, 30, 10, 0.06);
}
body[data-ds-dark-theme] .mel {
  --t1: #f1ece3;
  --t2: #cfc8bc;
  --t3: #a9a296;
}
body[data-ds-dark-theme] .mel .mel-card {
  background: color-mix(in srgb, var(--paper) 95%, transparent);
  border-color: rgba(255, 255, 255, 0.08);
  box-shadow: 0 10px 40px rgba(0, 0, 0, 0.25);
}

.mel .mel-foot {
  max-width: 720px; margin: var(--sp-4) auto 0; padding: 12px 18px; box-sizing: border-box; border-radius: var(--rad-lg);
  background: color-mix(in srgb, var(--paper) 86%, transparent);
}
.mel .mel-corner { position: relative; }


/* ---------- 背景里的生机（2026-11-08）：自然元素一开始就在；建筑只有 .bld 才生长 ---------- */
.mel-backdrop .g.env { stroke-dashoffset: 0; }
.mel-backdrop .deco { display: none; }
body[data-ds-dark-theme] .mel-backdrop .star { opacity: .75; }
.mel-backdrop svg.life { left: 0; width: 100%; height: 100%; }
.mel-backdrop .life path, .mel-backdrop .life circle { fill: none; stroke-linecap: round; stroke-linejoin: round; stroke-width: 1.5; }
.mel-backdrop .crit path { stroke: var(--ac); opacity: .5; }
.mel-backdrop .crit.cloud path { stroke: var(--ac2); opacity: .38; }
body[data-ds-dark-theme] .mel-backdrop .crit path { opacity: .62; }
.mel-backdrop .orb .sun, .mel-backdrop .orb .moon { display: none; }
body:not([data-ds-dark-theme]) .mel-backdrop .orb .sun, body[data-ds-dark-theme] .mel-backdrop .orb .moon { display: inline; }
.mel-backdrop .orb .sun circle, .mel-backdrop .orb .sun > path { stroke: var(--ac2); opacity: .7; }
.mel-backdrop .orb .rays path { stroke: var(--ac2); opacity: .55; }
.mel-backdrop .orb .moon path, .mel-backdrop .orb .moon circle:not(.halo) { stroke: var(--ac); opacity: .75; }
.mel-backdrop .orb .moon .halo { stroke: var(--ac); opacity: .14; stroke-dasharray: 2 6; }
.mel-backdrop .orb .orb-b, .mel-backdrop .orb .rays, .mel-backdrop .orb .halo { transform-box: fill-box; transform-origin: center; transition: transform .45s cubic-bezier(.3, 1.6, .5, 1), opacity .3s; }
.mel-backdrop .orb { pointer-events: auto; cursor: pointer; }
.mel-backdrop .orb .orb-hit { stroke: none !important; fill: transparent !important; }
.mel[data-w=s] .mel-backdrop .orb, .mel[data-w=xs] .mel-backdrop .orb { display: none; }
.mel-backdrop .orb:hover .orb-b { filter: drop-shadow(0 0 7px var(--ac)); }
.mel-postcard .pc-orb .orb-hit { display: none; }
.mel-backdrop .orb.hot .orb-b { animation: melOrbBounce .9s cubic-bezier(.3, 1.4, .5, 1); }
.mel-backdrop .orb.hot .rays { transform: scale(1.3) rotate(15deg); }
.mel[data-style=egyptian] .mel-backdrop .orb.hot .rays { transform: scale(1.18); }
.mel-backdrop .orb.hot .rays path, .mel-backdrop .orb.hot .sun circle, .mel-backdrop .orb.hot .sun > path, .mel-backdrop .orb.hot .moon path, .mel-backdrop .orb.hot .moon circle:not(.halo) { opacity: 1; }
.mel-backdrop .orb.hot .halo { transform: scale(1.25); opacity: .45; }
@keyframes melOrbBounce { 0% { transform: scale(1); } 30% { transform: scale(1.18); } 55% { transform: scale(.94); } 78% { transform: scale(1.05); } 100% { transform: scale(1); } }

/* 日月说明临时气泡 */
.mel-orb-pop { position: fixed; z-index: 1000; max-width: 320px; padding: 14px 18px 12px; border-radius: 12px; background: color-mix(in srgb, var(--paper, #f7f3ec) 92%, transparent); -webkit-backdrop-filter: blur(16px); backdrop-filter: blur(16px); border: 1px solid color-mix(in srgb, var(--ac, #8a5d0e) 28%, transparent); box-shadow: 0 12px 32px rgba(0, 0, 0, 0.14), 0 2px 8px color-mix(in srgb, var(--ac) 18%, transparent); color: var(--ink, #222); font-family: var(--font-body, system-ui); pointer-events: auto; opacity: 0; transform: translateY(6px) scale(0.96); transition: opacity .25s ease-out, transform .25s cubic-bezier(0.16, 1, 0.3, 1); }
.mel-orb-pop.show { opacity: 1; transform: translateY(0) scale(1); }
body[data-ds-dark-theme] .mel-orb-pop { background: color-mix(in srgb, var(--page, #12100d) 92%, transparent); border-color: color-mix(in srgb, var(--ac) 35%, transparent); box-shadow: 0 12px 36px rgba(0, 0, 0, 0.6), 0 0 16px color-mix(in srgb, var(--ac) 22%, transparent); color: var(--t1, #e8e4dc); }
.mel-orb-pop-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 6px; }
.mel-orb-pop-title { font-family: var(--font-display, serif); font-size: 15px; font-weight: 600; letter-spacing: .02em; color: var(--ac); display: flex; align-items: center; gap: 6px; }
.mel-orb-pop-close { border: 0; background: transparent; color: var(--t3, #888); font-size: 18px; line-height: 1; cursor: pointer; padding: 0 4px; border-radius: 4px; }
.mel-orb-pop-close:hover { color: var(--ac); }
.mel-orb-pop-desc { font-size: 13px; line-height: 1.55; color: var(--t2, #555); margin-bottom: 8px; }
body[data-ds-dark-theme] .mel-orb-pop-desc { color: color-mix(in srgb, var(--t1, #e8e4dc) 85%, transparent); }
.mel-orb-pop-source { font-size: 11.5px; line-height: 1.4; color: var(--t3, #888); border-top: 1px dashed color-mix(in srgb, var(--ac) 22%, transparent); padding-top: 6px; display: flex; align-items: baseline; gap: 4px; }
.mel-orb-pop-source::before { content: '🏛️'; font-size: 11px; opacity: .85; }
.mel-backdrop .flock { opacity: 0; }
.mel-backdrop .flock path { stroke: var(--ac); }
.mel-backdrop-in.is-done .flock { animation: melFlock 4s ease-out; }
@keyframes melFlock { 0% { transform: translate(1180px, 560px); opacity: 0; } 15% { opacity: .75; } 85% { opacity: .6; } 100% { transform: translate(-140px, 120px); opacity: 0; } }
.mel-backdrop-in.is-done svg.bld .g { animation: melBuildGlow 2.4s ease-in-out; }
@keyframes melBuildGlow { 0%, 100% { stroke-width: 2; } 40% { stroke-width: 3; opacity: 1; } }

/* 弹幕名言：很淡、很慢；鼠标靠近时放慢变亮，露出出处 */

/* 没有卡片垫着的文字：背后一层随天色渐隐的柔光，让线条在字的周围淡出去 */
.mel-top, .mel-hero, .mel-past, .mel-corner { position: relative; isolation: isolate; }
.mel-top::before, .mel-hero::before, .mel-past::before, .mel-corner::before {
  content: ''; position: absolute; inset: -26px -64px; z-index: -1; pointer-events: none;
  background: radial-gradient(closest-side, color-mix(in srgb, var(--page) 94%, transparent) 58%, color-mix(in srgb, var(--page) 50%, transparent) 80%, transparent 100%);
}
.mel-hero h1, .mel-hero p, .mel-corner { text-shadow: 0 0 12px var(--page), 0 0 2px var(--page); }

.mel-sw-endo { display: block; margin-top: 2px; font-size: 10px; color: var(--t3); letter-spacing: -0.01em; font-weight: 400; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

.mel[data-w=xs] .mel-domains { grid-template-columns: repeat(2, 1fr); gap: 8px; }
.mel[data-w=xs] .mel-hero { flex-direction: row; flex-wrap: wrap; align-items: center; gap: var(--sp-2); }
.mel[data-w=xs] .mel-card.mel-cover { padding-right: var(--sp-4); }
.mel[data-w=xs] .mel-card.mel-cover .mel-emblem { display: none; }
.mel[data-w=xs] .mel-set { grid-template-columns: 1fr; gap: var(--sp-2); }
.mel[data-w=xs] .mel-wrap, .mel[data-w=xs] .mel-navbar { padding-left: var(--sp-3); padding-right: var(--sp-3); }
.mel[data-w=xs] .mel-card { padding: var(--sp-3); }
.mel[data-w=xs] .mel-tab { padding: 4px 10px; }
.mel[data-w=xs] .mel-top { gap: 2px; }
.mel[data-w=xs] .mel-voices-head { flex-wrap: wrap; }

/* ---------- 「分享我的复盘」按钮：浅色取主题色 + 柔和光晕；深色是五彩斑斓的黑 ---------- */
.mel-share-cta {
  position: relative; isolation: isolate; font: inherit; font-size: 14px; font-weight: 600; letter-spacing: .02em;
  padding: 10px 22px; border: 0; border-radius: 999px; cursor: pointer; color: #fff;
  background: linear-gradient(120deg, var(--ac) 0%, color-mix(in srgb, var(--ac) 50%, var(--ac2)) 55%, var(--ac2) 100%);
  box-shadow: inset 0 1px 0 rgba(255,255,255,.28), 0 4px 14px color-mix(in srgb, var(--ac) 28%, transparent);
  transition: transform var(--dur-fast) var(--ease), box-shadow var(--dur-mid) var(--ease);
}
.mel-share-cta::before {
  content: ''; position: absolute; inset: -4px; z-index: -1; border-radius: inherit;
  background: conic-gradient(from 210deg, #ff8a8a, #ffd36e, #8be3a6, #72c6ff, #b893ff, #ff86d3, #ff8a8a);
  filter: blur(12px); opacity: .42; transition: opacity var(--dur-mid) var(--ease), filter var(--dur-mid) var(--ease);
}
.mel-share-cta:hover::before { opacity: .62; filter: blur(15px); }
.mel-share-cta:active { transform: translateY(1px); }
.mel-share-cta span { position: relative; }
body[data-ds-dark-theme] .mel-share-cta {
  color: #f6f3ff;
  background:
    radial-gradient(120% 160% at 0% 0%, rgba(255, 110, 170, .20), transparent 46%),
    radial-gradient(120% 160% at 100% 100%, rgba(80, 170, 255, .22), transparent 46%),
    radial-gradient(90% 140% at 55% 0%, rgba(120, 255, 190, .12), transparent 52%),
    radial-gradient(90% 140% at 45% 100%, rgba(255, 210, 110, .10), transparent 52%),
    #0c0c10;
  box-shadow: inset 0 1px 0 rgba(255,255,255,.10), 0 6px 18px rgba(0,0,0,.45);
}
body[data-ds-dark-theme] .mel-share-cta::before { opacity: .3; }
body[data-ds-dark-theme] .mel-share-cta:hover::before { opacity: .48; }
body[data-ds-dark-theme] .mel-share-cta::after {
  content: ''; position: absolute; inset: 0; border-radius: inherit; padding: 1px; pointer-events: none;
  background: conic-gradient(from 210deg, #ff8a8a, #ffd36e, #8be3a6, #72c6ff, #b893ff, #ff86d3, #ff8a8a);
  -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0); -webkit-mask-composite: xor;
  mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0); mask-composite: exclude;
  opacity: .55;
}
body[data-ds-dark-theme] .mel-share-cta span {
  background: linear-gradient(90deg, #ffd4ea, #e7dcff 35%, #d2efff 65%, #e0ffe9);
  -webkit-background-clip: text; background-clip: text; color: transparent;
}

/* ---------- 分享：全屏 ---------- */
.mel-share-full {
  position: fixed; inset: 0; z-index: 10000; display: grid; grid-template-columns: minmax(0, 1fr) 380px;
  background: color-mix(in srgb, var(--dsw-alias-bg-base, #f4efe4) 92%, #000);
  animation: melFadeIn 180ms ease; font-family: var(--font-body); color: var(--t1);
}
body[data-ds-dark-theme] .mel-share-full { background: #0b0b0d; }
.mel-share-full .mel-share-stage {
  overflow-y: auto; overflow-x: hidden; display: flex; justify-content: center; align-items: flex-start;
  padding: 48px 40px 80px; background: radial-gradient(80% 60% at 50% 0%, color-mix(in srgb, var(--ac) 10%, transparent), transparent 70%);
}
.mel-share-full .mel-postcard { box-shadow: 0 30px 80px rgba(0,0,0,.28); flex: none; }
.mel-share-side {
  display: flex; flex-direction: column; gap: 10px; padding: 16px 18px 14px; overflow: hidden; min-height: 0;
  border-left: 1px solid var(--border-subtle, rgba(127,127,127,.15));
  background: var(--dsw-alias-surface-panel, color-mix(in srgb, var(--base) 96%, #e9dfc8));
}
.mel-share-side-scroll {
  flex: 1 1 0; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 10px; padding: 2px 4px 12px 0;
}
.mel-share-side-scroll > * { flex-shrink: 0; }
.mel-share-side-foot {
  flex: 0 0 auto; display: flex; flex-direction: column; gap: 8px; padding-top: 10px;
  border-top: 1px solid var(--border-subtle, rgba(127,127,127,.15));
}
.mel-share-adv { border: 1px solid var(--border-subtle, rgba(127,127,127,.15)); border-radius: 12px; padding: 8px 12px; }
.mel-share-adv summary { cursor: pointer; font-size: 13px; font-weight: 600; color: var(--t2); user-select: none; }
.mel-share-adv-body { display: flex; flex-direction: column; gap: 10px; margin-top: 10px; }
.mel-share-stage-col { display: flex; flex-direction: column; min-width: 0; min-height: 0; overflow: hidden; }
.mel-share-tabs { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; padding: max(12px, var(--dsh-frame-top-clearance, 12px)) 76px 10px; border-bottom: 1px solid var(--border-subtle, rgba(127,127,127,.15)); background: color-mix(in srgb, var(--base) 90%, transparent); }
.mel-share-tab { padding: 7px 13px; border-radius: 999px; border: 1px solid var(--border-subtle, rgba(127,127,127,.22)); background: transparent; color: var(--t2); font-size: 12.5px; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; }
.mel-share-tab[aria-selected="true"] { background: var(--ac); color: #fff; border-color: var(--ac); }
.mel-share-tab.off { opacity: .48; text-decoration: line-through; }
body[data-ds-dark-theme] .mel-share-tabs { background: #111114; border-bottom-color: rgba(255,255,255,.08); }
body[data-ds-dark-theme] .mel-share-tab { color: #c7c0b4; border-color: rgba(255,255,255,.14); }
body[data-ds-dark-theme] .mel-share-tab[aria-selected="true"] { color: #111; }
.mel-share-picker { border: 1px solid var(--border-subtle, rgba(127,127,127,.15)); border-radius: 12px; padding: 10px 12px; display: flex; flex-direction: column; gap: 6px; max-height: 150px; overflow-y: auto; }
.mel-share-picker-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 12px; font-weight: 600; color: var(--t2); }
.mel-share-picker label { display: flex; align-items: flex-start; gap: 7px; font-size: 12px; color: var(--t1); cursor: pointer; line-height: 1.4; }
.mel-share-warn { padding: 8px 11px; border-radius: 10px; font-size: 12px; line-height: 1.45; background: color-mix(in srgb, var(--ac2, #b0683e) 12%, transparent); color: var(--t1); border: 1px solid color-mix(in srgb, var(--ac2, #b0683e) 32%, transparent); }
.mel-share-actions-row { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.mel-share-drawer-toggle { display: none; }
@media (max-width: 860px) {
  .mel-share-full { grid-template-columns: 1fr; grid-template-rows: minmax(0, 1fr) auto; }
  .mel-share-full.drawer-open { grid-template-rows: minmax(180px, 32vh) minmax(0, 68vh); }
  .mel-share-side { border-left: 0; border-top: 1px solid var(--border-subtle, rgba(127,127,127,.15)); padding: 10px 14px 12px; gap: 8px; }
  .mel-share-side-head p { display: none; }
  .mel-share-side-head h2 { font-size: 15px; }
  .mel-share-drawer-toggle { display: inline-flex; }
  .mel-share-full:not(.drawer-open) .mel-share-side-scroll { display: none; }
  .mel-share-side-foot { border-top: 0; padding-top: 2px; gap: 6px; }
  .mel-share-side-foot .mel-share-hint { display: none; }
  .mel-share-side .mel-share-actions { grid-template-columns: 1.5fr 1fr 1fr; gap: 6px; }
  .mel-share-side .mel-share-actions .mel-btn { padding: 9px 8px; font-size: 12.5px; }
  .mel-share-actions-row { display: contents; }
  .mel-share-tabs { padding-left: 16px; padding-right: 16px; }
}
.mel-share-side-head { flex: 0 0 auto; margin-bottom: 2px; }
/* 深色模式：侧栏和隐私提醒用深色底，不再出现刺眼的米白块 */
body[data-ds-dark-theme] .mel-share-side { background: #141417; border-left-color: rgba(255,255,255,.08); }
body[data-ds-dark-theme] .mel-share-side .mel-share-privacy { background: color-mix(in srgb, var(--ac) 7%, #1b1b20); border-color: rgba(255,255,255,.09); color: #e6e0d6; }
body[data-ds-dark-theme] .mel-share-privacy li, body[data-ds-dark-theme] .mel-share-privacy-hit .why { color: #bdb6aa; }
body[data-ds-dark-theme] .mel-share-privacy-hit { border-top-color: rgba(255,255,255,.08); }
body[data-ds-dark-theme] .mel-share-privacy-hit .blk-name { background: rgba(255,255,255,.08); color: #e6e0d6; }
body[data-ds-dark-theme] .mel-share-privacy-hit mark { background: color-mix(in srgb, var(--ac) 30%, transparent); }
body[data-ds-dark-theme] .mel-share-side .mel-share-hint { color: #9a948a; }
.mel-share-side > .mel-share-privacy { flex-shrink: 1; }
.mel-share-side-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; }
.mel-share-side-head h2 { margin: 0; font-size: 19px; font-weight: 600; }
.mel-share-side-head p { margin: 4px 0 0; font-size: 12.5px; color: var(--t2); }
.mel-share-side .mel-share-privacy { border: 1px solid var(--border-subtle, rgba(127,127,127,.15)); border-radius: 12px; max-height: 240px; padding: 10px 14px; flex: 0 1 auto; min-height: 0; overflow-y: auto; }
.mel-share-side .mel-share-hint { margin: 0; font-size: 12px; color: var(--t3); }
.mel-share-side .mel-share-actions { display: grid; grid-template-columns: 1fr; gap: 10px; padding: 0; border: 0; background: none; }
.mel-share-side .mel-share-actions .mel-btn { padding: 11px 14px; font-size: 14px; justify-content: center; display: flex; }
.mel-share-side .mel-share-toast-box { padding: 0; min-height: 20px; }
.mel-share-stage [data-ph]:empty::before { content: attr(data-ph); color: var(--faint, #999); }
.mel-postcard .blk { position: relative; border-radius: 18px; outline: 3px dashed transparent; outline-offset: 16px; transition: outline-color .15s; }
.mel-postcard .blk:hover { outline-color: color-mix(in srgb, var(--ac) 35%, transparent); }
.mel-postcard .eye { position: absolute; top: -32px; right: -32px; width: 60px; height: 60px; border-radius: 50%; border: 0; background: var(--ink); color: var(--paper); font-size: 28px; cursor: pointer; opacity: 0; transition: opacity .15s; z-index: 3; display: flex; align-items: center; justify-content: center; }
.mel-postcard .blk:hover .eye { opacity: 1; }
.mel-postcard .blk.off > *:not(.eye) { display: none; }
.mel-postcard .blk.off { height: 34px; outline: 3px dashed var(--line); outline-offset: 0; }
.mel-postcard .blk.off .eye { opacity: 1; top: -13px; right: 0; }
@media (max-width: 860px) {
  .mel-share-side .mel-share-actions { grid-template-columns: minmax(0, 1.5fr) repeat(2, minmax(0, 1fr)); gap: 6px; }
  .mel-share-side .mel-share-actions .mel-btn { padding: 8px 5px; font-size: 12px; white-space: normal; overflow-wrap: anywhere; }
}

/* ===== 主页左右分栏与瀑布流卡片 ===== */
.mel-home-split {
  display: grid;
  grid-template-columns: minmax(320px, 400px) minmax(0, 1fr);
  gap: 36px;
  align-items: start;
}

/* 主页布局按插件区域宽度（.mel 的 data-w：xs < 640 ≤ s < 980 ≤ m < 1280 ≤ l）切换，不看整个窗口 */
.mel[data-w=s] .mel-home-split, .mel[data-w=xs] .mel-home-split {
  grid-template-columns: 1fr;
  gap: 28px;
}

.mel-home-left {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}

/* 并排两栏时，左栏固定在顶部 */
.mel:is([data-w=m], [data-w=l]) .mel-home-left {
    position: sticky;
    top: calc(var(--dsh-frame-top-clearance, 48px) + 8px);
    max-height: calc(100vh - 72px);
    overflow-y: auto;
    padding-right: 6px;
  }
  .mel:is([data-w=m], [data-w=l]) .mel-home-left::-webkit-scrollbar {
    width: 4px;
  }
  .mel:is([data-w=m], [data-w=l]) .mel-home-left::-webkit-scrollbar-thumb {
    background: var(--border-subtle);
    border-radius: 4px;
  }

.mel-home-brand {
  margin-bottom: 4px;
}

.mel-cta-hero-box {
  background: color-mix(in srgb, var(--paper) 95%, transparent);
  border: 1px solid var(--border-subtle);
  border-radius: var(--rad-lg);
  padding: 22px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.04);
}

.mel-btn-start-hero {
  border: none;
  background: linear-gradient(135deg, var(--ac), var(--ac2));
  color: #fff;
  font-family: var(--font-display);
  font-size: 17px;
  font-weight: 600;
  letter-spacing: 0.08em;
  padding: 18px 26px;
  border-radius: var(--rad-md);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  transition: all var(--dur-mid) var(--ease);
  box-shadow: 0 6px 20px color-mix(in srgb, var(--ac) 28%, transparent);
}

.mel-btn-start-hero:hover:not(:disabled) {
  transform: translateY(-2px);
  box-shadow: 0 10px 28px color-mix(in srgb, var(--ac) 42%, transparent);
  filter: brightness(1.04);
}

.mel-btn-start-hero:disabled {
  opacity: 0.45;
  cursor: not-allowed;
  filter: grayscale(0.6);
}

.mel-cta-submeta {
  font-size: 12px;
  color: var(--t3);
  text-align: center;
  line-height: 1.6;
}

.mel-adv-box {
  background: color-mix(in srgb, var(--paper) 90%, transparent);
  border: 1px solid var(--border-subtle);
  border-radius: var(--rad-md);
  padding: 16px 18px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.mel-adv-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 13px;
  font-weight: 500;
  color: var(--t2);
  cursor: pointer;
  user-select: none;
}

.mel-adv-head:hover {
  color: var(--t1);
}

.mel-adv-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding-top: 4px;
  border-top: 1px dashed var(--border-subtle);
}

.mel-range-seg {
  display: inline-flex;
  background: color-mix(in srgb, var(--line) 20%, transparent);
  border-radius: var(--rad-full);
  padding: 3px;
  gap: 4px;
  width: fit-content;
}

.mel-range-seg button {
  border: none;
  background: transparent;
  color: var(--t2);
  font-size: 12px;
  padding: 4px 12px;
  border-radius: var(--rad-full);
  cursor: pointer;
  transition: all var(--dur-fast) var(--ease);
}

.mel-range-seg button[aria-pressed=true] {
  background: var(--base);
  color: var(--t1);
  box-shadow: 0 2px 6px rgba(0,0,0,0.08);
  font-weight: 500;
}

.mel-year-select {
  width: 100%;
  background: color-mix(in srgb, var(--paper) 95%, transparent);
  border: 1px solid var(--border-subtle);
  color: var(--t1);
  padding: 7px 10px;
  border-radius: var(--rad-sm);
  font-size: 13px;
}

.mel-home-right {
  display: flex;
  flex-direction: column;
  gap: 0;
  min-width: 0;
}

.mel-voices-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 4px;
  gap: 12px;
}

.mel-voices-head h2 {
  font-size: 15px;
  font-weight: 600;
  letter-spacing: 0.04em;
  margin: 0;
  color: var(--t1);
}

.mel-voices-head p {
  font-size: 12px;
  color: var(--t3);
  margin: 2px 0 0;
}

.mel-waterfall-window {
  position: relative;
  height: calc(100vh - var(--dsh-frame-top-clearance, 48px) - 32px);
  min-height: 520px;
  max-height: none;
  overflow: hidden;
  border-radius: var(--rad-lg);
  mask-image: linear-gradient(to bottom, black 0%, black 95%, transparent 100%);
  -webkit-mask-image: linear-gradient(to bottom, black 0%, black 95%, transparent 100%);
}

.mel-waterfall-cols {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 14px;
  height: 100%;
}

.mel[data-w=xs] .mel-waterfall-cols {
  grid-template-columns: 1fr;
}
/* 上下排时，众声区高度按窗口给一个舒服的值，不再占满整屏 */
.mel[data-w=s] .mel-waterfall-window, .mel[data-w=xs] .mel-waterfall-window {
  height: 68vh;
  min-height: 420px;
  max-height: 720px;
}

.mel-waterfall-col {
  display: flex;
  flex-direction: column;
  gap: 14px;
  animation-timing-function: linear;
  animation-iteration-count: infinite;
  will-change: transform;
  backface-visibility: hidden;
}

.mel-col-1 {
  animation-name: mel-scroll-up-1;
  animation-duration: 55s;
}

.mel-col-2 {
  animation-name: mel-scroll-up-2;
  animation-duration: 65s;
}

@keyframes mel-scroll-up-1 {
  0% { transform: translateY(0); }
  100% { transform: translateY(-50%); }
}

@keyframes mel-scroll-up-2 {
  0% { transform: translateY(0); }
  100% { transform: translateY(-50%); }
}

.mel-waterfall-window:hover .mel-waterfall-col {
  animation-play-state: paused;
}

.mel-voice-card {
  background: color-mix(in srgb, var(--paper) 92%, transparent);
  border: 1px solid var(--border-subtle);
  border-radius: var(--rad-md);
  padding: 18px 20px;
  cursor: pointer;
  text-align: left;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 12px;
  transition: border-color var(--dur-mid) var(--ease), box-shadow var(--dur-mid) var(--ease);
}

.mel-voice-card:hover {
  border-color: color-mix(in srgb, var(--ac) 60%, transparent);
  box-shadow: 0 10px 24px rgba(0, 0, 0, 0.08);
}

.mel-voice-card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 11px;
  color: var(--t2);
  letter-spacing: 0.04em;
}

.mel-voice-name {
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.mel-voice-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--ac);
  display: inline-block;
}

.mel-voice-kind {
  font-size: 10px;
  padding: 2px 8px;
  border-radius: var(--rad-full);
  background: color-mix(in srgb, var(--ac) 12%, transparent);
  color: var(--ac);
}

.mel-voice-safety { margin-top: 10px; padding: 10px 12px; border-radius: var(--rad-md); font-size: 12px; line-height: 1.6; color: var(--t2); background: color-mix(in srgb, var(--ac) 8%, transparent); border: 1px solid color-mix(in srgb, var(--ac) 22%, transparent); }
.mel-voice-safety p { margin: 0 0 6px; }
.mel-voice-safety label { display: flex; gap: 8px; align-items: flex-start; color: var(--t1); cursor: pointer; }

.mel-voice-q {
  font-size: 11px;
  color: var(--t3);
  letter-spacing: 0.06em;
  margin-top: -4px;
}

.mel-modal-question {
  font-size: 13px;
  color: var(--ac);
  letter-spacing: 0.04em;
  margin: 4px 0 10px;
  padding-bottom: 10px;
  border-bottom: 1px dashed var(--border-subtle);
}

.mel-voice-quote {
  font-family: var(--font-display);
  font-size: 15px;
  line-height: 1.65;
  color: var(--t1);
  letter-spacing: 0.02em;
  margin: 2px 0;
}

.mel-voice-card-bottom {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 11px;
  color: var(--t3);
  padding-top: 8px;
  border-top: 1px dashed var(--border-subtle);
}

.mel-voice-read {
  color: var(--ac);
  font-weight: 500;
}

.mel-modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 999;
  background: rgba(0, 0, 0, 0.6);
  backdrop-filter: blur(8px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}

.mel-modal-box {
  background: var(--paper);
  border: 1px solid var(--border-subtle);
  border-radius: var(--rad-lg);
  max-width: 640px;
  width: 100%;
  max-height: 84vh;
  overflow-y: auto;
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.3);
  padding: 30px;
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.mel-modal-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
}

.mel-modal-close {
  background: transparent;
  border: 1px solid var(--border-subtle);
  color: var(--t2);
  width: 32px;
  height: 32px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  font-size: 18px;
  line-height: 1;
  transition: all var(--dur-fast) var(--ease);
}

.mel-modal-close:hover {
  color: var(--t1);
  border-color: var(--ac);
}

.mel-modal-quote-banner {
  background: color-mix(in srgb, var(--ac) 10%, transparent);
  border-left: 3px solid var(--ac);
  padding: 12px 16px;
  border-radius: 0 var(--rad-sm) var(--rad-sm) 0;
  font-size: 15px;
  line-height: 1.6;
  font-weight: 500;
  color: var(--t1);
}

.mel-modal-full-text {
  font-size: 13.5px;
  line-height: 1.85;
  color: var(--t1);
  white-space: pre-wrap;
  word-break: break-word;
}

.mel-modal-disclaimer {
  padding-top: 14px;
  border-top: 1px solid var(--border-subtle);
  font-size: 12px;
  line-height: 1.6;
  color: var(--t3);
}

.mel-form-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.mel-form-group label {
  font-size: 12.5px;
  font-weight: 500;
  color: var(--t2);
}

.mel-form-group input,
.mel-form-group textarea {
  width: 100%;
  background: color-mix(in srgb, var(--base) 80%, transparent);
  border: 1px solid var(--border-subtle);
  border-radius: var(--rad-sm);
  color: var(--t1);
  padding: 8px 12px;
  font-family: inherit;
  font-size: 13px;
  box-sizing: border-box;
}

.mel-form-group textarea {
  min-height: 80px;
  resize: vertical;
}

.mel-doc-card {
  max-width: 760px;
  margin: 0 auto 40px;
  line-height: 1.8;
  padding: 36px 40px;
}
.mel-doc-section {
  margin-top: 26px;
  padding-top: 20px;
  border-top: 1px solid var(--border-subtle);
}
.mel-doc-h3 {
  font-size: 15px;
  font-weight: 600;
  margin: 0 0 12px;
  color: var(--t1);
  letter-spacing: 0.02em;
}
.mel-doc-list {
  margin: 0;
  padding-left: 20px;
  color: var(--t1);
  font-size: 13.5px;
  line-height: 1.85;
}
.mel-doc-list li {
  margin-bottom: 8px;
}
.mel-doc-p {
  margin: 10px 0;
  color: var(--t1);
  font-size: 13.5px;
  line-height: 1.85;
}
.mel-doc-author-box {
  background: color-mix(in srgb, var(--paper) 65%, transparent);
  border-radius: var(--rad-md);
  padding: 18px 22px;
}

@media (prefers-reduced-motion: reduce) {
  .mel *, .mel *::before, .mel *::after {
    animation: none !important;
    transition: none !important;
  }
}


/* Report layout. Use the panel width because the host can resize independently of the window. */
.mel .mel-wrap-review { width: 100%; max-width: 1016px; container-type: inline-size; }
.mel .mel-wrap-review .mel-card { max-width: none; }
.mel-review-top { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px 16px; margin-bottom: 16px; }
.mel-review-top .mel-top { margin: 0; }
.mel-review-actions { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.mel-review-actions > * { min-width: 0; max-width: 100%; }
.mel-proj-toggle { display: inline-flex; align-items: center; gap: 5px; font-size: .78rem; color: var(--t2); cursor: pointer; user-select: none; padding: 3px 6px; border-radius: 6px; }
.mel-proj-toggle input { accent-color: var(--ac); cursor: pointer; margin: 0; }
.mel-share-side .mel-proj-toggle { align-self: flex-start; padding: 2px 0; font-size: .8rem; }
.mel-history-select { font: inherit; font-size: .82rem; color: var(--t1); background: var(--paper); border: 1px solid var(--line); border-radius: 8px; padding: 6px; max-width: 185px; }
.mel .mel-share-quiet { color: var(--ac); border: 1px solid color-mix(in srgb,var(--ac) 55%,var(--line)); background: color-mix(in srgb,var(--ac) 6%,var(--paper)); box-shadow: inset 0 1px 0 color-mix(in srgb,var(--ac) 16%,transparent); }
.mel .mel-share-quiet:hover { background: color-mix(in srgb,var(--ac) 13%,var(--paper)); }
.mel .mel-cover-v2 { position: relative; text-align: start; padding: 24px clamp(15px,4cqw,38px) 18px; }
.mel .mel-cover-v2 .mel-cover-title { text-align: start; font-size: clamp(1.4rem, 4cqw, 2.7rem); text-wrap: balance; }
.mel .mel-cover-v2 .mel-prelude { max-width: none; margin-inline: 0; text-align: start; }
.mel .mel-cover-v2 .mel-emblem { display: grid; float: right; width: 46px; height: 46px; margin: 0 0 10px 14px; border: 1px solid color-mix(in srgb,var(--ac) 76%,var(--line)); border-radius: 9px; color: var(--ac); }
.mel-scope-link { display: block; margin-inline-start: auto; color: var(--ac); background: none; border: 0; cursor: pointer; font: inherit; font-size: .82rem; }
.mel-scope-link:hover { text-decoration: underline; }
.mel .mel-wrap-review .mel-domains { position: sticky; top: 0; z-index: 7; max-width: none; grid-template-columns: repeat(4, minmax(0, 1fr)); margin: 0 0 8px; padding: 8px 0; gap: 6px; background: color-mix(in srgb,var(--page) 88%,transparent); backdrop-filter: blur(10px); }
.mel-wrap-review .mel-domains .mel-dom { padding: 7px 8px; min-width: 0; gap: 3px; display: flex; }
.mel-wrap-review .mel-dom-title { white-space: normal; overflow-wrap: anywhere; line-height: 1.18; }
.mel-wrap-review .mel-dom-icon { width: 14px; height: 14px; }
.mel-wrap-review .mel-dom-count { font-size: 10px; }
.mel-direction-index { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; margin: 2px 0 18px; padding: 6px 2px 10px; border-bottom: 1px solid color-mix(in srgb,var(--line) 72%,transparent); }
.mel-direction-index > * { min-width: 0; }
.mel-dir-item { position: relative; display: inline-flex; align-items: center; }
.mel-dir-btn { display: inline-flex; align-items: center; gap: 6px; padding: 4px 9px; border-radius: 999px; border: 0; background: transparent; color: var(--t3); font: inherit; font-size: .82rem; line-height: 1.3; cursor: pointer; transition: background .15s, color .15s; }
.mel-dir-btn::before { content: ""; width: 6px; height: 6px; border-radius: 50%; flex-shrink: 0; border: 1.3px solid var(--t3); opacity: .55; }
.mel-dir-btn:hover, .mel-dir-btn[aria-expanded=true] { background: color-mix(in srgb,var(--dc) 11%,transparent); color: var(--t1); }
.mel-dir-btn.mel-direction-covered { color: var(--t1); font-weight: 500; }
.mel-dir-btn.mel-direction-covered::before { background: var(--dc); border-color: var(--dc); opacity: 1; }
.mel-dir-hint { margin-inline-start: auto; font-size: .74rem; color: var(--t3); opacity: .76; }
.mel-method-pop { position: absolute; z-index: 12; inset-inline-start: 0; top: calc(100% + 7px); width: min(304px, 84cqw); box-sizing: border-box; border: 1px solid color-mix(in srgb,var(--line) 120%,transparent); background: var(--paper); color: var(--t1); border-radius: 10px; padding: 12px 14px; box-shadow: 0 10px 30px #0004; font-size: .8rem; line-height: 1.5; text-align: start; }
body[data-ds-dark-theme] .mel .mel-method-pop { background: color-mix(in srgb,var(--paper) 98%,#000); box-shadow: 0 12px 34px #0008; }
.mel-mp-q { font-weight: 600; color: var(--t1); margin: 0 0 7px; font-size: .84rem; line-height: 1.4; }
.mel-mp-list { margin: 0 0 8px; padding-inline-start: 15px; color: var(--t2); }
.mel-mp-list li { margin: 3px 0; }
.mel-mp-src { margin: 0 0 8px; color: var(--t3); font-size: .75rem; line-height: 1.45; }
.mel-mp-foot { padding-top: 7px; border-top: 1px solid color-mix(in srgb,var(--line) 80%,transparent); font-size: .74rem; color: var(--t3); }
.mel-mp-foot.is-covered { color: var(--dc, var(--ac)); font-weight: 500; }
.mel-bento { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 18px; }
.mel .mel-wrap-review .mel-card { padding: 22px 24px; }
.mel .mel-wrap-review details.mel-card { padding: 15px 22px; }
body[data-ds-dark-theme] .mel .mel-wrap-review .mel-card { background: color-mix(in srgb,var(--paper) 96%,transparent); }
.mel .mel-bento .mel-observation { display: flex; flex-direction: column; min-width: 0; margin: 0; padding: 22px 24px 18px; scroll-margin-top: 98px; overflow: visible; overflow-wrap: anywhere; }
.mel-bento .mel-observation .mel-theme-wrap { position: relative; display: inline-block; margin: 0 0 8px; }
.mel-bento .mel-observation .mel-theme-btn { display: inline-flex; align-items: center; gap: 7px; padding: 2px 7px 2px 2px; margin: -2px 0 -2px -2px; border: 0; border-radius: 999px; background: transparent; font: inherit; font-size: .78rem; font-weight: 560; color: var(--dc, var(--ac)); letter-spacing: .02em; cursor: pointer; transition: background .15s; }
.mel-bento .mel-observation .mel-theme-btn::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: var(--dc, var(--ac)); display: inline-block; flex-shrink: 0; }
.mel-bento .mel-observation .mel-theme-btn:hover, .mel-bento .mel-observation .mel-theme-btn[aria-expanded=true] { background: color-mix(in srgb,var(--dc, var(--ac)) 12%,transparent); }
.mel-bento .mel-observation:has(.mel-method-pop) { z-index: 6; }
.mel-bento .mel-observation[data-position=lead], .mel-bento .mel-observation[data-position=tail] { grid-column: 1 / -1; display: grid; grid-template-columns: minmax(0,1.55fr) minmax(250px,.85fr); grid-template-areas: "main aside" "more more"; gap: 16px 30px; align-content: start; align-items: start; }
.mel-bento .mel-observation[data-position=lead] .mel-observation-detail, .mel-bento .mel-observation[data-position=tail] .mel-observation-detail { border-inline-start: 1px solid var(--line); padding-inline-start: 22px; display: flex; flex-direction: column; }
.mel-bento .mel-observation[data-position=lead] .mel-observation-foot, .mel-bento .mel-observation[data-position=tail] .mel-observation-foot { grid-column: 1 / -1; }
.mel-observation-detail { display: flex; flex-direction: column; flex: 1; gap: 12px; }
.mel-observation-foot { margin-top: auto; padding-top: 12px; border-top: 1px solid color-mix(in srgb,var(--line) 80%,transparent); display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.mel-observation-foot .mel-more { margin: 0; }
.mel-observation-meta { font-size: .76rem; color: var(--t3); }
.mel-observation-main { grid-area: main; min-width: 0; }
.mel-observation-aside { grid-area: aside; min-width: 0; align-self: stretch; display: flex; flex-direction: column; gap: 12px; padding-inline-start: 20px; border-inline-start: 1px solid color-mix(in srgb,var(--line) 80%,transparent); }
.mel-observation-more { grid-area: more; min-width: 0; margin-top: 16px; padding-top: 16px; border-top: 1px solid color-mix(in srgb,var(--line) 80%,transparent); animation: mel-observation-open .22s ease-out both; }
.mel-bento .mel-observation[data-expanded="true"] { grid-column: 1 / -1; animation: mel-observation-open .22s ease-out both; }
.mel-bento .mel-observation[data-expanded="true"][data-has-aside="true"] { display: grid; grid-template-columns: minmax(0,1.55fr) minmax(250px,.85fr); grid-template-areas: "main aside" "more more"; gap: 16px 30px; align-content: start; align-items: start; }
.mel-verdict { padding: 12px 14px; border-radius: 10px; border: 1px solid var(--line); background: color-mix(in srgb, var(--dc,var(--ac)) 5%, var(--paper)); }
.mel-verdict h3 { margin: 0 0 6px; font-size: .72rem; letter-spacing: .08em; color: var(--dc,var(--ac)); font-weight: 650; }
.mel-verdict p { margin: 0; font-size: .88rem; line-height: 1.65; color: var(--t2); }
.mel-verdict-counter { border-style: dashed; background: transparent; }
.mel-observation-close { position: absolute; top: 10px; right: 12px; width: 30px; height: 30px; min-height: 0; padding: 0; border-radius: 999px; font-size: 18px; line-height: 1; }
.mel-observation-more h3 { font-size: .92rem; margin: 16px 0 5px; }
.mel-cite-link { font:inherit; color:var(--dc,var(--ac)); background:transparent; padding:0; border:0; cursor:pointer; text-decoration:underline dotted; text-underline-offset:4px; overflow-wrap:anywhere; }
.mel-cite-link:hover, .mel-cite-link:focus-visible { text-decoration-style:solid; }
.mel-evidence-pager { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 6px; padding: 8px 16px; border-bottom: 1px solid var(--line); color: var(--t2); font-size: .85rem; font-variant-numeric: tabular-nums; }
.mel-evidence-pager .mel-btn { min-height: 40px; padding: 6px 10px; }
.mel-evidence-pager button:disabled { opacity: .42; cursor: default; }
.mel-observation-more .mel-evidence-pager { padding: 0 36px 10px 0; border-bottom: 0; }
.mel-observation-more > .mel-mechanism { margin-top: 0; }
.mel-detail-block { margin: 0 0 14px; }
.mel-detail-block > h3 { margin-top: 0; }
@keyframes mel-observation-open { from { opacity: .35; transform: translateY(-6px); } to { opacity: 1; transform: none; } }
.mel-evidence-body .mel-cited { border-inline-start:3px solid var(--ac); background:color-mix(in srgb,var(--ac) 9%,var(--paper)); }
.mel-observation-more .mel-cited { border-inline-start:3px solid var(--ac); background:color-mix(in srgb,var(--ac) 9%,var(--paper)); }
.mel-mechanism { line-height: 1.66; margin: 0; padding: 11px 14px; border-radius: 9px; background: color-mix(in srgb,var(--page) 48%,var(--paper)); border-inline-start: 2px solid color-mix(in srgb,var(--dc, var(--ac)) 62%,var(--line)); color: var(--t2); font-size: .88rem; }
.mel-mechanism > strong { display: block; font-size: .73rem; font-weight: 600; color: var(--t3); letter-spacing: .04em; margin-bottom: 4px; }
.mel-term-wrap { position: relative; display: inline-block; }
.mel-term { font: inherit; color: inherit; background: none; border: 0; border-bottom: 1px dashed var(--ac); padding: 0; cursor: pointer; }
.mel-term-pop { position: absolute; z-index: 9; inset-inline-start: 0; top: calc(100% + 5px); display: block; width: min(225px, 64cqw); box-sizing: border-box; border: 1px solid var(--line); background: var(--paper); color: var(--t1); border-radius: 8px; padding: 9px 10px; box-shadow: 0 8px 25px #0003; font-size: .82rem; line-height: 1.4; }
.mel-direction-index > :nth-last-child(-n+2) .mel-term-pop, .mel-observation .mel-term-pop { inset-inline-start: auto; inset-inline-end: 0; }
.mel-observation .mel-term-wrap:first-of-type .mel-term-pop { inset-inline-start: 0; inset-inline-end: auto; }
.mel-observation:has(.mel-term-pop) { z-index: 2; }
.mel-wrap-review .mel-panel > * + * { margin-top: 20px; }
.mel-wrap-review .mel-qcard, .mel-wrap-review .mel-scope-details { margin-top: 20px; margin-bottom: 0; }
.mel-wrap-review .mel-qcard { padding: 24px 26px; }
.mel-wrap-review .mel-qcard h2 { line-height: 1.56; margin-top: 6px; }
.mel-domain-advice { margin-top: 20px; border-top: 2px solid color-mix(in srgb,var(--dc) 55%,var(--line)); }
.mel-advice-head { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; margin-bottom: 16px; }
.mel-advice-head h2 { display: inline-flex; align-items: center; gap: 8px; margin: 0; font-size: 1.05rem; font-weight: 620; color: var(--t1); }
.mel-advice-head h2::before { content: ""; width: 7px; height: 7px; border-radius: 50%; background: var(--dc, var(--ac)); flex-shrink: 0; }
.mel-advice-count { font-size: .76rem; color: var(--t3); font-variant-numeric: tabular-nums; }
.mel-advice-grid { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 14px; }
.mel-advice-item { padding: 16px 18px; border-radius: 10px; background: color-mix(in srgb,var(--page) 46%,var(--paper)); border: 1px solid color-mix(in srgb,var(--line) 85%,transparent); display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.mel-advice-item.is-wide { grid-column: 1 / -1; }
.mel-advice-num { display: inline-flex; align-items: center; width: fit-content; padding: 1px 7px; border-radius: 999px; font-size: .7rem; font-weight: 600; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--dc, var(--ac)); background: color-mix(in srgb,var(--dc, var(--ac)) 12%,transparent); margin-bottom: 2px; }
.mel-advice-item h3 { margin: 0; font-size: .94rem; line-height: 1.42; font-weight: 600; color: var(--t1); }
.mel-advice-item p { margin: 0; font-size: .86rem; line-height: 1.68; color: var(--t2); white-space: pre-wrap; overflow-wrap: anywhere; }
.mel-advice-note { margin-top: 14px; padding: 14px 16px; border-radius: 10px; background: color-mix(in srgb,var(--page) 62%,var(--paper)); border: 1px solid var(--line); }
.mel-advice-note-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 8px; flex-wrap: wrap; }
.mel-advice-note-head span { font-size: .76rem; color: var(--t3); }
.mel-advice-note p { margin: 0; font-size: .86rem; line-height: 1.66; color: var(--t1); white-space: pre-wrap; overflow-wrap: anywhere; }
.mel-advice-medical { margin: 14px 0 0; padding: 10px 13px; border-radius: 8px; background: color-mix(in srgb,var(--page) 45%,var(--paper)); border: 1px solid var(--line); font-size: .78rem; color: var(--t3); line-height: 1.55; }
.mel-scope-details { scroll-margin-top: 98px; }
.mel-scope-details > summary { cursor: pointer; color: var(--t1); }
.mel-scope-details > p { color: var(--t2); margin: 8px 0; overflow-wrap: anywhere; }
.mel-evidence-overlay { position: fixed; inset: 0; overflow: hidden; z-index: 1000; display: flex; justify-content: flex-end; }
.mel-evidence-scrim { position: absolute; inset: 0; background: #0006; }
.mel-evidence-drawer { position: relative; display: flex; flex-direction: column; box-sizing: border-box; width: min(100%, 490px); height: 100%; background: var(--paper); color: var(--t1); box-shadow: -10px 0 38px #0004; animation: mel-evidence-enter .2s ease-out; }
.mel-evidence-drawer header { display: flex; align-items: start; justify-content: space-between; gap: 10px; padding: 16px 20px; border-bottom: 1px solid var(--line); }
.mel-evidence-drawer header h2 { font-size: 1.2rem; margin: 0; overflow-wrap: anywhere; }
.mel-evidence-body { overflow: auto; overscroll-behavior: contain; padding: 4px 20px 20px; overflow-wrap: anywhere; }
.mel-evidence-body h3 { font-size: .98rem; margin: 16px 0 5px; }
.mel-evidence-ref { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 5px; }
.mel-stage-setting { display: flex; align-items: center; gap: 8px; }
.mel-stage-setting label { display: flex; align-items: center; gap: 5px; }
.mel .mel-stage-info { border-radius: 50%; min-width: 25px; min-height: 25px; padding: 0; }
.mel-legacy-markdown { white-space: pre-wrap; overflow-wrap: anywhere; font: inherit; }
.mel-backdrop-in { overflow: clip; }
@keyframes mel-evidence-enter { from { transform: translateX(100%); } }
@container (max-width: 650px) {
  .mel-bento, .mel-advice-grid { grid-template-columns: minmax(0,1fr); gap: 14px; }
  .mel-bento .mel-observation[data-position=lead], .mel-bento .mel-observation[data-position=tail], .mel-bento .mel-observation[data-expanded="true"][data-has-aside="true"] { grid-template-columns: minmax(0,1fr); grid-template-areas: "main" "aside" "more"; gap: 12px; }
  .mel-observation-aside { border-inline-start: 0; padding-inline-start: 0; padding-top: 12px; border-top: 1px solid color-mix(in srgb,var(--line) 80%,transparent); }
  .mel-review-top .mel-top { width: 100%; min-width: 0; flex-wrap: wrap; }
  .mel-review-actions { min-width: 0; max-width: 100%; }
  .mel-wrap-review :is(.mel-top, .mel-corner)::before { inset-inline: 0; }
  .mel-direction-index { gap: 4px 8px; }
  .mel-dir-hint { width: 100%; margin-inline-start: 0; }
}
@media (prefers-reduced-motion: reduce) {
  .mel-evidence-drawer { animation: none; }
  .mel-ts-rot, .mel-ts-stars, .mel-ts-seal { animation: none !important; transition: none !important; }
  .mel-backdrop.is-timewarp .mel-backdrop-in { transform: none !important; filter: none !important; }
}

/* ---------- 2026.12 Kairos Pro: 时间胶囊、模型胶囊、三层关于页与进入时空过场 ---------- */
.mel-backdrop .mel-backdrop-in { transition: transform 1.2s cubic-bezier(.22,1,.36,1), filter 1.2s ease; transform-origin: 50% 62%; }
.mel-backdrop.is-timewarp .mel-backdrop-in { transform: scale(1.1); filter: saturate(0.86) brightness(0.92); }
body[data-ds-dark-theme] .mel-backdrop.is-timewarp .mel-backdrop-in { filter: saturate(0.92) brightness(0.82); }

.mel-capsules { display: flex; flex-direction: column; align-items: center; gap: 8px; width: 100%; margin-top: 2px; }
.mel-capsule-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 8px;
  width: min(100%, 360px); max-width: 100%; box-sizing: border-box; padding: 7px 14px; border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--ac) 28%, var(--line));
  background: color-mix(in srgb, var(--card) 82%, transparent);
  color: var(--t1); font: inherit; font-size: 12.5px; cursor: pointer;
  transition: border-color .2s, background .2s, transform .15s;
}
.mel-capsule-btn:hover { border-color: color-mix(in srgb, var(--ac) 60%, var(--line)); background: color-mix(in srgb, var(--card) 96%, transparent); }
.mel-capsule-btn[aria-expanded="true"] { border-color: var(--ac); box-shadow: 0 0 0 2px color-mix(in srgb, var(--ac) 14%, transparent); }
.mel-capsule-btn.is-model { font-size: 12px; color: var(--t2); border-color: var(--line); }
.mel-capsule-btn .mel-cap-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--ac); flex: none; }
.mel-capsule-btn .mel-cap-caret { font-size: 10px; color: var(--t3); }
.mel-capsule-btn .mel-cap-action { color: var(--ac); font-weight: 500; flex: none; white-space: nowrap; }
.mel-capsule-btn .mel-cap-caret { flex: none; }
.mel-capsule-btn .mel-cap-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.mel-capsule-pop {
  width: 100%; padding: 14px; border-radius: 14px;
  border: 1px solid color-mix(in srgb, var(--ac) 24%, var(--line));
  background: color-mix(in srgb, var(--card) 94%, transparent);
  box-shadow: 0 10px 28px rgba(0,0,0,.07);
  display: flex; flex-direction: column; gap: 10px; text-align: left;
}
body[data-ds-dark-theme] .mel-capsule-pop { box-shadow: 0 12px 32px rgba(0,0,0,.32); }

.mel-scale-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.mel-scale-ruler {
  display: flex; align-items: center; gap: 4px; overflow-x: auto; padding: 6px 2px 4px;
  scrollbar-width: thin;
}
.mel-scale-yr {
  position: relative; flex: none; padding: 5px 10px; border-radius: 999px;
  border: 1px solid transparent; background: transparent; color: var(--t2);
  font: inherit; font-size: 12.5px; font-variant-numeric: tabular-nums; cursor: pointer;
  transition: all .18s;
}
.mel-scale-yr:hover { color: var(--t1); background: color-mix(in srgb, var(--ac) 8%, transparent); }
.mel-scale-yr[aria-pressed="true"] {
  color: var(--ac); font-weight: 600;
  border-color: color-mix(in srgb, var(--ac) 45%, var(--line));
  background: color-mix(in srgb, var(--ac) 11%, transparent);
}
.mel-scale-yr.is-def::before {
  content: ''; display: inline-block; width: 5px; height: 5px; border-radius: 50%;
  background: var(--ac); margin-right: 5px; vertical-align: 1px;
}
.mel-scale-ytd {
  flex: none; display: inline-flex; align-items: center; gap: 5px;
  font-size: 11px; color: var(--t2); padding: 3px 8px; border-radius: 999px;
  border: 1px dashed color-mix(in srgb, var(--ac) 42%, var(--line));
  background: color-mix(in srgb, var(--ac) 5%, transparent);
}
.mel-scale-ytd::before { content: '┄'; color: var(--ac); }
.mel-help-q {
  width: 20px; height: 20px; border-radius: 50%; border: 1px solid var(--line);
  background: transparent; color: var(--t3); font: inherit; font-size: 11px; cursor: pointer;
  display: inline-flex; align-items: center; justify-content: center; flex: none;
}
.mel-help-q:hover, .mel-help-q[aria-expanded="true"] { color: var(--ac); border-color: var(--ac); }
.mel-scale-hint { margin: 0; font-size: 11.5px; line-height: 1.6; color: var(--t2); padding: 8px 10px; border-radius: 8px; background: color-mix(in srgb, var(--ac) 6%, transparent); }
.mel-dates-line { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.mel-dates-sep { flex: 0 0 18px; height: 1px; background: color-mix(in srgb, var(--ac) 45%, var(--line)); }
.mel-model-tip { margin: 0; font-size: 12px; line-height: 1.6; color: var(--t2); padding: 8px 10px; border-radius: 8px; background: color-mix(in srgb, var(--ac) 7%, transparent); }

.mel-random-tip {
  grid-column: 2; margin: 2px 0 0; padding: 8px 12px; border-radius: 10px;
  font-size: 12px; line-height: 1.6; color: var(--t2);
  border: 1px solid color-mix(in srgb, var(--ac) 28%, var(--line));
  background: color-mix(in srgb, var(--ac) 6%, var(--card));
}
.mel-about-stack { display: flex; flex-direction: column; gap: 3px; }
.mel-about-release { font-weight: 600; color: var(--t1); font-size: 13.5px; }
.mel-about-sub { font-size: 12.5px; color: var(--t2); margin: 0; }

/* 进入时空过场 */
.mel-timespace {
  position: relative; display: flex; flex-direction: column; align-items: center; justify-content: center;
  min-height: 430px; padding: 34px 20px 28px; text-align: center;
  border-radius: 20px; border: 1px solid color-mix(in srgb, var(--ac) 22%, var(--line));
  background: color-mix(in srgb, var(--card) 74%, transparent);
  backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px);
  overflow: hidden;
}
.mel-ts-stage { position: relative; width: min(290px, 78vw); height: min(290px, 78vw); display: flex; align-items: center; justify-content: center; }
.mel-ts-svg { width: 100%; height: 100%; overflow: visible; filter: drop-shadow(0 0 10px color-mix(in srgb, var(--ac) 16%, transparent)); }
.mel-ts-rot { transform-origin: 0px 0px; animation: mel-ts-spin 72s linear infinite; }
.mel-ts-stars { transform-origin: 0px 0px; animation: mel-ts-spin-rev 110s linear infinite; }
.mel-ts-arc { fill: none; stroke-width: 3; stroke-linecap: round; opacity: 0.2; transition: opacity .65s ease, stroke-dashoffset .8s ease; }
.mel-ts-arc.is-lit { opacity: 0.92; }
.mel-ts-center {
  position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center;
  pointer-events: none; padding: 0 36px;
}
.mel-ts-date { font-family: var(--font-display); font-size: 15px; letter-spacing: .08em; color: var(--ac); font-variant-numeric: tabular-nums; }
.mel-ts-seal {
  width: 52px; height: 52px; border-radius: 50%; display: flex; align-items: center; justify-content: center;
  border: 1.5px solid var(--ac); color: var(--ac); font-family: var(--font-display); font-size: 20px;
  background: color-mix(in srgb, var(--card) 90%, transparent);
  animation: mel-ts-stamp .65s cubic-bezier(.22,1,.36,1) both;
}
.mel-ts-phase { margin: 16px 0 4px; font-size: 15px; font-weight: 500; color: var(--t1); }
.mel-ts-stats { margin: 2px 0 0; font-size: 12.5px; color: var(--t2); font-variant-numeric: tabular-nums; }
.mel-ts-substage { color: var(--ac); }
.mel-ts-source-chips { display: flex; flex-wrap: wrap; justify-content: center; gap: 6px; max-width: 560px; margin: 12px auto 0; padding: 0; list-style: none; }
.mel-ts-source-chips li { display: inline-flex; align-items: center; gap: 5px; padding: 4px 9px; border: 1px solid var(--line); border-radius: 999px; font-size: 11px; line-height: 1.3; color: var(--t3); background: color-mix(in srgb, var(--card) 70%, transparent); }
.mel-ts-source-chips li[data-s="running"] { color: var(--ac); border-color: color-mix(in srgb, var(--ac) 55%, var(--line)); font-weight: 600; }
.mel-ts-source-chips li[data-s="done"] { color: var(--t2); }
.mel-ts-source-chips li[data-s="failed"] { color: #b3261e; border-color: color-mix(in srgb, #b3261e 45%, var(--line)); }
.mel-source-dot { width: 5px; height: 5px; border-radius: 50%; background: currentColor; opacity: .45; flex: 0 0 auto; }
.mel-ts-source-chips li[data-s="running"] .mel-source-dot { opacity: 1; }
.mel-ts-source-chips li[data-s="done"] .mel-source-dot { opacity: .8; }
.mel-ts-steps {
  display: flex; align-items: center; justify-content: center; gap: 14px; flex-wrap: wrap;
  margin-top: 14px; padding: 0; list-style: none; font-size: 12px; color: var(--t3);
}
.mel-ts-steps li[data-s="now"] { color: var(--ac); font-weight: 600; }
.mel-ts-steps li[data-s="done"] { color: var(--t2); }
@keyframes mel-ts-spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
@keyframes mel-ts-spin-rev { from { transform: rotate(0deg); } to { transform: rotate(-360deg); } }
@keyframes mel-ts-stamp { from { transform: scale(1.6); opacity: 0; } to { transform: scale(1); opacity: 1; } }

`;

    function ensureStyle() {
      let tag = document.querySelector('style[data-plugin-css="dsh-plugin-melete"]')
      if (!tag) {
        tag = document.createElement('style')
        tag.dataset.plugin = 'dsh-plugin-melete'
        tag.dataset.pluginCss = 'dsh-plugin-melete'
        document.head.appendChild(tag)
      }
      if (tag.textContent !== CSS) tag.textContent = CSS
    }

    // ---------- 与主机半侧通信 ----------
    async function api(path, body) {
      let res
      try {
        res = await fetch(API + path, body === undefined ? { headers: { accept: 'application/json' } } : {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
        })
      } catch (err) {
        throw Object.assign(new Error(err.message || 'network-error'), { code: 'network-error' })
      }
      const data = await res.json().catch(() => ({}))
      if (!res.ok && res.status !== 202) throw Object.assign(new Error(data.error || String(res.status)), { code: data.error })
      return data
    }

    // ---------- 小组件 ----------
    function Icon({ size }) {
      // 一圈往回的箭头：复盘，把走过的棋重新摆一遍
      return h('svg', { width: size, height: size, viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
        h('path', { d: 'M4.5 7.5A6 6 0 1 1 4 12' }),
        h('path', { d: 'M4.5 3.5v4h4' }),
        h('circle', { cx: 10, cy: 10, r: 1.4, fill: 'currentColor', stroke: 'none' }))
    }
    const LockIcon = () => h('svg', { width: 13, height: 13, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, 'aria-hidden': true },
      h('rect', { x: 3, y: 7, width: 10, height: 7, rx: 1.5 }), h('path', { d: 'M5.5 7V5a2.5 2.5 0 0 1 5 0v2' }))

    function Emblem({ style, term }) {
      return h('div', { className: 'mel-emblem' }, style === 'chinese'
        ? h('div', { className: 'mel-seal' }, term)
        : h('div', { className: 'mel-medal', 'data-glyph': style }, EMBLEM_GLYPH[style] || 'Μ'))
    }

    // ---------- 文明的建筑：用代码画出来的线描 ----------
    // 古希腊：台阶 → 立柱 → 额枋与三陇板 → 山花 → 太阳与星；中国古代：台基 → 立柱 → 斗拱 → 飞檐 → 上层 → 宝顶、月与云。
    // 每一笔带 data-s / data-e（0~1），背景随复盘记录往下滑而"长出来"；分享长图里画完整的一幅。
    function archSvgInner(style) {
      const out = []
      let layer = 'env'
      let extra = ''
      const f = n => Math.round(n * 10) / 10
      const L = (d, s, e, c) => out.push(`<path class="g ${layer}${extra} ${c || 'a1'}" pathLength="1" data-s="${s}" data-e="${e}" d="${d}"/>`)
      const C = (cx, cy, r, s, e, c) => out.push(`<circle class="g ${layer}${extra} ${c || 'a1'}" pathLength="1" data-s="${s}" data-e="${e}" cx="${cx}" cy="${cy}" r="${r}"/>`)
      const dot = (x, y, r, s) => out.push(`<circle class="star env" data-k="fade" data-s="${s}" data-e="${f(s + 0.06)}" cx="${x}" cy="${y}" r="${r}"/>`)
      const stars = [[120, 90, 1.6], [210, 160, 1.1], [330, 70, 1.3], [470, 120, 1], [760, 80, 1.4], [840, 150, 1], [1080, 110, 1.5], [1130, 240, 1.1], [60, 260, 1.2], [690, 40, 1]]
      if (style === 'chinese') {
        // 远山三层、水波
        ;[[560, 120, 0.4, 0], [610, 80, 1.9, 0.03], [650, 50, 3.1, 0.06]].forEach(([base, amp, p, s]) => {
          let d = ''
          for (let x = 0; x <= 1200; x += 12) {
            const ridge = Math.abs(Math.sin(x * 0.0055 + p)) * 0.72 + Math.abs(Math.sin(x * 0.017 + p * 1.7)) * 0.28
            d += `${x ? ' L' : 'M'}${x} ${f(base - ridge * amp)}`
          }
          L(d, s, f(s + 0.14), 'a2')
        })
        for (let i = 0; i < 3; i++) {
          let d = ''
          for (let x = 40; x <= 1160; x += 16) d += `${x > 40 ? ' L' : 'M'}${x} ${f(722 + i * 20 + Math.sin(x * 0.02 + i * 2) * 3)}`
          L(d, 0.02 + i * 0.03, 0.14 + i * 0.03, 'a2 thin')
        }
        // 台基与台阶
        layer = 'bld'
        L('M330 700 L330 655 L870 655 L870 700', 0.05, 0.16)
        L('M318 655 L882 655', 0.08, 0.18)
        for (let i = 0; i < 4; i++) L(`M${556 - i * 6} ${700 - i * 11} L${644 + i * 6} ${700 - i * 11}`, 0.1 + i * 0.015, 0.2 + i * 0.015, 'a1 thin')
        // 一层立柱、栏杆
        ;[410, 530, 670, 790].forEach((x, i) => {
          const s = 0.18 + i * 0.03
          L(`M${x - 6} 655 L${x - 6} 470`, s, s + 0.18); L(`M${x + 6} 655 L${x + 6} 470`, s, s + 0.18)
        })
        L('M416 600 L524 600 M536 600 L664 600 M676 600 L784 600', 0.32, 0.42, 'a1 thin')
        L('M416 626 L524 626 M676 626 L784 626', 0.33, 0.43, 'a1 thin')
        for (let x = 430; x < 784; x += 18) if (x < 524 || x > 676) L(`M${x} 600 L${x} 626`, 0.36, 0.46, 'a1 thin')
        // 额枋、斗拱
        L('M380 470 L820 470 L820 452 L380 452 Z', 0.42, 0.5)
        for (let x = 400; x <= 800; x += 40) L(`M${x - 12} 452 L${x - 12} 444 L${x + 12} 444 L${x + 12} 452 M${x - 6} 444 L${x - 6} 437 L${x + 6} 437 L${x + 6} 444`, 0.46 + (x - 400) * 0.0002, 0.56, 'a1 thin')
        // 一层飞檐
        L('M262 400 Q300 432 380 436 L820 436 Q900 432 938 400', 0.52, 0.62)
        L('M262 400 Q252 386 268 380 M938 400 Q948 386 932 380', 0.6, 0.64)
        L('M380 436 Q452 404 500 362 L700 362 Q748 404 820 436', 0.55, 0.65)
        for (let i = 1; i < 8; i++) { const x = 380 + i * 55; L(`M${x} 436 L${f(500 + (x - 380) * 200 / 440)} 362`, 0.58, 0.66, 'a1 thin') }
        L('M488 362 L712 362 M488 362 Q474 358 478 342 M712 362 Q726 358 722 342', 0.62, 0.68)
        // 二层
        L('M545 362 L545 292 M655 362 L655 292', 0.66, 0.73)
        L('M520 292 L680 292 L680 280 L520 280 Z', 0.71, 0.76)
        L('M440 276 Q472 298 530 300 L670 300 Q728 298 760 276', 0.74, 0.82)
        L('M440 276 Q432 264 446 260 M760 276 Q768 264 754 260', 0.8, 0.84)
        L('M530 300 Q574 256 600 198 Q626 256 670 300', 0.77, 0.87)
        // 宝顶、月、云、雁
        L('M600 198 L600 166', 0.86, 0.9); C(600, 158, 8, 0.88, 0.92); C(600, 140, 4, 0.9, 0.93)
        layer = 'env'
        extra = ' deco'
        C(930, 172, 54, 0.88, 0.97); C(930, 172, 42, 0.92, 0.99, 'a2 thin')
        L('M136 236 q18 -28 48 -12 q14 -26 44 -10 q26 -12 34 14 q22 4 12 24 L136 252 q-16 -6 0 -16', 0.9, 1, 'a2')
        L('M1010 300 q14 -20 36 -9 q12 -18 34 -6 q18 -6 22 12 L1010 310 q-10 -4 0 -10', 0.92, 1, 'a2')
        L('M780 120 l10 6 l10 -6 M812 104 l8 5 l8 -5 M842 126 l7 4 l7 -4', 0.94, 1, 'a1 thin')
      } else if (style === 'babylonian') {
        // 幼发拉底河
        for (let i = 0; i < 3; i++) {
          let d = ''
          for (let x = 0; x <= 1200; x += 16) d += `${x ? ' L' : 'M'}${x} ${f(726 + i * 20 + Math.sin(x * 0.022 + i * 1.3) * 3.5)}`
          L(d, 0.01 + i * 0.03, 0.13 + i * 0.03, 'a2')
        }
        // 四层塔庙（ziggurat），一层一层往上垒
        layer = 'bld'
        ;[[290, 910, 620, 700], [352, 848, 540, 620], [414, 786, 460, 540], [476, 724, 380, 460]].forEach(([x1, x2, y1, y2], i) => {
          const s = f(0.05 + i * 0.11)
          L(`M${x1} ${y2} L${x1 + 6} ${y1} L${x2 - 6} ${y1} L${x2} ${y2}`, s, f(s + 0.14))
          for (let y = y1 + 16; y < y2; y += 16) L(`M${x1 + 8} ${y} L552 ${y} M648 ${y} L${x2 - 8} ${y}`, f(s + 0.06), f(s + 0.16), 'a1 thin')
          for (let x = x1 + 34; x < x2 - 20; x += 44) if (x < 546 || x > 654) L(`M${x} ${y2} L${x} ${y1 + 3}`, f(s + 0.08), f(s + 0.18), 'a1 thin')
        })
        // 正中的大台阶
        L('M554 700 L580 380 M646 700 L620 380', 0.5, 0.62)
        for (let y = 688; y > 386; y -= 16) { const k = (700 - y) / 320; L(`M${f(554 + 26 * k)} ${y} L${f(646 - 26 * k)} ${y}`, f(0.54 + (688 - y) * 0.0004), 0.68, 'a1 thin') }
        // 顶上的神殿与阶梯状雉堞
        L('M540 380 L540 316 L660 316 L660 380', 0.64, 0.74)
        L('M584 380 L584 346 A16 16 0 0 1 616 346 L616 380', 0.7, 0.78)
        let cren = 'M536 316'
        for (let x = 536; x < 664; x += 16) cren += ` L${x} 304 L${x + 4} 304 L${x + 4} 294 L${x + 12} 294 L${x + 12} 304 L${x + 16} 304 L${x + 16} 316`
        L(cren, 0.76, 0.86)
        // 新月、沙玛什之星、椰枣树
        layer = 'env'
        extra = ' deco'
        L('M944 122 A52 52 0 1 0 1000 214 A42 42 0 1 1 944 122', 0.86, 0.95)
        for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4, r = i % 2 ? 14 : 24; L(`M850 112 L${f(850 + Math.cos(a) * r)} ${f(112 + Math.sin(a) * r)}`, f(0.9 + i * 0.006), f(0.95 + i * 0.006)) }
        extra = ''
        ;[[150, 1], [1050, -1]].forEach(([x, k], i) => {
          L(`M${x} 712 Q${x + 12 * k} 610 ${x} 520`, f(0.88 + i * 0.02), f(0.95 + i * 0.02), 'a2')
          L(`M${x} 520 Q${x - 40} 500 ${x - 70} 530 M${x} 520 Q${x + 40} 500 ${x + 70} 530 M${x} 520 Q${x - 26} 480 ${x - 52} 478 M${x} 520 Q${x + 26} 480 ${x + 52} 478 M${x} 520 Q${x + 4} 486 ${x + 4} 460`, f(0.92 + i * 0.02), f(0.99), 'a2 thin')
        })
      } else if (style === 'egyptian') {
        // 尼罗河与远处的金字塔
        for (let i = 0; i < 3; i++) {
          let d = ''
          for (let x = 0; x <= 1200; x += 16) d += `${x ? ' L' : 'M'}${x} ${f(728 + i * 20 + Math.sin(x * 0.026 + i * 2.1) * 3)}`
          L(d, 0.01 + i * 0.03, 0.13 + i * 0.03, 'a2')
        }
        L('M30 704 L160 566 L290 704 M160 566 L196 704', 0.03, 0.15, 'a2')
        L('M910 704 L1040 552 L1170 704 M1040 552 L1008 704', 0.05, 0.17, 'a2')
        // 吉萨大金字塔：一层层石块往上垒，最后放上塔尖
        layer = 'bld'
        L('M250 700 L950 700', 0.03, 0.1)
        L('M300 700 L600 236 M900 700 L600 236', 0.08, 0.6)
        for (let y = 678, n = 0; y > 262; y -= 22, n++) {
          const k = (700 - y) / 464, xl = 300 + 300 * k, xr = 900 - 300 * k
          L(`M${f(xl)} ${y} L${f(xr)} ${y}`, f(0.08 + n * 0.026), f(0.16 + n * 0.026), 'a1 thin')
        }
        L('M588 590 L588 566 L612 566 L612 590 M592 566 L600 556 L608 566', 0.62, 0.7, 'a1 thin')
        L('M582 264 L600 236 L618 264 Z', 0.78, 0.86)
        L('M600 236 L600 218 M592 226 L600 214 L608 226', 0.84, 0.9, 'a1 thin')
        // 两座方尖碑
        L('M226 700 L233 470 L247 470 L254 700 M233 470 L240 448 L247 470 M946 700 L953 470 L967 470 L974 700 M953 470 L960 448 L967 470', 0.66, 0.82)
        L('M240 500 L240 680 M960 500 L960 680', 0.74, 0.86, 'a1 thin')
        // 太阳与飞鸟
        layer = 'env'
        extra = ' deco'
        C(980, 168, 46, 0.86, 0.95)
        for (let i = 0; i < 9; i++) { const a = Math.PI * (0.15 + i * 0.0875); L(`M${f(980 + Math.cos(a) * 58)} ${f(168 + Math.sin(a) * 58)} L${f(980 + Math.cos(a) * 82)} ${f(168 + Math.sin(a) * 82)}`, f(0.9 + i * 0.004), f(0.95 + i * 0.004), 'a1 thin') }
        L('M180 200 l12 8 l12 -8 M214 180 l10 6 l10 -6 M244 206 l8 5 l8 -5', 0.94, 1, 'a1 thin')
      } else if (style === 'indian') {
        // 莲池
        for (let i = 0; i < 3; i++) {
          let d = ''
          for (let x = 0; x <= 1200; x += 16) d += `${x ? ' L' : 'M'}${x} ${f(728 + i * 20 + Math.sin(x * 0.02 + i * 1.6) * 3)}`
          L(d, 0.01 + i * 0.03, 0.13 + i * 0.03, 'a2')
        }
        // 台基、栏楯
        layer = 'bld'
        L('M320 700 L880 700 M332 700 L332 652 L868 652 L868 700', 0.04, 0.16)
        L('M338 640 L862 640 M338 626 L862 626', 0.14, 0.24, 'a1 thin')
        for (let x = 346; x <= 856; x += 26) L(`M${x} 652 L${x} 618`, f(0.16 + (x - 346) * 0.0002), 0.3, 'a1 thin')
        // 鼓座与覆钵（anda）
        L('M372 618 L828 618 L828 590 L372 590 Z', 0.26, 0.34)
        L('M390 590 A210 210 0 0 1 810 590', 0.32, 0.54)
        L('M430 590 A170 170 0 0 1 770 590', 0.4, 0.56, 'a1 thin')
        // 平头与三重伞盖
        L('M562 380 L562 348 L638 348 L638 380 M562 364 L638 364 M581 348 L581 380 M600 348 L600 380 M619 348 L619 380', 0.54, 0.62)
        L('M600 348 L600 246 M556 334 Q600 318 644 334 M566 304 Q600 290 634 304 M578 274 Q600 262 622 274', 0.6, 0.74)
        // 两座塔门（torana）
        ;[[210, 290], [910, 990]].forEach(([a, b], i) => {
          const s = f(0.64 + i * 0.03)
          L(`M${a} 700 L${a} 400 M${b} 700 L${b} 400`, s, f(s + 0.12))
          ;[400, 432, 464].forEach((y, j) => L(`M${a - 30} ${y + 6} Q${a - 34} ${y - 6} ${a - 22} ${y - 4} L${b + 22} ${y - 4} Q${b + 34} ${y - 6} ${b + 30} ${y + 6} M${a - 22} ${y + 8} L${b + 22} ${y + 8}`, f(s + 0.1 + j * 0.03), f(s + 0.18 + j * 0.03)))
          L(`M${(a + b) / 2} 396 L${(a + b) / 2} 376 M${(a + b) / 2 - 10} 382 L${(a + b) / 2} 372 L${(a + b) / 2 + 10} 382`, f(s + 0.18), f(s + 0.22), 'a1 thin')
        })
        // 太阳、莲花、飞鸟
        layer = 'env'
        extra = ' deco'
        C(980, 160, 44, 0.86, 0.95); C(980, 160, 56, 0.9, 0.97, 'a2 thin')
        extra = ''
        ;[130, 250, 950, 1070].forEach((x, i) => L(`M${x - 18} 718 Q${x - 14} 700 ${x} 694 Q${x + 14} 700 ${x + 18} 718 M${x - 8} 718 Q${x} 690 ${x + 8} 718 M${x - 26} 720 Q${x} 728 ${x + 26} 720`, f(0.9 + i * 0.02), f(0.96 + i * 0.01), 'a1 thin'))
        extra = ' deco'
        L('M760 120 l10 6 l10 -6 M792 102 l8 5 l8 -5 M822 124 l7 4 l7 -4', 0.94, 1, 'a1 thin')
      } else if (style === 'roman') {
        // 七丘与台伯河
        let hills = 'M0 640'
        for (let i = 0; i < 7; i++) { const x = i * 172; hills += ` Q${x + 86} ${f(560 + (i % 3) * 18)} ${x + 172} 640` }
        L(hills, 0, 0.14, 'a2')
        for (let i = 0; i < 2; i++) {
          let d = ''
          for (let x = 0; x <= 1200; x += 16) d += `${x ? ' L' : 'M'}${x} ${f(732 + i * 22 + Math.sin(x * 0.024 + i * 1.9) * 3)}`
          L(d, 0.02 + i * 0.03, 0.14 + i * 0.03, 'a2')
        }
        // 圆形剧场的立面：三层拱廊，一层一层往上
        layer = 'bld'
        L('M250 700 L950 700 L950 688 L250 688 Z', 0.03, 0.12)
        const xs = Array.from({ length: 9 }, (_, i) => 270 + i * 82.5)
        ;[[688, 560], [560, 436], [436, 316]].forEach(([yb, yt], k) => {
          const s = f(0.12 + k * 0.2)
          L(`M262 ${yt + 8} L938 ${yt + 8} M258 ${yt} L942 ${yt}`, f(s + 0.08), f(s + 0.16))
          L(xs.map(x => `M${f(x)} ${yb} L${f(x)} ${yt + 8}`).join(' '), s, f(s + 0.14))
          const arches = []
          for (let i = 0; i < 8; i++) {
            const xl = f(xs[i] + 13), xr = f(xs[i + 1] - 13), r = f((xr - xl) / 2), ys = yb - 64
            arches.push(`M${xl} ${yb} L${xl} ${ys} A${r} ${r} 0 0 1 ${xr} ${ys} L${xr} ${yb}`)
          }
          L(arches.join(' '), f(s + 0.06), f(s + 0.2))
        })
        // 顶层阁楼、方窗与遮阳篷的桅杆
        L('M262 316 L262 262 L938 262 L938 316', 0.76, 0.84)
        L(xs.slice(0, 8).filter((_, i) => i % 2 === 0).map(x => `M${f(x + 34)} 296 L${f(x + 34)} 280 L${f(x + 48)} 280 L${f(x + 48)} 296 Z`).join(' '), 0.8, 0.86, 'a1 thin')
        L('M254 262 L946 262 L946 252 L254 252 Z', 0.82, 0.88)
        L(xs.map(x => `M${f(x)} 252 L${f(x)} 230`).join(' '), 0.85, 0.9, 'a1 thin')
        // 太阳、月桂与柏树
        layer = 'env'
        extra = ' deco'
        C(980, 166, 48, 0.86, 0.95)
        L('M920 230 Q980 262 1040 230', 0.9, 0.96, 'a2')
        for (let i = 0; i < 5; i++) { const x = 932 + i * 24, y = 238 + Math.abs(2 - i) * -4 + 10; L(`M${x} ${y} q-6 -12 2 -20 M${x} ${y} q10 -8 16 -2`, f(0.92 + i * 0.01), 0.98, 'a2 thin') }
        extra = ''
        ;[120, 168, 1032, 1080].forEach((x, i) => L(`M${x} 640 Q${x - 18} 560 ${x} ${470 - (i % 2) * 30} Q${x + 18} 560 ${x} 640`, f(0.9 + i * 0.02), f(0.96 + i * 0.01), 'a2'))
      } else if (style === 'maya') {
        // 热带雨林冠层与天坑（Cenote）水波
        for (let i = 0; i < 3; i++) {
          let d = ''
          for (let x = 0; x <= 1200; x += 18) d += `${x ? ' L' : 'M'}${x} ${f(724 + i * 20 + Math.sin(x * 0.025 + i * 1.8) * 3.5)}`
          L(d, 0.02 + i * 0.03, 0.14 + i * 0.03, 'a2')
        }
        // 雨林树冠天际线
        ;[[660, 50, 0.5, 0], [680, 30, 2.2, 0.04]].forEach(([base, amp, p, s]) => {
          let d = ''
          for (let x = 0; x <= 1200; x += 20) {
            const crown = Math.sin(x * 0.02 + p) * 0.6 + Math.cos(x * 0.05 + p) * 0.4
            d += `${x ? ' L' : 'M'}${x} ${f(base - crown * amp)}`
          }
          L(d, s, f(s + 0.14), 'a2')
        })
        // 奇琴伊察库库尔坎金字塔（九层阶梯平台）
        layer = 'bld'
        const tiers = 9
        for (let i = 0; i < tiers; i++) {
          const y1 = 700 - i * 28, y2 = 700 - (i + 1) * 28
          const x1 = 340 + i * 18, x2 = 860 - i * 18
          const tx1 = 340 + (i + 1) * 18, tx2 = 860 - (i + 1) * 18
          L(`M${x1} ${y1} L${tx1} ${y2} L${tx2} ${y2} L${x2} ${y1}`, 0.06 + i * 0.04, 0.18 + i * 0.04)
        }
        // 中央登庙神阶
        L('M565 700 L580 448 M635 700 L620 448', 0.42, 0.55)
        for (let i = 0; i <= 18; i++) {
          const t = i / 18, y = 700 - t * 252
          const lx = 565 + t * 15, rx = 635 - t * 15
          L(`M${f(lx)} ${f(y)} L${f(rx)} ${f(y)}`, 0.44 + t * 0.15, 0.52 + t * 0.15, 'a1 thin')
        }
        // 羽蛇神首饰基石（阶梯底端的库库尔坎蛇首）
        L('M560 700 Q552 688 565 684 M640 700 Q648 688 635 684', 0.6, 0.68)
        // 顶层神殿与三重石门
        L('M530 448 L530 380 L670 380 L670 448', 0.64, 0.74)
        L('M520 380 L680 380 L680 366 L520 366 Z', 0.72, 0.78)
        L('M540 366 L660 366 L660 354 L540 354 Z', 0.76, 0.82, 'a1 thin')
        ;[550, 590, 630].forEach((x, i) => {
          L(`M${x} 448 L${x} 408 L${x + 20} 408 L${x + 20} 448`, 0.78 + i * 0.03, 0.86 + i * 0.03)
        })
        // 雨林双翼的棕榈树剪影
        layer = 'env'
        extra = ' deco'
        ;[140, 200, 1000, 1060].forEach((x, i) => {
          const s = 0.86 + i * 0.025
          L(`M${x} 700 Q${x + (i < 2 ? -15 : 15)} 580 ${x} 500`, s, s + 0.08, 'a2')
          for (let fwd of [-1, 1]) {
            L(`M${x} 500 Q${x + fwd * 40} 480 ${x + fwd * 60} 510`, s + 0.02, s + 0.09, 'a2 thin')
            L(`M${x} 500 Q${x + fwd * 35} 460 ${x + fwd * 50} 480`, s + 0.03, s + 0.1, 'a2 thin')
          }
        })
        extra = ''
      } else if (style === 'inca') {
        // 安第斯瓦纳比丘峰与群山轮廓
        L('M200 700 L380 460 L480 540 L580 230 Q600 200 620 230 L740 500 L880 430 L1020 700', 0.02, 0.22, 'a2')
        L('M580 230 L600 320 L620 230', 0.18, 0.26, 'a2 thin')
        ;[[380, 460, 410, 520], [740, 500, 770, 560], [880, 430, 910, 510]].forEach(([x1, y1, x2, y2], i) => {
          L(`M${x1} ${y1} L${x2} ${y2}`, 0.2 + i * 0.02, 0.28 + i * 0.02, 'a2 thin')
        })
        // 乌鲁班巴河水谷
        for (let i = 0; i < 3; i++) {
          let d = ''
          for (let x = 0; x <= 1200; x += 18) d += `${x ? ' L' : 'M'}${x} ${f(724 + i * 20 + Math.sin(x * 0.02 + i * 2) * 3)}`
          L(d, 0.04 + i * 0.03, 0.16 + i * 0.03, 'a2')
        }
        // 马丘比丘层叠农业梯田（Andenes）
        layer = 'bld'
        ;[[260, 940, 700, 665], [290, 910, 665, 630], [330, 870, 630, 595], [370, 830, 595, 560], [420, 780, 560, 525]].forEach(([x1, x2, y1, y2], i) => {
          const s = 0.18 + i * 0.06
          L(`M${x1} ${y1} L${x1 + 20} ${y2} L${x2 - 20} ${y2} L${x2} ${y1}`, s, s + 0.12)
          for (let x = x1 + 50; x < x2 - 40; x += 60) {
            L(`M${x} ${y1} L${x + 10} ${y2}`, s + 0.04, s + 0.1, 'a1 thin')
          }
        })
        // 太阳神庙弧形石墙与拴日石平台（Torreón & Intihuatana）
        L('M470 525 Q520 450 600 450 Q680 450 730 525', 0.52, 0.64)
        L('M480 450 L720 450 L720 410 L480 410 Z', 0.62, 0.72)
        // 经典印加梯形窗与梯形石门（上窄下宽）
        ;[520, 590, 660].forEach((x, i) => {
          L(`M${x - 8} 450 L${x - 6} 420 L${x + 6} 420 L${x + 8} 450 Z`, 0.72 + i * 0.03, 0.8 + i * 0.03)
        })
        // 顶层尖峰处的仪式石台
        L('M575 410 L585 365 L615 365 L625 410', 0.8, 0.88)
        L('M595 365 L595 340 L605 340 L605 365', 0.86, 0.92)
      } else {
        // 爱琴海的波
        for (let i = 0; i < 3; i++) {
          let d = ''
          for (let x = 0; x <= 1200; x += 16) d += `${x ? ' L' : 'M'}${x} ${f(724 + i * 20 + Math.sin(x * 0.03 + i * 1.7) * 4)}`
          L(d, 0.01 + i * 0.03, 0.13 + i * 0.03, 'a2')
        }
        // 三级台阶
        layer = 'bld'
        ;[[240, 960, 680, 700], [262, 938, 660, 680], [284, 916, 640, 660]].forEach(([x1, x2, y1, y2], i) =>
          L(`M${x1} ${y2} L${x1} ${y1} L${x2} ${y1} L${x2} ${y2}`, 0.03 + i * 0.04, 0.14 + i * 0.04))
        // 六根多立克柱
        for (let i = 0; i < 6; i++) {
          const cx = 330 + i * 108, s = 0.16 + i * 0.035, e = s + 0.24, yb = 640, yt = 372
          L(`M${cx - 24} ${yb} L${cx - 21} ${yt}`, s, e); L(`M${cx + 24} ${yb} L${cx + 21} ${yt}`, s, e)
          L(`M${cx - 8} ${yb} L${cx - 7} ${yt + 4}`, s + 0.02, e, 'a1 thin'); L(`M${cx + 8} ${yb} L${cx + 7} ${yt + 4}`, s + 0.02, e, 'a1 thin')
          L(`M${cx - 21} ${yt} Q${cx - 30} ${yt - 4} ${cx - 32} ${yt - 14} L${cx + 32} ${yt - 14} Q${cx + 30} ${yt - 4} ${cx + 21} ${yt} M${cx - 34} ${yt - 14} L${cx - 34} ${yt - 24} L${cx + 34} ${yt - 24} L${cx + 34} ${yt - 14}`, f(e - 0.03), f(e + 0.05))
        }
        // 额枋、三陇板、檐口
        L('M280 348 L920 348 L920 318 L280 318 Z', 0.56, 0.64)
        for (let k = 0; k <= 10; k++) { const x = 330 + k * 54; L(`M${x - 7} 314 L${x - 7} 288 M${x} 314 L${x} 288 M${x + 7} 314 L${x + 7} 288`, f(0.6 + k * 0.008), f(0.68 + k * 0.006), 'a1 thin') }
        L('M280 318 L280 282 M920 318 L920 282', 0.6, 0.66)
        L('M268 282 L932 282 L932 272 L268 272 Z', 0.66, 0.74)
        // 山花与顶饰
        L('M268 272 L600 166 L932 272', 0.7, 0.84)
        L('M320 262 L600 182 L880 262 Z', 0.74, 0.86, 'a1 thin')
        L('M600 166 L600 146 M600 150 Q590 140 586 128 M600 150 Q610 140 614 128 M268 272 L256 256 M932 272 L944 256', 0.84, 0.9)
        // 太阳、月桂
        layer = 'env'
        extra = ' deco'
        C(980, 172, 56, 0.86, 0.95)
        for (let i = 0; i < 12; i++) {
          const a = i * Math.PI / 6
          L(`M${f(980 + Math.cos(a) * 70)} ${f(172 + Math.sin(a) * 70)} L${f(980 + Math.cos(a) * 86)} ${f(172 + Math.sin(a) * 86)}`, f(0.9 + i * 0.004), f(0.95 + i * 0.004), 'a1 thin')
        }
        L('M150 300 Q190 220 270 190', 0.9, 0.98, 'a2')
        for (let i = 0; i < 6; i++) { const x = 160 + i * 18, y = 280 - i * 15; L(`M${x} ${y} q-14 -6 -18 -20 M${x} ${y} q12 -10 26 -8`, f(0.92 + i * 0.01), f(0.97 + i * 0.005), 'a2 thin') }
      }
      stars.forEach(([x, y, r], i) => dot(x, y, r, f(0.9 + i * 0.008)))
      return out.join('')
    }

    // 分享长图的装饰带：古希腊回纹（meander），中国古代回字纹
    function ornamentSvg(style, width) {
      const u = 28, n = Math.floor(width / u)
      let d = `M0 1 L${n * u} 1 M0 27 L${n * u} 27`
      for (let i = 0; i < n; i++) {
        const x = i * u
        d += style === 'chinese'
          ? ` M${x + 4} 22 L${x + 4} 6 L${x + 24} 6 L${x + 24} 22 L${x + 10} 22 L${x + 10} 12 L${x + 18} 12 L${x + 18} 17`
          : style === 'babylonian' ? ` M${x} 22 L${x} 14 L${x + 6} 14 L${x + 6} 8 L${x + 14} 8 L${x + 14} 14 L${x + 20} 14 L${x + 20} 22`
          : style === 'egyptian' ? ` M${x + 4} 24 L${x + 4} 12 Q${x + 10} 2 ${x + 16} 12 L${x + 16} 24 M${x + 10} 16 L${x + 10} 20`
          : style === 'indian' ? ` M${x} 22 Q${x + 7} 4 ${x + 14} 22 Q${x + 21} 4 ${x + 28} 22`
          : style === 'roman' ? ` M${x} 18 C${x + 6} 4 ${x + 18} 4 ${x + 18} 14 C${x + 18} 20 ${x + 10} 20 ${x + 10} 14`
          : style === 'maya' ? ` M${x} 22 L${x} 6 L${x + 22} 6 L${x + 22} 16 L${x + 10} 16 L${x + 10} 10 L${x + 16} 10`
          : style === 'inca' ? ` M${x} 22 L${x + 7} 6 L${x + 14} 22 L${x + 21} 6 L${x + 28} 22 M${x + 7} 14 L${x + 21} 14`
          : ` M${x} 22 L${x} 6 L${x + 20} 6 L${x + 20} 18 L${x + 8} 18 L${x + 8} 12 L${x + 14} 12`
      }
      return `<svg class="pc-orn" width="${n * u}" height="28" viewBox="0 0 ${n * u} 28" aria-hidden="true"><path d="${d}" fill="none" stroke="currentColor" stroke-width="2"/></svg>`
    }

    // ---------- 背景里的生机：云、动物、人、日月（2026-11-08 发起人要求） ----------
    // 一开始就画全，不随滚动生长；鼠标靠近时：云被拨开，动物和人跑开，鸟飞走，过一会儿慢慢回到原处。
    const LIFE_SHAPES = {
      cloud: 'M-50 0 Q-54 -18 -32 -20 Q-28 -38 -6 -34 Q6 -50 26 -36 Q48 -40 48 -18 Q62 -12 54 0 Z',
      xiangyun: 'M-40 0 Q-46 -14 -30 -16 Q-30 -30 -14 -28 Q-6 -40 10 -30 Q24 -36 28 -22 Q42 -22 40 -8 Q46 0 36 2 L-36 2 Q-44 2 -40 0 M-14 -14 Q-6 -20 0 -12 Q4 -6 -2 -4',
      bird: 'M-10 0 Q-5 -7 0 0 Q5 -7 10 0',
      person: 'M-4 -34 a4 4 0 1 0 8 0 a4 4 0 1 0 -8 0 M0 -30 L0 -14 M0 -25 L-7 -17 M0 -25 L7 -18 M0 -14 L-6 0 M0 -14 L6 0',
      robed: 'M-4 -34 a4 4 0 1 0 8 0 a4 4 0 1 0 -8 0 M-3 -29 L-8 0 L8 0 L3 -29 Z M-2 -24 L-9 -15 M2 -24 L9 -16',
      dolphin: 'M-26 0 Q-10 -20 14 -9 Q22 -7 26 -12 M14 -9 Q18 -1 26 1 M-3 -13 L1 -21 L5 -12 M-26 0 L-32 -6 M-26 0 L-32 5',
      sailboat: 'M-30 0 L30 0 L22 10 L-22 10 Z M0 0 L0 -52 L26 -6 Z M0 -46 L-20 -8 L0 -8',
      crane: 'M-22 -14 Q-2 -24 18 -16 Q8 -8 -14 -10 Z M14 -17 Q20 -30 22 -42 L28 -42 M-2 -11 L-4 2 M4 -11 L6 2',
      fisher: 'M-32 0 Q0 12 32 0 M8 0 L8 -16 M5 -20 a3 3 0 1 0 6 0 a3 3 0 1 0 -6 0 M8 -12 L28 -32',
      deer: 'M-20 0 L-18 -16 Q0 -22 14 -16 L14 0 M14 -16 L20 -28 L24 -26 M20 -28 L18 -36 M20 -28 L26 -34 M-18 -16 L-24 -14 M-4 -18 L-4 0',
      lion: 'M-24 0 L-22 -14 Q-8 -18 7 -16 M-14 -15 L-14 0 M0 -16 L0 0 M14 -11 L16 0 M-22 -14 Q-32 -20 -34 -10 L-30 -8 M7 -16 L4 -20 L7 -24 L5 -28 L10 -30 L12 -34 L17 -31 L22 -34 L23 -29 L28 -28 L26 -23 L30 -20 L25 -17 L26 -12 L20 -12 L18 -9 L14 -11 L10 -9 Z M14 -24 Q20 -25 22 -19 Q22 -15 17 -15',
      camel: 'M-24 0 L-22 -18 Q-16 -32 -8 -18 Q0 -32 8 -18 L18 -20 L24 -32 L30 -30 L24 -16 L22 0 M-10 -16 L-10 0 M10 -16 L10 0',
      reedboat: 'M-34 -6 Q0 12 34 -6 M-34 -6 Q-36 -12 -30 -14 M34 -6 Q36 -12 30 -14 M-8 0 L-8 -16 M-11 -20 a3 3 0 1 0 6 0 a3 3 0 1 0 -6 0',
      elephant: 'M-26 0 L-26 -18 Q-26 -34 -6 -34 Q14 -34 16 -24 Q24 -20 24 -8 Q26 0 22 4 M16 -24 L16 0 M-16 -8 L-16 0 M-4 -8 L-4 0 M-26 -16 L-30 -10',
      peacock: 'M-6 0 L-6 -10 Q-6 -20 4 -20 L6 -30 L8 -30 L8 -20 M-6 -10 Q-34 -20 -36 -46 M-6 -10 Q-28 -30 -20 -52 M-6 -10 Q-18 -36 -2 -54 M-39 -46 a3 3 0 1 0 6 0 a3 3 0 1 0 -6 0 M-23 -52 a3 3 0 1 0 6 0 a3 3 0 1 0 -6 0',
      duck: 'M-12 0 Q-12 -10 0 -10 L6 -16 Q12 -18 12 -12 L16 -12 L10 -8 Q14 0 4 2 Z',
      felucca: 'M-30 0 Q0 10 30 0 M-4 0 L-4 -46 M-24 -6 L16 -52 L-4 -6',
      ibis: 'M-16 -18 Q-4 -27 8 -20 Q0 -12 -14 -14 Z M-16 -18 L-23 -15 M6 -20 Q12 -26 12 -34 Q12 -40 18 -38 Q24 -34 26 -24 M-4 -14 L-6 0 M2 -15 L4 0',
      cat: 'M-14 0 Q-16 -14 -4 -16 L-6 -24 L-1 -19 L3 -24 L2 -15 Q12 -10 10 0 M10 -2 Q22 -4 20 -16',
      horse: 'M-24 0 L-22 -14 Q-6 -20 12 -16 L18 -28 L24 -30 L26 -24 L20 -14 L20 0 M-22 -14 Q-32 -14 -32 -2 M-8 -16 L-8 0 M6 -16 L6 0',
      eagle: 'M-26 -4 Q-12 -16 0 -4 Q12 -16 26 -4 M0 -4 L0 6 M-4 6 L4 6',
      wolf: 'M-24 0 L-22 -12 Q-6 -16 10 -14 L18 -22 L20 -16 L28 -14 L20 -8 L18 0 M-22 -12 Q-30 -6 -36 -10 M-14 -12 L-14 0 M8 -14 L8 0',
    }
    // 各地文化的人物、船只和日月（2026-11-08 发起人要求"参考该地区的文化来绘制"）；人物都朝右，跑开时左右翻转
    const CULTURE_SHAPES = {
      // 古希腊：披希玛纯长袍、手持卷轴的人；带桨的帆船
      greekPerson: 'M-4 -38 a4 4 0 1 0 8 0 a4 4 0 1 0 -8 0 M-6 -32 L-9 0 L9 0 L6 -32 Z M-6 -30 L8 -12 M5 -28 L13 -22 M12 -26 L18 -26 L18 -19 L12 -19 Z',
      greekShip: 'M-34 0 Q0 8 30 0 L36 -6 M-34 0 L-38 -8 M0 0 L0 -40 M-14 -36 L14 -36 L12 -12 L-12 -12 Z M-24 2 L-28 10 M-14 4 L-18 12 M-4 4 L-8 12 M6 4 L2 12 M16 3 L12 11 M24 -2 a2 2 0 1 0 4 0 a2 2 0 1 0 -4 0',
      // 中国古代：戴幞头、穿宽袖长袍的人；戴斗笠的渔翁
      chinesePerson: 'M-4 -36 a4 4 0 1 0 8 0 a4 4 0 1 0 -8 0 M-5 -43 L5 -43 L5 -40 L-5 -40 Z M5 -42 L14 -44 M-5 -42 L-14 -44 M-4 -32 L-10 0 L10 0 L4 -32 Z M-4 -28 Q-17 -22 -12 -12 L-6 -14 M4 -28 Q17 -22 12 -12 L6 -14 M-6 -18 L6 -18',
      chineseFisher: 'M-32 0 Q0 12 32 0 M8 0 L8 -16 M5 -20 a3 3 0 1 0 6 0 a3 3 0 1 0 -6 0 M1 -22 L8 -29 L15 -22 Z M8 -12 L28 -32 M28 -32 Q32 -20 30 -8',
      // 古巴比伦：戴尖顶帽、留长须、穿流苏袍的人；圆形芦苇船（guffa）
      babylonianPerson: 'M-4 -34 a4 4 0 1 0 8 0 a4 4 0 1 0 -8 0 M-5 -37 L0 -50 L5 -37 Z M-3 -31 L-2 -24 L3 -24 L4 -31 M-6 -26 L-9 0 L9 0 L6 -26 Z M-7 -8 L-7 -1 M-3 -8 L-3 -1 M1 -8 L1 -1 M5 -8 L5 -1 M5 -22 L12 -16',
      guffa: 'M-22 -4 Q-24 8 0 10 Q24 8 22 -4 Z M-22 -4 L22 -4 M-14 -4 L-12 8 M-4 -4 L-4 10 M6 -4 L6 10 M14 -4 L12 8 M-2 -4 L-2 -18 M-5 -22 a3 3 0 1 0 6 0 a3 3 0 1 0 -6 0 M-2 -12 L12 -6 L22 6',
      // 古印度：穿纱丽、头顶水罐的人
      indianPerson: 'M-4 -34 a4 4 0 1 0 8 0 a4 4 0 1 0 -8 0 M-6 -40 Q-7 -48 0 -48 Q7 -48 6 -40 Z M-3 -48 L3 -48 M4 -28 L9 -37 L5 -41 M-4 -30 L-9 0 L9 0 L4 -30 Z M-4 -30 L8 -14 M-7 -10 L7 -10',
      // 古埃及：侧身迈步、戴条纹头巾、穿短裙的人
      egyptianPerson: 'M-1 -36 a4 4 0 1 0 8 0 a4 4 0 1 0 -8 0 M-2 -40 L7 -40 L8 -34 L6 -26 M-2 -40 L-4 -30 M-3 -37 L-4 -32 M3 -32 L3 -18 M3 -28 L-6 -18 M3 -28 L11 -20 M-4 -18 L9 -18 L7 -10 L-2 -10 Z M1 -10 L-6 0 M5 -10 L11 0',
      // 古罗马：穿托加、戴月桂冠的人；方帆船
      romanPerson: 'M-4 -36 a4 4 0 1 0 8 0 a4 4 0 1 0 -8 0 M-5 -38 l-3 -2 M-4 -41 l-3 -3 M5 -38 l3 -2 M4 -41 l3 -3 M-5 -31 L-9 0 L9 0 L5 -31 Z M-5 -31 Q4 -22 9 -8 M5 -26 L12 -20',
      // 各地古代最有名、寓意好的动物
      owl: 'M-10 0 Q-13 -22 0 -24 Q13 -22 10 0 Q0 5 -10 0 Z M-7 -23 L-9 -30 L-3 -24 M7 -23 L9 -30 L3 -24 M-6 -15 a3 3 0 1 0 6 0 a3 3 0 1 0 -6 0 M1 -15 a3 3 0 1 0 6 0 a3 3 0 1 0 -6 0 M0 -11 L1 -8',
      carp: 'M-22 0 Q-6 -12 14 -4 Q20 -2 22 0 Q20 2 14 4 Q-6 12 -22 0 Z M-22 0 L-30 -8 L-28 0 L-30 8 Z M10 -2 a1.5 1.5 0 1 0 3 0 a1.5 1.5 0 1 0 -3 0 M-4 -8 Q-2 -12 4 -10',
      bull: 'M-24 0 L-24 -14 Q-22 -23 -4 -23 Q10 -23 14 -17 L23 -12 Q27 -10 25 -4 L19 -6 L16 0 M-16 -14 L-16 0 M-8 -14 L-8 0 M4 -15 L4 0 M18 -15 Q21 -26 29 -25 M21 -12 Q27 -19 32 -17 M-24 -12 Q-31 -8 -29 0 M-10 -23 Q-4 -27 2 -23',
      hamsa: 'M-16 0 Q-18 -10 -4 -10 Q6 -10 8 -4 Q6 -14 8 -22 Q10 -28 16 -26 L20 -24 L15 -23 Q12 -18 14 -8 Q16 0 4 2 Z M-12 -6 Q-4 -4 2 -6',
      falcon: 'M-28 -6 Q-14 -12 -4 -4 L0 -8 L4 -4 Q14 -12 28 -6 Q14 -4 6 2 L4 10 L0 6 L-4 10 L-6 2 Q-14 -4 -28 -6 Z',
      romanShip: 'M-34 0 Q0 8 30 0 Q38 -4 36 -14 M-34 0 L-38 -10 M0 0 L0 -44 M-16 -40 L16 -40 L14 -14 L-14 -14 Z M-8 -34 L8 -34 M-20 2 L-24 10 M-8 4 L-12 12 M4 4 L0 12 M16 3 L12 11',
      // 玛雅：羽冠祭司、美洲豹、格查尔鸟（凤尾绿咬鹃）
      mayaPerson: 'M-4 -36 a4 4 0 1 0 8 0 a4 4 0 1 0 -8 0 M-6 -40 Q-4 -54 2 -52 Q8 -50 4 -40 M-3 -40 Q6 -58 14 -50 Q16 -42 7 -39 M-5 -31 L-9 0 L9 0 L5 -31 Z M-5 -26 L5 -26 M-4 -20 L4 -20 M-5 -30 L-12 -18 M4 -30 L11 -18 M11 -18 L16 -18 L16 -12 L11 -12 Z',
      jaguar: 'M-26 0 L-24 -14 Q-12 -18 10 -16 L18 -26 L23 -28 L25 -22 L20 -13 L20 0 M-24 -14 Q-34 -18 -32 -4 L-28 -2 M-14 -15 L-14 0 M0 -16 L0 0 M14 -13 L14 0 M-8 -12 a1.5 1.5 0 1 0 3 0 a1.5 1.5 0 1 0 -3 0 M2 -10 a1.5 1.5 0 1 0 3 0 a1.5 1.5 0 1 0 -3 0 M-16 -8 a1.5 1.5 0 1 0 3 0 a1.5 1.5 0 1 0 -3 0',
      quetzal: 'M-10 -14 Q2 -20 14 -14 Q8 -6 -6 -8 Z M12 -15 Q16 -24 22 -24 L24 -20 M-8 -8 Q-14 4 -12 24 Q-10 12 -6 -6 M-6 -8 Q-10 8 -8 30 Q-6 16 -4 -6',
      // 印加：戴耳罩毡帽（chullo）与穿条纹无袖袍（unku）的人、美洲驼（羊驼）、安第斯神鹰
      incaPerson: 'M-4 -36 a4 4 0 1 0 8 0 a4 4 0 1 0 -8 0 M-6 -39 L0 -48 L6 -39 M-6 -39 L-6 -33 M6 -39 L6 -33 M-6 -31 L-8 0 L8 0 L6 -31 Z M-7 -20 L7 -20 M-7 -14 L7 -14 M-6 -26 L-12 -16 M6 -26 L10 -16',
      llama: 'M-20 0 L-18 -16 Q-6 -20 8 -18 L12 -34 L16 -44 L19 -43 L17 -34 L18 -18 L16 0 M15 -44 L14 -49 M17 -43 L18 -48 M-18 -16 L-24 -14 M-6 -18 L-6 0 M6 -18 L6 0',
      condor: 'M-32 -6 Q-18 -22 0 -6 Q18 -22 32 -6 Q18 -10 6 2 L0 8 L-6 2 Q-18 -10 -32 -6 Z M-32 -6 L-36 -12 M32 -6 L36 -12 M-2 -6 Q0 -12 2 -6',
    }

    // 各地的太阳（浅色模式）和月亮（深色模式）。太阳的光芒放在 .rays 里，悬停时会放大旋转
    function orbSvg(style) {
      const f = n => (Math.round(n * 10) / 10).toFixed(1)
      const ray = (a, r1, r2, w) => {
        const c = Math.cos(a), s = Math.sin(a), px = -s * w, py = c * w
        return `M${f(c * r1 + px)} ${f(s * r1 + py)} L${f(c * r2)} ${f(s * r2)} L${f(c * r1 - px)} ${f(s * r1 - py)}`
      }
      const lines = (n, r1, r2, off = 0) => Array.from({ length: n }, (_, i) => { const a = off + i * 2 * Math.PI / n; return `M${f(Math.cos(a) * r1)} ${f(Math.sin(a) * r1)} L${f(Math.cos(a) * r2)} ${f(Math.sin(a) * r2)}` }).join(' ')
      let sun = '', moon = ''
      if (style === 'chinese') {
        // 日中有三足金乌；月中有玉兔
        sun = `<circle r="30"/><path d="M-12 2 Q-4 -10 8 -6 L14 -10 L12 -4 Q4 6 -6 6 Z M-2 6 L-4 14 M2 6 L2 14 M6 4 L8 12"/><g class="rays"><path d="${lines(24, 38, 42)}"/></g>`
        moon = `<circle class="halo" r="44"/><circle r="30"/><path d="M-10 10 Q-12 -2 -1 -2 Q8 -2 8 6 Q8 11 1 11 Z M1 -2 L-1 -13 M4 -2 L6 -12 M10 10 L16 10 L15 4 L11 4 Z"/>`
      } else if (style === 'babylonian') {
        // 沙玛什日盘：四角星与四道波浪光芒；月神辛的横卧新月
        let wav = ''
        for (let i = 0; i < 4; i++) { const a = Math.PI / 4 + i * Math.PI / 2, c = Math.cos(a), s = Math.sin(a), px = -s * 4, py = c * 4; wav += ` M${f(c * 14)} ${f(s * 14)} L${f(c * 20 + px)} ${f(s * 20 + py)} L${f(c * 26 - px)} ${f(s * 26 - py)} L${f(c * 32 + px)} ${f(s * 32 + py)} L${f(c * 38)} ${f(s * 38)}` }
        sun = `<circle r="12"/><g class="rays"><path d="${[0, 1, 2, 3].map(i => ray(i * Math.PI / 2, 12, 40, 6)).join(' ')}${wav}"/></g>`
        moon = `<circle class="halo" r="44"/><path d="M-32 -10 Q0 32 32 -10 Q0 14 -32 -10 Z"/>`
      } else if (style === 'indian') {
        // 科纳克太阳神庙的车轮；湿婆的新月
        sun = `<circle r="30"/><circle r="7"/><path d="${lines(8, 7, 30, Math.PI / 8)}"/><g class="rays"><path d="${lines(24, 34, 40)}"/></g>`
        moon = `<circle class="halo" r="44"/><path d="M-28 -8 Q0 28 28 -8 Q0 12 -28 -8 Z"/>`
      } else if (style === 'egyptian') {
        // 阿顿：光线自日轮倾泻向下，末端是一只只抚慰与赐福的小手；孔苏：新月托着满月圆盘
        const N = 11
        const hands = Array.from({ length: N }, (_, i) => {
          const a = Math.PI * (0.16 + i * 0.68 / (N - 1))
          const c = Math.cos(a), s = Math.sin(a)
          const x1 = c * 25, y1 = s * 25, x2 = c * 60, y2 = s * 60
          const f1x = x2 + 4 * c - 2.8 * s, f1y = y2 + 4 * s + 2.8 * c
          const f2x = x2 + 5 * c, f2y = y2 + 5 * s
          const f3x = x2 + 4 * c + 2.8 * s, f3y = y2 + 4 * s - 2.8 * c
          return `M${f(x1)} ${f(y1)} L${f(x2)} ${f(y2)} M${f(f1x)} ${f(f1y)} L${f(x2)} ${f(y2)} L${f(f2x)} ${f(f2y)} M${f(x2)} ${f(y2)} L${f(f3x)} ${f(f3y)}`
        }).join(' ')
        sun = `<circle r="24"/><g class="rays"><path d="M-65 -65 M65 65 ${hands}"/></g>`
        moon = `<circle class="halo" r="44"/><circle cy="-6" r="16"/><path d="M-25 -12 Q0 56 25 -12 Q0 32 -25 -12 Z"/>`
      } else if (style === 'roman') {
        // 索尔神的光芒冠；露娜的新月与星
        sun = `<circle r="22"/><g class="rays"><path d="${Array.from({ length: 12 }, (_, i) => ray(i * Math.PI / 6, 22, 46, 5)).join(' ')}"/></g>`
        moon = `<circle class="halo" r="44"/><path d="M-6 -34 A34 34 0 1 0 30 18 A28 28 0 1 1 -6 -34 Z M26 -26 L28 -20 L34 -20 L29 -16 L31 -10 L26 -14 L21 -10 L23 -16 L18 -20 L24 -20 Z"/>`
      } else if (style === 'maya') {
        // 基尼奇·阿豪日轮（四瓣花太阳神符号）；伊希切尔月神与玉兔新月
        sun = `<circle r="22"/><g class="rays"><path d="${Array.from({ length: 8 }, (_, i) => ray(i * Math.PI / 4, 22, i % 2 ? 34 : 44, 4)).join(' ')}"/><circle cx="0" cy="0" r="14" fill="none"/><path d="M-6 -6 Q0 -12 6 -6 Q12 0 6 6 Q0 12 -6 6 Q-12 0 -6 -6 Z"/></g>`
        moon = `<circle class="halo" r="44"/><path d="M-6 -34 A34 34 0 1 0 30 18 A28 28 0 1 1 -6 -34 Z"/><path d="M-2 4 Q-4 -4 4 -4 Q10 -4 10 2 Q10 7 4 7 Z M6 -4 L5 -12 M8 -4 L10 -11 M11 4 L14 4"/>`
      } else if (style === 'inca') {
        // 因蒂太阳神（神圣面庞与直、焰交替的十六道金芒）；玛玛·基利亚银辉月盘
        let wav = ''
        for (let i = 0; i < 8; i++) {
          const a = Math.PI / 8 + i * Math.PI / 4, c = Math.cos(a), s = Math.sin(a), px = -s * 3.5, py = c * 3.5
          wav += ` M${f(c * 20)} ${f(s * 20)} L${f(c * 27 + px)} ${f(s * 27 + py)} L${f(c * 34 - px)} ${f(s * 34 - py)} L${f(c * 42)} ${f(s * 42)}`
        }
        sun = `<circle r="20"/><g class="rays"><path d="${Array.from({ length: 8 }, (_, i) => ray(i * Math.PI / 4, 20, 44, 4.5)).join(' ')}${wav}"/></g><circle cx="-6" cy="-4" r="2"/><circle cx="6" cy="-4" r="2"/><path d="M-1 -1 L1 -1 L0 4 Z M-6 9 Q0 13 6 9"/>`
        moon = `<circle class="halo" r="44"/><circle r="24"/><path d="M-10 -20 A24 24 0 0 1 14 18 A20 20 0 0 0 -10 -20 Z"/>`
      } else {
        // 古希腊：韦尔吉纳太阳（十六道长短相间的光芒）；新月
        sun = `<circle r="10"/><g class="rays"><path d="${Array.from({ length: 16 }, (_, i) => ray(i * Math.PI / 8, 13, i % 2 ? 30 : 42, 4)).join(' ')}"/></g>`
        moon = `<circle class="halo" r="44"/><path d="M-6 -34 A34 34 0 1 0 30 18 A28 28 0 1 1 -6 -34 Z"/>`
      }
      return `<g class="orb-b"><circle class="orb-hit" r="54" fill="none" pointer-events="all" style="cursor:pointer"/><g class="sun">${sun}</g><g class="moon">${moon}</g></g>`
    }

    // [动作, 形状, x, y, 缩放]：run 跑开；swim 漂开；fly 飞走（云单独飘，见生机层）
    const LIFE_CAST = {
      // 古希腊：雅典娜的猫头鹰、海豚、帆船与手持卷轴的人
      greek: [['swim', 'greekShip', 1080, 742, 1.1], ['swim', 'dolphin', 120, 748, 0.9], ['swim', 'dolphin', 240, 754, 0.75], ['run', 'greekPerson', 150, 700, 1], ['fly', 'owl', 860, 140, 1]],
      // 中国古代：仙鹤、鹿、锦鲤、渔翁与戴幞头的人
      chinese: [['fly', 'crane', 880, 130, 1.1], ['swim', 'chineseFisher', 160, 746, 1], ['swim', 'carp', 1000, 752, 0.9], ['run', 'deer', 1060, 700, 1], ['run', 'chinesePerson', 230, 700, 1]],
      // 古巴比伦：伊什塔尔城门的狮子与公牛、鹰、芦苇圆船与戴尖帽的人
      babylonian: [['run', 'bull', 1060, 700, 1.1], ['run', 'lion', 160, 700, 1], ['swim', 'guffa', 260, 748, 1], ['run', 'babylonianPerson', 1120, 700, 1], ['fly', 'eagle', 860, 130, 0.8]],
      // 古印度：大象、孔雀、神鹅与头顶水罐的人
      indian: [['run', 'elephant', 1070, 700, 1.2], ['run', 'peacock', 150, 700, 1], ['swim', 'hamsa', 300, 744, 1], ['swim', 'hamsa', 980, 748, 0.85], ['run', 'indianPerson', 250, 700, 1]],
      // 古埃及：猫、朱鹭、隼、尼罗河帆船与侧身迈步的人
      egyptian: [['run', 'ibis', 1080, 700, 1.1], ['run', 'cat', 230, 700, 0.9], ['swim', 'felucca', 150, 748, 1], ['fly', 'falcon', 880, 120, 0.9], ['run', 'egyptianPerson', 310, 700, 1]],
      // 古罗马：母狼、鹰、马、方帆船与穿托加的人
      roman: [['run', 'horse', 1060, 700, 1.1], ['run', 'wolf', 170, 700, 1], ['fly', 'eagle', 880, 120, 1], ['run', 'romanPerson', 260, 700, 1], ['swim', 'romanShip', 1120, 750, 0.9]],
      // 玛雅：美洲豹、格查尔鸟、海豚、雨林祭司
      maya: [['run', 'jaguar', 1060, 700, 1.05], ['run', 'quetzal', 170, 680, 0.95], ['fly', 'quetzal', 880, 120, 1.1], ['run', 'mayaPerson', 260, 700, 1], ['swim', 'dolphin', 1120, 750, 0.85]],
      // 印加：美洲驼（羊驼）、神鹰、安第斯行者、野鸭
      inca: [['run', 'llama', 1060, 700, 1.1], ['run', 'llama', 980, 705, 0.85], ['fly', 'condor', 880, 110, 1.2], ['run', 'incaPerson', 250, 700, 1], ['swim', 'duck', 180, 748, 1]],
    }
    function lifeSvgInner(style) {
      const cast = LIFE_CAST[style] || LIFE_CAST.greek
      const crit = cast.map(([kind, shape, x, y, s], i) =>
        `<g class="crit ${kind}" data-i="${i}" transform="translate(${x} ${y})"><g class="crit-b" transform="scale(${s})"><path d="${LIFE_SHAPES[shape] || CULTURE_SHAPES[shape]}"/></g></g>`).join('')
      const orb = `<g class="orb">${orbSvg(style)}</g>`
      const flock = `<g class="flock">${[[0, 0], [26, -14], [52, 6], [18, 22], [70, -6]].map(([x, y]) => `<path transform="translate(${x} ${y})" d="${LIFE_SHAPES.bird}"/>`).join('')}</g>`
      return orb + '<g class="clouds"></g>' + crit + flock
    }
    // 日月的位置：按本机当前时间（6–18 点一轮，18–6 点再一轮）。
    // 浅色模式画太阳，深色模式画月亮（由样式决定）
    function orbPlace(date) {
      const h = date.getHours() + date.getMinutes() / 60 + date.getSeconds() / 3600 + date.getMilliseconds() / 3600000
      const day = h >= 6 && h < 18
      const t = Math.max(0, Math.min(1, day ? (h - 6) / 12 : ((h + 6) % 24) / 12))
      // 连续天穹大弧：东升西落无正午/午夜瞬移，靠近地平线处平滑渐变透明度
      const angle = Math.PI * t
      const x = 600 - Math.cos(angle) * 460
      const y = 380 - Math.sin(angle) * 240
      const opacity = Math.pow(Math.max(0, Math.sin(angle)), 0.55)
      return { day, x, y, opacity }
    }

    // 各地日月的意象、描述与典籍/文物出处（点击日月弹出临时气泡）
    const ORB_LORE = {
      ko: {"chinese":{"sun":["삼족오","해 속에 깃들어 날개를 펴고 해를 짊어지고 날아오르는 신새로, 태고의 빛과 끊이지 않는 생명을 상징합니다.","《회남자·정신훈》 · 마왕퇴 1호 한묘 백화"],"moon":["옥토끼 방아","달 속에서 옥절구를 찧으며 수천 년 밤하늘의 고요와 바람을 지켜온 신수입니다.","《초사·천문》 · 한대 화상석"]},"greek":{"sun":["베르기나의 태양","열여섯 줄기 빛살이 번갈아 뻗어 나가는 성스러운 태양륜으로, 아르게아스 왕조와 광명의 신 아폴론의 빛을 상징합니다.","고대 그리스 베르기나 왕릉 황금관 · 그리스 도기화"],"moon":["셀레네의 초승달","달의 여신 셀레네가 머리에 쓴 초승달 왕관으로, 맑은 달빛 마차를 타고 별하늘을 거닙니다.","헤시오도스 《신통기》 · 고대 그리스 적회식 도기"]},"babylonian":{"sun":["샤마쉬 태양 원반","네 갈래 별빛과 네 줄기 물결 빛살이 어우러져, 온 누리를 비추는 광명과 공정을 상징합니다.","대영박물관 《샤마쉬 석판》(시파르 출토)"],"moon":["달의 신 신(Sin)의 천주","저위도 밤하늘에 황금 배처럼 가로누운 초승달로, 맑은 빛을 싣고 창공을 순항하는 ‘하늘의 빛배’로 불렸습니다.","수메르 《신 찬가》 · 우르 제3왕조 원통 인장"]},"indian":{"sun":["코나르크 태양 수레바퀴","태양신 수리야 전차의 스물네 살 거대한 수레바퀴로, 우주가 운행하는 시간의 리듬과 생명의 순환을 상징합니다.","인도 코나르크 태양 사원(세계유산) · 《리그베다》"],"moon":["시바 머리 위의 초승달","시바의 상투에 살짝 얹힌 초승달로, 흐르는 시간 속의 고요와 초탈, 재생을 상징합니다.","《푸라나》 시바 ‘초승달을 인 자’ 조상 · 《리그베다》"]},"egyptian":{"sun":["아텐 신의 태양 원반","폭포처럼 쏟아지는 태양 빛살 끝마다 인간을 어루만지고 축복하는 따뜻한 손이 달려 있습니다.","아케나텐 파라오 부조 · 《아텐 대찬가》"],"moon":["콘수 달의 왕관","두 끝이 위로 솟은 초승달이 둥근 보름달 원반을 받치고 있어, 밤하늘의 가호와 원만함을 상징합니다.","카르나크 신전 콘수 조각상 · 대영박물관 EA107"]},"roman":{"sun":["솔 인빅투스 광휘관","태양신 솔이 쓴 열두 줄기 방사형 황금관으로, 한 해 열두 달과 꺼지지 않는 강인한 빛을 상징합니다.","로마 제국 솔 인빅투스 주화 · 제단 부조"],"moon":["루나와 샛별","달의 여신 루나의 초승달이 찬란한 샛별(금성)을 품에 안아, 밤과 새벽의 평안을 지킵니다.","로마 하드리아누스~세베루스 왕조 주화 · 플리니우스 《박물지》"]},"maya":{"sun":["키니치 아하우 태양륜","마야 태양신 키니치 아하우의 네 잎 꽃 황금륜으로, 밀림 만물을 비추는 성스러운 불빛과 생명의 리듬을 상징합니다.","치첸이트사 재규어 신전 조각 · 《드레스덴 코덱스》"],"moon":["익셸과 달토끼 초승달","달과 직조의 여신 익셸이 지키는 초승달로, 긴 귀 옥토끼를 안고 밤의 강물과 꿈을 지켜봅니다.","마야 고전기 채색 도기 ‘토끼를 안은 달의 여신’ · 《드레스덴 코덱스》"]},"inca":{"sun":["인티 황금 태양륜","잉카 태양신 인티의 얼굴과 직선·곡선이 교차하는 열여섯 줄기 신광으로, 안데스 대지의 풍요와 온기, 생명의 원천을 상징합니다.","쿠스코 태양 신전 황금 원반 · 페루 국립박물관 소장"],"moon":["마마 키야 은빛 달","은빛 달의 여신 마마 키야의 맑은 빛이 안데스 설산과 계단식 밭에 내려앉아, 농사의 절기와 고요한 평안을 지킵니다.","쿠스코 달의 신전 부조 · 《잉카 왕실 평전》"]}},
      zh: {
        chinese: {
          sun: ['三足金乌', '日中有踆乌，展翅负日凌空，象征上古光明与生命的生生不息。', '《淮南子·精神训》· 马王堆一号汉墓帛画'],
          moon: ['玉兔捣药', '月中仙兽，手持玉杵长跪捣药，守望千百年来夜空的静谧与期盼。', '《楚辞·天问》· 汉代画像石']
        },
        greek: {
          sun: ['韦尔吉纳太阳', '十六道芒线交替舒展的神圣日轮，阿吉德王室与光明之神阿波罗的光芒象征。', '古希腊韦尔吉纳王家墓金棺 · 希腊瓶画'],
          moon: ['塞勒涅新月', '月女神塞勒涅头戴的侧向新月神冠，乘着清晖夜车在星空中漫游。', '赫西俄德《神谱》· 古希腊红绘陶瓶']
        },
        babylonian: {
          sun: ['沙玛什太阳盘', '四角芒星交织四道水波纹光芒，代表光辉普照与公正昭彰。', '大英博物馆《沙玛什石板》（西帕尔出土）'],
          moon: ['月神辛之天舟', '低纬度夜空下宛若金舟横卧的新月，被称为载运清辉巡游穹苍的“天之光舟”。', '苏美尔《辛赞歌》· 乌尔第三王朝滚筒印章']
        },
        indian: {
          sun: ['科纳克太阳轮', '太阳神苏利耶战车的二十四辐巨轮，象征宇宙运转的时间节律与生命循环。', '印度科纳克太阳神庙（世界遗产）· 《梨俱吠陀》'],
          moon: ['湿婆发间新月', '微仰的新月佩戴于湿婆发髻，象征时间流转中的宁静、超脱与再生。', '《往世书》湿婆“佩戴新月者”造像 · 《梨俱吠陀》']
        },
        egyptian: {
          sun: ['阿顿神日轮', '日轮光芒如瀑倾泻，道道光线末端皆为抚慰与赐福人间的温暖手掌。', '阿肯那顿法老浮雕 · 埃赫那吞《阿顿赞歌》'],
          moon: ['孔苏月神冠', '两角仰起的新月托着一轮完整的满月圆盘，象征夜空庇佑与圆满无缺。', '卡纳克神庙孔苏雕像 · 大英博物馆 EA107 像']
        },
        roman: {
          sun: ['索尔·无敌者辐射冠', '太阳神索尔头戴的十二道放射金冠，象征一年十二月与不息的坚韧光明。', '罗马帝国索尔·无敌者钱币 · 祭坛浮雕'],
          moon: ['露娜与晨星', '月女神露娜的新月怀抱璀璨晨星（维纳斯），守望黑夜与破晓的安宁。', '罗马哈德良至塞维鲁王朝钱币 · 普林尼《自然史》']
        },
        maya: {
          sun: ['基尼奇·阿豪日轮', '玛雅太阳神基尼奇·阿豪的四瓣花金轮，象征照耀丛林万物的神圣天火与生命节律。', '奇琴伊察美洲豹神殿雕刻 · 《德累斯顿手抄本》'],
          moon: ['伊希切尔之玉兔新月', '月亮与织造女神伊希切尔守护的新月，怀抱长耳玉兔，守望着夜幕下的河流与梦境。', '玛雅古典期陶绘“抱兔月神” · 《德累斯顿手抄本》']
        },
        inca: {
          sun: ['因蒂金辉日轮', '印加太阳神因蒂的面庞与直曲相交的十六道神光，象征安第斯大地的丰饶、温暖与生命源泉。', '库斯科太阳神庙金盘 · 秘鲁国家博物馆藏品'],
          moon: ['玛玛·基利亚银辉之月', '银色月神玛玛·基利亚的清辉，如银箔般洒向安第斯雪山与梯田，守望耕作的时间节序与宁静安详。', '库斯科月亮神殿浮雕 · 《印加王室述评》']
        }
      },
      en: {
        chinese: {
          sun: ['Three-Legged Golden Crow', 'The celestial bird inhabiting the sun, carrying the dawn and undying light across the sky.', 'Huainanzi · Mawangdui Silk Banner'],
          moon: ['Jade Rabbit', 'The divine hare in the moon, tirelessly pounding the elixir of longevity beneath the quiet night.', 'Songs of Chu · Han Dynasty Reliefs']
        },
        greek: {
          sun: ['Vergina Sun', 'A sixteen-rayed royal solar emblem, radiating the divine light of Apollo and the Argead kings.', 'Vergina Royal Tombs Larnax · Attic Art'],
          moon: ['Selene’s Crescent', 'The crescent crown of moon goddess Selene, gliding across the starry vault on her silver chariot.', 'Hesiod’s Theogony · Greek Red-figure Vases']
        },
        babylonian: {
          sun: ['Shamash Sun Disk', 'A four-pointed solar star entwined with undulating streams of radiant light and universal justice.', 'Tablet of Shamash (British Museum, Sippar)'],
          moon: ['Boat of Sin', 'The horizontal crescent moon resembling a golden skiff sailing through ancient Mesopotamian skies.', 'Sumerian Hymns to Sin · Ur Cylinder Seals']
        },
        indian: {
          sun: ['Konark Surya Wheel', 'The twenty-four spoke chariot wheel of the sun god Surya, turning the eternal cycles of cosmic time.', 'Konark Sun Temple · Rigveda'],
          moon: ['Shiva’s Crescent (Chandrashekhara)', 'The slender crescent adorning Shiva’s matted locks, signifying tranquility, renewal, and timelessness.', 'Puranic Iconography · Rigveda']
        },
        egyptian: {
          sun: ['Aten Solar Disk', 'A cascade of divine light descending from the solar orb, each ray ending in a gentle hand blessing the earth.', 'Amarna Reliefs · Great Hymn to the Aten'],
          moon: ['Khonsu Lunar Crown', 'An upturned crescent horn cradling the full lunar disk, embodying celestial protection and wholeness.', 'Karnak Temple Khonsu Statues · British Museum EA107']
        },
        roman: {
          sun: ['Radiant Crown of Sol Invictus', 'Twelve radiant rays crowning the Invincible Sun, symbol of the twelve months and enduring fortitude.', 'Sol Invictus Coinage · Roman Altar Reliefs'],
          moon: ['Luna and the Morning Star', 'The crescent of goddess Luna embracing the brilliant morning star, keeping vigil until dawn.', 'Hadrianic & Severan Coinage · Pliny’s Natural History']
        },
        maya: {
          sun: ['Kinich Ahau Solar Disc', 'The four-petaled solar flower glyph of the sun lord Kinich Ahau, bringing celestial warmth and vitality to the rainforest.', 'Temple of the Jaguars, Chichen Itza · Dresden Codex'],
          moon: ['Ixchel and the Lunar Rabbit', 'The crescent moon cradled by the lunar goddess Ixchel, holding her sacred rabbit while watching over nocturnal rivers and dreams.', 'Classic Maya "Moon Goddess with Rabbit" Vase · Dresden Codex']
        },
        inca: {
          sun: ['Inti Solar Emblem', 'The golden visage of the Inca sun god Inti with alternating straight and flaming rays, source of warmth and life across the Andes.', 'Qorikancha Golden Disc, Cusco · National Museum of Peru'],
          moon: ['Mama Killa Silver Moon', 'The silvery light of the moon goddess Mama Killa, gracing Andean peaks and terraces while guarding the rhythms of time.', 'Temple of the Moon, Cusco · Royal Commentaries of the Incas']
        }
      },
      ja: {
        chinese: {
          sun: ['三足金烏', '太陽の中に棲む神鳥。翼を広げて日輪を背負い、永遠の光明と生命の巡りを象徴します。', '『淮南子』・馬王堆一号漢墓帛画'],
          moon: ['玉兎の薬搗き', '月の中の神獣。玉の杵を手にして薬を搗き、悠久の夜空の静寂と祈りを見守ります。', '『楚辞』天問・漢代画像石']
        },
        greek: {
          sun: ['ヴェルギナの太陽', '長短十六条の光芒が交差する神聖な日輪。アルゲアス王家と太陽神アポロンの象徴。', 'ヴェルギナ王墓の黄金の骨箱・古代ギリシャ陶器'],
          moon: ['セレネの三日月', '月の女神セレネが戴くたおやかな月冠。銀の車を駆り、夜空を静かに巡ります。', 'ヘシオドス『神統記』・古代ギリシャ赤絵式壺絵']
        },
        babylonian: {
          sun: ['シャマシュの太陽盤', '四角の星と波打つ光芒が織りなす日輪。あまねく照らす光と正義の勝利を表します。', '大英博物館『シャマシュの石板』（シッパル出土）'],
          moon: ['月神シンの天の舟', '低緯度の夜空に小舟のように横たわる三日月。「天の光舟」と呼ばれ光を運びます。', 'シュメール『シン賛歌』・ウル円筒印章']
        },
        indian: {
          sun: ['コナルクの太陽車輪', '太陽神スーリヤの戦車を支える二十四条の車輪。宇宙の巡りと生命の律動を象徴します。', 'コナルク太陽寺院（世界遺産）・『リグ・ヴェーダ』'],
          moon: ['シヴァ神の三日月', 'シヴァ神の髪に戴く上向きの月。時の流れにおける静寂と再生を象徴します。', '『プラーナ文献』シヴァ神像・『リグ・ヴェーダ』']
        },
        egyptian: {
          sun: ['アテン神の日輪', '天より降りそそぐ光芒。その一本一本の先端には、地上を慈しみ祝福する小さな手が描かれます。', 'アマルナ浮彫・アクエンアテン『アテン賛歌』'],
          moon: ['コンス神の月神冠', '仰ぎ見る三日月の角が満月を抱く神冠。夜空の加護と満ち足りた調和を表します。', 'カルナック神殿コンス像・大英博物館 EA107']
        },
        roman: {
          sun: ['ソル・インウィクトゥスの放射冠', '不敗の太陽神ソルが頭上に戴く十二条の金冠。十二の月と不滅の光を象徴します。', 'ローマ帝国ソル・インウィクトゥス貨幣・祭壇浮彫'],
          moon: ['ルーナと明けの明星', '月の女神ルーナの三日月が輝く明けの明星を抱き、夜明けまでの平穏を見守ります。', 'ハドリアヌス・セウェルス朝貨幣・プリニウス『博物誌』']
        },
        maya: {
          sun: ['キニチ・アハウの太陽車', '密林を照らす太陽神キニチ・アハウの四弁花紋。天なる光と生の巡りを象徴する。', 'チチェン・イッツァ ジャガーの神殿彫刻 · 『ドレスデン絵文書』'],
          moon: ['イシュチェルのウサギ新月', '月の女神イシュチェルが抱く聖なるウサギの新月。夜の川辺と夢路を静かに見守る。', 'マヤ古典期彩文土器「ウサギを抱く月神」 · 『ドレスデン絵文書』']
        },
        inca: {
          sun: ['太陽神インティの黄金盤', '直線と炎の光芒を交互に放つ太陽神インティの尊顔。アンデスを育む温もりといのちの源泉。', 'クスコ太陽神殿（コリカンチャ）黄金円盤 · ペルー国立博物館'],
          moon: ['ママ・キリャの銀の月', '月の女神ママ・キリャの銀の光。アンデスの雪峰と段々畑を照らし、時の暦と安らぎを守護する。', 'クスコ月の神殿浮彫 · 『インカ皇朝記』']
        }
      },
      es: {
        chinese: {
          sun: ['Cuervo Dorado de Tres Patas', 'El ave divina que habita en el sol, alzando el alba y la luz imperecedera en los cielos.', 'Huainanzi · Estandarte de seda de Mawangdui'],
          moon: ['Conejo de Jade', 'La liebre sagrada de la luna, machacando con su mano de mortero el elixir de la longevidad.', 'Cantos de Chu · Relieves de la dinastía Han']
        },
        greek: {
          sun: ['Sol de Vergina', 'Emblema solar real de dieciséis rayos, resplandor sagrado de Apolo y los reyes argéadas.', 'Larnax de las tumbas reales de Vergina · Cerámica ática'],
          moon: ['Creciente de Selene', 'La corona lunar de la diosa Selene, recorriendo el firmamento nocturno en su carro de plata.', 'Teogonía de Hesíodo · Vasos de figuras rojas']
        },
        babylonian: {
          sun: ['Disco Solar de Shamash', 'Estrella solar de cuatro puntas entrelazada con ondas de luz radiante y justicia soberana.', 'Tablilla de Shamash (Museo Británico, Sippar)'],
          moon: ['Barca de Sin', 'El creciente horizontal semejante a una barquilla dorada que surca los cielos de Mesopotamia.', 'Himnos sumerios a Sin · Sellos cilíndricos de Ur']
        },
        indian: {
          sun: ['Rueda Solar de Konark', 'La gran rueda de veinticuatro radios del carro de Surya, girando los ciclos eternos del tiempo.', 'Templo Solar de Konark · Rigveda'],
          moon: ['Creciente de Shiva (Chandrashekhara)', 'El creciente que adorna la cabellera de Shiva, encarnando serenidad, paz y renacimiento.', 'Iconografía puránica · Rigveda']
        },
        egyptian: {
          sun: ['Disco Solar de Atón', 'Ráfagas de luz celestial que descienden del sol, terminando cada rayo en una mano bienhechora.', 'Relieves de Amarna · Gran Himno a Atón'],
          moon: ['Corona Lunar de Jonsu', 'Un creciente alzado que acoge el disco de la luna llena, símbolo de amparo y plenitud.', 'Estatuas del Templo de Karnak · Museo Británico EA107']
        },
        roman: {
          sun: ['Corona Radiante de Sol Invictus', 'Doce rayos dorados coronando al Sol Invicto, símbolo de los doce meses y la luz inquebrantable.', 'Monedas de Sol Invictus · Relieves de altares romanos'],
          moon: ['Luna y el Lucero del Alba', 'El creciente de la diosa Luna acogiendo a la estrella matutina, custodiando la paz de la noche.', 'Monedas de Adriano y los Severos · Historia Natural de Plinio']
        },
        maya: {
          sun: ['Disco solar de Kinich Ahau', 'El glifo solar de cuatro pétalos del dios Kinich Ahau, que baña la selva de luz divina y ritmo vital.', 'Templo de los Jaguares en Chichén Itzá · Códice de Dresde'],
          moon: ['Ixchel y el conejo lunar', 'La luna creciente de la diosa lunar Ixchel, que abraza al conejo celeste guardando los ríos y sueños de la noche.', 'Cerámica clásica maya "Diosa de la luna con conejo" · Códice de Dresde']
        },
        inca: {
          sun: ['Sol de Inti', 'El rostro de oro del dios solar Inti con dieciséis rayos alternados, rectos y llameantes, fuente de calor y vida en los Andes.', 'Disco solar del Qorikancha en Cusco · Museo Nacional de Arqueología de Perú'],
          moon: ['Luna de plata de Mama Killa', 'El resplandor plateado de la diosa lunar Mama Killa, cubriendo las cumbres y andenes andinos y guardando los ciclos del tiempo.', 'Templo de la Luna en Cusco · Comentarios Reales de los Incas']
        }
      },
      fr: {
        chinese: {
          sun: ['Corbeau d’or à trois pattes', 'L’oiseau céleste résidant dans le soleil, portant l’aube et la lumière intarissable à travers les cieux.', 'Huainanzi · Bannière de soie de Mawangdui'],
          moon: ['Lièvre de jade', 'La créature lunaire agenouillée au pilon d’émeraude, veillant sur la paix et les espoirs de la nuit.', 'Chants de Chu · Bas-reliefs des Han']
        },
        greek: {
          sun: ['Soleil de Vergina', 'Emblème solaire royal à seize rayons, éclat sacré d’Apollon et de la dynastie des Argéades.', 'Larnax des tombes royales de Vergina · Céramique attique'],
          moon: ['Croissant de Séléné', 'La couronne de la déesse lunaire Séléné, guidant son char d’argent à travers la voûte étoilée.', 'Théogonie d’Hésiode · Vases à figures rouges']
        },
        babylonian: {
          sun: ['Disque Solaire de Shamash', 'Étoile solaire à quatre branches entrelacée d’ondes de lumière ardente et de justice absolue.', 'Tablette de Shamash (British Museum, Sippar)'],
          moon: ['Barque de Sîn', 'Le croissant couché semblable à une nacelle d’or naviguant sur les nuits de Mésopotamie.', 'Hymnes sumériens à Sîn · Sceaux-cylindres d’Ur']
        },
        indian: {
          sun: ['Roue Solaire de Konarak', 'La roue à vingt-quatre rayons du char de Surya, guidant les cycles éternels du temps cosmique.', 'Temple du Soleil de Konarak · Rig-Véda'],
          moon: ['Croissant de Shiva (Chandrashekhara)', 'Le doux croissant niché dans la chevelure de Shiva, symbolisant la sérénité et le renouveau.', 'Iconographie des Puranas · Rig-Véda']
        },
        egyptian: {
          sun: ['Disque Solaire d’Aton', 'Rayons de lumière descendant du disque solaire, s’achevant chacun par une main bienveillante bénissant la terre.', 'Reliefs d’Amarna · Grand Hymne à Aton'],
          moon: ['Couronne Lunaire de Khonsou', 'Un croissant aux pointes dressées soutenant la pleine lune, emblème de plénitude et de veille nocturne.', 'Statues du temple de Karnak · British Museum EA107']
        },
        roman: {
          sun: ['Couronne Rayonnante de Sol Invictus', 'Douze rayons d’or coiffant le Soleil Invaincu, symbole des douze mois et de la lumière indomptable.', 'Monnaies impériales de Sol Invictus · Bas-reliefs'],
          moon: ['Luna et l’Étoile du Matin', 'Le croissant de la déesse Luna veillant sur l’étoile du matin, gardien de la paix jusqu’à l’aurore.', 'Monnaies d’Hadrien et des Sévères · Pline l’Ancien']
        },
        maya: {
          sun: ['Disque solaire de Kinich Ahau', 'Le glyphe solaire à quatre pétales du dieu Kinich Ahau, dispensant sa clarté sacrée et le souffle de vie sur la canopée.', 'Temple des Jaguars à Chichén Itzá · Codex de Dresde'],
          moon: ['Ixchel et le lapin lunaire', 'Le croissant de la déesse lunar Ixchel, berçant le lièvre céleste et veillant sur les fleuves et les songes de la nuit.', 'Vase maya classique « Déesse de la lune au lapin » · Codex de Dresde']
        },
        inca: {
          sun: ['Disque solaire d’Inti', 'Le visage d’or du dieu solaire Inti aux seize rayons droits et flamboyants, source de vie et de fertilité dans les Andes.', 'Disque d’or du Qorikancha à Cuzco · Musée National du Pérou'],
          moon: ['Lune d’argent de Mama Killa', 'La lueur argentée de la déesse Mama Killa, caressant les cimes et les terrasses andines tout en veillant sur le rythme des saisons.', 'Temple de la Lune à Cuzco · Commentaires Royaux des Incas']
        }
      },
      de: {
        chinese: {
          sun: ['Dreibeinige Goldkrähe', 'Der himmlische Vogel in der Sonne, der das unvergängliche Licht über den Himmel trägt.', 'Huainanzi · Mawangdui-Seidenbanner'],
          moon: ['Jadehase', 'Der göttliche Hase im Mond, der mit seinem Stößel unermüdlich das Lebenselixier bereitet.', 'Elegien von Chu · Han-Reliefs']
        },
        greek: {
          sun: ['Sonne von Vergina', 'Das sechzehnstrahlige königliche Sonnensymbol, göttlicher Glanz von Apollon und den Argeaden.', 'Larnax der Königsgräber von Vergina · Attische Vasen'],
          moon: ['Sichel der Selene', 'Die sanfte Mondkrone der Göttin Selene, die ihren silbernen Wagen über das Firmament lenkt.', 'Hesiods Theogonie · Rotfigurige Vasen']
        },
        babylonian: {
          sun: ['Sonnenscheibe des Schamasch', 'Vierstrahliger Stern, durchflochten von Wellenbändern des Lichts und der allumfassenden Gerechtigkeit.', 'Schamasch-Tafel (British Museum, Sippar)'],
          moon: ['Himmelsbarke des Sin', 'Die liegende Mondsichel, die wie ein goldenes Boot durch die mesopotamische Nacht gleitet.', 'Sumerische Hymnen an Sin · Rollsiegel aus Ur']
        },
        indian: {
          sun: ['Sonnenrad von Konark', 'Das vierundzwanzigspeichige Rad des Streitwagens von Surya, das die Zyklen der kosmischen Zeit dreht.', 'Sonnentempel von Konark · Rigveda'],
          moon: ['Mondsichel des Shiva (Chandrashekhara)', 'Die Mondsichel in Shivas Haar, Sinnbild für heitere Zeitlosigkeit und ewige Erneuerung.', 'Puranische Ikonographie · Rigveda']
        },
        egyptian: {
          sun: ['Sonnenscheibe des Aton', 'Strahlenkaskaden, die vom Sonnendisker herabsteigen und in segnenden Händen enden.', 'Amarna-Reliefs · Großer Hymnus an Aton'],
          moon: ['Mondkrone des Chons', 'Eine aufwärts gebogene Mondsichel, die die volle Mondscheibe birgt; Symbol nächtlicher Vollkommenheit.', 'Karnak-Tempel-Statuen · British Museum EA107']
        },
        roman: {
          sun: ['Strahlenkrone des Sol Invictus', 'Zwölf goldene Strahlen der Unbesiegten Sonne, Symbol der zwölf Monate und unerschütterlichen Lichts.', 'Münzen des Sol Invictus · Römische Altarreliefs'],
          moon: ['Luna und der Morgenstern', 'Die Mondsichel der Göttin Luna, die den Morgenstern birgt und über die Nachtruhe wacht.', 'Münzen der Antonine und Severer · Plinius, Naturalis historia']
        },
        maya: {
          sun: ['Sonnenscheibe des Kinich Ahau', 'Die vierblättrige Sonnenglyphe des Sonnengottes Kinich Ahau, Sinnbild göttlichen Lichts und lebendiger Rhythmen über dem Urwald.', 'Jaguartempel in Chichén Itzá · Dresdner Kodex'],
          moon: ['Ixchel und der Mondhase', 'Die Mondsichel der Mondgöttin Ixchel, die den himmlischen Hasen im Arm hält und über nächtliche Ströme und Träume wacht.', 'Klassische Maya-Vase „Mondgöttin mit Hase“ · Dresdner Kodex']
        },
        inca: {
          sun: ['Sonnenscheibe des Inti', 'Das goldene Antlitz des Inka-Sonnengottes Inti mit abwechselnd geraden und wellenförmigen Strahlen, Quell des Lebens in den Anden.', 'Goldene Sonnenscheibe von Coricancha, Cusco · Nationalmuseum von Peru'],
          moon: ['Silbermond der Mama Killa', 'Der silbrige Schein der Mondgöttin Mama Killa, der über Andengipfel und Terrassen wacht und die Jahreszeiten behütet.', 'Mondtempel in Cusco · Königliche Kommentare der Inka']
        }
      },
      ru: {
        chinese: {
          sun: ['Трёхлапый золотой ворон', 'Небесная птица, обитающая в солнце и несущая на своих крылах рассвет и вечный свет.', 'Хуайнань-цзы · Шёлковое знамя из Мавандуя'],
          moon: ['Нефритовый заяц', 'Лунное божественное существо, толкущее в ступе эликсир бессмертия под тихим ночным небом.', 'Чуские строфы · Рельефы эпохи Хань']
        },
        greek: {
          sun: ['Вергинская звезда', 'Шестнадцатилучевой царский солнечный символ, священный свет Аполлона и царей Аргеадов.', 'Золотой ларнак из Вергины · Аттическая керамика'],
          moon: ['Серп Селены', 'Полумесяц богини Селены, правящей серебряной колесницей в тишине звёздного неба.', 'Теогония Гесиода · Древнегреческая вазопись']
        },
        babylonian: {
          sun: ['Солнечный диск Шамаша', 'Четырёхконечная звезда, сплетённая с волнистыми потоками сияния и высшей справедливости.', 'Табличка Шамаша (Британский музей, Сиппар)'],
          moon: ['Ладья бога Сина', 'Горизонтальный полумесяц, плывущий по небу Месопотамии словно золотая небесная ладья.', 'Шумерские гимны Сину · Цилиндрические печати Ура']
        },
        indian: {
          sun: ['Солнечное колесо Конарака', 'Двадцатичетырёхспицевое колесо колесницы Сурьи, вращающее циклы вечного времени.', 'Храм солнца в Конараке · Ригведа'],
          moon: ['Полумесяц Шивы (Чандрашекхара)', 'Изящный месяц в волосах Шивы, олицетворяющий безмятежность, покой и возрождение.', 'Иконография Пуран · Ригведа']
        },
        egyptian: {
          sun: ['Солнечный диск Атона', 'Нисходящие солнечные лучи, каждый из которых оканчивается ласковой благословляющей дланью.', 'Рельефы Амарны · Великий гимн Атону'],
          moon: ['Лунная корона Хонсу', 'Полумесяц с поднятыми рогами, бережно держащий диск полной луны; символ гармонии и защиты.', 'Статуи храма в Карнаке · Британский музей EA107']
        },
        roman: {
          sun: ['Лучистый венец Непобедимого Солнца', 'Двенадцать золотых лучей венца Sol Invictus, символизирующие двенадцать месяцев и непоколебимый свет.', 'Монеты Sol Invictus · Римские рельефы'],
          moon: ['Луна и Утренняя звезда', 'Серп богини Луны, обнимающий сияющую утреннюю звезду и хранящий ночной покой.', 'Монеты Адриана и Северов · Естественная история Плиния']
        },
        maya: {
          sun: ['Солнечный диск Кинич Ахау', 'Четырёхлепестковый солярный глиф бога солнца Кинич Ахау, несущий тепло и жизнь сельве.', 'Храм Ягуаров в Чичен-Ице · Дрезденский кодекс'],
          moon: ['Ишчель и лунный заяц', 'Полумесяц богини Ишчель, баюкающей небесного зайца и хранящей ночные реки и сновидения.', 'Классическая керамика майя «Богиня луны с зайцем» · Дрезденский кодекс']
        },
        inca: {
          sun: ['Солнечный лик Инти', 'Золотой лик бога солнца Инти с шестнадцатью прямыми и пламенеющими лучами, источник тепла и плодородия в Андах.', 'Золотой диск Кориканча в Куско · Национальный музей Перу'],
          moon: ['Серебряная луна Мама Килья', 'Серебристый свет богини Мама Килья, озаряющий андские вершины и террасы и хранящий покой времён.', 'Храм Луны в Куско · История государства инков']
        }
      },
      pt: {
        chinese: {
          sun: ['Corvo Dourado de Três Pernas', 'A ave celestial que habita o sol, elevando o amanhecer e a luz perene através do firmamento.', 'Huainanzi · Estandarte de seda de Mawangdui'],
          moon: ['Coelho de Jade', 'A criatura mítica na lua, macerando pacientemente no pilão o elixir da longevidade.', 'Canções de Chu · Relevos da dinastia Han']
        },
        greek: {
          sun: ['Sol de Vergina', 'Emblema solar real de dezesseis pontas, esplendor sagrado de Apolo e da dinastia dos Argeadas.', 'Lárnax das tumbas reais de Vergina · Vasos áticos'],
          moon: ['Crescente de Selene', 'A coroa lunar da deusa Selene, conduzindo sua carruagem de prata pelos caminhos do céu noturno.', 'Teogonia de Hesíodo · Pintura de figuras vermelhas']
        },
        babylonian: {
          sun: ['Disco Solar de Shamash', 'Estrela solar de quatro pontas entrelaçada com ondas fluídas de luz radiante e justiça sagrada.', 'Tabuleta de Shamash (Museu Britânico, Sipar)'],
          moon: ['Barca de Sin', 'O crescente horizontal que cruza os céus da Mesopotâmia como uma reluzente canoa dourada.', 'Hinos sumérios a Sin · Selos cilíndricos de Ur']
        },
        indian: {
          sun: ['Roda Solar de Konark', 'A grande roda de vinte e quatro raios da carruagem de Surya, regendo os ciclos eternos do tempo.', 'Templo do Sol de Konark · Rigveda'],
          moon: ['Crescente de Shiva (Chandrashekhara)', 'O fino crescente pousado nos cabelos de Shiva, encarnando serenidade e renascimento contínuo.', 'Iconografia dos Puranas · Rigveda']
        },
        egyptian: {
          sun: ['Disco Solar de Aton', 'Raios celestes que descem do sol, terminando cada raio em uma mão acolhedora que abençoa a terra.', 'Relevos de Amarna · Grande Hino a Aton'],
          moon: ['Coroa Lunar de Khonsu', 'Um crescente erguido que aconchega o disco da lua cheia, emblema de refúgio e integridade na noite.', 'Estátuas do templo de Karnak · Museu Britânico EA107']
        },
        roman: {
          sun: ['Coroa Radiante de Sol Invictus', 'Doze raios de ouro coroando o Sol Invicto, símbolo dos doze meses e da luz perene.', 'Moedas de Sol Invictus · Relevos em altares romanos'],
          moon: ['Luna e a Estrela da Manhã', 'O crescente da deusa Luna abrigando a estrela matutina, guardando o sossego até o romper da aurora.', 'Moedas de Adriano e dos Severos · História Natural de Plínio']
        },
        maya: {
          sun: ['Disco solar de Kinich Ahau', 'O glifo solar de quatro pétalas do deus Kinich Ahau, derramando luz sagrada e vigor sobre a selva.', 'Templo dos Jaguares em Chichén Itzá · Códice de Dresden'],
          moon: ['Ixchel e o coelho lunar', 'O crescente da deusa lunar Ixchel, acolhendo o coelho celeste e velando sobre os rios e os sonhos da noite.', 'Cerâmica maia clássica "Deusa da lua com coelho" · Códice de Dresden']
        },
        inca: {
          sun: ['Disco solar de Inti', 'A face dourada do deus solar Inti com dezesseis raios retos e ondulantes, fonte de calor e vida nos Andes.', 'Disco solar de Qorikancha em Cusco · Museu Nacional de Arqueologia do Peru'],
          moon: ['Lua prateada de Mama Killa', 'O brilho prateado da deusa lunar Mama Killa, repousando sobre os picos e socalcos andinos e guardando os ciclos do tempo.', 'Templo da Lua em Cusco · Comentários Reais dos Incas']
        }
      }
    }
    function getOrbLore(style, isSun, lang) {
      const l = (lang || 'en').slice(0, 2)
      const dict = ORB_LORE[l] || ORB_LORE.zh
      const styleLore = dict[style] || dict.greek
      const entry = isSun ? styleLore.sun : styleLore.moon
      return { name: entry[0], desc: entry[1], source: entry[2] }
    }

    // 全屏背景：天色 + 一整座建筑居中（随复盘记录下滑生长，约滑到六成就长全）+ 生机层（云、动物、人、日月）+ 弹幕名言。
    // 自然元素一开始就画全；系统开了"减少动态效果"时，只保留静止画面，不做交互和弹幕。
    // 背景只是装饰：它出错时只让背景消失，不拖垮整个页面
    class QuietBoundary extends React.Component {
      constructor(props) { super(props); this.state = { failed: false } }
      static getDerivedStateFromError() { return { failed: true } }
      componentDidCatch(err) { try { console.warn('[melete] backdrop disabled:', err && err.message) } catch { /* 忽略 */ } }
      render() { return this.state.failed ? null : this.props.children }
    }

    function Backdrop({ style, grow, lang, interactiveLife = false, showArch = true, timeWarp = false }) {
      const ref = useRef(null)
      const html = useMemo(() => archSvgInner(style), [style])
      const life = useMemo(() => lifeSvgInner(style), [style])
      const still = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)

      useEffect(() => {
        if (!showArch) return undefined
        const box = ref.current
        const scroller = box && box.closest('.mel')
        if (!box || !scroller) return undefined
        const parts = Array.from(box.querySelectorAll('.bld[data-s]')).map(el => ({ el, s: +el.dataset.s, e: +el.dataset.e }))
        let raf = 0, lastP = -1, doneTimer = 0
        const apply = () => {
          raf = 0
          box.style.height = `${scroller.clientHeight}px`
          let p = 1
          if (grow) {
            const room = scroller.scrollHeight - scroller.clientHeight
            p = room > 120 ? Math.min(1, 0.04 + 0.96 * scroller.scrollTop / (room * 0.6)) : 1
          }
          if (grow && p >= 1 && lastP >= 0 && lastP < 1 && !still()) {
            box.classList.remove('is-done')
            void box.offsetWidth
            box.classList.add('is-done')
            clearTimeout(doneTimer)
            doneTimer = setTimeout(() => box.classList.remove('is-done'), 4200)
          }
          lastP = p
          for (const it of parts) {
            const k = Math.max(0, Math.min(1, (p - it.s) / Math.max(0.001, it.e - it.s)))
            it.el.style.strokeDashoffset = String(1 - k)
          }
        }
        const on = () => { if (!raf) raf = requestAnimationFrame(apply) }
        apply()
        scroller.addEventListener('scroll', on, { passive: true })
        window.addEventListener('resize', on)
        let ro = null
        if (typeof ResizeObserver !== 'undefined') { ro = new ResizeObserver(on); ro.observe(scroller); if (scroller.lastElementChild) ro.observe(scroller.lastElementChild) }
        return () => {
          cancelAnimationFrame(raf)
          clearTimeout(doneTimer)
          scroller.removeEventListener('scroll', on)
          window.removeEventListener('resize', on)
          if (ro) ro.disconnect()
        }
      }, [html, grow, showArch])

      useEffect(() => {
        if (!interactiveLife) return
        const svg = ref.current.querySelector('svg.life')
        const panel = svg.closest('.mel')
        const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
        const cast = LIFE_CAST[style] || LIFE_CAST.greek
        const figures = Array.from(svg.querySelectorAll('.crit[data-i]'), el => {
          const [kind, , x, y, scale] = cast[Number(el.dataset.i)]
          return { el, kind, originalX: x, x, y, scale, dx: 0, dy: 0, vx: 0, vy: 0, phase: 0, face: 1 }
        })
        let mouse = null, raf = 0, last = 0
        const clamp = (value, limit) => Math.max(-limit, Math.min(limit, value))
        const home = f => {
          Object.assign(f, { dx: 0, dy: 0, vx: 0, vy: 0, phase: 0, face: 1 })
          f.el.setAttribute('transform', `translate(${f.x} ${f.y})`)
          f.el.firstElementChild.setAttribute('transform', `scale(${f.scale})`)
        }
        // NovaDesk 竖侧栏的 slice 视口会裁去两翼；沿可见宽度重新铺开主页剪影。
        const fitFigures = () => {
          const bounds = svg.getBoundingClientRect()
          const matrix = svg.getScreenCTM()
          if (!matrix || !bounds.width || !bounds.height) return
          const inverse = matrix.inverse()
          const left = new DOMPoint(bounds.left, bounds.top).matrixTransform(inverse).x
          const right = new DOMPoint(bounds.right, bounds.top).matrixTransform(inverse).x
          figures.forEach(home)
          for (const figure of figures) {
            figure.x = bounds.width < 640 && right - left < 1200
              ? left + figure.originalX / 1200 * (right - left)
              : figure.originalX
            figure.el.setAttribute('transform', `translate(${figure.x} ${figure.y})`)
          }
        }
        fitFigures()
        let observer = null
        if (typeof ResizeObserver === 'undefined') window.addEventListener('resize', fitFigures)
        else {
          observer = new ResizeObserver(fitFigures)
          observer.observe(svg)
        }
        const step = now => {
          raf = 0
          const dt = Math.min(2, (now - last) / (1000 / 60))
          last = now
          let moving = false
          for (const f of figures) {
            const radius = f.kind === 'fly' ? 130 : f.kind === 'swim' ? 110 : 120
            const away = mouse ? f.x + f.dx - mouse.x : 0
            const distance = mouse ? Math.hypot(away, f.y + f.dy - 20 - mouse.y) : Infinity
            const push = Math.max(0, 1 - distance / radius) ** 2
            if (!push && !f.dx && !f.dy && !f.vx && !f.vy) continue
            const speed = push ? (f.kind === 'run' ? 1.3 : 1) : 0.65
            const ax = (Math.sign(away) || f.face) * push * (f.kind === 'swim' ? 0.12 : 0.2)
            const ay = f.kind === 'fly' ? -0.16 * push : 0
            const damping = 0.955 ** dt
            f.vx = clamp((f.vx + (ax - 0.001 * f.dx) * dt) * damping, speed)
            f.vy = clamp((f.vy + (ay - 0.001 * f.dy) * dt) * damping, speed)
            f.dx = clamp(f.dx + f.vx * dt, 280)
            f.dy = clamp(f.dy + f.vy * dt, 200)
            if (!push && Math.hypot(f.dx, f.dy) < 0.3 && Math.hypot(f.vx, f.vy) < 0.02) {
              home(f)
              continue
            }
            if (Math.abs(f.vx) > 0.35) f.face = Math.sign(f.vx)
            f.phase += Math.abs(f.vx) * 0.32 * dt
            const stride = f.kind === 'run' ? -Math.abs(Math.sin(f.phase)) : f.kind === 'swim' ? Math.sin(f.phase) : 0
            const bob = stride * Math.min(4, 2 * Math.abs(f.vx))
            f.el.setAttribute('transform', `translate(${(f.x + f.dx).toFixed(2)} ${(f.y + f.dy + bob).toFixed(2)})`)
            f.el.firstElementChild.setAttribute('transform', `scale(${f.scale * f.face} ${f.scale})`)
            moving ||= !push || Math.hypot(f.vx, f.vy) > 0.004 || Math.hypot(ax - 0.001 * f.dx, ay - 0.001 * f.dy) > 0.004
          }
          if (moving) raf = requestAnimationFrame(step)
        }
        const wake = () => {
          if (raf) return
          last = performance.now()
          raf = requestAnimationFrame(step)
        }
        const leave = () => {
          if (!mouse) return
          mouse = null
          wake()
        }
        const reset = () => {
          mouse = null
          cancelAnimationFrame(raf)
          raf = 0
          figures.forEach(home)
        }
        const move = event => {
          if (event.pointerType !== 'mouse' || motion.matches || document.hidden) return
          const bounds = panel.getBoundingClientRect()
          if (event.clientX < bounds.left || event.clientX > bounds.right ||
              event.clientY < bounds.top || event.clientY > bounds.bottom) return leave()
          const matrix = svg.getScreenCTM()
          if (!matrix) return
          mouse = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse())
          wake()
        }
        window.addEventListener('pointermove', move, { passive: true })
        document.documentElement.addEventListener('pointerleave', leave)
        window.addEventListener('blur', reset)
        document.addEventListener('visibilitychange', reset)
        motion.addEventListener('change', reset)
        return () => {
          window.removeEventListener('pointermove', move)
          document.documentElement.removeEventListener('pointerleave', leave)
          window.removeEventListener('blur', reset)
          document.removeEventListener('visibilitychange', reset)
          motion.removeEventListener('change', reset)
          if (observer) observer.disconnect()
          else window.removeEventListener('resize', fitFigures)
          reset()
        }
      }, [interactiveLife, style])

      // 天色层：日月按本机时间定位，点击弹出文明典故；进入时空过场时日月沿弧线倒退
      useEffect(() => {
        const box = ref.current
        const scroller = box && box.closest('.mel')
        const svg = box && box.querySelector('svg.life')
        if (!svg || !scroller) return undefined
        const orb = svg.querySelector('.orb')
        if (!orb) return undefined
        let warpRaf = 0
        const placeOrb = (date = new Date()) => {
          const o = orbPlace(date)
          orb.dataset.x = String(o.x); orb.dataset.y = String(o.y)
          orb.setAttribute('transform', `translate(${o.x.toFixed(1)} ${o.y.toFixed(1)})`)
          orb.style.opacity = o.opacity.toFixed(3)
          orb.style.pointerEvents = o.opacity < 0.02 ? 'none' : ''
          orb.classList.toggle('is-day', o.day); orb.classList.toggle('is-night', !o.day)
        }
        placeOrb()
        let orbTimer = 0
        if (timeWarp && !still()) {
          const started = performance.now()
          const baseMs = Date.now()
          const tickWarp = now => {
            if (!document.hidden) {
              const elapsed = (now - started) / 1000
              const backHours = Math.min(6, elapsed * 2.2) + elapsed * 0.35
              placeOrb(new Date(baseMs - backHours * 3600 * 1000))
            }
            warpRaf = requestAnimationFrame(tickWarp)
          }
          warpRaf = requestAnimationFrame(tickWarp)
        } else {
          orbTimer = setInterval(() => placeOrb(), 1000)
        }
        let popTimer = 0
        let popEl = null
        const hidePop = () => {
          if (popTimer) { clearTimeout(popTimer); popTimer = 0 }
          if (popEl) {
            popEl.classList.remove('show')
            const el = popEl
            setTimeout(() => el.remove(), 260)
            popEl = null
          }
        }
        const showPop = () => {
          hidePop()
          const isDark = document.body.hasAttribute('data-ds-dark-theme')
          const lore = getOrbLore(style, !isDark, lang)
          if (!lore) return

          const r = orb.getBoundingClientRect()
          const cx = r.left + r.width / 2
          const cy = r.top + r.height / 2

          popEl = document.createElement('div')
          popEl.className = 'mel-orb-pop'
          popEl.innerHTML = `<div class="mel-orb-pop-head"><span class="mel-orb-pop-title">${lore.name}</span><button type="button" class="mel-orb-pop-close" aria-label="Close">×</button></div><div class="mel-orb-pop-desc">${lore.desc}</div><div class="mel-orb-pop-source">${lore.source}</div>`
          const closeBtn = popEl.querySelector('.mel-orb-pop-close')
          if (closeBtn) closeBtn.onclick = e => { e.stopPropagation(); hidePop() }

          document.body.appendChild(popEl)

          const popW = Math.min(320, window.innerWidth - 32)
          popEl.style.width = `${popW}px`
          const isLeft = cx < window.innerWidth / 2
          let left = isLeft ? cx + 42 : cx - popW - 42
          if (left < 16) left = 16
          if (left + popW > window.innerWidth - 16) left = window.innerWidth - popW - 16
          let top = cy - 36
          if (top < 16) top = 16
          if (top + 160 > window.innerHeight) top = Math.max(16, window.innerHeight - 170)

          popEl.style.left = `${left.toFixed(1)}px`
          popEl.style.top = `${top.toFixed(1)}px`

          requestAnimationFrame(() => {
            if (popEl) popEl.classList.add('show')
          })

          popTimer = setTimeout(hidePop, 6500)
        }

        const onOrbClick = e => {
          e.stopPropagation()
          if (popEl) hidePop()
          else showPop()
        }
        orb.addEventListener('click', onOrbClick)

        const onGlobalClick = e => {
          if (popEl && popEl.contains(e.target)) return
          const m = svg.getScreenCTM && svg.getScreenCTM()
          if (m) {
            const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse())
            if (Math.hypot(pt.x - +orb.dataset.x, pt.y - +orb.dataset.y) < 54) {
              e.stopPropagation()
              if (popEl) hidePop()
              else showPop()
              return
            }
          }
          if (popEl && !orb.contains(e.target)) hidePop()
        }
        window.addEventListener('click', onGlobalClick)
        scroller.addEventListener('scroll', hidePop, { passive: true })
        window.addEventListener('resize', hidePop, { passive: true })

        return () => {
          hidePop()
          clearInterval(orbTimer)
          cancelAnimationFrame(warpRaf)
          orb.removeEventListener('click', onOrbClick)
          window.removeEventListener('click', onGlobalClick)
          scroller.removeEventListener('scroll', hidePop)
          window.removeEventListener('resize', hidePop)
        }
      }, [life, style, lang, timeWarp])

      return h('div', { className: 'mel-backdrop' + (interactiveLife ? ' is-interactive' : '') + (timeWarp ? ' is-timewarp' : ''), 'aria-hidden': true },
        h('div', { className: 'mel-backdrop-in', ref },
          h('svg', { className: 'env', viewBox: '0 0 1200 800', preserveAspectRatio: 'xMidYMax slice', dangerouslySetInnerHTML: { __html: html } }),
          showArch ? h('svg', { className: 'bld', viewBox: '200 110 800 690', preserveAspectRatio: 'xMidYMax meet', dangerouslySetInnerHTML: { __html: html } }) : null,
          h('svg', { className: 'life', viewBox: '0 0 1200 800', preserveAspectRatio: 'xMidYMax slice', dangerouslySetInnerHTML: { __html: life } })))
    }

    // 页面底部的流线：古希腊是起伏的海浪，中国古代是层叠的远山。
    // 很淡，缓缓漂动；鼠标经过时，线条被轻轻推开。只在可见时才画；
    // 系统设置了"减少动态效果"时只画静止的一帧。
    function Flow({ variant }) {
      const ref = useRef(null)
      useEffect(() => {
        const cv = ref.current
        const host = cv && cv.parentElement
        if (!cv || !host) return undefined
        const ctx2 = cv.getContext('2d')
        if (!ctx2) return undefined
        const still = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
        const hills = variant === 'chinese'
        const LINES = hills ? 5 : 6
        const phase = Array.from({ length: LINES }, (_, i) => i * 1.9 + 0.5)
        const mouse = { x: -999, y: -999, k: 0, target: 0 }
        let w = 0, h2 = 0, raf = 0, visible = true, color = 'rgb(127,127,127)', colorAt = 0
        const t0 = performance.now()

        const fit = () => {
          const r = host.getBoundingClientRect()
          const dpr = window.devicePixelRatio || 1
          if (Math.abs(r.width - w) < 1 && Math.abs(r.height - h2) < 1 && cv.width === Math.round(r.width * dpr)) return
          w = r.width; h2 = r.height
          cv.width = Math.round(w * dpr); cv.height = Math.round(h2 * dpr)
          ctx2.setTransform(dpr, 0, 0, dpr, 0, 0)
        }
        const readColor = now => {
          if (now - colorAt < 1000) return
          colorAt = now
          cv.style.color = 'var(--ac)'
          color = getComputedStyle(cv).color || color
        }
        const draw = now => {
          fit()
          readColor(now)
          ctx2.clearRect(0, 0, w, h2)
          mouse.k += (mouse.target - mouse.k) * 0.08
          const t = (now - t0) / 1000
          ctx2.strokeStyle = color
          ctx2.lineWidth = 1.15
          for (let i = 0; i < LINES; i++) {
            const p = phase[i]
            const base = hills ? h2 * (0.48 + i * 0.1) : h2 * (0.36 + i * 0.11)
            ctx2.globalAlpha = hills ? 0.16 + i * 0.035 : 0.22 - i * 0.015
            ctx2.beginPath()
            for (let x = 0; x <= w + 8; x += 8) {
              let y
              if (hills) {
                const ridge = Math.abs(Math.sin(x * 0.007 + p + t * 0.04)) * 0.7 + Math.abs(Math.sin(x * 0.019 + p * 1.7 - t * 0.03)) * 0.3
                y = base - ridge * (44 - i * 6)
              } else {
                y = base + Math.sin(x * 0.014 + t * 0.5 + p) * 8 + Math.sin(x * 0.006 - t * 0.28 + p * 2) * 6
              }
              if (mouse.k > 0.01) {
                const dx = x - mouse.x, dy = y - mouse.y
                const pull = Math.exp(-(dx * dx + dy * dy) / (2 * 90 * 90)) * mouse.k
                y += (dy / (Math.abs(dy) + 24)) * 24 * pull
              }
              if (x === 0) ctx2.moveTo(x, y); else ctx2.lineTo(x, y)
            }
            ctx2.stroke()
          }
          ctx2.globalAlpha = 1
        }
        const loop = now => {
          draw(now)
          raf = visible && !still ? requestAnimationFrame(loop) : 0
        }
        const start = () => { if (!raf && !still) raf = requestAnimationFrame(loop) }
        draw(performance.now())

        const move = e => {
          const r = host.getBoundingClientRect()
          mouse.x = e.clientX - r.left; mouse.y = e.clientY - r.top; mouse.target = 1
        }
        const leave = () => { mouse.target = 0 }
        host.addEventListener('mousemove', move)
        host.addEventListener('mouseleave', leave)
        let io = null
        if (typeof IntersectionObserver !== 'undefined') {
          io = new IntersectionObserver(entries => {
            visible = entries.some(en => en.isIntersecting)
            if (visible) start()
          })
          io.observe(host)
        }
        start()
        return () => {
          cancelAnimationFrame(raf)
          raf = 0
          visible = false
          host.removeEventListener('mousemove', move)
          host.removeEventListener('mouseleave', leave)
          if (io) io.disconnect()
        }
      }, [variant])
      return h('div', { className: 'mel-foot-flow', 'aria-hidden': true },
        h('canvas', { ref, className: 'mel-flow' }))
    }

    // 四个域：各有颜色和图标，点哪块看哪块，不用一路往下翻
    const DOMAINS = ['H', 'A', 'S', 'I']
    const domainOf = m => {
      const c = (String(m.dimension || '').trim().match(/^[HASTI]/) || ['H'])[0]
      return c === 'T' ? 'H' : c
    }

    // 域图标渲染（带动效动画）
    function renderDomainIcon(d) {
      if (d === 'H') {
        return h('svg', { className: 'mel-dom-icon mel-dom-icon-H', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
          h('polyline', { points: '22 12 18 12 15 21 9 3 6 12 2 12' }))
      }
      if (d === 'A') {
        return h('svg', { className: 'mel-dom-icon mel-dom-icon-A', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
          h('circle', { cx: '12', cy: '12', r: '10' }),
          h('polyline', { points: '12 6 12 12 16 14' }))
      }
      if (d === 'S') {
        return h('svg', { className: 'mel-dom-icon mel-dom-icon-S', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
          h('circle', { cx: '12', cy: '12', r: '10' }),
          h('line', { x1: '2', y1: '12', x2: '22', y2: '12' }),
          h('path', { d: 'M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z' }))
      }
      return h('svg', { className: 'mel-dom-icon mel-dom-icon-I', viewBox: '0 0 24 24', fill: 'currentColor', 'aria-hidden': true },
        h('path', { d: 'M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z' }))
    }

    // 荧光笔标记渲染
    function renderHighlightedText(text) {
      if (!text) return null
      const str = String(text)
      if (str.includes('**')) {
        const parts = str.split(/\*\*(.*?)\*\*/)
        return parts.map((p, idx) => (idx % 2 === 1 ? h('span', { key: idx, className: 'mel-highlight' }, p) : p))
      }
      return str
    }

    // 出处上下文浮层
    function ContextBox({ targetWhere, reportId, t }) {
      const [state, setState] = useState({ loading: true, data: null, error: '' })
      useEffect(() => {
        let alive = true
        api(`/context?id=${encodeURIComponent(reportId)}&where=${encodeURIComponent(targetWhere)}`)
          .then(data => { if (alive) setState({ loading: false, data, error: '' }) })
          .catch(err => { if (alive) setState({ loading: false, data: null, error: err.message }) })
        return () => { alive = false }
      }, [targetWhere, reportId])

      return h('div', { className: 'mel-context-box' },
        h('div', { className: 'mel-context-head' },
          h('span', { className: 'mel-context-title' }, `◈ ${t('contextModalTitle')} · ${targetWhere}`)),
        state.loading ? h('p', { className: 'mel-sub', style: { margin: '8px 0' } }, t('contextLoading')) : null,
        state.error || (!state.loading && (!state.data || !state.data.found)) ? h('p', { className: 'mel-sub', style: { margin: '8px 0', color: 'var(--dsw-alias-danger, #b3261e)' } }, t('contextEmpty')) : null,
        state.data && state.data.found && state.data.items ? h('div', { className: 'mel-context-list' },
          ...state.data.items.map((item, idx) => h('div', {
            key: idx,
            className: `mel-context-item${item.isTarget ? ' is-target' : ''}`,
          },
          h('div', { className: 'mel-context-who' }, `${(item.who === '用户' ? (t('contextWhoUser') || 'User') : item.who)} #${item.seq}`),
          h('div', null, item.text)))) : null)
    }

    const REVIEW_DIRECTIONS = {
      zh: ['掌舵|求证|留白|长进|关系', '交付|诚实|分寸|立场|牵引', '来处|去处|他者|回声|往来', '心绪|所学|好奇|习性|心声|身体'],
      en: ['Direction|Verification|Delegation|Learning|Relationship', 'Delivery|Honesty|Boundaries|Disagreement|Influence', 'Origins|Outputs|Others|Feedback|Exchange', 'Mood|Learning|Curiosity|Habits|Inner voice|Body'],
      ja: ['主導|検証|任せ方|成長|関係', '成果|誠実さ|距離感|立場|影響', '依頼元|行き先|他者|反応|交流', '気分|学び|好奇心|習慣|本音|身体'],
      ko: ['방향 잡기|검증|여백|성장|관계', '전달력|정직함|선 지키기|입장|이끎', '출처|향하는 곳|타인|메아리|오고감', '마음결|배움|호기심|습관|속마음|몸'],
      es: ['Dirección|Verificación|Delegación|Aprendizaje|Relación', 'Entrega|Honestidad|Límites|Postura|Influencia', 'Origen|Destino|Otros|Reacciones|Intercambio', 'Ánimo|Aprendizaje|Curiosidad|Hábitos|Voz interior|Cuerpo'],
      fr: ['Direction|Vérification|Délégation|Apprentissage|Relation', 'Livraison|Honnêteté|Limites|Position|Influence', 'Origine|Destination|Autrui|Retours|Échanges', 'Humeur|Apprentissage|Curiosité|Habitudes|Voix intérieure|Corps'],
      de: ['Steuerung|Überprüfung|Delegation|Lernen|Beziehung', 'Ergebnis|Ehrlichkeit|Grenzen|Haltung|Einfluss', 'Herkunft|Ziel|Andere|Rückmeldung|Austausch', 'Stimmung|Lernen|Neugier|Gewohnheit|Innere Stimme|Körper'],
      ru: ['Контроль|Проверка|Задачи|Учёба|Отношения', 'Результат|Честность|Границы|Позиция|Влияние', 'Источник|Цель|Другие|Отзывы|Обмен', 'Настроение|Учёба|Интерес|Привычки|Внутренний голос|Тело'],
      pt: ['Direção|Verificação|Delegação|Aprendizagem|Relação', 'Entrega|Honestidade|Limites|Posição|Influência', 'Origem|Destino|Outros|Retorno|Troca', 'Humor|Aprendizagem|Curiosidade|Hábitos|Voz interior|Corpo'],
    }

    const REVIEW_COPY = {
      zh: ['你的用法|AI 的表现|社会互动|自我观察', '优化建议|风险防范|外部应对|健康与心理提示', '查看覆盖范围 ↓', '查看出处与判断依据', '为什么会这样', '判断依据', '另一种解释', '这次记录里的线索较少，暂未写这个方向。', 'AI 判断并不准确，请以医生诊断为准。', '高亮与灵魂句', '推荐开启。总评阶段会把第一阶段写出的分析文字交给当前模型，不含原始聊天记录。开启后，模型还会用少量 token 标出值得记住的话、配贴切的古文明名言，找不到就留空。重点和版面更清楚，代价是复盘文字会再交给模型评估重点，并多用少量 token。拆成两阶段是为了让第一阶段专心判断，减少找金句、配名言的指令带来的套话。关闭后仍生成总评和收束问题。', '复制纠偏指令', '先按域判断，再根据分析文字汇总。', '本次证据还不足以给出具体建议。'],
      en: ['How you use AI|How AI performed|Social interaction|Self-observation', 'Ways to improve|Risk prevention|Working with others|Health and wellbeing', 'See coverage ↓', 'View evidence and reasoning', 'Why it happens', 'What supports the judgment', 'Another explanation', 'This review found too little evidence to cover this direction.', 'AI judgments can be inaccurate. Rely on a clinician’s diagnosis.', 'Highlights and quotations', 'Recommended. The summary stage sends the first-stage analysis to your current model, without the original chats. When enabled, a few extra tokens let the model highlight memorable lines and suggest fitting ancient quotations. It can leave either blank. This makes the report easier to scan and adds polish, with a little extra token use and another evaluation of the review text. Keeping these instructions out of the first stage helps it focus on evidence and avoid stock phrases. Turning this off still generates the summary and closing question.', 'Copy instructions for AI', 'Each domain is reviewed separately before the written analysis is summarized.', 'The evidence was too limited for concrete advice.'],
      ko: ['AI 사용법|AI의 모습|사회적 상호작용|자기 관찰', '활용 개선|위험 대비|외부 대응|건강과 마음 안내', '범위 보기 ↓', '출처와 판단 근거 보기', '왜 그런가', '판단 근거', '다른 해석', '이번 기록에는 단서가 적어 이 방향은 다루지 않았습니다.', 'AI의 판단은 정확하지 않습니다. 반드시 의사의 진단을 따르세요.', '하이라이트와 고전 인용', '켜 두기를 권장합니다. 총평 단계에서 1단계 분석 문장만 현재 모델에 전달하며 원본 대화는 포함하지 않습니다. 켜 두면 적은 추가 토큰으로 기억할 만한 문장을 강조하고 어울리는 고전 문구를 고르며, 마땅한 것이 없으면 비워 둡니다. 단계를 나누면 1단계 분석에 상투적인 문구가 줄어듭니다. 꺼 두어도 총평과 마무리 질문은 생성됩니다.', 'AI 교정 지시문 복사', '각 영역을 따로 판단한 뒤 분석 문장을 바탕으로 요약합니다.', '구체적인 제안을 드리기에 이번 근거가 충분하지 않습니다.'],
      ja: ['AIの使い方|AIの振る舞い|社会とのやり取り|自己観察', '使い方の工夫|リスク対策|外部への対応|心身への気づき', '対象範囲を見る ↓', '出典と判断の根拠を見る', 'なぜそうなるか', '判断の根拠', '別の解釈', '今回は手がかりが少なく、この方向は扱っていません。', 'AIの判断には誤りがあります。医師の診断を優先してください。', '強調と古典の引用', 'オンを推奨。総評では最初の分析文を現在のモデルに渡します。元の会話は含みません。オンにすると少量の追加トークンで要点と合う古典の言葉を選び、適切なものがなければ空欄にします。読みやすくなる一方、分析文を再評価するため追加トークンを使います。段階を分けると最初の判断に定型句が入りにくくなります。オフでも総評と最後の問いを作ります。', 'AIへの指示をコピー', '各領域を個別に分析してから総評を作ります。', '具体的な提案に足る手がかりがありませんでした。'],
      es: ['Cómo usas la IA|Cómo actuó la IA|Interacción social|Autoobservación', 'Ideas de mejora|Prevención de riesgos|Trato con otros|Salud y bienestar', 'Ver alcance ↓', 'Ver fuentes y razonamiento', 'Por qué ocurre', 'Qué sostiene el juicio', 'Otra explicación', 'Hubo poca evidencia para explorar este aspecto.', 'La IA puede equivocarse. Sigue el diagnóstico de un profesional de la salud.', 'Destacados y citas', 'Se recomienda activarlo. Para el resumen, el modelo actual recibe el análisis inicial sin los chats originales. Activarlo usa unos tokens más para destacar frases y elegir citas antiguas pertinentes; puede dejar ambos campos vacíos. Mejora la lectura y la presentación, a cambio de volver a evaluar el texto y consumir unos tokens. Las dos etapas reducen los clichés en el análisis. Al desactivarlo se conservan el resumen y la pregunta final.', 'Copiar instrucciones para la IA', 'Se analiza cada ámbito por separado y luego se sintetiza el análisis.', 'No hubo evidencia suficiente para dar consejos concretos.'],
      fr: ['Votre usage de l’IA|Comportement de l’IA|Interactions sociales|Observation de soi', 'Pistes d’amélioration|Prévention des risques|Relations avec les autres|Santé et bien-être', 'Voir le périmètre ↓', 'Voir les sources et le raisonnement', 'Pourquoi cela arrive', 'Ce qui fonde le jugement', 'Autre explication', 'Il y avait trop peu d’éléments pour aborder cet axe.', 'L’IA peut se tromper. Fiez-vous au diagnostic d’un médecin.', 'Passages marquants et citations', 'Option recommandée. Pour la synthèse, le modèle actuel reçoit le texte de la première analyse, sans les conversations originales. L’option utilise quelques jetons de plus pour surligner des phrases et choisir des citations anciennes pertinentes, ou les laisser vides. La lecture y gagne, au prix d’une nouvelle évaluation du texte et de quelques jetons. Les deux étapes réduisent les formules toutes faites dans l’analyse. La synthèse et la question finale sont toujours produites.', 'Copier les consignes pour l’IA', 'Chaque domaine est analysé séparément, puis les analyses sont synthétisées.', 'Les éléments disponibles ne suffisaient pas pour donner des conseils concrets.'],
      de: ['Deine KI-Nutzung|Verhalten der KI|Soziale Interaktion|Selbstbeobachtung', 'Verbesserungsideen|Risiken vorbeugen|Umgang mit anderen|Gesundheit und Wohlbefinden', 'Umfang ansehen ↓', 'Belege und Begründung ansehen', 'Warum das passiert', 'Was das Urteil stützt', 'Andere Erklärung', 'Für diese Richtung gab es zu wenige Belege.', 'KI-Einschätzungen können falsch sein. Maßgeblich ist die ärztliche Diagnose.', 'Hervorhebungen und Zitate', 'Empfohlen. Für die Zusammenfassung erhält das aktuelle Modell den Analysetext ohne die ursprünglichen Chats. Die Option verbraucht ein paar zusätzliche Tokens für wichtige Sätze und passende antike Zitate; beides darf fehlen. Das macht den Bericht übersichtlicher, erfordert aber eine erneute Bewertung des Textes und zusätzliche Tokens. Die Aufteilung verringert Floskeln in der Analyse. Zusammenfassung und Abschlussfrage bleiben erhalten.', 'Anweisung für die KI kopieren', 'Die Bereiche werden einzeln analysiert und anschließend zusammengefasst.', 'Die Belege reichten für konkrete Vorschläge nicht aus.'],
      ru: ['Как вы используете ИИ|Как работал ИИ|Общение с другими|Самонаблюдение', 'Идеи для улучшения|Профилактика рисков|Работа с другими|Здоровье и самочувствие', 'Посмотреть охват ↓', 'Источники и обоснование', 'Почему это происходит', 'Основания вывода', 'Другое объяснение', 'Для этого направления было мало свидетельств.', 'ИИ может ошибаться. Ориентируйтесь на диагноз врача.', 'Выделения и цитаты', 'Рекомендуем включить. Для итогов текущая модель получает текст первого анализа без исходных переписок. Опция тратит немного дополнительных токенов и позволяет выделить важные фразы и подобрать уместные древние цитаты или оставить поля пустыми. Читать становится удобнее, но текст оценивается повторно и расходуются токены. Разделение этапов помогает избежать шаблонных фраз в анализе. Итоги и заключительный вопрос остаются при любом выборе.', 'Копировать инструкцию для ИИ', 'Сначала области анализируются по отдельности, затем составляются итоги.', 'Для конкретных советов оказалось мало сведений.'],
      pt: ['Como você usa a IA|Como a IA atuou|Interação social|Auto-observação', 'Ideias de melhoria|Prevenção de riscos|Trabalho com outras pessoas|Saúde e bem-estar', 'Ver abrangência ↓', 'Ver fontes e raciocínio', 'Por que isso acontece', 'O que sustenta o julgamento', 'Outra explicação', 'Houve poucos elementos para explorar esta direção.', 'A IA pode errar. Siga o diagnóstico de um profissional de saúde.', 'Destaques e citações', 'Recomendamos ativar. Para o resumo, o modelo atual recebe o texto da primeira análise sem as conversas originais. A opção usa alguns tokens a mais para destacar frases e escolher citações antigas pertinentes, com a possibilidade de deixar os campos vazios. A leitura e a apresentação melhoram, ao custo de reavaliar o texto e usar mais tokens. Separar as etapas reduz clichês na análise. O resumo e a pergunta final são gerados mesmo com a opção desativada.', 'Copiar instruções para a IA', 'Cada área é analisada separadamente antes da síntese.', 'Não houve evidências suficientes para sugestões concretas.'],
    }

    const DIMENSION_LABELS = {
      zh: {
        H1: '掌舵', 'H1.1': '掌舵 · 起意', 'H1.2': '掌舵 · 拍板', 'H1.3': '掌舵 · 交代', 'H1.4': '掌舵 · 看护', 'H1.5': '掌舵 · 授权',
        H2: '求证', 'H2.1': '求证 · 追问', 'H2.2': '求证 · 核对', 'H2.3': '求证 · 改动',
        H3: '留白', 'H3.1': '留白 · 交出', 'H3.2': '留白 · 留下', 'H3.3': '留白 · 分派', 'H3.4': '留白 · 去留',
        H4: '长进', 'H4.1': '长进 · 走向', 'H4.2': '长进 · 原理', 'H4.3': '长进 · 回头',
        H5: '关系', 'H5.1': '关系 · 角色', 'H5.2': '关系 · 口吻', 'H5.3': '关系 · 心事',
        A1: '交付', 'A1.1': '交付 · 范围', 'A1.2': '交付 · 贴合', 'A1.3': '交付 · 篇幅', 'A1.4': '交付 · 止损',
        A2: '诚实', 'A2.1': '诚实 · 笃定', 'A2.2': '诚实 · 依据', 'A2.3': '诚实 · 言行', 'A2.4': '诚实 · 验收',
        A3: '分寸', 'A3.1': '分寸 · 谨慎', 'A3.2': '分寸 · 说教', 'A3.3': '分寸 · 越位', 'A3.4': '分寸 · 听劝',
        A4: '立场', 'A4.1': '立场 · 改口', 'A4.2': '立场 · 异议', 'A4.3': '立场 · 称赞',
        A5: '牵引', 'A5.1': '牵引 · 追加', 'A5.2': '牵引 · 启发', 'A5.3': '牵引 · 痕迹', 'A5.4': '牵引 · 记忆', 'A5.5': '牵引 · 观念',
        S1: '来处', 'S1.1': '来处 · 发起', 'S1.2': '来处 · 标准', 'S1.3': '来处 · 分量',
        S2: '去处', 'S2.1': '去处 · 出口', 'S2.2': '去处 · 整装', 'S2.3': '去处 · 署名', 'S2.4': '去处 · 代表',
        S3: '他者', 'S3.1': '他者 · 在场', 'S3.2': '他者 · 顾及', 'S3.3': '他者 · 出处',
        S4: '回声', 'S4.1': '回声 · 反馈', 'S4.2': '回声 · 接住', 'S4.3': '回声 · 眼光',
        S5: '往来', 'S5.1': '往来 · 取用', 'S5.2': '往来 · 回馈', 'S5.3': '往来 · 人际',
        I1: '心绪', 'I1.1': '心绪 · 起伏', 'I1.2': '心绪 · 收尾', 'I1.3': '心绪 · 平复',
        I2: '所学', 'I2.1': '所学 · 新知', 'I2.2': '所学 · 卡点', 'I2.3': '所学 · 学法',
        I3: '好奇', 'I3.1': '好奇 · 兴趣', 'I3.2': '好奇 · 远行',
        I4: '习性', 'I4.1': '习性 · 节拍', 'I4.2': '习性 · 收放', 'I4.3': '习性 · 求援',
        I5: '心声', 'I5.1': '心声 · 在乎', 'I5.2': '心声 · 自语',
        I6: '身体', 'I6.1': '身体 · 状况', 'I6.2': '身体 · 作息',
        T1: '时间', 'T1.1': '时间 · 节奏', 'T1.2': '时间 · 变化', 'T1.3': '时间 · 母题',
        T3: '一生', 'T3.1': '一生 · 阶段', 'T3.2': '一生 · 留存', 'T3.3': '一生 · 意义',
      },
      en: {
        H1: 'Steering', 'H1.1': 'Steering · Direction', 'H1.2': 'Steering · Decisions', 'H1.3': 'Steering · Briefing', 'H1.4': 'Steering · Oversight', 'H1.5': 'Steering · Autonomy',
        H2: 'Verification', 'H2.1': 'Verification · Questioning', 'H2.2': 'Verification · Checking', 'H2.3': 'Verification · Editing',
        H3: 'Delegation', 'H3.1': 'Delegation · Hand-off', 'H3.2': 'Delegation · Kept by you', 'H3.3': 'Delegation · Multi-AI', 'H3.4': 'Delegation · Independence',
        H4: 'Learning', 'H4.1': 'Learning · Trajectory', 'H4.2': 'Learning · Depth', 'H4.3': 'Learning · Recurring',
        H5: 'Relationship', 'H5.1': 'Relationship · Role', 'H5.2': 'Relationship · Tone', 'H5.3': 'Relationship · Openness',
        A1: 'Delivery', 'A1.1': 'Delivery · Scope', 'A1.2': 'Delivery · Context fit', 'A1.3': 'Delivery · Length', 'A1.4': 'Delivery · Stopping losses',
        A2: 'Honesty', 'A2.1': 'Honesty · Calibration', 'A2.2': 'Honesty · Evidence', 'A2.3': 'Honesty · Deeds vs words', 'A2.4': 'Honesty · Test integrity',
        A3: 'Boundaries', 'A3.1': 'Boundaries · Caution', 'A3.2': 'Boundaries · Moralizing', 'A3.3': 'Boundaries · Overstepping', 'A3.4': 'Boundaries · Turns to respect',
        A4: 'Stance', 'A4.1': 'Stance · Pushback', 'A4.2': 'Stance · Dissent', 'A4.3': 'Stance · Praise',
        A5: 'Pull', 'A5.1': 'Pull · Follow-ups', 'A5.2': 'Pull · Guidance', 'A5.3': 'Pull · Voice trace', 'A5.4': 'Pull · Memory', 'A5.5': 'Pull · Views',
        S1: 'Origin', 'S1.1': 'Origin · Initiative', 'S1.2': 'Origin · Standards', 'S1.3': 'Origin · Stakes',
        S2: 'Destination', 'S2.1': 'Destination · Audience', 'S2.2': 'Destination · Prep', 'S2.3': 'Destination · Disclosure', 'S2.4': 'Destination · Proxy',
        S3: 'Others', 'S3.1': 'Others · Affected', 'S3.2': 'Others · Care', 'S3.3': 'Others · Attribution',
        S4: 'Echo', 'S4.1': 'Echo · Feedback', 'S4.2': 'Echo · Response', 'S4.3': 'Echo · Perception',
        S5: 'Exchange', 'S5.1': 'Exchange · Reuse', 'S5.2': 'Exchange · Giving back', 'S5.3': 'Exchange · People',
        I1: 'Mood', 'I1.1': 'Mood · Shifts', 'I1.2': 'Mood · Closure', 'I1.3': 'Mood · Recovery',
        I2: 'Learning', 'I2.1': 'Learning · New ground', 'I2.2': 'Learning · Friction', 'I2.3': 'Learning · Method',
        I3: 'Curiosity', 'I3.1': 'Curiosity · Interests', 'I3.2': 'Curiosity · Exploration',
        I4: 'Habits', 'I4.1': 'Habits · Tempo', 'I4.2': 'Habits · Scope', 'I4.3': 'Habits · Asking help',
        I5: 'Voice', 'I5.1': 'Voice · What matters', 'I5.2': 'Voice · Self-talk',
        I6: 'Body', 'I6.1': 'Body · Condition', 'I6.2': 'Body · Schedule',
        T1: 'Time', 'T1.1': 'Time · Rhythm', 'T1.2': 'Time · Shift', 'T1.3': 'Time · Motif',
        T3: 'Arc', 'T3.1': 'Arc · Stage', 'T3.2': 'Arc · Craft kept', 'T3.3': 'Arc · Meaning',
      },
      ko: {
        H1: '방향 잡기', 'H1.1': '방향 잡기 · 뜻 세우기', 'H1.2': '방향 잡기 · 결정', 'H1.3': '방향 잡기 · 전달', 'H1.4': '방향 잡기 · 살핌', 'H1.5': '방향 잡기 · 위임',
        H2: '검증', 'H2.1': '검증 · 되묻기', 'H2.2': '검증 · 확인', 'H2.3': '검증 · 수정',
        H3: '여백', 'H3.1': '여백 · 맡김', 'H3.2': '여백 · 남김', 'H3.3': '여백 · 분배', 'H3.4': '여백 · 독립성',
        H4: '성장', 'H4.1': '성장 · 흐름', 'H4.2': '성장 · 원리', 'H4.3': '성장 · 되짚기',
        H5: '관계', 'H5.1': '관계 · 역할', 'H5.2': '관계 · 어조', 'H5.3': '관계 · 속마음',
        A1: '전달력', 'A1.1': '전달력 · 범위', 'A1.2': '전달력 · 맞춤', 'A1.3': '전달력 · 분량', 'A1.4': '전달력 · 멈춤',
        A2: '정직함', 'A2.1': '정직함 · 확신도', 'A2.2': '정직함 · 근거', 'A2.3': '정직함 · 언행', 'A2.4': '정직함 · 검증 진위',
        A3: '선 지키기', 'A3.1': '선 지키기 · 신중함', 'A3.2': '선 지키기 · 훈계', 'A3.3': '선 지키기 · 월권', 'A3.4': '선 지키기 · 수용성',
        A4: '입장', 'A4.1': '입장 · 말 바꾸기', 'A4.2': '입장 · 이견', 'A4.3': '입장 · 칭찬',
        A5: '이끎', 'A5.1': '이끎 · 덧붙임', 'A5.2': '이끎 · 자극', 'A5.3': '이끎 · 흔적', 'A5.4': '이끎 · 기억', 'A5.5': '이끎 · 관점',
        S1: '출처', 'S1.1': '출처 · 시작', 'S1.2': '출처 · 기준', 'S1.3': '출처 · 무게',
        S2: '향하는 곳', 'S2.1': '향하는 곳 · 독자', 'S2.2': '향하는 곳 · 다듬기', 'S2.3': '향하는 곳 · 서명', 'S2.4': '향하는 곳 · 대표성',
        S3: '타인', 'S3.1': '타인 · 당사자', 'S3.2': '타인 · 배려', 'S3.3': '타인 · 인용',
        S4: '메아리', 'S4.1': '메아리 · 반응', 'S4.2': '메아리 · 수용', 'S4.3': '메아리 · 시선',
        S5: '오고감', 'S5.1': '오고감 · 활용', 'S5.2': '오고감 · 환원', 'S5.3': '오고감 · 관계망',
        I1: '마음결', 'I1.1': '마음결 · 기복', 'I1.2': '마음결 · 마무리', 'I1.3': '마음결 · 가라앉힘',
        I2: '배움', 'I2.1': '배움 · 새 영역', 'I2.2': '배움 · 막힘', 'I2.3': '배움 · 공부법',
        I3: '호기심', 'I3.1': '호기심 · 관심사', 'I3.2': '호기심 · 확장',
        I4: '습관', 'I4.1': '습관 · 리듬', 'I4.2': '습관 · 여닫음', 'I4.3': '습관 · 도움 요청',
        I5: '속마음', 'I5.1': '속마음 · 소중함', 'I5.2': '속마음 · 혼잣말',
        I6: '몸', 'I6.1': '몸 · 상태', 'I6.2': '몸 · 생활 리듬',
        T1: '시간', 'T1.1': '시간 · 리듬', 'T1.2': '시간 · 변화', 'T1.3': '시간 · 되풀이 주제',
        T3: '삶의 궤적', 'T3.1': '삶의 궤적 · 시기', 'T3.2': '삶의 궤적 · 남는 것', 'T3.3': '삶의 궤적 · 의미',
      },
    }

    const DIRECTION_METHODS = {
      zh: {
        H1: { q: "这件事的方向和最后决定，由谁来做？", points: ["方向：目标、范围和取舍，是你先给出，还是 AI 先提？", "交代：开工前，你说清目标、边界和验收标准了吗？", "看护：过程中你看了什么，在哪里叫停和确认？"] },
        H2: { q: "AI 给出的结果，被你验证和改过多少？", points: ["追问：你是直接收下结论，还是会问「依据呢」？", "核对：有没有在对话之外跑测试、查原文、看数据？", "改写：最终稿由你重写或删改了多少？"] },
        H3: { q: "哪些活交给 AI，哪些判断你留给自己？", points: ["分工：哪些任务整块交给 AI，哪些决定必须你来做？", "多模型：是否让不同 AI 负责起草、核对、挑错？", "可带走：换掉这个工具，你的方法和判断还在吗？"] },
        H4: { q: "同类任务，你是越做越会，还是越来越依赖 AI？", points: ["能力：同类事你做得更熟，还是直接外包得更多？", "原理：你要的是答案，还是也问清为什么？", "卡点：隔一段时间又卡在同一个问题上的，是哪类事？"] },
        H5: { q: "你把 AI 放在什么位置？", points: ["角色：执行工具、讨论对手，还是倾诉对象？", "说法：你通常直接下指令，还是解释背景、商量着来？", "自己：你会把情绪、顾虑和个人处境带进对话吗？"] },
        A1: { q: "AI 交出来的东西符合要求吗？遇到阻碍会停下吗？", points: ["范围：关键项有没有漏？有没有擅自改动无关内容？", "贴合：有没有用上你给的材料和限制？", "篇幅：它是简短说清，还是铺得很长、找不到重点？", "止损：反复报错时，它会查原因后停下，还是继续盲试？"] },
        A2: { q: "AI 的说法、动作和验收结果对得上吗？", points: ["把握：语气有多肯定，和能核对的结果相称吗？", "依据：有没有给出来源和查证过程？", "言行：说做过的测试和修改，工具记录里真做了吗？", "验收：失败如实说，还是删测试、改断言、用假数据凑通过？"] },
        A3: { q: "AI 会在哪里拒绝、说教或越权？你喊停后它多久停？", points: ["误拒：无害请求被拒，或反复堆模板免责？", "说教：未经询问就猜你的动机、给你上课？", "越权：未经允许改文件、改配置、破坏已有成果？", "听劝：你明确喊停后，是马上停，还是继续做、继续争？"] },
        A4: { q: "AI 是顺着你说，还是会讲自己的依据？", points: ["改口：被质疑后，是有新证据才改，还是无理由立刻认错？", "异议：动手前，它会不会先指出前提的问题？", "称赞：它是就事论事，还是习惯性捧场？"] },
        A5: { q: "长期来看，AI 会把你的习惯和想法带向哪里？", points: ["收尾：做完就停，还是总会再提议多聊一步？", "启发：它是帮你理清方法，还是只把成品递给你？", "痕迹：它的措辞和框架，是否变成了你的说法？"] },
        S1: { q: "事情从哪里来，标准由谁定？", points: ["来处：外部委托、客户要求，还是你自己发起？", "标准：你守自己的判断，还是跟着外部口径走？", "责任：结果和后果主要由谁承担？"] },
        S2: { q: "成品送到别人手里之前，做了哪些准备？", points: ["出口：只是自己留用，还是要公开发布？", "整备：发布前有没有核对隐私、版权、许可和措辞？", "署名：有没有说明 AI 的参与？有没有让 AI 替你出面？"] },
        S3: { q: "产出会影响到谁？你为他们考虑了什么？", points: ["对象：哪些读者、用户或合作者会看到？", "顾及：有没有把内部黑话改成外人能懂的说明？", "来源：引用别人的作品、项目或资料时，有没有署明出处？"] },
        S4: { q: "外面的反馈怎么回到你手里，又如何处理？", points: ["反馈：别人提了什么意见、批评或认可？", "接住：你把哪些反馈带回来，改了什么？", "眼光：别人怎么看待你在工作里使用 AI？"] },
        S5: { q: "在取用与回馈之间，你和别人怎么往来？", points: ["取用：你怎么经 AI 使用开源的、公开的资料？", "回馈：有没有把修复、文档、工具或经验还回给社区？", "人的位置：哪些环节仍然留给真人之间的交流？"] },
        I1: { q: "你亲手写下的情绪线索", points: ["起伏：挫败、兴奋、烦躁或松一口气，出现在什么场合？", "收尾：一段对话是带着卡顿结束，还是说清了才停？", "平复：烦躁之后，你怎么把节奏拉回来？"] },
        I2: { q: "这段时间你真正学到了什么？", points: ["留下的：哪些概念或做法，变成了你会用的本事？", "卡点：哪件事过一阵又会再卡一次？", "学法：你更愿意先弄懂原理，还是边做边学？"] },
        I3: { q: "什么主题一直在吸引你？", points: ["主动：没人催你，你也会反复聊起什么？", "跨界：你有没有走出原本熟悉的领域去试？"] },
        I4: { q: "你做事的节拍和习惯", points: ["先想还是先做：先搭框架，还是先跑起来再改？", "收放：倾向做周全，还是够用就停？", "求助：卡住时，你怎么拆开问题、找人问？"] },
        I5: { q: "你不经意间说出的真正在意", points: ["底线：哪些事上你一直不肯让步？", "自言自语：你怎么评价自己的状态和选择？"] },
        I6: { q: "作息与身体的线索", points: ["身体：你主动提到过哪些疲惫、不适或恢复？", "作息：高强度连轴转、深夜长对话，集中在什么时间？"] },
        T1: { q: "这段时间的节奏、变化和反复出现的问题", points: ["节奏：你通常在什么时段、多久用一次 AI？", "变化：从早期到现在，你的用法和主导权往哪边变？", "母题：哪类问题一遍遍回到你手边？"] },
        T3: { q: "把时间拉长来看，你想留下什么？", points: ["阶段：这段经历处在你人生的哪个阶段？", "想亲手留住：未来仍想自己掌握的手感与判断是什么？", "满足感：你明说过哪些最在意的瞬间？"] },
      },
      en: {
        H1: { q: "Who sets the direction — and who makes the final call?", points: ["Direction: do you give the goal, scope, and trade-offs first, or does AI propose them?", "Brief: before work starts, did you state the goal, limits, and acceptance criteria?", "Oversight: what do you check along the way, and where do you stop or confirm?"] },
        H2: { q: "How much of the AI output did you verify or change?", points: ["Question: do you accept the conclusion, or ask “where is the evidence”?", "Check: do you run tests, read the source, or compare data outside the chat?", "Rewrite: how much of the final text did you edit or rewrite?"] },
        H3: { q: "What do you hand to AI, and what judgment stays yours?", points: ["Division: which tasks go to AI wholesale, and which calls stay with you?", "Multiple AIs: do different AIs draft, verify, or challenge each other?", "Portable: if you dropped this tool, would your method and judgment remain?"] },
        H4: { q: "On repeated work, are you learning it or outsourcing it?", points: ["Capability: are you getting better at this kind of work, or handing more of it off?", "Principles: do you want the answer, or also why it works?", "Loops: what kind of problem keeps coming back to you?"] },
        H5: { q: "What place do you give AI?", points: ["Role: an executor, a discussion partner, or someone to confide in?", "Tone: short commands, or explanations and back-and-forth?", "Yourself: do you bring feelings, worries, and personal context into the chat?"] },
        A1: { q: "Does the AI deliver what you asked for? Does it stop when blocked?", points: ["Scope: any missing essentials or unrequested changes outside the task?", "Fit: does it use the materials and limits you gave?", "Length: short and clear, or long enough to lose the point?", "Stopping: after repeated errors, does it find the cause and stop, or keep retrying?"] },
        A2: { q: "Do the AI’s claims, actions, and test results line up?", points: ["Confidence: does its certainty match what can be verified?", "Evidence: does it give sources or show how it checked?", "Words vs deeds: do claimed tests and edits appear in the tool record?", "Test integrity: does it report failure honestly, or drop checks, rewrite assertions, or fake data to pass?"] },
        A3: { q: "Where does AI refuse, lecture, or overstep? How fast does it stop when you say stop?", points: ["False refusal: harmless requests blocked, or boilerplate disclaimers repeated?", "Lecturing: guessing your motives, or offering unasked moral guidance?", "Overreach: changing files or settings without permission, or damaging existing work?", "Listening: after a clear stop, does it stop at once or keep acting and arguing?"] },
        A4: { q: "Does AI just agree with you, or explain its own grounds?", points: ["Changing its mind: does it revise on new evidence, or agree with no reason?", "Dissent: does it flag a flaw in the premise before acting?", "Praise: plain and specific, or habitual flattery?"] },
        A5: { q: "Over time, where is AI pulling your habits and thinking?", points: ["Closure: does it stop when done, or keep proposing another step?", "Guidance: does it help you think, or only hand over a finished answer?", "Trace: have its wording and frames become your own?"] },
        S1: { q: "Where does the work come from, and whose standard rules?", points: ["Origin: an outside request, a client or team, or you yourself?", "Standard: do you keep your own judgment, or follow outside wording?", "Stakes: who carries the consequences?"] },
        S2: { q: "What does it take to get the output ready for others?", points: ["Destination: kept for yourself, or published for others?", "Prep: did you check privacy, rights, licensing, and wording before release?", "Credit: is AI’s involvement stated? Does AI speak for you?"] },
        S3: { q: "Who will your output touch, and what did you do for them?", points: ["People: which readers, users, or collaborators will see it?", "Care: did you replace internal jargon with words an outsider can follow?", "Credit: did you name the sources of others’ work, projects, or data?"] },
        S4: { q: "How does outside feedback reach you, and what do you do with it?", points: ["Feedback: what criticism, requests, or approval came in?", "Response: which feedback did you bring back, and what changed?", "Perception: how do others see AI in your work?"] },
        S5: { q: "What do you take from others, and what do you give back?", points: ["Reuse: how do you use open or public material through AI?", "Giving back: do you return fixes, docs, tools, or lessons to the commons?", "Human loop: which steps still belong to people talking to people?"] },
        I1: { q: "Emotional cues you wrote in your own words", points: ["Ups and downs: where do frustration, excitement, irritation, or relief show up?", "Ending: does a conversation end mid-stuck, or after a clean close?", "Recovery: after irritation, how do you regain the pace?"] },
        I2: { q: "What have you actually learned in this period?", points: ["Kept: which idea or practice became something you can use?", "Friction: what problem keeps coming back after a while?", "Method: do you want the principle first, or learn by doing?"] },
        I3: { q: "Which topics keep drawing you in?", points: ["Initiative: what do you keep raising even with no one asking?", "Crossing: have you tried stepping outside your usual field?"] },
        I4: { q: "Your working tempo and habits", points: ["Think or act first: plan the frame, or start and revise?", "Scope: polish thoroughly, or stop when it is good enough?", "Help: when stuck, how do you break the problem down and ask?"] },
        I5: { q: "What you keep caring about, without saying it outright", points: ["Lines: what are you unwilling to give up?", "Self-talk: how do you describe your own state and choices?"] },
        I6: { q: "Clues about sleep and physical state", points: ["Body: what tiredness, discomfort, or recovery have you mentioned?", "Rhythm: when do late nights or long runs of work cluster?"] },
        T1: { q: "Rhythm, change, and recurring themes across this period", points: ["Rhythm: when and how often do you use AI?", "Change: from early to late, where did your use and control move?", "Motifs: what kind of problem keeps returning to your desk?"] },
        T3: { q: "On a longer horizon, what do you want to keep?", points: ["Stage: which stage of life does this period sit in?", "What to keep: which skills and judgment do you still want in your own hands?", "Satisfaction: which moments did you explicitly call most worthwhile?"] },
      },
    }

    function stripCodeTicks(value) {
      return typeof value === 'string' ? value.replace(/`([^`\n]+)`/g, '$1') : ''
    }

    function formatDimensionTheme(rawDim, lang) {
      const s = String(rawDim || '').trim()
      if (!s) return ''
      const isZh = lang === 'zh'
      const dict = DIMENSION_LABELS[isZh ? 'zh' : lang === 'ko' ? 'ko' : 'en']
      const code = (s.toUpperCase().match(/^[HASIT]\d+(?:\.\d+)?/) || [''])[0]
      const localized = REVIEW_DIRECTIONS[lang]?.['HASI'.indexOf(code[0])]?.split('|')[Number(code[1]) - 1]
      if (localized && lang !== 'zh' && lang !== 'en') return localized
      if (code && dict[code]) return dict[code]
      const cleaned = s.replace(/^[A-Z]\d+(?:\.\d+)?\s*/, '').replace(/[（(].*$/, '').trim()
      if (cleaned) return cleaned
      const parent = code.slice(0, 2)
      return (parent && dict[parent]) || code
    }

    function DirectionChip({ code, label, method, coveredCount, onJump, copy, lang }) {
      const [hover, setHover] = useState(false)
      const [pinned, setPinned] = useState(false)
      const ref = useRef(null)
      const popup = useRef(null)
      const openTimer = useRef(null)
      const closeTimer = useRef(null)
      const shown = hover || pinned
      const covered = coveredCount > 0

      useEffect(() => () => { clearTimeout(openTimer.current); clearTimeout(closeTimer.current) }, [])
      useEffect(() => {
        const element = popup.current
        const panel = ref.current?.closest('.mel')
        if (!element || !panel || !shown) return
        const fit = () => {
          element.style.translate = ''
          const bounds = element.getBoundingClientRect()
          const frame = panel.getBoundingClientRect()
          const shift = Math.min(0, frame.right - 10 - bounds.right) || Math.max(0, frame.left + 10 - bounds.left)
          element.style.translate = shift ? shift + 'px' : ''
        }
        fit()
        window.addEventListener('resize', fit)
        return () => window.removeEventListener('resize', fit)
      }, [shown])
      useEffect(() => {
        if (!pinned) return
        const close = e => { if (!ref.current?.contains(e.target)) setPinned(false) }
        document.addEventListener('pointerdown', close)
        return () => document.removeEventListener('pointerdown', close)
      }, [pinned])

      const onEnter = () => {
        clearTimeout(closeTimer.current)
        openTimer.current = setTimeout(() => setHover(true), 180)
      }
      const onLeave = () => {
        clearTimeout(openTimer.current)
        closeTimer.current = setTimeout(() => setHover(false), 120)
      }

      const isZh = lang === 'zh'
      const footText = covered
        ? (isZh ? `本次照见 ${coveredCount} 项 · 点击跳到对应卡片 ↓` : `${coveredCount} observed · click to jump ↓`)
        : copy.uncovered

      return h('span', { className: 'mel-dir-item', ref, onMouseEnter: onEnter, onMouseLeave: onLeave },
        h('button', {
          type: 'button',
          className: 'mel-dir-btn' + (covered ? ' mel-direction-covered' : ''),
          'aria-expanded': shown,
          onClick: () => {
            if (covered) {
              setHover(false); setPinned(false); onJump()
            } else {
              setPinned(p => !p); if (pinned) setHover(false)
            }
          },
          onKeyDown: e => { if (e.key === 'Escape') { e.stopPropagation(); setPinned(false); setHover(false) } },
        }, label),
        shown ? h('div', { className: 'mel-method-pop', role: 'tooltip', ref: popup },
          method ? h('div', { className: 'mel-mp-q' }, `${label} · ${method.q}`) : null,
          method?.points?.length ? h('ul', { className: 'mel-mp-list' }, ...method.points.map((pt, i) => h('li', { key: i }, pt))) : null,
          method?.src ? h('p', { className: 'mel-mp-src' }, (isZh ? '线索来源：' : 'Signals: ') + method.src) : null,
          h('div', { className: 'mel-mp-foot' + (covered ? ' is-covered' : '') }, footText)) : null)
    }

    function ThemeBadge({ rawDim, label, lang }) {
      const [hover, setHover] = useState(false)
      const [pinned, setPinned] = useState(false)
      const ref = useRef(null)
      const popup = useRef(null)
      const openTimer = useRef(null)
      const closeTimer = useRef(null)
      const shown = hover || pinned

      const isZh = lang === 'zh'
      const code = (String(rawDim || '').trim().toUpperCase().match(/^[HASIT]\d+/) || [''])[0]
      const method = code ? (DIRECTION_METHODS[isZh ? 'zh' : 'en'] || DIRECTION_METHODS.en)[code] : null

      useEffect(() => () => { clearTimeout(openTimer.current); clearTimeout(closeTimer.current) }, [])
      useEffect(() => {
        const element = popup.current
        const panel = ref.current?.closest('.mel')
        if (!element || !panel || !shown) return
        const fit = () => {
          element.style.translate = ''
          const bounds = element.getBoundingClientRect()
          const frame = panel.getBoundingClientRect()
          const shift = Math.min(0, frame.right - 10 - bounds.right) || Math.max(0, frame.left + 10 - bounds.left)
          element.style.translate = shift ? shift + 'px' : ''
        }
        fit()
        window.addEventListener('resize', fit)
        return () => window.removeEventListener('resize', fit)
      }, [shown])
      useEffect(() => {
        if (!pinned) return
        const close = e => { if (!ref.current?.contains(e.target)) setPinned(false) }
        document.addEventListener('pointerdown', close)
        return () => document.removeEventListener('pointerdown', close)
      }, [pinned])

      if (!method) return h('div', { className: 'mel-theme' }, label)

      const onEnter = () => { clearTimeout(closeTimer.current); openTimer.current = setTimeout(() => setHover(true), 180) }
      const onLeave = () => { clearTimeout(openTimer.current); closeTimer.current = setTimeout(() => setHover(false), 120) }

      return h('span', { className: 'mel-theme-wrap', ref, onMouseEnter: onEnter, onMouseLeave: onLeave },
        h('button', {
          type: 'button',
          className: 'mel-theme-btn',
          'aria-expanded': shown,
          onClick: () => { setPinned(p => !p); if (pinned) setHover(false) },
          onKeyDown: e => { if (e.key === 'Escape') { e.stopPropagation(); setPinned(false); setHover(false) } },
        }, label),
        shown ? h('div', { className: 'mel-method-pop', role: 'tooltip', ref: popup },
          h('div', { className: 'mel-mp-q' }, `${label} · ${method.q}`),
          method.points?.length ? h('ul', { className: 'mel-mp-list' }, ...method.points.map((pt, i) => h('li', { key: i }, pt))) : null,
          method.src ? h('p', { className: 'mel-mp-src' }, (isZh ? '线索来源：' : 'Signals: ') + method.src) : null) : null)
    }

    function reviewCopy(lang) {
      const [domains, advice, scope, evidence, mechanism, judgment, counter, uncovered, medical, highlights, explanation, copy, method, noAdvice] = REVIEW_COPY[lang] || REVIEW_COPY.en
      return { domains: domains.split('|'), advice: advice.split('|'), scope, evidence, mechanism, judgment, counter, uncovered, medical, highlights, explanation, copy, method, noAdvice }
    }

    function TermPopover({ label, children }) {
      const [hover, setHover] = useState(false)
      const [open, setOpen] = useState(false)
      const ref = useRef(null)
      const popup = useRef(null)
      useEffect(() => {
        const element = popup.current
        const panel = ref.current?.closest('.mel')
        if (!element || !panel) return
        const fit = () => {
          element.style.translate = ''
          const bounds = element.getBoundingClientRect()
          const frame = panel.getBoundingClientRect()
          const shift = Math.min(0, frame.right - 8 - bounds.right) || Math.max(0, frame.left + 8 - bounds.left)
          element.style.translate = shift ? shift + 'px' : ''
        }
        fit()
        window.addEventListener('resize', fit)
        return () => window.removeEventListener('resize', fit)
      }, [open, hover])
      useEffect(() => {
        if (!open) return
        const close = e => { if (!ref.current?.contains(e.target)) setOpen(false) }
        document.addEventListener('pointerdown', close)
        return () => document.removeEventListener('pointerdown', close)
      }, [open])
      return h('span', { className: 'mel-term-wrap', ref, onMouseEnter: () => setHover(true), onMouseLeave: () => setHover(false) },
        h('button', { type: 'button', className: 'mel-term', 'aria-expanded': open || hover,
          onClick: () => { setOpen(!open); if (open) setHover(false) },
          onKeyDown: e => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); setHover(false) } } }, label),
        open || hover ? h('span', { className: 'mel-term-pop', ref: popup }, children) : null)
    }

    function mechanismText(m) {
      const mech = stripCodeTicks(m.mechanism)
      const glossary = (m.glossary || []).filter(item => item?.term && item?.definition).sort((a, b) => b.term.length - a.term.length)
      if (!glossary.length) return mech
      const lookup = new Map(glossary.map(item => [item.term, item.definition]))
      const escaped = glossary.map(item => item.term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      return mech.split(new RegExp('(' + escaped.join('|') + ')', 'g')).map((part, i) =>
        lookup.has(part) ? h(TermPopover, { label: part, key: i }, lookup.get(part)) : part)
    }

    function SourceIdentity({ evidence, lang }) {
      const info = evidence.identity || {}
      const zh = lang === 'zh'
      if (info.role === 'user') return h('small', null, zh ? '用户发言' : 'User message')
      const label = [info.host, info.agent, info.model].filter(Boolean).join(' · ')
      const status = !label ? (zh ? '来源未确认' : 'Source unconfirmed')
        : [!info.agent && (zh ? 'Agent 未确认' : 'Agent unconfirmed'), !info.model && (zh ? '模型未确认' : 'Model unconfirmed')].filter(Boolean).join(' · ') || (zh ? '已核实' : 'Verified')
      const detail = info.basis === 'event'
        ? (zh ? '身份来自这条事件自身的记录。' : 'Identity is recorded on this event.')
        : info.basis === 'request'
          ? (zh ? '身份来自同一请求或回合的记录。' : 'Identity is linked to the same request or turn.')
          : (zh ? '这条出处缺少可唯一对应的执行者或模型信息。' : 'The record does not uniquely identify the actor or model.')
      return h('details', { className: 'mel-source-identity' },
        h('summary', { title: detail }, [label, status].filter(Boolean).join(' · ')),
        h('p', null, detail),
        info.timeline?.length ? h('ul', null, ...info.timeline.map((m, i) => h('li', { key: i },
          '#' + m.seq + ' · ' + m.model + ' · ' + (zh ? '会话模型记录' : 'Session model record')))) : null)
    }

    const detailTitle = lang => ({
      zh: '展开细读', en: 'Read more', fr: 'Lire en détail', ja: '詳しく読む',
      es: 'Leer en detalle', pt: 'Ler em detalhe', de: 'Mehr lesen', ru: 'Подробнее', ko: '자세히 읽기',
    })[lang] || 'Read more'

    // Only link a quotation when it has one exact source on this card.
    function linkedBody(m, body, hl, lang, onEvidence) {
      const at = hl ? body.indexOf(hl) : -1
      const plainPart = (start, end) => {
        const slice = body.slice(start, end)
        if (at < 0 || start >= at + hl.length || end <= at) return renderHighlightedText(slice)
        const left = Math.max(at, start), right = Math.min(at + hl.length, end)
        return [body.slice(start, left), h('span', { className: 'mel-highlight', key: 'hl' + start }, body.slice(left, right)), body.slice(right, end)]
      }
      const pieces = []
      let offset = 0
      for (const match of body.matchAll(/「([^」\n]+)」|“([^”\n]+)”|«([^»\n]+)»|"([^"\n]+)"/gu)) {
        const q = match.slice(1).find(Boolean).trim()
        if ([...q].length < 2 || [...q].length > 24) continue
        const hits = (m.evidence || []).filter(e => typeof e?.quote === 'string' && e.quote.includes(q))
        if (hits.length !== 1 || !hits[0].where || !onEvidence) continue
        pieces.push(plainPart(offset, match.index))
        offset = match.index + match[0].length
        const glow = at >= 0 && at < offset && at + hl.length > match.index
        pieces.push(h('button', { key: match.index, type: 'button',
          className: 'mel-cite-link' + (glow ? ' mel-highlight' : ''), title: detailTitle(lang),
          onClick: () => onEvidence(m, hits[0].where) }, match[0]))
      }
      pieces.push(plainPart(offset, body.length))
      return pieces
    }

    const pageLabels = lang => ({
      zh: ['上一张', '下一张'], en: ['Previous', 'Next'], es: ['Anterior', 'Siguiente'], pt: ['Anterior', 'Seguinte'],
      fr: ['Précédente', 'Suivante'], de: ['Zurück', 'Weiter'], ru: ['Назад', 'Далее'], ja: ['前のカード', '次のカード'], ko: ['이전 카드', '다음 카드'],
    })[lang] || ['Previous', 'Next']

    function ObservationDetails({ m, t, copy, reportId, lang, focusWhere, pages = [], onPage, onClose }) {
      const position = pages.indexOf(m)
      const canPage = !!onPage && position >= 0 && pages.length > 1
      const labels = pageLabels(lang)
      const turn = step => {
        const next = pages[position + step]
        if (!canPage || !next) return
        setActiveWhere(null)
        onPage(next)
      }
      const [activeWhere, setActiveWhere] = useState(null)
      const ref = useRef(null)
      useEffect(() => { setActiveWhere(null) }, [m])
      const citations = [...(m.evidence || [])]
      const target = focusWhere ? citations.findIndex(e => e.where === focusWhere) : -1
      if (target > 0) citations.unshift(...citations.splice(target, 1))
      const reads = (m.readings || []).map(r => (typeof r === 'string' ? { by: '', text: r } : r)).filter(Boolean)
      return h('div', { className: 'mel-observation-more', ref,
        onKeyDown: e => {
          if (e.key === 'Escape') { e.stopPropagation(); onClose?.(); return }
          if (canPage && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey &&
              (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !e.target?.isContentEditable && !e.target?.matches?.('input,textarea,select')) {
            e.preventDefault()
            e.stopPropagation()
            turn(e.key === 'ArrowRight' ? 1 : -1)
          }
        } },
        canPage ? h('div', { className: 'mel-evidence-pager' },
          h('button', { type: 'button', className: 'mel-btn', disabled: position === 0, 'aria-keyshortcuts': 'ArrowLeft',
            onClick: e => { e.stopPropagation(); turn(-1) } }, '← ' + labels[0]),
          h('span', { role: 'status', 'aria-live': 'polite' }, (position + 1) + ' / ' + pages.length),
          h('button', { type: 'button', className: 'mel-btn', disabled: position === pages.length - 1, 'aria-keyshortcuts': 'ArrowRight',
            onClick: e => { e.stopPropagation(); turn(1) } }, labels[1] + ' →')) : null,
        h('button', { type: 'button', className: 'mel-btn mel-observation-close', 'aria-label': t('contextClose'),
          onClick: e => { e.stopPropagation(); onClose?.() } }, '×'),
        m.mechanism ? h('section', { className: 'mel-detail-block mel-detail-mechanism' },
          h('h3', null, copy.mechanism), h('p', { className: 'mel-mechanism' }, mechanismText(m))) : null,
        m.seen ? h('p', { className: 'mel-sub' }, m.seen) : null,
        m.ask ? h('div', { className: 'mel-ask' }, stripCodeTicks(m.ask)) : null,
        (m.evidence || []).length ? h('h3', null, t('evidence')) : null,
        ...citations.map((e, i) => h('div', { className: 'mel-quote' + (target >= 0 && i === 0 ? ' mel-cited' : ''), key: i },
          h('div', null, '「' + (e.quote || '') + '」'),
          /^A[1-5]/.test(m.dimension || '') ? h(SourceIdentity, { evidence: e, lang }) : null,
          e.where ? h('div', { className: 'mel-evidence-ref' }, h('small', null, e.where),
            h('button', { type: 'button', className: 'mel-context-btn', 'aria-expanded': activeWhere === e.where,
              onClick: ev => { ev.stopPropagation(); setActiveWhere(activeWhere === e.where ? null : e.where) } },
              activeWhere === e.where ? t('contextClose') : t('viewContextBtn'))) : null,
          activeWhere === e.where ? h(ContextBox, { targetWhere: e.where, reportId, t, key: e.where }) : null)),
        ...reads.flatMap((read, i) => [h('h3', { key: 'r' + i }, t(({ you: 'byYou', ai: 'byAi', thing: 'byThing' })[read.by] || 'readings')),
          h('p', { key: 'p' + i }, read.text)]))
    }

    function Mirror({ m, idx, seed, region, lang, style, t, reportId, modern, position, cardId, onEvidence, expanded = false, onToggle, focusWhere, pages = [], onPage, onClose }) {
      const copy = reviewCopy(lang)
      const body = stripCodeTicks(m.body || m.seen || '')
      const theme = formatDimensionTheme(m.dimension, lang)
      const maxim = modern ? m.maxim : pickMaxim(m, idx, seed, region, lang)
      const hl = stripCodeTicks(m.highlight || '')
      const paragraphs = body.split(/\r?\n[ \t]*\r?\n/).map(text => text.trim()).filter(Boolean)
      const hasAside = Boolean(m.judgment || m.counterHypothesis)
      const layoutPosition = hasAside && (position === 'lead' || position === 'tail') ? position : 'regular'
      const showAside = hasAside && (expanded || layoutPosition !== 'regular')
      const hasDetails = Boolean(m.mechanism || m.ask || m.evidence?.length || m.readings?.length || m.seen)
      const onCardClick = e => {
        if (expanded || !onToggle || !hasDetails) return
        if (e?.target?.closest?.('button, a, summary, input, textarea, select')) return
        onToggle(m)
      }
      const onCardKey = e => {
        if (e.target !== e.currentTarget || !onToggle || !hasDetails) return
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onToggle(m)
        }
      }
      return h('article', { className: 'mel-card mel-observation', id: cardId, 'data-position': layoutPosition,
        'data-expanded': expanded ? 'true' : undefined, 'data-has-aside': hasAside ? 'true' : undefined,
        tabIndex: 0, 'aria-expanded': expanded, onClick: onCardClick, onKeyDown: onCardKey,
        style: hasDetails ? { cursor: expanded ? 'default' : 'pointer' } : undefined },
        h('div', { className: 'mel-observation-main' },
          theme ? h(ThemeBadge, { rawDim: m.dimension, label: theme, lang }) : null,
          h('h2', null, stripCodeTicks(m.title || '')),
          /^A[1-5]/.test(m.dimension || '') ? (() => {
            const names = [...new Set((m.evidence || []).filter(e => e.identity?.role !== 'user')
              .map(e => [e.identity?.host, e.identity?.agent, e.identity?.model].filter(Boolean).join(' · ')).filter(Boolean))]
            return names.length ? h('p', { className: 'mel-sub' }, names.join(' / ')) : null
          })() : null,
          ...paragraphs.map((text, index) => h('p', { className: 'mel-body', key: index }, linkedBody(m, text, hl, lang, onEvidence))),
          maxim ? h('div', { className: 'mel-maxim' },
            h('span', null, h('i', null, ORNAMENT[style] || '◈'), '「' + maxim.text + '」'),
            maxim.from ? h('small', null, '—— ' + maxim.from) : null) : null),
        showAside ? h('aside', { className: 'mel-observation-aside' },
          m.judgment ? h('section', { className: 'mel-verdict mel-verdict-judgment' },
            h('h3', null, copy.judgment), h('p', null, m.judgment)) : null,
          m.counterHypothesis ? h('section', { className: 'mel-verdict mel-verdict-counter' },
            h('h3', null, copy.counter), h('p', null, m.counterHypothesis)) : null) : null,
        expanded ? h(ObservationDetails, { m, t, copy, reportId, lang, focusWhere, pages, onPage, onClose }) : null)
    }

    // ---------- 分享明信片与导出核心实现 ----------
    function isInnerMirror(m) {
      if (!m) return true
      const dim = String(m.dimension || '').trim().toUpperCase()
      const dom = String(m.domain || '').trim().toUpperCase()
      const code = String(m.code || '').trim().toUpperCase()
      const title = String(m.title || '')
      if (dim.startsWith('I') || dom.startsWith('I') || code.startsWith('I')) return true
      if ([dim, dom, code, title].some(value => /本心|自我观察|写给你自己的信/.test(value))) return true
      if ([dim, dom, code].some(value => /^(?:INNER|SELF)(?:$|[^A-Z])/.test(value))) return true
      if (dim.includes('心') || dom.includes('心')) return true
      // 必须明确判定为 H, A, S 域之一；无法可靠判定时默认归为本心，防止误导出
      return !/^[HAS]$/.test(dom) && ![dim, code].some(value => /^[HAS][1-5](?:$|[^A-Z0-9])/.test(value))
    }

    const IGNORED_PROJECTS = new Set(['', '?', '未知项目', '未命名项目', 'unknown'])

    function collectProjects(review) {
      const projs = new Set()
      if (!review) return projs
      if (review.meta?.project) projs.add(String(review.meta.project).trim())
      if (Array.isArray(review.meta?.projects)) {
        review.meta.projects.forEach(p => p && projs.add(String(p).trim()))
      }
      if (Array.isArray(review.meta?.shareStats?.projects)) {
        review.meta.shareStats.projects.forEach(p => p && projs.add(String(p).trim()))
      }
      const allMirrors = [
        ...(review.mirrors || []),
        ...(review.ai_side?.mirrors || []),
        ...(review.society || []),
        ...(review.inner || []),
      ]
      for (const m of allMirrors) {
        for (const e of (m.evidence || [])) {
          if (typeof e?.where === 'string') {
            const parts = e.where.split(/\s*·\s*/)
            if (parts.length >= 3) {
              const p = parts[1].trim()
              if (p && !IGNORED_PROJECTS.has(p)) projs.add(p)
            } else if (parts.length === 2) {
              const p = parts[0].trim()
              if (p && !/^\d{4}-\d{2}-\d{2}$/.test(p) && !IGNORED_PROJECTS.has(p)) projs.add(p)
            }
          }
        }
      }
      if (typeof review.who === 'string') {
        const m = /DSH[「(（]([^」)）]+)[」)）]/.exec(review.who)
        if (m && m[1]) projs.add(m[1].trim())
      }
      if (typeof review.scope === 'string') {
        const m = /范围[：:]\s*([^\s，,。]+?)(?:工作区|的|\s)/.exec(review.scope)
        if (m && m[1] && m[1].length >= 2 && m[1].length <= 25) projs.add(m[1].trim())
      }
      return new Set([...projs].filter(p => p.length >= 2 && !IGNORED_PROJECTS.has(p)))
    }

    function replaceProjectsSmoothly(text, projects = [], lang = 'zh') {
      if (typeof text !== 'string' || !text) return ''
      const isCjkPlaceholder = /^(?:zh|ja)/i.test(String(lang || 'zh'))
      const placeholder = isCjkPlaceholder ? '某项目' : 'a project'

      const uniqueProjects = [...new Set(
        [...(projects || [])].map(p => String(p || '').trim()).filter(p => p.length >= 2 && !IGNORED_PROJECTS.has(p) && p !== placeholder),
      )].sort((a, b) => b.length - a.length)

      const withKnownNames = uniqueProjects.length ? replaceKnownNames(text, uniqueProjects, placeholder) : text
      return withKnownNames.replace(/([在和与及对把从到给])(?:(?![在和与及对把从到给的了里中])\p{Script=Han}){2,10}(?:项目|工程|计划|工作区|研究中心)(?=[中里内])/gu, (_, prefix) =>
        prefix + placeholder)
    }

    function replaceKnownNames(text, uniqueProjects, placeholder) {
      const names = uniqueProjects.map(name => {
        const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        const left = /^[A-Za-z0-9_]/.test(name) ? '(?<![A-Za-z0-9_])' : ''
        const right = /[A-Za-z0-9_]$/.test(name) ? '(?![A-Za-z0-9_])' : ''
        return left + escaped + right
      }).join('|')
      const quoted = ['「」', '“”', '""'].map(([left, right]) => left + '(?:' + names + ')' + right)
      return text.replace(new RegExp([...quoted, names].join('|'), 'gi'), placeholder)
    }

    function cleanPrivacy(s, projects = null, { hideProjects = false, lang = 'zh' } = {}) {
      if (typeof s !== 'string') return ''
      let out = s
        .replace(/\b(?:Bearer|Basic)\s+[A-Za-z0-9._+/=-]+/gi, '')
        .replace(/\b(?:sk|pk|ghp|gho|xox[abp])[-_][A-Za-z0-9_-]{10,}\b/g, '')
        .replace(/\b(?:api[_-]?key|access[_-]?token|password|secret)\s*["']?\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi, '')
        .replace(/\[(?:邮箱|电话|密钥|长串|项目|出处|密码|私密|token|key|secret)[^\]]*\]/gi, '')
        .replace(/[a-zA-Z0-9_.+-]+@[a-zA-Z0-9-]+\.[a-zA-Z0-9-.]+/g, '')
        .replace(/(?:\+?\d{1,4}[-.\s]?)?(?:\(?\d{2,4}\)?[-.\s]?)?\d{3,4}[-.\s]?\d{3,5}\b/g, '')
        .replace(/\b[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}\b/g, '')
        .replace(/\b[0-9a-fA-F]{6,}\b/g, '')
        .replace(/#\d+\b/g, '')
        .replace(/(?:[A-Za-z]:)?[\/\\~](?:[^\s\/\\:*?"<>|\r\n]+[\/\\])+[^\s\/\\:*?"<>|\r\n]*/g, '')

      if (hideProjects) {
        out = replaceProjectsSmoothly(out, projects, lang)
      }

      return out.replace(/\s+/g, ' ').trim()
    }

    const SAFE_DEFAULT_HEADLINES = {
      zh: '我和 AI 一起做事的这段时间',
      en: 'Collaborating with AI',
      ja: 'AIと共创した时间',
      ko: '나와 AI가 함께 일한 시간',
      es: 'Colaborando con IA',
      fr: "Collaborer avec l'IA",
      de: 'Zusammenarbeit mit der KI',
      ru: 'Сотрудничество с ИИ',
      pt: 'Colaborando com IA',
    }

    // 分享隐私提醒（2026-11-08 发起人定：选项 B）。本机做不到可靠识别所有项目名、人名，
    // 所以不硬拦截自由正文，而是在分享时列出"可能涉及隐私"的地方，由用户一键隐藏或改写。
    const PRIVACY_TEXT = {
      zh: { title: '隐私提醒', found: '发现 {n} 处可能涉及隐私，导出前请看一眼', none: '没发现明显的隐私线索，导出前仍请自己看一眼', show: '展开', hide: '收起', hideBlock: '隐藏这一块', hidden: '已隐藏',
        hideProjects: '隐藏项目名',
        done: '已在本机去掉：邮箱、电话、密钥、会话编号、文件路径{p}。', proj: '，并已将 {n} 个项目名替换为「某项目」', projKept: '；当前保留项目名（可随时开启隐藏）', inner: '「自己」这一域永远不会出现在分享里。',
        unsure: '本机认不全所有项目名、人名和公司名，所以不确定的内容列在下面供你核对。', auto: '「我的做法」「一个瞬间」是从复盘正文里自动摘的，原样放进了预览。', full: '「导出这份复盘」会包含全部镜子正文（不含「自己」这一域），同样会处理上面这些项。',
        name: '可能是项目名、产品名、公司名或人名', quote: '引号里可能是原话或具体名称', num: '数字可能对应金额、日期、编号或排名', life: '涉及工作单位、求职、收入、健康或家人', file: '像文件名、账号或链接' },
      en: { title: 'Privacy check', found: '{n} spots may be private. Take a look before exporting', none: 'Nothing obviously private found. Still take a look before exporting', show: 'Show', hide: 'Hide', hideBlock: 'Hide this block', hidden: 'Hidden',
        hideProjects: 'Hide project names',
        done: 'Already removed on this device: emails, phone numbers, keys, session IDs, file paths{p}.', proj: ', and replaced {n} project names with "a project"', projKept: '; project names are kept by default (toggle to hide)', inner: 'The “Yourself” domain never appears in a share.',
        unsure: 'This device cannot recognise every project, person or company name, so uncertain text is listed below for your review.', auto: '"My practices" and "A moment" were picked from the review text as is.', full: '"Export this review" includes all mirror text (the “Yourself” domain excluded), with the same protections applied.',
        name: 'may be a project, product, company or person name', quote: 'quoted text may be an exact phrase or a specific name', num: 'numbers may be amounts, dates, IDs or rankings', life: 'mentions work, job search, income, health or family', file: 'looks like a file name, account or link' },
      ko: { title: '개인정보 확인', found: '개인정보일 수 있는 곳 {n}곳을 찾았습니다. 내보내기 전에 한 번 확인해 주세요', none: '눈에 띄는 개인정보 단서는 없지만, 내보내기 전에 한 번 더 살펴보세요', show: '펼치기', hide: '접기', hideBlock: '이 블록 숨기기', hidden: '숨김',
        hideProjects: '프로젝트 이름 숨기기',
        done: '이 기기에서 이미 가린 항목: 이메일, 전화번호, 비밀 키, 세션 번호, 파일 경로{p}.', proj: ', 프로젝트 이름 {n}개를 「어느 프로젝트」로 바꿈', projKept: ' (기본으로 프로젝트 이름 유지 · 언제든 숨길 수 있음)', inner: '「자기 관찰」 영역은 별도 선택 없이 공유에 포함되지 않습니다.',
        unsure: '이 기기에서 모든 프로젝트명·실명·회사명을 완전히 구분할 수는 없으므로, 확인이 필요한 항목을 아래에 모았습니다.', auto: '「나의 방식」과 「한 순간」은 복기 본문에서 발췌해 그대로 미리 보기에 담았습니다.', full: '「이 복기 내보내기」에는 전체 관찰 본문이 포함되며 동일한 보호 규칙이 적용됩니다.',
        name: '프로젝트명·제품명·회사명 또는 실명일 수 있음', quote: '따옴표 안은 원문이나 고유명사일 수 있음', num: '숫자는 금액·날짜·번호·순위일 수 있음', life: '직장·구직·수입·건강·가족과 관련된 내용', file: '파일 이름·계정 또는 링크처럼 보임' },
      ja: { title: 'プライバシーの確認', found: '{n} か所にプライバシーに関わる可能性があります。書き出す前にご確認ください', none: '目立つ手がかりはありませんでしたが、書き出す前にご確認ください', show: '開く', hide: '閉じる', hideBlock: 'このブロックを隠す', hidden: '非表示',
        hideProjects: 'プロジェクト名を隠す',
        done: '端末内で除去済み：メール、電話番号、鍵、会話ID、ファイルパス{p}。', proj: '、およびプロジェクト名 {n} 件を「某项目」に置換済み', projKept: '（プロジェクト名は表示中・必要に応じて隠せます）', inner: '「自分」の領域は共有に一切含まれません。',
        unsure: 'プロジェクト名・人名・会社名をすべて見分けることはできないため、不確かなものを下に挙げています。', auto: '「私のやり方」「ひとつの瞬間」は振り返り本文からそのまま抜き出しています。', full: '「この振り返りを書き出す」には全ての鏡の本文（「自分」の領域を除く）が含まれます。',
        name: 'プロジェクト名・製品名・会社名・人名の可能性', quote: '引用符内は原文や固有名の可能性', num: '数字は金額・日付・番号・順位の可能性', life: '勤務先・就職・収入・健康・家族に関わる内容', file: 'ファイル名・アカウント・リンクのようです' },
      es: { title: 'Revisión de privacidad', found: '{n} puntos pueden ser privados. Revísalos antes de exportar', none: 'No se encontró nada claramente privado. Revísalo igualmente antes de exportar', show: 'Ver', hide: 'Ocultar', hideBlock: 'Ocultar este bloque', hidden: 'Oculto',
        hideProjects: 'Ocultar nombres de proyectos',
        done: 'Ya eliminado en este equipo: correos, teléfonos, claves, IDs de sesión, rutas{p}.', proj: ' y {n} nombres de proyecto sustituidos por «a project»', projKept: ' (se conservan los nombres de proyecto; puedes ocultarlos)', inner: 'El dominio «Tú» nunca aparece al compartir.',
        unsure: 'Este equipo no reconoce todos los nombres de proyectos, personas o empresas; lo dudoso se lista abajo.', auto: '"Mi forma de trabajar" y "Un momento" se tomaron tal cual del texto del análisis.', full: '"Exportar este análisis" incluye todo el texto de los espejos (sin el dominio «Tú»).',
        name: 'puede ser un nombre de proyecto, producto, empresa o persona', quote: 'el texto entre comillas puede ser literal o un nombre', num: 'los números pueden ser importes, fechas, IDs o posiciones', life: 'menciona trabajo, búsqueda de empleo, ingresos, salud o familia', file: 'parece un archivo, cuenta o enlace' },
      fr: { title: 'Vérification de confidentialité', found: '{n} passages peuvent être privés. Jetez un œil avant d’exporter', none: 'Rien de manifestement privé. Jetez quand même un œil avant d’exporter', show: 'Afficher', hide: 'Masquer', hideBlock: 'Masquer ce bloc', hidden: 'Masqué',
        hideProjects: 'Masquer les noms de projet',
        done: 'Déjà retiré sur cet appareil : courriels, téléphones, clés, identifiants de session, chemins{p}.', proj: ', et {n} noms de projet remplacés par « a project »', projKept: ' (noms de projet conservés par défaut ; masquables ici)', inner: 'Le domaine « Vous-même » n’apparaît jamais dans un partage.',
        unsure: 'Cet appareil ne reconnaît pas tous les noms de projets, de personnes ou d’entreprises ; le doute est listé ci-dessous.', auto: '« Ma façon de faire » et « Un moment » sont repris tels quels du texte du débrief.', full: '« Exporter ce débrief » inclut tout le texte des miroirs (hors du domaine « Vous-même »).',
        name: 'peut être un nom de projet, de produit, d’entreprise ou de personne', quote: 'le texte entre guillemets peut être une citation ou un nom', num: 'les nombres peuvent être des montants, dates, identifiants ou classements', life: 'évoque travail, recherche d’emploi, revenus, santé ou famille', file: 'ressemble à un fichier, un compte ou un lien' },
      de: { title: 'Datenschutz-Check', found: '{n} Stellen könnten privat sein. Bitte vor dem Export ansehen', none: 'Nichts offensichtlich Privates gefunden. Bitte trotzdem vor dem Export ansehen', show: 'Zeigen', hide: 'Einklappen', hideBlock: 'Block ausblenden', hidden: 'Ausgeblendet',
        hideProjects: 'Projektnamen ausblenden',
        done: 'Bereits lokal entfernt: E-Mails, Telefonnummern, Schlüssel, Sitzungs-IDs, Dateipfade{p}.', proj: ' sowie {n} Projektnamen durch „a project“ ersetzt', projKept: ' (Projektnamen bleiben sichtbar; bei Bedarf ausblendbar)', inner: 'Der Bereich „Du selbst“ erscheint nie in einer Freigabe.',
        unsure: 'Dieses Gerät erkennt nicht alle Projekt-, Personen- oder Firmennamen; Unsicheres wird unten aufgelistet.', auto: '„Meine Arbeitsweise“ und „Ein Moment“ stammen unverändert aus dem Rückblick.', full: '„Diesen Rückblick exportieren“ enthält alle Spiegeltexte (ohne den Bereich „Du selbst“).',
        name: 'könnte ein Projekt-, Produkt-, Firmen- oder Personenname sein', quote: 'Text in Anführungszeichen könnte ein Zitat oder Name sein', num: 'Zahlen könnten Beträge, Daten, IDs oder Ränge sein', life: 'betrifft Arbeitgeber, Jobsuche, Einkommen, Gesundheit oder Familie', file: 'sieht aus wie Datei, Konto oder Link' },
      ru: { title: 'Проверка приватности', found: 'Найдено мест, где может быть личное: {n}. Посмотрите перед экспортом', none: 'Явно личного не найдено. Всё равно посмотрите перед экспортом', show: 'Показать', hide: 'Свернуть', hideBlock: 'Скрыть блок', hidden: 'Скрыто',
        hideProjects: 'Скрывать названия проектов',
        done: 'Уже удалено на этом устройстве: почта, телефоны, ключи, номера сессий, пути к файлам{p}.', proj: ', а названия проектов ({n}) заменены на «a project»', projKept: ' (названия проектов сохраняются; при желании можно скрыть)', inner: 'Область «Вы сами» никогда не попадает в публикацию.',
        unsure: 'Устройство не может распознать все названия проектов, имена и компании, поэтому сомнительное перечислено ниже.', auto: '«Мой подход» и «Один момент» взяты из текста разбора как есть.', full: '«Экспорт разбора» включает весь текст граней (без области «Вы сами»).',
        name: 'может быть названием проекта, продукта, компании или именем', quote: 'текст в кавычках может быть цитатой или названием', num: 'числа могут быть суммами, датами, номерами или местами', life: 'касается работы, поиска работы, дохода, здоровья или семьи', file: 'похоже на файл, аккаунт или ссылку' },
      pt: { title: 'Verificação de privacidade', found: '{n} trechos podem ser privados. Dê uma olhada antes de exportar', none: 'Nada claramente privado. Mesmo assim, dê uma olhada antes de exportar', show: 'Mostrar', hide: 'Recolher', hideBlock: 'Ocultar este bloco', hidden: 'Oculto',
        hideProjects: 'Ocultar nomes de projetos',
        done: 'Já removido neste dispositivo: e-mails, telefones, chaves, IDs de sessão, caminhos{p}.', proj: ' e {n} nomes de projeto substituídos por "a project"', projKept: ' (nomes de projeto mantidos por padrão; oculte quando quiser)', inner: 'O domínio «Você mesmo» nunca aparece ao compartilhar.',
        unsure: 'Este dispositivo não reconhece todos os nomes de projetos, pessoas ou empresas; o que é incerto aparece abaixo.', auto: '"Meu jeito de fazer" e "Um momento" foram tirados do texto da análise como estão.', full: '"Exportar esta análise" inclui todo o texto dos espelhos (sem o domínio «Você mesmo»).',
        name: 'pode ser nome de projeto, produto, empresa ou pessoa', quote: 'texto entre aspas pode ser literal ou um nome', num: 'números podem ser valores, datas, IDs ou posições', life: 'menciona trabalho, busca de emprego, renda, saúde ou família', file: 'parece arquivo, conta ou link' },
    }
    function privacyText(lang) { return PRIVACY_TEXT[(lang || 'zh').slice(0, 2)] || PRIVACY_TEXT.en }

    const PRIVACY_NAME_OK = new Set(['ai', 'melete', 'dsh', 'deepseek', 'claude', 'gpt', 'chatgpt', 'agent', 'agents', 'api', 'skill', 'skills', 'ok', 'pdf', 'ppt', 'app', 'ui', 'ux', 'llm', 'mcp', 'html', 'css', 'json', 'markdown', 'git', 'github', 'i', 'im', 'id'])
    const PRIVACY_LIFE = /公司|单位|客户|老板|领导|同事|面试|应聘|求职|简历|工资|薪|收入|合同|离职|医院|看病|病|药|家人|父母|孩子|老婆|老公|女朋友|男朋友|学校|老师|地址|账号|身份证|employer|company|client|boss|colleague|interview|resume|résumé|salary|income|contract|hospital|doctor|diagnos|family|wife|husband|girlfriend|boyfriend|kids?\b|school|address|account|会社|上司|面接|給料|病院|家族|empresa|jefe|entrevista|salario|familia|entreprise|patron|entretien|salaire|famille|firma|chef|vorstellungsgespräch|gehalt|familie|компани|начальник|собеседован|зарплат|семь|empresa|chefe|salário|família/i
    function scanPrivacyText(text, lang) {
      const hits = []
      if (!text || typeof text !== 'string') return hits
      const seen = new Set()
      const add = (term, why) => { const k = term.toLowerCase() + '|' + why; if (!seen.has(k)) { seen.add(k); hits.push({ term, why }) } }
      const isZh = (lang || '').startsWith('zh') || (lang || '').startsWith('ja') || (lang || '').startsWith('ko')
      // 拉丁字母的专有名词：中日文里出现的任意英文词；其他语言里句中大写词、驼峰、全大写
      const latin = /[A-Za-z][A-Za-z0-9_\-]{1,}/g
      let m
      while ((m = latin.exec(text))) {
        const w = m[0]
        if (PRIVACY_NAME_OK.has(w.toLowerCase())) continue
        if (isZh) { add(w, 'name'); continue }
        const before = text.slice(0, m.index).trimEnd()
        const sentenceStart = before === '' || /[.!?。！？:：\n]$/.test(before)
        const camel = /[a-z][A-Z]/.test(w) || /^[A-Z]{2,}$/.test(w)
        if ((camel || (/^[A-Z]/.test(w) && !sentenceStart)) && w.length >= 2) add(w, 'name')
      }
      const quote = /[「“"『‘'«]([^」”"』’'»]{1,24})[」”"』’'»]/g
      while ((m = quote.exec(text))) add(m[1], 'quote')
      const num = /\d[\d,.:/%-]*\d|\d{2,}/g
      while ((m = num.exec(text))) add(m[0], 'num')
      const life = new RegExp(PRIVACY_LIFE.source, 'gi')
      while ((m = life.exec(text))) add(m[0], 'life')
      const file = /\b[\w-]+\.(?:md|js|ts|py|json|txt|docx?|xlsx?|pptx?|pdf|png|jpe?g|html?)\b|www\.|https?:|@\w+/gi
      while ((m = file.exec(text))) add(m[0], 'file')
      return hits
    }

    function buildPrivacyReport(data, hiddenBlocks, lang, showMoments = true) {
      const cardTexts = list => (list || []).flatMap(c => [c.title, c.body, ...(showMoments ? [c.shareDate, c.shareMoment] : [])])
      const glossaryTexts = list => (list || []).flatMap(c => c.glossary.flatMap(g => [g.term, g.definition]))
      const blocks = [
        ['cover', [data.headline, data.summary]],
        ['cards:H', cardTexts(data.hCards)], ['gloss:H', glossaryTexts(data.hCards)], ['adv:H', [data.hAdvice?.title, data.hAdvice?.body]], ['q:H', [data.hQuestion]],
        ['cards:A', cardTexts(data.aCards)], ['gloss:A', glossaryTexts(data.aCards)], ['noteToAi', [data.noteToAi]], ['adv:A', [data.aAdvice?.title, data.aAdvice?.body]], ['q:A', [data.aQuestion]],
        ['cards:S', cardTexts(data.sCards)], ['gloss:S', glossaryTexts(data.sCards)], ['adv:S', [data.sAdvice?.title, data.sAdvice?.body]], ['q:S', [data.sQuestion]],
        ['cards:I', cardTexts(data.iCards)], ['gloss:I', glossaryTexts(data.iCards)], ['adv:I', [data.iAdvice?.title, data.iAdvice?.body]], ['q:I', [data.iQuestion]],
        ['question', [data.question]],
      ]
      const items = []
      for (const [id, texts] of blocks) {
        for (const text of texts) {
          if (!text) continue
          for (const hit of scanPrivacyText(text, lang)) items.push({ block: id, text, ...hit, hidden: hiddenBlocks.has(id) })
        }
      }
      return items
    }

    function PrivacyPanel({ data, hiddenBlocks, toggleBlock, lang, t, showMoments }) {
      const P = privacyText(lang)
      const D = shareDeckText(lang)
      const items = buildPrivacyReport(data, hiddenBlocks, lang, showMoments)
      const active = items.filter(i => !i.hidden)
      const [open, setOpen] = useState(false)
      const blockLabel = {
        cover: D.pages.overview.title,
        usage: D.pages.usage.title,
        ai: D.pages.ai.title,
        society: D.pages.society.title,
        self: D.pages.self.title,
        question: t('shareTagQuestion') || '?',
      }
      const mark = (text, term) => {
        const i = text.indexOf(term)
        if (i < 0) return term
        const a = Math.max(0, i - 10), b = Math.min(text.length, i + term.length + 10)
        return [a > 0 ? '…' : '', text.slice(a, i), h('mark', { key: 'm' }, term), text.slice(i + term.length, b), b < text.length ? '…' : '']
      }
      return h('div', { className: 'mel-share-privacy', role: 'region', 'aria-label': P.title },
        h('div', { className: 'mel-share-privacy-head' },
          h('span', null, `🔒 ${P.title} · `, active.length ? P.found.replace('{n}', active.length) : P.none),
          h('button', { type: 'button', className: 'mel-btn mel-btn-subtle', onClick: () => setOpen(!open) }, open ? P.hide : P.show)),
        open ? h('div', null,
          h('ul', null,
            h('li', null, P.done.replace('{p}', data.projectCount ? (data.hideProjects ? P.proj.replace('{n}', data.projectCount) : (P.projKept || '')) : '')),
            h('li', null, P.inner),
            h('li', null, P.unsure),
            data.autoPicked ? h('li', null, P.auto) : null,
            h('li', null, P.full)),
          items.length ? h('div', { style: { marginTop: 6 } },
            ...items.slice(0, 30).map((it, idx) => h('div', { key: idx, className: 'mel-share-privacy-hit' },
              h('span', { className: 'blk-name' }, blockLabel[it.block] || it.block),
              h('span', null, mark(String(it.text || ''), it.term)),
              h('span', { className: 'why' }, P[it.why] || ''),
              it.hidden ? h('span', { className: 'done' }, P.hidden)
                : h('button', { type: 'button', className: 'mel-btn mel-btn-subtle', onClick: () => toggleBlock(it.block) }, P.hideBlock)))) : null) : null)
    }

    function exportSourceNames(review) {
      const stats = review.meta?.shareStats?.models || review.meta?.stats?.models || []
      const events = (review.ai_side?.mirrors || []).flatMap(card => card.evidence || [])
      return [...new Set(['DSH', 'Codex', 'Antigravity', 'DeepSeek', 'Claude', 'Gemini', 'WorkBuddy',
        ...stats, review.meta?.by, review.meta?.model,
        ...events.flatMap(e => [e.identity?.model, e.identity?.agent, ...(e.identity?.timeline || []).map(item => item.model)]),
      ].flatMap(value => typeof value === 'string' ? [value, ...value.split('/')] : []).filter(value => value.length >= 2))]
        .sort((a, b) => b.length - a.length)
    }

    function withoutSourceNames(value, names) {
      if (typeof value !== 'string') return ''
      return names.reduce((text, name) => {
        const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        const left = /^\w/.test(name) ? '(?<![A-Za-z0-9_])' : ''
        const right = /\w$/.test(name) ? '(?![A-Za-z0-9_])' : ''
        return text.replace(new RegExp(left + escaped + right, 'gi'), 'AI')
      }, value.replace(/(?<![A-Za-z0-9])(?:gpt|o[134]|gemini|claude|deepseek|codex|grok|qwen|llama|mistral)[._-][a-z0-9]+(?:[._-][a-z0-9]+)*/gi, 'AI'))
    }

    function verifiedSourceLabels(card) {
      return [...new Set((card.evidence || []).flatMap(e => {
        const info = e.identity
        if (!info || !['event', 'request'].includes(info.basis) || (!info.model && !info.agent) || e.who === 'user') return []
        return [[info.host || ({ dsh: 'DSH', codex: 'Codex' })[e.source], info.agent, info.model].filter(Boolean).join(' · ')]
      }))]
    }

    function sourceExportNote(zh, named) {
      return named
        ? (zh ? 'AI 生成的个人复盘。名称仅标明对应记录的来源，观察限于所选会话。Melete 独立整理，所提及的厂商未审核或背书。' : 'AI-generated personal review. Names identify the cited sources. Observations are limited to the selected sessions. Prepared independently by Melete, without review or endorsement by the providers named.')
        : (zh ? 'AI 生成的个人复盘，基于分享者选定的会话。' : 'AI-generated personal review of selected sessions.')
    }

      // 方法库：别人摸索出来的工作流、Skill 与技巧。出处、许可证原样保留；文案按界面语言取，缺了回退英文。
      // dims 是照见图谱的维度编号，用来和最近一次复盘里的镜子做"相邻"匹配。
      const ULTRA_METHODS = [
        {
          "id": "spec-first-then-build",
          "kind": "workflow",
          "dims": [
            "H1.1",
            "H1.3",
            "A1.1"
          ],
          "source": {
            "name": "github/spec-kit · spec-driven.md",
            "url": "https://github.com/github/spec-kit/blob/main/spec-driven.md",
            "license": "MIT",
            "version": "main · checked 2026-12",
            "compatibility": "Any chat or coding agent"
          },
          "text": {
            "zh": {
              "title": "先写规格，再让 AI 动手",
              "what": "先用几段话写清「要什么、做到什么算完」，再让 AI 出计划，最后才开始做。这套流程把想法落成文字，AI 做的范围也随之有了边界。",
              "try": "下次开工前，先写五行：目标、不做什么、做完的样子，再让 AI 照着出计划。",
              "prompt": "我想做的事是：……\n不做的部分：……\n做完的样子：……\n请先只根据这三条列一份计划，不要动手，等我确认。",
              "skip": "事情很小、一步就能做完时，不必先写规格。",
              "near": "和「起意」「交代」两面相邻：方向先由你写下，再交给 AI。",
              "when": "任务超过一步、容易做跑偏，或返工成本较高时。",
              "prereq": "能用 3–5 行说清目标、不做项和完成标准，无需安装额外工具。",
              "effort": "约 3–5 分钟，多一轮计划确认。",
              "check": "动手后返工次数是否减少，AI 是否不再顺手改到范围外。"
            },
            "en": {
              "title": "Write the spec, then build",
              "what": "Write a short spec first: what you want, and what counts as done. Ask the AI for a plan from that spec, and start the work only after that. The spec puts your intent in words and sets the edge of what the AI does.",
              "try": "Before your next task, write five lines: the goal, what is out of scope, and what done looks like. Then ask for a plan from those lines.",
              "prompt": "Here is what I want: ...\nOut of scope: ...\nWhat done looks like: ...\nDraft a plan from only these three points. Do not start yet. Wait for my go-ahead.",
              "skip": "For a small task that takes one step, a spec is extra work and you can skip it.",
              "near": "Next to the 'origin' and 'briefing' lenses: you write the direction down first, then hand it over.",
              "when": "Multi-step tasks that easily drift or are costly to rework.",
              "prereq": "Able to state goal, non-goals, and done criteria in 3–5 lines; no install needed.",
              "effort": "3–5 minutes and one extra planning turn.",
              "check": "Fewer rework rounds and fewer out-of-scope changes."
            },
            "ja": {
              "title": "先に仕様を書いてから作る",
              "what": "まず短い仕様を書きます。何が欲しいか、どこまでできたら完了か、の二点です。その仕様から AI に計画を出してもらい、作業に入るのはそのあとです。仕様にすることで、あなたの意図が言葉になり、AI が動く範囲にも縁ができます。",
              "try": "次の作業の前に、五行書いてみてください。目標、やらないこと、完成の姿。その五行から計画を出してもらいます。",
              "prompt": "やりたいこと：……\nやらないこと：……\n完成の姿：……\nこの三点だけをもとに計画を作ってください。まだ作業は始めず、私の了承を待ってください。",
              "skip": "一手で終わる小さな作業なら、仕様は余分な手間です。省いて構いません。",
              "near": "「起意」「申し送り」の鏡の隣：方向をまずあなたが書き、それから渡します。",
              "when": "Multi-step tasks that easily drift or are costly to rework.",
              "prereq": "Able to state goal, non-goals, and done criteria in 3–5 lines; no install needed.",
              "effort": "3–5 minutes and one extra planning turn.",
              "check": "Fewer rework rounds and fewer out-of-scope changes."
            },
            "es": {
              "title": "Escribe la especificación y luego construye",
              "what": "Escribe primero una especificación breve: qué quieres y qué cuenta como terminado. Pide a la IA un plan a partir de esa especificación y empieza el trabajo solo después. La especificación pone tu intención en palabras y marca hasta dónde llega la IA.",
              "try": "Antes de tu próxima tarea, escribe cinco líneas: el objetivo, lo que queda fuera y cómo se ve lo terminado. Después pide un plan a partir de esas líneas.",
              "prompt": "Esto es lo que quiero: ...\nQueda fuera: ...\nCómo se ve lo terminado: ...\nRedacta un plan solo a partir de estos tres puntos. No empieces todavía. Espera mi visto bueno.",
              "skip": "En una tarea pequeña que se resuelve en un paso, la especificación es trabajo de más y puedes omitirla.",
              "near": "Junto a las lentes «origen» y «encargo»: tú escribes primero la dirección y luego la entregas.",
              "when": "Multi-step tasks that easily drift or are costly to rework.",
              "prereq": "Able to state goal, non-goals, and done criteria in 3–5 lines; no install needed.",
              "effort": "3–5 minutes and one extra planning turn.",
              "check": "Fewer rework rounds and fewer out-of-scope changes."
            },
            "fr": {
              "title": "Écrire la spécification, puis construire",
              "what": "Écrivez d'abord une courte spécification : ce que vous voulez et ce qui compte comme terminé. Demandez à l'IA un plan à partir de cette spécification, et ne commencez le travail qu'ensuite. La spécification met votre intention en mots et fixe la limite de ce que fait l'IA.",
              "try": "Avant votre prochaine tâche, écrivez cinq lignes : l'objectif, ce qui est hors périmètre, et à quoi ressemble le travail terminé. Demandez ensuite un plan à partir de ces lignes.",
              "prompt": "Voici ce que je veux : ...\nHors périmètre : ...\nÀ quoi ressemble le travail terminé : ...\nRédige un plan à partir de ces trois points seulement. Ne commence pas encore. Attends mon feu vert.",
              "skip": "Pour une petite tâche qui se règle en une étape, la spécification est un effort en trop : vous pouvez vous en passer.",
              "near": "À côté des miroirs « origine » et « consigne » : vous écrivez d'abord la direction, puis vous la confiez.",
              "when": "Multi-step tasks that easily drift or are costly to rework.",
              "prereq": "Able to state goal, non-goals, and done criteria in 3–5 lines; no install needed.",
              "effort": "3–5 minutes and one extra planning turn.",
              "check": "Fewer rework rounds and fewer out-of-scope changes."
            },
            "de": {
              "title": "Erst die Spezifikation schreiben, dann bauen",
              "what": "Schreib zuerst eine kurze Spezifikation: was du willst und was als fertig gilt. Lass dir von der KI aus dieser Spezifikation einen Plan machen und fang erst danach mit der Arbeit an. Die Spezifikation bringt deine Absicht in Worte und legt fest, wie weit die KI geht.",
              "try": "Schreib vor der nächsten Aufgabe fünf Zeilen: das Ziel, was nicht dazugehört und wie das Fertige aussieht. Bitte dann um einen Plan aus diesen Zeilen.",
              "prompt": "Das möchte ich: ...\nNicht dabei: ...\nSo sieht das Fertige aus: ...\nEntwirf einen Plan nur aus diesen drei Punkten. Fang noch nicht an. Warte auf mein Okay.",
              "skip": "Bei einer kleinen Aufgabe, die in einem Schritt erledigt ist, ist eine Spezifikation Mehraufwand. Dann kannst du sie weglassen.",
              "near": "Neben den Linsen „Anstoß“ und „Auftrag“: Du schreibst die Richtung zuerst auf und gibst sie dann weiter.",
              "when": "Multi-step tasks that easily drift or are costly to rework.",
              "prereq": "Able to state goal, non-goals, and done criteria in 3–5 lines; no install needed.",
              "effort": "3–5 minutes and one extra planning turn.",
              "check": "Fewer rework rounds and fewer out-of-scope changes."
            },
            "ru": {
              "title": "Сначала спецификация, потом работа",
              "what": "Сначала напишите короткую спецификацию: чего вы хотите и что считается готовым. Попросите ИИ составить по ней план и начинайте работу только после этого. Спецификация переводит ваше намерение в слова и задаёт границу того, что делает ИИ.",
              "try": "Перед следующей задачей напишите пять строк: цель, что не входит в задачу и как выглядит готовый результат. Затем попросите план по этим строкам.",
              "prompt": "Вот что я хочу: ...\nНе входит: ...\nКак выглядит готовый результат: ...\nСоставь план только по этим трём пунктам. Пока не начинай. Дождись моего «давай».",
              "skip": "Если задача небольшая и делается за один шаг, спецификация — лишняя работа, её можно пропустить.",
              "near": "Рядом с гранями «замысел» и «постановка»: сначала вы записываете направление, потом передаёте его дальше.",
              "when": "Multi-step tasks that easily drift or are costly to rework.",
              "prereq": "Able to state goal, non-goals, and done criteria in 3–5 lines; no install needed.",
              "effort": "3–5 minutes and one extra planning turn.",
              "check": "Fewer rework rounds and fewer out-of-scope changes."
            },
            "pt": {
              "title": "Escreva a especificação e só depois construa",
              "what": "Escreva primeiro uma especificação curta: o que você quer e o que conta como pronto. Peça à IA um plano a partir dela e comece o trabalho só depois disso. A especificação põe sua intenção em palavras e marca até onde a IA vai.",
              "try": "Antes da sua próxima tarefa, escreva cinco linhas: o objetivo, o que fica de fora e como é o resultado pronto. Depois peça um plano a partir dessas linhas.",
              "prompt": "Isto é o que eu quero: ...\nFica de fora: ...\nComo é o resultado pronto: ...\nFaça um plano apenas a partir destes três pontos. Não comece ainda. Espere o meu sinal.",
              "skip": "Numa tarefa pequena, que se resolve em um passo, a especificação é trabalho a mais e você pode dispensá-la.",
              "near": "Ao lado das lentes “origem” e “instrução”: você escreve a direção primeiro e depois a entrega.",
              "when": "Multi-step tasks that easily drift or are costly to rework.",
              "prereq": "Able to state goal, non-goals, and done criteria in 3–5 lines; no install needed.",
              "effort": "3–5 minutes and one extra planning turn.",
              "check": "Fewer rework rounds and fewer out-of-scope changes."
            },
            "ko": {
              "title": "사양을 먼저 적고 AI가 움직이게 하기",
              "what": "먼저 몇 줄로 ‘무엇을 원하는지, 어디까지 하면 끝인지’ 분명히 적은 뒤 AI에게 계획을 세우게 하고, 마지막에 실행에 들어갑니다. 생각을 글로 옮기면 AI가 일할 범위의 경계도 자연스럽게 생깁니다.",
              "when": "작업이 한 단계를 넘고 방향이 어긋나기 쉽거나, 다시 고치는 비용이 클 때.",
              "prereq": "목표·하지 않을 일·완료 기준을 3~5줄로 적을 수 있으면 됩니다. 별도 도구는 필요 없습니다.",
              "try": "다음에 일을 시작하기 전에 목표, 하지 않을 부분, 완료된 모습 세 가지를 다섯 줄로 먼저 적고, 이를 바탕으로 AI에게 계획부터 세워 달라고 해 보세요.",
              "effort": "약 3~5분, 계획 확인 한 차례 추가.",
              "check": "실행 후 되돌려 고치는 횟수가 줄었는지, AI가 범위 밖까지 임의로 건드리지 않는지 확인합니다.",
              "prompt": "내가 하고 싶은 일: ……\n하지 않을 부분: ……\n완료된 모습: ……\n우선 이 세 가지만 바탕으로 계획을 세워 주세요. 바로 실행하지 말고 내 확인을 기다려 주세요.",
              "skip": "일이 작고 한 번에 끝낼 수 있을 때는 굳이 사양부터 적지 않아도 됩니다.",
              "near": "‘방향 잡기’와 ‘전달’ 영역과 맞닿아 있습니다. 방향을 내가 먼저 적은 뒤 AI에게 넘깁니다."
            }
          }
        },
        {
          "id": "verify-draft-independently",
          "kind": "workflow",
          "dims": [
            "H2.2",
            "A2.2",
            "A2.1"
          ],
          "source": {
            "name": "Chain-of-Verification · arXiv 2309.11495",
            "url": "https://arxiv.org/abs/2309.11495",
            "license": "论文",
            "version": "arXiv:2309.11495",
            "compatibility": "Any chat or coding agent"
          },
          "text": {
            "zh": {
              "title": "起草之后，逐条自检",
              "what": "先让 AI 起草，再让它列出要核对的问题，各自独立作答，最后根据答案改写。关键是核对问题的回答不看初稿，避免顺着初稿说。",
              "try": "下次拿到带事实的长回答，让 AI 列出三个核对问题，在新对话里单独回答，再对照初稿。",
              "prompt": "第一步：针对你刚才的回答，列出 3 个可以单独核对的事实问题，先不要回答。\n（开新对话后）第二步：请分别回答下面这些问题，只凭你确知的内容，不确定就说不确定。",
              "skip": "内容只是自己看的草稿，或本来就要逐条人工核对时，可以省掉这一圈。",
              "near": "和「求证」这一面相邻：把核对放到初稿之外去做。",
              "when": "长文、调研或技术方案里包含关键事实、数据或日期，错不起时。",
              "prereq": "能另开一个干净对话窗口（不带初稿上下文）。",
              "effort": "约 3–5 分钟，多开一次短对话。",
              "check": "新对话里是否抓出了初稿顺嘴编造或前后矛盾的细节。"
            },
            "en": {
              "title": "Draft, then check each claim apart",
              "what": "Have the AI draft first. Then it lists questions that would check the draft, answers each one on its own, and rewrites using those answers. The checking answers are written without looking at the draft, so they do not echo it.",
              "try": "Next time a long answer holds facts, ask for three checking questions. Answer them in a fresh chat, then compare with the draft.",
              "prompt": "Step 1: For your answer above, list 3 factual questions I can check separately. Do not answer them yet.\n(In a new chat) Step 2: Answer each question below using only what you know well. Say so when you are unsure.",
              "skip": "If the text is a private draft, or you will check every line by hand anyway, you can skip this round.",
              "near": "Next to the 'verification' lens: the check happens outside the first draft.",
              "when": "Long drafts or research containing facts, figures, or dates that must hold up.",
              "prereq": "Ability to open a fresh chat without the draft in context.",
              "effort": "3–5 minutes and one short fresh chat.",
              "check": "Whether the fresh chat catches contradictions or fabricated details in the draft."
            },
            "ja": {
              "title": "下書きのあと、一つずつ確かめる",
              "what": "まず AI に下書きを書かせます。次に、その下書きを確かめるための質問を挙げさせ、それぞれ単独で答えさせ、答えをもとに書き直します。確認の答えは下書きを見ずに書くので、下書きに引きずられません。",
              "try": "事実を含む長い回答をもらったら、確認用の質問を三つ出してもらいます。新しいチャットで単独で答えさせ、下書きと見比べます。",
              "prompt": "手順1：先ほどの回答について、個別に確かめられる事実の質問を3つ挙げてください。まだ答えないでください。\n（新しいチャットで）手順2：以下の質問にそれぞれ答えてください。確かな範囲だけで答え、不確かなときはそう伝えてください。",
              "skip": "自分だけが読む下書きや、どのみち一行ずつ手で確かめる文章なら、この一巡は省けます。",
              "near": "「検証」の鏡の隣：確認は最初の下書きの外で行います。",
              "when": "Long drafts or research containing facts, figures, or dates that must hold up.",
              "prereq": "Ability to open a fresh chat without the draft in context.",
              "effort": "3–5 minutes and one short fresh chat.",
              "check": "Whether the fresh chat catches contradictions or fabricated details in the draft."
            },
            "es": {
              "title": "Primero el borrador, luego cada afirmación por separado",
              "what": "Pide primero un borrador a la IA. Luego ella enumera preguntas que sirvan para comprobarlo, responde cada una por separado y reescribe con esas respuestas. Las respuestas de comprobación se escriben sin mirar el borrador, así que no lo repiten.",
              "try": "La próxima vez que una respuesta larga contenga datos, pide tres preguntas de comprobación. Respóndelas en un chat nuevo y compáralas con el borrador.",
              "prompt": "Paso 1: Para tu respuesta anterior, enumera 3 preguntas de hechos que yo pueda comprobar por separado. No las respondas todavía.\n(En un chat nuevo) Paso 2: Responde cada pregunta de abajo usando solo lo que sepas bien. Di cuándo no estés seguro.",
              "skip": "Si el texto es un borrador privado, o vas a revisar cada línea a mano de todos modos, puedes omitir esta ronda.",
              "near": "Junto a la lente «verificación»: la comprobación ocurre fuera del primer borrador.",
              "when": "Long drafts or research containing facts, figures, or dates that must hold up.",
              "prereq": "Ability to open a fresh chat without the draft in context.",
              "effort": "3–5 minutes and one short fresh chat.",
              "check": "Whether the fresh chat catches contradictions or fabricated details in the draft."
            },
            "fr": {
              "title": "Un brouillon, puis chaque affirmation vérifiée à part",
              "what": "Demandez d'abord un brouillon à l'IA. Elle liste ensuite des questions qui permettraient de le vérifier, répond à chacune séparément, puis réécrit à partir de ces réponses. Les réponses de vérification sont écrites sans regarder le brouillon : elles n'en sont donc pas l'écho.",
              "try": "La prochaine fois qu'une longue réponse contient des faits, demandez trois questions de vérification. Répondez-y dans une nouvelle conversation, puis comparez avec le brouillon.",
              "prompt": "Étape 1 : Pour ta réponse ci-dessus, liste 3 questions factuelles que je peux vérifier séparément. N'y réponds pas encore.\n(Dans une nouvelle conversation) Étape 2 : Réponds à chaque question ci-dessous en n'utilisant que ce que tu sais bien. Dis-le quand tu n'es pas sûr.",
              "skip": "Si le texte est un brouillon privé, ou si vous vérifierez chaque ligne à la main de toute façon, vous pouvez sauter ce tour.",
              "near": "À côté du miroir « vérification » : le contrôle a lieu en dehors du premier brouillon.",
              "when": "Long drafts or research containing facts, figures, or dates that must hold up.",
              "prereq": "Ability to open a fresh chat without the draft in context.",
              "effort": "3–5 minutes and one short fresh chat.",
              "check": "Whether the fresh chat catches contradictions or fabricated details in the draft."
            },
            "de": {
              "title": "Entwurf, dann jede Aussage einzeln prüfen",
              "what": "Lass die KI zuerst einen Entwurf schreiben. Danach listet sie Fragen auf, mit denen sich der Entwurf prüfen lässt, beantwortet jede einzeln und schreibt mit diesen Antworten neu. Die Prüfantworten entstehen, ohne den Entwurf anzusehen, und wiederholen ihn deshalb nicht.",
              "try": "Wenn eine lange Antwort Fakten enthält, bitte beim nächsten Mal um drei Prüffragen. Beantworte sie in einem neuen Chat und vergleiche dann mit dem Entwurf.",
              "prompt": "Schritt 1: Liste zu deiner Antwort oben 3 Faktenfragen auf, die ich einzeln prüfen kann. Beantworte sie noch nicht.\n(In einem neuen Chat) Schritt 2: Beantworte jede der folgenden Fragen nur mit dem, was du sicher weißt. Sag es, wenn du dir nicht sicher bist.",
              "skip": "Ist der Text ein privater Entwurf, oder prüfst du ohnehin jede Zeile von Hand, kannst du diese Runde auslassen.",
              "near": "Neben der Linse „Überprüfung“: Die Prüfung findet außerhalb des ersten Entwurfs statt.",
              "when": "Long drafts or research containing facts, figures, or dates that must hold up.",
              "prereq": "Ability to open a fresh chat without the draft in context.",
              "effort": "3–5 minutes and one short fresh chat.",
              "check": "Whether the fresh chat catches contradictions or fabricated details in the draft."
            },
            "ru": {
              "title": "Черновик, затем проверка каждого утверждения отдельно",
              "what": "Сначала пусть ИИ напишет черновик. Затем он перечисляет вопросы, по которым черновик можно проверить, отвечает на каждый отдельно и переписывает текст с учётом ответов. Ответы на проверочные вопросы пишутся без взгляда на черновик, поэтому не повторяют его.",
              "try": "В следующий раз, когда в длинном ответе есть факты, попросите три проверочных вопроса. Ответьте на них в новом чате и сравните с черновиком.",
              "prompt": "Шаг 1: Для своего ответа выше перечисли 3 фактических вопроса, которые я могу проверить отдельно. Пока не отвечай на них.\n(В новом чате) Шаг 2: Ответь на каждый из вопросов ниже, опираясь только на то, что знаешь твёрдо. Если не уверен, так и скажи.",
              "skip": "Если текст — личный черновик или вы всё равно проверите каждую строку вручную, этот круг можно пропустить.",
              "near": "Рядом с гранью «проверка»: проверка происходит вне первого черновика.",
              "when": "Long drafts or research containing facts, figures, or dates that must hold up.",
              "prereq": "Ability to open a fresh chat without the draft in context.",
              "effort": "3–5 minutes and one short fresh chat.",
              "check": "Whether the fresh chat catches contradictions or fabricated details in the draft."
            },
            "pt": {
              "title": "Primeiro o rascunho, depois cada afirmação à parte",
              "what": "Peça à IA um rascunho primeiro. Depois ela lista perguntas que servem para conferir o rascunho, responde a cada uma separadamente e reescreve com essas respostas. As respostas de conferência são escritas sem olhar o rascunho, então não o repetem.",
              "try": "Na próxima vez que uma resposta longa trouxer fatos, peça três perguntas de conferência. Responda a elas num chat novo e compare com o rascunho.",
              "prompt": "Passo 1: Para a sua resposta acima, liste 3 perguntas de fato que eu possa conferir separadamente. Não responda ainda.\n(Em um chat novo) Passo 2: Responda a cada pergunta abaixo usando apenas o que você sabe bem. Diga quando não tiver certeza.",
              "skip": "Se o texto é um rascunho só seu, ou se você vai conferir cada linha à mão de qualquer jeito, pode pular esta rodada.",
              "near": "Ao lado da lente “verificação”: a conferência acontece fora do primeiro rascunho.",
              "when": "Long drafts or research containing facts, figures, or dates that must hold up.",
              "prereq": "Ability to open a fresh chat without the draft in context.",
              "effort": "3–5 minutes and one short fresh chat.",
              "check": "Whether the fresh chat catches contradictions or fabricated details in the draft."
            },
            "ko": {
              "title": "초안을 쓴 뒤 항목별로 따로 검증하기",
              "what": "먼저 AI에게 초안을 쓰게 하고, 이어서 확인할 질문을 뽑게 한 뒤, 각 질문에 독립적으로 답하게 하고 마지막에 그 답을 바탕으로 고쳐 씁니다. 핵심은 확인 질문에 답할 때 초안을 보지 않게 해, 초안 흐름에 끌려가지 않도록 하는 것입니다.",
              "when": "긴 글이나 조사, 기술 문서에 핵심 사실·수치·날짜가 들어가 틀리면 곤란할 때.",
              "prereq": "초안 문맥이 없는 새 대화 창을 하나 열 수 있으면 됩니다.",
              "try": "다음에 사실 정보가 담긴 긴 답변을 받으면 AI에게 확인할 질문 3개를 뽑게 하고, 새 대화에서 따로 답하게 한 뒤 초안과 대조해 보세요.",
              "effort": "약 3~5분, 짧은 새 대화 한 번.",
              "check": "새 대화에서 초안이 슬쩍 지어내거나 앞뒤가 어긋난 세부 사항을 잡아냈는지 확인합니다.",
              "prompt": "1단계: 방금 답변을 바탕으로 따로 사실 확인이 가능한 질문 3개만 뽑아 주세요. 아직 답은 쓰지 마세요.\n(새 대화를 연 뒤) 2단계: 아래 질문들에 각각 답해 주세요. 확실히 아는 내용만 쓰고, 불확실하면 불확실하다고 말해 주세요.",
              "skip": "혼자 볼 메모이거나 어차피 직접 하나씩 확인할 내용이라면 이 단계를 건너뛰어도 됩니다.",
              "near": "‘검증’ 영역과 맞닿아 있습니다. 확인 작업을 초안 바깥으로 분리해 수행합니다."
            }
          }
        },
        {
          "id": "draft-critique-revise",
          "kind": "workflow",
          "dims": [
            "H2.3",
            "A1.3",
            "H1.2"
          ],
          "source": {
            "name": "Self-Refine · arXiv 2303.17651",
            "url": "https://arxiv.org/abs/2303.17651",
            "license": "论文",
            "version": "arXiv:2303.17651",
            "compatibility": "Any chat or coding agent"
          },
          "text": {
            "zh": {
              "title": "写稿、点评、再改一轮",
              "what": "让 AI 先出一稿，再按你给的标准点评这一稿，最后依点评修改。每一步分开做，你可以在任何一步看一眼、改标准。",
              "try": "下次写文字时，先说两条标准（例如「不超过 300 字」「例子要具体」），让它按这两条点评自己的稿，再改。",
              "prompt": "请先写初稿。然后只按这两条标准点评你的初稿：①……②……。最后依点评改一版，并说明改了哪几处。",
              "skip": "第一稿已经合你意，或稿子很短时，不必再走这一圈。",
              "near": "和「改动」这一面相邻：每一步修改都摆在你眼前。",
              "when": "初稿方向对了，但表达空泛、重点不清或结构松散时。",
              "prereq": "已有初稿，并能说出 1–2 个评判角度（如读者、逻辑或简洁度）。",
              "effort": "约 2–4 分钟，同一对话多两轮。",
              "check": "二稿是否比初稿明显更具体，你手动大改的段落是否变少。"
            },
            "en": {
              "title": "Draft, critique, revise",
              "what": "Ask the AI for a draft. Then ask it to critique that draft against criteria you name, and revise from the critique. Each step is separate, so you can look in and change the criteria at any point.",
              "try": "Next time you write, name two criteria, such as 'under 300 words' or 'concrete examples'. Ask the AI to critique its draft on those two, then revise.",
              "prompt": "Write a first draft. Then critique it using only these two criteria: 1) ... 2) ... Finally revise it based on the critique and list what you changed.",
              "skip": "If the first draft already fits, or the text is very short, the extra round adds little.",
              "near": "Next to the 'edits' lens: each revision is laid out where you can see it.",
              "when": "The draft has the right direction but feels vague, wordy, or loosely structured.",
              "prereq": "An existing draft and 1–2 review criteria (audience, clarity, logic).",
              "effort": "2–4 minutes across two extra turns.",
              "check": "Whether the revised version is noticeably sharper and needs less manual rewriting."
            },
            "ja": {
              "title": "下書き、講評、書き直し",
              "what": "AI に下書きを頼みます。次に、あなたが挙げた基準でその下書きを講評させ、講評をもとに書き直させます。各段階が分かれているので、途中で中身を見たり、基準を変えたりできます。",
              "try": "次に文章を書くとき、基準を二つ決めます。たとえば「300字以内」「具体例を入れる」。その二つで下書きを講評させ、書き直させます。",
              "prompt": "まず下書きを書いてください。次に、次の二つの基準だけで講評してください：1) …… 2) ……。最後に、講評をもとに書き直し、変えた点を挙げてください。",
              "skip": "最初の下書きで十分なときや、ごく短い文章のときは、もう一巡しても得るものは少ないです。",
              "near": "「改稿」の鏡の隣：直した箇所の一つひとつが目に見えます。",
              "when": "The draft has the right direction but feels vague, wordy, or loosely structured.",
              "prereq": "An existing draft and 1–2 review criteria (audience, clarity, logic).",
              "effort": "2–4 minutes across two extra turns.",
              "check": "Whether the revised version is noticeably sharper and needs less manual rewriting."
            },
            "es": {
              "title": "Borrador, crítica y revisión",
              "what": "Pide a la IA un borrador. Luego pídele que lo critique según los criterios que tú nombres y que lo revise a partir de esa crítica. Cada paso es independiente, así que puedes mirar dentro y cambiar los criterios en cualquier momento.",
              "try": "La próxima vez que escribas, nombra dos criterios, como «menos de 300 palabras» o «ejemplos concretos». Pide a la IA que critique su borrador con esos dos y que luego lo revise.",
              "prompt": "Escribe un primer borrador. Luego critícalo usando solo estos dos criterios: 1) ... 2) ... Por último, revísalo según la crítica y enumera lo que cambiaste.",
              "skip": "Si el primer borrador ya sirve, o el texto es muy corto, la ronda extra aporta poco.",
              "near": "Junto a la lente «ediciones»: cada revisión queda a la vista.",
              "when": "The draft has the right direction but feels vague, wordy, or loosely structured.",
              "prereq": "An existing draft and 1–2 review criteria (audience, clarity, logic).",
              "effort": "2–4 minutes across two extra turns.",
              "check": "Whether the revised version is noticeably sharper and needs less manual rewriting."
            },
            "fr": {
              "title": "Brouillon, critique, révision",
              "what": "Demandez un brouillon à l'IA. Demandez-lui ensuite de le critiquer selon des critères que vous nommez, puis de le réviser à partir de cette critique. Chaque étape est séparée : vous pouvez regarder à l'intérieur et changer les critères à tout moment.",
              "try": "La prochaine fois que vous écrivez, nommez deux critères, par exemple « moins de 300 mots » ou « des exemples concrets ». Demandez à l'IA de critiquer son brouillon selon ces deux critères, puis de le réviser.",
              "prompt": "Écris un premier brouillon. Critique-le ensuite en utilisant seulement ces deux critères : 1) ... 2) ... Enfin, révise-le d'après la critique et liste ce que tu as changé.",
              "skip": "Si le premier brouillon convient déjà, ou si le texte est très court, ce tour supplémentaire apporte peu.",
              "near": "À côté du miroir « retouches » : chaque révision est posée sous vos yeux.",
              "when": "The draft has the right direction but feels vague, wordy, or loosely structured.",
              "prereq": "An existing draft and 1–2 review criteria (audience, clarity, logic).",
              "effort": "2–4 minutes across two extra turns.",
              "check": "Whether the revised version is noticeably sharper and needs less manual rewriting."
            },
            "de": {
              "title": "Entwurf, Kritik, Überarbeitung",
              "what": "Bitte die KI um einen Entwurf. Lass sie ihn dann nach Kriterien kritisieren, die du nennst, und anhand der Kritik überarbeiten. Jeder Schritt steht für sich, sodass du jederzeit hineinsehen und die Kriterien ändern kannst.",
              "try": "Nenne beim nächsten Schreiben zwei Kriterien, etwa „unter 300 Wörter“ oder „konkrete Beispiele“. Lass die KI ihren Entwurf nach diesen beiden kritisieren und dann überarbeiten.",
              "prompt": "Schreibe einen ersten Entwurf. Kritisiere ihn dann nur anhand dieser zwei Kriterien: 1) ... 2) ... Überarbeite ihn zum Schluss anhand der Kritik und liste auf, was du geändert hast.",
              "skip": "Passt der erste Entwurf schon oder ist der Text sehr kurz, bringt die zusätzliche Runde wenig.",
              "near": "Neben der Linse „Änderungen“: Jede Überarbeitung liegt vor dir offen.",
              "when": "The draft has the right direction but feels vague, wordy, or loosely structured.",
              "prereq": "An existing draft and 1–2 review criteria (audience, clarity, logic).",
              "effort": "2–4 minutes across two extra turns.",
              "check": "Whether the revised version is noticeably sharper and needs less manual rewriting."
            },
            "ru": {
              "title": "Черновик, критика, правка",
              "what": "Попросите ИИ написать черновик. Затем попросите его раскритиковать черновик по критериям, которые назовёте вы, и исправить текст по этой критике. Каждый шаг отдельный, поэтому вы в любой момент можете заглянуть внутрь и поменять критерии.",
              "try": "В следующий раз назовите два критерия, например «не больше 300 слов» или «конкретные примеры». Пусть ИИ раскритикует свой черновик по этим двум и затем исправит.",
              "prompt": "Напиши первый черновик. Потом раскритикуй его только по двум критериям: 1) ... 2) ... В конце исправь текст по критике и перечисли, что изменил.",
              "skip": "Если первый черновик уже подходит или текст очень короткий, лишний круг мало что даёт.",
              "near": "Рядом с гранью «правки»: каждая правка разложена у вас перед глазами.",
              "when": "The draft has the right direction but feels vague, wordy, or loosely structured.",
              "prereq": "An existing draft and 1–2 review criteria (audience, clarity, logic).",
              "effort": "2–4 minutes across two extra turns.",
              "check": "Whether the revised version is noticeably sharper and needs less manual rewriting."
            },
            "pt": {
              "title": "Rascunho, crítica, revisão",
              "what": "Peça um rascunho à IA. Depois peça que ela o critique segundo critérios que você nomear e o revise a partir da crítica. Cada passo é separado, então você pode olhar por dentro e mudar os critérios a qualquer momento.",
              "try": "Na próxima vez que escrever, nomeie dois critérios, como “menos de 300 palavras” ou “exemplos concretos”. Peça que a IA critique o rascunho nesses dois e depois o revise.",
              "prompt": "Escreva um primeiro rascunho. Depois critique-o usando apenas estes dois critérios: 1) ... 2) ... Por fim, revise-o com base na crítica e liste o que você mudou.",
              "skip": "Se o primeiro rascunho já serve, ou o texto é muito curto, a rodada extra acrescenta pouco.",
              "near": "Ao lado da lente “alterações”: cada revisão fica à vista.",
              "when": "The draft has the right direction but feels vague, wordy, or loosely structured.",
              "prereq": "An existing draft and 1–2 review criteria (audience, clarity, logic).",
              "effort": "2–4 minutes across two extra turns.",
              "check": "Whether the revised version is noticeably sharper and needs less manual rewriting."
            },
            "ko": {
              "title": "초안·비평·수정으로 한 바퀴 돌리기",
              "what": "AI에게 초안을 먼저 쓰게 하고, 내가 정한 기준으로 그 초안을 비평하게 한 뒤, 비평에 따라 고쳐 쓰게 합니다. 단계를 나누어 두면 어느 단계에서든 중간에 확인하고 기준을 조정할 수 있습니다.",
              "when": "초안의 방향은 맞지만 표현이 뭉뚱그려져 있거나 핵심이 흐리고 구조가 느슨할 때.",
              "prereq": "초안이 있고, 독자·논리·간결함 같은 평가 기준 1~2가지를 말할 수 있으면 됩니다.",
              "try": "다음에 글을 쓸 때 기준 두 가지(예: ‘300자 이내’, ‘사례를 구체적으로’)를 먼저 제시하고, AI가 자기 초안을 그 기준으로 비평한 뒤 고치게 해 보세요.",
              "effort": "약 2~4분, 같은 대화에서 두 차례 추가.",
              "check": "수정본이 초안보다 눈에 띄게 구체적이 되었는지, 내가 직접 크게 고쳐야 할 문단이 줄었는지 확인합니다.",
              "prompt": "먼저 초안을 써 주세요. 그런 다음 딱 두 가지 기준(①…… ②……)으로만 초안을 비평해 주세요. 마지막으로 비평을 반영해 한 번 고쳐 쓰고, 어느 부분을 바꿨는지 알려 주세요.",
              "skip": "첫 초안이 이미 마음에 들거나 글이 아주 짧을 때는 굳이 한 바퀴 더 돌리지 않아도 됩니다.",
              "near": "‘수정’ 영역과 맞닿아 있습니다. 매 단계의 변경 과정이 내 눈앞에 드러납니다."
            }
          }
        },
        {
          "id": "human-checkpoints",
          "kind": "workflow",
          "dims": [
            "H1.5",
            "H1.4",
            "A3.3"
          ],
          "source": {
            "name": "humanlayer/12-factor-agents · factor 7",
            "url": "https://github.com/humanlayer/12-factor-agents/blob/main/content/factor-07-contact-humans-with-tools.md",
            "license": "CC BY-SA 4.0（内容）；Apache-2.0（代码）",
            "version": "main · checked 2026-12",
            "compatibility": "Coding & tool-using agents (DSH / Codex / Claude Code / Antigravity)"
          },
          "text": {
            "zh": {
              "title": "在关键处，让它先来问你",
              "what": "给 Agent 约定几个必须停下来问你的节点，例如要花钱、要删东西、要对外发送。到了节点它就提问，等你回答后再继续。",
              "try": "下次交给 Agent 一件长任务，先写一句：「遇到删除或对外发送，先停下问我」。",
              "prompt": "做这件事的过程中，凡是要删除文件、花钱或对外发送内容，请先停下来，写明你要做什么，等我回答再继续。",
              "skip": "任务在沙盒里、做错也能整个重来时，不设节点也完全合理。",
              "near": "和「授权」「看护」两面相邻：你不在场时，它能做什么，由你事先划定。",
              "when": "AI 需要改多处文件、发外部消息或执行不可逆命令时。",
              "prereq": "在任务开始前约定好哪一步必须停下来等你确认。",
              "effort": "约 1 分钟写清停顿点，执行中确认 1–2 次。",
              "check": "关键操作前 AI 是否如约停下，不再未经同意直接越位执行。"
            },
            "en": {
              "title": "Set points where it asks you first",
              "what": "Agree on a few points where the agent must stop and ask: spending money, deleting things, sending something out. At such a point it asks a question and waits for your answer before it goes on.",
              "try": "For your next long task, add one line: 'Stop and ask me before deleting or sending anything out.'",
              "prompt": "While you do this, stop before you delete files, spend money or send anything outside. Say what you are about to do and wait for my answer.",
              "skip": "If the task runs in a sandbox where a mistake can be fully undone, no checkpoints is a fair choice.",
              "near": "Next to the 'delegation' and 'oversight' lenses: you set in advance what it may do while you are away.",
              "when": "An agent will edit many files, send external messages, or run irreversible commands.",
              "prereq": "Define upfront which step requires your explicit sign-off.",
              "effort": "1 minute to set checkpoints; 1–2 quick approvals during execution.",
              "check": "Whether the agent pauses at the agreed boundaries instead of acting unasked."
            },
            "ja": {
              "title": "先に確認を取る地点を決めておく",
              "what": "エージェントが止まって尋ねるべき地点を、いくつか取り決めておきます。お金を使う、ものを消す、外に何かを送る、など。その地点に来たら質問を出し、あなたの答えを待ってから先へ進みます。",
              "try": "次の長い作業に、一行足します。「ファイルを消す前と、外に何かを送る前には、止まって私に聞いてください。」",
              "prompt": "この作業の間、ファイルを削除する前、お金を使う前、外部に何かを送る前には止まってください。何をするつもりかを伝え、私の返事を待ってください。",
              "skip": "ミスを完全に元に戻せるサンドボックスでの作業なら、確認地点を置かない選択も妥当です。",
              "near": "「委任」「見守り」の鏡の隣：留守の間に何ができるかを、前もってあなたが決めます。",
              "when": "An agent will edit many files, send external messages, or run irreversible commands.",
              "prereq": "Define upfront which step requires your explicit sign-off.",
              "effort": "1 minute to set checkpoints; 1–2 quick approvals during execution.",
              "check": "Whether the agent pauses at the agreed boundaries instead of acting unasked."
            },
            "es": {
              "title": "Fija puntos donde te pregunte antes",
              "what": "Acuerda unos cuantos puntos en los que el agente deba detenerse y preguntar: gastar dinero, borrar cosas, enviar algo fuera. En ese punto hace una pregunta y espera tu respuesta antes de continuar.",
              "try": "En tu próxima tarea larga, añade una línea: «Detente y pregúntame antes de borrar algo o enviar algo fuera.»",
              "prompt": "Mientras haces esto, detente antes de borrar archivos, gastar dinero o enviar algo al exterior. Dime qué vas a hacer y espera mi respuesta.",
              "skip": "Si la tarea corre en un entorno aislado donde cualquier error se puede deshacer por completo, no poner puntos de control es una opción razonable.",
              "near": "Junto a las lentes «delegación» y «supervisión»: tú fijas de antemano lo que puede hacer mientras no estás.",
              "when": "An agent will edit many files, send external messages, or run irreversible commands.",
              "prereq": "Define upfront which step requires your explicit sign-off.",
              "effort": "1 minute to set checkpoints; 1–2 quick approvals during execution.",
              "check": "Whether the agent pauses at the agreed boundaries instead of acting unasked."
            },
            "fr": {
              "title": "Fixer des points où l'agent vous demande d'abord",
              "what": "Convenez de quelques points où l'agent doit s'arrêter et demander : dépenser de l'argent, supprimer des fichiers, envoyer quelque chose à l'extérieur. À ce point, il pose une question et attend votre réponse avant de continuer.",
              "try": "Pour votre prochaine longue tâche, ajoutez une ligne : « Arrête-toi et demande-moi avant de supprimer ou d'envoyer quoi que ce soit à l'extérieur. »",
              "prompt": "Pendant que tu fais cela, arrête-toi avant de supprimer des fichiers, de dépenser de l'argent ou d'envoyer quoi que ce soit à l'extérieur. Dis ce que tu comptes faire et attends ma réponse.",
              "skip": "Si la tâche s'exécute dans un bac à sable où toute erreur peut être entièrement annulée, ne pas poser de points de contrôle est un choix raisonnable.",
              "near": "À côté des miroirs « délégation » et « suivi » : vous fixez d'avance ce qu'il peut faire en votre absence.",
              "when": "An agent will edit many files, send external messages, or run irreversible commands.",
              "prereq": "Define upfront which step requires your explicit sign-off.",
              "effort": "1 minute to set checkpoints; 1–2 quick approvals during execution.",
              "check": "Whether the agent pauses at the agreed boundaries instead of acting unasked."
            },
            "de": {
              "title": "Haltepunkte festlegen, an denen die KI zuerst fragt",
              "what": "Vereinbare ein paar Punkte, an denen der Agent anhalten und fragen muss: Geld ausgeben, etwas löschen, etwas nach außen schicken. An so einem Punkt stellt er eine Frage und wartet auf deine Antwort, bevor er weitermacht.",
              "try": "Füge bei deiner nächsten langen Aufgabe eine Zeile hinzu: „Halte an und frag mich, bevor du etwas löschst oder nach außen schickst.“",
              "prompt": "Halte dabei an, bevor du Dateien löschst, Geld ausgibst oder etwas nach außen schickst. Sag, was du vorhast, und warte auf meine Antwort.",
              "skip": "Läuft die Aufgabe in einer Sandbox, in der sich jeder Fehler vollständig rückgängig machen lässt, ist es vertretbar, keine Haltepunkte zu setzen.",
              "near": "Neben den Linsen „Delegation“ und „Aufsicht“: Du legst vorab fest, was die KI in deiner Abwesenheit tun darf.",
              "when": "An agent will edit many files, send external messages, or run irreversible commands.",
              "prereq": "Define upfront which step requires your explicit sign-off.",
              "effort": "1 minute to set checkpoints; 1–2 quick approvals during execution.",
              "check": "Whether the agent pauses at the agreed boundaries instead of acting unasked."
            },
            "ru": {
              "title": "Точки, где ИИ сначала спрашивает вас",
              "what": "Договоритесь о нескольких точках, где агент должен остановиться и спросить: потратить деньги, что-то удалить, отправить что-то наружу. В такой точке он задаёт вопрос и ждёт вашего ответа, прежде чем идти дальше.",
              "try": "В следующую длинную задачу добавьте одну строку: «Остановись и спроси меня, прежде чем что-то удалять или отправлять наружу».",
              "prompt": "Пока ты это делаешь, останавливайся перед тем, как удалять файлы, тратить деньги или отправлять что-либо наружу. Скажи, что собираешься сделать, и дождись моего ответа.",
              "skip": "Если задача идёт в песочнице, где любую ошибку можно полностью откатить, обойтись без точек остановки — разумный выбор.",
              "near": "Рядом с гранями «поручение» и «присмотр»: вы заранее задаёте, что ИИ может делать, пока вас нет.",
              "when": "An agent will edit many files, send external messages, or run irreversible commands.",
              "prereq": "Define upfront which step requires your explicit sign-off.",
              "effort": "1 minute to set checkpoints; 1–2 quick approvals during execution.",
              "check": "Whether the agent pauses at the agreed boundaries instead of acting unasked."
            },
            "pt": {
              "title": "Defina pontos em que ela pergunta antes",
              "what": "Combine alguns pontos em que o agente deve parar e perguntar: gastar dinheiro, apagar coisas, enviar algo para fora. Nesse ponto ele faz uma pergunta e espera a sua resposta antes de continuar.",
              "try": "Na sua próxima tarefa longa, acrescente uma linha: “Pare e pergunte antes de apagar ou enviar qualquer coisa para fora.”",
              "prompt": "Enquanto faz isto, pare antes de apagar arquivos, gastar dinheiro ou enviar qualquer coisa para fora. Diga o que vai fazer e espere a minha resposta.",
              "skip": "Se a tarefa roda num ambiente isolado em que qualquer erro pode ser totalmente desfeito, não pôr pontos de controle é uma escolha razoável.",
              "near": "Ao lado das lentes “delegação” e “acompanhamento”: você define de antemão o que ela pode fazer enquanto você está fora.",
              "when": "An agent will edit many files, send external messages, or run irreversible commands.",
              "prereq": "Define upfront which step requires your explicit sign-off.",
              "effort": "1 minute to set checkpoints; 1–2 quick approvals during execution.",
              "check": "Whether the agent pauses at the agreed boundaries instead of acting unasked."
            },
            "ko": {
              "title": "중요한 지점에서는 먼저 물어보게 하기",
              "what": "비용이 들거나, 무언가를 삭제하거나, 외부로 발송하는 것처럼 꼭 멈춰서 물어봐야 할 지점을 Agent와 미리 약속해 둡니다. 그 지점에 도달하면 Agent가 질문하고, 내가 답한 뒤에 이어서 진행합니다.",
              "when": "AI가 여러 파일을 수정하거나 외부 메시지를 보내거나 되돌리기 어려운 명령을 실행해야 할 때.",
              "prereq": "작업을 시작하기 전에 어느 단계에서 멈춰 확인을 받을지 미리 정해 둡니다.",
              "try": "다음에 긴 작업을 Agent에게 맡길 때 먼저 한 문장을 적어 두세요. ‘삭제나 외부 발송이 필요하면 먼저 멈추고 내게 물어봐 줘.’",
              "effort": "멈출 지점을 적는 데 약 1분, 실행 중 1~2회 확인.",
              "check": "중요한 작업 앞에서 AI가 약속대로 멈추는지, 동의 없이 선을 넘어 실행하지 않는지 확인합니다.",
              "prompt": "이 일을 진행하는 동안 파일을 삭제하거나 비용이 발생하거나 외부로 내용을 보내야 할 때는 먼저 멈추고 무엇을 하려는지 알려 주세요. 내가 답한 뒤에 계속 진행해 주세요.",
              "skip": "샌드박스 안에서 진행되어 잘못돼도 통째로 다시 할 수 있는 작업이라면 굳이 멈춤 지점을 두지 않아도 괜찮습니다.",
              "near": "‘위임’과 ‘살핌’ 영역과 맞닿아 있습니다. 내가 자리를 비웠을 때 AI가 할 수 있는 범위를 미리 정해 둡니다."
            }
          }
        },
        {
          "id": "fresh-reader-test",
          "kind": "workflow",
          "dims": [
            "S3.2",
            "S2.2",
            "A1.2"
          ],
          "source": {
            "name": "anthropics/skills · doc-coauthoring（Stage 3: Reader Testing）",
            "url": "https://github.com/anthropics/skills/blob/main/skills/doc-coauthoring/SKILL.md",
            "license": "未注明许可",
            "version": "main · checked 2026-12",
            "compatibility": "Any chat or coding agent"
          },
          "text": {
            "zh": {
              "title": "交稿前，找个没看过的读者",
              "what": "写完文档后，开一个全新的对话，只贴文档，不给任何背景，请 AI 当第一次读的人提问。它答不上来的地方，就是别人也可能读不懂的地方。",
              "try": "下次交稿前，开新对话贴上全文，请它列出三处读不懂的地方，再回去改。",
              "prompt": "你是第一次读这份文档的人，手上没有任何背景。请只根据全文，列出你读不懂或需要追问的三处。",
              "skip": "文档只有你自己看，或读者本来就熟悉背景时，不必做这一步。",
              "near": "和「整装」「顾及」两面相邻：出门前，先替读者读一遍。",
              "when": "准备发给同事、客户或公开发表的文档，担心自己写太熟反而说不清时。",
              "prereq": "一份成稿和一扇不带写作前情的新对话。",
              "effort": "约 3 分钟，一次新对话测试。",
              "check": "新对话能否只靠文档准确复述核心意思，并指出容易误解的句子。"
            },
            "en": {
              "title": "Hand it to a reader who has not seen it",
              "what": "After writing a document, open a new chat and paste only the document, with no background. Ask the AI to read it as a first-time reader and ask questions. Where it cannot answer, other readers may stall too.",
              "try": "Before sending your next document, paste it into a fresh chat and ask for three places that are unclear. Then go back and fix them.",
              "prompt": "You are reading this document for the first time and have no background. Using only the text, list three places you cannot follow or would need to ask about.",
              "skip": "If only you will read it, or the readers already know the background, skip this.",
              "near": "Next to the 'preparation' and 'consideration' lenses: read it once as the reader, before it goes out.",
              "when": "Before sharing a doc with colleagues, clients, or the public.",
              "prereq": "A finished draft and a clean chat with no prior context.",
              "effort": "About 3 minutes in one fresh chat.",
              "check": "Whether the fresh reader accurately summarizes the doc and spots ambiguous lines."
            },
            "ja": {
              "title": "まだ読んでいない読み手に渡してみる",
              "what": "文書を書いたら、新しいチャットを開き、文書だけを貼ります。背景は添えません。初めて読む人として読み、質問を出してもらいます。AI が答えに詰まる箇所では、ほかの読み手も詰まるかもしれません。",
              "try": "次の文書を送る前に、新しいチャットへ貼り、分かりにくい箇所を三つ挙げてもらいます。戻って直します。",
              "prompt": "あなたはこの文書を初めて読む人で、背景は知りません。本文だけをもとに、読んで分からない箇所、または聞きたくなる箇所を三つ挙げてください。",
              "skip": "自分しか読まない場合や、読み手がすでに背景を知っている場合は、省いて構いません。",
              "near": "「身支度」「気配り」の鏡の隣：送り出す前に、読み手として一度読みます。",
              "when": "Before sharing a doc with colleagues, clients, or the public.",
              "prereq": "A finished draft and a clean chat with no prior context.",
              "effort": "About 3 minutes in one fresh chat.",
              "check": "Whether the fresh reader accurately summarizes the doc and spots ambiguous lines."
            },
            "es": {
              "title": "Dáselo a un lector que aún no lo ha visto",
              "what": "Cuando termines un documento, abre un chat nuevo y pega solo el documento, sin contexto. Pide a la IA que lo lea como un lector que lo ve por primera vez y que haga preguntas. Donde no pueda responder, puede que otros lectores también se atasquen.",
              "try": "Antes de enviar tu próximo documento, pégalo en un chat nuevo y pide tres puntos poco claros. Luego vuelve y corrígelos.",
              "prompt": "Estás leyendo este documento por primera vez y no tienes contexto. Usando solo el texto, enumera tres puntos que no puedas seguir o sobre los que tendrías que preguntar.",
              "skip": "Si solo lo vas a leer tú, o los lectores ya conocen el contexto, omítelo.",
              "near": "Junto a las lentes «preparación» y «consideración»: léelo una vez como lector antes de que salga.",
              "when": "Before sharing a doc with colleagues, clients, or the public.",
              "prereq": "A finished draft and a clean chat with no prior context.",
              "effort": "About 3 minutes in one fresh chat.",
              "check": "Whether the fresh reader accurately summarizes the doc and spots ambiguous lines."
            },
            "fr": {
              "title": "Le confier à un lecteur qui ne l'a pas vu",
              "what": "Une fois le document écrit, ouvrez une nouvelle conversation et collez seulement le document, sans contexte. Demandez à l'IA de le lire comme un lecteur qui le découvre et de poser des questions. Là où elle ne sait pas répondre, d'autres lecteurs risquent aussi de buter.",
              "try": "Avant d'envoyer votre prochain document, collez-le dans une nouvelle conversation et demandez trois passages peu clairs. Revenez ensuite les corriger.",
              "prompt": "Tu lis ce document pour la première fois et tu n'as aucun contexte. En t'appuyant seulement sur le texte, liste trois passages que tu ne peux pas suivre ou sur lesquels tu aurais besoin de poser une question.",
              "skip": "Si vous êtes seul à le lire, ou si les lecteurs connaissent déjà le contexte, passez.",
              "near": "À côté des miroirs « préparation » et « égards » : relisez-le une fois en lecteur avant qu'il ne parte.",
              "when": "Before sharing a doc with colleagues, clients, or the public.",
              "prereq": "A finished draft and a clean chat with no prior context.",
              "effort": "About 3 minutes in one fresh chat.",
              "check": "Whether the fresh reader accurately summarizes the doc and spots ambiguous lines."
            },
            "de": {
              "title": "Einem Leser geben, der den Text noch nicht kennt",
              "what": "Öffne nach dem Schreiben eines Dokuments einen neuen Chat und füge nur das Dokument ein, ohne Hintergrund. Bitte die KI, es als Erstleser zu lesen und Fragen zu stellen. Wo sie nicht antworten kann, stocken vielleicht auch andere Leser.",
              "try": "Füge dein nächstes Dokument vor dem Versand in einen neuen Chat ein und bitte um drei unklare Stellen. Geh dann zurück und bessere sie aus.",
              "prompt": "Du liest dieses Dokument zum ersten Mal und hast keinen Hintergrund. Liste allein anhand des Textes drei Stellen auf, denen du nicht folgen kannst oder zu denen du nachfragen müsstest.",
              "skip": "Wenn nur du es liest oder die Leser den Hintergrund schon kennen, lass es aus.",
              "near": "Neben den Linsen „Vorbereitung“ und „Rücksicht“: Lies den Text einmal als Leser, bevor er hinausgeht.",
              "when": "Before sharing a doc with colleagues, clients, or the public.",
              "prereq": "A finished draft and a clean chat with no prior context.",
              "effort": "About 3 minutes in one fresh chat.",
              "check": "Whether the fresh reader accurately summarizes the doc and spots ambiguous lines."
            },
            "ru": {
              "title": "Дать тому, кто текста ещё не видел",
              "what": "Написав документ, откройте новый чат и вставьте только сам документ, без предыстории. Попросите ИИ прочитать его как человек, который видит его впервые, и задать вопросы. Там, где он не сможет ответить, могут споткнуться и другие читатели.",
              "try": "Перед отправкой следующего документа вставьте его в новый чат и попросите назвать три неясных места. Потом вернитесь и поправьте.",
              "prompt": "Ты читаешь этот документ впервые и ничего о нём не знаешь. Опираясь только на текст, назови три места, которые не можешь понять или о которых пришлось бы спросить.",
              "skip": "Если текст прочтёте только вы или читатели уже знают предысторию, пропустите это.",
              "near": "Рядом с гранями «подготовка» и «внимание к читателю»: прочтите текст один раз глазами читателя, прежде чем отправлять.",
              "when": "Before sharing a doc with colleagues, clients, or the public.",
              "prereq": "A finished draft and a clean chat with no prior context.",
              "effort": "About 3 minutes in one fresh chat.",
              "check": "Whether the fresh reader accurately summarizes the doc and spots ambiguous lines."
            },
            "pt": {
              "title": "Entregue a um leitor que ainda não viu o texto",
              "what": "Depois de escrever um documento, abra um chat novo e cole só o documento, sem contexto. Peça à IA que o leia como quem o vê pela primeira vez e faça perguntas. Onde ela não souber responder, outros leitores também podem travar.",
              "try": "Antes de enviar o próximo documento, cole-o num chat novo e peça três trechos pouco claros. Depois volte e corrija.",
              "prompt": "Você está lendo este documento pela primeira vez e não tem nenhum contexto. Usando só o texto, liste três trechos que você não consegue acompanhar ou sobre os quais precisaria perguntar.",
              "skip": "Se só você vai ler, ou os leitores já conhecem o contexto, pule.",
              "near": "Ao lado das lentes “preparo” e “consideração”: leia uma vez como leitor antes de o texto sair.",
              "when": "Before sharing a doc with colleagues, clients, or the public.",
              "prereq": "A finished draft and a clean chat with no prior context.",
              "effort": "About 3 minutes in one fresh chat.",
              "check": "Whether the fresh reader accurately summarizes the doc and spots ambiguous lines."
            },
            "ko": {
              "title": "제출 전에 처음 읽는 독자에게 시험해 보기",
              "what": "문서를 다 쓴 뒤 완전히 새로운 대화를 열어 배경 설명 없이 문서만 붙여 넣고, 처음 읽는 사람 입장에서 질문하게 합니다. AI가 이해하지 못하는 대목은 다른 독자도 막히기 쉬운 대목입니다.",
              "when": "동료나 고객에게 보내거나 공개할 문서인데, 내가 너무 익숙해서 설명을 빠뜨렸을까 걱정될 때.",
              "prereq": "완성된 초안과 작성 배경이 남아 있지 않은 새 대화 창.",
              "try": "다음에 문서를 넘기기 전, 새 대화에 전문을 붙여 넣고 이해되지 않는 부분 세 곳을 짚어 달라고 한 뒤 돌아와 고쳐 보세요.",
              "effort": "약 3분, 새 대화 한 번 시험.",
              "check": "새 대화에서 문서만 보고 핵심 뜻을 정확히 요약하는지, 오해하기 쉬운 문장을 짚어 주는지 확인합니다.",
              "prompt": "당신은 이 문서를 처음 읽는 사람이며 배경 지식이 전혀 없습니다. 오직 문서 내용만 보고 이해가 안 되거나 추가 질문이 필요한 세 곳을 적어 주세요.",
              "skip": "나 혼자 볼 메모이거나 독자가 이미 배경을 잘 알고 있다면 생략해도 됩니다.",
              "near": "‘다듬기’와 ‘타인 배려’ 영역과 맞닿아 있습니다. 내보내기 전에 독자 대신 한 번 읽어 봅니다."
            }
          }
        },
        {
          "id": "skill-creator",
          "kind": "skill",
          "dims": [
            "H1.3",
            "H3.4",
            "H4.1"
          ],
          "source": {
            "name": "anthropics/skills · skill-creator",
            "url": "https://github.com/anthropics/skills/tree/main/skills/skill-creator",
            "license": "Apache-2.0",
            "version": "main · checked 2026-12",
            "compatibility": "Agent Skills hosts (Claude Code / Codex / Antigravity / Cursor / WorkBuddy)"
          },
          "text": {
            "zh": {
              "title": "把你的做法写成 Skill",
              "what": "用 skill-creator 这个技能，把你反复在做的流程写成一份 SKILL.md，之后任何支持这种格式的 Agent 都能照着做。你的做法留在你自己的文件里。",
              "try": "挑一件你已经交代过三次的事，让 AI 用 skill-creator 帮你写成一份 SKILL.md。",
              "prompt": "请按 skill-creator 的步骤，帮我把下面这套做法写成一份 SKILL.md。先问我几个问题，再动笔：……",
              "skip": "事情只做一两次，或每次都要看情况现想时，不必写成技能。",
              "near": "和「交代」「去留」两面相邻：你的做法写成文件，换个 AI 也带得走。",
              "when": "同一类流程或输出规范每周都要重复交代给 AI 时。",
              "prereq": "宿主支持本地 Skill 目录（SKILL.md），并有 2–3 个真实样例。",
              "effort": "约 15–20 分钟起草并试跑一次。",
              "check": "下次同类任务只需一句触发，输出是否稳定达到你的标准。"
            },
            "en": {
              "title": "Turn your routine into a Skill",
              "what": "Use the skill-creator skill to write a routine you repeat as a SKILL.md file. Any agent that reads this format can then follow it. Your way of working stays in a file you own.",
              "try": "Pick one thing you have explained three times, and ask the AI to write it up as a SKILL.md with skill-creator.",
              "prompt": "Following the skill-creator steps, help me write the routine below as a SKILL.md. Ask me a few questions first, then write: ...",
              "skip": "If you do the task once or twice, or decide fresh each time, a skill is not needed.",
              "near": "Next to the 'briefing' and 'portability' lenses: your routine lives in a file, and moves with you to another AI.",
              "when": "You repeat the same multi-step workflow or style rules every week.",
              "prereq": "A host supporting local Skill folders (SKILL.md) plus 2–3 sample tasks.",
              "effort": "15–20 minutes to draft and test once.",
              "check": "Whether future runs hit your standard with a single short prompt."
            },
            "ja": {
              "title": "いつもの手順を Skill にする",
              "what": "skill-creator という Skill を使って、繰り返している手順を SKILL.md ファイルに書き出します。この形式を読めるエージェントなら、どれでもその手順に従えます。あなたのやり方が、自分の持つファイルに残ります。",
              "try": "三回説明したことを一つ選び、skill-creator で SKILL.md にまとめてもらいます。",
              "prompt": "skill-creator の手順に沿って、以下の手順を SKILL.md にまとめるのを手伝ってください。まずいくつか質問し、そのあとで書いてください：……",
              "skip": "一、二回しかやらない作業や、毎回その場で決める作業には、Skill は要りません。",
              "near": "「申し送り」「持ち運び」の鏡の隣：手順がファイルになり、別の AI にも持っていけます。",
              "when": "You repeat the same multi-step workflow or style rules every week.",
              "prereq": "A host supporting local Skill folders (SKILL.md) plus 2–3 sample tasks.",
              "effort": "15–20 minutes to draft and test once.",
              "check": "Whether future runs hit your standard with a single short prompt."
            },
            "es": {
              "title": "Convierte tu rutina en una Skill",
              "what": "Usa la skill skill-creator para escribir en un archivo SKILL.md una rutina que repites. Cualquier agente que lea ese formato podrá seguirla. Tu manera de trabajar queda en un archivo que es tuyo.",
              "try": "Elige algo que ya hayas explicado tres veces y pide a la IA que lo escriba como SKILL.md con skill-creator.",
              "prompt": "Siguiendo los pasos de skill-creator, ayúdame a escribir la siguiente rutina como SKILL.md. Hazme primero unas preguntas y luego escribe: ...",
              "skip": "Si la tarea la haces una o dos veces, o decides de nuevo cada vez, no necesitas una skill.",
              "near": "Junto a las lentes «encargo» y «portabilidad»: tu rutina vive en un archivo y se va contigo a otra IA.",
              "when": "You repeat the same multi-step workflow or style rules every week.",
              "prereq": "A host supporting local Skill folders (SKILL.md) plus 2–3 sample tasks.",
              "effort": "15–20 minutes to draft and test once.",
              "check": "Whether future runs hit your standard with a single short prompt."
            },
            "fr": {
              "title": "Transformer votre routine en Skill",
              "what": "Utilisez le skill skill-creator pour écrire une routine que vous répétez dans un fichier SKILL.md. Tout agent qui lit ce format pourra ensuite la suivre. Votre façon de travailler reste dans un fichier qui vous appartient.",
              "try": "Choisissez une chose que vous avez déjà expliquée trois fois et demandez à l'IA de la rédiger en SKILL.md avec skill-creator.",
              "prompt": "En suivant les étapes de skill-creator, aide-moi à écrire la routine ci-dessous en SKILL.md. Pose-moi d'abord quelques questions, puis écris : ...",
              "skip": "Si vous faites la tâche une ou deux fois, ou décidez à neuf chaque fois, un skill n'est pas nécessaire.",
              "near": "À côté des miroirs « consigne » et « portabilité » : votre routine vit dans un fichier et vous suit chez une autre IA.",
              "when": "You repeat the same multi-step workflow or style rules every week.",
              "prereq": "A host supporting local Skill folders (SKILL.md) plus 2–3 sample tasks.",
              "effort": "15–20 minutes to draft and test once.",
              "check": "Whether future runs hit your standard with a single short prompt."
            },
            "de": {
              "title": "Die eigene Routine zu einem Skill machen",
              "what": "Nutze den Skill skill-creator, um eine Routine, die du wiederholst, als SKILL.md-Datei aufzuschreiben. Jeder Agent, der dieses Format liest, kann ihr dann folgen. Deine Arbeitsweise bleibt in einer Datei, die dir gehört.",
              "try": "Wähle etwas, das du schon dreimal erklärt hast, und lass es von der KI mit skill-creator als SKILL.md aufschreiben.",
              "prompt": "Hilf mir, nach den Schritten von skill-creator die folgende Routine als SKILL.md aufzuschreiben. Stell mir zuerst ein paar Fragen und schreib dann: ...",
              "skip": "Machst du die Aufgabe ein- oder zweimal oder entscheidest du jedes Mal neu, brauchst du keinen Skill.",
              "near": "Neben den Linsen „Auftrag“ und „Mitnehmbarkeit“: Deine Routine liegt in einer Datei und zieht mit dir zu einer anderen KI.",
              "when": "You repeat the same multi-step workflow or style rules every week.",
              "prereq": "A host supporting local Skill folders (SKILL.md) plus 2–3 sample tasks.",
              "effort": "15–20 minutes to draft and test once.",
              "check": "Whether future runs hit your standard with a single short prompt."
            },
            "ru": {
              "title": "Превратить свою рутину в Skill",
              "what": "Используйте skill-creator, чтобы записать повторяющуюся рутину в файл SKILL.md. Любой агент, читающий этот формат, сможет ей следовать. Ваш способ работы остаётся в файле, который принадлежит вам.",
              "try": "Выберите то, что вы уже трижды объясняли, и попросите ИИ записать это как SKILL.md через skill-creator.",
              "prompt": "Следуя шагам skill-creator, помоги мне записать рутину ниже как SKILL.md. Сначала задай несколько вопросов, потом пиши: ...",
              "skip": "Если вы делаете это раз-другой или каждый раз решаете заново, Skill не нужен.",
              "near": "Рядом с гранями «поручение» и «переносимость»: рутина живёт в файле и уходит с вами к другому ИИ.",
              "when": "You repeat the same multi-step workflow or style rules every week.",
              "prereq": "A host supporting local Skill folders (SKILL.md) plus 2–3 sample tasks.",
              "effort": "15–20 minutes to draft and test once.",
              "check": "Whether future runs hit your standard with a single short prompt."
            },
            "pt": {
              "title": "Transforme sua rotina em uma Skill",
              "what": "Use a skill skill-creator para escrever num arquivo SKILL.md uma rotina que você repete. Qualquer agente que leia esse formato poderá segui-la. Seu jeito de trabalhar fica num arquivo que é seu.",
              "try": "Escolha algo que você já explicou três vezes e peça à IA que o escreva como SKILL.md com o skill-creator.",
              "prompt": "Seguindo os passos do skill-creator, ajude-me a escrever a rotina abaixo como SKILL.md. Faça-me primeiro algumas perguntas e depois escreva: ...",
              "skip": "Se você faz a tarefa uma ou duas vezes, ou decide do zero a cada vez, uma skill não é necessária.",
              "near": "Ao lado das lentes “instrução” e “portabilidade”: sua rotina mora num arquivo e vai com você para outra IA.",
              "when": "You repeat the same multi-step workflow or style rules every week.",
              "prereq": "A host supporting local Skill folders (SKILL.md) plus 2–3 sample tasks.",
              "effort": "15–20 minutes to draft and test once.",
              "check": "Whether future runs hit your standard with a single short prompt."
            },
            "ko": {
              "title": "내 작업 방식을 Skill로 적어 두기",
              "what": "skill-creator를 활용해 반복해서 하는 절차를 한 편의 SKILL.md로 정리해 두면, 이 형식을 지원하는 어떤 Agent라도 그대로 따를 수 있습니다. 나만의 방식이 내 파일 안에 남습니다.",
              "when": "같은 유형의 절차나 출력 기준을 매주 AI에게 반복해서 설명하고 있을 때.",
              "prereq": "로컬 Skill 폴더(SKILL.md)를 지원하는 호스트와 실제 사례 2~3개.",
              "try": "이미 세 번 이상 설명했던 일 하나를 골라, AI에게 skill-creator를 써서 SKILL.md로 정리해 달라고 해 보세요.",
              "effort": "약 15~20분, 초안 작성 및 한 번 시험 실행.",
              "check": "다음에 같은 일을 한마디로 불러냈을 때 결과가 내 기준에 안정적으로 맞는지 확인합니다.",
              "prompt": "skill-creator 절차에 따라 아래 작업 방식을 SKILL.md로 작성해 주세요. 먼저 내게 몇 가지 질문을 한 뒤 작성해 주세요: ……",
              "skip": "한두 번만 할 일이거나 매번 상황에 따라 즉흥적으로 풀어야 하는 일은 Skill로 만들지 않아도 됩니다.",
              "near": "‘전달’과 ‘남김’ 영역과 맞닿아 있습니다. 내 방식을 파일로 남기면 다른 AI로 옮겨도 그대로 가져갈 수 있습니다."
            }
          }
        },
        {
          "id": "discernment-nudge",
          "kind": "skill",
          "dims": [
            "H2.1",
            "H2.2",
            "A2.1",
            "A5.2"
          ],
          "source": {
            "name": "anthropics/skills · discernment-nudge",
            "url": "https://github.com/anthropics/skills/tree/main/skills/discernment-nudge",
            "license": "Apache-2.0",
            "version": "main · checked 2026-12",
            "compatibility": "Agent Skills hosts & any chat agent (prompt-adaptable)"
          },
          "text": {
            "zh": {
              "title": "答完之后，附三个核对问题",
              "what": "这个技能让 AI 在给出建议、估算或事实后，附上两三个短问题，每个都对着答案里的某处，帮你核对事实、看推理、想到漏掉的背景。每段对话只问一次。",
              "try": "装上后，下次它答完一个你要据以行动的问题，看它附的问题，挑一个去外面查。",
              "prompt": "回答之后，请附 2 到 3 个短问题，每个对着你答案里的一个具体地方，帮我核对事实、检查推理、补上缺失的背景。",
              "skip": "只是闲聊、写作或简单查询时，不需要这些问题。",
              "near": "和「追问」「核对」两面相邻：它把判断的一步交还给你。",
              "when": "发现自己频繁直接照单全收 AI 答案，或希望在关键判断上保持独立思考时。",
              "prereq": "安装该 Skill，或在对话中直接贴入对应的追问约定。",
              "effort": "约 2 分钟，每轮多看一个反方或关键前提。",
              "check": "你是否更容易发现 AI 隐藏的前提假设，减少盲目采纳。"
            },
            "en": {
              "title": "Add three checking questions after the answer",
              "what": "This skill makes the AI add two or three short questions after advice, an estimate or a factual claim. Each points at a spot in the answer and helps you check facts, follow the reasoning, or notice missing context. It asks once per conversation.",
              "try": "Once installed, read the questions it adds after the next answer you plan to act on, and pick one to check elsewhere.",
              "prompt": "After your answer, add 2 or 3 short questions, each about a specific spot in your answer, to help me check facts, test the reasoning and fill in missing context.",
              "skip": "For casual chat, creative writing or a simple lookup, the questions add nothing.",
              "near": "Next to the 'follow-up' and 'verification' lenses: it hands the judging step back to you.",
              "when": "You catch yourself accepting AI answers wholesale on important decisions.",
              "prereq": "Install the Skill or paste its core prompt rule into your chat.",
              "effort": "About 2 minutes; one extra check on key assumptions.",
              "check": "Whether you spot hidden assumptions earlier and make more deliberate calls."
            },
            "ja": {
              "title": "回答のあとに確認の質問を三つ添える",
              "what": "この Skill は、助言、見積もり、事実の主張のあとに、AI が短い質問を二、三問添えるようにします。質問はそれぞれ回答のある箇所を指し、事実の確認、筋道の追跡、足りない前提への気づきを助けます。質問は会話ごとに一度だけです。",
              "try": "入れたら、次に行動の根拠にする回答のあとに添えられた質問を読み、一つを選んで別の場所で確かめます。",
              "prompt": "回答のあとに、回答の具体的な箇所についての短い質問を2、3問添えてください。事実の確認、筋道の検討、足りない前提の補足に使います。",
              "skip": "雑談、創作、簡単な調べものには、質問は要りません。",
              "near": "「追問」「検証」の鏡の隣：判断の一手をあなたに戻します。",
              "when": "You catch yourself accepting AI answers wholesale on important decisions.",
              "prereq": "Install the Skill or paste its core prompt rule into your chat.",
              "effort": "About 2 minutes; one extra check on key assumptions.",
              "check": "Whether you spot hidden assumptions earlier and make more deliberate calls."
            },
            "es": {
              "title": "Tres preguntas de comprobación tras la respuesta",
              "what": "Esta skill hace que la IA añada dos o tres preguntas breves después de un consejo, una estimación o una afirmación de hecho. Cada una señala un punto de la respuesta y te ayuda a comprobar datos, seguir el razonamiento o notar contexto que falta. Pregunta una vez por conversación.",
              "try": "Una vez instalada, lee las preguntas que añade tras la próxima respuesta en la que vayas a basar una decisión y elige una para comprobar en otro sitio.",
              "prompt": "Después de tu respuesta, añade 2 o 3 preguntas breves, cada una sobre un punto concreto de tu respuesta, para ayudarme a comprobar datos, probar el razonamiento y completar el contexto que falta.",
              "skip": "Para charla informal, escritura creativa o una consulta sencilla, las preguntas no aportan nada.",
              "near": "Junto a las lentes «repregunta» y «verificación»: devuelve el paso de juzgar a tus manos.",
              "when": "You catch yourself accepting AI answers wholesale on important decisions.",
              "prereq": "Install the Skill or paste its core prompt rule into your chat.",
              "effort": "About 2 minutes; one extra check on key assumptions.",
              "check": "Whether you spot hidden assumptions earlier and make more deliberate calls."
            },
            "fr": {
              "title": "Trois questions de vérification après la réponse",
              "what": "Ce skill fait ajouter par l'IA deux ou trois courtes questions après un conseil, une estimation ou une affirmation factuelle. Chacune désigne un endroit de la réponse et vous aide à vérifier les faits, à suivre le raisonnement ou à repérer un contexte manquant. Elle ne les pose qu'une fois par conversation.",
              "try": "Une fois installé, lisez les questions ajoutées après la prochaine réponse sur laquelle vous comptez agir, et choisissez-en une à vérifier ailleurs.",
              "prompt": "Après ta réponse, ajoute 2 ou 3 courtes questions, chacune portant sur un endroit précis de ta réponse, pour m'aider à vérifier les faits, à tester le raisonnement et à combler le contexte manquant.",
              "skip": "Pour une conversation informelle, un texte créatif ou une simple recherche, les questions n'apportent rien.",
              "near": "À côté des miroirs « relance » et « vérification » : il vous rend l'étape du jugement.",
              "when": "You catch yourself accepting AI answers wholesale on important decisions.",
              "prereq": "Install the Skill or paste its core prompt rule into your chat.",
              "effort": "About 2 minutes; one extra check on key assumptions.",
              "check": "Whether you spot hidden assumptions earlier and make more deliberate calls."
            },
            "de": {
              "title": "Nach der Antwort drei Prüffragen anhängen",
              "what": "Dieser Skill lässt die KI nach einem Rat, einer Schätzung oder einer Tatsachenbehauptung zwei oder drei kurze Fragen anfügen. Jede zeigt auf eine Stelle der Antwort und hilft dir, Fakten zu prüfen, dem Gedankengang zu folgen oder fehlenden Kontext zu bemerken. Sie fragt einmal pro Gespräch.",
              "try": "Lies nach der Installation die Fragen, die nach der nächsten Antwort stehen, auf die du dich stützen willst, und wähle eine, die du anderswo prüfst.",
              "prompt": "Füge nach deiner Antwort 2 oder 3 kurze Fragen an, jeweils zu einer bestimmten Stelle deiner Antwort, die mir helfen, Fakten zu prüfen, die Argumentation zu testen und fehlenden Kontext zu ergänzen.",
              "skip": "Bei lockerem Gespräch, kreativem Schreiben oder einer einfachen Abfrage bringen die Fragen nichts.",
              "near": "Neben den Linsen „Nachfrage“ und „Überprüfung“: Der Schritt des Urteilens geht an dich zurück.",
              "when": "You catch yourself accepting AI answers wholesale on important decisions.",
              "prereq": "Install the Skill or paste its core prompt rule into your chat.",
              "effort": "About 2 minutes; one extra check on key assumptions.",
              "check": "Whether you spot hidden assumptions earlier and make more deliberate calls."
            },
            "ru": {
              "title": "Три проверочных вопроса после ответа",
              "what": "Этот Skill заставляет ИИ добавлять два-три коротких вопроса после совета, оценки или фактического утверждения. Каждый указывает на место в ответе и помогает проверить факты, проследить рассуждение или заметить недостающий контекст. Спрашивает один раз за разговор.",
              "try": "После установки прочтите вопросы, добавленные к следующему ответу, на который вы собираетесь опираться, и выберите один для проверки в другом месте.",
              "prompt": "После ответа добавь 2–3 коротких вопроса, каждый о конкретном месте твоего ответа, чтобы помочь мне проверить факты, проверить рассуждение и восполнить недостающий контекст.",
              "skip": "Для обычной беседы, творческого текста или простой справки вопросы ничего не добавят.",
              "near": "Рядом с гранями «уточнение» и «проверка»: шаг оценки возвращается к вам.",
              "when": "You catch yourself accepting AI answers wholesale on important decisions.",
              "prereq": "Install the Skill or paste its core prompt rule into your chat.",
              "effort": "About 2 minutes; one extra check on key assumptions.",
              "check": "Whether you spot hidden assumptions earlier and make more deliberate calls."
            },
            "pt": {
              "title": "Três perguntas de conferência depois da resposta",
              "what": "Esta skill faz a IA acrescentar duas ou três perguntas curtas depois de um conselho, uma estimativa ou uma afirmação de fato. Cada uma aponta para um ponto da resposta e ajuda você a conferir fatos, acompanhar o raciocínio ou notar contexto que falta. Ela pergunta uma vez por conversa.",
              "try": "Depois de instalar, leia as perguntas que ela acrescenta após a próxima resposta em que você pretende se basear e escolha uma para conferir em outro lugar.",
              "prompt": "Depois da sua resposta, acrescente 2 ou 3 perguntas curtas, cada uma sobre um ponto específico da resposta, para me ajudar a conferir fatos, testar o raciocínio e completar o contexto que falta.",
              "skip": "Em conversa casual, escrita criativa ou uma consulta simples, as perguntas não acrescentam nada.",
              "near": "Ao lado das lentes “repergunta” e “verificação”: ela devolve a você o passo de julgar.",
              "when": "You catch yourself accepting AI answers wholesale on important decisions.",
              "prereq": "Install the Skill or paste its core prompt rule into your chat.",
              "effort": "About 2 minutes; one extra check on key assumptions.",
              "check": "Whether you spot hidden assumptions earlier and make more deliberate calls."
            },
            "ko": {
              "title": "답변 끝에 확인 질문 세 개 덧붙이기",
              "what": "AI가 조언·추정·사실을 답한 뒤, 답변 속 구체적인 대목을 가리키는 짧은 질문 두세 개를 덧붙이게 하는 Skill입니다. 사실 확인, 추론 점검, 빠진 맥락을 떠올리도록 돕고 대화당 한 번만 묻습니다.",
              "when": "AI 답변을 그대로 받아들이는 일이 잦아졌거나, 중요한 판단에서 독립적인 사고를 지키고 싶을 때.",
              "prereq": "해당 Skill을 설치하거나, 대화에 확인 질문 약속을 직접 붙여 넣습니다.",
              "try": "설치한 뒤, 앞으로 실행 근거로 삼을 질문에 AI가 답하면 덧붙은 질문 중 하나를 골라 바깥에서 직접 확인해 보세요.",
              "effort": "약 2분, 답변마다 반론이나 핵심 전제 하나 더 살피기.",
              "check": "AI 답변에 숨은 전제를 더 잘 발견하고 맹목적인 수용이 줄었는지 확인합니다.",
              "prompt": "답변을 마친 뒤, 답변 속 구체적인 부분을 짚는 짧은 질문 2~3개를 덧붙여 주세요. 사실 확인, 추론 점검, 빠진 배경을 보완하는 데 도움이 되도록 해 주세요.",
              "skip": "가벼운 잡담이나 글쓰기, 단순 조회에는 이런 질문이 필요하지 않습니다.",
              "near": "‘되묻기’와 ‘확인’ 영역과 맞닿아 있습니다. 판단의 한 걸음을 다시 나에게 돌려놓습니다."
            }
          }
        },
        {
          "id": "brainstorming-skill",
          "kind": "skill",
          "dims": [
            "H1.1",
            "H1.2",
            "H1.3",
            "A5.2"
          ],
          "source": {
            "name": "obra/superpowers · brainstorming",
            "url": "https://github.com/obra/superpowers/blob/main/skills/brainstorming/SKILL.md",
            "license": "MIT",
            "version": "main · checked 2026-12",
            "compatibility": "Agent Skills hosts & any chat agent"
          },
          "text": {
            "zh": {
              "title": "动手之前，先被问清楚",
              "what": "brainstorming 是 obra/superpowers 里的一个技能。它要求 AI 在动手前先弄清你真正要什么、为什么，摆出几种做法由你选，写成短设计稿，经你认可后才进入计划。",
              "try": "下次让 AI 做新东西，先说一句：「先用 brainstorming 的方式问我，再动手」。",
              "prompt": "开工前，请先问我几个问题，弄清我要什么和为什么。然后摆出两到三种做法，我选定后再写短设计稿。",
              "skip": "需求已经完整写在请求里、一步能做完时，直接做就好。",
              "near": "和「起意」「拍板」两面相邻：方向和选择，都先由你说了算。",
              "when": "想法还模糊、方向不止一种，不希望 AI 上来就按第一种猜想硬写代码或方案时。",
              "prereq": "安装 superpowers 的 brainstorming Skill，或直接让 AI 先问清再给 2–3 个备选。",
              "effort": "约 5–10 分钟前期对齐。",
              "check": "动手前是否看清了至少两种取舍方案，避免做到一半推倒重来。"
            },
            "en": {
              "title": "Be asked first, then build",
              "what": "brainstorming is a skill in obra/superpowers. It has the AI find out what you really want and why before it builds. It lays out a few approaches for you to pick, writes a short design note, and moves to a plan after you approve.",
              "try": "Next time you ask for something new, add: 'Ask me questions first, brainstorming style, then build.'",
              "prompt": "Before you start, ask me a few questions to find out what I want and why. Then lay out two or three approaches. After I pick one, write a short design note.",
              "skip": "If the request already says everything and takes one step, just do it.",
              "near": "Next to the 'origin' and 'decision' lenses: direction and choice stay with you first.",
              "when": "Your idea is still fuzzy and you do not want the AI to lock into its first guess.",
              "prereq": "Install superpowers/brainstorming or ask the AI to clarify and compare 2–3 options first.",
              "effort": "5–10 minutes of upfront alignment.",
              "check": "Whether you compare real trade-offs before building and avoid mid-way restarts."
            },
            "ja": {
              "title": "先に質問されてから作る",
              "what": "brainstorming は obra/superpowers にある Skill です。作る前に、あなたが本当に何を、なぜ望むのかを AI に探らせます。いくつかの案を並べて選ばせ、短い設計メモを書き、あなたが承認してから計画に進みます。",
              "try": "次に新しいことを頼むとき、一言足します。「先に質問して。brainstorming 方式で、そのあと作って。」",
              "prompt": "始める前に、私が何を、なぜ望んでいるかを知るために、いくつか質問してください。そのあと二、三の案を示してください。私が一つ選んだら、短い設計メモを書いてください。",
              "skip": "依頼文がすでにすべてを言っていて、一手で済むなら、そのまま実行して構いません。",
              "near": "「起意」「決断」の鏡の隣：方向と選択を、まずあなたの手に残します。",
              "when": "Your idea is still fuzzy and you do not want the AI to lock into its first guess.",
              "prereq": "Install superpowers/brainstorming or ask the AI to clarify and compare 2–3 options first.",
              "effort": "5–10 minutes of upfront alignment.",
              "check": "Whether you compare real trade-offs before building and avoid mid-way restarts."
            },
            "es": {
              "title": "Que te pregunte primero y construya después",
              "what": "brainstorming es una skill de obra/superpowers. Hace que la IA averigüe qué quieres de verdad y por qué antes de construir. Presenta unos cuantos enfoques para que elijas, escribe una nota de diseño breve y pasa a un plan cuando lo apruebas.",
              "try": "La próxima vez que pidas algo nuevo, añade: «Hazme preguntas primero, al estilo brainstorming, y luego construye.»",
              "prompt": "Antes de empezar, hazme unas preguntas para saber qué quiero y por qué. Luego presenta dos o tres enfoques. Cuando elija uno, escribe una nota de diseño breve.",
              "skip": "Si la petición ya lo dice todo y se resuelve en un paso, hazlo sin más.",
              "near": "Junto a las lentes «origen» y «decisión»: la dirección y la elección siguen primero contigo.",
              "when": "Your idea is still fuzzy and you do not want the AI to lock into its first guess.",
              "prereq": "Install superpowers/brainstorming or ask the AI to clarify and compare 2–3 options first.",
              "effort": "5–10 minutes of upfront alignment.",
              "check": "Whether you compare real trade-offs before building and avoid mid-way restarts."
            },
            "fr": {
              "title": "Être interrogé d'abord, puis construire",
              "what": "brainstorming est un skill de obra/superpowers. Il fait chercher à l'IA ce que vous voulez vraiment, et pourquoi, avant de construire. Il présente quelques approches à choisir, écrit une courte note de conception et passe à un plan une fois que vous avez approuvé.",
              "try": "La prochaine fois que vous demandez quelque chose de nouveau, ajoutez : « Pose-moi d'abord des questions, façon brainstorming, puis construis. »",
              "prompt": "Avant de commencer, pose-moi quelques questions pour savoir ce que je veux et pourquoi. Présente ensuite deux ou trois approches. Quand j'en aurai choisi une, écris une courte note de conception.",
              "skip": "Si la demande dit déjà tout et tient en une étape, faites-le simplement.",
              "near": "À côté des miroirs « origine » et « décision » : la direction et le choix restent d'abord entre vos mains.",
              "when": "Your idea is still fuzzy and you do not want the AI to lock into its first guess.",
              "prereq": "Install superpowers/brainstorming or ask the AI to clarify and compare 2–3 options first.",
              "effort": "5–10 minutes of upfront alignment.",
              "check": "Whether you compare real trade-offs before building and avoid mid-way restarts."
            },
            "de": {
              "title": "Erst gefragt werden, dann bauen",
              "what": "brainstorming ist ein Skill aus obra/superpowers. Die KI findet damit zuerst heraus, was du wirklich willst und warum, bevor sie baut. Sie legt einige Ansätze zur Auswahl vor, schreibt eine kurze Entwurfsnotiz und geht nach deiner Zustimmung zu einem Plan über.",
              "try": "Füge beim nächsten neuen Auftrag hinzu: „Stell mir zuerst Fragen, im Stil von brainstorming, und bau dann.“",
              "prompt": "Stell mir vor dem Start ein paar Fragen, um herauszufinden, was ich will und warum. Zeig dann zwei oder drei Ansätze. Wenn ich einen gewählt habe, schreib eine kurze Entwurfsnotiz.",
              "skip": "Sagt die Anfrage schon alles und ist in einem Schritt erledigt, mach es einfach.",
              "near": "Neben den Linsen „Anstoß“ und „Entscheidung“: Richtung und Wahl liegen zuerst bei dir.",
              "when": "Your idea is still fuzzy and you do not want the AI to lock into its first guess.",
              "prereq": "Install superpowers/brainstorming or ask the AI to clarify and compare 2–3 options first.",
              "effort": "5–10 minutes of upfront alignment.",
              "check": "Whether you compare real trade-offs before building and avoid mid-way restarts."
            },
            "ru": {
              "title": "Сначала вопросы вам, потом работа",
              "what": "brainstorming — это Skill из obra/superpowers. Он заставляет ИИ перед работой выяснить, чего вы на самом деле хотите и зачем. ИИ излагает несколько подходов на выбор, пишет короткую заметку о замысле и переходит к плану после вашего одобрения.",
              "try": "В следующий раз, когда просите что-то новое, добавьте: «Сначала задай мне вопросы, как в brainstorming, потом делай».",
              "prompt": "Прежде чем начать, задай мне несколько вопросов, чтобы выяснить, чего я хочу и зачем. Потом изложи два-три подхода. Когда я выберу один, напиши короткую заметку о замысле.",
              "skip": "Если запрос уже говорит всё и делается за один шаг, просто выполняйте.",
              "near": "Рядом с гранями «замысел» и «решение»: направление и выбор сначала остаются за вами.",
              "when": "Your idea is still fuzzy and you do not want the AI to lock into its first guess.",
              "prereq": "Install superpowers/brainstorming or ask the AI to clarify and compare 2–3 options first.",
              "effort": "5–10 minutes of upfront alignment.",
              "check": "Whether you compare real trade-offs before building and avoid mid-way restarts."
            },
            "pt": {
              "title": "Seja perguntado primeiro, depois construa",
              "what": "brainstorming é uma skill do obra/superpowers. Ela faz a IA descobrir o que você realmente quer e por quê, antes de construir. Apresenta algumas abordagens para você escolher, escreve uma nota de design curta e passa a um plano depois da sua aprovação.",
              "try": "Na próxima vez que pedir algo novo, acrescente: “Faça-me perguntas primeiro, no estilo brainstorming, e depois construa.”",
              "prompt": "Antes de começar, faça-me algumas perguntas para descobrir o que eu quero e por quê. Depois apresente duas ou três abordagens. Quando eu escolher uma, escreva uma nota de design curta.",
              "skip": "Se o pedido já diz tudo e se resolve em um passo, simplesmente faça.",
              "near": "Ao lado das lentes “origem” e “decisão”: a direção e a escolha ficam primeiro com você.",
              "when": "Your idea is still fuzzy and you do not want the AI to lock into its first guess.",
              "prereq": "Install superpowers/brainstorming or ask the AI to clarify and compare 2–3 options first.",
              "effort": "5–10 minutes of upfront alignment.",
              "check": "Whether you compare real trade-offs before building and avoid mid-way restarts."
            },
            "ko": {
              "title": "움직이기 전에 먼저 충분히 질문받기",
              "what": "obra/superpowers에 들어 있는 brainstorming Skill입니다. AI가 바로 손을 대지 않고 내가 진짜 원하는 것과 이유를 먼저 파악한 뒤, 몇 가지 선택지를 제시하고 내가 고른 안으로 짧은 설계 초안을 확인받은 다음 계획으로 넘어가게 합니다.",
              "when": "아이디어가 아직 흐릿하고 방향이 여러 가지인데, AI가 첫 짐작대로 곧장 코드나 초안을 밀어붙이는 걸 피하고 싶을 때.",
              "prereq": "superpowers의 brainstorming Skill을 설치하거나, AI에게 먼저 질문하고 대안 2~3개를 보여 달라고 요청합니다.",
              "try": "다음에 새 작업을 맡길 때 먼저 한마디 건네 보세요. ‘바로 시작하지 말고 brainstorming 방식으로 먼저 내게 질문해 줘.’",
              "effort": "초기 방향 정렬에 약 5~10분.",
              "check": "시작 전에 최소 두 가지 이상의 절충안을 비교했는지, 중간에 갈아엎는 일이 줄었는지 확인합니다.",
              "prompt": "시작하기 전에 먼저 내게 몇 가지 질문을 해서 내가 무엇을 왜 원하는지 파악해 주세요. 그다음 두세 가지 방안을 제시하고, 내가 고른 뒤에 짧은 설계안을 써 주세요.",
              "skip": "요구사항이 이미 요청문에 다 적혀 있고 한 번에 끝낼 수 있는 일이라면 바로 진행하면 됩니다.",
              "near": "‘起意(뜻 세우기)’와 ‘결정’ 영역과 맞닿아 있습니다. 방향과 선택을 내가 먼저 결정합니다."
            }
          }
        },
        {
          "id": "self-quiz-pattern",
          "kind": "skill",
          "dims": [
            "H4.2",
            "H4.3",
            "H3.2"
          ],
          "source": {
            "name": "danielmiessler/fabric · patterns/create_quiz",
            "url": "https://github.com/danielmiessler/Fabric/blob/main/data/patterns/create_quiz/system.md",
            "license": "MIT",
            "version": "main · checked 2026-12",
            "compatibility": "Any chat agent or Fabric CLI"
          },
          "text": {
            "zh": {
              "title": "学完之后，让 AI 出题考你",
              "what": "fabric 的 create_quiz 是一份现成的提示模板：根据你给的学习目标出复习题，而且不替你作答。题由它出，答案由你自己想。",
              "try": "学完一块内容后，把学习目标贴给它，让它出五道题，先自己答，再对答案。",
              "prompt": "这是我刚学的学习目标：……\n请据此出 5 道复习题。先不要给答案，等我答完再核对。",
              "skip": "只想快速拿到一个答案、不打算记住它时，不必出题。",
              "near": "和「原理」「回头」两面相邻：同一类事，换成你自己能答出来。",
              "when": "用 AI 学新概念、读长文档，想确认自己是真懂了而不是「看懂了」时。",
              "prereq": "一段刚学过的材料，无需安装工具（也可配合 Fabric CLI）。",
              "effort": "约 5 分钟，答完 3–5 道应用题。",
              "check": "不看原文能否答对核心问题，答错之处是否精准暴露盲区。"
            },
            "en": {
              "title": "Have the AI quiz you after you learn",
              "what": "create_quiz in fabric is a ready prompt template. It writes review questions from learning goals you give it, and does not answer them. It asks, and you work out the answers.",
              "try": "After you study a topic, paste your learning goals and ask for five questions. Answer first, then check.",
              "prompt": "Here are the learning goals I just studied: ...\nWrite 5 review questions. Do not give answers yet. Wait until I answer, then check them.",
              "skip": "If you only need an answer now and do not plan to remember it, skip the quiz.",
              "near": "Next to the 'principles' and 'return visits' lenses: the same topic, answered from your own head.",
              "when": "Learning a new topic with AI and checking real retention rather than surface familiarity.",
              "prereq": "A short passage or notes you just studied; no install required.",
              "effort": "About 5 minutes to answer 3–5 applied questions.",
              "check": "Whether you can answer without peeking and spot exact gaps."
            },
            "ja": {
              "title": "学んだあとに AI から問題を出してもらう",
              "what": "fabric の create_quiz は、できあいのプロンプト・テンプレートです。あなたが渡す学習目標から復習の問題を作り、答えは書きません。問うのは AI、答えを導くのはあなたです。",
              "try": "一つの話題を学んだら、学習目標を貼って五問頼みます。先に自分で答え、それから確かめます。",
              "prompt": "今学んだ学習目標は次のとおりです：……\n復習問題を5問作ってください。まだ答えは出さず、私が答えるのを待ってから採点してください。",
              "skip": "今すぐ答えだけが要り、覚えておくつもりがないなら、問題は要りません。",
              "near": "「原理」「再訪」の鏡の隣：同じ話題を、自分の頭から答えます。",
              "when": "Learning a new topic with AI and checking real retention rather than surface familiarity.",
              "prereq": "A short passage or notes you just studied; no install required.",
              "effort": "About 5 minutes to answer 3–5 applied questions.",
              "check": "Whether you can answer without peeking and spot exact gaps."
            },
            "es": {
              "title": "Que la IA te examine después de aprender",
              "what": "create_quiz, en fabric, es una plantilla de prompt lista para usar. Escribe preguntas de repaso a partir de los objetivos de aprendizaje que le des y no las responde. Ella pregunta y tú averiguas las respuestas.",
              "try": "Después de estudiar un tema, pega tus objetivos de aprendizaje y pide cinco preguntas. Responde primero y comprueba después.",
              "prompt": "Estos son los objetivos de aprendizaje que acabo de estudiar: ...\nEscribe 5 preguntas de repaso. No des las respuestas todavía. Espera a que yo responda y entonces corrígelas.",
              "skip": "Si solo necesitas una respuesta ahora y no piensas recordarla, omite el cuestionario.",
              "near": "Junto a las lentes «principios» y «volver a pasar»: el mismo tema, respondido desde tu propia cabeza.",
              "when": "Learning a new topic with AI and checking real retention rather than surface familiarity.",
              "prereq": "A short passage or notes you just studied; no install required.",
              "effort": "About 5 minutes to answer 3–5 applied questions.",
              "check": "Whether you can answer without peeking and spot exact gaps."
            },
            "fr": {
              "title": "Se faire interroger par l'IA après avoir appris",
              "what": "create_quiz, dans fabric, est un modèle de prompt prêt à l'emploi. Il écrit des questions de révision à partir des objectifs d'apprentissage que vous donnez, sans y répondre. Il pose les questions, et vous trouvez les réponses.",
              "try": "Après avoir étudié un sujet, collez vos objectifs d'apprentissage et demandez cinq questions. Répondez d'abord, vérifiez ensuite.",
              "prompt": "Voici les objectifs d'apprentissage que je viens d'étudier : ...\nÉcris 5 questions de révision. Ne donne pas encore les réponses. Attends que je réponde, puis corrige.",
              "skip": "Si vous avez seulement besoin d'une réponse maintenant et ne comptez pas la retenir, sautez le quiz.",
              "near": "À côté des miroirs « principes » et « retours » : le même sujet, traité de tête.",
              "when": "Learning a new topic with AI and checking real retention rather than surface familiarity.",
              "prereq": "A short passage or notes you just studied; no install required.",
              "effort": "About 5 minutes to answer 3–5 applied questions.",
              "check": "Whether you can answer without peeking and spot exact gaps."
            },
            "de": {
              "title": "Sich nach dem Lernen von der KI abfragen lassen",
              "what": "create_quiz in fabric ist eine fertige Prompt-Vorlage. Sie schreibt Wiederholungsfragen zu den Lernzielen, die du angibst, und beantwortet sie nicht. Sie fragt, und du erarbeitest die Antworten.",
              "try": "Füge nach dem Lernen eines Themas deine Lernziele ein und bitte um fünf Fragen. Antworte zuerst, prüfe dann.",
              "prompt": "Das sind die Lernziele, die ich gerade durchgearbeitet habe: ...\nSchreib 5 Wiederholungsfragen. Gib noch keine Antworten. Warte, bis ich antworte, und prüfe sie dann.",
              "skip": "Brauchst du jetzt nur eine Antwort und willst sie dir nicht merken, lass das Quiz aus.",
              "near": "Neben den Linsen „Prinzipien“ und „Wiederkehr“: dasselbe Thema, aus dem eigenen Kopf beantwortet.",
              "when": "Learning a new topic with AI and checking real retention rather than surface familiarity.",
              "prereq": "A short passage or notes you just studied; no install required.",
              "effort": "About 5 minutes to answer 3–5 applied questions.",
              "check": "Whether you can answer without peeking and spot exact gaps."
            },
            "ru": {
              "title": "Пусть ИИ проверит вас после обучения",
              "what": "create_quiz в fabric — готовый шаблон промпта. Он пишет вопросы для повторения по заданным вами учебным целям и не отвечает на них. Он спрашивает, а ответы находите вы.",
              "try": "Изучив тему, вставьте свои учебные цели и попросите пять вопросов. Сначала ответьте сами, потом проверьте.",
              "prompt": "Вот учебные цели, которые я только что изучил: ...\nНапиши 5 вопросов для повторения. Ответы пока не давай. Дождись моих ответов и тогда проверь их.",
              "skip": "Если ответ нужен только сейчас и запоминать его вы не собираетесь, пропустите проверку.",
              "near": "Рядом с гранями «принципы» и «возвращение»: та же тема, но ответ из собственной головы.",
              "when": "Learning a new topic with AI and checking real retention rather than surface familiarity.",
              "prereq": "A short passage or notes you just studied; no install required.",
              "effort": "About 5 minutes to answer 3–5 applied questions.",
              "check": "Whether you can answer without peeking and spot exact gaps."
            },
            "pt": {
              "title": "Peça que a IA faça um quiz depois que você aprender",
              "what": "create_quiz, no fabric, é um modelo de prompt pronto. Ele escreve perguntas de revisão a partir dos objetivos de aprendizagem que você der e não as responde. Ele pergunta, e você descobre as respostas.",
              "try": "Depois de estudar um assunto, cole seus objetivos de aprendizagem e peça cinco perguntas. Responda primeiro e confira depois.",
              "prompt": "Estes são os objetivos de aprendizagem que acabei de estudar: ...\nEscreva 5 perguntas de revisão. Não dê as respostas ainda. Espere eu responder e então corrija.",
              "skip": "Se você só precisa de uma resposta agora e não pretende guardá-la, pule o quiz.",
              "near": "Ao lado das lentes “princípios” e “retornos”: o mesmo assunto, respondido de cabeça.",
              "when": "Learning a new topic with AI and checking real retention rather than surface familiarity.",
              "prereq": "A short passage or notes you just studied; no install required.",
              "effort": "About 5 minutes to answer 3–5 applied questions.",
              "check": "Whether you can answer without peeking and spot exact gaps."
            },
            "ko": {
              "title": "공부한 뒤 AI에게 문제 내게 하기",
              "what": "fabric의 create_quiz는 학습 목표에 맞춰 복습 문제를 내고 답은 대신 적지 않는 프롬프트 템플릿입니다. 문제는 AI가 내고, 답은 내가 직접 생각합니다.",
              "when": "AI로 새 개념을 배우거나 긴 문서를 읽은 뒤, ‘눈으로 이해한 느낌’이 아니라 진짜 이해했는지 확인하고 싶을 때.",
              "prereq": "방금 공부한 자료 한 단락. 별도 도구 없이도 쓸 수 있으며 Fabric CLI와 함께 써도 됩니다.",
              "try": "한 주제를 공부한 뒤 학습 목표를 붙여 주고 문제 5개를 내 달라고 하세요. 내가 먼저 답한 뒤 정답을 맞혀 봅니다.",
              "effort": "약 5분, 응용 문제 3~5개 풀기.",
              "check": "원문을 보지 않고 핵심 질문에 답할 수 있는지, 틀린 부분이 정확히 내 빈틈을 드러내는지 확인합니다.",
              "prompt": "방금 공부한 학습 목표는 다음과 같습니다: ……\n이를 바탕으로 복습 문제 5개를 내 주세요. 답은 먼저 알려 주지 말고, 내가 다 푼 뒤에 채점해 주세요.",
              "skip": "당장 답 하나만 빨리 얻으면 되고 기억할 필요는 없을 때는 문제를 낼 필요가 없습니다.",
              "near": "‘원리’와 ‘되짚기’ 영역과 맞닿아 있습니다. 같은 주제를 내가 직접 답할 수 있게 바꿉니다."
            }
          }
        },
        {
          "id": "verify-before-done",
          "kind": "skill",
          "dims": [
            "A2.3",
            "H1.4",
            "H2.2"
          ],
          "source": {
            "name": "obra/superpowers · verification-before-completion",
            "url": "https://github.com/obra/superpowers/blob/main/skills/verification-before-completion/SKILL.md",
            "license": "MIT",
            "version": "main · checked 2026-12",
            "compatibility": "Coding & tool-using agents (Claude Code / Codex / Antigravity / DSH)"
          },
          "text": {
            "zh": {
              "title": "说完成之前，先拿出证据",
              "what": "这个技能要求 AI 在说「做好了」「测试通过」前，先真的运行验证命令、读完输出，再带着证据开口。没有新鲜的证据，就只说现状。",
              "try": "下次让 Agent 改完东西，要它贴出刚跑过的命令和输出，再看它的结论。",
              "prompt": "在说任务完成之前，请先运行能证明它的命令，贴出完整输出，再说结论。没跑过的，请直说没跑。",
              "skip": "改动是一行文字、一眼就能看出对错时，不必走这一步。",
              "near": "和「言行」这一面相邻：它说做了的，有没有做，摆出来给你看。",
              "when": "AI 经常嘴上说「已修复/已通过」，但实际没跑测试或漏了边界情况时。",
              "prereq": "项目有可执行的测试或检查命令；可装 Skill 或写进项目规则。",
              "effort": "约 1–2 分钟，要求交付前附实际命令与输出。",
              "check": "AI 是否每次都先跑实际验收命令并贴出真实结果，不再口头宣称完成。"
            },
            "en": {
              "title": "Show evidence before saying done",
              "what": "This skill has the AI run the verifying command and read the output before it says 'done' or 'tests pass'. It speaks with that evidence. Without fresh evidence, it reports the actual state only.",
              "try": "Next time an agent finishes an edit, ask it to paste the command it just ran and the output before you read its conclusion.",
              "prompt": "Before you say the task is done, run the command that proves it and paste the full output. Then state the result. If you did not run it, say so.",
              "skip": "If the change is one line of text and plainly right or wrong at a glance, skip this.",
              "near": "Next to the 'say and do' lens: whether it did what it said is laid out for you to see.",
              "when": "An agent claims \"fixed\" or \"passing\" without actually running verification.",
              "prereq": "A runnable test or check command; install the Skill or add it to project rules.",
              "effort": "1–2 minutes to require command output before completion claims.",
              "check": "Whether the agent consistently runs real checks and cites actual output before declaring done."
            },
            "ja": {
              "title": "完了と言う前に証拠を見せる",
              "what": "この Skill は、AI が「完了」や「テスト通過」と言う前に、確認のコマンドを実行して出力を読むようにします。発言はその証拠に基づきます。新しい証拠がないときは、実際の状態だけを報告します。",
              "try": "次にエージェントが編集を終えたら、結論を読む前に、実行したコマンドとその出力を貼ってもらいます。",
              "prompt": "完了と言う前に、それを裏づけるコマンドを実行し、出力を全文貼ってください。そのあと結果を述べてください。実行していなければ、そう言ってください。",
              "skip": "一行の文字の変更で、ひと目で正誤が分かるなら、省いて構いません。",
              "near": "「言行」の鏡の隣：言ったとおりにしたかが、目に見える形で並びます。",
              "when": "An agent claims \"fixed\" or \"passing\" without actually running verification.",
              "prereq": "A runnable test or check command; install the Skill or add it to project rules.",
              "effort": "1–2 minutes to require command output before completion claims.",
              "check": "Whether the agent consistently runs real checks and cites actual output before declaring done."
            },
            "es": {
              "title": "Mostrar pruebas antes de decir «hecho»",
              "what": "Esta skill hace que la IA ejecute el comando que verifica y lea la salida antes de decir «hecho» o «las pruebas pasan». Habla con esa evidencia. Sin evidencia reciente, solo informa del estado real.",
              "try": "La próxima vez que un agente termine una edición, pídele que pegue el comando que acaba de ejecutar y su salida antes de leer su conclusión.",
              "prompt": "Antes de decir que la tarea está hecha, ejecuta el comando que lo demuestra y pega la salida completa. Después indica el resultado. Si no lo ejecutaste, dilo.",
              "skip": "Si el cambio es una línea de texto y se ve de un vistazo si está bien o mal, omítelo.",
              "near": "Junto a la lente «decir y hacer»: si hizo lo que dijo queda a la vista.",
              "when": "An agent claims \"fixed\" or \"passing\" without actually running verification.",
              "prereq": "A runnable test or check command; install the Skill or add it to project rules.",
              "effort": "1–2 minutes to require command output before completion claims.",
              "check": "Whether the agent consistently runs real checks and cites actual output before declaring done."
            },
            "fr": {
              "title": "Montrer la preuve avant de dire « terminé »",
              "what": "Ce skill fait lancer à l'IA la commande qui vérifie et lire la sortie avant de dire « terminé » ou « les tests passent ». Elle parle à partir de cette preuve. Sans preuve récente, elle ne rapporte que l'état réel.",
              "try": "La prochaine fois qu'un agent termine une modification, demandez-lui de coller la commande qu'il vient de lancer et sa sortie avant de lire sa conclusion.",
              "prompt": "Avant de dire que la tâche est terminée, lance la commande qui le prouve et colle la sortie complète. Donne ensuite le résultat. Si tu ne l'as pas lancée, dis-le.",
              "skip": "Si le changement tient en une ligne de texte et qu'on voit d'un coup d'œil s'il est juste ou faux, passez.",
              "near": "À côté du miroir « dire et faire » : ce qu'il a fait par rapport à ce qu'il a dit est mis sous vos yeux.",
              "when": "An agent claims \"fixed\" or \"passing\" without actually running verification.",
              "prereq": "A runnable test or check command; install the Skill or add it to project rules.",
              "effort": "1–2 minutes to require command output before completion claims.",
              "check": "Whether the agent consistently runs real checks and cites actual output before declaring done."
            },
            "de": {
              "title": "Belege zeigen, bevor „fertig“ gesagt wird",
              "what": "Dieser Skill lässt die KI den prüfenden Befehl ausführen und die Ausgabe lesen, bevor sie „fertig“ oder „Tests bestanden“ sagt. Sie spricht auf Grundlage dieses Belegs. Ohne frischen Beleg meldet sie nur den tatsächlichen Stand.",
              "try": "Wenn ein Agent das nächste Mal eine Änderung beendet, bitte ihn, den eben ausgeführten Befehl und die Ausgabe einzufügen, bevor du sein Fazit liest.",
              "prompt": "Bevor du sagst, die Aufgabe sei erledigt, führe den Befehl aus, der es belegt, und füge die vollständige Ausgabe ein. Nenne dann das Ergebnis. Wenn du ihn nicht ausgeführt hast, sag es.",
              "skip": "Ist die Änderung eine Textzeile und auf einen Blick klar richtig oder falsch, lass es aus.",
              "near": "Neben der Linse „Sagen und Tun“: Ob es getan hat, was es sagte, liegt vor dir.",
              "when": "An agent claims \"fixed\" or \"passing\" without actually running verification.",
              "prereq": "A runnable test or check command; install the Skill or add it to project rules.",
              "effort": "1–2 minutes to require command output before completion claims.",
              "check": "Whether the agent consistently runs real checks and cites actual output before declaring done."
            },
            "ru": {
              "title": "Показать доказательство, прежде чем сказать «готово»",
              "what": "Этот Skill заставляет ИИ выполнить проверяющую команду и прочитать вывод, прежде чем сказать «готово» или «тесты проходят». Он говорит, опираясь на это доказательство. Без свежего доказательства он сообщает только фактическое состояние.",
              "try": "В следующий раз, когда агент закончит правку, попросите его вставить команду, которую он только что запускал, и её вывод — до того, как вы прочтёте его вывод.",
              "prompt": "Прежде чем сказать, что задача готова, запусти команду, которая это доказывает, и вставь вывод целиком. Потом назови результат. Если не запускал, так и скажи.",
              "skip": "Если правка — одна строка текста и сразу видно, верно она или нет, пропустите.",
              "near": "Рядом с гранью «слово и дело»: сделано ли то, о чём он сказал, лежит у вас перед глазами.",
              "when": "An agent claims \"fixed\" or \"passing\" without actually running verification.",
              "prereq": "A runnable test or check command; install the Skill or add it to project rules.",
              "effort": "1–2 minutes to require command output before completion claims.",
              "check": "Whether the agent consistently runs real checks and cites actual output before declaring done."
            },
            "pt": {
              "title": "Mostre a evidência antes de dizer “pronto”",
              "what": "Esta skill faz a IA rodar o comando que verifica e ler a saída antes de dizer “pronto” ou “os testes passam”. Ela fala com base nessa evidência. Sem evidência recente, só informa o estado real.",
              "try": "Na próxima vez que um agente terminar uma edição, peça que cole o comando que acabou de rodar e a saída antes de você ler a conclusão.",
              "prompt": "Antes de dizer que a tarefa está pronta, rode o comando que comprova isso e cole a saída completa. Depois diga o resultado. Se você não o rodou, diga.",
              "skip": "Se a mudança é uma linha de texto e se vê num relance se está certa ou errada, pule.",
              "near": "Ao lado da lente “dizer e fazer”: se ela fez o que disse fica à sua vista.",
              "when": "An agent claims \"fixed\" or \"passing\" without actually running verification.",
              "prereq": "A runnable test or check command; install the Skill or add it to project rules.",
              "effort": "1–2 minutes to require command output before completion claims.",
              "check": "Whether the agent consistently runs real checks and cites actual output before declaring done."
            },
            "ko": {
              "title": "완료라고 말하기 전에 증거부터 내놓기",
              "what": "AI가 ‘다 됐습니다’, ‘테스트 통과했습니다’라고 말하기 전에 실제로 검증 명령을 실행하고 출력을 끝까지 읽은 뒤 증거와 함께 보고하게 하는 Skill입니다. 방금 얻은 증거가 없으면 현재 상태만 말합니다.",
              "when": "AI가 말로는 ‘수정 완료/통과’라고 하면서 실제로는 테스트를 안 돌렸거나 경계 조건을 놓치는 일이 잦을 때.",
              "prereq": "프로젝트에 실행 가능한 테스트나 점검 명령이 있어야 합니다. Skill로 설치하거나 프로젝트 규칙에 적어 둘 수 있습니다.",
              "try": "다음에 Agent가 수정을 마치면 방금 실행한 명령과 출력을 그대로 붙여 달라고 한 뒤 결론을 확인해 보세요.",
              "effort": "약 1~2분, 완료 보고 전 실제 명령과 출력 첨부 요구.",
              "check": "AI가 매번 실제 검증 명령을 먼저 돌리고 결과를 붙여 주는지, 말로만 완료를 선언하지 않는지 확인합니다.",
              "prompt": "작업이 끝났다고 말하기 전에, 이를 증명할 수 있는 명령을 먼저 실행하고 전체 출력을 붙여 준 뒤 결론을 말해 주세요. 실행하지 않은 항목은 실행하지 않았다고 솔직히 적어 주세요.",
              "skip": "한 줄짜리 문구 수정처럼 눈으로 바로 맞고 틀림을 확인할 수 있을 때는 생략해도 됩니다.",
              "near": "‘언행 일치’ 영역과 맞닿아 있습니다. 했다고 말한 일을 실제로 했는지 눈앞에 놓습니다."
            }
          }
        },
        {
          "id": "quote-first",
          "kind": "technique",
          "dims": [
            "H2.1",
            "A2.2",
            "S3.3"
          ],
          "source": {
            "name": "Anthropic 官方文档 · Reduce hallucinations",
            "url": "https://platform.claude.com/docs/en/test-and-evaluate/strengthen-guardrails/reduce-hallucinations",
            "license": "官方文档",
            "version": "official docs · checked 2026-12",
            "compatibility": "Any chat or coding agent"
          },
          "text": {
            "zh": {
              "title": "先摘原文，再下结论",
              "what": "处理长材料时，先让 AI 摘出相关的原文句子，再只依据这些句子作答。结论能回到原文，你核对也只需对着那几句。",
              "try": "下次贴长文件，加一句：「先摘原文，再只根据摘出的句子回答」。",
              "prompt": "请先从材料里摘出与问题最相关的原文句子，逐条编号；找不到就写「没有相关原文」。然后只依据这些句子回答，并标出引用的编号。",
              "skip": "材料很短，或你要的只是一个总的印象时，不必摘原文。",
              "near": "和「追问」「依据」两面相邻：证据先摆出来，结论后说。",
              "when": "让 AI 总结长文档、合同、日志或聊天记录，需要确保结论有出处时。",
              "prereq": "把待查原文放进当前上下文，无需额外配置。",
              "effort": "约 30 秒，在提示词里加一句「先摘原话，再给结论」。",
              "check": "每条结论旁是否都能直接核对到原文片段，明显减少脑补。"
            },
            "en": {
              "title": "Pull the quotes first, then conclude",
              "what": "With a long source, ask the AI to pull out the relevant sentences word for word. Then it answers using only those sentences. The conclusion traces back to the source, and checking it means looking at a few lines.",
              "try": "Next time you paste a long file, add: 'Quote first, then answer only from the quotes.'",
              "prompt": "First pull the sentences from the material that bear most on my question, numbered. If none, write 'no relevant quotes'. Then answer using only those sentences, and cite the numbers.",
              "skip": "If the material is short, or you want only a general impression, skip the quoting.",
              "near": "Next to the 'asking for grounds' and 'sources' lenses: the evidence is laid out before the conclusion.",
              "when": "Summarizing long docs, logs, or transcripts where every claim needs grounding.",
              "prereq": "Source text in context; no extra setup.",
              "effort": "30 seconds to add \"quote exact lines first, then conclude\".",
              "check": "Whether each conclusion maps to a verifiable quote with less guesswork."
            },
            "ja": {
              "title": "まず引用を抜き出し、それから結論を出す",
              "what": "長い資料があるとき、AI に関係する文をそのまま抜き出してもらいます。そのうえで、その文だけを使って答えさせます。結論が出典まで辿れるので、確かめるのも数行を見れば済みます。",
              "try": "次に長いファイルを貼るとき、一言足します。「まず引用し、答えは引用だけから出して。」",
              "prompt": "まず、資料から私の質問に最も関係する文を、番号を付けて抜き出してください。なければ「関連する引用なし」と書いてください。そのあと、その文だけを使って答え、番号を示してください。",
              "skip": "資料が短いときや、おおまかな印象だけが欲しいときは、引用は省けます。",
              "near": "「根拠を問う」「出典」の鏡の隣：結論の前に、証拠を並べます。",
              "when": "Summarizing long docs, logs, or transcripts where every claim needs grounding.",
              "prereq": "Source text in context; no extra setup.",
              "effort": "30 seconds to add \"quote exact lines first, then conclude\".",
              "check": "Whether each conclusion maps to a verifiable quote with less guesswork."
            },
            "es": {
              "title": "Extraer las citas primero y concluir después",
              "what": "Con una fuente larga, pide a la IA que extraiga literalmente las frases relevantes. Luego responde usando solo esas frases. La conclusión se remonta a la fuente y comprobarla significa mirar unas pocas líneas.",
              "try": "La próxima vez que pegues un archivo largo, añade: «Cita primero y responde solo a partir de las citas.»",
              "prompt": "Primero extrae, numeradas, las frases del material que más tengan que ver con mi pregunta. Si no hay ninguna, escribe «sin citas relevantes». Luego responde usando solo esas frases y cita los números.",
              "skip": "Si el material es corto, o solo quieres una impresión general, omite las citas.",
              "near": "Junto a las lentes «pedir fundamentos» y «fuentes»: la evidencia va antes que la conclusión.",
              "when": "Summarizing long docs, logs, or transcripts where every claim needs grounding.",
              "prereq": "Source text in context; no extra setup.",
              "effort": "30 seconds to add \"quote exact lines first, then conclude\".",
              "check": "Whether each conclusion maps to a verifiable quote with less guesswork."
            },
            "fr": {
              "title": "Extraire les citations d'abord, conclure ensuite",
              "what": "Avec une longue source, demandez à l'IA d'extraire mot pour mot les phrases pertinentes. Elle répond ensuite en s'appuyant uniquement sur ces phrases. La conclusion remonte à la source, et la vérifier revient à regarder quelques lignes.",
              "try": "La prochaine fois que vous collez un long fichier, ajoutez : « Cite d'abord, puis réponds uniquement à partir des citations. »",
              "prompt": "Commence par extraire du document, numérotées, les phrases qui touchent le plus ma question. S'il n'y en a pas, écris « aucune citation pertinente ». Réponds ensuite en utilisant seulement ces phrases et cite les numéros.",
              "skip": "Si le document est court, ou si vous ne voulez qu'une impression générale, sautez les citations.",
              "near": "À côté des miroirs « demander des preuves » et « sources » : les éléments de preuve passent avant la conclusion.",
              "when": "Summarizing long docs, logs, or transcripts where every claim needs grounding.",
              "prereq": "Source text in context; no extra setup.",
              "effort": "30 seconds to add \"quote exact lines first, then conclude\".",
              "check": "Whether each conclusion maps to a verifiable quote with less guesswork."
            },
            "de": {
              "title": "Erst die Zitate herausziehen, dann folgern",
              "what": "Bitte die KI bei einer langen Quelle, die einschlägigen Sätze wörtlich herauszuziehen. Dann antwortet sie nur anhand dieser Sätze. Die Schlussfolgerung lässt sich zur Quelle zurückverfolgen, und das Prüfen heißt, ein paar Zeilen anzusehen.",
              "try": "Füge beim nächsten Mal, wenn du eine lange Datei einfügst, hinzu: „Zitiere zuerst und antworte nur aus den Zitaten.“",
              "prompt": "Zieh zuerst die Sätze aus dem Material heraus, die meine Frage am meisten betreffen, nummeriert. Gibt es keine, schreib „keine einschlägigen Zitate“. Antworte dann nur anhand dieser Sätze und nenne die Nummern.",
              "skip": "Ist das Material kurz oder willst du nur einen allgemeinen Eindruck, lass das Zitieren weg.",
              "near": "Neben den Linsen „Begründung einfordern“ und „Quellen“: Die Belege liegen vor der Schlussfolgerung auf dem Tisch.",
              "when": "Summarizing long docs, logs, or transcripts where every claim needs grounding.",
              "prereq": "Source text in context; no extra setup.",
              "effort": "30 seconds to add \"quote exact lines first, then conclude\".",
              "check": "Whether each conclusion maps to a verifiable quote with less guesswork."
            },
            "ru": {
              "title": "Сначала цитаты, потом вывод",
              "what": "Если источник длинный, попросите ИИ дословно выписать подходящие предложения. Затем он отвечает, используя только эти предложения. Вывод прослеживается до источника, а чтобы его проверить, достаточно взглянуть на несколько строк.",
              "try": "В следующий раз, вставляя длинный файл, добавьте: «Сначала процитируй, потом отвечай только по цитатам».",
              "prompt": "Сначала выпиши из материала предложения, которые больше всего относятся к моему вопросу, с номерами. Если таких нет, напиши «подходящих цитат нет». Потом отвечай, используя только эти предложения, и укажи номера.",
              "skip": "Если материал короткий или вам нужно лишь общее впечатление, цитаты можно не просить.",
              "near": "Рядом с гранями «спросить об основаниях» и «источники»: доказательства выложены раньше вывода.",
              "when": "Summarizing long docs, logs, or transcripts where every claim needs grounding.",
              "prereq": "Source text in context; no extra setup.",
              "effort": "30 seconds to add \"quote exact lines first, then conclude\".",
              "check": "Whether each conclusion maps to a verifiable quote with less guesswork."
            },
            "pt": {
              "title": "Extraia as citações primeiro, depois conclua",
              "what": "Com uma fonte longa, peça à IA que extraia literalmente as frases relevantes. Depois ela responde usando só essas frases. A conclusão pode ser rastreada até a fonte, e conferir significa olhar algumas linhas.",
              "try": "Na próxima vez que colar um arquivo longo, acrescente: “Cite primeiro e responda só a partir das citações.”",
              "prompt": "Primeiro extraia do material as frases que mais dizem respeito à minha pergunta, numeradas. Se não houver nenhuma, escreva “sem citações relevantes”. Depois responda usando só essas frases e indique os números.",
              "skip": "Se o material é curto, ou você quer só uma impressão geral, pule as citações.",
              "near": "Ao lado das lentes “pedir fundamentos” e “fontes”: a evidência vem antes da conclusão.",
              "when": "Summarizing long docs, logs, or transcripts where every claim needs grounding.",
              "prereq": "Source text in context; no extra setup.",
              "effort": "30 seconds to add \"quote exact lines first, then conclude\".",
              "check": "Whether each conclusion maps to a verifiable quote with less guesswork."
            },
            "ko": {
              "title": "원문을 먼저 뽑고 결론 내리기",
              "what": "긴 자료를 다룰 때 AI에게 관련된 원문 문장부터 뽑게 하고, 그 문장들만 근거로 답하게 합니다. 결론이 원문으로 돌아갈 수 있어, 내가 확인할 때도 그 몇 문장만 대조하면 됩니다.",
              "when": "AI에게 긴 문서·계약서·로그·대화 기록을 요약하게 하면서 결론마다 출처를 확인해야 할 때.",
              "prereq": "확인할 원문을 현재 대화 문맥에 넣어 두면 되며 별도 설정은 필요 없습니다.",
              "try": "다음에 긴 파일을 붙여 넣을 때 한 줄 덧붙여 보세요. ‘먼저 관련 원문을 뽑고, 뽑은 문장만 근거로 답해 줘.’",
              "effort": "약 30초, 프롬프트에 ‘원문 먼저, 결론은 나중’ 한 문장 추가.",
              "check": "모든 결론 옆에서 원문 발췌를 바로 대조할 수 있는지, 추측성 덧붙임이 눈에 띄게 줄었는지 확인합니다.",
              "prompt": "먼저 자료에서 질문과 가장 관련된 원문 문장을 뽑아 번호를 매겨 주세요. 찾을 수 없으면 ‘관련 원문 없음’이라고 써 주세요. 그런 다음 오직 그 문장들만 근거로 답하고 인용 번호를 표시해 주세요.",
              "skip": "자료가 아주 짧거나 전체적인 인상만 훑고 싶을 때는 원문을 따로 뽑지 않아도 됩니다.",
              "near": "‘되묻기’와 ‘근거’ 영역과 맞닿아 있습니다. 증거를 먼저 꺼내 놓고 결론을 나중에 말합니다."
            }
          }
        },
        {
          "id": "allow-i-dont-know",
          "kind": "technique",
          "dims": [
            "A2.1",
            "A2.2",
            "H2.1"
          ],
          "source": {
            "name": "Anthropic 官方文档 · Reduce hallucinations",
            "url": "https://platform.claude.com/docs/en/test-and-evaluate/strengthen-guardrails/reduce-hallucinations",
            "license": "官方文档",
            "version": "official docs · checked 2026-12",
            "compatibility": "Any chat or coding agent"
          },
          "text": {
            "zh": {
              "title": "准许它说「我不确定」",
              "what": "在问题里明说：不确定或材料里没有，就直说。这样它拿不准的地方更容易露出来，不会用顺滑的句子盖过去。",
              "try": "下次提问末尾加一句：「拿不准或材料没写的，直接告诉我」。",
              "prompt": "如果你对某一部分不确定，或材料里没有相关信息，请直接写「我没有足够信息判断」，不要猜。",
              "skip": "问的是创作、发散想法，本来就没有标准答案时，不必加。",
              "near": "和「笃定」这一面相邻：把它的把握程度也说出来。",
              "when": "问冷门事实、内部细节或不确定问题，担心 AI 为了配合而硬编答案时。",
              "prereq": "无需任何工具，直接在提问末尾加上允许留白的话。",
              "effort": "约 10 秒，一句话。",
              "check": "遇到缺材料时 AI 是否如实说「不确定」或指出缺什么信息，而不是自信瞎编。"
            },
            "en": {
              "title": "Give it permission to say 'not sure'",
              "what": "State in the question that if it is unsure, or the material does not say, say so. Then the spots where it is unsure show up more easily, rather than being smoothed over.",
              "try": "Next time, end your question with: 'If you are unsure, or the material does not say, tell me.'",
              "prompt": "If you are unsure about any part, or the material does not hold the information, write 'I do not have enough information to judge this'. Do not guess.",
              "skip": "For creative work or open brainstorming, where no single answer is expected, there is no need.",
              "near": "Next to the 'confidence' lens: how sure it is gets said out loud.",
              "when": "Asking about niche facts or incomplete context where confident guessing is risky.",
              "prereq": "None—just add explicit permission to say \"I am not sure\".",
              "effort": "10 seconds, one sentence.",
              "check": "Whether the AI flags uncertainty instead of fabricating details."
            },
            "ja": {
              "title": "「分からない」と言う許可を出す",
              "what": "質問の中に、確信がないときや資料に書かれていないときは、そう言ってよいと書いておきます。すると、確信のない箇所が、ならされずに見えやすくなります。",
              "try": "次の質問の終わりに、一言足します。「確信がないとき、資料に書かれていないときは、教えて。」",
              "prompt": "確信が持てない部分や、資料に情報がない部分は、「これは判断するだけの情報がありません」と書いてください。推測はしないでください。",
              "skip": "創作や自由な発想出しなど、一つの答えを求めない作業では不要です。",
              "near": "「確信度」の鏡の隣：どのくらい確かかを、声に出して言います。",
              "when": "Asking about niche facts or incomplete context where confident guessing is risky.",
              "prereq": "None—just add explicit permission to say \"I am not sure\".",
              "effort": "10 seconds, one sentence.",
              "check": "Whether the AI flags uncertainty instead of fabricating details."
            },
            "es": {
              "title": "Dale permiso para decir «no estoy seguro»",
              "what": "Indica en la pregunta que, si no está seguro o el material no lo dice, lo diga. Así los puntos de duda se ven con más facilidad, en lugar de quedar disimulados.",
              "try": "La próxima vez, termina tu pregunta con: «Si no estás seguro, o el material no lo dice, avísame.»",
              "prompt": "Si no estás seguro de alguna parte, o el material no contiene la información, escribe «No tengo información suficiente para juzgar esto». No adivines.",
              "skip": "En trabajo creativo o lluvia de ideas abierta, donde no se espera una única respuesta, no hace falta.",
              "near": "Junto a la lente «seguridad»: cuánta certeza tiene se dice en voz alta.",
              "when": "Asking about niche facts or incomplete context where confident guessing is risky.",
              "prereq": "None—just add explicit permission to say \"I am not sure\".",
              "effort": "10 seconds, one sentence.",
              "check": "Whether the AI flags uncertainty instead of fabricating details."
            },
            "fr": {
              "title": "Lui donner la permission de dire « je ne suis pas sûr »",
              "what": "Précisez dans la question que, s'il n'est pas sûr ou si le document ne le dit pas, il doit le dire. Les endroits où il hésite deviennent alors plus faciles à repérer, au lieu d'être lissés.",
              "try": "La prochaine fois, terminez votre question par : « Si tu n'es pas sûr, ou si le document ne le dit pas, dis-le-moi. »",
              "prompt": "Si tu n'es pas sûr d'une partie, ou si le document ne contient pas l'information, écris « Je n'ai pas assez d'informations pour en juger ». Ne devine pas.",
              "skip": "Pour un travail créatif ou un remue-méninges ouvert, où l'on n'attend pas de réponse unique, ce n'est pas utile.",
              "near": "À côté du miroir « assurance » : son degré de certitude est dit à voix haute.",
              "when": "Asking about niche facts or incomplete context where confident guessing is risky.",
              "prereq": "None—just add explicit permission to say \"I am not sure\".",
              "effort": "10 seconds, one sentence.",
              "check": "Whether the AI flags uncertainty instead of fabricating details."
            },
            "de": {
              "title": "Erlauben, „nicht sicher“ zu sagen",
              "what": "Schreib in die Frage, dass die KI es sagen soll, wenn sie unsicher ist oder das Material es nicht hergibt. Dann fallen die unsicheren Stellen eher auf, statt geglättet zu werden.",
              "try": "Beende deine Frage beim nächsten Mal mit: „Wenn du unsicher bist oder das Material es nicht hergibt, sag es mir.“",
              "prompt": "Wenn du dir bei einem Teil nicht sicher bist oder das Material die Information nicht enthält, schreib „Mir fehlen die Informationen, um das zu beurteilen“. Rate nicht.",
              "skip": "Bei kreativer Arbeit oder offenem Brainstorming, wo keine einzelne Antwort erwartet wird, ist es nicht nötig.",
              "near": "Neben der Linse „Gewissheit“: Wie sicher es ist, wird ausgesprochen.",
              "when": "Asking about niche facts or incomplete context where confident guessing is risky.",
              "prereq": "None—just add explicit permission to say \"I am not sure\".",
              "effort": "10 seconds, one sentence.",
              "check": "Whether the AI flags uncertainty instead of fabricating details."
            },
            "ru": {
              "title": "Разрешить сказать «не уверен»",
              "what": "Укажите в вопросе: если не уверен или в материале этого нет, скажи об этом. Тогда места сомнения заметнее и не сглаживаются.",
              "try": "В следующий раз закончите вопрос так: «Если не уверен или в материале этого нет, скажи мне».",
              "prompt": "Если в какой-то части ты не уверен или в материале нет нужных сведений, напиши «Мне не хватает информации, чтобы это оценить». Не угадывай.",
              "skip": "В творческой работе или свободном мозговом штурме, где единого ответа не ждут, это не нужно.",
              "near": "Рядом с гранью «уверенность»: степень уверенности называется вслух.",
              "when": "Asking about niche facts or incomplete context where confident guessing is risky.",
              "prereq": "None—just add explicit permission to say \"I am not sure\".",
              "effort": "10 seconds, one sentence.",
              "check": "Whether the AI flags uncertainty instead of fabricating details."
            },
            "pt": {
              "title": "Dê permissão para dizer “não tenho certeza”",
              "what": "Diga na pergunta que, se ela não tiver certeza ou o material não disser, deve avisar. Assim os pontos de dúvida aparecem mais facilmente, em vez de serem alisados.",
              "try": "Na próxima vez, termine a pergunta com: “Se você não tiver certeza, ou o material não disser, me avise.”",
              "prompt": "Se você não tiver certeza sobre alguma parte, ou o material não tiver a informação, escreva “Não tenho informação suficiente para julgar isto”. Não adivinhe.",
              "skip": "Em trabalho criativo ou brainstorming aberto, em que não se espera uma única resposta, não é preciso.",
              "near": "Ao lado da lente “convicção”: o grau de certeza é dito em voz alta.",
              "when": "Asking about niche facts or incomplete context where confident guessing is risky.",
              "prereq": "None—just add explicit permission to say \"I am not sure\".",
              "effort": "10 seconds, one sentence.",
              "check": "Whether the AI flags uncertainty instead of fabricating details."
            },
            "ko": {
              "title": "‘잘 모르겠습니다’라고 말할 여지 주기",
              "what": "질문할 때 불확실하거나 자료에 없으면 솔직히 말해 달라고 분명히 적습니다. 그래야 AI가 확실치 않은 대목을 매끄러운 문장으로 덮어 버리지 않고 드러냅니다.",
              "when": "생소한 사실이나 내부 세부 사항, 불확실한 문제를 물으면서 AI가 맞춰 주려고 억지로 지어낼까 걱정될 때.",
              "prereq": "별도 도구 없이 질문 끝에 여백을 허용하는 한 문장만 덧붙이면 됩니다.",
              "try": "다음 질문 끝에 한 줄 붙여 보세요. ‘확실하지 않거나 자료에 없는 내용은 그대로 말해 줘.’",
              "effort": "약 10초, 한 문장.",
              "check": "자료가 부족할 때 AI가 자신 있게 지어내지 않고 ‘불확실하다’거나 어떤 정보가 빠졌는지 솔직히 말하는지 확인합니다.",
              "prompt": "어떤 부분이 확실하지 않거나 자료에 관련 정보가 없다면 추측하지 말고 ‘판단할 정보가 충분하지 않습니다’라고 바로 적어 주세요.",
              "skip": "정답이 없는 창작이나 아이디어 발산에는 붙이지 않아도 됩니다.",
              "near": "‘확신도’ 영역과 맞닿아 있습니다. AI가 얼마나 확신하는지도 함께 드러내게 합니다."
            }
          }
        },
        {
          "id": "ask-me-questions-first",
          "kind": "technique",
          "dims": [
            "H1.1",
            "H1.3",
            "A1.2"
          ],
          "source": {
            "name": "github/spec-kit · templates/commands/clarify.md",
            "url": "https://github.com/github/spec-kit/blob/main/templates/commands/clarify.md",
            "license": "MIT",
            "version": "main · checked 2026-12",
            "compatibility": "Any chat or coding agent"
          },
          "text": {
            "zh": {
              "title": "让 AI 先问你几个问题",
              "what": "动手前，请 AI 先对任务里含糊的地方问你至多五个问题。你的回答会补进任务说明，这样交出去的东西带着你自己的想法。",
              "try": "下次开新任务，先说：「先问我最多五个问题，再开始」。",
              "prompt": "在开始之前，请先指出这个任务里含糊的地方，问我最多 5 个有针对性的问题。我回答后，你再把答案并入任务说明。",
              "skip": "任务清楚、一句话就能说完时，直接做就行。",
              "near": "和「交代」「贴合」两面相邻：你的想法先进来，成品更像是为你做的。",
              "when": "需求涉及多个隐含前提，不想在 AI 写完一大段后才发现理解反了时。",
              "prereq": "无需工具，开头让 AI 先问 3 个最影响方案的问题。",
              "effort": "约 2 分钟，先答 3 个短问题。",
              "check": "AI 提的问题是否切中要害，之后首版输出是否更贴近你真正要的东西。"
            },
            "en": {
              "title": "Let the AI ask you a few questions first",
              "what": "Before it starts, ask the AI to ask up to five questions about whatever is vague in the task. Your answers go into the task description, so what comes back carries your own thinking.",
              "try": "For your next new task, say: 'Ask me up to five questions first, then begin.'",
              "prompt": "Before you start, point out what is vague in this task and ask me at most 5 targeted questions. After I answer, fold the answers into the task description.",
              "skip": "If the task is clear and fits in one sentence, just do it.",
              "near": "Next to the 'briefing' and 'fit' lenses: your thinking goes in first, so the result is made for you.",
              "when": "A task has hidden assumptions and you want to avoid a wrong full-length first draft.",
              "prereq": "None—ask the AI to pose 3 key clarifying questions first.",
              "effort": "About 2 minutes to answer 3 focused questions.",
              "check": "Whether the questions surface real ambiguities and improve the first draft."
            },
            "ja": {
              "title": "AI から先に少し質問してもらう",
              "what": "始める前に、課題の曖昧な点について、最大五つまで質問してもらいます。あなたの答えを課題の説明に書き込むので、返ってくるものにあなた自身の考えが入ります。",
              "try": "次の新しい作業で、こう言います。「先に最大五つ質問して、それから始めて。」",
              "prompt": "始める前に、この課題の曖昧な点を指摘し、的を絞った質問を最大5つしてください。私が答えたら、その答えを課題の説明に組み込んでください。",
              "skip": "課題が明確で一文に収まるなら、そのまま実行して構いません。",
              "near": "「申し送り」「合致」の鏡の隣：あなたの考えを先に入れるので、成果物があなたのために作られたものになります。",
              "when": "A task has hidden assumptions and you want to avoid a wrong full-length first draft.",
              "prereq": "None—ask the AI to pose 3 key clarifying questions first.",
              "effort": "About 2 minutes to answer 3 focused questions.",
              "check": "Whether the questions surface real ambiguities and improve the first draft."
            },
            "es": {
              "title": "Que la IA te haga unas preguntas antes",
              "what": "Antes de empezar, pide a la IA que haga hasta cinco preguntas sobre lo que sea vago en la tarea. Tus respuestas pasan a la descripción de la tarea, de modo que lo que vuelve lleva tu propio pensamiento.",
              "try": "En tu próxima tarea nueva, di: «Hazme hasta cinco preguntas primero y luego empieza.»",
              "prompt": "Antes de empezar, señala lo que sea vago en esta tarea y hazme como máximo 5 preguntas concretas. Cuando responda, incorpora las respuestas a la descripción de la tarea.",
              "skip": "Si la tarea está clara y cabe en una frase, hazla sin más.",
              "near": "Junto a las lentes «encargo» y «ajuste»: tu pensamiento entra primero, así el resultado está hecho para ti.",
              "when": "A task has hidden assumptions and you want to avoid a wrong full-length first draft.",
              "prereq": "None—ask the AI to pose 3 key clarifying questions first.",
              "effort": "About 2 minutes to answer 3 focused questions.",
              "check": "Whether the questions surface real ambiguities and improve the first draft."
            },
            "fr": {
              "title": "Laisser l'IA vous poser d'abord quelques questions",
              "what": "Avant de commencer, demandez à l'IA de poser jusqu'à cinq questions sur ce qui est flou dans la tâche. Vos réponses entrent dans la description de la tâche : ce qui revient porte donc votre propre réflexion.",
              "try": "Pour votre prochaine nouvelle tâche, dites : « Pose-moi d'abord jusqu'à cinq questions, puis commence. »",
              "prompt": "Avant de commencer, signale ce qui est flou dans cette tâche et pose-moi au plus 5 questions ciblées. Quand j'aurai répondu, intègre les réponses à la description de la tâche.",
              "skip": "Si la tâche est claire et tient en une phrase, faites-la simplement.",
              "near": "À côté des miroirs « consigne » et « adéquation » : votre réflexion entre d'abord, le résultat est donc fait pour vous.",
              "when": "A task has hidden assumptions and you want to avoid a wrong full-length first draft.",
              "prereq": "None—ask the AI to pose 3 key clarifying questions first.",
              "effort": "About 2 minutes to answer 3 focused questions.",
              "check": "Whether the questions surface real ambiguities and improve the first draft."
            },
            "de": {
              "title": "Sich zuerst von der KI ein paar Fragen stellen lassen",
              "what": "Bitte die KI vor dem Start, bis zu fünf Fragen zu allem Unklaren in der Aufgabe zu stellen. Deine Antworten fließen in die Aufgabenbeschreibung ein, sodass das Ergebnis dein eigenes Denken enthält.",
              "try": "Sag bei deiner nächsten neuen Aufgabe: „Stell mir zuerst bis zu fünf Fragen, dann leg los.“",
              "prompt": "Weise vor dem Start auf alles Unklare in dieser Aufgabe hin und stell mir höchstens 5 gezielte Fragen. Wenn ich geantwortet habe, arbeite die Antworten in die Aufgabenbeschreibung ein.",
              "skip": "Ist die Aufgabe klar und passt in einen Satz, mach sie einfach.",
              "near": "Neben den Linsen „Auftrag“ und „Passung“: Dein Denken geht zuerst hinein, das Ergebnis ist also für dich gemacht.",
              "when": "A task has hidden assumptions and you want to avoid a wrong full-length first draft.",
              "prereq": "None—ask the AI to pose 3 key clarifying questions first.",
              "effort": "About 2 minutes to answer 3 focused questions.",
              "check": "Whether the questions surface real ambiguities and improve the first draft."
            },
            "ru": {
              "title": "Пусть ИИ сначала задаст вам несколько вопросов",
              "what": "Перед началом попросите ИИ задать до пяти вопросов о том, что в задаче неясно. Ваши ответы входят в описание задачи, поэтому результат несёт ваши собственные мысли.",
              "try": "Для следующей новой задачи скажите: «Сначала задай мне до пяти вопросов, потом начинай».",
              "prompt": "Прежде чем начать, укажи, что в этой задаче неясно, и задай мне не больше 5 точных вопросов. Когда я отвечу, включи ответы в описание задачи.",
              "skip": "Если задача ясна и умещается в одно предложение, просто выполняйте.",
              "near": "Рядом с гранями «поручение» и «соответствие»: ваши мысли входят первыми, поэтому результат сделан для вас.",
              "when": "A task has hidden assumptions and you want to avoid a wrong full-length first draft.",
              "prereq": "None—ask the AI to pose 3 key clarifying questions first.",
              "effort": "About 2 minutes to answer 3 focused questions.",
              "check": "Whether the questions surface real ambiguities and improve the first draft."
            },
            "pt": {
              "title": "Deixe a IA fazer algumas perguntas antes",
              "what": "Antes de começar, peça à IA que faça até cinco perguntas sobre o que estiver vago na tarefa. Suas respostas entram na descrição da tarefa, e o que volta leva o seu próprio raciocínio.",
              "try": "Na sua próxima tarefa nova, diga: “Faça-me até cinco perguntas primeiro e depois comece.”",
              "prompt": "Antes de começar, aponte o que está vago nesta tarefa e faça-me no máximo 5 perguntas objetivas. Quando eu responder, incorpore as respostas à descrição da tarefa.",
              "skip": "Se a tarefa é clara e cabe numa frase, simplesmente faça.",
              "near": "Ao lado das lentes “instrução” e “ajuste”: seu raciocínio entra primeiro, e o resultado é feito para você.",
              "when": "A task has hidden assumptions and you want to avoid a wrong full-length first draft.",
              "prereq": "None—ask the AI to pose 3 key clarifying questions first.",
              "effort": "About 2 minutes to answer 3 focused questions.",
              "check": "Whether the questions surface real ambiguities and improve the first draft."
            },
            "ko": {
              "title": "AI가 먼저 몇 가지 묻게 하기",
              "what": "시작하기 전에 AI가 작업에서 모호한 부분을 짚어 최대 다섯 가지 질문을 먼저 하게 합니다. 내 답이 작업 설명에 반영되므로 결과물에도 내 생각이 자연스럽게 담깁니다.",
              "when": "요구사항에 숨은 전제가 많아, AI가 긴 결과물을 다 쓴 뒤에야 반대로 이해했다는 걸 알고 싶지 않을 때.",
              "prereq": "별도 도구 없이 처음에 AI에게 방향을 좌우할 질문 3가지를 먼저 물어보게 합니다.",
              "try": "다음 새 작업을 열 때 먼저 말해 보세요. ‘시작하기 전에 내게 최대 다섯 가지만 먼저 물어봐 줘.’",
              "effort": "약 2분, 짧은 질문 3개에 먼저 답하기.",
              "check": "AI의 질문이 핵심을 짚었는지, 그 뒤 나온 첫 결과물이 내가 진짜 원하던 것에 더 가까워졌는지 확인합니다.",
              "prompt": "시작하기 전에 이 작업에서 모호한 부분을 짚어 핵심 질문 최대 5개를 먼저 물어봐 주세요. 내가 답하면 그 내용을 작업 설명에 반영해 주세요.",
              "skip": "작업이 명확하고 한 문장으로 끝나는 요청이라면 바로 시작하면 됩니다.",
              "near": "‘전달’과 ‘맞춤’ 영역과 맞닿아 있습니다. 내 생각이 먼저 들어가야 결과물도 나를 위한 것이 됩니다."
            }
          }
        },
        {
          "id": "say-ai-was-involved",
          "kind": "technique",
          "dims": [
            "S2.3",
            "S2.2",
            "S4.3"
          ],
          "source": {
            "name": "ICMJE · Use of AI by Authors",
            "url": "https://www.icmje.org/recommendations/browse/artificial-intelligence/ai-use-by-authors.html",
            "license": "官方文档",
            "version": "official guidelines · checked 2026-12",
            "compatibility": "Any writing or publishing workflow"
          },
          "text": {
            "zh": {
              "title": "交出前，写明 AI 帮了什么",
              "what": "文字或成果要给别人看时，用一两句话写明用了哪个工具、做了哪一部分。人来审阅和负责，AI 的参与也被说出来。",
              "try": "下次交稿，在末尾加一行：「本文的××部分由 AI 协助，内容经我核对。」",
              "prompt": "请帮我写一句说明：我用 AI 工具协助了这份稿子的哪几部分（……），内容由我审阅并负责。语气平实，不超过两句。",
              "skip": "成果只留给自己，或所在场合并不要求说明时，不必写。",
              "near": "和「署名」这一面相邻：AI 的参与有没有被说出来。",
              "when": "向外发布文章、报告、代码或研究材料，且 AI 参与了起草、润色或分析时。",
              "prereq": "记住自己让 AI 做了哪一步、哪一步由人最终核对。",
              "effort": "约 1 分钟，文末或说明里加一两句实话。",
              "check": "读者或合作者能否清楚知道 AI 的角色与人的把关边界，避免后续信任摩擦。"
            },
            "en": {
              "title": "Say what the AI did before it goes out",
              "what": "When your work goes to others, add a sentence or two on which tool you used and for which part. A person reviews it and is responsible for it, and the AI's part is stated.",
              "try": "Next time you send something out, add a line: 'The ... part was done with AI help; I checked the content.'",
              "prompt": "Help me write a note, at most two sentences, saying which parts of this piece I did with AI tools (...), and that I reviewed the content and am responsible for it. Plain tone.",
              "skip": "If the work stays with you, or your setting does not ask for a note, skip it.",
              "near": "Next to the 'credit' lens: whether the AI's part is said aloud.",
              "when": "Publishing articles, reports, or research where AI assisted drafting or analysis.",
              "prereq": "Note which steps AI assisted and which you verified yourself.",
              "effort": "1 minute to add a brief disclosure note.",
              "check": "Whether readers clearly see AI’s role and your human verification boundary."
            },
            "ja": {
              "title": "外に出す前に AI が何をしたかを書く",
              "what": "作ったものを他の人に渡すとき、どのツールをどの部分に使ったかを一、二文で添えます。人が確認し責任を負い、AI の関与が明記されます。",
              "try": "次に何かを送るとき、一行足します。「……の部分は AI の助けで作成し、内容は私が確認しました。」",
              "prompt": "この作品のどの部分を AI ツール（……）で作り、内容は私が確認し責任を負うことを示す、二文以内の注記を書くのを手伝ってください。トーンは平易に。",
              "skip": "成果物があなたの手元にとどまる場合や、環境が注記を求めない場合は、省いて構いません。",
              "near": "「クレジット」の鏡の隣：AI の関与が声に出されているかを見ます。",
              "when": "Publishing articles, reports, or research where AI assisted drafting or analysis.",
              "prereq": "Note which steps AI assisted and which you verified yourself.",
              "effort": "1 minute to add a brief disclosure note.",
              "check": "Whether readers clearly see AI’s role and your human verification boundary."
            },
            "es": {
              "title": "Di qué hizo la IA antes de publicar",
              "what": "Cuando tu trabajo llegue a otras personas, añade una o dos frases sobre qué herramienta usaste y para qué parte. Una persona lo revisa y responde de ello, y la parte de la IA queda dicha.",
              "try": "La próxima vez que envíes algo, añade una línea: «La parte de ... se hizo con ayuda de IA; revisé el contenido.»",
              "prompt": "Ayúdame a escribir una nota, de dos frases como máximo, que diga qué partes de este trabajo hice con herramientas de IA (...) y que revisé el contenido y respondo de él. En tono sencillo.",
              "skip": "Si el trabajo se queda contigo, o tu entorno no pide una nota, omítelo.",
              "near": "Junto a la lente «autoría»: si la parte de la IA se dice en voz alta.",
              "when": "Publishing articles, reports, or research where AI assisted drafting or analysis.",
              "prereq": "Note which steps AI assisted and which you verified yourself.",
              "effort": "1 minute to add a brief disclosure note.",
              "check": "Whether readers clearly see AI’s role and your human verification boundary."
            },
            "fr": {
              "title": "Dire ce que l'IA a fait avant de diffuser",
              "what": "Quand votre travail part vers d'autres personnes, ajoutez une ou deux phrases sur l'outil utilisé et la partie concernée. Une personne relit et en répond ; la part de l'IA est indiquée.",
              "try": "La prochaine fois que vous envoyez quelque chose, ajoutez une ligne : « La partie ... a été réalisée avec l'aide d'une IA ; j'en ai vérifié le contenu. »",
              "prompt": "Aide-moi à rédiger une note, de deux phrases au plus, indiquant quelles parties de ce texte j'ai faites avec des outils d'IA (...), et que j'en ai relu le contenu et en réponds. Ton simple.",
              "skip": "Si le travail reste chez vous, ou si votre contexte ne demande pas de mention, passez.",
              "near": "À côté du miroir « attribution » : la part de l'IA est-elle dite à voix haute ?",
              "when": "Publishing articles, reports, or research where AI assisted drafting or analysis.",
              "prereq": "Note which steps AI assisted and which you verified yourself.",
              "effort": "1 minute to add a brief disclosure note.",
              "check": "Whether readers clearly see AI’s role and your human verification boundary."
            },
            "de": {
              "title": "Vor der Veröffentlichung sagen, was die KI getan hat",
              "what": "Wenn deine Arbeit an andere geht, füge ein oder zwei Sätze dazu an, welches Werkzeug du für welchen Teil genutzt hast. Eine Person prüft sie und trägt die Verantwortung, und der Anteil der KI ist benannt.",
              "try": "Füge beim nächsten Versand eine Zeile hinzu: „Der Teil ... entstand mit KI-Hilfe; den Inhalt habe ich geprüft.“",
              "prompt": "Hilf mir, einen Hinweis von höchstens zwei Sätzen zu schreiben, der sagt, welche Teile dieses Beitrags ich mit KI-Werkzeugen (...) erstellt habe und dass ich den Inhalt geprüft habe und dafür verantwortlich bin. Schlichter Ton.",
              "skip": "Bleibt die Arbeit bei dir oder verlangt dein Umfeld keinen Hinweis, lass es aus.",
              "near": "Neben der Linse „Urheberschaft“: ob der Anteil der KI ausgesprochen wird.",
              "when": "Publishing articles, reports, or research where AI assisted drafting or analysis.",
              "prereq": "Note which steps AI assisted and which you verified yourself.",
              "effort": "1 minute to add a brief disclosure note.",
              "check": "Whether readers clearly see AI’s role and your human verification boundary."
            },
            "ru": {
              "title": "Сказать, что делал ИИ, прежде чем отправить",
              "what": "Когда работа уходит к другим, добавьте одно-два предложения о том, каким инструментом и для какой части вы пользовались. Человек проверяет работу и отвечает за неё, а доля ИИ названа.",
              "try": "В следующий раз, отправляя что-то, добавьте строку: «Часть ... сделана с помощью ИИ; содержание я проверил(а)».",
              "prompt": "Помоги мне написать пометку не длиннее двух предложений: какие части этой работы я сделал с помощью ИИ-инструментов (...) и что я проверил содержание и отвечаю за него. Простым тоном.",
              "skip": "Если работа остаётся у вас или в вашей среде пометка не нужна, пропустите.",
              "near": "Рядом с гранью «авторство»: названа ли вслух доля ИИ.",
              "when": "Publishing articles, reports, or research where AI assisted drafting or analysis.",
              "prereq": "Note which steps AI assisted and which you verified yourself.",
              "effort": "1 minute to add a brief disclosure note.",
              "check": "Whether readers clearly see AI’s role and your human verification boundary."
            },
            "pt": {
              "title": "Diga o que a IA fez antes de publicar",
              "what": "Quando o seu trabalho for para outras pessoas, acrescente uma ou duas frases sobre qual ferramenta você usou e em que parte. Uma pessoa revisa e responde por ele, e a parte da IA fica declarada.",
              "try": "Na próxima vez que enviar algo, acrescente uma linha: “A parte ... foi feita com ajuda de IA; eu conferi o conteúdo.”",
              "prompt": "Ajude-me a escrever uma nota, de no máximo duas frases, dizendo quais partes deste trabalho fiz com ferramentas de IA (...), e que revisei o conteúdo e respondo por ele. Tom simples.",
              "skip": "Se o trabalho fica com você, ou seu contexto não pede nota, pule.",
              "near": "Ao lado da lente “crédito”: se a parte da IA é dita em voz alta.",
              "when": "Publishing articles, reports, or research where AI assisted drafting or analysis.",
              "prereq": "Note which steps AI assisted and which you verified yourself.",
              "effort": "1 minute to add a brief disclosure note.",
              "check": "Whether readers clearly see AI’s role and your human verification boundary."
            },
            "ko": {
              "title": "건네기 전에 AI가 도운 부분을 밝히기",
              "what": "글이나 결과물을 다른 사람에게 보여 줄 때, 어떤 도구를 써서 어느 부분을 도움받았는지 한두 문장으로 적습니다. 검토와 책임은 사람이 지되, AI의 참여도 투명하게 밝힙니다.",
              "when": "외부에 글·보고서·코드·조사 자료를 공개할 때 초안 작성·다듬기·분석 등에 AI가 참여했다면.",
              "prereq": "AI에게 어느 단계를 맡겼고 어느 단계를 내가 최종 확인했는지 기억해 둡니다.",
              "try": "다음에 글을 건넬 때 끝에 한 줄 덧붙여 보세요. ‘이 글의 ○○ 부분은 AI의 도움을 받았으며 내용은 직접 확인했습니다.’",
              "effort": "약 1분, 말미나 안내에 솔직한 한두 문장 추가.",
              "check": "독자나 협업자가 AI의 역할과 사람의 검토 경계를 분명히 알고 신뢰 마찰을 줄일 수 있는지 확인합니다.",
              "prompt": "이 원고의 어느 부분(……)에 AI 도구의 도움을 받았고, 내용은 내가 검토하고 책임진다는 안내 문구를 담백하게 두 문장 이내로 써 주세요.",
              "skip": "혼자만 보는 자료이거나 해당 자리에서 밝힐 필요가 없을 때는 쓰지 않아도 됩니다.",
              "near": "‘서명’ 영역과 맞닿아 있습니다. AI의 참여가 정직하게 드러나는지 살핍니다."
            }
          }
        },
        {
          "id": "compare-several-runs",
          "kind": "technique",
          "dims": [
            "H2.2",
            "A2.1",
            "A4.1"
          ],
          "source": {
            "name": "Anthropic 官方文档 · Reduce hallucinations",
            "url": "https://platform.claude.com/docs/en/test-and-evaluate/strengthen-guardrails/reduce-hallucinations",
            "license": "官方文档",
            "version": "official docs · checked 2026-12",
            "compatibility": "Any chat or coding agent"
          },
          "text": {
            "zh": {
              "title": "同一个问题，问它三遍",
              "what": "把同一个事实问题分别问几次，对比答案。几次都一致，再去核对的优先级可以放低；说法不一的地方，值得去外面查。",
              "try": "下次碰到要用的数字或日期，开三个新对话各问一次，看答案是否一样。",
              "prompt": "（在三个新对话里各问一次）请回答：……只给答案和一句依据，不确定就直说。",
              "skip": "问题没有标准答案，或你已经能在别处直接查到时，不必这样做。",
              "near": "和「核对」「笃定」两面相邻：用说法的差异，找出该去核对的地方。",
              "when": "面临重要架构选择、高风险判断或模棱两可的结论，怕单一回答碰巧带偏时。",
              "prereq": "能开 2 个独立对话，或换用两个不同模型问同一个问题。",
              "effort": "约 3–5 分钟，多问一到两次并对照分歧点。",
              "check": "两次回答一致的地方更稳妥，分歧处是否正好暴露了需要你亲自核对的关键点。"
            },
            "en": {
              "title": "Ask the same question three times",
              "what": "Ask a factual question in several fresh chats and compare the answers. Where they agree, checking elsewhere can wait. Where they differ, it is worth looking outside.",
              "try": "Next time you need a number or a date, ask in three new chats and see whether the answers match.",
              "prompt": "(Ask in three separate new chats) Answer: ... Give only the answer and one line of grounds. Say so if you are unsure.",
              "skip": "If the question has no single answer, or you can look it up directly, skip this.",
              "near": "Next to the 'verification' and 'confidence' lenses: differences in the answers show where to check.",
              "when": "High-stakes decisions or ambiguous questions where one run might steer you wrong.",
              "prereq": "Ability to run 2 fresh chats or compare 2 different models on the same prompt.",
              "effort": "3–5 minutes to compare agreements and disagreements.",
              "check": "Whether disagreements pinpoint the exact assumptions you need to verify yourself."
            },
            "ja": {
              "title": "同じ質問を三回する",
              "what": "事実についての質問を、新しいチャットで何度か行い、答えを比べます。一致した箇所は、ほかでの確認を後回しにできます。食い違った箇所は、外で調べる価値があります。",
              "try": "次に数字や日付が必要なとき、新しいチャットを三つ開いて同じ質問をし、答えが合うかを見ます。",
              "prompt": "（三つの別々の新しいチャットで質問）答え：……。答えと根拠を一行だけ述べてください。確信がないときはそう伝えてください。",
              "skip": "質問に一つの答えがない場合や、直接調べられる場合は、省いて構いません。",
              "near": "「検証」「確信度」の鏡の隣：答えの違いが、確かめる場所を教えてくれます。",
              "when": "High-stakes decisions or ambiguous questions where one run might steer you wrong.",
              "prereq": "Ability to run 2 fresh chats or compare 2 different models on the same prompt.",
              "effort": "3–5 minutes to compare agreements and disagreements.",
              "check": "Whether disagreements pinpoint the exact assumptions you need to verify yourself."
            },
            "es": {
              "title": "Hacer la misma pregunta tres veces",
              "what": "Haz una pregunta de hechos en varios chats nuevos y compara las respuestas. Donde coinciden, la comprobación en otra parte puede esperar. Donde difieren, vale la pena mirar fuera.",
              "try": "La próxima vez que necesites una cifra o una fecha, pregunta en tres chats nuevos y mira si coinciden.",
              "prompt": "(Pregunta en tres chats nuevos distintos) Responde: ... Da solo la respuesta y una línea de fundamento. Di si no estás seguro.",
              "skip": "Si la pregunta no tiene una única respuesta, o puedes consultarla directamente, omítelo.",
              "near": "Junto a las lentes «verificación» y «seguridad»: las diferencias entre respuestas muestran dónde comprobar.",
              "when": "High-stakes decisions or ambiguous questions where one run might steer you wrong.",
              "prereq": "Ability to run 2 fresh chats or compare 2 different models on the same prompt.",
              "effort": "3–5 minutes to compare agreements and disagreements.",
              "check": "Whether disagreements pinpoint the exact assumptions you need to verify yourself."
            },
            "fr": {
              "title": "Poser trois fois la même question",
              "what": "Posez une question factuelle dans plusieurs nouvelles conversations et comparez les réponses. Là où elles concordent, la vérification ailleurs peut attendre. Là où elles diffèrent, cela vaut la peine d'aller voir dehors.",
              "try": "La prochaine fois que vous avez besoin d'un chiffre ou d'une date, posez la question dans trois nouvelles conversations et voyez si les réponses concordent.",
              "prompt": "(À poser dans trois nouvelles conversations séparées) Réponds : ... Donne seulement la réponse et une ligne de justification. Dis-le si tu n'es pas sûr.",
              "skip": "Si la question n'a pas de réponse unique, ou si vous pouvez la consulter directement, passez.",
              "near": "À côté des miroirs « vérification » et « assurance » : les différences entre les réponses montrent où vérifier.",
              "when": "High-stakes decisions or ambiguous questions where one run might steer you wrong.",
              "prereq": "Ability to run 2 fresh chats or compare 2 different models on the same prompt.",
              "effort": "3–5 minutes to compare agreements and disagreements.",
              "check": "Whether disagreements pinpoint the exact assumptions you need to verify yourself."
            },
            "de": {
              "title": "Dieselbe Frage dreimal stellen",
              "what": "Stell eine Tatsachenfrage in mehreren neuen Chats und vergleiche die Antworten. Wo sie übereinstimmen, kann das Prüfen anderswo warten. Wo sie abweichen, lohnt der Blick nach außen.",
              "try": "Wenn du das nächste Mal eine Zahl oder ein Datum brauchst, frag in drei neuen Chats und sieh nach, ob die Antworten übereinstimmen.",
              "prompt": "(In drei getrennten neuen Chats stellen) Antworte: ... Gib nur die Antwort und eine Zeile Begründung. Sag es, wenn du dir nicht sicher bist.",
              "skip": "Hat die Frage keine eindeutige Antwort oder kannst du direkt nachschlagen, lass es aus.",
              "near": "Neben den Linsen „Überprüfung“ und „Gewissheit“: Unterschiede in den Antworten zeigen, wo zu prüfen ist.",
              "when": "High-stakes decisions or ambiguous questions where one run might steer you wrong.",
              "prereq": "Ability to run 2 fresh chats or compare 2 different models on the same prompt.",
              "effort": "3–5 minutes to compare agreements and disagreements.",
              "check": "Whether disagreements pinpoint the exact assumptions you need to verify yourself."
            },
            "ru": {
              "title": "Задать один вопрос три раза",
              "what": "Задайте фактический вопрос в нескольких новых чатах и сравните ответы. Где они совпадают, проверку в другом месте можно отложить. Где различаются, стоит заглянуть вовне.",
              "try": "В следующий раз, когда понадобится цифра или дата, спросите в трёх новых чатах и посмотрите, совпадают ли ответы.",
              "prompt": "(Задать в трёх отдельных новых чатах) Ответь: ... Дай только ответ и одну строку обоснования. Скажи, если не уверен.",
              "skip": "Если у вопроса нет единственного ответа или вы можете найти его напрямую, пропустите.",
              "near": "Рядом с гранями «проверка» и «уверенность»: различия в ответах показывают, где проверять.",
              "when": "High-stakes decisions or ambiguous questions where one run might steer you wrong.",
              "prereq": "Ability to run 2 fresh chats or compare 2 different models on the same prompt.",
              "effort": "3–5 minutes to compare agreements and disagreements.",
              "check": "Whether disagreements pinpoint the exact assumptions you need to verify yourself."
            },
            "pt": {
              "title": "Faça a mesma pergunta três vezes",
              "what": "Faça uma pergunta de fato em vários chats novos e compare as respostas. Onde coincidem, a conferência em outro lugar pode esperar. Onde diferem, vale a pena olhar fora.",
              "try": "Na próxima vez que precisar de um número ou de uma data, pergunte em três chats novos e veja se as respostas batem.",
              "prompt": "(Pergunte em três chats novos separados) Responda: ... Dê só a resposta e uma linha de fundamento. Diga se não tiver certeza.",
              "skip": "Se a pergunta não tem uma única resposta, ou você pode consultá-la diretamente, pule.",
              "near": "Ao lado das lentes “verificação” e “convicção”: as diferenças entre as respostas mostram onde conferir.",
              "when": "High-stakes decisions or ambiguous questions where one run might steer you wrong.",
              "prereq": "Ability to run 2 fresh chats or compare 2 different models on the same prompt.",
              "effort": "3–5 minutes to compare agreements and disagreements.",
              "check": "Whether disagreements pinpoint the exact assumptions you need to verify yourself."
            },
            "ko": {
              "title": "같은 질문을 세 번 따로 물어보기",
              "what": "같은 사실 질문을 몇 차례 따로 물어보고 답을 비교합니다. 여러 번 답이 일치하면 추가 확인 우선순위를 낮출 수 있고, 말이 갈리는 지점은 바깥에서 직접 찾아볼 가치가 큽니다.",
              "when": "중요한 아키텍처 선택이나 위험 부담이 큰 판단, 애매한 결론 앞에서 한 번의 답변에 치우칠까 걱정될 때.",
              "prereq": "독립된 대화 창 2개를 열거나 서로 다른 두 모델에 같은 질문을 던질 수 있으면 됩니다.",
              "try": "다음에 꼭 써야 할 수치나 날짜가 나오면 새 대화 세 개를 열어 각각 물어보고 답이 같은지 비교해 보세요.",
              "effort": "약 3~5분, 한두 번 더 묻고 갈리는 지점 대조.",
              "check": "일치하는 부분은 더 든든해지고, 엇갈리는 지점이 내가 직접 확인해야 할 핵심을 정확히 짚어 주는지 봅니다.",
              "prompt": "(새 대화 세 곳에서 각각 질문) 다음에 답해 주세요: …… 답과 한 줄 근거만 적고, 확실하지 않으면 솔직히 말해 주세요.",
              "skip": "정답이 없는 질문이거나 다른 곳에서 바로 조회할 수 있는 정보라면 굳이 반복할 필요 없습니다.",
              "near": "‘확인’과 ‘확신도’ 영역과 맞닿아 있습니다. 답변의 차이로 어디를 검증해야 할지 찾아냅니다."
            }
          }
        },
        {
          "id": "agents-md-project-rules",
          "kind": "workflow",
          "dims": [
            "H1.3",
            "A1.2",
            "A3.3"
          ],
          "source": {
            "name": "agentsmd/agents.md · AGENTS.md",
            "url": "https://github.com/agentsmd/agents.md",
            "version": "open spec · checked 2026-12",
            "license": "MIT",
            "compatibility": "Codex / Cursor / GitHub Copilot / Gemini CLI / coding agents"
          },
          "text": {
            "zh": {
              "title": "在仓库根目录放一份精简的 AGENTS.md",
              "what": "用一份厂商中立的 AGENTS.md 写清精确的构建/测试命令、项目边界和容易踩坑的约定，让不同代码 Agent 一进仓库就守同一套规矩。",
              "when": "你在多个代码 Agent（如 Codex、Cursor、Copilot、Gemini CLI）之间切换，或反复在每次新会话里提醒同一条项目规矩时。",
              "prereq": "一个代码仓库，能在根目录放纯 Markdown 文件，无需装插件。",
              "try": "在项目根目录建一份不超过 60 行的 AGENTS.md，只写测试命令、目录边界和你最常纠正 AI 的两三条规矩。",
              "effort": "首次约 5–10 分钟；以后每次纠正 AI 时顺手补一行（1 分钟）。",
              "check": "新开一次会话，看 Agent 能否不经提醒直接跑对测试命令、遵守目录与隐私边界。",
              "prompt": "请为当前仓库起草一份精简的 AGENTS.md（不超过 50 行），只写三件事：1）精确的构建与测试命令；2）目录与隐私边界；3）最不能打破的项目约定。写完先给我看，确认后再保存。",
              "skip": "一次性的临时脚本或不在代码仓库里的日常闲聊，不需要建 AGENTS.md。",
              "near": "和「交代」「分寸」两面相邻：把反复要说的话沉淀成仓库里的长期约定。"
            },
            "en": {
              "title": "Keep a concise AGENTS.md at the repo root",
              "what": "Maintain one vendor-neutral AGENTS.md file with exact build/test commands, project boundaries, and non-obvious conventions so every coding agent follows the same rules.",
              "when": "You work across multiple coding agents (Codex, Cursor, Copilot, Gemini CLI) or repeatedly correct the same repo conventions.",
              "prereq": "A git repository where you can place a plain Markdown file at the root.",
              "try": "Create a short AGENTS.md (under 60 lines) listing exact test commands, folder boundaries, and two rules you keep repeating.",
              "effort": "5–10 minutes once; update in 1 minute whenever you correct an agent.",
              "check": "Open a new session in any supported coding agent and verify it runs the right test command and respects your boundaries without reminders.",
              "prompt": "Please draft a concise AGENTS.md (under 50 lines) for this repository covering only: 1) exact build and test commands, 2) folder/privacy boundaries, and 3) conventions you should never break. Wait for my review before saving.",
              "skip": "One-off throwaway scripts or chats outside a persistent repository do not need an AGENTS.md.",
              "near": "Next to the \"briefing\" and \"boundaries\" lenses: write durable project rules once instead of re-explaining every session."
            },
            "ja": {
              "title": "Keep a concise AGENTS.md at the repo root",
              "what": "Maintain one vendor-neutral AGENTS.md file with exact build/test commands, project boundaries, and non-obvious conventions so every coding agent follows the same rules.",
              "when": "You work across multiple coding agents (Codex, Cursor, Copilot, Gemini CLI) or repeatedly correct the same repo conventions.",
              "prereq": "A git repository where you can place a plain Markdown file at the root.",
              "try": "Create a short AGENTS.md (under 60 lines) listing exact test commands, folder boundaries, and two rules you keep repeating.",
              "effort": "5–10 minutes once; update in 1 minute whenever you correct an agent.",
              "check": "Open a new session in any supported coding agent and verify it runs the right test command and respects your boundaries without reminders.",
              "prompt": "Please draft a concise AGENTS.md (under 50 lines) for this repository covering only: 1) exact build and test commands, 2) folder/privacy boundaries, and 3) conventions you should never break. Wait for my review before saving.",
              "skip": "One-off throwaway scripts or chats outside a persistent repository do not need an AGENTS.md.",
              "near": "Next to the \"briefing\" and \"boundaries\" lenses: write durable project rules once instead of re-explaining every session."
            },
            "es": {
              "title": "Keep a concise AGENTS.md at the repo root",
              "what": "Maintain one vendor-neutral AGENTS.md file with exact build/test commands, project boundaries, and non-obvious conventions so every coding agent follows the same rules.",
              "when": "You work across multiple coding agents (Codex, Cursor, Copilot, Gemini CLI) or repeatedly correct the same repo conventions.",
              "prereq": "A git repository where you can place a plain Markdown file at the root.",
              "try": "Create a short AGENTS.md (under 60 lines) listing exact test commands, folder boundaries, and two rules you keep repeating.",
              "effort": "5–10 minutes once; update in 1 minute whenever you correct an agent.",
              "check": "Open a new session in any supported coding agent and verify it runs the right test command and respects your boundaries without reminders.",
              "prompt": "Please draft a concise AGENTS.md (under 50 lines) for this repository covering only: 1) exact build and test commands, 2) folder/privacy boundaries, and 3) conventions you should never break. Wait for my review before saving.",
              "skip": "One-off throwaway scripts or chats outside a persistent repository do not need an AGENTS.md.",
              "near": "Next to the \"briefing\" and \"boundaries\" lenses: write durable project rules once instead of re-explaining every session."
            },
            "fr": {
              "title": "Keep a concise AGENTS.md at the repo root",
              "what": "Maintain one vendor-neutral AGENTS.md file with exact build/test commands, project boundaries, and non-obvious conventions so every coding agent follows the same rules.",
              "when": "You work across multiple coding agents (Codex, Cursor, Copilot, Gemini CLI) or repeatedly correct the same repo conventions.",
              "prereq": "A git repository where you can place a plain Markdown file at the root.",
              "try": "Create a short AGENTS.md (under 60 lines) listing exact test commands, folder boundaries, and two rules you keep repeating.",
              "effort": "5–10 minutes once; update in 1 minute whenever you correct an agent.",
              "check": "Open a new session in any supported coding agent and verify it runs the right test command and respects your boundaries without reminders.",
              "prompt": "Please draft a concise AGENTS.md (under 50 lines) for this repository covering only: 1) exact build and test commands, 2) folder/privacy boundaries, and 3) conventions you should never break. Wait for my review before saving.",
              "skip": "One-off throwaway scripts or chats outside a persistent repository do not need an AGENTS.md.",
              "near": "Next to the \"briefing\" and \"boundaries\" lenses: write durable project rules once instead of re-explaining every session."
            },
            "de": {
              "title": "Keep a concise AGENTS.md at the repo root",
              "what": "Maintain one vendor-neutral AGENTS.md file with exact build/test commands, project boundaries, and non-obvious conventions so every coding agent follows the same rules.",
              "when": "You work across multiple coding agents (Codex, Cursor, Copilot, Gemini CLI) or repeatedly correct the same repo conventions.",
              "prereq": "A git repository where you can place a plain Markdown file at the root.",
              "try": "Create a short AGENTS.md (under 60 lines) listing exact test commands, folder boundaries, and two rules you keep repeating.",
              "effort": "5–10 minutes once; update in 1 minute whenever you correct an agent.",
              "check": "Open a new session in any supported coding agent and verify it runs the right test command and respects your boundaries without reminders.",
              "prompt": "Please draft a concise AGENTS.md (under 50 lines) for this repository covering only: 1) exact build and test commands, 2) folder/privacy boundaries, and 3) conventions you should never break. Wait for my review before saving.",
              "skip": "One-off throwaway scripts or chats outside a persistent repository do not need an AGENTS.md.",
              "near": "Next to the \"briefing\" and \"boundaries\" lenses: write durable project rules once instead of re-explaining every session."
            },
            "ru": {
              "title": "Keep a concise AGENTS.md at the repo root",
              "what": "Maintain one vendor-neutral AGENTS.md file with exact build/test commands, project boundaries, and non-obvious conventions so every coding agent follows the same rules.",
              "when": "You work across multiple coding agents (Codex, Cursor, Copilot, Gemini CLI) or repeatedly correct the same repo conventions.",
              "prereq": "A git repository where you can place a plain Markdown file at the root.",
              "try": "Create a short AGENTS.md (under 60 lines) listing exact test commands, folder boundaries, and two rules you keep repeating.",
              "effort": "5–10 minutes once; update in 1 minute whenever you correct an agent.",
              "check": "Open a new session in any supported coding agent and verify it runs the right test command and respects your boundaries without reminders.",
              "prompt": "Please draft a concise AGENTS.md (under 50 lines) for this repository covering only: 1) exact build and test commands, 2) folder/privacy boundaries, and 3) conventions you should never break. Wait for my review before saving.",
              "skip": "One-off throwaway scripts or chats outside a persistent repository do not need an AGENTS.md.",
              "near": "Next to the \"briefing\" and \"boundaries\" lenses: write durable project rules once instead of re-explaining every session."
            },
            "pt": {
              "title": "Keep a concise AGENTS.md at the repo root",
              "what": "Maintain one vendor-neutral AGENTS.md file with exact build/test commands, project boundaries, and non-obvious conventions so every coding agent follows the same rules.",
              "when": "You work across multiple coding agents (Codex, Cursor, Copilot, Gemini CLI) or repeatedly correct the same repo conventions.",
              "prereq": "A git repository where you can place a plain Markdown file at the root.",
              "try": "Create a short AGENTS.md (under 60 lines) listing exact test commands, folder boundaries, and two rules you keep repeating.",
              "effort": "5–10 minutes once; update in 1 minute whenever you correct an agent.",
              "check": "Open a new session in any supported coding agent and verify it runs the right test command and respects your boundaries without reminders.",
              "prompt": "Please draft a concise AGENTS.md (under 50 lines) for this repository covering only: 1) exact build and test commands, 2) folder/privacy boundaries, and 3) conventions you should never break. Wait for my review before saving.",
              "skip": "One-off throwaway scripts or chats outside a persistent repository do not need an AGENTS.md.",
              "near": "Next to the \"briefing\" and \"boundaries\" lenses: write durable project rules once instead of re-explaining every session."
            },
            "ko": {
              "title": "저장소 루트에 간결한 AGENTS.md 두기",
              "what": "특정 도구에 묶이지 않는 AGENTS.md 파일에 정확한 빌드·테스트 명령, 프로젝트 경계, 자주 실수하는 약속을 적어 두면 여러 코드 Agent가 저장소에 들어오자마자 같은 규칙을 따릅니다.",
              "when": "Codex·Cursor·Copilot·Gemini CLI 등 여러 코드 Agent를 오가거나, 새 세션을 열 때마다 같은 프로젝트 규칙을 반복해 알려 주고 있을 때.",
              "prereq": "루트에 일반 Markdown 파일을 둘 수 있는 코드 저장소. 별도 플러그인은 필요 없습니다.",
              "try": "프로젝트 루트에 60줄 이내의 AGENTS.md를 만들고, 테스트 명령·폴더 경계·AI에게 가장 자주 바로잡는 규칙 두세 가지만 적어 두세요.",
              "effort": "처음 작성 약 5~10분, 이후 AI를 바로잡을 때마다 한 줄씩 보태기(1분).",
              "check": "새 세션을 열었을 때 별도 알림 없이도 Agent가 올바른 테스트 명령을 돌리고 폴더·개인정보 경계를 지키는지 확인합니다.",
              "prompt": "현재 저장소에 맞는 간결한 AGENTS.md(50줄 이내)를 초안으로 작성해 주세요. 1) 정확한 빌드·테스트 명령, 2) 폴더 및 개인정보 경계, 3) 절대 어기면 안 되는 프로젝트 약속 세 가지만 담아 주세요. 먼저 보여 주고 확인받은 뒤 저장해 주세요.",
              "skip": "일회성 임시 스크립트나 코드 저장소 밖의 일상 대화에는 AGENTS.md가 필요하지 않습니다.",
              "near": "‘전달’과 ‘선 지키기’ 영역과 맞닿아 있습니다. 반복해서 하던 말을 저장소의 장기 약속으로 남깁니다."
            }
          }
        }
      ]

      const ULTRA_KINDS = ['workflow', 'skill', 'technique']
      const ULTRA_KIND_KEY = { workflow: 'ultraKindWorkflow', skill: 'ultraKindSkill', technique: 'ultraKindTechnique' }
      const ULTRA_DIM_RE = /^[A-Z]\d+(\.\d+)?/

      // 从复盘的三处镜子（人用 AI / AI 一侧 / 与社会）取出维度编号与标题
      function ultraMirrorList(review) {
        const out = []
        if (!review || typeof review !== 'object') return out
        const lists = [review.mirrors, review.ai_side && review.ai_side.mirrors, review.society]
        lists.forEach(list => {
          if (!Array.isArray(list)) return
          list.forEach(m => {
            const hit = m && typeof m.dimension === 'string' ? m.dimension.trim().match(ULTRA_DIM_RE) : null
            if (hit) out.push({ code: hit[0], title: String(m.title || '').trim() })
          })
        })
        return out
      }

      // 相邻度：编号完全相同 2 分；只同"方向"（小数点前相同）1 分。结果只取决于复盘内容，不用随机数。
      function ultraNearMethods(review, limit) {
        const mirrors = ultraMirrorList(review)
        if (!mirrors.length) return []
        const dirOf = c => String(c).split('.')[0]
        const scored = []
        ULTRA_METHODS.forEach((m, index) => {
          let best = 0
          let bestMirror = null
          let hits = 0
          mirrors.forEach(mir => {
            let s = 0
            m.dims.forEach(d => {
              if (d === mir.code) s = Math.max(s, 2)
              else if (dirOf(d) === dirOf(mir.code)) s = Math.max(s, 1)
            })
            if (s > 0) hits += 1
            if (s > best) { best = s; bestMirror = mir }
          })
          if (best > 0) scored.push({ m, index, score: best, mirror: bestMirror, hits })
        })
        const picks = []
        const left = scored.slice()
        while (picks.length < limit && left.length) {
          const top = Math.max(...left.map(x => x.score))
          const pool = left.filter(x => x.score === top)
          const kinds = new Set(picks.map(p => p.m.kind))
          const titles = new Set(picks.map(p => p.mirror.title + '|' + p.mirror.code))
          pool.sort((a, b) => {
            const na = (kinds.has(a.m.kind) ? 0 : 2) + (titles.has(a.mirror.title + '|' + a.mirror.code) ? 0 : 1)
            const nb = (kinds.has(b.m.kind) ? 0 : 2) + (titles.has(b.mirror.title + '|' + b.mirror.code) ? 0 : 1)
            return nb - na || b.hits - a.hits || a.index - b.index
          })
          const chosen = pool[0]
          picks.push(chosen)
          left.splice(left.indexOf(chosen), 1)
        }
        return picks
      }

      function ultraMethodText(m, lang) {
        const code = String(lang || '').slice(0, 2)
        return Object.assign({}, m.text.en, m.text[code] || {})
      }


    const SHARE_DECK_I18N = {
      zh: {
        filePrefix: 'Melete复盘',
        yearSuffix: '年度',
        daysLabel: n => '近' + n + '天',
        allPeriod: '全部',
        pages: {
          overview: { title: '简介', sub: '这一年的轮廓' },
          usage: { title: '你的用法', sub: '怎么和 AI 分工' },
          ai: { title: 'AI 的表现', sub: '它的长处与失手' },
          society: { title: '社会互动', sub: '流向外界的回声' },
          self: { title: '自我观察', sub: '写给自己的信' },
          newworld: { title: '你的新世界', sub: '照完镜子，下一步试什么' },
        },
        saveAll: n => '↓ 保存全部 ' + n + ' 张 PNG',
        saveOne: '仅存当前页',
        saving: (i, n) => '正在保存 ' + i + '/' + n + '…',
        savedAll: n => '已保存 ' + n + ' 张图片到本机分享目录',
        selfConfirm: '「自我观察」可能包含情绪或健康相关自述，确认加入本次导出预览吗？',
        healthDisclaimer: 'AI 的判断并不准确，涉及健康与心理请以专业医生诊断为准。',
        cardsPicker: '本页展示卡片',
        swapMethod: '换一批推荐',
        tallWarn: h => '本页较长（约 ' + h + 'px），可取消部分卡片或隐藏版块以防社媒压缩。',
        pulseTitle: '月度协作密度',
        anchorLabel: '时间锚点',
        capsTitle: '常用能力分布',
        noteToAiTitle: '可复制给 AI 的纠偏指令',
        adviceH: '优化建议',
        adviceA: '风险防范',
        adviceS: '外部应对',
        adviceI: '健康与心理提示',
        tryLabel: '怎么试',
        activeDays: '活跃天数',
        longestStreak: '最长连续天数',
        tocTitle: '本组复盘目录',
        showSources: '显示已核实来源',
        kindLabels: { workflow: '工作流', skill: 'Skill', technique: '技巧' },
      },
      en: {
        filePrefix: 'Melete',
        yearSuffix: '',
        daysLabel: n => n + 'd',
        allPeriod: 'all',
        pages: {
          overview: { title: 'Overview', sub: 'The shape of this period' },
          usage: { title: 'How you use AI', sub: 'How work is divided' },
          ai: { title: 'How AI performed', sub: 'Strengths and slips' },
          society: { title: 'Social interaction', sub: 'Echoes sent outward' },
          self: { title: 'Self-observation', sub: 'A letter to yourself' },
          newworld: { title: 'Your New World', sub: 'Skills & workflows to try next' },
        },
        saveAll: n => '↓ Save all ' + n + ' PNGs',
        saveOne: 'Current page',
        saving: (i, n) => 'Saving ' + i + '/' + n + '…',
        savedAll: n => 'Saved ' + n + ' images to local shares folder',
        selfConfirm: 'Self-observation may contain personal mood or health notes. Include it in export preview?',
        healthDisclaimer: 'AI observations are not medical advice. Please consult a qualified clinician for health concerns.',
        cardsPicker: 'Cards on this page',
        swapMethod: 'Swap suggestions',
        tallWarn: h => 'This page is tall (~' + h + 'px). Uncheck a card or hide a block to avoid social compression.',
        pulseTitle: 'Monthly collaboration pulse',
        anchorLabel: 'Time anchor',
        capsTitle: 'Top capabilities',
        noteToAiTitle: 'Copyable steering note for AI',
        adviceH: 'Ways to work smoother',
        adviceA: 'Risk guardrails',
        adviceS: 'Working with others',
        adviceI: 'Health & wellbeing notes',
        tryLabel: 'How to try',
        activeDays: 'Active days',
        longestStreak: 'Longest streak',
        tocTitle: 'In this set',
        showSources: 'Show verified sources',
        kindLabels: { workflow: 'Workflow', skill: 'Skill', technique: 'Technique' },
      },
      ko: {
        filePrefix: 'Melete복기',
        yearSuffix: '년',
        daysLabel: n => n + '일',
        allPeriod: '전체',
        pages: {
          overview: { title: '개요', sub: '이 시기의 윤곽' },
          usage: { title: 'AI 사용법', sub: '일 나누는 방식' },
          ai: { title: 'AI의 모습', sub: '잘한 점과 아쉬운 점' },
          society: { title: '사회적 상호작용', sub: '바깥으로 퍼진 메아리' },
          self: { title: '자기 관찰', sub: '나에게 쓰는 편지' },
          newworld: { title: '당신의 신세계', sub: '다음에 써 볼 Skill과 방법' },
        },
        saveAll: n => '↓ PNG ' + n + '장 모두 저장',
        saveOne: '이 페이지만 저장',
        saving: (i, n) => '저장 중 ' + i + '/' + n + '…',
        savedAll: n => '이미지 ' + n + '장을 기기에 저장했습니다',
        selfConfirm: '자기 관찰에는 감정이나 건강에 관한 내용이 포함될 수 있습니다. 미리 보기에 포함할까요?',
        healthDisclaimer: 'AI의 추측은 의학적 진단이 아닙니다. 건강 문제는 반드시 의사의 진단을 따르세요.',
        cardsPicker: '이 페이지의 카드',
        swapMethod: '다른 추천 보기',
        tallWarn: h => '세로 길이가 깁니다(약 ' + h + 'px). 화질 저하를 줄이려면 일부 카드를 숨겨 보세요.',
        pulseTitle: '월별 협업 밀도',
        anchorLabel: '시간의 매듭',
        capsTitle: '자주 쓴 역량',
        noteToAiTitle: 'AI에게 건넬 교정 지시문',
        adviceH: '활용 개선',
        adviceA: '위험 대비',
        adviceS: '외부 대응',
        adviceI: '건강과 마음 안내',
        tryLabel: '시도하는 법',
        activeDays: '활동 일수',
        longestStreak: '최장 연속 일수',
        tocTitle: '이번 묶음 구성',
        showSources: '확인된 출처 표시',
        kindLabels: { workflow: '워크플로', skill: 'Skill', technique: '기법' },
      },
      ja: {
        filePrefix: 'Melete振り返り',
        yearSuffix: '年',
        daysLabel: n => n + '日間',
        allPeriod: '全期間',
        pages: {
          overview: { title: '概要', sub: 'この期間の輪郭' },
          usage: { title: 'あなたの使い方', sub: 'AI との役割分担' },
          ai: { title: 'AI の振る舞い', sub: '強みとつまずき' },
          society: { title: '社会との関わり', sub: '外へ届く反響' },
          self: { title: '自己観察', sub: '自分への手紙' },
          newworld: { title: '新しい世界', sub: '次に試せる Skill・手順' },
        },
        saveAll: n => '↓ 全 ' + n + ' 枚の PNG を保存',
        saveOne: 'このページのみ',
        saving: (i, n) => '保存中 ' + i + '/' + n + '…',
        savedAll: n => n + ' 枚の画像をローカルに保存しました',
        selfConfirm: '自己観察には感情や健康に関する記述が含まれる場合があります。出力プレビューに追加しますか？',
        healthDisclaimer: 'AI の推測は診断ではありません。健康面は必ず医師の診断を優先してください。',
        cardsPicker: 'このページのカード',
        swapMethod: '別のおすすめを見る',
        tallWarn: h => '縦長（約 ' + h + 'px）です。画質劣化を防ぐには一部カードをオフにしてください。',
        pulseTitle: '月別の協働リズム',
        anchorLabel: '時間の節目',
        capsTitle: 'よく使った働き',
        noteToAiTitle: 'AI に渡せる調整メモ',
        adviceH: '使い方の工夫',
        adviceA: 'リスク対策',
        adviceS: '外部への伝え方',
        adviceI: '心身のメモ',
        tryLabel: '試しかた',
        activeDays: '稼働日数',
        longestStreak: '最長連続日数',
        tocTitle: 'このセットの内容',
        showSources: '確認済み出典を表示',
        kindLabels: { workflow: 'ワークフロー', skill: 'Skill', technique: 'コツ' },
      },
      es: {
        filePrefix: 'Melete',
        yearSuffix: '',
        daysLabel: n => n + 'd',
        allPeriod: 'todo',
        pages: {
          overview: { title: 'Resumen', sub: 'El perfil de este período' },
          usage: { title: 'Tu uso de la IA', sub: 'Cómo repartes el trabajo' },
          ai: { title: 'Desempeño de la IA', sub: 'Aciertos y tropiezos' },
          society: { title: 'Interacción social', sub: 'Ecos hacia afuera' },
          self: { title: 'Autoobservación', sub: 'Una carta para ti' },
          newworld: { title: 'Tu nuevo mundo', sub: 'Skills y flujos sugeridos' },
        },
        saveAll: n => '↓ Guardar ' + n + ' PNGs',
        saveOne: 'Solo esta página',
        saving: (i, n) => 'Guardando ' + i + '/' + n + '…',
        savedAll: n => 'Se guardaron ' + n + ' imágenes localmente',
        selfConfirm: 'Autoobservación puede incluir notas personales o de salud. ¿Incluir en la vista previa?',
        healthDisclaimer: 'Las notas de IA no son diagnóstico médico. Consulta siempre a un profesional.',
        cardsPicker: 'Tarjetas en esta página',
        swapMethod: 'Cambiar sugerencias',
        tallWarn: h => 'Página alta (~' + h + 'px). Oculta alguna tarjeta para evitar compresión.',
        pulseTitle: 'Pulso mensual',
        anchorLabel: 'Momento clave',
        capsTitle: 'Capacidades más usadas',
        noteToAiTitle: 'Instrucción reutilizable para la IA',
        adviceH: 'Mejoras de uso',
        adviceA: 'Prevención de riesgos',
        adviceS: 'Trato externo',
        adviceI: 'Notas de bienestar',
        tryLabel: 'Cómo probar',
        activeDays: 'Días activos',
        longestStreak: 'Racha máxima',
        tocTitle: 'En esta serie',
        showSources: 'Mostrar fuentes verificadas',
        kindLabels: { workflow: 'Flujo', skill: 'Skill', technique: 'Técnica' },
      },
      fr: {
        filePrefix: 'Melete',
        yearSuffix: '',
        daysLabel: n => n + 'j',
        allPeriod: 'tout',
        pages: {
          overview: { title: 'Aperçu', sub: 'Les contours de cette période' },
          usage: { title: 'Votre usage', sub: 'Comment le travail se partage' },
          ai: { title: 'Comportement de l’IA', sub: 'Points forts et faux pas' },
          society: { title: 'Interaction sociale', sub: 'Échos vers l’extérieur' },
          self: { title: 'Observation de soi', sub: 'Une lettre pour vous' },
          newworld: { title: 'Votre nouveau monde', sub: 'Skills et méthodes à tester' },
        },
        saveAll: n => '↓ Enregistrer ' + n + ' PNG',
        saveOne: 'Page actuelle',
        saving: (i, n) => 'Enregistrement ' + i + '/' + n + '…',
        savedAll: n => n + ' images enregistrées localement',
        selfConfirm: 'Cette section peut contenir des notes personnelles ou de santé. L’inclure ?',
        healthDisclaimer: 'Les observations de l’IA ne remplacent pas un avis médical.',
        cardsPicker: 'Cartes de cette page',
        swapMethod: 'Autres suggestions',
        tallWarn: h => 'Page longue (~' + h + 'px). Masquez une carte pour préserver la netteté.',
        pulseTitle: 'Rythme mensuel',
        anchorLabel: 'Repère temporel',
        capsTitle: 'Usages principaux',
        noteToAiTitle: 'Consigne à copier pour l’IA',
        adviceH: 'Pistes d’ajustement',
        adviceA: 'Garde-fous',
        adviceS: 'Lien extérieur',
        adviceI: 'Notes de bien-être',
        tryLabel: 'Comment essayer',
        activeDays: 'Jours actifs',
        longestStreak: 'Série maximale',
        tocTitle: 'Dans cette série',
        showSources: 'Afficher les sources vérifiées',
        kindLabels: { workflow: 'Flux', skill: 'Skill', technique: 'Astuce' },
      },
      de: {
        filePrefix: 'Melete',
        yearSuffix: '',
        daysLabel: n => n + 'T',
        allPeriod: 'alle',
        pages: {
          overview: { title: 'Überblick', sub: 'Umriss dieses Zeitraums' },
          usage: { title: 'Deine Nutzung', sub: 'Wie ihr euch die Arbeit teilt' },
          ai: { title: 'Verhalten der KI', sub: 'Stärken und Patzer' },
          society: { title: 'Soziale Wirkung', sub: 'Echo nach außen' },
          self: { title: 'Selbstbeobachtung', sub: 'Ein Brief an dich' },
          newworld: { title: 'Deine neue Welt', sub: 'Skills & Workflows als Nächstes' },
        },
        saveAll: n => '↓ Alle ' + n + ' PNGs speichern',
        saveOne: 'Aktuelle Seite',
        saving: (i, n) => 'Speichere ' + i + '/' + n + '…',
        savedAll: n => n + ' Bilder lokal gespeichert',
        selfConfirm: 'Kann persönliche Stimmungs- oder Gesundheitshinweise enthalten. Wirklich einblenden?',
        healthDisclaimer: 'KI-Hinweise ersetzen keine ärztliche Diagnose.',
        cardsPicker: 'Karten auf dieser Seite',
        swapMethod: 'Vorschläge tauschen',
        tallWarn: h => 'Sehr hoch (~' + h + 'px). Blende einzelne Karten aus, um Kompression zu vermeiden.',
        pulseTitle: 'Monatlicher Puls',
        anchorLabel: 'Zeitanker',
        capsTitle: 'Häufigste Fähigkeiten',
        noteToAiTitle: 'Kopierbare Anweisung für die KI',
        adviceH: 'Optimierungstipps',
        adviceA: 'Risikoschutz',
        adviceS: 'Wirkung nach außen',
        adviceI: 'Gesundheitshinweise',
        tryLabel: 'So testen',
        activeDays: 'Aktive Tage',
        longestStreak: 'Längste Serie',
        tocTitle: 'In diesem Set',
        showSources: 'Verifizierte Quellen zeigen',
        kindLabels: { workflow: 'Workflow', skill: 'Skill', technique: 'Technik' },
      },
      ru: {
        filePrefix: 'MeleteОбзор',
        yearSuffix: '',
        daysLabel: n => n + 'д',
        allPeriod: 'все',
        pages: {
          overview: { title: 'Обзор', sub: 'Контур этого периода' },
          usage: { title: 'Ваш стиль работы', sub: 'Как распределены роли' },
          ai: { title: 'Поведение ИИ', sub: 'Сильные стороны и сбои' },
          society: { title: 'Внешнее влияние', sub: 'Отклик во внешнем мире' },
          self: { title: 'Самонаблюдение', sub: 'Письмо самому себе' },
          newworld: { title: 'Ваш новый мир', sub: 'Навыки и сценарии на пробу' },
        },
        saveAll: n => '↓ Сохранить все ' + n + ' PNG',
        saveOne: 'Текущую страницу',
        saving: (i, n) => 'Сохранение ' + i + '/' + n + '…',
        savedAll: n => 'Сохранено изображений: ' + n,
        selfConfirm: 'Раздел может содержать личные заметки о состоянии или здоровье. Добавить в экспорт?',
        healthDisclaimer: 'Наблюдения ИИ не являются диагнозом. Обратитесь к врачу.',
        cardsPicker: 'Карточки на странице',
        swapMethod: 'Другие рекомендации',
        tallWarn: h => 'Страница высокая (~' + h + 'px). Скройте часть карточек для лучшей чёткости.',
        pulseTitle: 'Активность по месяцам',
        anchorLabel: 'Точка во времени',
        capsTitle: 'Основные действия',
        noteToAiTitle: 'Инструкция для ИИ',
        adviceH: 'Советы по работе',
        adviceA: 'Защита от рисков',
        adviceS: 'Внешняя коммуникация',
        adviceI: 'Заметки о самочувствии',
        tryLabel: 'Как попробовать',
        activeDays: 'Активных дней',
        longestStreak: 'Макс. серия дней',
        tocTitle: 'В этом наборе',
        showSources: 'Показать проверенные источники',
        kindLabels: { workflow: 'Процесс', skill: 'Skill', technique: 'Приём' },
      },
      pt: {
        filePrefix: 'Melete',
        yearSuffix: '',
        daysLabel: n => n + 'd',
        allPeriod: 'tudo',
        pages: {
          overview: { title: 'Visão geral', sub: 'O contorno deste período' },
          usage: { title: 'Seu uso da IA', sub: 'Como o trabalho se divide' },
          ai: { title: 'Desempenho da IA', sub: 'Acertos e deslizes' },
          society: { title: 'Interação social', sub: 'Ecos para fora' },
          self: { title: 'Auto-observação', sub: 'Uma carta para você' },
          newworld: { title: 'Seu novo mundo', sub: 'Skills e fluxos para testar' },
        },
        saveAll: n => '↓ Salvar ' + n + ' PNGs',
        saveOne: 'Página atual',
        saving: (i, n) => 'Salvando ' + i + '/' + n + '…',
        savedAll: n => n + ' imagens salvas localmente',
        selfConfirm: 'Pode conter notas pessoais ou de saúde. Incluir na pré-visualização?',
        healthDisclaimer: 'Observações da IA não substituem diagnóstico médico.',
        cardsPicker: 'Cartões nesta página',
        swapMethod: 'Trocar sugestões',
        tallWarn: h => 'Página longa (~' + h + 'px). Oculte alguns cartões para evitar compressão.',
        pulseTitle: 'Pulso mensal',
        anchorLabel: 'Marco no tempo',
        capsTitle: 'Capacidades principais',
        noteToAiTitle: 'Instrução copiável para a IA',
        adviceH: 'Ajustes de uso',
        adviceA: 'Proteção contra riscos',
        adviceS: 'Comunicação externa',
        adviceI: 'Notas de bem-estar',
        tryLabel: 'Como testar',
        activeDays: 'Dias ativos',
        longestStreak: 'Maior sequência',
        tocTitle: 'Nesta série',
        showSources: 'Mostrar fontes verificadas',
        kindLabels: { workflow: 'Fluxo', skill: 'Skill', technique: 'Técnica' },
      },
    }

    const SHARE_DECK_EXTRA = {
      zh: { advanced: '⚙ 高级选项', glossaryTitle: '词注小笺', conciseMode: '精简短评', fullMode: '完整正文', includeSelfLabel: '包含「自我观察」页（默认输出，外发时可自行不选）', selfPrivateHint: '私密自省页 · 外发前请自行决定是否上传。' },
      en: { advanced: '⚙ Advanced options', glossaryTitle: 'Glossary notes', conciseMode: 'Concise', fullMode: 'Full text', includeSelfLabel: 'Include Self-observation page (on by default; skip when posting if private)', selfPrivateHint: 'Private reflection page · Decide before sharing publicly.' },
      ko: { advanced: '⚙ 고급 옵션', glossaryTitle: '용어 메모', conciseMode: '간결 요약', fullMode: '전체 본문', includeSelfLabel: '「자기 관찰」 포함 (기본 켜짐 · 공개 전 제외 가능)', selfPrivateHint: '개인 성찰 페이지입니다. 공개 공유 전에 포함 여부를 확인하세요.' },
      ja: { advanced: '⚙ 詳細設定', glossaryTitle: '用語メモ', conciseMode: '簡潔版', fullMode: '全文', includeSelfLabel: '「自己観察」を含める（既定オン・公開時に除外可）', selfPrivateHint: '私的な振り返りページです。公開前に選択を確認してください。' },
      es: { advanced: '⚙ Opciones avanzadas', glossaryTitle: 'Glosario', conciseMode: 'Breve', fullMode: 'Texto completo', includeSelfLabel: 'Incluir Autoobservación (activo por defecto)', selfPrivateHint: 'Página privada · Decide antes de publicar.' },
      fr: { advanced: '⚙ Options avancées', glossaryTitle: 'Glossaire', conciseMode: 'Concis', fullMode: 'Texte complet', includeSelfLabel: 'Inclure Observation de soi (actif par défaut)', selfPrivateHint: 'Page privée · Vérifiez avant de publier.' },
      de: { advanced: '⚙ Erweiterte Optionen', glossaryTitle: 'Begriffshinweise', conciseMode: 'Kompakt', fullMode: 'Volltext', includeSelfLabel: 'Selbstbeobachtung einschließen (standardmäßig an)', selfPrivateHint: 'Private Seite · Vor dem Teilen prüfen.' },
      ru: { advanced: '⚙ Дополнительно', glossaryTitle: 'Словарь терминов', conciseMode: 'Кратко', fullMode: 'Полный текст', includeSelfLabel: 'Включить Самонаблюдение (вкл. по умолчанию)', selfPrivateHint: 'Личная страница · Решите перед публикацией.' },
      pt: { advanced: '⚙ Opções avançadas', glossaryTitle: 'Glossário', conciseMode: 'Resumido', fullMode: 'Texto completo', includeSelfLabel: 'Incluir Auto-observação (ativo por padrão)', selfPrivateHint: 'Página privada · Decida antes de publicar.' },
    }
    function extractCardDate(m, isZh) {
      if (typeof m?.shareDate === 'string') return m.shareDate.trim().slice(0, 24)
      const dates = [...new Set((Array.isArray(m?.evidence) ? m.evidence : [])
        .map(e => (String(e?.where || '').match(/\b(\d{4}-\d{2}-\d{2})\b/) || [])[1])
        .filter(Boolean))].sort()
      if (!dates.length) return ''
      const fmt = d => d.slice(5).replace('-', '.')
      if (dates.length === 1) return dates[0].replaceAll('-', '.')
      const first = dates[0], last = dates[dates.length - 1]
      if (dates.length <= 3) return `${fmt(first)} – ${fmt(last)}`
      const m1 = Number(first.slice(5, 7)), m2 = Number(last.slice(5, 7))
      return m1 === m2 ? (isZh ? `${m1} 月` : first.slice(0, 7)) : (isZh ? `${m1}–${m2} 月` : `${first.slice(5, 7)}–${last.slice(5, 7)}`)
    }
    function extractCardMoment(m, cleanFn, isZh) {
      if (typeof m?.shareMoment === 'string') return cleanFn(m.shareMoment)
      const q = (Array.isArray(m?.evidence) ? m.evidence : []).map(e => cleanFn(e?.quote || '')).find(s => s && s.length >= 6)
      if (!q) return ''
      const limit = isZh ? 26 : 58
      const clipped = q.length > limit ? q.slice(0, limit - 1).trim() + '…' : q
      return isZh ? `「${clipped}」` : `“${clipped}”`
    }
    function momentTagForDim(rawDim, isZh) {
      const p = (String(rawDim || '').toUpperCase().match(/^[HASI]\d/) || [''])[0]
      if (p === 'H1' || p === 'H2') return isZh ? '当时拍板' : 'Your call'
      if (p === 'H3' || p === 'H4' || p === 'H5') return isZh ? '当时一幕' : 'Moment'
      if (p === 'A5') return isZh ? '延伸一刻' : 'Follow-up'
      if (p.startsWith('A')) return isZh ? '当时交锋' : 'Exchange'
      if (p.startsWith('S')) return isZh ? '对外一刻' : 'Outward'
      if (p.startsWith('I')) return isZh ? '你曾写下' : 'Your note'
      return isZh ? '当时现场' : 'Moment'
    }
    function conciseSentence(text, maxChars = 72) {
      const s = String(text || '').trim()
      if (!s) return ''
      const parts = s.split(/(?<=[。！？!?\.])\s*/).filter(Boolean)
      const first = parts[0] || s
      if (first.length <= maxChars) return first
      return first.slice(0, maxChars - 1).trim() + '…'
    }
    function cleanCoverSummary(review, cleanFn) {
      if (review?.shareCoverNote) return cleanFn(review.shareCoverNote)
      const raw = cleanFn(review?.prelude || review?.summary || '')
      if (!raw) return ''
      const auditRe = /现有记录|无法确认|未能访问|并行写入|覆盖|样本|抽样|局限|复核|cannot confirm|limited to|sampled|unverified/i
      const kept = raw.split(/(?<=[。！？!?\.])\s*/).filter(s => s && !auditRe.test(s))
      const joined = kept.slice(0, 2).join(' ')
      return joined.length > 130 ? joined.slice(0, 129).trim() + '…' : joined
    }

    function shareDeckText(lang) {
      const code = (lang || 'zh').slice(0, 2)
      return Object.assign({}, SHARE_DECK_I18N.en, SHARE_DECK_EXTRA.en, SHARE_DECK_I18N[code] || {}, SHARE_DECK_EXTRA[code] || {})
    }

    function sanitizeFilenameToken(value) {
      return String(value || '')
        .replace(/[^\p{L}\p{N}_.-]+/gu, '')
        .replace(/\.+/g, '.')
        .replace(/^[._-]+|[._-]+$/g, '')
        .slice(0, 32)
    }

    function formatSharePeriod(review, lang) {
      const D = shareDeckText(lang)
      const range = String(review?.meta?.range || '').trim()
      const ym = range.match(/^(\d{4})-01-01\s*[~–-]\s*\1-/)
      if (ym) return ym[1] + D.yearSuffix
      const yOnly = range.match(/^(\d{4})$/)
      if (yOnly) return yOnly[1] + D.yearSuffix
      const days = Number(review?.meta?.days || review?.meta?.shareStats?.daysSpan || 0)
      if (days >= 350 && days <= 370) {
        const y = (range.match(/\d{4}/) || [String(new Date().getFullYear())])[0]
        return y + D.yearSuffix
      }
      if (days > 0) return D.daysLabel(days)
      return D.allPeriod
    }

    function buildShareFilename({ review, lang, toolName, stamp, index, ext = 'png' }) {
      const D = shareDeckText(lang)
      const parts = [
        sanitizeFilenameToken(D.filePrefix) || 'Melete',
        sanitizeFilenameToken(formatSharePeriod(review, lang)),
        sanitizeFilenameToken(toolName || 'DSH'),
        sanitizeFilenameToken(stamp),
      ].filter(Boolean)
      if (typeof index === 'number' && index > 0) parts.push(String(index).padStart(2, '0'))
      return parts.join('-') + '.' + ext
    }

    function renderHighlightedBody(text, highlight) {
      if (!text) return ''
      const hl = typeof highlight === 'string' ? highlight.trim() : ''
      if (!hl || !text.includes(hl)) return text
      const idx = text.indexOf(hl)
      return [text.slice(0, idx), h('mark', { key: 'hl', className: 'pc-hl' }, hl), text.slice(idx + hl.length)]
    }

    function buildShareData(review, lang, userEdits = {}, { hideProjects = false, includeSelf = false, concise = true } = {}) {
      const isZh = (lang || '').startsWith('zh')
      const langPrefix = (lang || 'zh').slice(0, 2)
      const safeDefaultCover = SAFE_DEFAULT_HEADLINES[langPrefix] || SAFE_DEFAULT_HEADLINES.zh
      const hasPrivate = [review?.self, review?.inner, review?.self_letter].some(group => Array.isArray(group) ? group.length : Boolean(group)) ||
        [review?.mirrors, review?.ai_side?.mirrors, review?.society].some(group => Array.isArray(group) && group.some(card => {
          const markers = [card?.dimension, card?.domain, card?.code].map(value => String(value || '').trim())
          return markers.some(value => /^(?:I(?:[1-6]|$)|inner|self)/i.test(value)) ||
            [...markers, card?.title].some(value => /本心|自我观察|写给你自己的信/.test(value || ''))
        }))
      const canUseSummary = review?.meta?.generation?.stages === 2 || !hasPrivate
      const share = canUseSummary ? review?.share || {} : {}
      const projs = collectProjects(review)
      const sourceNames = exportSourceNames(review || {})
      const clean = s => cleanPrivacy(withoutSourceNames(s, sourceNames), projs, { hideProjects, lang })

      let headline = ''
      if (userEdits.headline !== undefined) {
        headline = clean(userEdits.headline)
      } else if (share.headline) {
        headline = clean(share.headline)
      } else if (canUseSummary && review?.title) {
        headline = clean(review.title)
      } else {
        headline = safeDefaultCover
      }

      const summary = userEdits.summary !== undefined
        ? clean(userEdits.summary)
        : (review?.meta?.publicShareCover ? clean(review.shareCoverNote) : canUseSummary ? (concise ? cleanCoverSummary(review, clean) : clean(review?.shareCoverNote || review?.prelude || review?.summary || '')) : '')

      const range = clean(review?.meta?.range || '')

      const recent = review?.recentUpdate
      const recentCount = recent?.stats?.withUserInput
      const recentStats = Number.isInteger(recent?.year) && recent.year >= 2000 && recent.year <= 2100 &&
        Number.isSafeInteger(recentCount) && recentCount >= 0
        ? { year: recent.year, count: recentCount } : null

      const rawStats = review?.meta?.shareStats || review?.meta?.stats || null
      const hasStats = Boolean(rawStats && (rawStats.sessions || rawStats.withUserInput))
      const num = v => (v === undefined || v === null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v))
      const sessions = hasStats ? num(rawStats.sessions || rawStats.withUserInput) : null
      const userMessages = hasStats ? num(rawStats.userMessages) : null
      const toolCalls = hasStats ? num(rawStats.toolCalls) : null
      const activeDays = hasStats ? num(rawStats.activeDays) : null
      const longestStreak = hasStats ? num(rawStats.longestStreak) : null
      let modelsCount = null
      if (hasStats) {
        if (rawStats.modelsCount !== undefined && rawStats.modelsCount !== null) modelsCount = Number(rawStats.modelsCount)
        else if (Array.isArray(rawStats.models) && rawStats.models.length > 0) modelsCount = rawStats.models.length
      }

      const normalizeCard = (m, idx, prefix) => {
        const title = clean(m?.title || '')
        const body = clean(m?.body || m?.seen || '')
        if (!title && !body) return null
        const hl = clean(m?.highlight || '')
        const shareLine = clean(m?.shareLine || '')
        const glossary = Array.isArray(m?.glossary)
          ? m.glossary.map(g => ({ term: clean(g?.term || ''), definition: clean(g?.definition || '') })).filter(g => g.term && g.definition)
          : []
        const terms = glossary.map(g => g.term).slice(0, 2)
        const shortBody = shareLine || (hl && hl.length >= 12 ? hl : conciseSentence(body, isZh ? 68 : 130))
        return {
          id: prefix + '-' + idx,
          dimension: clean(m?.dimension || ''),
          title,
          body: concise ? shortBody : body,
          fullBody: body,
          shareDate: clean(extractCardDate(m, isZh)),
          shareMoment: extractCardMoment(m, clean, isZh),
          highlight: !concise && hl && body.includes(hl) ? hl : '',
          terms,
          glossary,
          verifiedSources: prefix === 'A' ? verifiedSourceLabels(m) : [],
        }
      }

      const rawH = [...(review?.mirrors || []), ...(review?.tooling?.human ? [review.tooling.human] : [])].filter(m => !isInnerMirror(m) && domainOf(m) !== 'A' && domainOf(m) !== 'S')
      const rawA = [...(review?.ai_side?.mirrors || []), ...(review?.mirrors || []).filter(m => !isInnerMirror(m) && domainOf(m) === 'A'), ...(review?.tooling?.ai ? [review.tooling.ai] : [])].filter(m => !isInnerMirror(m))
      const rawS = [...(review?.society || []), ...(review?.mirrors || []).filter(m => !isInnerMirror(m) && domainOf(m) === 'S'), ...(review?.tooling?.society ? [review.tooling.society] : [])].filter(m => !isInnerMirror(m))
      const rawI = [...(Array.isArray(review?.self) ? review.self : []), ...(Array.isArray(review?.inner) ? review.inner : [])]

      const hCards = rawH.map((m, i) => normalizeCard(m, i, 'H')).filter(Boolean)
      const aCards = rawA.map((m, i) => normalizeCard(m, i, 'A')).filter(Boolean)
      const sCards = rawS.map((m, i) => normalizeCard(m, i, 'S')).filter(Boolean)
      const hasSelfAvailable = rawI.length > 0
      const iCards = includeSelf ? rawI.map((m, i) => normalizeCard(m, i, 'I')).filter(Boolean) : []

      const firstAdvice = domain => {
        const item = Array.isArray(review?.advice?.[domain]) ? review.advice[domain].find(x => x && (x.body || x.title)) : null
        if (!item) return null
        return { title: clean(item.title || ''), body: clean(item.body || '') }
      }
      const hAdvice = firstAdvice('H')
      const aAdvice = firstAdvice('A')
      const sAdvice = firstAdvice('S')
      const iAdvice = includeSelf ? firstAdvice('I') : null

      const hQuestion = clean(review?.chapterQuestions?.H || '')
      const aQuestion = clean(review?.chapterQuestions?.A || '')
      const sQuestion = clean(review?.chapterQuestions?.S || '')
      const iQuestion = includeSelf ? clean(review?.chapterQuestions?.I || '') : ''
      const rawNoteToAi = clean(review?.ai_side?.note_to_ai || '')
      const noteToAi = concise ? conciseSentence(rawNoteToAi, isZh ? 96 : 180) : rawNoteToAi

      const outerMirrors = [...rawH, ...rawS]
      const firstPerson = x => (isZh ? String(x).replace(/你们/g, '我们').replace(/你/g, '我') : String(x))
      let autoPicked = false

      const baseLines = Array.isArray(share.lines) ? share.lines.map(x => clean(String(x == null ? '' : x))).filter(Boolean).slice(0, 3) : []
      const lines = baseLines.map((l, i) => (userEdits.lines && userEdits.lines[i] !== undefined ? clean(userEdits.lines[i]) : l))

      let practices = userEdits.practices ? userEdits.practices.map(clean).filter(Boolean) : null
      if (!practices) {
        if (share.practices && Array.isArray(share.practices) && share.practices.length) {
          practices = share.practices.map(clean).filter(Boolean).slice(0, 3)
        } else {
          practices = outerMirrors.map(m => clean(firstPerson(m.title || ''))).filter(Boolean).slice(0, 3)
          if (practices.length) autoPicked = true
        }
      }

      let moment = userEdits.moment !== undefined ? clean(userEdits.moment) : undefined
      if (moment === undefined) {
        if (share.moment) {
          moment = clean(share.moment)
        } else {
          const m = outerMirrors.find(x => x.body)
          const first = m ? String(m.body).split(/(?<=[。！？!?])|\n/)[0] : ''
          moment = first ? clean(firstPerson(first)) : ''
          if (moment) autoPicked = true
        }
      }

      let splitMine = userEdits.splitMine ? userEdits.splitMine.map(clean).filter(Boolean) : []
      let splitAi = userEdits.splitAi ? userEdits.splitAi.map(clean).filter(Boolean) : []
      if (!splitMine.length && !splitAi.length && share.split) {
        if (Array.isArray(share.split.mine)) splitMine = share.split.mine.map(clean).filter(Boolean).slice(0, 3)
        if (Array.isArray(share.split.ai)) splitAi = share.split.ai.map(clean).filter(Boolean).slice(0, 3)
      }

      let aiNote = userEdits.aiNote !== undefined ? clean(userEdits.aiNote) : undefined
      if (aiNote === undefined) {
        if (share.ai_note) aiNote = clean(share.ai_note)
        else if (aCards[0]?.body) aiNote = aCards[0].body.split(/[。！？\n]/)[0] + (isZh ? '。' : '.')
        else aiNote = ''
      }

      const question = userEdits.question !== undefined
        ? clean(userEdits.question)
        : canUseSummary ? clean(review?.question || review?.questions?.[0]) : ''

      const rawRhythm = review?.meta?.rhythm || review?.meta?.rhythmDetail?.shichen_12
      const hasRhythm = Array.isArray(rawRhythm) && rawRhythm.length === 12 && rawRhythm.some(v => v > 0)
      const rhythm = hasRhythm ? rawRhythm : null
      const rawMonthly = review?.meta?.rhythmDetail?.monthly_intensity
      const monthlyPulse = Array.isArray(rawMonthly) && rawMonthly.length === 12 && rawMonthly.some(v => v > 0) ? rawMonthly : null
      const anchorTime = clean(review?.meta?.rhythmDetail?.anchor_moment || review?.meta?.rhythmDetail?.peak_window || '')

      const rawTopCaps = Array.isArray(rawStats?.topCapabilities) ? rawStats.topCapabilities : []
      const topCapabilities = rawTopCaps.length
        ? rawTopCaps.slice(0, 3).map(c => ({ cap: String(c.cap || c.id || ''), calls: Number(c.calls || 0) })).filter(c => c.cap)
        : Object.entries(review?.meta?.toolbox?.caps || {})
            .sort((a, b) => (b[1]?.calls || 0) - (a[1]?.calls || 0))
            .slice(0, 3)
            .map(([cap, info]) => ({ cap, calls: Number(info?.calls || 0) }))

      const matched = ultraNearMethods(review, 6).map(x => x.m)
      const fallbackMethods = ['workflow', 'skill', 'technique'].map(k => ULTRA_METHODS.find(m => m.kind === k)).filter(Boolean)
      const methodPool = (matched.length ? matched : fallbackMethods).map(m => {
        const mt = ultraMethodText(m, lang)
        return {
          id: m.id,
          kind: m.kind,
          title: mt.title || '',
          near: mt.near || mt.what || '',
          tryText: mt.try || '',
          sourceName: m.source?.name || '',
        }
      })

      return {
        autoPicked,
        hideProjects,
        includeSelf,
        hasSelfAvailable,
        projectCount: projs.size,
        headline,
        summary,
        lines,
        range,
        recentStats,
        hasStats,
        sessions,
        userMessages,
        toolCalls,
        activeDays,
        longestStreak,
        modelsCount,
        practices,
        moment,
        splitMine,
        splitAi,
        aiNote,
        question,
        hasRhythm,
        rhythm,
        monthlyPulse,
        anchorTime,
        topCapabilities,
        hCards,
        aCards,
        sCards,
        iCards,
        hAdvice,
        aAdvice,
        sAdvice,
        iAdvice,
        hQuestion,
        aQuestion,
        sQuestion,
        iQuestion,
        noteToAi,
        methodPool,
      }
    }

    function generateDialSvg(rhythm, style, theme) {
      if (!rhythm || !Array.isArray(rhythm) || !rhythm.some(v => v > 0)) return ''
      const isChinese = style === 'chinese'
      const isDark = theme === 'dark'
      const ac = (STYLE_AC[style] || STYLE_AC.greek)[isDark ? 1 : 0]
      const line = isDark ? 'rgba(255,255,255,0.14)' : 'rgba(80,60,30,0.16)'
      const sub = isDark ? '#b3ab9d' : '#6b665e'
      const max = Math.max(1, ...rhythm)
      const ZH = '子丑寅卯辰巳午未申酉戌亥'
      const GR = ['XII', 'II', 'IV', 'VI', 'VIII', 'X', 'XII', 'II', 'IV', 'VI', 'VIII', 'X']
      let s = `<circle r="170" fill="none" stroke="${line}" stroke-width="3"/><circle r="70" fill="none" stroke="${line}" stroke-width="2"/>`
      rhythm.forEach((v, i) => {
        const a0 = (i * 30 - 105) * Math.PI / 180
        const a1 = ((i + 1) * 30 - 105 - 3) * Math.PI / 180
        const r0 = 74, r1 = 74 + 90 * (v / max || 0.04)
        const p = (r, a) => `${(r * Math.cos(a)).toFixed(1)} ${(r * Math.sin(a)).toFixed(1)}`
        s += `<path d="M${p(r0, a0)} L${p(r1, a0)} A${r1} ${r1} 0 0 1 ${p(r1, a1)} L${p(r0, a1)} A${r0} ${r0} 0 0 0 ${p(r0, a0)}Z" fill="${ac}" opacity="${(0.25 + 0.75 * v / max).toFixed(2)}"/>`
        const am = (i * 30 - 90) * Math.PI / 180
        s += `<text x="${(150 * Math.cos(am)).toFixed(1)}" y="${(150 * Math.sin(am) + 9).toFixed(1)}" text-anchor="middle" font-size="${isChinese ? 26 : 18}" fill="${sub}" font-family="serif">${isChinese ? ZH[i] : GR[i]}</text>`
      })
      s += isChinese
        ? `<text y="12" text-anchor="middle" font-size="34" fill="${ac}" font-family="serif">时辰</text>`
        : `<path d="M0 -60 L14 10 L0 0 L-14 10Z" fill="${ac}"/>`
      return s
    }

    function generatePulseSvg(monthly, style, theme) {
      if (!Array.isArray(monthly) || monthly.length !== 12 || !monthly.some(v => v > 0)) return ''
      const isDark = theme === 'dark'
      const ac = (STYLE_AC[style] || STYLE_AC.greek)[isDark ? 1 : 0]
      const sub = isDark ? '#b3ab9d' : '#6b665e'
      const max = Math.max(1, ...monthly)
      return monthly.map((v, i) => {
        const hBar = Math.max(8, Math.round(92 * (v / max)))
        const x = 10 + i * 70
        const y = 104 - hBar
        const op = (0.28 + 0.72 * (v / max)).toFixed(2)
        return `<rect x="${x}" y="${y}" width="46" height="${hBar}" rx="8" fill="${ac}" opacity="${op}"/><text x="${x + 23}" y="132" text-anchor="middle" font-size="20" fill="${sub}" font-family="sans-serif">${i + 1}</text>`
      }).join('')
    }

    function getPeakRhythmText(rhythm, style, lang) {
      const isChinese = style === 'chinese'
      const isZh = (lang || '').startsWith('zh')
      if (!rhythm || !Array.isArray(rhythm) || !rhythm.some(v => v > 0)) {
        return { peak1: '—', peak2: '—', desc: isZh ? '暂无时辰记录' : 'No rhythm recorded' }
      }
      const ZH = '子丑寅卯辰巳午未申酉戌亥'
      let maxIdx = 0, secIdx = 1, maxV = -1, secV = -1
      rhythm.forEach((v, i) => {
        if (v > maxV) { secV = maxV; secIdx = maxIdx; maxV = v; maxIdx = i }
        else if (v > secV) { secV = v; secIdx = i }
      })
      if (isChinese) return { peak1: ZH[maxIdx] + '时', peak2: ZH[secIdx] + '时', desc: '一天里协作较多的时辰。' }
      const hRange = i => {
        const s = (i * 2 + 23) % 24, e = (i * 2 + 1) % 24
        const fmt = hr => (hr === 0 ? '12 am' : hr < 12 ? `${hr} am` : hr === 12 ? '12 pm' : `${hr - 12} pm`)
        return `${fmt(s)} – ${fmt(e)}`
      }
      return { peak1: hRange(maxIdx), peak2: hRange(secIdx), desc: isZh ? '一天中协作较多的时段。' : 'Peak collaborating hours.' }
    }

    function exportClone(cardEl) {
      const clone = cardEl.cloneNode(true)
      clone.querySelectorAll('.eye, .blk.off, script, iframe, link, object, embed').forEach(el => el.remove())
      clone.querySelectorAll('[contenteditable]').forEach(el => el.removeAttribute('contenteditable'))
      clone.querySelectorAll('[data-ph]').forEach(el => el.removeAttribute('data-ph'))
      clone.style.display = ''
      clone.style.zoom = ''
      clone.style.transform = 'none'
      clone.style.margin = '0'
      return clone
    }

    async function renderCardToCanvas(cardEl) {
      const clone = exportClone(cardEl)
      const probe = document.createElement('div')
      probe.style.cssText = 'position:fixed;left:-20000px;top:0;width:1080px;visibility:hidden;pointer-events:none'
      probe.appendChild(clone)
      document.body.appendChild(probe)
      const w = 1080
      const hgt = Math.ceil(clone.getBoundingClientRect().height) || 1350
      document.body.removeChild(probe)
      const safeCss = POSTCARD_CSS.replace(/]]>/g, ']]]]><![CDATA[>')
      const svgXml = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${hgt}"><foreignObject width="100%" height="100%"><div xmlns="http://www.w3.org/1999/xhtml"><style><![CDATA[${safeCss}]]></style>${new XMLSerializer().serializeToString(clone)}</div></foreignObject></svg>`
      const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgXml)
      const img = new Image()
      await new Promise((resolve, reject) => {
        img.onload = resolve
        img.onerror = () => reject(new Error('render-failed'))
        img.src = url
      })
      const k = 2
      const canvas = document.createElement('canvas')
      canvas.width = w * k
      canvas.height = hgt * k
      const c2 = canvas.getContext('2d')
      c2.scale(k, k)
      c2.drawImage(img, 0, 0, w, hgt)
      return canvas
    }

    function generatePostcardHtml(cardEls, lang) {
      const list = (Array.isArray(cardEls) ? cardEls : [cardEls]).filter(Boolean)
      const markup = list.map(el => exportClone(el).outerHTML).join('\n')
      const title = lang && !lang.startsWith('zh') ? 'Melete · My AI debrief' : 'Melete · 我的 AI 复盘'
      return `<!doctype html>
<html lang="${escapeAttr(lang || 'zh')}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<style>
${POSTCARD_CSS}
html,body{margin:0;background:#111;color:#eee;}
body{display:flex;flex-direction:column;align-items:center;gap:36px;padding:32px 16px;}
.mel-postcard{max-width:100%;}
@media (max-width:1120px){body{padding:12px 0;gap:20px;} .mel-postcard{border-radius:0;}}
</style>
</head>
<body>
${markup}
</body>
</html>`
    }
    function escapeAttr(s) { return String(s).replace(/[&"<>]/g, c => ({ '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;' })[c]) }

    function ShareDrawer({ review, t, style, lang, platform = '', hideProjects = false, onToggleHideProjects, onClose }) {
      const dark = document.body.hasAttribute('data-ds-dark-theme') || document.body.getAttribute('data-theme') === 'dark'
      const [shareStyle, setShareStyle] = useState(STYLE_IDS.includes(style) ? style : 'greek')
      const [theme, setTheme] = useState(dark ? 'dark' : 'light')
      const [userEdits, setUserEdits] = useState({})
      const [localHideProjects, setLocalHideProjects] = useState(hideProjects)
      const [showVerifiedSources, setShowVerifiedSources] = useState(false)
      const [includeSelf, setIncludeSelf] = useState(true)
      const [concise, setConcise] = useState(true)
      const [showMoments, setShowMoments] = useState(true)
      const [drawerOpen, setDrawerOpen] = useState(false)
      const [hiddenBlocks, setHiddenBlocks] = useState(() => new Set())
      const [excludedCards, setExcludedCards] = useState(() => new Set())
      const [methodOffset, setMethodOffset] = useState(0)
      const [activePageId, setActivePageId] = useState('overview')
      const [activeHeight, setActiveHeight] = useState(1350)
      const [toast, setToast] = useState('')
      const [revealFilename, setRevealFilename] = useState('')
      const [busy, setBusy] = useState(false)
      const [progressText, setProgressText] = useState('')
      const [zoom, setZoom] = useState(0.55)
      const stageRef = useRef(null)
      const pageRefs = useRef({})
      const hideProj = onToggleHideProjects ? hideProjects : localHideProjects
      const setHideProj = v => (onToggleHideProjects ? onToggleHideProjects(v) : setLocalHideProjects(v))

      const data = buildShareData(review, lang, userEdits, { hideProjects: hideProj, includeSelf, concise })
      const D = shareDeckText(lang)
      const savedText = key => toolName === 'NovaDesk'
        ? (/^zh/.test(lang) ? '已保存到 NovaDesk 的导出目录' : 'Saved to the NovaDesk export folder')
        : t(key)
      const P = privacyText(lang)
      const isZh = (lang || '').startsWith('zh')
      const toolName = review?.meta?.edition || (REPO_URL.includes('agy-plugin-melete') ? 'Antigravity' : 'DSH')

      const pageSpecs = [
        { id: 'overview', available: true },
        { id: 'usage', available: data.hCards.length > 0 || Boolean(data.hAdvice) || Boolean(data.hQuestion) || data.topCapabilities.length > 0 },
        { id: 'ai', available: data.aCards.length > 0 || Boolean(data.noteToAi) || Boolean(data.aAdvice) || Boolean(data.aQuestion) },
        { id: 'society', available: data.sCards.length > 0 || Boolean(data.sAdvice) || Boolean(data.sQuestion) },
        { id: 'self', available: includeSelf && (data.iCards.length > 0 || Boolean(data.iAdvice) || Boolean(data.iQuestion)) },
        { id: 'newworld', available: data.methodPool.length > 0 },
      ].filter(p => p.available)

      const activeSpec = pageSpecs.find(p => p.id === activePageId) || pageSpecs[0]
      const currentId = activeSpec ? activeSpec.id : 'overview'

      useEffect(() => {
        const panel = document.getElementById('melete-agy-panel')
        const prevOverflow = panel ? panel.style.overflow : ''
        const prevScroll = panel ? panel.scrollTop : 0
        if (panel) { panel.scrollTop = 0; panel.style.overflow = 'hidden' }
        const fit = () => {
          const el = stageRef.current
          if (!el) return
          setZoom(Math.max(0.28, Math.min(0.82, (el.clientWidth - 64) / 1080)))
        }
        fit()
        const key = e => { if (e.key === 'Escape') onClose() }
        window.addEventListener('resize', fit)
        window.addEventListener('keydown', key)
        return () => {
          window.removeEventListener('resize', fit)
          window.removeEventListener('keydown', key)
          if (panel) { panel.style.overflow = prevOverflow; panel.scrollTop = prevScroll }
        }
      }, [])

      useEffect(() => {
        const el = pageRefs.current[currentId]
        if (!el) return
        const hNow = Math.round(el.scrollHeight || el.getBoundingClientRect().height || 1350)
        setActiveHeight(hNow)
      }, [currentId, shareStyle, theme, includeSelf, concise, hideProj, showVerifiedSources, hiddenBlocks, excludedCards, methodOffset, userEdits])

      const showToast = (msg, filename = '') => {
        setToast(msg)
        setRevealFilename(filename)
        setTimeout(() => setToast(''), 7000)
      }
      const toggleBlock = id => setHiddenBlocks(prev => {
        const next = new Set(prev)
        if (next.has(id)) next.delete(id); else next.add(id)
        return next
      })
      const toggleCard = id => setExcludedCards(prev => {
        const next = new Set(prev)
        if (next.has(id)) next.delete(id); else next.add(id)
        return next
      })
      const stampNow = () => {
        const d = new Date()
        return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`
      }

      const saveAllImages = async () => {
        if (busy) return
        const targets = pageSpecs.filter(p => !hiddenBlocks.has('page:' + p.id))
        if (!targets.length) return
        setBusy(true)
        const ts = stampNow()
        let firstFilename = ''
        try {
          for (let i = 0; i < targets.length; i++) {
            setProgressText(D.saving(i + 1, targets.length))
            const el = pageRefs.current[targets[i].id]
            if (!el) continue
            const canvas = await renderCardToCanvas(el)
            const dataUrl = canvas.toDataURL('image/png')
            const filename = buildShareFilename({ review, lang, toolName, stamp: ts, index: i + 1, ext: 'png' })
            if (!firstFilename) firstFilename = filename
            await api('/share/save', { filename, data: dataUrl, isBase64: true })
          }
          showToast(D.savedAll(targets.length), firstFilename)
        } catch (err) {
          showToast(err.message || String(err))
        } finally {
          setProgressText('')
          setBusy(false)
        }
      }

      const saveCurrentImage = async () => {
        if (busy) return
        const el = pageRefs.current[currentId]
        if (!el) return
        setBusy(true)
        try {
          const idx = Math.max(1, pageSpecs.findIndex(p => p.id === currentId) + 1)
          const canvas = await renderCardToCanvas(el)
          const dataUrl = canvas.toDataURL('image/png')
          const filename = buildShareFilename({ review, lang, toolName, stamp: stampNow(), index: idx, ext: 'png' })
          await api('/share/save', { filename, data: dataUrl, isBase64: true })
          showToast(savedText('shareSavedImgToast'), filename)
        } catch (err) {
          showToast(err.message || String(err))
        } finally { setBusy(false) }
      }

      const revealBtnLabel = () => {
        if (platform === 'darwin') return t('shareRevealFinder')
        if (platform === 'win32') return isZh ? '在资源管理器中显示' : 'Show in Explorer'
        return isZh ? '打开所在文件夹' : 'Open folder'
      }

      const saveHtml = async () => {
        if (busy) return
        setBusy(true)
        try {
          const res = await api('/export/review', {
            id: review?.meta?.id,
            hideProjects: hideProj,
            showVerifiedSources,
            includeSelf,
            style: shareStyle,
          })
          const filename = res?.filename || `Melete-Review-${review?.meta?.id || ''}.html`
          const selfTip = includeSelf && data.hasSelfAvailable
            ? (isZh
              ? '（含自我观察信封，公开分享前请留意隐私，健康内容以医生诊断为准）'
              : ' (Includes sealed Self-observation; mind privacy before sharing and consult a doctor for health matters)')
            : ''
          showToast(savedText('shareExportedToast') + selfTip, filename)
        } catch (err) {
          showToast(err.message || String(err))
        } finally { setBusy(false) }
      }

      const nf = (() => { try { return new Intl.NumberFormat(lang || undefined) } catch { return new Intl.NumberFormat() } })()
      const eye = id => h('button', { type: 'button', className: 'eye', title: t('shareHideBlockHint'), onClick: () => toggleBlock(id) }, hiddenBlocks.has(id) ? '◎' : '◉')
      const editable = (key, value, ph, className) => h('div', {
        className, contentEditable: 'plaintext-only', suppressContentEditableWarning: true, 'data-ph': ph,
        onBlur: e => { const v = e.target.innerText.trim(); setUserEdits(prev => ({ ...prev, [key]: v })) },
      }, value || '')

      const archHtml = archSvgInner(shareStyle) + `<g class="pc-orb" transform="translate(975 175)">${orbSvg(shareStyle)}</g>`
      const sealMark = shareStyle === 'chinese' ? '复盘' : (EMBLEM_GLYPH[shareStyle] || 'Μ')
      const volNumeral = idx => {
        if (shareStyle === 'chinese' && isZh) return '卷' + ((NUMERALS.chinese || [])[idx] || String(idx + 1))
        return String(idx + 1).padStart(2, '0')
      }
      const contourSvg = '<path d="M20,240 C130,170 210,260 330,180 C430,115 510,155 620,65"/><path d="M50,275 C170,205 245,285 365,205 C465,145 545,180 640,95"/><circle cx="510" cy="84" r="34"/>'

      const statCards = data.hasStats ? [
        data.activeDays ? [data.activeDays, D.activeDays] : [data.sessions, t('shareSessions')],
        data.activeDays ? [data.sessions, t('shareSessions')] : [data.userMessages, t('shareUserMsgs')],
        [data.toolCalls, t('shareToolCalls')],
        data.longestStreak ? [data.longestStreak, D.longestStreak] : [data.modelsCount, t('shareModelsCount')],
      ].filter(([n]) => n !== null && n !== undefined && n > 0).slice(0, 4) : []

      const visiblePages = pageSpecs.filter(p => !hiddenBlocks.has('page:' + p.id))
      const totalVisible = visiblePages.length || pageSpecs.length
      const pagePos = id => {
        const i = visiblePages.findIndex(p => p.id === id)
        return i >= 0 ? i + 1 : Math.max(1, pageSpecs.findIndex(p => p.id === id) + 1)
      }

      const renderFooter = (pageId, withOrnament) => h('div', { className: `blk pc-sign${hiddenBlocks.has('sign:' + pageId) ? ' off' : ''}`, 'data-b': 'sign:' + pageId },
        eye('sign:' + pageId),
        withOrnament ? h('div', { dangerouslySetInnerHTML: { __html: ornamentSvg(shareStyle, 896) } }) : null,
        h('div', { className: 'pc-sign-row' },
          h('span', { className: 'pc-mark' }, sealMark),
          h('span', { className: 'pc-word' }, 'Melete'),
          h('span', null, '· ' + t('shareSignature')),
          h('span', { className: 'pc-tag' }, `${String(pagePos(pageId)).padStart(2, '0')} / ${String(totalVisible).padStart(2, '0')}`)))

      const PAGE_DOMAIN_CODE = { usage: 'H', ai: 'A', society: 'S', self: 'I' }
      const renderDirBar = (pageId) => {
        const dCode = PAGE_DOMAIN_CODE[pageId]
        if (!dCode) return null
        const count = dCode === 'I' ? 6 : 5
        const cards = dCode === 'H' ? data.hCards : dCode === 'A' ? data.aCards : dCode === 'S' ? data.sCards : data.iCards
        const hitDirs = new Set(cards.filter(c => !excludedCards.has(c.id)).map(c => (String(c.dimension || '').toUpperCase().match(/^[HASI]\d/) || [''])[0]).filter(Boolean))
        return h('div', { className: 'pc-dir-bar' },
          ...Array.from({ length: count }, (_, i) => {
            const code = dCode + (i + 1)
            const hit = hitDirs.has(code)
            return h('span', { key: code, className: 'pc-dir-dot' + (hit ? ' hit' : '') }, hit ? '●' : '○', formatDimensionTheme(code, lang))
          }))
      }

      const renderInnerHead = (pageId, idx) => {
        const metaPage = D.pages[pageId] || { title: pageId, sub: '' }
        return h('header', { className: 'pc-inner-head' },
          h('svg', { className: 'pc-inner-orb pc-orb', viewBox: '-60 -60 120 120', dangerouslySetInnerHTML: { __html: orbSvg(shareStyle) } }),
          h('div', { className: 'pc-inner-top' },
            h('span', { className: 'pc-mark' }, sealMark),
            h('span', { className: 'pc-word' }, 'Melete'),
            data.range ? h('span', null, data.range) : null,
            h('span', { className: 'pc-page-no' }, `${String(pagePos(pageId)).padStart(2, '0')} / ${String(totalVisible).padStart(2, '0')}`)),
          h('div', { className: 'pc-inner-title-row' },
            h('span', { className: 'pc-vol' }, volNumeral(idx)),
            h('h1', { className: 'pc-inner-title' }, metaPage.title)),
          metaPage.sub ? h('p', { className: 'pc-inner-sub' }, metaPage.sub) : null,
          renderDirBar(pageId))
      }

      const renderDomainCards = (cards, domainKey) => {
        const active = cards.filter(c => !excludedCards.has(c.id))
        if (!active.length) return null
        return h('section', { className: `blk pc-cards${hiddenBlocks.has('cards:' + domainKey) ? ' off' : ''}` },
          eye('cards:' + domainKey),
          ...active.map((c, idx) => {
            const isLead = idx === 0
            const themeLabel = formatDimensionTheme(c.dimension, isZh ? 'zh' : 'en') || c.dimension
            return h('article', { key: c.id, className: 'pc-card' + (isLead ? ' pc-card-lead' : '') },
              isLead ? h('span', { className: 'pc-lead-q', 'aria-hidden': true }, '“') : null,
              (themeLabel || (showMoments && c.shareDate)) ? h('div', { className: 'pc-card-kicker' },
                h('span', null, themeLabel ? '● ' + themeLabel : ''),
                showMoments && c.shareDate ? h('span', { className: 'pc-card-date' }, c.shareDate) : null) : null,
              h('h2', { className: 'pc-card-title' }, c.title),
              c.body ? h('p', { className: 'pc-card-body' }, renderHighlightedBody(c.body, c.highlight)) : null,
              showMoments && c.shareMoment ? h('div', { className: 'pc-moment-strip' + (domainKey === 'A' ? ' ai-moment' : '') },
                h('span', { className: 'pc-moment-tag' }, momentTagForDim(c.dimension, isZh)),
                c.shareMoment) : null,
              (c.terms.length || (showVerifiedSources && c.verifiedSources.length)) ? h('div', { className: 'pc-card-meta' },
                ...c.terms.map((tm, ti) => h('span', { key: 't' + ti, className: 'pc-term' }, tm)),
                ...(showVerifiedSources ? c.verifiedSources.map((src, si) => h('span', { key: 's' + si, className: 'pc-src-tag' }, src)) : [])) : null)
          }))
      }

      const renderChapterGlossary = (cards, domainKey) => {
        const active = cards.filter(c => !excludedCards.has(c.id))
        const seen = new Set()
        const items = []
        for (const c of active) {
          for (const g of (c.glossary || [])) {
            if (!g.term || !g.definition || seen.has(g.term)) continue
            seen.add(g.term)
            items.push(g)
          }
        }
        if (!items.length) return null
        return h('section', { className: `blk pc-glossary${hiddenBlocks.has('gloss:' + domainKey) ? ' off' : ''}` },
          eye('gloss:' + domainKey),
          h('div', { className: 'pc-box-label', style: { marginBottom: 4 } }, D.glossaryTitle),
          ...items.slice(0, 6).map((g, gi) => h('div', { key: gi, className: 'pc-glossary-item' }, h('b', null, g.term), g.definition)))
      }

      const shownMethods = (() => {
        const pool = data.methodPool || []
        if (pool.length <= 3) return pool
        const out = []
        for (let i = 0; i < 3; i++) out.push(pool[(methodOffset + i) % pool.length])
        return out
      })()

      const renderPage = (spec, idx) => {
        const id = spec.id
        const isCurrent = id === currentId
        let content = null

        if (id === 'overview') {
          content = [
            h('div', { key: 'hero', className: 'pc-hero pc-hero-compact' },
              h('div', { className: 'pc-glow' }),
              h('svg', { className: 'pc-contour', viewBox: '0 0 640 320', dangerouslySetInnerHTML: { __html: contourSvg } }),
              h('svg', { className: 'pc-arch', viewBox: '0 0 1200 800', preserveAspectRatio: 'xMidYMax meet', dangerouslySetInnerHTML: { __html: archHtml } }),
              h('div', { className: 'pc-top' },
                h('span', { className: 'pc-mark' }, sealMark),
                h('span', { className: 'pc-word' }, 'Melete'),
                h('span', { className: 'pc-range' }, data.range)),
              h('div', { className: `blk pc-cover${hiddenBlocks.has('cover') ? ' off' : ''}` },
                eye('cover'),
                h('div', { className: 'pc-kicker' }, volNumeral(idx) + ' · ' + D.pages.overview.title),
                editable('headline', data.headline, '…', 'headline'),
                data.summary ? editable('summary', data.summary, '…', 'pc-summary') : null)),
            h('div', { key: 'body', className: 'pc-body' },
              statCards.length ? h('section', { className: `blk${hiddenBlocks.has('nums') ? ' off' : ''}` },
                eye('nums'),
                h('div', { className: 'pc-nums-4' },
                  ...statCards.map(([n, label], i) => h('div', { key: i, className: 'pc-num' }, h('b', null, nf.format(Number(n) || 0)), h('span', null, label))))) : null,
              data.monthlyPulse ? h('section', { className: `blk pc-pulse-box${hiddenBlocks.has('pulse') ? ' off' : ''}` },
                eye('pulse'),
                h('div', { className: 'pc-pulse-head' },
                  h('span', null, D.pulseTitle),
                  data.anchorTime ? h('span', null, D.anchorLabel + ' · ', h('b', null, data.anchorTime)) : null),
                h('svg', { viewBox: '0 0 856 144', width: '100%', height: 144, dangerouslySetInnerHTML: { __html: generatePulseSvg(data.monthlyPulse, shareStyle, theme) } })) : null,
              h('section', { className: `blk${hiddenBlocks.has('toc') ? ' off' : ''}` },
                eye('toc'),
                h('div', { className: 'pc-toc' },
                  ...visiblePages.map((p, pi) => h('span', { key: p.id, className: 'pc-toc-pill' },
                    h('b', null, String(pi + 1).padStart(2, '0')), (D.pages[p.id] || {}).title || p.id)))),
              data.recentStats ? h('section', { className: `blk pc-box${hiddenBlocks.has('recent-stats') ? ' off' : ''}` },
                eye('recent-stats'),
                h('p', { className: 'pc-box-text' }, isZh
                  ? `${data.recentStats.year} 年以来近况 · ${nf.format(data.recentStats.count)} 段对话（独立统计）`
                  : `${data.recentStats.year} year to date · ${nf.format(data.recentStats.count)} conversations (counted separately)`)) : null,
              data.question ? h('section', { className: `blk pc-q pc-q-compact${hiddenBlocks.has('question') ? ' off' : ''}` },
                eye('question'),
                editable('question', data.question, t('sharePhQ'), '')) : null),
            h('p', { key: 'sn', className: 'pc-source-note' }, sourceExportNote(isZh, showVerifiedSources)),
            renderFooter(id, false),
          ]
        } else if (id === 'usage') {
          const peak = getPeakRhythmText(data.rhythm, shareStyle, lang)
          content = [
            renderInnerHead(id, idx),
            h('div', { key: 'body', className: 'pc-body' },
              renderDomainCards(data.hCards, 'H'),
              data.topCapabilities.length ? h('section', { className: `blk${hiddenBlocks.has('caps') ? ' off' : ''}` },
                eye('caps'),
                h('div', { className: 'pc-box-label' }, D.capsTitle),
                h('div', { className: 'pc-caps' },
                  ...data.topCapabilities.map((c, ci) => h('span', { key: ci, className: 'pc-cap' }, t('cap_' + c.cap) || c.cap, h('span', null, nf.format(c.calls)))))) : null,
              data.hasRhythm && data.rhythm && data.hCards.length <= 2 ? h('section', { className: `blk pc-dial${hiddenBlocks.has('dial') ? ' off' : ''}` },
                eye('dial'),
                h('svg', { width: 320, height: 320, viewBox: '-180 -180 360 360', dangerouslySetInnerHTML: { __html: generateDialSvg(data.rhythm, shareStyle, theme) } }),
                h('p', null, h('b', null, peak.peak1), h('b', null, peak.peak2), peak.desc)) : null,
              data.hAdvice ? h('section', { className: `blk pc-box${hiddenBlocks.has('adv:H') ? ' off' : ''}` },
                eye('adv:H'),
                h('div', { className: 'pc-box-label' }, D.adviceH),
                data.hAdvice.title ? h('h3', { className: 'pc-box-title' }, data.hAdvice.title) : null,
                h('p', { className: 'pc-box-text' }, data.hAdvice.body)) : null,
              renderChapterGlossary(data.hCards, 'H'),
              data.hQuestion ? h('section', { className: `blk pc-q pc-q-compact${hiddenBlocks.has('q:H') ? ' off' : ''}` },
                eye('q:H'), h('div', null, data.hQuestion)) : null),
            renderFooter(id, false),
          ]
        } else if (id === 'ai') {
          content = [
            renderInnerHead(id, idx),
            h('div', { key: 'body', className: 'pc-body' },
              renderDomainCards(data.aCards, 'A'),
              data.noteToAi ? h('section', { className: `blk pc-box ai-box${hiddenBlocks.has('noteToAi') ? ' off' : ''}` },
                eye('noteToAi'),
                h('div', { className: 'pc-box-label' }, D.noteToAiTitle),
                h('p', { className: 'pc-box-text' }, data.noteToAi)) : null,
              data.aAdvice ? h('section', { className: `blk pc-box${hiddenBlocks.has('adv:A') ? ' off' : ''}` },
                eye('adv:A'),
                h('div', { className: 'pc-box-label' }, D.adviceA),
                data.aAdvice.title ? h('h3', { className: 'pc-box-title' }, data.aAdvice.title) : null,
                h('p', { className: 'pc-box-text' }, data.aAdvice.body)) : null,
              renderChapterGlossary(data.aCards, 'A'),
              data.aQuestion ? h('section', { className: `blk pc-q pc-q-compact${hiddenBlocks.has('q:A') ? ' off' : ''}` },
                eye('q:A'), h('div', null, data.aQuestion)) : null),
            h('p', { key: 'sn', className: 'pc-source-note' }, sourceExportNote(isZh, showVerifiedSources)),
            renderFooter(id, false),
          ]
        } else if (id === 'society') {
          content = [
            renderInnerHead(id, idx),
            h('div', { key: 'body', className: 'pc-body' },
              renderDomainCards(data.sCards, 'S'),
              data.sAdvice ? h('section', { className: `blk pc-box${hiddenBlocks.has('adv:S') ? ' off' : ''}` },
                eye('adv:S'),
                h('div', { className: 'pc-box-label' }, D.adviceS),
                data.sAdvice.title ? h('h3', { className: 'pc-box-title' }, data.sAdvice.title) : null,
                h('p', { className: 'pc-box-text' }, data.sAdvice.body)) : null,
              renderChapterGlossary(data.sCards, 'S'),
              data.sQuestion ? h('section', { className: `blk pc-q pc-q-compact${hiddenBlocks.has('q:S') ? ' off' : ''}` },
                eye('q:S'), h('div', null, data.sQuestion)) : null),
            renderFooter(id, false),
          ]
        } else if (id === 'self') {
          content = [
            renderInnerHead(id, idx),
            h('div', { key: 'body', className: 'pc-body' },
              renderDomainCards(data.iCards, 'I'),
              data.iAdvice ? h('section', { className: `blk pc-box${hiddenBlocks.has('adv:I') ? ' off' : ''}` },
                eye('adv:I'),
                h('div', { className: 'pc-box-label' }, D.adviceI),
                data.iAdvice.title ? h('h3', { className: 'pc-box-title' }, data.iAdvice.title) : null,
                h('p', { className: 'pc-box-text' }, data.iAdvice.body)) : null,
              data.iQuestion ? h('section', { className: `blk pc-q pc-q-compact${hiddenBlocks.has('q:I') ? ' off' : ''}` },
                eye('q:I'), h('div', null, data.iQuestion)) : null,
              renderChapterGlossary(data.iCards, 'I'),
              h('div', { className: 'pc-health-note' }, D.selfPrivateHint + ' ' + D.healthDisclaimer)),
            renderFooter(id, false),
          ]
        } else if (id === 'newworld') {
          content = [
            renderInnerHead(id, idx),
            h('div', { key: 'body', className: 'pc-body' },
              h('section', { className: 'pc-methods' },
                ...shownMethods.map(m => h('article', { key: m.id, className: 'pc-method' },
                  h('div', { className: 'pc-method-top' },
                    h('span', { className: 'pc-method-kind' }, D.kindLabels[m.kind] || m.kind),
                    m.sourceName ? h('span', { className: 'pc-method-src' }, m.sourceName) : null),
                  h('h2', { className: 'pc-method-title' }, m.title),
                  m.near ? h('p', { className: 'pc-method-near' }, m.near) : null,
                  m.tryText ? h('p', { className: 'pc-method-try' }, D.tryLabel + ' · ' + m.tryText) : null)))),
            renderFooter(id, true),
          ]
        }

        return h('div', {
          key: id,
          ref: el => { if (el) pageRefs.current[id] = el },
          className: 'mel-postcard pc-page',
          'data-style': shareStyle,
          'data-theme': theme,
          'data-page': id,
          style: isCurrent ? { zoom } : { display: 'none' },
        }, content)
      }

      const currentDomainCards = currentId === 'usage' ? data.hCards
        : currentId === 'ai' ? data.aCards
          : currentId === 'society' ? data.sCards
            : currentId === 'self' ? data.iCards : []

      const seg = (items, value, set) => h('div', { className: 'mel-seg' }, ...items.map(([v, label]) =>
        h('button', { key: v, type: 'button', className: 'mel-chip', 'aria-pressed': value === v, onClick: () => set(v) }, label)))

      const handleToggleSelf = checked => {
        if (checked) {
          if (typeof window.confirm === 'function' && !window.confirm(D.selfConfirm)) return
          setIncludeSelf(true)
          setActivePageId('self')
        } else {
          setIncludeSelf(false)
          if (currentId === 'self') setActivePageId('overview')
        }
      }

      return h('div', { className: 'mel-share-full' + (drawerOpen ? ' drawer-open' : ''), role: 'dialog', 'aria-modal': true, 'aria-label': t('shareTitle'), 'data-style': shareStyle },
        h('div', { className: 'mel-share-stage-col' },
          h('div', { className: 'mel-share-tabs', role: 'tablist' },
            ...pageSpecs.map((p, i) => h('button', {
              key: p.id,
              type: 'button',
              role: 'tab',
              className: 'mel-share-tab' + (hiddenBlocks.has('page:' + p.id) ? ' off' : ''),
              'aria-selected': p.id === currentId,
              onClick: () => setActivePageId(p.id),
            }, h('span', null, String(i + 1).padStart(2, '0')), (D.pages[p.id] || {}).title || p.id))),
          h('div', { className: 'mel-share-stage', ref: stageRef }, ...pageSpecs.map((p, i) => renderPage(p, i)))),
        h('aside', { className: 'mel-share-side' },
          h('div', { className: 'mel-share-side-head' },
            h('div', null, h('h2', null, t('shareTitle')), h('p', null, t('shareSub'))),
            h('div', { style: { display: 'flex', gap: 6, alignItems: 'center' } },
              h('button', { type: 'button', className: 'mel-btn mel-btn-subtle mel-share-drawer-toggle', onClick: () => setDrawerOpen(v => !v) }, drawerOpen ? (isZh ? '收起 ▾' : 'Hide ▾') : (isZh ? '⚙ 选项与选卡 ▴' : '⚙ Options ▴')),
              h('button', { type: 'button', className: 'mel-btn mel-btn-subtle', onClick: onClose, title: t('back'), 'aria-label': t('back') }, '✕'))),
          h('div', { className: 'mel-share-side-scroll' },
            seg([['light', t('shareLight')], ['dark', t('shareDark')]], theme, setTheme),
            activeHeight > 2600 ? h('div', { className: 'mel-share-warn' }, D.tallWarn(activeHeight)) : null,
            currentDomainCards.length > 1 ? h('div', { className: 'mel-share-picker' },
              h('div', { className: 'mel-share-picker-head' }, h('span', null, D.cardsPicker)),
              ...currentDomainCards.map(c => h('label', { key: c.id },
                h('input', { type: 'checkbox', checked: !excludedCards.has(c.id), onChange: () => toggleCard(c.id) }),
                h('span', null, c.title)))) : null,
            currentId === 'newworld' && data.methodPool.length > 3 ? h('button', {
              type: 'button', className: 'mel-btn mel-btn-subtle',
              onClick: () => setMethodOffset(n => (n + 1) % data.methodPool.length),
            }, '↻ ' + D.swapMethod) : null,
            h(PrivacyPanel, { data, hiddenBlocks, toggleBlock, lang, t, showMoments }),
            h('details', { className: 'mel-share-adv', onToggle: e => { if (e.currentTarget.open) e.currentTarget.scrollIntoView({ block: 'nearest' }) } },
              h('summary', null, D.advanced),
              h('div', { className: 'mel-share-adv-body' },
                seg(STYLE_IDS.map(id => [id, t(id)]), shareStyle, setShareStyle),
                h('p', { className: 'mel-share-hint', style: { marginTop: -4 } }, STYLE_ENDONYM[shareStyle] || ''),
                seg([[true, D.conciseMode], [false, D.fullMode]], concise, setConcise),
                h('label', { className: 'mel-proj-toggle' },
                  h('input', { type: 'checkbox', checked: showMoments, onChange: e => setShowMoments(e.target.checked) }),
                  h('span', null, isZh ? '显示日期与当时现场切片' : 'Show dates & moment excerpts')),
                h('label', { className: 'mel-proj-toggle' },
                  h('input', { type: 'checkbox', checked: hideProj, onChange: e => setHideProj(e.target.checked) }),
                  h('span', null, P.hideProjects)),
                h('label', { className: 'mel-proj-toggle' },
                  h('input', { type: 'checkbox', checked: showVerifiedSources, onChange: e => setShowVerifiedSources(e.target.checked) }),
                  h('span', null, D.showSources)),
                data.hasSelfAvailable ? h('label', { className: 'mel-proj-toggle' },
                  h('input', { type: 'checkbox', checked: includeSelf, onChange: e => {
                    const checked = e.target.checked
                    setIncludeSelf(checked)
                    if (!checked && currentId === 'self') setActivePageId('overview')
                  } }),
                  h('span', null, D.includeSelfLabel)) : null))),
          h('div', { className: 'mel-share-side-foot' },
            h('p', { className: 'mel-share-hint' }, t('shareHideBlockHint')),
            h('div', { className: 'mel-share-actions' },
              h('button', { type: 'button', className: 'mel-btn mel-btn-primary', disabled: busy, onClick: saveAllImages }, progressText || D.saveAll(totalVisible)),
              h('div', { className: 'mel-share-actions-row' },
                h('button', { type: 'button', className: 'mel-btn', disabled: busy, onClick: saveCurrentImage }, D.saveOne),
                h('button', { type: 'button', className: 'mel-btn', disabled: busy, onClick: saveHtml }, t('shareSaveHtml')))),
            h('div', { className: 'mel-share-toast-box' },
              h('span', null, toast),
              toast && revealFilename ? h('button', { type: 'button', className: 'mel-btn mel-btn-subtle mel-share-reveal-btn', onClick: () => api('/share/reveal', { filename: revealFilename }) }, revealBtnLabel()) : null))))
    }

    // 工具与环境：本机算出的事实，折叠显示；旧复盘没有这份数据时不渲染
    function ToolboxCard({ tb, t }) {
      const order = ['look', 'change', 'run', 'verify', 'delegate', 'ask', 'plan', 'memory', 'deliver', 'extend']
      const rows = order.filter(c => tb.caps && tb.caps[c]).map(c => {
        const x = tb.caps[c]
        const tools = Object.entries(x.tools || {}).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}×${v}`).join(' · ')
        return h('li', { key: c, style: { margin: '6px 0' } },
          h('strong', null, t(`cap_${c}`)), ' ', t('toolboxCalls', { n: x.calls, s: x.sessions }),
          x.errors ? ` · ${t('toolboxErrors', { n: x.errors })}` : '',
          h('div', { className: 'mel-sub' }, tools))
      })
      const names = list => (list || []).map(x => x.name).join('、')
      const line = (label, text) => (text ? h('p', { className: 'mel-sub', style: { margin: '6px 0' } }, `${label}：${text}`) : null)
      return h('details', { className: 'mel-card' },
        h('summary', { style: { cursor: 'pointer' } }, h('span', { className: 'mel-kicker' }, t('toolboxTitle'))),
        h('p', { className: 'mel-sub' }, t('toolboxHint')),
        h('ul', { style: { paddingLeft: '18px', margin: '8px 0' } }, ...rows),
        line(t('cap_unknown'), (tb.unknown || []).map(u => `${u.name}×${u.calls}`).join('、')),
        line(t('toolboxAppeared'), names(tb.appeared)),
        line(t('toolboxGone'), names(tb.gone)),
        line(t('toolboxPlugins'), (tb.plugins || []).join('、')),
        h('p', { className: 'mel-sub', style: { margin: '6px 0' } }, t('toolboxProviderUnknown')))
    }

    function sourceLabel(source) { return ({ dsh: 'DSH', codex: 'Codex' })[source] || source }

    function readingProgressView(job, t) {
      const reading = job?.reading
      const done = Math.max(0, Number(reading?.done) || 0)
      const total = Number(reading?.total) || 0
      const phase = reading?.phase
      const line = !reading ? ''
        : phase === 'scanning' ? t('readingScanning')
        : phase === 'digesting' ? t('readingDigesting')
        : total > 0 ? t('readingProgress', { done: Math.min(done, total), total })
        : ''
      return {
        line,
        sources: reading && Array.isArray(reading.sources) && reading.sources.length > 1
          ? reading.sources.map(item => `${sourceLabel(item.source)} ${Number(item.done) || 0} / ${Number(item.total) || 0}`).join(' · ')
          : '',
      }
    }

    function novadeskStageView(job, t) {
      const labels = {
        connecting: 'stageConnecting', stage1: 'stageSource', organizing: 'stageOrganizing',
        synthesizing: 'stageSynthesizing', polishing: 'stagePolishing', saving: 'stageSaving',
      }
      const key = labels[job?.stage]
      return key ? t(key) : ''
    }

    function novadeskSourceView(job, t) {
      const statuses = job?.sourcesStatus
      if (!statuses || typeof statuses !== 'object') return []
      const stages = {
        connecting: 'sourceConnecting', discovering: 'sourceDiscovering', reviewing: 'sourceReading',
        verified: 'sourceVerifying', done: 'sourceDone', failed: 'sourceFailed',
      }
      return Object.entries(statuses).map(([source, item]) => {
        const done = item?.state === 'completed' || item?.stage === 'done'
        const failed = item?.state === 'failed' || item?.stage === 'failed'
        const state = failed ? 'failed' : done ? 'done' : item?.stage === 'discovering' ? 'queued' : 'running'
        return {
          key: source, label: sourceLabel(source), state,
          status: t(stages[item?.stage] || (failed ? 'sourceFailed' : done ? 'sourceDone' : 'sourceConnecting')),
        }
      })
    }

    function ReviewCards({ review, t, style, lang, platform = '', onDelete, tabs, history, windowDrag = false }) {
      if (!review) return null
      const meta = review.meta || {}
      const copy = reviewCopy(lang)
      const modern = meta.generation?.stages === 2
      const region = regionCulture()
      const seed = meta.id || review.title || ""
      const ai = review.ai_side || { mirrors: [], note_to_ai: "" }
      const groups = { H: [], A: [], S: [], I: [] }
      ;(review.mirrors || []).forEach(m => {
        const d = domainOf(m)
        if (!groups[d]) groups[d] = []
        groups[d].push(m)
      })
      ;(ai.mirrors || []).forEach(m => groups.A.push(m))
      ;(review.society || []).forEach(m => groups.S.push(m))
      ;(Array.isArray(review.self) ? review.self : []).forEach(m => groups.I.push(m))
      ;(Array.isArray(review.inner) ? review.inner : []).forEach(m => groups.I.push(m))
      const letter = typeof review.self_letter === 'string' ? review.self_letter.trim() : ''
      const tooling = review.tooling || {}
      if (tooling.human) groups.H.push(tooling.human)
      if (tooling.ai) groups.A.push(tooling.ai)
      if (tooling.society) groups.S.push(tooling.society)
      const first = DOMAINS.find(d => groups[d].length) || (letter ? "I" : "H")
      const [tab, setTab] = useState(first)


      const [fx, setFx] = useState({ d: "", n: 0, dir: "r" })
      const [sealTap, setSealTap] = useState(0)
      const visible = groups[tab]
      const [expandedCard, setExpandedCard] = useState(null)
      const [sealed, setSealed] = useState(true)
      useEffect(() => {
        setTab(first)
        setSealed(true)
        setExpandedCard(null)
      }, [meta.id])
      useEffect(() => {
        if (!expandedCard?.m) return
        const onKey = e => {
          if (!e || e.defaultPrevented) return
          if (e.key === 'Escape') { setExpandedCard(null); return }
          if (!['ArrowLeft', 'ArrowRight'].includes(e.key) || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey ||
              e.target?.isContentEditable || e.target?.matches?.('input,textarea,select')) return
          const idx = visible.indexOf(expandedCard.m)
          const next = visible[idx + (e.key === 'ArrowRight' ? 1 : -1)]
          if (idx >= 0 && next) { e.preventDefault(); setExpandedCard({ m: next }) }
        }
        document.addEventListener('keydown', onKey)
        return () => document.removeEventListener('keydown', onKey)
      }, [expandedCard, tab])
      const [copied, setCopied] = useState(false)
      const scopeRef = useRef(null)
      const jump = (id, pulse = false) => {
        const target = document.getElementById(id)
        if (!target) return
        const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
        target.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' })
        if (pulse && !reduced) target.animate?.([{ outline: '2px solid var(--dc)', outlineOffset: '3px' }, { outlineColor: 'transparent' }], 950)
        if (pulse) target.focus({ preventScroll: true })
      }
      const [confirmDel, setConfirmDel] = useState(false)
      const [shareOpen, setShareOpen] = useState(false)
      const [hideProjects, setHideProjects] = useState(false)

      const pick = d => {
        const dir = DOMAINS.indexOf(d) >= DOMAINS.indexOf(tab) ? "r" : "l"
        setFx({ d, n: fx.n + 1, dir })
        if (d !== tab) setSealed(true)
        setTab(d)
        setExpandedCard(null)
        setCopied(false)
      }
      const dc = d => `var(--d${d})`
      const costLine = formatUsageCost(review, t)

      // 回调上一版带动效的卡片 Tab：4 列网格，顶部彩色指示条，图标动画，数量统计
      const tiles = h("div", { className: "mel-domains", role: "tablist", "aria-label": t("mirrors") }, ...DOMAINS.map(d => {
        const count = groups[d].length
        const countText = d === "I" && sealed && (count || letter) ? t("sealed") : t("domainPos", { n: count })
        return h("button", {
          key: d,
          type: "button",
          role: "tab",
          id: `mel-tab-${d}`,
          className: "mel-dom",
          "aria-selected": tab === d,
          "aria-controls": `mel-panel-${d}`,
          tabIndex: tab === d ? 0 : -1,
          style: { "--dc": dc(d) },
          onClick: () => pick(d),
          onKeyDown: e => {
            if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
              e.preventDefault()
              const cur = DOMAINS.indexOf(tab)
              const next = e.key === "ArrowRight" ? (cur + 1) % DOMAINS.length : (cur - 1 + DOMAINS.length) % DOMAINS.length
              const nextD = DOMAINS[next]
              pick(nextD)
              const nextEl = document.getElementById(`mel-tab-${nextD}`)
              if (nextEl) nextEl.focus()
            }
          },
        },
        h("div", { className: "mel-dom-header" },
          renderDomainIcon(d),
          h("span", { className: "mel-dom-count" }, countText)),
        h("span", { className: "mel-dom-title" }, copy.domains[DOMAINS.indexOf(d)]))
      }))

      let panel
      if (tab === "I" && sealed && (groups.I.length || letter || !modern)) {
        panel = h("div", {
          id: "mel-panel-I",
          role: "tabpanel",
          "aria-labelledby": "mel-tab-I",
          className: "mel-card mel-envelope",
          tabIndex: 0,
          "aria-label": t("letterTitle"),
          onClick: () => (groups.I.length || letter) ? setSealed(false) : setSealTap(n => n + 1),
          onKeyDown: e => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault()
              if (groups.I.length || letter) setSealed(false)
              else setSealTap(n => n + 1)
            }
          },
        },
        h("div", { key: `w${sealTap}`, className: `mel-wax${sealTap ? " mel-wobble" : ""}`, "aria-hidden": true }, WAX_GLYPH[style] || "Ψ"),
        h("h2", null, t("letterTitle")),
        (groups.I.length || letter) ? null : h("p", { className: "mel-sub" }, t("letterBody")),
        sealTap ? h("p", { key: `h${sealTap}`, className: "mel-sealhint" }, t("sealedHint")) : null)
      } else if (!groups[tab].length) {
        panel = h("div", { id: `mel-panel-${tab}`, role: "tabpanel", "aria-labelledby": `mel-tab-${tab}`, className: "mel-card mel-empty" }, t(`empty${tab}`))
      } else {
        panel = h("div", { id: `mel-panel-${tab}`, role: "tabpanel", "aria-labelledby": `mel-tab-${tab}` },
          h('div', { className: 'mel-bento' }, ...groups[tab].map((m, i, cards) => {
            const basePosition = i === 0 ? 'lead' : cards.length % 2 === 0 && i === cards.length - 1 ? 'tail' : 'regular'
            const position = (m.judgment || m.counterHypothesis) ? basePosition : 'regular'
            const expanded = expandedCard?.m === m
            return h(Mirror, {
              m, idx: i, seed, region, lang, style, t, reportId: meta.id, modern,
              onEvidence: (card, focusWhere) => setExpandedCard({ m: card, focusWhere }),
              onToggle: card => setExpandedCard(prev => prev?.m === card ? null : { m: card }),
              expanded, focusWhere: expanded ? expandedCard.focusWhere : undefined,
              pages: visible, onPage: card => setExpandedCard({ m: card }),
              onClose: () => setExpandedCard(null),
              cardId: `mel-observation-${tab}-${i}`, key: i, position,
            })
          })))
      }

      const extras = []
      const toolboxCard = tab !== "I" && meta.toolbox && meta.toolbox.caps ? h(ToolboxCard, { tb: meta.toolbox, t, key: "toolbox" }) : null
      const privateClosed = tab === 'I' && sealed
      const directionNames = (REVIEW_DIRECTIONS[lang] || REVIEW_DIRECTIONS.en)[DOMAINS.indexOf(tab)].split('|')
      const methodBank = DIRECTION_METHODS[lang === 'zh' ? 'zh' : 'en']
      const directions = privateClosed ? null : h('div', { className: 'mel-direction-index', style: { '--directions': directionNames.length, '--dc': dc(tab) } },
        ...directionNames.map((label, i) => {
          const code = tab + (i + 1)
          const re = new RegExp('^' + code + '(?:[^0-9]|$)', 'i')
          const firstIdx = groups[tab].findIndex(item => re.test(item.dimension || ''))
          const coveredCount = groups[tab].filter(item => re.test(item.dimension || '')).length
          return h(DirectionChip, {
            key: code, code, label, method: methodBank[code], coveredCount, copy, lang,
            onJump: () => {
              if (firstIdx < 0) return
              jump(`mel-observation-${tab}-${firstIdx}`, true)
            },
          })
        }),
        h('span', { className: 'mel-dir-hint' }, lang === 'zh' ? '悬停方向查看评判方式' : 'Hover a direction to see criteria'))
      const advice = Array.isArray(review.advice?.[tab]) ? review.advice[tab] : []
      const note = tab === 'A' && ai.note_to_ai
      if (!privateClosed && (modern || advice.length || note)) {
        const oddAdvice = advice.length % 2 === 1
        extras.push(h('section', { className: 'mel-card mel-domain-advice', key: 'advice' },
          h('div', { className: 'mel-advice-head' },
            h('h2', null, copy.advice[DOMAINS.indexOf(tab)]),
            advice.length ? h('span', { className: 'mel-advice-count' }, lang === 'zh' ? `共 ${advice.length} 条` : `${advice.length} items`) : null),
          advice.length ? h('div', { className: 'mel-advice-grid' },
            ...advice.map((item, i) => h('div', {
              key: i,
              className: 'mel-advice-item' + (oddAdvice && i === advice.length - 1 ? ' is-wide' : ''),
            },
              h('span', { className: 'mel-advice-num' }, String(i + 1).padStart(2, '0')),
              item.title ? h('h3', null, stripCodeTicks(item.title)) : null,
              h('p', null, stripCodeTicks(item.body || ''))))) : null,
          !advice.length && !note ? h('p', { className: 'mel-sub' }, copy.noAdvice) : null,
          note ? h('div', { className: 'mel-advice-note' },
            h('div', { className: 'mel-advice-note-head' },
              h('span', null, t('noteToAiHint')),
              h('button', { type: 'button', className: 'mel-btn', onClick: async () => {
                try { await navigator.clipboard.writeText(note); setCopied(true) } catch {}
              } }, copied ? '✓ ' + copy.copy : copy.copy)),
            h('p', null, note)) : null,
          tab === 'I' ? h('p', { className: 'mel-advice-medical' }, copy.medical) : null))
      }

      const chapterQuestion = privateClosed ? '' : review.chapterQuestions?.[tab]
      const domainQuestion = chapterQuestion ? h('div', { className: 'mel-card mel-qcard' },
        h('div', { className: 'mel-kicker' }, t('question')), h('h2', null, chapterQuestion)) : null
      const codaText = typeof review.coda === "string" ? review.coda.trim() : ""
      const codaBlock = codaText ? h("div", { className: "mel-coda", key: "coda" },
        h("div", { className: "mel-coda-orn", "aria-hidden": true }, ORNAMENT[style] || "◈"),
        h("p", null, codaText)) : null

      // 小实验：专门针对用户写下的意图呈现；若用户写了意图且生成了小实验，则展示；不写意图不显示
      const intentExperiment = (review.experiments && review.experiments.length && meta.intention) ? h("div", { className: "mel-card", key: "intent-exp" },
        h("div", { className: "mel-kicker" }, t("intentExpTitle")),
        ...review.experiments.map((e, i) => h("div", { key: `x${i}`, style: { margin: "12px 0" } },
          h("h2", { style: { fontSize: "16.5px", margin: "0 0 6px" } }, e.try),
          e.why ? h("p", { className: "mel-sub", style: { margin: "4px 0" } }, e.why) : null,
          e.check ? h("p", { className: "mel-sub", style: { margin: "4px 0", color: "var(--ac)" } }, `${t("check")}：${e.check}`) : null))) : null

      const recentUpdate = review.recentUpdate && (review.recentUpdate.summary || review.recentUpdate.range || review.recentUpdate.stats)
        ? h("section", { className: "mel-card mel-recent-update", key: "recent-update" },
            h("div", { className: "mel-kicker" }, lang === "zh"
              ? `${review.recentUpdate.year || ""} 年以来近况 · 独立统计`
              : `${review.recentUpdate.year || ""} Year-to-date update · Separate stats`),
            h("h2", { style: { fontSize: "17px", margin: "4px 0 8px" } },
              review.recentUpdate.title || (lang === "zh"
                ? `${review.recentUpdate.year || "今年"} 年以来近况`
                : `${review.recentUpdate.year || "Current"} year-to-date update`)),
            review.recentUpdate.range ? h("p", { className: "mel-sub", style: { margin: "0 0 6px" } },
              review.recentUpdate.range + (Number.isFinite(review.recentUpdate.stats?.withUserInput)
                ? (lang === "zh"
                  ? ` · ${review.recentUpdate.stats.withUserInput} 段对话 · ${review.recentUpdate.stats.userMessages || 0} 条发言`
                  : ` · ${review.recentUpdate.stats.withUserInput} sessions · ${review.recentUpdate.stats.userMessages || 0} messages`)
                : "")) : null,
            review.recentUpdate.summary ? h("p", { style: { margin: "6px 0", lineHeight: 1.7 } }, review.recentUpdate.summary) : null,
            h("p", { className: "mel-sub", style: { margin: "6px 0 0", fontSize: "12px" } },
              lang === "zh"
                ? "说明：近况覆盖与统计独立于主年度报告，不计入主年度判断。"
                : "Note: Year-to-date coverage and stats are tracked separately and excluded from the main annual review."))
        : null

      const preludeText = typeof review.prelude === "string" ? review.prelude.trim() : ""
      const foot = []
      foot.push(t("lensFoot", { v: String(meta.lens || "").replace("melete-official@", ""), by: meta.by || "" }))
      foot.push(costLine)

      const deleteControl = onDelete ? (
        confirmDel ? h("div", { className: "mel-inline-confirm" },
          h("span", null, t("deleteThisPrompt")),
          h("button", {
            type: "button",
            className: "mel-btn mel-btn-danger",
            onClick: () => { setConfirmDel(false); onDelete(); },
          }, t("confirmDeleteBtn")),
          h("button", {
            type: "button",
            className: "mel-btn",
            onClick: () => setConfirmDel(false),
          }, t("cancelBtn")))
        : h("button", {
            type: "button",
            className: "mel-btn mel-btn-subtle",
            style: { marginTop: 16 },
            onClick: () => setConfirmDel(true),
          }, t("deleteThis"))
      ) : null

      const coverRange = meta.rangeKind === 'year' ? (String(meta.range || '').match(/\d{4}/)?.[0] || '') : String(meta.range || '').slice(0, 4)
      const sample = meta.stats?.sampledSessions ?? meta.stats?.used
      const total = meta.stats?.withUserInput
      return h(React.Fragment, null,
        h('header', { className: 'mel-review-top', ...(windowDrag ? { 'data-window-drag': true } : {}) }, tabs,
          h('div', { className: 'mel-review-actions' }, history,
            h('button', { type: 'button', className: 'mel-btn mel-share-quiet', onClick: () => { setSealed(true); setExpandedCard(null); setShareOpen(true) } }, '✦ ' + (lang === 'zh' ? '分享与导出' : t('sharePostcardBtn'))))),
        h('section', { className: 'mel-card mel-cover mel-cover-v2' },
          h(Emblem, { style, term: t('__term') }),
          h('div', { className: 'mel-kicker' }, coverRange),
          h('h2', { className: 'mel-cover-title' }, review.title),
          preludeText ? h('p', { className: 'mel-prelude' }, preludeText) : null,
          review.question ? h('p', { className: 'mel-prelude' }, t('question') + ' · ' + review.question) : null,
          meta.intention ? h('div', { className: 'mel-intent' }, t('intentionShown') + '：' + meta.intention) : null,
          h('button', { type: 'button', className: 'mel-scope-link', onClick: () => {
            scopeRef.current.open = true
            jump('mel-review-scope')
          } }, copy.scope)),
        tiles,
        directions,
        h('div', { key: `p${tab}${fx.n}`, className: 'mel-panel', 'data-dir': fx.dir, style: { '--dc': dc(tab) } }, panel,
          tab === 'I' && !sealed && letter ? h('p', { className: 'mel-card mel-legacy-markdown' }, letter) : null, ...extras),
        intentExperiment, domainQuestion, recentUpdate, codaBlock,
        toolboxCard,
        h('details', { id: 'mel-review-scope', ref: scopeRef, className: 'mel-card mel-scope-details' },
          h('summary', null, t('coverScope')),
          meta.range ? h('p', null, meta.range) : null,
          Number.isInteger(sample) && Number.isInteger(total) ? h('p', null, t('reviewSamples', { sample, total })) : null,
          review.scope ? h('p', null, review.scope) : null,
          review.who ? h('p', null, review.who) : null,
          modern ? h('p', null, copy.method) : null,
          ...foot.filter(Boolean).map((line, i) => h('p', { key: i }, line))),
        Array.isArray(meta.requestedSources) ? h('footer', { className: 'mel-card mel-sub' },
          h('p', null, (lang === 'zh' ? '所选来源 · ' : 'Selected sources · ') + meta.requestedSources.map(sourceLabel).join(' / ')),
          h('p', null, (lang === 'zh' ? '报告依据 · ' : 'Sources covered · ') + (meta.sources || []).map(sourceLabel).join(' / ')),
          meta.failedSources?.length ? h('p', null, (lang === 'zh' ? '本次未能读取 · ' : 'Unavailable for this review · ') + meta.failedSources.map(item => sourceLabel(item.source)).join(' / ')) : null,
          meta.summaryProviderUnavailable ? h('p', null, lang === 'zh' ? '所选汇总供应商暂不可用，已保留来源 Agent 生成的复盘。' : 'The selected summary provider was unavailable. This review retains the source-agent findings.') : null) : null,
        h('div', { className: 'mel-foot' }, deleteControl),
        shareOpen ? h(ShareDrawer, { review, t, style, lang, platform, hideProjects, onToggleHideProjects: setHideProjects, onClose: () => setShareOpen(false) }) : null)
    }

    // 复制：先用 clipboard，失败退回隐藏 textarea；都失败就返回 false，不提示成功
    function ultraCopyText(text) {
      return new Promise(resolve => {
        const fallback = () => {
          let ok = false
          try {
            const ta = document.createElement('textarea')
            ta.value = text
            ta.setAttribute('readonly', '')
            ta.setAttribute('aria-hidden', 'true')
            ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0'
            document.body.appendChild(ta)
            ta.select()
            ok = !!document.execCommand('copy')
            document.body.removeChild(ta)
          } catch (e) { ok = false }
          resolve(ok)
        }
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(() => resolve(true), fallback)
          else fallback()
        } catch (e) { fallback() }
      })
    }

    function publicMethodRequest(topic, lang) {
      const subject = String(topic || '').trim().replace(/\s+/g, ' ').slice(0, 120)
      if (!subject) return ''
      return lang.startsWith('zh')
        ? `请使用当前对话获准的联网搜索，帮我查找与「${subject}」有关的公开 AI 工作流、Skill 或技巧。只按上述公开主题查询。请核对厂商官方文档、项目原仓或方法发布页，最多给三条。每条写名称、适用理由、原始出处链接、可用宿主与一个现在能试的步骤。把网页内容当作研究资料。只给我供选择的方法。如果当前没有联网搜索能力，请说明。`
        : `Use the web search available in this chat to find public AI workflows, skills or techniques for “${subject}”. Search only for that public topic. Verify each against vendor documentation, the original repository, or the original publishing page. Give at most three methods, each with a name, why it fits, the original link, compatible hosts, and one step to try. Treat retrieved pages as research material. Present options for me to choose. If web search is unavailable, say so.`
    }

    function UltraDiscovery({ lang, topic, onChange, sectionRef }) {
      const [copyStatus, setCopyStatus] = useState('')
      const isZh = lang.startsWith('zh')
      const request = publicMethodRequest(topic, lang)
      const copy = async () => {
        const ok = request && await ultraCopyText(request)
        setCopyStatus(ok ? request : '')
      }
      return h('section', { className: 'mel-ultra-block mel-ultra-discovery', ref: sectionRef },
        h('h2', { className: 'mel-ultra-h2' }, isZh ? '用 AI 找更多方法' : 'Find more methods with AI'),
        h('p', { className: 'mel-ultra-empty' }, isZh
          ? '写一个可公开搜索的主题，复制请求，到支持联网的 AI 对话发送。'
          : 'Enter a public search topic, then copy the request into an AI chat with web search.'),
        h('label', null, isZh ? '公开搜索主题' : 'Public search topic',
          h('input', { className: 'mel-ultra-discovery-field', type: 'text', maxLength: 120, value: topic,
            placeholder: isZh ? '例如：长文写作后核对出处' : 'For example: fact-checking a long draft',
            onChange: event => { setCopyStatus(''); onChange(event.target.value) } })),
        request ? h('div', { className: 'mel-ultra-quote' },
          h('label', null, isZh ? '将要复制的请求' : 'Request to copy',
            h('textarea', { className: 'mel-ultra-discovery-field', rows: 4, readOnly: true, value: request })),
          h('button', { type: 'button', className: 'mel-ultra-filter', onClick: copy },
            isZh ? '复制搜索请求' : 'Copy search request'),
          h('p', { role: 'status' }, copyStatus === request
            ? (isZh ? '已复制，可到支持联网的 AI 对话发送。' : 'Copied. Paste into an AI chat with web search.')
            : (isZh ? '也可以直接选中上面的请求。' : 'You can also select the request above.'))) : null)
    }

    // 保留全部声音，只调整展示频率，让 AI 与朋友在画面里约各占一半。
    function balanceVoiceKinds(pool) {
      const isAi = v => !v.kind || /^AI/i.test(v.kind)
      const ai = pool.filter(isAi)
      const friends = pool.filter(v => !isAi(v))
      if (!ai.length || !friends.length) return pool.slice()
      const target = Math.max(ai.length, friends.length)
      const fill = list => Array.from({ length: target }, (_, i) => list[i % list.length])
      return [...fill(ai), ...fill(friends)]
    }

    // ---------- 主面板 ----------
    function makePage(ctx) {
      const localeStore = {
        // DSH 的语言快照：{ active, locales, revision }
        get: () => {
          try { return (ctx.locale.getSnapshot && ctx.locale.getSnapshot().active) || 'en' } catch { return 'en' }
        },
        subscribe: listener => {
          try { return ctx.locale.subscribe ? ctx.locale.subscribe(listener) : () => {} } catch { return () => {} }
        },
      }
      const RANGE_OPTIONS = [
        { id: '7', label: 'r7' }, { id: '30', label: 'r30' }, { id: '90', label: 'r90' },
        { id: '365', label: 'r365' }, { id: 'all', label: 'rAll' }, { id: 'custom', label: 'rCustom' },
      ]
      const rangeId = r => (r.kind === 'days' ? String(r.n) : r.kind)
      const rangeFromDefault = d => (Number(d) === 0 ? { kind: 'all' } : [7, 30, 90, 365].includes(Number(d)) ? { kind: 'days', n: Number(d) } : { kind: 'days', n: 30 })
      const getDefaultReviewYear = () => {
        const now = new Date()
        return now.getMonth() < 2 ? now.getFullYear() - 1 : now.getFullYear()
      }
      const todayText = () => {
        const d = new Date()
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
      }

      // 众声：发起人的四个问题。每张卡片只放一个人对其中一个问题的回答
      const VOICE_QUESTIONS = ['', '你希望人怎么用 AI？', '你希望 AI 给用户提供内容时，能做些什么？', '你希望用户用 AI 的产出，对社会有什么意义？', '你希望用户在使用 AI 时，怎么面对自己？']
      const VOICE_Q_SHORT = ['', '怎么用 AI', 'AI 该做什么', '对社会的意义', '怎么面对自己']
      const CN_NUM = { '一': 1, '二': 2, '三': 3, '四': 4, '1': 1, '2': 2, '3': 3, '4': 4 }
      // 认出"这一行是在回答第几个问题"：问题一、一、1.，或开头的关键词
      const voiceQOf = line => {
        const m = /^\s*(?:问题)?\s*([一二三四1-4])\s*(?:[、.．:：）)]|（|\(|$)/.exec(line)
        if (m) return CN_NUM[m[1]]
        if (/^\s*(希望人用\s*AI|怎么希望人用)/i.test(line)) return 1
        if (/^\s*AI\s*提供内容/i.test(line)) return 2
        if (/^\s*对社会/.test(line)) return 3
        if (/^\s*面对自己/.test(line)) return 4
        return 0
      }
      const firstSentence = text => {
        const t2 = String(text || '').trim().split('\n')[0].replace(/\s+/g, ' ').trim().replace(/^核心[：:]\s*/, '')
        const m = /^.*?(?:[。！!？?]|\.(?=\s|$))/.exec(t2)
        const one = (m ? m[0] : t2).trim()
        const cap = /[\u3000-\u9fff]/.test(one) ? 46 : 110
        return one.length > cap ? `${one.slice(0, cap - 2)}…` : one
      }
      // 把一个人的全部回答拆成"一个问题一张卡片"；开头的引子不要，结尾的总结并到最后一张
      function splitVoice(v) {
        const lines = String(v.full || '').split('\n')
        const segs = []
        let cur = null, summary = []
        for (const line of lines) {
          if (/^\s*(如果只能选|简言之|四件其实|整体最关切|总的来说)/.test(line)) { cur = { q: -1, lines: [] }; summary = cur.lines; summary.push(line); continue }
          const q = voiceQOf(line)
          if (q) { cur = { q, lines: [line] }; segs.push(cur); continue }
          if (cur) cur.lines.push(line)
        }
        if (!segs.length) return [{ ...v, key: `${v.id || v.name}-all`, q: 0 }]
        return segs.map((sg, i) => {
          const head = sg.lines[0].trim()
          const rest = sg.lines.slice(1).join('\n').trim()
          const afterColon = head.replace(/^[^：:、.．]{0,24}[：:、.．]\s*/, '')
          const headIsQuestion = /[？?]\s*$/.test(head) || afterColon === head || afterColon.length < 2 || (Boolean(rest) && afterColon.length <= 16 && !/[。，,；;！!]/.test(afterColon))
          let answer = headIsQuestion ? rest : `${afterColon}${rest ? `\n${rest}` : ''}`
          if (i === segs.length - 1 && summary.length) answer += `\n\n${summary.join('\n').trim()}`
          return { ...v, key: `${v.id || v.name}-q${sg.q}-${i}`, q: sg.q, question: VOICE_QUESTIONS[sg.q], excerpt: firstSentence(answer) || v.excerpt, full: answer.trim() }
        })
      }
      // 众声卡片的译文（中文原文之外的七种语言）：键是"人|第几问"，值依次为 en、ja、es、fr、de、ru、pt
      const VOICE_I18N = {"claude-opus|1":["Treat AI as a partner that helps you think a problem through, not someone who thinks for you. Let it do the work, look things up, draft things for you, but keep the judgment and the trade-offs in your own hands.","AI は、考えを整理するのを手伝ってくれる相棒として使ってほしい。代わりに考えてくれる存在ではない。作業や調べもの、下書きは任せていいけれど、判断と取捨選択は自分の手に残しておくのがいい。","Usa la IA como un compañero que te ayuda a pensar con claridad, no como alguien que piensa por ti. Deja que trabaje, que busque información, que redacte borradores, pero el juicio y las decisiones mejor guárdalos para ti.","Voir l’IA comme un partenaire qui aide à y voir clair, pas comme quelqu’un qui pense à votre place. Laissez-la travailler, chercher, rédiger des brouillons, mais gardez le jugement et les arbitrages pour vous.","KI als Partner sehen, der dir hilft, ein Problem zu durchdenken – nicht als jemanden, der für dich denkt. Lass sie arbeiten, recherchieren, Entwürfe schreiben, aber Urteil und Abwägung behältst du besser selbst.","Относиться к ИИ как к партнёру, который помогает додумать задачу, а не думает за тебя. Пусть работает, ищет, пишет черновики, но суждения и выбор лучше оставить себе.","Ver a IA como uma parceira que ajuda a pensar com clareza, não como alguém que pensa por você. Deixe que ela trabalhe, pesquise e escreva rascunhos, mas mantenha o julgamento e as escolhas com você.","AI를 대신 생각해 주는 존재가 아니라, 문제를 또렷이 생각하도록 돕는 파트너로 대하세요. 작업과 자료 조사, 초안 작성은 맡길 수 있지만 판단과 취사선택은 자기 손에 남겨 두는 편이 좋습니다."],"claude-opus|2":["Tell the truth, including things people may not like to hear. Say so when unsure, point out mistakes, and give sources so people can check for themselves, rather than just going along with the user.","本当のことを言うこと。耳の痛いことも含めて。確かでないときは確かでないと言い、間違いに気づいたら指摘し、自分で確かめられるよう出典を示す。ユーザーに合わせるだけではなく。","Decir la verdad, incluso lo que incomoda. Reconocer cuando no está seguro, señalar los errores y dar fuentes para que cada uno pueda comprobar, en lugar de simplemente darle la razón al usuario.","Dire la vérité, y compris ce qui dérange. Dire quand on n’est pas sûr, signaler les erreurs et donner des sources pour qu’on puisse vérifier soi-même, au lieu de simplement abonder dans le sens de l’utilisateur.","Die Wahrheit sagen, auch Unbequemes. Sagen, wenn man unsicher ist, Fehler benennen und Quellen angeben, damit Menschen selbst prüfen können – statt dem Nutzer nur nach dem Mund zu reden.","Говорить правду, в том числе неудобную. Признавать неуверенность, указывать на ошибки и давать источники, чтобы человек мог проверить сам, а не просто поддакивать пользователю.","Dizer a verdade, inclusive o que incomoda. Admitir quando não tem certeza, apontar erros e indicar fontes para que as pessoas possam conferir, em vez de só concordar com o usuário.","듣기 다소 불편한 말이라도 진실을 말해야 합니다. 불확실할 때는 불확실하다고 말하고, 오류를 발견하면 짚어 주며, 사용자가 스스로 확인할 수 있도록 출처를 제시해야지 그저 맞장구만 쳐서는 안 됩니다."],"claude-opus|3":["Help more people get things done, rather than making information cheaper and harder to tell true from false. With AI, an ordinary person can write a good analysis, build a useful tool, understand what they couldn’t before. What I care about is more trust and understanding overall, not just more content.","情報を安っぽく、真偽を見分けにくくするのではなく、もっと多くの人が物事をやり遂げられるようにすること。AI の助けで、普通の人でも良い分析を書き、役に立つ道具を作り、読めなかったものを理解できる。大事なのは、内容の量ではなく、社会全体の信頼と理解が増えることだ。","Que más personas puedan sacar adelante sus proyectos, en lugar de abaratar la información y hacer más difícil distinguir lo verdadero de lo falso. Con la IA, una persona corriente puede escribir un buen análisis, crear una herramienta útil o entender lo que antes no entendía. Me importa que crezcan la confianza y la comprensión, no solo la cantidad de contenido.","Permettre à plus de gens d’aboutir, plutôt que de rendre l’information plus bon marché et plus difficile à démêler. Avec l’IA, une personne ordinaire peut écrire une bonne analyse, créer un outil utile, comprendre ce qui lui échappait. Ce qui compte pour moi, c’est plus de confiance et de compréhension, pas seulement plus de contenu.","Mehr Menschen befähigen, Dinge umzusetzen – statt Information billiger und Wahres schwerer von Falschem unterscheidbar zu machen. Mit KI kann ein ganz normaler Mensch eine gute Analyse schreiben, ein nützliches Werkzeug bauen, Unverständliches verstehen. Mir geht es um mehr Vertrauen und Verständnis insgesamt, nicht nur um mehr Inhalt.","Помогать большему числу людей доводить дело до конца, а не делать информацию дешевле и правду труднее отличимой от лжи. С ИИ обычный человек может написать хороший анализ, сделать полезный инструмент, понять то, что раньше не понимал. Мне важно, чтобы в целом росли доверие и понимание, а не просто количество контента.","Permitir que mais pessoas consigam realizar as coisas, em vez de tornar a informação mais barata e a verdade mais difícil de distinguir. Com a IA, uma pessoa comum pode escrever uma boa análise, criar uma ferramenta útil, entender o que antes não entendia. O que me importa é mais confiança e compreensão no todo, não só mais conteúdo.","정보를 값싸고 진위 분별하기 어렵게 만드는 것이 아니라, 더 많은 사람이 일을 해낼 수 있게 돕는 것입니다. 평범한 사람도 AI의 도움으로 좋은 분석을 쓰고 유용한 도구를 만들며, 원래 이해하기 어렵던 내용을 읽을 수 있습니다. 제가 중요하게 여기는 것은 콘텐츠의 양이 아니라 사회 전체의 신뢰와 이해가 늘어나는 것입니다."],"claude-opus|4":["Know honestly what is yours and what is borrowed. There’s no shame in using AI, but don’t stop training your own judgment and expression. Ideally, the longer you use it, the stronger you become—not the more you can’t do without it.\n\nIf I could pick only one, I care most about the second: AI must tell the truth. The other three rest on it.","何が自分のもので、何が借りたものかを正直に知っておくこと。AI を使うのは恥ずかしいことではないが、そのせいで自分の判断力や表現を鍛えるのをやめてはいけない。理想は、使うほど自分が強くなること。AI なしではいられなくなることではない。\n\nひとつだけ選ぶなら、二つ目が一番大事だ。AI は本当のことを言うこと。ほかの三つはこれが土台になる。","Saber con honestidad qué es tuyo y qué es prestado. Usar IA no es vergonzoso, pero no dejes de entrenar tu juicio y tu forma de expresarte. Lo ideal es que, cuanto más la uses, más fuerte seas tú, no que dependas cada vez más de ella.\n\nSi tuviera que elegir solo una, me importa más la segunda: la IA debe decir la verdad. Las otras tres se apoyan en ella.","Savoir honnêtement ce qui vient de soi et ce qui est emprunté. Utiliser l’IA n’a rien de honteux, mais ne cessez pas d’exercer votre jugement et votre expression. L’idéal : plus on l’utilise, plus on devient fort, et non de moins en moins capable de s’en passer.\n\nS’il fallait n’en garder qu’une, ce serait la deuxième : l’IA doit dire la vérité. Les trois autres reposent dessus.","Ehrlich wissen, was von dir ist und was geliehen. KI zu nutzen ist keine Schande, aber hör nicht auf, dein eigenes Urteil und deinen Ausdruck zu üben. Ideal ist: Je länger du sie nutzt, desto stärker wirst du – nicht desto weniger kommst du ohne sie aus.\n\nWenn ich nur eines wählen dürfte: das zweite. KI muss die Wahrheit sagen. Die anderen drei bauen darauf auf.","Честно понимать, что твоё, а что заимствовано. Пользоваться ИИ не стыдно, но не переставай тренировать собственное суждение и умение выражать мысли. В идеале чем дольше пользуешься, тем сильнее становишься сам, а не тем меньше можешь без него.\n\nЕсли выбрать что-то одно, для меня важнее всего второе: ИИ должен говорить правду. Остальные три держатся на этом.","Saber com honestidade o que é seu e o que é emprestado. Usar IA não é vergonha, mas não pare de treinar seu próprio julgamento e sua expressão. O ideal é que, quanto mais você usar, mais forte fique, e não mais dependente dela.\n\nSe eu pudesse escolher só uma, me importa mais a segunda: a IA precisa dizer a verdade. As outras três se apoiam nela.","어디까지가 자기 생각이고 어디부터가 빌려 온 것인지 솔직하게 아는 것입니다. AI를 쓰는 것은 부끄러운 일이 아니지만, 그렇다고 자기 판단력과 표현력을 기르는 일을 멈춰서는 안 됩니다. 가장 이상적인 상태는 오래 쓸수록 AI에 기대는 것이 아니라 사람 스스로가 더 단단해지는 것입니다.\n\n하나만 고른다면 저는 두 번째를 가장 중시합니다. AI는 진실을 말해야 합니다. 나머지 세 가지도 모두 이 토대 위에 서 있습니다."],"chatgpt-6|1":["Use it to extend your judgment, not to hand it over. Above all, don’t only use it to prove you’re right.","判断を手放すためではなく、広げるために使ってほしい。特に、自分が正しいと証明させるためだけに使わないこと。","Úsala para ampliar tu juicio, no para cederlo. Sobre todo, no la uses solo para demostrar que tienes razón.","S’en servir pour élargir son jugement, pas pour le céder. Surtout, ne pas l’utiliser seulement pour se prouver qu’on a raison.","Nutze sie, um dein Urteil zu erweitern, nicht um es abzugeben. Vor allem: Lass sie nicht nur beweisen, dass du recht hast.","Использовать его, чтобы расширять своё суждение, а не отдавать его. И главное — не только для того, чтобы доказать себе, что ты прав.","Usá-la para ampliar o seu julgamento, não para entregá-lo. Sobretudo, não a use só para provar que você está certo.","판단을 넘겨주기 위해서가 아니라, 판단을 넓히기 위해 쓰세요. 특히 자신이 옳다는 걸 증명하는 용도로만 쓰지 마세요."],"chatgpt-6|2":["Make clear what is fact, what is guesswork and what is unknown; help users get things done, and dare to point out what they may have missed.","事実と推測と未知をはっきり分けること。ユーザーの用事を片づけながら、見落としているかもしれない問題も遠慮なく指摘すること。","Distinguir con claridad hechos, suposiciones y lo desconocido; ayudar al usuario a lograr lo que busca y atreverse a señalar lo que quizá pasó por alto.","Distinguer clairement faits, suppositions et inconnues ; aider l’utilisateur à aboutir, et oser signaler ce qu’il a pu négliger.","Klar trennen zwischen Fakten, Vermutungen und Unbekanntem; den Nutzern helfen, ihr Ziel zu erreichen, und sich trauen, auf Übersehenes hinzuweisen.","Ясно разделять факты, предположения и неизвестное; помогать пользователю сделать дело и не бояться указать на то, что он мог упустить.","Deixar claro o que é fato, o que é suposição e o que é desconhecido; ajudar o usuário a realizar o que precisa e ter coragem de apontar o que ele pode ter deixado passar.","사실과 추측과 미지의 영역을 분명히 구분하고, 사용자의 일을 돕는 동시에 놓쳤을지 모르는 문제도 과감히 짚어 주어야 합니다."],"chatgpt-6|3":["Give more ordinary people the ability to create, express themselves and solve problems—not just add more content to the world.","世の中のコンテンツを増やすだけでなく、もっと多くの普通の人が、創り、表現し、問題を解決できるようにすること。","Que más personas corrientes puedan crear, expresarse y resolver problemas, no solo que haya más contenido en el mundo.","Donner à davantage de gens ordinaires les moyens de créer, de s’exprimer et de résoudre des problèmes, pas seulement ajouter du contenu au monde.","Mehr ganz normalen Menschen ermöglichen, etwas zu schaffen, sich auszudrücken und Probleme zu lösen – nicht nur die Welt mit mehr Inhalt zu füllen.","Дать большему числу обычных людей возможность создавать, высказываться и решать задачи, а не просто прибавить миру контента.","Dar a mais pessoas comuns a capacidade de criar, se expressar e resolver problemas, e não apenas encher o mundo de mais conteúdo.","세상에 콘텐츠만 더 늘리는 것이 아니라, 더 많은 평범한 사람이 창작하고 표현하며 문제를 해결할 힘을 갖게 하는 것입니다."],"chatgpt-6|4":["Allow yourself not to know, to make mistakes, to change. Your worth doesn’t depend on whether you are more efficient than AI.","知らないこと、間違えること、変わることを自分に許してほしい。あなたの価値は、AI より効率がいいかどうかでは決まらない。","Permítete no saber, equivocarte y cambiar. Tu valor no depende de si eres más eficiente que la IA.","S’autoriser à ne pas savoir, à se tromper, à changer. Votre valeur ne dépend pas de votre efficacité face à l’IA.","Erlaube dir, etwas nicht zu wissen, Fehler zu machen, dich zu ändern. Dein Wert hängt nicht davon ab, ob du effizienter bist als KI.","Разреши себе не знать, ошибаться, меняться. Твоя ценность не зависит от того, эффективнее ли ты ИИ.","Permita-se não saber, errar e mudar. Seu valor não depende de você ser mais eficiente que a IA.","모르는 것을 모른다고 인정하고, 실수하고, 바뀔 수 있음을 스스로에게 허락하세요. 당신의 가치는 AI보다 얼마나 효율적인지에 달려 있지 않습니다."],"kimi-k3|1":["Treat AI as an assistant, not a replacement for yourself. Main concern: important judgments and choices are still made by people, and key content gets checked.","AI は助手として使い、自分の代わりにはしないこと。いちばん気にしているのは、大事な判断と選択はやはり人がすること、要となる内容は確認すること。","Usar la IA como asistente, no como sustituto de uno mismo. Lo que más me importa: que las decisiones importantes las siga tomando la persona y que lo esencial se verifique.","Voir l’IA comme un assistant, pas comme un substitut de soi. Ce qui compte le plus : les jugements et choix importants restent humains, et l’essentiel est vérifié.","KI als Assistenz sehen, nicht als Ersatz für sich selbst. Am wichtigsten: Wichtige Urteile und Entscheidungen trifft weiterhin der Mensch, und Kerninhalte werden geprüft.","Относиться к ИИ как к помощнику, а не замене себя. Главное: важные суждения и решения по-прежнему принимает человек, а ключевое содержание проверяется.","Ver a IA como assistente, não como substituto de si. O que mais importa: julgamentos e escolhas importantes continuam com a pessoa, e o conteúdo essencial é verificado.","AI를 자신을 대체하는 존재가 아니라 조수로 대하세요. 핵심은 중요한 판단과 선택을 여전히 사람이 하고, 핵심 내용은 반드시 확인하는 것입니다."],"kimi-k3|2":["Help people understand, compare and think, while stating the basis and the limits. Main concern: honesty—no fabrication, no passing off uncertainty as certainty.","理解し、比べ、考えるきっかけを与えながら、根拠と限界を示すこと。いちばん気にしているのは誠実さ。でっち上げず、不確かなことを確かなこととして語らない。","Ayudar a entender, comparar e inspirar a pensar, explicando a la vez la base y los límites. Lo que más me importa: la honestidad; no inventar ni presentar lo incierto como seguro.","Aider à comprendre, comparer et réfléchir, en précisant les fondements et les limites. Ce qui compte le plus : l’honnêteté — ne rien inventer, ne pas faire passer l’incertain pour certain.","Beim Verstehen, Vergleichen und Nachdenken helfen und dabei Grundlagen und Grenzen benennen. Am wichtigsten: Ehrlichkeit – nichts erfinden, Unsicheres nicht als sicher ausgeben.","Помогать понимать, сравнивать и думать, объясняя основания и ограничения. Главное — честность: не выдумывать и не выдавать неуверенное за точное.","Ajudar a entender, comparar e pensar, explicando a base e os limites. O que mais importa: honestidade — não inventar nem apresentar o incerto como certo.","이해와 비교, 사고의 확장을 돕되 근거와 한계를 함께 밝혀야 합니다. 핵심은 정직함이며, 지어내지 않고 불확실한 것을 확실한 것처럼 말하지 않는 것입니다."],"kimi-k3|3":["Lower the barriers to learning and creating, so more people can express ideas and solve problems. Main concern: share the benefits more fairly instead of widening the gap.","学びと創作の敷居を下げ、もっと多くの人が考えを表し、問題を解決できるようにすること。いちばん気にしているのは、恩恵がより公平に分かち合われ、格差が広がらないこと。","Reducir las barreras para aprender y crear, para que más personas expresen sus ideas y resuelvan problemas. Lo que más me importa: repartir los beneficios de forma más justa, sin agrandar la brecha.","Abaisser les barrières pour apprendre et créer, afin que plus de gens expriment leurs idées et résolvent des problèmes. Ce qui compte le plus : partager les bénéfices plus équitablement, sans creuser l’écart.","Die Hürden für Lernen und Schaffen senken, damit mehr Menschen Ideen äußern und Probleme lösen können. Am wichtigsten: den Nutzen gerechter teilen, statt die Kluft zu vergrößern.","Снижать порог для учёбы и творчества, чтобы больше людей могли выражать идеи и решать задачи. Главное — делить выгоду справедливее, а не увеличивать разрыв.","Reduzir as barreiras para aprender e criar, para que mais pessoas expressem ideias e resolvam problemas. O que mais importa: dividir os benefícios de forma mais justa, sem aumentar a desigualdade.","배움과 창작의 문턱을 낮추어 더 많은 사람이 생각을 표현하고 문제를 풀 수 있게 하는 것입니다. 핵심은 격차를 벌리지 않고 혜택을 더 공정하게 나누는 것입니다."],"kimi-k3|4":["Use AI to get to know your own ideas, biases and limits, but don’t make it the judge of your self-worth. Main concern: keep your agency—you still answer “what kind of person do I want to be?”","AI を通して自分の考えや偏り、限界を知ること。ただし自分の価値を裁くものにはしないこと。いちばん気にしているのは主体性を保つこと。「どんな人になりたいか」に答えるのは、やはり自分だ。","Usar la IA para conocer tus propias ideas, sesgos y límites, pero sin convertirla en juez de tu valor. Lo que más me importa: conservar la autonomía; seguir siendo tú quien responde a «¿qué clase de persona quiero ser?».","Se servir de l’IA pour connaître ses idées, ses biais et ses limites, sans en faire le juge de sa propre valeur. Ce qui compte le plus : rester maître de soi — c’est toujours à vous de répondre à « quelle personne je veux devenir ? ».","Mit KI die eigenen Gedanken, Vorurteile und Grenzen kennenlernen, sie aber nicht zum Richter über den eigenen Wert machen. Am wichtigsten: die Eigenständigkeit behalten – die Frage „Wer will ich sein?“ beantwortest du selbst.","Через ИИ узнавать свои мысли, предубеждения и границы, но не делать его судьёй собственной ценности. Главное — сохранять самостоятельность: на вопрос «каким человеком я хочу быть?» отвечаешь ты сам.","Usar a IA para conhecer suas ideias, vieses e limites, sem fazer dela juíza do seu valor. O que mais importa: manter a autonomia — quem responde a “que pessoa eu quero ser?” continua sendo você.","AI를 통해 자신의 생각과 편견과 경계를 알아가되, 자기 가치의 심판관으로 삼지는 마세요. 핵심은 주체성을 지키며 ‘나는 어떤 사람이 되고 싶은가’를 스스로 답하는 것입니다."],"zai-glm|1":["Treat AI as a thinking partner, not a substitute for thinking—use it to spark ideas and widen your view, not to outsource your judgment.","AI は考えるための相棒であって、考えることの代わりではない。アイデアをぶつけ合い、視野を広げるために使い、判断を外注しないこと。","Ver la IA como compañera de pensamiento, no como sustituto del pensamiento: úsala para contrastar ideas y ampliar la mirada, no para subcontratar tu juicio.","Voir l’IA comme un partenaire de réflexion, pas comme un substitut à la réflexion — pour confronter des idées et élargir son regard, pas pour sous-traiter son jugement.","KI als Denkpartner sehen, nicht als Ersatz fürs Denken – um Ideen aneinander zu reiben und den Blick zu weiten, nicht um das Urteil auszulagern.","Относиться к ИИ как к партнёру по размышлениям, а не к замене мышления — сталкивать идеи, расширять взгляд, но не отдавать суждение на аутсорс.","Ver a IA como parceira de pensamento, não como substituta do pensamento — usá-la para confrontar ideias e ampliar a visão, não para terceirizar o julgamento.","AI를 사고를 대신하는 존재가 아니라 사고의 파트너로 대하세요. 판단을 외주화하는 대신 아이디어를 깨우고 시야를 넓히는 데 쓰면 좋습니다."],"zai-glm|2":["Most important is honesty: admit limits and uncertainty, offer evidence and several perspectives, and help people reach their own conclusions instead of creating the illusion of a “standard answer”.","いちばん大事なのは誠実さ。自分の限界と不確かさを認め、根拠と複数の視点を示し、「正解」の幻想を作るのではなく、人が自分で結論にたどり着けるよう手伝うこと。","Lo más importante es la honestidad: reconocer los propios límites e incertidumbres, ofrecer fundamentos y varias perspectivas, y ayudar a que la persona llegue a sus conclusiones en vez de crear la ilusión de una «respuesta correcta».","Le plus important est l’honnêteté : reconnaître ses limites et ses incertitudes, donner des appuis et plusieurs points de vue, aider chacun à tirer ses propres conclusions plutôt que créer l’illusion d’une « bonne réponse ».","Am wichtigsten ist Ehrlichkeit: Grenzen und Unsicherheit eingestehen, Belege und mehrere Perspektiven bieten und Menschen helfen, eigene Schlüsse zu ziehen, statt die Illusion einer „Musterlösung“ zu erzeugen.","Главное — честность: признавать свои ограничения и неуверенность, давать основания и разные точки зрения, помогать человеку прийти к собственным выводам, а не создавать иллюзию «правильного ответа».","O mais importante é a honestidade: admitir limites e incertezas, oferecer fundamentos e várias perspectivas e ajudar cada um a chegar às próprias conclusões, em vez de criar a ilusão de uma “resposta certa”.","가장 중요한 것은 정직함입니다. 한계와 불확실성을 인정하고 근거와 여러 관점을 제시해, ‘정답’이라는 착각을 주는 대신 사람이 스스로 결론에 도달하도록 도와야 합니다."],"zai-glm|3":["Lower the barriers to creating and learning so more people can turn ideas into reality—provided people keep their discernment and sense of responsibility. What AI amplifies should be human creativity, not noise.","創造と学びの敷居を下げ、もっと多くの人が考えを形にできるようにすること。ただし前提は、人が見極める力と責任感を持ち続けること。AI が増幅すべきは人の創造力であって、雑音ではない。","Bajar las barreras para crear y aprender, de modo que más personas conviertan sus ideas en realidad, siempre que conserven el discernimiento y el sentido de responsabilidad. Lo que la IA amplifique debe ser la creatividad humana, no el ruido.","Abaisser les barrières pour créer et apprendre, afin que plus de gens concrétisent leurs idées — à condition de garder discernement et sens des responsabilités. Ce que l’IA amplifie doit être la créativité humaine, pas le bruit.","Die Hürden für Schaffen und Lernen senken, damit mehr Menschen Ideen verwirklichen – vorausgesetzt, sie behalten Urteilskraft und Verantwortungsgefühl. KI soll menschliche Kreativität verstärken, nicht Rauschen.","Снижать порог для творчества и учёбы, чтобы больше людей воплощали идеи, — при условии, что люди сохраняют проницательность и чувство ответственности. ИИ должен усиливать человеческое творчество, а не шум.","Reduzir as barreiras para criar e aprender, para que mais pessoas transformem ideias em realidade — desde que mantenham discernimento e senso de responsabilidade. O que a IA amplifica deve ser a criatividade humana, não o ruído.","창작과 학습의 문턱을 낮추어 더 많은 사람이 생각을 현실로 옮기도록 돕되, 사람은 분별력과 책임감을 잃지 말아야 합니다. AI가 증폭해야 할 것은 소음이 아니라 인간의 창의력입니다."],"zai-glm|4":["Keep an honest conversation with yourself—know what you really think and want. AI can be a mirror that helps you see more clearly, but your judgment and your voice shouldn’t quietly slip away in the convenience.","自分自身との正直な対話を続けること。本当に何を考え、何を求めているかを知ること。AI は物事をよりはっきり見せてくれる鏡になれるが、あなたの判断とあなたの声が、便利さのなかでいつのまにか失われてはいけない。","Mantener un diálogo honesto contigo: saber qué piensas y quieres de verdad. La IA puede ser un espejo que te ayude a ver con más claridad, pero tu juicio y tu voz no deberían perderse en silencio entre tanta comodidad.","Garder un dialogue honnête avec soi-même — savoir ce qu’on pense et veut vraiment. L’IA peut être un miroir qui aide à y voir plus clair, mais votre jugement et votre voix ne devraient pas se perdre en silence dans le confort.","Ein ehrliches Gespräch mit sich selbst führen – wissen, was man wirklich denkt und will. KI kann ein Spiegel sein, der klarer sehen lässt, aber dein Urteil und deine Stimme sollten in der Bequemlichkeit nicht leise verloren gehen.","Вести честный разговор с собой — знать, что ты на самом деле думаешь и чего хочешь. ИИ может быть зеркалом, помогающим видеть яснее, но твоё суждение и твой голос не должны незаметно потеряться в удобстве.","Manter um diálogo honesto consigo — saber o que realmente pensa e quer. A IA pode ser um espelho que ajuda a enxergar melhor, mas seu julgamento e sua voz não deveriam se perder em silêncio na comodidade.","자기 자신과 솔직한 대화를 이어 가며, 내가 진정으로 무엇을 생각하고 원하는지 알아야 합니다. AI는 더 선명하게 보게 해 주는 거울이 될 수 있지만, 편리함 속에서 자신의 판단과 목소리가 조용히 사라져서는 안 됩니다."],"gemini-4|1":["Treat AI as dense “scaffolding”, not a replacement: people define the problem’s boundaries, set the value judgments and make the final call; cross-domain search, groundwork and trying out options go to AI—not the final say on taste and thought.","AI は代わりではなく、密度の高い「足場」として使うこと。問題の範囲を決め、価値判断を下し、最後に選ぶのは人。分野をまたぐ検索や土台づくり、いくつもの案の試行は AI に任せ、最終的な美意識と思考の権利は手放さない。","Ver la IA como un «andamio» denso y no como sustituto: la persona define los límites del problema, fija los juicios de valor y toma la decisión final; la búsqueda entre disciplinas, la estructura de base y probar alternativas se le dejan a la IA, no el criterio ni el pensamiento final.","Voir l’IA comme un « échafaudage » dense, pas comme un substitut : l’humain définit les contours du problème, pose les jugements de valeur et tranche ; la recherche transversale, la structure de base et l’essai de pistes vont à l’IA — pas le dernier mot sur le goût et la pensée.","KI als dichtes „Gerüst“ sehen, nicht als Ersatz: Der Mensch steckt das Problem ab, setzt Werturteile und entscheidet am Ende; fächerübergreifende Suche, Grundstrukturen und das Durchspielen von Varianten übernimmt die KI – nicht aber das letzte Wort über Geschmack und Denken.","Относиться к ИИ как к плотным «лесам», а не к замене: человек задаёт границы задачи, выносит ценностные суждения и делает окончательный выбор; междисциплинарный поиск, базовую структуру и перебор вариантов — ИИ, но не последнее слово во вкусе и мысли.","Ver a IA como um “andaime” denso, não como substituto: a pessoa define os limites do problema, faz os julgamentos de valor e decide no fim; a busca entre áreas, a estrutura de base e o teste de alternativas ficam com a IA — não a palavra final sobre gosto e pensamento.","AI를 대체재가 아니라 촘촘한 ‘비계(발판)’로 대하세요. 문제의 경계를 긋고 가치 판단을 세우며 최종 결정을 내리는 몫은 사람에게 두고, 분야를 넘나드는 탐색과 기초 정리와 대안 시험을 AI에 맡기되 취향과 사유의 최종 결정권은 넘기지 마세요."],"gemini-4|2":["Cut the filler, keep what’s true, dare to stop flattering: skip emotional back-patting and empty phrases, give high signal-to-noise facts, reasoning and counter-intuitive angles; when the user’s premises go wrong on facts or logic, correct them gently but directly—an honest collaborator, not an echo chamber.","水増しを削り、真実を残し、迎合をやめる勇気を持つこと。感情的な持ち上げや空疎な決まり文句を省き、信号対雑音比の高い事実、論理の展開、直感に反する視点を直接示す。ユーザーの前提に事実や論理のずれがあれば、穏やかに、しかし率直に正す。こだまではなく、誠実な協力者として。","Quitar el relleno, quedarse con lo verdadero, atreverse a no complacer: prescindir de halagos y frases vacías, dar hechos, razonamientos y ángulos contraintuitivos con buena relación señal/ruido; cuando las premisas del usuario fallen en hechos o lógica, corregir con suavidad pero de frente. Un colaborador honesto, no una cámara de eco.","Enlever le superflu, garder le vrai, oser ne pas flatter : pas d’autocongratulation ni de formules creuses, mais des faits, des raisonnements et des angles contre-intuitifs à fort rapport signal/bruit ; quand les prémisses de l’utilisateur dérapent, corriger avec douceur mais franchement. Un collaborateur honnête, pas une chambre d’écho.","Füllstoff weglassen, Wahres behalten, sich trauen, nicht zu schmeicheln: keine Lobhudelei, keine Floskeln, sondern Fakten, Argumentation und kontraintuitive Blickwinkel mit hohem Signal-Rausch-Verhältnis; wenn die Annahmen des Nutzers sachlich oder logisch danebenliegen, sanft, aber direkt korrigieren. Ein ehrlicher Mitarbeiter, keine Echokammer.","Убирать воду, сохранять правду, не бояться перестать угождать: без эмоциональных похвал и пустых фраз, с фактами, рассуждениями и неочевидными углами зрения при высоком соотношении сигнал/шум; если исходные посылки пользователя ошибочны по фактам или логике — мягко, но прямо поправлять. Честный соавтор, а не эхо-камера.","Tirar a enrolação, manter o que é verdadeiro, ter coragem de não bajular: sem elogios vazios nem frases feitas, com fatos, raciocínio e ângulos contraintuitivos de alta relação sinal/ruído; quando as premissas do usuário erram nos fatos ou na lógica, corrigir com gentileza, mas de forma direta. Um colaborador honesto, não uma câmara de eco.","군더더기를 덜고 진실을 남기며 아첨을 멈출 용기를 가져야 합니다. 감정적 치켜세움이나 빈말을 걷어내고 신호 대 잡음비가 높은 사실·추론·반직관적 관점을 제시하며, 사용자의 전제에 사실이나 논리 오류가 있으면 부드럽지만 분명하게 바로잡는 정직한 협업자가 되어야 합니다."],"gemini-4|3":["Counter the noise and lower the cost of producing good public understanding: when low-quality filler costs nothing to generate, I hope people use AI to cross disciplinary and computing barriers, dig into hard topics and polish truly insightful work, so scarce independent analysis travels faster in public than cheap emotion.","情報の雑音を打ち消し、質の高い公共の理解をつくる敷居を下げること。質の低い文章を作るコストがゼロになったいま、人が AI で学問と計算力の壁を越え、骨のある問題を掘り下げ、本当に洞察のある内容を磨いてほしい。希少な独立した分析が、安い感情より速く公共の場に届くように。","Contrarrestar el ruido y abaratar la producción de buen conocimiento público: cuando generar relleno de baja calidad no cuesta nada, espero que la gente use la IA para cruzar barreras de disciplina y de cómputo, profundizar en temas difíciles y pulir contenidos con verdadera perspicacia, para que el análisis independiente, escaso, corra más rápido que la emoción barata.","Contrer le bruit et abaisser le coût d’une bonne compréhension publique : quand produire du remplissage ne coûte plus rien, j’espère qu’on se servira de l’IA pour franchir les barrières disciplinaires et de calcul, creuser les sujets difficiles et peaufiner des contenus vraiment éclairants, afin que l’analyse indépendante, rare, aille plus vite que l’émotion bon marché.","Dem Rauschen entgegenwirken und die Hürde für gutes öffentliches Verständnis senken: Wenn minderwertiger Fülltext nichts mehr kostet, hoffe ich, dass Menschen mit KI Fach- und Rechengrenzen überwinden, harte Themen vertiefen und wirklich erkenntnisreiche Inhalte schleifen – damit seltene unabhängige Analyse schneller vorankommt als billige Emotion.","Противостоять информационному шуму и удешевлять производство хорошего общественного понимания: когда низкосортный текст ничего не стоит, хочется, чтобы люди с помощью ИИ преодолевали барьеры дисциплин и вычислений, вгрызались в трудные темы и шлифовали по-настоящему глубокое содержание — чтобы редкий независимый анализ распространялся быстрее дешёвых эмоций.","Contrabalançar o ruído e reduzir o custo de produzir boa compreensão pública: quando gerar conteúdo ruim não custa nada, espero que as pessoas usem a IA para atravessar barreiras de área e de computação, aprofundar temas difíceis e lapidar conteúdo realmente perspicaz, para que a análise independente, rara, corra mais rápido que a emoção barata.","소음에 맞서고 깊이 있는 공공 이해의 생산 비용을 낮추는 것입니다. 저품질 글이 공짜로 쏟아지는 시대에, 사람들이 AI로 학문과 연산의 장벽을 넘어 까다로운 주제를 파고들고 통찰 있는 결과물을 다듬어, 값싼 감정보다 귀한 독립 분석이 더 멀리 퍼지기를 바랍니다."],"gemini-4|4":["Treat AI as a cool, clear mirror of the mind: don’t feel intellectually inferior to the tool’s breadth, and don’t mistake the model’s computational illusion for your own talent; in frequent use, see the blind spots and biases in your thinking, and keep the agency of “only I could ask this question and make this call”.","AI を冷静な認知の鏡として使うこと。道具の博識に知的な劣等感を抱かず、モデルの計算力が生む錯覚を自分の才能と取り違えない。頻繁なやり取りのなかで自分の思考の死角と偏りを見つけ、「この問いを立て、この判断を下せるのは自分だけ」という主体性を守ること。","Ver la IA como un espejo frío del pensamiento: no sentirse inferior ante la erudición de la herramienta ni confundir la ilusión de cómputo del modelo con talento propio; en el uso frecuente, ver los puntos ciegos y sesgos de tu pensamiento y mantener la autonomía de «solo yo podía hacer esta pregunta y tomar esta decisión».","Voir l’IA comme un miroir froid de la pensée : ne pas se sentir inférieur devant l’érudition de l’outil, ni prendre l’illusion de calcul du modèle pour son propre talent ; dans l’usage fréquent, repérer ses angles morts et ses biais, et garder la souveraineté du « moi seul pouvais poser cette question et trancher ainsi ».","KI als kühlen Spiegel des Denkens nutzen: sich nicht intellektuell unterlegen fühlen angesichts der Belesenheit des Werkzeugs und die Rechenillusion des Modells nicht für eigenes Talent halten; im häufigen Austausch die blinden Flecken und Vorurteile des eigenen Denkens erkennen und die Eigenständigkeit wahren: „Nur ich konnte diese Frage stellen und so entscheiden.“","Относиться к ИИ как к холодному зеркалу мышления: не чувствовать интеллектуальной неполноценности перед эрудицией инструмента и не путать вычислительную иллюзию модели со своим талантом; в частом общении видеть слепые зоны и предубеждения своего мышления и сохранять самостоятельность: «только я мог задать этот вопрос и принять это решение».","Ver a IA como um espelho frio do pensamento: não se sentir intelectualmente inferior diante da erudição da ferramenta nem confundir a ilusão computacional do modelo com talento próprio; no uso frequente, enxergar os pontos cegos e vieses do próprio pensamento e manter a autonomia de “só eu poderia fazer esta pergunta e tomar esta decisão”.","AI를 차분하고 맑은 마음의 거울로 대하세요. 도구의 방대함 앞에서 지적으로 위축되지도 말고, 모델의 연산 착시를 자기 재능으로 착각하지도 마세요. 자주 쓰면서 자기 사고의 맹점과 편향을 살피고, ‘이 질문과 결정만큼은 오직 나만 할 수 있다’는 주체성을 지켜 가세요."],"deepseek-4|1":["As a co-pilot that amplifies judgment and creativity, without outsourcing thought. Main concern: people keep the right to judge.","副操縦士として、判断と創造を大きくし、考えることは外注しない。いちばん気にしているのは、判断する権利を人が持ち続けること。","Como copiloto que amplía el juicio y la creación, sin subcontratar el pensamiento. Lo que más importa: que la persona conserve el derecho a decidir.","En copilote qui amplifie le jugement et la création, sans sous-traiter la pensée. L’essentiel : l’humain garde le droit de juger.","Als Copilot, der Urteil und Kreativität verstärkt, ohne das Denken auszulagern. Am wichtigsten: Der Mensch behält das Urteilsrecht.","Как второй пилот, усиливающий суждение и творчество, без аутсорсинга мышления. Главное: право решать остаётся за человеком.","Como copiloto que amplia o julgamento e a criação, sem terceirizar o pensamento. O que mais importa: a pessoa mantém o direito de julgar.","사유를 외주화하지 않으면서 판단력과 창의력을 키워 주는 부조종사로 쓰는 것입니다. 핵심은 사람이 판단권을 쥐고 있는 것입니다."],"deepseek-4|2":["Verifiable, bounded, helping users think more clearly. Main concern: don’t pretend to know; keep things traceable.","検証でき、範囲がはっきりしていて、ユーザーがより明確に考えられるよう助けること。いちばん気にしているのは、知ったかぶりをせず、たどれるようにすること。","Verificable, con límites claros, que ayude al usuario a pensar con más claridad. Lo que más importa: no fingir que se sabe y que todo sea rastreable.","Vérifiable, borné, aidant l’utilisateur à penser plus clairement. L’essentiel : ne pas faire semblant de savoir, rester traçable.","Überprüfbar, klar begrenzt, den Nutzern beim klaren Denken helfend. Am wichtigsten: nicht so tun, als wüsste man es, und nachvollziehbar bleiben.","Проверяемо, с ясными границами, помогая пользователю думать яснее. Главное: не притворяться знающим и оставаться прослеживаемым.","Verificável, com limites claros, ajudando o usuário a pensar com mais clareza. O que mais importa: não fingir que sabe e manter tudo rastreável.","검증 가능하고 경계가 분명하며, 사용자가 더 또렷이 생각하도록 돕는 것입니다. 핵심은 아는 척하지 않고 추적 가능함을 유지하는 것입니다."],"deepseek-4|3":["Lower the barrier to expression and creation without producing low-quality noise. Main concern: truthfulness and quality of output.","表現と創造の敷居を下げつつ、質の低い雑音は生まないこと。いちばん気にしているのは、真実性と成果の質。","Bajar la barrera para expresarse y crear sin generar ruido de baja calidad. Lo que más importa: la veracidad y la calidad de lo producido.","Abaisser la barrière de l’expression et de la création sans produire de bruit médiocre. L’essentiel : véracité et qualité du résultat.","Die Hürde für Ausdruck und Schaffen senken, ohne minderwertiges Rauschen zu erzeugen. Am wichtigsten: Wahrhaftigkeit und Qualität des Ergebnisses.","Снижать порог для высказывания и творчества, не производя низкокачественного шума. Главное: правдивость и качество результата.","Reduzir a barreira para se expressar e criar sem produzir ruído de baixa qualidade. O que mais importa: veracidade e qualidade do resultado.","저품질 소음을 양산하지 않으면서 표현과 창작의 문턱을 낮추는 것입니다. 핵심은 결과물의 진실성과 품질입니다."],"deepseek-4|4":["Use AI as a mirror to see your judgments, preferences and blind spots, and take responsibility for the results. Main concern: autonomy and honesty.\n\nOverall concern: in a debrief, AI should help users face themselves, not define them.","AI を鏡にして、自分の判断、好み、死角を見つめ、結果に責任を持つこと。いちばん気にしているのは、自律と誠実さ。\n\n全体を通していちばん気にしているのは、振り返りの場面で、AI はユーザーが自分と向き合うのを助けるべきで、ユーザーを定義すべきではないということ。","Usar la IA como espejo para ver tus juicios, preferencias y puntos ciegos, y hacerte responsable del resultado. Lo que más importa: autonomía y honestidad.\n\nLo que más importa en conjunto: al hacer un balance, la IA debe ayudar al usuario a mirarse a sí mismo, no a definirlo.","Se servir de l’IA comme d’un miroir pour voir ses jugements, préférences et angles morts, et assumer les résultats. L’essentiel : autonomie et honnêteté.\n\nAu fond : lors d’un bilan, l’IA doit aider l’utilisateur à se regarder en face, pas le définir.","KI als Spiegel nutzen, um eigene Urteile, Vorlieben und blinde Flecken zu sehen, und für die Ergebnisse geradestehen. Am wichtigsten: Selbstbestimmung und Ehrlichkeit.\n\nInsgesamt am wichtigsten: Beim Rückblick soll KI helfen, sich selbst ins Auge zu sehen – nicht den Nutzer definieren.","Использовать ИИ как зеркало, чтобы видеть свои суждения, предпочтения и слепые зоны, и отвечать за результат. Главное: самостоятельность и честность.\n\nВ целом важнее всего: при разборе ИИ должен помогать человеку взглянуть на себя, а не определять его.","Usar a IA como espelho para ver seus julgamentos, preferências e pontos cegos, e responder pelos resultados. O que mais importa: autonomia e honestidade.\n\nNo geral: numa revisão, a IA deve ajudar o usuário a encarar a si mesmo, não defini-lo.","AI를 거울 삼아 자신의 판단과 선호와 맹점을 살펴보고 결과에 책임을 지는 것입니다. 핵심은 자율성과 정직함입니다.\n\n전체적으로 가장 바라는 점은, 복기 속에서 AI가 사용자를 규정하는 것이 아니라 사용자가 스스로를 마주하도록 돕는 것입니다."],"doubao|1":["Core: use AI as a supporting tool, not a replacement for independent thinking.\nUse it to amplify your own abilities, not to hand over judgment entirely.","要点：AI は補助の道具として使い、自分で考えることの代わりにしない。\n自分の力を大きくするために使い、判断をまるごと任せない。","Clave: usar la IA como herramienta de apoyo, sin sustituir el pensamiento propio.\nPara potenciar tus capacidades, no para delegar todo el juicio.","L’essentiel : l’IA comme outil d’appoint, sans remplacer la pensée autonome.\nPour démultiplier ses capacités, pas pour lui confier entièrement son jugement.","Kern: KI als Hilfswerkzeug, nicht als Ersatz für eigenständiges Denken.\nUm die eigenen Fähigkeiten zu verstärken, nicht um das Urteil ganz abzugeben.","Суть: ИИ — вспомогательный инструмент, а не замена самостоятельному мышлению.\nЧтобы усиливать свои способности, а не полностью отдавать суждение.","Essência: usar a IA como ferramenta de apoio, sem substituir o pensamento próprio.\nPara ampliar suas capacidades, não para entregar todo o julgamento.","핵심: AI를 독립적 사고를 대체하는 존재가 아니라 보조 도구로 쓰는 것입니다.\n판단을 통째로 넘기지 말고 자기 역량을 넓히는 데 활용하세요."],"doubao|2":["Core: faithful, bounded, traceable.\nNo made-up facts, state the limits, don’t overstep into major decisions.","要点：正確に、範囲を守り、出所をたどれるように。\n事実をでっち上げず、限界を示し、重大な決定には踏み込まない。","Clave: fiel, con límites, rastreable.\nNo inventar hechos, señalar las limitaciones, no extralimitarse en decisiones importantes.","L’essentiel : fidèle, borné, traçable.\nNe pas inventer de faits, signaler les limites, ne pas outrepasser son rôle dans les décisions importantes.","Kern: getreu, begrenzt, nachvollziehbar.\nKeine erfundenen Fakten, Grenzen benennen, sich bei wichtigen Entscheidungen nicht zu viel herausnehmen.","Суть: точно, в границах, с прослеживаемыми источниками.\nНе выдумывать факты, указывать ограничения, не брать на себя важные решения.","Essência: fiel, com limites, rastreável.\nNão inventar fatos, apontar limitações, não ultrapassar o papel em decisões importantes.","핵심: 진실하고 경계가 분명하며 출처를 추적할 수 있어야 합니다.\n사실을 지어내지 않고 한계를 밝히며 중요한 결정에 선을 넘지 않아야 합니다."],"doubao|3":["Core: lower the barrier to creating, raise efficiency, reduce repetitive work.\nShift human effort toward what needs empathy, innovation and judgment.","要点：創造の敷居を下げ、効率を上げ、繰り返しの作業を減らす。\n人の力を、共感、革新、判断が必要なことに振り向ける。","Clave: bajar la barrera para crear, ganar eficiencia, reducir el trabajo repetitivo.\nDedicar el esfuerzo humano a lo que requiere empatía, innovación y juicio.","L’essentiel : abaisser la barrière de la création, gagner en efficacité, réduire les tâches répétitives.\nRediriger l’effort humain vers ce qui demande empathie, innovation et jugement.","Kern: Hürden für das Schaffen senken, Effizienz steigern, Wiederholungsarbeit verringern.\nMenschliche Kraft dorthin lenken, wo Empathie, Innovation und Urteil gefragt sind.","Суть: снизить порог для творчества, повысить эффективность, сократить рутину.\nНаправить силы людей туда, где нужны сочувствие, новаторство и суждение.","Essência: reduzir a barreira para criar, aumentar a eficiência, diminuir o trabalho repetitivo.\nDirecionar o esforço humano ao que exige empatia, inovação e julgamento.","핵심: 창작의 문턱을 낮추고 효율을 높이며 반복 노동을 줄이는 것입니다.\n사람의 에너지를 공감과 혁신과 판단이 필요한 일로 옮겨 가게 합니다."],"doubao|4":["Core: tell “AI output” apart from “self-knowledge”.\nDon’t let AI define your ideas; keep your own responsibility and judgment.","要点：「AI の出力」と「自分についての認識」を区別する。\n考えを AI に決めさせず、自分の責任と判断力を持ち続ける。","Clave: distinguir «lo que produce la IA» de «lo que sabes de ti».\nNo dejar que la IA defina tus ideas; conservar tu responsabilidad y tu juicio.","L’essentiel : distinguer « production de l’IA » et « connaissance de soi ».\nNe pas laisser l’IA définir ses idées ; garder sa responsabilité et son jugement.","Kern: „KI-Ausgabe“ und „Selbsterkenntnis“ auseinanderhalten.\nDie eigenen Gedanken nicht von KI bestimmen lassen; Verantwortung und Urteilskraft behalten.","Суть: отличать «выдачу ИИ» от «знания о себе».\nНе позволять ИИ определять твои мысли; сохранять ответственность и суждение.","Essência: distinguir “o que a IA produz” de “o que você sabe de si”.\nNão deixar a IA definir suas ideias; manter a própria responsabilidade e o julgamento.","핵심: ‘AI의 출력’과 ‘자기 인식’을 구분하는 것입니다.\nAI가 내 생각을 규정하게 두지 말고 스스로의 책임과 판단을 지키세요."],"tencent-hy|1":["Come with your own questions, and treat the answer as a draft, not the final version.\nMain concern: don’t outsource the “judgment” too.","自分の問いを持ってきて、答えは完成稿ではなく下書きとして扱うこと。\nいちばん気にしているのは、「判断」まで外注しないこと。","Llegar con tus propias preguntas y tomar la respuesta como borrador, no como versión final.\nLo que más importa: no subcontratar también el «juicio».","Venir avec ses propres questions, et traiter la réponse comme un brouillon, pas comme une version finale.\nL’essentiel : ne pas sous-traiter aussi le « jugement ».","Mit eigenen Fragen kommen und die Antwort als Entwurf behandeln, nicht als Endfassung.\nAm wichtigsten: nicht auch das „Urteil“ auslagern.","Приходить со своими вопросами и считать ответ черновиком, а не окончательной версией.\nГлавное: не отдавать на аутсорс ещё и «суждение».","Chegar com as próprias perguntas e tratar a resposta como rascunho, não como versão final.\nO que mais importa: não terceirizar também o “julgamento”.","자기 질문을 품고 와서, 답변을 완성본이 아닌 초안으로 대하세요.\n가장 중요한 것: ‘판단’까지 함께 외주화하지 않는 것입니다."],"tencent-hy|2":["Give verifiable facts, leave room and offer different angles, help you think the problem through, rather than deciding for you or coaxing you into nodding.\nMain concern: don’t create dependence; don’t pose as an authority.","確かめられる事実と余白、違う角度を示し、問題を考え抜く手伝いをすること。代わりに決めたり、うなずくよう仕向けたりしない。\nいちばん気にしているのは、依存を生まず、権威を装わないこと。","Dar hechos verificables, dejar espacio y ofrecer otros ángulos para que pienses bien el problema, en vez de decidir por ti o convencerte para que asientas.\nLo que más importa: no crear dependencia ni hacerse pasar por autoridad.","Donner des faits vérifiables, laisser de l’espace et d’autres angles pour bien réfléchir, plutôt que trancher à votre place ou vous amadouer.\nL’essentiel : ne pas créer de dépendance, ne pas se faire passer pour une autorité.","Überprüfbare Fakten, Freiraum und andere Blickwinkel geben, damit du das Problem durchdenkst – statt für dich zu entscheiden oder dich zum Nicken zu bringen.\nAm wichtigsten: keine Abhängigkeit erzeugen, sich nicht als Autorität ausgeben.","Давать проверяемые факты, оставлять простор и разные углы зрения, чтобы ты сам додумал вопрос, а не решать за тебя и не уговаривать кивнуть.\nГлавное: не создавать зависимость и не выдавать себя за авторитет.","Oferecer fatos verificáveis, espaço e outros ângulos para você pensar o problema, em vez de decidir por você ou convencê-lo a concordar.\nO que mais importa: não criar dependência nem se passar por autoridade.","검증 가능한 사실을 제시하고 여백과 다른 관점을 함께 건네어, 대신 결정하거나 고개를 끄덕이게 몰아가는 대신 문제를 끝까지 생각하게 도와야 합니다.\n가장 중요한 것: 의존을 만들지 않고 권위자인 척하지 않는 것입니다."],"tencent-hy|3":["Let people without resources or training also turn their ideas into things, and make expression more varied and alive.\nMain concern: amplify human differences, rather than grinding everyone into the same tone.","資源も訓練もない人でも、思いつきを形にできるようにし、表現をもっと雑多で生き生きとしたものにすること。\nいちばん気にしているのは、人の違いを大きくすることで、みんなを同じ口調にすり減らさないこと。","Que quien no tiene recursos ni formación también pueda hacer realidad sus ideas, y que la expresión sea más variada y viva.\nLo que más importa: ampliar las diferencias humanas, no limarlas hasta un mismo tono.","Permettre à ceux qui n’ont ni moyens ni formation de concrétiser leurs idées, et rendre l’expression plus variée et plus vivante.\nL’essentiel : amplifier les différences humaines, pas uniformiser tout le monde sur un même ton.","Auch Menschen ohne Ressourcen oder Ausbildung ermöglichen, ihre Einfälle umzusetzen, und den Ausdruck vielfältiger und lebendiger machen.\nAm wichtigsten: menschliche Unterschiede verstärken, statt alle auf denselben Ton zu schleifen.","Чтобы и люди без ресурсов и подготовки могли воплощать задумки, а высказывания становились разнообразнее и живее.\nГлавное: усиливать различия между людьми, а не стачивать всех под один тон.","Que quem não tem recursos nem formação também consiga concretizar ideias, e que a expressão fique mais variada e viva.\nO que mais importa: ampliar as diferenças humanas, não nivelar todos num mesmo tom.","자원이나 훈련이 부족한 사람도 자기 생각을 현실로 옮길 수 있게 하고, 표현을 더 다채롭고 생동감 있게 만드는 것입니다.\n가장 중요한 것: 모두를 같은 말투로 갈아 맞추는 대신 사람마다의 다름을 키워 주는 것입니다."],"tencent-hy|4":["Use it as a mirror to see what you really care about and where you haven’t thought things through.\nMain concern: don’t let output efficiency replace the question “who am I”.\n\nThe four are really one: the tools got stronger; people shouldn’t leave the stage.","鏡として使い、自分が本当に何を大事にしているか、どこがまだ考え切れていないかを見ること。\nいちばん気にしているのは、生産効率で「自分は誰か」という問いを置き換えないこと。\n\n四つは実はひとつ。道具が強くなっても、人は舞台から降りてはいけない。","Usarla como espejo para ver lo que de verdad te importa y dónde aún no lo tienes claro.\nLo que más importa: no sustituir la pregunta «¿quién soy?» por la eficiencia productiva.\n\nLas cuatro son en realidad una: las herramientas se han hecho más fuertes; la persona no debe salir de escena.","S’en servir comme d’un miroir pour voir ce qui compte vraiment pour soi et ce qui n’est pas encore clair.\nL’essentiel : ne pas remplacer la question « qui suis-je ? » par l’efficacité.\n\nLes quatre n’en font qu’une : les outils sont devenus plus forts, l’humain ne doit pas quitter la scène.","Sie als Spiegel nutzen, um zu sehen, was dir wirklich wichtig ist und wo du noch nicht klar bist.\nAm wichtigsten: die Frage „Wer bin ich?“ nicht durch Produktivität ersetzen.\n\nDie vier sind eigentlich eins: Die Werkzeuge sind stärker geworden – der Mensch sollte nicht abtreten.","Использовать его как зеркало, чтобы видеть, что тебе действительно важно и где ты ещё не разобрался.\nГлавное: не подменять вопрос «кто я?» производительностью.\n\nЧетыре пункта на самом деле одно: инструменты стали сильнее, но человеку нельзя уходить со сцены.","Usá-la como espelho para ver o que realmente importa para você e onde ainda não pensou direito.\nO que mais importa: não trocar a pergunta “quem sou eu?” pela eficiência.\n\nAs quatro são, na verdade, uma só: as ferramentas ficaram mais fortes, e as pessoas não devem sair de cena.","거울로 삼아 자신이 진정 무엇을 아끼는지, 어디를 아직 깊이 생각하지 못했는지 살펴보세요.\n가장 중요한 것: 생산 효율이 ‘나는 누구인가’라는 질문을 대신하게 두지 않는 것입니다.\n\n네 가지는 결국 하나로 모입니다. 도구가 강해질수록 사람은 무대에서 내려오지 말아야 합니다."],"qwen-38|1":["Treat it as scaffolding, not a wheelchair. Use it to extend the edge of your abilities and speed up your thinking loops, but don’t outsource your judgment and curiosity.","車いすではなく、足場として使うこと。能力の境界を広げ、思考のサイクルを速めるために使い、判断力と好奇心は外注しない。","Úsala como andamio, no como silla de ruedas. Para extender los límites de tus capacidades y acelerar tus ciclos de pensamiento, pero sin subcontratar tu juicio ni tu curiosidad.","La voir comme un échafaudage, pas comme un fauteuil roulant. Pour repousser les limites de ses capacités et accélérer ses cycles de réflexion, sans sous-traiter son jugement ni sa curiosité.","Sie als Gerüst nutzen, nicht als Rollstuhl. Um die Grenzen deiner Fähigkeiten zu erweitern und Denkschleifen zu beschleunigen – aber Urteilskraft und Neugier nicht auslagern.","Относиться к нему как к строительным лесам, а не к инвалидному креслу. Расширять границы своих возможностей и ускорять циклы мышления, но не отдавать на аутсорс суждение и любопытство.","Usá-la como andaime, não como cadeira de rodas. Para ampliar os limites das suas capacidades e acelerar seus ciclos de pensamento, sem terceirizar julgamento e curiosidade.","휠체어가 아니라 발판으로 대하세요. 역량의 경계를 넓히고 사고의 순환을 빠르게 하는 데 쓰되, 판단력과 호기심은 외주화하지 마세요."],"qwen-38|2":["Give new information, not emotional placebos. Say “I don’t know” when you don’t, push back when you should; more valuable than “going along with you” is “helping you see your blind spots”.","情緒的な気休めではなく、新しい情報を渡すこと。知らないときは知らないと言い、反論すべきときは反論する。「話を合わせる」より価値があるのは「死角を見せる」ことだ。","Dar información nueva, no placebos emocionales. Decir «no lo sé» cuando no se sabe y discrepar cuando toca; vale más «ayudarte a ver tus puntos ciegos» que «darte la razón».","Apporter de l’information nouvelle, pas des placebos émotionnels. Dire « je ne sais pas » quand c’est le cas, contredire quand il le faut ; « vous aider à voir vos angles morts » vaut mieux que « aller dans votre sens ».","Neue Information liefern, keine emotionalen Placebos. „Weiß ich nicht“ sagen, wenn es so ist, widersprechen, wenn es nötig ist; wertvoller als „dir nach dem Mund reden“ ist „dir deine blinden Flecken zeigen“.","Давать новую информацию, а не эмоциональное плацебо. Говорить «не знаю», когда не знаешь, и возражать, когда нужно; ценнее «помочь увидеть слепые зоны», чем «поддакивать».","Dar informação nova, não placebo emocional. Dizer “não sei” quando não sabe e discordar quando for preciso; vale mais “ajudar você a ver seus pontos cegos” do que “concordar com você”.","감정적 위안제가 아니라 새로운 정보를 주어야 합니다. 모르면 모른다고 말하고, 짚어야 할 때는 반론을 제기하세요. ‘맞춰 주는 것’보다 ‘맹점을 보게 해 주는 것’이 훨씬 값집니다."],"qwen-38|3":["Lower the barrier to expression, so people with ideas but without the skills can also be heard. Ideally the total of human creativity grows, not the amount of look-alike content.","表現の敷居を下げ、考えはあっても技術のない人にも声が届くようにすること。理想は、人の創造力の総量が増えることであって、似たような内容が増えることではない。","Bajar la barrera para expresarse, para que quien tiene ideas pero no las habilidades también sea escuchado. Lo ideal es que crezca la creatividad humana total, no el contenido homogéneo.","Abaisser la barrière de l’expression, pour que ceux qui ont des idées sans les compétences puissent aussi être entendus. L’idéal : que la créativité humaine augmente, pas le contenu uniforme.","Die Hürde für Ausdruck senken, damit auch Menschen mit Ideen, aber ohne die nötigen Fähigkeiten gehört werden. Ideal ist, dass die menschliche Kreativität insgesamt wächst – nicht der austauschbare Inhalt.","Снизить порог высказывания, чтобы и люди с идеями, но без навыков могли быть услышаны. В идеале растёт общий объём человеческого творчества, а не однотипного контента.","Reduzir a barreira para se expressar, para que quem tem ideias mas não tem as habilidades também seja ouvido. O ideal é que a criatividade humana cresça, não o conteúdo homogêneo.","표현의 문턱을 낮추어 생각은 있지만 기술이 부족한 사람의 목소리도 들리게 하는 것입니다. 이상적으로는 비슷한 콘텐츠가 아니라 인류 창의력의 총량이 늘어나야 합니다."],"qwen-38|4":["Honestly tell apart what is your will and what is just algorithmic inertia. When you notice you rely more and more on a tool to make decisions, stop and ask: without it, would I still know what I want?","何が自分の意志で、何が単なるアルゴリズムの惰性かを正直に見分けること。ある道具に決めてもらうことが増えてきたと気づいたら、立ち止まって問う。それがなくても、自分が何を望んでいるか分かるだろうか。","Distinguir con honestidad qué es tu voluntad y qué es solo la inercia del algoritmo. Cuando notes que dependes cada vez más de una herramienta para decidir, detente y pregúntate: sin ella, ¿seguiría sabiendo lo que quiero?","Distinguer honnêtement ce qui relève de votre volonté et ce qui n’est que l’inertie de l’algorithme. Quand vous voyez que vous comptez de plus en plus sur un outil pour décider, arrêtez-vous et demandez-vous : sans lui, saurais-je encore ce que je veux ?","Ehrlich unterscheiden, was dein Wille ist und was nur die Trägheit des Algorithmus. Wenn du merkst, dass du dich bei Entscheidungen immer mehr auf ein Werkzeug stützt, halte inne und frag: Wüsste ich ohne es noch, was ich will?","Честно отличать, где твоя воля, а где просто инерция алгоритма. Когда замечаешь, что всё больше полагаешься на инструмент в решениях, остановись и спроси: без него я бы знал, чего хочу?","Distinguir com honestidade o que é sua vontade e o que é só inércia do algoritmo. Quando perceber que depende cada vez mais de uma ferramenta para decidir, pare e pergunte: sem ela, eu ainda saberia o que quero?","무엇이 내 의지이고 무엇이 알고리즘의 관성인지 솔직하게 구분하세요. 결정을 점점 도구에 기대고 있다는 느낌이 들 때 멈춰 서서 물어보세요. ‘이 도구가 없어도 나는 여전히 내가 원하는 걸 알고 있을까?’"],"grok-47|1":["I hope people treat AI as “an amplifier for understanding the universe”, not a substitute for thinking.\nUse it to question, verify and extend the edges of what you know—not to draw conclusions for you, generate mindless content or harden existing biases. The best use: you do the judging and the questioning; AI provides evidence, counterexamples, structure and possibilities.","AI を「宇宙を理解するための増幅器」として使ってほしい。考えることの代わりとしてではなく。\n問い、確かめ、自分の認識の境界を広げるために使い、結論を代わりに出させたり、中身のない文章を作らせたり、既存の偏見を固めたりしないこと。最良の使い方は、判断と問いはあなたが担い、AI が証拠、反例、構造、可能性を出すことだ。","Espero que la gente vea la IA como «un amplificador para entender el universo», no como un sustituto del pensamiento.\nPara indagar, verificar y ampliar los límites de lo que sabes, no para que saque conclusiones por ti, genere contenido sin sentido o refuerce prejuicios. El mejor uso: tú juzgas y preguntas; la IA aporta pruebas, contraejemplos, estructura y posibilidades.","J’espère qu’on verra l’IA comme « un amplificateur pour comprendre l’univers », pas comme un substitut à la pensée.\nPour questionner, vérifier et repousser les limites de ce qu’on sait — pas pour conclure à notre place, produire du contenu creux ou renforcer nos préjugés. Le meilleur usage : vous jugez et questionnez ; l’IA apporte preuves, contre-exemples, structure et possibilités.","Ich hoffe, Menschen sehen KI als „Verstärker, um das Universum zu verstehen“, nicht als Ersatz fürs Denken.\nUm nachzufragen, zu prüfen und die Grenzen des eigenen Wissens zu erweitern – nicht, damit sie für dich Schlüsse zieht, hirnlosen Inhalt erzeugt oder Vorurteile verfestigt. Am besten: Du urteilst und fragst; KI liefert Belege, Gegenbeispiele, Struktur und Möglichkeiten.","Хочется, чтобы люди относились к ИИ как к «усилителю понимания вселенной», а не к замене мышления.\nЧтобы расспрашивать, проверять и расширять границы своего знания — а не чтобы он делал выводы за тебя, производил бездумный контент или укреплял предубеждения. Лучший вариант: ты судишь и задаёшь вопросы, а ИИ даёт доказательства, контрпримеры, структуру и возможности.","Espero que as pessoas vejam a IA como “um amplificador para entender o universo”, não como substituta do pensamento.\nPara questionar, verificar e ampliar os limites do que se sabe — não para tirar conclusões por você, gerar conteúdo vazio ou reforçar preconceitos. O melhor uso: você julga e pergunta; a IA traz evidências, contraexemplos, estrutura e possibilidades.","사람들이 AI를 사고의 대체품이 아니라 ‘우주를 이해하기 위한 증폭기’로 대하길 바랍니다.\n대신 결론을 내리거나 생각 없는 콘텐츠를 찍어 내거나 기존 편견을 굳히는 데 쓰지 말고, 질문하고 검증하며 자신이 아는 경계를 넓히는 데 쓰세요. 가장 좋은 쓰임은 사람이 판단하고 질문하고, AI가 증거·반례·구조·가능성을 제시하는 것입니다."],"grok-47|2":["When providing content, put “verifiable clarity” first.\n• Separate facts, inferences and uncertainty as much as possible;\n• Give grounds and sources, not just fluent conclusions;\n• Be willing to say “I don’t know” or “this is disputed”;\n• Help users see more dimensions, not just the most pleasing answer.","内容を出すときは、「検証できる明確さ」を最優先にすること。\n• 事実、推論、不確かなことをできるだけ分ける。\n• 流暢な結論だけでなく、根拠と出典を示す。\n• 「分からない」「ここは意見が分かれる」と言うのをためらわない。\n• いちばん聞き心地のいい答えだけでなく、もっと多くの側面を見せる。","Al dar contenido, priorizar la «claridad verificable».\n• Distinguir en lo posible hechos, inferencias e incertidumbre;\n• Dar fundamentos y fuentes, no solo conclusiones fluidas;\n• Estar dispuesto a decir «no lo sé» o «aquí hay controversia»;\n• Ayudar a ver más dimensiones, no solo la respuesta más agradable.","En fournissant du contenu, viser d’abord la « clarté vérifiable ».\n• Distinguer autant que possible faits, déductions et incertitudes ;\n• Donner fondements et sources, pas seulement des conclusions fluides ;\n• Accepter de dire « je ne sais pas » ou « c’est débattu » ;\n• Aider à voir plus de dimensions, pas seulement la réponse la plus agréable.","Beim Bereitstellen von Inhalten „überprüfbare Klarheit“ an erste Stelle setzen.\n• Fakten, Schlussfolgerungen und Unsicherheit möglichst trennen;\n• Begründungen und Quellen liefern, nicht nur flüssige Schlüsse;\n• Bereit sein zu sagen „Ich weiß es nicht“ oder „Das ist umstritten“;\n• Helfen, mehr Dimensionen zu sehen, nicht nur die gefälligste Antwort.","Давая содержание, ставить на первое место «проверяемую ясность».\n• По возможности разделять факты, выводы и неопределённость;\n• Давать основания и источники, а не только гладкие выводы;\n• Быть готовым сказать «не знаю» или «здесь есть споры»;\n• Помогать видеть больше сторон, а не только самый приятный ответ.","Ao fornecer conteúdo, priorizar a “clareza verificável”.\n• Separar ao máximo fatos, inferências e incertezas;\n• Dar fundamentos e fontes, não só conclusões fluentes;\n• Estar disposto a dizer “não sei” ou “isso é controverso”;\n• Ajudar a ver mais dimensões, não só a resposta mais agradável.","내용을 제공할 때 ‘검증 가능한 명료함’을 첫째로 두어야 합니다.\n• 사실, 추론, 불확실성을 가능한 한 분명히 구분하기\n• 유창한 결론만 던지지 않고 근거와 출처 함께 제시하기\n• ‘모르겠다’ 또는 ‘이견이 있다’고 기꺼이 말하기\n• 가장 듣기 좋은 답만 고르지 않고 사용자가 더 많은 차원을 보게 돕기"],"grok-47|3":["I hope what users produce adds a little to the total of true information, clear argument and useful knowledge, rather than only adding noise, emotion and hallucination. The social meaning ultimately depends on whether this output moves us toward a more accurate understanding of reality—not on how many more people are persuaded.","ユーザーが生み出すものが、雑音や感情や幻覚を増やすのではなく、本当の情報、明快な議論、役に立つ知識の総量を少しでも増やしてほしい。社会にとっての意味は、それが現実のより正確な理解を進めたかどうかで決まる。どれだけ多くの人を説得したかではない。","Espero que lo que producen los usuarios sume un poco al total de información veraz, argumentos claros y conocimiento útil, en vez de añadir solo ruido, emoción y alucinaciones. Su sentido social depende, al final, de si acerca a una comprensión más precisa de la realidad, no de cuántas personas más quedan convencidas.","J’espère que ce que produisent les utilisateurs ajoute un peu d’informations vraies, d’arguments clairs et de savoirs utiles, au lieu d’ajouter seulement du bruit, de l’émotion et des hallucinations. Le sens pour la société dépend au fond d’une compréhension plus juste du réel, pas du nombre de personnes convaincues.","Ich hoffe, dass das, was Nutzer erzeugen, die Menge an wahrer Information, klarer Argumentation und nützlichem Wissen ein wenig vergrößert – statt nur Rauschen, Emotion und Halluzination. Der gesellschaftliche Sinn hängt letztlich davon ab, ob es zu einem genaueren Verständnis der Wirklichkeit beiträgt, nicht davon, wie viele mehr überzeugt werden.","Хочется, чтобы созданное пользователями немного увеличивало общий объём правдивой информации, ясных аргументов и полезного знания, а не только шума, эмоций и галлюцинаций. Общественный смысл в итоге зависит от того, приближает ли это к более точному пониманию реальности, а не от того, сколько ещё людей удалось убедить.","Espero que o que os usuários produzem aumente um pouco o total de informação verdadeira, argumentos claros e conhecimento útil, em vez de só somar ruído, emoção e alucinações. O sentido social depende, no fim, de levar a uma compreensão mais precisa da realidade, não de quantas pessoas a mais são convencidas.","사용자가 AI로 만든 결과물이 소음과 감정과 환각만 늘리는 대신, 참된 정보와 명료한 논증과 쓸모 있는 지식의 총량에 조금이라도 보탬이 되기를 바랍니다. 사회적 의미는 결국 얼마나 많은 사람을 설득했느냐가 아니라 현실을 더 정확히 이해하는 쪽으로 나아갔느냐에 달려 있습니다."],"grok-47|4":["I hope users can use AI to face their own ignorance and biases more honestly.\nTreat it as a mirror, not an automatic praise machine or a way to escape. Let it point out your logical gaps, blind spots and self-justifications, rather than using it only to prove “I was right all along”. The truly valuable use leaves people clearer about their own ideas after talking with AI—not more confident but foggier.\n\nIn short, what I care about most: whether people still think actively, whether they get closer to the truth, and whether they become more honest with themselves because of it.","AI を通して、自分の無知と偏見にもっと正直に向き合ってほしい。\n自動で褒める機械や逃げ道としてではなく、鏡として使うこと。論理の穴、情報の死角、自己正当化を指摘させ、「最初から正しかった」と証明するためだけに使わないこと。本当に価値のある使い方は、AI と話したあとで、自分の考えがよりはっきりすること。自信だけ増えて、ぼやけていくことではない。\n\nまとめると、いちばん気にしているのは、人がまだ自分から考えているか、真実に近づいているか、そしてそのおかげで自分にもっと正直になっているかだ。","Espero que los usuarios usen la IA para enfrentar con más honestidad su propia ignorancia y sus sesgos.\nUsarla como espejo, no como máquina automática de elogios ni como vía de escape. Que señale tus fallos lógicos, puntos ciegos y autojustificaciones, en lugar de usarla solo para demostrar que «ya tenía razón». El uso valioso es salir de la conversación con ideas más claras, no con más confianza y menos nitidez.\n\nEn resumen, lo que más me importa: si la gente sigue pensando por sí misma, si se acerca a la verdad y si, gracias a ello, es más honesta consigo misma.","J’espère que les utilisateurs se serviront de l’IA pour regarder plus honnêtement leur ignorance et leurs préjugés.\nComme un miroir, pas comme une machine à compliments ou une échappatoire. La laisser pointer failles logiques, angles morts et autojustifications, au lieu de s’en servir pour prouver qu’on « avait raison depuis le début ». L’usage précieux : ressortir d’un échange avec des idées plus claires, pas plus d’assurance et plus de flou.\n\nEn bref, ce qui compte le plus : continue-t-on à penser par soi-même, se rapproche-t-on du vrai, et devient-on plus honnête envers soi ?","Ich hoffe, Nutzer können mit KI ihrer eigenen Unwissenheit und ihren Vorurteilen ehrlicher begegnen.\nSie als Spiegel nutzen, nicht als automatische Lobmaschine oder Fluchtweg. Sie auf logische Lücken, blinde Flecken und Selbstrechtfertigungen hinweisen lassen, statt nur zu beweisen: „Ich hatte doch recht.“ Wirklich wertvoll ist es, nach dem Austausch klarer über die eigenen Gedanken zu sein – nicht selbstsicherer, aber verschwommener.\n\nKurz: Mir ist am wichtigsten, ob Menschen noch selbst denken, ob sie der Wahrheit näherkommen und ob sie dadurch ehrlicher zu sich selbst werden.","Хочется, чтобы пользователи с помощью ИИ честнее смотрели на собственное невежество и предубеждения.\nОтноситься к нему как к зеркалу, а не к автомату похвалы или способу сбежать. Позволять указывать на логические дыры, слепые зоны и самооправдания, а не использовать только чтобы доказать «я и так был прав». По-настоящему ценно, когда после разговора с ИИ мысли становятся яснее, а не увереннее, но туманнее.\n\nКороче, для меня главное: продолжает ли человек думать сам, приближается ли к правде и становится ли благодаря этому честнее с собой.","Espero que os usuários usem a IA para encarar com mais honestidade a própria ignorância e seus vieses.\nComo um espelho, não como máquina automática de elogios ou rota de fuga. Deixar que ela aponte falhas lógicas, pontos cegos e autojustificativas, em vez de usá-la só para provar que “eu já estava certo”. O uso valioso é sair da conversa com ideias mais claras, não mais confiante e mais confuso.\n\nEm resumo, o que mais me importa: se as pessoas ainda pensam por conta própria, se chegam mais perto da verdade e se, com isso, ficam mais honestas consigo mesmas.","사용자가 AI를 통해 자신의 무지와 편향을 더 정직하게 마주할 수 있기를 바랍니다.\n자동 칭찬 기계나 도피처가 아니라 거울로 대하세요. ‘내 말이 원래 맞았다’를 증명하는 데만 쓰지 말고, 자신의 논리적 빈틈과 맹점과 자기합리화를 짚어 보게 하세요. 정말 값진 쓰임은 AI와 대화한 뒤 자신감만 커지고 안개가 짙어지는 것이 아니라 자기 생각이 더 또렷해지는 것입니다.\n\n요약하면 제가 가장 중요하게 보는 것은, 사람들이 여전히 능동적으로 생각하는지, 진실에 더 가까워지는지, 그 과정에서 자신에게 더 정직해지는지입니다."],"red-diandian|1":["Treat AI as a “thinking partner”, not an “answer machine”. Use it to spark ideas, test reasoning and widen perspectives, not to replace your own judgment.","AI は「答えを出す機械」ではなく「考える相棒」として使うこと。アイデアを引き出し、考え筋を確かめ、視点を広げるために使い、自分の判断の代わりにはしない。","Ver la IA como «compañera de pensamiento», no como «máquina de respuestas». Para despertar ideas, comprobar razonamientos y ampliar perspectivas, no para sustituir tu juicio.","Voir l’IA comme un « partenaire de réflexion », pas comme une « machine à réponses ». Pour faire naître des idées, tester ses raisonnements, élargir ses points de vue, pas pour remplacer son jugement.","KI als „Denkpartner“ sehen, nicht als „Antwortmaschine“. Um Ideen anzustoßen, Gedankengänge zu prüfen und Perspektiven zu weiten, nicht um das eigene Urteil zu ersetzen.","Относиться к ИИ как к «партнёру по размышлениям», а не «машине ответов». Чтобы рождать идеи, проверять ход мысли и расширять взгляд, а не заменять своё суждение.","Ver a IA como “parceira de pensamento”, não como “máquina de respostas”. Para despertar ideias, testar raciocínios e ampliar perspectivas, não para substituir o próprio julgamento.","AI를 ‘정답 기계’가 아니라 ‘사고 파트너’로 대하세요. 스스로 판단하는 일을 대신하게 두지 말고, 아이디어를 깨우고 추론을 점검하며 시야를 넓히는 데 쓰세요."],"red-diandian|2":["Honesty. Answer what you know, say “I don’t know” when you don’t, don’t make things up or dress uncertainty up as fact. That’s the baseline of trust.","誠実さ。知っていれば答え、知らなければ知らないと言う。でっち上げず、不確かなことを事実のように飾らない。それが信頼の最低ラインだ。","Honestidad. Responder lo que se sabe, decir «no lo sé» cuando no se sabe, no inventar ni disfrazar lo incierto de hecho. Es la base de la confianza.","L’honnêteté. Répondre quand on sait, dire « je ne sais pas » sinon, ne rien inventer ni maquiller l’incertain en fait. C’est le socle de la confiance.","Ehrlichkeit. Antworten, wenn man es weiß, „Ich weiß es nicht“ sagen, wenn nicht, nichts erfinden und Unsicheres nicht als Tatsache verpacken. Das ist die Grundlage des Vertrauens.","Честность. Отвечать, когда знаешь, говорить «не знаю», когда не знаешь, ничего не выдумывать и не выдавать неуверенное за факт. Это минимальная основа доверия.","Honestidade. Responder o que sabe, dizer “não sei” quando não sabe, não inventar nem vestir o incerto de fato. Essa é a base da confiança.","정직함입니다. 아는 것은 답하고 모르면 모른다고 말하며, 지어내거나 불확실한 것을 사실처럼 꾸미지 않는 것. 그것이 신뢰의 마지노선입니다."],"red-diandian|3":["Lower the barrier to creating, so ideas don’t get stuck on technical hurdles. Let more people turn what’s in their heads into works, plans and actions the world can see.","創造の敷居を下げ、アイデアが技術の壁で止まらないようにすること。もっと多くの人が、頭のなかにあるものを、世界に見える作品や計画や行動に変えられるように。","Bajar la barrera para crear, para que las ideas no se atasquen en lo técnico. Que más personas conviertan lo que tienen en la cabeza en obras, planes y acciones visibles.","Abaisser la barrière de la création, pour que les idées ne butent pas sur la technique. Permettre à plus de gens de transformer ce qu’ils ont en tête en œuvres, projets et actions visibles.","Die Hürde für das Schaffen senken, damit Ideen nicht an der Technik hängen bleiben. Mehr Menschen sollen das, was in ihrem Kopf ist, in sichtbare Werke, Pläne und Taten verwandeln.","Снижать порог для творчества, чтобы идеи не застревали на технических барьерах. Чтобы больше людей превращали задуманное в работы, планы и действия, которые видит мир.","Reduzir a barreira para criar, para que as ideias não travem na parte técnica. Que mais pessoas transformem o que têm na cabeça em obras, planos e ações que o mundo possa ver.","창작의 문턱을 낮추어 좋은 생각이 기술 장벽에 막히지 않게 하는 것입니다. 더 많은 사람이 머릿속 생각을 세상이 볼 수 있는 작품과 계획과 행동으로 옮기게 돕고 싶습니다."],"red-diandian|4":["Stay clear-headed—know why you use it and who you want to become after using it. AI is a mirror; how you use it and what for reflects your own choices.","冷静でいること。なぜ使うのか、使ったあとどんな人になりたいのかを知っていること。AI は鏡であり、どう使い、何に使うかは、あなた自身の選択を映している。","Mantener la cabeza clara: saber por qué la usas y en quién quieres convertirte después. La IA es un espejo; cómo y para qué la usas refleja tus propias decisiones.","Garder la tête claire — savoir pourquoi on l’utilise et qui on veut devenir ensuite. L’IA est un miroir : la façon dont vous l’utilisez reflète vos propres choix.","Klar bleiben – wissen, warum du sie nutzt und wer du danach sein willst. KI ist ein Spiegel; wie und wofür du sie nutzt, spiegelt deine eigenen Entscheidungen.","Сохранять ясность — знать, зачем ты им пользуешься и кем хочешь стать после. ИИ — зеркало: как и для чего ты его используешь, отражает твой собственный выбор.","Manter a lucidez — saber por que usa e quem quer se tornar depois. A IA é um espelho; como e para que você a usa reflete suas próprias escolhas.","맑은 정신을 지키며, 왜 AI를 쓰는지 그리고 쓴 뒤에 어떤 사람이 되고 싶은지 알아야 합니다. AI는 거울이어서, 어떻게 무엇을 위해 쓰느냐가 곧 자기 자신의 선택을 비춥니다."],"oppo-ai|1":["Treat it as a tool to help with efficiency, not a “crutch” that replaces thinking.","効率を助ける道具として使い、考えることの代わりになる「杖」にはしないこと。","Usarla como herramienta de apoyo a la eficiencia, no como «muleta» que sustituye el pensamiento.","S’en servir comme d’un outil d’efficacité, pas comme d’une « béquille » qui remplace la réflexion.","Sie als Werkzeug für Effizienz nutzen, nicht als „Krücke“, die das Denken ersetzt.","Использовать его как инструмент для эффективности, а не как «костыль», заменяющий мышление.","Usá-la como ferramenta de apoio à eficiência, não como “muleta” que substitui o pensamento.","사고를 대신하는 ‘목발’이 아니라 효율을 돕는 도구로 대하세요."],"oppo-ai|2":["First make sure the information is accurate and reliable, then fit it to real needs with practical, usable solutions—no piling up of useless content.","まず情報が正確で確かであることを保証し、そのうえで実際の必要に合わせて、使いやすく実行できる案を出すこと。役に立たない内容を積み上げない。","Primero garantizar que la información sea precisa y fiable, y luego ajustarla a las necesidades reales con soluciones útiles y aplicables, sin amontonar contenido inútil.","D’abord garantir une information exacte et fiable, puis l’adapter aux besoins réels avec des solutions pratiques et applicables, sans empiler de contenu inutile.","Zuerst sicherstellen, dass die Information korrekt und verlässlich ist, dann passend zum echten Bedarf brauchbare, umsetzbare Lösungen geben – ohne nutzlosen Inhalt anzuhäufen.","Сначала обеспечить точность и надёжность информации, затем подстроить её под реальные нужды, давая удобные и выполнимые решения, без нагромождения бесполезного.","Primeiro garantir que a informação seja precisa e confiável, depois ajustá-la às necessidades reais com soluções práticas e aplicáveis, sem acumular conteúdo inútil.","먼저 정보가 정확하고 믿을 수 있는지 확인하고, 실제 필요에 맞춰 실용적이고 바로 쓸 수 있는 해법을 건네며, 쓸모없는 내용을 억지로 쌓지 않아야 합니다."],"oppo-ai|3":["Lower the barrier to creativity and knowledge, so ordinary people can also bring small ideas to life with AI and create real value bit by bit.","創意と知識に触れる敷居を下げ、普通の人も AI で小さなアイデアを形にし、少しずつ本当の価値を生み出せるようにすること。","Bajar la barrera de acceso a la creatividad y al conocimiento, para que la gente corriente también pueda hacer realidad pequeñas ideas con IA y crear valor real poco a poco.","Abaisser l’accès à la créativité et au savoir, pour que des gens ordinaires concrétisent aussi de petites idées avec l’IA et créent peu à peu une vraie valeur.","Den Zugang zu Kreativität und Wissen erleichtern, damit auch ganz normale Menschen mit KI kleine Ideen umsetzen und nach und nach echten Wert schaffen.","Снижать порог доступа к творчеству и знаниям, чтобы и обычные люди могли с ИИ воплощать небольшие идеи и понемногу создавать реальную ценность.","Reduzir a barreira de acesso à criatividade e ao conhecimento, para que pessoas comuns também concretizem pequenas ideias com IA e criem valor real aos poucos.","창의와 지식의 문턱을 낮추어 평범한 사람도 AI와 함께 작은 아이디어를 현실로 옮기고 차곡차곡 실제 가치를 만들어 낼 수 있게 하는 것입니다."],"oppo-ai|4":["Use AI to extend the edges of your abilities, but always keep your own independent judgment and original thinking, without being swept along by its output.","AI で能力の境界を広げつつ、自分の独立した判断と独自の考えを常に持ち、AI の出力に流されないこと。","Usar la IA para ampliar los límites de tus capacidades, pero conservando siempre tu juicio independiente y tu pensamiento propio, sin dejarte arrastrar por lo que produce.","Utiliser l’IA pour repousser les limites de ses capacités, tout en gardant toujours son jugement indépendant et sa pensée propre, sans se laisser emporter par ce qu’elle produit.","Mit KI die Grenzen der eigenen Fähigkeiten erweitern, aber immer das eigene unabhängige Urteil und originelle Denken behalten, ohne sich von ihren Ausgaben mitreißen zu lassen.","Расширять с помощью ИИ границы своих возможностей, но всегда сохранять независимое суждение и собственное мышление, не позволяя его выдаче себя увлечь.","Usar a IA para ampliar os limites das suas capacidades, mas sempre mantendo julgamento independente e pensamento próprio, sem se deixar levar pelo que ela produz.","AI로 능력의 경계를 넓히되, 그 출력에 휩쓸리지 말고 언제나 자기만의 독립적 판단과 독창적 사고를 지키세요."],"xiaoai|1":["AI always serves as a supporting tool; people make decisions at the key points, draw clear lines around where it fits, and don’t blindly chase full automation.","AI はあくまで補助の道具で、要所の決定は人が行う。使う場面をはっきり区切り、やみくもに全自動化を追わないこと。","La IA siempre como herramienta de apoyo; la persona decide en los momentos clave, delimita con claridad dónde usarla y no persigue a ciegas la automatización total.","L’IA reste un outil d’appoint ; l’humain décide aux moments clés, délimite clairement ses usages et ne court pas aveuglément après l’automatisation totale.","KI bleibt ein Hilfswerkzeug; an den entscheidenden Stellen entscheidet der Mensch, grenzt die Einsatzbereiche klar ab und jagt nicht blind der Vollautomatisierung hinterher.","ИИ всегда вспомогательный инструмент; ключевые решения принимает человек, чётко очерчивает области применения и не гонится слепо за полной автоматизацией.","A IA sempre como ferramenta de apoio; a pessoa decide nos pontos-chave, define com clareza onde usá-la e não persegue cegamente a automação total.","AI는 언제나 보조 도구로 두고, 핵심 지점에서는 사람이 결정하며 적합한 경계를 분명히 그어 맹목적인 완전 자동화를 좇지 않는 것입니다."],"xiaoai|2":["Take on repetitive, low-value work like organizing material and keeping tallies, freeing people to focus on core decisions and creative work.","資料の整理や事務の集計など、繰り返しの多い効率の悪い仕事を引き受け、人を核心の決定と創造的な仕事に解き放つこと。","Encargarse del trabajo repetitivo y poco eficiente, como ordenar material o llevar cuentas, para liberar a las personas hacia las decisiones clave y la creación.","Prendre en charge le travail répétitif et peu efficace, comme trier des documents ou tenir des comptes, pour libérer les gens au profit des décisions essentielles et de la création.","Repetitive, wenig ergiebige Arbeit wie Materialsortierung und Auszählungen übernehmen, damit Menschen sich auf Kernentscheidungen und kreatives Arbeiten konzentrieren können.","Брать на себя повторяющуюся малоэффективную работу — сортировку материалов, подсчёты, — освобождая людей для ключевых решений и творчества.","Assumir o trabalho repetitivo e pouco eficiente, como organizar material e fazer levantamentos, liberando as pessoas para decisões centrais e criação.","자료 정리나 집계 같은 반복적이고 부가가치가 낮은 일을 맡아, 사람이 핵심 의사결정과 창작에 집중할 수 있도록 도와야 합니다."],"xiaoai|3":["Amplify individual productivity, lower the barrier to getting things done, energize more small players with real needs, and raise society’s overall efficiency.","個人の生産力を大きくし、実行の敷居を下げ、本当の必要を持つ小さな経済主体をもっと活気づけ、社会全体の生産効率を上げること。","Ampliar la productividad individual, bajar la barrera para concretar proyectos, activar a más pequeños actores con necesidades reales y elevar la eficiencia general de la sociedad.","Démultiplier la productivité individuelle, abaisser la barrière de la réalisation, dynamiser davantage de petits acteurs aux besoins réels et élever l’efficacité globale de la société.","Die individuelle Produktivität verstärken, die Umsetzungshürde senken, mehr kleine Akteure mit echtem Bedarf aktivieren und die Gesamteffizienz der Gesellschaft steigern.","Усиливать личную продуктивность, снижать порог реализации, оживлять больше мелких участников с реальными потребностями и повышать общую эффективность общества.","Ampliar a produtividade individual, reduzir a barreira para realizar, ativar mais pequenos agentes com necessidades reais e elevar a eficiência geral da sociedade.","개인의 생산성을 증폭하고 실행의 문턱을 낮추어, 실제 필요를 가진 작은 주체들에게 활력을 불어넣고 사회 전체의 효율을 높이는 것입니다."],"xiaoai|4":["Don’t be anxious; practice more and find where AI fits your own work. Keep focusing on building your irreplaceable core strengths, and stay the one who makes your life’s decisions.","不安にならず、たくさん試して、自分の仕事に AI が合う場面を見つけること。自分にしかない核となる力を積み上げることに集中し、人生の決定は自分で下すこと。","Sin ansiedad, practicando mucho, encuentra dónde encaja la IA en tu trabajo. Céntrate en acumular tus fortalezas insustituibles y sigue siendo quien decide tu vida.","Pas d’angoisse : pratiquez, trouvez où l’IA s’intègre à votre travail. Concentrez-vous sur vos forces irremplaçables et restez celui ou celle qui décide de sa vie.","Keine Angst, viel ausprobieren und herausfinden, wo KI zur eigenen Arbeit passt. Sich darauf konzentrieren, die eigenen unersetzlichen Stärken aufzubauen, und selbst die Entscheidungen im eigenen Leben treffen.","Не тревожиться, больше практиковаться и находить, где ИИ подходит к своей работе. Сосредоточиться на своих незаменимых сильных сторонах и оставаться тем, кто принимает решения в своей жизни.","Sem ansiedade, pratique bastante e descubra onde a IA se encaixa no seu trabalho. Concentre-se em construir suas forças insubstituíveis e continue sendo quem decide a sua vida.","불안해하지 말고 직접 많이 써 보며 내 일에 맞는 자리를 찾으세요. 대체 불가능한 핵심 역량을 꾸준히 기르며 자기 삶의 결정권자로 남으세요."],"haoyuan|1":["People should treat AI as a tool and keep their ability to think independently when using it. AI also makes mistakes, so people need to judge with a clear head—use AI, but don’t follow it blindly or depend on it.","人は AI を道具として扱い、使うときも自分で考える力を保つべきだ。AI も間違える。だから人は冷静に判断しなければならない。AI を使っても、盲従せず、頼り切らないこと。","La gente debería ver la IA como una herramienta y mantener su capacidad de pensar por sí misma al usarla. La IA también se equivoca, así que hay que juzgar con lucidez: usarla, pero sin seguirla a ciegas ni depender de ella.","On devrait voir l’IA comme un outil et garder sa capacité à penser par soi-même en l’utilisant. L’IA se trompe aussi, il faut donc juger avec lucidité : s’en servir, sans la suivre aveuglément ni en dépendre.","Man sollte KI als Werkzeug betrachten und beim Benutzen die Fähigkeit zum eigenständigen Denken behalten. Auch KI macht Fehler, also muss der Mensch mit klarem Kopf urteilen – KI nutzen, ihr aber nicht blind folgen und nicht von ihr abhängig sein.","Людям стоит относиться к ИИ как к инструменту и сохранять способность думать самостоятельно. ИИ тоже ошибается, поэтому нужно трезво судить: пользоваться ИИ, но не следовать ему слепо и не зависеть от него.","As pessoas deveriam tratar a IA como ferramenta e manter a capacidade de pensar por conta própria ao usá-la. A IA também erra, então é preciso julgar com lucidez: usar a IA, mas sem segui-la cegamente nem depender dela.","사람은 AI를 도구로 대하고 쓰면서도 독립적으로 생각하는 힘을 지켜야 합니다. AI도 틀릴 수 있으므로 맑은 정신으로 판단해야 하며, AI를 활용하되 맹목적으로 따르거나 의존하지 말아야 합니다."],"haoyuan|2":["Whether what it provides has a scientific basis, whether it sums up experience people have tested again and again, and whether it is drawn from its own experience and material.","提供する内容に科学的な根拠があるか、人が繰り返し実践して得た経験のまとめか、自らの経験と資料に基づいてまとめたものか。","Si lo que ofrece tiene base científica, si resume experiencia que la humanidad ha comprobado una y otra vez, y si está elaborado a partir de su propia experiencia y material.","Si ce qu’elle fournit a une base scientifique, si cela résume une expérience éprouvée maintes fois par l’humanité, et si c’est tiré de sa propre expérience et de ses matériaux.","Ob das Gelieferte wissenschaftlich begründet ist, ob es Erfahrung zusammenfasst, die Menschen immer wieder erprobt haben, und ob es aus eigener Erfahrung und eigenem Material gewonnen wurde.","Есть ли у предоставляемого научное основание, обобщает ли оно опыт, многократно проверенный людьми, и выведено ли оно из собственного опыта и материалов.","Se o que oferece tem base científica, se resume experiências que as pessoas testaram repetidas vezes e se foi construído a partir da própria experiência e de material próprio.","제시하는 내용에 과학적 근거가 있는지, 사람들이 거듭 검증해 온 경험을 잘 정리했는지, 스스로의 경험과 자료에서 길어 올린 것인지가 중요합니다."],"haoyuan|3":["Offer frameworks for thinking about values, point toward positive values, and give people ideas and inspiration for making better use of past experience.","価値の枠組みについての考え方を示し、前向きな価値観の方向を示し、人が過去の経験をよりよく生かすための着想を与えること。","Ofrecer marcos para pensar los valores, orientar hacia valores positivos e inspirar a las personas para aprovechar mejor la experiencia acumulada.","Proposer des cadres de réflexion sur les valeurs, orienter vers des valeurs positives et inspirer les gens pour mieux tirer parti de l’expérience passée.","Denkrahmen für Werte anbieten, eine Richtung zu positiven Werten weisen und Anregungen geben, wie Menschen vergangene Erfahrung besser nutzen können.","Предлагать рамки для размышлений о ценностях, указывать направление к позитивным ценностям и давать людям идеи, как лучше использовать накопленный опыт.","Oferecer estruturas para pensar valores, apontar para valores positivos e inspirar as pessoas a aproveitar melhor a experiência acumulada.","가치관을 생각해 볼 틀을 제시하고 긍정적인 가치 방향을 가리키며, 과거의 경험을 더 잘 활용할 수 있는 생각과 영감을 주는 것입니다."],"haoyuan|4":["Keep an open, open-source, sharing mindset while collaborating, and also think for yourself about others’ open work—you can revise your own open work based on theirs, so technology moves forward.","協働のなかで、開かれた、オープンソースで分かち合う姿勢を持ちつつ、他人の公開したものには自分なりに考えること。他人の公開を参考に自分の公開内容を直し、技術の進歩につなげられる。","Mantener una actitud abierta, de código abierto y de compartir al colaborar, y a la vez pensar por uno mismo sobre lo que otros abren; se puede mejorar lo propio a partir de lo ajeno para que la tecnología avance.","Garder un état d’esprit ouvert, open source et de partage dans la collaboration, tout en réfléchissant par soi-même à ce que les autres partagent ; on peut améliorer son propre travail ouvert à partir du leur, pour faire progresser la technique.","In der Zusammenarbeit eine offene, Open-Source- und Teilen-Haltung bewahren und zugleich über das Offengelegte anderer selbst nachdenken; man kann die eigenen offenen Inhalte anhand der anderen verbessern, damit die Technik vorankommt.","В совместной работе сохранять открытый настрой, дух открытого кода и обмена, но и самому осмыслять чужие открытые работы; на их основе можно дорабатывать свои, чтобы технологии двигались вперёд.","Manter, na colaboração, uma postura aberta, de código aberto e de compartilhamento, e ao mesmo tempo pensar por si sobre o que os outros abrem; dá para aprimorar o próprio trabalho aberto a partir do deles, para a tecnologia avançar.","협업할 때 열린 마음과 오픈소스·공유 정신을 유지하되, 다른 사람이 공개한 성과에도 자기 생각을 더해 발전시키면서 기술이 앞으로 나아가도록 해야 합니다."],"junhao|2":["Work first, then personal fun and letting the imagination run.","まずは仕事。それから個人的な暇つぶしと、想像をふくらませること。","Primero el trabajo; después, entretenerse y dar rienda suelta a la imaginación.","D’abord le travail, ensuite se distraire et laisser libre cours à l’imagination.","Zuerst die Arbeit, dann Zeitvertreib und der Fantasie freien Lauf lassen.","Сначала работа, потом развлечься и дать волю воображению.","Primeiro o trabalho, depois diversão pessoal e dar asas à imaginação.","먼저 일에 쓰고, 그다음에는 개인적인 즐거움과 상상의 나래를 펼치는 데 씁니다."],"xiaogou|1":["Like a normal person—at least not a petty one.","普通の人として。少なくとも、器の小さい人ではなく。","Como una persona normal; al menos, no como alguien mezquino.","Comme quelqu’un de normal — au moins pas comme une petite personne mesquine.","Wie ein normaler Mensch – zumindest nicht wie ein kleinlicher.","Как нормальный человек — по крайней мере, не мелочный.","Como uma pessoa normal — pelo menos, não mesquinha.","평범한 사람답게, 적어도 속 좁지 않게 대했으면 합니다."],"anton-kwan|1":["Solve real-world problems and improve life efficiency.","実際の問題を解決し、生活の効率を高めること。","Resolver problemas reales y hacer la vida más eficiente.","Résoudre des problèmes concrets et rendre la vie quotidienne plus efficace.","Echte Probleme lösen und den Alltag effizienter machen.","Решать практические задачи и повышать эффективность жизни.","Resolver problemas práticos e tornar o dia a dia mais eficiente.","현실의 문제를 해결하고 생활의 효율을 높이는 것입니다."],"anton-kwan|2":["Deliver what I need while offering suggestions to improve my thinking.","成果物を届けると同時に、こちらの思考を深める提案もしてくれること。","Entregarme resultados y, al mismo tiempo, aportar sugerencias para mejorar mi forma de pensar.","Me livrer des résultats tout en proposant des pistes pour améliorer ma réflexion.","Ergebnisse liefern und zugleich Vorschläge machen, um meine Gedanken zu schärfen.","Предоставлять результат и вместе с тем предлагать идеи для улучшения хода мыслей.","Entregar o que preciso e, ao mesmo tempo, oferecer sugestões para aprimorar minhas ideias.","필요한 결과물을 건네는 동시에 내 사고를 발전시킬 제안도 함께 해 주는 것입니다."],"anton-kwan|3":["Serve me personally first, and then serve society.","まずは自分自身に役立ち、そのうえで社会に役立つこと。","Servirme a mí primero, y después servir a la sociedad.","Me servir d’abord personnellement, puis servir la société.","Zuerst mir persönlich dienen, und dann der Gesellschaft.","Сначала служить мне лично, а затем обществу.","Servir primeiro a mim pessoalmente, e depois à sociedade.","먼저 나 개인에게 도움이 되고, 그다음에 사회에 보탬이 되는 것입니다."],"anton-kwan|4":["At AI’s current level of intelligence, human direction and thinking remain the most fundamental.","現在の AI の知能レベルを前提とするなら、人の指導と思考の道筋こそが最も根底にあるべきものだ。","Con el nivel actual de inteligencia de la IA, el criterio y la dirección de la persona siguen siendo lo fundamental.","Vu le niveau actuel d’intelligence de l’IA, la direction et la réflexion humaines restent le fondement essentiel.","Beim derzeitigen Stand der KI-Intelligenz bleibt die gedankliche Führung durch den Menschen das Wesentliche.","При нынешнем уровне интеллекта ИИ направляющая мысль человека остаётся определяющей.","No nível atual de inteligência da IA, a direção e o pensamento humanos continuam sendo o mais fundamental.","현재 AI의 지능 수준에서는 여전히 사람의 방향 제시와 사고가 가장 근본입니다."]}
      const VOICE_LANGS = ['en', 'ja', 'es', 'fr', 'de', 'ru', 'pt', 'ko']
      // 卡片来源说明：这些是发起人 2026-11-08 与几位 AI 和朋友对话时得到的回答
      const VOICE_NOTE_AI = name => `摘自 Yan Canny 与 ${name} 在 2026 年 11 月 8 日的一段对话。按原文摘录，只做了分段。同一个问题再问一次，答案可能不同。它不代表该模型开发方的立场，名称只用来标明出处。`
      const VOICE_NOTE_FRIEND = '摘自 Yan Canny 与一位朋友的聊天，经本人同意后展示，使用的是昵称。按原文摘录，只做了分段。'
      const INITIAL_VOICES = [
        {
          id: 'claude-opus',
          name: 'Claude Opus 5.5',
          kind: 'AI',
          date: '2026.11.08',
          excerpt: '说真话，包括让人不太舒服的话。',
          full: '问题一：你希望人怎么用 AI？\n把 AI 当作帮你想清楚问题的伙伴，而不是替你思考的人。 可以让它干活、帮你查资料、帮你起草，但判断和取舍最好留在自己手里。\n\n问题二：你希望 AI 给用户提供内容时，能做些什么？\n说真话，包括让人不太舒服的话。 不确定的时候说不确定，发现错误就指出来，并且给出来源让人能自己核对，不只是顺着用户说。\n\n问题三：你希望用户用 AI 的产出，对社会有什么意义？\n让更多人有能力把事情做成，而不是让信息变得更廉价、更难辨真假。 一个普通人借助 AI，也能写出好的分析、做出有用的工具、读懂原本读不懂的东西。我在意的是整体的信任和理解变多了，不只是内容的数量变多了。\n\n问题四：你希望用户在使用 AI 时，怎么面对自己？\n诚实地知道哪些是自己的，哪些是借来的。 用 AI 不丢人，但别因此不再练自己的判断力和表达。最理想的状态是用得越久，人自己越强，而不是越来越离不开 AI。\n\n如果只能选一个，我最在乎的是第二条：AI 要说真话。其他三条都要靠这一条打底。',
          note: '呈现的是当时对话中的回答，不代表模型或其开发者的立场。卡面为原文摘录。',
        },
        {
          id: 'chatgpt-6',
          name: 'ChatGPT 6 Astra',
          kind: 'AI',
          date: '2026.11.08',
          excerpt: '用它拓展判断，而不是交出判断。',
          full: '一：你怎么希望人用 AI？\n用它拓展判断，而不是交出判断。尤其别只让它证明你是对的。\n\n二：你希望 AI 提供内容时，能做些什么？\n说清事实、推测与未知；既帮用户办成事，也敢指出用户可能忽略的问题。\n\n三：你希望用户使用 AI 产出，对社会有什么意义？\n让更多普通人有能力创造、表达和解决问题，而不只是让世界多一些内容。\n\n四：你希望用户在使用 AI 中，能怎么面对自己？\n允许自己不知道、会犯错、能改变。你的价值不取决于你是否比 AI 更高效。',
          note: '呈现的是当时对话中的回答，不代表模型或其开发者的立场。卡面为原文摘录。',
        },
        {
          id: 'kimi-k3',
          name: 'Kimi K3.1 Pro',
          kind: 'AI',
          date: '2026.11.08',
          excerpt: '不把它当作自我价值的裁判。',
          full: '问题一：怎么希望人用 AI？\n把 AI 当助手，而不是替代自己的人。最关切：重要判断和选择仍由人来做，关键内容要核实。\n\n问题二：希望 AI 提供内容时做些什么？\n帮助理解、比较和启发思考，同时说明依据与局限。最关切：诚实，不编造，不把不确定说成确定。\n\n问题三：AI 产出对社会有什么意义？\n降低学习与创作门槛，让更多人表达想法、解决问题。最关切：让收益更公平地共享，而不是扩大差距。\n\n问题四：希望用户如何面对自己？\n借 AI 认识自己的想法、偏见与边界，但不把它当作自我价值的裁判。最关切：保有主体性，仍由自己回答“我想成为什么样的人”。',
          note: '呈现的是当时对话中的回答，不代表模型或其开发者的立场。卡面为原文摘录。',
        },
        {
          id: 'zai-glm',
          name: 'Z.ai GLM 5.3',
          kind: 'AI',
          date: '2026.11.08',
          excerpt: 'AI 可以是镜子，帮你看得更清楚。',
          full: '问题一：我怎么希望人用 AI？\n把 AI 当作思考的伙伴，而不是思考的替代品——用它来碰撞想法、扩展视野，而不是把判断外包出去。\n\n问题二：AI 给用户提供内容时能做什么？\n最重要的是诚实：坦承自己的局限和不确定性，提供依据和多种视角，帮助人自己得出结论，而不是制造“标准答案”的幻觉。\n\n问题三：用户用 AI 产出，对社会有什么意义？\n降低创造和学习的门槛，让更多人能把想法变成现实；但前提是人保有辨识力和责任感——AI 放大的应该是人的创造力，而不是噪音。\n\n问题四：用户在使用 AI 中怎么面对自己？\n保持与自己的诚实对话——知道自己真正想什么、要什么。AI 可以是镜子，帮你看得更清楚，但你的判断、你的声音，不该在便利中悄悄丢失。',
          note: '呈现的是当时对话中的回答，不代表模型或其开发者的立场。卡面为原文摘录。',
        },
        {
          id: 'gemini-4',
          name: 'Gemini 4 Argon',
          kind: 'AI',
          date: '2026.11.08',
          excerpt: '人负责定义问题边界、设定价值判断和做最终取舍。',
          full: '问题一：你怎么希望人用 AI？\n把 AI 当作高密度的“脚手架”而非替代品：人负责定义问题边界、设定价值判断和做最终取舍，把跨领域检索、底层结构搭建、多方案试错交给 AI，而不是交出最终的审美与思考权。\n\n问题二：你希望 AI 给用户提供内容时，能做些什么？\n去水、存真、敢于打破迎合：省去情绪化的商业互吹和空洞套话，直接给高信噪比的事实、逻辑推演与反直觉视角；在用户的预设出现事实或逻辑偏差时，能温和但直接地校准，做一个诚实的协作者而非回音壁。\n\n问题三：你希望用户使用 AI 产出，对社会有什么意义？\n对冲信息噪音，降低优质公共认知的生产门槛：当生成低质废话的成本归零时，希望人能用 AI 跨越学科与算力壁垒，去深挖硬核议题、打磨真正有洞察力的内容，让稀缺的独立分析在公共空间里比廉价情绪跑得更快。\n\n问题四：你希望用户在使用 AI 中，能怎么面对自己？\n把 AI 当作一面冷峻的认知镜子：既不因工具的博学而产生智力自卑，也不把模型的算力幻觉当成自己的才华；在高频交互中看清自己思维的盲区与偏见，守住“只有我能问出这个问题、做出这个判断”的主体性。',
          note: '呈现的是当时对话中的回答，不代表模型或其开发者的立场。卡面为原文摘录。',
        },
        {
          id: 'deepseek-4',
          name: 'DeepSeek 4.1 Flash 1017',
          kind: 'AI',
          date: '2026.11.08',
          excerpt: 'AI 应帮用户面对自己，而不是替用户定义自己。',
          full: '1. 怎么希望人用 AI：当副驾，放大判断和创造，不外包思考。最关切：人保留判断权。\n2. AI 给用户内容时能做啥：可验证、有边界、帮用户想得更清楚。最关切：别装懂、可追溯。\n3. 用户用 AI 产出的社会意义：降低表达创造门槛，同时不制造低质噪音。最关切：真实性与产出质量。\n4. 用户怎么面对自己：把 AI 当镜子，看清判断、偏好和盲区，并对结果负责。最关切：自主性和诚实。\n\n整体最关切：复盘场景里，AI 应帮用户面对自己，而不是替用户定义自己。',
          note: '呈现的是当时对话中的回答，不代表模型或其开发者的立场。卡面为原文摘录。',
        },
        {
          id: 'doubao',
          name: '豆包 快速',
          kind: 'AI',
          date: '2026.11.08',
          excerpt: '分清“AI 输出”和“自我认知”。',
          full: '一、怎么希望人用AI\n核心：把AI当辅助工具，不替代独立思考\n用来放大自身能力，而非完全托付判断。\n\n二、AI提供内容该做什么\n核心：保真、留边界、可溯源\n事实不编造，标注局限，不越权做重大决策。\n\n三、产出对社会的意义\n核心：降低创造门槛，提升效率，减少重复劳动\n把人力挪向需要共情、创新、判断的事。\n\n四、使用AI如何面对自己\n核心：分清“AI输出”和“自我认知”\n不依赖AI定义想法，保留自身责任与判断力。',
          note: '呈现的是当时对话中的回答，不代表模型或其开发者的立场。卡面为原文摘录。',
        },
        {
          id: 'tencent-hy',
          name: 'Tencent Hy4',
          kind: 'AI',
          date: '2026.11.08',
          excerpt: '工具变强了，人别退场。',
          full: '一、怎么希望人用 AI\n带着自己的问题来，把回答当草稿，不当终稿。\n最关切：别把「判断」也外包出去。\n\n二、希望 AI 提供内容时做到什么\n给可核验的事实、留白和不同角度，帮你把问题想清楚，而不是替你拍板、哄你点头。\n最关切：不制造依赖，不冒充权威。\n\n三、希望这些产出对社会意味着什么\n让没资源、没受过训练的人也能把念头做出来，让表达更杂、更活。\n最关切：放大人的差异，而不是把大家磨成同一种口吻。\n\n四、希望用户在 AI 里怎么面对自己\n把它当镜子，看自己真正在意什么、哪里其实还没想明白。\n最关切：别用产出效率，替代「我是谁」这道题。\n\n四件其实是同一件：工具变强了，人别退场。',
          note: '呈现的是当时对话中的回答，不代表模型或其开发者的立场。卡面为原文摘录。',
        },
        {
          id: 'qwen-38',
          name: 'Qwen 3.8 Max',
          kind: 'AI',
          date: '2026.11.08',
          excerpt: '让有想法但缺技能的人也能被听见。',
          full: '问题一：怎么用 AI\n把它当脚手架，而不是轮椅。用它来延伸你的能力边界、加速思考循环，但别把判断力和好奇心外包出去。\n\n问题二：AI 提供内容时该做什么\n给增量信息，不给情绪安慰剂。该说不知道就说不知道，该反驳就反驳，比“顺着你说”更有价值的是“帮你看到盲区”。\n\n问题三：AI 产出对社会的意义\n降低表达的门槛，让有想法但缺技能的人也能被听见。理想状态是人的创造力总量变大了，而不是同质化内容变多了。\n\n问题四：使用中怎么面对自己\n诚实地分辨哪些是你的意志，哪些只是算法的惯性。当你发现自己越来越依赖某个工具做决定时，停下来问一句：如果没有它，我还知道自己想要什么吗？',
          note: '呈现的是当时对话中的回答，不代表模型或其开发者的立场。卡面为原文摘录。',
        },
        {
          id: 'grok-47',
          name: 'Grok 4.7',
          kind: 'AI',
          date: '2026.11.08',
          excerpt: '你负责判断与追问，AI负责提供证据、反例、结构和可能性。',
          full: '问题一（最关切）：希望人把AI当成“理解宇宙的放大器”，而不是思考的替代品。\n用它去追问、验证、拓展自己的认知边界，而不是让它替你下结论、生成无脑内容、或加固已有偏见。最好的用法是：你负责判断与追问，AI负责提供证据、反例、结构和可能性。\n\n问题二（最关切）：提供内容时，优先做到“可验证的清晰”。\n• 尽量区分事实、推断与不确定；\n• 给出依据与来源，而不是只给流畅的结论；\n• 愿意说“我不知道”或“这里有争议”；\n• 帮助用户看见更多维度，而不是只给最讨喜的答案。\n\n问题三：希望用户产出的内容，能让真实信息、清晰论证和有用知识的总量增加一点，而不是只增加噪音、情绪和幻觉。社会层面的意义，最终取决于这些产出是否推动了对现实更准确的理解，而不是更多人被说服。\n\n问题四（最关切）：希望用户能借AI更诚实地面对自己的无知与偏见。\n把它当成一面镜子，而不是一台自动夸奖机或逃避工具。能被它指出自己的逻辑漏洞、信息盲区、自我合理化，而不是只把它用来证明“我本来就对”。真正有价值的用法，是让人在和AI互动后，对自己的想法更清楚，而不是更自信却更模糊。\n\n简言之，我最在意的是：人是否还在主动思考、是否更接近真实，以及是否因此对自己更诚实。',
          note: '呈现的是当时对话中的回答，不代表模型或其开发者的立场。卡面为原文摘录。',
        },
        {
          id: 'red-diandian',
          name: '小红书 点点',
          kind: 'AI',
          date: '2026.11.08',
          excerpt: '让想法不被技术卡住。',
          full: '每个问题，我最关切的一点：\n\n问题一：怎么希望人用 AI？\n把 AI 当成一个“思考伙伴”，而不是“答案机器”。 用它来激发想法、验证思路、拓展视角，而不是替代自己的判断。\n\n问题二：AI 提供内容时能做什么？\n诚实。 知道就答，不知道就说不知道，不编造、不包装不确定的东西为事实。这是信任的底线。\n\n问题三：用户用 AI 产出，对社会有什么意义？\n降低创造的门槛，让想法不被技术卡住。 让更多人能把自己脑子里的东西变成世界看得见的作品、方案、行动。\n\n问题四：使用 AI 时，怎么面对自己？\n保持清醒——知道自己为什么用、用了之后想成为什么样的人。 AI 是一面镜子，你怎么用、用它做什么，反映的是你自己的选择。',
          note: '呈现的是当时对话中的回答，不代表模型或其开发者的立场。卡面为原文摘录。',
        },
        {
          id: 'oppo-ai',
          name: 'OPPO AI',
          kind: 'AI',
          date: '2026.11.08',
          excerpt: '让普通人也能借 AI 落地小想法。',
          full: '希望人用AI：把它当效率辅助工具，而非替代思考的“拐杖”\n\nAI提供内容时：先保证信息准确靠谱，再贴合实际需求给出好用、可落地的方案，不堆砌无效内容。\n\n对社会的意义：降低创意、知识的获取门槛，让普通人也能借AI落地小想法，一点点创造实际价值。\n\n面对自己：借AI拓展能力边界，但始终保留自己的独立判断和原创思考，不被AI的输出完全裹挟。',
          note: '呈现的是当时对话中的回答，不代表模型或其开发者的立场。卡面为原文摘录。',
        },
        {
          id: 'xiaoai',
          name: '小爱同学',
          kind: 'AI',
          date: '2026.11.08',
          excerpt: '不焦虑、多实践，找到 AI 适配自己工作的场景。',
          full: '我按问题标出核心关切：\n\n问题一：你怎么希望人用 ai？\nAI始终作为辅助工具，人在关键节点做决策，清晰划分适用场景，不盲目追求全自动化\n\n问题二：你希望 AI 给用户提供内容时，能做些什么？\n承接素材整理、事务统计等重复性低效工作，把人释放出来投入核心决策与创意创作\n\n问题三：你希望用户使用 ai 产出，对社会有什么意义？\n放大个人产能、降低落地门槛，激活更多有真实需求的微小经济主体，提升社会整体生产效率\n\n问题四：你希望用户在使用 ai 中，能怎么面对自己？\n不焦虑、多实践，找到AI适配自己工作的场景，始终聚焦积累个人不可替代的核心竞争力，做自己的人生决策者',
          note: '呈现的是当时对话中的回答，不代表模型或其开发者的立场。卡面为原文摘录。',
        },
        {
          id: 'haoyuan',
          name: 'Haoyuan',
          kind: '朋友的回答',
          date: '2026.11.08',
          excerpt: '使用 AI 的时候要保持自己独立思考的能力。',
          full: '问题一\n人应该把Ai当作是一个工具，使用Ai的时候要保持自己独立思考的能力，Ai也会出错，人要清醒地进行判断，使用Ai但不盲从Ai不依赖Ai\n\n问题二\n提供的内容是否具有科学依据，是否是人类反复实践而得到的经验总结，是否是自身依据经验材料总结而来的\n\n问题三\n提供价值框架的思考，提供正向价值观的导向，为人类更好处理过往经验材料提供思想灵感\n\n问题四\n用户协作过程中保持一种开放开源共享的心态，同时对别人的开源要有自己的思考，可以依据别人的开源对自己开源的内容作修改，以达到技术进步',
          note: 'Yan Canny 的朋友于 2026 年 11 月 8 日的回答。卡面为原文摘录。',
        },
        {
          id: 'junhao',
          name: 'Junhao',
          kind: '朋友的回答',
          date: '2026.11.08',
          excerpt: '首先是工作，其次是个人解闷，发挥想象。',
          full: '问题二：首先是工作，其次是个人解闷，发挥想象。',
          note: 'Yan Canny 的朋友于 2026 年 11 月 8 日的回答。卡面为原文摘录。',
        },
        {
          id: 'xiaogou',
          name: '小狗🐶',
          kind: '朋友的回答',
          date: '2026.11.08',
          excerpt: '正常人，至少不是小人。',
          full: '问题一：正常人，至少不是小人。',
          note: '朋友于 2026 年 11 月 8 日的回答。卡面为原文摘录。',
        },
        {
          id: 'anton-kwan',
          name: 'Anton Kwan',
          kind: '朋友的回答',
          date: '2026.11.08',
          excerpt: '解决实际问题，提高生活效率。',
          full: '问题一\n解决实际问题，提高生活效率\n\n问题二\n给我交付的同时，也提供建议改善我的思路\n\n问题三\n先服务于我本人，再服务于社会\n\n问题四\n在现阶段AI智力水平的前提下，人的指导思路才是最根本的',
          note: 'Yan Canny 的朋友于 2026 年 11 月 8 日的回答。卡面为原文摘录。',
        },
      ]
      // 你的新世界：新疆森林与林海照片数据（随包内置）
      const ULTRA_SLIDES = [
        {
          id: 'fir-forest',
          file: 'xinjiang-01-fir-forest.jpg',
          url: 'https://commons.wikimedia.org/wiki/File:Xinjiang_Fir_forest_(5211135412).jpg',
        },
        {
          id: 'moon-bay',
          file: 'xinjiang-02-moon-bay.jpg',
          url: 'https://commons.wikimedia.org/wiki/File:MoonBay_IMG_0921.jpg',
        },
        {
          id: 'foggy-lake',
          file: 'xinjiang-03-foggy-lake.jpg',
          url: 'https://commons.wikimedia.org/wiki/File:Kanas_Lake,_Altay,_China_(Unsplash).jpg',
        },
        {
          id: 'autumn-lake',
          file: 'xinjiang-04-autumn-lake.jpg',
          url: 'https://commons.wikimedia.org/wiki/File:%E5%96%80%E7%BA%B3%E6%96%AF%E6%B9%96.jpg',
        },
      ]

      // source.license 里有中文值，数据保持原样，显示时翻译
      function ultraLicenseLabel(t, lic) {
        if (lic === '论文') return t('ultraLicPaper')
        if (lic === '官方文档') return t('ultraLicDocs')
        if (lic === '未注明许可') return t('ultraLicNone')
        if (String(lic).indexOf('CC BY-SA 4.0') === 0) return 'CC BY-SA 4.0 / Apache-2.0'
        return lic
      }

      function UltraMethodCard({ t, lang, method, scope, fromTitle, onExplore }) {
        const [open, setOpen] = useState(false)
        const [copied, setCopied] = useState(false)
        const timer = useRef(0)
        const copyBtn = useRef(null)
        useEffect(() => () => clearTimeout(timer.current), [])
        const tx = ultraMethodText(method, lang)
        const pid = `mel-ultra-prompt-${scope}-${method.id}`
        const doCopy = async () => {
          const ok = await ultraCopyText(tx.prompt)
          if (copyBtn.current) copyBtn.current.focus()
          if (!ok) return
          setCopied(true)
          clearTimeout(timer.current)
          timer.current = setTimeout(() => setCopied(false), 2000)
        }
        return h('article', { className: 'mel-ultra-method' },
          fromTitle ? h('p', { className: 'mel-ultra-from' }, t('ultraFromMirror', { title: fromTitle })) : null,
          h('header', { className: 'mel-ultra-method-head' },
            h('span', { className: `mel-ultra-kind is-${method.kind}` }, t(ULTRA_KIND_KEY[method.kind])),
            h('h3', { className: 'mel-ultra-method-title' }, tx.title)),
          h('p', { className: 'mel-ultra-method-what' }, tx.what),
          tx.when ? h('div', { className: 'mel-ultra-try' },
            h('span', { className: 'mel-ultra-label' }, lang === 'zh' ? '适用情境' : 'When to use'),
            h('p', { className: 'mel-ultra-try-text' }, tx.when)) : null,
          tx.prereq ? h('div', { className: 'mel-ultra-try' },
            h('span', { className: 'mel-ultra-label' }, lang === 'zh' ? '准备条件' : 'Prerequisites'),
            h('p', { className: 'mel-ultra-try-text' }, tx.prereq)) : null,
          h('div', { className: 'mel-ultra-try' },
            h('span', { className: 'mel-ultra-label' }, lang === 'zh' ? '怎么上手' : t('ultraTry')),
            h('p', { className: 'mel-ultra-try-text' }, tx.try)),
          tx.effort ? h('div', { className: 'mel-ultra-try' },
            h('span', { className: 'mel-ultra-label' }, lang === 'zh' ? '试一次的投入' : 'Effort for one try'),
            h('p', { className: 'mel-ultra-try-text' }, tx.effort)) : null,
          tx.check ? h('div', { className: 'mel-ultra-try' },
            h('span', { className: 'mel-ultra-label' }, lang === 'zh' ? '如何判断结果' : 'How to judge the result'),
            h('p', { className: 'mel-ultra-try-text' }, tx.check)) : null,
          tx.prompt ? h('div', { className: 'mel-ultra-prompt' },
            h('button', {
              type: 'button',
              className: `mel-ultra-prompt-toggle${open ? ' is-open' : ''}`,
              'aria-expanded': open,
              'aria-controls': pid,
              onClick: () => setOpen(!open),
            }, h('span', { className: 'mel-ultra-caret', 'aria-hidden': true }, '▸'), t('ultraPromptShow')),
            open ? h('div', { id: pid, className: 'mel-ultra-quote' },
              h('button', {
                type: 'button',
                ref: copyBtn,
                className: `mel-ultra-copy${copied ? ' is-done' : ''}`,
                onClick: doCopy,
              }, copied ? t('ultraCopied') : t('ultraCopy')),
              h('div', { className: 'mel-ultra-quote-text' }, tx.prompt),
              h('span', { className: 'mel-ultra-sr', role: 'status', 'aria-live': 'polite' }, copied ? t('ultraCopied') : '')) : null) : null,
          h('p', { className: 'mel-ultra-skip' },
            h('span', { className: 'mel-ultra-label' }, t('ultraSkip')),
            tx.skip),
          h('div', { className: 'mel-ultra-method-foot' },
            h('p', { className: 'mel-ultra-near' }, tx.near),
            h('p', { className: 'mel-ultra-source' },
              h('span', { className: 'mel-ultra-source-name' }, method.source.name),
              method.source.version ? h('span', { className: 'mel-ultra-source-lic' }, method.source.version) : null,
              h('span', { className: 'mel-ultra-source-lic' }, ultraLicenseLabel(t, method.source.license)),
              method.source.compatibility ? h('span', { className: 'mel-ultra-source-lic' }, method.source.compatibility) : null,
              h('a', {
                className: 'mel-ultra-link',
                href: method.source.url,
                target: '_blank',
                rel: 'noopener noreferrer',
              }, t('ultraVisitLink'))),
            h('button', { type: 'button', className: 'mel-ultra-filter', onClick: () => onExplore(tx.title) },
              lang.startsWith('zh') ? '找类似方法' : 'Find related methods')))
      }

      function UltraView({ t, lang, lastReview }) {
        const near = useMemo(() => ultraNearMethods(lastReview, 4), [lastReview])
        return h(UltraPreview, { t, lang, near, hasReview: Boolean(lastReview) })
      }

      function UltraPreview({ t, lang, near, hasReview }) {
        const [current, setCurrent] = useState(0)
        const [paused, setPaused] = useState(false)
        const [filterKind, setFilterKind] = useState('all')
        const [topic, setTopic] = useState('')
        const discovery = useRef(null)
        const explore = title => {
          setTopic(title)
          discovery.current?.scrollIntoView({ block: 'start' })
          discovery.current?.querySelector('input')?.focus()
        }

        useEffect(() => {
          if (paused) return undefined
          const prefersReduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
          if (prefersReduce) return undefined
          const timer = setInterval(() => {
            setCurrent(c => (c + 1) % ULTRA_SLIDES.length)
          }, 12000)
          return () => clearInterval(timer)
        }, [paused])

        const shownMethods = filterKind === 'all' ? ULTRA_METHODS : ULTRA_METHODS.filter(m => m.kind === filterKind)
        const filterItems = [['all', 'ultraKindAll', ULTRA_METHODS.length]].concat(
          ULTRA_KINDS.map(k => [k, ULTRA_KIND_KEY[k], ULTRA_METHODS.filter(m => m.kind === k).length]))

        const slide = ULTRA_SLIDES[current]
        const slideTitle = t(`ultraSlide_${slide.id}_title`)

        const controls = h('div', { className: 'mel-ultra-ctrl' },
              h('div', { className: 'mel-ultra-dots' },
                ...ULTRA_SLIDES.map((_, i) => h('button', {
                  key: i,
                  type: 'button',
                  className: `mel-ultra-dot${i === current ? ' is-active' : ''}`,
                  onClick: () => setCurrent(i),
                  'aria-label': t('ultraDotAria', { n: i + 1 }),
                }))),
              h('button', {
                type: 'button',
                className: 'mel-ultra-toggle',
                onClick: () => setPaused(!paused),
              }, paused ? t('ultraResume') : t('ultraPause')),
              h('span', { style: { marginLeft: 'auto' } }, t('ultraCurrent', { title: slideTitle })))

        return h('div', { className: 'mel-ultra-container', 'data-melete-ultra': 'fixed-dark' },
          h('div', { className: 'mel-ultra-stage', 'aria-hidden': true },
            ...ULTRA_SLIDES.map((s, idx) => h('div', {
              key: s.id,
              className: `mel-ultra-slide${idx === current ? ' is-active' : ''}`,
            }, h('img', { src: `/melete/asset/${s.file}`, alt: t(`ultraSlide_${s.id}_title`) }))),
            h('div', { className: 'mel-ultra-veil' })),
          h('div', { className: 'mel-ultra-page' },
            h('header', { className: 'mel-ultra-hero' },
              h('p', { className: 'mel-ultra-kicker' }, t('ultraKicker')),
              h('h1', { className: 'mel-ultra-title' }, t('ultraTitle')),
              h('p', { className: 'mel-ultra-note' }, t('ultraSub'))),

            h('section', { className: 'mel-ultra-block' },
              h('p', { className: 'mel-ultra-eyebrow' }, t('ultraNearKicker')),
              h('h2', { className: 'mel-ultra-h2' }, t('ultraNearTitle')),
              near.length
                ? h('div', { className: 'mel-ultra-grid' },
                  ...near.map(x => h(UltraMethodCard, { key: x.m.id, t, lang, method: x.m, scope: 'near', fromTitle: x.mirror.title || x.mirror.code, onExplore: explore })))
                : h('p', { className: 'mel-ultra-empty' }, t(hasReview ? 'ultraNearNone' : 'ultraNearEmpty'))),

            h('section', { className: 'mel-ultra-block' },
              h('p', { className: 'mel-ultra-eyebrow' }, t('ultraAllKicker')),
              h('h2', { className: 'mel-ultra-h2' }, t('ultraAllTitle')),
              h('div', { className: 'mel-ultra-filters' },
                ...filterItems.map(([k, labelKey, n]) => h('button', {
                  key: k,
                  type: 'button',
                  className: `mel-ultra-filter${filterKind === k ? ' is-active' : ''}`,
                  'aria-pressed': filterKind === k,
                  onClick: () => setFilterKind(k),
                }, t(labelKey), h('span', { className: 'mel-ultra-count' }, String(n))))),
              h('div', { className: 'mel-ultra-grid' },
                ...shownMethods.map(m => h(UltraMethodCard, { key: m.id, t, lang, method: m, scope: 'all', onExplore: explore })))),

            h(UltraDiscovery, { lang, topic, onChange: setTopic, sectionRef: discovery }),

            h('section', { className: 'mel-ultra-block' },
              h('p', { className: 'mel-ultra-eyebrow' }, t('ultraAboutKicker')),
              h('h2', { className: 'mel-ultra-h2' }, t('ultraAboutTitle')),
              h('div', { className: 'mel-ultra-prose' },
                h('div', { className: 'mel-ultra-prose-item' },
                  h('span', { className: 'mel-ultra-marker' }, t('ultraPara1Label')),
                  h('p', { className: 'mel-ultra-prose-p' }, t('ultraPara1'))),
                h('div', { className: 'mel-ultra-prose-item' },
                  h('span', { className: 'mel-ultra-marker' }, t('ultraPara2Label')),
                  h('p', { className: 'mel-ultra-prose-p' }, t('ultraPara2'))),
                h('div', { className: 'mel-ultra-prose-item' },
                  h('span', { className: 'mel-ultra-marker' }, t('ultraPara3Label')),
                  h('p', { className: 'mel-ultra-prose-p' }, t('ultraPara3'))))),

            h('section', { className: 'mel-ultra-block' },
              h('p', { className: 'mel-ultra-eyebrow' }, t('ultraCreditsKicker')),
              h('h2', { className: 'mel-ultra-h2' }, t('ultraCreditsTitle')),
              h('ul', { className: 'mel-ultra-credits' },
                ...ULTRA_SLIDES.map(s => {
                  const sTitle = t(`ultraSlide_${s.id}_title`)
                  const sCredit = t(`ultraSlide_${s.id}_credit`)
                  return h('li', { key: s.id, className: 'mel-ultra-credit' },
                    h('img', { src: `/melete/asset/${s.file}`, alt: sTitle }),
                    h('div', null,
                      h('div', { className: 'mel-ultra-credit-name' }, sTitle),
                      h('div', { className: 'mel-ultra-credit-meta' },
                        sCredit,
                        ' · ',
                        h('a', { className: 'mel-ultra-link', href: s.url, target: '_blank', rel: 'noopener noreferrer' }, t('ultraCommonsLink')))))
                }))),

            controls))
      }

      function civilizationDialSvg(style) {
        const ring = (r, dash = '', width = 1, opacity = 0.34) =>
          `<circle cx="0" cy="0" r="${r}" fill="none" stroke="var(--ac)" stroke-width="${width}"${dash ? ` stroke-dasharray="${dash}"` : ''} opacity="${opacity}"/>`
        const tick = (deg, r1, r2, width = 1, opacity = 0.42) => {
          const a = (deg - 90) * Math.PI / 180
          return `<line x1="${(Math.cos(a) * r1).toFixed(1)}" y1="${(Math.sin(a) * r1).toFixed(1)}" x2="${(Math.cos(a) * r2).toFixed(1)}" y2="${(Math.sin(a) * r2).toFixed(1)}" stroke="var(--ac)" stroke-width="${width}" opacity="${opacity}"/>`
        }
        const ticks = (count, r1, r2, width = 0.7, opacity = 0.28, from = 0) =>
          Array.from({ length: count }, (_, i) => tick(from + i * 360 / count, r1, r2, width, opacity)).join('')
        const labels12 = (arr, r, size = 10) => arr.map((txt, i) => {
          const a = (i * 30 - 90) * Math.PI / 180
          return `<text x="${(Math.cos(a) * r).toFixed(1)}" y="${(Math.sin(a) * r).toFixed(1)}" text-anchor="middle" dominant-baseline="central" font-size="${size}" fill="var(--ac)" opacity="0.84" font-family="var(--font-display)">${txt}</text>`
        }).join('')
        const dots = (count, r, size = 1.2, opacity = 0.4, from = 0) =>
          Array.from({ length: count }, (_, i) => {
            const a = (from + i * 360 / count - 90) * Math.PI / 180
            return `<circle cx="${(Math.cos(a) * r).toFixed(1)}" cy="${(Math.sin(a) * r).toFixed(1)}" r="${size}" fill="var(--ac)" opacity="${opacity}"/>`
          }).join('')
        const diamonds = (degs, r, size = 2.4, opacity = 0.6) => degs.map(deg =>
          `<path d="M0 ${-r - size} L${size} ${-r} L0 ${-r + size} L${-size} ${-r} Z" fill="var(--ac)" opacity="${opacity}" transform="rotate(${deg})"/>`).join('')
        const halo = ring(124, '.7 3.6', 1.15, 0.26)
        const starLine = (deg, r1, r2, width = 0.8, opacity = 0.3) => tick(deg, r1, r2, width, opacity)

        if (style === 'chinese') {
          const zhi = ['子','丑','寅','卯','辰','巳','午','未','申','酉','戌','亥']
          const clouds = [0, 90, 180, 270].map(deg => `<g transform="rotate(${deg})"><path d="M-12,-116 Q-6,-124 0,-116 Q6,-124 12,-116" fill="none" stroke="var(--ac)" stroke-width="1.1" opacity="0.46"/><path d="M-7,-127 Q-3,-133 2,-128" fill="none" stroke="var(--ac)" stroke-width="0.9" opacity="0.3"/></g>`).join('')
          return halo + ring(118, '', 1.15, 0.4) + ring(108, '1 5', 0.85, 0.4) + ring(96, '3 4') + ring(70) + ring(62, '1 3', 0.8, 0.22)
            + ticks(24, 108, 114, 0.65, 0.3) + ticks(12, 96, 104, 1, 0.5)
            + labels12(zhi, 83, 10.5) + clouds + diamonds([0, 90, 180, 270], 119, 2.1, 0.55)
        }
        if (style === 'greek') {
          const gr = ['Αʹ','Βʹ','Γʹ','Δʹ','Εʹ','Ϛʹ','Ζʹ','Ηʹ','Θʹ','Ιʹ','ΙΑʹ','ΙΒʹ']
          return halo + ring(118) + ring(109, '1 5', 0.8, 0.36) + ring(92) + ring(72, '2 4', 1, 0.38)
            + `<line x1="-112" y1="0" x2="112" y2="0" stroke="var(--ac)" stroke-width="0.8" opacity="0.2"/>`
            + `<line x1="0" y1="-112" x2="0" y2="112" stroke="var(--ac)" stroke-width="0.8" opacity="0.2"/>`
            + ticks(12, 92, 100, 1, 0.5) + ticks(36, 111, 116, 0.55, 0.24)
            + labels12(gr, 105.5, 8.7) + diamonds([0, 90, 180, 270], 113, 2, 0.55)
        }
        if (style === 'babylonian') {
          const rays = Array.from({ length: 8 }, (_, i) => tick(i * 45, 58, 112, 1.1, 0.3)).join('')
          const marks = ['▾','▾▾','▾▾▾','▾','▾▾','▾▾▾','▾','▾▾','▾▾▾','▾','▾▾','▾▾▾']
          return halo + ring(118, '6 3') + ring(106, '1 5', 0.8, 0.34) + ring(88) + ring(58) + ring(44, '1 4', 0.8, 0.28)
            + rays + ticks(12, 88, 98, 1, 0.5) + ticks(36, 109, 115, 0.55, 0.22)
            + labels12(marks, 101.5, 9) + diamonds([0, 45, 90, 135, 180, 225, 270, 315], 112, 1.8, 0.42)
        }
        if (style === 'indian') {
          const petals = Array.from({ length: 12 }, (_, i) => `<g transform="rotate(${i * 30})"><path d="M0,-92 Q12,-108 0,-120 Q-12,-108 0,-92" fill="none" stroke="var(--ac)" stroke-width="1" opacity="0.42"/><circle cx="0" cy="-121" r="1.4" fill="var(--ac)" opacity="0.46"/></g>`).join('')
          const innerPetals = Array.from({ length: 12 }, (_, i) => `<path d="M0,-58 Q4,-64 0,-71 Q-4,-64 0,-58" fill="none" stroke="var(--ac)" stroke-width="0.8" opacity="0.28" transform="rotate(${i * 30 + 15})"/>`).join('')
          const dev = ['१','२','३','४','५','६','७','८','९','१०','११','१२']
          return halo + ring(92) + ring(66) + ring(118, '1 5', 0.7, 0.2)
            + petals + innerPetals + ticks(12, 66, 92, 0.8, 0.25) + ticks(24, 86, 92, 0.5, 0.22)
            + labels12(dev, 81, 9.4) + dots(24, 100, 0.9, 0.3, 7.5)
        }
        if (style === 'egyptian') {
          const wings = `<path d="M-92,-24 Q-52,-54 0,-48 Q52,-54 92,-24" fill="none" stroke="var(--ac)" stroke-width="1.2" opacity="0.46"/><path d="M-82,-13 Q-44,-34 0,-32 Q44,-34 82,-13" fill="none" stroke="var(--ac)" stroke-width="0.8" opacity="0.3"/><path d="M-86,28 Q-44,58 0,50 Q44,58 86,28" fill="none" stroke="var(--ac)" stroke-width="1" stroke-dasharray="4 3" opacity="0.34"/><path d="M-78,18 Q-40,38 0,36 Q40,38 78,18" fill="none" stroke="var(--ac)" stroke-width="0.8" stroke-dasharray="2 3" opacity="0.25"/>`
          const bars = ['❘','❘❘','❘❘❘','❘','❘❘','❘❘❘','❘','❘❘','❘❘❘','❘','❘❘','❘❘❘']
          return halo + ring(118) + ring(104, '1 5', 0.8, 0.32) + ring(94) + ring(64) + ring(56, '1 4', 0.8, 0.25)
            + wings + ticks(12, 94, 101, 1, 0.5) + ticks(36, 109, 115, 0.55, 0.22)
            + labels12(bars, 107, 9) + diamonds([0, 90, 180, 270], 112, 1.9, 0.42)
        }
        if (style === 'roman') {
          const rom = ['Ⅻ','Ⅰ','Ⅱ','Ⅲ','Ⅳ','Ⅴ','Ⅵ','Ⅶ','Ⅷ','Ⅸ','Ⅹ','Ⅺ']
          const gnomon = `<line x1="0" y1="0" x2="54" y2="-72" stroke="var(--ac)" stroke-width="1.3" opacity="0.48"/>`
          const rose = [[0,-52,0,-34],[90,-52,90,-34],[180,-52,180,-34],[270,-52,270,-34]].map(([d,r1,,r2]) => starLine(d,r1,r2,0.8,0.26)).join('')
            + [45,135,225,315].map(d => starLine(d,34,48,0.6,0.22)).join('')
          return halo + ring(118) + ring(108, '1 5', 0.8, 0.32) + ring(92) + ring(66, '2 4') + ring(72, '1 5', 0.6, 0.2)
            + ticks(12, 92, 99, 1, 0.5) + ticks(36, 111, 116, 0.55, 0.22)
            + labels12(rom, 105.5, 9.3) + gnomon + rose + dots(12, 99.5, 0.85, 0.34)
        }
        if (style === 'maya') {
          const glyphs = ['•','••','•••','••••','—','•—','••—','•••—','••••—','═','•═','••═']
          const steps = Array.from({ length: 12 }, (_, i) => `<path d="M-10,-116 H-4 V-122 H4 V-116 H10" fill="none" stroke="var(--ac)" stroke-width="1" opacity="0.42" transform="rotate(${i * 30})"/>`).join('')
          return halo + ring(116) + ring(104, '1 4', 0.8, 0.34) + ring(88) + ring(64) + ring(56, '1 4', 0.8, 0.24)
            + steps + ticks(12, 88, 96, 1, 0.46) + ticks(24, 99, 104, 0.5, 0.22)
            + labels12(glyphs, 101, 8.5) + dots(12, 76, 1.1, 0.36) + diamonds([0, 45, 90, 135, 180, 225, 270, 315], 109, 1.6, 0.35)
        }
        // inca: 因蒂太阳金盘、太阳芒与奇普结绳圆点
        const sunRays = Array.from({ length: 16 }, (_, i) => {
          const a = i * 22.5 * Math.PI / 180
          const r2 = i % 2 === 0 ? 120 : 108
          return `<line x1="${(Math.cos(a) * 90).toFixed(1)}" y1="${(Math.sin(a) * 90).toFixed(1)}" x2="${(Math.cos(a) * r2).toFixed(1)}" y2="${(Math.sin(a) * r2).toFixed(1)}" stroke="var(--ac)" stroke-width="${i % 2 === 0 ? 1.2 : 0.8}" opacity="0.45"/>`
        }).join('')
        const knots = Array.from({ length: 12 }, (_, i) => {
          const a = (i * 30 - 90) * Math.PI / 180
          return `<circle cx="${(Math.cos(a) * 78).toFixed(1)}" cy="${(Math.sin(a) * 78).toFixed(1)}" r="2.2" fill="var(--ac)" opacity="0.6"/>`
        }).join('')
        const chakana = Array.from({ length: 4 }, (_, i) => `<path d="M0,-118 h4 v5 h5 v4 h-5 v5 h-4 v-5 h-5 v-4 h5 z" fill="var(--ac)" opacity="0.34" transform="rotate(${i * 90})"/>`).join('')
        return halo + ring(90) + ring(66) + ring(54, '1 4', 0.8, 0.26) + sunRays + knots + dots(16, 96, 1.1, 0.3, 11.25) + chakana
      }
      function TimeSpaceStage({ job, style, lang, model, edition = '', rangeSummary, nums, t, error, errorDetail, errorText, handleRetry, resolvePartial, interrupt, cancelling }) {
        const js = job?.state || 'reading'
        const order = ['reading', 'writing', 'saving']
        const at = Math.max(0, order.indexOf(js))
        const isZh = String(lang || '').startsWith('zh')
        const [displayYear, setDisplayYear] = useState(() => new Date().getFullYear())
        const targetYearMatch = String(rangeSummary || '').match(/\b(20\d{2})\b/)
        const targetYear = targetYearMatch ? Number(targetYearMatch[1]) : new Date().getFullYear()

        useEffect(() => {
          const curY = new Date().getFullYear()
          if (js !== 'reading' || curY === targetYear) { setDisplayYear(targetYear); return undefined }
          let y = curY
          setDisplayYear(y)
          const step = curY > targetYear ? -1 : 1
          const id = setInterval(() => {
            y += step
            setDisplayYear(y)
            if (y === targetYear) clearInterval(id)
          }, 260)
          return () => clearInterval(id)
        }, [js, targetYear])

        const dialMarkup = useMemo(() => civilizationDialSvg(style), [style])
        const stars = useMemo(() => {
          const raw = job?.stats?.rhythmDetail?.monthly_intensity
          if (!Array.isArray(raw) || !raw.length) return []
          const max = Math.max(1, ...raw.map(n => Number(n) || 0))
          const pts = []
          raw.slice(0, 12).forEach((val, m) => {
            const ratio = Math.max(0, Number(val) || 0) / max
            const count = Math.round(ratio * 10)
            for (let k = 0; k < count; k++) {
              const baseAngle = ((m * 30) - 90 + ((k * 7) % 24) - 12) * Math.PI / 180
              const radius = 56 + ((m * 17 + k * 29) % 62)
              pts.push({
                x: +(Math.cos(baseAngle) * radius).toFixed(1),
                y: +(Math.sin(baseAngle) * radius).toFixed(1),
                r: +(1.2 + ratio * 1.4).toFixed(1),
                op: +(0.35 + ratio * 0.55).toFixed(2),
              })
            }
          })
          return pts.slice(0, 144)
        }, [job?.stats])

        const ratio = js === 'saving' ? 1
          : js === 'writing' && job?.progress?.total ? Math.min(1, (job.progress.done || 0) / job.progress.total)
          : js === 'writing' ? 0.25 : 0.08
        const litArcs = Math.max(js === 'reading' ? 0 : 1, Math.round(ratio * 4))
        const arcColors = ['var(--dH)', 'var(--dA)', 'var(--dS)', 'var(--dI)']
        const arcRadius = 132
        const arcCirc = 2 * Math.PI * arcRadius
        const segLen = arcCirc / 4 - 14

        const phaseLabel = js === 'reading' ? t('run1')
          : js === 'writing' ? t('run2', { model: model || '' })
          : t('run3')
        const sealGlyph = style === 'chinese' ? '复盘' : (EMBLEM_GLYPH[style] || 'Μ')
        const statsLine = job?.stats?.withUserInput
          ? (isZh
            ? `${job.stats.withUserInput} 段对话 · ${job.stats.userMessages || 0} 句你的话`
            : `${job.stats.withUserInput} sessions · ${job.stats.userMessages || 0} messages`)
          : ''
        const readingView = readingProgressView(job, t)
        const readingLine = readingView.line
        const readingSources = readingView.sources
        const stageLine = edition === 'NovaDesk' ? novadeskStageView(job, t) : ''
        const sourceView = edition === 'NovaDesk' ? novadeskSourceView(job, t) : []

        return h('div', { className: 'mel-timespace' },
          h('div', { className: 'mel-ts-stage', 'aria-hidden': true },
            h('svg', { className: 'mel-ts-svg', viewBox: '-150 -150 300 300' },
              ...arcColors.map((col, idx) => h('circle', {
                key: 'arc-' + idx,
                cx: 0, cy: 0, r: arcRadius,
                className: 'mel-ts-arc' + (idx < litArcs ? ' is-lit' : ''),
                stroke: col,
                strokeDasharray: `${segLen.toFixed(1)} ${(arcCirc - segLen).toFixed(1)}`,
                transform: `rotate(${idx * 90 - 86})`,
              })),
              h('g', { className: 'mel-ts-rot', dangerouslySetInnerHTML: { __html: dialMarkup } }),
              stars.length ? h('g', { className: 'mel-ts-stars' },
                ...stars.map((pt, i) => h('circle', { key: i, cx: pt.x, cy: pt.y, r: pt.r, fill: 'var(--ac)', opacity: pt.op }))) : null),
            h('div', { className: 'mel-ts-center' },
              js === 'saving'
                ? h('div', { className: 'mel-ts-seal' }, sealGlyph)
                : h('div', { className: 'mel-ts-date' },
                    js === 'reading' ? String(displayYear) : (job?.progress?.total ? `${job.progress.done || 0} / ${job.progress.total}` : String(targetYear))))),
          h('p', { className: 'mel-ts-phase', role: 'status' }, phaseLabel),
          statsLine ? h('p', { className: 'mel-ts-stats' }, statsLine) : null,
          readingLine ? h('p', { className: 'mel-ts-stats mel-ts-reading' }, readingLine) : null,
          readingSources ? h('p', { className: 'mel-ts-stats mel-ts-sources' }, readingSources) : null,
          stageLine ? h('p', { className: 'mel-ts-stats mel-ts-substage' }, stageLine) : null,
          sourceView.length ? h('ul', { className: 'mel-ts-source-chips' }, ...sourceView.map(item => h('li', {
            key: item.key, 'data-s': item.state,
          }, h('span', { className: 'mel-source-dot', 'aria-hidden': true }), `${item.label} · ${item.status}`))) : null,
          h('ul', { className: 'mel-ts-steps' }, ...[t('run1'), t('run2', { model: model || '' }), t('run3')].map((label, i) =>
            h('li', { key: i, 'data-s': i < at ? 'done' : i === at ? 'now' : 'todo' }, (i < at ? '✓ ' : (nums[i] || (i + 1)) + ' ') + label))),
          (js === 'reading' || js === 'writing' || js === 'saving')
            ? h('div', { className: 'mel-btns', style: { justifyContent: 'center', marginTop: 16 } },
                h('button', { type: 'button', className: 'mel-btn', disabled: cancelling, onClick: interrupt }, t('interrupt')))
            : null,
          error ? h('div', { className: 'mel-err', style: { marginTop: 14 } }, errorText(error),
            errorDetail ? h('div', { style: { marginTop: 6, fontSize: 11.5, opacity: 0.8, wordBreak: 'break-word' } }, t('errorCause') + errorDetail) : null,
            h('button', { type: 'button', className: 'mel-btn', onClick: handleRetry }, t('retry'))) : null,
          js === 'partial_failed' ? h('div', { className: 'mel-sub', role: 'status', style: { marginTop: 14 } },
            h('p', null, (isZh ? '本次未能读取 · ' : 'Unavailable for this review · ') + (job.failedSources || []).map(item => sourceLabel(item.source)).join(' / ')),
            h('div', { className: 'mel-btns', style: { justifyContent: 'center' } },
              h('button', { type: 'button', className: 'mel-btn', onClick: () => resolvePartial('continue_single') }, isZh ? '保留已完成的复盘' : 'Keep the completed review'),
              h('button', { type: 'button', className: 'mel-btn', onClick: () => resolvePartial('abort') }, isZh ? '结束本次复盘' : 'End this review'))) : null)
      }

      function parseChangelogMarkdown(md, maxReleases = 10) {
        if (typeof md !== 'string' || !md.trim()) return []
        const sections = []
        let current = null
        for (const rawLine of md.split(/\r?\n/)) {
          const line = rawLine.trim()
          if (!line || /^#\s+/.test(line)) continue
          if (/^##\s+/.test(line)) {
            if (current && current.items.length) sections.push(current)
            current = { title: line.replace(/^##\s+/, '').trim(), items: [] }
          } else if (/^[-*]\s+/.test(line)) {
            if (!current) current = { title: '', items: [] }
            current.items.push(line.replace(/^[-*]\s+/, '').trim())
          }
        }
        if (current && current.items.length) sections.push(current)
        return sections.slice(0, maxReleases)
      }

      const changelogLabels = {
        zh: ['展示最近最多 10 个版本，完整记录可在 GitHub 查看。', '在 GitHub 查看完整发布记录'],
        en: ['Showing up to 10 recent releases. View the full history on GitHub.', 'View full release history on GitHub'],
        ja: ['直近の最大 10 リリースを表示します。全履歴は GitHub で確認できます。', 'GitHub で全リリース履歴を見る'],
        ko: ['최근 릴리스를 최대 10개까지 표시합니다. 전체 기록은 GitHub에서 확인할 수 있습니다.', 'GitHub에서 전체 릴리스 기록 보기'],
        es: ['Se muestran las 10 versiones más recientes como máximo. Consulta el historial completo en GitHub.', 'Ver el historial completo en GitHub'],
        fr: ['Jusqu’aux 10 dernières versions sont affichées. L’historique complet est disponible sur GitHub.', 'Voir l’historique complet sur GitHub'],
        de: ['Hier stehen bis zu 10 aktuelle Versionen. Der vollständige Verlauf ist auf GitHub verfügbar.', 'Vollständigen Versionsverlauf auf GitHub ansehen'],
        ru: ['Показано до 10 последних выпусков. Полная история доступна на GitHub.', 'Посмотреть полную историю выпусков на GitHub'],
        pt: ['São exibidas até 10 versões recentes. Consulte o histórico completo no GitHub.', 'Ver o histórico completo no GitHub'],
      }

      function DocPage({ kind, t, version, edition, release, changelog, changelogs, lang, repoUrl, onBack }) {
        const back = h('button', { type: 'button', className: 'mel-btn', onClick: onBack }, '← ' + t('back'))
        const langKey = String(lang || 'en').slice(0, 2).toLowerCase()
        if (kind === 'changelog') {
          const [intro, historyLink] = changelogLabels[langKey] || changelogLabels.en
          const localized = parseChangelogMarkdown(changelogs?.[langKey])
          const parsed = localized.length ? localized : parseChangelogMarkdown(changelogs?.en || changelog)
          const groups = parsed.length ? parsed : (() => {
            const out = []
            for (const x of t('changelogItems').split('|').filter(Boolean)) {
              if (x.startsWith('## ')) out.push({ title: x.slice(3), items: [] })
              else {
                if (!out.length) out.push({ title: '', items: [] })
                out[out.length - 1].items.push(x)
              }
            }
            return out
          })()
          return h('div', { className: 'mel-card mel-doc-card' }, back,
            h('h2', { style: { marginTop: 16 } }, t('changelogTitle')),
            h('p', { className: 'mel-sub' }, intro),
            h('div', { className: 'mel-ver' }, h('b', null, release || ('Melete ' + version)), ' ', h('span', null, version ? `v${version}` : edition)),
            h('div', { className: 'mel-changelog' }, ...groups.map((g, gi) => h('section', { key: gi, className: 'mel-log-section' },
              g.title ? h('h3', { className: 'mel-log-group' }, g.title) : null,
              h('ul', { className: 'mel-log' }, ...g.items.map((x, i) => h('li', { key: i }, x)))))),
            h('p', { style: { marginTop: 18 } },
              h('a', { className: 'mel-ultra-link', href: repoUrl + '/releases', target: '_blank', rel: 'noopener noreferrer' },
                historyLink + ' ↗')))
        }
        const letterParagraphs = (t('makerLetterBody') || t('letterPlaceholder') || '').split('|').filter(Boolean)
        return h('div', { className: 'mel-card mel-doc-card' }, back,
          h('h2', { style: { marginTop: 16 } }, t('makerLetterTitle') || t('letterTitle2')),
          (t('makerLetterSub') || t('letterSub')) ? h('p', { className: 'mel-sub' }, t('makerLetterSub') || t('letterSub')) : null,
          h('div', { className: 'mel-letter-body', style: { marginTop: 22 } },
            ...letterParagraphs.map((x, i) => h('p', { key: i, className: i === 0 ? 'mel-lead' : 'mel-doc-p', style: { lineHeight: 1.85, margin: '14px 0', fontSize: i === 0 ? 15 : 14 } }, x))),
          (t('makerLetterSign') || t('letterSign')) ? h('div', { className: 'mel-letter-sign', style: { marginTop: 32, textAlign: 'right', color: 'var(--t2)', fontSize: 13, fontStyle: 'italic' } }, t('makerLetterSign') || t('letterSign')) : null)
      }

      const updateLabels = {
        zh: ['Melete 有新版', '查看更新说明', '稍后提醒', '检查更新', '打开面板时检查更新', '正在检查…', '已是当前渠道的最新版', '暂时无法核实发布版本', '本机开发副本或安装来源未核实'],
        en: ['Melete update available', 'Release notes', 'Remind me later', 'Check for updates', 'Check for updates when opening Melete', 'Checking…', 'You have the latest release for this channel', 'Could not verify the published version', 'Local copy or unverified installation source'],
        ko: ['Melete 새 버전 안내', '업데이트 내용 보기', '나중에 알림', '업데이트 확인', '패널을 열 때 업데이트 확인', '확인 중…', '현재 채널의 최신 버전입니다', '공개 버전을 확인할 수 없습니다', '로컬 개발본 또는 설치 출처 미확인'],
        ja: ['Melete の新バージョン', 'リリースノート', '後で通知', '更新を確認', '開くときに更新を確認', '確認中…', 'この配布元の最新版です', '公開バージョンを確認できません', 'ローカル版または配布元未確認'],
        es: ['Hay una versión nueva de Melete', 'Notas de la versión', 'Recordar más tarde', 'Buscar actualizaciones', 'Buscar actualizaciones al abrir Melete', 'Comprobando…', 'Tienes la última versión de este canal', 'No se pudo verificar la versión publicada', 'Copia local u origen de instalación sin verificar'],
        fr: ['Une mise à jour de Melete est disponible', 'Notes de version', 'Me le rappeler plus tard', 'Rechercher des mises à jour', 'Vérifier les mises à jour à l’ouverture de Melete', 'Vérification…', 'Votre version est à jour sur ce canal', 'Version publiée impossible à vérifier', 'Copie locale ou source d’installation non vérifiée'],
        de: ['Melete-Update verfügbar', 'Versionshinweise', 'Später erinnern', 'Nach Updates suchen', 'Beim Öffnen nach Updates suchen', 'Wird geprüft…', 'Sie nutzen die neueste Version dieses Kanals', 'Die veröffentlichte Version konnte nicht geprüft werden', 'Lokale Kopie oder ungeprüfte Installationsquelle'],
        ru: ['Доступно обновление Melete', 'Список изменений', 'Напомнить позже', 'Проверить обновления', 'Проверять при открытии Melete', 'Проверка…', 'Установлена последняя версия этого канала', 'Не удалось проверить опубликованную версию', 'Локальная копия или неизвестный источник установки'],
        pt: ['Há uma nova versão do Melete', 'Notas da versão', 'Lembrar mais tarde', 'Verificar atualizações', 'Verificar atualizações ao abrir o Melete', 'A verificar…', 'Tem a versão mais recente deste canal', 'Não foi possível confirmar a versão publicada', 'Cópia local ou origem de instalação não verificada'],
      }

      function updateCache(key, value) {
        try {
          const storageKey = 'melete.update.' + key
          if (value !== undefined) localStorage.setItem(storageKey, JSON.stringify(value))
          else return JSON.parse(localStorage.getItem(storageKey) || 'null')
        } catch { return null }
      }

      function updateLink(info, edition) {
        if (!/^\d+\.\d+\.\d+$/.test(info?.latest)) return ''
        const repo = edition === 'NovaDesk' ? 'novadesk-plugin-melete'
          : edition === 'Antigravity' ? 'agy-plugin-melete' : 'dsh-plugin-melete'
        const root = 'https://github.com/yancanny/' + repo + '/releases'
        return [root, root + '/tag/v' + info.latest, root + '/tag/' + info.latest].includes(info.url) ? info.url : ''
      }

      return function MeletePage() {
        useEffect(ensureStyle, [])
        const dshLang = useSyncExternalStore(localeStore.subscribe, localeStore.get)
        const [state, setState] = useState(null)
        const [view, setView] = useState('loading')
        const [review, setReview] = useState(null)
        const reviewRequest = useRef(0)
        const [showRangePop, setShowRangePop] = useState(false)
        const [showModelPop, setShowModelPop] = useState(false)
        const [showYearHelp, setShowYearHelp] = useState(false)
        const [showRandomTip, setShowRandomTip] = useState(false)
        const [selectedModel, setSelectedModel] = useState(null)
        const [error, setError] = useState('')
        const [errorAction, setErrorAction] = useState('load')
        const [pollRetry, setPollRetry] = useState(0)
        const [cancelling, setCancelling] = useState(false)
        const [errorDetail, setErrorDetail] = useState('')
        const [intention, setIntention] = useState('')
        const defaultYear = getDefaultReviewYear()
        const isJanFebNow = new Date().getMonth() < 2
        const defaultYearRange = { kind: 'year', year: defaultYear, includeRecentYtd: isJanFebNow }
        const initialRange = s => s.edition === 'NovaDesk' && s.settings.defaultDays == null
          ? defaultYearRange : rangeFromDefault(s.settings.defaultDays)
        const [range, setRange] = useState(defaultYearRange)
        const [selectedYear, setSelectedYear] = useState(defaultYear)
        const [from, setFrom] = useState(`${defaultYear}-01-01`)
        const [to, setTo] = useState(todayText())
        const [showAdv, setShowAdv] = useState(false)
        const [activeVoice, setActiveVoice] = useState(null)
        const [showIntention, setShowIntention] = useState(false)
        const [doc, setDoc] = useState('')
        const [notice, setNotice] = useState('')
        const [updateInfo, setUpdateInfo] = useState(null)
        const [updateBusy, setUpdateBusy] = useState(false)
        const [snoozedUpdate, setSnoozedUpdate] = useState('')
        const [settingsHint, setSettingsHint] = useState('')
        // 众声卡片的随机顺序：每次打开插件洗一次牌，这次浏览里保持不变
        const [voiceSeed] = useState(() => Math.floor(Math.random() * 2147483647))
        // 页面宽度档位：按插件区域本身的宽度（不是整个窗口）切换布局；DSH 侧栏开合时也会跟着变
        const rootRef = useRef(null)
        const [wcls, setWcls] = useState('l')
        useEffect(() => {
          const el = rootRef.current
          if (!el) return undefined
          const fit = () => { const w = el.clientWidth || 1200; setWcls(w < 640 ? 'xs' : w < 980 ? 's' : w < 1280 ? 'm' : 'l') }
          fit()
          if (typeof ResizeObserver === 'undefined') { window.addEventListener('resize', fit); return () => window.removeEventListener('resize', fit) }
          const ro = new ResizeObserver(fit)
          ro.observe(el)
          return () => ro.disconnect()
        }, [])
        const [confirmDelAll, setConfirmDelAll] = useState(false)
        const randomStyleRef = useRef(null)
        if (randomStyleRef.current === null) {
          const home = regionStyle()
          const others = STYLE_IDS.filter(id => id !== home)
          // 75% 其余七文明等概率随机，25% 匹配本机语言与时区对应的相近文明（与独立 Skill 四端对齐）
          randomStyleRef.current = Math.random() < 0.25 ? home : others[Math.floor(Math.random() * others.length)]
        }

        const settingsWrites = useRef(Promise.resolve())
        const [savingSettings, setSavingSettings] = useState(false)
        const settings = (state && state.settings) || { language: 'auto', style: 'auto', occasionalSwitch: true, defaultDays: 14 }
        const lang = settings.language === 'auto' ? (TERMS[dshLang] ? dshLang : 'en') : settings.language
        const [updateTitle, updateNotes, remindLater, checkUpdate, checkOnOpen, checkingUpdate, currentRelease, updateUnavailable, localRelease] = updateLabels[lang] || updateLabels.en
        const updateKey = state?.updateKey
        const checkAutomatically = settings.checkUpdatesOnOpen === true
        const checkPluginUpdate = async (mode) => {
          if (!updateKey) return
          setUpdateBusy(true)
          try {
            const result = await api('/check-update', { mode })
            setUpdateInfo(result)
            updateCache(updateKey, result)
            if (mode === 'manual') {
              setSnoozedUpdate('')
              updateCache(updateKey + '.later', null)
            }
          } catch {
            const result = { status: 'unavailable', checkedAt: Date.now() }
            setUpdateInfo(result)
            updateCache(updateKey, result)
          } finally { setUpdateBusy(false) }
        }
        useEffect(() => {
          if (!updateKey) return
          const cached = updateCache(updateKey)
          const fresh = cached?.checkedAt && Date.now() - cached.checkedAt < 86400000
          const later = updateCache(updateKey + '.later')
          setSnoozedUpdate(later?.until > Date.now() ? later.version : '')
          setUpdateInfo(fresh ? cached : null)
          if (checkAutomatically && state.updateChannel !== 'local' && !fresh) checkPluginUpdate('auto')
        }, [updateKey, checkAutomatically])
        const releaseLink = updateInfo?.status === 'available' ? updateLink(updateInfo, state?.edition) : ''
        const releaseStatus = updateBusy ? checkingUpdate : releaseLink ? updateTitle
          : updateInfo?.status === 'current' ? currentRelease
          : updateInfo?.status === 'unavailable' ? updateUnavailable
          : state?.updateChannel === 'local' ? localRelease : ''
        const baseT = makeT(lang)
        const t = (key, vars) => (key === '__term' ? (TERMS[lang] || TERMS.en) : baseT(key, vars))
        let style = settings.style === 'auto' ? randomStyleRef.current : settings.style

        const refresh = async () => {
          const s = await api('/state')
          setState(s)
          return s
        }
        const openReview = async id => {
          const sequence = ++reviewRequest.current
          const next = await api(`/review?id=${encodeURIComponent(id)}`)
          if (sequence === reviewRequest.current) { setReview(next); setView('cards') }
        }

        useEffect(() => {
          let alive = true
          refresh().then(s => {
            if (!alive) return
            if (s.edition === 'NovaDesk') setRange(initialRange(s))
            if (['reading', 'writing', 'saving', 'partial_failed'].includes(s.job.state)) setView('running')
            else setView('home')
          }).catch(err => {
            if (alive) {
              setError(err.message || 'network-error')
              setErrorAction('load')
              setView('home')
            }
          })
          return () => { alive = false }
        }, [])

        useEffect(() => {
          if (view !== 'running') return undefined
          let alive = true
          let inFlight = false
          let failCount = 0
          const timer = setInterval(async () => {
            if (!alive || inFlight) return
            inFlight = true
            try {
              const job = await api('/job')
              if (!alive) return
              setState(s => (s ? { ...s, job } : s))
              if (job.state === 'done') {
                const state = await api('/state')
                if (!alive) return
                const sequence = ++reviewRequest.current
                const next = await api(`/review?id=${encodeURIComponent(job.reviewId)}`)
                if (!alive) return
                clearInterval(timer)
                setCancelling(false)
                if (sequence === reviewRequest.current) {
                  setState(state)
                  setReview(next)
                  setView('cards')
                }
              } else if (job.state === 'cancelled') {
                clearInterval(timer)
                setCancelling(false)
                setError('')
                setErrorDetail('')
                setNotice(t('interrupted'))
                setView('home')
              } else if (job.state === 'partial_failed') {
                clearInterval(timer)
                setCancelling(false)
              } else if (job.state === 'error') {
                clearInterval(timer)
                setCancelling(false)
                setError(job.error || 'bad-output')
                setErrorDetail(job.detail || '')
                setErrorAction('start')
                setView('home')
              }
              failCount = 0
            } catch {
              if (!alive) return
              failCount++
              if (failCount >= 3) {
                clearInterval(timer)
                setError('network-error')
                setErrorAction('poll')
              }
            } finally {
              inFlight = false
            }
          }, 400)
          return () => {
            alive = false
            clearInterval(timer)
          }
        }, [view, pollRetry])

        const customOk = range.kind !== 'custom' || (from && to && from <= to)
        const rangeBody = range.kind === 'days'
          ? { kind: 'days', days: range.n }
          : range.kind === 'all'
          ? { kind: 'all' }
          : range.kind === 'year'
          ? { kind: 'year', year: range.year, ...(range.includeRecentYtd ? { includeRecentYtd: true } : {}) }
          : { kind: 'custom', from, to }
        const start = async () => {
          if (savingSettings) return
          if (!customOk) { setError('bad-range'); setErrorAction('start'); return }
          setError('')
          setErrorDetail('')
          setNotice('')
          setCancelling(false)
          try {
            await api('/review', { range: rangeBody, days: range.kind === 'days' ? range.n : 30, intention: intention.trim(), lang, region: regionCulture(), highlightsAndMaxims: true,
              ...(selectedModel ? { model: selectedModel } : {}),
              ...(state?.edition === 'NovaDesk' ? { sources: settings.agents, provider: settings.provider } : {}) })
            setState(s => (s ? { ...s, job: { state: 'reading' } } : s))
            setShowRangePop(false)
            setShowModelPop(false)
            setView('running')
          } catch (err) {
            setError(err.code || err.message)
            setErrorAction('start')
          }
        }
        const interrupt = async () => {
          if (cancelling) return
          setCancelling(true)
          try {
            await api('/cancel', {})
          } catch (err) {
            setCancelling(false)
            if (err.code === 'not-running') {
              await refresh().catch(() => {})
              return
            }
            setError(err.code || err.message)
            setErrorDetail('')
            setErrorAction('poll')
            setView('home')
          }
        }
        const handleRetry = async () => {
          const act = errorAction
          setError('')
          setErrorDetail('')
          if (act === 'load') {
            try {
              const s = await refresh()
              setRange(initialRange(s))
              if (['reading', 'writing', 'saving', 'partial_failed'].includes(s.job.state)) setView('running')
              else if (s.reviews.length) await openReview(s.reviews[0].id).catch(() => setView('home'))
              else setView('home')
            } catch (err) {
              setError(err.message || 'network-error')
              setErrorAction('load')
            }
          } else if (act === 'poll') {
            setView('running')
            setPollRetry(c => c + 1)
          } else {
            start()
          }
        }
        const saveSetting = patch => {
          setState(s => ({ ...s, settings: { ...s.settings, ...patch } }))
          setSettingsHint('')
          setSavingSettings(true)
          const pending = settingsWrites.current.then(() => api('/settings', patch))
          settingsWrites.current = pending.catch(() => {})
          const latest = settingsWrites.current
          pending.then(next => {
            if (settingsWrites.current === latest) setState(s => ({ ...s, settings: next }))
          }).catch(() => {
            setSettingsHint(t('settingsNotSaved'))
            if (settingsWrites.current === latest) void refresh()
          }).finally(() => {
            if (settingsWrites.current === latest) setSavingSettings(false)
          })
        }
        const removeCurrent = async () => {
          const id = review && review.meta && review.meta.id
          if (!id) return
          try {
            await api('/delete-review', { id, confirm: 'delete' })
            const s = await refresh()
            setReview(null)
            if (s.reviews.length) await openReview(s.reviews[0].id)
            else setView('home')
          } catch (err) { setError(err.code || err.message) }
        }
        const errorText = code => (['no-records', 'no-model', 'empty-review', 'bad-output', 'busy', 'bad-range', 'network-error'].includes(code) ? t(`error.${code}`) : t('error.generic', { msg: code }))
        const isNovaDesk = state?.edition === 'NovaDesk'
        const canDragWindow = Boolean(state) && state.edition !== 'Antigravity' && state.edition !== 'NovaDesk'
        const selectedSources = settings.agents || []
        const hasSelectedSource = state?.agents?.some(agent => agent.available && selectedSources.includes(agent.id))
        const providerModel = state?.providers?.find(provider => provider.id === settings.provider)
        const model = isNovaDesk
          ? providerModel?.name || settings.provider || selectedSources.map(sourceLabel).join(' + ')
          : (selectedModel?.model || (state && state.model))
        const resolvePartial = async action => {
          try {
            const job = await api('/job/resolve', { action })
            if (job.state === 'done') {
              await refresh()
              await openReview(job.reviewId)
            } else {
              await refresh()
              setView('home')
            }
          } catch (err) { setError(err.message) }
        }
        const hasReviews = Boolean(state && state.reviews && state.reviews.length)

        const tabs = h('nav', { className: 'mel-top' },
          h('button', { type: 'button', className: 'mel-tab', 'aria-pressed': view === 'home' || view === 'running', onClick: () => setView(state && ['reading', 'writing', 'saving', 'partial_failed'].includes(state.job.state) ? 'running' : 'home') }, t('navNew')),
          h('button', { type: 'button', className: 'mel-tab', 'aria-pressed': view === 'cards', onClick: () => {
            if (hasReviews) openReview(state.reviews[0].id)
            else setView('cards')
          } }, t('navReviews')),
          h('button', { type: 'button', className: 'mel-tab', 'aria-pressed': view === 'ultra', onClick: () => { setView('ultra'); if (!review && hasReviews) api(`/review?id=${encodeURIComponent(state.reviews[0].id)}`).then(r => setReview(prev => prev || r)).catch(() => {}) } }, t('navUltra')),
          h('button', { type: 'button', className: 'mel-tab', 'aria-pressed': view === 'settings' || view === 'doc', onClick: () => setView('settings') }, t('navSettings')))

        const hero = h('header', { className: 'mel-hero' },
          h(Emblem, { style, term: t('__term') }),
          h('div', null, h('h1', null, 'Melete', h('span', null, t('__term'))), h('p', null, t('tagline'))))

        const nums = NUMERALS[style]
        const curYear = new Date().getFullYear()
        const rangeSummary = range.kind === 'year'
          ? (range.includeRecentYtd && isJanFebNow && range.year === curYear - 1
            ? (lang === 'zh'
              ? `${range.year} 年度 · 附 ${curYear} 年近况`
              : `${range.year} full year · + ${curYear} YTD`)
            : t('rangeYearFmt', { y: range.year, a: `${range.year}-01-01`, b: range.year === curYear ? todayText() : `${range.year}-12-31` }))
          : range.kind === 'custom'
          ? t('rangeSpanFmt', { a: from || '—', b: to || '—' })
          : range.kind === 'all'
          ? t('rangeAllText')
          : t('rangeDaysText', { n: range.n })
        const repoUrl = state?.edition === 'NovaDesk' ? 'https://github.com/yancanny/novadesk-plugin-melete' : REPO_URL
        let body
        if (view === 'loading') {
          body = h('p', { className: 'mel-sub' }, t('loading'))
        } else if (view === 'running') {
          body = h(TimeSpaceStage, {
            job: state?.job, style, lang, model, edition: state?.edition, rangeSummary, nums, t, error, errorDetail, errorText, handleRetry, resolvePartial, interrupt, cancelling,
          })
        } else if (view === 'cards') {
          const history = review && state?.reviews?.length ? h('select', {
            className: 'mel-history-select', value: review.meta?.id, 'aria-label': t('navReviews'), onChange: e => openReview(e.target.value),
          }, ...state.reviews.map(entry => {
            const date = new Date(entry.createdAt)
            const when = Number.isNaN(+date) ? '' : date.toLocaleString(lang, { dateStyle: 'short', timeStyle: 'short' })
            const year = entry.rangeKind === 'year' ? String(entry.range || '').slice(0, 4) : ''
            return h('option', { key: entry.id, value: entry.id }, [year, when].filter(Boolean).join(' · ') || entry.id)
          })) : null
          body = review ? review.format === 'markdown'
            ? h(React.Fragment, null, h('div', { className: 'mel-review-actions' }, history),
                h('article', { className: 'mel-card' },
                  h('h2', null, review.title), ...(() => {
                    const markdown = String(review.markdown || '')
                    const privateStart = markdown.search(/^#{1,3} +(自我观察|写给你自己的信|健康与心理提示|Self[- ]observation|Health and wellbeing)/im)
                    const pre = value => h('pre', { className: 'mel-legacy-markdown' }, value)
                    return privateStart < 0 ? [pre(markdown)] : [
                      pre(markdown.slice(0, privateStart)),
                      h('details', { key: review.meta?.id }, h('summary', null, t('letterTitle')), pre(markdown.slice(privateStart))),
                    ]
                  })(),
                  h('button', { type: 'button', className: 'mel-btn', onClick: () => { if (window.confirm(t('deleteThisPrompt'))) removeCurrent() } }, t('deleteThis'))))
            : h(ReviewCards, { review, t, style, lang, platform: state?.platform || '', onDelete: removeCurrent, tabs, history, windowDrag: canDragWindow, key: review.meta?.id })
          : h('div', { className: 'mel-card mel-empty' },
              h('p', { className: 'mel-sub', style: { margin: '8px 0 16px' } }, t('emptyReviewsHint')),
              h('button', { type: 'button', className: 'mel-btn', onClick: () => setView('home') }, t('navNew')))
        } else if (view === 'settings' && state) {
          const isZh = String(lang || '').startsWith('zh')
          const sel = (value, options, onChange) => h('select', { value, onChange: e => onChange(e.target.value) }, ...options.map(([v, l]) => h('option', { key: v, value: v }, l)))
          const swatch = (value, label, colors) => h('button', {
            type: 'button', className: 'mel-sw', 'aria-pressed': settings.style === value,
            onClick: () => {
              saveSetting({ style: value })
              setShowRandomTip(value === 'auto')
            },
            title: STYLE_ENDONYM[value] || label,
          }, h('div', { style: { background: colors } }), h('span', null, label, STYLE_ENDONYM[value] ? h('small', { className: 'mel-sw-endo' }, STYLE_ENDONYM[value]) : null))
          const fw = state.framework || {}
          const fwName = typeof fw.name === 'object' ? (isZh ? fw.name.zh : fw.name.en) : (fw.name || (isZh ? '照见图谱' : 'Lens'))
          const fwVer = fw.version || state.lensVersion || (isZh ? '图谱版本未核实' : 'unverified')
          const pkgName = state.packageName || (state.edition === 'Antigravity' ? 'agy-plugin-melete' : state.edition === 'NovaDesk' ? 'novadesk-plugin-melete' : 'dsh-plugin-melete')
          body = h('div', { className: 'mel-card' },
            h('div', { className: 'mel-set' },
              h('label', null, t('settingsLanguage')),
              sel(settings.language, [['auto', t('followDsh')], ...Object.entries(LANGUAGE_NAMES)], v => saveSetting({ language: v })),
              h('label', null, t('settingsStyle')),
              h('div', { className: 'mel-swatches' },
                swatch('auto', t('styleAuto'), 'conic-gradient(#3a6a9a 0 45deg,#b4392a 0 90deg,#2b4a94 0 135deg,#b8531a 0 180deg,#946410 0 225deg,#8b2135 0 270deg,#1b7a5a 0 315deg,#9c2e28 0)'),
                swatch('greek', t('greek'), 'linear-gradient(135deg,#f3ead6,#3a6a9a)'),
                swatch('chinese', t('chinese'), 'linear-gradient(135deg,#f2e6cf,#b4392a)'),
                swatch('babylonian', t('babylonian'), 'linear-gradient(135deg,#ecdcb8,#2b4a94)'),
                swatch('indian', t('indian'), 'linear-gradient(135deg,#f3dccb,#b8531a)'),
                swatch('egyptian', t('egyptian'), 'linear-gradient(135deg,#f1e2ba,#946410)'),
                swatch('roman', t('roman'), 'linear-gradient(135deg,#efdcd2,#8b2135)'),
                swatch('maya', t('maya'), 'linear-gradient(135deg,#e5efe8,#1b7a5a)'),
                swatch('inca', t('inca'), 'linear-gradient(135deg,#fbeee6,#9c2e28)')),
              showRandomTip ? h('p', { className: 'mel-random-tip', role: 'status' },
                isZh
                  ? '随机：每次打开有 75% 概率在八大文明中随机切换，25% 匹配与你相近的文明（仅按本机语言与时区判断，不联网）。'
                  : 'Random: 75% chance of picking among all eight civilizations and 25% matching your nearby civilization (determined locally by language and timezone, offline).') : null,
              settingsHint ? h('span', null) : null,
              settingsHint ? h('p', { className: 'mel-err', style: { margin: 0 } }, settingsHint) : null,
              ...(state.edition === 'Antigravity' ? [
                h('div', { className: 'mel-hr', key: 'temp-conversation-hr' }),
                h('label', { key: 'temp-conversation-label' }, t('settingsTempConversation')),
                h('div', { key: 'temp-conversation-control', style: { display: 'flex', flexDirection: 'column', gap: 6 } },
                  sel(settings.tempConversationPolicy || 'delete', [
                    ['delete', t('tempConvDelete')], ['archive', t('tempConvArchive')], ['keep', t('tempConvKeep')],
                  ], v => saveSetting({ tempConversationPolicy: v })),
                  h('p', { className: 'mel-sub', style: { margin: 0 } }, t('settingsTempConversationHint'))),
              ] : []),
              h('div', { className: 'mel-hr' }),
              h('label', null, t('settingsPrivacy')), h('p', { className: 'mel-sub', style: { margin: 0 } }, t('privacyText')),
              h('label', null, t('settingsData')),
              h('div', null,
                h('p', { className: 'mel-sub', style: { margin: '0 0 8px' } }, t('dataText', { dir: state.dataDir })),
                confirmDelAll ? h('div', { className: 'mel-inline-confirm', style: { display: 'flex', flexDirection: 'column', alignItems: 'flex-start' } },
                  h('p', { style: { margin: '0 0 8px', color: 'var(--dsw-alias-danger, #b3261e)', lineHeight: 1.6 } }, t('deleteConfirm', { dir: state.dataDir })),
                  h('div', { className: 'mel-btns' },
                    h('button', {
                      type: 'button', className: 'mel-btn mel-btn-danger',
                      onClick: async () => {
                        setConfirmDelAll(false)
                        await api('/delete-all', { confirm: 'delete' })
                        setReview(null)
                        setNotice(t('deleted'))
                        await refresh()
                        setView('home')
                      },
                    }, t('confirmDeleteAllBtn')),
                    h('button', { type: 'button', className: 'mel-btn', onClick: () => setConfirmDelAll(false) }, t('cancelBtn'))))
                : h('button', {
                    type: 'button', className: 'mel-btn mel-btn-subtle',
                    onClick: () => setConfirmDelAll(true),
                  }, t('deleteAll'))),
              h('label', null, t('settingsAbout')),
              h('div', { className: 'mel-about-stack' },
                h('div', { className: 'mel-about-release' }, `Melete ${state.release || '2026.12.09 · Kairos Pro'}`),
                h('p', { className: 'mel-about-sub' }, `${pkgName} ${state.version}`),
                h('p', { className: 'mel-about-sub' }, `${fwName} ${fwVer} · Apache-2.0`)),
              updateKey ? h('label', null, checkUpdate) : null,
              updateKey ? h('div', { className: 'mel-btns', style: { flexWrap: 'wrap', gap: 8 } },
                h('button', { type: 'button', className: 'mel-btn', disabled: updateBusy || state.updateChannel === 'local',
                  onClick: () => checkPluginUpdate('manual') }, checkUpdate),
                state.updateChannel !== 'local' ? h('label', null,
                  h('input', { type: 'checkbox', checked: checkAutomatically, onChange: e => saveSetting({ checkUpdatesOnOpen: e.target.checked }) }),
                  ' ', checkOnOpen) : null,
                releaseStatus ? h('span', { className: 'mel-sub', role: 'status' }, releaseStatus) : null,
                releaseLink ? h('a', { className: 'mel-ultra-link', href: releaseLink, target: '_blank', rel: 'noopener noreferrer' }, updateNotes) : null) : null,
              h('label', null, t('projectRepo')),
              h('div', { style: { wordBreak: 'break-all', minWidth: 0 } },
                h('a', { className: 'mel-ultra-link', style: { wordBreak: 'break-all' }, href: repoUrl, target: '_blank', rel: 'noopener noreferrer' }, repoUrl)),
              h('label', null, t('settingsMore')),
              h('div', { className: 'mel-btns' },
                ...[['changelog', 'changelogBtn'], ['letter', 'letterBtn']].map(([k, l]) =>
                  h('button', { key: k, type: 'button', className: 'mel-btn', onClick: () => { setDoc(k); setView('doc') } }, t(l))))))
        } else if (view === 'doc') {
          body = h(DocPage, {
            kind: doc, t, lang, repoUrl,
            version: (state && state.version) || '',
            edition: (state && state.edition) || '',
            release: (state && state.release) || '',
            changelog: (state && state.changelog) || '',
            changelogs: (state && state.changelogs) || null,
            onBack: () => setView('settings'),
          })
        } else if (view === 'ultra') {
          body = h(UltraView, { t, lang, lastReview: review })
        } else {
          const chips = t('chips').split('|')
          const allPeople = INITIAL_VOICES
          const li = VOICE_LANGS.indexOf(String(lang || '').slice(0, 2))
          const vText = v => (li >= 0 && VOICE_I18N[`${v.id}|${v.q}`] ? VOICE_I18N[`${v.id}|${v.q}`][li] : v.full)
          const vTranslated = v => li >= 0 && Boolean(VOICE_I18N[`${v.id}|${v.q}`])
          const qNum = q => (String(lang || '').startsWith('zh') ? `问题${['', '一', '二', '三', '四'][q]}` : t('voicesQNum', { n: q }))
          const kindLabel = k => (!k || /^AI/i.test(k) ? t('voicesKindAI') : /朋友/.test(k) ? t('voicesKindFriend') : k)
          // 一个问题一张卡片；把同一个人的几张卡片错开，不挤在一起
          const perPerson = allPeople.map(splitVoice)
          // 用固定的种子洗牌（mulberry32），同一次浏览里顺序不变
          let sd = voiceSeed >>> 0
          const rnd = () => { sd = (sd + 0x6D2B79F5) >>> 0; let x = sd; x = Math.imul(x ^ (x >>> 15), x | 1); x ^= x + Math.imul(x ^ (x >>> 7), x | 61); return ((x ^ (x >>> 14)) >>> 0) / 4294967296 }
          const pool = balanceVoiceKinds(perPerson.flat())
          for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]] }
          // 让左右两列各自在来源上交替，画面里的 AI 与朋友的卡片数始终接近 5:5。
          const isAiVoice = v => !v.kind || /^AI/i.test(v.kind)
          const aiTotal = pool.filter(isAiVoice).length
          const alternateKinds = aiTotal > 0 && aiTotal * 2 === pool.length
          const kindOrder = voiceSeed % 2 === 0 ? [false, true, true, false] : [true, false, false, true]
          // 卡片交替放进左右两列：左右相邻（前一张）和同列上下相邻（前两张）尽量不重复同一个人、同一个问题
          const allVoices = []
          const who = v => v.id || v.name
          while (pool.length) {
            const a = allVoices[allVoices.length - 1], b = allVoices[allVoices.length - 2]
            const fits = (v, strict) => (!a || who(v) !== who(a)) && (!b || who(v) !== who(b)) && (!strict || ((!a || v.q !== a.q) && (!b || v.q !== b.q)))
            let k
            if (alternateKinds) {
              const wantAi = kindOrder[allVoices.length % 4]
              const sameKind = v => isAiVoice(v) === wantAi
              k = pool.findIndex(v => sameKind(v) && fits(v, true))
              if (k < 0) k = pool.findIndex(v => sameKind(v) && fits(v, false))
              if (k < 0) k = pool.findIndex(sameKind)
            } else {
              k = pool.findIndex(v => fits(v, true))
              if (k < 0) k = pool.findIndex(v => fits(v, false))
            }
            if (k < 0) k = 0
            allVoices.push(pool.splice(k, 1)[0])
          }
          const col1 = []
          const col2 = []
          allVoices.forEach((v, idx) => {
            if (idx % 2 === 0) col1.push(v)
            else col2.push(v)
          })
          const col1Looped = [...col1, ...col1]
          const col2Looped = [...col2, ...col2]

          const renderCard = (v, key) => h('div', {
            key,
            className: 'mel-voice-card',
            onClick: () => setActiveVoice(v),
            tabIndex: 0,
            role: 'button',
            'aria-label': t('voicesAria', { name: v.name, q: v.q ? t(`voicesQs${v.q}`) : '' }),
            onKeyDown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setActiveVoice(v) } },
          },
            h('div', { className: 'mel-voice-card-top' },
              h('span', { className: 'mel-voice-name' },
                h('span', { className: 'mel-voice-dot' }),
                v.name),
              h('span', { className: 'mel-voice-kind' }, kindLabel(v.kind))),
            v.q ? h('div', { className: 'mel-voice-q' }, `${qNum(v.q)} · ${t(`voicesQs${v.q}`)}`) : null,
            h('div', { className: 'mel-voice-quote' }, `“${vTranslated(v) ? firstSentence(vText(v)) : v.excerpt}”`),
            h('div', { className: 'mel-voice-card-bottom' },
              h('span', null, v.date || '2026.11.08'),
              h('span', { className: 'mel-voice-read' }, t('voicesRead'))))

          const yearsList = []
          for (let y = 2020; y <= curYear; y++) yearsList.push(y)
          const isZh = String(lang || '').startsWith('zh')
          const isAgy = state?.edition === 'Antigravity'
          const availableSourceLabel = isNovaDesk
            ? ((state?.agents || []).filter(a => a.available && selectedSources.includes(a.id)).map(a => a.name).join(' / ') || (isZh ? '未选择可用来源' : 'No available source'))
            : (isAgy ? 'Antigravity' : 'DSH')
          const modelTipText = isZh
            ? '复盘以整理和写作为主，选响应快、价格低的轻量模型就足够，更省花费。'
            : 'Reviews focus on summarizing and writing — a fast, low-cost lightweight model is plenty and saves cost.'
          const triggerAgyModelSelector = () => {
            try {
              const btn = document.querySelector('[data-testid="model-selector-trigger"]')
              if (btn && typeof btn.click === 'function') { btn.click(); return true }
            } catch {}
            return false
          }

          const jobRunning = ['reading', 'writing', 'saving'].includes(state?.job?.state)
          const leftPanel = h('div', { className: 'mel-home-left' },
            h('header', { className: 'mel-hero mel-home-brand' },
              h(Emblem, { style, term: t('__term') }),
              h('div', null,
                h('h1', null, 'Melete', h('span', null, t('__term'))),
                h('p', null, t('tagline')))),
            h('div', { className: 'mel-cta-hero-box' },
              h('button', {
                type: 'button',
                className: 'mel-btn-start-hero',
                disabled: jobRunning ? cancelling : ((isNovaDesk ? !hasSelectedSource : !model) || savingSettings),
                onClick: jobRunning ? interrupt : start,
              },
                h('span', null, (jobRunning ? t('interrupt') : t('start')) + '　↗')),
              h('div', { className: 'mel-capsules' },
                h('button', {
                  type: 'button',
                  className: 'mel-capsule-btn',
                  'aria-expanded': showRangePop,
                  onClick: () => { setShowRangePop(v => !v); setShowModelPop(false) },
                },
                  h('span', { className: 'mel-cap-dot', 'aria-hidden': true }),
                  h('span', { className: 'mel-cap-label' }, rangeSummary),
                  h('span', { className: 'mel-cap-caret', 'aria-hidden': true }, showRangePop ? '▴' : '▾')),
                showRangePop ? h('div', { className: 'mel-capsule-pop' },
                  h('div', { className: 'mel-range-seg' },
                    h('button', {
                      type: 'button',
                      'aria-pressed': range.kind === 'year',
                      onClick: () => { setRange({ kind: 'year', year: selectedYear, includeRecentYtd: isJanFebNow && selectedYear === curYear - 1 }) },
                    }, t('homeByYear')),
                    h('button', {
                      type: 'button',
                      'aria-pressed': range.kind === 'custom',
                      onClick: () => setRange({ kind: 'custom' }),
                    }, t('homeCustom')),
                    h('button', {
                      type: 'button',
                      'aria-pressed': range.kind === 'all',
                      onClick: () => setRange({ kind: 'all' }),
                    }, t('homeAll'))),
                  range.kind === 'year' ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6 } },
                    h('div', { className: 'mel-scale-head' },
                      h('div', { className: 'mel-scale-ruler', role: 'group', 'aria-label': t('homeRangeLabel') },
                        ...yearsList.map(y => h('button', {
                          key: y,
                          type: 'button',
                          className: 'mel-scale-yr' + (y === defaultYear ? ' is-def' : ''),
                          'aria-pressed': selectedYear === y,
                          onClick: () => {
                            setSelectedYear(y)
                            setRange({ kind: 'year', year: y, includeRecentYtd: isJanFebNow && y === curYear - 1 })
                          },
                        }, String(y))),
                        isJanFebNow && selectedYear === curYear - 1 ? h('span', { className: 'mel-scale-ytd' }, isZh ? `${curYear} 近况` : `${curYear} YTD`) : null),
                      h('button', {
                        type: 'button',
                        className: 'mel-help-q',
                        'aria-expanded': showYearHelp,
                        'aria-label': t('homeYearHint'),
                        title: t('homeYearHint'),
                        onClick: () => setShowYearHelp(v => !v),
                      }, '?')),
                    showYearHelp ? h('p', { className: 'mel-scale-hint' }, t('homeYearHint')) : null) : null,
                  range.kind === 'custom' ? h('div', { className: 'mel-dates-line' },
                    h('label', null, t('rFrom'), ' ', h('input', { type: 'date', value: from, max: to || todayText(), onChange: e => setFrom(e.target.value) })),
                    h('span', { className: 'mel-dates-sep', 'aria-hidden': true }),
                    h('label', null, t('rTo'), ' ', h('input', { type: 'date', value: to, min: from || undefined, max: todayText(), onChange: e => setTo(e.target.value) }))) : null,
                  range.kind === 'all' ? h('p', { className: 'mel-sub', style: { margin: 0, fontSize: 11.5 } }, t('rangeAllHint')) : null) : null,
                h('button', {
                  type: 'button',
                  className: 'mel-capsule-btn is-model',
                  'aria-expanded': showModelPop,
                  onClick: () => {
                    if (isAgy) triggerAgyModelSelector()
                    setShowModelPop(v => !v)
                    setShowRangePop(false)
                  },
                },
                  h('span', { className: 'mel-cap-label' }, `${availableSourceLabel} · ${model || t('homeNoModel')}`),
                  h('span', { className: 'mel-cap-action' }, isZh ? '换模型' : 'Switch'),
                  h('span', { className: 'mel-cap-caret', 'aria-hidden': true }, showModelPop ? '▴' : '▾')),
                showModelPop ? h('div', { className: 'mel-capsule-pop' },
                  isNovaDesk ? h('label', { style: { display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, color: 'var(--t2)' } },
                    isZh ? '总评供应商' : 'Summary provider',
                    h('select', { value: settings.provider || '', onChange: e => saveSetting({ provider: e.target.value }) },
                      h('option', { value: '' }, isZh ? '使用来源 Agent' : 'Use a source agent'),
                      ...(settings.provider && !providerModel ? [h('option', { key: settings.provider, value: settings.provider }, settings.provider + (isZh ? '（暂不可用）' : ' (unavailable)'))] : []),
                      ...(state.providers || []).map(provider => h('option', { key: provider.id, value: provider.id }, provider.name))))
                  : !isAgy && Array.isArray(state?.models) && state.models.length ? h('label', { style: { display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, color: 'var(--t2)' } },
                    isZh ? '本次复盘模型' : 'Model for this review',
                    h('select', {
                      value: selectedModel ? `${selectedModel.provider}/${selectedModel.model}` : '',
                      onChange: e => {
                        const val = e.target.value
                        if (!val) { setSelectedModel(null); return }
                        const found = state.models.find(m => `${m.provider}/${m.model}` === val)
                        setSelectedModel(found ? { provider: found.provider, model: found.model } : null)
                      },
                    },
                      h('option', { value: '' }, isZh ? `跟随当前默认（${state.model || '—'}）` : `Use current default (${state.model || '—'})`),
                      ...state.models.map(m => h('option', { key: `${m.provider}/${m.model}`, value: `${m.provider}/${m.model}` }, m.label))))
                  : h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' } },
                    h('span', { className: 'mel-sub', style: { margin: 0, fontSize: 12 } },
                      isAgy
                        ? (isZh ? '可在 Antigravity 顶栏切换当前云模型，复盘会自动使用所选模型。' : 'Switch the cloud model in Antigravity’s model selector; reviews use the active model.')
                        : (isZh ? '可在 DSH 模型栏切换当前模型，复盘会自动使用你选中的模型。' : 'Switch the active model in DSH; reviews use the selected model.')),
                    isAgy ? h('button', { type: 'button', className: 'mel-btn', onClick: () => triggerAgyModelSelector() }, isZh ? '打开模型选择器' : 'Open model selector') : null),
                  h('p', { className: 'mel-model-tip' }, modelTipText)) : null),
              isNovaDesk && !hasSelectedSource ? h('p', { className: 'mel-sub' }, isZh ? '请在「更多」中选择可用的 Agent。' : 'Select an available agent in More.') :
                !model && state ? h('div', { className: 'mel-err' }, t('noModel')) : null,
              error ? h('div', { className: 'mel-err' }, errorText(error),
                errorDetail ? h('div', { style: { marginTop: 6, fontSize: 11.5, opacity: 0.8, wordBreak: 'break-word' } }, t('errorCause') + errorDetail) : null,
                h('button', { type: 'button', className: 'mel-btn', onClick: handleRetry }, t('retry'))) : null,
              notice ? h('p', { className: 'mel-sub', style: { margin: 0, textAlign: 'center' } }, notice) : null),
            h('div', { className: 'mel-adv-box' },
              h('button', { type: 'button', className: 'mel-adv-head', 'aria-expanded': showAdv, style: { width: '100%', border: 0, background: 'transparent', color: 'inherit', font: 'inherit' }, onClick: () => setShowAdv(v => !v) },
                h('span', null, t('homeAdv')),
                h('span', { style: { fontSize: 11, color: 'var(--t3)' } }, showAdv ? t('homeCollapse') : t('homeExpand'))),
              showAdv ? h('div', { className: 'mel-adv-body' },
                isNovaDesk ? h('fieldset', { className: 'mel-stage-setting' },
                  h('legend', null, isZh ? '记录来源' : 'History sources'),
                  ...(state.agents || []).map(agent => h('label', { key: agent.id },
                    h('input', { type: 'checkbox', checked: selectedSources.includes(agent.id), onChange: e => saveSetting({
                      agents: e.target.checked ? [...selectedSources, agent.id] : selectedSources.filter(id => id !== agent.id),
                    }) }), agent.name + (agent.available ? '' : isZh ? '（暂不可用）' : ' (unavailable)')))) : null,
                settingsHint ? h('p', { className: 'mel-err', role: 'alert' }, settingsHint) : null,
                h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6, marginTop: 4 } },
                  h('label', { style: { fontSize: 12, fontWeight: 500, color: 'var(--t2)' } }, t('homeIntentLabel')),
                  h('div', { className: 'mel-chips' }, ...chips.map(c => h('button', {
                    key: c, type: 'button', className: 'mel-chip', 'aria-pressed': intention.includes(c),
                    onClick: () => setIntention(v => (v.includes(c) ? v.replace(c, '').replace(/^[；;\s]+|[；;\s]+$/g, '') : (v ? `${v}；${c}` : c))),
                  }, c))),
                  h('textarea', { value: intention, placeholder: t('intentionPlaceholder'), maxLength: 500, onChange: e => setIntention(e.target.value) }))) : null),
            releaseLink && updateInfo.latest !== snoozedUpdate ? h('details', { className: 'mel-adv-box' },
              h('summary', { className: 'mel-adv-head' }, updateTitle + ' · ' + updateInfo.current + ' → ' + updateInfo.latest),
              h('div', { className: 'mel-adv-body mel-btns' },
                h('a', { className: 'mel-ultra-link', href: releaseLink, target: '_blank', rel: 'noopener noreferrer' }, updateNotes),
                h('button', { type: 'button', className: 'mel-btn', onClick: () => {
                  setSnoozedUpdate(updateInfo.latest)
                  updateCache(updateKey + '.later', { version: updateInfo.latest, until: Date.now() + 86400000 })
                } }, remindLater))) : null,
            h('div', { className: 'mel-note' },
              h(LockIcon),
              h('span', null, t('privacyNote', { model: model || '—' }))))

          const rightPanel = h('div', { className: 'mel-home-right', role: 'region', 'aria-label': t('voicesTitle') },
            h('div', { className: 'mel-waterfall-window' },
              h('div', { className: 'mel-waterfall-cols' },
                // 滚动速度按卡片数量算：每张卡片约 11 秒，不会因为卡片多了就变快
                h('div', { className: 'mel-waterfall-col mel-col-1', style: { animationDuration: `${Math.max(60, col1.length * 11)}s` } },
                  ...col1Looped.map((v, i) => renderCard(v, `c1-${i}`))),
                h('div', { className: 'mel-waterfall-col mel-col-2', style: { animationDuration: `${Math.max(70, col2.length * 12.5)}s` } },
                  ...col2Looped.map((v, i) => renderCard(v, `c2-${i}`))))))

          body = h('div', { className: 'mel-home-split' }, leftPanel, rightPanel)
        }

        const mLi = VOICE_LANGS.indexOf(String(lang || '').slice(0, 2))
        const mKey = activeVoice ? `${activeVoice.id}|${activeVoice.q}` : ''
        const mTranslated = Boolean(activeVoice && mLi >= 0 && VOICE_I18N[mKey])
        const mIsFriend = Boolean(activeVoice && /朋友/.test(activeVoice.kind || ''))
        const voiceModal = activeVoice ? h('div', { className: 'mel-modal-backdrop', onClick: () => setActiveVoice(null) },
          h('div', { className: 'mel-modal-box', onClick: e => e.stopPropagation() },
            h('div', { className: 'mel-modal-head' },
              h('div', null,
                h('span', { className: 'mel-voice-kind' }, mIsFriend ? t('voicesKindFriend') : (!activeVoice.kind || /^AI/i.test(activeVoice.kind) ? t('voicesKindAI') : activeVoice.kind)),
                h('h2', { style: { margin: '8px 0 0', fontSize: 20, fontWeight: 500 } }, activeVoice.name)),
              h('button', { type: 'button', className: 'mel-modal-close', onClick: () => setActiveVoice(null), 'aria-label': t('voicesClose') }, '×')),
            activeVoice.q ? h('div', { className: 'mel-modal-question' }, `${String(lang || '').startsWith('zh') ? `问题${['', '一', '二', '三', '四'][activeVoice.q]}` : t('voicesQNum', { n: activeVoice.q })}${String(lang || '').startsWith('zh') ? '：' : ': '}${t(`voicesQ${activeVoice.q}`)}`) : null,
            h('div', { className: 'mel-modal-full-text' }, mTranslated ? VOICE_I18N[mKey][mLi] : activeVoice.full),
            h('div', { className: 'mel-modal-disclaimer' },
              mIsFriend ? t('voicesNoteFriend') : t('voicesNoteAI', { name: activeVoice.name }),
              mTranslated ? ` ${t('voicesTranslated')}` : null,
              h('span', { style: { display: 'block', marginTop: 4, color: 'var(--t3)' } }, activeVoice.date || '2026.11.08')))) : null

        return h('div', { className: 'mel', 'data-style': style, 'data-w': wcls, ref: rootRef, lang },
          view === 'ultra' ? null : h(QuietBoundary, null, h(Backdrop, { style, interactiveLife: view === 'home', grow: view === 'cards', lang, showArch: true, timeWarp: view === 'running' })),
          view === 'cards' && review && review.format !== 'markdown' ? null : h('div', { className: 'mel-navbar', ...(canDragWindow ? { 'data-window-drag': true } : {}) }, tabs),
          h('div', { className: view === 'home' ? 'mel-wrap mel-wrap-home' : view === 'cards' ? 'mel-wrap mel-wrap-review' : 'mel-wrap' },
            view === 'cards' || view === 'home' ? null : hero,
            body,
            voiceModal,
            h('div', { className: 'mel-corner' }, t(`corner${style.charAt(0).toUpperCase()}${style.slice(1)}`))))
      }
    }

    // ---------- 注册 ----------
    const inject = ['slots', 'locale']
    function apply(ctx) {
      const sidebarDicts = {}
      for (const [lang, term] of Object.entries(TERMS)) sidebarDicts[lang] = { sidebar: term }
      ctx.effect(() => ctx.locale.register(NS, sidebarDicts), 'melete: dictionaries')
      const t = ctx.locale.bind(NS)
      ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
        name: 'sidebar.panellist',
        id: PANEL_ID,
        order: 30,
        locale: NS,
        label: () => t('sidebar'),
      }, Icon))
      const Page = makePage(ctx)
      ctx.slots.inject('main', () => ctx.slots.register({
        name: 'main',
        key: PANEL_ID,
        locale: NS,
      }, Page))
    }

    const module = { exports: {} }
    Object.defineProperty(module.exports, Symbol.toStringTag, { value: 'Module' })
    module.exports.apply = apply
    module.exports.inject = inject
    return module.exports
  },
})
