/**
 * Codegen: reads the Claude models in models.json → writes modelProfiles.ts + updates package.json enum.
 *
 * Usage:
 *   npm run generate-models
 *
 * When a model is deprecated or a new one is released:
 *   1. Edit models.json
 *   2. Run: npm run generate-models
 *   3. Commit both files
 */

import * as fs from 'fs';
import * as path from 'path';

type PriceSource = 'verified' | 'pending' | 'stale';

interface LongContext {
  threshold: number;
  inputMultiplier: number;
  outputMultiplier: number;
}

interface ModelEntry {
  id: string;
  label: string;
  provider: 'anthropic' | 'openai' | 'google' | 'other';
  contextWindow: number;
  maxOutput: number;
  inputCostPerMTok: number;
  outputCostPerMTok: number;
  cachedInputCostPerMTok?: number;
  cacheWriteCostPerMTok?: number;
  fastMultiplier?: number;
  longContext?: LongContext;
  featured?: boolean;
  priceSource?: PriceSource;
  verifiedAt?: string;
  priceChanges?: PriceChange[];
}

interface PriceChange {
  effectiveFrom: string;
  input: number;
  output: number;
  cacheRead?: number;
  cacheWrite?: number;
  longContext?: LongContext | null;
  source: string;
  note?: string;
}

interface ModelsConfig {
  schemaVersion?: number;
  updatedAt?: string;
  source?: string;
  defaultModelId: string;
  models: ModelEntry[];
}

const root = path.join(__dirname, '..');
const modelsJsonPath = path.join(root, 'models.json');
const profilesTsPath = path.join(root, 'src', 'core', 'modelProfiles.ts');
const packageJsonPath = path.join(root, 'package.json');

// ─── Load source of truth ────────────────────────────────────────────────────

const config: ModelsConfig = JSON.parse(fs.readFileSync(modelsJsonPath, 'utf8'));
const { defaultModelId } = config;
const models = config.models.filter(m => m.provider === 'anthropic');

if (!models.find(m => m.id === defaultModelId)) {
  console.error(`defaultModelId "${defaultModelId}" not found in models array`);
  process.exit(1);
}

// Validate every model has required cost fields
for (const m of models) {
  if (typeof m.inputCostPerMTok !== 'number' || typeof m.outputCostPerMTok !== 'number') {
    console.error(`Model "${m.id}" is missing inputCostPerMTok or outputCostPerMTok`);
    process.exit(1);
  }
}

for (const m of models) {
  for (const c of m.priceChanges ?? []) {
    const problem =
      !/^\d{4}-\d{2}-\d{2}$/.test(c.effectiveFrom) ? 'effectiveFrom must be YYYY-MM-DD'
        : typeof c.input !== 'number' || typeof c.output !== 'number' ? 'input and output are required'
          : m.cachedInputCostPerMTok !== undefined && typeof c.cacheRead !== 'number' ? 'cacheRead is required because the model has a cached input price'
            : m.cacheWriteCostPerMTok !== undefined && typeof c.cacheWrite !== 'number' ? 'cacheWrite is required because the model has a cache write price'
              : !/^https:\/\//.test(c.source ?? '') ? 'source must be the pricing page URL'
                : '';
    if (problem) {
      console.error(`Model "${m.id}" price change ${c.effectiveFrom}: ${problem}`);
      process.exit(1);
    }
  }
}

// ─── Generate modelProfiles.ts ───────────────────────────────────────────────

function quote(s: string, width: number): string {
  return `'${s}'`.padEnd(width + 2);
}

const longestId    = Math.max(...models.map(m => m.id.length));
const longestLabel = Math.max(...models.map(m => m.label.length));

const byProvider = models.reduce<Record<string, ModelEntry[]>>((acc, m) => {
  (acc[m.provider] ??= []).push(m);
  return acc;
}, {});

const providerOrder = ['anthropic', 'openai', 'google', 'other'];
const providerNames: Record<string, string> = {
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  google: 'Google',
  other: 'Other',
};

function fmtPrice(n: number): string {
  return n.toFixed(n < 1 ? 3 : 2);
}

