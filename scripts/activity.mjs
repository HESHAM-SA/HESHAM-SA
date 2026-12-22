#!/usr/bin/env node
/*
  Work log: real activity for the profile README, private work as counts only.

    node scripts/activity.mjs                 fetch, then write data/ and assets/, and the project list
                                              of any README that has the activity markers
    node scripts/activity.mjs --dry-run       fetch and print a summary; write nothing
    node scripts/activity.mjs --offline FILE  rebuild assets/ and the README blocks from an
                                              existing activity.json, no network
    node scripts/activity.mjs --debug         also print stack traces of unexpected errors
                                              (local use only; never set it in the workflow)

  Env:
    GITHUB_TOKEN    the workflow's own token. Used only for the public contribution calendar,
                    so the calendar is read the way a visitor sees it.
    ACTIVITY_TOKEN  a fine-grained PAT of the owner, read-only Contents + Metadata on the
                    repositories listed in config/projects.json.

  Privacy: repositories are addressed only by their numeric id. From GitHub's answers the
  script keeps nothing but commit dates (and checks the id); names, descriptions, messages,
  branches and URLs are never stored, written or printed. Error lines carry the numeric id
  and an HTTP status only. Public names, descriptions and stacks come from the config file.

  Node 20+, no dependencies. Output is deterministic for the same input; generated_at is the
  only timestamp, and files are not rewritten when nothing else would change.
*/

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderSkylineSVG } from './lib/skyline.mjs';
import { header as renderHeader, loadGlyphs } from './lib/readme-header.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const API = 'https://api.github.com';
const DAY_MS = 86400000;
const WEEKS = 12;
const MONTHS_IN_RANGE = 12;
const MAX_PAGES = 50; // 5,000 commits per project per run is far above any real need

/** What each level shows. Anything else in the config is hidden. */
export const LEVELS = {
  pulse: { desc: false },
  'pulse+desc': { desc: true },
  case: { desc: true },
};

/** An error whose message is safe to print: it never contains private data. */
export class SafeError extends Error {}
export class HttpError extends SafeError {
  constructor(label, status) {
    super(`${label}: HTTP ${status}`);
    this.status = status;
  }
}

/* ---------- dates (all UTC, ISO YYYY-MM-DD) ---------- */

const pad2 = (n) => String(n).padStart(2, '0');
export const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);
export const dayMs = (iso) => Date.parse(`${iso}T00:00:00Z`);
export const addDays = (iso, n) => isoDay(dayMs(iso) + n * DAY_MS);
const isIsoDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

/** The last 12 calendar months, ending with today's month (the skyline's window). */
export function computeRange(today) {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7)) - 1;
  const t = y * 12 + m - (MONTHS_IN_RANGE - 1);
  return {
    from: `${Math.floor(t / 12)}-${pad2((t % 12) + 1)}-01`,
    to: isoDay(Date.UTC(y, m + 1, 0)),
    months: MONTHS_IN_RANGE,
  };
}

/** Split [from, to] into spans GitHub accepts (contributionsCollection: at most one year). */
export function yearChunks(from, to) {
  const out = [];
  let a = from;
  while (a <= to) {
    const b = addDays(a, 364) < to ? addDays(a, 364) : to;
    out.push([a, b]);
    a = addDays(b, 1);
  }
  return out;
}

/** Start dates of the last n weeks (Sunday first, like GitHub's calendar), oldest first. */
export function weekStarts(today, n = WEEKS) {
  const current = addDays(today, -new Date(dayMs(today)).getUTCDay());
  return Array.from({ length: n }, (_, i) => addDays(current, -(n - 1 - i) * 7));
}

/** Count commit days into the last n weeks. */
export function bucketWeeks(commitDays, today, n = WEEKS) {
  const starts = weekStarts(today, n);
  const counts = starts.map(() => 0);
  const first = dayMs(starts[0]);
  for (const d of commitDays) {
    if (!isIsoDay(d) || d < starts[0] || d > today) continue;
    const i = Math.floor((dayMs(d) - first) / (7 * DAY_MS));
    if (i >= 0 && i < n) counts[i] += 1;
  }
  return starts.map((start, i) => ({ start, commits: counts[i] }));
}

