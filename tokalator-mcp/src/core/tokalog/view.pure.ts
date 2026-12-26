// Copied from tokalator-extension-vs/src/core/tokalog/view.pure.ts by scripts/sync.mjs. Do not edit.
import { localDay } from '../claudeCodeUsage.pure.js';
import { storeRows, type RollupRow } from '../trends/rollup.pure.js';
import type { Ledger } from './ledger.pure.js';
import { short } from './recap.pure.js';

export const HEAT_WEEKS = 20;
const MIN_WEEK_PROMPTS = 5;

export interface RangeStats {
  tokens: number;
  prompts: number;
  requests: number;
  tools: number;
  sessions: number;
  projects: number;
  cacheHit: number | null;
  cost: number;
  unpriced: number;
}

/** level: 0 is a recorded day without usage, 1 to 4 are quartiles of active days, null is before recording or in the future. */
export interface HeatDay { day: string; tokens: number; level: 0 | 1 | 2 | 3 | 4 | null }
export interface WeekPoint { start: string; value: number | null }
export interface MixPart { family: string; share: number }
export interface ProjectShare { name: string; tokens: number; share: number }
export interface TokalogInsight { text: string; command?: string }

export interface TokalogView {
  since: string | null;
  syncedAt: string | null;
  ranges: { today: RangeStats; week: RangeStats; year: RangeStats };
  yearLabel: string;
  heat: HeatDay[][];
  streak: number;
  perPrompt: { points: WeekPoint[]; first: number; last: number; change: number } | null;
  mix: MixPart[];
  projects: ProjectShare[];
  months: { month: string; tokens: number; prompts: number }[];
  insight: TokalogInsight | null;
}

export interface Segment { day: string; prompts: number; tokens: number; cacheHit: number | null; streak: number; syncedAt: string }

const pad = (n: number) => String(n).padStart(2, '0');
const fmt = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const shift = (d: Date, days: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);
const sum = <T>(list: T[], f: (x: T) => number) => list.reduce((n, x) => n + f(x), 0);
const rowPrompts = (r: RollupRow) => r.turns + (r.queued ?? 0);
export const rowTokens = (r: RollupRow) => r.inputTokens + r.outputTokens + r.cacheReadTokens + r.cacheWriteTokens;

function hitOf(rows: RollupRow[]): number | null {
  const prompt = sum(rows, r => r.inputTokens + r.cacheReadTokens + r.cacheWriteTokens);
  return prompt > 0 ? sum(rows, r => r.cacheReadTokens) / prompt : null;
}

export function rangeStats(rows: RollupRow[]): RangeStats {
  return {
    tokens: sum(rows, rowTokens),
    prompts: sum(rows, rowPrompts),
    requests: sum(rows, r => r.requests),
    tools: sum(rows, r => sum(Object.values(r.tools), n => n)),
    sessions: sum(rows, r => r.sessions),
    projects: new Set(rows.map(r => r.project)).size,
    cacheHit: hitOf(rows),
    cost: sum(rows, r => r.cost),
    unpriced: sum(rows, r => r.unpricedRequests),
  };
}

export function modelFamily(model: string): string {
  const m = /(opus|sonnet|haiku|fable)/i.exec(model);
  return m ? m[1][0].toUpperCase() + m[1].slice(1).toLowerCase() : 'Other';
}

function heatmap(byDay: Map<string, number>, since: string | null, now: Date): HeatDay[][] {
  const today = fmt(now);
  const monday = shift(now, -((now.getDay() + 6) % 7));
  const start = shift(monday, -7 * (HEAT_WEEKS - 1));
  const from = fmt(start);
  const active = [...byDay].filter(([d, n]) => d >= from && n > 0).map(([, n]) => n).sort((a, b) => a - b);
  const level = (n: number): 1 | 2 | 3 | 4 => {
    const rank = active.filter(x => x <= n).length / active.length;
    return rank > 0.75 ? 4 : rank > 0.5 ? 3 : rank > 0.25 ? 2 : 1;
  };
  return Array.from({ length: HEAT_WEEKS }, (_, w) => Array.from({ length: 7 }, (_, d) => {
    const day = fmt(shift(start, w * 7 + d));
    const tokens = byDay.get(day) ?? 0;
    return { day, tokens, level: day > today || !since || day < since ? null : tokens > 0 ? level(tokens) : 0 };
  }));
}

