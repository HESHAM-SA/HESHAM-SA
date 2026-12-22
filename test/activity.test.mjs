// Run with: node --test test/
// No network: every GitHub answer here is a fixture.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, readdirSync, statSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  mergeDays, bucketWeeks, weekStarts, computeRange, yearChunks, buildActivity, renderBlock,
  settleActivity, fetchCalendar, fetchProjectCommitDays, run, spliceReadme,
} from '../scripts/activity.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/* ---------- README markers ---------- */

test('a README without the activity markers is left alone; a half pair is an error', () => {
  const lines = ['- new'];
  assert.equal(spliceReadme('# Hi\n', lines), '# Hi\n');
  assert.equal(spliceReadme('<!-- activity:start -->\n- old\n<!-- activity:end -->', lines), '<!-- activity:start -->\n- new\n<!-- activity:end -->');
  assert.throws(() => spliceReadme('<!-- activity:start -->\n', lines), /incomplete/);
});

/* ---------- merge rule ---------- */

test('merge: restricted contributions in the public view means the calendar already has private work', () => {
  const cal = { days: { '2026-03-01': 2, '2026-03-02': 5 }, restricted: 7 };
  const r = mergeDays(cal, { '2026-03-01': 10, '2026-03-04': 3 });
  assert.equal(r.source, 'github-calendar');
  assert.deepEqual(r.days, { '2026-03-01': 2, '2026-03-02': 5 });
});

test('merge: no restricted contributions means private commits are added per day', () => {
  const cal = { days: { '2026-03-02': 5, '2026-03-01': 2 }, restricted: 0 };
  const r = mergeDays(cal, { '2026-03-01': 10, '2026-03-04': 3 });
  assert.equal(r.source, 'added-from-repos');
  assert.deepEqual(r.days, { '2026-03-01': 12, '2026-03-02': 5, '2026-03-04': 3 });
  assert.deepEqual(Object.keys(r.days), ['2026-03-01', '2026-03-02', '2026-03-04']); // stable order
});

/* ---------- dates ---------- */

test('weeks start on Sunday and bucket correctly across a year boundary', () => {
  const today = '2027-01-05'; // a Tuesday
  const starts = weekStarts(today);
  assert.equal(starts.length, 12);
  assert.equal(starts[11], '2027-01-03');
  assert.equal(starts[10], '2026-12-27');
  for (const s of starts) assert.equal(new Date(`${s}T00:00:00Z`).getUTCDay(), 0);
  const w = bucketWeeks(['2026-12-26', '2026-12-27', '2026-12-31', '2027-01-02', '2027-01-03', '2027-01-05', '2027-01-06', '2026-10-01'], today);
  assert.equal(w[9].start, '2026-12-20');
  assert.equal(w[9].commits, 1); // 12-26 (Saturday)
  assert.equal(w[10].commits, 3); // 12-27, 12-31, 01-02
  assert.equal(w[11].commits, 2); // 01-03, 01-05; 01-06 is after today
  assert.equal(w.reduce((a, x) => a + x.commits, 0), 6); // 10-01 is before the window
});

test('range: 12 calendar months ending this month, chunked to at most a year', () => {
  assert.deepEqual(computeRange('2027-01-05'), { from: '2026-02-01', to: '2027-01-31', months: 12 });
  assert.deepEqual(computeRange('2026-12-21'), { from: '2026-01-01', to: '2026-12-31', months: 12 });
  assert.deepEqual(yearChunks('2026-01-01', '2026-12-21'), [['2026-01-01', '2026-12-21']]);
  assert.deepEqual(yearChunks('2025-01-01', '2026-01-10'), [['2025-01-01', '2025-12-31'], ['2026-01-01', '2026-01-10']]);
});

/* ---------- the document ---------- */

const CONFIG = {
  login: 'someone',
  projects: [
    { id: 1, name_en: 'Busy', name_ar: 'مشغول', level: 'pulse', desc_en: 'must not show', stack: ['Nope'] },
    { id: 2, name_en: 'Quiet', name_ar: 'هادئ', level: 'case', desc_en: 'A quiet one.', desc_ar: 'مشروع هادئ.', stack: ['Go'] },
  ],
};

test('a project with zero commits stays in the JSON with zeros and is left out of the README', () => {
  const today = '2026-12-21';
  const a = buildActivity({
    config: CONFIG,
    calendar: { days: { '2026-12-01': 1 }, restricted: 0 },
    results: new Map([[1, { ok: true, days: ['2026-12-20', '2026-12-21'] }], [2, { ok: true, days: [] }]]),
    today, generatedAt: 'T',
  });
  const quiet = a.projects.find((p) => p.name_en === 'Quiet');
  assert.equal(quiet.commits_12w, 0);
  assert.equal(quiet.last_active, null);
  assert.equal(quiet.weeks.length, 12);
  assert.ok(quiet.weeks.every((w) => w.commits === 0));
  const busy = a.projects.find((p) => p.name_en === 'Busy');
  assert.equal(busy.desc_en, undefined); // level pulse: no description, no stack
  assert.equal(busy.stack, undefined);
  assert.deepEqual(a.totals, { contributions: 3, active_days: 3 });
  const en = renderBlock(a, 'en', today).join('\n');
  assert.match(en, /Busy\*\*: 2 commits in the last 12 weeks, last active this week\./);
  assert.doesNotMatch(en, /Quiet/);
  assert.doesNotMatch(renderBlock(a, 'ar', today).join('\n'), /هادئ/);
});

