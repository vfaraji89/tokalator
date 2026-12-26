import { execFile } from 'node:child_process';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { priceAt, type PricedModel } from '../core/claudeCodeUsage.pure.js';
import { z } from 'zod';
import { CATALOG_UPDATED_AT, PLAN_CATALOG, RATE_CATALOG } from '../core/catalog.generated.js';
import type { AgentId } from '../core/agents/types.js';
import { emptyStore, isStore, projectHash, ratesByKey, storeRows, type Rates, type RollupRow, type TrendsStore } from '../core/trends/rollup.pure.js';
import { updateStore } from '../core/trends/update.pure.js';
import { GH_ARGS, PROXY_NOTE, gitLogArgs, parseGitLog, parseMergedPrs } from '../core/trends/outcomes.pure.js';
import { ADVISOR_DAYS, advisorChanges, advisorState, buildReport, harnessChanges, periodOf, type Change, type Metric, type PeriodKind, type TrendsReport } from '../core/trends/report.pure.js';
import { VENDORS, detectPlan, parseAuthStatus, parseClaudeTier, type LimitSnapshot, type PlanCatalog, type Vendor } from '../core/trends/plans.pure.js';
import { claudeSources, limitsCachePath, nodeIO, repoRootOf } from '../core/trends/sources.js';
import type { TokenCounter } from '../core/harness/session.pure.js';
import { recommend, type RateEntry, type Recommendation as AdvisorItem } from '../core/advisor/recommend.pure.js';
import { CLAUDE_CATALOG } from '../core/catalog.generated.js';
import { defaultProject, projectDirs } from './claudeCodeUsage.js';

const ADVISOR: RateEntry[] = CLAUDE_CATALOG.map(m => priceAt({ ...m }));

export const usageReportSchema = {
  period: z.enum(['month', 'week']).optional().describe('month (default) or week'),
  offset: z.number().int().min(0).max(24).optional().describe('Periods back, 0 is the current one'),
  project: z.string().max(4096).optional().describe('Project directory. Pass the current working directory; the default is where the session started'),
  all: z.boolean().optional().describe('Every project'),
};

export interface ReportOptions {
  period?: PeriodKind;
  offset?: number;
  project?: string;
  all?: boolean;
  git?: boolean;
  github?: boolean;
  budget?: number;
  plans?: Partial<Record<Vendor, string>>;
  detect?: boolean;
  observed?: boolean;
  changes?: TokenCounter | false;
  cacheDir?: string;
}

export type UsageReport = TrendsReport & { scope: string; catalogUpdatedAt: string; plansCheckedAt: string };

const RATES: (Rates & PricedModel)[] = RATE_CATALOG.map(m => ({ ...m }));
const LABELS = new Map(RATE_CATALOG.map(m => [m.id, m.label]));
const PLANS = PLAN_CATALOG as PlanCatalog;

const run = (cmd: string, args: string[], cwd?: string): Promise<string | null> =>
  new Promise(res => execFile(cmd, args, { cwd, timeout: 15_000, maxBuffer: 16 * 1024 * 1024 }, (err, out) => res(err ? null : String(out))));

async function readJson(file: string): Promise<unknown> {
  try { return JSON.parse(await readFile(file, 'utf8')); } catch { return null; }
}

async function writeJson(file: string, value: unknown): Promise<void> {
  try {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file + '.tmp', JSON.stringify(value));
    await rename(file + '.tmp', file);
  } catch { /* cache is optional */ }
}

async function changes(opts: ReportOptions, count: TokenCounter, rows: RollupRow[], now: Date, project: string | undefined): Promise<{ list: Change[]; advisor: AdvisorItem[] }> {
  const { harnessReport } = await import('./harness.js');
  const h = opts.all ? null : await harnessReport({ project: opts.project }, count);
  const advisor = recommend(advisorState(rows, now, project), ADVISOR).items;
  return { list: [...harnessChanges(h?.recommendations ?? []), ...advisorChanges(advisor)], advisor };
}

