import { harnessInventory } from './inventory.pure.js';
import { DEFAULT_DAYS, inWindow } from './usage.pure.js';
export function memoCounter(count) {
    const cache = new Map();
    return text => {
        let n = cache.get(text);
        if (n === undefined) {
            n = count(text);
            cache.set(text, n);
        }
        return n;
    };
}
export function carryCost(tokens, requests, rates) {
    const read = rates.cachedInputCostPerMTok ?? rates.inputCostPerMTok;
    const write = rates.cacheWriteCostPerMTok ?? rates.inputCostPerMTok;
    return tokens * (requests * read + write) / 1_000_000;
}
export function harnessCosts(sessions, count, ratesFor, opts = {}) {
    const days = opts.days ?? DEFAULT_DAYS;
    const counter = memoCounter(count);
    const byKey = new Map();
    for (const s of inWindow(sessions, days, opts.now).filter(x => x.requests > 0)) {
        const perModel = s.requestsByModel.size ? Array.from(s.requestsByModel) : [[s.model, s.requests]];
        for (const c of harnessInventory(s, counter).components) {
            const key = `${c.kind}:${c.name}`;
            let row = byKey.get(key);
            if (!row) {
                row = { kind: c.kind, name: c.name, tokens: 0, sessions: 0, requests: 0, cost: 0, weeklyCost: 0, priced: true };
                byKey.set(key, row);
            }
            row.tokens = Math.max(row.tokens, c.tokens);
            row.sessions++;
            if (s.cwd && !row.projects?.includes(s.cwd))
                row.projects = [...(row.projects ?? []), s.cwd];
            row.requests += s.requests;
            for (const [model, requests] of perModel) {
                const rates = ratesFor(model, s.end);
                if (rates)
                    row.cost += carryCost(c.tokens, requests, rates);
                else
                    row.priced = false;
            }
        }
    }
    const rows = Array.from(byKey.values());
    for (const r of rows) {
        r.weeklyCost = r.cost * 7 / days;
        if (opts.contextWindow)
            r.share = r.tokens / opts.contextWindow;
    }
    return rows.sort((a, b) => b.weeklyCost - a.weeklyCost || b.tokens - a.tokens);
}