/** Days in a row with usage, ending today, or yesterday while today is still empty. */
export function streakOf(byDay: Map<string, number>, now: Date): number {
  let d = (byDay.get(fmt(now)) ?? 0) > 0 ? now : shift(now, -1);
  let n = 0;
  while ((byDay.get(fmt(d)) ?? 0) > 0) { n++; d = shift(d, -1); }
  return n;
}

function perPrompt(rows: RollupRow[], now: Date): TokalogView['perPrompt'] {
  const monday = shift(now, -((now.getDay() + 6) % 7));
  const points = Array.from({ length: HEAT_WEEKS }, (_, i) => {
    const from = shift(monday, -7 * (HEAT_WEEKS - 1 - i));
    const week = rows.filter(r => r.day >= fmt(from) && r.day < fmt(shift(from, 7)));
    const prompts = sum(week, r => r.turns);
    return { start: fmt(from), value: prompts >= MIN_WEEK_PROMPTS ? sum(week, rowTokens) / prompts : null };
  });
  const known = points.filter(p => p.value !== null);
  if (known.length < 4) return null;
  const middle = (list: WeekPoint[]) => list.map(p => p.value!).sort((a, b) => a - b)[Math.floor((list.length - 1) / 2)];
  const first = middle(known.slice(0, 3));
  const last = middle(known.slice(-3));
  return { points, first, last, change: last / first - 1 };
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

/** The one change worth acting on this week against the 28 days before it. Each needs enough prompts on both sides. */
export function pickInsight(week: RollupRow[], before: RollupRow[]): TokalogInsight | null {
  const w = rangeStats(week);
  const b = rangeStats(before);
  if (w.prompts < 10 || b.prompts < 20) return null;
  if (w.cacheHit !== null && b.cacheHit !== null && b.cacheHit - w.cacheHit >= 0.04) {
    return { text: `Cache hit fell from ${pct(b.cacheHit)} to ${pct(w.cacheHit)} this week. Long pauses expire the cache; compact before you step away.`, command: '/compact' };
  }
  const rework = w.cost > 0 ? sum(week, r => r.reworkCost) / w.cost : 0;
  if (rework >= 0.1) return { text: `${pct(rework)} of this week's cost went to turns that looped on errors or were reverted.`, command: '/rewind' };
  const change = (w.tokens / w.prompts) / (b.tokens / b.prompts) - 1;
  if (change >= 0.25) return { text: `Tokens per prompt rose ${pct(change)} against the last 4 weeks. Start fresh between tasks.`, command: '/clear' };
  if (change <= -0.15) return { text: `Tokens per prompt fell ${pct(-change)} against the last 4 weeks.` };
  const rate = (rows: RollupRow[], s: RangeStats) => (s.sessions ? sum(rows, r => r.compactions) / s.sessions : 0);
  const [cw, cb] = [rate(week, w), rate(before, b)];
  if (cw >= 1 && cw >= cb * 1.5) return { text: `Sessions compact ${cw.toFixed(1)} times on average, up from ${cb.toFixed(1)}. Shorter sessions keep more detail.`, command: '/clear' };
  return null;
}

export function tokalogView(ledger: Ledger, now = new Date()): TokalogView {
  const all = storeRows(ledger.store).filter(r => r.agent === 'claude-code');
  const rows = all.filter(r => r.day.length === 10);
  const byDay = new Map<string, number>();
  for (const r of rows) byDay.set(r.day, (byDay.get(r.day) ?? 0) + rowTokens(r));
  const today = localDay(now.toISOString());
  const since = rows.length ? rows.reduce((m, r) => (r.day < m ? r.day : m), rows[0].day) : null;
  const within = (days: number, end = 0) => rows.filter(r => r.day > fmt(shift(now, -days - end)) && r.day <= fmt(shift(now, -end)));
  const week = within(7);
  const year = all.filter(r => r.day.startsWith(String(now.getFullYear())));

  const recent = within(30);
  const recentTokens = sum(recent, rowTokens);
  const families = new Map<string, number>();
  for (const r of recent) families.set(modelFamily(r.model), (families.get(modelFamily(r.model)) ?? 0) + rowTokens(r));

  const weekTokens = sum(week, rowTokens);
  const projects = new Map<string, number>();
  for (const r of week) projects.set(r.project, (projects.get(r.project) ?? 0) + rowTokens(r));

  return {
    since,
    syncedAt: ledger.syncedAt,
    ranges: { today: rangeStats(rows.filter(r => r.day === today)), week: rangeStats(week), year: rangeStats(year) },
    yearLabel: String(now.getFullYear()),
    heat: heatmap(byDay, since, now),
    streak: streakOf(byDay, now),
    perPrompt: perPrompt(rows, now),
    mix: [...families].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).map(([family, n]) => ({ family, share: n / recentTokens })),
    projects: [...projects].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).slice(0, 3)
      .map(([hash, tokens]) => ({ name: ledger.names[hash] ?? 'unnamed project', tokens, share: tokens / weekTokens })),
    months: Array.from({ length: 12 }, (_, i) => {
      const month = `${now.getFullYear()}-${pad(i + 1)}`;
      const m = year.filter(r => r.day.startsWith(month));
      return { month, tokens: sum(m, rowTokens), prompts: sum(m, rowPrompts) };
    }),
    insight: pickInsight(week, within(28, 7)),
  };
}

