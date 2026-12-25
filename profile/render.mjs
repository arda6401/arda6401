import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import * as simpleIcons from 'simple-icons';
import subsetFont from 'subset-font';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const configPath = path.join(__dirname, 'config.json');
const dataPath = path.join(__dirname, 'data', 'github.json');
const cardsDir = path.join(__dirname, 'cards');

const config = JSON.parse(await fs.readFile(configPath, 'utf8'));

// Load real GitHub data if available, otherwise fall back to clearly labelled sample data
let ghData = null;
let isSample = false;
try {
  const raw = await fs.readFile(dataPath, 'utf8');
  ghData = JSON.parse(raw);
} catch {
  isSample = true;
  ghData = buildSampleData();
}

function buildSampleData() {
  const weeks = [];
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  // Align end to Saturday of current week
  const start = new Date(today);
  start.setUTCDate(start.getUTCDate() - 52 * 7 - start.getUTCDay());

  let seed = 42064;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  let total = 0;
  for (let w = 0; w < 53; w++) {
    const days = [];
    for (let d = 0; d < 7; d++) {
      const dt = new Date(start);
      dt.setUTCDate(start.getUTCDate() + w * 7 + d);
      if (dt > today) break;
      const iso = dt.toISOString().slice(0, 10);
      // Put a clear 14-day longest streak around week 34-35, and 5-day current streak at end
      const dayIdx = w * 7 + d;
      let count = 0;
      if (dayIdx >= 238 && dayIdx <= 251) {
        count = 3 + Math.floor(rand() * 8);
      } else if (dt >= new Date(today.getTime() - 4 * 86400000)) {
        count = 2 + Math.floor(rand() * 5);
      } else {
        const r = rand();
        if (r > 0.42) count = 1 + Math.floor(rand() * 3);
        if (r > 0.78) count = 4 + Math.floor(rand() * 7);
        if (r > 0.93) count = 10 + Math.floor(rand() * 6);
      }
      total += count;
      const level =
        count === 0
          ? 'NONE'
          : count <= 2
            ? 'FIRST_QUARTILE'
            : count <= 5
              ? 'SECOND_QUARTILE'
              : count <= 9
                ? 'THIRD_QUARTILE'
                : 'FOURTH_QUARTILE';
      days.push({ date: iso, count, level });
    }
    if (days.length) weeks.push(days);
  }

  return {
    sample: true,
    stats: {
      commits: 342,
      prs: 28,
      issues: 14,
      stars: 19,
      repos: 12,
      followers: 24
    },
    languages: [
      { name: 'C#', percent: 48, color: '#178600' },
      { name: 'C++', percent: 19, color: '#f34b7d' },
      { name: 'Python', percent: 14, color: '#3572A5' },
      { name: 'JavaScript', percent: 11, color: '#f1e05a' },
      { name: 'HTML', percent: 5, color: '#e34c26' },
      { name: 'Shell', percent: 3, color: '#89e051' }
    ],
    calendar: {
      totalContributions: total,
      weeks
    }
  };
}

