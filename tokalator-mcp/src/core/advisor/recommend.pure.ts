// Copied from tokalator-extension-vs/src/core/advisor/recommend.pure.ts by scripts/sync.mjs. Do not edit.
import { CLASS_LABELS, TASK_CLASSES, type TaskClass } from './classify.pure.js';
import type { TokenCounts } from './features.pure.js';
import { classRate, parsePairKey, smoothedSuccess, type AdvisorState, type Pair, type PairStats } from './learn.pure.js';

export const MIN_CLASS_TURNS = 30;
export const MIN_PAIR_TURNS = 10;
export const SUCCESS_MARGIN = 0.05;
export const STRONGER_LOOP_RATE = 0.25;
export const STRONGER_MIN_GAIN = 0.1;
export const TOKEN_SPREAD_LOW = 0.9;
export const TOKEN_SPREAD_HIGH = 1.35;
export const SAME_MODEL_SPREAD_LOW = 0.95;
export const SAME_MODEL_SPREAD_HIGH = 1.1;
export const MAX_LINE = 60;
export const WEEK_MS = 7 * 24 * 3600_000;
export const QUALITY_NOTE = 'Quality is not measured directly: success means no interrupt, retry or error loop.';

export interface RateEntry {
  id: string;
  label: string;
  inputCostPerMTok: number;
  outputCostPerMTok: number;
  cachedInputCostPerMTok?: number;
  cacheWriteCostPerMTok?: number;
}

export interface Range {
  lo: number;
  hi: number;
  unit: 'usd' | 'share';
}

export interface Recommendation {
  id: string;
  kind: 'cheaper' | 'stronger';
  cls: TaskClass;
  from: Pair;
  to: Pair;
  line: string;
  turns: { cls: number; from: number; to: number };
  success: { from: number; to: number };
  errorLoopRate: { from: number; to: number };
  savingPerWeek?: Range;
  extraPerWeek?: Range;
  copy: string[];
  note: string;
}

export interface AdvisorResult {
  items: Recommendation[];
  unknownModels: string[];
}

export function canonModel(id: string): string {
  return id.toLowerCase()
    .replace(/\[[^\]]*\]$/, '')
    .replace(/-\d{4}-\d{2}-\d{2}$/, '')
    .replace(/-\d{8}$/, '')
    .replace(/(\d)\.(\d)/g, '$1-$2');
}

export function priceTokens(rate: RateEntry, t: TokenCounts): number {
  return (
    t.inputTokens * rate.inputCostPerMTok +
    t.cacheReadTokens * (rate.cachedInputCostPerMTok ?? rate.inputCostPerMTok) +
    (t.cacheWriteTokens - (t.cacheWrite1hTokens ?? 0)) * (rate.cacheWriteCostPerMTok ?? rate.inputCostPerMTok) +
    (t.cacheWrite1hTokens ?? 0) * rate.inputCostPerMTok * 2 +
    t.outputTokens * rate.outputCostPerMTok
  ) / 1_000_000;
}

const avg = (s: PairStats, outputFrom: PairStats = s): TokenCounts => ({
  inputTokens: s.inputTokens / s.turns,
  cacheReadTokens: s.cacheReadTokens / s.turns,
  cacheWriteTokens: s.cacheWriteTokens / s.turns,
  cacheWrite1hTokens: (s.cacheWrite1hTokens ?? 0) / s.turns,
  outputTokens: outputFrom.outputTokens / outputFrom.turns,
});

const money = (n: number) => (n < 10 ? `$${n.toFixed(1)}` : `$${Math.round(n)}`);
const pct = (n: number) => `${Math.round(n * 100)}%`;

function fit(variants: string[]): string {
  return variants.find(v => v.length <= MAX_LINE) ?? variants[variants.length - 1].slice(0, MAX_LINE);
}

function pairText(p: Pair, rate: RateEntry, from: Pair): string {
  const sameModel = canonModel(p.model) === canonModel(from.model);
  if (sameModel) return `${p.effort ?? 'default'} effort`;
  return p.effort && p.effort !== from.effort ? `${rate.label} ${p.effort}` : rate.label;
}

function copyLines(from: Pair, to: Pair, rate: RateEntry): string[] {
  const lines: string[] = [];
  if (canonModel(from.model) !== canonModel(to.model)) lines.push(`/model ${rate.id}`);
  if (to.effort && to.effort !== from.effort) lines.push(`"effortLevel": "${to.effort}"`);
  return lines;
}

function spread(from: Pair, to: Pair): [number, number] {
  return canonModel(from.model) === canonModel(to.model)
    ? [SAME_MODEL_SPREAD_LOW, SAME_MODEL_SPREAD_HIGH]
    : [TOKEN_SPREAD_LOW, TOKEN_SPREAD_HIGH];
}

interface Candidate {
  pair: Pair;
  key: string;
  stats: PairStats;
  rate: RateEntry;
  success: number;
  loopRate: number;
}