/** Move a previous run's weeks onto the current window (weeks that fell out are dropped). */
export function reshiftWeeks(prevWeeks, today, n = WEEKS) {
  const known = new Map((Array.isArray(prevWeeks) ? prevWeeks : []).map((w) => [w.start, Number(w.commits) || 0]));
  return weekStarts(today, n).map((start) => ({ start, commits: known.get(start) || 0 }));
}

const sortKeys = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

function countDays(days) {
  const out = {};
  for (const d of days) out[d] = (out[d] || 0) + 1;
  return out;
}

function filterDays(days, from, to) {
  const out = {};
  for (const [d, n] of Object.entries(days || {})) {
    const v = Math.round(Number(n));
    if (isIsoDay(d) && d >= from && d <= to && Number.isFinite(v) && v > 0) out[d] = v;
  }
  return sortKeys(out);
}

/** Per-day maximum of two day maps: used so a partial failure never lowers a day. */
export function maxDays(a, b) {
  const out = { ...a };
  for (const [d, n] of Object.entries(b || {})) out[d] = Math.max(out[d] || 0, n);
  return sortKeys(out);
}

/* ---------- the merge rule ---------- */

/**
 * calendar: { days, restricted } as a visitor sees it. privateDays: commits per day from the
 * configured repositories. If the public view already reports restricted (private)
 * contributions, the profile setting "Private contributions" is on and the calendar counts
 * private work itself: adding the repositories' commits would count them twice.
 */
export function mergeDays(calendar, privateDays) {
  if ((calendar.restricted || 0) > 0) {
    return { days: sortKeys({ ...calendar.days }), source: 'github-calendar' };
  }
  const out = { ...calendar.days };
  for (const [d, n] of Object.entries(privateDays || {})) out[d] = (out[d] || 0) + n;
  return { days: sortKeys(out), source: 'added-from-repos' };
}

/* ---------- HTTP ---------- */

const backoff = (attempt) => Math.min(30000, 2000 * 2 ** attempt);

export function createHttp(token, {
  fetchImpl = globalThis.fetch,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  timeoutMs = 20000,
  retries = 3,
} = {}) {
  const base = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'profile-activity-log',
  };
  if (token) base.Authorization = `Bearer ${token}`;

  async function request(url, init, label) {
    for (let attempt = 0; ; attempt++) {
      let res;
      try {
        res = await fetchImpl(url, { ...init, headers: { ...base, ...(init.headers || {}) }, signal: AbortSignal.timeout(timeoutMs) });
      } catch {
        if (attempt < retries) { await sleep(backoff(attempt)); continue; }
        throw new SafeError(`${label}: network error or timeout`);
      }
      if (res.ok) return res;
      const h = (k) => (res.headers && typeof res.headers.get === 'function' ? res.headers.get(k) : null);
      const secondary = res.status === 403 && (h('retry-after') != null || h('x-ratelimit-remaining') === '0');
      const retryable = res.status >= 500 || res.status === 429 || secondary;
      try { await res.body?.cancel?.(); } catch { /* nothing to free */ }
      if (retryable && attempt < retries) {
        const ra = Number(h('retry-after'));
        await sleep(Number.isFinite(ra) && ra > 0 ? Math.min(ra, 60) * 1000 : backoff(attempt));
        continue;
      }
      throw new HttpError(label, res.status);
    }
  }

  return {
    async graphql(query, variables, label) {
      const res = await request(`${API}/graphql`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, variables }),
      }, label);
      let json;
      try { json = await res.json(); } catch { throw new SafeError(`${label}: unreadable response`); }
      if (json && Array.isArray(json.errors) && json.errors.length) {
        const types = [...new Set(json.errors.map((e) => e && e.type).filter((t) => typeof t === 'string' && /^[A-Z_]+$/.test(t)))];
        throw new SafeError(`${label}: GraphQL error${types.length ? ` (${types.join(', ')})` : ''}`);
      }
      return json ? json.data : null;
    },
    async rest(path, label) {
      const res = await request(`${API}${path}`, { method: 'GET' }, label);
      let body;
      try { body = await res.json(); } catch { throw new SafeError(`${label}: unreadable response`); }
      const link = res.headers && typeof res.headers.get === 'function' ? res.headers.get('link') : null;
      const m = link && link.match(/<([^>]+)>;\s*rel="next"/);
      const next = m && m[1].startsWith(`${API}/`) ? m[1].slice(API.length) : null;
      return { body, next };
    },
  };
}

