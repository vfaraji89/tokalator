import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assistant, compact, makeHome, prLink } from './fixtures.mjs';
import { countCompactions, formatStatusline, statusline } from '../build/tools/statusline.js';
import { usageBy, formatUsageBy } from '../build/tools/usageBy.js';
import { healthOf, formatDoctor } from '../build/tools/doctor.js';
import { formatAdvice } from '../build/tools/advise.js';

const PROJECT = '/w/app';
const cli = join(import.meta.dirname, '..', 'build', 'cli.js');
const run = (args, home, input) => execFileSync('node', [cli, ...args], { encoding: 'utf8', input, env: { ...process.env, NO_COLOR: '1', CLAUDE_CONFIG_DIR: home } });

test('statusline shows only the segments it has data for', () => {
  const full = formatStatusline({ context_window: { total_input_tokens: 212_400, context_window_size: 1_000_000, used_percentage: 21 }, cost: { total_cost_usd: 4.1234 }, prompt_cache: { hit_ratio: 0.91 } }, 2, false);
  assert.equal(full, '● 212K/1M ██░░░░░░░░ 21% · $4.12 · cache 91% · 2 compactions');
  assert.equal(formatStatusline({ cost: { total_cost_usd: 0.5 } }, undefined, false), '$0.50');
  assert.equal(formatStatusline({}, 0, false), '');
  assert.equal(statusline('not json', false), '');
  const cw = { total_input_tokens: 212_400, context_window_size: 1_000_000, used_percentage: 85 };
  assert.equal(formatStatusline({ context_window: cw }, 0, false), '● 212K/1M ██░░░░░░░░ 21%');
  assert.match(formatStatusline({ context_window: cw }, 0, true), /^\x1b\[31m●/);
  assert.equal(formatStatusline({ prompt_cache: { hit_ratio: 0.91, warm: true, misses: 2, last_miss_cause: { causes: ['tools_changed'] } }, rate_limits: { five_hour: { used_percentage: 23.5 }, seven_day: { used_percentage: 41.2 } } }, 0, false), 'cache 91%, 2 misses (last: tools changed) · 7d 41%');
  assert.equal(formatStatusline({ prompt_cache: { hit_ratio: 0.91, warm: false, caching_observed: true, recache_tokens_if_cold: 45_000 } }, 0, false), 'cache cold, 45K to rebuild');
  assert.equal(formatStatusline({ prompt_cache: { hit_ratio: null, warm: false, caching_observed: false } }, 0, false), '');
});

test('compactions are counted once, incrementally, and reset when the file shrinks', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tokalator-sl-'));
  const file = join(dir, 't.jsonl');
  const cache = join(dir, 'cache');
  writeFileSync(file, [assistant('a', 9), compact(8)].join('\n') + '\n');
  assert.equal(countCompactions(file, cache), 1);
  assert.equal(countCompactions(file, cache), 1);
  appendFileSync(file, compact(5) + '\n' + compact(4).slice(0, 20));
  assert.equal(countCompactions(file, cache), 2);
  appendFileSync(file, compact(4).slice(20) + '\n');
  assert.equal(countCompactions(file, cache), 3);
  writeFileSync(file, compact(1) + '\n');
  assert.equal(countCompactions(file, cache), 1);
});

test('usage groups by branch, pr, model and day', async () => {
  const home = makeHome(PROJECT, {
    's1.jsonl': [assistant('m1', 30, { gitBranch: 'feat/a' }), assistant('m2', 20, { gitBranch: 'main' }), prLink('s1', 7)],
    's2.jsonl': [assistant('m3', 10, { sessionId: 's2', gitBranch: 'main', model: 'claude-sonnet-5-5' })],
  });
  process.env.CLAUDE_CONFIG_DIR = home;
  const branch = await usageBy({ project: PROJECT, by: 'branch' });
  assert.deepEqual(branch.groups.map(g => [g.key, g.totals.messages]).sort(), [['feat/a', 1], ['main', 2]]);
  const pr = await usageBy({ project: PROJECT, by: 'pr' });
  assert.deepEqual(pr.groups.map(g => [g.key, g.totals.messages]).sort(), [['(no PR)', 1], ['o/r#7', 2]]);
  const model = await usageBy({ project: PROJECT, by: 'model' });
  assert.deepEqual(model.groups.map(g => g.key).sort(), ['Claude Opus 5.5', 'Claude Sonnet 5.5']);
  const text = formatUsageBy(branch);
  assert.match(text, /^Usage by branch/);
  assert.match(text, /main\s+2\s+.*█/);
  const json = JSON.parse(run(['usage', '--by', 'day', '--project', PROJECT, '--json'], home));
  assert.equal(json.by, 'day');
  assert.equal(json.total.messages, 3);
});

test('parse health reports new record types and the latest version', () => {
  const h = healthOf([assistant('m1', 5), JSON.stringify({ type: 'brand-new', timestamp: 'z' }), 'not json', '']);
  assert.equal(h.lines, 3);
  assert.equal(h.unparsed, 1);
  assert.deepEqual(h.unknownTypes, { 'brand-new': 1 });
  assert.equal(h.version, '2.1.325');
});

test('doctor fits one screen with a headline, sections and health lines', () => {
  const text = formatDoctor({
    harness: { sessions: 3, days: 14, latest: { total: 34_600, share: 0.035, byKind: {}, components: [] }, model: 'Opus', costs: [], recommendations: [], check: null },
    waste: { sessionId: 'abcdef123456', requests: 10, findings: [{ rule: 'big-result', line: 'Very large tool results', count: 2, tokens: 9000, evidence: [] }] },
    unpricedModels: ['grok-x'],
    health: { lines: 100, unparsed: 0, unknownTypes: {}, version: '2.1.325' },
  });
  assert.ok(text.split('\n').length <= 24);
  assert.match(text, /34\.6K tokens before you type/);
  assert.match(text, /Unpriced models: grok-x/);
  assert.match(text, /Claude Code 2\.1\.325/);
});

test('advice says so in one line when evidence is short', () => {
  const text = formatAdvice({ days: 30, turns: 12, classes: [{ cls: 'lookup', label: 'Lookups', turns: 12, pairs: 1 }], items: [], unknownModels: [], note: '' });
  assert.equal(text.split('\n').filter(l => l.includes('Not enough evidence')).length, 1);
});

test('harness and waste run end to end on a fixture', () => {
  const home = makeHome(PROJECT, { 's1.jsonl': [assistant('m1', 5)] });
  const harness = JSON.parse(run(['harness', '--project', PROJECT, '--json'], home));
  assert.equal(harness.sessions, 1);
  assert.match(run(['waste', '--project', PROJECT], home), /no waste found|Session waste/);
  assert.match(run(['--help'], home), /statusline/);
});
