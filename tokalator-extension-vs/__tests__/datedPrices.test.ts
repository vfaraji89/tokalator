import { nextPriceChange, priceAt, recordCost, summarizeUsage, type ClaudeCodeUsageRecord, type PricedModel } from '../src/core/claudeCodeUsage.pure';
import { emptyStore, ratesByKey, storeRows } from '../src/core/trends/rollup.pure';
import { updateStore } from '../src/core/trends/update.pure';
import { learn, emptyState } from '../src/core/advisor/learn.pure';
import { priceTokens } from '../src/core/advisor/recommend.pure';
import type { TurnFeatures } from '../src/core/advisor/features.pure';

const model: PricedModel & { id: string } = {
  id: 'm', inputCostPerMTok: 2, outputCostPerMTok: 10, cachedInputCostPerMTok: 0.1,
  longContext: { threshold: 200_000, inputMultiplier: 2, outputMultiplier: 1.5 },
  priceChanges: [
    { effectiveFrom: '2027-01-01', input: 1.5, output: 7.5, cacheRead: 0.15, longContext: null, source: 'https://example.test/b' },
    { effectiveFrom: '2026-12-01', input: 4, output: 20, cacheRead: 0.2, source: 'https://example.test/a' },
  ],
};

const rec = (timestamp: string, o: Partial<ClaudeCodeUsageRecord> = {}): ClaudeCodeUsageRecord => ({
  id: timestamp, timestamp, sessionId: 's', cwd: '/w', model: 'm', entrypoint: 'cli', sidechain: false, fast: false,
  inputTokens: 100_000, outputTokens: 10_000, cacheReadTokens: 0, cacheWrite5mTokens: 0, cacheWrite1hTokens: 0, ...o,
});

describe('priceAt', () => {
  it('uses the base price before the first change and each change from 00:00 UTC on its date', () => {
    expect(recordCost(rec(''), priceAt(model, '2026-11-30T23:59:59.999Z'))).toBeCloseTo(0.2 + 0.1, 12);
    expect(recordCost(rec(''), priceAt(model, '2026-12-01T00:00:00Z'))).toBeCloseTo(0.4 + 0.2, 12);
    expect(recordCost(rec(''), priceAt(model, '2026-12-31T23:59:59Z'))).toBeCloseTo(0.4 + 0.2, 12);
    expect(recordCost(rec(''), priceAt(model, '2027-01-01T00:00:00Z'))).toBeCloseTo(0.15 + 0.075, 12);
  });

  it('keeps long-context pricing until a change removes it', () => {
    const long = rec('', { inputTokens: 250_000, outputTokens: 2000 });
    expect(recordCost(long, priceAt(model, '2026-11-01T00:00:00Z'))).toBeCloseTo(0.25 * 2 * 2 + 0.002 * 10 * 1.5, 12);
    expect(recordCost(long, priceAt(model, '2026-12-02T00:00:00Z'))).toBeCloseTo(0.25 * 4 * 2 + 0.002 * 20 * 1.5, 12);
    expect(recordCost(long, priceAt(model, '2027-01-02T00:00:00Z'))).toBeCloseTo(0.25 * 1.5 + 0.002 * 7.5, 12);
  });

  it('resolves from the base again when given an already resolved entry', () => {
    const later = priceAt(model, '2027-03-01T00:00:00Z');
    expect(later.inputCostPerMTok).toBe(1.5);
    expect(priceAt(later, '2026-10-01T00:00:00Z')).toMatchObject({ inputCostPerMTok: 2, outputCostPerMTok: 10, cachedInputCostPerMTok: 0.1 });
  });

  it('leaves models without changes untouched and reads a bad time as now', () => {
    const plain = { inputCostPerMTok: 1, outputCostPerMTok: 2 };
    expect(priceAt(plain, '2030-01-01')).toBe(plain);
    expect(priceAt(model, 'not a date').inputCostPerMTok).toBe(priceAt(model, Date.now()).inputCostPerMTok);
  });

  it('names the next change', () => {
    expect(nextPriceChange(model, '2026-11-20T00:00:00Z')?.effectiveFrom).toBe('2026-12-01');
    expect(nextPriceChange(model, '2026-12-05T00:00:00Z')?.effectiveFrom).toBe('2027-01-01');
    expect(nextPriceChange(model, '2027-01-05T00:00:00Z')).toBeUndefined();
  });
});

