/**
 * SQL 编辑器封装。
 *
 * 使用 CodeMirror 6，主题颜色直接引用页面 CSS 变量，因此跟随 novadesk
 * 的深浅色变化；方言按当前连接类型切换，并保留 Cmd/Ctrl+Enter 执行。
 */

import { basicSetup } from "codemirror";
import { EditorView } from "@codemirror/view";
import { EditorState, Compartment, StateEffect, StateField } from "@codemirror/state";
import { Decoration, WidgetType } from "@codemirror/view";
import { keymap } from "@codemirror/view";
import { indentWithTab } from "@codemirror/commands";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { tags } from "@lezer/highlight";
import { sql, MySQL, PostgreSQL, MSSQL, SQLite, MariaSQL, StandardSQL } from "@codemirror/lang-sql";

const DIALECTS = {
  mysql: MySQL,
  mariadb: MariaSQL,
  postgresql: PostgreSQL,
  mssql: MSSQL,
  sqlite: SQLite,
};

/** CodeMirror 占位提示：只作为装饰层显示，不写入文档内容。 */
const setPlaceholderEffect = StateEffect.define();

const placeholderField = StateField.define({
  create: () => "",
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setPlaceholderEffect)) { value = effect.value; }
    }
    return value;
  },
});

/** 把占位提示渲染为不可交互的 DOM 节点。 */
class PlaceholderWidget extends WidgetType {
  constructor(text) {
    super();
    this.text = text;
  }

  eq(other) {
    return other.text === this.text;
  }

  toDOM() {
    const span = document.createElement("span");
    span.className = "cm-sqlens-placeholder";
    span.textContent = this.text;
    return span;
  }
}

const placeholderTheme = EditorView.theme({
  ".cm-sqlens-placeholder": {
    color: "var(--faint, #888)",
    fontFamily: "var(--mono)",
    pointerEvents: "none",
    whiteSpace: "pre",
  },
});

/** 在编辑器文档为空时显示占位提示；键入第一个字符后立即消失。 */
const placeholderLayer = EditorView.decorations.compute(
  ["doc", placeholderField],
  state => {
    const text = state.field(placeholderField);
    if (!text || state.doc.length) { return Decoration.none; }
    const decoration = Decoration.widget({
      widget: new PlaceholderWidget(text),
      side: 1,
    });
    return Decoration.set([decoration.range(0)], true);
  },
);

/** SQL 关键字集合，用于输入时自动转大写。 */
const SQL_KEYWORDS = new Set([
  "select", "from", "where", "and", "or", "not", "null", "is", "in", "like",
  "between", "exists", "as", "on", "join", "left", "right", "inner", "outer",
  "full", "cross", "group", "by", "order", "having", "limit", "offset", "union",
  "all", "distinct", "insert", "into", "values", "update", "set", "delete",
  "create", "table", "view", "index", "drop", "alter", "truncate", "replace",
  "merge", "case", "when", "then", "else", "end", "asc", "desc", "with",
  "primary", "key", "foreign", "references", "default", "unique", "check",
  "constraint", "add", "column", "if", "begin", "commit", "rollback", "grant",
  "revoke", "explain", "analyze", "using", "natural", "lateral", "over",
  "partition", "window", "fetch", "next", "rows", "only", "returning",
]);

/**
 * 判断某个位置是否位于字符串或注释内部。
 *
 * 关键字大写只处理真实 SQL 文本，避免改动字符串常量与注释内容。
 */
function insideLiteral(text, position) {
  let quote = "";
  let lineComment = false;
  let blockComment = false;
  for (let index = 0; index < position; index += 1) {
    const char = text[index];
    const next = text[index + 1];
    if (lineComment) {
      if (char === "\n") { lineComment = false; }
      continue;
    }
    if (blockComment) {
      if (char === "*" && next === "/") { blockComment = false; index += 1; }
      continue;
    }
    if (quote) {
      if (char === "\\" && quote !== "]") { index += 1; continue; }
      if (quote === "]" && char === "]") {
        if (next === "]") { index += 1; continue; }
        quote = "";
        continue;
      }
      if (quote !== "]" && char === quote) {
        if (next === quote) { index += 1; continue; }
        quote = "";
      }
      continue;
    }
    if (char === "-" && next === "-") { lineComment = true; index += 1; continue; }
    if (char === "/" && next === "*") { blockComment = true; index += 1; continue; }
    if (char === "'" || char === '"' || char === "`") { quote = char; continue; }
    if (char === "[") { quote = "]"; }
  }
  return Boolean(quote || lineComment || blockComment);
}

