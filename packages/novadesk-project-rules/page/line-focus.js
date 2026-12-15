export function scrollSourceToOffset(source, offset) {
  const mirror = document.createElement('div'); mirror.className = 'caret-measure';
  const style = getComputedStyle(source);
  for (const property of ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'fontVariant', 'lineHeight', 'letterSpacing', 'wordSpacing', 'tabSize', 'textIndent', 'paddingTop', 'paddingBottom', 'paddingLeft', 'paddingRight', 'direction', 'textAlign']) mirror.style[property] = style[property];
  mirror.style.width = `${source.clientWidth}px`;
  mirror.textContent = source.value.slice(0, offset);
  const marker = document.createElement('span'); marker.textContent = '\u200b'; mirror.append(marker);
  document.body.append(mirror);
  try { source.scrollTop = Math.max(0, marker.getBoundingClientRect().top - mirror.getBoundingClientRect().top - source.clientHeight / 4); }
  finally { mirror.remove(); }
}
