// Copied from tokalator-extension-vs/src/core/advisor/learn.pure.ts by scripts/sync.mjs. Do not edit.
import { classifyTurn, TASK_CLASSES, type TaskClass } from './classify.pure.js';
import type { TokenCounts, TurnFeatures } from './features.pure.js';

export const ERROR_LOOP_STREAK = 3;
export const PRIOR_STRENGTH = 10;
export const SETTLE_MS = 10 * 60_000;
export const COUNTED_TTL_MS = 90 * 24 * 3600_000;

export interface PairStats {
  turns: number;
  successes: number;
  errorLoops: number;
  durationMs: number;
  pricedTurns: number;
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  cacheWrite1hTokens?: number;
  thinkingTokens: number;
}

export interface AdvisorState {
  version: 1;
  firstTurnAt: number;
  lastTurnAt: number;
  classes: Partial<Record<TaskClass, Record<string, PairStats>>>;
  counted: Record<string, number>;
}

export interface Pair {
  model: string;
  effort?: string;
}

export type PriceFn = (model: string, tokens: TokenCounts, at: number) => number | undefined;

export const emptyState = (): AdvisorState => ({ version: 1, firstTurnAt: 0, lastTurnAt: 0, classes: {}, counted: {} });

export const pairKey = (p: Pair): string => `${p.model}|${p.effort ?? ''}`;
export function parsePairKey(key: string): Pair {
  const i = key.lastIndexOf('|');
  const effort = key.slice(i + 1);
  return effort ? { model: key.slice(0, i), effort } : { model: key.slice(0, i) };
}

const emptyStats = (): PairStats => ({
  turns: 0, successes: 0, errorLoops: 0, durationMs: 0, pricedTurns: 0, costUsd: 0,
  inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, thinkingTokens: 0,
});

export const isErrorLoop = (t: TurnFeatures): boolean => t.maxErrorStreak >= ERROR_LOOP_STREAK;
export const isSuccess = (t: TurnFeatures): boolean => !t.interrupted && !t.retried && !isErrorLoop(t);

/** Folds settled, not yet counted turns into the aggregates. Returns a new state; keeps no per-turn data. */
export function learn(state: AdvisorState, turns: TurnFeatures[], price: PriceFn, now: number): AdvisorState {
  const next: AdvisorState = JSON.parse(JSON.stringify(state));
  const seen = new Map<string, number>();
  for (const t of turns) {
    if (t.end > now - SETTLE_MS) continue;
    if (t.start <= (next.counted[t.sessionId] ?? -1)) continue;
    const cls = classifyTurn(t);
    const bucket = (next.classes[cls] ??= {});
    const s = (bucket[pairKey({ model: t.model, effort: t.effort })] ??= emptyStats());
    s.turns++;
    if (isSuccess(t)) s.successes++;
    if (isErrorLoop(t)) s.errorLoops++;
    s.durationMs += Math.max(0, t.end - t.start);
    s.inputTokens += t.tokens.inputTokens;
    s.outputTokens += t.tokens.outputTokens;
    s.cacheReadTokens += t.tokens.cacheReadTokens;
    s.cacheWriteTokens += t.tokens.cacheWriteTokens;
    if (t.tokens.cacheWrite1hTokens) s.cacheWrite1hTokens = (s.cacheWrite1hTokens ?? 0) + t.tokens.cacheWrite1hTokens;
    s.thinkingTokens += t.thinkingTokens;
    const cost = price(t.model, t.tokens, t.start);
    if (cost !== undefined) {
      s.pricedTurns++;
      s.costUsd += cost;
    }
    next.firstTurnAt = next.firstTurnAt ? Math.min(next.firstTurnAt, t.start) : t.start;
    next.lastTurnAt = Math.max(next.lastTurnAt, t.end);
    seen.set(t.sessionId, Math.max(seen.get(t.sessionId) ?? 0, t.start));
  }
  for (const [id, start] of seen) next.counted[id] = Math.max(next.counted[id] ?? 0, start);
  for (const [id, start] of Object.entries(next.counted)) if (start < now - COUNTED_TTL_MS) delete next.counted[id];
  return next;
}

export function classTotals(state: AdvisorState, cls: TaskClass): { turns: number; successes: number } {
  let turns = 0;
  let successes = 0;
  for (const s of Object.values(state.classes[cls] ?? {})) {
    turns += s.turns;
    successes += s.successes;
  }
  return { turns, successes };
}

/** Beta posterior mean with a prior centred on the class's own rate, so a small sample stays near it. */
export function smoothedSuccess(s: PairStats, classRate: number): number {
  const alpha = classRate * PRIOR_STRENGTH;
  return (s.successes + alpha) / (s.turns + PRIOR_STRENGTH);
}

export function classRate(state: AdvisorState, cls: TaskClass): number {
  const { turns, successes } = classTotals(state, cls);
  return (successes + 1) / (turns + 2);
}

export function summary(state: AdvisorState): { cls: TaskClass; turns: number; pairs: number }[] {
  return TASK_CLASSES.map(cls => ({ cls, turns: classTotals(state, cls).turns, pairs: Object.keys(state.classes[cls] ?? {}).length }));
}