/* ---------- fetchers ---------- */

const CALENDAR_QUERY = `query($login: String!, $from: DateTime!, $to: DateTime!) {
  user(login: $login) {
    contributionsCollection(from: $from, to: $to) {
      restrictedContributionsCount
      contributionCalendar { weeks { contributionDays { date contributionCount } } }
    }
  }
}`;

/** The public contribution calendar for [from, to], as the token's holder sees it. */
export async function fetchCalendar(http, login, from, to) {
  const days = {};
  let restricted = 0;
  for (const [a, b] of yearChunks(from, to)) {
    const data = await http.graphql(CALENDAR_QUERY, { login, from: `${a}T00:00:00Z`, to: `${b}T23:59:59Z` }, 'calendar');
    const cc = data && data.user && data.user.contributionsCollection;
    if (!cc || !cc.contributionCalendar) throw new SafeError('calendar: user not found');
    restricted += Number(cc.restrictedContributionsCount) || 0;
    for (const w of cc.contributionCalendar.weeks || []) {
      for (const d of w.contributionDays || []) {
        const n = Number(d.contributionCount) || 0;
        if (isIsoDay(d.date) && d.date >= a && d.date <= b && n > 0) days[d.date] = (days[d.date] || 0) + n;
      }
    }
  }
  return { days: sortKeys(days), restricted };
}

/**
 * Commit days (UTC committer date) by `login` on a repository's default branch since `since`.
 * Only the id and the dates are read from GitHub's answers; nothing else leaves this function.
 */
export async function fetchProjectCommitDays(http, id, login, since, today) {
  const label = `project ${id}`;
  const { body: repo } = await http.rest(`/repositories/${id}`, label);
  if (!repo || repo.id !== id) throw new SafeError(`${label}: unexpected answer`);
  const days = [];
  let path = `/repositories/${id}/commits?author=${encodeURIComponent(login)}&since=${since}T00:00:00Z&per_page=100`;
  for (let page = 0; path && page < MAX_PAGES; page++) {
    let res;
    try {
      res = await http.rest(path, label);
    } catch (e) {
      if (e instanceof HttpError && e.status === 409) break; // an empty repository has no commits
      throw e;
    }
    if (!Array.isArray(res.body)) throw new SafeError(`${label}: unexpected answer`);
    for (const c of res.body) {
      const t = c && c.commit && c.commit.committer && Date.parse(c.commit.committer.date);
      if (!Number.isFinite(t)) continue;
      const d = isoDay(t);
      if (d >= since && d <= today) days.push(d);
    }
    path = res.next;
  }
  return days.sort();
}

/* ---------- config ---------- */

export function loadConfig(file) {
  const raw = JSON.parse(readFileSync(file, 'utf8'));
  if (!raw || typeof raw.login !== 'string' || !/^[A-Za-z0-9-]+$/.test(raw.login)) throw new SafeError('config: "login" is missing or invalid');
  const projects = [];
  for (const p of Array.isArray(raw.projects) ? raw.projects : []) {
    if (!p || !Number.isSafeInteger(p.id) || !LEVELS[p.level]) continue; // unknown level: hidden
    if (typeof p.name_en !== 'string' || typeof p.name_ar !== 'string') continue;
    projects.push(p);
  }
  return { login: raw.login, projects };
}

/* ---------- the activity document ---------- */

/**
 * Pure: builds activity.json from what was read.
 *   calendar  { days, restricted } or null if it could not be read
 *   results   Map(id -> { ok: true, days: [...] } | { ok: false })
 *   previous  the last good activity.json, or null
 */
