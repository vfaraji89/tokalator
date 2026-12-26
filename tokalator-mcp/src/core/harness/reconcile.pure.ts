// Copied from tokalator-extension-vs/src/core/harness/reconcile.pure.ts by scripts/sync.mjs. Do not edit.
import { CostState } from './session.pure.js';

export interface ModelDelta {
  model: string;
  reported: number;
  computed: number;
  delta: number;
}

export interface Reconciliation {
  reported: number;
  computed: number;
  delta: number;
  deltaShare: number;
  exceeds: boolean;
  models: ModelDelta[];
}

export const RECONCILE_TOLERANCE = 0.05;

export function reconcile(state: CostState | null, computedByModel: Record<string, number>): Reconciliation | null {
  if (!state || state.totalCostUSD <= 0) return null;
  const names = new Set([...Object.keys(state.modelUsage), ...Object.keys(computedByModel)]);
  const models = Array.from(names).map(model => {
    const reported = state.modelUsage[model]?.costUSD ?? 0;
    const computed = computedByModel[model] ?? 0;
    return { model, reported, computed, delta: computed - reported };
  }).sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
  const computed = Object.values(computedByModel).reduce((n, v) => n + v, 0);
  const delta = computed - state.totalCostUSD;
  const deltaShare = Math.abs(delta) / state.totalCostUSD;
  return { reported: state.totalCostUSD, computed, delta, deltaShare, exceeds: deltaShare > RECONCILE_TOLERANCE, models };
}
