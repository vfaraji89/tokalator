// Renders the Tokalator report as markdown, writes the job summary, and optionally upserts one PR comment.
import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const MARKER = '<!-- tokalator-report -->';

const usd = n => (n >= 100 ? `$${n.toFixed(0)}` : `$${n.toFixed(2)}`);
const tok = n => (n >= 1e9 ? `${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : String(Math.round(n)));
const bar = (f, w = 10) => {
  const n = Math.round(Math.min(Math.max(f, 0), 1) * w);
  return '`' + '█'.repeat(n) + '░'.repeat(w - n) + '`';
};
const cell = s => String(s).replace(/[\\|]/g, '\\$&').replace(/\n/g, ' ');
const tokens = t => t.inputTokens + t.outputTokens + t.cacheReadTokens + t.cacheWriteTokens;
const short = name => (/[\\/]/.test(name) ? name.split(/[\\/]/).filter(Boolean).slice(-2).join('/') : name);

export function render(usage, harness) {
  const out = [MARKER, '### Tokalator', ''];
  if (!usage || !usage.total?.messages) {
    out.push(`No Claude Code activity in the last ${usage?.days ?? 1} day(s).`);
    return out.join('\n') + '\n';
  }
  const t = usage.total;
  const head = [`**${usd(t.cost)}** API-equivalent`, `${t.messages} requests`, `${tok(tokens(t))} tokens`, `cache ${Math.round(usage.cacheHit * 100)}%`];
  if (harness?.latest) head.push(`${tok(harness.latest.total)} before you type`);
  out.push(head.join(' · '), '');

  const models = usage.byModel.slice(0, 6);
  const top = Math.max(...models.map(m => m.totals.cost), 0);
  out.push('| Model | Requests | Tokens | Cost | |', '|---|--:|--:|--:|---|');
  for (const m of models) {
    out.push(`| ${cell(m.model)} | ${m.totals.messages} | ${tok(tokens(m.totals))} | ${usd(m.totals.cost)} | ${bar(top ? m.totals.cost / top : 0)} |`);
  }

  const costs = (harness?.costs ?? []).slice(0, 5);
  if (costs.length) {
    const most = Math.max(...costs.map(c => c.tokens), 0);
    out.push('', '| Loaded before you type | Tokens | Per week | |', '|---|--:|--:|---|');
    for (const c of costs) out.push(`| ${cell(c.kind)}: ${cell(short(c.name))} | ${tok(c.tokens)} | ${c.priced ? usd(c.weeklyCost) : 'n/a'} | ${bar(most ? c.tokens / most : 0)} |`);
  }

  const recs = (harness?.recommendations ?? []).slice(0, 5);
  if (recs.length) {
    out.push('');
    for (const r of recs) out.push(`- ${cell(r.line)}: \`${cell(short(r.name))}\` (${tok(r.tokens)} tokens, ${usd(r.weeklyCost)}/week)`);
  }
  if (t.unpricedMessages) out.push('', `${t.unpricedMessages} requests on unpriced models: ${t.unpricedModels.join(', ')}`);
  out.push('', `<sub>API list prices, catalog ${cell(usage.catalogUpdatedAt)}. Plans are not billed per token.</sub>`);
  return out.join('\n') + '\n';
}

const AGENTS = { 'claude-code': 'Claude Code' };
const pct = n => `${(n * 100).toFixed(n < 0.1 ? 1 : 0)}%`;
const metricValue = m => (m.value === null ? 'n/a' : m.unit === 'usd' ? usd(m.value) : m.unit === 'share' ? pct(m.value) : m.unit === 'tokens' ? tok(m.value) : String(Math.round(m.value)));
const metricChange = m => {
  if (m.change === null) return '';
  const arrow = m.change > 0 ? '▲' : m.change < 0 ? '▼' : '=';
  const size = m.unit === 'share' ? `${Math.abs(m.change * 100).toFixed(1)} pt` : `${Math.round(Math.abs(m.change) * 100)}%`;
  return `${arrow} ${size}${m.better === false ? ' (worse)' : m.better === true ? ' (better)' : ''}`;
};

