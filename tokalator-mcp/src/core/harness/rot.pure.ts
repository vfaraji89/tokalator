// Copied from tokalator-extension-vs/src/core/harness/rot.pure.ts by scripts/sync.mjs. Do not edit.
import { parseClaudeCodeCompaction, parseClaudeCodeLine, parseClaudeCodeTurn, recordCost, type ClaudeCodeUsageRecord, type UsageRates } from '../claudeCodeUsage.pure.js';

export const ROT_WATCH = 35;
export const ROT_ACT = 50;
const TURNS = 10;
const RESULTS = 20;
const CALLS = 10;
const REVERT = /\bgit\s+(?:-C\s+\S+\s+)?(?:revert|reset\s+--hard|restore|checkout\s+--\s)/;

export interface RotScore {
  score: number;
  level: 'fresh' | 'watch' | 'act';
  fill: number;
  turnsSinceCompact: number;
  rereads: number;
  errorRate: number;
  reverts: number;
  callGrowth: number | null;
}

interface SessionEvents {
  turn: number;
  compactTurn: number;
  reads: Set<string>;
  rereads: number[];
  reverts: number[];
  errors: Map<string, boolean>;
  calls: Map<string, ClaudeCodeUsageRecord>;
  tools: Set<string>;
}

const clamp = (x: number) => Math.min(1, Math.max(0, x));
const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** Per-session signals that the context is wearing out, from the main thread of Claude Code transcripts. */
export class RotCollector {
  private readonly sessions = new Map<string, SessionEvents>();

  addLine(line: string): void {
    const kind = line.includes('"compact_boundary"') || line.includes('"tool_use"') || line.includes('"tool_result"') || line.includes('"usage"') || line.includes('"user"');
    if (!kind) return;
    const compaction = parseClaudeCodeCompaction(line);
    if (compaction) {
      const s = this.of(compaction.sessionId);
      s.compactTurn = s.turn;
      s.reads.clear();
      return;
    }
    const turn = parseClaudeCodeTurn(line);
    if (turn) { this.of(turn.sessionId).turn++; return; }
    const record = parseClaudeCodeLine(line);
    if (record && !record.sidechain) {
      const calls = this.of(record.sessionId).calls;
      const prev = calls.get(record.id);
      if (!prev || record.outputTokens > prev.outputTokens) calls.set(record.id, record);
    }
    if (line.includes('"tool_use"') || line.includes('"tool_result"')) this.tools(line);
  }

  private of(id: string): SessionEvents {
    let s = this.sessions.get(id);
    if (!s) { s = { turn: 0, compactTurn: 0, reads: new Set(), rereads: [], reverts: [], errors: new Map(), calls: new Map(), tools: new Set() }; this.sessions.set(id, s); }
    return s;
  }

  private tools(line: string): void {
    let j: any;
    try { j = JSON.parse(line); } catch { return; }
    if (j?.isSidechain === true || typeof j?.sessionId !== 'string' || !Array.isArray(j.message?.content)) return;
    const s = this.of(j.sessionId);
    for (const b of j.message.content) {
      if (b?.type === 'tool_result' && typeof b.tool_use_id === 'string') s.errors.set(b.tool_use_id, b.is_error === true);
      if (b?.type !== 'tool_use' || typeof b.id !== 'string' || s.tools.has(b.id)) continue;
      s.tools.add(b.id);
      const input = b.input ?? {};
      if (b.name === 'Read') {
        const key = JSON.stringify([input.file_path, input.offset, input.limit]);
        if (s.reads.has(key)) s.rereads.push(s.turn); else s.reads.add(key);
      } else if (typeof input.file_path === 'string') {
        for (const key of s.reads) if (JSON.parse(key)[0] === input.file_path) s.reads.delete(key);
      }
      if (b.name === 'Bash' && typeof input.command === 'string' && REVERT.test(input.command)) s.reverts.push(s.turn);
    }
  }

  /** 0 to 100 for one session at the given context fill. Null when the session has not been read. */
  score(sessionId: string, fill: number, rates: (model: string, at?: string) => UsageRates | undefined): RotScore | null {
    const s = this.sessions.get(sessionId);
    if (!s) return null;
    const recent = (turns: number[]) => turns.filter(t => t > s.turn - TURNS).length;
    const results = [...s.errors.values()];
    const rate = (list: boolean[]) => (list.length ? list.filter(Boolean).length / list.length : 0);
    const last = rate(results.slice(-RESULTS));
    const costs = [...s.calls.values()].map(r => { const p = rates(r.model, r.timestamp); return p ? recordCost(r, p) : null; }).filter((c): c is number => c !== null && c > 0);
    const callGrowth = costs.length >= CALLS * 2 ? median(costs.slice(-CALLS)) / median(costs.slice(0, CALLS)) : null;
    const turnsSinceCompact = s.turn - s.compactTurn;
    const rereads = recent(s.rereads);
    const reverts = recent(s.reverts);
    const score = Math.round(
      35 * clamp((fill - 0.4) / 0.4) +
      15 * clamp((turnsSinceCompact - 20) / 60) +
      15 * clamp(rereads / 5) +
      15 * (results.length >= RESULTS ? clamp((last - rate(results)) / 0.25) : 0) +
      10 * clamp(reverts / 2) +
      10 * clamp(((callGrowth ?? 1) - 2) / 6));
    return { score, level: score >= ROT_ACT ? 'act' : score >= ROT_WATCH ? 'watch' : 'fresh', fill, turnsSinceCompact, rereads, errorRate: last, reverts, callGrowth };
  }
}
