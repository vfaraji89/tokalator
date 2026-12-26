// Copied from tokalator-extension-vs/src/core/trends/update.pure.ts by scripts/sync.mjs. Do not edit.
import { recordCost } from '../claudeCodeUsage.pure.js';
import { ClaudeSessionReader, ID_DAYS, compactStore, cutoffDay, mergeRows, ownerIndex, projectHash, rollupSession, setSource, } from './rollup.pure.js';
export function turnPrice(rates) {
    return (model, t, at) => {
        const r = rates(model, new Date(at).toISOString());
        return r ? recordCost({
            id: '', timestamp: '', sessionId: '', cwd: '', model, entrypoint: '', sidechain: false, fast: false,
            inputTokens: t.inputTokens, outputTokens: t.outputTokens, cacheReadTokens: t.cacheReadTokens,
            cacheWrite5mTokens: t.cacheWriteTokens - (t.cacheWrite1hTokens ?? 0), cacheWrite1hTokens: t.cacheWrite1hTokens ?? 0,
        }, r) : undefined;
    };
}
async function readSource(src, io, ownedElsewhere, rates) {
    const reader = new ClaudeSessionReader(ownedElsewhere);
    for (const f of src.files)
        await io.lines(f.path, line => reader.addLine(line, f.sidechain));
    return { facts: reader.facts(turnPrice(rates)) ?? null, ids: reader.idHashes };
}
/** Re-reads only sources whose signature changed, replaces their rows, then compacts history older than the cutoff. A source that cannot be read keeps its old rows and is tried again next time. Returns the number of sources read. */
export async function updateStore(store, sources, io, ctx) {
    const owners = ownerIndex(store);
    const changed = sources
        .filter(s => store.files[s.key]?.sig !== s.sig)
        .sort((a, b) => a.order - b.order || a.key.localeCompare(b.key));
    let read = 0;
    for (const src of changed) {
        const elsewhere = (h) => { const o = owners.get(h); return o !== undefined && o !== src.key; };
        const result = await readSource(src, io, elsewhere, ctx.rates).catch((e) => { if (e.code)
            return null; throw e; });
        if (!result)
            continue;
        read++;
        const { facts, ids } = result;
        const rows = facts ? mergeRows(rollupSession(facts, ctx.rates, projectHash(ctx.projectOf(facts.cwd)))) : [];
        setSource(store, src.key, src.sig, rows, ids);
        for (const id of ids)
            if (!owners.has(id))
                owners.set(id, src.key);
        await io.pause?.();
    }
    compactStore(store, cutoffDay(ctx.now, ctx.keepDays), cutoffDay(ctx.now, ID_DAYS));
    return read;
}
