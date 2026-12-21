#!/usr/bin/env node
/*
  Lit windows: the Riyadh skyline drawn from real activity.

  Each tower is a month and each window is a day of that month. A window is lit
  (amber) when that day has at least one contribution; tower height grows with
  the square root of the month's total. Kingdom Centre, Al Faisaliah and a palm
  stand at the end of the row, using the exact line work of the site's hero
  skyline (index.html, viewBox 0 0 1200 520), so the kit and the site match.

  Copied unchanged in behaviour from the brand kit (HESHAM-SA.github.io,
  brand/tools/skyline.mjs) so this repository's Action is self-contained.

  Usage:
    node scripts/lib/skyline.mjs --in data/activity.json --out sky.svg
      [--theme night|day]      night: for the navy panel. day: for sky or white.
      [--lang en|ar]           month labels; ar runs right to left, January on the right.
      [--months N]             last N months (ending at --end) instead of the calendar year.
      [--end YYYY-MM]          last month shown with --months (default: latest month in the data).
      [--labels on|off]        month names under the ground and totals above the towers.
      [--landmarks on|off]     Kingdom Centre, Al Faisaliah and the palm (default on).
      [--background on|off]    paint the theme's ground behind the drawing (default on).

  Input: { "year": 2026, "days": { "2026-01-11": 1, ... } }. Missing days count as 0,
  so an empty or partial file still draws every month, unlit.

  Also importable: buildSkyline() returns the pieces (defs and body) so other
  builders (readme-header.mjs, build.mjs) can place the drawing inside their own SVG.
  No dependencies; the output is deterministic for the same input and options.
*/

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/* ---------- palette (DESIGN.md "Sky and Ink") ---------- */

export const THEMES = {
  // Day: navy ink on the sky wash, white and pale towers, as in the site's hero.
  day: {
    ground: ['#c5e9ff', '#eaf4f8'], // sky-top -> ground
    ink: '#201561',
    fills: ['#ffffff', '#ddf0fd', '#ffffff', '#fde7ee'],
    lit: '#ffb347',
    // On a pale tower amber alone is too faint, so a lit window also gets a navy
    // outline: the lit/unlit difference never rests on hue alone.
    litStroke: '#201561',
    unlit: '#201561',
    unlitOpacity: 0.1,
    floorOpacity: 0.22,
    label: '#4a4870', // ink-2
    total: '#201561',
    sun: '#ffd9a3',
    orb: '#ffb347',
    cloud: '#ffffff',
    wobble: 2.6,
    birds: true,
  },
  // Night: the contact panel's skyline, light-blue ink, indigo towers, amber windows.
  night: {
    ground: ['#201561', '#201561'],
    ink: '#c5e9ff',
    fills: ['#2c247a', '#2a2470', '#2c247a', '#3a2a78'],
    lit: '#ffb347',
    litStroke: null,
    unlit: '#ffffff',
    unlitOpacity: 0.14,
    floorOpacity: 0.2,
    label: '#c9ccf2', // contact-ink-2
    total: '#ffffff',
    sun: '#f2e7c9', // the sun becomes a pale moon
    orb: '#ffb347',
    cloud: '#2f2878',
    wobble: 1.8,
    birds: false,
  },
};

const MONTHS = {
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  en_long: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  ar: ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'],
};

// System fonts only: the labels must look right where no web font can load.
const FONT_STACK = "Lexend, 'Readex Pro', system-ui, -apple-system, 'Segoe UI', Roboto, 'Noto Sans', 'Noto Sans Arabic', Tahoma, sans-serif";

/* ---------- geometry, in skyline units (1 unit = 1px at scale 1) ---------- */

const G = {
  cols: 4, // windows per floor; a month's 28-31 days make 7-8 floors
  winW: 5.5,
  winH: 7.5,
  pitchX: 8,
  pitchY: 11,
  towerW: 42,
  gap: 9,
  roofPad: 10, // from the roof line to the first row of windows
  minH: 112, // an empty month: just tall enough for its windows
  growth: 7.5, // extra height per sqrt(contribution)
  maxGrowth: 124, // cap, so a very busy year still fits; scales all towers alike
  margin: 14,
  top: 300, // space above the ground; the tallest landmark reaches ~273
  below: 18, // space under the ground (labels add more)
  landmarkScale: 0.62, // site drawing units -> skyline units
  landmarkGap: 12,
};

