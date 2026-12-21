#!/usr/bin/env node
/*
  README header banners: name, role line and the lit-windows skyline.

  Copied from the brand kit (HESHAM-SA.github.io, brand/tools/readme-header.mjs) so this
  repository's Action is self-contained. Changes from the kit: the outlined text sits next
  to this file, header() and writeHeaders() take { months, end } for a rolling window,
  and the CLI defaults point at this repository's data/ and assets/.

    node scripts/lib/readme-header.mjs [--in data/activity.json] [--out-dir assets] [--months 12 --end YYYY-MM]

  Writes header-{en,ar}-{light,dark}.svg (1200x360). They are meant for a
  <picture> with prefers-color-scheme in the GitHub profile README, so each file
  is pure SVG: no scripts, no foreignObject, no external files, no web fonts.
  The name and role are outlined paths from brand/src/outlined-text.json
  (made by outline_text.py, Python, run only when a text changes); everything
  else is drawn here, so a daily refresh of the skyline needs only Node.
*/

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSkyline, groundLines, handFilter, THEMES } from './skyline.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');

const W = 1200;
const H = 360;
const GROUND = 318; // the horizon, shared by the skyline and the full-width ground line
const MARGIN = 64;

// Text and ground colors per mode (DESIGN.md tokens; dark follows the site's dark theme).
const MODES = {
  light: {
    sky: ['#c5e9ff', '#eaf4f8'], // sky-top -> ground
    first: '#201561', // display, Ink Navy
    last: '#2580cc', // display-2-sky: Folio Blue's deeper step for type set on the sky
    role: '#201561',
    dots: '#f6b4c6',
    dotsOpacity: 1,
    skyline: 'day',
  },
  dark: {
    sky: ['#1b1656', '#0d0a2b'], // the site's sky after dark
    first: '#f3f4ff',
    last: '#6cb8f2',
    role: '#f3f4ff',
    dots: '#ff6b98',
    dotsOpacity: 0.35,
    skyline: 'night',
  },
};

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const f1 = (n) => (Math.round(n * 10) / 10).toString();

function textPath(run, x, baseline, size, fill) {
  const s = size / 1000;
  return `<path transform="translate(${f1(x)} ${f1(baseline)}) scale(${s})" fill="${fill}" d="${run.d}"/>`;
}

