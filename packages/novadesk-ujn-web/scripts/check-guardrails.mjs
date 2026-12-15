/**
 * Static guardrails for the novadesk-ujn-web plugin.
 *
 * Zero dependencies, no npm packages, only `node:*` builtins.
 *
 * CLI: `node scripts/check-guardrails.mjs [--json] [--root <dir>]`
 * API: `checkGuardrails({ rootDir })` -> `{ ok, checkedFiles, rules, violations }`
 *
 * Import specifiers are extracted from a small JavaScript scanner that drops
 * comments, string-literal bodies, regex literals and template text before
 * matching, so `import 'fs'` inside a comment, a string or a regex never fires.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = path.resolve(HERE, '..');

export const RULES = Object.freeze([
  Object.freeze({
    id: 'no-external-or-bare-imports',
    description:
      'index.mjs, lib/**/*.mjs and scripts/**/*.mjs may only import relative paths (./ or ../) or node:* builtins (static import/export-from, dynamic import() and require()).',
  }),
  Object.freeze({
    id: 'layer-boundary',
    description:
      'Relative imports must stay in their layer: lib/* only into lib/, index.mjs only into lib/, scripts/* never into test/, and nothing outside the repository root.',
  }),
  Object.freeze({
    id: 'closed-package-files-graph',
    description:
      'package.json must declare no dependencies/devDependencies, every "files" entry must exist, every relative import of a shipped .mjs file must itself be shipped, and no shipped path may look like a secret or database file.',
  }),
  Object.freeze({
    id: 'unix-shebang-lf',
    description:
      'index.mjs, lib/**/*.mjs, scripts/**/*.mjs and .github/workflows/*.yml must not contain CR characters (LF line endings only).',
  }),
]);

const SECRET_PATH = /(?:^|\/)(?:\.env|.*secret.*|.*\.db)(?:$|\/)/i;
const SKIPPED_DIRS = new Set(['node_modules', '.git']);

/* ------------------------------------------------------------------ *
 * JavaScript scanner: comments, strings, templates and regex literals
 * are consumed as opaque tokens, so keyword matching only ever sees code.
 * ------------------------------------------------------------------ */

const REGEX_PRECEDING_KEYWORDS = new Set([
  'await', 'case', 'default', 'delete', 'do', 'else', 'extends', 'in',
  'instanceof', 'new', 'of', 'return', 'throw', 'typeof', 'void', 'yield',
]);

const PUNCTUATORS = [
  '>>>=', '...', '===', '!==', '**=', '<<=', '>>=', '>>>', '&&=', '||=', '??=',
  '=>', '==', '!=', '<=', '>=', '&&', '||', '??', '?.', '++', '--',
  '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<', '>>', '**',
];

const isIdentStart = (ch) => /[A-Za-z_$]/.test(ch) || ch.charCodeAt(0) >= 0x80;
const isIdentPart = (ch) => /[A-Za-z0-9_$]/.test(ch) || ch.charCodeAt(0) >= 0x80;
const isDigit = (ch) => ch >= '0' && ch <= '9';

function regexAllowed(prev) {
  if (!prev) return true;
  if (prev.type === 'ident') return REGEX_PRECEDING_KEYWORDS.has(prev.value);
  if (prev.type === 'number' || prev.type === 'string' || prev.type === 'template' || prev.type === 'regex') {
    return false;
  }
  return prev.value !== ')' && prev.value !== ']' && prev.value !== '++' && prev.value !== '--';
}

