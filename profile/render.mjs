// Draws every profile card as an animated SVG (light + dark) into profile/cards/
// and writes README.md. No JavaScript inside the SVGs: CSS keyframes only.
import { readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import path from 'node:path';
import sharp from 'sharp';
import subsetFont from 'subset-font';
import * as simpleIcons from 'simple-icons';

const require = createRequire(import.meta.url);
const dir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(dir, '..');
const cfg = JSON.parse(await readFile(path.join(dir, 'config.json'), 'utf8'));
const cardsDir = path.join(dir, 'cards');
const MODES = ['light', 'dark'];

// ---------- data ----------
const dataFile = path.join(dir, 'data', 'github.json');
const real = existsSync(dataFile) ? JSON.parse(await readFile(dataFile, 'utf8')) : null;
const data = real ?? sampleData();
const isSample = !real;

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hashSeed(s) { let h = 2166136261; for (const c of s) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }

function sampleData() {
  const r = rng(7);
  const days = [];
  const end = new Date(); end.setUTCHours(0, 0, 0, 0);
  const start = new Date(end); start.setUTCDate(start.getUTCDate() - 364 - end.getUTCDay());
  for (let d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    const busy = r() < 0.55;
    days.push({ date: d.toISOString().slice(0, 10), count: busy ? Math.floor(r() * r() * 14) + 1 : 0, weekday: d.getUTCDay() });
  }
  // a clear streak so the animation has something to show
  for (let i = 200; i < 232; i++) if (days[i].count === 0) days[i].count = 2;
  return {
    stats: { commits: 640, prs: 48, issues: 12, stars: 9, repos: 27, followers: 30 },
    languages: [
      { name: 'TypeScript', bytes: 480 }, { name: 'JavaScript', bytes: 140 }, { name: 'Kotlin', bytes: 120 },
      { name: 'Python', bytes: 100 }, { name: 'CSS', bytes: 90 }, { name: 'Java', bytes: 70 },
    ],
    calendar: { total: days.reduce((s, d) => s + d.count, 0), days },
  };
}

// ---------- colour ----------
const hex2rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const rgb2hex = (c) => '#' + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('').toUpperCase();
const mix = (a, b, t) => rgb2hex(hex2rgb(a).map((v, i) => v + (hex2rgb(b)[i] - v) * t));
function rampN(stops, n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const p = (i / (n - 1)) * (stops.length - 1);
    const k = Math.min(stops.length - 2, Math.floor(p));
    out.push(mix(stops[k], stops[k + 1], p - k));
  }
  return out;
}
function theme(mode) {
  const c = cfg.colors[mode];
  const sq = c.squares; // empty .. full
  return {
    ...c,
    accent: sq[3],
    hot: sq[4],
    sq,
    face: rampN(sq.slice(1), 7), // 7 shades for the portrait
    langs: mode === 'light'
      ? [sq[4], sq[3], sq[2], sq[1], c.muted, c.border]
      : [sq[4], sq[3], sq[2], sq[1], c.muted, '#4A3436'],
  };
}

// ---------- text helpers ----------
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const CW = 0.6; // JetBrains Mono advance width per font-size
function wrap(text, size, width) {
  const max = Math.floor(width / (size * CW));
  const lines = []; let line = '';
  for (const w of text.split(/\s+/)) {
    if ((line + ' ' + w).trim().length > max) { if (line) lines.push(line); line = w; } else line = (line + ' ' + w).trim();
  }
  if (line) lines.push(line);
  return lines;
}
function fit(text, size, width) {
  const max = Math.floor(width / (size * CW));
  return text.length <= max ? text : text.slice(0, max - 1) + '…';
}

// ---------- fonts ----------
const fontDir = path.join(path.dirname(require.resolve('@fontsource/jetbrains-mono/package.json')), 'files');
const FONT400 = await readFile(path.join(fontDir, 'jetbrains-mono-latin-400-normal.woff2'));
const FONT700 = await readFile(path.join(fontDir, 'jetbrains-mono-latin-700-normal.woff2'));
async function fontCss(chars) {
  const text = [...new Set(chars + ' ')].join('');
  const [a, b] = await Promise.all([
    subsetFont(FONT400, text, { targetFormat: 'woff2' }),
    subsetFont(FONT700, text, { targetFormat: 'woff2' }),
  ]);
  return `@font-face{font-family:JBM;font-weight:400;src:url(data:font/woff2;base64,${a.toString('base64')}) format('woff2')}` +
    `@font-face{font-family:JBM;font-weight:700;src:url(data:font/woff2;base64,${b.toString('base64')}) format('woff2')}`;
}