describe('dated costs in usage summaries, rollups and the advisor', () => {
  const ratesFor = (_m: string, at?: string) => priceAt(model, at);

  it('summarizeUsage prices each request at its own time', () => {
    const t = summarizeUsage([rec('2026-11-30T12:00:00Z'), rec('2026-12-01T12:00:00Z'), rec('2027-01-01T12:00:00Z')], ratesFor);
    expect(t.cost).toBeCloseTo(0.3 + 0.6 + 0.225, 12);
  });

  it('trends rollups price requests across a change date', async () => {
    const line = (id: string, ts: string) => JSON.stringify({ type: 'assistant', sessionId: 's', timestamp: ts, cwd: '/w', message: { id, model: 'm', usage: { input_tokens: 100_000, output_tokens: 10_000 } } });
    const store = emptyStore();
    await updateStore(store, [{ key: 'a', agent: 'claude-code', sig: '1', order: 1, files: [{ path: 'a', sidechain: false }] }], {
      async lines(_p, onLine) { [line('x', '2026-11-30T12:00:00Z'), line('y', '2026-12-01T12:00:00Z')].forEach(onLine); },
    }, { rates: ratesByKey([{ ...model, id: 'm' }]), projectOf: c => c, now: new Date('2026-12-02T00:00:00Z') });
    expect(storeRows(store).map(r => r.cost)).toEqual([expect.closeTo(0.3, 9), expect.closeTo(0.6, 9)]);
  });

  it('prices 1-hour cache writes the same per turn as in the total', async () => {
    const lines = [
      { type: 'user', sessionId: 's', timestamp: '2026-12-01T12:00:00Z', cwd: '/w', origin: { kind: 'human' }, message: { role: 'user', content: 'go' } },
      { type: 'assistant', sessionId: 's', timestamp: '2026-12-01T12:00:05Z', cwd: '/w', message: { id: 'x', model: 'm', usage: { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 300_000, cache_creation: { ephemeral_5m_input_tokens: 100_000, ephemeral_1h_input_tokens: 200_000 } } } },
    ].map(l => JSON.stringify(l));
    const rate = { id: 'm', inputCostPerMTok: 4, outputCostPerMTok: 20, cachedInputCostPerMTok: 0.2, cacheWriteCostPerMTok: 5 };
    const store = emptyStore();
    await updateStore(store, [{ key: 'a', agent: 'claude-code', sig: '1', order: 1, files: [{ path: 'a', sidechain: false }] }], {
      async lines(_p, onLine) { lines.forEach(onLine); },
    }, { rates: ratesByKey([rate]), projectOf: c => c, now: new Date('2026-12-02T00:00:00Z') });
    const [row] = storeRows(store);
    expect(row.cost).toBeCloseTo(2.1, 9);
    expect(Object.values(row.classes).reduce((n, c) => n + c.cost, 0)).toBeCloseTo(2.1, 9);
    expect(priceTokens({ ...rate, label: 'm' }, { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 300_000, cacheWrite1hTokens: 200_000 })).toBeCloseTo(2.1, 9);
  });

  it('the advisor prices each turn at its start', () => {
    const turn = (start: number): TurnFeatures => ({
      sessionId: `s${start}`, start, end: start + 1000, model: 'm', tokens: { inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
      thinkingTokens: 0, requests: 1, tools: { edit: 0, read: 1, search: 0, bash: 0, agent: 0, other: 0, total: 1 }, editChars: 0, toolErrors: 0,
      maxErrorStreak: 0, planMode: false, interrupted: false, retried: false, subagentModels: [], promptKey: 'k',
    });
    const price = (_m: string, t: { inputTokens: number }, at: number) => priceAt(model, at).inputCostPerMTok * t.inputTokens / 1e6;
    const state = learn(emptyState(), [turn(Date.parse('2026-11-30T12:00:00Z')), turn(Date.parse('2026-12-01T12:00:00Z'))], price, Date.parse('2027-02-01T00:00:00Z'));
    expect(Object.values(state.classes.lookup!)[0].costUsd).toBeCloseTo(2 + 4, 12);
  });
});