// The landmarks, copied from the site's hero skyline (index.html). Site units; ground at y=500.
// Only Kingdom Centre, Al Faisaliah, the palm between them, one cloud and a bird are kept:
// the site's plain blocks are replaced by the month towers.
const LM = { x0: 760, x1: 1132, ground: 500 };
function landmarks(t) {
  const line = `fill="none" stroke="${t.ink}" stroke-linecap="round" stroke-linejoin="round"`;
  return [
    `<path d="M868 108 Q866 92 882 91 Q889 74 909 79 Q920 66 938 77 Q954 76 955 92 Q968 97 960 109 Z" fill="${t.cloud}" stroke="${t.ink}" stroke-width="2.5" stroke-linejoin="round"/>`,
    t.birds ? `<path d="M1060 150 Q1066 144 1071 150 Q1076 144 1082 150" ${line} stroke-width="2.2"/>` : '',
    // Kingdom Centre
    `<path d="M772 500 Q786 330 791 180 L799 61 L806 63 Q820 302 834 61 L841 62 L848 182 Q854 332 869 500 Z" fill="${t.fills[1]}" stroke="${t.ink}" stroke-width="3.8" stroke-linecap="round" stroke-linejoin="round"/>`,
    `<path d="M808 121 Q820 123 832 120 M807 131 H834 M789 240 Q820 238 851 241 M786 300 H854 M782 361 Q820 358 858 360 M778 420 H862" ${line} stroke-width="2.2"/>`,
    // Al Faisaliah
    `<path d="M975 500 L1003 150 M1045 500 L1017 150" ${line} stroke-width="3.8"/>`,
    `<path d="M990 500 L1006 168 M1030 500 L1014 168 M983 392 Q1010 390 1037 393 M991 290 H1029 M997 214 Q1010 212 1023 215" ${line} stroke-width="2.2"/>`,
    `<circle cx="1010" cy="136" r="18" fill="${t.orb}"/>`,
    `<path d="M1010 118 Q1029 119 1028 137 Q1027 155 1009 154 Q992 153 992 135 Q993 118 1010 118 M1010 118 L1011 40" ${line} stroke-width="3"/>`,
    // Palm
    `<path d="M960 500 Q954 462 963 422 M963 422 Q937 410 919 426 M963 422 Q945 398 925 400 M963 422 Q987 400 1005 406 M963 422 Q989 418 1001 440" ${line} stroke-width="3"/>`,
  ].join('');
}
// The sun (a moon at night) sits up beside Al Faisaliah, as on the site.
const SUN = { cx: 1102, cy: 66, r: 30 };

/* ---------- data ---------- */

const pad2 = (n) => String(n).padStart(2, '0');
const daysIn = (y, m) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();

/** Turn {days:{'YYYY-MM-DD':n}} into an ordered list of months with per-day counts. */
export function monthSeries(input, { months = null, end = null } = {}) {
  const days = (input && typeof input.days === 'object' && input.days) || {};
  const keys = Object.keys(days).filter((k) => /^\d{4}-\d{2}-\d{2}$/.test(k)).sort();
  let year = Number.isInteger(input?.year) ? input.year : null;
  if (year == null) year = keys.length ? Number(keys[keys.length - 1].slice(0, 4)) : new Date().getUTCFullYear();

  let list = [];
  if (months) {
    let ey, em;
    if (end && /^\d{4}-\d{2}$/.test(end)) [ey, em] = [Number(end.slice(0, 4)), Number(end.slice(5)) - 1];
    else if (keys.length) [ey, em] = [Number(keys.at(-1).slice(0, 4)), Number(keys.at(-1).slice(5, 7)) - 1];
    else [ey, em] = [year, 11];
    for (let i = months - 1; i >= 0; i--) {
      const t = ey * 12 + em - i;
      list.push({ year: Math.floor(t / 12), month: t % 12 });
    }
  } else {
    for (let m = 0; m < 12; m++) list.push({ year, month: m });
  }

  return list.map(({ year: y, month: m }) => {
    const counts = [];
    for (let d = 1; d <= daysIn(y, m); d++) {
      const v = Number(days[`${y}-${pad2(m + 1)}-${pad2(d)}`]);
      counts.push(Number.isFinite(v) && v > 0 ? Math.round(v) : 0);
    }
    const total = counts.reduce((a, b) => a + b, 0);
    return { year: y, month: m, counts, total, active: counts.filter(Boolean).length };
  });
}

