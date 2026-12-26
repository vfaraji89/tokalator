// Copied from tokalator-extension-vs/src/core/trends/limits.pure.ts by scripts/sync.mjs. Do not edit.
/**
 * Usage-limit forecast. Used percentages and reset times are recorded by the agents; burn rate, time to
 * the limit and turns left are estimated from the last 15 to 30 minutes of samples. Stretch options assume
 * limit use grows with API-equivalent cost, priced from the catalog on the session's own token profile.
 */
import type { AgentId } from '../agents/types.js';
import { recordCost, type UsageRates } from '../claudeCodeUsage.pure.js';
import type { TokenCounts } from '../advisor/features.pure.js';
import type { AdvisorState } from '../advisor/learn.pure.js';
import { canonModel } from '../advisor/recommend.pure.js';
import type { LimitSnapshot } from './plans.pure.js';

export const LIMITS_VERSION = 1;
export const BURN_WINDOW_MS = 30 * 60_000;
export const MIN_BURN_SPAN_MS = 15 * 60_000;
export const WRAP_UP_MINUTES = 20;
export const WRAP_UP_TURNS = 5;
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

export type LimitLevel = 'ok' | 'watch' | 'wrap-up' | 'hit';
export const LEVELS: LimitLevel[] = ['ok', 'watch', 'wrap-up', 'hit'];

export interface LimitSample { at: number; used: number }

export interface WindowInput {
  agent: AgentId;
  window: string;
  samples: LimitSample[];
  resetsAt: number | null;
  reached?: boolean;
  paceFrom?: number;
}

export interface WindowForecast {
  agent: AgentId;
  window: string;
  usedPercent: number;
  resetsAt: number | null;
  resetInMinutes: number | null;
  recorded: { usedPercent: true; resetsAt: boolean };
  burnPerHour: number | null;
  hitAt: number | null;
  hitsBeforeReset: boolean | null;
  minutesLeft: number | null;
  turnsLeft: number | null;
  estimated: true;
  level: LimitLevel;
}

export interface Stretch {
  kind: 'model' | 'effort';
  to: string;
  turnsLeft: number;
  moreTurns: number;
  command: string;
  basis: 'estimated';
}

export type LimitSource = 'statusline';
export type LimitStatus = 'ok' | 'not-installed' | 'no-data';

export interface AgentLimits {
  agent: AgentId;
  source: LimitSource;
  status: LimitStatus;
  windows: WindowForecast[];
  stretch: Stretch[];
}

export interface LimitsSnapshot {
  version: typeof LIMITS_VERSION;
  generatedAt: string;
  level: LimitLevel;
  agents: AgentLimits[];
}

export interface Profile {
  model: string;
  effort?: string;
  perTurn: TokenCounts;
  alternatives: { id: string; rates: UsageRates }[];
  rates?: UsageRates;
  effortCost?: Record<string, number>;
}

const toMs = (v: number) => (v < 1e12 ? v * 1000 : v);
const worst = (levels: LimitLevel[]) => levels.reduce<LimitLevel>((w, l) => (LEVELS.indexOf(l) > LEVELS.indexOf(w) ? l : w), 'ok');

/** Percentage points per hour over the recent samples since the last reset. Null when they span less than MIN_BURN_SPAN_MS. */
export function burnPerHour(samples: LimitSample[], now: number, from = now - BURN_WINDOW_MS): number | null {
  let recent = samples.filter(s => s.at >= from && s.at <= now).sort((a, b) => a.at - b.at);
  for (let i = recent.length - 1; i > 0; i--) if (recent[i].used < recent[i - 1].used) { recent = recent.slice(i); break; }
  if (recent.length < 2) return null;
  const first = recent[0];
  const last = recent[recent.length - 1];
  const span = last.at - first.at;
  if (span < MIN_BURN_SPAN_MS) return null;
  return Math.max(0, (last.used - first.used) / span * 3_600_000);
}

