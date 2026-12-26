/**
 * Claude token counts from the published Claude 2 BPE ranks (@anthropic-ai/tokenizer). Approximate for
 * current models, which count the same text as roughly 1.0 to 1.35 times as many tokens. Any other
 * model gets an estimate of 4 characters per token.
 */

import { Tiktoken } from 'js-tiktoken/lite';

export type TokenizerType = 'claude-bpe' | 'heuristic';

const LONG_RUN = /\p{L}{257,}|\p{N}{257,}|[^\s\p{L}\p{N}]{257,}|\s{257,}/gu;
const CHUNK = 32;

/** js-tiktoken merges one unbroken run in quadratic time, so a run over 256 characters is counted in 32-character chunks. Text without such a run is encoded whole. */
export function countEncoded(text: string, encode: (s: string) => number): number {
  LONG_RUN.lastIndex = 0;
  const memo = new Map<string, number>();
  let total = 0;
  let at = 0;
  for (let m = LONG_RUN.exec(text); m; m = LONG_RUN.exec(text)) {
    if (m.index > at) total += encode(text.slice(at, m.index));
    const run = m[0];
    for (let i = 0; i < run.length;) {
      let end = Math.min(run.length, i + CHUNK);
      const last = run.charCodeAt(end - 1);
      if (end < run.length && last >= 0xd800 && last <= 0xdbff) end++;
      const part = run.slice(i, end);
      let n = memo.get(part);
      if (n === undefined) {
        n = encode(part);
        memo.set(part, n);
      }
      total += n;
      i = end;
    }
    at = m.index + run.length;
  }
  if (at === 0) return encode(text);
  return at < text.length ? total + encode(text.slice(at)) : total;
}

export class TokenizerService {

  private claudeTokenizer: Tiktoken | null = null;

  /**
   * Get the tokenizer type used for a given provider.
   */
  getTokenizerType(provider: string): TokenizerType {
    switch (provider) {
      case 'anthropic': return 'claude-bpe';
      default: return 'heuristic';
    }
  }

  /**
   * Human-readable label for the tokenizer in use.
   */
  getTokenizerLabel(provider: string): string {
    switch (provider) {
      case 'anthropic': return 'Claude tokenizer (approximate)';
      default: return 'Estimate (~4 chars/token)';
    }
  }

  /**
   * Count tokens in text using the real tokenizer for the given provider.
   * Falls back to heuristic if the tokenizer fails to load.
   */
  countTokens(text: string, provider: string): number {
    try {
      switch (provider) {
        case 'anthropic': return this.countClaude(text);
        default: return this.heuristic(text);
      }
    } catch {
      return this.heuristic(text);
    }
  }

  /**
   * Estimate tokens from raw byte size (for workspace scanning without reading files).
   * Uses provider-specific bytes-per-token ratios measured on code corpora.
   */
  estimateFromBytes(bytes: number, provider: string): number {
    switch (provider) {
      case 'anthropic': return Math.ceil(bytes / 3.7);
      default: return Math.ceil(bytes / 4);
    }
  }

  // --- Anthropic: Claude BPE tokenizer ---

  private countClaude(text: string): number {
    if (!this.claudeTokenizer) {
      // Lazy-load Claude BPE ranks (696 KB JSON) on first use
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const ranks = require('@anthropic-ai/tokenizer/claude.json');
      this.claudeTokenizer = new Tiktoken(ranks);
    }
    const tokenizer = this.claudeTokenizer;
    return countEncoded(text.normalize('NFKC'), s => tokenizer.encode(s, [], []).length);
  }

  // --- Fallback ---

  private heuristic(text: string): number {
    return Math.ceil(text.length / 4);
  }

  /**
   * Release tokenizer memory.
   */
  dispose(): void {
    this.claudeTokenizer = null;
  }
}
