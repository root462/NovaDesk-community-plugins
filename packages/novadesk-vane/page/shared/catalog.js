'use strict'

const nodeIconRows = {
  agent: [
    ["aionui","AionUi",null],
    ["air","Air",null],
    ["air-ide","Air IDE",null],
    ["alma","Alma",null],
    ["amp","Amp","library/amp-color.svg"],
    ["ante","Ante",null],
    ["antigravity","Antigravity","library/antigravity-color.svg"],
    ["agy","Antigravity CLI","library/antigravity-color.svg","antigravity-cli"],
    ["aside","Aside",null],
    ["astrbot","AstrBot",null],
    ["atomcode","AtomCode",null],
    ["avibe","Avibe",null,"vibe","vibey","avibe-os"],
    ["bob","Bob",null],
    ["bub","Bub",null],
    ["catpaw","CatPaw",null],
    ["cc-haha","cc-haha",null],
    ["cherrystudio","Cherry Studio","library/cherrystudio-color.svg"],
    ["cindy","Cindy",null],
    ["claude","Claude Code","claudecode-color.svg","claude-code","claude-cli"],
    ["claude-desktop","Claude Desktop","library/claude-color.svg"],
    ["claude-science","Claude Science","library/claude-color.svg"],
    ["cline","Cline","library/cline.svg","cline-cli"],
    ["codebuddy","CodeBuddy","library/codebuddy-color.svg","codebuddy-code","cbc"],
    ["codex","Codex","codex-cloud.svg","openai-codex"],
    ["commandcode","Command Code","library/commandcode.svg","command-code","cmd"],
    ["copilot","Copilot CLI","library/githubcopilot.svg","gh-copilot"],
    ["copilot-jetbrains","Copilot for JetBrains","library/githubcopilot.svg"],
    ["craft-agents","Craft Agents",null,"craft","craftagents","craft-agent"],
    ["crush","Crush",null],
    ["curl","curl",null],
    ["cursor","Cursor CLI","library/cursor.svg","cursor-agent"],
    ["cursor-local","Cursor Private Inference","library/cursor.svg","cursor-private-inference"],
    ["dsbot","DeepSeek Bot","library/deepseek-color.svg"],
    ["dsh","DeepSeek Harness","library/deepseek-color.svg"],
    ["deveco","DevEco",null],
    ["devin","Devin","library/devin.svg"],
    ["dim","Dim",null,"dima","dimcode-alpha"],
    ["dimcode","DimCode",null],
    ["droid","Droid",null,"droid-cli"],
    ["empryo","Empryo",null,"soulforge"],
    ["feynman","Feynman",null],
    ["flowdown","FlowDown",null],
    ["fx","fx",null],
    ["gemini","Gemini CLI","library/geminicli-color.svg","gemini-cli"],
    ["goose","Goose","library/goose.svg"],
    ["grok-app","Grok","library/grok.svg"],
    ["grok","Grok Build","library/grok.svg","grok-build"],
    ["hermes","Hermes Agent",null,"hermes-agent"],
    ["hindsight","Hindsight",null,"hindsight-agent"],
    ["infinitary","Infinitary",null],
    ["jcode","jcode",null],
    ["kettu","Kettu",null],
    ["kigi","Kigi",null],
    ["kimi","Kimi Code","library/kimi.svg","kimi-code","kimi-cli"],
    ["kimi-code-desktop","Kimi Code Desktop",null],
    ["kirocrew","Kiro Crew",null,"kiro-crew","crew"],
    ["kun","Kun",null],
    ["liveagent","LiveAgent",null,"live-agent","k-brain","kbrain"],
    ["lobehub","LobeHub","library/lobehub-color.svg"],
    ["lody","Lody",null],
    ["novadesk","novadesk","library/novadesk.svg"],
    ["memory","Memory",null],
    ["mimocode","MiMo Code",null],
    ["minimax-code","MiniMax Code","library/minimax-color.svg","mcode"],
    ["miniq","miniQ",null],
    ["morph","Mister Morph",null,"mistermorph","mister-morph"],
    ["vibe","Mistral Vibe","library/mistral-color.svg","mistral-vibe"],
    ["mothx","MothX",null],
    ["mu","mu",null],
    ["muse","Muse Code","library/meta-color.svg","muse-code","musecode"],
    ["nanobot","nanobot",null,"nanobot-ai"],
    ["newmax","NewMax",null,"newmax-ai","newmaxai"],
    ["nowledge-mem","Nowledge Mem",null],
    ["obsidian","Obsidian","library/obsidian.svg","obsidian-copilot"],
    ["oi","oi",null],
    ["omo","OmO",null,"oh-my-openagent","omo-ai"],
    ["omp","omp",null,"oh-my-pi"],
    ["open-code-review","Open Code Review",null],
    ["openbot","OpenBot",null,"open-bot"],
    ["openchamber","OpenChamber",null],
    ["openclaw","OpenClaw","library/openclaw.svg"],
    ["opencode","OpenCode","opencode.svg"],
    ["hanako","OpenHanako",null,"openhanako","hana","hanaagent"],
    ["openmausbot","OpenMausBot",null,"omb","openmaus","open-maus-bot"],
    ["openpencil","OpenPencil",null,"open-pencil","openpencil-desktop"],
    ["orca","Orca",null],
    ["paimon","Paimon",null],
    ["paseo","Paseo",null,"getpaseo"],
    ["pencil","Pencil",null,"pen.dev","pen-dev","pendev"],
    ["penguin","PenguinHarness",null],
    ["pi","Pi","library/pi.svg"],
    ["pi-desktop","PI-Desktop",null],
    ["popagent","PopAgent",null,"pop-agent","popagent-ai"],
    ["prime-agent","Prime Agent",null],
    ["proval","Proval",null],
    ["qoder","Qoder","library/qoder.svg"],
    ["qoder-cn","Qoder CN","library/qoder.svg"],
    ["qwen","Qwen Code","library/qwen-color.svg","qwen-code","qwen-cli"],
    ["qwenpaw","QwenPaw",null],
    ["raft","Raft",null],
    ["raycast","Raycast",null,"raycast-ai"],
    ["reasonix","Reasonix Studio",null,"reasonix-studio"],
    ["shelley","Shelley",null],
    ["snow","Snow CLI",null,"snow-cli","snow-ai","snow-app"],
    ["stepcode","StepCode","library/stepfun-color.svg"],
    ["t3code","T3 Code",null,"t3","t3-code"],
    ["tinycast","Tinycast",null],
    ["tuanjie-cowork","Tuanjie Cowork",null,"tuanjie","tjcowork","codely-cowork","tuanjiecowork"],
    ["vscode","VS Code",null,"vs-code","copilot-chat","vscode-chat"],
    ["vscode-insiders","VS Code Insiders",null,"vs-code-insiders","code-insiders"],
    ["vscodium","VSCodium",null,"codium","vscodium-chat"],
    ["workbuddy","WorkBuddy","library/workbuddy-color.svg","work-buddy"],
    ["workbuddy-ai","WorkBuddy AI","library/workbuddy-color.svg","workbuddy-intl","workbuddyai"],
    ["zcode","ZCode",null,"z-code"],
    ["zed","Zed",null],
    ["zoo-code","Zoo Code",null],
  ],
  provider: [
    ["codex","Codex","codex-cloud.svg"],
    ["agy-cli","Antigravity","library/antigravity-color.svg"],
    ["google","Google Gemini","library/gemini-color.svg"],
    ["bedrock","Amazon Bedrock","library/bedrock-color.svg"],
    ["anthropic","Anthropic","library/claude-color.svg"],
    ["azure","Azure OpenAI","library/azure-color.svg"],
    ["baidu-qianfan","Baidu Qianfan","library/baiducloud-color.svg"],
    ["deepseek","DeepSeek","library/deepseek-color.svg"],
    ["google-vertex","Google Vertex AI","library/vertexai-color.svg"],
    ["huaweicloud","Huawei Cloud MaaS","library/huaweicloud-color.svg"],
    ["moonshot","Kimi","library/kimi.svg"],
    ["lmstudio","LM Studio","library/lmstudio.svg"],
    ["longcat","LongCat","library/longcat.svg"],
    ["minimax","MiniMax","library/minimax-color.svg"],
    ["mistral","Mistral","library/mistral-color.svg"],
    ["nvidia","NVIDIA NIM","library/nvidia-color.svg"],
    ["ollama","Ollama","library/ollama.svg"],
    ["omlx","oMLX","library/omlx.svg"],
    ["openai","OpenAI","library/openai.svg"],
    ["qwen","Qwen","library/qwen-color.svg"],
    ["remote-novadesk","Remote novadesk","library/novadesk.svg"],
    ["stepfun","StepFun","library/stepfun.svg"],
    ["tencent-cloud","Tencent Cloud","library/tencentcloud-color.svg"],
    ["volcengine","Volcengine Ark","library/volcengine-color.svg"],
    ["xai","xAI","library/xai.svg"],
    ["zai","Z.ai","library/zai.svg"],
    ["zhipu","Zhipu GLM","library/zhipu-color.svg"],
  ],
}