export function buildActivity({ config, calendar, results, today, previous = null, generatedAt }) {
  const range = computeRange(today);
  const ok = [...results.values()].filter((r) => r.ok);
  const anyFailed = ok.length !== results.size;
  const privateDays = countDays(ok.flatMap((r) => r.days));
  const prevDays = previous ? filterDays(previous.days, range.from, today) : {};

  let days, source;
  if (calendar) {
    ({ days, source } = mergeDays({ days: filterDays(calendar.days, range.from, today), restricted: calendar.restricted }, privateDays));
    // A repository that could not be read must not lower any day already recorded.
    if (source === 'added-from-repos' && anyFailed && previous) days = maxDays(days, prevDays);
  } else if (previous && previous.days) {
    source = previous.private_counts_source === 'github-calendar' ? 'github-calendar' : 'added-from-repos';
    days = source === 'added-from-repos' ? maxDays(prevDays, privateDays) : prevDays;
  } else {
    throw new SafeError('calendar could not be read and there is no earlier data to keep');
  }
  days = filterDays(days, range.from, today);

  const projects = [];
  for (const p of config.projects) {
    const lvl = LEVELS[p.level];
    const r = results.get(p.id);
    let weeks, last;
    if (r && r.ok) {
      weeks = bucketWeeks(r.days, today);
      last = r.days.length ? r.days[r.days.length - 1] : null;
    } else {
      const prev = previous && Array.isArray(previous.projects) && previous.projects.find((q) => q.name_en === p.name_en);
      if (!prev) continue;
      weeks = reshiftWeeks(prev.weeks, today);
      last = isIsoDay(prev.last_active) ? prev.last_active : null;
    }
    const entry = { name_en: p.name_en, name_ar: p.name_ar, level: p.level };
    if (lvl.desc) {
      if (typeof p.desc_en === 'string' && p.desc_en) entry.desc_en = p.desc_en;
      if (typeof p.desc_ar === 'string' && p.desc_ar) entry.desc_ar = p.desc_ar;
      if (Array.isArray(p.stack) && p.stack.length) entry.stack = p.stack.filter((s) => typeof s === 'string');
    }
    entry.weeks = weeks;
    entry.commits_12w = weeks.reduce((a, w) => a + w.commits, 0);
    entry.last_active = last;
    projects.push(entry);
  }

  const values = Object.values(days);
  return {
    generated_at: generatedAt,
    range: { from: range.from, to: range.to, months: range.months },
    totals: { contributions: values.reduce((a, b) => a + b, 0), active_days: values.length },
    days,
    private_counts_source: source,
    projects,
  };
}

const withoutStamp = (a) => JSON.stringify({ ...a, generated_at: null });

/** Keep the earlier generated_at when nothing else changed, so the file stays byte-identical. */
export function settleActivity(next, previous) {
  if (previous && typeof previous.generated_at === 'string' && withoutStamp(previous) === withoutStamp(next)) {
    return { ...next, generated_at: previous.generated_at };
  }
  return next;
}

export const serialize = (a) => `${JSON.stringify(a, null, 2)}\n`;

/* ---------- README block ---------- */