// ---------------------------------------------------------------------------
// Helpers: XML escaping, deterministic hash, color interpolation
// ---------------------------------------------------------------------------
function esc(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function shortHash(text) {
  return crypto.createHash('sha256').update(String(text)).digest('hex').slice(0, 7);
}

function hexToRgb(hex) {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function lerpColor(a, b, t) {
  const [r1, g1, b1] = hexToRgb(a);
  const [r2, g2, b2] = hexToRgb(b);
  const r = Math.round(r1 + (r2 - r1) * t);
  const g = Math.round(g1 + (g2 - g1) * t);
  const bl = Math.round(b1 + (b2 - b1) * t);
  return `#${((1 << 24) + (r << 16) + (g << 8) + bl).toString(16).slice(1).toUpperCase()}`;
}

function build7Shades(squares) {
  // Interpolate smoothly across the 5 theme stops into 7 shades
  const stops = squares;
  const out = [];
  for (let i = 0; i < 7; i++) {
    const pos = (i / 6) * (stops.length - 1);
    const lo = Math.floor(pos);
    const hi = Math.min(stops.length - 1, Math.ceil(pos));
    const t = pos - lo;
    out.push(lerpColor(stops[lo], stops[hi], t));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Load JetBrains Mono font files from @fontsource/jetbrains-mono for subsetting
// ---------------------------------------------------------------------------
const fontDir = path.join(rootDir, 'node_modules', '@fontsource', 'jetbrains-mono', 'files');
const fontBuf400 = await fs.readFile(path.join(fontDir, 'jetbrains-mono-latin-400-normal.woff2'));
const fontBuf700 = await fs.readFile(path.join(fontDir, 'jetbrains-mono-latin-700-normal.woff2'));

// Ensure common ASCII fallback characters are always safe
const fontCache = new Map();
async function fontFaceCss(textUsed, weights = [400, 700]) {
  const uniqueChars = [...new Set([...String(textUsed), ' ', '.', '-', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '%', ':'])]
    .sort()
    .join('');
  const rules = [];
  for (const w of weights) {
    const key = `${w}:${uniqueChars}`;
    let b64 = fontCache.get(key);
    if (!b64) {
      const src = w >= 600 ? fontBuf700 : fontBuf400;
      const sub = await subsetFont(src, uniqueChars, { targetFormat: 'woff2' });
      b64 = Buffer.from(sub).toString('base64');
      fontCache.set(key, b64);
    }
    rules.push(
      `@font-face{font-family:'JBMono';font-style:normal;font-weight:${w};font-display:swap;src:url('data:font/woff2;base64,${b64}') format('woff2');}`
    );
  }
  return rules.join('');
}

// ---------------------------------------------------------------------------
// Icons (simple-icons with crisp fallback line icons)
// ---------------------------------------------------------------------------
const ICON_SLUGS = {
  csharp: 'csharp',
  dotnet: 'dotnet',
  unity: 'unity',
  python: 'python',
  cplusplus: 'cplusplus',
  linux: 'linux',
  git: 'git',
  github: 'github',
  instagram: 'instagram',
  discord: 'discord',
  gmail: 'gmail',
  linkedin: 'linkedin',
  docker: 'docker',
  javascript: 'javascript',
  typescript: 'typescript'
};

const FALLBACK_ICONS = {
  csharp: {
    hex: '512BD4',
    svg: `<path d="M12 2L3 7v10l9 5 9-5V7l-9-5z" fill="none" stroke="CURRENT" stroke-width="1.8" stroke-linejoin="round"/><text x="12" y="15.2" text-anchor="middle" font-family="JBMono,monospace" font-size="8.2" font-weight="700" fill="CURRENT">C#</text>`
  },
  linkedin: {
    hex: '0A66C2',
    svg: `<rect x="3" y="3" width="18" height="18" rx="3" fill="none" stroke="CURRENT" stroke-width="1.8"/><path d="M8 10v6M8 7.5v.01M12 16v-6m0 2c0-1.5 1-2.5 2.5-2.5S17 10.5 17 12v4" fill="none" stroke="CURRENT" stroke-width="1.8" stroke-linecap="round"/>`
  },
  default: {
    hex: 'E1141A',
    svg: `<rect x="4" y="4" width="16" height="16" rx="3" fill="none" stroke="CURRENT" stroke-width="1.8"/><path d="M9 12h6M12 9v6" stroke="CURRENT" stroke-width="1.8" stroke-linecap="round"/>`
  }
};

function getSimpleIcon(name) {
  const slug = ICON_SLUGS[name] || name;
  const key = 'si' + slug.charAt(0).toUpperCase() + slug.slice(1).toLowerCase();
  if (simpleIcons[key]) return simpleIcons[key];
  // Linear search fallback for mixed case exports
  for (const val of Object.values(simpleIcons)) {
    if (val && val.slug === slug) return val;
  }
  return null;
}

function renderIconMarkup(name, x, y, size, color) {
  const si = getSimpleIcon(name);
  if (si) {
    const scale = size / 24;
    return `<g transform="translate(${x},${y}) scale(${scale})"><path d="${si.path}" fill="${color}"/></g>`;
  }
  const fb = FALLBACK_ICONS[name] || FALLBACK_ICONS.default;
  const scale = size / 24;
  return `<g transform="translate(${x},${y}) scale(${scale})">${fb.svg.replaceAll('CURRENT', color)}</g>`;
}

// ---------------------------------------------------------------------------
// 5x7 Pixel Font for header name (uppercase letters, digits, symbols)
// ---------------------------------------------------------------------------
const PIXEL_FONT_5X7 = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01111', '10000', '10000', '10000', '10000', '10000', '01111'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01111', '10000', '10000', '10111', '10001', '10001', '01111'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
  J: ['00111', '00010', '00010', '00010', '10010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  '0': ['01110', '10011', '10101', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '10000', '11110', '00001', '00001', '11110'],
  '6': ['01110', '10000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00001', '01110'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000']
};

// ---------------------------------------------------------------------------
// Load & quantize avatar to 40x40 grid (7 shades)
// ---------------------------------------------------------------------------
const avatarPath = path.join(rootDir, config.avatar || 'profile/avatar.jpg');
const avatarGridSize = 40;
const { data: avatarRaw } = await sharp(avatarPath)
  .resize(avatarGridSize, avatarGridSize, { fit: 'cover', position: 'center' })
  .grayscale()
  .normalize()
  .raw()
  .toBuffer({ resolveWithObject: true });

// Compute streak metrics from calendar
function computeStreaks(calendar) {
  const days = [];
  for (const w of calendar.weeks) {
    for (const d of w) days.push(d);
  }
  let longest = { len: 0, start: '', end: '' };
  let curRun = 0;
  let curStart = '';
  for (const d of days) {
    if (d.count > 0) {
      if (curRun === 0) curStart = d.date;
      curRun++;
      if (curRun > longest.len) {
        longest = { len: curRun, start: curStart, end: d.date };
      }
    } else {
      curRun = 0;
    }
  }
  // Current streak (counting back from the last day, allowing today to be 0 if yesterday > 0)
  let current = { len: 0, start: '', end: '' };
  let idx = days.length - 1;
  if (idx >= 0 && days[idx].count === 0) idx--;
  if (idx >= 0 && days[idx].count > 0) {
    current.end = days[idx].date;
    while (idx >= 0 && days[idx].count > 0) {
      current.start = days[idx].date;
      current.len++;
      idx--;
    }
  }
  return { longest, current, days };
}

const streakInfo = computeStreaks(ghData.calendar);

// Shared SVG wrapper helper
function svgDoc(width, height, style, body) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img">
<style>
${style}
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation: none !important;
    transition: none !important;
  }
}
</style>
${body}
</svg>
`;
}

function cardFrame(width, height, pal, rx = 16) {
  return `<rect x="0.75" y="0.75" width="${width - 1.5}" height="${height - 1.5}" rx="${rx}" fill="${pal.card}" stroke="${pal.border}" stroke-width="1.5"/>`;
}

function sampleBadge(x, y, pal) {
  if (!isSample) return '';
  return `<g transform="translate(${x},${y})">
    <rect width="92" height="22" rx="6" fill="${pal.squares[0]}" stroke="${pal.border}" stroke-width="1"/>
    <text x="46" y="14.5" text-anchor="middle" font-family="JBMono,monospace" font-size="10.5" fill="${pal.secondary}">Sample data</text>
  </g>`;
}

// ---------------------------------------------------------------------------
// 1. HEADER CARD (1280x420)
// ---------------------------------------------------------------------------
async function renderHeader(mode) {
  const W = 1280;
  const H = 420;
  const pal = config.theme[mode];
  const shades = build7Shades(pal.squares);

  // Portrait grid (left)
  const cell = 7;
  const gap = 1.5;
  const step = cell + gap;
  const pSize = avatarGridSize * step - gap; // ~338.5
  const px0 = 46;
  const py0 = Math.round((H - pSize) / 2);

  let portraitRects = '';
  const lightPortraitShades = ['#F4E6DE', '#F1D4CD', '#F6BCB3', '#F29489', '#E95A58', '#DC262A', '#B51218'];
  for (let r = 0; r < avatarGridSize; r++) {
    for (let c = 0; c < avatarGridSize; c++) {
      const lum = avatarRaw[r * avatarGridSize + c] / 255;
      let idx;
      let fillColor;
      if (mode === 'dark') {
        idx = Math.min(6, Math.max(0, Math.floor(lum * 7)));
        if (lum < 0.08) idx = 0;
        fillColor = shades[idx];
      } else {
        // Softer, balanced curve for light mode so the glowing eyes stay crisp without heavy dark crimson blocks
        const soft = Math.pow(1 - lum, 1.25);
        idx = Math.min(5, Math.max(0, Math.floor(soft * 6)));
        if (lum > 0.88) idx = 0;
        fillColor = lightPortraitShades[idx];
      }
      const x = (px0 + c * step).toFixed(1);
      const y = (py0 + r * step).toFixed(1);
      // Group delay into 12 diagonal wave buckets to keep CSS compact
      const wave = Math.floor(((r + c) / (avatarGridSize * 2)) * 12);
      const cls = idx === 0 ? 'px0' : `px w${wave}`;
      portraitRects += `<rect class="${cls}" x="${x}" y="${y}" width="${cell}" height="${cell}" rx="1.6" fill="${fillColor}"/>`;
    }
  }

  // Name pixel matrix (right)
  const nameStr = (config.displayName || config.username).toUpperCase().slice(0, 8);
  const cols = [];
  for (let i = 0; i < nameStr.length; i++) {
    const ch = nameStr[i];
    const glyph = PIXEL_FONT_5X7[ch] || PIXEL_FONT_5X7[' '];
    for (let gx = 0; gx < 5; gx++) {
      cols.push(glyph.map((row) => row[gx] === '1'));
    }
    if (i < nameStr.length - 1) {
      cols.push([false, false, false, false, false, false, false]);
    }
  }
  // Pad to a nice contribution-graph width with 1-row padding top & bottom
  const padX = 2;
  const totalCols = Math.max(29, cols.length + padX * 2);
  const startCol = Math.floor((totalCols - cols.length) / 2);
  const totalRows = 9;
  const nCell = 22;
  const nGap = 4;
  const nStep = nCell + nGap;
  const gridW = totalCols * nStep - nGap;
  const nx0 = 436;
  const ny0 = 54;

  // Deterministic pseudo-random base level for the background graph
  let nameRects = '';
  let seed = 1337;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let r = 0; r < totalRows; r++) {
    for (let c = 0; c < totalCols; c++) {
      const x = nx0 + c * nStep;
      const y = ny0 + r * nStep;
      const letterCol = c - startCol;
      const letterRow = r - 1;
      const isLit =
        letterRow >= 0 &&
        letterRow < 7 &&
        letterCol >= 0 &&
        letterCol < cols.length &&
        cols[letterCol][letterRow];

      const bgLvl = rand() < 0.72 ? 0 : rand() < 0.85 ? 1 : 2;
      const wave = Math.floor((c / totalCols) * 14);
      if (isLit) {
        const litFill = mode === 'dark' ? '#FF2A32' : pal.squares[3];
        nameRects += `<rect class="nl l${wave}" x="${x}" y="${y}" width="${nCell}" height="${nCell}" rx="4" fill="${litFill}"/>`;
      } else {
        nameRects += `<rect class="nb" x="${x}" y="${y}" width="${nCell}" height="${nCell}" rx="4" fill="${pal.squares[bgLvl]}"/>`;
      }
    }
  }

  // Sweep highlight clip & rect
  const sweepX = nx0;
  const sweepY = ny0;
  const sweepH = totalRows * nStep - nGap;

  const textUsed = `${config.role} ${config.location}`;
  const fonts = await fontFaceCss(textUsed, [400, 700]);

  let waveRules = '';
  for (let w = 0; w < 12; w++) {
    const start = (w * 1.4).toFixed(1);
    const end = (w * 1.4 + 4.5).toFixed(1);
    waveRules += `@keyframes pw${w}{0%{opacity:0.15} ${start}%{opacity:0.15} ${end}%{opacity:1} 82%{opacity:1} 92%{opacity:0.15} 100%{opacity:0.15}} .w${w}{animation:pw${w} 12s ease-in-out infinite;}`;
  }
  for (let w = 0; w < 14; w++) {
    const p1 = (6 + w * 1.5).toFixed(1);
    const p2 = (10 + w * 1.5).toFixed(1);
    waveRules += `@keyframes nl${w}{0%{fill:${pal.squares[0]};opacity:0.45} ${p1}%{fill:${pal.squares[1]};opacity:0.6} ${p2}%{fill:${mode === 'dark' ? '#FF2A32' : pal.squares[3]};opacity:1} 82%{fill:${mode === 'dark' ? '#FF2A32' : pal.squares[3]};opacity:1} 92%{fill:${pal.squares[0]};opacity:0.45} 100%{fill:${pal.squares[0]};opacity:0.45}} .l${w}{animation:nl${w} 12s ease-in-out infinite;}`;
  }

  const style = `
${fonts}
.px0{opacity:0.9;}
.nb{opacity:0.85;}
${waveRules}
@keyframes sweep {
  0%, 30% { transform: translateX(-180px); opacity: 0; }
  36% { opacity: 0.32; }
  56% { transform: translateX(${gridW + 180}px); opacity: 0.32; }
  62%, 100% { transform: translateX(${gridW + 180}px); opacity: 0; }
}
.sweep { animation: sweep 12s ease-in-out infinite; }
.role { font-family: 'JBMono', monospace; font-weight: 700; font-size: 20px; fill: ${pal.text}; }
.loc  { font-family: 'JBMono', monospace; font-weight: 400; font-size: 16px; fill: ${pal.secondary}; }
`;

  const body = `
<defs>
  <linearGradient id="sw-${mode}" x1="0" y1="0" x2="1" y2="0">
    <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0"/>
    <stop offset="50%" stop-color="#FFFFFF" stop-opacity="0.85"/>
    <stop offset="100%" stop-color="#FFFFFF" stop-opacity="0"/>
  </linearGradient>
  <clipPath id="clip-name-${mode}">
    <rect x="${sweepX}" y="${sweepY}" width="${gridW}" height="${sweepH}" rx="6"/>
  </clipPath>
</defs>
${cardFrame(W, H, pal, 18)}
<rect x="${px0 - 8}" y="${py0 - 8}" width="${pSize + 16}" height="${pSize + 16}" rx="12" fill="${mode === 'dark' ? '#0D0506' : '#F4E6DE'}" stroke="${pal.border}" stroke-width="1"/>
${portraitRects}
${nameRects}
<g clip-path="url(#clip-name-${mode})">
  <rect class="sweep" x="${sweepX}" y="${sweepY}" width="140" height="${sweepH}" fill="url(#sw-${mode})" opacity="0"/>
</g>
<text class="role" x="${nx0}" y="330">${esc(config.role)}</text>
<rect x="${nx0}" y="352" width="11" height="11" rx="2" fill="${pal.squares[3]}"/>
<text class="loc" x="${nx0 + 20}" y="363">${esc(config.location)}</text>
`;

  return svgDoc(W, H, style, body);
}

// ---------------------------------------------------------------------------
// 2. ABOUT CARD (git log --graph)
// ---------------------------------------------------------------------------
async function renderAbout(mode) {
  const W = 1280;
  const items = config.about;
  const rowH = 44;
  const topY = 78;
  const H = topY + items.length * rowH + 28;
  const pal = config.theme[mode];

  let textUsed = 'about git log --graph (HEAD -> main) ';
  const rows = items.map((item, idx) => {
    const hash = shortHash(`${item.message}:${item.date}`);
    textUsed += `${hash} ${item.message} ${item.date} `;
    return { ...item, hash, isHead: idx === 0 };
  });
  const fonts = await fontFaceCss(textUsed, [400, 700]);

  const lineStartY = topY + 12;
  const lineEndY = topY + (items.length - 1) * rowH + 12;
  const lineLen = Math.max(10, lineEndY - lineStartY);

  let rowMarkup = '';
  let rowCss = '';
  rows.forEach((r, i) => {
    const y = topY + i * rowH + 16;
    const delayStart = (4 + i * 5.5).toFixed(1);
    const delayEnd = (delayStart * 1 + 4.5).toFixed(1);
    rowCss += `@keyframes ab${i}{0%{opacity:0;transform:translateX(-8px)} ${delayStart}%{opacity:0;transform:translateX(-8px)} ${delayEnd}%{opacity:1;transform:translateX(0)} 84%{opacity:1;transform:translateX(0)} 93%{opacity:0} 100%{opacity:0}} .ab${i}{animation:ab${i} 12s ease-out infinite;}`;
    const headTag = r.isHead
      ? `<tspan fill="${pal.squares[4]}" font-weight="700"> (HEAD -&gt; main)</tspan>`
      : '';
  const msgX = r.isHead ? 290 : 152;
  rowMarkup += `
<g class="ab${i}">
  <rect x="48" y="${y - 10}" width="11" height="11" rx="2.5" fill="${pal.squares[i === 0 ? 4 : 3]}" stroke="${pal.card}" stroke-width="1.5"/>
  <text class="hash" x="76" y="${y}">${r.hash}</text>
  ${headTag ? `<text class="msg" x="152" y="${y}" fill="${pal.squares[4]}" font-weight="700">(HEAD -&gt; main)</text>` : ''}
  <text class="msg" x="${msgX}" y="${y}">${esc(r.message)}</text>
  <text class="date" x="${W - 44}" y="${y}" text-anchor="end">${esc(r.date)}</text>
</g>`;
  });

  const style = `
${fonts}
.title { font-family:'JBMono',monospace; font-weight:700; font-size:17px; fill:${pal.text}; }
.cmd   { font-family:'JBMono',monospace; font-weight:400; font-size:14px; fill:${pal.secondary}; }
.hash  { font-family:'JBMono',monospace; font-weight:700; font-size:14px; fill:${pal.squares[mode === 'dark' ? 4 : 3]}; }
.msg   { font-family:'JBMono',monospace; font-weight:400; font-size:15px; fill:${pal.text}; }
.date  { font-family:'JBMono',monospace; font-weight:400; font-size:13.5px; fill:${pal.secondary}; }
@keyframes drawLine {
  0%, 3% { stroke-dashoffset: ${lineLen}; }
  30%, 84% { stroke-dashoffset: 0; }
  94%, 100% { stroke-dashoffset: ${lineLen}; }
}
.branch { stroke:${pal.squares[3]}; stroke-width:3; stroke-dasharray:${lineLen}; stroke-dashoffset:0; stroke-linecap:round; animation:drawLine 12s ease-out infinite; }
${rowCss}
`;

  const body = `
${cardFrame(W, H, pal)}
<rect x="34" y="29" width="11" height="11" rx="2" fill="${pal.squares[3]}"/>
<text class="title" x="55" y="40">about</text>
<text class="cmd" x="122" y="40">git log --graph</text>
<line class="branch" x1="53.5" y1="${lineStartY}" x2="53.5" y2="${lineEndY}"/>
${rowMarkup}
`;
  return svgDoc(W, H, style, body);
}

// ---------------------------------------------------------------------------
// 3. STACK CARD (8 square tiles per row)
// ---------------------------------------------------------------------------
async function renderStack(mode) {
  const W = 1280;
  const items = config.stack.slice(0, 16);
  const cols = 8;
  const rowsCount = Math.ceil(items.length / cols);
  const padX = 36;
  const gap = 16;
  const tileW = Math.floor((W - padX * 2 - gap * (cols - 1)) / cols);
  const tileH = 118;
  const topY = 72;
  const H = topY + rowsCount * tileH + (rowsCount - 1) * gap + 34;
  const pal = config.theme[mode];

  let textUsed = `stack ls ~/stack | wc -l ${items.length} `;
  items.forEach((it) => { textUsed += it.name + ' '; });
  const fonts = await fontFaceCss(textUsed, [400, 700]);

  let tiles = '';
  let css = '';
  items.forEach((it, idx) => {
    const r = Math.floor(idx / cols);
    const c = idx % cols;
    const x = padX + c * (tileW + gap);
    const y = topY + r * (tileH + gap);
    const cx = x + tileW / 2;
    const start = (3 + idx * 2.2).toFixed(1);
    const mid = (3 + idx * 2.2 + 3.5).toFixed(1);
    const end = (3 + idx * 2.2 + 6.5).toFixed(1);
    css += `@keyframes st${idx}{0%,${start}%{opacity:0;transform:scaleX(0.05)} ${mid}%{opacity:1;transform:scaleX(1.04)} ${end}%,84%{opacity:1;transform:scaleX(1)} 93%,100%{opacity:0;transform:scaleX(0.05)}} .st${idx}{transform-box:fill-box;transform-origin:center;animation:st${idx} 12s ease-out infinite;}`;
    const si = getSimpleIcon(it.icon);
    // Keep iconic brand colors in dark/light unless it's pure black on dark
    let iconColor = si ? `#${si.hex}` : pal.squares[3];
    if (mode === 'dark' && (iconColor.toLowerCase() === '#000000' || iconColor.toLowerCase() === '#181717')) {
      iconColor = pal.text;
    }
    if (mode === 'light' && iconColor.toLowerCase() === '#ffffff') {
      iconColor = pal.text;
    }
    tiles += `
<g class="st${idx}">
  <rect x="${x}" y="${y}" width="${tileW}" height="${tileH}" rx="12" fill="${mode === 'dark' ? '#1E0E10' : '#F4E8E1'}" stroke="${pal.border}" stroke-width="1"/>
  ${renderIconMarkup(it.icon, cx - 22, y + 20, 44, iconColor)}
  <text class="label" x="${cx}" y="${y + 92}" text-anchor="middle">${esc(it.name)}</text>
</g>`;
  });

  const style = `
${fonts}
.title { font-family:'JBMono',monospace; font-weight:700; font-size:17px; fill:${pal.text}; }
.cmd   { font-family:'JBMono',monospace; font-weight:400; font-size:14px; fill:${pal.secondary}; }
.label { font-family:'JBMono',monospace; font-weight:700; font-size:13.5px; fill:${pal.text}; }
${css}
`;

  const body = `
${cardFrame(W, H, pal)}
<rect x="34" y="29" width="11" height="11" rx="2" fill="${pal.squares[3]}"/>
<text class="title" x="55" y="40">stack</text>
<text class="cmd" x="122" y="40">ls ~/stack | wc -l  ${items.length}</text>
${tiles}
`;
  return svgDoc(W, H, style, body);
}

