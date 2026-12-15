import { marked } from '../vendor/marked.js';
import DOMPurify from '../vendor/purify.js';
export function renderPreview(container, content) {
  const renderer = new marked.Renderer(); renderer.html = () => '';
  container.innerHTML = DOMPurify.sanitize(marked.parse(content, { renderer, async: false }), { ALLOWED_TAGS: ['p', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'strong', 'em', 'del', 'blockquote', 'pre', 'code', 'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'a'], ALLOWED_ATTR: [] });
}
