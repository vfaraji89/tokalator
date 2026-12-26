import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { formatLimits } from '../build/tools/limits.js';
import { saveLimits } from '../build/tools/statusline.js';

const cli = join(import.meta.dirname, '..', 'build', 'cli.js');

function env() {
  const home = mkdtempSync(join(tmpdir(), 'tokalator-limits-'));
  mkdirSync(join(home, 'claude', 'projects'), { recursive: true });
  return { ...process.env, NO_COLOR: '1', HOME: home, CLAUDE_CONFIG_DIR: join(home, 'claude'), XDG_CACHE_HOME: join(home, 'cache'), XDG_STATE_HOME: home };
}
const run = (args, e) => execFileSync('node', [cli, ...args], { encoding: 'utf8', env: e });

test('limits says when the statusline is not installed', () => {
  const e = env();
  const json = JSON.parse(run(['limits', '--json', '--no-detect'], e));
  assert.deepEqual(json.agents.map(a => [a.agent, a.status]), [['claude-code', 'not-installed']]);
  assert.match(run(['limits', '--no-detect'], e), /run \/tokalator:statusline/);
});

test('limits forecasts Claude Code from the saved statusline rate_limits', () => {
  const e = env();
  writeFileSync(join(e.CLAUDE_CONFIG_DIR, 'settings.json'), JSON.stringify({ statusLine: { type: 'command', command: 'tokalator statusline' } }));
  const file = join(e.XDG_CACHE_HOME, 'tokalator', 'limits.json');
  const now = Date.now();
  const resets = Math.floor((now + 3 * 3_600_000) / 1000);
  for (const [ago, used] of [[20, 40], [10, 50], [0, 60]]) {
    saveLimits({ rate_limits: { five_hour: { used_percentage: used, resets_at: resets }, seven_day: { used_percentage: 12, resets_at: resets + 86_400 } } }, file, new Date(now - ago * 60_000));
  }
  const json = JSON.parse(run(['limits', '--json', '--no-detect'], e));
  const claude = json.agents[0];
  assert.equal(claude.status, 'ok');
  assert.deepEqual(claude.windows.map(w => [w.window, w.usedPercent, w.level]), [['5h', 60, 'watch'], ['7d', 12, 'ok']]);
  assert.ok(Math.abs(claude.windows[0].burnPerHour - 60) < 1);
  assert.ok(Math.abs(claude.windows[0].minutesLeft - 40) < 1);
  assert.equal(json.level, 'watch');
  assert.match(run(['limits', '--no-detect'], e), /5h {4}█{8}░{6}  60%  resets in (2h 59m|3h 0m)  60\.0%\/h  limit in 40m  watch\n {17}7d {4}█{2}░{12}  12%/);
});

test('limits text shows stretch options and colors urgent levels', () => {
  const s = {
    version: 1, generatedAt: '', level: 'wrap-up',
    agents: [{
      agent: 'claude-code', source: 'statusline', status: 'ok', stretch: [{ kind: 'model', to: 'claude-sonnet-5-5', turnsLeft: 13, moreTurns: 5, command: '/model claude-sonnet-5-5', basis: 'estimated' }],
      windows: [{ agent: 'claude-code', window: '5h', usedPercent: 85, resetsAt: 1, resetInMinutes: 75, recorded: { usedPercent: true, resetsAt: true }, burnPerHour: 60, hitAt: 2, hitsBeforeReset: true, minutesLeft: 15, turnsLeft: 3, estimated: true, level: 'wrap-up' }],
    }],
  };
  assert.match(formatLimits(s, false), /5h {4}█{12}░{2}  85%  resets in 1h 15m  60\.0%\/h  limit in 15m  ~3 turns  wrap up/);
  assert.match(formatLimits(s, false), /\n {17}stretch \/model claude-sonnet-5-5 \+5 turns/);
  assert.match(formatLimits(s, true), /\x1b\[38;5;160mwrap up\x1b\[0m/);
});
