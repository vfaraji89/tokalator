import * as vscode from 'vscode';
import { TabInfo, BudgetBreakdown } from './types';
import { TokenizerService } from './tokenizerService';

/**
 * Estimates token counts for files and tracks total context budget usage.
 *
 * Uses model-specific tokenizers via TokenizerService:
 *  - Anthropic: Claude tokenizer (approximate for current models)
 *  - Google/other: heuristic (~1 token per 4 chars)
 */
export const LARGE_CHARS = 100_000;
export const HUGE_CHARS = 1_000_000;
export const LARGE_SETTLE_MS = 1_500;
const SAMPLE_CHARS = 32_768;
const SAMPLES = 4;

export class TokenBudgetEstimator {

  private cache = new Map<string, { tokens: number; version: number; provider: string; sampled: boolean }>();
  private changedAt = new Map<string, { version: number; at: number }>();
  private due: number | undefined;

  constructor(private readonly tokenizer: TokenizerService, private readonly now: () => number = Date.now) {}

  /** When a deferred count of a large, still-changing document becomes due, so the caller can refresh then. */
  nextDue(): number | undefined {
    return this.due;
  }

  private sampledCount(text: string): number {
    const step = Math.floor((text.length - SAMPLE_CHARS) / (SAMPLES - 1));
    let tokens = 0;
    for (let i = 0; i < SAMPLES; i++) tokens += this.tokenizer.countTokens(text.slice(i * step, i * step + SAMPLE_CHARS), this.provider);
    return Math.round((tokens / (SAMPLES * SAMPLE_CHARS)) * text.length);
  }

  /**
   * Set which provider's tokenizer to use for counting.
   */
  private provider: string = 'anthropic';

  setProvider(provider: string): void {
    // If provider changed, invalidate cache (different tokenizer = different counts)
    if (provider !== this.provider) {
      this.cache.clear();
      this.provider = provider;
    }
  }

  /**
   * Estimate tokens for a single document using the real tokenizer.
   */
  async estimateFileTokens(doc: vscode.TextDocument): Promise<number> {
    return (await this.estimateDocument(doc)).tokens;
  }

  /** Token count for a document; large documents wait until edits settle, huge ones are sampled and marked as such. */
  async estimateDocument(doc: vscode.TextDocument): Promise<{ tokens: number; sampled: boolean }> {
    const key = doc.uri.toString();
    const cached = this.cache.get(key);
    if (cached && cached.version === doc.version && cached.provider === this.provider) return cached;

    const now = this.now();
    const seen = this.changedAt.get(key);
    const at = seen && seen.version === doc.version ? seen.at : now;
    this.changedAt.set(key, { version: doc.version, at });

    const text = doc.getText();
    if (cached && cached.provider === this.provider && text.length > LARGE_CHARS && now - at < LARGE_SETTLE_MS) {
      const ready = at + LARGE_SETTLE_MS;
      this.due = this.due === undefined ? ready : Math.min(this.due, ready);
      return cached;
    }

    const sampled = text.length > HUGE_CHARS;
    const entry = { tokens: sampled ? this.sampledCount(text) : this.tokenizer.countTokens(text, this.provider), version: doc.version, provider: this.provider, sampled };
    this.cache.set(key, entry);
    return entry;
  }

  /**
   * Estimate tokens for all tabs.
   */
  async estimateAllTabs(tabs: TabInfo[]): Promise<TabInfo[]> {
    const results: TabInfo[] = [];
    this.due = undefined;

    for (const tab of tabs) {
      try {
        const openDoc = vscode.workspace.textDocuments.find(
          d => d.uri.toString() === tab.uri.toString()
        );
        if (openDoc) {
          const { tokens, sampled } = await this.estimateDocument(openDoc);
          results.push({ ...tab, estimatedTokens: tokens, ...(sampled ? { tokensSampled: true } : {}) });
        } else {
          const cached = this.cache.get(tab.uri.toString());
          results.push({ ...tab, estimatedTokens: cached?.tokens ?? 0, ...(cached?.sampled ? { tokensSampled: true } : {}) });
        }
      } catch {
        results.push({ ...tab, estimatedTokens: 0 });
      }
    }

    return results;
  }

  /**
   * Estimate overhead tokens for non-file context (system prompt, instructions).
   */
  estimateOverhead(instructionFiles: number): number {
    const systemPrompt = 2000;              // ~2K tokens for a chat system prompt
    const instructionsCost = instructionFiles * 500;  // ~500 tokens per instruction file
    const outputReservation = 4000;          // tokens reserved for response

    return systemPrompt + instructionsCost + outputReservation;
  }

  /**
   * Compute total budget usage.
   */
  computeBudget(
    tabs: TabInfo[],
    instructionFiles: number,
    windowCapacity: number
  ): { used: number; capacity: number; percent: number; breakdown: BudgetBreakdown } {
    const fileTokens = tabs.reduce((sum, t) => sum + t.estimatedTokens, 0);
    const overhead = this.estimateOverhead(instructionFiles);
    const used = fileTokens + overhead;

    return {
      used,
      capacity: windowCapacity,
      percent: windowCapacity > 0 ? Math.min((used / windowCapacity) * 100, 100) : 0,
      breakdown: {
        files: fileTokens,
        systemPrompt: 2000,
        instructions: instructionFiles * 500,
        outputReservation: 4000,
      },
    };
  }

  /**
   * Clear the entire cache.
   */
  clearCache(): void {
    this.cache.clear();
  }

  /**
   * Clear cache for a specific URI (when document closes).
   */
  clearCacheFor(uri: string): void {
    this.cache.delete(uri);
    this.changedAt.delete(uri);
  }
}

// BudgetBreakdown is defined in types.ts