/** Plain-language totals, used for <title>/<desc> and by other builders. */
export function summarize(series, lang = 'en') {
  const total = series.reduce((a, s) => a + s.total, 0);
  const active = series.reduce((a, s) => a + s.active, 0);
  const days = series.reduce((a, s) => a + s.counts.length, 0);
  const busiest = series.reduce((b, s) => (s.total > (b ? b.total : 0) ? s : b), null);
  const first = series[0], last = series.at(-1);
  const span = first.year === last.year && first.month === 0 && last.month === 11
    ? String(first.year)
    : `${MONTHS[lang === 'ar' ? 'ar' : 'en_long'][first.month]} ${first.year} – ${MONTHS[lang === 'ar' ? 'ar' : 'en_long'][last.month]} ${last.year}`;
  if (lang === 'ar') {
    return {
      total, active, days, span,
      title: `النوافذ المضيئة: نشاط ${span} على GitHub`,
      desc: `الأبراج: ${series.length}، برج لكل شهر، وكل نافذة يوم. النافذة المضيئة يوم فيه مساهمات. ` +
        `الأيام المضيئة: ${active} من ${days}. المساهمات: ${total}.` +
        (busiest ? ` أكثر شهر: ${MONTHS.ar[busiest.month]} (${busiest.total}).` : ' لا توجد مساهمات في هذه الفترة.'),
    };
  }
  return {
    total, active, days, span,
    title: `Lit windows: GitHub activity, ${span}`,
    desc: `${series.length} towers, one per month; each window is a day, lit when it had contributions. ` +
      `${active} of ${days} days lit, ${total} contributions.` +
      (busiest ? ` Busiest month: ${MONTHS.en_long[busiest.month]} (${busiest.total}).` : ' No contributions in this period.'),
  };
}

/* ---------- drawing ---------- */

const f1 = (n) => (Math.round(n * 10) / 10).toString();
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Four small roof ornaments, chosen by month so the row reads as a skyline, not a bar chart.
// Returns the path and how far it rises above the roof line.
function roof(variant, x, top, w) {
  const cx = x + w / 2;
  switch (variant) {
    case 0: return { d: `M${f1(cx - 5)} ${f1(top)} L${f1(cx)} ${f1(top - 20)} L${f1(cx + 5)} ${f1(top)}`, rise: 20, closed: false };
    case 1: return { d: `M${f1(x + 8)} ${f1(top)} v-7 h${f1(w - 16)} v7 Z M${f1(cx)} ${f1(top - 7)} v-11`, rise: 18, closed: true };
    case 2: return { d: `M${f1(x + 5)} ${f1(top)} Q${f1(cx)} ${f1(top - 18)} ${f1(x + w - 5)} ${f1(top)} Z`, rise: 9, closed: true };
    default: return { d: `M${f1(x + 12)} ${f1(top)} v-5 h${f1(w - 24)} v5 Z M${f1(cx)} ${f1(top - 5)} v-14 M${f1(cx - 3)} ${f1(top - 12)} h6`, rise: 19, closed: true };
  }
}

/**
 * Build the skyline. Returns { width, height, groundY, defs, body, summary, series }.
 * `body` is a fragment in skyline units; wrap it in a transform to place it.
 */
