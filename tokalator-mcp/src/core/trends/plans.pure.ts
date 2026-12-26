// Copied from tokalator-extension-vs/src/core/trends/plans.pure.ts by scripts/sync.mjs. Do not edit.
/**
 * Plan detection. Order: manual setting, documented signals (Claude Code statusline rate_limits and
 * `claude auth status` authMethod), then observed local fields only when the user opts in.
 * Only the named plan fields are extracted; tokens, emails, names and ids are never read into the result.
 */
import type { AgentId } from '../agents/types.js';

export type Vendor = 'claude';
export type Billing = 'subscription' | 'api' | 'unknown';
export type PlanSource = 'setting' | 'documented' | 'observed' | 'none';
export type CostBasis = 'recorded' | 'calculated' | 'estimated' | 'included' | 'unpriced';

export interface PlanEntry {
  id: string;
  vendor: Vendor;
  label: string;
  monthly: number | null;
  annualMonthly?: number;
  perSeat?: boolean;
  aliases?: string[];
  note?: string;
  source: string;
}

export interface PlanCatalog {
  checkedAt: string;
  sources: Record<string, string>;
  plans: PlanEntry[];
  unmapped?: Partial<Record<Vendor, string[]>>;
}

export const VENDORS: Vendor[] = ['claude'];
export const VENDOR_AGENTS: Record<Vendor, AgentId[]> = {
  claude: ['claude-code'],
};
export const VENDOR_LABELS: Record<Vendor, string> = { claude: 'Claude' };

export interface LimitWindow { usedPercentage: number; resetsAt: number }
export interface LimitPoint { at: number; fiveHour?: number; sevenDay?: number }
export interface LimitSnapshot {
  at: string;
  fiveHour?: LimitWindow;
  sevenDay?: LimitWindow;
  days: Record<string, { fiveHour: number; sevenDay: number }>;
  history?: LimitPoint[];
}

export const HISTORY_MS = 2 * 60 * 60_000;
export const HISTORY_STEP_MS = 30_000;

export const LIMIT_DAYS = 400;

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);

function window(v: any): LimitWindow | undefined {
  const used = num(v?.used_percentage);
  return used === undefined ? undefined : { usedPercentage: used, resetsAt: num(v?.resets_at) ?? 0 };
}

/** Folds Claude Code's statusline rate_limits into the snapshot, keeping each day's peak. Null when the input has none. */
export function mergeLimitSnapshot(prev: LimitSnapshot | null, input: unknown, now: Date, day: string): LimitSnapshot | null {
  const rl = (input as any)?.rate_limits;
  const fiveHour = window(rl?.five_hour);
  const sevenDay = window(rl?.seven_day);
  if (!fiveHour && !sevenDay) return null;
  const days = { ...(prev?.days ?? {}) };
  const peak = days[day] ?? { fiveHour: 0, sevenDay: 0 };
  days[day] = { fiveHour: Math.max(peak.fiveHour, fiveHour?.usedPercentage ?? 0), sevenDay: Math.max(peak.sevenDay, sevenDay?.usedPercentage ?? 0) };
  const keep = Object.keys(days).sort().slice(-LIMIT_DAYS);
  const t = now.getTime();
  const point: LimitPoint = { at: t, ...(fiveHour ? { fiveHour: fiveHour.usedPercentage } : {}), ...(sevenDay ? { sevenDay: sevenDay.usedPercentage } : {}) };
  const history = (prev?.history ?? []).filter(h => h.at > t - HISTORY_MS && h.at <= t);
  const last = history[history.length - 1];
  if (!last || t - last.at >= HISTORY_STEP_MS || last.fiveHour !== point.fiveHour || last.sevenDay !== point.sevenDay) history.push(point);
  return {
    at: now.toISOString(),
    ...(fiveHour ? { fiveHour } : {}),
    ...(sevenDay ? { sevenDay } : {}),
    days: Object.fromEntries(keep.map(k => [k, days[k]])),
    history,
  };
}

export interface AuthStatus { authMethod?: string; subscriptionType?: string }

/** `claude auth status --json`: authMethod is documented; subscriptionType is observed and returned for opt-in use only. */
export function parseAuthStatus(json: string): AuthStatus {
  try {
    const j = JSON.parse(json);
    return { ...(str(j?.authMethod) ? { authMethod: j.authMethod } : {}), ...(str(j?.subscriptionType) ? { subscriptionType: j.subscriptionType } : {}) };
  } catch {
    return {};
  }
}

