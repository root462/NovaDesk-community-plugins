const params = new URLSearchParams(location.search);
const chinese = (params.get('lang') ?? navigator.language).toLowerCase().startsWith('zh');
const theme = params.get('theme');
if (theme === 'dark' || theme === 'light') document.documentElement.dataset.theme = theme;
document.documentElement.lang = chinese ? 'zh-CN' : 'en';

const words = chinese ? {
  title: 'Antigravity 用量', subtitle: '查看本机 Antigravity CLI 当前账号的订阅额度。',
  refresh: '刷新用量', loading: '正在查询…', empty: '官方 CLI 暂未返回可显示的额度。',
  initial: '点击「刷新用量」读取当前额度。', updated: '上次查询', reset: '重置时间', noReset: '暂无重置时间',
  inTime: (value) => `约 ${value}后`, underMinute: '不到 1 分钟后', resetDue: '已到预计重置时间',
  weekly: '每周额度', '5h': '5 小时额度', remaining: (value) => `剩余 ${value}`,
  errors: {
    missing_cli: '找不到 Antigravity CLI。请先安装官方 CLI，重新打开 NovaDesk 后再试。',
    old_cli: '请将官方 Antigravity CLI 更新到 1.5.22 或更高版本。',
    unknown_version: '无法确认 Antigravity CLI 版本。请运行 agy --version 检查安装。',
    sign_in: '请先在官方 Antigravity CLI 登录 Google 账号。',
    api_key: '该命令不提供 Gemini API 密钥用量。请到 Google AI Studio 查询。',
    access_denied: 'Antigravity 拒绝了此账号的查询，请在官方客户端查看详细状态。',
    network: '官方 CLI 查询时连接中断，请稍后重试。',
    service_unavailable: 'Google 的额度查询服务暂不可用，请稍后重试。',
    rate_limited: 'Google 限制了本次额度查询，请稍后再试。',
    timeout: '查询超时，请稍后再试。',
    bad_output: '无法识别 CLI 返回的额度，请在终端运行 agy usage 确认当前状态。',
    cli_failed: '查询失败。请在终端运行 agy usage 查看官方提示。',
    too_soon: '请稍候几秒再刷新。',
    connection: '无法连接本机用量服务，请重新打开插件页面。',
  },
} : {
  title: 'Antigravity Quota', subtitle: 'Subscription quota for the account active in your local Antigravity CLI.',
  refresh: 'Refresh quota', loading: 'Checking quota…', empty: 'The official CLI returned no quota to display.',
  initial: 'Select Refresh quota to read your current limits.', updated: 'Last checked', reset: 'Resets', noReset: 'Reset time unavailable',
  inTime: (value) => `in about ${value}`, underMinute: 'in less than 1 minute', resetDue: 'Expected reset time reached',
  weekly: 'Weekly limit', '5h': '5-hour limit', remaining: (value) => `${value} remaining`,
  errors: {
    missing_cli: 'Install the official Antigravity CLI, then reopen NovaDesk.',
    old_cli: 'Update the official Antigravity CLI to 1.5.22 or later.',
    unknown_version: 'Could not identify the CLI version. Run agy --version to check the installation.',
    sign_in: 'Sign in with Google in the official Antigravity CLI first.',
    api_key: 'To see Gemini API key usage, open Google AI Studio.',
    access_denied: 'Antigravity declined this account’s query. Open the official client for details.',
    network: 'The official CLI connection dropped during the quota check. Try again shortly.',
    service_unavailable: 'Google’s quota service is temporarily unavailable. Try again shortly.',
    rate_limited: 'Google rate-limited the quota check. Try again later.',
    timeout: 'The quota check timed out. Try again shortly.',
    bad_output: 'The quota format was unexpected. Run agy usage in a terminal to check your account.',
    cli_failed: 'The quota check failed. Run agy usage in a terminal for details.',
    too_soon: 'Wait a few seconds before refreshing.',
    connection: 'Could not reach the local quota service. Reopen this plugin page.',
  },
};

