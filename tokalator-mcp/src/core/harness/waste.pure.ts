// Copied from tokalator-extension-vs/src/core/harness/waste.pure.ts by scripts/sync.mjs. Do not edit.
import { harnessInventory } from './inventory.pure.js';
import { HarnessSession, TokenCounter, ToolUse, mcpKey, mcpServerOf } from './session.pure.js';

export type WasteRule = 'repeated-read' | 'large-result' | 'error-loop' | 'repeated-search' | 'unused-mcp-loaded';

export interface WasteFinding {
  rule: WasteRule;
  count: number;
  tokens: number;
  line: string;
  evidence: string[];
}

export const WASTE_LIMITS = { largeTokens: 10_000, largePersistedChars: 40_000, errorRun: 3, stubTokens: 50 };

const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const SEARCH_TOOLS = new Set(['Grep', 'Glob']);

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const pos = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined);

interface Range { from: number; to: number }

function readRange(input: Record<string, unknown>): Range {
  const from = pos(input.offset) ?? 1;
  const limit = pos(input.limit);
  return { from, to: limit === undefined ? Infinity : from + limit - 1 };
}

const overlaps = (a: Range, b: Range) => a.from <= b.to && b.from <= a.to;

function sortedKey(input: Record<string, unknown>): string {
  return JSON.stringify(Object.keys(input).sort().map(k => [k, input[k]]));
}

export function sessionWaste(s: HarnessSession, count: TokenCounter): WasteFinding[] {
  const out: WasteFinding[] = [];
  const tokensOf = (t: ToolUse) => s.toolResults.get(t.id)?.tokens ?? 0;
  const chains = [false, true].map(side => s.toolUses.filter(t => t.sidechain === side));

  const repeated: string[] = [];
  let repeatedTokens = 0;
  const searches: string[] = [];
  let searchTokens = 0;
  for (const uses of chains) {
    const reads = new Map<string, Range[]>();
    const seenSearch = new Set<string>();
    for (const t of uses) {
      const path = str(t.input.file_path) || str(t.input.notebook_path);
      if (EDIT_TOOLS.has(t.name) && path) reads.delete(path);
      if (t.name === 'Read' && path) {
        const range = readRange(t.input);
        const prior = reads.get(path) ?? [];
        if (prior.some(r => overlaps(r, range)) && tokensOf(t) > WASTE_LIMITS.stubTokens) {
          repeated.push(t.id);
          repeatedTokens += tokensOf(t);
        }
        reads.set(path, [...prior, range]);
      }
      if (SEARCH_TOOLS.has(t.name)) {
        const key = t.name + sortedKey(t.input);
        if (seenSearch.has(key)) { searches.push(t.id); searchTokens += tokensOf(t); }
        seenSearch.add(key);
      }
    }
  }
  if (repeated.length) out.push({ rule: 'repeated-read', count: repeated.length, tokens: repeatedTokens, line: 'Same file read again unchanged', evidence: repeated });
  if (searches.length) out.push({ rule: 'repeated-search', count: searches.length, tokens: searchTokens, line: 'Same search run more than once', evidence: searches });

  const large = s.toolUses.filter(t => {
    const r = s.toolResults.get(t.id);
    return r && (r.tokens >= WASTE_LIMITS.largeTokens || r.persistedSize >= WASTE_LIMITS.largePersistedChars);
  });
  if (large.length) out.push({ rule: 'large-result', count: large.length, tokens: large.reduce((n, t) => n + tokensOf(t), 0), line: 'Very large tool results', evidence: large.map(t => t.id) });

  const loops: string[][] = [];
  for (const uses of chains) {
    let run: string[] = [];
    const flush = () => { if (run.length >= WASTE_LIMITS.errorRun) loops.push(run); run = []; };
    for (const t of uses) {
      const r = s.toolResults.get(t.id);
      if (!r) continue;
      if (r.isError) run.push(t.id); else flush();
    }
    flush();
  }
  if (loops.length) {
    const ids = loops.flat();
    out.push({ rule: 'error-loop', count: loops.length, tokens: ids.reduce((n, id) => n + (s.toolResults.get(id)?.tokens ?? 0), 0), line: 'Tool calls failing in a row', evidence: ids });
  }

  const used = new Set([...s.mcpUses.keys(), ...Array.from(s.attributedMcp, mcpKey)]);
  for (const t of s.toolUses) { const v = mcpServerOf(t.name); if (v) used.add(v); }
  const idle = harnessInventory(s, count).components.filter(c => c.kind === 'mcp' && !used.has(c.name));
  if (idle.length) out.push({ rule: 'unused-mcp-loaded', count: idle.length, tokens: idle.reduce((n, c) => n + c.tokens, 0), line: 'MCP servers loaded but not used', evidence: idle.map(c => c.name) });

  return out.sort((a, b) => b.tokens - a.tokens);
}
