import {
  ClaudeCodeUsageCollector,
  cacheHitRate,
  modelKey,
  parseClaudeCodeLine,
  parseClaudeCodePrLink,
  parseClaudeCodeTurn,
  recordCost,
  sessionTurnStats,
  summarizeUsage,
} from '../src/core/claudeCodeUsage.pure';
import { summarizeAgent } from '../src/core/agents/summary.pure';

const assistant = (id: string, timestamp: string, usage: object, extra: object = {}) => JSON.stringify({
  type: 'assistant', timestamp, sessionId: 's1', cwd: '/w/app', entrypoint: 'claude-vscode', isSidechain: false,
  message: { id, model: 'claude-opus-5-5', usage }, ...extra,
});
const user = (uuid: string, timestamp: string, extra: object) => JSON.stringify({
  type: 'user', uuid, timestamp, sessionId: 's1', isSidechain: false, ...extra,
});

const opus = { inputCostPerMTok: 4, outputCostPerMTok: 20, cachedInputCostPerMTok: 0.2, cacheWriteCostPerMTok: 5 };
const haiku = {
  inputCostPerMTok: 0.1, outputCostPerMTok: 0.5, cachedInputCostPerMTok: 0.01, cacheWriteCostPerMTok: 0.125,
  longContext: { threshold: 100_000, inputMultiplier: 5, outputMultiplier: 5 },
};

