import { CLASS_LABELS, TASK_CLASSES } from '../advisor/classify.pure.js';
import { pairKey } from '../advisor/learn.pure.js';
import { addRow, emptyRow } from './rollup.pure.js';
import { outcomes } from './outcomes.pure.js';
import { VENDOR_AGENTS, VENDOR_LABELS } from './plans.pure.js';
export const AGENTS = ['claude-code'];
export const WEEKS_PER_MONTH = 365.25 / 12 / 7;
export const EARLY_DAYS = 3;
const DAY_MS = 86_400_000;
const pad = (n) => String(n).padStart(2, '0');
export const dayOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseDay = (day) => { const [y, m, d] = day.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (day, n) => { const d = parseDay(day); return dayOf(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)); };
const daysBetween = (a, b) => Math.round((parseDay(b).getTime() - parseDay(a).getTime()) / DAY_MS);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const short = (day) => { const d = parseDay(day); return `${MONTHS[d.getMonth()]} ${d.getDate()}`; };
export function periodOf(kind, now, offset = 0) {
    if (kind === 'month') {
        const s = new Date(now.getFullYear(), now.getMonth() - offset, 1);
        const e = new Date(s.getFullYear(), s.getMonth() + 1, 1);
        return { kind, start: dayOf(s), end: dayOf(e), label: `${MONTHS[s.getMonth()]} ${s.getFullYear()}`, days: daysBetween(dayOf(s), dayOf(e)) };
    }
    const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7) - offset * 7);
    const start = dayOf(monday);
    const end = addDays(start, 7);
    return { kind, start, end, label: `${short(start)} to ${short(addDays(end, -1))}`, days: 7 };
}
export function totals(rows, p, opts = {}) {
    const out = emptyRow(p.start, 'claude-code', '', opts.project ?? '');
    const through = opts.through ?? p.end;
    for (const r of rows) {
        if (opts.project && r.project !== opts.project)
            continue;
        if (opts.agent && r.agent !== opts.agent)
            continue;
        const inside = r.day.length === 7
            ? p.kind === 'month' && r.day === p.start.slice(0, 7) && through >= p.end
            : r.day >= p.start && r.day < p.end && r.day < through;
        if (inside)
            addRow(out, r);
    }
    return out;
}
export function metric(value, previous, unit, higherIsBetter) {
    const change = value === null || previous === null ? null
        : unit === 'share' ? value - previous
            : previous > 0 ? (value - previous) / previous : null;
    return { value, previous, change, unit, better: change === null || Math.abs(change) < 1e-9 ? null : change > 0 === higherIsBetter };
}
const ratio = (a, b) => (b > 0 ? a / b : null);
const wasteTokens = (t) => Object.values(t.waste).reduce((n, v) => n + (v ?? 0), 0);
export const cacheHit = (t) => ratio(t.cacheReadTokens, t.inputTokens + t.cacheReadTokens + t.cacheWriteTokens);
export const wasteShare = (t) => ratio(wasteTokens(t), t.toolResultTokens + t.harnessTokens);
const lookupThinking = (t) => {
    let thinking = 0;
    let output = 0;
    for (const [k, c] of Object.entries(t.classes))
        if (k.startsWith('lookup|')) {
            thinking += c.thinking;
            output += c.output;
        }
    return ratio(thinking, output);
};
const HARNESS_COMMAND = {
    'unused-plugin': n => `claude plugin disable ${n}`,
    'unused-mcp': n => `claude mcp remove ${n}`,
    'mcp-project-scope': () => '/mcp',
    'mcp-needs-auth': () => '/mcp',
};
const shortName = (name) => (/[\\/]/.test(name) ? name.split(/[\\/]/).filter(Boolean).pop() ?? name : name);
export function harnessChanges(items) {
    return items.filter(r => r.weeklyCost > 0).map(r => ({
        id: `harness:${r.id}:${r.name}`,
        source: 'harness',
        line: `${r.line}: ${shortName(r.name)}`,
        command: HARNESS_COMMAND[r.id]?.(r.name) ?? 'tokalator harness',
        perMonth: { lo: r.weeklyCost * WEEKS_PER_MONTH, hi: r.weeklyCost * WEEKS_PER_MONTH },
    }));
}
export function advisorChanges(items) {
    return items
        .filter(r => r.kind === 'cheaper' && r.savingPerWeek?.unit === 'usd')
        .map(r => ({
        id: `advisor:${r.id}`,
        source: 'advisor',
        line: r.line,
        command: r.copy.join('  ') || 'tokalator advise',
        perMonth: { lo: r.savingPerWeek.lo * WEEKS_PER_MONTH, hi: r.savingPerWeek.hi * WEEKS_PER_MONTH },
    }));
}
export const ADVISOR_DAYS = 30;
/** Advisor aggregates rebuilt from the rollups' task-class cells for the last ADVISOR_DAYS, so no second log scan is needed. */
export function advisorState(rows, now, project, days = ADVISOR_DAYS) {
    const since = addDays(dayOf(now), -days);
    const state = { version: 1, firstTurnAt: 0, lastTurnAt: now.getTime(), classes: {}, counted: {} };
    let first = '';
    for (const r of rows) {
        if (r.day.length !== 10 || r.day < since || (project && r.project !== project))
            continue;
        for (const [k, c] of Object.entries(r.classes)) {
            if (!c.turns)
                continue;
            const [cls, effort] = k.split('|');
            const bucket = (state.classes[cls] ??= {});
            const key = pairKey({ model: r.model, ...(effort ? { effort } : {}) });
            const s = (bucket[key] ??= { turns: 0, successes: 0, errorLoops: 0, durationMs: 0, pricedTurns: 0, costUsd: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, thinkingTokens: 0 });
            s.turns += c.turns;
            s.successes += c.successes;
            s.errorLoops += c.errorLoops;
            s.durationMs += c.durationMs;
            s.pricedTurns += c.pricedTurns;
            s.costUsd += c.cost;
            s.inputTokens += c.input;
            s.outputTokens += c.output;
            s.cacheReadTokens += c.cacheRead;
            s.cacheWriteTokens += c.cacheWrite;
            s.cacheWrite1hTokens = (s.cacheWrite1hTokens ?? 0) + (c.cacheWrite1h ?? 0);
            s.thinkingTokens += c.thinking;
            if (!first || r.day < first)
                first = r.day;
        }
    }
    state.firstTurnAt = first ? parseDay(first).getTime() : 0;
    return state;
}
export function rankChanges(list, n = 3) {
    return [...list].sort((a, b) => b.perMonth.lo - a.perMonth.lo || b.perMonth.hi - a.perMonth.hi || a.id.localeCompare(b.id)).slice(0, n);
}
function mix(rows, p, project, advisor) {
    const pairs = new Map();
    for (const r of rows) {
        if (project && r.project !== project)
            continue;
        const day = totals([r], p);
        for (const [k, c] of Object.entries(day.classes)) {
            const [cls, effort] = k.split('|');
            const key = `${cls}|${r.model}|${effort}`;
            const hit = pairs.get(key) ?? { model: r.model, effort, turns: 0, cost: 0 };
            hit.turns += c.turns;
            hit.cost += c.cost;
            pairs.set(key, hit);
        }
    }
    return TASK_CLASSES.map(cls => {
        const list = [...pairs].filter(([k]) => k.startsWith(cls + '|')).map(([, v]) => v).sort((a, b) => b.turns - a.turns || a.model.localeCompare(b.model));
        const turns = list.reduce((n, x) => n + x.turns, 0);
        const best = advisor.filter(a => a.cls === cls && a.kind === 'cheaper' && a.savingPerWeek?.unit === 'usd')
            .sort((a, b) => b.savingPerWeek.lo - a.savingPerWeek.lo)[0];
        return {
            cls,
            label: CLASS_LABELS[cls],
            turns,
            pairs: list.map(x => ({ ...x, share: turns ? x.turns / turns : 0 })),
            saving: best ? { lo: best.savingPerWeek.lo * WEEKS_PER_MONTH, hi: best.savingPerWeek.hi * WEEKS_PER_MONTH } : null,
        };
    }).filter(m => m.turns > 0);
}
const MONTH_DAYS = 365.25 / 12;
function planCard(pl, rows, p, current, elapsedDays, snapshot) {
    const agents = VENDOR_AGENTS[pl.vendor];
    const t = emptyRow(p.start, agents[0], '', '');
    for (const a of agents)
        addRow(t, totals(rows, p, { agent: a }));
    const scale = p.kind === 'month' ? 1 : 7 / MONTH_DAYS;
    const price = pl.monthly === null ? null : pl.monthly * scale;
    const projectedValue = current && elapsedDays > 0 ? t.cost / elapsedDays * p.days : t.cost;
    const byHour = Array.from({ length: 24 }, (_, h) => t.limitHours[String(h)] ?? 0);
    const peak = byHour.reduce((best, n, h) => (n > 0 && (best < 0 || n > byHour[best]) ? h : best), -1);
    const peakDays = snapshot
        ? Object.entries(snapshot.days).filter(([d, v]) => d >= p.start && d < p.end && Math.max(v.fiveHour, v.sevenDay) >= 90).length
        : 0;
    return {
        vendor: pl.vendor,
        label: pl.billing === 'subscription' && !pl.planId && pl.label === 'Subscription' ? `${VENDOR_LABELS[pl.vendor]} subscription` : `${VENDOR_LABELS[pl.vendor]} ${pl.label}`,
        billing: pl.billing,
        source: pl.source,
        observed: pl.observed,
        price,
        priceSource: pl.priceSource,
        value: t.cost,
        projectedValue,
        ratio: price ? projectedValue / price : null,
        basis: pl.billing === 'subscription' ? 'included' : t.unpricedRequests ? 'unpriced' : 'calculated',
        limits: {
            hits: t.limitHits,
            peakHour: peak < 0 ? null : peak,
            fiveHour: snapshot?.fiveHour?.usedPercentage ?? null,
            sevenDay: snapshot?.sevenDay?.usedPercentage ?? null,
            peakDays,
        },
    };
}
export function buildReport(input) {
    const { rows, kind, now, project } = input;
    const offset = input.offset ?? 0;
    const p = periodOf(kind, now, offset);
    const prev = periodOf(kind, now, offset + 1);
    const today = dayOf(now);
    const complete = today >= p.end;
    const elapsedDays = complete ? p.days : Math.max(0, (now.getTime() - parseDay(p.start).getTime()) / DAY_MS);
    const elapsedWhole = complete ? p.days : daysBetween(p.start, today) + 1;
    const prevThrough = complete ? prev.end : (() => { const d = addDays(prev.start, elapsedWhole); return d < prev.end ? d : prev.end; })();
    const cur = totals(rows, p, { project });
    const old = totals(rows, prev, { project, through: prevThrough });
    const inCur = (d) => d >= p.start && d < p.end;
    const inOld = (d) => d >= prev.start && d < prevThrough;
    const oc = outcomes(cur, input.commits ?? null, input.mergedPrDays ?? null, inCur);
    const oo = outcomes(old, input.commits ?? null, input.mergedPrDays ?? null, inOld);
    const byAgentCost = new Map();
    const series = new Map();
    const bucketOf = (day) => (kind === 'week' ? day : (() => { const d = parseDay(day); return addDays(day, -((d.getDay() + 6) % 7)); })());
    for (let d = p.start; d < p.end; d = kind === 'week' ? addDays(d, 1) : addDays(bucketOf(d), 7)) {
        const b = bucketOf(d);
        series.set(b, { label: kind === 'week' ? ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][(parseDay(b).getDay() + 6) % 7] : short(b < p.start ? p.start : b), start: b, total: 0, future: b > today, byAgent: {} });
    }
    const models = new Map();
    const unpricedModels = new Set();
    let seriesPartial = false;
    for (const r of rows) {
        if (project && r.project !== project)
            continue;
        const t = totals([r], p);
        if (!t.requests && !t.sessions && !t.turns)
            continue;
        byAgentCost.set(r.agent, (byAgentCost.get(r.agent) ?? 0) + t.cost);
        const m = models.get(r.model) ?? { cost: 0, requests: 0 };
        m.cost += t.cost;
        m.requests += t.requests;
        models.set(r.model, m);
        if (t.unpricedRequests)
            unpricedModels.add(r.model);
        if (r.day.length === 7) {
            seriesPartial = true;
            continue;
        }
        const s = series.get(bucketOf(r.day));
        if (s) {
            s.total += t.cost;
            s.byAgent[r.agent] = (s.byAgent[r.agent] ?? 0) + t.cost;
        }
    }
    const byHour = Array.from({ length: 24 }, (_, h) => cur.limitHours[String(h)] ?? 0);
    const peak = byHour.reduce((best, n, h) => (n > 0 && (best < 0 || n > byHour[best]) ? h : best), -1);
    const current = !complete && today >= p.start;
    let forecast = null;
    if (current && elapsedDays > 0) {
        const perDay = cur.cost / elapsedDays;
        const projected = perDay * p.days;
        const budget = input.budget && input.budget > 0 ? (kind === 'month' ? input.budget : input.budget * 7 / MONTH_DAYS) : null;
        forecast = {
            spent: cur.cost, perDay, projected, early: elapsedDays < EARLY_DAYS, budget,
            budgetShare: budget ? cur.cost / budget : null,
            status: !budget ? 'none' : cur.cost > budget ? 'over' : projected > budget ? 'over-pace' : 'ok',
        };
    }
    const plans = (input.plans ?? []).filter(pl => pl.billing !== 'unknown')
        .map(pl => planCard(pl, rows, p, forecast !== null, elapsedDays, input.limits ?? null));
    const totalCost = [...byAgentCost.values()].reduce((n, v) => n + v, 0);
    return {
        period: { ...p, elapsedDays, complete },
        previous: { ...prev, through: prevThrough },
        spend: metric(cur.cost, old.cost, 'usd', false),
        costPerMergedPr: metric(oc.costPerMergedPr, oo.costPerMergedPr, 'usd', false),
        costPerCommit: metric(oc.costPerCommit, oo.costPerCommit, 'usd', false),
        costPerTask: metric(oc.costPerCompletedTask, oo.costPerCompletedTask, 'usd', false),
        cacheHit: metric(cacheHit(cur), cacheHit(old), 'share', true),
        wasteShare: metric(wasteShare(cur), wasteShare(old), 'share', false),
        harnessTokens: metric(ratio(cur.harnessTokens, cur.harnessSessions), ratio(old.harnessTokens, old.harnessSessions), 'tokens', false),
        compactions: metric(cur.compactions, old.compactions, 'count', false),
        compactionFill: ratio(cur.compactionFill, cur.compactions),
        thinkingOnLookups: metric(lookupThinking(cur), lookupThinking(old), 'share', false),
        reworkShare: metric(oc.reworkShare, oo.reworkShare, 'share', false),
        requests: cur.requests,
        sessions: cur.sessions,
        turns: cur.turns,
        tokens: cur.inputTokens + cur.outputTokens + cur.cacheReadTokens + cur.cacheWriteTokens,
        outcomes: oc,
        byAgent: AGENTS.filter(a => byAgentCost.has(a)).map(a => ({ agent: a, cost: byAgentCost.get(a), share: totalCost ? byAgentCost.get(a) / totalCost : 0 })),
        series: [...series.values()],
        seriesPartial,
        models: [...models].map(([model, m]) => ({ model, ...m, share: totalCost ? m.cost / totalCost : 0 })).filter(m => m.requests > 0).sort((a, b) => b.cost - a.cost || b.requests - a.requests),
        unpriced: { requests: cur.unpricedRequests, models: [...unpricedModels].sort() },
        mix: mix(rows, p, project, input.advisor ?? []),
        limits: { hits: cur.limitHits, peakHour: peak < 0 ? null : peak, byHour },
        forecast,
        headline: plans.some(c => c.billing === 'subscription') ? 'value' : 'spend',
        spendBasis: cur.unpricedRequests ? 'unpriced' : 'calculated',
        plans,
        changes: rankChanges(input.changes ?? []),
    };
}
