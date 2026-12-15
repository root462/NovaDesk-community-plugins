import { readFile } from 'node:fs/promises';

export async function bootstrap(token, epoch) {
  const html = await readFile(new URL('../../page/workspace.html', import.meta.url), 'utf8');
  return html.replace('</head>', `<meta name="rules-token" content="${token}"><meta name="rules-epoch" content="${epoch}"><meta name="rules-api" content="./api/v1/"></head>`);
}
