import { sessionInsights } from '../src/core/statusBar.pure';
import { ClaudeCodeUsageCollector } from '../src/core/claudeCodeUsage.pure';
import { summarizeAgent } from '../src/core/agents/summary.pure';
import { statusRows, statusText, statusTooltip, tok, type StatusInput } from '../src/core/statusBar.pure';

const base: StatusInput = {
  session: {
    contextTokens: 212_400, contextWindow: 1_000_000, turnCount: 18, turnsLeft: 83, cost: 9.7,
    cacheReadTokens: 30_100_000, startedAt: '2026-11-20T10:00:00Z', lastAt: '2026-11-20T12:00:00Z',
  },
  modelLabel: 'Claude Opus 5.5',
  rates: { inputCostPerMTok: 4, cachedInputCostPerMTok: 0.2 },
  tools: { total: 71, resultTokens: 38_000, rows: [
    { name: 'Read', count: 24, tokens: 18_000, latest: false },
    { name: 'Bash', count: 9, tokens: 12_000, latest: true },
  ] },
  effort: 'high',
  estimate: { tokens: 8_000, window: 1_000_000 },
};

describe('status bar', () => {
  it('shows the mark and compact live context', () => {
    expect(statusText(base)).toBe('$(tokalator-mark) 212K/1M · 21%');
  });

  it('falls back to the open-files estimate without a live session', () => {
    expect(statusText({ ...base, session: null })).toBe('$(tokalator-mark) ~8K est.');
  });

  it('computes each tooltip row from real values', () => {
    expect(statusRows(base)).toEqual([
      ['Cost per hour', '$4.85'],
      ['Tokens per tool call', '535'],
      ['Cache savings, session', '$114.38'],
      ['Time to full window', '~9h 13m'],
      ['Heaviest tool', 'Read · 18K'],
      ['Model', 'Claude Opus 5.5 · high'],
    ]);
  });

  it('omits rows it cannot back with data', () => {
    const rows = statusRows({ ...base, rates: null, tools: null, effort: null, session: { ...base.session!, startedAt: base.session!.lastAt, turnsLeft: null } });
    expect(rows.map(r => r[0])).toEqual(['Model']);
    expect(statusRows({ ...base, session: null, tools: null, modelLabel: null })).toEqual([]);
  });

  it('builds a markdown table tooltip', () => {
    const md = statusTooltip(base);
    expect(md).toContain('**Claude Code** · 212K of 1M');
    expect(md).toContain('| Cost per hour | $4.85 |');
    expect(md.endsWith('Click to open the dashboard')).toBe(true);
    expect(md).toMatch(/^<span style="color:#[0-9a-f]{6};">●<\/span> \*\*Claude Code\*\*/i);
  });
});

describe('status bar numbers', () => {
  test.each([[999, '999'], [1000, '1K'], [1500, '1.5K'], [99_900, '99.9K'], [100_000, '100K'], [1e6, '1M'], [1.25e6, '1.3M'], [1e7, '10M']])('%d shows as %s', (n, text) => expect(tok(n)).toBe(text));

  const row = (name: string, over: object) => statusRows({ ...base, session: { ...base.session!, ...over } }).find(r => r[0] === name)?.[1];
  it('hides an hourly rate under 10 minutes and shows small costs as such', () => {
    expect(row('Cost per hour', { lastAt: '2026-11-20T10:09:59Z' })).toBeUndefined();
    expect(row('Cost per hour', { lastAt: '2026-11-20T10:10:00Z' })).toBe('$58.20');
    expect(row('Cost per hour', { cost: 0.01 })).toBe('<$0.01');
    expect(row('Cost per hour', { cost: 0 })).toBeUndefined();
  });
  it('gives time to a full window in minutes, hours or days, from two turns on', () => {
    expect(row('Time to full window', { turnsLeft: 6 })).toBe('~40m');
    expect(row('Time to full window', { turnsLeft: 9 })).toBe('~1h 0m');
    expect(row('Time to full window', { turnsLeft: 216 })).toBe('~1d');
    expect(row('Time to full window', { turnCount: 2, turnsLeft: 1 })).toBe('~1h 0m');
    expect(row('Time to full window', { turnCount: 1 })).toBeUndefined();
  });
});