// ---------- card shell ----------
// Every animated element has class "an" plus one keyframe class and a delay.
// Each card loops with period T: build (delays), hold, clear, build again.
function baseCss(t, T) {
  const hold = 'opacity:1;transform:none';
  return `
text{font-family:JBM,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;fill:${t.text}}
.m{fill:${t.muted}}.b{font-weight:700}.ac{fill:${t.accent}}
.an{transform-box:fill-box;transform-origin:center;animation-duration:${T}s;animation-iteration-count:infinite;animation-fill-mode:backwards;animation-timing-function:cubic-bezier(.2,.8,.2,1)}
.pop{animation-name:pop}.drop{animation-name:drop}.flip{animation-name:flip}.fade{animation-name:fade}.rise{animation-name:rise}
.draw{animation-name:draw;stroke-dasharray:1;animation-timing-function:linear}
.lit{animation-name:lit}
@keyframes pop{0%{opacity:0;transform:scale(.2)}4%,86%{${hold}}93%,100%{opacity:0;transform:scale(.2)}}
@keyframes drop{0%{opacity:0;transform:translateY(-70px)}6%,86%{${hold}}93%,100%{opacity:0;transform:translateY(0)}}
@keyframes flip{0%{opacity:0;transform:scaleX(0)}6%,86%{${hold}}93%,100%{opacity:0;transform:scaleX(0)}}
@keyframes fade{0%{opacity:0}6%,86%{opacity:1}93%,100%{opacity:0}}
@keyframes rise{0%{opacity:0;transform:translateY(10px)}6%,86%{${hold}}93%,100%{opacity:0;transform:translateY(0)}}
@keyframes draw{0%{stroke-dashoffset:1}22%,86%{stroke-dashoffset:0}93%,100%{stroke-dashoffset:1}}
@keyframes lit{0%{opacity:0}3%,80%{opacity:1}88%,100%{opacity:0}}
@media (prefers-reduced-motion:reduce){.an{animation:none!important}}`;
}
const A = (cls, delay) => `class="an ${cls}" style="animation-delay:${delay.toFixed(2)}s"`;

function makeCtx(mode) { return { t: theme(mode), mode, chars: '', css: '' }; }
function txt(ctx, x, y, s, { size = 16, cls = '', anchor, anim } = {}) {
  ctx.chars += s;
  return `<text x="${x}" y="${y}" font-size="${size}"${cls ? ` class="${cls}"` : ''}${anchor ? ` text-anchor="${anchor}"` : ''}>` +
    (anim ? `<tspan ${anim}>${esc(s)}</tspan>` : esc(s)) + '</text>';
}
// animated text: wrap in a <g> so the whole line fades/rises
const gA = (anim, inner) => `<g ${anim}>${inner}</g>`;

async function finish(ctx, w, h, title, body, { T = 12, sample = false } = {}) {
  const t = ctx.t;
  let label = '';
  if (sample) {
    const s = 'Sample data';
    label = txt(ctx, w - 24, h - 18, s, { size: 13, cls: 'm', anchor: 'end' });
  }
  ctx.chars += title;
  const css = (await fontCss(ctx.chars)) + baseCss(t, T) + ctx.css;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(title)}">` +
    `<title>${esc(title)}</title><style>${css}</style>` +
    `<rect x=".5" y=".5" width="${w - 1}" height="${h - 1}" rx="16" fill="${t.card}" stroke="${t.border}"/>` +
    body + label + '</svg>';
}
function heading(ctx, x, y, title, right) {
  const t = ctx.t;
  let s = '';
  for (let i = 0; i < 3; i++) s += `<rect x="${x + i * 13}" y="${y - 15}" width="10" height="10" rx="2" fill="${t.sq[2 + i]}" ${A('pop', i * 0.08)}/>`;
  s += gA(A('fade', 0.1), txt(ctx, x + 50, y - 5, title, { size: 22, cls: 'b' }));
  if (right) s += gA(A('fade', 0.2), txt(ctx, ctx.w - x, y - 5, right, { size: 15, cls: 'm', anchor: 'end' }));
  return s;
}