/** Turns the learned aggregates into report-only advice. Unknown models are reported, never priced or recommended. */
export function recommend(
  state: AdvisorState,
  catalog: RateEntry[],
  opts: { subscription?: boolean } = {},
): AdvisorResult {
  const byCanon = new Map(catalog.map(r => [canonModel(r.id), r] as const));
  const unknown = new Set<string>();
  const weeks = Math.max(1, (state.lastTurnAt - state.firstTurnAt) / WEEK_MS);
  let totalWeekly = 0;
  for (const bucket of Object.values(state.classes)) for (const s of Object.values(bucket ?? {})) totalWeekly += s.costUsd / weeks;

  const items: Recommendation[] = [];
  for (const cls of TASK_CLASSES) {
    const bucket = state.classes[cls] ?? {};
    const clsTurns = Object.values(bucket).reduce((n, s) => n + s.turns, 0);
    const prior = classRate(state, cls);
    const cands: Candidate[] = [];
    for (const [key, stats] of Object.entries(bucket)) {
      const pair = parsePairKey(key);
      const rate = byCanon.get(canonModel(pair.model));
      if (!rate) {
        unknown.add(pair.model);
        continue;
      }
      cands.push({ pair, key, stats, rate, success: smoothedSuccess(stats, prior), loopRate: stats.errorLoops / stats.turns });
    }
    if (clsTurns < MIN_CLASS_TURNS) continue;
    const current = cands.reduce<Candidate | undefined>((a, c) => (!a || c.stats.turns > a.stats.turns ? c : a), undefined);
    if (!current || current.stats.turns < MIN_PAIR_TURNS || current.stats.pricedTurns < MIN_PAIR_TURNS) continue;
    const others = cands.filter(c => c.key !== current.key && c.stats.turns >= MIN_PAIR_TURNS);
    const curCost = priceTokens(current.rate, avg(current.stats));
    const weeklyTurns = current.stats.turns / weeks;
    const label = CLASS_LABELS[cls];

    let best: { c: Candidate; lo: number; hi: number } | undefined;
    for (const c of others) {
      if (c.success < current.success - SUCCESS_MARGIN) continue;
      const est = priceTokens(c.rate, avg(current.stats, c.stats));
      const [low, high] = spread(current.pair, c.pair);
      const lo = weeklyTurns * (curCost - est * high);
      const hi = weeklyTurns * (curCost - est * low);
      if (lo <= 0) continue;
      if (!best || lo > best.lo) best = { c, lo, hi };
    }
    if (best) {
      const to = best.c;
      const saving: Range = opts.subscription && totalWeekly > 0
        ? { lo: best.lo / totalWeekly, hi: best.hi / totalWeekly, unit: 'share' }
        : { lo: best.lo, hi: best.hi, unit: 'usd' };
      const what = pairText(to.pair, to.rate, current.pair);
      const amount = saving.unit === 'usd' ? `${money(saving.lo)}-${money(saving.hi)}/wk` : `${pct(saving.lo)}-${pct(saving.hi)} usage`;
      items.push({
        id: `${cls}:cheaper:${to.key}`,
        kind: 'cheaper', cls, from: current.pair, to: to.pair,
        line: fit([`${label}: ${what}, save ${amount}`, `${label}: ${what}, -${amount}`, `${what}, save ${amount}`]),
        turns: { cls: clsTurns, from: current.stats.turns, to: to.stats.turns },
        success: { from: current.success, to: to.success },
        errorLoopRate: { from: current.loopRate, to: to.loopRate },
        savingPerWeek: saving,
        copy: copyLines(current.pair, to.pair, to.rate),
        note: QUALITY_NOTE,
      });
    }

    if (current.loopRate >= STRONGER_LOOP_RATE) {
      const stronger = others
        .filter(c => c.success >= current.success + STRONGER_MIN_GAIN && c.loopRate < current.loopRate)
        .sort((a, b) => b.success - a.success)[0];
      if (stronger) {
        const est = priceTokens(stronger.rate, avg(current.stats, stronger.stats));
        const [low, high] = spread(current.pair, stronger.pair);
        const lo = Math.max(0, weeklyTurns * (est * low - curCost));
        const hi = Math.max(0, weeklyTurns * (est * high - curCost));
        const extra: Range = opts.subscription && totalWeekly > 0
          ? { lo: lo / totalWeekly, hi: hi / totalWeekly, unit: 'share' }
          : { lo, hi, unit: 'usd' };
        const what = pairText(stronger.pair, stronger.rate, current.pair);
        items.push({
          id: `${cls}:stronger:${stronger.key}`,
          kind: 'stronger', cls, from: current.pair, to: stronger.pair,
          line: fit([`${label}: ${what}, fewer error loops`, `${label}: try ${what}`, what]),
          turns: { cls: clsTurns, from: current.stats.turns, to: stronger.stats.turns },
          success: { from: current.success, to: stronger.success },
          errorLoopRate: { from: current.loopRate, to: stronger.loopRate },
          extraPerWeek: extra,
          copy: copyLines(current.pair, stronger.pair, stronger.rate),
          note: QUALITY_NOTE,
        });
      }
    }
  }
  return { items, unknownModels: [...unknown].sort() };
}

/** Weekly cadence: nothing until a week has passed since the last digest; dismissed rule ids never return. */
export function weeklyDigest(
  result: AdvisorResult,
  opts: { dismissed: Iterable<string>; lastShownAt?: number; now: number },
): Recommendation[] {
  if (opts.lastShownAt !== undefined && opts.now - opts.lastShownAt < WEEK_MS) return [];
  const dismissed = new Set(opts.dismissed);
  return result.items.filter(r => !dismissed.has(r.id));
}
