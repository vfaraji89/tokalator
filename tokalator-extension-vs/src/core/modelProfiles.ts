/**
 * Known AI model profiles with context window, pricing, and metadata.
 * DO NOT EDIT BY HAND — generated from models.json.
 * Run: npm run generate-models
 */

import { modelKey, windowFor, type PriceChange } from './claudeCodeUsage.pure';

export type PriceSource = 'verified' | 'pending' | 'stale';

export interface LongContext {
  threshold: number;
  inputMultiplier: number;
  outputMultiplier: number;
}

export interface ModelProfile {
  id: string;
  label: string;
  provider: 'anthropic' | 'other';
  contextWindow: number;
  maxOutput: number;
  inputCostPerMTok: number;
  outputCostPerMTok: number;
  cachedInputCostPerMTok?: number;
  cacheWriteCostPerMTok?: number;
  fastMultiplier?: number;
  longContext?: LongContext;
  priceSource: PriceSource;
  verifiedAt: string;
  featured?: boolean;
  priceChanges?: PriceChange[];
}

export const BUNDLED_SCHEMA_VERSION = 2;
export const BUNDLED_UPDATED_AT = '2026-12-26T00:00:00Z';

export const MODEL_PROFILES: ModelProfile[] = [
  // Anthropic
  { id: 'claude-fable-5-2' , label: 'Claude Fable 5.2' , provider: 'anthropic'  , contextWindow: 1000000, maxOutput: 128000, inputCostPerMTok:   8.00, outputCostPerMTok:  40.00, cachedInputCostPerMTok: 0.200, cacheWriteCostPerMTok: 10.00, fastMultiplier: 2, priceSource: 'verified', verifiedAt: '2026-12-26', featured: true },
  { id: 'claude-mythos-5-2', label: 'Claude Mythos 5.2', provider: 'anthropic'  , contextWindow: 1000000, maxOutput: 128000, inputCostPerMTok:   8.00, outputCostPerMTok:  40.00, cachedInputCostPerMTok: 0.200, cacheWriteCostPerMTok: 10.00, fastMultiplier: 2, priceSource: 'verified', verifiedAt: '2026-12-26' },
  { id: 'claude-fable-5-1' , label: 'Claude Fable 5.1' , provider: 'anthropic'  , contextWindow: 1000000, maxOutput: 128000, inputCostPerMTok:  10.00, outputCostPerMTok:  50.00, cachedInputCostPerMTok: 0.250, cacheWriteCostPerMTok: 12.50, priceSource: 'verified', verifiedAt: '2026-12-26' },
  { id: 'claude-mythos-5-1', label: 'Claude Mythos 5.1', provider: 'anthropic'  , contextWindow: 1000000, maxOutput: 128000, inputCostPerMTok:  10.00, outputCostPerMTok:  50.00, cachedInputCostPerMTok: 0.250, cacheWriteCostPerMTok: 12.50, priceSource: 'verified', verifiedAt: '2026-12-26' },
  { id: 'claude-fable-5'   , label: 'Claude Fable 5'   , provider: 'anthropic'  , contextWindow: 1000000, maxOutput: 128000, inputCostPerMTok:  10.00, outputCostPerMTok:  50.00, cachedInputCostPerMTok: 1.00, cacheWriteCostPerMTok: 12.50, priceSource: 'verified', verifiedAt: '2026-12-26' },
  { id: 'claude-mythos-5'  , label: 'Claude Mythos 5'  , provider: 'anthropic'  , contextWindow: 1000000, maxOutput: 128000, inputCostPerMTok:  10.00, outputCostPerMTok:  50.00, cachedInputCostPerMTok: 1.00, cacheWriteCostPerMTok: 12.50, priceSource: 'verified', verifiedAt: '2026-12-26' },
  { id: 'claude-opus-5-6'  , label: 'Claude Opus 5.6'  , provider: 'anthropic'  , contextWindow: 1000000, maxOutput: 128000, inputCostPerMTok:   4.00, outputCostPerMTok:  20.00, cachedInputCostPerMTok: 0.200, cacheWriteCostPerMTok: 5.00, fastMultiplier: 2, priceSource: 'verified', verifiedAt: '2026-12-26', featured: true },
  { id: 'claude-opus-5-5'  , label: 'Claude Opus 5.5'  , provider: 'anthropic'  , contextWindow: 1000000, maxOutput: 128000, inputCostPerMTok:   4.00, outputCostPerMTok:  20.00, cachedInputCostPerMTok: 0.200, cacheWriteCostPerMTok: 5.00, fastMultiplier: 2, priceSource: 'verified', verifiedAt: '2026-12-26' },
  { id: 'claude-opus-5'    , label: 'Claude Opus 5'    , provider: 'anthropic'  , contextWindow: 1000000, maxOutput: 128000, inputCostPerMTok:   5.00, outputCostPerMTok:  25.00, cachedInputCostPerMTok: 0.500, cacheWriteCostPerMTok: 6.25, fastMultiplier: 2, priceSource: 'verified', verifiedAt: '2026-12-26', featured: true },
  { id: 'claude-opus-4.8'  , label: 'Claude Opus 4.8'  , provider: 'anthropic'  , contextWindow: 1000000, maxOutput: 128000, inputCostPerMTok:   5.00, outputCostPerMTok:  25.00, cachedInputCostPerMTok: 0.500, cacheWriteCostPerMTok: 6.25, fastMultiplier: 2, priceSource: 'verified', verifiedAt: '2026-12-26' },
  { id: 'claude-opus-4.7'  , label: 'Claude Opus 4.7'  , provider: 'anthropic'  , contextWindow: 1000000, maxOutput: 128000, inputCostPerMTok:   5.00, outputCostPerMTok:  25.00, cachedInputCostPerMTok: 0.500, cacheWriteCostPerMTok: 6.25, priceSource: 'verified', verifiedAt: '2026-12-26' },
  { id: 'claude-opus-4.6'  , label: 'Claude Opus 4.6'  , provider: 'anthropic'  , contextWindow: 1000000, maxOutput: 128000, inputCostPerMTok:   5.00, outputCostPerMTok:  25.00, cachedInputCostPerMTok: 0.500, cacheWriteCostPerMTok: 6.25, priceSource: 'verified', verifiedAt: '2026-12-26' },
  { id: 'claude-opus-4.5'  , label: 'Claude Opus 4.5'  , provider: 'anthropic'  , contextWindow:  200000, maxOutput:  64000, inputCostPerMTok:   5.00, outputCostPerMTok:  25.00, cachedInputCostPerMTok: 0.500, cacheWriteCostPerMTok: 6.25, priceSource: 'verified', verifiedAt: '2026-12-26' },
  { id: 'claude-sonnet-5-6', label: 'Claude Sonnet 5.6', provider: 'anthropic'  , contextWindow: 1000000, maxOutput: 128000, inputCostPerMTok:   2.00, outputCostPerMTok:  10.00, cachedInputCostPerMTok: 0.100, cacheWriteCostPerMTok: 2.50, priceSource: 'verified', verifiedAt: '2026-12-26', featured: true },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', provider: 'anthropic'  , contextWindow: 1000000, maxOutput: 128000, inputCostPerMTok:   2.00, outputCostPerMTok:  10.00, cachedInputCostPerMTok: 0.100, cacheWriteCostPerMTok: 2.50, priceSource: 'verified', verifiedAt: '2026-12-26' },
  { id: 'claude-sonnet-5'  , label: 'Claude Sonnet 5'  , provider: 'anthropic'  , contextWindow: 1000000, maxOutput: 128000, inputCostPerMTok:   2.00, outputCostPerMTok:  10.00, cachedInputCostPerMTok: 0.200, cacheWriteCostPerMTok: 2.50, priceSource: 'verified', verifiedAt: '2026-12-26' },
  { id: 'claude-sonnet-4.6', label: 'Claude Sonnet 4.6', provider: 'anthropic'  , contextWindow: 1000000, maxOutput: 128000, inputCostPerMTok:   3.00, outputCostPerMTok:  15.00, cachedInputCostPerMTok: 0.300, cacheWriteCostPerMTok: 3.75, priceSource: 'verified', verifiedAt: '2026-12-26' },
  { id: 'claude-sonnet-4.5', label: 'Claude Sonnet 4.5', provider: 'anthropic'  , contextWindow:  200000, maxOutput:  64000, inputCostPerMTok:   3.00, outputCostPerMTok:  15.00, cachedInputCostPerMTok: 0.300, cacheWriteCostPerMTok: 3.75, priceSource: 'verified', verifiedAt: '2026-12-26' },
  { id: 'claude-haiku-5-5' , label: 'Claude Haiku 5.5' , provider: 'anthropic'  , contextWindow: 1000000, maxOutput: 128000, inputCostPerMTok:  0.100, outputCostPerMTok:  0.500, cachedInputCostPerMTok: 0.010, cacheWriteCostPerMTok: 0.125, longContext: { threshold: 100000, inputMultiplier: 5, outputMultiplier: 5 }, priceSource: 'verified', verifiedAt: '2026-12-26', featured: true },
  { id: 'claude-haiku-4.5' , label: 'Claude Haiku 4.5' , provider: 'anthropic'  , contextWindow:  200000, maxOutput:  64000, inputCostPerMTok:   1.00, outputCostPerMTok:   5.00, cachedInputCostPerMTok: 0.100, cacheWriteCostPerMTok: 1.25, priceSource: 'verified', verifiedAt: '2026-12-26' },
];

