import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assistant, makeHome } from './fixtures.mjs';
import { formatReport, usd } from '../build/tools/report.js';
import { saveLimits } from '../build/tools/statusline.js';
import { buildReport } from '../build/core/trends/report.pure.js';
import { emptyRow } from '../build/core/trends/rollup.pure.js';
import { detectPlan } from '../build/core/trends/plans.pure.js';
import { PLAN_CATALOG } from '../build/core/catalog.generated.js';

const PROJECT = '/w/app';
const cli = join(import.meta.dirname, '..', 'build', 'cli.js');

function isolated(home) {
  const empty = mkdtempSync(join(tmpdir(), 'tokalator-empty-'));
  return { ...process.env, NO_COLOR: '1', HOME: empty, CLAUDE_CONFIG_DIR: home, XDG_STATE_HOME: empty, XDG_CACHE_HOME: empty, APPDATA: empty, XDG_CONFIG_HOME: empty };
}
const run = (args, home, env = isolated(home)) => execFileSync('node', [cli, ...args], { encoding: 'utf8', env });

const row = (day, agent, over = {}) => ({ ...emptyRow(day, agent, 'claude-opus-5-5', 'p'), ...over });
const local = (y, m, d, h = 12) => new Date(y, m - 1, d, h);

function sample() {
  const rows = [
    row('2026-10-03', 'claude-code', { cost: 200, requests: 40, cacheReadTokens: 800, inputTokens: 200, harnessTokens: 60000, harnessSessions: 2 }),
    row('2026-11-03', 'claude-code', { cost: 300, requests: 60, cacheReadTokens: 900, inputTokens: 100, harnessTokens: 50000, harnessSessions: 2, sessions: 2, completedSessions: 1, turns: 10, limitHits: 2, limitHours: { '15': 2 }, classes: { 'lookup|high': { turns: 8, cost: 20, thinking: 100, output: 1000 } } }),
    row('2026-11-04', 'claude-code', { cost: 40, requests: 12 }),
  ];
  const plans = [detectPlan('claude', { setting: 'max' }, PLAN_CATALOG)];
  const r = buildReport({
    rows, kind: 'month', now: local(2026, 11, 10), plans, budget: 800,
    changes: [{ id: 'a', source: 'advisor', line: 'Lookups: Sonnet 5.5 low', command: '/model claude-sonnet-5-5', perMonth: { lo: 40, hi: 60 } }],
  });
  return { ...r, scope: PROJECT, catalogUpdatedAt: '2026-11-20', plansCheckedAt: '2026-11-20' };
}