// ---------- 5x7 pixel font ----------
const G = {
  A: ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'], B: ['####.', '#...#', '#...#', '####.', '#...#', '#...#', '####.'],
  C: ['.###.', '#...#', '#....', '#....', '#....', '#...#', '.###.'], D: ['####.', '#...#', '#...#', '#...#', '#...#', '#...#', '####.'],
  E: ['#####', '#....', '#....', '####.', '#....', '#....', '#####'], F: ['#####', '#....', '#....', '####.', '#....', '#....', '#....'],
  G: ['.###.', '#...#', '#....', '#.###', '#...#', '#...#', '.####'], H: ['#...#', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  I: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '#####'], J: ['..###', '...#.', '...#.', '...#.', '#..#.', '#..#.', '.##..'],
  K: ['#...#', '#..#.', '#.#..', '##...', '#.#..', '#..#.', '#...#'], L: ['#....', '#....', '#....', '#....', '#....', '#....', '#####'],
  M: ['#...#', '##.##', '#.#.#', '#.#.#', '#...#', '#...#', '#...#'], N: ['#...#', '##..#', '#.#.#', '#..##', '#...#', '#...#', '#...#'],
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'], P: ['####.', '#...#', '#...#', '####.', '#....', '#....', '#....'],
  Q: ['.###.', '#...#', '#...#', '#...#', '#.#.#', '#..#.', '.##.#'], R: ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'],
  S: ['.####', '#....', '#....', '.###.', '....#', '....#', '####.'], T: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'],
  U: ['#...#', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'], V: ['#...#', '#...#', '#...#', '#...#', '#...#', '.#.#.', '..#..'],
  W: ['#...#', '#...#', '#...#', '#.#.#', '#.#.#', '##.##', '#...#'], X: ['#...#', '#...#', '.#.#.', '..#..', '.#.#.', '#...#', '#...#'],
  Y: ['#...#', '#...#', '.#.#.', '..#..', '..#..', '..#..', '..#..'], Z: ['#####', '....#', '...#.', '..#..', '.#...', '#....', '#####'],
  0: ['.###.', '#...#', '#..##', '#.#.#', '##..#', '#...#', '.###.'], 1: ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '.###.'],
  2: ['.###.', '#...#', '....#', '...#.', '..#..', '.#...', '#####'], 3: ['####.', '....#', '....#', '.###.', '....#', '....#', '####.'],
  4: ['...#.', '..##.', '.#.#.', '#..#.', '#####', '...#.', '...#.'], 5: ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.'],
  6: ['.###.', '#....', '#....', '####.', '#...#', '#...#', '.###.'], 7: ['#####', '....#', '...#.', '..#..', '.#...', '.#...', '.#...'],
  8: ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'], 9: ['.###.', '#...#', '#...#', '.####', '....#', '....#', '.###.'],
  ' ': ['.....', '.....', '.....', '.....', '.....', '.....', '.....'], '-': ['.....', '.....', '.....', '#####', '.....', '.....', '.....'],
  '.': ['.....', '.....', '.....', '.....', '.....', '.....', '..#..'],
};

