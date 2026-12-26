// Copied from tokalator-extension-vs/src/core/tokalog/ledger.pure.ts by scripts/sync.mjs. Do not edit.
/**
 * Tokalog ledger: daily Claude Code usage kept after Claude Code deletes its transcripts.
 * Holds counts, sums and project folder names. No prompt text, file paths or keys.
 */
import type { TrendsStore } from '../trends/rollup.pure.js';
import { cloneRow, emptyStore } from '../trends/rollup.pure.js';

export const TOKALOG_VERSION = '0.26.0';
export const LEDGER_SCHEMA = 1;
export const LEDGER_KEEP_DAYS = 800;

export interface Ledger {
  schema: number;
  store: TrendsStore;
  names: Record<string, string>;
  syncedAt: string | null;
}

export const emptyLedger = (): Ledger => ({ schema: LEDGER_SCHEMA, store: emptyStore(), names: {}, syncedAt: null });

export function parseLedger(text: string): Ledger {
  const l = JSON.parse(text) as Ledger;
  if (typeof l?.schema === 'number' && l.schema > LEDGER_SCHEMA) throw new Error(`The Tokalog ledger was written by a newer version (schema ${l.schema}). Update Tokalog.`);
  if (l?.schema !== LEDGER_SCHEMA || !l.store || typeof l.store.files !== 'object' || !Array.isArray(l.store.months)) throw new SyntaxError('not a Tokalog ledger');
  return { schema: l.schema, store: l.store, names: l.names ?? {}, syncedAt: l.syncedAt ?? null };
}

/** Adds Claude Code history the ledger does not have yet from a trends store. Returns the number of sessions added. */
export function importTrends(ledger: Ledger, from: Pick<TrendsStore, 'files' | 'months'>): number {
  let added = 0;
  for (const [key, f] of Object.entries(from.files)) {
    if (ledger.store.files[key] || !f.rows.length || f.rows.some(r => r.agent !== 'claude-code')) continue;
    ledger.store.files[key] = { ...f, sig: '', rows: f.rows.map(cloneRow) };
    added++;
  }
  if (!ledger.store.months.length) {
    ledger.store.months = from.months.filter(r => r.agent === 'claude-code').map(cloneRow);
    for (const [key, f] of Object.entries(from.files)) if (f.sealed && !ledger.store.files[key]) ledger.store.files[key] = { ...f, rows: [] };
  }
  return added;
}
