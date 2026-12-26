import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TokenizerService } from '../build/core/tokenizerService.js';

test('100K of one character is counted in under a second', () => {
  const t = new TokenizerService();
  t.countTokens('warm up');
  const start = Date.now();
  const n = t.countTokens('x'.repeat(100_000));
  assert.ok(Date.now() - start < 1000, `${Date.now() - start} ms`);
  assert.ok(n > 1000 && n < 100_000, String(n));
});

test('normal text keeps its exact count', () => {
  const t = new TokenizerService();
  assert.equal(t.countTokens('The quick brown fox jumps over the lazy dog.'), 10);
});