export function forecastWindow(w: WindowInput, now: number, turnTimes: number[] = []): WindowForecast {
  const reset = w.resetsAt !== null && w.resetsAt <= now;
  const samples = reset ? [] : w.samples;
  const latest = samples.reduce<LimitSample | null>((a, s) => (!a || s.at > a.at ? s : a), null);
  const used = latest?.used ?? 0;
  const burn = burnPerHour(samples, now, w.paceFrom);
  const minutesLeft = burn && burn > 0 ? Math.max(0, (100 - used) / burn * 60) : null;
  const hitAt = minutesLeft === null ? null : now + minutesLeft * 60_000;
  const resetsAt = reset ? null : w.resetsAt;
  const hitsBeforeReset = burn === null ? null : hitAt === null ? false : resetsAt === null ? null : hitAt < resetsAt;

  let turnsLeft: number | null = null;
  const from = w.paceFrom ?? now - BURN_WINDOW_MS;
  const window = samples.filter(s => s.at >= from && s.at <= now).sort((a, b) => a.at - b.at);
  if (window.length >= 2) {
    const turns = turnTimes.filter(t => t > window[0].at && t <= window[window.length - 1].at).length;
    const delta = window[window.length - 1].used - window[0].used;
    if (turns > 0 && delta > 0) turnsLeft = Math.max(0, Math.floor((100 - used) / (delta / turns)));
  }

  const soon = hitsBeforeReset !== false && ((minutesLeft !== null && minutesLeft <= WRAP_UP_MINUTES) || (turnsLeft !== null && turnsLeft <= WRAP_UP_TURNS));
  const level: LimitLevel = used >= 100 || w.reached ? 'hit' : soon ? 'wrap-up' : hitsBeforeReset ? 'watch' : 'ok';
  return {
    agent: w.agent,
    window: w.window,
    usedPercent: used,
    resetsAt,
    resetInMinutes: resetsAt === null ? null : Math.max(0, (resetsAt - now) / 60_000),
    recorded: { usedPercent: true, resetsAt: resetsAt !== null },
    burnPerHour: burn,
    hitAt,
    hitsBeforeReset,
    minutesLeft,
    turnsLeft,
    estimated: true,
    level,
  };
}

const turnCost = (rates: UsageRates, t: TokenCounts) => recordCost({
  id: '', timestamp: '', sessionId: '', cwd: '', model: '', entrypoint: '', sidechain: false, fast: false,
  inputTokens: t.inputTokens, outputTokens: t.outputTokens, cacheReadTokens: t.cacheReadTokens, cacheWrite5mTokens: t.cacheWriteTokens, cacheWrite1hTokens: 0,
}, rates);

/** More turns for the same remaining limit at a cheaper model or a lower effort. Needs turnsLeft from the tightest window. */
export function stretchOptions(turnsLeft: number | null, p: Profile | undefined): Stretch[] {
  if (turnsLeft === null || !p?.rates) return [];
  const current = turnCost(p.rates, p.perTurn);
  if (current <= 0) return [];
  const out: Stretch[] = [];
  for (const alt of p.alternatives) {
    const cost = turnCost(alt.rates, p.perTurn);
    if (cost <= 0 || cost >= current) continue;
    const turns = Math.floor(turnsLeft * current / cost);
    if (turns > turnsLeft) out.push({ kind: 'model', to: alt.id, turnsLeft: turns, moreTurns: turns - turnsLeft, command: `/model ${alt.id}`, basis: 'estimated' });
  }
  const at = p.effort ? EFFORTS.indexOf(p.effort) : -1;
  const base = p.effort ? p.effortCost?.[p.effort] : undefined;
  if (at > 0 && base) {
    for (const effort of EFFORTS.slice(0, at)) {
      const cost = p.effortCost?.[effort];
      if (!cost || cost >= base) continue;
      const turns = Math.floor(turnsLeft * base / cost);
      if (turns > turnsLeft) out.push({ kind: 'effort', to: effort, turnsLeft: turns, moreTurns: turns - turnsLeft, command: `"effortLevel": "${effort}"`, basis: 'estimated' });
    }
  }
  return out.sort((a, b) => b.moreTurns - a.moreTurns);
}

