/* The plugin's interface in NovaDesk's language. The service inlines
   window.QHUD_LANG from NovaDesk's settings ("system" follows the Mac) and
   locales.js holds the strings; this walks the page and translates whatever
   the renderers write, so new nodes are covered too. A missing string stays
   as written rather than blanking a label. */
(() => {
  const L = window.QHUD_LOCALES || {};
  const supported = ['en', 'zh-TW', 'ja', 'de'];
  let lang = String(window.QHUD_LANG || '');
  if (!supported.includes(lang)) lang = 'zh';
  window.QHUD_LANG = lang;
  document.documentElement.lang = lang === 'zh' ? 'zh-CN' : lang;
  if (lang === 'zh') return;

  const map = L[lang] || L.en || {};
  const EXTRA = {
    '追加额度': { en: 'Quota appended', 'zh-TW': '已追加額度', ja: 'クォータ追加', de: 'Kontingent angehängt' },
    '独立状态栏': { en: 'Standalone status line', 'zh-TW': '獨立狀態列', ja: '単独ステータスバー', de: 'Eigene Statusleiste' },
    '替换额度': { en: 'Quota replaced', 'zh-TW': '已替換額度', ja: 'クォータ置換', de: 'Kontingent ersetzt' },
    '账号 HUD': { en: 'Account HUD', 'zh-TW': '帳號 HUD', ja: 'アカウント HUD', de: 'Konto-HUD' },
    '未应用': { en: 'Not applied', 'zh-TW': '尚未套用', ja: '未適用', de: 'Nicht angewendet' },
    '复制失败，请手动选择。': { en: 'Copy failed; select the text manually.', 'zh-TW': '複製失敗，請手動選取。', ja: 'コピーに失敗しました。手動で選択してください。', de: 'Kopieren fehlgeschlagen; bitte manuell markieren.' },
    '已复制诊断信息。': { en: 'Diagnostics copied.', 'zh-TW': '已複製診斷資訊。', ja: '診断情報をコピーしました。', de: 'Diagnose kopiert.' },
    '复制诊断信息': { en: 'Copy diagnostics', 'zh-TW': '複製診斷資訊', ja: '診断情報をコピー', de: 'Diagnose kopieren' },
    '状态栏模式': { en: 'Status line mode', 'zh-TW': '狀態列模式', ja: 'ステータスバーのモード', de: 'Statusleistenmodus' },
    '界面语言': { en: 'Language', 'zh-TW': '介面語言', ja: '表示言語', de: 'Sprache' },
    '系统': { en: 'System', 'zh-TW': '系統', ja: 'システム', de: 'System' },
    '运行环境': { en: 'Runtime', 'zh-TW': '執行環境', ja: 'ランタイム', de: 'Laufzeit' },
    '状态目录': { en: 'State directory', 'zh-TW': '狀態目錄', ja: '状態ディレクトリ', de: 'Statusverzeichnis' },
    '安装位置': { en: 'Install location', 'zh-TW': '安裝位置', ja: 'インストール先', de: 'Installationsort' },
    'NovaDesk 网关': { en: 'NovaDesk gateway', 'zh-TW': 'NovaDesk 閘道', ja: 'NovaDesk ゲートウェイ', de: 'NovaDesk-Gateway' },
    '服务': { en: 'Service', 'zh-TW': '服務', ja: 'サービス', de: 'Dienst' },
    '插件版本': { en: 'Plugin version', 'zh-TW': '外掛版本', ja: 'プラグインのバージョン', de: 'Plugin-Version' },
    '关于本机': { en: 'About this machine', 'zh-TW': '關於本機', ja: 'この環境について', de: 'Über diese Installation' },
    'Claude Code 状态栏': { en: 'Claude Code status line', 'zh-TW': 'Claude Code 狀態列', ja: 'Claude Code ステータスバー', de: 'Claude-Code-Statusleiste' },
    '显示今日 Token 用量': {
      en: 'Show today’s token usage',
      'zh-TW': '顯示今日 Token 用量',
      ja: '今日のトークン使用量を表示',
      de: 'Heutige Token-Nutzung anzeigen',
    },
    '已显示今日 Token 用量。': { en: 'Today’s token usage shown.', 'zh-TW': '已顯示今日 Token 用量。', ja: '今日のトークン使用量を表示します。', de: 'Heutige Token-Nutzung wird angezeigt.' },
    '已隐藏今日 Token 用量。': { en: 'Today’s token usage hidden.', 'zh-TW': '已隱藏今日 Token 用量。', ja: '今日のトークン使用量を非表示にしました。', de: 'Heutige Token-Nutzung wird ausgeblendet.' },
    '今日 Token': { en: 'Today’s tokens', 'zh-TW': '今日 Token', ja: '今日のトークン', de: 'Heutige Tokens' },
    '今日用量': { en: 'Today', 'zh-TW': '今日用量', ja: '今日', de: 'Heute' },
    '读取间隔': { en: 'Reading interval', 'zh-TW': '讀取間隔', ja: '読み取り間隔', de: 'Leseintervall' },
    '自动刷新': { en: 'Auto-refresh', 'zh-TW': '自動更新', ja: '自動更新', de: 'Automatisch aktualisieren' },
    '读数比这个时间旧时，向 NovaDesk 请求刷新服务商数据（额度与用量）。自动刷新最多每分钟一次。': {
      en: 'When a reading is older than this, ask NovaDesk to refresh the vendor’s quotas and usage. At most once a minute.',
      'zh-TW': '讀數比這個時間舊時，向 NovaDesk 請求重新整理服務商資料（額度與用量）。自動更新最多每分鐘一次。',
      ja: '読み取りがこの時間より古い場合、NovaDesk にサービス提供元のクォータと使用量の更新を依頼します。自動更新は最大 1 分に 1 回です。',
      de: 'Ist ein Messwert älter, bittet das Plugin NovaDesk, Kontingente und Nutzung des Anbieters zu aktualisieren. Höchstens einmal pro Minute.',
    },
    '正在刷新数据': { en: 'Refreshing data', 'zh-TW': '正在重新整理資料', ja: 'データを更新中', de: 'Daten werden aktualisiert' },
    '刷新数据': { en: 'Refresh data', 'zh-TW': '重新整理資料', ja: 'データを更新', de: 'Daten aktualisieren' },
    '在 GitHub 上给项目点 Star': { en: 'Star this project on GitHub', 'zh-TW': '在 GitHub 上給專案點 Star', ja: 'GitHub でプロジェクトに Star を付ける', de: 'Dieses Projekt auf GitHub mit einem Star versehen' },
    '已通过 gh 点 Star，谢谢！': { en: 'Starred with gh — thank you!', 'zh-TW': '已透過 gh 點 Star，謝謝！', ja: 'gh で Star を付けました。ありがとうございます！', de: 'Mit gh gestarnt — danke!' },
    '已打开 GitHub 页面，请点 Star。': { en: 'GitHub is open — please tap Star.', 'zh-TW': '已開啟 GitHub 頁面，請點 Star。', ja: 'GitHub を開きました。Star を押してください。', de: 'GitHub ist geöffnet — bitte Star antippen.' },
    'Star 失败：': { en: 'Could not star: ', 'zh-TW': 'Star 失敗：', ja: 'Star に失敗しました: ', de: 'Star fehlgeschlagen: ' },
    '在桌面查看额度；悬浮窗里右键可打开 NovaDesk、刷新数据或退出。': {
      en: 'See your quotas on the desktop; right-click the window to open NovaDesk, refresh data, or quit.',
      'zh-TW': '在桌面上查看額度；右鍵單擊視窗可開啟 NovaDesk、重新整理資料或退出。',
      ja: 'デスクトップでクォータを確認。ウィンドウを右クリックすると NovaDesk を開く、データを更新、終了が選べます。',
      de: 'Kontingente auf dem Desktop sehen; Rechtsklick öffnet NovaDesk, aktualisiert Daten oder beendet.',
    },
    '勾选要在 Claude Code 底部显示的账号，用 ↑ ↓ 调整顺序。': {
      en: 'Tick the accounts to show in Claude Code’s status line, and use ↑ ↓ to order them.',
      'zh-TW': '勾選要在 Claude Code 底部顯示的帳號，用 ↑ ↓ 調整順序。',
      ja: 'Claude Code のステータスバーに表示するアカウントを選び、↑ ↓ で並べ替えます。',
      de: 'Konten für die Claude-Code-Statusleiste auswählen und mit ↑ ↓ sortieren.',
    },
  };

  const DYNAMIC = {
    en: [
      [/^(\d+) 秒$/, m => `${m[1]} s`],
      [/^(\d+) 分钟$/, m => `${m[1]} min`],
      [/^(\d+) 分钟前读取$/, m => `Read ${m[1]} min ago`],
      [/^(\d+) 小时前读取$/, m => `Read ${m[1]} h ago`],
      [/^(\d+) 天前读取$/, m => `Read ${m[1]} d ago`],
      [/^(\d+) 分钟后重置$/, m => `Resets in ${m[1]} min`],
      [/^(\d+) 小时 (\d+) 分钟后重置$/, m => `Resets in ${m[1]} h ${m[2]} min`],
      [/^(\d+) 天 (\d+) 小时后重置$/, m => `Resets in ${m[1]} d ${m[2]} h`],
      [/^(\d+) 个账号$/, m => `${m[1]} account${m[1] === '1' ? '' : 's'}`],
      [/^(\d+) 个启用账号$/, m => `${m[1]} enabled account${m[1] === '1' ? '' : 's'}`],
      [/^已替换额度，显示 (.+)$/, m => `Replaced the quota section, showing ${m[1]}`],
      [/^已创建状态栏，显示 (.+)$/, m => `Status line created, showing ${m[1]}`],
      [/^已替换原额度部分，显示 (.+)$/, m => `Quota section replaced, showing ${m[1]}`],
      [/^已追加 (.+)$/, m => `Appended ${m[1]}`],
    ],
    'zh-TW': [
      [/^(\d+) 秒$/, m => `${m[1]} 秒`],
      [/^(\d+) 分钟$/, m => `${m[1]} 分鐘`],
      [/^(\d+) 分钟前读取$/, m => `${m[1]} 分鐘前讀取`],
      [/^(\d+) 小时前读取$/, m => `${m[1]} 小時前讀取`],
      [/^(\d+) 天前读取$/, m => `${m[1]} 天前讀取`],
      [/^(\d+) 分钟后重置$/, m => `將於 ${m[1]} 分鐘後重置`],
      [/^(\d+) 小时 (\d+) 分钟后重置$/, m => `將於 ${m[1]} 小時 ${m[2]} 分鐘後重置`],
      [/^(\d+) 天 (\d+) 小时后重置$/, m => `將於 ${m[1]} 天 ${m[2]} 小時後重置`],
      [/^(\d+) 个账号$/, m => `${m[1]} 個帳號`],
      [/^(\d+) 个启用账号$/, m => `${m[1]} 個啟用帳號`],
      [/^已替换额度，显示 (.+)$/, m => `已替換額度，顯示 ${m[1]}`],
      [/^已创建状态栏，显示 (.+)$/, m => `已建立狀態列，顯示 ${m[1]}`],
      [/^已替换原额度部分，显示 (.+)$/, m => `已替換原額度部分，顯示 ${m[1]}`],
      [/^已追加 (.+)$/, m => `已追加 ${m[1]}`],
    ],
    ja: [
      [/^(\d+) 秒$/, m => `${m[1]} 秒`],
      [/^(\d+) 分钟$/, m => `${m[1]} 分`],
      [/^(\d+) 分钟前读取$/, m => `${m[1]}分前に読み取り`],
      [/^(\d+) 小时前读取$/, m => `${m[1]}時間前に読み取り`],
      [/^(\d+) 天前读取$/, m => `${m[1]}日前に読み取り`],
      [/^(\d+) 分钟后重置$/, m => `あと${m[1]}分でリセット`],
      [/^(\d+) 小时 (\d+) 分钟后重置$/, m => `あと${m[1]}時間${m[2]}分でリセット`],
      [/^(\d+) 天 (\d+) 小时后重置$/, m => `あと${m[1]}日${m[2]}時間でリセット`],
      [/^(\d+) 个账号$/, m => `${m[1]}アカウント`],
      [/^(\d+) 个启用账号$/, m => `${m[1]}個の有効なアカウント`],
      [/^已替换额度，显示 (.+)$/, m => `クォータを置き換え、表示: ${m[1]}`],
      [/^已创建状态栏，显示 (.+)$/, m => `ステータスバーを作成、表示: ${m[1]}`],
      [/^已替换原额度部分，显示 (.+)$/, m => `クォータ部分を置き換え、表示: ${m[1]}`],
      [/^已追加 (.+)$/, m => `${m[1]} を追加`],
    ],
    de: [
      [/^(\d+) 秒$/, m => `${m[1]} Sek.`],
      [/^(\d+) 分钟$/, m => `${m[1]} Min.`],
      [/^(\d+) 分钟前读取$/, m => `Vor ${m[1]} Min. gelesen`],
      [/^(\d+) 小时前读取$/, m => `Vor ${m[1]} Std. gelesen`],
      [/^(\d+) 天前读取$/, m => `Vor ${m[1]} T. gelesen`],
      [/^(\d+) 分钟后重置$/, m => `Zurücksetzen in ${m[1]} Min.`],
      [/^(\d+) 小时 (\d+) 分钟后重置$/, m => `Zurücksetzen in ${m[1]} Std. ${m[2]} Min.`],
      [/^(\d+) 天 (\d+) 小时后重置$/, m => `Zurücksetzen in ${m[1]} T. ${m[2]} Std.`],
      [/^(\d+) 个账号$/, m => `${m[1]} Konten`],
      [/^(\d+) 个启用账号$/, m => `${m[1]} aktive Konten`],
      [/^已替换额度，显示 (.+)$/, m => `Kontingent ersetzt, angezeigt: ${m[1]}`],
      [/^已创建状态栏，显示 (.+)$/, m => `Statusleiste erstellt, angezeigt: ${m[1]}`],
      [/^已替换原额度部分，显示 (.+)$/, m => `Kontingentteil ersetzt, angezeigt: ${m[1]}`],
      [/^已追加 (.+)$/, m => `${m[1]} angehängt`],
    ],
  };
  const patterns = DYNAMIC[lang] || DYNAMIC.en;

  function core(text) {
    if (Object.hasOwn(EXTRA, text)) return EXTRA[text][lang] || EXTRA[text].en;
    if (Object.hasOwn(map, text)) return map[text];
    for (const [re, make] of patterns) {
      const m = re.exec(text);
      if (m) return make(m);
    }
    if (text.includes(' · ')) return text.split(' · ').map(core).join(' · ');
    return text;
  }
  function translate(text) {
    if (!/[\u4e00-\u9fff]/.test(text)) return text;
    const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(text);
    const out = core(m[2]);
    return out === m[2] ? text : m[1] + out + m[3];
  }
  window.qhudTranslate = translate;

  const ATTRS = ['title', 'aria-label', 'placeholder'];
  function attrs(el) {
    for (const name of ATTRS) {
      const value = el.getAttribute?.(name);
      if (value && /[\u4e00-\u9fff]/.test(value)) {
        const next = translate(value);
        if (next !== value) el.setAttribute(name, next);
      }
    }
  }
  function tree(root) {
    if (root.nodeType === Node.TEXT_NODE) {
      if (root.__qhudTranslated) return;
      root.__qhudTranslated = true;
      if (root.nodeValue && /[\u4e00-\u9fff]/.test(root.nodeValue)) root.nodeValue = translate(root.nodeValue);
      return;
    }
    if (root.nodeType !== Node.ELEMENT_NODE && root.nodeType !== Node.DOCUMENT_NODE) return;
    if (root.nodeType === Node.ELEMENT_NODE) {
      if (root.tagName === 'SCRIPT' || root.tagName === 'STYLE') return;
      attrs(root);
    }
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.__qhudTranslated) continue;
      node.__qhudTranslated = true;
      if (node.nodeValue && /[\u4e00-\u9fff]/.test(node.nodeValue)) node.nodeValue = translate(node.nodeValue);
    }
    for (const el of root.querySelectorAll?.('*') || []) attrs(el);
  }

  document.title = translate(document.title);
  new MutationObserver(records => {
    for (const record of records) {
      if (record.type === 'characterData') tree(record.target);
      else for (const node of record.addedNodes) tree(node);
    }
  }).observe(document.documentElement, { subtree: true, childList: true, characterData: true });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => tree(document));
  else tree(document);
})();