let profileLines = '';
for (const provider of providerOrder) {
  const group = byProvider[provider];
  if (!group?.length) continue;

  profileLines += `\n  // ${providerNames[provider]}\n`;
  for (const m of group) {
    const id    = quote(m.id, longestId);
    const label = quote(m.label, longestLabel);
    const prov  = `'${m.provider}'`.padEnd(13);
    const cw    = String(m.contextWindow).padStart(7);
    const mo    = String(m.maxOutput).padStart(6);
    const inC   = fmtPrice(m.inputCostPerMTok).padStart(6);
    const outC  = fmtPrice(m.outputCostPerMTok).padStart(6);
    const ps    = m.priceSource ?? 'verified';
    const va    = m.verifiedAt ?? '';
    const cache = m.cachedInputCostPerMTok !== undefined
      ? `, cachedInputCostPerMTok: ${fmtPrice(m.cachedInputCostPerMTok)}`
      : '';
    const write = m.cacheWriteCostPerMTok !== undefined
      ? `, cacheWriteCostPerMTok: ${fmtPrice(m.cacheWriteCostPerMTok)}`
      : '';
    const fast  = m.fastMultiplier !== undefined ? `, fastMultiplier: ${m.fastMultiplier}` : '';
    const lc    = m.longContext
      ? `, longContext: { threshold: ${m.longContext.threshold}, inputMultiplier: ${m.longContext.inputMultiplier}, outputMultiplier: ${m.longContext.outputMultiplier} }`
      : '';
    const feat  = m.featured ? ', featured: true' : '';
    const pc    = m.priceChanges?.length ? `, priceChanges: ${JSON.stringify(m.priceChanges)}` : '';
    profileLines += `  { id: ${id}, label: ${label}, provider: ${prov}, contextWindow: ${cw}, maxOutput: ${mo}, inputCostPerMTok: ${inC}, outputCostPerMTok: ${outC}${cache}${write}${fast}${lc}, priceSource: '${ps}', verifiedAt: '${va}'${feat}${pc} },\n`;
  }
}

const schemaVersion = config.schemaVersion ?? 1;
const updatedAt = config.updatedAt ?? new Date().toISOString();

const tsContent = `/**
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

export const BUNDLED_SCHEMA_VERSION = ${schemaVersion};
export const BUNDLED_UPDATED_AT = '${updatedAt}';

export const MODEL_PROFILES: ModelProfile[] = [${profileLines}];

export const DEFAULT_MODEL_ID = '${defaultModelId}';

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
`;

fs.writeFileSync(profilesTsPath, tsContent, 'utf8');
console.log(`Wrote ${path.relative(root, profilesTsPath)} (${models.length} models)`);

// ─── Update package.json enum ────────────────────────────────────────────────

function fmtWindowShort(n: number): string {
  if (n >= 900000) return `${+(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1000)   return `${Math.round(n / 1000)}K`;
  return `${n}`;
}

const pkg = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));

const modelConfig = pkg.contributes?.configuration?.properties?.['tokalator.model'];
if (!modelConfig) {
  console.error('Could not find tokalator.model in package.json contributes.configuration');
  process.exit(1);
}

modelConfig.default         = defaultModelId;
modelConfig.enum            = models.map(m => m.id);
modelConfig.enumDescriptions = models.map(m =>
  `${m.label} — ${fmtWindowShort(m.contextWindow)} tokens — $${fmtPrice(m.inputCostPerMTok)}/$${fmtPrice(m.outputCostPerMTok)} per MTok`
);

fs.writeFileSync(packageJsonPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
console.log(`Updated package.json enum (${models.length} entries)`);

// ─── Summary ─────────────────────────────────────────────────────────────────

const byProv = models.reduce<Record<string, number>>((acc, m) => {
  acc[m.provider] = (acc[m.provider] ?? 0) + 1;
  return acc;
}, {});

console.log(`\nModel breakdown:`);
for (const [prov, count] of Object.entries(byProv)) {
  console.log(`  ${providerNames[prov] ?? prov}: ${count}`);
}
console.log(`  Total: ${models.length}`);
