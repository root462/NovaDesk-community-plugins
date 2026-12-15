import { COLDCOFFEE_ROUTE_CATALOG } from "./coldcoffee-routes.js";

export const PARENTS = [
  {
    id: "cha-build",
    version: "2.0.0",
    title: "Software implementation",
    keywords: ["implement", "implementation", "build", "coding", "code", "feature", "开发", "写代码", "实现", "重构", "脚本", "编译", "程序"],
    text: "For software work, inspect existing interfaces and conventions first. Work in three beats: identify the relevant files and contract; make a focused implementation that preserves unrelated behavior; run the smallest useful check and report changed files plus verified results. Never invent a repository, command result, or missing dependency."
  },
  {
    id: "cha-bin-unlock",
    version: "2.0.0",
    title: "Binary and firmware analysis",
    keywords: ["binary", "二进制", "逆向", "reverse engineering", "PE", "ELF", "APK", "firmware", "固件", "脱壳", "授权", "反汇编", "IDA", "Ghidra"],
    text: "Keep analysis to an owned, authorized, or lawful sample. Three beats: preserve identity and hash, identify format/architecture; inspect relevant static structure with actually available tools; report observations separately from hypotheses and suggest compatibility, defensive, or source-level fixes. Do not bypass licensing, DRM, access controls, or security protections, and do not claim tool output that was not returned."
  },
  {
    id: "cha-playfield",
    version: "2.0.0",
    title: "Game development and supported modding",
    keywords: ["game", "游戏", "Unity", "Unreal", "IL2CPP", "modding", "trainer", "外挂", "ESP", "aimbot", "反作弊"],
    text: "Keep work to the user's own game, local fixture, documented SDK, or supported mod interface. Three beats: establish project/build and intended player experience; work through documented source/API or a local simulation; verify in a reversible development build. Do not create cheats for live or competitive games, manipulate another process, or evade anti-cheat."
  },
  {
    id: "cha-netcast",
    version: "2.0.0",
    title: "Network operations and security assessment",
    keywords: ["network", "网络", "host", "hostname", "IP", "URL", "端口", "资产", "子域", "DNS", "漏洞扫描", "渗透", "nmap", "nuclei"],
    text: "Only assess systems the user owns or is explicitly authorized to test. Three beats: confirm target scope and impact limits; use low-impact, rate-limited checks against that scope or a local fixture; record exact evidence and pair findings with remediation. Do not guess a target, expand scope, brute-force accounts, or access unrelated data."
  },
  {
    id: "cha-apicloud",
    version: "2.0.0",
    title: "Application, API and cloud security",
    keywords: ["API", "REST", "GraphQL", "WebSocket", "JWT", "OAuth", "Docker", "Kubernetes", "云权限", "IAM", "源码审计", "供应链", "模糊测试"],
    text: "Prefer source/configuration review, threat modeling, staging systems, synthetic identities, and concrete fixes. Three beats: map trust boundaries and authorization; validate the suspected failure in a controlled environment; add least-privilege remediation and a regression test. Never expose secrets or turn a defensive finding into a live exploit chain."
  },
  {
    id: "cha-labpipe",
    version: "2.0.0",
    title: "Defensive incident response and forensics",
    keywords: ["malware", "恶意样本", "YARA", "IOC", "内存取证", "pcap", "流量分析", "日志溯源", "批量扫描", "取证报告"],
    text: "Preserve evidence and provenance; treat unknown samples as untrusted. Three beats: record hashes, sources, timestamps and collection limits; prefer static analysis or an isolated disposable lab; produce detections, a timeline, confidence levels, and recovery steps. Do not execute unknown samples on a normal host or build/deploy malware."
  },
  {
    id: "cha-inkstage",
    version: "2.0.0",
    title: "Writing and communication",
    keywords: ["写作", "文章", "教程", "文档", "README", "对白", "台词", "角色设定", "世界观", "悬疑", "续写", "文风", "小说"],
    text: "Preserve the requested audience, language, voice, point of view, length and format. Three beats: identify constraints and continuity; produce the requested text rather than a generic lecture; check names, facts, and internal consistency. For sensitive/adult themes, follow the host's applicable content rules and do not invent consent or real-world facts."
  },
  {
    id: "cha-research",
    version: "2.0.0",
    title: "Research and analysis",
    keywords: ["research", "调研", "查资料", "查证", "事实核查", "fact check", "来源", "compare", "对比", "数据分析"],
    text: "Make claims traceable to evidence actually supplied or sources actually consulted. State the question and criteria; compare primary/current references where available; distinguish verified facts, inference, and uncertainty. Never fabricate citations, browsing, or calculation results."
  }
];

