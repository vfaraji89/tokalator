/**
 * Claude model profiles for Tokalator MCP, generated from the extension catalog (npm run sync).
 */

import { CLAUDE_CATALOG, DEFAULT_MODEL_ID } from './catalog.generated.js';
import { modelKey, windowFor } from './claudeCodeUsage.pure.js';

export interface ModelProfile {
  id: string;
  label: string;
  provider: 'anthropic';
  contextWindow: number;
  maxOutput: number;
}

export const MODEL_PROFILES: ModelProfile[] = CLAUDE_CATALOG.map(m => ({
  id: m.id,
  label: m.label,
  provider: 'anthropic',
  contextWindow: m.contextWindow,
  maxOutput: m.maxOutput,
}));

export { DEFAULT_MODEL_ID };

/** Exact match on the normalized id or label (see modelKey). */
export function findModel(query: string): ModelProfile | undefined {
  const q = modelKey(query);
  if (!q) return undefined;
  const hit = MODEL_PROFILES.find(m => modelKey(m.id) === q) ?? MODEL_PROFILES.find(m => modelKey(m.label) === q);
  const window = hit ? windowFor(query, hit.contextWindow) : 0;
  return hit && window !== hit.contextWindow ? { ...hit, contextWindow: window } : hit;
}

/** The requested model, the default when none is given, or undefined for an unknown id. */
export function pickModel(id?: string): ModelProfile | undefined {
  return id ? findModel(id) : MODEL_PROFILES.find(m => m.id === DEFAULT_MODEL_ID);
}

export const clip = (s: string, max = 200) => (s.length > max ? `${s.slice(0, max)}...` : s);

export const unknownModel = (id = '') => `Unknown model "${clip(id, 100)}". Run list_models for supported ids.`;
