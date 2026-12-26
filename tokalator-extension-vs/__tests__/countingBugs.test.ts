import { parseClaudeCodeTurn } from '../src/core/claudeCodeUsage.pure';
import { extractTurns } from '../src/core/advisor/features.pure';
import { HarnessSessionCollector } from '../src/core/harness/session.pure';
import { harnessInventory } from '../src/core/harness/inventory.pure';
import { ClaudeSessionReader, addRow, emptyRow, rollupSession, type RollupRow } from '../src/core/trends/rollup.pure';
import { rangeStats } from '../src/core/tokalog/view.pure';

const T = (min: number) => new Date(Date.UTC(2026, 11, 26, 9, min)).toISOString();
const base = { sessionId: 's', cwd: '/w', isSidechain: false };
const typed = (min: number) => ({ ...base, type: 'user', uuid: `u${min}`, timestamp: T(min), origin: { kind: 'human' }, message: { role: 'user', content: 'go' } });
const reply = (min: number, extra = {}) => ({ ...base, type: 'assistant', uuid: `a${min}`, timestamp: T(min), message: { id: `m${min}`, model: 'claude-opus-5-6', usage: { input_tokens: 10, output_tokens: 5 }, content: [] }, ...extra });
const queued = (min: number, attachment = {}) => ({ ...base, type: 'attachment', uuid: `q${min}`, timestamp: T(min), attachment: { type: 'queued_command', humanTurn: true, origin: { kind: 'human' }, ...attachment } });
const shape = (text: string, tool: string) => ({ sessionId: 's', type: 'api-request-shape', shape: { system: [{ text }], tools: [{ name: tool, description: text }] } });
const j = (o: object) => JSON.stringify(o);

describe('counting prompts', () => {
  it('leaves out compaction summaries and counts messages typed while Claude works', () => {
    expect(parseClaudeCodeTurn(j({ ...base, type: 'user', uuid: 'c', timestamp: T(1), isCompactSummary: true, message: { content: 'This session is being continued' } }))).toBeNull();
    expect(parseClaudeCodeTurn(j(queued(2)))).toMatchObject({ id: 'q2', queued: true });
    expect(parseClaudeCodeTurn(j(queued(3, { humanTurn: undefined, origin: { kind: 'task-notification' } })))).toBeNull();
    expect(parseClaudeCodeTurn(j(typed(4)))).toEqual({ id: 'u4', timestamp: T(4), sessionId: 's' });
  });

  it('adds queued prompts to Tokalog totals, also next to rows saved without the count', () => {
    const reader = new ClaudeSessionReader();
    [typed(0), reply(1), queued(2), reply(3)].forEach(l => reader.addLine(j(l)));
    const rows = rollupSession(reader.facts(() => 1)!, () => undefined, 'p');
    const { queued: _q, ...old } = { ...emptyRow('2026-11-01', 'claude-code', 'm', 'p'), turns: 4 };
    expect(rangeStats(rows).prompts).toBe(2);
    expect(rangeStats([addRow(addRow(emptyRow('2026-11', 'claude-code', 'm', 'p'), old as RollupRow), rows[0])]).prompts).toBe(6);
  });

  it('does not count a queued prompt again in a forked session', () => {
    const parent = new ClaudeSessionReader();
    const lines = [typed(0), reply(1), queued(2)].map(j);
    lines.forEach(l => parent.addLine(l));
    const owned = new Set(parent.idHashes);
    const fork = new ClaudeSessionReader(h => owned.has(h));
    [...lines, j(typed(5)), j(reply(6)), j(queued(7))].forEach(l => fork.addLine(l));
    expect(rangeStats(rollupSession(fork.facts(() => 1)!, () => undefined, 'p')).prompts).toBe(2);
  });

  it('ends a turn at its last message, not at the next prompt', () => {
    const [turn] = extractTurns([typed(0), reply(1), { ...base, type: 'attachment', timestamp: T(50), attachment: { type: 'date_change' } }, typed(51), reply(52)].map(j));
    expect(turn.end - turn.start).toBe(60_000);
  });
});

describe('what loads before you type', () => {
  it('is not replaced by a subagent', () => {
    const c = new HarnessSessionCollector();
    [reply(1), shape('main '.repeat(100), 'Bash')].forEach(l => c.addLine(j(l)));
    const before = harnessInventory(c.all[0], t => t.length);
    [shape('sub', 'Read'), { ...reply(2), isSidechain: true }].forEach(l => c.addLine(j(l), true));
    c.addLine(j({ ...base, isSidechain: true, type: 'attachment', timestamp: T(3), attachment: { type: 'skill_listing', names: ['x'], content: '- x: y' } }));
    expect(harnessInventory(c.all[0], t => t.length)).toEqual(before);

    const reader = new ClaudeSessionReader();
    [reply(1), shape('main '.repeat(100), 'Bash')].forEach(l => reader.addLine(j(l)));
    reader.addLine(j(shape('sub', 'Read')), true);
    expect(reader.facts(() => 1)!.harnessTokens).toBeGreaterThan(200);
  });

  it('stamps the saved cost with its own place in the log, not the latest subagent message', () => {
    const c = new HarnessSessionCollector();
    c.addLine(j({ ...reply(30), isSidechain: true }), true);
    [reply(5), { sessionId: 's', type: 'cost-state', totalCostUSD: 1, modelUsage: {} }].forEach(l => c.addLine(j(l)));
    expect(c.all[0].costState!.at).toBe(T(5));
  });
});
