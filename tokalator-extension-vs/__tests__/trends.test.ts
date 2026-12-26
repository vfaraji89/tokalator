import {
  compactStore, emptyCell, emptyStore, mergeRows, ratesByKey, rowKey, storeRows, emptyRow, type Rates, type RollupRow,
} from '../src/core/trends/rollup.pure';
import { updateStore, type TrendIO, type TrendSource } from '../src/core/trends/update.pure';
import { GH_ARGS, gitLogArgs, outcomes, parseGitLog, parseMergedPrs } from '../src/core/trends/outcomes.pure';
import { advisorChanges, advisorState, buildReport, harnessChanges, metric, periodOf, rankChanges, totals, WEEKS_PER_MONTH } from '../src/core/trends/report.pure';
import { detectPlan, mergeLimitSnapshot, parseAuthStatus, parseClaudeTier, type PlanCatalog } from '../src/core/trends/plans.pure';
import catalogJson from '../src/core/trends/plans.json';

const CATALOG: Rates[] = [
  { id: 'claude-opus-5-5', inputCostPerMTok: 5, outputCostPerMTok: 25, cachedInputCostPerMTok: 0.5, cacheWriteCostPerMTok: 6.25, contextWindow: 1_000_000 },
];
const rates = ratesByKey(CATALOG);
const PLANS = catalogJson as PlanCatalog;

const local = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m - 1, d, h, min);
const iso = (y: number, m: number, d: number, h = 12, min = 0) => local(y, m, d, h, min).toISOString();

const human = (sessionId: string, ts: string, uuid: string) => JSON.stringify({ type: 'user', sessionId, timestamp: ts, uuid, cwd: '/w/app', origin: { kind: 'human' }, message: { role: 'user', content: 'do it' } });
const assistant = (sessionId: string, ts: string, id: string, o: { model?: string; input?: number; output?: number; read?: number; tools?: { id: string; name: string; input?: Record<string, unknown> }[] } = {}) => JSON.stringify({
  type: 'assistant', sessionId, timestamp: ts, uuid: `u-${id}`, cwd: '/w/app', effort: 'high',
  message: {
    id, model: o.model ?? 'claude-opus-5-5',
    usage: { input_tokens: o.input ?? 1000, output_tokens: o.output ?? 200, cache_read_input_tokens: o.read ?? 9000, cache_creation_input_tokens: 0 },
    content: (o.tools ?? []).map(t => ({ type: 'tool_use', id: t.id, name: t.name, input: t.input ?? {} })),
  },
});
const toolResult = (sessionId: string, ts: string, id: string, isError = false) => JSON.stringify({
  type: 'user', sessionId, timestamp: ts, uuid: `r-${id}`, cwd: '/w/app', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error: isError, content: 'ok' }] },
});
const limitLine = (sessionId: string, ts: string, uuid: string, resetsAt?: number) => JSON.stringify({
  type: 'assistant', sessionId, timestamp: ts, uuid, message: { id: `m-${uuid}`, model: '<synthetic>', content: [] },
  apiError: 'usage_limit_reached', quotaLimits: { status: 'rejected', rateLimitType: 'five_hour', ...(resetsAt ? { resetsAt } : {}) },
});

function session(sessionId: string, day: [number, number, number], o: { model?: string; commit?: boolean; errors?: number; ids?: string[] } = {}): string {
  const [y, m, d] = day;
  const ids = o.ids ?? [`${sessionId}-a`, `${sessionId}-b`];
  const lines = [human(sessionId, iso(y, m, d, 10), `${sessionId}-h1`)];
  lines.push(assistant(sessionId, iso(y, m, d, 10, 1), ids[0], { model: o.model, tools: [{ id: `${sessionId}-t1`, name: 'Read' }] }));
  lines.push(toolResult(sessionId, iso(y, m, d, 10, 2), `${sessionId}-t1`));
  if (o.commit) {
    lines.push(assistant(sessionId, iso(y, m, d, 10, 3), ids[1], { model: o.model, tools: [{ id: `${sessionId}-t2`, name: 'Bash', input: { command: 'git add -A && git commit -m "x"' } }] }));
    lines.push(toolResult(sessionId, iso(y, m, d, 10, 4), `${sessionId}-t2`));
  } else {
    lines.push(assistant(sessionId, iso(y, m, d, 10, 3), ids[1], { model: o.model }));
  }
  for (let i = 0; i < (o.errors ?? 0); i++) {
    lines.push(assistant(sessionId, iso(y, m, d, 10, 5 + i * 2), `${sessionId}-e${i}`, { model: o.model, tools: [{ id: `${sessionId}-x${i}`, name: 'Bash', input: { command: 'npm test' } }] }));
    lines.push(toolResult(sessionId, iso(y, m, d, 10, 6 + i * 2), `${sessionId}-x${i}`, true));
  }
  return lines.join('\n') + '\n';
}

