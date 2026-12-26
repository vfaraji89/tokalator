import { TokenBudgetEstimator, LARGE_SETTLE_MS } from '../src/core/tokenBudgetEstimator';

const doc = (text: string, version: number) => ({ uri: { toString: () => 'file:///a.ts' }, version, getText: () => text }) as any;

function setup() {
  let now = 1_000_000;
  const counts: number[] = [];
  const tokenizer = { countTokens: (t: string) => { counts.push(t.length); return Math.ceil(t.length / 4); } } as any;
  const est = new TokenBudgetEstimator(tokenizer, () => now);
  return { est, counts, tick: (ms: number) => { now += ms; } };
}

describe('TokenBudgetEstimator', () => {
  test('reuses the count for an unchanged document', async () => {
    const { est, counts } = setup();
    await est.estimateDocument(doc('x'.repeat(500), 1));
    await est.estimateDocument(doc('x'.repeat(500), 1));
    expect(counts).toHaveLength(1);
  });

  test('a large document is recounted only after edits settle', async () => {
    const { est, counts, tick } = setup();
    const big = 'y'.repeat(200_000);
    await est.estimateDocument(doc(big, 1));
    expect(counts).toHaveLength(1);
    const during = await est.estimateDocument(doc(big + 'z', 2));
    expect(counts).toHaveLength(1);
    expect(during.tokens).toBe(50_000);
    expect(est.nextDue()).toBeDefined();
    tick(LARGE_SETTLE_MS);
    const after = await est.estimateDocument(doc(big + 'z', 2));
    expect(counts).toHaveLength(2);
    expect(after.tokens).toBe(50_001);
  });

  test('a small document is recounted on every version', async () => {
    const { est, counts } = setup();
    await est.estimateDocument(doc('a'.repeat(1000), 1));
    await est.estimateDocument(doc('a'.repeat(1001), 2));
    expect(counts).toHaveLength(2);
  });

  test('a document over 1 MB is sampled and marked', async () => {
    const { est, counts } = setup();
    const r = await est.estimateDocument(doc('w'.repeat(2_000_000), 1));
    expect(r.sampled).toBe(true);
    expect(counts.reduce((a, b) => a + b, 0)).toBeLessThan(200_000);
    expect(r.tokens).toBe(500_000);
  });
});