// ---------------------------------------------------------------------------
// 4. STATS CARD (half width 630, stacked log-scale block towers)
// ---------------------------------------------------------------------------
async function renderStats(mode) {
  const W = 1280;
  const H = 296;
  const pal = config.theme[mode];
  const stats = [
    { label: 'Commits', value: ghData.stats.commits },
    { label: 'PRs', value: ghData.stats.prs },
    { label: 'Issues', value: ghData.stats.issues },
    { label: 'Stars', value: ghData.stats.stars },
    { label: 'Repos', value: ghData.stats.repos }
  ];

  const maxLog = Math.max(...stats.map((s) => Math.log10(s.value + 1)), 1);
  const maxBlocks = 10;
  const colW = 192;
  const gap = 36;
  const startX = Math.round((W - (stats.length * colW + (stats.length - 1) * gap)) / 2);
  const baseY = 238;
  const blockW = 116;
  const blockH = 12;
  const blockGap = 4;

  let textUsed = 'stats Sample data ';
  stats.forEach((s) => { textUsed += `${s.label} ${s.value} `; });
  const fonts = await fontFaceCss(textUsed, [400, 700]);

  let markup = '';
  let css = '';
  stats.forEach((s, si) => {
    const blocks = Math.max(1, Math.round((Math.log10(s.value + 1) / maxLog) * maxBlocks));
    const cx = startX + si * (colW + gap) + colW / 2;
    const bx = cx - blockW / 2;
    // Background ghost tower
    for (let b = 0; b < maxBlocks; b++) {
      const by = baseY - (b + 1) * (blockH + blockGap);
      markup += `<rect x="${bx}" y="${by}" width="${blockW}" height="${blockH}" rx="3" fill="${pal.squares[0]}" opacity="0.5"/>`;
    }
    // Filled blocks dropping into place
    for (let b = 0; b < blocks; b++) {
      const by = baseY - (b + 1) * (blockH + blockGap);
      const shadeIdx = b >= maxBlocks - 2 ? 4 : b >= 5 ? 3 : b >= 2 ? 2 : 1;
      const cls = `sb${si}_${b}`;
      const p1 = (4 + si * 3 + b * 1.1).toFixed(1);
      const p2 = (parseFloat(p1) + 4).toFixed(1);
      css += `@keyframes k${si}_${b}{0%,${p1}%{opacity:0;transform:translateY(-24px)} ${p2}%,83%{opacity:1;transform:translateY(0)} 93%,100%{opacity:0;transform:translateY(-12px)}} .${cls}{animation:k${si}_${b} 12s cubic-bezier(.2,.8,.2,1) infinite;}`;
      markup += `<rect class="${cls}" x="${bx}" y="${by}" width="${blockW}" height="${blockH}" rx="3" fill="${pal.squares[shadeIdx]}"/>`;
    }
    const topValY = baseY - blocks * (blockH + blockGap) - 8;
    const valCls = `sv${si}`;
    const vp = (14 + si * 3).toFixed(1);
    css += `@keyframes kv${si}{0%,${vp}%{opacity:0} ${parseFloat(vp) + 4}%,83%{opacity:1} 93%,100%{opacity:0}} .${valCls}{animation:kv${si} 12s ease-out infinite;}`;
    markup += `<text class="val ${valCls}" x="${cx}" y="${topValY}" text-anchor="middle">${s.value}</text>`;
    markup += `<text class="lbl" x="${cx}" y="${baseY + 26}" text-anchor="middle">${esc(s.label)}</text>`;
  });

  const style = `
${fonts}
.title { font-family:'JBMono',monospace; font-weight:700; font-size:17px; fill:${pal.text}; }
.val   { font-family:'JBMono',monospace; font-weight:700; font-size:16px; fill:${pal.text}; }
.lbl   { font-family:'JBMono',monospace; font-weight:400; font-size:13px; fill:${pal.secondary}; }
${css}
`;

  const body = `
${cardFrame(W, H, pal)}
<rect x="28" y="25" width="11" height="11" rx="2" fill="${pal.squares[3]}"/>
<text class="title" x="48" y="36">stats</text>
${sampleBadge(W - 116, 19, pal)}
${markup}
`;
  return svgDoc(W, H, style, body);
}