export interface ClaudeTier {
  organizationType?: string;
  organizationRateLimitTier?: string;
  billingType?: string;
  hasExtraUsageEnabled?: boolean;
}

/** Observed: the four tier fields of oauthAccount in ~/.claude.json, nothing else. */
export function parseClaudeTier(json: string): ClaudeTier | undefined {
  let a: any;
  try { a = JSON.parse(json)?.oauthAccount; } catch { return undefined; }
  if (!a || typeof a !== 'object') return undefined;
  const t: ClaudeTier = {};
  if (str(a.organizationType)) t.organizationType = a.organizationType;
  if (str(a.organizationRateLimitTier)) t.organizationRateLimitTier = a.organizationRateLimitTier;
  if (str(a.billingType)) t.billingType = a.billingType;
  if (typeof a.hasExtraUsageEnabled === 'boolean') t.hasExtraUsageEnabled = a.hasExtraUsageEnabled;
  return Object.keys(t).length ? t : undefined;
}

export interface PlanSignals {
  setting?: string;
  price?: number;
  authMethod?: string;
  limits?: LimitSnapshot | null;
  observed?: { claudeTier?: ClaudeTier; claudeSubscriptionType?: string };
}

export interface DetectedPlan {
  vendor: Vendor;
  planId: string | null;
  label: string;
  billing: Billing;
  source: PlanSource;
  observed: boolean;
  monthly: number | null;
  priceSource: string | null;
  checkedAt: string;
}

const API_METHODS = new Set(['api_key', 'api_key_helper', 'third_party']);
const SUBSCRIPTION_METHODS = new Set(['claude.ai', 'oauth_token']);
const CLAUDE_ORG: Record<string, string> = { claude_pro: 'pro', claude_max: 'max', claude_team: 'team', claude_enterprise: 'enterprise' };
const CLAUDE_SUBSCRIPTION: Record<string, string> = { pro: 'pro', max: 'max', ultra: 'ultra', team: 'team', enterprise: 'enterprise' };

export function findPlan(catalog: PlanCatalog, vendor: Vendor, id: string): PlanEntry | undefined {
  const k = id.toLowerCase();
  return catalog.plans.find(p => p.vendor === vendor && (p.id === k || p.aliases?.includes(k)));
}

function result(catalog: PlanCatalog, vendor: Vendor, s: PlanSignals, billing: Billing, source: PlanSource, planId: string | null, observed = false, label?: string): DetectedPlan {
  const entry = planId ? findPlan(catalog, vendor, planId) : undefined;
  const user = s.price !== undefined && s.price > 0 ? s.price : undefined;
  return {
    vendor,
    planId: entry?.id ?? planId,
    label: label ?? entry?.label ?? (billing === 'api' ? 'API key' : billing === 'subscription' ? 'Subscription' : 'Unknown'),
    billing,
    source,
    observed,
    monthly: user ?? entry?.monthly ?? null,
    priceSource: user !== undefined ? 'setting' : entry && entry.monthly !== null ? catalog.sources[entry.source] ?? null : null,
    checkedAt: catalog.checkedAt,
  };
}

export function detectPlan(vendor: Vendor, s: PlanSignals, catalog: PlanCatalog): DetectedPlan {
  const setting = s.setting && s.setting !== 'auto' ? s.setting : undefined;
  if (setting === 'none') return result(catalog, vendor, s, 'unknown', 'setting', null, false, 'None');
  if (setting === 'api') return result(catalog, vendor, s, 'api', 'setting', null);
  if (setting) return result(catalog, vendor, s, 'subscription', 'setting', setting);
  if (s.authMethod && API_METHODS.has(s.authMethod)) return result(catalog, vendor, s, 'api', 'documented', null);
  const tier = s.observed?.claudeTier;
  const fromTier = tier?.organizationRateLimitTier && findPlan(catalog, 'claude', tier.organizationRateLimitTier)?.id
    || (tier?.organizationType ? CLAUDE_ORG[tier.organizationType] : undefined)
    || (s.observed?.claudeSubscriptionType ? CLAUDE_SUBSCRIPTION[s.observed.claudeSubscriptionType] : undefined);
  if (fromTier) return result(catalog, vendor, s, 'subscription', 'observed', fromTier, true);
  if ((s.authMethod && SUBSCRIPTION_METHODS.has(s.authMethod)) || s.limits) return result(catalog, vendor, s, 'subscription', 'documented', null);
  return result(catalog, vendor, s, 'unknown', 'none', null);
}