// ---------- portrait ----------
async function portrait() {
  const N = 40;
  const a = cfg.avatar ?? {};
  let img = sharp(path.join(dir, a.file ?? 'avatar.jpg')).rotate();
  if (a.crop) img = img.extract({ left: a.crop.left, top: a.crop.top, width: a.crop.size, height: a.crop.size });
  const { data: px } = await img.resize(N, N, { fit: 'cover', position: 'attention' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const at = (i) => [px[i * 3], px[i * 3 + 1], px[i * 3 + 2]];
  const hsv = ([r, g, b]) => {
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    let h = 0;
    if (d) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [(h * 60 + 360) % 360, mx ? d / mx : 0, mx / 255];
  };
  // background colour = median of the border pixels
  const border = [];
  for (let i = 0; i < N; i++) border.push(i, (N - 1) * N + i, i * N, i * N + N - 1);
  const med = [0, 1, 2].map((k) => border.map((i) => at(i)[k]).sort((x, y) => x - y)[border.length >> 1]);
  const [bh, bs] = hsv(med);
  const tol = a.backgroundTolerance ?? 60;
  const isBgColour = (i) => {
    const p = at(i);
    if (Math.hypot(p[0] - med[0], p[1] - med[1], p[2] - med[2]) < tol) return true;
    if (bs > 0.45) { // saturated background (coloured wall/curtain): match by hue
      const [h, s] = hsv(p);
      const dh = Math.min(Math.abs(h - bh), 360 - Math.abs(h - bh));
      return s > 0.5 && dh < 22;
    }
    return false;
  };
  // flood fill from the border so holes inside the face stay
  const bg = new Uint8Array(N * N);
  const stack = border.filter(isBgColour);
  stack.forEach((i) => (bg[i] = 1));
  while (stack.length) {
    const i = stack.pop(), x = i % N, y = (i / N) | 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= N || ny >= N) continue;
      const j = ny * N + nx;
      if (!bg[j] && isBgColour(j)) { bg[j] = 1; stack.push(j); }
    }
  }
  const lum = (i) => { const [r, g, b] = at(i); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const fg = [];
  for (let i = 0; i < N * N; i++) if (!bg[i]) fg.push(lum(i));
  fg.sort((x, y) => x - y);
  const lo = fg[Math.floor(fg.length * 0.04)] ?? 0, hi = fg[Math.floor(fg.length * 0.96)] ?? 255;
  const cells = [];
  for (let i = 0; i < N * N; i++) {
    const v = bg[i] ? -1 : Math.max(0, Math.min(1, (lum(i) - lo) / Math.max(1, hi - lo)));
    cells.push(v); // -1 empty, 0 dark .. 1 bright
  }
  return { N, cells };
}

// ---------- cards ----------
async function cardHeader(mode, P) {
  const ctx = makeCtx(mode), t = ctx.t; ctx.w = 1280;
  let s = '';
  // portrait: 40x40, cell 9
  const c = 9, ox = 34, oy = 30;
  for (let i = 0; i < P.N * P.N; i++) {
    const x = i % P.N, y = (i / P.N) | 0, v = P.cells[i];
    let fill;
    if (v < 0) fill = t.sq[0];
    else {
      const lvl = Math.min(6, Math.floor((mode === 'light' ? 1 - v : v) * 7));
      fill = t.face[lvl];
    }
    const d = (x + y) * 0.03 + ((i * 7919) % 13) * 0.012;
    s += `<rect x="${ox + x * c}" y="${oy + y * c}" width="${c - 1.5}" height="${c - 1.5}" rx="1.6" fill="${fill}" ${A('pop', d)}/>`;
  }
  // name on a contribution grid
  const name = cfg.name.toUpperCase().slice(0, 8).split('').filter((ch) => G[ch]);
  const nameCols = name.length * 6 - 1;
  const cols = Math.max(nameCols + 8, 28), rows = 11;
  const gx0 = 440, gw = 1280 - gx0 - 40;
  const cell = Math.min(26, Math.floor(gw / cols));
  const gx = gx0 + Math.floor((gw - cols * cell) / 2), gy = 40;
  const on = new Set();
  const c0 = Math.floor((cols - nameCols) / 2), r0 = 2;
  name.forEach((ch, k) => G[ch].forEach((row, ry) => [...row].forEach((p, rx) => { if (p === '#') on.add(`${c0 + k * 6 + rx},${r0 + ry}`); })));
  const r = rng(hashSeed(cfg.username));
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    const q = r();
    const lvl = q < 0.74 ? 0 : q < 0.95 ? 1 : 2;
    s += `<rect x="${gx + x * cell}" y="${gy + y * cell}" width="${cell - 4}" height="${cell - 4}" rx="3" fill="${t.sq[lvl]}" ${A('pop', x * 0.025 + y * 0.02)}/>`;
  }
  for (const key of on) {
    const [x, y] = key.split(',').map(Number);
    s += `<rect x="${gx + x * cell}" y="${gy + y * cell}" width="${cell - 4}" height="${cell - 4}" rx="3" fill="${t.hot}" ${A('pop', 1.4 + (x - c0) * 0.06 + y * 0.015)}/>`;
  }
  // soft light sweeping across the name
  const gwid = cols * cell, ghei = rows * cell;
  ctx.css += `.sweep{opacity:0;animation-name:sweep;animation-timing-function:ease-in-out}
@keyframes sweep{0%,24%{opacity:0;transform:translateX(0)}27%{opacity:1}44%{opacity:1}48%,100%{opacity:0;transform:translateX(${gwid + 160}px)}}`;
  s += `<defs><linearGradient id="sw" x1="0" x2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity="${mode === 'light' ? 0.55 : 0.22}"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>` +
    `<clipPath id="gc"><rect x="${gx}" y="${gy}" width="${gwid}" height="${ghei}"/></clipPath></defs>` +
    `<g clip-path="url(#gc)"><rect x="${gx - 160}" y="${gy}" width="160" height="${ghei}" fill="url(#sw)" class="an sweep"/></g>`;
  // role, location
  const ty = gy + ghei + 46;
  s += gA(A('rise', 2.2), txt(ctx, gx, ty, fit(cfg.role, 26, gwid), { size: 26, cls: 'b' }));
  s += gA(A('rise', 2.4),
    `<rect x="${gx}" y="${ty + 22}" width="12" height="12" rx="2" fill="${t.accent}"/>` +
    txt(ctx, gx + 22, ty + 33, `${cfg.location}  ·  @${cfg.username}`, { size: 17, cls: 'm' }));
  return finish(ctx, 1280, 420, `${cfg.fullName ?? cfg.name}: ${cfg.role}, ${cfg.location}`, s, { T: 13 });
}

function shortHash(s) { return hashSeed(s).toString(16).padStart(8, '0').slice(0, 7); }

async function cardAbout(mode) {
  const ctx = makeCtx(mode), t = ctx.t; ctx.w = 1280;
  const items = cfg.about;
  const top = 96, step = 58, h = top + items.length * step + 20;
  let s = '';
  // terminal bar
  ['#FF5F57', '#FEBC2E', '#28C840'].forEach((c, i) => (s += `<circle cx="${36 + i * 20}" cy="34" r="6" fill="${c}"/>`));
  s += txt(ctx, 110, 39, `~/${cfg.username} $ git log --graph --oneline`, { size: 15, cls: 'm' });
  s += `<line x1="0" y1="62" x2="1280" y2="62" stroke="${t.border}"/>`;
  const bx = 56;
  const y0 = top, y1 = top + (items.length - 1) * step;
  s += `<line x1="${bx}" y1="${y0}" x2="${bx}" y2="${y1}" stroke="${t.accent}" stroke-width="3" pathLength="1" ${A('draw', 0.2)}/>`;
  items.forEach((it, k) => {
    const y = top + k * step, d = 0.3 + k * 0.45;
    s += `<rect x="${bx - 9}" y="${y - 9}" width="18" height="18" rx="4" fill="${k === 0 ? t.hot : t.sq[3 - Math.min(2, k)]}" stroke="${t.card}" stroke-width="3" ${A('pop', d)}/>`;
    const hash = shortHash(it.message);
    let line = `<text x="${bx + 30}" y="${y + 6}" font-size="18"><tspan class="ac b">${hash}</tspan>`;
    ctx.chars += hash;
    if (k === 0) { line += `<tspan class="b" fill="${t.hot}"> (HEAD -&gt; main)</tspan>`; ctx.chars += ' (HEAD -> main)'; }
    const msg = fit(it.message, 18, 1280 - bx - 30 - 230 - (k === 0 ? 260 : 100));
    line += `<tspan> ${esc(msg)}</tspan></text>`; ctx.chars += ' ' + msg;
    s += gA(A('rise', d + 0.1), line + txt(ctx, 1240, y + 6, it.date, { size: 16, cls: 'm', anchor: 'end' }));
  });
  return finish(ctx, 1280, h, `About: ${items.map((i) => i.message).join('; ')}`, s, { T: 12 });
}