test('a failed repository keeps its earlier entry and never lowers a recorded day', () => {
  const today = '2026-12-21';
  const previous = {
    generated_at: 'OLD', range: { from: '2026-01-01', to: '2026-12-31', months: 12 },
    days: { '2026-12-10': 9 }, private_counts_source: 'added-from-repos',
    projects: [{ name_en: 'Quiet', name_ar: 'هادئ', level: 'case', weeks: [{ start: '2026-12-06', commits: 9 }], commits_12w: 9, last_active: '2026-12-10' }],
  };
  const a = buildActivity({
    config: CONFIG,
    calendar: { days: { '2026-12-10': 1 }, restricted: 0 },
    results: new Map([[1, { ok: true, days: [] }], [2, { ok: false }]]),
    today, previous, generatedAt: 'NEW',
  });
  assert.equal(a.days['2026-12-10'], 9);
  const quiet = a.projects.find((p) => p.name_en === 'Quiet');
  assert.equal(quiet.commits_12w, 9);
  assert.equal(quiet.last_active, '2026-12-10');
});

test('generated_at is kept when nothing else changed', () => {
  const a = { generated_at: 'OLD', range: {}, totals: {}, days: { x: 1 }, projects: [] };
  assert.equal(settleActivity({ ...a, generated_at: 'NEW' }, a).generated_at, 'OLD');
  assert.equal(settleActivity({ ...a, generated_at: 'NEW', days: { x: 2 } }, a).generated_at, 'NEW');
});

/* ---------- no private string can reach the outputs ---------- */

const SECRETS = ['zz-secret-repo-name', 'HESHAM-SA/zz-secret-repo-name', 'SECRET DESCRIPTION TEXT', 'secret-branch-xyz',
  'secret commit message 42', 'secret_file_name.py', 'FAKE-TOKEN-VALUE-0000'];

function fakeHttp() {
  // Every answer is stuffed with private-looking strings the script must not keep.
  const repo = (id) => ({
    id, name: SECRETS[0], full_name: SECRETS[1], description: SECRETS[2], default_branch: SECRETS[3],
    html_url: `https://github.com/${SECRETS[1]}`, private: true, topics: [SECRETS[0]],
  });
  const commit = (date) => ({
    sha: 'abc', html_url: `https://github.com/${SECRETS[1]}/commit/abc`,
    commit: { message: SECRETS[4], committer: { date, name: 'x' }, author: { date } },
    files: [{ filename: SECRETS[5] }],
  });
  return {
    async graphql() {
      return { user: { contributionsCollection: { restrictedContributionsCount: 0, contributionCalendar: { weeks: [{ contributionDays: [{ date: '2026-12-01', contributionCount: 2 }, { date: '2026-12-02', contributionCount: 0 }] }] } } } };
    },
    async rest(path) {
      const m = path.match(/^\/repositories\/(\d+)(\/commits.*)?$/);
      const id = Number(m[1]);
      if (id === 3) { const e = new (await import('../scripts/activity.mjs')).HttpError(`project ${id}`, 404); throw e; }
      if (!m[2]) return { body: repo(id), next: null };
      if (path.includes('page=2')) return { body: [commit('2026-12-20T23:59:59Z')], next: null };
      return { body: [commit('2026-12-21T01:00:00Z'), commit('2026-12-15T10:00:00+03:00')], next: `/repositories/${id}/commits?page=2` };
    },
  };
}

