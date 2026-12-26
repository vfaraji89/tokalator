import { ClaudeCodeUsageCollector } from '../src/core/claudeCodeUsage.pure';
import { summarizeAgent } from '../src/core/agents/summary.pure';
import { MODEL_PROFILES, findModel } from '../src/core/modelProfiles';
import { statusRows, statusText } from '../src/core/statusBar.pure';

// Expected costs are worked out by hand from models.json, in dollars.
const now = new Date();
const iso = (minsAgo: number) => new Date(now.getTime() - minsAgo * 60_000).toISOString();
const cutoff = now.getTime() - 7 * 86_400_000;

const CLAUDE = [
  { model: 'claude-opus-5-5', usage: { input_tokens: 1000, output_tokens: 500, cache_read_input_tokens: 100000, cache_creation_input_tokens: 2000 }, cost: 0.044 },
  { model: 'claude-sonnet-5-5', usage: { input_tokens: 2000, output_tokens: 1000, cache_read_input_tokens: 50000, cache_creation_input_tokens: 4000, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 4000 } }, cost: 0.035 },
  { model: 'claude-haiku-5-5', usage: { input_tokens: 1000, output_tokens: 2000, cache_read_input_tokens: 150000 }, cost: 0.013 },
  { model: 'claude-zeta-9', usage: { input_tokens: 500, output_tokens: 500 }, cost: 0 },
  { model: 'claude-opus-4-7[1m]', usage: { input_tokens: 3000, output_tokens: 100 }, cost: 0.0175 },
];

function claudeSummary() {
  const c = new ClaudeCodeUsageCollector();
  CLAUDE.forEach((r, i) => {
    const base = { sessionId: 's', cwd: '/w', entrypoint: 'cli', isSidechain: false };
    c.addLine(JSON.stringify({ ...base, type: 'user', uuid: `u${i}`, timestamp: iso(50 - i * 10), origin: { kind: 'human' }, message: { role: 'user', content: 'p' } }));
    c.addLine(JSON.stringify({ ...base, type: 'assistant', uuid: `a${i}`, timestamp: iso(49 - i * 10), message: { id: `m${i}`, model: r.model, usage: r.usage } }));
  });
  return summarizeAgent(c.records, c.turns, MODEL_PROFILES, cutoff, [], now);
}

describe('model switches mid-session', () => {
  it('Claude Code: each turn is priced at its own model, and the session follows the last model', () => {
    const s = claudeSummary().session!;
    s.turns.forEach((t, i) => expect(t.cost).toBeCloseTo(CLAUDE[i].cost, 10));
    expect(s.cost).toBeCloseTo(0.1095, 10);
    expect(s.unpricedModels).toEqual(['claude-zeta-9']);
    expect(s.modelId).toBe('claude-opus-4.7');
    expect(s.model).toBe('Claude Opus 4.7');
    expect(s.contextWindow).toBe(1_000_000);
    expect(s.contextTokens).toBe(3000);
  });

  it('status bar shows the last model, its window and fill', () => {
    const s = claudeSummary().session!;
    const input = { session: s, modelLabel: s.model, rates: findModel(s.modelId!)!, tools: null, effort: 'low', estimate: { tokens: 0, window: 0 } };
    expect(statusText(input)).toBe('$(tokalator-mark) 3K/1M · 0%');
    expect(statusRows(input)).toContainEqual(['Model', 'Claude Opus 4.7 · low']);
  });

  // Cache reads were 100K on Opus 5.5 (saves 3.80/MTok), 50K on Sonnet 5.5 (1.90) and 150K on Haiku 5.5 long context (0.45): $0.54.
  it('status bar cache savings use each request\'s own model', () => {
    const s = claudeSummary().session!;
    const rows = statusRows({ session: s, modelLabel: s.model, rates: findModel(s.modelId!)!, tools: null, effort: null, estimate: { tokens: 0, window: 0 } });
    expect(rows).toContainEqual(['Cache savings, session', '$0.54']);
  });

  it('a [1m] suffix gives a 200K catalog model the 1M window at the catalog price', () => {
    const base = findModel('claude-sonnet-4-5')!;
    const long = findModel('claude-sonnet-4-5[1m]')!;
    expect(base.contextWindow).toBe(200_000);
    expect(long).toEqual({ ...base, contextWindow: 1_000_000 });
    expect(long.longContext).toBeUndefined();
    expect(findModel('claude-zeta-9[1m]')).toBeUndefined();
  });

  it('a session whose last model carries [1m] is sized at 1M', () => {
    const c = new ClaudeCodeUsageCollector();
    c.addLine(JSON.stringify({ sessionId: 's', cwd: '/w', type: 'assistant', uuid: 'a', timestamp: iso(1), message: { id: 'm', model: 'claude-sonnet-4-5[1m]', usage: { input_tokens: 300000, output_tokens: 10 } } }));
    const s = summarizeAgent(c.records, c.turns, MODEL_PROFILES, cutoff, [], now).session!;
    expect(s.contextWindow).toBe(1_000_000);
    expect(s.cost).toBeCloseTo(0.90015, 10);
  });
});
