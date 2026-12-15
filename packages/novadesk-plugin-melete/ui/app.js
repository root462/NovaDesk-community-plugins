const hash = new URLSearchParams(location.hash.slice(1));
const token = hash.get('token');
const hostTheme = hash.get('theme') || 'light';
const hostLang = hash.get('lang') || 'zh';

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const h = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const dict = {
  zh: {
    navHome: '开始复盘', navHistory: '复盘记录', navSettings: '设置',
    brandSub: '你的 AI 复盘', local: '本地保存',
    footer: 'Melete · 回看你和 AI 是怎么一起做事的。',
    hero: '回看这段时间，<br>你和 AI 怎么一起做事。',
    intro: '可单选或多选已接入的 Agent。各自在源头阅读自己的历史，不跨家混读原始记录。',
    choose: '请谁来复盘（可多选）', available: '可启动', unavailable: '未检测到',
    sourceNoteSingle: '由选中的 Agent 回看自己的历史，不混合其他来源。',
    sourceNoteJoint: '多选模式：阶段一各 Agent 在自己受限环境里独立提炼脱敏摘要；阶段二由汇总主笔合并，原始聊天记录绝不跨家混读。',
    synthesizerLabel: '阶段二汇总主笔',
    range: '回看范围', d7: '最近 7 天', d30: '最近 30 天', d90: '最近 90 天', d365: '近 1 年', all: '全部可见记录', custom: '自定义日期',
    annualLabel: '{y} 年度', annualToDate: '{y} 年度（截至今天）', annualRec: '（推荐）',
    from: '开始日期', to: '结束日期',
    advanced: '高级选项（意图、高亮与隐私分源）',
    intention: '这次，你想更看重什么？（选填）',
    intentionPlaceholder: '例如：我想回看自己是怎样核对信息的，或者 AI 是否出现不听劝、乱改代码。',
    highlightsToggle: '高亮与灵魂句',
    highlightsInfo: '推荐开启。总评阶段会把第一阶段写出的公共分析文字交给当前模型，不含原始聊天记录，也不含「自我观察」。开启后，模型还会用少量 token 标出值得记住的原句、配贴切的古文明名言，找不到就留空。拆成两轮是为了让第一轮专心判断，减少找金句带来的套话。关闭后仍生成总评和收束问题。',
    isolateSelfToggle: '自我观察不经主笔跨家汇总（按来源分别保留）',
    isolateSelfNote: '默认会把各家已脱敏的「自我观察」交给汇总主笔合并去重；勾选后则不跨家汇总，由本地按来源并排保留。两种方式都不会将自我观察送入总评或导出。',
    start: '开始复盘',
    startJoint: '开始联合复盘',
    privacy: '复盘保存在这台设备。生成时由你选择的 Agent 和它配置的模型处理，使用相应额度。',
    openExports: '打开导出文件夹',
    readMessages: '实际读取 {read} / {total} 条记录。',
    clipped: '有 {n} 条较长内容仅提供了片段。',
    recent: '最近一次', noHistory: '还没有复盘记录', noHistoryText: '完成第一次复盘后，卡片会留在这里。',
    filterAll: '全部', filterJoint: '联合',
    back: '‹ 返回', cover: '这一段协作',
    human: '你的用法', ai: 'AI 的表现', society: '社会互动', self: '自我观察',
    adviceTitleH: '优化建议', adviceTitleA: '风险防范', adviceTitleS: '外部应对', adviceTitleI: '健康与心理提示',
    doctorNote: 'AI 判断并不准确，请以医生的诊断为准。',
    copyPrompt: '复制纠偏指令', copied: '已复制到剪贴板',
    cards: '张观察卡', details: '查看出处与判断依据',
    mechanism: '为什么会这样', judgment: '判断依据', counterHypothesis: '另一种解释',
    context: '看看当时的上下文',
    contextMissing: '这段原始记录暂时无法读取。已核对的引用仍保留在卡片中。',
    verified: '已核对出处', question: '收束问题', experiment: '这次的小实验', check: '下次看什么',
    noteAi: '可复制给 AI 的纠偏指令',
    emptyDomain: '这一次，这个域下没有形成有足够依据的观察。',
    emptyFilter: '当前来源筛选下没有这一域的观察卡。',
    selfGateTitle: '写给你自己的「自我观察」默认收起',
    selfGateDesc: '仅由你亲手写下的话与作息时间线索整理，不混入 AI 回复；仅保存在本机，永不进入总评、HTML 导出或分享图片。',
    selfOpen: '打开自我观察',
    selfHide: '重新收起',
    coverage: '查看覆盖范围与口径说明', partial: '部分覆盖',
    coverageLine: '实际读取 {read} / {included} 段候选会话。',
    coverageCap: '范围内共找到 {total} 段，本次最多纳入最近 {included} 段。',
    unreadable: '有 {n} 份记录无法读取。',
    removed: '有 {n} 条观察因出处无法核对，未收入复盘。',
    source: '来源', synthesizedBy: '汇总主笔', rangeActual: '请求范围',
    allSourcesFilter: '全部来源', onlySource: '仅 {name}',
    methodSrcLabel: '线索来源：',
    methodEmptyHint: '这次记录里的线索较少，暂未形成这一方向的观察。',
    methodActiveHint: '已照见该方向，点击定位到对应观察卡。',
    more: '更多操作', export: '导出与分享', delete: '删除这份复盘',
    deleteQuestion: '删除这份本地复盘？源 Agent 的历史不会被删除。',
    confirmDelete: '确认删除', cancel: '取消', cancelReview: '停止这次复盘',
    progressTitle: '请它回看，也给自己一点时间。',
    progressIntro: '各 Agent 正在各自受限环境里独立读取自己的历史。你可以离开这个页面，稍后回来查看。',
    connecting: '连接源 Agent', discovering: '清点范围内记录', reviewing: '读取并提炼观察',
    verifiedStage: '本机出处校验', doneStage: '阶段一完成', failedStage: '未完成',
    stage1: '阶段一 · 各源独立提炼', synthesizing: '阶段二 · 汇总主笔合并',
    organizing: '核对出处与来源归属', polishing: '可选 · 提炼高亮与名言', completed: '复盘已完成',
    partialFailedTitle: '部分 Agent 未能完成阶段一',
    partialFailedDesc: '已有来源完成提炼并经过本机出处校验。你可以保留已成功的单源复盘，或中止后重试。',
    keepSucceeded: '保留已成功的单源复盘',
    abortAndRetry: '停止并重试',
    failed: '这次还没有完成', cancelled: '这次复盘已停止', interrupted: '运行已中断', retry: '重新开始',
    errorAuth: 'Agent 的模型连接需要登录或更新凭据。请先在对应 Agent 中确认能正常对话，再重试。',
    errorModel: 'Agent 当前的模型配置暂时不可用。请在原 Agent 中检查模型设置。',
    errorNoHistory: '这个时间范围内没有找到可读取的历史。可以扩大时间范围后再试。',
    errorEvidence: 'Agent 返回的内容没有通过出处核对，没有把它保存成复盘。',
    errorOutput: 'Agent 的回复未形成完整卡片。已有复盘不受影响，可以重试。',
    errorTimeout: '这次回顾超过了 8 分钟，已停止。可以缩短时间范围后再试。',
    errorGeneric: '源 Agent 暂时未能完成这次复盘。选择和已有记录都还在，可以稍后重试。',
    errorConnection: '暂时无法连接本地服务，请关闭再启用 Melete 后重试。',
    settingsTitle: '让它按你的习惯工作', appearance: '阅读与外观', language: '语言', follow: '跟随 NovaDesk',
    theme: '明暗', light: '浅色', dark: '深色', motion: '减少动效',
    data: '本地数据', dataNote: '仅管理 NovaDesk 版 Melete 的复盘与导出文件，不改动 DSH 版或源 Agent 历史。',
    clear: '删除全部复盘与导出',
    clearQuestion: '这会删除 NovaDesk 版所有复盘和导出。源 Agent 的历史以及它自己的运行日志仍归原工具管理。',
    about: '关于 Melete',
    aboutText: 'Melete 让你回看与 AI 如何一起做事，每条观察保留依据，也给出判断依据与另一种解释，AI 的表现也在镜子里。\n\n复盘只保存在本机 `~/.melete/novadesk/`；使用模型的传输与处理取决于你为源 Agent 配置的服务。',
    aboutLimits: '当前接入：DSH、Codex。支持单源或两阶段隔离联合复盘，每家默认最多覆盖 24 段会话；原始记录绝不跨家混读，来源由本机根据已校验出处重算。',
    saved: '已保存', deleted: '已删除',
    exportTitle: '把想留下的，留成一张卡片。',
    exportNote: '导出仅包含「你的用法 / AI 的表现 / 社会互动」，自动过滤邮箱、密钥、路径、会话编号与「自我观察」。日常项目名默认保留，需要隐藏可开启下方开关。',
    hideProjectsToggle: '隐藏项目名（替换为「某项目」）',
    html: '保存 HTML', png: '保存图片',
    pngDone: '图片已保存到本机 Melete 导出目录', htmlDone: 'HTML 已保存到本机 Melete 导出目录',
    showRecords: '查看复盘记录', version: '开发版 0.2.0', tooling: '工具与环境',
    allWarning: '“全部”限于选中 Agent 当前可读取的记录，每家最多纳入最近 24 段。',
  },
  en: {
    navHome: 'Start a debrief', navHistory: 'Past debriefs', navSettings: 'Settings',
    brandSub: 'Your AI debrief', local: 'Saved locally',
    footer: 'Melete · Look back at how you and AI work together.',
    hero: 'Look back at how<br>you and AI worked together.',
    intro: 'Select one or multiple agents. Each reads only its own history in isolation—raw logs never cross over.',
    choose: 'Who should reflect with you? (Multi-select)', available: 'Ready', unavailable: 'Not found',
    sourceNoteSingle: 'The selected agent reviews only its own history.',
    sourceNoteJoint: 'Joint mode: Stage 1 runs each agent in its own isolated scope to extract redacted summaries; Stage 2 synthesizes via your chosen lead without touching raw logs.',
    synthesizerLabel: 'Stage 2 synthesis lead',
    range: 'Time range', d7: 'Last 7 days', d30: 'Last 30 days', d90: 'Last 90 days', d365: 'Last 1 year', all: 'All available history', custom: 'Custom dates',
    annualLabel: '{y} Annual', annualToDate: '{y} Annual (to date)', annualRec: ' (Recommended)',
    from: 'From', to: 'To',
    advanced: 'Advanced options (Intention, Highlights & Privacy)',
    intention: 'What matters to you this time? (Optional)',
    intentionPlaceholder: 'For example: how did I verify claims, or did AI over-refuse / ignore stop requests?',
    highlightsToggle: 'Highlights & maxims',
    highlightsInfo: 'Recommended. Sends only Stage-1 public domain analysis (no raw chat logs, no Self-observation) to add selective highlights and matching maxims—left blank if nothing fits. Splitting stages keeps the main critique free of filler.',
    isolateSelfToggle: 'Keep Self-observation separated by source (skip Stage-2 merge)',
    isolateSelfNote: 'By default, redacted Self-observation cards are merged in Stage 2; enable this to keep each agent’s Self-observation isolated side-by-side locally. Neither ever enters the cover summary or exports.',
    start: 'Start debrief',
    startJoint: 'Start joint debrief',
    privacy: 'Debriefs stay on this device. Each selected agent uses its own configured model.',
    openExports: 'Open exports folder',
    readMessages: 'Read {read} of {total} record items.',
    clipped: '{n} longer items were provided as excerpts.',
    recent: 'Most recent', noHistory: 'No debriefs yet', noHistoryText: 'Your first debrief will stay here when it is ready.',
    filterAll: 'All', filterJoint: 'Joint',
    back: '‹ Back', cover: 'A look at this collaboration',
    human: 'How you use AI', ai: 'How AI performed', society: 'Social interaction', self: 'Self-observation',
    adviceTitleH: 'Ways to improve', adviceTitleA: 'Risk prevention', adviceTitleS: 'Working with others', adviceTitleI: 'Health and wellbeing',
    doctorNote: 'AI assessments are not accurate; please consult a qualified doctor.',
    copyPrompt: 'Copy corrective prompt', copied: 'Copied to clipboard',
    cards: 'cards', details: 'Evidence and reasoning',
    mechanism: 'Why it happens', judgment: 'What supports the judgment', counterHypothesis: 'Another explanation',
    context: 'Read surrounding conversation',
    contextMissing: 'Original record unavailable. The verified quotation remains kept.',
    verified: 'Verified evidence', question: 'Open question', experiment: 'Small experiment', check: 'What to look for next',
    noteAi: 'Corrective prompt for AI',
    emptyDomain: 'No evidence-backed observation emerged in this domain.',
    emptyFilter: 'No observations match the current source filter.',
    selfGateTitle: 'Self-observation stays tucked away by default',
    selfGateDesc: 'Built strictly from your own user messages and schedule timestamps—never AI replies. Saved locally only and excluded from cover summaries and all exports.',
    selfOpen: 'Open Self-observation',
    selfHide: 'Fold back',
    coverage: 'Coverage & scope', partial: 'Partial coverage',
    coverageLine: 'Read {read} of {included} candidate sessions.',
    coverageCap: 'Found {total} sessions; up to the most recent {included} per source.',
    unreadable: '{n} records could not be read.',
    removed: '{n} observations were omitted because evidence failed verification.',
    source: 'Source', synthesizedBy: 'Synthesized by', rangeActual: 'Requested range',
    allSourcesFilter: 'All sources', onlySource: '{name} only',
    methodSrcLabel: 'Signals: ',
    methodEmptyHint: 'Too few signals in these records to form an observation here.',
    methodActiveHint: 'Observed in this debrief. Click to jump to the card.',
    more: 'More', export: 'Export & share', delete: 'Delete this debrief',
    deleteQuestion: 'Delete this local debrief? Source agent history remains untouched.',
    confirmDelete: 'Delete', cancel: 'Cancel', cancelReview: 'Stop debrief',
    progressTitle: 'Let each source look back.',
    progressIntro: 'Selected agents are reading only their own histories. You can leave this view and return shortly.',
    connecting: 'Connecting', discovering: 'Scanning range', reviewing: 'Extracting signals',
    verifiedStage: 'Verified', doneStage: 'Stage 1 done', failedStage: 'Failed',
    stage1: 'Stage 1 · Isolated extraction', synthesizing: 'Stage 2 · Joint synthesis',
    organizing: 'Verifying source badges', polishing: 'Optional · Highlights & maxims', completed: 'Debrief ready',
    partialFailedTitle: 'One source did not finish Stage 1',
    partialFailedDesc: 'Another selected agent succeeded with verified evidence. You can keep that single-source debrief or abort and retry.',
    keepSucceeded: 'Keep succeeded debrief',
    abortAndRetry: 'Abort & retry',
    failed: 'Did not finish', cancelled: 'Debrief stopped', interrupted: 'Run interrupted', retry: 'Start again',
    errorAuth: 'Model credentials need sign-in or renewal in the source agent.',
    errorModel: 'Model configuration unavailable in the source agent.',
    errorNoHistory: 'No readable history found in this range.',
    errorEvidence: 'Reply had no verifiable evidence and was not saved.',
    errorOutput: 'Reply could not be parsed into valid cards. You can retry.',
    errorTimeout: 'Timed out after 8 minutes. Try a shorter range.',
    errorGeneric: 'The source agent could not finish this run.',
    errorConnection: 'Cannot reach the local Melete service.',
    settingsTitle: 'Make room for your way of reading', appearance: 'Reading & appearance', language: 'Language', follow: 'Follow NovaDesk',
    theme: 'Appearance', light: 'Light', dark: 'Dark', motion: 'Reduce motion',
    data: 'Local data', dataNote: 'Manages only NovaDesk Melete debriefs and exports.',
    clear: 'Delete all debriefs & exports', clearQuestion: 'Delete all Melete for NovaDesk debriefs and exports?',
    about: 'About Melete',
    aboutText: 'Melete helps you look back at collaborating with AI using verifiable citations, primary views, and counter-hypotheses across four domains.\n\nDebriefs stay on your device under `~/.melete/novadesk/`; model processing depends on the configured source agent.',
    aboutLimits: 'Sources: DSH & Codex. Supports single or isolated two-stage joint debriefs (up to 24 sessions per source). Source badges are recomputed locally from verified citations.',
    saved: 'Saved', deleted: 'Deleted',
    exportTitle: 'Keep what you would like to remember.',
    exportNote: 'Exports include only the three public domains and automatically mask emails, keys, paths, session IDs, and Self-observation. Project names stay visible by default unless hidden below.',
    hideProjectsToggle: 'Hide project names (replace with "a project")',
    html: 'Save HTML', png: 'Save image',
    pngDone: 'Image saved to local exports folder', htmlDone: 'HTML saved to local exports folder',
    showRecords: 'Past debriefs', version: 'Version 0.2.0', tooling: 'Tools & environment',
    allWarning: '“All” covers up to the most recent 24 readable sessions per selected source.',
  },
};