const genericNodeIcons = [
  ['terminal', '通用 Agent', 'agent-terminal.svg'], ['gateway', '通用渠道', 'channel-gateway.svg'],
  ['local', '本地服务', 'channel-local.svg'], ['shared', '共用入口', 'shared.svg'],
  ['unknown', '来源未识别', 'unidentified.svg'], ['cube', '立方体', 'prism.svg'],
]
const iconGroups = { agent: 'Agent', provider: '供应商图标', generic: '通用图标' }
const iconEntries = Object.entries({ ...nodeIconRows, generic: genericNodeIcons }).flatMap(([group, rows]) =>
  rows.map(([id, name, file, ...aliases]) => ({ key: `${group}:${id}`, id, name, file, aliases, group })))
const iconsByKey = new Map(iconEntries.map(entry => [entry.key, entry]))
const normalizeIconName = value => value.toLowerCase().replace(/[\s_-]+/g, '')
const iconIdentities = new Map()
for (const entry of iconEntries) {
  for (const value of [entry.id, entry.name, ...entry.aliases]) {
    const key = `${entry.group}:${normalizeIconName(value)}`
    if (!iconIdentities.has(key)) iconIdentities.set(key, entry)
  }
}

// Controlled accents sampled from the local icons, with a neutral fallback.
const iconAccents = new Map([
  ['claudecode-color.svg', 'coral'], ['opencode.svg', 'neutral'],
  ['shared.svg', 'purple'], ['custom-preview.svg', 'teal'],
  ['prism.svg', 'gold'], ['library/gemini-color.svg', 'blue'],
  ['agent-terminal.svg', 'purple'], ['channel-gateway.svg', 'teal'], ['channel-local.svg', 'blue'],
])

