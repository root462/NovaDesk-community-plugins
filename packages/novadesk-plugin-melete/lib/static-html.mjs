export function isStaticHtml(raw) {
  if (typeof raw !== 'string') return false
  const markup = raw.replace(/<!--[\s\S]*?-->/g, '')
  const tags = markup.match(/<[a-z](?:"[^"]*"|'[^']*'|[^'"<>])*>/gi) || []
  const styles = markup.match(/<style\b[^>]*>[\s\S]*?<\/style>/gi) || []
  return !tags.some(tag => (
    /^<(?:script|link|iframe|frame|object|embed|base|form|input|audio|video|source|track|image|use|foreignobject|animate|animatetransform|set|feimage)\b/i.test(tag) ||
    /\s(?:on[a-z]+|src|srcset|xlink:href|ping|action|formaction|poster|data)\s*=/i.test(tag) ||
    /\shref\s*=(?!\s*["']#[a-z][\w-]*["'])/i.test(tag) ||
    /^<meta\b[^>]*http-equiv\s*=\s*["']?refresh/i.test(tag) ||
    /\sstyle\s*=.*(?:@import\b|url\s*\()/i.test(tag)
  )) && !styles.some(style => /@import\b|url\s*\(/i.test(style))
}
