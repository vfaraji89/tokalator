import { createReadStream } from 'node:fs';
import { sep } from 'node:path';
import { createInterface } from 'node:readline';
import { z } from 'zod';
import { CLAUDE_CATALOG } from '../core/catalog.generated.js';
import { ClaudeCodeUsageCollector, type PricedModel, groupUsage, modelKey, priceAt } from '../core/claudeCodeUsage.pure.js';
import { HarnessSessionCollector, type HarnessSession, type TokenCounter } from '../core/harness/session.pure.js';
import { harnessInventory, type HarnessInventory } from '../core/harness/inventory.pure.js';
import { harnessUsage, MIN_SESSIONS } from '../core/harness/usage.pure.js';
import { harnessCosts, memoCounter, type ComponentCost } from '../core/harness/economics.pure.js';
import { recommendations, type Recommendation } from '../core/harness/recommend.pure.js';
import { sessionWaste as findWaste, type WasteFinding } from '../core/harness/waste.pure.js';
import { reconcile, type Reconciliation } from '../core/harness/reconcile.pure.js';
import { bar, ui } from '../core/ui.js';
import { logFiles, nothingFound, recentProjects, resolveProject } from './claudeCodeUsage.js';

export const harnessReportSchema = {
  days: z.number().int().min(1).max(90).optional().describe('Days of sessions (default 14)'),
  project: z.string().max(4096).optional().describe('Project directory. Pass the current working directory; the default is where the session started'),
};

export const sessionWasteSchema = {
  session: z.string().max(200).optional().describe('Session id or prefix (default: latest)'),
  project: z.string().max(4096).optional().describe('Project directory. Pass the current working directory; the default is where the session started'),
};

const MODELS = new Map(CLAUDE_CATALOG.map(m => [modelKey(m.id), m as PricedModel & { contextWindow: number; label: string }]));
const ratesFor = (model: string, at?: string) => { const m = MODELS.get(modelKey(model)); return m && priceAt(m, at); };

interface Loaded {
  scope: string;
  sessions: HarnessSession[];
  usage: ClaudeCodeUsageCollector;
}

async function load(project: string | undefined, days: number): Promise<Loaded> {
  const since = Date.now() - days * 86_400_000;
  const harness = new HarnessSessionCollector();
  const usage = new ClaudeCodeUsageCollector();
  const { scope, dirs } = await resolveProject({ project });
  for (const dir of dirs) {
    for (const file of await logFiles(dir, since)) {
      const sidechain = file.includes(`${sep}subagents${sep}`);
      const lines = createInterface({ input: createReadStream(file, 'utf8'), crlfDelay: Infinity });
      for await (const line of lines) { harness.addLine(line, sidechain); usage.addLine(line); }
    }
  }
  return { scope, sessions: harness.all.filter(s => s.requests > 0).sort((a, b) => a.end.localeCompare(b.end)), usage };
}

function costByModel(usage: ClaudeCodeUsageCollector, sessionId: string, until = ''): Record<string, number> {
  const records = usage.records.filter(r => r.sessionId === sessionId && (!until || r.timestamp <= until));
  return Object.fromEntries(groupUsage(records, r => r.model, ratesFor).map(g => [g.key, g.totals.cost]));
}

export interface HarnessReport {
  scope: string;
  recent: string[];
  sessions: number;
  days: number;
  latest: HarnessInventory | null;
  model: string;
  costs: ComponentCost[];
  recommendations: Recommendation[];
  check: Reconciliation | null;
}

export async function harnessReport(opts: { days?: number; project?: string }, count: TokenCounter): Promise<HarnessReport> {
  const days = opts.days ?? 14;
  const { scope, sessions, usage } = await load(opts.project, days);
  const counter = memoCounter(count);
  const last = sessions[sessions.length - 1];
  const window = last ? ratesFor(last.model)?.contextWindow : undefined;
  const costs = harnessCosts(sessions, counter, ratesFor, { days, contextWindow: window });
  return {
    scope,
    recent: last ? [] : await recentProjects(days),
    sessions: sessions.length,
    days,
    latest: last ? harnessInventory(last, counter, window) : null,
    model: last ? MODELS.get(modelKey(last.model))?.label ?? last.model : '',
    costs,
    recommendations: recommendations(harnessUsage(sessions, days), costs),
    check: last ? reconcile(last.costState, costByModel(usage, last.sessionId, last.costState?.at)) : null,
  };
}