export function buildSkyline(input, opts = {}) {
  const o = {
    theme: 'night', lang: 'en', months: null, end: null,
    labels: true, landmarks: true, ground: true, idPrefix: 'sky', ...opts,
  };
  const t = THEMES[o.theme] || THEMES.night;
  const rtl = o.lang === 'ar';
  const series = monthSeries(input, o);
  const summary = summarize(series, o.lang);

  const n = series.length;
  const towersW = n * G.towerW + (n - 1) * G.gap;
  const lmW = o.landmarks ? (LM.x1 - LM.x0) * G.landmarkScale : 0;
  const width = G.margin * 2 + towersW + (o.landmarks ? G.landmarkGap + lmW : 0);
  const labelSpace = o.labels ? 26 : 0;
  const totalSpace = o.labels ? 18 : 0; // room for the count above the tallest roof
  const groundY = G.top + totalSpace;
  const height = groundY + G.below + labelSpace;

  // Mirror every x for Arabic so January sits on the right and the landmarks on the left.
  const X = (x, w = 0) => (rtl ? width - x - w : x);

  const maxTotal = Math.max(0, ...series.map((s) => s.total));
  const k = maxTotal > 0 ? Math.min(G.growth, G.maxGrowth / Math.sqrt(maxTotal)) : 0;

  const ink = [];
  const wins = [];
  const text = [];

  series.forEach((s, i) => {
    const x = X(G.margin + i * (G.towerW + G.gap), G.towerW);
    const h = G.minH + k * Math.sqrt(s.total);
    const top = groundY - h;
    const fill = t.fills[i % t.fills.length];
    ink.push(`<rect x="${f1(x)}" y="${f1(top)}" width="${G.towerW}" height="${f1(h)}" fill="${fill}" stroke-width="2.2"/>`);

    let rise = 0;
    if (s.total > 0) {
      const r = roof(s.month % 4, x, top, G.towerW);
      rise = r.rise;
      ink.push(`<path d="${r.d}" fill="${r.closed ? fill : 'none'}" stroke-width="2"/>`);
    }

    // Floor lines under the windows give the tower its height without more windows.
    const gridBottom = top + G.roofPad + (Math.ceil(31 / G.cols) - 1) * G.pitchY + G.winH;
    const floors = [];
    for (let y = gridBottom + 12; y < groundY - 6; y += 12) floors.push(`M${f1(x + 5)} ${f1(y)} h${G.towerW - 10}`);
    if (floors.length) ink.push(`<path d="${floors.join(' ')}" stroke-width="1" opacity="${t.floorOpacity}"/>`);

    // Day d sits in reading order: left to right in English, right to left in Arabic.
    const gridW = (G.cols - 1) * G.pitchX + G.winW;
    const gx = x + (G.towerW - gridW) / 2;
    const lit = [], dark = [];
    s.counts.forEach((c, d) => {
      let col = d % G.cols;
      if (rtl) col = G.cols - 1 - col;
      const row = Math.floor(d / G.cols);
      const r = `<rect x="${f1(gx + col * G.pitchX)}" y="${f1(top + G.roofPad + row * G.pitchY)}" width="${G.winW}" height="${G.winH}" rx="0.8"/>`;
      (c ? lit : dark).push(r);
    });
    if (dark.length) wins.push(`<g fill="${t.unlit}" fill-opacity="${t.unlitOpacity}">${dark.join('')}</g>`);
    if (lit.length) {
      const stroke = t.litStroke ? ` stroke="${t.litStroke}" stroke-width="0.9"` : '';
      wins.push(`<g fill="${t.lit}"${stroke}>${lit.join('')}</g>`);
    }

    if (o.labels) {
      const cx = f1(x + G.towerW / 2);
      const multiYear = series[0].year !== series.at(-1).year;
      const name = MONTHS[rtl ? 'ar' : 'en'][s.month] + (multiYear && (s.month === 0 || i === 0) ? ` ${s.year}` : '');
      text.push(`<text x="${cx}" y="${f1(groundY + G.below + 6)}" font-size="11" font-weight="500" fill="${t.label}">${esc(name)}</text>`);
      text.push(`<text x="${cx}" y="${f1(top - rise - 5)}" font-size="11" font-weight="700" fill="${t.total}">${s.total}</text>`);
    }
  });

  if (o.landmarks) {
    const s = G.landmarkScale;
    const left = G.margin + towersW + G.landmarkGap;
    const ty = groundY - LM.ground * s;
    // In Arabic the whole cluster flips, exactly as the site mirrors its skyline in RTL.
    const tf = rtl
      ? `translate(${f1(width - left + LM.x0 * s)} ${f1(ty)}) scale(${-s} ${s})`
      : `translate(${f1(left - LM.x0 * s)} ${f1(ty)}) scale(${s})`;
    ink.push(`<circle transform="${tf}" cx="${SUN.cx}" cy="${SUN.cy}" r="${SUN.r}" fill="${t.sun}" stroke="none"/>`);
    ink.push(`<g transform="${tf}">${landmarks(t)}</g>`);
  }

  // The ground: one bold hand line, and a faint second one under it, as in the hero.
  // Builders that run their own horizon across a wider canvas pass ground: false.
  if (o.ground) ink.push(...groundLines(0, width, groundY));

  const fid = `${o.idPrefix}-hand`;
  const defs = handFilter(fid, t.wobble);

  // Line work goes through the pen wobble; windows stay crisp on top so each day reads.
  const body =
    `<g filter="url(#${fid})" stroke="${t.ink}" stroke-linecap="round" stroke-linejoin="round">${ink.join('')}</g>` +
    `<g>${wins.join('')}</g>` +
    (text.length ? `<g font-family="${esc(FONT_STACK)}" text-anchor="middle">${text.join('')}</g>` : '');

  return { width: Math.ceil(width), height: Math.ceil(height), groundY, defs, body, summary, series, theme: t };
}

