import { TOKALOG_VERSION } from '../core/tokalog/ledger.pure.js';
import { short } from '../core/tokalog/recap.pure.js';
import type { TokalogView } from '../core/tokalog/view.pure.js';
import { ui } from '../core/ui.js';

const HEAT = ['·', '░', '▒', '▓', '█'];
const DAYS = ['Mon', '', 'Wed', '', 'Fri', '', 'Sun'];
const pct = (x: number | null) => (x === null ? '-' : x > 0 && x < 0.01 ? '<1%' : `${Math.round(x * 100)}%`);
const bar = (share: number, width = 20) => {
  const n = Math.max(1, Math.round(share * width));
  return '█'.repeat(n) + ui.dim('░'.repeat(width - n));
};

export function formatTokalog(v: TokalogView): string {
  const w = v.ranges.week;
  if (!v.since) return 'Tokalog: no Claude Code usage recorded yet. Use Claude Code, then run this again.';
  const per = (n: number) => (w.prompts ? n / w.prompts : 0);
  const rows: [string, string][] = [
    ['Prompts', w.prompts.toLocaleString('en-US')],
    ['Tokens', short(w.tokens)],
    ['Cache hit', pct(w.cacheHit)],
    ['Sessions', String(w.sessions)],
    ['Tokens per prompt', short(per(w.tokens))],
    ['Tools per prompt', per(w.tools).toFixed(1)],
  ];
  const nameWidth = Math.min(24, Math.max(0, ...v.projects.map(p => p.name.length)));
  const lines = [
    `${ui.bold('Tokalog')} ${ui.dim(`${TOKALOG_VERSION} · last 7 days · ${v.streak}-day streak · recorded since ${v.since}`)}`,
    '',
    ...rows.map(([k, val]) => `  ${ui.dim(k.padEnd(18))} ${val}`),
    '',
    `  ${ui.dim(`Last ${v.heat.length} weeks`)}`,
    ...DAYS.map((d, i) => `  ${ui.dim(d.padEnd(4))} ${v.heat.map(week => { const l = week[i].level; return l === null ? ' ' : l === 0 ? ui.dim(HEAT[0]) : HEAT[l]; }).join(' ')}`.trimEnd()),
  ];
  if (v.projects.length) lines.push('', `  ${ui.dim('Top projects')}`, ...v.projects.map(p => `  ${p.name.slice(0, nameWidth).padEnd(nameWidth)} ${bar(p.share)} ${pct(p.share).padStart(4)}  ${short(p.tokens)}`));
  if (v.mix.length) lines.push('', `  ${ui.dim('Models, 30 days')}  ${v.mix.map(m => `${m.family} ${pct(m.share)}`).join(' · ')}`);
  if (v.insight) lines.push('', `  ${v.insight.text}${v.insight.command ? ` Try ${ui.bold(v.insight.command)}.` : ''}`);
  return lines.join('\n');
}