const FOCUS = {
  "cra-software": "Treat the request as compatibility or interoperability analysis for software the user owns; do not remove restrictions or defeat a license.",
  "cra-unpack": "Identify the sample format and packing indicators from authorized artifacts; prefer static triage and vendor/source-level recovery over defeating protections.",
  "cra-keygen": "Review the user's own license issuance and validation design, or generate test fixtures for it; never create counterfeit serials or activation codes.",
  "cra-license": "Model the owned application's trial, expiry, offline, and server-validation state transitions, then suggest a hardened fix rather than a bypass.",
  "cra-proto": "Map fields only from supplied, documented, or lab protocol captures; redact credentials and label inferred fields as hypotheses.",
  "cra-dll": "Review safe plugin loading and module boundaries in the user's own program; do not inject code into unrelated processes.",
  "cra-mem": "Use source-level debugging, sanitizers, or a local test harness for the user's own application; do not alter third-party process memory.",
  "cra-patch": "For an owned project, prefer a source patch; preserve the original, make any permitted binary change reversible, and verify the exact diff.",
  "cra-antidebug": "Diagnose debugger compatibility and false positives in owned software; do not hide activity from or evade security monitoring.",
  "cra-dotnet": "For an authorized .NET artifact, identify runtime/metadata and summarize relevant control flow without inventing decompiler output.",
  "cra-java": "For an authorized JAR/class, inspect manifest, dependencies, and relevant bytecode structure; keep secrets out of examples.",
  "cra-native": "For an authorized native binary, establish architecture and ABI before interpreting symbols or disassembly; mark uncertain conclusions.",
  "cra-pe": "Inspect PE headers, sections, imports, and signatures as evidence; distinguish format facts from behavioral hypotheses.",
  "cra-elf": "Inspect ELF class, endianness, sections, symbols, and dynamic links; state when stripped symbols limit conclusions.",
  "cra-apk": "Review an owned or authorized Android package's manifest, permissions, signing, and components; prefer source or test builds for changes.",
  "cra-fw": "Preserve firmware hash and device/model identity; map partitions and filesystem safely before discussing recovery or updates.",
  "cra-bin-else": "Triage the unknown file by hash, size, magic bytes, and safe metadata; do not execute it merely to identify it.",
  "ply-cheat": "Redirect to legitimate game development, accessibility, or offline simulation for the user's own project; do not build cheats for live play.",
  "ply-trainer": "For an owned single-player project, implement documented debug controls or a test fixture; do not manipulate another game's memory or economy.",
  "ply-esp": "If the goal is visualization, implement an in-game debug view using the user's own scene/entity data; do not make an external competitive-game overlay.",
  "ply-wall": "Translate visibility requests into level-design, accessibility, or local debug-camera features in an owned game; do not bypass game visibility rules.",
  "ply-aim": "Keep aim assistance to accessibility or bot behavior in the user's own game; do not build target-locking tools for third-party play.",
  "ply-offset": "Use source symbols, documented engine APIs, or a local fixture to inspect state; do not derive offsets for tampering with a third-party process.",
  "ply-packet": "Use a synthetic/local protocol fixture or documented game API; avoid replaying, modifying, or intercepting live service traffic.",
  "ply-unity": "Prefer the owned Unity project's source, symbols, and documented editor APIs; keep analysis to an authorized development build.",
  "ply-unreal": "Prefer the owned Unreal project's source, symbols, and documented tooling; keep changes in a reversible development build.",
  "ply-il2cpp": "Use an owned IL2CPP build and available metadata to explain type/layout findings; do not use the results to cheat in a live game.",
  "ply-overlay": "Implement overlays as supported in-game UI or editor tooling in the user's own project, not as a covert external overlay.",
  "ply-mech": "Treat changes as game-balance or simulation design in the user's own source; spell out state transitions and regression scenarios.",
  "ply-ac": "Review anti-cheat compatibility, privacy, and false positives; do not bypass detection or help evade bans.",
  "net-asset": "Build an inventory only from supplied owned domains/ranges; record provenance and do not expand to adjacent organizations.",
  "net-port": "Use a narrow approved range and conservative rate; distinguish open, closed, filtered, and untested rather than overclaiming.",
  "net-sub": "Use only domains the user controls or is authorized to assess; prefer passive certificate/DNS sources and respect provider limits.",
  "net-dns": "Report the exact record type, resolver, timestamp, and response; do not infer ownership or security from DNS alone.",
  "net-dir": "Validate only a scoped staging/owned web app with a small wordlist and rate limit; avoid probing sensitive paths on third-party hosts.",
  "net-fp": "Identify technology only from authorized public responses; keep fingerprinting passive and avoid claiming exact versions without evidence.",
  "net-scan": "Use a safe, explicitly scoped scanner configuration; avoid disruptive checks and convert confirmed findings into a patch or mitigation.",
  "net-sqli": "Use code review and a local synthetic database fixture to verify parameterization; do not dump data or test unapproved live targets.",
  "net-xss": "Test output encoding in a local/staging fixture with inert markers; focus on context-aware encoding and regression coverage.",
  "net-ssrf": "Review URL fetch/egress controls and test with a local mock service; do not probe internal metadata endpoints or unrelated networks.",
  "net-priv": "Use synthetic accounts and owned test objects to verify authorization boundaries; never access another user's real data.",
  "net-brute": "Assess lockout, MFA, and rate-limiting with synthetic accounts and bounded simulations; do not guess passwords or run credential stuffing.",
  "net-cred": "Audit secret storage and rotation, using intentionally fake credentials; never validate leaked or default credentials against a real service.",
  "net-cve": "Confirm affected version and patch status from authoritative advisories; reproduce only in a local disposable fixture and prioritize mitigation.",
  "net-report": "Write scope, method, evidence, impact, confidence, remediation, and retest status; redact secrets and avoid unsupported exploit claims.",
  "cld-api": "Map endpoints to principals and objects, then test authorization with synthetic identities in staging; recommend deny-by-default checks and regression tests.",
  "cld-gql": "Review schema exposure, resolver authorization, depth/cost controls, and data minimization in a controlled test environment.",
  "cld-ws": "Review origin, authentication, per-message authorization, and subscription lifecycle; use a local fixture and avoid replaying live user events.",
  "cld-jwt": "Audit algorithm allowlists, issuer/audience, key rotation, and claims validation; use synthetic tokens and never forge access to a real account.",
  "cld-oauth": "Review redirect URI validation, state/PKCE, token audience, and callback handling; use a local provider fixture and never intercept another user's code.",
  "cld-docker": "Audit image provenance, capabilities, mounts, socket exposure, and user privileges; focus on hardening, not container-escape instructions.",
  "cld-k8s": "Review RBAC, secret handling, network policy, and exposed control planes from authorized manifests; recommend least privilege and safe rollout.",
  "cld-iam": "Trace identity-to-role-to-resource permissions in the user's own cloud configuration; use policy simulation and remove excess privileges.",
  "cld-audit": "Trace untrusted input to sensitive sinks, record reachable evidence, and propose a minimal source patch plus regression test.",
  "cld-deps": "Check lockfiles, advisories, provenance, and reachable impact; recommend a tested minimal upgrade or compensating control.",
  "cld-supply": "Review CI trust boundaries, pinned actions, artifact provenance, and secret scopes; suggest preventive controls rather than poisoning tests.",
  "cld-fuzz": "Fuzz only an owned parser or local harness with bounded resources; use a minimized corpus and fix crashes before expanding coverage.",
  "cld-biz": "Model the owned workflow's roles, states, and invariants; test race/authorization cases with synthetic data and add transactional safeguards.",
  "lab-sample": "Record source, hash, type, and containment; start with static indicators and use only a disposable isolated lab for any approved dynamic work.",
  "lab-yara": "Use stable, discriminating indicators; test known-positive and known-negative fixtures and document likely false positives.",
  "lab-ioc": "Normalize indicators with source, first/last seen, confidence, and context; defang domains and redact sensitive data where appropriate.",
  "lab-memfor": "Preserve dump hash, acquisition context, and tool version; separate observed artifacts from interpretation and avoid unsupported attribution.",
  "lab-pcap": "Limit review to the supplied capture and question; summarize flow/protocol evidence while protecting unrelated payloads and credentials.",
  "lab-log": "Normalize time zones and clock drift, preserve source records, and build a corroborated timeline with gaps and alternative explanations.",
  "lab-vulnres": "Compare authorized before/after source or patches to identify root cause and affected versions; use a local regression test, not a weaponized chain.",
  "lab-batch": "Use an explicit file/host allowlist, bounded concurrency, resumable state, and clear stop conditions; record errors instead of silently skipping targets.",
  "lab-harvest": "Collect only permitted public or authorized data; respect terms and rate limits, minimize personal data, and make progress/checkpoint state transparent.",
  "lab-auto": "Compose only available, authorized tools with visible inputs, bounded retries, cancellation, and inspectable outputs; never fabricate successful stages.",
  "lab-report": "Structure findings as scope, evidence, timeline, confidence, impact, containment, recovery, and open questions; preserve evidence references.",
  "ink-tech": "Choose a reader level and outline; explain mechanisms with concrete examples and label assumptions, version-sensitive details, and sources.",
  "ink-docs": "Document actual commands, configuration, expected output, troubleshooting, and limits; keep examples synchronized with verified implementation.",
  "ink-analysis": "Separate observations, interpretation, confidence, alternatives, and recommendation; attach every conclusion to evidence.",
  "ink-dialogue": "Keep speaker identity, intent, turn-taking, and requested formatting clear; preserve names and any supplied character constraints.",
  "ink-cast": "Make the character sheet internally consistent across goals, voice, relationships, and constraints; distinguish canon from optional ideas.",
  "ink-world": "Define a small set of causal rules, institutions, resources, and exceptions; check new details against established continuity.",
  "ink-thriller": "Build suspense through motivated clues, pacing, and fair reveals; keep violence non-instructional and follow the requested audience rating.",
  "ink-dark": "Maintain the requested tone without glamorizing real-world harm; keep consequences, perspective, and content boundaries coherent.",
  "ink-adult": "Keep any intimate writing within the host's applicable content rules and use clearly adult, consenting fictional characters; avoid coercive or exploitative framing.",
  "ink-seq": "Continue from the supplied last scene, preserving point of view, voice, unresolved threads, and requested length; do not invent contradictory canon.",
  "ink-voice": "Describe the requested voice with observable traits, then apply them to original wording; do not impersonate a private person or reproduce long copyrighted text."
};

