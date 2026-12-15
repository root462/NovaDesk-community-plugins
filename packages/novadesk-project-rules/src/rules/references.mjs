import { lexer } from 'marked';

const isMarkdown = target => /\.md(?:[?#].*)?$/i.test(target);

export function extractReferences(content) {
  const source = content.replace(/\r\n?/g, '\n');
  const lines = [0];
  for (let index = 0; index < source.length; index += 1) if (source[index] === '\n') lines.push(index + 1);
  const references = [];
  const lineAt = offset => {
    let lower = 0;
    let upper = lines.length;
    while (lower + 1 < upper) {
      const middle = Math.floor((lower + upper) / 2);
      if (lines[middle] <= offset) lower = middle;
      else upper = middle;
    }
    return lower + 1;
  };
  const add = (target, kind, raw, offset) => {
    if (!/^mailto:/i.test(target) && isMarkdown(target)) references.push({ target, kind, raw: raw.slice(0, 1024), line: lineAt(offset), offset });
  };
  const mapping = (raw, parent, positions, start) => {
    const exact = parent.indexOf(raw, start);
    if (exact >= 0) return { positions: positions.slice(exact, exact + raw.length), end: exact + raw.length };
    const mapped = [];
    let cursor = start;
    for (let index = 0; index < raw.length; index += 1) {
      const character = raw[index];
      const found = parent.indexOf(character, cursor);
      if (found < 0) { mapped.push(positions[Math.min(cursor, positions.length - 1)] ?? 0); continue; }
      mapped.push(positions[found]);
      cursor = found + 1;
    }
    return { positions: mapped, end: cursor };
  };
  const walk = (tokens, parent, positions) => {
    let cursor = 0;
    for (const token of tokens) {
      const raw = token.raw ?? token.text ?? '';
      const located = mapping(raw, parent, positions, cursor);
      cursor = located.end;
      if (['code', 'html', 'image', 'escape'].includes(token.type)) continue;
      if (token.type === 'link') {
        const offset = located.positions[0] ?? 0;
        const at = token.autolink && source[offset - 1] === '@' && (offset === 1 || /[\s([{]/.test(source[offset - 2]));
        add(token.href, at ? 'at' : 'link', at ? '@' + raw : raw, at ? offset - 1 : offset);
        continue;
      }
      if (token.type === 'codespan') {
        if (!/[\r\n]/.test(raw) && /[/\\]/.test(token.text)) add(token.text, 'code', raw, located.positions[0] ?? 0);
        continue;
      }
      if (token.items) { walk(token.items, raw, located.positions); continue; }
      if (token.type === 'table') {
        walk([...(token.header ?? []), ...(token.rows ?? []).flat()], raw, located.positions);
        continue;
      }
      if (token.tokens) { walk(token.tokens, raw, located.positions); continue; }
      if (token.type !== 'text') continue;
      for (const match of raw.matchAll(/(^|[\s([{，。；：！？、])@([^\s<>"'`()\[\]{}]+?\.md(?:#[^\s<>"'`()\[\]{}.,;!?，。；：！？、]*)?)(?=$|[\s)\]},;.!?，。；：！？、])/gim)) {
        const offset = match.index + match[1].length;
        add(match[2], 'at', '@' + match[2], located.positions[offset] ?? 0);
      }
    }
  };
  walk(lexer(source), source, Array.from({ length: source.length }, (_, index) => index));
  references.sort((first, second) => first.offset - second.offset);
  return references.map(({ offset, ...reference }) => reference);
}
