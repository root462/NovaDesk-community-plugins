/* novadesk-dashboard · demo/mock-bridge.js
   仅用于 demo 实例网页：模拟 novadesk bridge.js 的最小接口
   （ready / theme / onTheme / read），并内置 mock 数据。
   真实插件运行时不加载本文件——页面加载的是 _novadesk/bridge.js。 */
(function () {
  'use strict';

  var THEMES = {
    light: {
      dark: false, lang: 'zh',
      vars: { '--novadesk-bg': '#f5f6f8', '--novadesk-fg': '#1b1f27', '--novadesk-accent': '#5b6ef5' }
    },
    dark: {
      dark: true, lang: 'zh',
      vars: { '--novadesk-bg': '#14161c', '--novadesk-fg': '#e8eaf0', '--novadesk-accent': '#7c8cff' }
    }
  };
  var current = 'light';
  var listeners = [];

  // 主题变量默认挂在 <html>；内联片段等受限环境可通过 NOVADESK_THEME_ROOT 指定挂载元素
  function themeRoot() {
    return window.NOVADESK_THEME_ROOT || document.documentElement;
  }

  function apply() {
    var th = THEMES[current];
    var root = themeRoot();
    root.dataset.theme = current;
    root.style.colorScheme = current;
    Object.keys(th.vars).forEach(function (k) { root.style.setProperty(k, th.vars[k]); });
    listeners.forEach(function (fn) { try { fn(th); } catch (e) { /* noop */ } });
  }

  /* ---------- mock 数据（字段形状按 0.1.2085 真机校准的 usage:summary） ---------- */
  var MODELS_TODAY = [
    { model: 'claude-sonnet-4-5', calls: 38, input: 980000, output: 460000, cost: 41.2 },
    { model: 'glm-4.7', calls: 21, input: 420000, output: 190000, cost: 18.4 },
    { model: 'claude-opus-4-1', calls: 12, input: 260000, output: 210000, cost: 30.6 },
    { model: 'gemini-3-pro', calls: 9, input: 90000, output: 60000, cost: 12.1 },
    { model: 'kimi-k2.5', calls: 6, input: 30000, output: 220000, cost: 26.1 }
  ];
  var MODELS_7D = [
    { model: 'claude-sonnet-4-5', calls: 246, input: 6600000, output: 3100000, cost: 264.9 },
    { model: 'glm-4.7', calls: 118, input: 2900000, output: 1200000, cost: 118.3 },
    { model: 'claude-opus-4-1', calls: 54, input: 1900000, output: 1400000, cost: 196.2 },
    { model: 'gemini-3-pro', calls: 46, input: 700000, output: 400000, cost: 78.4 },
    { model: 'kimi-k2.5', calls: 28, input: 200000, output: 1600000, cost: 168.5 },
    { model: 'gpt-5.2', calls: 12, input: 480000, output: 160000, cost: 41.2 },
    { model: 'deepseek-v4', calls: 8, input: 190000, output: 60000, cost: 25.2 }
  ];
  var MODELS_30D = [
    { model: 'claude-sonnet-4-5', calls: 1042, input: 28400000, output: 12600000, cost: 1128.4 },
    { model: 'glm-4.7', calls: 486, input: 12200000, output: 5100000, cost: 502.7 },
    { model: 'claude-opus-4-1', calls: 218, input: 8100000, output: 5900000, cost: 826.9 },
    { model: 'gemini-3-pro', calls: 173, input: 3100000, output: 1700000, cost: 290.3 },
    { model: 'kimi-k2.5', calls: 96, input: 700000, output: 6800000, cost: 621.4 },
    { model: 'gpt-5.2', calls: 44, input: 1700000, output: 640000, cost: 152.8 },
    { model: 'deepseek-v4', calls: 27, input: 760000, output: 210000, cost: 92.6 },
    { model: 'qwen3-max', calls: 15, input: 540000, output: 130000, cost: 127.5 }
  ];
  var MODELS_ALL = MODELS_30D.concat([
    { model: 'minimax-m2.2', calls: 9, input: 320000, output: 90000, cost: 71.3 },
    { model: 'grok-4.1', calls: 5, input: 150000, output: 40000, cost: 38.9 }
  ]);

  var USAGE = {
    today: { period: 'today', calls: 86, errors: 2, input: 1780000, output: 1140000, cacheRead: 940000, cost: 128.4, models: MODELS_TODAY },
    '7d': { period: '7d', calls: 512, errors: 9, input: 12970000, output: 7920000, cacheRead: 8800000, cost: 892.7, models: MODELS_7D },
    '30d': { period: '30d', calls: 2101, errors: 31, input: 55510000, output: 33140000, cacheRead: 42600000, cost: 3742.6, models: MODELS_30D },
    all: { period: 'all', since: '2026-09-18T08:00:00+08:00', calls: 2845, errors: 44, input: 73600000, output: 43100000, cacheRead: 56800000, cost: 5126.9, models: MODELS_ALL }
  };

  function delayRead(value) {
    return new Promise(function (resolve) {
      setTimeout(function () { resolve(JSON.parse(JSON.stringify(value))); }, 140);
    });
  }

  var storedOptions = {};

  window.novadesk = {
    ready: function () {
      apply();
      return Promise.resolve(THEMES[current]);
    },
    get theme() { return THEMES[current]; },
    onTheme: function (fn) { listeners.push(fn); },
    options: {
      get: function () { return Promise.resolve(Object.assign({}, storedOptions)); },
      set: function (o) {
        Object.assign(storedOptions, o);
        return Promise.resolve(Object.assign({}, storedOptions));
      }
    },
    read: function (name, params) {
      if (name === 'usage:summary') {
        var period = (params && params.period) || 'today';
        var key = period === '7d' ? '7d' : period === '30d' ? '30d' : period === 'all' ? 'all' : 'today';
        return delayRead(USAGE[key]);
      }
      return Promise.reject(new Error('denied: ' + name));
    },

    /* demo 专用：切换明暗主题预览 */
    _demoToggleTheme: function () {
      current = current === 'light' ? 'dark' : 'light';
      apply();
      return THEMES[current];
    }
  };

  function bindToggle() {
    var btn = document.getElementById('demo-theme');
    if (btn) btn.addEventListener('click', function () { window.novadesk._demoToggleTheme(); });
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindToggle);
  } else {
    bindToggle();
  }
})();
