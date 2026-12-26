// Copied from tokalator-extension-vs/src/core/agents/sessionList.pure.ts by scripts/sync.mjs. Do not edit.
import { modelKey, priceAt, projectName, windowFor, type ClaudeCodeTurn, type ClaudeCodeUsageRecord } from '../claudeCodeUsage.pure.js';
import type { CatalogEntry } from './summary.pure.js';

export const NOTE_TOKENS = 2_000;
const HOUR_MS = 3_600_000;
const FIVE_MIN_MS = 300_000;

export interface SessionRow {
  sessionId: string;
  project: string;
  cwd: string;
  model: string;
  effort: string | null;
  contextTokens: number;
  contextWindow: number;
  turns: number;
  lastAt: string;
  cacheExpiresAt: number;
  /** Cost to write the whole context to the cache again, once it has expired. Null without a price. */
  resumeCost: number | null;
  /** Estimate for a new session: the first request's context plus a handoff note. */
  freshCost: number | null;
}

const contextOf = (r: ClaudeCodeUsageRecord) => r.inputTokens + r.cacheReadTokens + r.cacheWrite5mTokens + r.cacheWrite1hTokens;

/** Claude Code sessions, newest first, with the cache state and what resuming costs against starting fresh. */
export function sessionList(records: ClaudeCodeUsageRecord[], turns: ClaudeCodeTurn[], catalog: CatalogEntry[], limit = 8): SessionRow[] {
  const byKey = new Map(catalog.map(m => [modelKey(m.id), m] as const));
  const bySession = new Map<string, ClaudeCodeUsageRecord[]>();
  for (const r of records) {
    if (r.sidechain || !r.sessionId) continue;
    const list = bySession.get(r.sessionId);
    if (list) list.push(r); else bySession.set(r.sessionId, [r]);
  }
  const turnCount = new Map<string, number>();
  for (const t of turns) turnCount.set(t.sessionId, (turnCount.get(t.sessionId) ?? 0) + 1);

  return [...bySession].map(([sessionId, list]): SessionRow => {
    const sorted = list.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    const last = sorted[sorted.length - 1];
    const profile = byKey.get(modelKey(last.model));
    const write = sorted.filter(r => r.cacheWrite1hTokens + r.cacheWrite5mTokens > 0).pop();
    const hour = !!write && write.cacheWrite1hTokens >= write.cacheWrite5mTokens;
    const rates = profile && priceAt(profile, last.timestamp);
    const rate = rates && (hour ? rates.inputCostPerMTok * 2 : rates.cacheWriteCostPerMTok ?? rates.inputCostPerMTok) / 1e6;
    const contextTokens = contextOf(last);
    return {
      sessionId,
      project: projectName(last.cwd),
      cwd: last.cwd,
      model: profile?.label ?? last.model,
      effort: last.effort ?? null,
      contextTokens,
      contextWindow: profile ? windowFor(last.model, profile.contextWindow) : 0,
      turns: turnCount.get(sessionId) ?? 0,
      lastAt: last.timestamp,
      cacheExpiresAt: Date.parse(last.timestamp) + (hour ? HOUR_MS : FIVE_MIN_MS),
      resumeCost: rate === undefined ? null : contextTokens * rate,
      freshCost: rate === undefined ? null : (Math.min(contextOf(sorted[0]), contextTokens) + NOTE_TOKENS) * rate,
    };
  }).sort((a, b) => b.lastAt.localeCompare(a.lastAt)).slice(0, limit);
}
