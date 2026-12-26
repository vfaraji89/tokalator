import { createReadStream, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { z } from 'zod';
import { CLAUDE_CATALOG } from '../core/catalog.generated.js';
import { modelKey, windowFor } from '../core/claudeCodeUsage.pure.js';
import { extractTurns } from '../core/advisor/features.pure.js';
import { emptyState, learn } from '../core/advisor/learn.pure.js';
import type { TokenCounter } from '../core/harness/session.pure.js';
import { CoachCollector, evidenceText, lookupEffort, nextCommand, type Suggestion } from '../core/coach/coach.pure.js';
import { fetchIfStale, type FetchFn, type FetchMeta } from '../core/coach/fetch.pure.js';
import { CHANGELOG_URL, COMMANDS_URL, latestVersion, parseChangelog, parseCommands, type ChangelogEntry, type CommandInfo } from '../core/coach/sources.pure.js';
import { UsageProfileCollector, hasUpdate, updatesReport, type Reason, type UpdatesReport } from '../core/coach/updates.pure.js';
import { agentBead, ui } from '../core/ui.js';
import { cacheDir, readJson } from '../core/coachCache.js';
import { logFiles, projectDirs } from './claudeCodeUsage.js';
import { harnessReport } from './harness.js';

export const updatesSchema = {
  days: z.number().int().min(1).max(90).optional().describe('Days of logs (default 14)'),
  project: z.string().max(4096).optional().describe('Project directory. Pass the current working directory; the default is where the session started'),
};

export const nextSchema = {
  project: z.string().max(4096).optional().describe('Project directory. Pass the current working directory; the default is where the session started'),
};

const PAGES = { changelog: { url: CHANGELOG_URL, file: 'changelog.md' }, commands: { url: COMMANDS_URL, file: 'commands.md' } } as const;
type Page = keyof typeof PAGES;


function write(file: string, text: string): void {
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file + '.tmp', text);
    renameSync(file + '.tmp', file);
  } catch { /* cache is optional */ }
}

export interface Sources { changelog: ChangelogEntry[]; commands: CommandInfo[]; errors: string[] }

/** Both public pages, downloaded at most once a day; falls back to the last copy when offline. */
export async function loadSources(now = Date.now(), fetchFn: FetchFn = (url, init) => fetch(url, init)): Promise<Sources> {
  const dir = cacheDir();
  const metaFile = join(dir, 'meta.json');
  const meta = readJson<Partial<Record<Page, FetchMeta>>>(metaFile) ?? {};
  const errors: string[] = [];
  const bodies: Partial<Record<Page, string>> = {};
  for (const page of Object.keys(PAGES) as Page[]) {
    const file = join(dir, PAGES[page].file);
    const r = await fetchIfStale(PAGES[page].url, meta[page], { fetch: fetchFn, now, hasBody: existsSync(file) });
    if (r.status === 'updated') { bodies[page] = r.body; write(file, r.body); }
    if (r.status === 'failed') errors.push(`${page}: ${r.error}`);
    meta[page] = r.meta;
  }
  write(metaFile, JSON.stringify(meta));
  const text = (page: Page) => { if (bodies[page] !== undefined) return bodies[page]!; try { return readFileSync(join(dir, PAGES[page].file), 'utf8'); } catch { return ''; } };
  const changelog = parseChangelog(text('changelog'));
  const latest = latestVersion(changelog);
  if (latest) write(join(dir, 'latest.json'), JSON.stringify({ version: latest }));
  return { changelog, commands: parseCommands(text('commands')), errors };
}

async function eachLine(project: string | undefined, days: number, onLine: (line: string, file: string) => void): Promise<void> {
  const since = Date.now() - days * 86_400_000;
  for (const dir of await projectDirs({ project })) {
    for (const file of await logFiles(dir, since)) {
      for await (const line of createInterface({ input: createReadStream(file, 'utf8'), crlfDelay: Infinity })) onLine(line, file);
    }
  }
}

export interface UpdatesResult extends UpdatesReport { errors: string[] }

export async function claudeCodeUpdates(opts: { days?: number; project?: string }, sources?: Sources): Promise<UpdatesResult> {
  const src = sources ?? await loadSources();
  const profile = new UsageProfileCollector();
  await eachLine(opts.project, opts.days ?? 14, line => profile.addLine(line));
  return { ...updatesReport(src.changelog, src.commands, profile.profile), errors: src.errors };
}

const times = (n: number) => (n === 1 ? 'once' : `${n}×`);