/** The hand-drawn horizon from x0 to x1: a bold line and a faint one under it. */
export function groundLines(x0, x1, y) {
  const W = x1 - x0;
  return [
    `<path d="M${f1(x0 + 2)} ${f1(y)} Q${f1(x0 + W * 0.25)} ${f1(y + 2)} ${f1(x0 + W * 0.5)} ${f1(y - 1)} T${f1(x1 - 2)} ${f1(y + 1)}" fill="none" stroke-width="2.6"/>`,
    `<path d="M${f1(x0 + W * 0.2)} ${f1(y + 10)} Q${f1(x0 + W * 0.45)} ${f1(y + 6)} ${f1(x0 + W * 0.65)} ${f1(y + 10)} T${f1(x1 - 12)} ${f1(y + 9)}" fill="none" stroke-width="1.8" opacity="0.4"/>`,
  ];
}

/** The pen wobble, the same turbulence as the site's #sky-hand filter. */
export function handFilter(id, scale) {
  return (
    `<filter id="${id}" x="-2%" y="-6%" width="104%" height="112%">` +
    `<feTurbulence type="fractalNoise" baseFrequency="0.035" numOctaves="2" seed="11" result="grain"/>` +
    `<feDisplacementMap in="SourceGraphic" in2="grain" scale="${scale}" xChannelSelector="R" yChannelSelector="G"/>` +
    `</filter>`
  );
}

/** A standalone SVG document. */
export function renderSkylineSVG(input, opts = {}) {
  const o = { background: true, ...opts };
  const sk = buildSkyline(input, o);
  const id = o.idPrefix || 'sky';
  const lang = o.lang === 'ar' ? 'ar' : 'en';
  const bg = o.background
    ? `<linearGradient id="${id}-bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${sk.theme.ground[0]}"/><stop offset="1" stop-color="${sk.theme.ground[1]}"/></linearGradient>`
    : '';
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${sk.width} ${sk.height}" width="${sk.width}" height="${sk.height}" role="img" aria-labelledby="${id}-title ${id}-desc" lang="${lang}" data-ground="${sk.groundY}">\n` +
    `<title id="${id}-title">${esc(sk.summary.title)}</title>\n` +
    `<desc id="${id}-desc">${esc(sk.summary.desc)}</desc>\n` +
    `<defs>${bg}${sk.defs}</defs>\n` +
    (o.background ? `<rect width="100%" height="100%" fill="url(#${id}-bg)"/>\n` : '') +
    sk.body +
    `\n</svg>\n`
  );
}

/* ---------- CLI ---------- */

function parseArgs(argv) {
  const a = {};
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (!k.startsWith('--')) continue;
    const v = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : 'on';
    a[k.slice(2)] = v;
  }
  return a;
}

const onOff = (v, dflt) => (v == null ? dflt : !/^(off|false|0|no)$/i.test(v));

function main() {
  const a = parseArgs(process.argv.slice(2));
  if (a.help) {
    console.log('node skyline.mjs --in data.json --out sky.svg [--theme night|day] [--lang en|ar] [--months N] [--end YYYY-MM] [--labels on|off] [--landmarks on|off] [--background on|off]');
    return;
  }
  if (!a.in) {
    console.error('skyline: --in <json> is required (see --help)');
    process.exit(2);
  }
  let input;
  try {
    input = JSON.parse(readFileSync(a.in, 'utf8'));
  } catch (e) {
    console.error(`skyline: cannot read ${a.in}: ${e.message}`);
    process.exit(1);
  }
  const theme = a.theme === 'day' ? 'day' : 'night';
  const lang = a.lang === 'ar' ? 'ar' : 'en';
  const months = a.months ? Math.max(1, Math.min(36, parseInt(a.months, 10) || 12)) : null;
  const svg = renderSkylineSVG(input, {
    theme, lang, months, end: a.end || null,
    labels: onOff(a.labels, true),
    landmarks: onOff(a.landmarks, true),
    background: onOff(a.background, true),
  });
  if (a.out) {
    writeFileSync(a.out, svg);
    console.error(`skyline: wrote ${a.out}`);
  } else {
    process.stdout.write(svg);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