/** Tokenize `source`; comments are dropped, literals become opaque tokens. */
function scanJs(source) {
  const tokens = [];
  const n = source.length;
  let i = 0;
  let line = 1;
  let decoded = '';

  const move = (to) => {
    const end = Math.min(to, n);
    for (let k = i; k < end; k++) if (source.charCodeAt(k) === 10) line++;
    i = end;
  };

  const push = (type, start, startLine, value) => {
    tokens.push({
      type,
      value: value === undefined ? source.slice(start, i) : value,
      start,
      end: i,
      line: startLine,
    });
  };

  const scanString = (quote) => {
    let j = i + 1;
    let value = '';
    while (j < n) {
      const ch = source[j];
      if (ch === '\\') {
        value += source[j + 1] ?? '';
        j += 2;
        continue;
      }
      if (ch === quote || ch === '\n') break;
      value += ch;
      j++;
    }
    move(j + 1);
    decoded = value;
  };

  const scanRegex = () => {
    let j = i + 1;
    let inClass = false;
    while (j < n) {
      const ch = source[j];
      if (ch === '\\') {
        j += 2;
        continue;
      }
      if (ch === '\n') break;
      if (inClass) {
        if (ch === ']') inClass = false;
        j++;
        continue;
      }
      if (ch === '[') {
        inClass = true;
        j++;
        continue;
      }
      if (ch === '/') {
        j++;
        while (j < n && /[a-z]/i.test(source[j])) j++;
        break;
      }
      j++;
    }
    move(j);
  };

  const scanToken = () => {
    const ch = source[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f' || ch === '\v' || ch === '\uFEFF') {
      move(i + 1);
      return;
    }
    if (ch === '/' && source[i + 1] === '/') {
      const j = source.indexOf('\n', i);
      move(j === -1 ? n : j);
      return;
    }
    if (ch === '/' && source[i + 1] === '*') {
      const j = source.indexOf('*/', i + 2);
      move(j === -1 ? n : j + 2);
      return;
    }
    const start = i;
    const startLine = line;
    if (ch === '"' || ch === "'") {
      scanString(ch);
      push('string', start, startLine, decoded);
      return;
    }
    if (ch === '`') {
      scanTemplate();
      push('template', start, startLine);
      return;
    }
    if (ch === '/' && regexAllowed(tokens[tokens.length - 1])) {
      scanRegex();
      push('regex', start, startLine);
      return;
    }
    if (isIdentStart(ch)) {
      let j = i + 1;
      while (j < n && isIdentPart(source[j])) j++;
      move(j);
      push('ident', start, startLine);
      return;
    }
    if (isDigit(ch) || (ch === '.' && isDigit(source[i + 1]))) {
      let j = i + 1;
      while (j < n && /[0-9a-zA-Z_.]/.test(source[j])) {
        if ((source[j] === 'e' || source[j] === 'E') && (source[j + 1] === '+' || source[j + 1] === '-')) {
          j += 2;
          continue;
        }
        j++;
      }
      move(j);
      push('number', start, startLine);
      return;
    }
    const punct = PUNCTUATORS.find((p) => source.startsWith(p, i)) ?? ch;
    move(i + punct.length);
    push('punct', start, startLine);
  };

  const scanBraced = () => {
    let depth = 0;
    while (i < n) {
      const ch = source[i];
      if (ch === '{') depth++;
      else if (ch === '}') {
        if (depth === 0) {
          move(i + 1);
          return;
        }
        depth--;
      }
      scanToken();
    }
  };

  function scanTemplate() {
    move(i + 1);
    while (i < n) {
      const ch = source[i];
      if (ch === '\\') {
        move(i + 2);
        continue;
      }
      if (ch === '`') {
        move(i + 1);
        return;
      }
      if (ch === '$' && source[i + 1] === '{') {
        move(i + 2);
        scanBraced();
        continue;
      }
      move(i + 1);
    }
  }

  while (i < n) scanToken();
  return tokens;
}

const isPunct = (token, value) => Boolean(token) && token.type === 'punct' && token.value === value;

/** `import ... from 'x'` / `export ... from 'x'` / `import 'x'` after a keyword. */
function findFromSpecifier(tokens, from) {
  const limit = Math.min(tokens.length, from + 64);
  for (let j = from; j < limit; j++) {
    const token = tokens[j];
    const prev = tokens[j - 1];
    if (token.type === 'string') {
      if (j === from) return token; // side-effect import
      return prev && prev.type === 'ident' && prev.value === 'from' ? token : null;
    }
    if (token.type === 'ident' && (token.value === 'import' || token.value === 'export')) return null;
    if (token.type === 'punct' && (token.value === ';' || token.value === '=' || token.value === '(' || token.value === ')')) {
      return null;
    }
  }
  return null;
}