describe('Claude Code usage parsing', () => {
  it('keeps the git branch when the line has one', () => {
    expect(parseClaudeCodeLine(assistant('m1', '2026-10-10T10:00:01Z', { input_tokens: 1 }, { gitBranch: 'feat/x' }))?.gitBranch).toBe('feat/x');
    expect(parseClaudeCodeLine(assistant('m2', '2026-10-10T10:00:01Z', { input_tokens: 1 }, { gitBranch: '' }))).not.toHaveProperty('gitBranch');
  });

  it('reads pr-link records', () => {
    const line = JSON.stringify({ type: 'pr-link', sessionId: 's1', prNumber: 42, prUrl: 'https://x/pull/42', prRepository: 'o/r', timestamp: 't' });
    expect(parseClaudeCodePrLink(line)).toEqual({ sessionId: 's1', prNumber: 42, prRepository: 'o/r', timestamp: 't' });
    expect(parseClaudeCodePrLink(JSON.stringify({ type: 'pr-link', sessionId: 's1' }))).toBeNull();
  });

  it('keeps one record per API message across content-block lines', () => {
    const c = new ClaudeCodeUsageCollector();
    const usage = { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100 };
    c.addText([assistant('m1', '2026-10-10T10:00:01Z', usage), assistant('m1', '2026-10-10T10:00:01Z', usage)].join('\n'));
    expect(c.size).toBe(1);
  });

  it('keeps the final output count when a message streams over several lines', () => {
    const c = new ClaudeCodeUsageCollector();
    c.addText([
      assistant('m1', '2026-10-10T10:00:01Z', { input_tokens: 10, output_tokens: 5 }),
      assistant('m1', '2026-10-10T10:00:02Z', { input_tokens: 10, output_tokens: 120 }),
      assistant('m1', '2026-10-10T10:00:03Z', { input_tokens: 10, output_tokens: 120 }),
    ].join('\n'));
    expect(c.records.map(r => r.outputTokens)).toEqual([120]);
  });

  it('records compactions and thinking tokens for the session', () => {
    const c = new ClaudeCodeUsageCollector();
    const compact = (uuid: string, ts: string, pre: number, post: number) => JSON.stringify({
      type: 'system', subtype: 'compact_boundary', uuid, timestamp: ts, sessionId: 's1', isSidechain: false,
      compactMetadata: { trigger: 'auto', preTokens: pre, postTokens: post, durationMs: 1 },
    });
    c.addText([
      assistant('m1', '2026-10-10T10:00:01Z', { input_tokens: 10, output_tokens: 100, output_tokens_details: { thinking_tokens: 40 } }),
      compact('c1', '2026-10-10T10:05:00Z', 184_000, 41_000),
      compact('c1', '2026-10-10T10:05:00Z', 184_000, 41_000),
      assistant('m2', '2026-10-10T10:06:01Z', { input_tokens: 10, output_tokens: 100, output_tokens_details: { thinking_tokens: 0 } }),
    ].join('\n'));
    expect(c.compactions.map(x => [x.trigger, x.preTokens, x.postTokens])).toEqual([['auto', 184_000, 41_000]]);
    const catalog = [{ id: 'claude-opus-5-5', label: 'Claude Opus 5.5', contextWindow: 1_000_000, ...opus }];
    const now = new Date('2026-10-10T12:00:00Z');
    const s = summarizeAgent(c.records, c.turns, catalog, 0, [], now, c.compactions);
    expect(s.session?.thinkingShare).toBeCloseTo(0.2);
    expect(s.session?.compactions).toHaveLength(1);
  });

  it('reports no thinking share when the log has no thinking counts', () => {
    const c = new ClaudeCodeUsageCollector();
    c.addLine(assistant('m1', '2026-10-10T10:00:01Z', { input_tokens: 10, output_tokens: 100 }));
    const catalog = [{ id: 'claude-opus-5-5', label: 'Claude Opus 5.5', contextWindow: 1_000_000, ...opus }];
    expect(summarizeAgent(c.records, [], catalog, 0, [], new Date('2026-10-10T12:00:00Z')).session?.thinkingShare).toBeNull();
  });

  it('keeps no account email or ids from session context lines', () => {
    const c = new ClaudeCodeUsageCollector();
    c.addText([
      JSON.stringify({ type: 'session_context', session_context: { userEmail: 'person@example.com' }, sessionId: 's1' }),
      JSON.stringify({ type: 'session-owner', accountUuid: 'acct-123', organizationUuid: 'org-456', sessionId: 's1' }),
      assistant('m1', '2026-10-10T10:00:01Z', { input_tokens: 10, output_tokens: 5 }),
    ].join('\n'));
    const kept = JSON.stringify([c.records, c.turns, c.compactions]);
    expect(kept).not.toMatch(/person@example\.com|acct-123|org-456/);
  });

  it('splits 5-minute and 1-hour cache writes', () => {
    const c = new ClaudeCodeUsageCollector();
    c.addLine(assistant('m1', '2026-10-10T10:00:01Z', {
      input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 300,
      cache_creation: { ephemeral_5m_input_tokens: 100, ephemeral_1h_input_tokens: 200 },
    }));
    const [r] = c.records;
    expect([r.cacheWrite5mTokens, r.cacheWrite1hTokens]).toEqual([100, 200]);
    expect(recordCost(r, opus)).toBeCloseTo((100 * 5 + 200 * 8) / 1e6);
  });

  it('skips synthetic messages and malformed lines', () => {
    const c = new ClaudeCodeUsageCollector();
    c.addLine('{"type":"assistant","message":{"usage":');
    c.addLine(JSON.stringify({ type: 'assistant', message: { id: 'x', model: '<synthetic>', usage: { output_tokens: 1 } } }));
    expect(c.size).toBe(0);
  });

  it('prices the whole request at long-context rates above the threshold', () => {
    const c = new ClaudeCodeUsageCollector();
    c.addLine(assistant('m1', '2026-10-10T10:00:01Z', { input_tokens: 100_001, output_tokens: 1000 }));
    expect(recordCost(c.records[0], haiku)).toBeCloseTo((100_001 * 0.5 + 1000 * 2.5) / 1e6);
  });

  it('charges no cache write premium when the catalog lists none', () => {
    const gpt55 = { inputCostPerMTok: 5, outputCostPerMTok: 30, cachedInputCostPerMTok: 0.5, longContext: { threshold: 272_000, inputMultiplier: 2, outputMultiplier: 1.5 } };
    const r = {
      model: 'gpt-5.5', inputTokens: 100_000, outputTokens: 5_000, cacheReadTokens: 0,
      cacheWrite5mTokens: 200_000, cacheWrite1hTokens: 0,
    } as Parameters<typeof recordCost>[0];
    expect(recordCost(r, gpt55)).toBeCloseTo(3.225);
  });

  it('matches API ids, dated snapshots and catalog ids', () => {
    expect(modelKey('claude-haiku-4-5-20251001')).toBe(modelKey('claude-haiku-4.5'));
    expect(modelKey('claude-opus-5-5[1m]')).toBe(modelKey('claude-opus-5-5'));
    expect(modelKey('claude-opus-5')).not.toBe(modelKey('claude-opus-5-5'));
  });

  it('reports unpriced models instead of guessing', () => {
    const c = new ClaudeCodeUsageCollector();
    c.addLine(assistant('m1', '2026-10-10T10:00:01Z', { input_tokens: 10, output_tokens: 10 }));
    const t = summarizeUsage(c.records, () => undefined);
    expect(t.unpricedModels).toEqual(['claude-opus-5-5']);
    expect(t.cost).toBe(0);
  });
});