/**
 * 把光标前刚输入完成的关键字转成大写。
 *
 * 仅在输入空格、制表符、换行、括号或逗号后触发，按单词边界回看，
 * 命中关键字且不在字符串或注释内时替换，保持其它字符不变。
 */
function uppercaseBeforeCursor(state) {
  const cursor = state.selection.main.head;
  const text = state.doc.toString();
  if (insideLiteral(text, cursor)) { return null; }
  const match = /([A-Za-z_][A-Za-z0-9_]*)$/.exec(text.slice(0, cursor));
  if (!match) { return null; }
  const word = match[1];
  if (!SQL_KEYWORDS.has(word.toLowerCase())) { return null; }
  const upper = word.toUpperCase();
  if (upper === word) { return null; }
  const from = cursor - word.length;
  return { from, to: cursor, insert: upper };
}

const highlight = HighlightStyle.define([
  { tag: tags.keyword, color: "var(--accent)", fontWeight: "600" },
  { tag: [tags.string, tags.special(tags.string)], color: "var(--green)" },
  { tag: [tags.number, tags.bool, tags.null], color: "var(--blue)" },
  { tag: [tags.comment, tags.lineComment, tags.blockComment], color: "var(--muted)", fontStyle: "italic" },
  { tag: [tags.operator, tags.punctuation], color: "var(--fg-2)" },
  { tag: [tags.typeName, tags.className], color: "var(--amber)" },
  { tag: [tags.name, tags.propertyName], color: "var(--fg)" },
]);

const baseTheme = EditorView.theme({
  "&": {
    height: "100%",
    color: "var(--fg)",
    backgroundColor: "var(--card)",
    fontSize: "11.8px",
  },
  ".cm-content": {
    fontFamily: "var(--mono)",
    padding: "10px 0 24px",
    caretColor: "var(--accent)",
  },
  ".cm-line": { padding: "0 12px" },
  ".cm-gutters": {
    backgroundColor: "var(--card)",
    color: "var(--faint)",
    border: "none",
    borderRight: "1px solid var(--line-2)",
    fontFamily: "var(--mono)",
    fontSize: "10px",
  },
  ".cm-activeLine": { backgroundColor: "color-mix(in srgb, var(--fg) 4%, transparent)" },
  ".cm-activeLineGutter": { backgroundColor: "transparent", color: "var(--fg-2)" },
  ".cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, ::selection": {
    backgroundColor: "color-mix(in srgb, var(--accent) 23%, transparent)",
  },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--accent)" },
  ".cm-tooltip": {
    backgroundColor: "var(--card)",
    border: "1px solid var(--line)",
    borderRadius: "8px",
    boxShadow: "var(--shadow)",
    color: "var(--fg)",
  },
  ".cm-tooltip-autocomplete ul li[aria-selected]": {
    backgroundColor: "var(--accent-soft)",
    color: "var(--fg)",
  },
  ".cm-panels": { backgroundColor: "var(--card)", color: "var(--fg)" },
  ".cm-searchMatch": { backgroundColor: "color-mix(in srgb, var(--amber) 30%, transparent)" },
});