function walk(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

test('fetchers keep only dates', async () => {
  const http = fakeHttp();
  const cal = await fetchCalendar(http, 'someone', '2026-01-01', '2026-12-21');
  assert.deepEqual(cal, { days: { '2026-12-01': 2 }, restricted: 0 });
  const days = await fetchProjectCommitDays(http, 1, 'someone', '2026-01-01', '2026-12-21');
  assert.deepEqual(days, ['2026-12-15', '2026-12-20', '2026-12-21']); // UTC days, both pages
});

test('a full run with secret-laden fixtures writes and prints none of them', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'activity-test-'));
  try {
    mkdirSync(join(dir, 'config'));
    writeFileSync(join(dir, 'config', 'projects.json'), JSON.stringify({
      login: 'someone',
      projects: [
        { id: 1, name_en: 'Public One', name_ar: 'واحد', level: 'case', desc_en: 'Approved line.', desc_ar: 'سطر.', stack: ['JS'] },
        { id: 3, name_en: 'Gone', name_ar: 'راح', level: 'pulse' },
        { id: 4, name_en: 'Hidden', name_ar: 'مخفي', level: 'secret-level' },
      ],
    }));
    copyFileSync(join(ROOT, 'README.md'), join(dir, 'README.md'));
    copyFileSync(join(ROOT, 'README.ar.md'), join(dir, 'README.ar.md'));
    const out = [];
    const code = await run({
      root: dir, argv: [], env: { GITHUB_TOKEN: SECRETS[6], ACTIVITY_TOKEN: SECRETS[6] },
      now: new Date('2026-12-21T12:00:00Z'), httpFactory: () => fakeHttp(),
      log: (s) => out.push(s), warn: (s) => out.push(s),
    });
    assert.equal(code, 0);
    assert.ok(out.some((l) => /project 3 could not be read \(HTTP 404\)/.test(l)));
    const files = walk(dir);
    assert.ok(files.some((f) => f.endsWith('activity.json')));
    const everything = [out.join('\n'), ...files.map((f) => readFileSync(f, 'utf8'))].join('\n');
    for (const s of SECRETS) assert.ok(!everything.includes(s), `leaked: ${s}`); // config included
    const outputs = [out.join('\n'), ...files.filter((f) => !f.includes(`${join(dir, 'config')}`)).map((f) => readFileSync(f, 'utf8'))].join('\n');
    assert.ok(!/Hidden|مخفي/.test(outputs), 'a project with an unknown level must stay hidden'); // only its config line names it
    const a = JSON.parse(readFileSync(join(dir, 'data', 'activity.json'), 'utf8'));
    assert.deepEqual(Object.keys(a), ['generated_at', 'range', 'totals', 'days', 'private_counts_source', 'projects']);
    assert.equal(a.private_counts_source, 'added-from-repos');
    assert.deepEqual(a.days, { '2026-12-01': 2, '2026-12-15': 1, '2026-12-20': 1, '2026-12-21': 1 });
    assert.deepEqual(Object.keys(a.projects[0]), ['name_en', 'name_ar', 'level', 'desc_en', 'desc_ar', 'stack', 'weeks', 'commits_12w', 'last_active']);

    // Same inputs again: nothing is rewritten.
    const before = readFileSync(join(dir, 'data', 'activity.json'), 'utf8');
    const out2 = [];
    await run({ root: dir, env: { GITHUB_TOKEN: 'x', ACTIVITY_TOKEN: 'x' }, now: new Date('2026-12-21T18:00:00Z'), httpFactory: () => fakeHttp(), log: (s) => out2.push(s), warn: () => {} });
    assert.equal(readFileSync(join(dir, 'data', 'activity.json'), 'utf8'), before);
    assert.ok(out2.includes('activity: nothing changed'));

    // Nothing readable: exit 1, files untouched.
    const failing = { async graphql() { throw new Error(SECRETS[0]); }, async rest() { throw new Error(SECRETS[1]); } };
    const out3 = [];
    const code3 = await run({ root: dir, env: { GITHUB_TOKEN: 'x', ACTIVITY_TOKEN: 'x' }, now: new Date('2026-12-22T12:00:00Z'), httpFactory: () => failing, log: (s) => out3.push(s), warn: (s) => out3.push(s) });
    assert.equal(code3, 1);
    assert.equal(readFileSync(join(dir, 'data', 'activity.json'), 'utf8'), before);
    for (const s of SECRETS) assert.ok(!out3.join('\n').includes(s), `leaked in errors: ${s}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/* ---------- HTTP: retries 5xx and secondary limits, not 404; never echoes errors ---------- */

test('http layer retries 5xx and secondary rate limits, gives up on 404, hides network error text', async () => {
  const { createHttp } = await import('../scripts/activity.mjs');
  const res = (status, body = {}, headers = {}) => ({
    ok: status < 300, status, headers: new Headers(headers), json: async () => body, body: null,
  });
  const seq = [res(502), res(403, {}, { 'retry-after': '1' }), res(200, { id: 7 }, { link: '<https://api.github.com/repositories/7/commits?page=2>; rel="next"' })];
  const slept = [];
  let h = createHttp('tok', { fetchImpl: async () => seq.shift(), sleep: async (ms) => { slept.push(ms); } });
  const r = await h.rest('/repositories/7', 'project 7');
  assert.equal(r.body.id, 7);
  assert.equal(r.next, '/repositories/7/commits?page=2');
  assert.deepEqual(slept, [2000, 1000]);

  let calls = 0;
  h = createHttp('tok', { fetchImpl: async () => { calls++; return res(404); }, sleep: async () => {} });
  await assert.rejects(h.rest('/repositories/7', 'project 7'), { message: 'project 7: HTTP 404' });
  assert.equal(calls, 1);

  h = createHttp('tok', { fetchImpl: async () => { throw new Error(`boom ${SECRETS[0]}`); }, sleep: async () => {} });
  await assert.rejects(h.rest('/repositories/7', 'project 7'), (e) => e.message === 'project 7: network error or timeout');
});