function memoryIO(files: Record<string, string>): TrendIO & { reads: string[] } {
  const reads: string[] = [];
  return {
    reads,
    async lines(path, onLine) {
      reads.push(path);
      for (const l of (files[path] ?? '').split('\n')) onLine(l);
    },
  };
}

const src = (key: string, agent: TrendSource['agent'], sig: string, order: number, project?: string): TrendSource =>
  ({ key, agent, sig, order, files: [{ path: key, sidechain: false }], ...(project !== undefined ? { project } : {}) });
const ctx = (now: Date) => ({ rates, projectOf: (cwd: string) => cwd, now });

describe('rollups', () => {
  const NOW = local(2026, 11, 20, 18);

  it('re-running over the same logs gives the same store and reads nothing new', async () => {
    const files = { a: session('a', [2026, 11, 3], { commit: true }), b: session('b', [2026, 11, 4], { errors: 3 }) };
    const io = memoryIO(files);
    const store = emptyStore();
    const sources = [src('a', 'claude-code', '1', 1), src('b', 'claude-code', '1', 2)];
    expect(await updateStore(store, sources, io, ctx(NOW))).toBe(2);
    const first = JSON.stringify(store);
    expect(await updateStore(store, sources, io, ctx(NOW))).toBe(0);
    expect(JSON.stringify(store)).toBe(first);

    const fresh = emptyStore();
    await updateStore(fresh, sources, memoryIO(files), ctx(NOW));
    expect(JSON.stringify(fresh)).toBe(first);
  });

  it('replaces a changed source instead of adding to it', async () => {
    const files: Record<string, string> = { a: session('a', [2026, 11, 3]) };
    const store = emptyStore();
    await updateStore(store, [src('a', 'claude-code', '1', 1)], memoryIO(files), ctx(NOW));
    files.a += assistant('a', iso(2026, 11, 3, 11), 'a-c') + '\n';
    await updateStore(store, [src('a', 'claude-code', '2', 1)], memoryIO(files), ctx(NOW));
    const rows = storeRows(store);
    expect(rows).toHaveLength(1);
    expect(rows[0].requests).toBe(3);
    expect(rows[0].sessions).toBe(1);
  });

  it('keeps the rows of a source it cannot read and tries it again', async () => {
    const files = { a: session('a', [2026, 11, 3]), b: session('b', [2026, 11, 4]) };
    const denied = (path: string): TrendIO => ({
      lines: (p, onLine) => p === path ? Promise.reject(Object.assign(new Error('denied'), { code: 'EACCES' })) : memoryIO(files).lines(p, onLine),
    });
    const requests = (store: ReturnType<typeof emptyStore>) => storeRows(store).reduce((n, r) => n + r.requests, 0);
    const store = emptyStore();
    const sources = [src('a', 'claude-code', '1', 1), src('b', 'claude-code', '1', 2)];
    expect(await updateStore(store, sources, denied('a'), ctx(NOW))).toBe(1);
    expect(requests(store)).toBe(2);
    expect(await updateStore(store, sources, memoryIO(files), ctx(NOW))).toBe(1);
    expect(requests(store)).toBe(4);
    expect(await updateStore(store, [src('a', 'claude-code', '2', 1)], denied('a'), ctx(NOW))).toBe(0);
    expect(requests(store)).toBe(4);
  });

  it('counts one limit hit per limit window, not per rejected message', async () => {
    const hits = [
      limitLine('a', iso(2026, 11, 3, 14), 'l1', 1794389400), limitLine('a', iso(2026, 11, 3, 14, 5), 'l2', 1794389400),
      limitLine('a', iso(2026, 11, 3, 15), 'l3', 1794389400), limitLine('a', iso(2026, 11, 3, 20), 'l4', 1794408000),
    ].join('\n') + '\n';
    const store = emptyStore();
    await updateStore(store, [src('a', 'claude-code', '1', 1)], memoryIO({ a: session('a', [2026, 11, 3]) + hits }), ctx(NOW));
    const [row] = storeRows(store);
    expect(row.limitHits).toBe(2);
    expect(row.limitHours).toEqual({ '14': 1, '20': 1 });
  });

  it('counts requests, cost, sessions, commits, abandonment, tools and limit hits per day', async () => {
    const files = {
      a: session('a', [2026, 11, 3], { commit: true }),
      b: session('b', [2026, 11, 3], { errors: 3 }) + limitLine('b', iso(2026, 11, 3, 14), 'lim1') + '\n' + limitLine('b', iso(2026, 11, 3, 14), 'lim1') + '\n',
    };
    const store = emptyStore();
    await updateStore(store, [src('a', 'claude-code', '1', 1), src('b', 'claude-code', '1', 2)], memoryIO(files), ctx(NOW));
    const [row] = storeRows(store);
    expect(row.day).toBe('2026-11-03');
    expect(row.model).toBe('claude-opus-5-5');
    expect(row.requests).toBe(7);
    expect(row.cost).toBeCloseTo(7 * (1000 * 5 + 9000 * 0.5 + 200 * 25) / 1e6, 10);
    expect(row.sessions).toBe(2);
    expect(row.commitSessions).toBe(1);
    expect(row.completedSessions).toBe(1);
    expect(row.abandonedSessions).toBe(1);
    expect(row.tools).toEqual({ Read: 2, Bash: 4 });
    expect(row.limitHits).toBe(1);
    expect(row.limitHours).toEqual({ '14': 1 });
    expect(row.turns).toBe(2);
    expect(row.errorLoopTurns).toBe(1);
    expect(row.reworkTurns).toBe(1);
    expect(row.cacheReadTokens).toBe(63000);
    expect(row.project).not.toContain('/');
  });

  it('keeps per-class advisor aggregates so advice needs no second scan', async () => {
    const store = emptyStore();
    await updateStore(store, [src('a', 'claude-code', '1', 1), src('b', 'claude-code', '1', 2)], memoryIO({ a: session('a', [2026, 11, 3], { commit: true }), b: session('b', [2026, 11, 4], { errors: 3 }) }), ctx(NOW));
    const state = advisorState(storeRows(store), NOW);
    const pairs = Object.entries(state.classes).flatMap(([cls, b]) => Object.entries(b ?? {}).map(([k, s]) => [cls, k, s.turns, s.successes, s.errorLoops, s.pricedTurns]));
    expect(pairs).toEqual([['lookup', 'claude-opus-5-5|high', 1, 1, 0, 1], ['debug', 'claude-opus-5-5|high', 1, 0, 1, 1]]);
    expect(state.firstTurnAt).toBe(local(2026, 11, 3, 0).getTime());
    expect(Object.values(state.classes.lookup!)[0].inputTokens).toBe(2000);
    expect(advisorState(storeRows(store), local(2027, 1, 20)).classes).toEqual({});
  });

  it('counts unknown models as unpriced, never guessed', async () => {
    const store = emptyStore();
    await updateStore(store, [src('a', 'claude-code', '1', 1)], memoryIO({ a: session('a', [2026, 11, 3], { model: 'claude-future-9' }) }), ctx(NOW));
    const [row] = storeRows(store);
    expect(row.model).toBe('claude-future-9');
    expect(row.unpricedRequests).toBe(2);
    expect(row.cost).toBe(0);
    const r = buildReport({ rows: storeRows(store), kind: 'month', now: NOW });
    expect(r.unpriced).toEqual({ requests: 2, models: ['claude-future-9'] });
    expect(r.spendBasis).toBe('unpriced');
  });

  it('counts a message copied into a forked session once', async () => {
    const files = { a: session('a', [2026, 11, 3], { ids: ['m1', 'm2'] }), b: session('b', [2026, 11, 3], { ids: ['m1', 'm3'] }) };
    const store = emptyStore();
    await updateStore(store, [src('b', 'claude-code', '1', 2), src('a', 'claude-code', '1', 1)], memoryIO(files), ctx(NOW));
    expect(storeRows(store)[0].requests).toBe(3);
  });

  it('backfills every source on first run and compacts history older than 90 days into months', async () => {
    const files = { a: session('a', [2026, 6, 2]), b: session('b', [2026, 6, 20]), c: session('c', [2026, 11, 3]) };
    const store = emptyStore();
    const sources = [src('a', 'claude-code', '1', 1), src('b', 'claude-code', '1', 2), src('c', 'claude-code', '1', 3)];
    const io = memoryIO(files);
    await updateStore(store, sources, io, ctx(NOW));
    expect(io.reads.sort()).toEqual(['a', 'b', 'c']);
    expect(store.months.map(r => [r.day, r.requests, r.sessions])).toEqual([['2026-06', 4, 2]]);
    expect(store.files.a).toEqual({ sig: '1', rows: [], sealed: '2026-06-02' });
    expect(store.files.c.rows[0].day).toBe('2026-11-03');
    const june = totals(storeRows(store), periodOf('month', local(2026, 6, 15)));
    expect(june.requests).toBe(4);
    const before = JSON.stringify(store);
    compactStore(store, '2026-08-22');
    expect(JSON.stringify(store)).toBe(before);
  });

  it('adds only new days when a compacted session is resumed', async () => {
    const files: Record<string, string> = { a: session('a', [2026, 6, 2]) };
    const store = emptyStore();
    await updateStore(store, [src('a', 'claude-code', '1', 1)], memoryIO(files), ctx(NOW));
    files.a += assistant('a', iso(2026, 11, 2), 'a-late') + '\n';
    await updateStore(store, [src('a', 'claude-code', '2', 1)], memoryIO(files), ctx(NOW));
    const rows = storeRows(store);
    expect(rows.map(r => [r.day, r.requests])).toEqual([['2026-06', 2], ['2026-11-02', 1]]);
  });

  it('merges rows by day, agent, model and project', () => {
    const a = { ...emptyRow('2026-11-01', 'claude-code', 'claude-opus-5-5', 'p'), requests: 2, cost: 1, tools: { Read: 1 } };
    const b = { ...emptyRow('2026-11-01', 'claude-code', 'claude-opus-5-5', 'p'), requests: 3, cost: 2, tools: { Read: 2, Edit: 1 } };
    const c = { ...emptyRow('2026-11-02', 'claude-code', 'claude-opus-5-5', 'p'), requests: 1 };
    const merged = mergeRows([a], [b, c]);
    expect(merged.map(rowKey)).toEqual(['2026-11-01|claude-code|claude-opus-5-5|p', '2026-11-02|claude-code|claude-opus-5-5|p']);
    expect(merged[0]).toMatchObject({ requests: 5, cost: 3, tools: { Read: 3, Edit: 1 } });
    expect(a.requests).toBe(2);
  });
});