describe('Claude Code turns', () => {
  it('counts human prompts and ignores tool results, meta, subagents and interrupts', () => {
    expect(parseClaudeCodeTurn(user('u1', 't', { origin: { kind: 'human' }, message: { content: 'fix it' } }))).not.toBeNull();
    expect(parseClaudeCodeTurn(user('u2', 't', { origin: { kind: 'task-notification' }, message: { content: 'done' } }))).toBeNull();
    expect(parseClaudeCodeTurn(user('u3', 't', { message: { content: [{ type: 'tool_result', content: 'ok' }] } }))).toBeNull();
    expect(parseClaudeCodeTurn(user('u4', 't', { isMeta: true, message: { content: 'caveat' } }))).toBeNull();
    expect(parseClaudeCodeTurn(user('u5', 't', { isSidechain: true, message: { content: 'task' } }))).toBeNull();
    expect(parseClaudeCodeTurn(user('u6', 't', { message: { content: [{ type: 'text', text: '[Request interrupted by user]' }] } }))).toBeNull();
    expect(parseClaudeCodeTurn(user('u7', 't', { message: { content: [{ type: 'text', text: 'older client prompt' }] } }))).not.toBeNull();
  });

  it('assigns requests to turns and tracks context size from the last main-thread request', () => {
    const c = new ClaudeCodeUsageCollector();
    c.addText([
      user('u1', '2026-10-10T10:00:00Z', { origin: { kind: 'human' }, message: { content: 'a' } }),
      assistant('m1', '2026-10-10T10:00:01Z', { input_tokens: 5, cache_read_input_tokens: 1000, output_tokens: 10 }),
      assistant('m2', '2026-10-10T10:00:02Z', { input_tokens: 5, cache_read_input_tokens: 9000, output_tokens: 10 }, { isSidechain: true }),
      user('u2', '2026-10-10T10:01:00Z', { origin: { kind: 'human' }, message: { content: 'b' } }),
      assistant('m3', '2026-10-10T10:01:01Z', { input_tokens: 5, cache_read_input_tokens: 2000, output_tokens: 10 }),
    ].join('\n'));
    const stats = sessionTurnStats(c.turns, c.records, () => opus);
    expect(stats.map(s => [s.turn, s.requests, s.contextTokens])).toEqual([[1, 2, 1005], [2, 1, 2005]]);
    expect(cacheHitRate(summarizeUsage(c.records, () => opus))).toBeCloseTo(12000 / 12015);
  });
});

describe('ClaudeCodeUsageCollector.prune', () => {
  test('drops records older than the cutoff and keeps newer ones', () => {
    const c = new ClaudeCodeUsageCollector();
    c.addLine(assistant('old', '2026-11-01T00:00:00Z', { input_tokens: 10, output_tokens: 1 }));
    c.addLine(assistant('new', '2026-11-19T00:00:00Z', { input_tokens: 20, output_tokens: 2 }));
    c.prune(Date.parse('2026-11-13T00:00:00Z'));
    expect(c.records.map(r => r.id)).toEqual(['new']);
  });
});

describe('fast mode pricing', () => {
  const { recordCost } = require('../src/core/claudeCodeUsage.pure');
  const { findModel } = require('../src/core/modelProfiles');
  const record = { id: 'f', timestamp: '', sessionId: 's', cwd: '', entrypoint: 'cli', sidechain: false, inputTokens: 1_000_000, outputTokens: 100_000, cacheReadTokens: 0, cacheWrite5mTokens: 0, cacheWrite1hTokens: 0, fast: true };

  it('doubles the price on the models the catalog lists for fast mode', () => {
    for (const id of ['claude-fable-5-2', 'claude-mythos-5-2', 'claude-opus-5-5', 'claude-opus-5', 'claude-opus-4.8']) {
      const m = findModel(id);
      expect(recordCost({ ...record, model: id }, m)).toBeCloseTo(2 * (m.inputCostPerMTok + m.outputCostPerMTok / 10), 10);
    }
  });

  it('adds no premium on a model without fast mode', () => {
    const m = findModel('claude-sonnet-5-5');
    expect(m.fastMultiplier).toBeUndefined();
    expect(recordCost({ ...record, model: m.id }, m)).toBeCloseTo(2 + 1, 10);
  });
});
