import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import type { TokenCounter } from '../core/harness/session.pure.js';
import { MIN_SESSIONS } from '../core/harness/usage.pure.js';
import { ui } from '../core/ui.js';
import { claudeCodeUsage, logFiles, nothingFound, projectDirs } from './claudeCodeUsage.js';
import { harnessReport, sessionWaste, type HarnessReport, type WasteReport } from './harness.js';

export const KNOWN_RECORD_TYPES = new Set([
  'assistant', 'user', 'system', 'attachment', 'summary', 'api-request', 'api-request-blob', 'api-request-shape',
  'last-prompt', 'atis-latch', 'ai-title', 'queue-operation', 'session-owner', 'pr-link', 'mode',
  'file-history-snapshot', 'file-history-delta', 'custom-title', 'agent-name', 'relocated', 'worktree-state',
  'frame-link', 'tools-used', 'cost-state', 'artifact-autoreact-ledger', 'artifact-comment-monitor',
]);

export interface ParseHealth {
  lines: number;
  unparsed: number;
  unknownTypes: Record<string, number>;
  version: string;
}

export interface DoctorReport {
  harness: HarnessReport;
  waste: WasteReport | null;
  unpricedModels: string[];
  health: ParseHealth;
}

export class HealthCounter {
  private h: ParseHealth = { lines: 0, unparsed: 0, unknownTypes: {}, version: '' };
  private latest = '';

  add(line: string): void {
    if (!line) return;
    this.h.lines++;
    let o: { type?: unknown; version?: unknown; timestamp?: unknown };
    try {
      o = JSON.parse(line);
    } catch {
      this.h.unparsed++;
      return;
    }
    const type = typeof o.type === 'string' && o.type ? o.type : '(none)';
    if (!KNOWN_RECORD_TYPES.has(type)) this.h.unknownTypes[type] = (this.h.unknownTypes[type] ?? 0) + 1;
    const ts = typeof o.timestamp === 'string' ? o.timestamp : '';
    if (typeof o.version === 'string' && ts >= this.latest) {
      this.latest = ts;
      this.h.version = o.version;
    }
  }

  get result(): ParseHealth {
    return this.h;
  }
}

export function healthOf(lines: Iterable<string>): ParseHealth {
  const c = new HealthCounter();
  for (const l of lines) c.add(l);
  return c.result;
}

async function* readLines(project: string | undefined, days: number): AsyncGenerator<string> {
  const since = Date.now() - days * 86_400_000;
  for (const dir of await projectDirs({ project })) {
    for (const file of await logFiles(dir, since)) {
      yield* createInterface({ input: createReadStream(file, 'utf8'), crlfDelay: Infinity });
    }
  }
}

export async function doctor(opts: { project?: string; days?: number }, count: TokenCounter): Promise<DoctorReport> {
  const days = opts.days ?? 14;
  const health = new HealthCounter();
  for await (const l of readLines(opts.project, days)) health.add(l);
  const [harness, waste, usage] = await Promise.all([
    harnessReport({ days, project: opts.project }, count),
    sessionWaste({ project: opts.project }, count),
    claudeCodeUsage({ days, project: opts.project }),
  ]);
  return { harness, waste, unpricedModels: usage.total.unpricedModels, health: health.result };
}

const tok = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : String(Math.round(n)));
const ok = (good: boolean) => (good ? ui.dim('●') : ui.red('●'));

export function formatDoctor(r: DoctorReport): string {
  const h = r.harness;
  const findings = [...(r.waste?.findings ?? [])].sort((a, b) => b.tokens - a.tokens).slice(0, 3);
  const unknown = Object.entries(r.health.unknownTypes).sort((a, b) => b[1] - a[1]);
  return [
    ui.bold('Tokalator doctor') + ui.dim(`  ${h.sessions} session${h.sessions === 1 ? '' : 's'}  ·  ${h.days} days`),
    h.latest
      ? `  ${ok(true)} ${ui.bold(tok(h.latest.total))} tokens before you type${h.latest.share ? ui.dim(`  ${(h.latest.share * 100).toFixed(1)}% of the window`) : ''}`
      : `  ${ok(false)} ${nothingFound('sessions', h.days, h.scope, h.recent).replace(/\n/g, '\n    ')}`,
    '',
    ui.bold('Suggestions'),
    ...(h.recommendations.length ? h.recommendations.slice(0, 3).map(x => `  ${ui.red('●')} ${x.line}  ${ui.dim(tok(x.tokens) + ' tok')}`) : [ui.dim(h.sessions < MIN_SESSIONS ? `  Need ${MIN_SESSIONS} sessions (have ${h.sessions}).` : '  None.')]),
    '',
    ui.bold('Waste') + (r.waste ? ui.dim(`  latest session ${r.waste.sessionId.slice(0, 8)}`) : ''),
    ...(findings.length ? findings.map(f => `  ${ui.red('●')} ${f.line.padEnd(34)} ${String(f.count).padStart(4)}x  ${tok(f.tokens).padStart(7)} tok`) : [ui.dim('  None.')]),
    '',
    `  ${ok(!r.unpricedModels.length)} ${r.unpricedModels.length ? 'Unpriced models: ' + r.unpricedModels.join(', ') : 'All models priced'}`,
    `  ${ok(!unknown.length && !r.health.unparsed)} Logs: ${r.health.lines} lines, Claude Code ${r.health.version || 'unknown'}${unknown.length ? ', new record types: ' + unknown.slice(0, 4).map(([t, n]) => `${t} (${n})`).join(', ') : ''}${r.health.unparsed ? `, ${r.health.unparsed} unreadable` : ''}`,
  ].join('\n');
}