export const DEFAULT_MODEL_ID = 'claude-opus-5-6';

/**
 * Exact match on the normalized id or label (see modelKey). Unknown ids return undefined.
 */
export function findModel(
  query: string,
  catalog: ModelProfile[] = MODEL_PROFILES,
): ModelProfile | undefined {
  const q = modelKey(query);
  if (!q) return undefined;
  const hit = catalog.find(m => modelKey(m.id) === q) ?? catalog.find(m => modelKey(m.label) === q);
  const window = hit ? windowFor(query, hit.contextWindow) : 0;
  return hit && window !== hit.contextWindow ? { ...hit, contextWindow: window } : hit;
}

/**
 * The budget model for a saved setting: the matching profile, or the default when the setting
 * names a model the catalog no longer has. Use findModel for ids read from logs.
 */
export function getModel(
  id: string,
  catalog: ModelProfile[] = MODEL_PROFILES,
): ModelProfile {
  return findModel(id, catalog)
    ?? catalog.find(m => m.id === DEFAULT_MODEL_ID)
    ?? MODEL_PROFILES.find(m => m.id === DEFAULT_MODEL_ID)!;
}

/**
 * Models flagged for prominent display in the dashboard picker.
 */
export function getFeaturedModels(
  catalog: ModelProfile[] = MODEL_PROFILES,
): ModelProfile[] {
  const featured = catalog.filter(m => m.featured);
  return featured.length ? featured : catalog;
}
