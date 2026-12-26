import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assistant, makeHome } from './fixtures.mjs';
import { segmentText } from '../build/core/tokalog/view.pure.js';

const bin = join(import.meta.dirname, '..', 'build', 'tokalog.js');
const cli = join(import.meta.dirname, '..', 'build', 'cli.js');
const now = new Date();
const day = (d = now) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function setup() {
  const home = makeHome('/w/app', { 's1.jsonl': [assistant('m1', 0), assistant('m2', 0)] });
  const ledger = join(mkdtempSync(join(tmpdir(), 'tokalog-')), 'home');
  const cwd = mkdtempSync(join(tmpdir(), 'tokalog-cwd-'));
  const run = (args, input = '', script = bin) => spawnSync('node', [script, ...args], { encoding: 'utf8', input, cwd, env: { ...process.env, NO_COLOR: '1', CLAUDE_CONFIG_DIR: home, TOKALOG_HOME: ledger, TOKALATOR_HOME: ledger } });
  return { home, ledger, cwd, run };
}

test('report counts the week and the ledger outlives deleted transcripts', () => {
  const { home, ledger, run } = setup();
  const first = JSON.parse(run(['--json']).stdout);
  assert.equal(first.ranges.week.requests, 2);
  assert.equal(first.ranges.week.tokens, 12_400);
  assert.equal(statSync(join(ledger, 'ledger.json')).mode & 0o777, 0o600);
  rmSync(join(home, 'projects'), { recursive: true });
  assert.equal(JSON.parse(run(['--json']).stdout).ranges.week.tokens, 12_400);
  assert.match(run([]).stdout, /^Tokalog 0\.26\.0 · last 7 days/);
});

test('a ledger that cannot be written still gives a report, but sync fails', () => {
  const { ledger, run } = setup();
  mkdirSync(ledger, { mode: 0o500 });
  const report = run(['--json']);
  assert.equal(report.status, 0);
  assert.equal(JSON.parse(report.stdout).ranges.week.requests, 2);
  assert.match(report.stderr, /not saved/);
  assert.equal(run(['sync']).status, 1);
});

test('recap saves an SVG without project names and does not replace a file it was not told to', () => {
  const { cwd, run } = setup();
  const name = `tokalog-${now.getFullYear()}.svg`;
  assert.equal(run(['recap']).status, 0);
  const svg = readFileSync(join(cwd, name), 'utf8');
  assert.match(svg, /^<svg /);
  assert.doesNotMatch(svg, />app</);
  const again = run(['recap']);
  assert.equal(again.status, 1);
  assert.match(again.stderr, /exists/);
  assert.equal(run(['recap', '--out', name]).status, 0);
});

test('bad arguments exit 2, an empty machine gets a plain sentence', () => {
  const { run } = setup();
  assert.equal(run(['nope']).status, 2);
  assert.equal(run(['--nope']).status, 2);
  assert.equal(run(['recap', '--out']).status, 2);
  const empty = spawnSync('node', [bin], { encoding: 'utf8', env: { ...process.env, CLAUDE_CONFIG_DIR: mkdtempSync(join(tmpdir(), 'none-')), TOKALOG_HOME: mkdtempSync(join(tmpdir(), 'none-')) } });
  assert.match(empty.stdout, /no Claude Code usage recorded yet/);
});

test('status line text: normal, compact, low cache, and a new day', () => {
  const s = { day: '2026-12-26', prompts: 214, tokens: 22_600_000, cacheHit: 0.96, streak: 12, syncedAt: '' };
  assert.equal(segmentText(s, s.day).text, '⟳ 214 prompts · Σ 22.6M today · ⇄ 96% cache · ● 12-day streak');
  assert.equal(segmentText(s, s.day, true).text, '⟳214 Σ22.6M ⇄96% ● 12d');
  assert.equal(segmentText({ ...s, cacheHit: 0.5 }, s.day).alert, true);
  assert.equal(segmentText(s, '2026-12-27', true).text, '● 12d');
});

test('tokalator statusline adds the Tokalog segment once a ledger exists', () => {
  const { ledger, run } = setup();
  const input = JSON.stringify({ cost: { total_cost_usd: 0.5 } });
  assert.equal(run(['statusline'], input, cli).stdout, '$0.50\n');
  mkdirSync(ledger, { recursive: true });
  writeFileSync(join(ledger, 'segment.json'), JSON.stringify({ day: day(), prompts: 3, tokens: 1500, cacheHit: 0.9, streak: 2, syncedAt: new Date().toISOString() }));
  assert.equal(run(['statusline'], input, cli).stdout, '$0.50 · ⟳3 Σ1.5K ⇄90% ● 2d\n');
  assert.equal(existsSync(join(ledger, 'sync.stamp')), false);
});

test('a background sync returns at once, writes the ledger, and is not started twice', async () => {
  const { ledger, run } = setup();
  assert.equal(run(['sync', '--background']).status, 0);
  const stamp = statSync(join(ledger, 'sync.stamp')).mtimeMs;
  for (let i = 0; i < 100 && !existsSync(join(ledger, 'segment.json')); i++) await new Promise(r => setTimeout(r, 100));
  assert.ok(existsSync(join(ledger, 'segment.json')));
  run(['sync', '--background']);
  assert.equal(statSync(join(ledger, 'sync.stamp')).mtimeMs, stamp);
});