async function loadStore(file: string, pricing: string): Promise<TrendsStore> {
  const saved = await readJson(file);
  return isStore(saved) && saved.pricing === pricing ? saved : { ...emptyStore(), pricing };
}

export async function usageReport(opts: ReportOptions = {}, now = new Date()): Promise<UsageReport> {
  const kind = opts.period ?? 'month';
  const offset = opts.offset ?? 0;
  const prev = periodOf(kind, now, offset + 1);
  const [y, m, d] = prev.start.split('-').map(Number);
  const periodSince = new Date(y, m - 1, d).getTime();
  const since = opts.changes ? Math.min(periodSince, now.getTime() - ADVISOR_DAYS * 86_400_000) : periodSince;
  const root = resolve(opts.project ?? defaultProject());

  const sources = await claudeSources(await projectDirs({ all: true }), since);
  const cacheDir = opts.cacheDir ?? dirname(limitsCachePath());
  const storeFile = join(cacheDir, 'trends.json');
  const store = await loadStore(storeFile, JSON.stringify(RATES.map(m => [m.id, m.inputCostPerMTok, m.outputCostPerMTok, m.cachedInputCostPerMTok, m.cacheWriteCostPerMTok, m.longContext, m.priceChanges])));
  if (await updateStore(store, sources, nodeIO, { rates: ratesByKey(RATES), projectOf: repoRootOf, now })) await writeJson(storeFile, store);
  const project = opts.all ? undefined : projectHash(repoRootOf(root));

  let commits = null;
  let prs = null;
  if (!opts.all && opts.git !== false) {
    const author = (await run('git', ['config', 'user.email'], root))?.trim();
    const out = await run('git', gitLogArgs(new Date(periodSince), author || undefined), root);
    commits = out === null ? null : parseGitLog(out);
  }
  if (!opts.all && opts.github) {
    const out = await run('gh', GH_ARGS, root);
    prs = out === null ? null : parseMergedPrs(out);
  }

  const detect = opts.detect !== false;
  const auth = detect ? parseAuthStatus(await run('claude', ['auth', 'status', '--json']) ?? '') : {};
  let limits: LimitSnapshot | null = null;
  try { limits = JSON.parse(await readFile(limitsCachePath(), 'utf8')); } catch { /* statusline not used */ }
  const tier = opts.observed ? parseClaudeTier(await readFile(join(homedir(), '.claude.json'), 'utf8').catch(() => '')) : undefined;
  const plans = VENDORS.map(v => detectPlan(v, {
    setting: opts.plans?.[v],
    authMethod: auth.authMethod,
    limits: limits?.days ? limits : null,
    ...(opts.observed ? { observed: { claudeTier: tier, claudeSubscriptionType: auth.subscriptionType } } : {}),
  }, PLANS));

  const rows = storeRows(store);
  const ch = opts.changes ? await changes({ ...opts, project: root }, opts.changes, rows, now, project) : { list: [], advisor: [] };
  const report = buildReport({
    rows, kind, now, offset, project,
    commits, mergedPrDays: prs, plans, limits: limits?.days ? limits : null,
    budget: opts.budget, changes: ch.list, advisor: ch.advisor,
  });
  return { ...report, scope: opts.all ? 'all projects' : root, catalogUpdatedAt: CATALOG_UPDATED_AT.slice(0, 10), plansCheckedAt: PLANS.checkedAt };
}

const AGENT: Record<AgentId, { label: string; color: string; glyph: string }> = {
  'claude-code': { label: 'Claude Code', color: '38;5;173', glyph: '█' },
};
const RUST = '38;5;160';
const VENDOR_AGENT: Record<Vendor, AgentId> = { claude: 'claude-code' };

export const usd = (n: number): string => (Math.abs(n) >= 100 ? `$${Math.round(n).toLocaleString('en-US')}` : `$${n.toFixed(2)}`);
const tok = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : String(Math.round(n)));
const pct = (n: number) => `${(n * 100).toFixed(n < 0.1 ? 1 : 0)}%`;
const hour = (h: number) => `${String(h).padStart(2, '0')}:00`;
const visible = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, '').length;
const pad = (s: string, n: number) => s + ' '.repeat(Math.max(0, n - visible(s)));