/** 粗略格式化 SQL：换行关键子句、压缩多余空白并统一关键字大小写。 */
function formatSql(input) {
  const major = ["SELECT", "FROM", "WHERE", "GROUP BY", "ORDER BY", "HAVING", "LIMIT", "OFFSET", "UNION", "UNION ALL", "JOIN", "LEFT JOIN", "RIGHT JOIN", "INNER JOIN", "OUTER JOIN", "ON", "SET", "VALUES", "RETURNING"];
  let text = String(input || "").replace(/\s+/g, " ").trim();
  if (!text) { return ""; }
  text = text.replace(/\s*\b(select|from|where|group by|order by|having|limit|offset|union all|union|left join|right join|inner join|outer join|join|on|set|values|returning)\b\s*/gi, match => `\n${match.trim().toUpperCase()} `);
  const lines = text.split("\n").map(line => line.trim()).filter(Boolean);
  const output = [];
  let indent = 0;
  for (const line of lines) {
    const upper = line.toUpperCase();
    if (/^(FROM|WHERE|GROUP BY|ORDER BY|HAVING|LIMIT|OFFSET|UNION|UNION ALL|SET|VALUES|RETURNING)\b/.test(upper)) {
      indent = 0;
    }
    if (/^(LEFT JOIN|RIGHT JOIN|INNER JOIN|OUTER JOIN|JOIN)\b/.test(upper)) {
      indent = 1;
    }
    if (/^ON\b/.test(upper)) { indent = 2; }
    output.push(`${"  ".repeat(indent)}${line}`);
    if (/^(SELECT|FROM|WHERE|GROUP BY|ORDER BY|HAVING|SET|VALUES)\b/.test(upper)) { indent = 1; }
  }
  return output.join("\n") + (/;\s*$/.test(output.join("\n")) ? "" : ";");
}

/**
 * 创建编辑器。
 *
 * @param {{
 *   parent: HTMLElement,
 *   initial?: string,
 *   onChange?: (value:string)=>void,
 *   onCursor?: (line:number, column:number)=>void,
 *   onRun?: ()=>void,
 *   onRunAll?: ()=>void,
 *   completion?: (context:{text:string,pos:number})=>Promise<Array<object>>,
 * }} options
 */
