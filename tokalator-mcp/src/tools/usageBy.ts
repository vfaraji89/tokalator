import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import {
  ClaudeCodeUsageCollector,
  type ClaudeCodeUsageRecord,
  type UsageTotals,
  groupUsage,
  localDay,
  parseClaudeCodePrLink,
  summarizeUsage,
} from '../core/claudeCodeUsage.pure.js';
import { bar, ui } from '../core/ui.js';
import { label, logFiles, nothingFound, ratesFor, recentProjects, resolveProject, type UsageOptions } from './claudeCodeUsage.js';

export const GROUPS = ['branch', 'pr', 'model', 'day'] as const;
export type GroupBy = (typeof GROUPS)[number];

export interface UsageGroup {
  key: string;
  totals: UsageTotals;
}

export interface UsageByReport {
  by: GroupBy;
  scope: string;
  recent: string[];
  days: number;
  total: UsageTotals;
  groups: UsageGroup[];
}

export async function usageBy(opts: UsageOptions & { by: GroupBy }): Promise<UsageByReport> {
  const days = opts.days ?? 7;
  const since = Date.now() - days * 86_400_000;
  const collector = new ClaudeCodeUsageCollector();
  const prs = new Map<string, { key: string; at: string }>();
  const { scope, dirs } = await resolveProject(opts);
  for (const dir of dirs) {
    for (const file of await logFiles(dir, since)) {
      const lines = createInterface({ input: createReadStream(file, 'utf8'), crlfDelay: Infinity });
      for await (const line of lines) {
        const pr = parseClaudeCodePrLink(line);
        if (pr) {
          const prev = prs.get(pr.sessionId);
          if (!prev || pr.timestamp >= prev.at) prs.set(pr.sessionId, { key: `${pr.prRepository}#${pr.prNumber}`, at: pr.timestamp });
          continue;
        }
        collector.addLine(line);
      }
    }
  }
  const records = collector.records.filter(r => Date.parse(r.timestamp) >= since);
  const keyOf: Record<GroupBy, (r: ClaudeCodeUsageRecord) => string> = {
    branch: r => r.gitBranch ?? '(no branch)',
    pr: r => prs.get(r.sessionId)?.key ?? '(no PR)',
    model: r => label(r.model),
    day: r => localDay(r.timestamp),
  };
  const groups = groupUsage(records, keyOf[opts.by], ratesFor).map(g => ({ key: g.key, totals: g.totals }));
  if (opts.by === 'day') groups.sort((a, b) => a.key.localeCompare(b.key));
  return {
    by: opts.by,
    scope,
    recent: groups.length ? [] : await recentProjects(days),
    days,
    total: summarizeUsage(records, ratesFor),
    groups,
  };
}

const usd = (n: number) => (n >= 100 ? `$${n.toFixed(0)}` : `$${n.toFixed(2)}`);
const tok = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : String(n));
const fit = (s: string, w: number) => (s.length > w ? s.slice(0, w - 1) + '…' : s);

export function formatUsageBy(r: UsageByReport): string {
  if (!r.groups.length) return nothingFound('usage', r.days, r.scope, r.recent);
  const shown = r.groups.slice(0, 15);
  const top = Math.max(...shown.map(g => g.totals.cost), 0);
  const width = Math.min(32, Math.max(8, ...shown.map(g => g.key.length)));
  const unpriced = r.total.unpricedMessages;
  return [
    ui.bold(`Usage by ${r.by}`) + ui.dim(`  ${r.days} days  ·  ${usd(r.total.cost)}  ·  ${r.total.messages} requests`),
    ui.dim(`  ${''.padEnd(width)}  ${'req'.padStart(6)}  ${'tokens'.padStart(7)}  ${'cost'.padStart(8)}`),
    ...shown.map(g => {
      const t = g.totals;
      const tokens = t.inputTokens + t.outputTokens + t.cacheReadTokens + t.cacheWriteTokens;
      return `  ${fit(g.key, width).padEnd(width)}  ${String(t.messages).padStart(6)}  ${tok(tokens).padStart(7)}  ${usd(t.cost).padStart(8)}  ${bar(top ? t.cost / top : 0, 14)}`;
    }),
    ...(r.groups.length > shown.length ? [ui.dim(`  +${r.groups.length - shown.length} more`)] : []),
    ...(unpriced ? [ui.dim(`  ${unpriced} requests unpriced: ${r.total.unpricedModels.join(', ')}`)] : []),
  ].join('\n');
}