function defaultAnnualYear(now = new Date()) {
  return now.getMonth() < 2 ? now.getFullYear() - 1 : now.getFullYear();
}

let state = { agents: [], settings: {}, reviews: [], lensMeta: { labels: {}, methods: {} } };
let view = 'home';
let selectedSources = ['dsh'];
let synthesizer = 'dsh';
let rangeKey = 'year:' + defaultAnnualYear();
let hideProjects = false;
let showVerifiedSources = false;
let includeSelfExport = true;
let exportPageId = 'overview';
let methodsCatalog = [];
let job = null;
let review = null;
let domain = 'H';
let sourceFilter = 'all';
let historyFilter = 'all';
let selfOpened = false;
let language = hostLang;
let toastTimer, pollTimer, hoverTimer;
let formIntention = '';
let dates = { from: '', to: '' };
let busy = false;
let deleteConfirm = false;
let showHighlightsInfo = false;
let activeMethodDir = null;
let pinnedMethodDir = null;
let openGlossaryKey = null;

const DOMAIN_DIRS = {
  H: ['H1', 'H2', 'H3', 'H4', 'H5'],
  A: ['A1', 'A2', 'A3', 'A4', 'A5'],
  S: ['S1', 'S2', 'S3', 'S4', 'S5'],
  I: ['I1', 'I2', 'I3', 'I4', 'I5', 'I6'],
};