const iconBySlug = new Map(Object.values(simpleIcons).filter((x) => x && x.slug).map((x) => [x.slug, x]));
const LINE_ICONS = {
  linkedin: '<rect x="2" y="2" width="20" height="20" rx="4" fill="none" stroke="currentColor" stroke-width="2"/><path d="M7 10v7M7 7v.01M11 17v-4a2 2 0 0 1 4 0v4M11 10v7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  email: '<rect x="2" y="5" width="20" height="14" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M3 7l9 6 9-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>',
  default: '<rect x="3" y="3" width="18" height="18" rx="4" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8 12h8M12 8v8" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
};
function icon(slug, x, y, size, color) {
  const k = size / 24;
  const si = iconBySlug.get(slug);
  const inner = si ? `<path d="${si.path}" fill="${color}"/>` : (LINE_ICONS[slug] ?? LINE_ICONS.default).replaceAll('currentColor', color);
  return `<g transform="translate(${x} ${y}) scale(${k})">${inner}</g>`;
}

async function cardStack(mode) {
  const ctx = makeCtx(mode), t = ctx.t; ctx.w = 1280;
  const list = cfg.stack.slice(0, 16);
  const pad = 48, gap = 16, per = 8, tile = (1280 - pad * 2 - gap * (per - 1)) / per;
  const rows = Math.ceil(list.length / per);
  const top = 78, h = top + rows * (tile + gap) + 26;
  let s = heading(ctx, pad, 52, 'Stack', `${list.length} tools`);
  list.forEach((it, i) => {
    const x = pad + (i % per) * (tile + gap), y = top + Math.floor(i / per) * (tile + gap);
    const d = 0.3 + i * 0.12;
    s += `<g ${A('flip', d)}><rect x="${x}" y="${y}" width="${tile}" height="${tile}" rx="12" fill="${t.sq[0]}" stroke="${t.border}"/>` +
      icon(it.icon, x + tile / 2 - 22, y + 26, 44, t.text) +
      txt(ctx, x + tile / 2, y + tile - 20, fit(it.name, 15, tile - 12), { size: 15, anchor: 'middle' }) + '</g>';
  });
  return finish(ctx, 1280, h, `Stack: ${list.map((i) => i.name).join(', ')}`, s, { T: 12 });
}

async function cardStats(mode) {
  const ctx = makeCtx(mode), t = ctx.t; ctx.w = 630;
  const st = data.stats;
  const items = [['commits', st.commits], ['PRs', st.prs], ['issues', st.issues], ['stars', st.stars], ['repos', st.repos]];
  let s = heading(ctx, 36, 52, 'Stats', real ? 'last year + all time' : '');
  const base = 336, bw = 72, bh = 14, gap = 4, colW = (630 - 72) / items.length;
  const maxBlocks = 13;
  items.forEach(([label, v], k) => {
    const n = Math.max(1, Math.min(maxBlocks, Math.round(Math.log10(v + 1) * 4.2)));
    const cx = 36 + colW * k + colW / 2;
    for (let b = 0; b < n; b++) {
      const y = base - (b + 1) * (bh + gap);
      const lvl = Math.min(4, 1 + Math.floor((b / maxBlocks) * 4));
      s += `<rect x="${cx - bw / 2}" y="${y}" width="${bw}" height="${bh}" rx="3" fill="${t.sq[lvl]}" ${A('drop', 0.3 + k * 0.18 + b * 0.09)}/>`;
    }
    const topY = base - n * (bh + gap) - 14;
    s += gA(A('rise', 0.5 + k * 0.18 + n * 0.09), txt(ctx, cx, topY, v.toLocaleString('en-US'), { size: 22, cls: 'b', anchor: 'middle' }));
    s += txt(ctx, cx, base + 30, label, { size: 15, cls: 'm', anchor: 'middle' });
  });
  s += `<line x1="36" y1="${base + 4}" x2="594" y2="${base + 4}" stroke="${t.border}" stroke-width="2"/>`;
  return finish(ctx, 630, 420, `GitHub stats: ${items.map(([l, v]) => `${v} ${l}`).join(', ')}`, s, { T: 12, sample: isSample });
}

