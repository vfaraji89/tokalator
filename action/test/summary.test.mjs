import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MARKER, render, renderReport } from '../summary.mjs';
import { buildReport } from '../../tokalator-mcp/build/core/trends/report.pure.js';
import { emptyRow } from '../../tokalator-mcp/build/core/trends/rollup.pure.js';

const totals = (messages, cost, extra = {}) => ({
  messages, sessions: 1, inputTokens: 1000 * messages, outputTokens: 100 * messages, cacheReadTokens: 9000 * messages, cacheWriteTokens: 0,
  cost, unpricedMessages: 0, unpricedModels: [], ...extra,
});

const usage = {
  scope: '/w/app', days: 1, projects: 1, cacheHit: 0.9, catalogUpdatedAt: '2026-11-20',
  total: totals(30, 4.2),
  byModel: [{ model: 'Claude Opus 5.5', totals: totals(20, 3.2) }, { model: 'Claude Haiku 5.5', totals: totals(10, 1) }],
};
const harness = {
  sessions: 1, days: 1, model: 'Claude Opus 5.5',
  latest: { total: 34_600, share: 0.035, byKind: {}, components: [] },
  costs: [
    { kind: 'tool', name: 'Artifact', tokens: 8500, sessions: 1, requests: 30, cost: 0.1, weeklyCost: 0.7, priced: true },
    { kind: 'mcp', name: 'browser', tokens: 4200, sessions: 1, requests: 30, cost: 0.05, weeklyCost: 0.35, priced: true },
  ],
  recommendations: [{ id: 'unused', kind: 'mcp', name: 'browser', line: 'Unused MCP server', tokens: 4200, uses: 0, sessions: 12, sessionsUsed: 0, weeklyCost: 0.35, action: {} }],
};

test('renders the headline, model table with bars, harness rows and suggestions', () => {
  const md = render(usage, harness);
  assert.ok(md.startsWith(MARKER));
  assert.match(md, /\*\*\$4\.20\*\* API-equivalent · 30 requests · 303\.0K tokens · cache 90% · 34\.6K before you type/);
  assert.match(md, /\| Claude Opus 5\.5 \| 20 \| 202\.0K \| \$3\.20 \| `██████████` \|/);
  assert.match(md, /\| Claude Haiku 5\.5 \| 10 \| 101\.0K \| \$1\.00 \| `███░░░░░░░` \|/);
  assert.match(md, /\| tool: Artifact \| 8\.5K \| \$0\.70 \|/);
  assert.match(md, /- Unused MCP server: `browser` \(4\.2K tokens, \$0\.35\/week\)/);
  assert.ok(md.split('\n').length < 30);
});

test('says so in one line when there was no activity or no data', () => {
  assert.match(render({ days: 1, total: { messages: 0 } }, null), /No Claude Code activity in the last 1 day/);
  assert.match(render(null, null), /No Claude Code activity/);
});

test('never prints absolute paths', () => {
  const md = render(usage, { ...harness, costs: [{ ...harness.costs[0], kind: 'instructions', name: '/home/runner/work/app/CLAUDE.md' }] });
  assert.match(md, /\| instructions: app\/CLAUDE\.md \|/);
  assert.doesNotMatch(md, /\/home\/runner/);
});

test('escapes table pipes in names', () => {
  const md = render({ ...usage, byModel: [{ model: 'a|b', totals: totals(1, 1) }] }, null);
  assert.match(md, /\| a\\\|b \|/);
  assert.ok(render({ ...usage, byModel: [{ model: 'a\\|b', totals: totals(1, 1) }] }, null).includes('| a\\\\\\|b |'));
});

test('renders the month report as markdown with change, weekly spend and next changes', () => {
  const row = (day, agent, over) => ({ ...emptyRow(day, agent, 'm', 'p'), ...over });
  const r = buildReport({
    rows: [row('2026-09-10', 'claude-code', { cost: 100, requests: 10 }), row('2026-10-06', 'claude-code', { cost: 150, requests: 20, sessions: 2, cacheReadTokens: 90, inputTokens: 10 }), row('2026-10-07', 'claude-code', { cost: 50, requests: 5 })],
    kind: 'month', now: new Date(2026, 10, 1, 8), offset: 1,
    changes: [{ id: 'x', source: 'harness', line: 'MCP server never used, disable it: browser', command: 'claude mcp remove browser', perMonth: { lo: 6, hi: 6 } }],
  });
  const md = renderReport({ ...r, catalogUpdatedAt: '2026-11-20' });
  assert.ok(md.startsWith(MARKER));
  assert.match(md, /### Tokalator report: Oct 2026/);
  assert.match(md, /\*\*\$200\*\* API-equivalent · 25 requests · 2 sessions · ▲ 100% \(worse\) vs Sep 2026/);
  assert.match(md, /\| Cache hit \| 90% \| {2}\|/);
  assert.match(md, /\| Week of \| Claude Code \| Total \| \|/);
  assert.match(md, /\| Oct 5 \| \$200 \| \$200 \| `██████████` \|/);
  assert.match(md, /1\. MCP server never used, disable it: browser: \$6\.00 per month, `claude mcp remove browser`/);
  assert.doesNotMatch(md, /n\/a/);
  assert.match(renderReport({}), /No Claude Code activity/);
});
