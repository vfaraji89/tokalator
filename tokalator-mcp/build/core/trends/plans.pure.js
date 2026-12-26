export const VENDORS = ['claude'];
export const VENDOR_AGENTS = {
    claude: ['claude-code'],
};
export const VENDOR_LABELS = { claude: 'Claude' };
export const HISTORY_MS = 2 * 60 * 60_000;
export const HISTORY_STEP_MS = 30_000;
export const LIMIT_DAYS = 400;
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const str = (v) => (typeof v === 'string' && v ? v : undefined);
function window(v) {
    const used = num(v?.used_percentage);
    return used === undefined ? undefined : { usedPercentage: used, resetsAt: num(v?.resets_at) ?? 0 };
}
/** Folds Claude Code's statusline rate_limits into the snapshot, keeping each day's peak. Null when the input has none. */
export function mergeLimitSnapshot(prev, input, now, day) {
    const rl = input?.rate_limits;
    const fiveHour = window(rl?.five_hour);
    const sevenDay = window(rl?.seven_day);
    if (!fiveHour && !sevenDay)
        return null;
    const days = { ...(prev?.days ?? {}) };
    const peak = days[day] ?? { fiveHour: 0, sevenDay: 0 };
    days[day] = { fiveHour: Math.max(peak.fiveHour, fiveHour?.usedPercentage ?? 0), sevenDay: Math.max(peak.sevenDay, sevenDay?.usedPercentage ?? 0) };
    const keep = Object.keys(days).sort().slice(-LIMIT_DAYS);
    const t = now.getTime();
    const point = { at: t, ...(fiveHour ? { fiveHour: fiveHour.usedPercentage } : {}), ...(sevenDay ? { sevenDay: sevenDay.usedPercentage } : {}) };
    const history = (prev?.history ?? []).filter(h => h.at > t - HISTORY_MS && h.at <= t);
    const last = history[history.length - 1];
    if (!last || t - last.at >= HISTORY_STEP_MS || last.fiveHour !== point.fiveHour || last.sevenDay !== point.sevenDay)
        history.push(point);
    return {
        at: now.toISOString(),
        ...(fiveHour ? { fiveHour } : {}),
        ...(sevenDay ? { sevenDay } : {}),
        days: Object.fromEntries(keep.map(k => [k, days[k]])),
        history,
    };
}
/** `claude auth status --json`: authMethod is documented; subscriptionType is observed and returned for opt-in use only. */
export function parseAuthStatus(json) {
    try {
        const j = JSON.parse(json);
        return { ...(str(j?.authMethod) ? { authMethod: j.authMethod } : {}), ...(str(j?.subscriptionType) ? { subscriptionType: j.subscriptionType } : {}) };
    }
    catch {
        return {};
    }
}
/** Observed: the four tier fields of oauthAccount in ~/.claude.json, nothing else. */
export function parseClaudeTier(json) {
    let a;
    try {
        a = JSON.parse(json)?.oauthAccount;
    }
    catch {
        return undefined;
    }
    if (!a || typeof a !== 'object')
        return undefined;
    const t = {};
    if (str(a.organizationType))
        t.organizationType = a.organizationType;
    if (str(a.organizationRateLimitTier))
        t.organizationRateLimitTier = a.organizationRateLimitTier;
    if (str(a.billingType))
        t.billingType = a.billingType;
    if (typeof a.hasExtraUsageEnabled === 'boolean')
        t.hasExtraUsageEnabled = a.hasExtraUsageEnabled;
    return Object.keys(t).length ? t : undefined;
}
const API_METHODS = new Set(['api_key', 'api_key_helper', 'third_party']);
const SUBSCRIPTION_METHODS = new Set(['claude.ai', 'oauth_token']);
const CLAUDE_ORG = { claude_pro: 'pro', claude_max: 'max', claude_team: 'team', claude_enterprise: 'enterprise' };
const CLAUDE_SUBSCRIPTION = { pro: 'pro', max: 'max', ultra: 'ultra', team: 'team', enterprise: 'enterprise' };
export function findPlan(catalog, vendor, id) {
    const k = id.toLowerCase();
    return catalog.plans.find(p => p.vendor === vendor && (p.id === k || p.aliases?.includes(k)));
}
function result(catalog, vendor, s, billing, source, planId, observed = false, label) {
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
export function detectPlan(vendor, s, catalog) {
    const setting = s.setting && s.setting !== 'auto' ? s.setting : undefined;
    if (setting === 'none')
        return result(catalog, vendor, s, 'unknown', 'setting', null, false, 'None');
    if (setting === 'api')
        return result(catalog, vendor, s, 'api', 'setting', null);
    if (setting)
        return result(catalog, vendor, s, 'subscription', 'setting', setting);
    if (s.authMethod && API_METHODS.has(s.authMethod))
        return result(catalog, vendor, s, 'api', 'documented', null);
    const tier = s.observed?.claudeTier;
    const fromTier = tier?.organizationRateLimitTier && findPlan(catalog, 'claude', tier.organizationRateLimitTier)?.id
        || (tier?.organizationType ? CLAUDE_ORG[tier.organizationType] : undefined)
        || (s.observed?.claudeSubscriptionType ? CLAUDE_SUBSCRIPTION[s.observed.claudeSubscriptionType] : undefined);
    if (fromTier)
        return result(catalog, vendor, s, 'subscription', 'observed', fromTier, true);
    if ((s.authMethod && SUBSCRIPTION_METHODS.has(s.authMethod)) || s.limits)
        return result(catalog, vendor, s, 'subscription', 'documented', null);
    return result(catalog, vendor, s, 'unknown', 'none', null);
}