// ---------------------------------------------------------------------------
// 5. LANGUAGES CARD (half width 630, 10x10 grid = 100 squares)
// ---------------------------------------------------------------------------
async function renderLanguages(mode) {
  const W = 1280;
  const H = 310;
  const pal = config.theme[mode];

  // Normalize top languages into exactly 100 squares
  const langs = ghData.languages.slice(0, 6);
  const rawTotal = langs.reduce((s, l) => s + l.percent, 0) || 1;
  const counts = langs.map((l) => Math.max(0, Math.round((l.percent / rawTotal) * 100)));
  let diff = 100 - counts.reduce((s, n) => s + n, 0);
  if (counts.length) counts[0] += diff;

  const gridColors = [];
  const paletteOrder = [4, 3, 2, 1, 0, 3];
  langs.forEach((l, i) => {
    const fill = i === 0 ? pal.squares[3] : i === 1 ? pal.squares[4] : i === 2 ? pal.squares[2] : i === 3 ? pal.squares[1] : (l.color || pal.squares[paletteOrder[i % paletteOrder.length]]);
    for (let k = 0; k < counts[i]; k++) {
      gridColors.push({ fill, langIdx: i });
    }
  });
  while (gridColors.length < 100) gridColors.push({ fill: pal.squares[0], langIdx: 0 });

  const cell = 19;
  const gap = 3.5;
  const step = cell + gap;
  const gx0 = 46;
  const gy0 = 62;

  let textUsed = 'languages Sample data ';
  langs.forEach((l, i) => { textUsed += `${l.name} ${counts[i]}% `; });
  const fonts = await fontFaceCss(textUsed, [400, 700]);

  let gridMarkup = '';
  let css = '';
  for (let w = 0; w < 20; w++) {
    const p1 = (3 + w * 1.9).toFixed(1);
    const p2 = (parseFloat(p1) + 4).toFixed(1);
    css += `@keyframes lg${w}{0%,${p1}%{opacity:0.12} ${p2}%,84%{opacity:1} 93%,100%{opacity:0.12}} .lg${w}{animation:lg${w} 12s ease-out infinite;}`;
  }

  for (let i = 0; i < 100; i++) {
    const r = Math.floor(i / 10);
    const c = i % 10;
    const x = gx0 + c * step;
    const y = gy0 + r * step;
    const wave = Math.floor(i / 5);
    gridMarkup += `<rect class="lg${wave}" x="${x}" y="${y}" width="${cell}" height="${cell}" rx="3.5" fill="${gridColors[i].fill}"/>`;
  }

  // Legend on the right with subtle bar track
  const lx0 = 336;
  const barX = 520;
  const barW = 630;
  let ly = 86;
  let legend = '';
  langs.forEach((l, i) => {
    const swatch = i === 0 ? pal.squares[3] : i === 1 ? pal.squares[4] : i === 2 ? pal.squares[2] : i === 3 ? pal.squares[1] : (l.color || pal.squares[2]);
    const filledW = Math.max(8, Math.round((counts[i] / 100) * barW));
    legend += `
<g>
  <rect x="${lx0}" y="${ly - 11}" width="13" height="13" rx="3" fill="${swatch}"/>
  <text class="lname" x="${lx0 + 26}" y="${ly}">${esc(l.name)}</text>
  <rect x="${barX}" y="${ly - 10}" width="${barW}" height="10" rx="4" fill="${pal.squares[0]}" opacity="0.65"/>
  <rect x="${barX}" y="${ly - 10}" width="${filledW}" height="10" rx="4" fill="${swatch}"/>
  <text class="lpct" x="${W - 48}" y="${ly}" text-anchor="end">${counts[i]}%</text>
</g>`;
    ly += 33;
  });

  const style = `
${fonts}
.title { font-family:'JBMono',monospace; font-weight:700; font-size:17px; fill:${pal.text}; }
.lname { font-family:'JBMono',monospace; font-weight:700; font-size:14.5px; fill:${pal.text}; }
.lpct  { font-family:'JBMono',monospace; font-weight:400; font-size:14.5px; fill:${pal.secondary}; }
${css}
`;

  const body = `
${cardFrame(W, H, pal)}
<rect x="28" y="25" width="11" height="11" rx="2" fill="${pal.squares[3]}"/>
<text class="title" x="48" y="36">languages</text>
${sampleBadge(W - 116, 19, pal)}
${gridMarkup}
${legend}
`;
  return svgDoc(W, H, style, body);
}