test('report prints an aligned plain table without color', () => {
  const text = formatReport(sample(), false);
  assert.doesNotMatch(text, /\x1b\[/);
  assert.match(text, /^Tokalator report  Nov 2026  ·  day 10 of 30  ·  \/w\/app/);
  assert.match(text, /● Claude Max  \$340 API-equivalent value vs \$100 plan  10\.7x/);
  assert.match(text, /\n {2}API-equivalent {11}\$340 {3}▲ 70%\n/);
  assert.match(text, /\n {2}Cache hit {17}90% {3}▲ 10\.0 pt\n/);
  assert.match(text, /Before you type {9}25\.0K {3}▼ 17% {5}tokens per session/);
  assert.match(text, /Spend per week {2}● Claude Code █/);
  assert.match(text, /Nov 2 {3}█+ +\$340/);
  assert.match(text, /Lookups {10}8 {2}██████████ Opus 5\.5 high 100%/);
  assert.match(text, /● Claude Max +\$340 value vs \$100 {2}10\.7x {2}2 limit hits, peak 15:00 {2}setting/);
  assert.match(text, /\n {2}Nov 16\n {2}Nov 23\n/);
  assert.match(text, /Forecast {2}\$1,074 by period end at \$35\.79\/day .* budget \$800 {2}over pace/);
  assert.match(text, /1 {2}Lookups: Sonnet 5\.5 low\n {5}\$40\.00-\$60\.00 +\/model claude-sonnet-5-5/);
  const valueEnds = text.split('\n').filter(l => /^ {2}(API-equivalent|Cost per task|Cache hit|Waste share|Compactions) /.test(l)).map(l => l.slice(0, 31).trimEnd().length);
  assert.deepEqual([...new Set(valueEnds)], [31]);
});

test('color mode paints agent beads and rust arrows for changes that got worse', () => {
  const text = formatReport(sample(), true);
  assert.match(text, /\x1b\[38;5;173m●\x1b\[0m Claude Code/);
  assert.match(text, /\x1b\[38;5;160m▲ 70%\x1b\[0m/);
  assert.match(text, /\x1b\[1m▲ 10\.0 pt\x1b\[0m/);
});

test('usd keeps cents under $100 and groups thousands', () => {
  assert.equal(usd(4.5), '$4.50');
  assert.equal(usd(1858.2), '$1,858');
});

test('report --json reads local logs for the month and the week', () => {
  const home = makeHome(PROJECT, { 's1.jsonl': [assistant('m1', 30), assistant('m2', 20), assistant('m3', 10, { model: 'claude-future-9' })] });
  const month = JSON.parse(run(['report', '--json', '--project', PROJECT, '--no-git', '--no-detect'], home));
  assert.equal(month.period.kind, 'month');
  assert.equal(month.requests, 3);
  assert.equal(month.sessions, 1);
  assert.ok(month.spend.value > 0);
  assert.deepEqual(month.unpriced, { requests: 1, models: ['claude-future-9'] });
  assert.equal(month.headline, 'spend');
  const week = JSON.parse(run(['report', '--week', '--json', '--project', PROJECT, '--no-git', '--no-detect', '--plan', 'claude=pro'], home));
  assert.equal(week.period.kind, 'week');
  assert.equal(week.requests, 3);
  assert.equal(week.plans[0].label, 'Claude Pro');
  const text = run(['report', '--project', PROJECT, '--no-git', '--no-detect'], home);
  assert.match(text, /^Tokalator report/);
  assert.match(text, /1 requests on unpriced models: claude-future-9/);
});

test('statusline saves the documented rate limits with each day\'s peak', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'tokalator-limits-')), 'limits.json');
  const now = new Date(2026, 10, 20, 10);
  assert.equal(saveLimits({ model: {} }, file, now), null);
  saveLimits({ rate_limits: { five_hour: { used_percentage: 80, resets_at: 1 } } }, file, now);
  saveLimits({ rate_limits: { five_hour: { used_percentage: 20, resets_at: 2 }, seven_day: { used_percentage: 45, resets_at: 3 } } }, file, now);
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual(saved.fiveHour, { usedPercentage: 20, resetsAt: 2 });
  assert.deepEqual(saved.days['2026-11-20'], { fiveHour: 80, sevenDay: 45 });
  assert.deepEqual(Object.keys(saved).sort(), ['at', 'days', 'fiveHour', 'history', 'sevenDay']);
  assert.deepEqual(saved.history, [{ at: now.getTime(), fiveHour: 80 }, { at: now.getTime(), fiveHour: 20, sevenDay: 45 }]);
});

test('report keeps rollups in the cache folder and reuses them', () => {
  const home = makeHome(PROJECT, { 's1.jsonl': [assistant('m1', 30), assistant('m2', 20)] });
  const env = isolated(home);
  const first = JSON.parse(run(['report', '--json', '--project', PROJECT, '--no-git', '--no-detect', '--no-changes'], home, env));
  const cached = JSON.parse(readFileSync(join(env.XDG_CACHE_HOME, 'tokalator', 'trends.json'), 'utf8'));
  assert.equal(cached.schema, 3);
  assert.equal(Object.keys(cached.files).length, 1);
  assert.doesNotMatch(JSON.stringify(cached), /\/w\/app|s1\.jsonl/);
  const second = JSON.parse(run(['report', '--json', '--project', PROJECT, '--no-git', '--no-detect', '--no-changes'], home, env));
  assert.equal(second.requests, first.requests);
  assert.equal(second.spend.value, first.spend.value);
});