describe('session summary numbers', () => {
  const now = new Date('2026-12-26T12:00:00Z');
  const rates = { inputCostPerMTok: 4, outputCostPerMTok: 20, cachedInputCostPerMTok: 0.2, cacheWriteCostPerMTok: 5 };
  const record = (id: string, hoursAgo: number, over: object = {}) => ({
    id, timestamp: new Date(now.getTime() - hoursAgo * 3_600_000).toISOString(), sessionId: 's', cwd: '/w', model: 'claude-opus-5-6', entrypoint: 'cli', sidechain: false, fast: false,
    inputTokens: 1, outputTokens: 20, cacheReadTokens: 300, cacheWrite5mTokens: 4000, cacheWrite1hTokens: 50_000, ...over,
  });
  const run = (records: object[], turns: object[] = []) => summarizeAgent(records as any, turns as any, [{ id: 'claude-opus-5-6', label: 'Opus', contextWindow: 200_000, ...rates }], 0, [], now);

  it('context is the last main request without its output; subagents count by share', () => {
    const s = run([record('a', 2), record('b', 1, { sidechain: true, sessionId: 's' })]).session!;
    expect(s.contextTokens).toBe(54_301);
    expect(s.subagentShare).toBe(0.5);
    expect(run([record('a', 2, { thinkingTokens: 5 }), record('b', 1)]).session!.thinkingShare).toBe(0.25);
    expect(run([record('a', 2)]).session!.thinkingShare).toBeNull();
  });
  it('splits the last ten hours into two windows', () => {
    const s = run([0, 4.9, 5, 9.9, 10].map((h, i) => record(`r${i}`, h)));
    expect([s.last5h.messages, s.prev5h.messages, s.week.messages]).toEqual([2, 2, 5]);
  });
  it('turns left come from the average growth per turn', () => {
    const turns = [3, 2, 1].map((h, i) => ({ id: `t${i}`, sessionId: 's', timestamp: new Date(now.getTime() - h * 3_600_000 - 60_000).toISOString() }));
    const records = [3, 2, 1].map((h, i) => record(`r${i}`, h, { inputTokens: 0, cacheReadTokens: 100_000 + i * 10_000, cacheWrite5mTokens: 0, cacheWrite1hTokens: 0 }));
    expect(run(records, turns).session).toMatchObject({ contextTokens: 120_000, avgGrowthPerTurn: 10_000, turnsLeft: 8, turnCount: 3 });
  });
});

describe('one session behind the status bar', () => {
  const at = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
  const line = (sessionId: string, id: string, m: number, extra: object = {}) => JSON.stringify({
    type: 'assistant', sessionId, cwd: '/w', timestamp: at(m), uuid: id, perTurnEffort: 'high', effort: 'high', ...extra,
    message: { id, model: 'claude-opus-5-5', usage: { input_tokens: 1000, output_tokens: 10 } },
  });

  it('takes effort from the followed session main thread and exposes its id', () => {
    const c = new ClaudeCodeUsageCollector();
    c.addLine(line('old', 'm1', 30, { perTurnEffort: 'low', effort: 'low' }));
    c.addLine(line('new', 'm2', 5));
    c.addLine(line('new', 'm3', 4, { perTurnEffort: 'medium', effort: 'medium' }));
    c.addLine(line('new', 'm4', 3, { isSidechain: true, perTurnEffort: 'low', effort: 'low' }));
    const s = summarizeAgent(c.records, c.turns, [], 0, [], new Date()).session!;
    expect(s.sessionId).toBe('new');
    expect(s.effort).toBe('medium');
  });

  it('drops insights that describe another session', () => {
    const ins = { sessionId: 'old', effort: 'low' };
    expect(sessionInsights({ sessionId: 'new' }, ins)).toBeNull();
    expect(sessionInsights({ sessionId: 'old' }, ins)).toBe(ins);
    expect(sessionInsights(null, ins)).toBeNull();
  });
});