export function renderReport(r) {
  const out = [MARKER, `### Tokalator report: ${cell(r?.period?.label ?? 'no data')}`, ''];
  if (!r || (!r.requests && !r.turns)) {
    out.push(`No Claude Code activity in ${r?.period?.label ?? 'this period'}.`);
    return out.join('\n') + '\n';
  }
  const head = [`**${usd(r.spend.value ?? 0)}** API-equivalent`, `${r.requests} requests`, `${r.sessions} sessions`];
  if (r.spend.change !== null) head.push(`${metricChange(r.spend)} vs ${cell(r.previous.label)}`);
  out.push(head.join(' · '), '');
  const rows = [
    ['Spend', r.spend], ['Cost per merged PR', r.costPerMergedPr], ['Cost per commit', r.costPerCommit], ['Cost per completed task', r.costPerTask],
    ['Cache hit', r.cacheHit], ['Waste share', r.wasteShare], ['Before you type', r.harnessTokens], ['Compactions', r.compactions],
    ['Thinking on lookups', r.thinkingOnLookups], ['Rework', r.reworkShare],
  ].filter(([, m]) => m.value !== null);
  out.push('| Metric | Value | Change |', '|---|--:|---|');
  for (const [label, m] of rows) out.push(`| ${label} | ${metricValue(m)} | ${metricChange(m)} |`);

  const series = r.series.filter(s => !s.future);
  const top = Math.max(...series.map(s => s.total), 0);
  const agents = r.byAgent.map(a => a.agent);
  out.push('', `| ${r.period.kind === 'month' ? 'Week of' : 'Day'} | ${agents.map(a => AGENTS[a]).join(' | ')} | Total | |`, `|---|${agents.map(() => '--:|').join('')}--:|---|`);
  for (const s of series) out.push(`| ${cell(s.label)} | ${agents.map(a => usd(s.byAgent[a] ?? 0)).join(' | ')} | ${usd(s.total)} | ${bar(top ? s.total / top : 0)} |`);

  for (const c of r.plans ?? []) {
    const value = c.billing === 'api' ? `${usd(c.value)} at API prices` : `${usd(c.value)} API-equivalent value${c.price ? ` vs ${usd(c.price)} plan (${c.ratio.toFixed(1)}x)` : ''}`;
    out.push('', `**${cell(c.label)}**: ${value}${c.limits.hits ? `, ${c.limits.hits} limit hits` : ''}`);
  }
  if (r.forecast) out.push('', `Forecast: ${usd(r.forecast.projected)} by period end${r.forecast.budget ? `, budget ${usd(r.forecast.budget)} (${r.forecast.status})` : ''}`);
  if (r.changes?.length) {
    out.push('', '**Next changes**');
    r.changes.forEach((c, i) => out.push(`${i + 1}. ${cell(c.line)}: ${usd(c.perMonth.lo)}${c.perMonth.hi > c.perMonth.lo ? ` to ${usd(c.perMonth.hi)}` : ''} per month, \`${cell(c.command)}\``));
  }
  if (r.unpriced?.requests) out.push('', `${r.unpriced.requests} requests on unpriced models: ${r.unpriced.models.join(', ')}`);
  out.push('', `<sub>API list prices, catalog ${cell(r.catalogUpdatedAt)}. Commits and merged PRs are proxies for delivered work.</sub>`);
  return out.join('\n') + '\n';
}

async function api(path, init = {}) {
  const res = await fetch(`${process.env.GITHUB_API_URL || 'https://api.github.com'}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${process.env.GITHUB_TOKEN}`, accept: 'application/vnd.github+json', 'content-type': 'application/json', ...init.headers },
  });
  if (!res.ok) throw new Error(`GitHub API ${res.status} on ${path}`);
  return res.status === 204 ? null : res.json();
}

export async function upsertComment(body) {
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
  const number = event.pull_request?.number ?? event.issue?.number;
  if (!number) return 'skipped: not a pull request';
  const repo = process.env.GITHUB_REPOSITORY;
  for (let page = 1; page <= 20; page++) {
    const comments = await api(`/repos/${repo}/issues/${number}/comments?per_page=100&page=${page}`);
    const mine = comments.find(c => c.body?.includes(MARKER));
    if (mine) {
      await api(`/repos/${repo}/issues/comments/${mine.id}`, { method: 'PATCH', body: JSON.stringify({ body }) });
      return 'updated';
    }
    if (comments.length < 100) break;
  }
  await api(`/repos/${repo}/issues/${number}/comments`, { method: 'POST', body: JSON.stringify({ body }) });
  return 'created';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const read = f => {
    try {
      return JSON.parse(readFileSync(f, 'utf8'));
    } catch {
      return null;
    }
  };
  const md = process.argv[2] === '--report' ? renderReport(read(process.argv[3])) : render(read(process.argv[2]), read(process.argv[3]));
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
  else process.stdout.write(md);
  if (process.env.TOKALATOR_COMMENT === 'true' && process.argv[2] !== '--report') console.log(`tokalator: PR comment ${await upsertComment(md)}`);
}