function languageShares() {
  const total = data.languages.reduce((a, l) => a + l.bytes, 0) || 1;
  let top = data.languages.slice(0, 5).map((l) => ({ name: l.name, p: (l.bytes / total) * 100 }));
  const rest = 100 - top.reduce((a, l) => a + l.p, 0);
  if (rest > 0.5) top.push({ name: 'Other', p: rest });
  // largest remainder so squares add up to exactly 100
  const fl = top.map((l) => ({ ...l, n: Math.floor(l.p), r: l.p - Math.floor(l.p) }));
  let left = 100 - fl.reduce((a, l) => a + l.n, 0);
  [...fl].sort((a, b) => b.r - a.r).forEach((l) => { if (left > 0) { l.n++; left--; } });
  return fl.filter((l) => l.n > 0);
}

async function cardLanguages(mode) {
  const ctx = makeCtx(mode), t = ctx.t; ctx.w = 630;
  const shares = languageShares();
  let s = heading(ctx, 36, 52, 'Languages', '1 square = 1%');
  const c = 26, ox = 36, oy = 84;
  let i = 0;
  shares.forEach((l, k) => {
    for (let j = 0; j < l.n; j++, i++) {
      const x = i % 10, y = Math.floor(i / 10);
      s += `<rect x="${ox + x * c}" y="${oy + y * c}" width="${c - 4}" height="${c - 4}" rx="3" fill="${t.langs[k]}" ${A('pop', 0.2 + i * 0.03)}/>`;
    }
  });
  shares.forEach((l, k) => {
    const y = oy + 14 + k * 40;
    s += gA(A('rise', 0.4 + k * 0.25),
      `<rect x="330" y="${y - 13}" width="16" height="16" rx="3" fill="${t.langs[k]}"/>` +
      txt(ctx, 358, y, fit(l.name, 17, 180), { size: 17 }) +
      txt(ctx, 594, y, `${l.n}%`, { size: 17, cls: 'm', anchor: 'end' }));
  });
  return finish(ctx, 630, 420, `Languages: ${shares.map((l) => `${l.name} ${l.n}%`).join(', ')}`, s, { T: 12, sample: isSample });
}

