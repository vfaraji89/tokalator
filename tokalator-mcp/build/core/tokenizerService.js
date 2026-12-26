/**
 * Token counting with the published Claude 2 BPE ranks: approximate for current Claude models.
 *
 * Claude (Anthropic): Claude-specific BPE ranks via @anthropic-ai/tokenizer
 * Fallback: heuristic (~1 token per 4 chars)
 *
 * Uses createRequire for lazy JSON loading (compatible with ESM).
 */
import { createRequire } from 'module';
import { Tiktoken } from 'js-tiktoken/lite';
const require = createRequire(import.meta.url);
const LONG_RUN = /\p{L}{257,}|\p{N}{257,}|[^\s\p{L}\p{N}]{257,}|\s{257,}/gu;
const CHUNK = 32;
/** js-tiktoken merges one unbroken run in quadratic time, so a run over 256 characters is counted in 32-character chunks. Text without such a run is encoded whole. */
export function countEncoded(text, encode) {
    LONG_RUN.lastIndex = 0;
    const memo = new Map();
    let total = 0;
    let at = 0;
    for (let m = LONG_RUN.exec(text); m; m = LONG_RUN.exec(text)) {
        if (m.index > at)
            total += encode(text.slice(at, m.index));
        const run = m[0];
        for (let i = 0; i < run.length;) {
            let end = Math.min(run.length, i + CHUNK);
            const last = run.charCodeAt(end - 1);
            if (end < run.length && last >= 0xd800 && last <= 0xdbff)
                end++;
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
    if (at === 0)
        return encode(text);
    return at < text.length ? total + encode(text.slice(at)) : total;
}
export class TokenizerService {
    claudeTokenizer = null;
    getTokenizerType() {
        return 'claude-bpe';
    }
    getTokenizerLabel() {
        return 'Claude tokenizer (approximate)';
    }
    /**
     * Count tokens in text with the approximate Claude tokenizer.
     * Falls back to heuristic if the tokenizer fails to load.
     */
    countTokens(text) {
        try {
            return this.countClaude(text);
        }
        catch {
            return this.heuristic(text);
        }
    }
    /**
     * Estimate tokens from raw byte size.
     * Useful for workspace scanning without reading file contents.
     */
    estimateFromBytes(bytes) {
        return Math.ceil(bytes / 3.7);
    }
    countClaude(text) {
        if (!this.claudeTokenizer) {
            // Lazy-load Claude BPE ranks (696 KB JSON) on first use
            const ranks = require('@anthropic-ai/tokenizer/claude.json');
            this.claudeTokenizer = new Tiktoken(ranks);
        }
        const tokenizer = this.claudeTokenizer;
        return countEncoded(text.normalize('NFKC'), s => tokenizer.encode(s, [], []).length);
    }
    heuristic(text) {
        return Math.ceil(text.length / 4);
    }
    dispose() {
        this.claudeTokenizer = null;
    }
}