// ---------------------------------------------------------------------------
// 6. STREAK CARD (1280 wide, full year graph + longest streak ripple)
// ---------------------------------------------------------------------------
async function renderStreak(mode) {
  const W = 1280;
  const H = 260;
  const pal = config.theme[mode];
  const weeks = ghData.calendar.weeks;
  const { longest, current } = streakInfo;

  const cell = 13.5;
  const gap = 3;
  const step = cell + gap;
  const gx0 = 36;
  const gy0 = 76;

  const levelMap = {
    NONE: 0,
    FIRST_QUARTILE: 1,
    SECOND_QUARTILE: 2,
    THIRD_QUARTILE: 3,
    FOURTH_QUARTILE: 4
  };

  let squares = '';
  let css = '';
  let streakStepIdx = 0;

  weeks.forEach((w, wi) => {
    w.forEach((d, di) => {
      const x = (gx0 + wi * step).toFixed(1);
      const y = (gy0 + di * step).toFixed(1);
      const lvl = levelMap[d.level] ?? 0;
      const inLongest = longest.len > 0 && d.date >= longest.start && d.date <= longest.end;
      if (inLongest) {
        const idx = streakStepIdx++;
        const bucket = Math.min(18, Math.floor((idx / Math.max(1, longest.len)) * 18));
        const p1 = (8 + bucket * 2.1).toFixed(1);
        const p2 = (parseFloat(p1) + 3.5).toFixed(1);
        css += `@keyframes sk${bucket}{0%,${p1}%{fill:${pal.squares[lvl]}} ${p2}%,85%{fill:${mode === 'dark' ? '#FF5A5E' : '#E1141A'};filter:brightness(1.15)} 94%,100%{fill:${pal.squares[lvl]}}} .sk${bucket}{animation:sk${bucket} 12s ease-out infinite;}`;
        squares += `<rect class="sk${bucket}" x="${x}" y="${y}" width="${cell}" height="${cell}" rx="2.6" fill="${pal.squares[lvl]}"/>`;
      } else {
        squares += `<rect x="${x}" y="${y}" width="${cell}" height="${cell}" rx="2.6" fill="${pal.squares[lvl]}"/>`;
      }
    });
  });

  const statsX = 948;
  const totalStr = String(ghData.calendar.totalContributions);
  const curStr = `${current.len}d`;
  const longStr = `${longest.len}d`;
  const curRange = current.len ? `${current.start} to ${current.end}` : 'No active streak';
  const longRange = longest.len ? `${longest.start} to ${longest.end}` : 'No streak data';

  const textUsed = `streak Sample data Total contributions Current streak Longest streak ${totalStr} ${curStr} ${longStr} ${curRange} ${longRange}`;
  const fonts = await fontFaceCss(textUsed, [400, 700]);

  const style = `
${fonts}
.title { font-family:'JBMono',monospace; font-weight:700; font-size:17px; fill:${pal.text}; }
.slbl  { font-family:'JBMono',monospace; font-weight:400; font-size:12px; fill:${pal.secondary}; }
.sval  { font-family:'JBMono',monospace; font-weight:700; font-size:26px; fill:${pal.text}; }
.sval-hi { font-family:'JBMono',monospace; font-weight:700; font-size:26px; fill:${pal.squares[mode === 'dark' ? 4 : 3]}; }
.sdate { font-family:'JBMono',monospace; font-weight:400; font-size:10.5px; fill:${pal.secondary}; }
${css}
`;

  const body = `
${cardFrame(W, H, pal)}
<rect x="34" y="27" width="11" height="11" rx="2" fill="${pal.squares[3]}"/>
<text class="title" x="55" y="38">streak</text>
${sampleBadge(W - 126, 20, pal)}
${squares}
<line x1="924" y1="68" x2="924" y2="${H - 36}" stroke="${pal.border}" stroke-width="1"/>
<text class="slbl" x="${statsX}" y="86">Total contributions</text>
<text class="sval" x="${statsX}" y="114">${totalStr}</text>
<text class="slbl" x="${statsX}" y="148">Current streak</text>
<text class="sval" x="${statsX}" y="176">${curStr}</text>
<text class="sdate" x="${statsX}" y="191">${esc(curRange)}</text>
<text class="slbl" x="${statsX + 162}" y="148">Longest streak</text>
<text class="sval-hi" x="${statsX + 162}" y="176">${longStr}</text>
<text class="sdate" x="${statsX + 162}" y="191">${esc(longRange)}</text>
`;
  return svgDoc(W, H, style, body);
}

