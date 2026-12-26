import type { SessionTools } from './insights.pure';

export const MARK = '$(tokalator-mark)';
const CLAUDE_COLOR = '#d97757';
export const HIGH_FILL = 0.8;
const MIN_HOUR_MS = 10 * 60_000;

export interface StatusSession {
  contextTokens: number;
  contextWindow: number;
  turnCount: number;
  turnsLeft: number | null;
  cost: number;
  cacheReadTokens: number;
  cacheSavings?: number;
  startedAt: string;
  lastAt: string;
}

export interface StatusInput {
  session: StatusSession | null;
  modelLabel: string | null;
  rates: { inputCostPerMTok: number; cachedInputCostPerMTok?: number } | null;
  tools: SessionTools | null;
  effort: string | null;
  estimate: { tokens: number; window: number };
}

/** Insights only when they describe the followed session. */
export function sessionInsights<T extends { sessionId: string }>(session: { sessionId: string } | null, insights: T | null): T | null {
  return session && insights && insights.sessionId === session.sessionId ? insights : null;
}

export function tok(n: number): string {
  const d = (x: number, k: number) => x.toFixed(k).replace(/\.0$/, '');
  return n >= 1e6 ? `${d(n / 1e6, n >= 1e7 ? 0 : 1)}M` : n >= 1e3 ? `${d(n / 1e3, n >= 1e5 ? 0 : 1)}K` : String(Math.round(n));
}

const usd = (n: number) => (n > 0 && n < 0.01 ? '<$0.01' : `$${n.toFixed(2)}`);

function duration(ms: number): string {
  const m = Math.round(ms / 60_000);
  if (m < 60) return `~${m}m`;
  const h = Math.floor(m / 60);
  return h >= 24 ? `~${Math.round(h / 24)}d` : `~${h}h ${m % 60}m`;
}

export function statusFill(i: StatusInput): number | null {
  const s = i.session;
  return s && s.contextWindow > 0 ? s.contextTokens / s.contextWindow : null;
}

export function statusText(i: StatusInput): string {
  const s = i.session;
  if (!s) return `${MARK} ~${tok(i.estimate.tokens)} est.`;
  if (!(s.contextWindow > 0)) return `${MARK} ${tok(s.contextTokens)}`;
  return `${MARK} ${tok(s.contextTokens)}/${tok(s.contextWindow)} · ${Math.round(s.contextTokens / s.contextWindow * 100)}%`;
}

export function statusRows(i: StatusInput): [string, string][] {
  const rows: [string, string][] = [];
  const s = i.session;
  const span = s ? Date.parse(s.lastAt) - Date.parse(s.startedAt) : NaN;
  if (s && s.cost > 0 && span >= MIN_HOUR_MS) rows.push(['Cost per hour', usd(s.cost / (span / 3_600_000))]);
  if (i.tools && i.tools.total > 0 && i.tools.resultTokens > 0) rows.push(['Tokens per tool call', tok(i.tools.resultTokens / i.tools.total)]);
  const saved = s?.cacheSavings ?? (s && i.rates?.cachedInputCostPerMTok !== undefined
    ? s.cacheReadTokens * (i.rates.inputCostPerMTok - i.rates.cachedInputCostPerMTok) / 1_000_000
    : 0);
  if (saved > 0) rows.push(['Cache savings, session', usd(saved)]);
  if (s && s.turnsLeft !== null && s.turnCount >= 2 && span > 0) rows.push(['Time to full window', duration(s.turnsLeft * span / s.turnCount)]);
  const top = i.tools?.rows.filter(r => r.tokens > 0 && r.name !== 'Other').sort((a, b) => b.tokens - a.tokens)[0];
  if (top) rows.push(['Heaviest tool', `${top.name} · ${tok(top.tokens)}`]);
  if (i.modelLabel) rows.push(['Model', i.effort ? `${i.modelLabel} · ${i.effort}` : i.modelLabel]);
  return rows;
}

export function statusTooltip(i: StatusInput): string {
  const s = i.session;
  const head = s
    ? `<span style="color:${CLAUDE_COLOR};">●</span> **Claude Code** · ${s.contextWindow > 0 ? `${tok(s.contextTokens)} of ${tok(s.contextWindow)}` : `${tok(s.contextTokens)} tokens`}`
    : `**Open files** · ~${tok(i.estimate.tokens)}${i.estimate.window > 0 ? ` of ${tok(i.estimate.window)}` : ''} est.`;
  const rows = statusRows(i);
  const table = rows.length ? `\n\n| | |\n|:--|--:|\n${rows.map(([k, v]) => `| ${k} | ${v.replace(/\|/g, '/')} |`).join('\n')}` : '';
  return `${head}${table}\n\nClick to open the dashboard`;
}