export function header(data, glyphs, { lang, mode, months = null, end = null }) {
  const m = MODES[mode];
  const rtl = lang === 'ar';
  const id = `h-${lang}-${mode}`;
  const parts = [];
  let textRight; // the inner edge of the text block, to keep the skyline clear of it

  if (!rtl) {
    // Two stacked lines, HESHAM in navy and ALSADAN in blue, as in the hero.
    const nameSize = 64, roleSize = 22;
    const b1 = 122, b2 = b1 + nameSize * 0.92, r1 = b2 + 44, r2 = r1 + roleSize * 1.3;
    parts.push(textPath(glyphs['en.first'], MARGIN, b1, nameSize, m.first));
    parts.push(textPath(glyphs['en.last'], MARGIN, b2, nameSize, m.last));
    parts.push(textPath(glyphs['en.role1'], MARGIN, r1, roleSize, m.role));
    parts.push(textPath(glyphs['en.role2'], MARGIN, r2, roleSize, m.role));
    const widest = Math.max(...['en.first', 'en.last'].map((k) => glyphs[k].advance * nameSize / 1000),
      ...['en.role1', 'en.role2'].map((k) => glyphs[k].advance * roleSize / 1000));
    textRight = MARGIN + widest;
  } else {
    // Arabic sets the two names inline on one line, right aligned, no tracking.
    const nameSize = 58, roleSize = 22, space = 0.28 * nameSize;
    const b1 = 136, r1 = b1 + 70, r2 = r1 + roleSize * 1.5;
    const right = W - MARGIN;
    const wFirst = glyphs['ar.first'].advance * nameSize / 1000;
    const wLast = glyphs['ar.last'].advance * nameSize / 1000;
    parts.push(textPath(glyphs['ar.first'], right - wFirst, b1, nameSize, m.first));
    parts.push(textPath(glyphs['ar.last'], right - wFirst - space - wLast, b1, nameSize, m.last));
    const w1 = glyphs['ar.role1'].advance * roleSize / 1000;
    const w2 = glyphs['ar.role2'].advance * roleSize / 1000;
    parts.push(textPath(glyphs['ar.role1'], right - w1, r1, roleSize, m.role));
    parts.push(textPath(glyphs['ar.role2'], right - w2, r2, roleSize, m.role));
    textRight = right - Math.max(wFirst + space + wLast, w1, w2); // inner (left) edge
  }

  // The skyline fills the other side, scaled to the room left beside the text.
  const sk = buildSkyline(data, {
    theme: m.skyline, lang, months, end, labels: false, ground: false, idPrefix: `${id}-sky`,
  });
  const room = rtl ? textRight - 48 - 20 : W - 20 - (textRight + 48);
  const scale = Math.min(1, room / sk.width);
  const skx = rtl ? 20 : W - 20 - sk.width * scale;
  const sky = GROUND - sk.groundY * scale;

  const t = THEMES[m.skyline];
  const groundFilter = `${id}-hand`;
  const title = rtl
    ? 'هشام السعدان، عالم بيانات ومهندس ذكاء اصطناعي في القطاع التعليمي'
    : 'Hesham Alsadan, Data Scientist & AI Engineer in Education';
  const desc = `${sk.summary.title}. ${sk.summary.desc}`;

  // Halftone dots fade in from the top start corner, the site's printed texture.
  const dotsCx = rtl ? '100%' : '0%';

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-labelledby="${id}-title ${id}-desc" lang="${lang}">
<title id="${id}-title">${esc(title)}</title>
<desc id="${id}-desc">${esc(desc)}</desc>
<defs>
<linearGradient id="${id}-bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${m.sky[0]}"/><stop offset="1" stop-color="${m.sky[1]}"/></linearGradient>
<pattern id="${id}-dots" width="12" height="12" patternUnits="userSpaceOnUse"><circle cx="6" cy="6" r="1.5" fill="${m.dots}" fill-opacity="${m.dotsOpacity}"/></pattern>
<radialGradient id="${id}-fade" cx="${dotsCx}" cy="0%" r="70%"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
<mask id="${id}-mask"><rect width="${W}" height="${H}" fill="url(#${id}-fade)"/></mask>
<clipPath id="${id}-clip"><rect width="${W}" height="${H}" rx="28"/></clipPath>
${handFilter(groundFilter, t.wobble)}
${sk.defs}
</defs>
<g clip-path="url(#${id}-clip)">
<rect width="${W}" height="${H}" fill="url(#${id}-bg)"/>
<rect x="${rtl ? W - 560 : 0}" width="560" height="300" fill="url(#${id}-dots)" mask="url(#${id}-mask)"/>
<g filter="url(#${groundFilter})" stroke="${t.ink}" stroke-linecap="round">${groundLines(-10, W + 10, GROUND).join('')}</g>
<g transform="translate(${f1(skx)} ${f1(sky)}) scale(${f1(scale * 1000) / 1000})">${sk.body}</g>
${parts.join('\n')}
</g>
</svg>
`;
}

export const loadGlyphs = () => JSON.parse(readFileSync(join(HERE, 'outlined-text.json'), 'utf8'));

/** Write all four headers; returns the file paths. */
export function writeHeaders(data, outDir = join(ROOT, 'assets'), { months = null, end = null } = {}) {
  const glyphs = loadGlyphs();
  mkdirSync(outDir, { recursive: true });
  const files = [];
  for (const lang of ['en', 'ar']) {
    for (const mode of ['light', 'dark']) {
      const file = join(outDir, `header-${lang}-${mode}.svg`);
      writeFileSync(file, header(data, glyphs, { lang, mode, months, end }));
      files.push(file);
    }
  }
  return files;
}

function main() {
  const args = process.argv.slice(2);
  const get = (k, d) => { const i = args.indexOf(k); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
  const data = JSON.parse(readFileSync(get('--in', join(ROOT, 'data', 'activity.json')), 'utf8'));
  const months = get('--months', null) ? Number(get('--months')) : null;
  for (const f of writeHeaders(data, get('--out-dir', join(ROOT, 'assets')), { months, end: get('--end', null) })) console.error(`readme-header: wrote ${f}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
