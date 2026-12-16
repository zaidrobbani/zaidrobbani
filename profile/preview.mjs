// Builds profile/preview.html: every card in light and dark at GitHub's README width.
// Open the file in a browser after running render.mjs.
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const dir = path.dirname(fileURLToPath(import.meta.url));
const readme = await readFile(path.join(dir, '..', 'README.md'), 'utf8');

async function inline(mode) {
  const files = [...readme.matchAll(/profile\/cards\/([\w-]+)-light\.svg/g)].map((m) => m[1]);
  let html = readme;
  for (const name of new Set(files)) {
    const svg = await readFile(path.join(dir, 'cards', `${name}-${mode}.svg`));
    const uri = `data:image/svg+xml;base64,${svg.toString('base64')}`;
    html = html.replaceAll(`profile/cards/${name}-light.svg`, uri).replaceAll(`profile/cards/${name}-dark.svg`, uri);
  }
  return html.replace(/<source[^>]*>/g, '');
}

const page = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Profile cards preview</title>
<style>
body{margin:0;font:14px system-ui,sans-serif;background:#888}
.wrap{display:flex;gap:24px;padding:24px;justify-content:center;flex-wrap:wrap}
.col{width:830px;max-width:100%;padding:24px 28px;border-radius:8px;box-sizing:border-box}
.light{background:#ffffff;color:#1f2328}.dark{background:#0d1117;color:#e6edf3}
.col h2{font-size:13px;margin:0 0 12px;opacity:.6;font-weight:500}
.col h1{font-size:2em;border-bottom:1px solid #8884;padding-bottom:.3em}
.col p{margin:0 0 8px}
img{max-width:100%;vertical-align:top}
a{color:inherit}
</style></head><body><div class="wrap">
<section class="col light"><h2>Light mode</h2>${await inline('light')}</section>
<section class="col dark"><h2>Dark mode</h2>${await inline('dark')}</section>
</div></body></html>`;
await writeFile(path.join(dir, 'preview.html'), page);
console.log('Wrote profile/preview.html');