export function reasonText(r: Reason): string {
  switch (r.kind) {
    case 'mcp': return r.name === 'MCP' ? `MCP · ${r.count} server${r.count === 1 ? '' : 's'}` : `${r.name} · ${r.count} calls`;
    case 'command': return `${r.name} · ${times(r.count)}`;
    case 'tool': return `${r.name} · ${r.count} calls`;
    case 'hooks': return `${r.name === 'hooks' ? 'hooks' : r.name} · ${r.count} runs`;
    case 'skill': return `skills · ${times(r.count)}`;
    case 'plugin': return `${r.name} plugin · ${times(r.count)}`;
    case 'model': return `${r.name} · ${r.count} requests`;
    default: return `${r.name} · your client`;
  }
}

export function formatUpdates(r: UpdatesResult): string {
  if (!r.latest) return `Claude Code changelog unavailable${r.errors.length ? ` (${r.errors[0]})` : ''}.`;
  if (!r.installed) return 'No Claude Code version in this project\'s logs.';
  const lines: string[] = [];
  if (hasUpdate(r)) {
    lines.push(`${agentBead('claude-code')}Claude Code ${ui.bold(r.installed)} ${ui.red('→')} ${ui.bold(r.latest)}  ${ui.dim(`${r.versions.length} version${r.versions.length === 1 ? '' : 's'}${r.relevantCount ? ` · ${r.relevantCount} for you` : ''}`)}`);
  } else {
    lines.push(`${agentBead('claude-code')}Claude Code ${ui.bold(r.installed)}, up to date.`);
  }
  for (const x of r.removed) lines.push(`${ui.red('●')} ${x.name} ${x.gone ? 'removed in' : 'goes away in'} ${x.removedIn}  ${ui.dim(`used ${times(x.uses)}`)}`);
  const width = Math.max(0, ...r.items.map(i => i.title.length));
  r.items.forEach((it, i) => lines.push(`${i === 0 && !r.removed.length ? ui.red('●') : ui.dim('●')} ${it.title.padEnd(width)}  ${ui.dim(reasonText(it.reason))}`));
  if (hasUpdate(r)) lines.push(`  ${ui.bold('claude update')}${r.rest > 0 ? ui.dim(`  +${r.rest} more in the changelog`) : ''}`);
  return lines.join('\n');
}

const WINDOWS = new Map(CLAUDE_CATALOG.map(m => [modelKey(m.id), m.contextWindow as number]));
const windowOf = (model: string) => { const w = WINDOWS.get(modelKey(model)); return w === undefined ? w : windowFor(model, w); };

export interface NextResult { suggestion: Suggestion | null; commandsKnown: boolean; errors: string[] }

export async function nextCommandFor(opts: { project?: string }, count: TokenCounter, sources?: Sources, now = Date.now()): Promise<NextResult> {
  const src = sources ?? await loadSources(now);
  const days = 14;
  const profile = new UsageProfileCollector();
  const coach = new CoachCollector();
  const turns: ReturnType<typeof extractTurns> = [];
  let current = '';
  let buffer: string[] = [];
  const flush = () => { if (buffer.length) turns.push(...extractTurns(buffer)); buffer = []; };
  await eachLine(opts.project, days, (line, file) => {
    profile.addLine(line);
    coach.addLine(line);
    if (file !== current) { flush(); current = file; }
    if (!file.includes('/subagents/')) buffer.push(line);
  });
  flush();
  const lookup = lookupEffort(learn(emptyState(), turns, () => undefined, now));
  const harness = await harnessReport({ days, project: opts.project }, count);
  const facts = coach.facts(windowOf, now - days * 86_400_000);
  const s = facts.session;
  const window = s ? windowOf(s.model) ?? 0 : 0;
  const suggestion = nextCommand({
    now,
    installed: profile.profile.installed,
    commands: src.commands,
    session: s,
    context: s && window ? { tokens: s.contextTokens, window, growthPerTurn: s.growthPerTurn } : null,
    window: facts.window,
    unusedMcp: harness.recommendations.filter(r => r.id === 'unused-mcp').map(r => ({ name: r.name, tokens: r.tokens, sessions: r.sessions })),
    memoryTokens: harness.latest ? harness.latest.byKind.instructions + harness.latest.byKind.memory : 0,
    lookup,
  });
  return { suggestion, commandsKnown: src.commands.length > 0, errors: src.errors };
}

export function formatNext(r: NextResult): string {
  if (!r.commandsKnown) return `Claude Code commands page unavailable${r.errors.length ? ` (${r.errors[0]})` : ''}; nothing suggested.`;
  const s = r.suggestion;
  if (!s) return 'Nothing to suggest right now.';
  return [`${ui.red('●')} ${s.title}`, `  ${ui.bold(s.command)}`, `  ${ui.dim(s.evidence.map(evidenceText).join(' · '))}`].join('\n');
}