// ---------------------------------------------------------------------------
// 7. PROJECTS HEADER + 4 HALF-WIDTH PROJECT CARDS
// ---------------------------------------------------------------------------
async function renderProjectsHeader(mode) {
  const W = 1280;
  const H = 64;
  const pal = config.theme[mode];
  const textUsed = 'projects ls ~/projects';
  const fonts = await fontFaceCss(textUsed, [400, 700]);
  const style = `
${fonts}
.title { font-family:'JBMono',monospace; font-weight:700; font-size:17px; fill:${pal.text}; }
.cmd   { font-family:'JBMono',monospace; font-weight:400; font-size:14px; fill:${pal.secondary}; }
`;
  const body = `
${cardFrame(W, H, pal, 14)}
<rect x="34" y="26.5" width="11" height="11" rx="2" fill="${pal.squares[3]}"/>
<text class="title" x="55" y="37.5">projects</text>
<text class="cmd" x="155" y="37.5">ls ~/projects</text>
`;
  return svgDoc(W, H, style, body);
}

const LANG_DOT_COLORS = {
  'C#': '#178600',
  'C++': '#f34b7d',
  'Python': '#3572A5',
  'JavaScript': '#f1e05a',
  'TypeScript': '#3178c6'
};

async function renderProjectCard(proj, idx, mode) {
  const W = 630;
  const H = 166;
  const pal = config.theme[mode];
  const tags = (proj.tags || []).slice(0, 3);
  const textUsed = `${proj.name} ${proj.description} ${proj.language} ${tags.join(' ')} ↗`;
  const fonts = await fontFaceCss(textUsed, [400, 700]);

  let tx = 28;
  const tagMarkup = tags
    .map((t) => {
      const w = Math.max(48, t.length * 8.2 + 20);
      const out = `<g transform="translate(${tx},118)">
        <rect width="${w}" height="24" rx="6" fill="${mode === 'dark' ? '#241214' : '#F2E3DB'}" stroke="${pal.border}" stroke-width="1"/>
        <text class="tag" x="${w / 2}" y="15.5" text-anchor="middle">${esc(t)}</text>
      </g>`;
      tx += w + 8;
      return out;
    })
    .join('');

  const dotColor = LANG_DOT_COLORS[proj.language] || pal.squares[3];
  const delay = (idx * 3.5).toFixed(1);
  const style = `
${fonts}
.name { font-family:'JBMono',monospace; font-weight:700; font-size:19px; fill:${pal.text}; }
.desc { font-family:'JBMono',monospace; font-weight:400; font-size:13.5px; fill:${pal.secondary}; }
.lang { font-family:'JBMono',monospace; font-weight:400; font-size:12.5px; fill:${pal.secondary}; }
.tag  { font-family:'JBMono',monospace; font-weight:400; font-size:11.5px; fill:${pal.text}; }
.arr  { font-family:'JBMono',monospace; font-weight:700; font-size:18px; fill:${pal.squares[mode === 'dark' ? 4 : 3]}; }
@keyframes pr${idx}{0%,${delay}%{opacity:0.35} ${parseFloat(delay) + 5}%,84%{opacity:1} 93%,100%{opacity:0.35}}
.card-in{animation:pr${idx} 12s ease-out infinite;}
`;

  const body = `
${cardFrame(W, H, pal)}
<g class="card-in">
  <rect x="28" y="30" width="9" height="9" rx="2" fill="${pal.squares[3]}"/>
  <text class="name" x="47" y="40">${esc(proj.name)}</text>
  <text class="arr" x="${W - 30}" y="40" text-anchor="end">↗</text>
  <text class="desc" x="28" y="76">${esc(proj.description)}</text>
  <circle cx="${W - 115}" cy="130" r="5" fill="${dotColor}"/>
  <text class="lang" x="${W - 104}" y="134.5">${esc(proj.language)}</text>
  ${tagMarkup}
</g>
`;
  return svgDoc(W, H, style, body);
}

