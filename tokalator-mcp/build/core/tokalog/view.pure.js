// Copied from tokalator-extension-vs/src/core/tokalog/view.pure.ts by scripts/sync.mjs. Do not edit.
import { localDay } from '../claudeCodeUsage.pure.js';
import { storeRows } from '../trends/rollup.pure.js';
import { short } from './recap.pure.js';
export const HEAT_WEEKS = 20;
const MIN_WEEK_PROMPTS = 5;
const pad = (n) => String(n).padStart(2, '0');
const fmt = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const shift = (d, days) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);
const sum = (list, f) => list.reduce((n, x) => n + f(x), 0);
const rowPrompts = (r) => r.turns + (r.queued ?? 0);
export const rowTokens = (r) => r.inputTokens + r.outputTokens + r.cacheReadTokens + r.cacheWriteTokens;
function hitOf(rows) {
    const prompt = sum(rows, r => r.inputTokens + r.cacheReadTokens + r.cacheWriteTokens);
    return prompt > 0 ? sum(rows, r => r.cacheReadTokens) / prompt : null;
}
export function rangeStats(rows) {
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
export function modelFamily(model) {
    const m = /(opus|sonnet|haiku|fable)/i.exec(model);
    return m ? m[1][0].toUpperCase() + m[1].slice(1).toLowerCase() : 'Other';
}
function heatmap(byDay, since, now) {
    const today = fmt(now);
    const monday = shift(now, -((now.getDay() + 6) % 7));
    const start = shift(monday, -7 * (HEAT_WEEKS - 1));
    const from = fmt(start);
    const active = [...byDay].filter(([d, n]) => d >= from && n > 0).map(([, n]) => n).sort((a, b) => a - b);
    const level = (n) => {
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
export function streakOf(byDay, now) {
    let d = (byDay.get(fmt(now)) ?? 0) > 0 ? now : shift(now, -1);
    let n = 0;
    while ((byDay.get(fmt(d)) ?? 0) > 0) {
        n++;
        d = shift(d, -1);
    }
    return n;
}
function perPrompt(rows, now) {
    const monday = shift(now, -((now.getDay() + 6) % 7));
    const points = Array.from({ length: HEAT_WEEKS }, (_, i) => {
        const from = shift(monday, -7 * (HEAT_WEEKS - 1 - i));
        const week = rows.filter(r => r.day >= fmt(from) && r.day < fmt(shift(from, 7)));
        const prompts = sum(week, r => r.turns);
        return { start: fmt(from), value: prompts >= MIN_WEEK_PROMPTS ? sum(week, rowTokens) / prompts : null };
    });
    const known = points.filter(p => p.value !== null);
    if (known.length < 4)
        return null;
    const middle = (list) => list.map(p => p.value).sort((a, b) => a - b)[Math.floor((list.length - 1) / 2)];
    const first = middle(known.slice(0, 3));
    const last = middle(known.slice(-3));
    return { points, first, last, change: last / first - 1 };
}
const pct = (x) => `${Math.round(x * 100)}%`;
/** The one change worth acting on this week against the 28 days before it. Each needs enough prompts on both sides. */
export function pickInsight(week, before) {
    const w = rangeStats(week);
    const b = rangeStats(before);
    if (w.prompts < 10 || b.prompts < 20)
        return null;
    if (w.cacheHit !== null && b.cacheHit !== null && b.cacheHit - w.cacheHit >= 0.04) {
        return { text: `Cache hit fell from ${pct(b.cacheHit)} to ${pct(w.cacheHit)} this week. Long pauses expire the cache; compact before you step away.`, command: '/compact' };
    }
    const rework = w.cost > 0 ? sum(week, r => r.reworkCost) / w.cost : 0;
    if (rework >= 0.1)
        return { text: `${pct(rework)} of this week's cost went to turns that looped on errors or were reverted.`, command: '/rewind' };
    const change = (w.tokens / w.prompts) / (b.tokens / b.prompts) - 1;
    if (change >= 0.25)
        return { text: `Tokens per prompt rose ${pct(change)} against the last 4 weeks. Start fresh between tasks.`, command: '/clear' };
    if (change <= -0.15)
        return { text: `Tokens per prompt fell ${pct(-change)} against the last 4 weeks.` };
    const rate = (rows, s) => (s.sessions ? sum(rows, r => r.compactions) / s.sessions : 0);
    const [cw, cb] = [rate(week, w), rate(before, b)];
    if (cw >= 1 && cw >= cb * 1.5)
        return { text: `Sessions compact ${cw.toFixed(1)} times on average, up from ${cb.toFixed(1)}. Shorter sessions keep more detail.`, command: '/clear' };
    return null;
}
export function tokalogView(ledger, now = new Date()) {
    const all = storeRows(ledger.store).filter(r => r.agent === 'claude-code');
    const rows = all.filter(r => r.day.length === 10);
    const byDay = new Map();
    for (const r of rows)
        byDay.set(r.day, (byDay.get(r.day) ?? 0) + rowTokens(r));
    const today = localDay(now.toISOString());
    const since = rows.length ? rows.reduce((m, r) => (r.day < m ? r.day : m), rows[0].day) : null;
    const within = (days, end = 0) => rows.filter(r => r.day > fmt(shift(now, -days - end)) && r.day <= fmt(shift(now, -end)));
    const week = within(7);
    const year = all.filter(r => r.day.startsWith(String(now.getFullYear())));
    const recent = within(30);
    const recentTokens = sum(recent, rowTokens);
    const families = new Map();
    for (const r of recent)
        families.set(modelFamily(r.model), (families.get(modelFamily(r.model)) ?? 0) + rowTokens(r));
    const weekTokens = sum(week, rowTokens);
    const projects = new Map();
    for (const r of week)
        projects.set(r.project, (projects.get(r.project) ?? 0) + rowTokens(r));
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
/** Everything the year recap shows. Months kept only as totals count in the stats and months, not in the days. */
export function yearView(ledger, now = new Date()) {
    const v = tokalogView(ledger, now);
    const rows = storeRows(ledger.store).filter(r => r.agent === 'claude-code' && r.day.startsWith(v.yearLabel));
    const byDay = new Map();
    const families = new Map();
    for (const r of rows) {
        if (r.day.length === 10)
            byDay.set(r.day, (byDay.get(r.day) ?? 0) + rowTokens(r));
        families.set(modelFamily(r.model), (families.get(modelFamily(r.model)) ?? 0) + rowTokens(r));
    }
    const today = fmt(now);
    const days = [];
    for (let d = new Date(now.getFullYear(), 0, 1); d.getFullYear() === now.getFullYear(); d = shift(d, 1)) {
        const day = fmt(d);
        days.push({ day, tokens: byDay.get(day) ?? 0, recorded: v.since !== null && day >= v.since && day <= today });
    }
    let streak = null;
    let run = [];
    for (const d of days) {
        run = d.tokens > 0 ? [...run, d] : [];
        if (run.length > (streak?.days ?? 0))
            streak = { days: run.length, from: run[0].day, to: d.day };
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
export function segmentText(s, today, compact = false) {
    const fresh = s.day === today && s.tokens > 0;
    const alert = fresh && s.cacheHit !== null && s.cacheHit < 0.7;
    const hit = s.cacheHit === null ? '' : pct(s.cacheHit);
    const parts = compact
        ? [...(fresh ? [`⟳${s.prompts}`, `Σ${short(s.tokens)}`, ...(hit ? [`⇄${hit}`] : [])] : []), ...(s.streak ? [`● ${s.streak}d`] : [])]
        : [...(fresh ? [`⟳ ${s.prompts} prompt${s.prompts === 1 ? '' : 's'}`, `Σ ${short(s.tokens)} today`, ...(hit ? [`⇄ ${hit} cache${alert ? ', low' : ''}`] : [])] : []), ...(s.streak ? [`● ${s.streak}-day streak`] : [])];
    return { text: parts.join(compact ? ' ' : ' · '), alert };
}
export function segmentOf(v, now = new Date()) {
    return { day: fmt(now), prompts: v.ranges.today.prompts, tokens: v.ranges.today.tokens, cacheHit: v.ranges.today.cacheHit, streak: v.streak, syncedAt: now.toISOString() };
}