export interface YearDay { day: string; tokens: number; recorded: boolean }
export interface YearView {
  label: string;
  days: YearDay[];
  months: { month: string; tokens: number }[];
  stats: RangeStats;
  activeDays: number;
  streak: { days: number; from: string; to: string } | null;
  busiest: { day: string; tokens: number } | null;
  topModel: MixPart | null;
  festive: boolean;
}

/** Everything the year recap shows. Months kept only as totals count in the stats and months, not in the days. */
export function yearView(ledger: Ledger, now = new Date()): YearView {
  const v = tokalogView(ledger, now);
  const rows = storeRows(ledger.store).filter(r => r.agent === 'claude-code' && r.day.startsWith(v.yearLabel));
  const byDay = new Map<string, number>();
  const families = new Map<string, number>();
  for (const r of rows) {
    if (r.day.length === 10) byDay.set(r.day, (byDay.get(r.day) ?? 0) + rowTokens(r));
    families.set(modelFamily(r.model), (families.get(modelFamily(r.model)) ?? 0) + rowTokens(r));
  }
  const today = fmt(now);
  const days: YearDay[] = [];
  for (let d = new Date(now.getFullYear(), 0, 1); d.getFullYear() === now.getFullYear(); d = shift(d, 1)) {
    const day = fmt(d);
    days.push({ day, tokens: byDay.get(day) ?? 0, recorded: v.since !== null && day >= v.since && day <= today });
  }
  let streak: YearView['streak'] = null;
  let run: YearDay[] = [];
  for (const d of days) {
    run = d.tokens > 0 ? [...run, d] : [];
    if (run.length > (streak?.days ?? 0)) streak = { days: run.length, from: run[0].day, to: d.day };
  }
  const active = days.filter(d => d.tokens > 0);
  const top = [...families].sort((a, b) => b[1] - a[1])[0];
  return {
    label: v.yearLabel,
    days,
    months: v.months,
    stats: v.ranges.year,
    activeDays: active.length,
    streak,
    busiest: active.length ? active.reduce((a, d) => (d.tokens > a.tokens ? d : a)) : null,
    topModel: top && top[1] > 0 ? { family: top[0], share: top[1] / v.ranges.year.tokens } : null,
    festive: now.getMonth() === 11,
  };
}

/** Status line text. A segment from an earlier day keeps only the streak; below 70% cache hit the segment says so. */
export function segmentText(s: Segment, today: string, compact = false): { text: string; alert: boolean } {
  const fresh = s.day === today && s.tokens > 0;
  const alert = fresh && s.cacheHit !== null && s.cacheHit < 0.7;
  const hit = s.cacheHit === null ? '' : pct(s.cacheHit);
  const parts = compact
    ? [...(fresh ? [`⟳${s.prompts}`, `Σ${short(s.tokens)}`, ...(hit ? [`⇄${hit}`] : [])] : []), ...(s.streak ? [`● ${s.streak}d`] : [])]
    : [...(fresh ? [`⟳ ${s.prompts} prompt${s.prompts === 1 ? '' : 's'}`, `Σ ${short(s.tokens)} today`, ...(hit ? [`⇄ ${hit} cache${alert ? ', low' : ''}`] : [])] : []), ...(s.streak ? [`● ${s.streak}-day streak`] : [])];
  return { text: parts.join(compact ? ' ' : ' · '), alert };
}

export function segmentOf(v: TokalogView, now = new Date()): Segment {
  return { day: fmt(now), prompts: v.ranges.today.prompts, tokens: v.ranges.today.tokens, cacheHit: v.ranges.today.cacheHit, streak: v.streak, syncedAt: now.toISOString() };
}