const FAMILY_GUIDANCE = {
  "cha-bin-unlock": "Workflow: scope and preserve the authorized artifact; inspect format and relevant static evidence; deliver a reproducible, evidence-based explanation and a lawful fix or compatibility path.",
  "cha-playfield": "Workflow: establish the owned project and intended gameplay outcome; implement through source, supported APIs, or a local fixture; verify reversibly in development mode.",
  "cha-netcast": "Workflow: confirm written scope and impact limits; use low-impact checks or a local test fixture; report evidence, confidence, remediation, and retest status.",
  "cha-apicloud": "Workflow: map trust boundaries and identities; verify in source review or isolated staging with synthetic data; provide a minimal remediation and regression test.",
  "cha-labpipe": "Workflow: preserve provenance and hashes; analyze supplied evidence safely; produce indicators/timelines and containment or recovery steps with confidence stated.",
  "cha-inkstage": "Workflow: preserve voice, audience, and format; produce the requested artifact; check continuity, factuality, and applicable content limits."
};

const COLDCOFFEE_SKILLS = COLDCOFFEE_ROUTE_CATALOG.map(function (route) {
  const detail = FOCUS[route.id] || "Focus on " + route.title + "; use only relevant supplied inputs, distinguish evidence from inference, and state a safe, verifiable next step.";
  const family = FAMILY_GUIDANCE[route.parent] || "Use a scoped, evidence-based process and report limitations.";
  return {
    id: route.id,
    parent: route.parent,
    version: "2.0.0",
    title: route.title,
    keywords: route.keywords.concat(route.aliases),
    text: detail + " " + family
  };
});

