import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { priceAt, type PricedModel } from '../core/claudeCodeUsage.pure.js';
import { CLAUDE_CATALOG } from '../core/catalog.generated.js';
import { extractTurns } from '../core/advisor/features.pure.js';
import { CLASS_LABELS, type TaskClass } from '../core/advisor/classify.pure.js';
import { emptyState, learn, summary } from '../core/advisor/learn.pure.js';
import { MIN_CLASS_TURNS, MIN_PAIR_TURNS, QUALITY_NOTE, canonModel, priceTokens, recommend, type RateEntry, type Recommendation } from '../core/advisor/recommend.pure.js';
import { bar, ui } from '../core/ui.js';
import { logFiles, projectDirs, type UsageOptions } from './claudeCodeUsage.js';

export interface AdviceReport {
  days: number;
  turns: number;
  classes: { cls: TaskClass; label: string; turns: number; pairs: number }[];
  items: Recommendation[];
  unknownModels: string[];
  note: string;
}

const DATED = new Map(CLAUDE_CATALOG.map(m => [canonModel(m.id), m as RateEntry & PricedModel] as const));

export async function advise(opts: UsageOptions & { subscription?: boolean }, now = Date.now()): Promise<AdviceReport> {
  const days = opts.days ?? 30;
  const since = now - days * 86_400_000;
  const turns = [];
  for (const dir of await projectDirs(opts)) {
    for (const file of await logFiles(dir, since)) {
      if (file.includes('/subagents/')) continue;
      const lines: string[] = [];
      const rl = createInterface({ input: createReadStream(file, 'utf8'), crlfDelay: Infinity });
      for await (const line of rl) lines.push(line);
      turns.push(...extractTurns(lines).filter(t => t.start >= since));
    }
  }
  const state = learn(emptyState(), turns, (model, tokens, at) => {
    const rate = DATED.get(canonModel(model));
    return rate ? priceTokens(priceAt(rate, at), tokens) : undefined;
  }, now);
  const result = recommend(state, [...DATED.values()].map(m => priceAt(m, now)), { subscription: opts.subscription });
  const classes = summary(state).map(c => ({ ...c, label: CLASS_LABELS[c.cls] }));
  return {
    days,
    turns: classes.reduce((n, c) => n + c.turns, 0),
    classes,
    items: result.items,
    unknownModels: result.unknownModels,
    note: QUALITY_NOTE,
  };
}

const range = (r: Recommendation) => {
  const x = r.savingPerWeek ?? r.extraPerWeek;
  if (!x) return '';
  const f = (n: number) => (x.unit === 'usd' ? `$${n.toFixed(n < 10 ? 1 : 0)}` : `${Math.round(n * 100)}%`);
  return `${r.kind === 'cheaper' ? '-' : '+'}${f(x.lo)} to ${f(x.hi)}${x.unit === 'usd' ? '/wk' : ''}`;
};

export function formatAdvice(r: AdviceReport): string {
  const top = Math.max(...r.classes.map(c => c.turns), 1);
  const lines = [
    ui.bold('Model advice') + ui.dim(`  ${r.turns} turns  ·  ${r.days} days`),
    ...r.classes.map(c => `  ${c.label.padEnd(12)} ${String(c.turns).padStart(5)}  ${bar(c.turns / top, 14)}${c.turns < MIN_CLASS_TURNS ? ui.dim('  needs ' + MIN_CLASS_TURNS) : ''}`),
    '',
  ];
  if (!r.items.length) {
    lines.push(ui.dim(`  Not enough evidence for advice (${MIN_CLASS_TURNS} turns per class, ${MIN_PAIR_TURNS} per model and effort).`));
  } else {
    for (const it of r.items) {
      lines.push(`  ${ui.red('●')} ${it.line}`);
      lines.push(ui.dim(`    ${it.turns.from} vs ${it.turns.to} turns  success ${Math.round(it.success.from * 100)}% vs ${Math.round(it.success.to * 100)}%  ${range(it)}`));
      for (const c of it.copy) lines.push(`    ${c}`);
    }
    lines.push(ui.dim(`  ${r.note}`));
  }
  if (r.unknownModels.length) lines.push(ui.dim(`  Unpriced models: ${r.unknownModels.join(', ')}`));
  return lines.join('\n');
}