export function createEditor(options) {
  const dialect = new Compartment();
  let changeTimer = 0;
  let uppercaseEnabled = false;

  /**
   * 输入触发的大写转换。
   *
   * 只处理刚输入的空格、换行、括号或逗号，避免每次按键都扫描全文；
   * 转换结果作为独立事务提交，保留撤销栈。
   */
  const uppercaseFilter = EditorState.transactionFilter.of(tr => {
    if (!uppercaseEnabled || !tr.docChanged || !tr.isUserEvent("input.type")) {
      return tr;
    }
    const inserted = tr.changes.iterChanges((_fromA, _toA, _fromB, toB, text) => text.toString());
    const last = inserted[inserted.length - 1] || "";
    if (!/[\s(),;]$/.test(last)) { return tr; }
    const next = tr.state;
    const change = uppercaseBeforeCursor(next);
    if (!change) { return tr; }
    return [tr, { changes: change, sequential: true }];
  });

  const updateListener = EditorView.updateListener.of(update => {
    if (update.docChanged) {
      clearTimeout(changeTimer);
      changeTimer = setTimeout(() => options.onChange?.(update.state.doc.toString()), 180);
    }
    if (update.selectionSet || update.docChanged) {
      const pos = update.state.selection.main.head;
      const line = update.state.doc.lineAt(pos);
      options.onCursor?.(line.number, pos - line.from + 1);
    }
  });

  /**
   * 禁用编辑器原生右键菜单。
   *
   * 编辑器当前没有自定义右键能力，浏览器原生菜单会带出拼写检查、
   * 文本替换与书写方向等无关项，因此统一拦截；剪切、复制、粘贴仍可使用快捷键。
   */
  const suppressNativeContextMenu = EditorView.domEventHandlers({
    contextmenu(event) {
      event.preventDefault();
      console.debug("[sqlens] 已禁用编辑器原生右键菜单");
      return true;
    },
  });

  const runKey = keymap.of([
    {
      key: "Shift-Mod-Enter",
      run: () => {
        options.onRunAll?.();
        return true;
      },
    },
    {
      key: "Mod-Enter",
      run: () => {
        options.onRun?.();
        return true;
      },
    },
    indentWithTab,
  ]);

  /**
   * 表名与字段补全源。
   *
   * 数据由页面外壳按当前连接提供；字符串、注释内不触发补全，
   * 避免在常量文本里弹出表名字段。
   */
  const schemaCompletion = async context => {
    if (!options.completion) { return null; }
    const text = context.state.doc.toString();
    if (insideCommentOrString(text, context.pos)) {
      console.debug("[sqlens] 补全跳过：位于字符串或注释内");
      return null;
    }
    const word = context.matchBefore(/[\w$]*/);
    if (!word) { return null; }
    // 空前缀只在紧跟点号（表.字段）、子句关键字之后或显式触发时补全，
    // 避免光标停在任意空白处时反复请求表清单。
    const afterDot = word.from > 0 && text[word.from - 1] === ".";
    const afterClause = word.from === word.to && clauseBefore(text, word.from);
    if (word.from === word.to && !afterDot && !afterClause && !context.explicit) { return null; }
    let items = [];
    try {
      // 子句后只补表名，点号后仍按字段处理，避免 FROM/JOIN 位置混入字段候选。
      items = await options.completion({ text, pos: context.pos, tableOnly: afterClause && !afterDot });
    } catch (error) {
      console.error("[sqlens] 补全数据加载失败", error);
      return null;
    }
    if (!items || !items.length) { return null; }
    console.debug("[sqlens] 补全候选", {
      prefix: text.slice(word.from, word.to),
      afterDot,
      afterClause,
      explicit: context.explicit,
      count: items.length,
    });
    return { from: word.from, options: items, validFor: /^[\w$]*$/ };
  };

  // 追加到 SQL 语言自带的补全源之后，关键字补全保持原样。
  const schemaCompletionData = EditorState.languageData.of(() => [{ autocomplete: schemaCompletion }]);

  const view = new EditorView({
    parent: options.parent,
    state: EditorState.create({
      doc: options.initial || "",
      extensions: [
        basicSetup,
        placeholderField,
        placeholderLayer,
        placeholderTheme,
        dialect.of(sql({ dialect: StandardSQL })),
        baseTheme,
        syntaxHighlighting(highlight),
        uppercaseFilter,
        updateListener,
        runKey,
        schemaCompletionData,
        suppressNativeContextMenu,
        EditorView.lineWrapping,
      ],
    }),
  });

  /** 读取当前 SQL 文本。 */
  function getValue() {
    return view.state.doc.toString();
  }

  /** 替换全部文本，并保留撤销栈。 */
  function setValue(text, focus = false) {
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: String(text || "") },
    });
    if (focus) { view.focus(); }
  }

  /** 更新占位提示；仅文档为空时显示，输入内容后立即隐藏。 */
  function setPlaceholder(text) {
    view.dispatch({ effects: setPlaceholderEffect.of(String(text || "")) });
  }

  /** 在当前光标处插入文本；空编辑器直接替换。 */
  function insert(text) {
    const value = String(text || "").trim();
    if (!value) { return; }
    if (!getValue().trim()) {
      setValue(value, true);
      return;
    }
    const pos = view.state.selection.main.head;
    const prefix = view.state.doc.lineAt(pos).text.trim() ? "\n" : "";
    view.dispatch({
      changes: { from: pos, insert: `${prefix}${value}\n` },
      selection: { anchor: pos + prefix.length + value.length + 1 },
    });
    view.focus();
  }

  /**
   * 把 AI 生成的内容落到编辑器。
   *
   * 有选区时替换选区，否则在光标处插入；两种方式都通过 dispatch 完成，
   * 保留 CodeMirror 的撤销栈，用户可以一次撤销整段生成结果。
   */
  function replaceSelection(text) {
    const value = String(text || "").trim();
    if (!value) { return; }
    const range = view.state.selection.main;
    if (range.empty) {
      insert(value);
      return;
    }
    view.dispatch({
      changes: { from: range.from, to: range.to, insert: value },
      selection: { anchor: range.from + value.length },
    });
    view.focus();
  }

  /** 按连接类型切换 SQL 方言。 */
  function setDialect(type) {
    const selected = DIALECTS[String(type || "").toLowerCase()] || StandardSQL;
    view.dispatch({ effects: dialect.reconfigure(sql({ dialect: selected })) });
  }

  /** 开关输入时自动大写 SQL 关键字。 */
  function setAutoUppercase(enabled) {
    uppercaseEnabled = Boolean(enabled);
  }

  /** 整理当前 SQL 的缩进与关键字。 */
  function format() {
    const next = formatSql(getValue());
    if (next && next !== getValue()) { setValue(next, true); }
  }

  /** 返回当前选中的文本；没有选区时返回空串。 */
  function getSelection() {
    const range = view.state.selection.main;
    return range.empty ? "" : view.state.sliceDoc(range.from, range.to);
  }

  /** 返回光标所在的语句；多语句时按分号切分，并跳过字符串与注释内的分号。 */
  function getStatementAtCursor() {
    const text = getValue();
    const cursor = view.state.selection.main.head;
    const ranges = splitStatements(text);
    const hit = ranges.find(range => cursor >= range.from && cursor <= range.to)
      || ranges.find(range => cursor < range.from)
      || ranges[ranges.length - 1];
    return hit ? text.slice(hit.from, hit.to).trim() : "";
  }

  return {
    view,
    getValue,
    setValue,
    setPlaceholder,
    insert,
    replaceSelection,
    setDialect,
    setAutoUppercase,
    format,
    getSelection,
    getStatementAtCursor,
    focus: () => view.focus(),
  };
}

