(function () {
  var STRINGS = {
    zh: {
      managed: '本地托管', external: '连接已运行的 Splash',
      modeHint: '本地托管：插件按需启动 Splash，空闲后退出。连接已运行的服务：插件只转发请求，不启动或停止它。',
      context: '上下文上限（token）', contextHint: '默认 262144（256K），不会超过模型自身的窗口。',
      modelsDir: '模型目录', modelsDirHint: '留空使用 Splash 默认安装目录；源码安装填仓库的 install/models/。',
      idle: '空闲多久后退出（分钟）', startup: '启动最长等待（分钟）',
      command: 'Splash 可执行文件', commandHint: '应用找不到 splash 时填绝对路径，例如 /opt/homebrew/bin/splash。',
      args: '额外 serve 参数', argsHint: '每行一个参数，例如 --max-memory=28G。不要填模型、端口、上下文等插件管理的参数。',
      baseURL: 'API 基地址（含 /v1）', model: '模型 ID', vision: '模型支持图片输入',
      externalHint: '上下文和图片能力要与服务实际配置一致。服务启用了鉴权时，在 NovaDesk 登录 splash 时填写密钥。',
      save: '保存', saving: '保存中…',
      saved: '已保存。如果没有生效，关闭再开启插件。',
      savedMode: '已保存。切换了连接方式，请关闭再开启插件，然后重新登录 splash。',
      failed: '保存失败：',
      'error.context': '需要不小于 1024 的整数。', 'error.positive': '需要大于 0 的数字。',
      'error.url': '需要 http:// 或 https:// 开头的完整地址。', 'error.required': '外部服务模式必须填写。',
      'error.line': '每行只写一个参数；带值的参数写成 --name=value。', 'error.reserved': '由插件管理，不能填写：',
      unavailable: '当前 NovaDesk 版本不支持插件设置面板。',
    },
    en: {
      managed: 'Managed locally', external: 'Connect to a running Splash',
      modeHint: 'Managed: the plugin starts Splash on demand and stops it when idle. Connect: the plugin only forwards requests and never starts or stops the service.',
      context: 'Context limit (tokens)', contextHint: 'Defaults to 262144 (256K), capped by the model’s own window.',
      modelsDir: 'Models directory', modelsDirHint: 'Leave empty for Splash’s default install directory. For source installs use the repository’s install/models/.',
      idle: 'Stop after idle (minutes)', startup: 'Startup timeout (minutes)',
      command: 'Splash executable', commandHint: 'Use an absolute path if the app cannot find splash, e.g. /opt/homebrew/bin/splash.',
      args: 'Extra serve arguments', argsHint: 'One argument per line, e.g. --max-memory=28G. Do not set model, port, context or other options the plugin manages.',
      baseURL: 'API base URL (including /v1)', model: 'Model ID', vision: 'Model accepts images',
      externalHint: 'Context and image support must match the running service. If the service requires a key, enter it when signing in to splash in NovaDesk.',
      save: 'Save', saving: 'Saving…',
      saved: 'Saved. If it does not take effect, turn the plugin off and on.',
      savedMode: 'Saved. The connection mode changed: turn the plugin off and on, then sign in to splash again.',
      failed: 'Save failed: ',
      'error.context': 'Enter an integer of at least 1024.', 'error.positive': 'Enter a number greater than 0.',
      'error.url': 'Enter a full http:// or https:// URL.', 'error.required': 'Required when connecting to a running service.',
      'error.line': 'One argument per line; write options with values as --name=value.', 'error.reserved': 'Managed by the plugin: ',
      unavailable: 'This NovaDesk version does not support plugin settings panels.',
    },
  };
  var form = document.getElementById('form');
  var status = document.getElementById('status');
  var strings = STRINGS.en;
  var current = {};

  function localize(lang) {
    strings = /^zh/i.test(lang || '') ? STRINGS.zh : STRINGS.en;
    document.querySelectorAll('[data-t]').forEach(function (el) { el.textContent = strings[el.getAttribute('data-t')]; });
  }

  function showMode() {
    var mode = form.elements.mode.value;
    document.querySelectorAll('section[data-mode]').forEach(function (el) { el.hidden = el.getAttribute('data-mode') !== mode; });
  }

  function fill(options) {
    var values = SplashOptions.toForm(options);
    Object.keys(values).forEach(function (key) {
      var el = form.elements[key];
      if (key === 'vision') el.checked = values.vision;
      else el.value = values[key];
    });
    showMode();
  }

  function read() {
    var values = {};
    ['mode', 'context', 'modelsDir', 'command', 'args', 'idleMinutes', 'startupMinutes', 'baseURL', 'model'].forEach(function (key) {
      values[key] = form.elements[key].value;
    });
    values.vision = form.elements.vision.checked;
    return values;
  }

  function showErrors(errors) {
    document.querySelectorAll('.field').forEach(function (field) {
      field.classList.remove('invalid');
      var old = field.querySelector('small.error');
      if (old) old.remove();
      var code = errors[field.getAttribute('data-field')];
      if (!code) return;
      field.classList.add('invalid');
      var note = document.createElement('small');
      note.className = 'error';
      note.textContent = code.indexOf('reserved:') === 0 ? strings['error.reserved'] + code.slice(9) : strings['error.' + code];
      field.appendChild(note);
    });
    var first = document.querySelector('.field.invalid input, .field.invalid textarea');
    if (first) first.focus();
  }

  form.addEventListener('change', function (event) { if (event.target.name === 'mode') showMode(); });
  form.addEventListener('submit', function (event) {
    event.preventDefault();
    var result = SplashOptions.fromForm(read(), current);
    showErrors(result.errors || {});
    if (result.errors) { status.textContent = ''; return; }
    var button = form.querySelector('button[type=submit]');
    var modeChanged = Boolean(current.baseURL) !== Boolean(result.options.baseURL);
    button.disabled = true;
    status.textContent = strings.saving;
    Promise.resolve(novadesk.options.set(result.options)).then(function (saved) {
      current = saved || result.options;
      status.textContent = modeChanged ? strings.savedMode : strings.saved;
    }, function (error) {
      status.textContent = strings.failed + (error && error.message || error);
    }).then(function () {
      // options.set accepts one call per second.
      setTimeout(function () { button.disabled = false; }, 1000);
    });
  });

  function fail(message) {
    var el = document.getElementById('error');
    el.textContent = message;
    el.hidden = false;
  }

  if (typeof novadesk === 'undefined' || !novadesk.options) { localize(navigator.language); fail(strings.unavailable); return; }
  novadesk.ready.then(function (theme) {
    localize((theme && theme.lang) || (novadesk.theme && novadesk.theme.lang) || navigator.language);
    return novadesk.options.get();
  }).then(function (options) {
    current = options || {};
    fill(current);
    form.hidden = false;
  }).catch(function (error) { fail(String(error && error.message || error)); });
  if (typeof novadesk.onTheme === 'function') novadesk.onTheme(function (theme) { if (theme && theme.lang) localize(theme.lang); });
})();