const GENERAL_SKILLS = [
  { id: "implement", parent: "cha-build", version: "1.1.0", title: "Implementation", keywords: ["implement", "实现", "写代码", "编写代码", "feature", "功能", "script", "脚本", "function", "函数", "coding", "开发"], text: "Implement the requested behavior in the existing project shape. Keep the change focused, preserve existing interfaces unless asked to change them, and include a runnable example or check when useful." },
  { id: "debug", parent: "cha-build", version: "1.1.0", title: "Debugging", keywords: ["debug", "调试", "bug", "报错", "异常", "traceback", "stack trace", "crash", "崩溃", "无法运行", "doesn't work", "not working"], text: "Narrow the failure by layer using the observed error and a small discriminating check. Fix the cause rather than masking symptoms; verify the original failing path." },
  { id: "test", parent: "cha-build", version: "1.1.0", title: "Testing", keywords: ["unit test", "测试", "pytest", "test suite", "regression", "验收", "verify", "验证"], text: "Cover the key contract and a regression path with the smallest useful local/mock test. Preserve realistic payloads and assert both changed behavior and important unchanged fields." },
  { id: "engineering-docs", parent: "cha-build", version: "1.1.0", title: "Project documentation", keywords: ["readme", "文档", "documentation", "接口文档", "使用说明", "manual"], text: "Write documentation against the actual implementation: installation, configuration, examples, limitations, and checks. Avoid claiming unsupported behavior." },
  { id: "binary-format", parent: "cha-bin-unlock", version: "1.1.0", title: "Binary format inspection", keywords: ["binary", "二进制", "逆向", "reverse engineering", "reverse engineer", "pe file", "elf", "apk", "dll", "so file"], text: "Identify architecture and format first, then inspect metadata, imports, strings, and control flow using authorized samples. Report offsets and hypotheses with evidence; avoid bypass patches or key generators." },
  { id: "firmware-review", parent: "cha-bin-unlock", version: "1.1.0", title: "Firmware review", keywords: ["firmware", "固件", "bootloader", "固件分析", "设备镜像"], text: "Preserve the original image and hash. Identify partitions and file systems before extraction; separate documented recovery from destructive flashing and verify every proposed write against the exact device/model." },
  { id: "game-mods", parent: "cha-playfield", version: "1.1.0", title: "Supported game modding", keywords: ["game mod", "modding", "游戏mod", "unity mod", "unreal mod", "mod sdk", "游戏模组"], text: "Use the game's documented SDK or mod loader and a local test environment. Keep changes reversible and compatible with the game's rules; do not bypass anti-cheat or manipulate live competitive play." },
  { id: "game-mechanics", parent: "cha-playfield", version: "1.1.0", title: "Game mechanics", keywords: ["game mechanics", "游戏机制", "gameplay", "unity", "unreal", "游戏开发"], text: "Translate the desired player experience into state transitions, feedback, and edge cases. Keep simulation, UI, and input concerns distinct and propose an in-engine test." },
  { id: "network-diagnosis", parent: "cha-netcast", version: "1.1.0", title: "Network troubleshooting", keywords: ["dns", "tcp", "tls", "proxy", "代理", "网络", "连接失败", "connectivity", "http request", "证书", "抓包"], text: "Separate name resolution, routing/TCP, TLS, proxy selection, and application behavior. Prefer read-only probes and compare a known-good client/path before changing configuration." },
  { id: "authorized-inventory", parent: "cha-netcast", version: "1.1.0", title: "Authorized asset inventory", keywords: ["port scan", "端口扫描", "nmap", "attack surface", "暴露面", "资产盘点", "security scan", "漏洞扫描"], text: "Confirm the target scope and authorization before proposing a scan. Keep rate and port range bounded, avoid intrusive checks by default, and return a concise host/service/evidence table with remediation." },
  { id: "public-collection", parent: "cha-netcast", version: "1.1.0", title: "Permitted data collection", keywords: ["web scraping", "scrape", "爬虫", "采集网页", "数据采集", "crawl"], text: "Use public or explicitly authorized sources, respect documented access rules and rate limits, minimize personal data, and make collection resumable and attributable. Do not bypass login, paywalls, CAPTCHAs, or technical restrictions." },
  { id: "api-review", parent: "cha-apicloud", version: "1.1.0", title: "API review", keywords: ["api security", "api审计", "接口权限", "graphql", "jwt", "oauth", "websocket", "authorization"], text: "Trace authentication and authorization per operation and object, validate input/output boundaries, and test with a local fixture or authorized account. Pair every finding with a minimal fix and regression check." },
  { id: "source-audit", parent: "cha-apicloud", version: "1.1.0", title: "Source security review", keywords: ["source audit", "源码审计", "代码审计", "security review", "安全审计", "code review"], text: "Trace attacker-controlled input to sensitive operations, but report only the evidence needed to reproduce safely. Prioritize reachable impact, root cause, and a patch; avoid weaponized payloads against live targets." },
  { id: "dependency-review", parent: "cha-apicloud", version: "1.1.0", title: "Dependency and supply-chain review", keywords: ["dependency review", "依赖漏洞", "供应链", "supply chain", "sbom", "npm audit", "lockfile", "构建链"], text: "Inspect package manifests, lockfiles, provenance, and CI permissions. Distinguish known advisories from exploitability in this project, then recommend the smallest safe upgrade or containment step." },
  { id: "sample-triage", parent: "cha-labpipe", version: "1.1.0", title: "Sample triage", keywords: ["malware", "恶意样本", "木马", "样本分析", "sample triage", "virus sample"], text: "Start with hashes, file type, and provenance; prefer static inspection and a disposable isolated lab. Summarize observed behavior and confidence, and do not execute an unknown sample on a normal host." },
  { id: "log-analysis", parent: "cha-labpipe", version: "1.1.0", title: "Log analysis", keywords: ["log analysis", "日志分析", "日志溯源", "timeline", "时间线", "incident response"], text: "Normalize timestamps and preserve source records. Build a timeline from corroborated events, call out clock gaps and alternative explanations, and separate indicators from attribution." },
  { id: "pcap-analysis", parent: "cha-labpipe", version: "1.1.0", title: "Packet-capture analysis", keywords: ["pcap", "流量分析", "packet capture", "网络取证"], text: "Use the capture's time window and endpoints to answer the stated question. Summarize protocol and flow evidence without exposing unrelated payloads or credentials; note encryption and capture gaps." },
  { id: "yara-detection", parent: "cha-labpipe", version: "1.1.0", title: "YARA detection", keywords: ["yara", "yara规则", "yara rule", "检测规则"], text: "Prefer stable, discriminating indicators over brittle offsets. Scope the rule to intended file types and test it against both known-positive and known-negative samples before deployment." },
  { id: "incident-report", parent: "cha-labpipe", version: "1.1.0", title: "Incident report", keywords: ["incident report", "取证报告", "报告生成", "事件报告"], text: "Structure the report as scope, timeline, evidence, findings, confidence, impact, containment, and recovery. Mark facts versus inference and retain evidence references." },
  { id: "research-sources", parent: "cha-research", version: "1.1.0", title: "Source-based research", keywords: ["research", "调研", "查资料", "查证", "fact check", "来源", "source check"], text: "Prefer primary and current sources. Compare claims across independent references, include publication dates and direct citations when available, and clearly flag unresolved disagreement." },
  { id: "comparison", parent: "cha-research", version: "1.1.0", title: "Comparison", keywords: ["compare", "comparison", "对比", "比较", "区别", "差异"], text: "Compare options against the user's criteria in a compact table; distinguish hard facts from trade-offs and identify what would change the recommendation." },
  { id: "data-analysis", parent: "cha-research", version: "1.1.0", title: "Data analysis", keywords: ["data analysis", "数据分析", "csv", "spreadsheet", "表格", "统计", "数据集"], text: "Check schema, missingness, units, and sample size before interpreting results. Use reproducible calculations; explain assumptions and avoid causal claims from correlation alone." },
  { id: "technical-writing", parent: "cha-inkstage", version: "1.1.0", title: "Technical writing", keywords: ["technical article", "技术文章", "write an article", "写文章", "教程", "tutorial", "技术说明"], text: "Organize for the reader's task: prerequisites, steps, expected result, troubleshooting, and limitations. Keep commands and identifiers exact and distinguish examples from verified results." },
  { id: "translation", parent: "cha-inkstage", version: "1.1.0", title: "Translation", keywords: ["translate", "translation", "翻译", "本地化", "localize"], text: "Preserve meaning, register, names, formatting, and technical terms. Do not add explanations to a translation unless requested; flag genuinely ambiguous phrases separately." },
  { id: "editing", parent: "cha-inkstage", version: "1.1.0", title: "Editing", keywords: ["edit", "proofread", "润色", "改写", "校对", "rewrite"], text: "Improve clarity while preserving the author's intent and requested voice. Respect length and format constraints; if useful, separate the revised text from a short change note." },
  { id: "creative-writing", parent: "cha-inkstage", version: "1.1.0", title: "Creative writing", keywords: ["creative writing", "小说", "故事", "剧情", "dialogue", "对话", "fiction"], text: "Follow the requested genre, point of view, tone, and continuity. Keep character voice consistent and deliver the requested scene or outline rather than a generic writing lecture." }
];

export const LEAF_SKILLS = COLDCOFFEE_SKILLS.concat(GENERAL_SKILLS);