const t = (k, params = {}) => {
  let s = dict[language]?.[k] || dict.zh[k] || k;
  for (const [key, v] of Object.entries(params)) s = s.replaceAll('{' + key + '}', String(v));
  return s;
};
const date = ms => new Intl.DateTimeFormat(language === 'en' ? 'en-US' : 'zh-CN', { year: 'numeric', month: 'short', day: 'numeric' }).format(ms);
const dt = ms => new Intl.DateTimeFormat(language === 'en' ? 'en-US' : 'zh-CN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(ms);
const shortSource = id => id === 'dsh' ? 'DSH' : id === 'codex' ? 'Codex' : String(id || '').toUpperCase();
const sourceName = id => id === 'dsh' ? 'DeepSeek Harness' : 'Codex';
const reviewSources = r => {
  const m = r?.meta || r || {};
  if (Array.isArray(m.sources) && m.sources.length) return m.sources;
  return m.source ? [m.source] : ['dsh'];
};
const sourceBadges = srcs => srcs.map(s => `<span class="src-badge src-${h(s)}">${h(shortSource(s))}</span>`).join('');

async function api(route, { method = 'GET', body } = {}) {
  const r = await fetch('/api/' + route, {
    method,
    headers: { 'x-melete-token': token, 'content-type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  let data;
  try { data = await r.json(); } catch { throw new Error('connection'); }
  if (!r.ok) throw new Error(data.error || 'request-failed');
  return data;
}

function toast(msg) {
  $('#toast').textContent = msg;
  $('#toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($('#toast').hidden = true), 3800);
}

function applySettings() {
  language = state.settings.language === 'auto' || !state.settings.language ? hostLang : state.settings.language;
  language = language === 'en' ? 'en' : 'zh';
  document.documentElement.lang = language;
  document.documentElement.dataset.theme = state.settings.theme === 'auto' || !state.settings.theme ? hostTheme : state.settings.theme;
  document.documentElement.dataset.reduceMotion = String(!!state.settings.reduceMotion);
  $('#brand-sub').textContent = t('brandSub');
  $('#local-label').textContent = t('local');
  $('#footer').textContent = t('footer');
}

function nav() {
  const current = ['result', 'export', 'running', 'error'].includes(view) ? 'home' : view;
  $('#nav').innerHTML = [['home', 'navHome'], ['history', 'navHistory'], ['settings', 'navSettings']]
    .map(([v, k]) => `<button data-nav="${v}" ${current === v ? 'aria-current="page"' : ''}>${t(k)}</button>`)
    .join('');
  $$('#nav button').forEach(b => (b.onclick = () => go(b.dataset.nav)));
}

function go(v) {
  if (v !== 'result') selfOpened = false;
  view = v;
  deleteConfirm = false;
  activeMethodDir = null;
  pinnedMethodDir = null;
  openGlossaryKey = null;
  render();
  window.scrollTo(0, 0);
}

function rangeOptions() {
  const now = new Date();
  const curY = now.getFullYear();
  const recY = defaultAnnualYear(now);
  const years = [];
  for (let y = curY; y >= Math.min(2024, recY); y--) {
    const base = y === curY ? t('annualToDate', { y }) : t('annualLabel', { y });
    years.push([`year:${y}`, y === recY ? `${base}${t('annualRec')}` : base]);
  }
  return [
    ...years,
    ['days:7', t('d7')],
    ['days:30', t('d30')],
    ['days:90', t('d90')],
    ['days:365', t('d365')],
    ['all', t('all')],
    ['custom', t('custom')],
  ];
}

function home() {
  const availSelected = selectedSources.filter(id => state.agents.some(a => a.id === id && a.available));
  const isJoint = availSelected.length > 1;
  if (availSelected.length && !availSelected.includes(synthesizer)) synthesizer = availSelected[0];
  const hlEnabled = state.settings.highlightsAndMaxims !== false;
  const isoSelf = !!state.settings.isolateSelfObservation;
  const opts = rangeOptions();

  return `<section class="hero"><div class="eyebrow">MELETE · ${language === 'en' ? 'DEBRIEF' : '复盘'}</div><h1>${t('hero')}</h1><p class="sub">${t('intro')}</p></section>
  <section class="panel">
    <fieldset><legend>${t('choose')}</legend>
      <div class="agents" role="group" aria-label="${t('choose')}">
        ${state.agents.map(a => {
          const checked = selectedSources.includes(a.id);
          return `<button class="agent" role="checkbox" aria-checked="${checked}" data-agent="${a.id}" ${!a.available ? 'disabled' : ''}>
            <span class="agent-icon" aria-hidden="true">${a.id === 'dsh' ? 'D' : '›_'}</span>
            <span><b>${shortSource(a.id)}</b><small>${t(a.available ? 'available' : 'unavailable')}</small></span>
            <span class="check-box" aria-hidden="true">${checked ? '✓' : ''}</span>
          </button>`;
        }).join('')}
      </div>
    </fieldset>
    <p class="source-note">${isJoint ? t('sourceNoteJoint') : t('sourceNoteSingle')}</p>
    ${isJoint ? `<div class="range-row"><label for="synthesizer">${t('synthesizerLabel')}</label><select id="synthesizer">${availSelected.map(id => `<option value="${id}" ${synthesizer === id ? 'selected' : ''}>${shortSource(id)} (${sourceName(id)})</option>`).join('')}</select></div>` : ''}
    <div class="range-row"><label for="range">${t('range')}</label><select id="range">${opts.map(([v, label]) => `<option value="${v}" ${rangeKey === v ? 'selected' : ''}>${h(label)}</option>`).join('')}</select></div>
    ${rangeKey === 'custom' ? `<div class="dates"><label>${t('from')}<input id="date-from" type="date" value="${h(dates.from)}"></label><label>${t('to')}<input id="date-to" type="date" value="${h(dates.to)}"></label></div>` : ''}
    ${rangeKey === 'all' ? `<p class="footnote">${t('allWarning')}</p>` : ''}
    <details class="intention" ${formIntention || showHighlightsInfo ? 'open' : ''}>
      <summary>${t('advanced')}</summary>
      <div class="adv-block">
        <label class="adv-label" for="intention">${t('intention')}</label>
        <textarea id="intention" maxlength="4000" placeholder="${t('intentionPlaceholder')}">${h(formIntention)}</textarea>
        <div class="adv-toggle-row">
          <label class="toggle-wrap"><input type="checkbox" id="opt-hl" ${hlEnabled ? 'checked' : ''}><span>${t('highlightsToggle')}</span></label>
          <button type="button" class="info-btn" id="btn-hl-info" aria-expanded="${showHighlightsInfo}" title="说明">ⓘ</button>
        </div>
        ${showHighlightsInfo ? `<div class="info-box">${h(t('highlightsInfo'))}</div>` : ''}
        <div class="adv-toggle-row">
          <label class="toggle-wrap"><input type="checkbox" id="opt-iso" ${isoSelf ? 'checked' : ''}><span>${t('isolateSelfToggle')}</span></label>
        </div>
        <p class="adv-sub">${t('isolateSelfNote')}</p>
      </div>
    </details>
    <div class="actions"><button class="primary" id="start" ${busy || !availSelected.length ? 'disabled' : ''}>${t(isJoint ? 'startJoint' : 'start')} <span aria-hidden="true">↗</span></button></div>
    <p class="footnote">${t('privacy')}</p>
  </section>
  ${state.reviews.length ? `<div class="form-label">${t('recent')}</div>${recent(state.reviews[0])}` : ''}`;
}

function recent(r) {
  const srcs = reviewSources(r);
  return `<button class="recent" data-review="${r.id}"><span><b>${h(r.title)}</b><small class="meta-inline">${sourceBadges(srcs)}${r.rangeLabel ? `<span>${h(r.rangeLabel)}</span>` : ''}<span>${date(r.createdAt)}</span></small></span><span class="chevron">›</span></button>`;
}

function historyView() {
  const filtered = state.reviews.filter(r => {
    const srcs = reviewSources(r);
    if (historyFilter === 'all') return true;
    if (historyFilter === 'joint') return srcs.length > 1;
    return srcs.includes(historyFilter);
  });
  return `<div class="section-head"><h1>${t('navHistory')}</h1><span class="version">${filtered.length}</span></div>
  ${state.reviews.length ? `<div class="filter-bar">${[['all', t('filterAll')], ['dsh', 'DSH'], ['codex', 'Codex'], ['joint', t('filterJoint')]].map(([k, l]) => `<button class="filter-pill ${historyFilter === k ? 'active' : ''}" data-hist-filter="${k}">${h(l)}</button>`).join('')}</div>` : ''}
  ${filtered.length ? `<div class="panel compact">${filtered.map(r => {
    const srcs = reviewSources(r);
    return `<div class="history-item"><button data-review="${r.id}"><h2>${h(r.title)}</h2><div class="meta-inline">${sourceBadges(srcs)}${srcs.length > 1 ? `<span class="badge">${t('filterJoint')}</span>` : ''}${r.rangeLabel ? `<span class="badge">${h(r.rangeLabel)}</span>` : ''}${r.partial ? `<span class="badge">${t('partial')}</span>` : ''}<small>${date(r.createdAt)}</small></div></button></div>`;
  }).join('')}</div>` : `<section class="panel empty"><div class="empty-glyph">M</div><h2>${t('noHistory')}</h2><p>${t('noHistoryText')}</p><button class="secondary" data-nav="home">${t('start')}</button></section>`}`;
}

function dimLabel(rawDim) {
  const s = String(rawDim || '').trim();
  const code = (s.toUpperCase().match(/^[HASI]\d+(?:\.\d+)?/) || [''])[0];
  const labels = state.lensMeta?.labels?.[language] || state.lensMeta?.labels?.zh || {};
  if (code && labels[code]) return labels[code];
  return s.replace(/^[HASI]\d+(?:\.\d+)?\s*/, '') || s;
}

function dimDir(rawDim) {
  return (String(rawDim || '').trim().toUpperCase().match(/^([HASI]\d+)/) || [''])[0];
}

function renderBodyWithHighlight(body, hl) {
  if (!hl) return h(body).replace(/\*\*([^*]+)\*\*/g, '<mark>$1</mark>');
  const idx = body.indexOf(hl);
  if (idx < 0) return h(body);
  return h(body.slice(0, idx)) + '<mark>' + h(hl) + '</mark>' + h(body.slice(idx + hl.length));
}

function renderMechanism(card, cardKey) {
  const text = card.mechanism || '';
  if (!text) return '';
  const glossary = Array.isArray(card.glossary) ? card.glossary : [];
  if (!glossary.length) return `<div class="mech-box"><div class="sub-label">${t('mechanism')}</div><p>${h(text)}</p></div>`;

  // Safely highlight matched glossary terms in-place without regex XSS.
  const pieces = [{ text, term: null }];
  for (const g of glossary) {
    if (!g.term) continue;
    for (let i = 0; i < pieces.length; i++) {
      if (pieces[i].term) continue;
      const pos = pieces[i].text.indexOf(g.term);
      if (pos >= 0) {
        const before = pieces[i].text.slice(0, pos);
        const after = pieces[i].text.slice(pos + g.term.length);
        pieces.splice(i, 1,
          ...(before ? [{ text: before, term: null }] : []),
          { text: g.term, term: g },
          ...(after ? [{ text: after, term: null }] : [])
        );
        break;
      }
    }
  }
  const html = pieces.map((p, idx) => {
    if (!p.term) return h(p.text);
    const key = `${cardKey}:${idx}`;
    return `<button type="button" class="term-btn" data-term="${key}">${h(p.text)}</button>`;
  }).join('');

  const activePiece = pieces.find((_, idx) => `${cardKey}:${idx}` === openGlossaryKey);
  return `<div class="mech-box"><div class="sub-label">${t('mechanism')}</div><p>${html}</p>${activePiece?.term ? `<div class="term-pop"><b>${h(activePiece.term.term)}</b>：${h(activePiece.term.definition)}</div>` : ''}</div>`;
}

function evidenceIdentity(e) {
  const identity = e.identity || {};
  const zh = language === 'zh';
  if (e.who === 'user') return `<small>${zh ? '用户发言' : 'User message'}</small>`;
  const source = ['dsh', 'codex'].includes(e.source) ? shortSource(e.source) : '';
  const label = [source, identity.agent, identity.model].filter(Boolean).join(' · ');
  const state = !label ? (zh ? '来源未确认' : 'Source unconfirmed')
    : [!identity.agent && (zh ? 'Agent 未确认' : 'Agent unconfirmed'), !identity.model && (zh ? '模型未确认' : 'Model unconfirmed')].filter(Boolean).join(' · ') || (zh ? '已核实' : 'Verified');
  const reason = identity.basis === 'event'
    ? (zh ? '身份来自这条事件自身的记录。' : 'Identity is recorded on this event.')
    : identity.basis === 'request'
      ? (zh ? '身份来自同一请求或回合。' : 'Identity is linked to the same request or turn.')
      : (zh ? '这条记录缺少可唯一对应的执行者或模型。' : 'This record does not uniquely identify the actor or model.');
  const timeline = (identity.timeline || []).map(item =>
    `<li>#${h(item.seq)} · ${h(item.model)} · ${zh ? '会话模型记录' : 'Session model record'}</li>`).join('');
  return `<details class="identity"><summary title="${h(reason)}">${h([label, state].filter(Boolean).join(' · '))}</summary><p>${h(reason)}</p>${timeline ? `<ul>${timeline}</ul>` : ''}</details>`;
}

function mirror(m, index, domKey) {
  const cardKey = `${domKey}-${index}`;
  const srcs = [...new Set((m.evidence || []).map(e => e.source).filter(source => ['dsh', 'codex'].includes(source)))];
  const dir = dimDir(m.dimension);
  return `<article class="card" id="card-${h(domKey)}-${h(dir || index)}" data-dir="${h(dir)}">
    <div class="card-top">
      <span class="dimension"><i class="k-dot" aria-hidden="true"></i>${h(dimLabel(m.dimension))}</span>
      <span class="card-srcs">${sourceBadges(srcs)}</span>
    </div>
    <h2>${h(m.title)}</h2>
    <p class="body">${renderBodyWithHighlight(m.body, m.highlight)}</p>
    ${renderMechanism(m, cardKey)}
    ${m.maxim?.text ? `<blockquote class="maxim">“${h(m.maxim.text)}”<cite>— ${h(m.maxim.from)}</cite></blockquote>` : ''}
    <details>
      <summary>${t('details')}</summary>
      ${m.judgment ? `<div class="reason-box"><b>${t('judgment')}</b><p>${h(m.judgment)}</p></div>` : ''}
      ${m.counterHypothesis ? `<div class="reason-box"><b>${t('counterHypothesis')}</b><p>${h(m.counterHypothesis)}</p></div>` : ''}
      ${!m.judgment && !m.counterHypothesis && m.readings?.length ? `<div class="readings">${m.readings.map(r => `<p>${h(r.text)}</p>`).join('')}</div>` : ''}
      ${(m.evidence || []).map((e, i) => {
        const evSrc = ['dsh', 'codex'].includes(e.source) ? e.source : '';
        return `<div class="evidence">
          <blockquote>「${h(e.quote)}」</blockquote>
          <div class="location">${evSrc ? sourceBadges([evSrc]) : ''} <span>${h(e.project)} · ${dt(e.time)} · ${t('verified')}</span></div>
          ${domKey === 'A' ? evidenceIdentity(e) : ''}
          ${evSrc ? `<button class="text" data-context="${domKey}:${index}:${i}">${t('context')}</button>` : ''}
          <div class="context" id="ctx-${domKey}-${index}-${i}" hidden></div>
        </div>`;
      }).join('')}
    </details>
  </article>`;
}

function domainGroups() {
  return {
    H: review?.mirrors || [],
    A: review?.ai_side?.mirrors || [],
    S: review?.society || [],
    I: review?.self || [],
  };
}

function cardMatchesFilter(card) {
  if (sourceFilter === 'all') return true;
  const srcs = Array.isArray(card.sources) && card.sources.length ? card.sources : reviewSources(review);
  return srcs.includes(sourceFilter);
}

function directionStrip(domKey, visibleCards) {
  const dirs = DOMAIN_DIRS[domKey] || [];
  const activeDirs = new Set(visibleCards.map(c => dimDir(c.dimension)).filter(Boolean));
  const labels = state.lensMeta?.labels?.[language] || state.lensMeta?.labels?.zh || {};
  const methods = state.lensMeta?.methods?.[language] || state.lensMeta?.methods?.zh || {};
  const shownDir = pinnedMethodDir || activeMethodDir;
  const method = shownDir && dirs.includes(shownDir) ? methods[shownDir] : null;
  const methodActive = shownDir ? activeDirs.has(shownDir) : false;

  return `<div class="dir-wrap">
    <div class="dir-strip" role="list">
      ${dirs.map(d => {
        const on = activeDirs.has(d);
        const sel = shownDir === d;
        return `<button type="button" class="dir-dot ${on ? 'lit' : 'dim'} ${sel ? 'sel' : ''}" data-dir-btn="${d}" data-lit="${on ? '1' : '0'}"><i></i><span>${h(labels[d] || d)}</span></button>`;
      }).join('')}
    </div>
    ${method ? `<div class="method-pop" role="region" aria-label="${h(labels[shownDir] || shownDir)}">
      <div class="method-head">
        <strong>${h(shownDir)} · ${h(labels[shownDir] || '')}</strong>
        <button type="button" class="method-close" id="close-method" aria-label="关闭">×</button>
      </div>
      <p class="method-q">${h(method.q)}</p>
      <ul>${(method.points || []).map(p => `<li>${h(p)}</li>`).join('')}</ul>
      <p class="method-src">${h(t('methodSrcLabel') + method.src)}</p>
      <p class="method-status ${methodActive ? 'lit' : 'dim'}">${t(methodActive ? 'methodActiveHint' : 'methodEmptyHint')}</p>
    </div>` : ''}
  </div>`;
}

function renderAdviceBlock(domKey) {
  const list = review?.advice?.[domKey] || [];
  const notesBySource = review?.ai_side?.notesBySource || {};
  const fallbackNote = review?.ai_side?.note_to_ai || '';
  const hasNotes = domKey === 'A' && (Object.values(notesBySource).some(Boolean) || fallbackNote);
  if (!list.length && !hasNotes && !(domKey === 'H' && review?.experiments?.length)) return '';

  const titleKey = domKey === 'H' ? 'adviceTitleH' : domKey === 'A' ? 'adviceTitleA' : domKey === 'S' ? 'adviceTitleS' : 'adviceTitleI';
  return `<section class="advice-panel advice-${domKey}">
    <div class="form-label">${t(titleKey)}</div>
    ${list.map(a => `<div class="advice-item">${a.title ? `<h3>${a.source ? sourceBadges([a.source]) + ' ' : ''}${h(a.title)}</h3>` : ''}<p>${h(a.body)}</p></div>`).join('')}
    ${domKey === 'I' ? `<p class="doctor-note">${t('doctorNote')}</p>` : ''}
    ${domKey === 'A' && hasNotes ? (Object.keys(notesBySource).length
      ? Object.entries(notesBySource).filter(([, v]) => v).map(([src, text], idx) => `<div class="note-ai-box">
          <div class="note-ai-head">${sourceBadges([src])} <span>${t('noteAi')}</span> <button type="button" class="copy-btn" data-copy="${idx}">${t('copyPrompt')}</button></div>
          <p class="note-ai-body" data-copy-src="${idx}">${h(text)}</p>
        </div>`).join('')
      : `<div class="note-ai-box">
          <div class="note-ai-head"><span>${t('noteAi')}</span> <button type="button" class="copy-btn" data-copy="single">${t('copyPrompt')}</button></div>
          <p class="note-ai-body" data-copy-src="single">${h(fallbackNote)}</p>
        </div>`) : ''}
    ${domKey === 'H' ? (review.experiments || []).map(e => `<div class="exp-item"><div class="sub-label">${t('experiment')}</div><h3>${h(e.try)}</h3>${e.why ? `<p class="sub">${h(e.why)}</p>` : ''}${e.check ? `<p class="sub">${t('check')}：${h(e.check)}</p>` : ''}</div>`).join('') : ''}
  </section>`;
}

function coverage() {
  const c = review.meta.coverage || {};
  const bySource = review.meta.coverageBySource || {};
  const srcList = Object.keys(bySource);
  return `<details class="coverage"><summary>${t('coverage')}${review.meta.partial ? ' · ' + t('partial') : ''}</summary>
    ${review.scope ? `<p>${h(review.scope)}</p>` : ''}
    ${srcList.length > 1 ? srcList.map(s => {
      const sc = bySource[s];
      return `<p>${sourceBadges([s])} ${t('coverageLine', { read: sc.readSessions, included: sc.included })} (${t('readMessages', { read: sc.readMessages, total: sc.messages })})</p>`;
    }).join('') : `<p>${t('coverageLine', { read: c.readSessions || 0, included: c.included || 0 })}</p><p>${t('readMessages', { read: c.readMessages || 0, total: c.messages || 0 })}</p>`}
    ${c.clippedMessages ? `<p>${t('clipped', { n: c.clippedMessages })}</p>` : ''}
    ${c.capped ? `<p>${t('coverageCap', { total: c.total, included: c.included })}</p>` : ''}
    ${c.unreadable ? `<p>${t('unreadable', { n: c.unreadable })}</p>` : ''}
    ${review.meta.removedObservations ? `<p>${t('removed', { n: review.meta.removedObservations })}</p>` : ''}
    <p>${t('rangeActual')}：${date(review.meta.range?.since || 0)} — ${date(review.meta.range?.until || Date.now())}</p>
    <ul>${(c.sessions || []).filter(s => (review.meta.readSessionIds || []).includes(s.id)).map(s => `<li>${s.source ? sourceBadges([s.source]) + ' ' : ''}${h(s.project)} · ${date(s.first)} — ${date(s.last)}</li>`).join('')}</ul>
    ${(review.limitations || []).map(l => `<p>${h(l)}</p>`).join('')}
  </details>`;
}

function result() {
  if (!review) return '';
  if (review.format === 'markdown') {
    const srcs = reviewSources(review);
    const markdown = String(review.markdown || '');
    const privateStart = markdown.search(/^#{1,3} +(自我观察|写给你自己的信|健康与心理提示|Self[- ]observation|Health and wellbeing)/im);
    return `<button class="back" data-nav="history">${t('back')}</button>
    <section class="card cover">
      <div class="cover-top">${sourceBadges(srcs)}<span class="meta-date">${date(review.meta.createdAt)}</span></div>
      <h1>${h(review.title)}</h1>
      <div class="prelude">${h(privateStart < 0 ? markdown : markdown.slice(0, privateStart))}</div>
    </section>
    ${privateStart < 0 ? '' : selfOpened
      ? `<section class="card"><div class="prelude">${h(markdown.slice(privateStart))}</div><button type="button" id="hide-self">${t('back')}</button></section>`
      : `<button type="button" class="secondary" id="open-self">${t('selfOpen')}</button>`}
    <details class="panel compact">
      <summary>${t('more')}</summary>
      <div class="actions"><button class="text danger" id="delete-review">${t('delete')}</button></div>
      ${deleteConfirm ? `<div class="delete-confirm"><p>${t('deleteQuestion')}</p><div class="actions"><button class="secondary danger" id="confirm-delete">${t('confirmDelete')}</button><button class="text" id="cancel-delete">${t('cancel')}</button></div></div>` : ''}
    </details>`;
  }
  const groups = domainGroups();
  const srcs = reviewSources(review);
  const allCards = groups[domain] || [];
  const filteredCards = allCards.filter(cardMatchesFilter);

  return `<button class="back" data-nav="history">${t('back')}</button>
  <section class="card cover">
    <div class="cover-top">${sourceBadges(srcs)}${srcs.length > 1 ? `<span class="meta-synth">${t('synthesizedBy')} ${h(shortSource(review.meta.synthesizer))}</span>` : ''}${review.meta.rangeLabel ? `<span class="badge">${h(review.meta.rangeLabel)}</span>` : ''}<span class="meta-date">${date(review.meta.createdAt)}</span></div>
    <h1>${h(review.title)}</h1>
    ${review.prelude ? `<p class="prelude">${h(review.prelude)}</p>` : ''}
    ${review.meta.intention ? `<div class="meta-line">${h(review.meta.intention)}</div>` : ''}
    ${review.question ? `<p class="meta-line"><b>${t('question')}</b> · ${h(review.question)}</p>` : ''}
    ${coverage()}
  </section>
  <div class="domain-sticky">
    <div class="domain-tabs" role="tablist" aria-label="${t('cover')}">
      ${[['H', 'human'], ['A', 'ai'], ['S', 'society'], ['I', 'self']].map(([code, key]) =>
        `<button class="domain domain-${code}" role="tab" id="tab-${code}" aria-controls="domain-panel" aria-selected="${domain === code}" data-domain="${code}">
          <strong>${t(key)}</strong>
          <small>${groups[code].length}</small>
        </button>`
      ).join('')}
    </div>
    ${srcs.length > 1 ? `<div class="source-filter">
      <button class="filter-pill ${sourceFilter === 'all' ? 'active' : ''}" data-src-filter="all">${t('allSourcesFilter')}</button>
      ${srcs.map(s => `<button class="filter-pill ${sourceFilter === s ? 'active' : ''}" data-src-filter="${s}">${t('onlySource', { name: shortSource(s) })}</button>`).join('')}
    </div>` : ''}
  </div>
  <section role="tabpanel" id="domain-panel" aria-labelledby="tab-${domain}">
    ${domain === 'I' && !selfOpened ? `<div class="card self-gate">
      <h2>${t('selfGateTitle')}</h2>
      <p class="sub">${t('selfGateDesc')}</p>
      <div class="actions"><button type="button" class="secondary" id="open-self">${t('selfOpen')}</button></div>
    </div>` : `
      ${directionStrip(domain, filteredCards)}
      ${filteredCards.length ? filteredCards.map((m, i) => mirror(m, i, domain)).join('') : `<div class="card"><p class="sub">${allCards.length ? t('emptyFilter') : t('emptyDomain')}</p></div>`}
      ${domain !== 'I' && review.tooling?.[domain === 'H' ? 'human' : domain === 'A' ? 'ai' : 'society']
        ? `<details class="card"><summary>${t('tooling')}</summary>${mirror(review.tooling[domain === 'H' ? 'human' : domain === 'A' ? 'ai' : 'society'], 'tooling', domain)}</details>` : ''}
      ${renderAdviceBlock(domain)}
      ${review.chapterQuestions?.[domain] ? `<article class="card question"><div class="form-label">${t('question')}</div><p>${h(review.chapterQuestions[domain])}</p></article>` : ''}
      ${domain === 'I' ? `<div class="self-fold-row"><button type="button" class="text" id="hide-self">${t('selfHide')}</button></div>` : ''}
    `}
  </section>
  <details class="panel compact">
    <summary>${t('more')}</summary>
    <div class="actions"><button class="secondary" id="share">${t('export')}</button><button class="text danger" id="delete-review">${t('delete')}</button></div>
    ${deleteConfirm ? `<div class="delete-confirm"><p>${t('deleteQuestion')}</p><div class="actions"><button class="secondary danger" id="confirm-delete">${t('confirmDelete')}</button><button class="text" id="cancel-delete">${t('cancel')}</button></div></div>` : ''}
  </details>`;
}

function errorText(code) {
  if (code === 'agent-timeout') return t('errorTimeout');
  if (code === 'agent-authentication') return t('errorAuth');
  if (code === 'agent-model-unavailable') return t('errorModel');
  if (code === 'no-history') return t('errorNoHistory');
  if (code === 'no-verified-evidence') return t('errorEvidence');
  if (['invalid-agent-output', 'empty-agent-output'].includes(code)) return t('errorOutput');
  return t('errorGeneric');
}

function running() {
  const srcs = job.sources || [job.source];
  if (job.state === 'partial_failed') {
    return `<section class="panel error">
      <div class="eyebrow">${sourceBadges(srcs)}</div>
      <h1>${t('partialFailedTitle')}</h1>
      <p class="sub">${t('partialFailedDesc')}</p>
      <ul class="source-status-list">
        ${srcs.map(s => {
          const st = job.sourcesStatus?.[s] || {};
          const ok = st.state === 'completed' || (job.succeededSources || []).includes(s);
          return `<li class="${ok ? 'ok' : 'fail'}">${sourceBadges([s])} <span>${ok ? t('doneStage') : errorText(st.error)}</span></li>`;
        }).join('')}
      </ul>
      <div class="actions">
        <button class="primary" id="resolve-keep">${t('keepSucceeded')}</button>
        <button class="secondary" id="resolve-abort">${t('abortAndRetry')}</button>
      </div>
    </section>`;
  }

  const isJoint = job.mode === 'joint';
  const steps = isJoint
    ? ['stage1', 'synthesizing', 'organizing', ...(job.highlightsAndMaxims ? ['polishing'] : [])]
    : ['stage1', 'organizing', ...(job.highlightsAndMaxims ? ['polishing'] : [])];
  const currentStage = ['connecting', 'discovering', 'reviewing'].includes(job.stage) ? 'stage1' : job.stage;
  const idx = steps.indexOf(currentStage);

  return `<section class="panel running">
    <div class="pulse" aria-hidden="true"></div>
    <div class="eyebrow">${sourceBadges(srcs)}</div>
    <h1>${t('progressTitle')}</h1>
    <p>${t('progressIntro')}</p>
    <ul class="source-status-list">
      ${srcs.map(s => {
        const st = job.sourcesStatus?.[s] || {};
        const stageText = st.stage === 'done' ? t('doneStage')
          : st.stage === 'verified' ? t('verifiedStage')
            : st.stage === 'reviewing' ? `${t('reviewing')} (${st.readSessions || 0})`
              : st.stage === 'discovering' ? t('discovering') : t('connecting');
        return `<li>${sourceBadges([s])} <span>${h(stageText)}</span></li>`;
      }).join('')}
    </ul>
    <ol class="steps" aria-live="polite">
      ${steps.map((s, n) => `<li class="${n < idx ? 'done' : n === idx ? 'current' : ''}">${t(s)}</li>`).join('')}
    </ol>
    <button class="secondary" id="cancel-job">${t('cancelReview')}</button>
  </section>`;
}

function errorView() {
  const srcs = job?.sources || (job?.source ? [job.source] : selectedSources);
  return `<section class="panel error">
    <div class="eyebrow">${sourceBadges(srcs)}</div>
    <h1>${t(job?.state === 'cancelled' ? 'cancelled' : job?.state === 'interrupted' ? 'interrupted' : 'failed')}</h1>
    ${job?.state === 'failed' ? `<p>${errorText(job.error)}</p>` : ''}
    <div class="actions"><button class="primary" data-nav="home">${t('retry')}</button><button class="text" data-nav="history">${t('showRecords')}</button></div>
  </section>`;
}

function settingsView() {
  return `<div class="section-head"><h1>${t('settingsTitle')}</h1></div>
  <section class="panel"><h2>${t('appearance')}</h2>
    <label class="settings-row"><span>${t('language')}</span><select data-setting="language">${[['auto', t('follow')], ['zh', '简体中文'], ['en', 'English']].map(([v, k]) => `<option value="${v}" ${state.settings.language === v ? 'selected' : ''}>${k}</option>`).join('')}</select></label>
    <label class="settings-row"><span>${t('theme')}</span><select data-setting="theme">${[['auto', 'follow'], ['light', 'light'], ['dark', 'dark']].map(([v, k]) => `<option value="${v}" ${state.settings.theme === v ? 'selected' : ''}>${t(k)}</option>`).join('')}</select></label>
    <label class="settings-row"><span>${t('motion')}</span><input type="checkbox" data-setting="reduceMotion" ${state.settings.reduceMotion ? 'checked' : ''}></label>
  </section>
  <section class="panel"><h2>${t('choose')}</h2>
    ${state.agents.map(a => `<div class="settings-row"><span>${sourceName(a.id)}<small class="version"> · ${h(a.version)}</small></span><span class="badge">${t(a.available ? 'available' : 'unavailable')}</span></div>`).join('')}
  </section>
  <section class="panel"><h2>${t('data')}</h2><p class="sub">${t('dataNote')}</p><button class="text danger" id="clear">${t('clear')}</button>${deleteConfirm ? `<div class="delete-confirm"><p>${t('clearQuestion')}</p><div class="actions"><button class="secondary danger" id="confirm-clear">${t('confirmDelete')}</button><button class="text" id="cancel-delete">${t('cancel')}</button></div></div>` : ''}</section>
  <details class="panel"><summary>${t('about')}</summary><p class="muted-block">${t('aboutText')}</p><p class="muted-block">${t('aboutLimits')}</p><p class="version">${t('version')} · Apache-2.0 / CC BY 4.0</p></details>`;
}

const IGNORED_PROJECTS = new Set(['', '?', '未知项目', '未命名项目', 'unknown']);

function collectReviewProjects(r) {
  const projs = new Set();
  if (!r) return projs;
  if (r.meta?.project) projs.add(String(r.meta.project).trim());
  for (const p of (r.meta?.projects || [])) if (p) projs.add(String(p).trim());
  for (const p of (r.meta?.shareStats?.projects || [])) if (p) projs.add(String(p).trim());
  for (const s of (r.meta?.coverage?.sessions || [])) if (s?.project) projs.add(String(s.project).trim());
  const cards = [...(r.mirrors || []), ...(r.ai_side?.mirrors || []), ...(r.society || []), ...(r.self || [])];
  for (const c of cards) {
    for (const e of (c?.evidence || [])) if (e?.project) projs.add(String(e.project).trim());
  }
  return new Set([...projs].filter(p => p.length >= 2 && !IGNORED_PROJECTS.has(p)));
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

function sanitizeClientExport(s, r, shouldHideProjects = false, lang = 'zh') {
  if (typeof s !== 'string') return '';
  let out = withoutSourceNames(s, exportSourceNames(r));
  const cards = [...(r?.mirrors || []), ...(r?.ai_side?.mirrors || []), ...(r?.society || []), ...(r?.self || [])];
  for (const c of cards) {
    for (const e of (c?.evidence || [])) {
      if (typeof e?.quote === 'string' && e.quote.length >= 8) out = out.replaceAll(e.quote, '');
    }
  }
  out = out
    .replace(/\b(?:Bearer|Basic)\s+[A-Za-z0-9._+/=-]+/gi, '')
    .replace(/\b(?:sk|pk|ghp|gho|xox[abp])[-_][A-Za-z0-9_-]{10,}\b/g, '')
    .replace(/\b(?:api[_-]?key|access[_-]?token|password|secret)\s*["']?\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi, '')
    .replace(/\[(?:邮箱|电话|密钥|长串|项目|出处|密码|私密|token|key|secret)[^\]]*\]/gi, '')
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '')
    .replace(/(?<!\d)(?:\+?\d{1,4}[-.\s]?)?(?:\(?\d{2,4}\)?[-.\s]?)?\d{3,4}[-.\s]?\d{3,5}\b/g, '')
    .replace(/\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi, '')
    .replace(/\b[0-9a-f]{6,}\b/gi, '')
    .replace(/#\d+\b/g, '')
    .replace(/(?:[A-Za-z]:)?[\/\\~](?:[^\s\/\\:*?"<>|\r\n]+[\/\\])+[^\s\/\\:*?"<>|\r\n]*/g, '');

  if (shouldHideProjects) out = replaceProjectsSmoothly(out, collectReviewProjects(r), lang);
  return out.replace(/\s+/g, ' ').trim();
}

function privateExportCard(card) {
  return [card?.dimension, card?.domain, card?.code, card?.title].some(value => typeof value === 'string' &&
    (/^(?:I(?:[1-6](?:\.\d+)?)?(?:$|[^A-Z0-9])|inner(?:$|[^a-z])|self(?:[-_ ]?(?:observation|reflection))?(?:$|[^a-z]))/i.test(value.trim()) ||
      /自我观察|写给你自己的信|本心|健康与心理提示/.test(value)));
}


function publicExportCopy(r) {
  const cards = [...(r?.mirrors || []), ...(r?.ai_side?.mirrors || []), ...(r?.society || []), ...Object.values(r?.tooling || {})];
  const hasPrivate = cards.some(privateExportCard) || [r.self, r.inner, r.self_letter].some(group => Array.isArray(group) ? group.length : group);
  const publicSummary = r.meta?.schema === 'melete.novadesk.review@2' || r.meta?.generation?.stages === 2 || !hasPrivate;
  return publicSummary
    ? { title: r.share?.headline || r.title || '', lines: (r.share?.lines?.length ? r.share.lines : [r.prelude]).filter(Boolean) }
    : { title: t('export'), lines: cards.filter(card => card && !privateExportCard(card)).slice(0, 3).map(card => card.body || card.title).filter(Boolean) };
}

function exportAttributionCards(r) {
  return (r.ai_side?.mirrors || []).filter(card => /^A[1-5]/.test(card.dimension || '') && !privateExportCard(card))
    .flatMap(card => {
      const names = verifiedSourceLabels(card);
      return names.length ? [{ title: sanitizeClientExport(card.title, r, hideProjects, language), names }] : [];
    }).slice(0, 3);
}

function matchMethodsForReview(r, limit = 3) {
  if (!Array.isArray(methodsCatalog) || !methodsCatalog.length) return [];
  const mirrors = [...(r?.mirrors || []), ...(r?.ai_side?.mirrors || []), ...(r?.society || [])]
    .filter(m => m && !privateExportCard(m) && typeof m.dimension === 'string')
    .map(m => ({ code: (m.dimension.trim().match(/^[A-Z]\d+(?:\.\d+)?/) || [])[0] || '', title: String(m.title || '') }))
    .filter(m => m.code);
  const dirOf = c => String(c).split('.')[0];
  const scored = [];
  methodsCatalog.forEach((m, index) => {
    let best = 0;
    let hits = 0;
    for (const mir of mirrors) {
      let s = 0;
      for (const d of (m.dims || [])) {
        if (d === mir.code) s = Math.max(s, 2);
        else if (dirOf(d) === dirOf(mir.code)) s = Math.max(s, 1);
      }
      if (s > 0) hits += 1;
      if (s > best) best = s;
    }
    if (best > 0) scored.push({ m, index, score: best, hits });
  });
  const picks = [];
  const left = scored.slice();
  while (picks.length < limit && left.length) {
    const top = Math.max(...left.map(x => x.score));
    const pool = left.filter(x => x.score === top);
    const kinds = new Set(picks.map(p => p.m.kind));
    pool.sort((a, b) => (kinds.has(b.m.kind) ? 0 : 1) - (kinds.has(a.m.kind) ? 0 : 1) || b.hits - a.hits || a.index - b.index);
    picks.push(pool[0]);
    left.splice(left.indexOf(pool[0]), 1);
  }
  const chosen = picks.length ? picks.map(p => p.m) : ['workflow', 'skill', 'technique'].map(k => methodsCatalog.find(m => m.kind === k)).filter(Boolean);
  const code = String(language || 'zh').slice(0, 2);
  return chosen.slice(0, limit).map(m => {
    const txt = Object.assign({}, m.text?.en || {}, m.text?.[code] || {});
    return { id: m.id, kind: m.kind, title: txt.title || '', near: txt.near || txt.what || '', tryText: txt.try || '', sourceName: m.source?.name || '' };
  });
}

function buildNovaDeskShareFilename(r, stamp, index, ext = 'png') {
  const isZh = language === 'zh';
  const cleanTok = s => String(s || '').replace(/[^\p{L}\p{N}_.-]+/gu, '').replace(/\.+/g, '.').replace(/^[._-]+|[._-]+$/g, '').slice(0, 32);
  const rk = r?.meta?.rangeKind;
  const period = rk === 'year'
    ? String(r.meta.year || new Date().getFullYear()) + (isZh ? '年度' : '')
    : (Number(r?.meta?.days) > 0 ? (isZh ? '近' + r.meta.days + '天' : r.meta.days + 'd') : (isZh ? '全部' : 'all'));
  const parts = [isZh ? 'Melete复盘' : 'Melete', cleanTok(period), 'NovaDesk', cleanTok(stamp)];
  if (typeof index === 'number' && index > 0) parts.push(String(index).padStart(2, '0'));
  return parts.filter(Boolean).join('-') + '.' + ext;
}

function novadeskConcise(text, maxChars = 72) {
  const s = String(text || '').trim();
  if (!s) return '';
  const first = s.split(/(?<=[。！？!?.])\s*/).filter(Boolean)[0] || s;
  return first.length <= maxChars ? first : first.slice(0, maxChars - 1).trim() + '…';
}

function novadeskCoverNote(r, clean) {
  if (r?.shareCoverNote) return clean(r.shareCoverNote);
  const raw = clean(r?.prelude || r?.summary || '');
  if (!raw) return '';
  const auditRe = /现有记录|无法确认|未能访问|并行写入|覆盖|样本|抽样|局限|复核|cannot confirm|limited to|sampled|unverified/i;
  const kept = raw.split(/(?<=[。！？!?.])\s*/).filter(s => s && !auditRe.test(s));
  const joined = (kept.length ? kept.slice(0, 2) : raw.split(/(?<=[。！？!?.])\s*/).slice(0, 1)).join('');
  return joined.length > 130 ? joined.slice(0, 129).trim() + '…' : joined;
}

function novadeskGlossaryBlock(cards, clean, isZh) {
  const seen = new Set();
  const lines = [];
  for (const c of cards) {
    for (const g of (c.glossary || [])) {
      const term = clean(g?.term || '');
      const def = clean(g?.definition || '');
      if (!term || !def || seen.has(term)) continue;
      seen.add(term);
      lines.push(`${term} · ${def}`);
    }
  }
  return lines.length ? [{ kind: 'box', label: isZh ? '词注小笺' : 'Glossary notes', text: lines.slice(0, 6).join('\n') }] : [];
}

function buildNovaDeskSharePages(r) {
  const isZh = language === 'zh';
  const clean = s => sanitizeClientExport(s, r, hideProjects, language);
  const copy = publicExportCopy(r);
  const stats = r?.meta?.shareStats || r?.meta?.stats || {};
  const hCards = (r?.mirrors || []).filter(c => c && !privateExportCard(c) && !/^[AS]/.test(c.dimension || ''));
  const aCards = [...(r?.ai_side?.mirrors || []), ...(r?.mirrors || []).filter(c => c && !privateExportCard(c) && /^A/.test(c.dimension || ''))].filter(c => c && !privateExportCard(c));
  const sCards = [...(r?.society || []), ...(r?.mirrors || []).filter(c => c && !privateExportCard(c) && /^S/.test(c.dimension || ''))].filter(c => c && !privateExportCard(c));
  const rawSelf = Array.isArray(r?.self) ? r.self : (Array.isArray(r?.inner) ? r.inner : []);
  const iCards = includeSelfExport ? rawSelf : [];
  const methods = matchMethodsForReview(r, 3);
  const kindMap = isZh ? { workflow: '工作流', skill: 'Skill', technique: '技巧' } : { workflow: 'Workflow', skill: 'Skill', technique: 'Technique' };
  const cardLine = c => {
    const sl = clean(c.shareLine || '');
    const hl = clean(c.highlight || '');
    const b = clean(c.body || c.seen || '');
    return sl || (hl && hl.length >= 12 ? hl : novadeskConcise(b, isZh ? 68 : 130));
  };

  const pages = [];
  const statLines = [
    stats.activeDays ? `${stats.activeDays} ${isZh ? '天活跃' : 'active days'}` : '',
    (stats.sessions || stats.withUserInput) ? `${stats.sessions || stats.withUserInput} ${isZh ? '段对话' : 'sessions'}` : '',
    stats.toolCalls ? `${stats.toolCalls} ${isZh ? '次工具动手' : 'tool calls'}` : '',
    stats.longestStreak ? `${stats.longestStreak} ${isZh ? '天最长连续' : 'd streak'}` : '',
  ].filter(Boolean);
  const anchor = clean(r?.meta?.rhythmDetail?.anchor_moment || r?.meta?.rhythmDetail?.peak_window || '');
  const coverNote = novadeskCoverNote(r, clean) || (copy.lines[0] ? clean(copy.lines[0]) : '');
  pages.push({
    id: 'overview',
    title: isZh ? '简介' : 'Overview',
    sub: isZh ? '这一年的轮廓' : 'The shape of this period',
    headline: clean(copy.title),
    blocks: [
      ...(coverNote ? [{ kind: 'text', text: coverNote }] : []),
      ...(statLines.length ? [{ kind: 'meta', text: statLines.join(' · ') }] : []),
      ...(anchor ? [{ kind: 'meta', text: (isZh ? '时间锚点：' : 'Time anchor: ') + anchor }] : []),
      ...(r?.question && !rawSelf.length ? [{ kind: 'quote', text: clean(r.question) }] : []),
    ],
  });

  if (hCards.length || r?.advice?.H?.length || r?.chapterQuestions?.H) {
    pages.push({
      id: 'usage',
      title: isZh ? '你的用法' : 'How you use AI',
      sub: isZh ? '怎么和 AI 分工' : 'How work is divided',
      blocks: [
        ...hCards.map(c => ({ kind: 'card', title: clean(c.title), body: cardLine(c), dim: clean(c.dimension) })),
        ...(r?.advice?.H?.[0]?.body ? [{ kind: 'box', label: isZh ? '优化建议' : 'Advice', text: clean(r.advice.H[0].body) }] : []),
        ...novadeskGlossaryBlock(hCards, clean, isZh),
        ...(r?.chapterQuestions?.H ? [{ kind: 'quote', text: clean(r.chapterQuestions.H) }] : []),
      ],
    });
  }

  if (aCards.length || r?.ai_side?.note_to_ai || r?.advice?.A?.length || r?.chapterQuestions?.A) {
    pages.push({
      id: 'ai',
      title: isZh ? 'AI 的表现' : 'How AI performed',
      sub: isZh ? '它的长处与失手' : 'Strengths and slips',
      blocks: [
        ...aCards.map(c => ({
          kind: 'card',
          title: clean(c.title),
          body: cardLine(c),
          dim: clean(c.dimension),
          sources: showVerifiedSources ? verifiedSourceLabels(c) : [],
        })),
        ...(r?.ai_side?.note_to_ai ? [{ kind: 'box', label: isZh ? '可复制给 AI 的纠偏指令' : 'Steering note for AI', text: novadeskConcise(clean(r.ai_side.note_to_ai), isZh ? 96 : 180) }] : []),
        ...novadeskGlossaryBlock(aCards, clean, isZh),
        ...(r?.chapterQuestions?.A ? [{ kind: 'quote', text: clean(r.chapterQuestions.A) }] : []),
      ],
    });
  }

  if (sCards.length || r?.advice?.S?.length || r?.chapterQuestions?.S) {
    pages.push({
      id: 'society',
      title: isZh ? '社会互动' : 'Social interaction',
      sub: isZh ? '流向外界的回声' : 'Echoes sent outward',
      blocks: [
        ...sCards.map(c => ({ kind: 'card', title: clean(c.title), body: cardLine(c), dim: clean(c.dimension) })),
        ...(r?.advice?.S?.[0]?.body ? [{ kind: 'box', label: isZh ? '外部应对' : 'Working with others', text: clean(r.advice.S[0].body) }] : []),
        ...novadeskGlossaryBlock(sCards, clean, isZh),
        ...(r?.chapterQuestions?.S ? [{ kind: 'quote', text: clean(r.chapterQuestions.S) }] : []),
      ],
    });
  }

  if (includeSelfExport && (iCards.length || r?.advice?.I?.length || r?.chapterQuestions?.I)) {
    pages.push({
      id: 'self',
      title: isZh ? '自我观察' : 'Self-observation',
      sub: isZh ? '写给自己的信' : 'A letter to yourself',
      blocks: [
        ...iCards.map(c => ({ kind: 'card', title: clean(c.title), body: cardLine(c), dim: clean(c.dimension) })),
        ...novadeskGlossaryBlock(iCards, clean, isZh),
        ...(r?.chapterQuestions?.I ? [{ kind: 'quote', text: clean(r.chapterQuestions.I) }] : []),
        { kind: 'note', text: isZh ? '私密自省页 · 外发前请自行决定是否上传。AI 的判断并不准确，涉及健康与心理请以专业医生诊断为准。' : 'Private page · Decide before sharing. AI observations are not medical advice.' },
      ],
    });
  }

  if (methods.length) {
    pages.push({
      id: 'newworld',
      title: isZh ? '你的新世界' : 'Your New World',
      sub: isZh ? '照完镜子，下一步试什么' : 'Skills & workflows to try next',
      blocks: methods.map(m => ({
        kind: 'card',
        dim: `${kindMap[m.kind] || m.kind}${m.sourceName ? ' · ' + m.sourceName : ''}`,
        title: m.title,
        body: [m.near, m.tryText ? (isZh ? '怎么试：' : 'How to try: ') + m.tryText : ''].filter(Boolean).join('\n'),
      })),
    });
  }

  return { pages, hasSelfAvailable: rawSelf.length > 0 };
}

function exportView() {
  const isZh = language === 'zh';
  const { pages, hasSelfAvailable } = buildNovaDeskSharePages(review);
  const current = pages.find(p => p.id === exportPageId) || pages[0];
  exportPageId = current.id;
  const pageIdx = pages.findIndex(p => p.id === current.id) + 1;
  return `<button class="back" id="back-result">${t('back')}</button>
  <div class="hero"><h1>${t('exportTitle')}</h1></div>
  <section class="panel">
    <p class="privacy-note">${t('exportNote')}</p>
    <div style="position:sticky;top:0;z-index:5;background:var(--paper);display:flex;flex-wrap:wrap;justify-content:center;gap:6px;margin:-4px 0 10px;padding:8px 0;border-bottom:1px solid var(--line)">
      ${pages.map((p, i) => `<button type="button" class="${p.id === current.id ? 'primary' : 'secondary'}" style="padding:4px 9px;font-size:12px;border-radius:999px" data-export-page="${h(p.id)}">${String(i + 1).padStart(2, '0')} ${h(p.title)}</button>`).join('')}
    </div>
    <div class="export-preview">
      <div class="eyebrow">MELETE · ${String(pageIdx).padStart(2, '0')} / ${String(pages.length).padStart(2, '0')}</div>
      <h2>${h(current.headline || current.title)}</h2>
      <p class="version" style="margin-top:-4px">${h(current.sub)}</p>
      ${current.blocks.map(b => {
        if (b.kind === 'card') return `<div style="margin:8px 0;padding:8px 10px;border-radius:8px;border:1px solid var(--line)"><div class="version">${h(b.dim || '')}</div><strong>${h(b.title)}</strong><p style="margin:4px 0 0">${h(b.body)}</p>${b.sources?.length ? `<div class="version">${h(b.sources.join(' / '))}</div>` : ''}</div>`;
        if (b.kind === 'box') return `<div style="margin:8px 0;padding:8px 10px;border-radius:8px;border:1px dashed var(--line)"><div class="version">${h(b.label)}</div><p style="margin:4px 0 0;white-space:pre-line">${h(b.text)}</p></div>`;
        return `<p>${h(b.text || '')}</p>`;
      }).join('')}
      <p class="version">${h(sourceExportNote(isZh, showVerifiedSources))}</p>
      <p class="version">${date(review.meta.createdAt)} · Melete</p>
    </div>
    <details style="margin:12px 0;padding:8px 10px;border:1px solid var(--line);border-radius:10px">
      <summary style="cursor:pointer;font-size:12.5px;font-weight:600;color:var(--muted)">${isZh ? '⚙ 高级选项' : '⚙ Advanced options'}</summary>
      <div class="adv-toggle-row" style="margin:10px 0 2px;flex-direction:column;align-items:flex-start;gap:8px">
        <label class="toggle-wrap"><input type="checkbox" id="opt-hide-projects" ${hideProjects ? 'checked' : ''}><span>${t('hideProjectsToggle')}</span></label>
        <label class="toggle-wrap"><input type="checkbox" id="opt-show-sources" ${showVerifiedSources ? 'checked' : ''}><span>${isZh ? '显示已核实来源' : 'Show verified sources'}</span></label>
        ${hasSelfAvailable ? `<label class="toggle-wrap"><input type="checkbox" id="opt-include-self" ${includeSelfExport ? 'checked' : ''}><span>${isZh ? '包含「自我观察」页（默认输出，外发时可自行不选）' : 'Include Self-observation page (on by default)'}</span></label>` : ''}
      </div>
    </details>
    <div class="actions"><button class="primary" id="html">${t('html')}</button><button class="secondary" id="png">${isZh ? `保存全部 ${pages.length} 张 PNG` : `Save all ${pages.length} PNGs`}</button></div>
    <button class="text" id="open-exports">${t('openExports')}</button>
  </section>`;
}

function render() {
  applySettings();
  nav();
  $('#main').innerHTML = view === 'home' ? home()
    : view === 'history' ? historyView()
      : view === 'settings' ? settingsView()
        : view === 'result' ? result()
          : view === 'running' ? running()
            : view === 'export' ? exportView()
              : errorView();
  bind();
}

function bind() {
  $$('[data-nav]').forEach(b => (b.onclick = () => go(b.dataset.nav)));
  $$('[data-review]').forEach(b => (b.onclick = () => openReview(b.dataset.review)));
  $$('[data-agent]').forEach(b => (b.onclick = () => {
    const id = b.dataset.agent;
    if (selectedSources.includes(id)) selectedSources = selectedSources.filter(x => x !== id);
    else selectedSources = [...selectedSources, id];
    if (selectedSources.length && !selectedSources.includes(synthesizer)) synthesizer = selectedSources[0];
    render();
  }));
  $('#synthesizer')?.addEventListener('change', e => { synthesizer = e.target.value; });
  $('#range')?.addEventListener('change', e => { rangeKey = e.target.value; render(); });
  $('#opt-show-sources')?.addEventListener('change', e => { showVerifiedSources = e.target.checked; render(); });
  $('#opt-hide-projects')?.addEventListener('change', e => { hideProjects = e.target.checked; render(); });
  $('#intention')?.addEventListener('input', e => { formIntention = e.target.value; });
  $('#date-from')?.addEventListener('change', e => (dates.from = e.target.value));
  $('#date-to')?.addEventListener('change', e => (dates.to = e.target.value));
  $('#opt-hl')?.addEventListener('change', async e => {
    state.settings = await api('settings', { method: 'POST', body: { highlightsAndMaxims: e.target.checked } });
  });
  $('#opt-iso')?.addEventListener('change', async e => {
    state.settings = await api('settings', { method: 'POST', body: { isolateSelfObservation: e.target.checked } });
  });
  if ($('#btn-hl-info')) $('#btn-hl-info').onclick = () => { showHighlightsInfo = !showHighlightsInfo; render(); };
  if ($('#start')) $('#start').onclick = start;

  $$('[data-hist-filter]').forEach(b => (b.onclick = () => { historyFilter = b.dataset.histFilter; render(); }));
  $$('[data-src-filter]').forEach(b => (b.onclick = () => { sourceFilter = b.dataset.srcFilter; activeMethodDir = null; pinnedMethodDir = null; render(); }));
  $$('[data-domain]').forEach(b => {
    b.onclick = () => { if (domain !== b.dataset.domain) selfOpened = false; domain = b.dataset.domain; activeMethodDir = null; pinnedMethodDir = null; openGlossaryKey = null; render(); };
    b.onkeydown = e => {
      if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
      e.preventDefault();
      const ds = ['H', 'A', 'S', 'I'];
      selfOpened = false;
      domain = ds[(ds.indexOf(domain) + (e.key === 'ArrowRight' ? 1 : 3)) % 4];
      activeMethodDir = null;
      pinnedMethodDir = null;
      render();
      $('#tab-' + domain).focus();
    };
  });

  if ($('#open-self')) $('#open-self').onclick = () => { selfOpened = true; render(); };
  if ($('#hide-self')) $('#hide-self').onclick = () => { selfOpened = false; render(); };

  $$('[data-dir-btn]').forEach(b => {
    const d = b.dataset.dirBtn;
    const isLit = b.dataset.lit === '1';
    b.onmouseenter = () => {
      clearTimeout(hoverTimer);
      hoverTimer = setTimeout(() => {
        if (!pinnedMethodDir && activeMethodDir !== d) { activeMethodDir = d; render(); }
      }, 180);
    };
    b.onmouseleave = () => { clearTimeout(hoverTimer); };
    b.onclick = () => {
      if (isLit) {
        const target = $(`#card-${domain}-${d}`);
        if (target) { target.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
        pinnedMethodDir = d;
        activeMethodDir = d;
        render();
      } else {
        pinnedMethodDir = pinnedMethodDir === d ? null : d;
        activeMethodDir = pinnedMethodDir;
        render();
      }
    };
  });
  if ($('#close-method')) $('#close-method').onclick = () => { pinnedMethodDir = null; activeMethodDir = null; render(); };

  $$('[data-term]').forEach(b => (b.onclick = () => {
    const key = b.dataset.term;
    openGlossaryKey = openGlossaryKey === key ? null : key;
    render();
  }));

  $$('[data-copy]').forEach(b => (b.onclick = async () => {
    const srcEl = $(`[data-copy-src="${b.dataset.copy}"]`);
    if (!srcEl) return;
    try { await navigator.clipboard.writeText(srcEl.textContent); toast(t('copied')); } catch {}
  }));

  $$('[data-context]').forEach(b => (b.onclick = async () => {
    const [domKey, idx, n] = b.dataset.context.split(':');
    const box = $(`#ctx-${domKey}-${idx}-${n}`);
    if (!box.hidden) { box.hidden = true; return; }
    box.hidden = false;
    box.textContent = '…';
    try {
      const card = idx === 'tooling'
        ? review.tooling[domKey === 'H' ? 'human' : domKey === 'A' ? 'ai' : 'society']
        : domainGroups()[domKey].filter(cardMatchesFilter)[Number(idx)];
      const ev = card.evidence[Number(n)];
      const data = await api('context', {
        method: 'POST',
        body: { id: review.meta.id, source: ev.source, sessionId: ev.sessionId, seq: ev.seq },
      });
      box.innerHTML = data.items?.length
        ? data.items.map(it => `<p><b>${h(it.who)} · ${dt(it.time)}</b>${h(it.text)}</p>`).join('')
        : h(t('contextMissing'));
    } catch {
      box.textContent = t('contextMissing');
    }
  }));

  if ($('#cancel-job')) $('#cancel-job').onclick = async () => { await api('cancel', { method: 'POST', body: { id: job.id } }); };
  if ($('#resolve-keep')) $('#resolve-keep').onclick = async () => {
    job = await api('job/resolve', { method: 'POST', body: { id: job.id, action: 'continue_single' } });
    if (job.state === 'completed') {
      state.reviews = (await api('state')).reviews;
      await openReview(job.reviewId);
    } else render();
  };
  if ($('#resolve-abort')) $('#resolve-abort').onclick = async () => {
    job = await api('job/resolve', { method: 'POST', body: { id: job.id, action: 'abort' } });
    view = 'error';
    render();
  };

  if ($('#share')) $('#share').onclick = () => go('export');
  if ($('#back-result')) $('#back-result').onclick = () => go('result');
  if ($('#delete-review')) $('#delete-review').onclick = () => { deleteConfirm = true; render(); $('#main details:last-child').open = true; };
  if ($('#cancel-delete')) $('#cancel-delete').onclick = () => { deleteConfirm = false; render(); };
  if ($('#confirm-delete')) $('#confirm-delete').onclick = async () => {
    await api('review?id=' + review.meta.id, { method: 'DELETE' });
    state.reviews = state.reviews.filter(r => r.id !== review.meta.id);
    review = null;
    toast(t('deleted'));
    go('history');
  };
  $$('[data-setting]').forEach(el => (el.onchange = async () => {
    state.settings = await api('settings', { method: 'POST', body: { [el.dataset.setting]: el.type === 'checkbox' ? el.checked : el.value } });
    render();
  }));
  if ($('#clear')) $('#clear').onclick = () => { deleteConfirm = true; render(); };
  if ($('#confirm-clear')) $('#confirm-clear').onclick = async () => {
    await api('data/clear', { method: 'POST', body: { confirm: 'DELETE_MELETE_NOVADESK' } });
    state.reviews = [];
    review = null;
    deleteConfirm = false;
    toast(t('deleted'));
    render();
  };
  if ($('#open-exports')) $('#open-exports').onclick = async () => {
    try { await api('exports/open', { method: 'POST', body: {} }); } catch { toast(t('errorConnection')); }
  };
  if ($('#html')) $('#html').onclick = async () => {
    try { await api(`export?id=${review.meta.id}&hideProjects=${hideProjects ? '1' : '0'}&showVerifiedSources=${showVerifiedSources ? '1' : '0'}`); toast(t('htmlDone')); } catch { toast(t('errorConnection')); }
  };
  if ($('#png')) $('#png').onclick = saveImage;
  $$('[data-export-page]').forEach(btn => (btn.onclick = () => {
    exportPageId = btn.dataset.exportPage;
    render();
  }));
  if ($('#opt-include-self')) $('#opt-include-self').onchange = e => {
    includeSelfExport = e.target.checked;
    if (!includeSelfExport && exportPageId === 'self') exportPageId = 'overview';
    render();
  };
}

async function openReview(id) {
  try {
    review = await api('review?id=' + id);
    domain = 'H';
    sourceFilter = 'all';
    selfOpened = false;
    showVerifiedSources = false;
    includeSelfExport = true;
    exportPageId = 'overview';
    activeMethodDir = null;
    pinnedMethodDir = null;
    go('result');
  } catch {
    toast(t('errorConnection'));
  }
}

async function start() {
  if (busy) return;
  const availSelected = selectedSources.filter(id => state.agents.some(a => a.id === id && a.available));
  if (!availSelected.length) return;
  busy = true;
  try {
    let rangePayload;
    let settingsPatch;
    if (rangeKey.startsWith('year:')) {
      const year = Number(rangeKey.slice(5)) || defaultAnnualYear();
      rangePayload = { rangeKind: 'year', year };
      settingsPatch = { rangeKind: 'year', year };
    } else if (rangeKey.startsWith('days:')) {
      const n = Number(rangeKey.slice(5)) || 30;
      rangePayload = { rangeKind: 'days', days: n };
      settingsPatch = { rangeKind: 'days', days: n };
    } else if (rangeKey === 'all') {
      rangePayload = { rangeKind: 'all', since: 0, until: Date.now() };
      settingsPatch = { rangeKind: 'all', days: 0 };
    } else {
      const since = new Date(dates.from + 'T00:00:00').getTime();
      const until = new Date(dates.to + 'T23:59:59.999').getTime();
      if (!Number.isFinite(since) || !Number.isFinite(until) || since > until) {
        toast(language === 'en' ? 'Choose a valid date range.' : '请选择有效的起止日期。');
        return;
      }
      rangePayload = { rangeKind: 'custom', since, until };
      settingsPatch = {};
    }
    const lead = availSelected.includes(synthesizer) ? synthesizer : availSelected[0];
    state.settings = await api('settings', {
      method: 'POST',
      body: {
        agents: availSelected,
        synthesizer: lead,
        ...settingsPatch,
      },
    });
    job = await api('jobs', {
      method: 'POST',
      body: {
        sources: availSelected,
        synthesizer: lead,
        highlightsAndMaxims: state.settings.highlightsAndMaxims !== false,
        isolateSelfObservation: !!state.settings.isolateSelfObservation,
        ...rangePayload,
        intention: formIntention,
        language,
      },
    });
    go('running');
    poll();
  } catch {
    toast(t('errorConnection'));
  } finally {
    busy = false;
    if (view === 'home') render();
  }
}

async function poll() {
  clearTimeout(pollTimer);
  if (!job?.id) return;
  try {
    job = await api('job?id=' + job.id);
    if (job.state === 'running') {
      if (view === 'running') render();
      pollTimer = setTimeout(poll, 1400);
    } else if (job.state === 'partial_failed') {
      view = 'running';
      render();
    } else if (job.state === 'completed') {
      state.reviews = (await api('state')).reviews;
      await openReview(job.reviewId);
    } else {
      view = 'error';
      render();
    }
  } catch {
    pollTimer = setTimeout(poll, 3000);
  }
}

async function saveImage() {
  const b = $('#png');
  b.disabled = true;
  try {
    const isDark = document.documentElement.dataset.theme === 'dark';
    const pal = isDark
      ? { bg: '#161819', card: '#1f2326', panel: '#262b2f', line: 'rgba(255,255,255,0.12)', eyebrow: '#7ca395', title: '#eceae4', body: '#b8c3bd', foot: '#8d938c' }
      : { bg: '#f4f3ef', card: '#fffefa', panel: '#f7f5ef', line: 'rgba(41,45,41,0.14)', eyebrow: '#526b62', title: '#292d29', body: '#526b62', foot: '#73796f' };
    const { pages } = buildNovaDeskSharePages(review);
    const now = new Date();
    const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}-${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}`;
    const isZh = language === 'zh';

    for (let pi = 0; pi < pages.length; pi++) {
      const page = pages[pi];
      b.textContent = isZh ? `正在保存 ${pi + 1}/${pages.length}…` : `Saving ${pi + 1}/${pages.length}…`;
      const c = document.createElement('canvas');
      c.width = 1080;
      const x = c.getContext('2d');
      let y = 250;
      const drawItems = [];
      function wrap(s, size, color, gap, bold = false, maxW = 820, leftX = 125) {
        if (!s) return;
        x.font = `${bold ? '600 ' : ''}${size}px sans-serif`;
        for (const para of String(s).split('\n')) {
          let line = '';
          for (const ch of para) {
            if (line && x.measureText(line + ch).width > maxW) {
              drawItems.push({ line, size, color, y, bold, leftX });
              y += gap;
              line = ch;
            } else line += ch;
          }
          if (line) {
            drawItems.push({ line, size, color, y, bold, leftX });
            y += gap;
          }
        }
      }

      wrap(page.headline || page.title, 48, pal.title, 66, true);
      if (page.sub) wrap(page.sub, 28, pal.eyebrow, 44);
      y += 28;
      for (const blk of page.blocks) {
        if (blk.kind === 'card') {
          if (blk.dim) wrap('● ' + blk.dim, 26, pal.eyebrow, 40, true);
          if (blk.title) wrap(blk.title.slice(0, 140), 42, pal.title, 58, true);
          if (blk.body) wrap(blk.body.slice(0, 280), 33, pal.body, 50);
          if (blk.sources?.length) wrap(blk.sources.join(' / '), 24, pal.eyebrow, 38);
          y += 30;
        } else if (blk.kind === 'box') {
          wrap(blk.label, 26, pal.eyebrow, 40, true);
          wrap((blk.text || '').slice(0, 320), 30, pal.title, 46);
          y += 28;
        } else if (blk.kind === 'quote') {
          y += 14;
          wrap('“ ' + (blk.text || '').slice(0, 180) + ' ”', 36, pal.title, 54, true);
          y += 22;
        } else {
          wrap((blk.text || '').slice(0, 240), 32, blk.kind === 'note' ? pal.foot : pal.body, 48);
          y += 18;
        }
      }
      wrap(sourceExportNote(isZh, showVerifiedSources), 22, pal.foot, 34);
      const footerY = Math.max(1210, y + 48);
      c.height = footerY + 140;
      x.fillStyle = pal.bg;
      x.fillRect(0, 0, c.width, c.height);
      x.fillStyle = pal.card;
      x.beginPath();
      x.roundRect(70, 70, 940, c.height - 140, 30);
      x.fill();
      x.fillStyle = pal.eyebrow;
      x.font = '600 26px sans-serif';
      x.fillText('MELETE', 125, 148);
      const pageLabel = `${String(pi + 1).padStart(2, '0')} / ${String(pages.length).padStart(2, '0')}`;
      x.fillText(pageLabel, 955 - x.measureText(pageLabel).width, 148);
      for (const item of drawItems) {
        x.font = `${item.bold ? '600 ' : ''}${item.size}px sans-serif`;
        x.fillStyle = item.color;
        x.fillText(item.line, item.leftX, item.y);
      }
      x.font = '24px sans-serif';
      x.fillStyle = pal.foot;
      x.fillText(`${date(review.meta.createdAt)} · Melete · ${pageLabel}`, 125, footerY);
      const png = c.toDataURL('image/png').split(',')[1];
      const filename = buildNovaDeskShareFilename(review, stamp, pi + 1, 'png');
      await api('export/png', { method: 'POST', body: { id: review.meta.id, png, filename } });
    }
    toast(isZh ? `已保存 ${pages.length} 张图片到本机导出目录` : `Saved ${pages.length} images to local exports folder`);
  } catch {
    toast(t('errorConnection'));
  } finally {
    b.disabled = false;
    render();
  }
}

async function boot() {
  if (!token) {
    $('#main').innerHTML = '<section class="panel error"><h1>Melete</h1><p>请从 NovaDesk 中重新打开 Melete。<br>Open Melete from NovaDesk to connect securely.</p></section>';
    return;
  }
  try {
    state = await api('state');
    try { const mRes = await api('methods'); methodsCatalog = Array.isArray(mRes?.methods) ? mRes.methods : []; } catch { methodsCatalog = []; }
    const avail = state.agents.filter(a => a.available).map(a => a.id);
    const saved = Array.isArray(state.settings.agents) ? state.settings.agents : [state.settings.agent || 'dsh'];
    selectedSources = saved.filter(id => avail.includes(id));
    if (!selectedSources.length && avail.length) selectedSources = [avail[0]];
    synthesizer = selectedSources.includes(state.settings.synthesizer) ? state.settings.synthesizer : (selectedSources[0] || 'dsh');
    if (state.settings.rangeKind === 'all' || state.settings.days === 0) rangeKey = 'all';
    else if (state.settings.rangeKind === 'days') rangeKey = 'days:' + (state.settings.days ?? 30);
    else rangeKey = 'year:' + (state.settings.year || defaultAnnualYear());
    job = state.job;
    if (job && (job.state === 'running' || job.state === 'partial_failed')) {
      view = 'running';
      render();
      if (job.state === 'running') poll();
    } else render();
  } catch {
    $('#main').innerHTML = '<section class="panel error"><h1>Melete</h1><p>' + h(t('errorConnection')) + '</p></section>';
  }
}

$('.brand').onclick = e => { e.preventDefault(); go('home'); };
boot();
