import { cloneRow, emptyStore } from '../trends/rollup.pure.js';
export const TOKALOG_VERSION = '0.26.0';
export const LEDGER_SCHEMA = 1;
export const LEDGER_KEEP_DAYS = 800;
export const emptyLedger = () => ({ schema: LEDGER_SCHEMA, store: emptyStore(), names: {}, syncedAt: null });
export function parseLedger(text) {
    const l = JSON.parse(text);
    if (typeof l?.schema === 'number' && l.schema > LEDGER_SCHEMA)
        throw new Error(`The Tokalog ledger was written by a newer version (schema ${l.schema}). Update Tokalog.`);
    if (l?.schema !== LEDGER_SCHEMA || !l.store || typeof l.store.files !== 'object' || !Array.isArray(l.store.months))
        throw new SyntaxError('not a Tokalog ledger');
    return { schema: l.schema, store: l.store, names: l.names ?? {}, syncedAt: l.syncedAt ?? null };
}
/** Adds Claude Code history the ledger does not have yet from a trends store. Returns the number of sessions added. */
export function importTrends(ledger, from) {
    let added = 0;
    for (const [key, f] of Object.entries(from.files)) {
        if (ledger.store.files[key] || !f.rows.length || f.rows.some(r => r.agent !== 'claude-code'))
            continue;
        ledger.store.files[key] = { ...f, sig: '', rows: f.rows.map(cloneRow) };
        added++;
    }
    if (!ledger.store.months.length) {
        ledger.store.months = from.months.filter(r => r.agent === 'claude-code').map(cloneRow);
        for (const [key, f] of Object.entries(from.files))
            if (f.sealed && !ledger.store.files[key])
                ledger.store.files[key] = { ...f, rows: [] };
    }
    return added;
}
