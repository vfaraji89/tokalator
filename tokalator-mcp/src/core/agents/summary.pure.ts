// Copied from tokalator-extension-vs/src/core/agents/summary.pure.ts by scripts/sync.mjs. Do not edit.
import {
  ClaudeCodeCompaction,
  ClaudeCodeTurn,
  ClaudeCodeUsageRecord,
  TurnStats,
  UsageRates,
  UsageTotals,
  cacheHitRate,
  entrypointLabel,
  groupUsage,
  localDay,
  modelKey,
  windowFor,
  priceAt,
  recordCacheSavings,
  sessionTurnStats,
  summarizeUsage,
} from '../claudeCodeUsage.pure.js';
import type { AgentUsageRecord } from './types.js';

export interface CatalogEntry extends UsageRates {
  id: string;
  label: string;
  contextWindow: number;
}

export interface AgentSummary {
  logDirs: string[];
  today: UsageTotals;
  week: UsageTotals;
  todayTurns: number;
  session: (UsageTotals & {
    model: string;
    modelId: string | null;
    sessionId: string;
    effort: string | null;
    startedAt: string;
    lastAt: string;
    turns: TurnStats[];
    turnCount: number;
    contextTokens: number;
    contextWindow: number;
    cacheSavings: number;
    avgGrowthPerTurn: number;
    turnsLeft: number | null;
    subagentShare: number;
    thinkingShare: number | null;
    compactions: Omit<ClaudeCodeCompaction, 'id' | 'sessionId'>[];
  }) | null;
  cacheHitRate: number;
  byEntrypoint: { label: string; cost: number; messages: number }[];
  todayByEntrypoint: { label: string; cost: number; messages: number }[];
  lastActivityAt: string | null;
  last5h: UsageTotals;
  prev5h: UsageTotals;
  weekByModel: { modelId: string; inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number }[];
}

const FIVE_HOURS = 5 * 3_600_000;

/** Thinking tokens over output tokens, from requests that report thinking. Null when none do. */
function thinkingShare(records: AgentUsageRecord[]): number | null {
  const reported = records.filter(r => r.thinkingTokens !== undefined);
  const output = reported.reduce((s, r) => s + r.outputTokens, 0);
  return output > 0 ? reported.reduce((s, r) => s + (r.thinkingTokens ?? 0), 0) / output : null;
}
const recordTokens = (r: ClaudeCodeUsageRecord) => r.inputTokens + r.outputTokens + r.cacheReadTokens + r.cacheWrite5mTokens + r.cacheWrite1hTokens;
const share = (part: ClaudeCodeUsageRecord[], all: ClaudeCodeUsageRecord[]) => {
  const total = all.reduce((n, r) => n + recordTokens(r), 0);
  return total > 0 ? part.reduce((n, r) => n + recordTokens(r), 0) / total : 0;
};

export function summarizeAgent(
  records: AgentUsageRecord[],
  turnList: ClaudeCodeTurn[],
  catalog: CatalogEntry[],
  cutoff: number,
  logDirs: string[],
  now = new Date(),
  compactionList: ClaudeCodeCompaction[] = [],
): AgentSummary {
  const byKey = new Map(catalog.map(m => [modelKey(m.id), m] as const));
  const rates = (model: string, at?: string) => { const m = byKey.get(modelKey(model)); return m && priceAt(m, at); };
  const week = records.filter(r => Date.parse(r.timestamp) >= cutoff);
  const today = localDay(now.toISOString());
  const todays = week.filter(r => localDay(r.timestamp) === today);
  const latest = week.reduce<AgentUsageRecord | null>((a, r) => (!a || r.timestamp > a.timestamp ? r : a), null);

  let session: AgentSummary['session'] = null;
  if (latest) {
    const sessionRecords = week.filter(r => r.sessionId === latest.sessionId).sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    const main = sessionRecords.filter(r => !r.sidechain);
    const last = main[main.length - 1] ?? latest;
    const profile = byKey.get(modelKey(last.model));
    const turns = sessionTurnStats(turnList.filter(t => t.sessionId === latest.sessionId), sessionRecords, rates);
    const sized = turns.filter(t => t.contextTokens > 0);
    const avgGrowthPerTurn = sized.length >= 2
      ? Math.max(0, Math.round((sized[sized.length - 1].contextTokens - sized[0].contextTokens) / (sized.length - 1)))
      : 0;
    const contextTokens = last.contextTokens ?? last.inputTokens + last.cacheReadTokens + last.cacheWrite5mTokens + last.cacheWrite1hTokens;
    const contextWindow = profile ? windowFor(last.model, profile.contextWindow) : 0;
    session = {
      ...summarizeUsage(sessionRecords, rates),
      model: profile?.label ?? last.model,
      modelId: profile?.id ?? null,
      sessionId: latest.sessionId,
      effort: last.effort ?? null,
      startedAt: sessionRecords[0].timestamp,
      lastAt: sessionRecords[sessionRecords.length - 1].timestamp,
      turns: turns.slice(-30),
      turnCount: turns.length,
      contextTokens,
      contextWindow,
      cacheSavings: sessionRecords.reduce((n, r) => { const p = rates(r.model, r.timestamp); return p ? n + recordCacheSavings(r, p) : n; }, 0),
      avgGrowthPerTurn,
      turnsLeft: avgGrowthPerTurn > 0 && contextWindow > 0 ? Math.max(0, Math.floor((contextWindow - contextTokens) / avgGrowthPerTurn)) : null,
      subagentShare: share(sessionRecords.filter(r => r.sidechain), sessionRecords),
      thinkingShare: thinkingShare(main),
      compactions: compactionList
        .filter(c => c.sessionId === latest.sessionId)
        .sort((a, b) => a.timestamp.localeCompare(b.timestamp))
        .map(({ timestamp, trigger, preTokens, postTokens }) => ({ timestamp, trigger, preTokens, postTokens })),
    };
  }

  const weekTotals = summarizeUsage(week, rates);
  return {
    logDirs,
    today: summarizeUsage(todays, rates),
    todayTurns: turnList.filter(t => localDay(t.timestamp) === today && Date.parse(t.timestamp) >= cutoff).length,
    week: weekTotals,
    session,
    cacheHitRate: cacheHitRate(weekTotals),
    byEntrypoint: groupUsage(week, r => entrypointLabel(r.entrypoint), rates).map(g => ({ label: g.key, cost: g.totals.cost, messages: g.totals.messages })),
    todayByEntrypoint: groupUsage(todays, r => entrypointLabel(r.entrypoint), rates).map(g => ({ label: g.key, cost: g.totals.cost, messages: g.totals.messages })),
    lastActivityAt: latest?.timestamp ?? null,
    last5h: summarizeUsage(week.filter(r => Date.parse(r.timestamp) > now.getTime() - FIVE_HOURS), rates),
    prev5h: summarizeUsage(week.filter(r => { const t = Date.parse(r.timestamp); return t > now.getTime() - 2 * FIVE_HOURS && t <= now.getTime() - FIVE_HOURS; }), rates),
    weekByModel: groupUsage(week, r => rates(r.model)?.id ?? r.model, rates).map(g => ({ modelId: g.key, inputTokens: g.totals.inputTokens, outputTokens: g.totals.outputTokens, cacheReadTokens: g.totals.cacheReadTokens, cacheWriteTokens: g.totals.cacheWriteTokens })),
  };
}