// ---------------------------------------------------------------------------
// 8. LINK BUTTON CARDS (4 small buttons, width 23% in README)
// ---------------------------------------------------------------------------
async function renderLinkCard(link, idx, mode) {
  const W = 304;
  const H = 84;
  const pal = config.theme[mode];
  const textUsed = `${link.label} ${link.handle || ''}`;
  const fonts = await fontFaceCss(textUsed, [400, 700]);
  const si = getSimpleIcon(link.icon);
  let iconColor = si ? `#${si.hex}` : pal.squares[3];
  if (mode === 'dark' && (iconColor.toLowerCase() === '#000000' || iconColor.toLowerCase() === '#181717')) {
    iconColor = pal.text;
  }

  const delay = (idx * 3).toFixed(1);
  const style = `
${fonts}
.lbl { font-family:'JBMono',monospace; font-weight:700; font-size:15.5px; fill:${pal.text}; }
.hdl { font-family:'JBMono',monospace; font-weight:400; font-size:11.5px; fill:${pal.secondary}; }
@keyframes lk${idx}{0%,${delay}%{opacity:0.4} ${parseFloat(delay) + 5}%,84%{opacity:1} 93%,100%{opacity:0.4}}
.lk{animation:lk${idx} 12s ease-out infinite;}
`;

  const body = `
${cardFrame(W, H, pal, 14)}
<g class="lk">
  <rect x="20" y="20" width="44" height="44" rx="10" fill="${mode === 'dark' ? '#241214' : '#F2E3DB'}" stroke="${pal.border}" stroke-width="1"/>
  ${renderIconMarkup(link.icon, 30, 30, 24, iconColor)}
  <text class="lbl" x="78" y="39">${esc(link.label)}</text>
  <text class="hdl" x="78" y="57">${esc(link.handle || '')}</text>
</g>
`;
  return svgDoc(W, H, style, body);
}