const byId = (id) => document.getElementById(id);
const refresh = byId('refresh');
const status = byId('status');
const groups = byId('groups');
let lastReading = '';
const token = document.querySelector('meta[name="quota-token"]').content;
const date = new Intl.DateTimeFormat(document.documentElement.lang, { dateStyle: 'medium', timeStyle: 'short' });
const number = new Intl.NumberFormat(document.documentElement.lang, { maximumFractionDigits: 2 });
const [dayUnit, hourUnit, minuteUnit] = ['day', 'hour', 'minute'].map((unit) =>
  new Intl.NumberFormat(document.documentElement.lang, { style: 'unit', unit, unitDisplay: 'long' }),
);
const minuteMs = 60_000;
document.title = words.title;
byId('title').textContent = words.title;
byId('subtitle').textContent = words.subtitle;
refresh.textContent = words.refresh;
status.textContent = words.initial;
if (!chinese) {
  // Fixed help text. Values from the CLI are always inserted as text.
  byId('help-guide').innerHTML = 'Run <code>agy</code> in a terminal to sign in with Google. To switch accounts, use <code>/logout</code> and <code>/login</code> in the CLI, then refresh.';
}

function element(tag, className, text = '') {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function timeUntilReset(remainingMs) {
  if (remainingMs <= 0) return words.resetDue;
  const minutes = Math.floor(remainingMs / minuteMs);
  if (!minutes) return words.underMinute;
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);

  if (days) {
    const remainder = hours % 24;
    return words.inTime(remainder ? `${dayUnit.format(days)} ${hourUnit.format(remainder)}` : dayUnit.format(days));
  }
  if (hours) {
    const remainder = minutes % 60;
    return words.inTime(remainder ? `${hourUnit.format(hours)} ${minuteUnit.format(remainder)}` : hourUnit.format(hours));
  }
  return words.inTime(minuteUnit.format(minutes));
}

function resetLine(resetAt) {
  if (!resetAt) return element('div', 'reset', words.noReset);
  const line = element('div', 'reset', `${words.reset} · `);
  const time = element('time', '', date.format(new Date(resetAt)));
  time.dateTime = resetAt;
  const countdown = element('span', 'countdown');
  countdown.dataset.resetAt = resetAt;
  line.append(time, countdown);
  return line;
}

function updateCountdowns() {
  const now = Date.now();
  for (const countdown of groups.querySelectorAll('.countdown')) {
    const text = ` · ${timeUntilReset(Date.parse(countdown.dataset.resetAt) - now)}`;
    if (countdown.textContent !== text) countdown.textContent = text;
  }
}

function quotaCard(group) {
  const card = element('article', 'quota-card');
  card.append(element('h2', '', chinese && group.name === 'Gemini Models' ? 'Gemini 模型' : group.name));
  for (const window of group.windows) {
    const title = Object.hasOwn(words, window.window) && ['weekly', '5h'].includes(window.window)
      ? words[window.window] : window.name;
    const value = window.percent === null ? number.format(window.count) : `${number.format(window.percent)}%`;
    const row = element('div', 'window');
    const description = element('div', 'window-label');
    description.append(element('span', '', title), element('span', 'remaining', words.remaining(value)));
    row.append(description);
    if (window.percent !== null) {
      const bar = document.createElement('progress');
      bar.max = 100;
      bar.value = window.percent;
      bar.setAttribute('aria-label', `${title} · ${words.remaining(value)}`);
      row.append(bar);
    }
    row.append(resetLine(window.resetAt));
    card.append(row);
  }
  return card;
}

function reportError(code) {
  if (!['network', 'service_unavailable', 'rate_limited', 'timeout', 'too_soon', 'connection'].includes(code)) {
    groups.replaceChildren();
    groups.hidden = true;
    lastReading = '';
  }
  status.dataset.error = '';
  const message = words.errors[code] || words.errors.cli_failed;
  status.textContent = lastReading ? `${message} · ${lastReading}` : message;
}

refresh.addEventListener('click', async () => {
  refresh.disabled = true;
  delete status.dataset.error;
  status.textContent = lastReading ? `${words.loading} · ${lastReading}` : words.loading;
  try {
    const response = await fetch('refresh', {
      method: 'POST', headers: { 'X-Quota-Token': token },
    });
    const result = await response.json();
    if (!response.ok) return reportError(result.error);
    groups.replaceChildren(...result.groups.map(quotaCard));
    updateCountdowns();
    groups.hidden = !result.groups.length;
    lastReading = groups.hidden ? '' : `${words.updated} · ${date.format(new Date(result.checkedAt))}`;
    status.textContent = lastReading || words.empty;
  } catch {
    reportError('connection');
  } finally {
    refresh.disabled = false;
  }
});

setInterval(updateCountdowns, 30_000);
