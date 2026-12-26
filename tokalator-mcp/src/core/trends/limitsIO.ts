// Copied from tokalator-extension-vs/src/core/trends/limitsIO.ts by scripts/sync.mjs. Do not edit.
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { UsageRates } from '../claudeCodeUsage.pure.js';
import type { TokenCounts } from '../advisor/features.pure.js';
import type { LimitSnapshot } from './plans.pure.js';
import { statuslineInstalled, type Profile } from './limits.pure.js';
import { limitsCachePath } from './sources.js';

export async function claudeLimitInputs(): Promise<{ snapshot: LimitSnapshot | null; installed: boolean }> {
  const read = (file: string) => fs.promises.readFile(file, 'utf8').catch(() => '');
  const config = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  const [cache, settings] = await Promise.all([read(limitsCachePath()), read(path.join(config, 'settings.json'))]);
  let snapshot: LimitSnapshot | null = null;
  try { snapshot = JSON.parse(cache); } catch { /* no statusline data yet */ }
  return { snapshot: snapshot?.days ? snapshot : null, installed: statuslineInstalled(settings) };
}

export interface CatalogRate extends UsageRates { id: string; provider?: string }

/** The session's own token profile per turn, priced at its model and at the newest Sonnet and Haiku in the catalog. */
export function sessionProfile(
  session: { model: string; modelId: string | null; turnCount: number; inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number } | null | undefined,
  catalog: CatalogRate[],
  find: (model: string) => CatalogRate | undefined,
  effort?: string,
  effortCost?: Record<string, number>,
): Profile | undefined {
  if (!session || session.turnCount < 1) return undefined;
  const n = session.turnCount;
  const perTurn: TokenCounts = {
    inputTokens: session.inputTokens / n, outputTokens: session.outputTokens / n,
    cacheReadTokens: session.cacheReadTokens / n, cacheWriteTokens: session.cacheWriteTokens / n,
  };
  const current = find(session.modelId ?? session.model);
  const pick = (family: string) => catalog.find(m => (m.provider ?? 'anthropic') === 'anthropic' && m.id.includes(family));
  const alternatives = ['sonnet', 'haiku'].map(pick).filter((m): m is CatalogRate => !!m && m.id !== current?.id).map(m => ({ id: m.id, rates: m }));
  return { model: current?.id ?? session.model, ...(effort ? { effort } : {}), perTurn, alternatives, ...(current ? { rates: current } : {}), ...(effortCost ? { effortCost } : {}) };
}