describe('outcomes', () => {
  it('parses git log by local day and branch', () => {
    const ts = (y: number, m: number, d: number) => Math.floor(local(y, m, d, 12).getTime() / 1000);
    const out = `${ts(2026, 11, 3)}\trefs/heads/main\n${ts(2026, 11, 3)}\trefs/heads/feature/x\n${ts(2026, 10, 30)}\trefs/remotes/origin/main\nnot a line\n`;
    expect(parseGitLog(out)).toEqual([
      { day: '2026-11-03', branch: 'main' }, { day: '2026-11-03', branch: 'feature/x' }, { day: '2026-10-30', branch: 'main' },
    ]);
    expect(gitLogArgs(new Date('2026-10-01T00:00:00Z'), 'dev@example.test')).toContain('--author=dev@example.test');
    expect(GH_ARGS).toContain('merged');
  });

  it('parses merged PRs from gh JSON and ignores bad input', () => {
    expect(parseMergedPrs(JSON.stringify([{ number: 1, mergedAt: iso(2026, 11, 4) }, { number: 2, mergedAt: null }]))).toEqual(['2026-11-04']);
    expect(parseMergedPrs('nope')).toEqual([]);
  });

  it('computes cost per commit, per merged PR, per completed task and rework share', () => {
    const o = outcomes({ cost: 120, completedSessions: 4, turns: 50, reworkTurns: 5, reworkCost: 9 },
      [{ day: '2026-11-02', branch: 'a' }, { day: '2026-11-03', branch: 'b' }, { day: '2026-11-03', branch: 'b' }, { day: '2026-10-01', branch: 'a' }],
      ['2026-11-04', '2026-11-05'], d => d >= '2026-11-01');
    expect(o).toEqual({ commits: 3, branches: 2, mergedPrs: 2, costPerCommit: 40, costPerMergedPr: 60, completedTasks: 4, costPerCompletedTask: 30, reworkShare: 0.1, reworkCost: 9 });
    expect(outcomes({ cost: 10, completedSessions: 0, turns: 0, reworkTurns: 0, reworkCost: 0 }, null, null, () => true))
      .toMatchObject({ commits: null, costPerCommit: null, costPerMergedPr: null, costPerCompletedTask: null, reworkShare: null });
  });
});