const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_AR = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const md = (s) => String(s).replace(/[\\`*_[\]]/g, '\\$&').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function when(last, today, lang) {
  if (last >= weekStarts(today, 1)[0]) return lang === 'ar' ? 'هالأسبوع' : 'this week';
  const [y, m, d] = last.split('-').map(Number);
  return lang === 'ar' ? `في ${d} ${MONTHS_AR[m - 1]} ${y}` : `${d} ${MONTHS_EN[m - 1]} ${y}`;
}

/** The lines between the activity markers, when a README has them. Projects with no commits in 12 weeks are left out. */
export function renderBlock(activity, lang, today) {
  const list = (activity.projects || [])
    .filter((p) => LEVELS[p.level] && p.commits_12w > 0 && isIsoDay(p.last_active))
    .sort((a, b) => (b.last_active.localeCompare(a.last_active)) || (b.commits_12w - a.commits_12w) || a.name_en.localeCompare(b.name_en));
  if (!list.length) return [lang === 'ar' ? '- ما فيه شغل مسجّل في آخر 12 أسبوع.' : '- Nothing recorded in the last 12 weeks.'];
  return list.map((p) => {
    const showDesc = LEVELS[p.level].desc;
    const n = p.commits_12w;
    if (lang === 'ar') {
      const desc = showDesc && p.desc_ar ? ` ${md(p.desc_ar)}` : '';
      const stack = showDesc && p.stack && p.stack.length ? ` التقنيات: ${p.stack.map(md).join('، ')}.` : '';
      return `- **${md(p.name_ar)}**:${desc}${stack} عدد الـ commits في آخر 12 أسبوع: ${n}، وآخر شغل عليه ${when(p.last_active, today, 'ar')}.`;
    }
    const desc = showDesc && p.desc_en ? ` ${md(p.desc_en)}` : '';
    const stack = showDesc && p.stack && p.stack.length ? ` Stack: ${p.stack.map(md).join(', ')}.` : '';
    return `- **${md(p.name_en)}**:${desc}${stack} ${n} commit${n === 1 ? '' : 's'} in the last 12 weeks, last active ${when(p.last_active, today, 'en')}.`;
  });
}

const START = '<!-- activity:start -->';
const END = '<!-- activity:end -->';

export function spliceReadme(text, lines) {
  const a = text.indexOf(START);
  const b = text.indexOf(END);
  if (a < 0 && b < 0) return text; // the project list is not shown: leave the README alone
  if (a < 0 || b < a) throw new SafeError('README: activity markers are incomplete');
  return `${text.slice(0, a + START.length)}\n${lines.join('\n')}\n${text.slice(b)}`;
}

/* ---------- rendering all outputs ---------- */

/** Every derived file, as { relative path: content }. Skyline window: 12 months ending in range.to. */
export function renderFiles(root, activity, today) {
  const end = activity.range.to.slice(0, 7);
  const months = activity.range.months || MONTHS_IN_RANGE;
  const files = {};
  const glyphs = loadGlyphs();
  for (const lang of ['en', 'ar']) {
    for (const mode of ['light', 'dark']) {
      files[`assets/header-${lang}-${mode}.svg`] = renderHeader(activity, glyphs, { lang, mode, months, end });
    }
    for (const theme of ['day', 'night']) {
      files[`assets/skyline-${lang}-${theme}.svg`] = renderSkylineSVG(activity, {
        theme, lang, months, end, labels: true, landmarks: true, background: true, idPrefix: `sky-${lang}-${theme}`,
      });
    }
  }
  for (const [lang, name] of [['en', 'README.md'], ['ar', 'README.ar.md']]) {
    const file = join(root, name);
    if (!existsSync(file)) continue;
    files[name] = spliceReadme(readFileSync(file, 'utf8'), renderBlock(activity, lang, today));
  }
  return files;
}

/** Write only what changed; returns the relative paths written. */
export function writeChanged(root, files) {
  const written = [];
  for (const [rel, content] of Object.entries(files)) {
    const file = join(root, rel);
    if (existsSync(file) && readFileSync(file, 'utf8') === content) continue;
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
    written.push(rel);
  }
  return written;
}

function readPrevious(file) {
  try {
    const a = JSON.parse(readFileSync(file, 'utf8'));
    if (a && typeof a.days === 'object' && a.range && Array.isArray(a.projects)) return a;
  } catch { /* missing or broken: treat as no earlier data */ }
  return null;
}

function validActivity(a) {
  return a && a.days && typeof a.days === 'object' && a.range && isIsoDay(a.range.to) && Array.isArray(a.projects);
}

/* ---------- summary ---------- */

function summary(activity, log) {
  const t = activity.totals;
  log(`activity: ${activity.range.from} to ${activity.range.to}: ${t.contributions} contributions on ${t.active_days} days (private counts: ${activity.private_counts_source})`);
  for (const p of activity.projects) {
    log(`activity:   ${p.name_en} [${p.level}]: ${p.commits_12w} commits in 12 weeks, last active ${p.last_active || 'none in range'}`);
  }
}

/* ---------- main ---------- */

function parseArgs(argv) {
  const a = { dryRun: false, offline: null, debug: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--dry-run') a.dryRun = true;
    else if (argv[i] === '--debug') a.debug = true;
    else if (argv[i] === '--offline') {
      a.offline = argv[i + 1];
      i++;
      if (!a.offline) throw new SafeError('--offline needs a path to activity.json');
    } else throw new SafeError(`unknown option ${argv[i].replace(/[^\w-]/g, '')}`);
  }
  return a;
}

/** Returns the exit code. Everything it needs is injectable, for the tests. */
export async function run({
  root = ROOT,
  argv = [],
  env = process.env,
  now = new Date(),
  httpFactory = createHttp,
  log = (s) => console.log(s),
  warn = (s) => console.error(s),
} = {}) {
  const args = parseArgs(argv);
  const today = isoDay(now.getTime());
  const dataFile = join(root, 'data', 'activity.json');

  if (args.offline) {
    let activity;
    try { activity = JSON.parse(readFileSync(resolve(args.offline), 'utf8')); } catch { throw new SafeError('offline: cannot read that activity.json'); }
    if (!validActivity(activity)) throw new SafeError('offline: that file is not an activity.json');
    summary(activity, log);
    const written = writeChanged(root, renderFiles(root, activity, today));
    log(written.length ? `activity: wrote ${written.join(', ')}` : 'activity: nothing changed');
    return 0;
  }

  const config = loadConfig(join(root, 'config', 'projects.json'));
  const range = computeRange(today);

  let calendar = null;
  if (!env.GITHUB_TOKEN) warn('activity: GITHUB_TOKEN is not set; the calendar cannot be read');
  else {
    try {
      calendar = await fetchCalendar(httpFactory(env.GITHUB_TOKEN), config.login, range.from, today);
    } catch (e) {
      warn(`activity: ${e instanceof SafeError ? e.message : 'calendar: unexpected error'}; keeping earlier daily data`);
    }
  }

  const results = new Map();
  if (!env.ACTIVITY_TOKEN && config.projects.length) warn('activity: ACTIVITY_TOKEN is not set; private projects skipped');
  const http = env.ACTIVITY_TOKEN ? httpFactory(env.ACTIVITY_TOKEN) : null;
  for (const p of config.projects) {
    if (!http) { results.set(p.id, { ok: false }); continue; }
    try {
      results.set(p.id, { ok: true, days: await fetchProjectCommitDays(http, p.id, config.login, range.from, today) });
    } catch (e) {
      const status = e instanceof HttpError ? `HTTP ${e.status}` : e instanceof SafeError ? 'unreadable' : 'unexpected error';
      warn(`activity: project ${p.id} could not be read (${status}); kept its earlier data`);
      results.set(p.id, { ok: false });
    }
  }

  const readAny = calendar || [...results.values()].some((r) => r.ok);
  if (!readAny) {
    warn('activity: nothing could be read; no file was changed');
    return 1;
  }

  const previous = readPrevious(dataFile);
  let activity;
  try {
    activity = buildActivity({ config, calendar, results, today, previous, generatedAt: now.toISOString().replace(/\.\d{3}Z$/, 'Z') });
  } catch (e) {
    if (!(e instanceof SafeError)) throw e;
    warn(`activity: ${e.message}; no file was changed`);
    return 1;
  }
  activity = settleActivity(activity, previous);
  summary(activity, log);

  if (args.dryRun) {
    log('activity: dry run, nothing written');
    return 0;
  }
  const files = { 'data/activity.json': serialize(activity), ...renderFiles(root, activity, today) };
  const written = writeChanged(root, files);
  log(written.length ? `activity: wrote ${written.join(', ')}` : 'activity: nothing changed');
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const debug = process.argv.includes('--debug');
  run({ argv: process.argv.slice(2) }).then(
    (code) => { process.exitCode = code; },
    (e) => {
      // Only our own messages are printed: they are written never to carry private data.
      console.error(`activity: ${e instanceof SafeError ? e.message : `unexpected ${e && e.name ? e.name : 'error'}`}`);
      if (debug && e && e.stack) console.error(e.stack);
      process.exitCode = 1;
    },
  );
}

