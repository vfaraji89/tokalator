import * as vscode from 'vscode';
import { priceAt, type PriceChange } from './claudeCodeUsage.pure';
import {
  ModelProfile,
  MODEL_PROFILES,
  DEFAULT_MODEL_ID,
  BUNDLED_UPDATED_AT,
  findModel as findInList,
  getModel as getFromList,
} from './modelProfiles';

export interface CatalogMeta {
  updatedAt: string;
  source: 'bundled' | 'remote';
  lastSyncAt: string | null;
  lastFetchError: string | null;
}

let activeCatalog: ModelProfile[] = MODEL_PROFILES;
let meta: CatalogMeta = {
  updatedAt: BUNDLED_UPDATED_AT,
  source: 'bundled',
  lastSyncAt: null,
  lastFetchError: null,
};

const emitter = new vscode.EventEmitter<CatalogMeta>();
export const onDidChangeCatalog = emitter.event;

let resolved: { day: string; from: ModelProfile[]; list: ModelProfile[] } | null = null;

/** The active catalog at today's prices: dated priceChanges already applied. */
export function getActiveCatalog(): ModelProfile[] {
  const day = new Date().toISOString().slice(0, 10);
  if (!resolved || resolved.day !== day || resolved.from !== activeCatalog) resolved = { day, from: activeCatalog, list: activeCatalog.map(m => priceAt(m)) };
  return resolved.list;
}

export function getCatalogMeta(): CatalogMeta {
  return { ...meta };
}

export function getModel(id: string): ModelProfile {
  return getFromList(id, getActiveCatalog());
}

/** The profile for a saved setting. An id the catalog lacks gets no window and no price, never another model's. */
export function modelOrUnknown(id: string): ModelProfile {
  return findInList(id, activeCatalog) ?? {
    id, label: `Unknown model (${id.slice(0, 40)})`, provider: 'other', contextWindow: 0, maxOutput: 0,
    inputCostPerMTok: 0, outputCostPerMTok: 0, priceSource: 'pending', verifiedAt: '',
  };
}

export function findModel(query: string): ModelProfile | undefined {
  return findInList(query, getActiveCatalog());
}

export { DEFAULT_MODEL_ID };

/**
 * Merge the Claude models of a remote payload onto the bundled catalog.
 * Bundled profiles are the baseline; remote entries override matching ids
 * and can introduce new ids. Unknown ids from remote are added with required
 * fields filled from the remote payload itself. A payload older than the
 * bundled catalog is ignored, so a stale cache cannot bring old prices back.
 */
export function applyRemotePayload(payload: RemoteCatalogPayload): void {
  if (!(Date.parse(payload.updatedAt) >= Date.parse(BUNDLED_UPDATED_AT))) return;
  const byId = new Map<string, ModelProfile>();
  for (const m of MODEL_PROFILES) {
    byId.set(m.id, m);
  }

  const n = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined);
  for (const r of payload.models) {
    const base = byId.get(r.id);
    if ((r.provider ?? base?.provider) !== 'anthropic') continue;
    const contextWindow = n(r.contextWindow) || base?.contextWindow;
    const inputCostPerMTok = n(r.inputCostPerMTok) ?? base?.inputCostPerMTok;
    const outputCostPerMTok = n(r.outputCostPerMTok) ?? base?.outputCostPerMTok;
    if (!contextWindow || inputCostPerMTok === undefined || outputCostPerMTok === undefined) continue;
    const merged: ModelProfile = {
      id: r.id,
      label: r.label ?? base?.label ?? r.id,
      provider: 'anthropic',
      contextWindow,
      maxOutput: n(r.maxOutput) ?? base?.maxOutput ?? 4096,
      inputCostPerMTok,
      outputCostPerMTok,
      cachedInputCostPerMTok: n(r.cachedInputCostPerMTok) ?? base?.cachedInputCostPerMTok,
      cacheWriteCostPerMTok: n(r.cacheWriteCostPerMTok) ?? base?.cacheWriteCostPerMTok,
      fastMultiplier: n(r.fastMultiplier) ?? base?.fastMultiplier,
      longContext: r.longContext ?? base?.longContext,
      priceSource: r.priceSource ?? base?.priceSource ?? 'verified',
      verifiedAt: r.verifiedAt ?? base?.verifiedAt ?? payload.updatedAt,
      featured: r.featured ?? base?.featured,
      priceChanges: r.priceChanges ?? base?.priceChanges,
    };
    byId.set(r.id, merged);
  }

  activeCatalog = Array.from(byId.values());
  meta = {
    updatedAt: payload.updatedAt,
    source: 'remote',
    lastSyncAt: new Date().toISOString(),
    lastFetchError: null,
  };
  emitter.fire(meta);
}

export function recordFetchError(error: string): void {
  meta = {
    ...meta,
    lastSyncAt: new Date().toISOString(),
    lastFetchError: error,
  };
  emitter.fire(meta);
}

export function resetToBundled(): void {
  activeCatalog = MODEL_PROFILES;
  meta = {
    updatedAt: BUNDLED_UPDATED_AT,
    source: 'bundled',
    lastSyncAt: null,
    lastFetchError: null,
  };
  emitter.fire(meta);
}

export interface RemoteCatalogPayload {
  schemaVersion: number;
  updatedAt: string;
  source?: string;
  defaultModelId?: string;
  models: RemoteModelEntry[];
}

export interface RemoteModelEntry {
  id: string;
  label?: string;
  provider?: string;
  contextWindow?: number;
  maxOutput?: number;
  inputCostPerMTok?: number;
  outputCostPerMTok?: number;
  cachedInputCostPerMTok?: number;
  cacheWriteCostPerMTok?: number;
  fastMultiplier?: number;
  longContext?: ModelProfile['longContext'];
  priceSource?: ModelProfile['priceSource'];
  verifiedAt?: string;
  featured?: boolean;
  priceChanges?: PriceChange[];
}