export function formatReport(r: UsageReport, color: boolean): string {
  const paint = (code: string, s: string) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
  const dim = (s: string) => paint('2', s);
  const bold = (s: string) => paint('1', s);
  const bead = (a: AgentId) => paint(AGENT[a].color, '●');
  const value = (m: Metric) => m.value === null ? 'n/a' : m.unit === 'usd' ? usd(m.value) : m.unit === 'share' ? pct(m.value) : m.unit === 'tokens' ? tok(m.value) : String(Math.round(m.value));
  const arrow = (m: Metric) => {
    if (m.change === null) return '';
    const up = m.change > 0;
    const text = `${up ? '▲' : m.change < 0 ? '▼' : '='} ${m.unit === 'share' ? `${Math.abs(m.change * 100).toFixed(1)} pt` : `${Math.round(Math.abs(m.change) * 100)}%`}`;
    return m.better === false ? paint(RUST, text) : m.better === true ? bold(text) : dim(text);
  };
  const line = (label: string, m: Metric, note = '') => `  ${label.padEnd(20)}${value(m).padStart(9)}   ${pad(arrow(m), 10)}${note ? dim(note) : ''}`.trimEnd();
  const rod = (f: number, w: number, code = RUST) => {
    const n = Math.round(Math.min(Math.max(f, 0), 1) * w);
    return paint(code, '█'.repeat(n)) + dim('░'.repeat(w - n));
  };

  const p = r.period;
  const out: string[] = [
    bold('Tokalator report') + dim(`  ${p.label}  ·  ${p.complete ? `${p.days} days` : `day ${Math.ceil(p.elapsedDays)} of ${p.days}`}  ·  ${r.scope}`),
    dim(`  vs ${r.previous.label}${r.previous.through < r.previous.end ? ` through day ${Math.round((Date.parse(r.previous.through) - Date.parse(r.previous.start)) / 86_400_000)}` : ''}`),
    '',
  ];
  if (!r.requests && !r.turns) {
    out.push(`  No Claude Code activity in ${p.label}.`);
    return out.join('\n');
  }
  if (r.headline === 'value') {
    for (const c of r.plans.filter(x => x.billing === 'subscription')) {
      out.push(`  ${bead(VENDOR_AGENT[c.vendor])} ${bold(c.label)}  ${bold(usd(c.value))} API-equivalent value${c.price ? ` vs ${usd(c.price)} plan  ${(c.ratio ?? 0).toFixed(1)}x` : dim('  plan price not set')}`);
    }
    out.push('');
  }
  out.push(
    line(r.headline === 'value' ? 'API-equivalent' : 'Spend', r.spend, r.spendBasis === 'calculated' ? '' : r.spendBasis),
    line('Cost per merged PR', r.costPerMergedPr, r.outcomes.mergedPrs === null ? 'gh off' : `${r.outcomes.mergedPrs} PRs`),
    line('Cost per commit', r.costPerCommit, r.outcomes.commits === null ? '' : `${r.outcomes.commits} commits`),
    line('Cost per task', r.costPerTask, `${r.outcomes.completedTasks} session${r.outcomes.completedTasks === 1 ? '' : 's'} ended in a commit or PR`),
    line('Cache hit', r.cacheHit),
    line('Waste share', r.wasteShare),
    line('Before you type', r.harnessTokens, 'tokens per session'),
    line('Compactions', r.compactions, r.compactionFill === null ? '' : `avg fill ${pct(r.compactionFill)}`),
    line('Thinking on lookups', r.thinkingOnLookups),
    line('Rework', r.reworkShare, 'error loops, reverts, abandoned'),
  );

  const series = r.series;
  const top = Math.max(...series.map(s => s.total), 0);
  const agents = r.byAgent.map(a => a.agent);
  out.push('', bold(`Spend per ${p.kind === 'month' ? 'week' : 'day'}`) + '  ' + agents.map(a => `${bead(a)} ${AGENT[a].label}${color ? '' : ` ${AGENT[a].glyph}`}`).join('  '));
  for (const s of series) {
    const width = 24;
    let used = 0;
    let bar = '';
    for (const a of agents) {
      const n = top ? Math.round(((s.byAgent[a] ?? 0) / top) * width) : 0;
      bar += paint(AGENT[a].color, AGENT[a].glyph.repeat(n));
      used += n;
    }
    out.push(s.future ? dim(`  ${s.label}`) : `  ${s.label.padEnd(7)} ${bar}${' '.repeat(Math.max(0, width - used))}  ${dim(usd(s.total).padStart(7))}`);
  }
  if (r.seriesPartial) out.push(dim('  Older than 90 days: kept as a month total.'));

  if (r.mix.length) {
    out.push('', bold('Model and effort per task class') + dim('  turns  top pair  advisor saving per month'));
    for (const m of r.mix) {
      const lead = m.pairs[0];
      const name = `${LABELS.get(lead.model)?.replace(/^Claude /, '') ?? lead.model}${lead.effort ? ' ' + lead.effort : ''}`;
      out.push(`  ${m.label.padEnd(12)} ${String(m.turns).padStart(5)}  ${rod(lead.share, 10, AGENT['claude-code'].color)} ${name} ${pct(lead.share)}${m.saving ? '  ' + paint(RUST, `save ${usd(m.saving.lo)}-${usd(m.saving.hi)}`) : ''}`);
    }
  }

  const cards = r.plans;
  if (cards.length) {
    out.push('', bold('Plans') + dim(`  all projects  ·  catalog ${r.plansCheckedAt}`));
    for (const c of cards) {
      const fit = c.billing === 'api' ? `${usd(c.value)} at API prices` : `${usd(c.value)} value${c.price ? ` vs ${usd(c.price)}  ${(c.ratio ?? 0).toFixed(1)}x` : ''}`;
      const limits = c.limits.hits ? `  ${c.limits.hits} limit hit${c.limits.hits === 1 ? '' : 's'}${c.limits.peakHour !== null ? `, peak ${hour(c.limits.peakHour)}` : ''}` : '';
      const window = c.limits.fiveHour !== null ? `  5h ${Math.round(c.limits.fiveHour)}%` : '';
      out.push(`  ${bead(VENDOR_AGENT[c.vendor])} ${c.label.padEnd(18)} ${fit}${limits}${window}${dim(`  ${c.source}${c.observed ? ', observed' : ''}`)}`);
    }
  }

  const f = r.forecast;
  if (f) {
    const scale = Math.max(f.projected, f.budget ?? 0) || 1;
    const status = f.status === 'over' ? paint(RUST, 'over budget') : f.status === 'over-pace' ? paint(RUST, 'over pace') : f.status === 'ok' ? 'within budget' : '';
    out.push('', `${bold('Forecast')}  ${usd(f.projected)} by period end at ${usd(f.perDay)}/day  ${rod(f.spent / scale, 20)}${f.budget ? `  budget ${usd(f.budget)}  ${status}` : ''}${f.early ? dim('  early estimate') : ''}`);
  }

  if (r.changes.length) {
    out.push('', bold('Next changes') + dim('  measured saving per month'));
    r.changes.forEach((c, i) => {
      const save = c.perMonth.lo === c.perMonth.hi ? usd(c.perMonth.lo) : `${usd(c.perMonth.lo)}-${usd(c.perMonth.hi)}`;
      out.push(`  ${paint(RUST, String(i + 1))}  ${c.line}`, `     ${save.padEnd(14)} ${bold(c.command)}`);
    });
  }

  if (r.unpriced.requests) out.push('', paint(RUST, `  ${r.unpriced.requests} requests on unpriced models: ${r.unpriced.models.join(', ')}`));
  out.push('', dim(`  API list prices, catalog ${r.catalogUpdatedAt}. Plans are not billed per token. ${PROXY_NOTE}`));
  return out.join('\n');
}