// ---------------------------------------------------------------------------
// 9. FOOTER CARD (git push origin main + square progress bar + up-to-date)
// ---------------------------------------------------------------------------
async function renderFooter(mode) {
  const W = 1280;
  const H = 112;
  const pal = config.theme[mode];
  const textUsed = '$ git push origin main Everything up-to-date';
  const fonts = await fontFaceCss(textUsed, [400, 700]);

  const bars = 28;
  const cell = 15;
  const gap = 4;
  const bx0 = 310;
  const by = 48.5;
  let barMarkup = '';
  let css = '';
  for (let i = 0; i < bars; i++) {
    const p1 = (6 + i * 1.4).toFixed(1);
    const p2 = (parseFloat(p1) + 2.5).toFixed(1);
    css += `@keyframes fp${i}{0%,${p1}%{fill:${pal.squares[0]}} ${p2}%,84%{fill:${pal.squares[i >= bars - 4 ? 4 : 3]}} 93%,100%{fill:${pal.squares[0]}}} .fp${i}{animation:fp${i} 12s linear infinite;}`;
    barMarkup += `<rect class="fp${i}" x="${bx0 + i * (cell + gap)}" y="${by}" width="${cell}" height="${cell}" rx="3" fill="${pal.squares[i >= bars - 4 ? 4 : 3]}"/>`;
  }

  const style = `
${fonts}
.cmd  { font-family:'JBMono',monospace; font-weight:700; font-size:15.5px; fill:${pal.text}; }
.ok   { font-family:'JBMono',monospace; font-weight:700; font-size:15px; fill:${pal.squares[mode === 'dark' ? 4 : 3]}; }
.dim  { fill:${pal.secondary}; }
@keyframes doneFade{0%,46%{opacity:0} 52%,84%{opacity:1} 93%,100%{opacity:0}}
.ok-anim{animation:doneFade 12s ease-out infinite;}
${css}
`;

  const body = `
${cardFrame(W, H, pal)}
<text class="cmd" x="36" y="61" fill="${pal.secondary}">$</text>
<text class="cmd" x="56" y="61">git push origin main</text>
${barMarkup}
<text class="ok ok-anim" x="${W - 38}" y="61" text-anchor="end">Everything up-to-date</text>
`;
  return svgDoc(W, H, style, body);
}

// ---------------------------------------------------------------------------
// Write all SVGs & README.md
// ---------------------------------------------------------------------------
await fs.mkdir(cardsDir, { recursive: true });

async function writePair(base, fn) {
  for (const mode of ['light', 'dark']) {
    const svg = await fn(mode);
    await fs.writeFile(path.join(cardsDir, `${base}-${mode}.svg`), svg, 'utf8');
  }
}

await writePair('header', renderHeader);
await writePair('about', renderAbout);
await writePair('stack', renderStack);
await writePair('stats', renderStats);
await writePair('languages', renderLanguages);
await writePair('streak', renderStreak);
await writePair('projects-header', renderProjectsHeader);
for (let i = 0; i < config.projects.length; i++) {
  await writePair(`project-${i}`, (m) => renderProjectCard(config.projects[i], i, m));
}
for (let i = 0; i < config.links.length; i++) {
  await writePair(`link-${i}`, (m) => renderLinkCard(config.links[i], i, m));
}
await writePair('footer', renderFooter);

function picture(base, alt, widthAttr) {
  return `<picture><source media="(prefers-color-scheme: dark)" srcset="./profile/cards/${base}-dark.svg"><source media="(prefers-color-scheme: light)" srcset="./profile/cards/${base}-light.svg"><img src="./profile/cards/${base}-dark.svg" alt="${esc(alt)}" width="${widthAttr}"></picture>`;
}

const p = config.projects;
const l = config.links;

const readme = `<div align="center">

${picture('header', `${config.displayName} — ${config.role}`, '100%')}

${picture('about', 'About — git log graph', '100%')}

${picture('stack', 'Tech stack', '100%')}

${picture('stats', 'GitHub stats', '100%')}

${picture('languages', 'Top languages', '100%')}

${picture('streak', 'Contribution graph and streak', '100%')}

${picture('projects-header', 'Projects', '100%')}

<a href="${p[0].url}">${picture('project-0', `${p[0].name} — ${p[0].description}`, '49%')}</a> <a href="${p[1].url}">${picture('project-1', `${p[1].name} — ${p[1].description}`, '49%')}</a>

<a href="${p[2].url}">${picture('project-2', `${p[2].name} — ${p[2].description}`, '49%')}</a> <a href="${p[3].url}">${picture('project-3', `${p[3].name} — ${p[3].description}`, '49%')}</a>

<a href="${l[0].url}">${picture('link-0', `${l[0].label} ${l[0].handle}`, '23%')}</a> <a href="${l[1].url}">${picture('link-1', `${l[1].label} ${l[1].handle}`, '23%')}</a> <a href="${l[2].url}">${picture('link-2', `${l[2].label} ${l[2].handle}`, '23%')}</a> <a href="${l[3].url}">${picture('link-3', `${l[3].label} ${l[3].handle}`, '23%')}</a>

${picture('footer', 'git push origin main — Everything up-to-date', '100%')}

</div>
`;

await fs.writeFile(path.join(rootDir, 'README.md'), readme, 'utf8');
console.log(`Rendered ${2 * (8 + config.projects.length + config.links.length)} SVGs into profile/cards/ and updated README.md (sample=${isSample})`);