function streaks(days) {
  let best = { len: 0, start: -1, end: -1 }, cur = 0, curStart = 0;
  days.forEach((d, i) => {
    if (d.count > 0) { if (cur === 0) curStart = i; cur++; if (cur > best.len) best = { len: cur, start: curStart, end: i }; } else cur = 0;
  });
  let k = days.length - 1;
  if (k >= 0 && days[k].count === 0) k--; // today not counted yet
  let current = 0, cStart = k;
  while (k >= 0 && days[k].count > 0) { current++; cStart = k; k--; }
  return { best, current: { len: current, start: cStart, end: current ? (days[days.length - 1].count ? days.length - 1 : days.length - 2) : -1 } };
}
const fmtDate = (iso) => new Date(iso + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const fmtShort = (iso) => new Date(iso + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

async function cardStreak(mode) {
  const ctx = makeCtx(mode), t = ctx.t; ctx.w = 1280;
  const days = data.calendar.days.slice(-371);
  const { best, current } = streaks(days);
  const nz = days.map((d) => d.count).filter((n) => n > 0).sort((a, b) => a - b);
  const q = (p) => nz[Math.floor((nz.length - 1) * p)] ?? 1;
  const lv = (n) => (n <= 0 ? 0 : n <= q(0.25) ? 1 : n <= q(0.5) ? 2 : n <= q(0.75) ? 3 : 4);
  const first = days[0]?.weekday ?? 0;
  let s = heading(ctx, 40, 52, 'Streak', `${data.calendar.total.toLocaleString('en-US')} contributions in the last year`);
  const c = 17, ox = 40, oy = 104;
  const pos = (i) => ({ x: ox + Math.floor((i + first) / 7) * c, y: oy + ((i + first) % 7) * c });
  // month labels
  let lastM = -1;
  days.forEach((d, i) => {
    const m = +d.date.slice(5, 7);
    if (m !== lastM && (i + first) % 7 === 0) {
      lastM = m;
      const p = pos(i);
      if (p.x < ox + 52 * c - 20) s += txt(ctx, p.x, oy - 12, new Date(d.date + 'T00:00:00Z').toLocaleString('en-US', { month: 'short', timeZone: 'UTC' }), { size: 12, cls: 'm' });
    }
  });
  days.forEach((d, i) => {
    const p = pos(i);
    s += `<rect x="${p.x}" y="${p.y}" width="${c - 4}" height="${c - 4}" rx="2.5" fill="${t.sq[lv(d.count)]}" ${A('pop', ((p.x - ox) / c) * 0.022)}/>`;
  });
  // longest streak lights up one day at a time
  const step = best.len ? Math.min(0.12, 3.4 / best.len) : 0;
  for (let i = best.start, k = 0; best.len && i <= best.end; i++, k++) {
    const p = pos(i);
    s += `<rect x="${p.x - 1}" y="${p.y - 1}" width="${c - 2}" height="${c - 2}" rx="3" fill="${t.hot}" stroke="${mode === 'light' ? t.text : '#FFFFFF'}" stroke-width="1.2" ${A('lit', 1.6 + k * step)}/>`;
  }
  // numbers
  const px = 990;
  const blocks = [
    ['total', data.calendar.total.toLocaleString('en-US'), days.length ? `since ${fmtDate(days[0].date)}` : ''],
    ['current streak', `${current.len} ${current.len === 1 ? 'day' : 'days'}`, current.len ? `since ${fmtDate(days[current.start].date)}` : 'start one today'],
    ['longest streak', `${best.len} ${best.len === 1 ? 'day' : 'days'}`, best.len ? `${fmtShort(days[best.start].date)} to ${fmtDate(days[best.end].date)}` : ''],
  ];
  blocks.forEach(([label, val, sub], k) => {
    const y = 96 + k * 60;
    s += gA(A('rise', 0.6 + k * 0.3),
      txt(ctx, px, y, label, { size: 13, cls: 'm' }) +
      txt(ctx, px, y + 23, val, { size: 21, cls: k === 2 ? 'b ac' : 'b' }) +
      txt(ctx, px, y + 41, fit(sub, 12, 240), { size: 12, cls: 'm' }));
  });
  return finish(ctx, 1280, 300, `Contributions: ${data.calendar.total} in the last year, current streak ${current.len} ${current.len === 1 ? 'day' : 'days'}, longest streak ${best.len} ${best.len === 1 ? 'day' : 'days'}`, s, { T: 13, sample: isSample });
}

async function cardProjectsTitle(mode) {
  const ctx = makeCtx(mode); ctx.w = 1280;
  const s = heading(ctx, 40, 62, 'Projects', 'things I built and shipped');
  return finish(ctx, 1280, 100, 'Projects', s, { T: 12 });
}

async function cardProject(mode, p, idx) {
  const ctx = makeCtx(mode), t = ctx.t; ctx.w = 630;
  let s = '';
  // little contribution strip
  const r = rng(hashSeed(p.name));
  for (let i = 0; i < 12; i++) {
    const lvl = 1 + Math.floor(r() * 4);
    s += `<rect x="${630 - 36 - (12 - i) * 15}" y="30" width="11" height="11" rx="2" fill="${t.sq[lvl]}" ${A('pop', 0.15 + i * 0.05)}/>`;
  }
  s += icon('github', 32, 24, 22, t.muted);
  s += gA(A('rise', 0.3), txt(ctx, 32, 82, fit(p.name, 26, 560), { size: 26, cls: 'b' }));
  wrap(p.description, 16, 560).slice(0, 3).forEach((ln, k) => {
    s += gA(A('rise', 0.45 + k * 0.08), txt(ctx, 32, 116 + k * 23, ln, { size: 16, cls: 'm' }));
  });
  const ly = 196;
  let x = 32;
  s += gA(A('rise', 0.8), `<rect x="${x}" y="${ly - 12}" width="13" height="13" rx="3" fill="${t.accent}"/>` + txt(ctx, x + 21, ly, p.language, { size: 15 }));
  x += 21 + p.language.length * 15 * CW + 24;
  (p.tags ?? []).slice(0, 3).forEach((tag, k) => {
    const w = tag.length * 14 * CW + 22;
    s += gA(A('pop', 0.95 + k * 0.12), `<rect x="${x}" y="${ly - 17}" width="${w}" height="24" rx="6" fill="${t.sq[0]}" stroke="${t.border}"/>` +
      txt(ctx, x + w / 2, ly, tag, { size: 14, cls: 'm', anchor: 'middle' }));
    x += w + 10;
  });
  return finish(ctx, 630, 222, `Project ${p.name}: ${p.description}`, s, { T: 12 + idx * 0.5 });
}

async function cardLink(mode, kind, label) {
  const ctx = makeCtx(mode), t = ctx.t; ctx.w = 290;
  const slug = { instagram: 'instagram', github: 'github', linkedin: 'linkedin', email: 'email' }[kind];
  let s = '';
  // squares outline that builds around the button
  const n = 16;
  for (let i = 0; i < n; i++) s += `<rect x="${20 + i * 16}" y="78" width="10" height="4" rx="1.5" fill="${t.sq[1 + (i % 4)]}" ${A('pop', 0.2 + i * 0.05)}/>`;
  s += `<g ${A('flip', 0.1)}>` + icon(slug, 30, 26, 30, t.text) + '</g>';
  s += gA(A('rise', 0.4), txt(ctx, 76, 50, label, { size: 20, cls: 'b' }));
  return finish(ctx, 290, 96, label, s, { T: 12 });
}

async function cardFooter(mode) {
  const ctx = makeCtx(mode), t = ctx.t; ctx.w = 1280;
  let s = '';
  s += gA(A('fade', 0.1), `<text x="40" y="52" font-size="18"><tspan class="ac b">$ </tspan><tspan>git push origin main</tspan></text>`);
  ctx.chars += '$ git push origin main';
  const n = 48, w = 19;
  for (let i = 0; i < n; i++) s += `<rect x="${40 + i * (w + 4)}" y="78" width="${w}" height="${w}" rx="3" fill="${t.sq[Math.min(4, 1 + Math.floor((i / n) * 4))]}" ${A('pop', 0.6 + i * 0.05)}/>`;
  s += gA(A('rise', 0.7 + n * 0.05), txt(ctx, 40, 140, 'Everything up-to-date', { size: 18, cls: 'b' }) + txt(ctx, 1240, 140, `© ${new Date().getUTCFullYear()} ${cfg.username}`, { size: 14, cls: 'm', anchor: 'end' }));
  return finish(ctx, 1280, 170, 'git push origin main: Everything up-to-date', s, { T: 12 });
}

// ---------- write ----------
await rm(cardsDir, { recursive: true, force: true });
await mkdir(cardsDir, { recursive: true });
const P = await portrait();
const out = {};
async function put(name, fn) {
  for (const m of MODES) {
    const svg = await fn(m);
    await writeFile(path.join(cardsDir, `${name}-${m}.svg`), svg);
  }
  out[name] = true;
}
await put('header', (m) => cardHeader(m, P));
await put('about', cardAbout);
await put('stack', cardStack);
await put('stats', cardStats);
await put('languages', cardLanguages);
await put('streak', cardStreak);
await put('projects', cardProjectsTitle);
for (const [i, p] of cfg.projects.slice(0, 4).entries()) await put(`project-${i + 1}`, (m) => cardProject(m, p, i));
const L = cfg.links;
const linkDefs = [
  ['instagram', 'Instagram', L.instagram],
  ['github', 'GitHub', L.github ?? `https://github.com/${cfg.username}`],
  ['linkedin', 'LinkedIn', L.linkedin],
  ['email', 'Email', L.email && (L.email.startsWith('mailto:') ? L.email : `mailto:${L.email}`)],
].filter(([, , href]) => href);
for (const [kind, label] of linkDefs) await put(`link-${kind}`, (m) => cardLink(m, kind, label));
await put('footer', cardFooter);

// README
const pic = (name, width, alt) =>
  `<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/${name}-dark.svg"><img src="profile/cards/${name}-light.svg" width="${width}" alt="${esc(alt)}"></picture>`;
const link = (href, inner) => `<a href="${esc(href)}">${inner}</a>`;
const shares = languageShares();
const readme = [
  `<!-- Generated by profile/render.mjs. Edit profile/config.json instead of this file. -->`,
  `<h1 align="center">${esc(cfg.fullName ?? cfg.name)}</h1>`,
  '',
  `<p align="center">`,
  cfg.headerLink ? link(cfg.headerLink, pic('header', '100%', `${cfg.fullName}, ${cfg.role}, ${cfg.location}`)) : pic('header', '100%', `${cfg.fullName}, ${cfg.role}`),
  `</p>`,
  `<p align="center">${pic('about', '100%', 'About me as a git log: ' + cfg.about.map((a) => a.message).join('; '))}</p>`,
  `<p align="center">${pic('stack', '100%', 'Tech stack: ' + cfg.stack.map((s) => s.name).join(', '))}</p>`,
  `<p align="center">${pic('stats', '49%', 'GitHub stats')} ${pic('languages', '49%', 'Top languages: ' + shares.map((l) => `${l.name} ${l.n}%`).join(', '))}</p>`,
  `<p align="center">${pic('streak', '100%', 'Contribution graph and streaks')}</p>`,
  `<p align="center">${pic('projects', '100%', 'Projects')}</p>`,
  `<p align="center">`,
  cfg.projects.slice(0, 4).map((p, i) => link(p.link, pic(`project-${i + 1}`, '49%', `${p.name}: ${p.description}`))).join(' ').replace(/(<\/a>) (<a[^]*?<\/a>) /, '$1 $2\n'),
  `</p>`,
  `<p align="center">`,
  linkDefs.map(([kind, label, href]) => link(href, pic(`link-${kind}`, '23%', label))).join(' '),
  `</p>`,
  `<p align="center">${pic('footer', '100%', 'git push origin main: Everything up-to-date')}</p>`,
  '',
].join('\n');
await writeFile(path.join(root, 'README.md'), readme);
console.log(`Rendered ${Object.keys(out).length} cards (${isSample ? 'sample data' : 'real data from ' + data.fetchedAt}).`);