/**
 * 判断位置是否位于注释或字符串常量内部。
 *
 * 与 insideLiteral 不同，这里把反引号、双引号与方括号视为标识符引用，
 * 允许在 `` `表名 `` 这类写法中继续补全。
 */
function insideCommentOrString(text, position) {
  let quote = "";
  let lineComment = false;
  let blockComment = false;
  for (let index = 0; index < position; index += 1) {
    const char = text[index];
    const next = text[index + 1];
    if (lineComment) {
      if (char === "\n") { lineComment = false; }
      continue;
    }
    if (blockComment) {
      if (char === "*" && next === "/") { blockComment = false; index += 1; }
      continue;
    }
    if (quote) {
      if (char === "\\") { index += 1; continue; }
      if (char === quote) {
        // 连续两个引号是转义，不结束字符串。
        if (next === quote) { index += 1; continue; }
        quote = "";
      }
      continue;
    }
    if (char === "-" && next === "-") { lineComment = true; index += 1; continue; }
    if (char === "/" && next === "*") { blockComment = true; index += 1; continue; }
    if (char === "'") { quote = char; }
  }
  return Boolean(quote || lineComment || blockComment);
}

/**
 * 判断光标前是否刚结束一个会引出表名的子句关键字。
 *
 * 用于 `FROM |`、`JOIN |`、`UPDATE |` 这类位置直接给出表清单，
 * 用户无需额外按 Ctrl+Space。
 */
function clauseBefore(text, position) {
  const head = text.slice(0, position);
  return /\b(from|join|update|into|table|describe|desc)\s+$/i.test(head);
}

/**
 * 按分号切分 SQL，返回每条语句在原文中的起止位置。
 *
 * 单引号、双引号、反引号、方括号以及行注释、块注释内的分号不参与切分，
 * 避免把字符串常量或注释内容误判为语句边界。
 */
function splitStatements(text) {
  const ranges = [];
  let start = 0;
  let quote = "";
  let lineComment = false;
  let blockComment = false;

  const push = end => {
    const raw = text.slice(start, end);
    if (raw.trim()) {
      const leading = raw.length - raw.trimStart().length;
      ranges.push({ from: start + leading, to: end - (raw.length - raw.trimEnd().length) });
    }
    start = end;
  };

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    const next = text[index + 1];

    if (lineComment) {
      if (char === "\n") { lineComment = false; }
      continue;
    }
    if (blockComment) {
      if (char === "*" && next === "/") { blockComment = false; index += 1; }
      continue;
    }
    if (quote) {
      if (char === "\\" && quote !== "]") { index += 1; continue; }
      if (quote === "]" && char === "]") {
        // SQL Server 标识符用 ]] 转义右方括号。
        if (next === "]") { index += 1; continue; }
        quote = "";
        continue;
      }
      if (quote !== "]" && char === quote) {
        // 连续两个引号是转义，不结束字符串。
        if (next === quote) { index += 1; continue; }
        quote = "";
      }
      continue;
    }

    if (char === "-" && next === "-") { lineComment = true; index += 1; continue; }
    if (char === "/" && next === "*") { blockComment = true; index += 1; continue; }
    if (char === "'" || char === '"' || char === "`") { quote = char; continue; }
    if (char === "[") { quote = "]"; continue; }
    if (char === ";") { push(index + 1); }
  }
  push(text.length);
  return ranges;
}
