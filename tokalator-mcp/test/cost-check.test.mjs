import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assistant, makeHome } from './fixtures.mjs';

test('the cost check compares only the requests made before Claude Code wrote its cost', async () => {
  const state = JSON.stringify({ type: 'cost-state', sessionId: 's1', totalCostUSD: 0.009, modelUsage: { 'claude-opus-5-5': { costUSD: 0.009 } } });
  process.env.CLAUDE_CONFIG_DIR = makeHome('/w/app', { 's1.jsonl': [assistant('m1', 30), state, assistant('m2', 20), assistant('m3', 10)] });
  const { harnessReport } = await import('../build/tools/harness.js');
  const r = await harnessReport({ project: '/w/app' }, t => Math.ceil(t.length / 4));
  assert.ok(Math.abs(r.check.computed - 0.009) < 1e-9, String(r.check.computed));
  assert.equal(r.check.exceeds, false);
});