function nodeIconAccent(file) {
  return iconAccents.get(file) || 'neutral'
}

function iconFile(entry) {
  if (entry.file) return entry.file
  // Distinct letter marks for known names without an imported brand asset.
  const name = entry.name.match(/[\p{Letter}\p{Number}]+/gu) || ['?']
  const monogram = (name.length > 1 ? name[0][0] + name[1][0] : name[0].slice(0, 2)).toUpperCase()
  const hues = entry.group === 'agent' ? ['#5666bc', '#5966a2', '#7559ac'] : ['#286f78', '#3c6d64', '#496988']
  const hue = hues[[...entry.id].reduce((sum, char) => sum + char.charCodeAt(0), 0) % hues.length]
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect x="2" y="2" width="20" height="20" rx="6" fill="${hue}"/><text x="12" y="12.5" fill="white" font-size="9" font-weight="700" font-family="system-ui,sans-serif" text-anchor="middle" dominant-baseline="central">${monogram}</text></svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

function glyphSrc(file) {
  return file.startsWith('data:image/svg+xml,') ? file : `shared/icons/${file}`
}

function defaultNodeIcon(group, id, name = id) {
  if (group === 'provider') return iconsByKey.get('generic:gateway')
  return iconsByKey.get(`agent:${id}`) || iconIdentities.get(`agent:${normalizeIconName(id)}`) ||
    iconIdentities.get(`agent:${normalizeIconName(name)}`) || iconsByKey.get('generic:terminal')
}

function findNodeIcons(group, query) {
  const term = query.trim().toLowerCase()
  return iconEntries.filter(entry => (group === 'all' || entry.group === group) &&
    [entry.name, entry.id, entry.supplierName || '', ...entry.aliases].some(name => name.toLowerCase().includes(term)))
}

function nodeIconTile(entry) {
  const tile = document.createElement('span')
  tile.className = 'catalog-tile'
  const image = document.createElement('img')
  image.src = glyphSrc(iconFile(entry))
  image.alt = ''
  image.loading = 'lazy'
  const name = document.createElement('span')
  name.textContent = entry.name
  tile.append(image, name)
  return tile
}