const tok = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : String(Math.round(n)));
const usd = (n: number) => `$${n.toFixed(2)}`;
const pct = (n: number) => `${(n * 100).toFixed(1)}%`;
const short = (name: string) => {
  const s = name.includes('/') ? name.split('/').filter(Boolean).slice(-2).join('/') : name;
  return s.length > 28 ? s.slice(0, 27) + '…' : s;
};

export function formatHarness(r: HarnessReport): string {
  if (!r.latest) return nothingFound('sessions', r.days, r.scope, r.recent);
  const inv = r.latest;
  const kinds = Object.entries(inv.byKind).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  const top = Math.max(...kinds.map(([, v]) => v));
  const rows = r.costs.slice(0, 10);
  const width = Math.max(10, ...rows.map(c => short(c.name).length));
  return [
    ui.bold(`Harness`) + ui.dim(`  ${r.model}  ·  ${r.sessions} session${r.sessions === 1 ? '' : 's'}  ·  ${r.days} days`),
    `  ${ui.bold(tok(inv.total))} tokens before you type${inv.share ? `  ${pct(inv.share)} of the window` : ''}`,
    '',
    ...kinds.map(([k, v]) => `  ${k.padEnd(13)} ${tok(v).padStart(7)}  ${bar(v / top, 16)}`),
    '',
    ui.bold('Heaviest components') + ui.dim('  tokens  sessions  per week'),
    ...rows.map(c => `  ${c.kind.padEnd(12)} ${short(c.name).padEnd(width)} ${tok(c.tokens).padStart(7)} ${String(c.sessions).padStart(9)} ${(c.priced ? usd(c.weeklyCost) : 'n/a').padStart(9)}`),
    '',
    ...(r.recommendations.length
      ? [ui.bold('Suggestions'), ...r.recommendations.map(x => `  ${x.line}: ${short(x.name)}${tok(x.tokens)} tok  ${x.sessionsUsed}/${x.sessions} sessions  ${usd(x.weeklyCost)}/wk`)]
      : [ui.dim(r.sessions < MIN_SESSIONS ? `  Suggestions need ${MIN_SESSIONS} sessions (have ${r.sessions}).` : '  No suggestions.')]),
    ...(r.check ? ['', ui.dim(`  Cost check: ${usd(r.check.computed)} vs Claude Code ${usd(r.check.reported)} (${pct(r.check.deltaShare)})${r.check.exceeds ? ' off by more than 5%' : ''}`)] : []),
    ui.dim('  API list prices. Never applied automatically.'),
  ].join('\n');
}

export interface WasteReport {
  sessionId: string;
  requests: number;
  findings: WasteFinding[];
}

export async function sessionWaste(opts: { session?: string; project?: string }, count: TokenCounter): Promise<WasteReport | null> {
  const { sessions } = await load(opts.project, opts.session ? 30 : 7);
  const s = opts.session ? sessions.find(x => x.sessionId.startsWith(opts.session!)) : sessions[sessions.length - 1];
  return s ? { sessionId: s.sessionId, requests: s.requests, findings: findWaste(s, memoCounter(count)) } : null;
}

export function formatWaste(r: WasteReport | null): string {
  if (!r) return 'No matching Claude Code session for this project.';
  if (!r.findings.length) return `Session ${r.sessionId.slice(0, 8)}: no waste found.`;
  return [
    ui.bold('Session waste') + ui.dim(`  ${r.sessionId.slice(0, 8)}  ·  ${r.requests} requests`),
    ...r.findings.map(f => `  ${f.line.padEnd(34)} ${String(f.count).padStart(4)}x  ${tok(f.tokens).padStart(7)} tok`),
  ].join('\n');
}