const row = (day: string, agent: RollupRow['agent'], over: Partial<RollupRow> = {}): RollupRow => ({ ...emptyRow(day, agent, 'claude-opus-5-5', 'p'), ...over });

describe('report', () => {
  it('derives month and week periods', () => {
    expect(periodOf('month', local(2026, 11, 20))).toMatchObject({ start: '2026-11-01', end: '2026-12-01', days: 30, label: 'Nov 2026' });
    expect(periodOf('month', local(2026, 1, 10), 1)).toMatchObject({ start: '2025-12-01', end: '2026-01-01' });
    expect(periodOf('week', local(2026, 11, 20))).toMatchObject({ start: '2026-11-16', end: '2026-11-23', label: 'Nov 16 to Nov 22' });
  });

  it('computes change as relative for amounts and points for shares', () => {
    expect(metric(150, 100, 'usd', false)).toEqual({ value: 150, previous: 100, change: 0.5, unit: 'usd', better: false });
    expect(metric(0.9, 0.8, 'share', true).change).toBeCloseTo(0.1, 10);
    expect(metric(0.9, 0.8, 'share', true).better).toBe(true);
    expect(metric(5, 0, 'usd', false).change).toBeNull();
    expect(metric(null, 3, 'usd', false).change).toBeNull();
  });

  it('compares an open month with the same days of the previous month', () => {
    const rows = [
      row('2026-10-05', 'claude-code', { cost: 50, requests: 10 }),
      row('2026-10-25', 'claude-code', { cost: 500, requests: 100 }),
      row('2026-11-02', 'claude-code', { cost: 60, requests: 10, cacheReadTokens: 90, inputTokens: 10 }),
      row('2026-11-09', 'claude-code', { cost: 15, requests: 4 }),
    ];
    const r = buildReport({ rows, kind: 'month', now: local(2026, 11, 10, 12) });
    expect(r.previous.through).toBe('2026-10-11');
    expect(r.spend.value).toBe(75);
    expect(r.spend.previous).toBe(50);
    expect(r.spend.change).toBeCloseTo(0.5, 10);
    expect(r.cacheHit.value).toBeCloseTo(0.9, 10);
    expect(r.byAgent.map(a => [a.agent, a.cost])).toEqual([['claude-code', 75]]);
    expect(r.series.map(s => s.start)).toEqual(['2026-10-26', '2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30']);
    expect(r.series[1].byAgent['claude-code']).toBe(60);
    expect(r.series[2].byAgent['claude-code']).toBe(15);
  });

  it('compares a closed month with the whole previous month', () => {
    const rows = [row('2026-09-30', 'claude-code', { cost: 40 }), row('2026-10-31', 'claude-code', { cost: 80 })];
    const r = buildReport({ rows, kind: 'month', now: local(2026, 11, 10), offset: 1 });
    expect(r.period.complete).toBe(true);
    expect(r.spend.change).toBe(1);
    expect(r.forecast).toBeNull();
  });

  it('forecasts month end at the current pace and flags the budget', () => {
    const rows = [row('2026-11-01', 'claude-code', { cost: 100 }), row('2026-11-05', 'claude-code', { cost: 100 })];
    const now = local(2026, 11, 11, 0);
    const r = buildReport({ rows, kind: 'month', now, budget: 500 });
    expect(r.forecast!.perDay).toBeCloseTo(20, 10);
    expect(r.forecast!.projected).toBeCloseTo(600, 10);
    expect(r.forecast!.status).toBe('over-pace');
    expect(buildReport({ rows, kind: 'month', now, budget: 150 }).forecast!.status).toBe('over');
    expect(buildReport({ rows, kind: 'month', now, budget: 1000 }).forecast!.status).toBe('ok');
    expect(buildReport({ rows, kind: 'month', now }).forecast!.status).toBe('none');
  });

  it('fits a detected plan: value delivered against the plan price, limit pressure from logs and the statusline', () => {
    const rows = [row('2026-11-02', 'claude-code', { cost: 300, limitHits: 3, limitHours: { '15': 2, '9': 1 } })];
    const now = local(2026, 11, 16, 0);
    const limits = mergeLimitSnapshot(null, { rate_limits: { five_hour: { used_percentage: 92, resets_at: 1 }, seven_day: { used_percentage: 40, resets_at: 2 } } }, now, '2026-11-15');
    const plans = [
      detectPlan('claude', { setting: 'max' }, PLANS),
    ];
    const r = buildReport({ rows, kind: 'month', now, plans, limits });
    expect(r.headline).toBe('value');
    expect(r.plans).toHaveLength(1);
    const claude = r.plans[0];
    expect(claude).toMatchObject({ vendor: 'claude', label: 'Claude Max', billing: 'subscription', price: 100, value: 300, basis: 'included', priceSource: 'https://claude.com/pricing' });
    expect(claude.projectedValue).toBeCloseTo(600, 10);
    expect(claude.ratio).toBeCloseTo(6, 10);
    expect(claude.limits).toEqual({ hits: 3, peakHour: 15, fiveHour: 92, sevenDay: 40, peakDays: 1 });
  });

  it('builds the model and effort mix per task class with the advisor saving', () => {
    const cell = (over: Partial<ReturnType<typeof emptyCell>>) => ({ ...emptyCell(), ...over });
    const rows = [row('2026-11-02', 'claude-code', { classes: { 'lookup|high': cell({ turns: 30, cost: 6, thinking: 300, output: 1000 }), 'lookup|low': cell({ turns: 10, cost: 1, thinking: 0, output: 500 }), 'debug|high': cell({ turns: 4, cost: 3, thinking: 0, output: 10 }) } })];
    const advisor = [{ id: 'lookup:cheaper:x', kind: 'cheaper', cls: 'lookup', savingPerWeek: { lo: 2, hi: 3, unit: 'usd' }, copy: ['/model claude-sonnet-5-5'], line: 'Lookups: Sonnet 5.5, save $2-$3/wk' }] as any;
    const r = buildReport({ rows, kind: 'month', now: local(2026, 11, 20), advisor });
    expect(r.mix.map(m => [m.cls, m.turns])).toEqual([['lookup', 40], ['debug', 4]]);
    expect(r.mix[0].pairs[0]).toMatchObject({ model: 'claude-opus-5-5', effort: 'high', turns: 30, share: 0.75 });
    expect(r.mix[0].saving!.lo).toBeCloseTo(2 * WEEKS_PER_MONTH, 10);
    expect(r.thinkingOnLookups.value).toBeCloseTo(0.2, 10);
  });

  it('ranks the next changes by measured monthly saving', () => {
    const changes = [
      ...harnessChanges([
        { id: 'unused-mcp', line: 'MCP server never used, disable it', name: 'browser', weeklyCost: 1.5 },
        { id: 'unused-plugin', line: 'Plugin skills unused, disable the plugin', name: 'kit', weeklyCost: 0.5 },
        { id: 'large-instructions', line: 'Always-loaded instructions are large, split', name: '/home/u/app/CLAUDE.md', weeklyCost: 0.8 },
        { id: 'mcp-needs-auth', line: 'MCP server waits for sign-in', name: 'x', weeklyCost: 0 },
      ]),
      ...advisorChanges([{ id: 'lookup:cheaper:s', kind: 'cheaper', cls: 'lookup', savingPerWeek: { lo: 1, hi: 4, unit: 'usd' }, copy: ['/model claude-sonnet-5-5'], line: 'Lookups: Sonnet 5.5' } as any]),
    ];
    const top = rankChanges(changes);
    expect(top.map(c => c.command)).toEqual(['claude mcp remove browser', '/model claude-sonnet-5-5', 'tokalator harness']);
    expect(top[2].line).toBe('Always-loaded instructions are large, split: CLAUDE.md');
    expect(top[0].perMonth.lo).toBeCloseTo(1.5 * WEEKS_PER_MONTH, 10);
  });
});