/** Every module specifier of a scanned source, with its 1-based line. */
function collectSpecifiers(tokens) {
  const out = [];
  for (let k = 0; k < tokens.length; k++) {
    const token = tokens[k];
    if (token.type !== 'ident') continue;
    if (isPunct(tokens[k - 1], '.')) continue; // member access, e.g. `foo.import`
    if (token.value === 'import') {
      const next = tokens[k + 1];
      if (!next) continue;
      if (isPunct(next, '.')) continue; // import.meta
      if (isPunct(next, '(')) {
        const arg = tokens[k + 2];
        if (arg && arg.type === 'string') {
          out.push({ specifier: arg.value, line: token.line, kind: 'dynamic import()' });
        }
        continue;
      }
      const spec = findFromSpecifier(tokens, k + 1);
      if (spec) out.push({ specifier: spec.value, line: spec.line, kind: 'static import' });
    } else if (token.value === 'export') {
      const spec = findFromSpecifier(tokens, k + 1);
      if (spec) out.push({ specifier: spec.value, line: spec.line, kind: 'export ... from' });
    } else if (token.value === 'require') {
      if (isPunct(tokens[k + 1], '(')) {
        const arg = tokens[k + 2];
        if (arg && arg.type === 'string') out.push({ specifier: arg.value, line: token.line, kind: 'require()' });
      }
    }
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * Filesystem helpers
 * ------------------------------------------------------------------ */

const statOrNull = (p) => {
  try {
    return fs.statSync(p);
  } catch {
    return null;
  }
};
const isFile = (p) => statOrNull(p)?.isFile() === true;
const isDir = (p) => statOrNull(p)?.isDirectory() === true;

function walkFiles(dirAbs, out = []) {
  let entries;
  try {
    entries = fs.readdirSync(dirAbs, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    if (SKIPPED_DIRS.has(entry.name)) continue;
    const abs = path.join(dirAbs, entry.name);
    if (entry.isDirectory()) walkFiles(abs, out);
    else if (entry.isFile()) out.push(abs);
  }
  return out;
}

/** Repo-relative POSIX path, or null when `abs` escapes `root`. */
function toRel(root, abs) {
  const rel = path.relative(root, abs);
  if (rel === '' || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) return null;
  return rel.split(path.sep).join('/');
}

function isInside(parentAbs, childAbs) {
  const rel = path.relative(parentAbs, childAbs);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

const isRelative = (spec) => spec.startsWith('./') || spec.startsWith('../');
const isNodeBuiltin = (spec) => spec.startsWith('node:');

function resolveRelativeImport(fromAbs, spec) {
  const base = path.resolve(path.dirname(fromAbs), spec);
  const candidates = path.extname(base)
    ? [base]
    : [base, `${base}.mjs`, `${base}.js`, `${base}.cjs`, path.join(base, 'index.mjs'), path.join(base, 'index.js')];
  for (const candidate of candidates) if (isFile(candidate)) return candidate;
  return base;
}

function lineOfKey(text, key) {
  const idx = text.indexOf(`"${key}"`);
  if (idx === -1) return 1;
  let line = 1;
  for (let k = 0; k < idx; k++) if (text.charCodeAt(k) === 10) line++;
  return line;
}

/* ------------------------------------------------------------------ *
 * Rules
 * ------------------------------------------------------------------ */

function collectJsTargets(root) {
  const targets = [];
  const indexAbs = path.join(root, 'index.mjs');
  if (isFile(indexAbs)) targets.push(indexAbs);
  for (const dir of ['lib', 'scripts']) {
    const dirAbs = path.join(root, dir);
    if (!isDir(dirAbs)) continue;
    for (const abs of walkFiles(dirAbs)) if (abs.endsWith('.mjs')) targets.push(abs);
  }
  return targets;
}

function collectWorkflowTargets(root) {
  const dirAbs = path.join(root, '.github', 'workflows');
  if (!isDir(dirAbs)) return [];
  let entries;
  try {
    entries = fs.readdirSync(dirAbs, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter((e) => e.isFile() && e.name.endsWith('.yml'))
    .map((e) => path.join(dirAbs, e.name))
    .sort();
}

export function checkGuardrails({ rootDir } = {}) {
  const root = path.resolve(rootDir ?? DEFAULT_ROOT);
  const byRule = new Map(RULES.map((rule) => [rule.id, []]));
  const report = (rule, file, line, message, fix) => byRule.get(rule).push({ rule, file, line, message, fix });

  const checked = new Set();
  const textCache = new Map();
  const readText = (abs) => {
    if (!textCache.has(abs)) textCache.set(abs, fs.readFileSync(abs, 'utf8'));
    return textCache.get(abs);
  };
  const parseFile = (abs) => {
    const source = readText(abs);
    const rel = toRel(root, abs) ?? abs;
    checked.add(rel);
    return { rel, source, specifiers: collectSpecifiers(scanJs(source)) };
  };

  const jsTargets = collectJsTargets(root);
  const parsed = new Map(jsTargets.map((abs) => [abs, parseFile(abs)]));

  // Rule 1 + rule 2.
  for (const [abs, entry] of parsed) {
    const inLib = isInside(path.join(root, 'lib'), abs);
    const inScripts = isInside(path.join(root, 'scripts'), abs);
    const isIndex = path.resolve(abs) === path.join(root, 'index.mjs');
    for (const { specifier, line, kind } of entry.specifiers) {
      if (!isRelative(specifier) && !isNodeBuiltin(specifier)) {
        report(
          'no-external-or-bare-imports',
          entry.rel,
          line,
          `${kind} of bare specifier "${specifier}"`,
          'import a relative path (./ or ../) or a node:* builtin',
        );
        continue;
      }
      if (!isRelative(specifier)) continue;
      const targetAbs = resolveRelativeImport(abs, specifier);
      const targetRel = toRel(root, targetAbs);
      if (targetRel === null) {
        report(
          'layer-boundary',
          entry.rel,
          line,
          `"${specifier}" resolves outside the repository root`,
          'keep the import inside the repository',
        );
      } else if (inLib && !isInside(path.join(root, 'lib'), targetAbs)) {
        report(
          'layer-boundary',
          entry.rel,
          line,
          `"${specifier}" resolves to "${targetRel}", outside lib/`,
          'lib/* may only import from lib/',
        );
      } else if (isIndex && !isInside(path.join(root, 'lib'), targetAbs)) {
        report(
          'layer-boundary',
          entry.rel,
          line,
          `"${specifier}" resolves to "${targetRel}", outside lib/`,
          'index.mjs may only import from lib/',
        );
      } else if (inScripts && isInside(path.join(root, 'test'), targetAbs)) {
        report(
          'layer-boundary',
          entry.rel,
          line,
          `"${specifier}" resolves to "${targetRel}" inside test/`,
          'scripts/* may not import from test/',
        );
      }
    }
  }

  // Rule 3.
  const pkgAbs = path.join(root, 'package.json');
  const pkgStat = statOrNull(pkgAbs);
  let pkg = null;
  if (!pkgStat?.isFile()) {
    report(
      'closed-package-files-graph',
      'package.json',
      1,
      'package.json not found',
      'add a package.json with an explicit "files" allow-list',
    );
  } else {
    const pkgText = readText(pkgAbs);
    checked.add('package.json');
    try {
      pkg = JSON.parse(pkgText);
    } catch (error) {
      report(
        'closed-package-files-graph',
        'package.json',
        1,
        `package.json is not valid JSON: ${error.message}`,
        'fix the JSON syntax',
      );
    }
  }

  if (pkg && typeof pkg === 'object') {
    for (const field of ['dependencies', 'devDependencies']) {
      const value = pkg[field];
      if (value === undefined || value === null) continue;
      const isPlainObject = typeof value === 'object' && !Array.isArray(value);
      const names = isPlainObject ? Object.keys(value) : [];
      if (isPlainObject && names.length === 0) continue;
      report(
        'closed-package-files-graph',
        'package.json',
        lineOfKey(readText(pkgAbs), field),
        isPlainObject
          ? `package.json "${field}" must be empty (found ${names.length}: ${names.slice(0, 5).join(', ')})`
          : `package.json "${field}" must be an object`,
        `remove "${field}"; this package ships zero dependencies`,
      );
    }

    const filesField = pkg.files;
    if (filesField !== undefined && !Array.isArray(filesField)) {
      report(
        'closed-package-files-graph',
        'package.json',
        lineOfKey(readText(pkgAbs), 'files'),
        'package.json "files" must be an array of paths',
        'declare an explicit "files" allow-list',
      );
    }

    const shipped = new Set();
    for (const raw of Array.isArray(filesField) ? filesField : []) {
      if (typeof raw !== 'string') {
        report(
          'closed-package-files-graph',
          'package.json',
          lineOfKey(readText(pkgAbs), 'files'),
          '"files" entries must be strings',
          'use repo-relative path strings',
        );
        continue;
      }
      const entry = raw.replace(/\\/g, '/').replace(/\/+$/, '');
      if (entry === '') continue;
      const abs = path.resolve(root, entry);
      const rel = toRel(root, abs);
      if (rel === null) {
        report(
          'closed-package-files-graph',
          'package.json',
          lineOfKey(readText(pkgAbs), raw),
          `"files" entry "${raw}" resolves outside the repository root`,
          'only ship paths inside the repository',
        );
        continue;
      }
      const stat = statOrNull(abs);
      if (!stat) {
        report(
          'closed-package-files-graph',
          'package.json',
          lineOfKey(readText(pkgAbs), raw),
          `"files" entry "${raw}" does not exist on disk`,
          'ship only paths that exist, or remove the entry',
        );
        continue;
      }
      if (stat.isDirectory()) {
        for (const fileAbs of walkFiles(abs)) {
          const fileRel = toRel(root, fileAbs);
          if (fileRel) shipped.add(fileRel);
        }
      } else {
        shipped.add(rel);
      }
    }

    for (const rel of [...shipped].sort()) {
      if (!SECRET_PATH.test(rel)) continue;
      report(
        'closed-package-files-graph',
        rel,
        1,
        `shipped path "${rel}" looks like a secret or database file`,
        'remove it from "files" and keep it out of the package',
      );
    }

    const seeds = [...shipped].filter((rel) => rel.endsWith('.mjs'));
    if (isFile(path.join(root, 'index.mjs'))) seeds.push('index.mjs');
    const seen = new Set();
    const queue = [...seeds];
    while (queue.length > 0) {
      const rel = queue.pop();
      if (seen.has(rel)) continue;
      seen.add(rel);
      const abs = path.join(root, ...rel.split('/'));
      if (!isFile(abs)) continue;
      const entry = parsed.get(abs) ?? parseFile(abs);
      for (const { specifier, line } of entry.specifiers) {
        if (!isRelative(specifier)) continue;
        const targetAbs = resolveRelativeImport(abs, specifier);
        const targetRel = toRel(root, targetAbs);
        if (targetRel === null || !isFile(targetAbs)) continue;
        if (!shipped.has(targetRel)) {
          report(
            'closed-package-files-graph',
            rel,
            line,
            `relative import "${specifier}" resolves to "${targetRel}", which is not shipped by "files"`,
            `add "${targetRel}" (or a parent directory) to "files", or drop the import`,
          );
          continue;
        }
        if (targetRel.endsWith('.mjs')) queue.push(targetRel);
      }
    }
  }

  // Rule 4.
  for (const abs of [...jsTargets, ...collectWorkflowTargets(root)]) {
    const text = readText(abs);
    const rel = toRel(root, abs) ?? abs;
    checked.add(rel);
    const first = text.indexOf('\r');
    if (first === -1) continue;
    let line = 1;
    for (let k = 0; k < first; k++) if (text.charCodeAt(k) === 10) line++;
    const count = text.split('\r').length - 1;
    report(
      'unix-shebang-lf',
      rel,
      line,
      `file contains ${count} CR character(s), first at line ${line}`,
      'rewrite the file with LF line endings (*.mjs text eol=lf)',
    );
  }

  const violations = RULES.flatMap((rule) => byRule.get(rule.id));
  return {
    ok: violations.length === 0,
    checkedFiles: [...checked].sort(),
    rules: RULES,
    violations,
  };
}

/* ------------------------------------------------------------------ *
 * CLI
 * ------------------------------------------------------------------ */

const USAGE = 'usage: node scripts/check-guardrails.mjs [--json] [--root <dir>]';

function main(argv) {
  let json = false;
  let rootDir = DEFAULT_ROOT;
  for (let k = 0; k < argv.length; k++) {
    const arg = argv[k];
    if (arg === '--json') json = true;
    else if (arg === '--root') rootDir = argv[++k];
    else if (arg === '--help' || arg === '-h') {
      process.stdout.write(`${USAGE}\n`);
      return 0;
    } else {
      process.stderr.write(`unknown argument: ${arg}\n${USAGE}\n`);
      return 2;
    }
  }

  const result = checkGuardrails({ rootDir });
  if (json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    const lines = [`guardrails: ${result.rules.length} rules, ${result.checkedFiles.length} files checked`];
    for (const v of result.violations) {
      lines.push(`✖ [${v.rule}] ${v.file}:${v.line}`, `  ${v.message}`, `  fix: ${v.fix}`);
    }
    lines.push(result.ok ? '✔ no violations' : `✖ ${result.violations.length} violation(s)`);
    process.stdout.write(`${lines.join('\n')}\n`);
  }
  return result.ok ? 0 : 1;
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
const selfPath = fileURLToPath(import.meta.url);
const isMain =
  invokedPath === selfPath || (process.platform === 'win32' && invokedPath.toLowerCase() === selfPath.toLowerCase());
if (isMain) process.exitCode = main(process.argv.slice(2));