function agentLimits(agent: AgentId, source: LimitSource, status: LimitStatus, inputs: WindowInput[], now: number, turnTimes: number[], profile?: Profile): AgentLimits {
  const windows = inputs.map(w => forecastWindow(w, now, turnTimes));
  const tight = windows.filter(w => w.turnsLeft !== null).sort((a, b) => a.turnsLeft! - b.turnsLeft!)[0];
  return { agent, source, status, windows, stretch: tight ? stretchOptions(tight.turnsLeft, profile) : [] };
}

/** Claude Code from the statusline cache. Not installed and installed without rate_limits (API key users) are reported as such. */
export function claudeLimits(snapshot: LimitSnapshot | null, installed: boolean, now: number, turnTimes: number[] = [], profile?: Profile): AgentLimits {
  if (!snapshot || (!snapshot.fiveHour && !snapshot.sevenDay)) return { agent: 'claude-code', source: 'statusline', status: installed ? 'no-data' : 'not-installed', windows: [], stretch: [] };
  const history = snapshot.history ?? [];
  const inputs: WindowInput[] = [];
  for (const [key, window] of [['fiveHour', '5h'], ['sevenDay', '7d']] as const) {
    const w = snapshot[key];
    if (!w) continue;
    const samples = history.filter(h => h[key] !== undefined).map(h => ({ at: h.at, used: h[key]! }));
    if (!samples.length) samples.push({ at: Date.parse(snapshot.at), used: w.usedPercentage });
    inputs.push({ agent: 'claude-code', window, samples, resetsAt: w.resetsAt ? toMs(w.resetsAt) : null });
  }
  return agentLimits('claude-code', 'statusline', 'ok', inputs, now, turnTimes, profile);
}

export function limitsSnapshot(agents: AgentLimits[], now: number): LimitsSnapshot {
  return {
    version: LIMITS_VERSION,
    generatedAt: new Date(now).toISOString(),
    level: worst(agents.flatMap(a => a.windows.map(w => w.level))),
    agents,
  };
}

/** Windows that just reached wrap-up or hit, keyed so each reset period notifies once. */
export function newAlerts(s: LimitsSnapshot, seen: Set<string>): WindowForecast[] {
  return s.agents.flatMap(a => a.windows).filter(w => {
    if (w.level !== 'wrap-up' && w.level !== 'hit') return false;
    const key = `${w.agent}:${w.window}:${w.resetsAt ?? 'none'}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function statuslineInstalled(settingsJson: string): boolean {
  try {
    const cmd = JSON.parse(settingsJson)?.statusLine?.command;
    return typeof cmd === 'string' && /tokalator|tokalog/.test(cmd);
  } catch {
    return false;
  }
}

/** Measured average API-equivalent cost per turn at each effort for one model, across task classes. */
export function effortCosts(state: AdvisorState | null | undefined, model: string): Record<string, number> {
  const sums = new Map<string, { cost: number; turns: number }>();
  const want = canonModel(model);
  for (const bucket of Object.values(state?.classes ?? {})) {
    for (const [key, s] of Object.entries(bucket ?? {})) {
      const i = key.lastIndexOf('|');
      const effort = key.slice(i + 1);
      if (!effort || canonModel(key.slice(0, i)) !== want || !s.pricedTurns) continue;
      const e = sums.get(effort) ?? { cost: 0, turns: 0 };
      e.cost += s.costUsd;
      e.turns += s.pricedTurns;
      sums.set(effort, e);
    }
  }
  return Object.fromEntries([...sums].map(([e, v]) => [e, v.cost / v.turns]));
}