describe('plans', () => {
  const claudeJson = JSON.stringify({
    numStartups: 3,
    oauthAccount: {
      accountUuid: 'acct-fixture', emailAddress: 'someone@example.test', displayName: 'Fixture', organizationUuid: 'org-fixture', organizationName: 'Fixture Org',
      organizationType: 'claude_max', organizationRateLimitTier: 'default_claude_max_5x', billingType: 'stripe_subscription', hasExtraUsageEnabled: false,
    },
  });

  it('extracts only the four tier fields from ~/.claude.json', () => {
    const tier = parseClaudeTier(claudeJson);
    expect(tier).toEqual({ organizationType: 'claude_max', organizationRateLimitTier: 'default_claude_max_5x', billingType: 'stripe_subscription', hasExtraUsageEnabled: false });
    expect(JSON.stringify(tier)).not.toMatch(/example|Fixture|acct|org-/);
    expect(parseClaudeTier('{}')).toBeUndefined();
    expect(parseClaudeTier('nope')).toBeUndefined();
  });

  it('reads only authMethod and subscriptionType from claude auth status', () => {
    const s = parseAuthStatus(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'someone@example.test', orgId: 'o', orgName: 'n', subscriptionType: 'max' }));
    expect(s).toEqual({ authMethod: 'claude.ai', subscriptionType: 'max' });
  });

  it('detects in order: setting, documented, observed', () => {
    expect(detectPlan('claude', { setting: 'ultra', authMethod: 'api_key' }, PLANS)).toMatchObject({ planId: 'ultra', billing: 'subscription', source: 'setting', monthly: 200 });
    expect(detectPlan('claude', { authMethod: 'api_key', observed: { claudeTier: parseClaudeTier(claudeJson) } }, PLANS)).toMatchObject({ billing: 'api', source: 'documented' });
    expect(detectPlan('claude', { authMethod: 'claude.ai' }, PLANS)).toMatchObject({ planId: null, billing: 'subscription', source: 'documented', monthly: null });
    expect(detectPlan('claude', { authMethod: 'claude.ai', observed: { claudeTier: parseClaudeTier(claudeJson) } }, PLANS)).toMatchObject({ planId: 'max', label: 'Max', source: 'observed', observed: true, monthly: 100 });
    expect(detectPlan('claude', { limits: { at: '', days: {} } }, PLANS)).toMatchObject({ billing: 'subscription', source: 'documented' });
    expect(detectPlan('claude', {}, PLANS)).toMatchObject({ billing: 'unknown', source: 'none' });
    expect(detectPlan('claude', { setting: 'none' }, PLANS).billing).toBe('unknown');
    expect(detectPlan('claude', { setting: 'max', price: 90 }, PLANS)).toMatchObject({ monthly: 90, priceSource: 'setting' });
  });

  it('keeps each day\'s statusline peak', () => {
    const now = new Date('2026-11-20T10:00:00Z');
    let s = mergeLimitSnapshot(null, { rate_limits: { five_hour: { used_percentage: 30, resets_at: 5 } } }, now, '2026-11-20');
    s = mergeLimitSnapshot(s, { rate_limits: { five_hour: { used_percentage: 10, resets_at: 6 }, seven_day: { used_percentage: 50, resets_at: 7 } } }, now, '2026-11-20');
    expect(s).toEqual({ at: now.toISOString(), fiveHour: { usedPercentage: 10, resetsAt: 6 }, sevenDay: { usedPercentage: 50, resetsAt: 7 }, days: { '2026-11-20': { fiveHour: 30, sevenDay: 50 } }, history: [{ at: now.getTime(), fiveHour: 30 }, { at: now.getTime(), fiveHour: 10, sevenDay: 50 }] });
    expect(mergeLimitSnapshot(s, { model: {} }, now, '2026-11-21')).toBeNull();
  });
});
