import { TokenizerService } from '../src/core/tokenizerService';

describe('TokenizerService', () => {
  const t = new TokenizerService();
  const text = 'const end = "<|endoftext|>"; // sentinel used by tokenizers';

  it('counts special-token text as plain text', () => {
    const heuristic = Math.ceil(text.length / 4);
    const withMarker = t.countTokens(text, 'anthropic');
    const withoutMarker = t.countTokens(text.replace('<|endoftext|>', ''), 'anthropic');
    expect(withMarker).toBeGreaterThan(withoutMarker);
    expect(withMarker).not.toBe(heuristic);
  });

  it('labels the Claude count as approximate', () => {
    expect(t.getTokenizerLabel('anthropic')).toMatch(/approximate/);
  });
});

describe('long unbroken runs', () => {
  const t = new TokenizerService();
  const ms = (f: () => void) => { const a = Date.now(); f(); return Date.now() - a; };

  it('counts 100K of one character in under a second', () => {
    t.countTokens('warm up', 'anthropic');
    let n = 0;
    expect(ms(() => { n = t.countTokens('x'.repeat(100_000), 'anthropic'); })).toBeLessThan(1000);
    expect(n).toBeGreaterThan(1000);
    expect(n).toBeLessThan(100_000);
  });

  it('counts text without spaces (CJK) in linear time', () => {
    const cjk = Array.from({ length: 6000 }, (_, i) => String.fromCharCode(0x4e00 + (i * 7919) % 5000)).join('');
    expect(ms(() => t.countTokens(cjk, 'anthropic'))).toBeLessThan(2000);
  });

  it('leaves the count of normal text exactly as the tokenizer gives it', () => {
    const { Tiktoken } = require('js-tiktoken/lite');
    const claude = new Tiktoken(require('@anthropic-ai/tokenizer/claude.json'));
    const code = 'export function add(a: number, b: number): number {\n  return a + b; // sum\n}\n'.repeat(400) + 'x'.repeat(256) + ' ' + '='.repeat(200);
    expect(t.countTokens(code, 'anthropic')).toBe(claude.encode(code.normalize('NFKC'), [], []).length);
  });
});
