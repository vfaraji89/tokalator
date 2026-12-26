// Copied from tokalator-extension-vs/src/core/trends/rollup.pure.ts by scripts/sync.mjs. Do not edit.
/**
 * Daily usage rollups per day x agent x model x project hash, built from local agent logs.
 * Aggregates only: counts and sums. No prompt text, file paths or branch names are kept.
 * Pure: shared with the MCP server and CLI.
 */
import {
  ClaudeCodeUsageCollector, localDay, modelKey, parseClaudeCodePrLink, priceAt, recordCost, type ClaudeCodeCompaction, type PricedModel, type UsageRates,
} from '../claudeCodeUsage.pure.js';
import type { AgentId, AgentUsageRecord } from '../agents/types.js';
import { extractTurns, thinkingShare as turnThinkingShare, type TurnFeatures } from '../advisor/features.pure.js';
import { classifyTurn, DEBUG_MIN_ERROR_STREAK, type TaskClass } from '../advisor/classify.pure.js';
import { isErrorLoop, isSuccess } from '../advisor/learn.pure.js';
import { HarnessSessionCollector, approxTokens, mcpServerOf, type HarnessSession } from '../harness/session.pure.js';
import { harnessInventory, stableHash } from '../harness/inventory.pure.js';
import { sessionWaste, type WasteRule } from '../harness/waste.pure.js';

export const ROLLUP_SCHEMA = 3;
export const KEEP_DAYS = 90;
export const ID_DAYS = 30;

export interface ClassCell {
  turns: number;
  successes: number;
  errorLoops: number;
  durationMs: number;
  pricedTurns: number;
  cost: number;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  cacheWrite1h: number;
  thinking: number;
}

const CELL_KEYS: (keyof ClassCell)[] = ['turns', 'successes', 'errorLoops', 'durationMs', 'pricedTurns', 'cost', 'input', 'output', 'cacheRead', 'cacheWrite', 'cacheWrite1h', 'thinking'];
export const emptyCell = (): ClassCell => ({ turns: 0, successes: 0, errorLoops: 0, durationMs: 0, pricedTurns: 0, cost: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, thinking: 0 });

export interface RollupRow {
  day: string;
  agent: AgentId;
  model: string;
  project: string;
  requests: number;
  unpricedRequests: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  thinkingTokens: number;
  thinkingOutputTokens: number;
  cost: number;
  sessions: number;
  turns: number;
  /** Prompts typed while a turn was running. Missing on rows saved before it was recorded. */
  queued: number;
  tools: Record<string, number>;
  compactions: number;
  compactionFill: number;
  harnessTokens: number;
  harnessSessions: number;
  toolResultTokens: number;
  waste: Partial<Record<WasteRule, number>>;
  errorLoopTurns: number;
  reworkTurns: number;
  reworkCost: number;
  completedSessions: number;
  commitSessions: number;
  prSessions: number;
  abandonedSessions: number;
  limitHits: number;
  limitHours: Record<string, number>;
  classes: Record<string, ClassCell>;
}

export interface TurnFact {
  start: number;
  cls: TaskClass;
  model: string;
  effort?: string;
  cost?: number;
  thinking: number;
  output: number;
  input: number;
  cacheRead: number;
  cacheWrite: number;
  cacheWrite1h: number;
  durationMs: number;
  success: boolean;
  errorLoop: boolean;
  reverted: boolean;
}

export interface SessionFacts {
  agent: AgentId;
  sessionId: string;
  cwd: string;
  records: AgentUsageRecord[];
  turns: TurnFact[];
  tools: { timestamp: string; name: string }[];
  /** Times of prompts typed while a turn was running. */
  queued: string[];
  compactions: ClaudeCodeCompaction[];
  limitHits: string[];
  harnessTokens?: number;
  toolResultTokens: number;
  waste: Partial<Record<WasteRule, number>>;
  commit: boolean;
  pr: boolean;
  endsInErrors: boolean;
}

export type Rates = UsageRates & { id: string; contextWindow?: number };
export type RatesFor = (model: string, at?: string) => Rates | undefined;

const COMMIT = /\bgit\s+(?:-C\s+\S+\s+)?commit\b/;
const PR = /\bgh\s+pr\s+(?:create|merge)\b/;
const REVERT = /\bgit\s+(?:-C\s+\S+\s+)?(?:revert|reset\s+--hard|restore|checkout\s+--\s)/;

export function idHash(id: string): string {
  return stableHash(id) + stableHash(id.split('').reverse().join('')).slice(0, 4);
}

export function toolGroup(name: string): string {
  return mcpServerOf(name) ? 'MCP' : name === 'Task' ? 'Agent' : name;
}

/** What a forked session copies from its parent and must not count again: replies by message id, queued prompts by line id. */
const ownedId = (line: string): string | null => {
  const queued = line.includes('"queued_command"');
  if (!queued && (!line.includes('"assistant"') || !line.includes('"message"'))) return null;
  try {
    const j = JSON.parse(line);
    if (queued && j?.type === 'attachment') return typeof j.uuid === 'string' ? j.uuid : null;
    return j?.type === 'assistant' && typeof j.message?.id === 'string' ? j.message.id : null;
  } catch {
    return null;
  }
};

/** Reads one Claude Code session (main file plus its subagent files). Lines whose message id is owned by another file are skipped. */
export class ClaudeSessionReader {
  private readonly usage = new ClaudeCodeUsageCollector();
  private readonly harness = new HarnessSessionCollector(approxTokens);
  private readonly main: string[] = [];
  private readonly toolTimes = new Map<string, { timestamp: string; name: string; command: string }>();
  private readonly limits = new Map<string, string>();
  private readonly ids = new Set<string>();
  private prLinked = false;

  constructor(private readonly ownedElsewhere: (hash: string) => boolean = () => false) {}

  addLine(line: string, sidechainFile = false): void {
    if (!line) return;
    const id = ownedId(line);
    if (id) {
      const h = idHash(id);
      if (this.ownedElsewhere(h)) return;
      this.ids.add(h);
    }
    this.usage.addLine(line);
    this.harness.addLine(line, sidechainFile);
    if (!sidechainFile) this.main.push(line);
    if (line.includes('"tool_use"')) this.toolUses(line);
    if (line.includes('"rateLimitType"')) this.limit(line);
    if (!this.prLinked && parseClaudeCodePrLink(line)) this.prLinked = true;
  }

  get idHashes(): string[] {
    return [...this.ids].sort();
  }

  private toolUses(line: string): void {
    let j: any;
    try { j = JSON.parse(line); } catch { return; }
    if (j?.type !== 'assistant' || !Array.isArray(j.message?.content)) return;
    const timestamp = typeof j.timestamp === 'string' ? j.timestamp : '';
    for (const b of j.message.content) {
      if (b?.type !== 'tool_use' || typeof b.id !== 'string' || typeof b.name !== 'string' || this.toolTimes.has(b.id)) continue;
      const command = b.name === 'Bash' && typeof b.input?.command === 'string' ? b.input.command : '';
      this.toolTimes.set(b.id, { timestamp, name: b.name, command });
    }
  }

  private limit(line: string): void {
    let j: any;
    try { j = JSON.parse(line); } catch { return; }
    const info = j?.quotaLimits ?? j?.apiErrorParams?.rate_limit_info;
    if (j?.type !== 'assistant' || typeof info?.rateLimitType !== 'string' || info.status !== 'rejected') return;
    const key = info.resetsAt !== undefined ? `${info.rateLimitType}:${info.resetsAt}` : typeof j.uuid === 'string' ? j.uuid : String(j.timestamp);
    if (typeof j.timestamp === 'string' && !this.limits.has(key)) this.limits.set(key, j.timestamp);
  }

  facts(price: (model: string, t: TurnFeatures['tokens'], at: number) => number | undefined): SessionFacts | null {
    const records = this.usage.records;
    if (!records.length) return null;
    const sessionId = records[0].sessionId;
    const session: HarnessSession | undefined = this.harness.all.find(s => s.sessionId === sessionId) ?? this.harness.all[0];
    const results = session?.toolResults ?? new Map();
    const ok = (id: string) => results.has(id) && !results.get(id)!.isError;

    let commit = false;
    let pr = this.prLinked;
    const reverts: number[] = [];
    for (const [id, t] of this.toolTimes) {
      if (!t.command) continue;
      if (COMMIT.test(t.command) && ok(id)) commit = true;
      if (PR.test(t.command) && ok(id)) pr = true;
      if (REVERT.test(t.command)) reverts.push(Date.parse(t.timestamp));
    }

    let trailing = 0;
    if (session) {
      for (const t of session.toolUses.filter(u => !u.sidechain)) {
        const r = results.get(t.id);
        if (!r) continue;
        trailing = r.isError ? trailing + 1 : 0;
      }
    }

    const turns: TurnFact[] = extractTurns(this.main).map(t => ({
      start: t.start,
      cls: classifyTurn(t),
      model: t.model,
      ...(t.effort ? { effort: t.effort } : {}),
      ...(() => { const c = price(t.model, t.tokens, t.start); return c === undefined ? {} : { cost: c }; })(),
      thinking: Math.round(turnThinkingShare(t) * t.tokens.outputTokens),
      output: t.tokens.outputTokens,
      input: t.tokens.inputTokens,
      cacheRead: t.tokens.cacheReadTokens,
      cacheWrite: t.tokens.cacheWriteTokens,
      cacheWrite1h: t.tokens.cacheWrite1hTokens ?? 0,
      durationMs: Math.max(0, t.end - t.start),
      success: isSuccess(t),
      errorLoop: isErrorLoop(t),
      reverted: reverts.some(r => r >= t.start && r <= t.end),
    }));

    const waste: SessionFacts['waste'] = {};
    let toolResultTokens = 0;
    let harnessTokens: number | undefined;
    if (session && session.requests > 0) {
      harnessTokens = harnessInventory(session, approxTokens).total;
      for (const f of sessionWaste(session, approxTokens)) waste[f.rule] = (waste[f.rule] ?? 0) + f.tokens;
      for (const r of session.toolResults.values()) toolResultTokens += r.tokens;
    }

    return {
      agent: 'claude-code',
      sessionId,
      cwd: records.find(r => r.cwd)?.cwd ?? session?.cwd ?? '',
      records,
      turns,
      tools: [...this.toolTimes.values()].map(t => ({ timestamp: t.timestamp, name: toolGroup(t.name) })),
      queued: this.usage.turns.filter(t => t.queued).map(t => t.timestamp),
      compactions: this.usage.compactions,
      limitHits: [...this.limits.values()],
      ...(harnessTokens !== undefined ? { harnessTokens } : {}),
      toolResultTokens,
      waste,
      commit,
      pr,
      endsInErrors: trailing >= DEBUG_MIN_ERROR_STREAK,
    };
  }
}

export function emptyRow(day: string, agent: AgentId, model: string, project: string): RollupRow {
  return {
    day, agent, model, project,
    requests: 0, unpricedRequests: 0,
    inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, thinkingTokens: 0, thinkingOutputTokens: 0,
    cost: 0, sessions: 0, turns: 0, queued: 0, tools: {}, compactions: 0, compactionFill: 0, harnessTokens: 0, harnessSessions: 0,
    toolResultTokens: 0, waste: {}, errorLoopTurns: 0, reworkTurns: 0, reworkCost: 0,
    completedSessions: 0, commitSessions: 0, prSessions: 0, abandonedSessions: 0, limitHits: 0, limitHours: {}, classes: {},
  };
}

export const rowKey = (r: Pick<RollupRow, 'day' | 'agent' | 'model' | 'project'>): string => `${r.day}|${r.agent}|${r.model}|${r.project}`;

const localHour = (ts: string): string => String(new Date(ts).getHours());

/** Rows for one session. Requests, turns, tools and limits land on their own day; session-level counts on the session's first day under its main model. */
export function rollupSession(f: SessionFacts, rates: RatesFor, project: string): RollupRow[] {
  const rows = new Map<string, RollupRow>();
  const modelId = (m: string) => rates(m)?.id ?? m;
  const row = (day: string, model: string) => {
    const r = emptyRow(day, f.agent, modelId(model), project);
    const k = rowKey(r);
    const hit = rows.get(k);
    if (hit) return hit;
    rows.set(k, r);
    return r;
  };

  const sorted = [...f.records].sort((a, b) => a.timestamp.localeCompare(b.timestamp) || a.id.localeCompare(b.id));
  const mainCounts = new Map<string, number>();
  for (const r of sorted) {
    if (!r.sidechain) mainCounts.set(r.model, (mainCounts.get(r.model) ?? 0) + 1);
    const x = row(localDay(r.timestamp), r.model);
    x.requests++;
    x.inputTokens += r.inputTokens;
    x.outputTokens += r.outputTokens;
    x.cacheReadTokens += r.cacheReadTokens;
    x.cacheWriteTokens += r.cacheWrite5mTokens + r.cacheWrite1hTokens;
    if (r.thinkingTokens !== undefined) {
      x.thinkingTokens += r.thinkingTokens;
      x.thinkingOutputTokens += r.outputTokens;
    }
    const rate = rates(r.model, r.timestamp);
    if (rate) x.cost += recordCost(r, rate);
    else x.unpricedRequests++;
  }
  const main = [...mainCounts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? sorted[0]?.model ?? 'unknown';
  const firstDay = sorted.length ? localDay(sorted[0].timestamp) : localDay(f.turns[0] ? new Date(f.turns[0].start).toISOString() : '');
  const window = rates(main)?.contextWindow ?? 0;

  for (const t of f.turns) {
    const x = row(localDay(new Date(t.start).toISOString()), t.model);
    x.turns++;
    const cell = (x.classes[`${t.cls}|${t.effort ?? ''}`] ??= emptyCell());
    cell.turns++;
    if (t.success) cell.successes++;
    if (t.errorLoop) cell.errorLoops++;
    cell.durationMs += t.durationMs;
    if (t.cost !== undefined) { cell.pricedTurns++; cell.cost += t.cost; }
    cell.input += t.input;
    cell.output += t.output;
    cell.cacheRead += t.cacheRead;
    cell.cacheWrite += t.cacheWrite;
    cell.cacheWrite1h += t.cacheWrite1h;
    cell.thinking += t.thinking;
    if (t.errorLoop) x.errorLoopTurns++;
  }
  for (const t of f.tools) {
    const x = row(localDay(t.timestamp), main);
    x.tools[t.name] = (x.tools[t.name] ?? 0) + 1;
  }
  for (const ts of f.queued) row(localDay(ts), main).queued++;
  for (const c of f.compactions) {
    const x = row(localDay(c.timestamp), main);
    x.compactions++;
    if (window > 0) x.compactionFill += Math.min(1, c.preTokens / window);
  }
  for (const ts of f.limitHits) {
    const x = row(localDay(ts), main);
    x.limitHits++;
    const h = localHour(ts);
    x.limitHours[h] = (x.limitHours[h] ?? 0) + 1;
  }

  if (sorted.length) {
    const s = row(firstDay, main);
    const completed = f.commit || f.pr;
    const abandoned = !completed && f.endsInErrors;
    s.sessions++;
    if (completed) s.completedSessions++;
    if (f.commit) s.commitSessions++;
    if (f.pr) s.prSessions++;
    if (abandoned) s.abandonedSessions++;
    if (f.harnessTokens !== undefined) {
      s.harnessTokens += f.harnessTokens;
      s.harnessSessions++;
    }
    s.toolResultTokens += f.toolResultTokens;
    for (const [rule, n] of Object.entries(f.waste) as [WasteRule, number][]) s.waste[rule] = (s.waste[rule] ?? 0) + n;
    for (const t of f.turns) {
      if (!(t.errorLoop || t.reverted || abandoned)) continue;
      const x = row(localDay(new Date(t.start).toISOString()), t.model);
      x.reworkTurns++;
      x.reworkCost += t.cost ?? 0;
    }
  }
  return sortRows([...rows.values()]);
}

const sumMap = <K extends string>(a: Partial<Record<K, number>>, b: Partial<Record<K, number>>) => {
  for (const [k, v] of Object.entries(b) as [K, number][]) a[k] = (a[k] ?? 0) + v;
};

const NUMERIC: (keyof RollupRow)[] = [
  'requests', 'unpricedRequests', 'inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens',
  'thinkingTokens', 'thinkingOutputTokens', 'cost', 'sessions', 'turns', 'queued', 'compactions', 'compactionFill', 'harnessTokens',
  'harnessSessions', 'toolResultTokens', 'errorLoopTurns', 'reworkTurns', 'reworkCost', 'completedSessions', 'commitSessions',
  'prSessions', 'abandonedSessions', 'limitHits',
];

export function addRow(into: RollupRow, r: RollupRow): RollupRow {
  for (const k of NUMERIC) (into as any)[k] = ((into[k] as number) ?? 0) + ((r[k] as number) ?? 0);
  sumMap(into.tools, r.tools);
  sumMap(into.waste, r.waste);
  sumMap(into.limitHours, r.limitHours);
  for (const [k, c] of Object.entries(r.classes)) {
    const cell = (into.classes[k] ??= emptyCell());
    for (const key of CELL_KEYS) cell[key] = (cell[key] ?? 0) + (c[key] ?? 0);
  }
  return into;
}

export const cloneRow = (r: RollupRow): RollupRow => addRow(emptyRow(r.day, r.agent, r.model, r.project), r);

export function sortRows(rows: RollupRow[]): RollupRow[] {
  return rows.sort((a, b) => rowKey(a).localeCompare(rowKey(b)));
}

/** Sums rows that share day, agent, model and project. */
export function mergeRows(...lists: RollupRow[][]): RollupRow[] {
  const out = new Map<string, RollupRow>();
  for (const list of lists) {
    for (const r of list) {
      const k = rowKey(r);
      const hit = out.get(k);
      if (hit) addRow(hit, r); else out.set(k, cloneRow(r));
    }
  }
  return sortRows([...out.values()]);
}

export interface FileEntry {
  sig: string;
  rows: RollupRow[];
  ids?: string[];
  sealed?: string;
}

export interface TrendsStore {
  schema: number;
  files: Record<string, FileEntry>;
  months: RollupRow[];
  pricing?: string;
}

export const emptyStore = (): TrendsStore => ({ schema: ROLLUP_SCHEMA, files: {}, months: [] });

export function isStore(v: unknown): v is TrendsStore {
  const s = v as TrendsStore;
  return !!s && s.schema === ROLLUP_SCHEMA && typeof s.files === 'object' && Array.isArray(s.months);
}

/** Replaces one source's contribution. Days already folded into months are not counted twice. */
export function setSource(store: TrendsStore, key: string, sig: string, rows: RollupRow[], ids: string[]): void {
  const prev = store.files[key];
  const sealed = prev?.sealed;
  const kept = sealed ? rows.filter(r => r.day > sealed) : rows;
  store.files[key] = { sig, rows: kept, ...(ids.length ? { ids } : {}), ...(sealed ? { sealed } : {}) };
}

export const monthOf = (day: string): string => day.slice(0, 7);

export function cutoffDay(now: Date, keepDays = KEEP_DAYS): string {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - keepDays);
  return localDay(d.toISOString());
}

/** Folds sources whose rows are all older than the cutoff into month rows. Id lists are kept only while a session can still be forked. */
export function compactStore(store: TrendsStore, cutoff: string, idCutoff = cutoff): void {
  const folded: RollupRow[] = [];
  for (const [key, f] of Object.entries(store.files)) {
    if (f.ids && !f.rows.some(r => r.day >= idCutoff)) delete f.ids;
    if (f.rows.some(r => r.day >= cutoff)) continue;
    if (!f.rows.length && f.sealed) continue;
    const last = f.rows.reduce((m, r) => (r.day > m ? r.day : m), f.sealed ?? '');
    for (const r of f.rows) folded.push({ ...cloneRow(r), day: monthOf(r.day) });
    store.files[key] = { sig: f.sig, rows: [], sealed: last };
  }
  if (folded.length) store.months = mergeRows(store.months, folded);
}

/** Every row in the store: day rows from live sources plus month rows from compacted history. */
export function storeRows(store: TrendsStore): RollupRow[] {
  return mergeRows(store.months, ...Object.values(store.files).map(f => f.rows));
}

export function ownerIndex(store: TrendsStore): Map<string, string> {
  const owners = new Map<string, string>();
  for (const [key, f] of Object.entries(store.files)) for (const id of f.ids ?? []) if (!owners.has(id)) owners.set(id, key);
  return owners;
}

export const projectHash = (root: string): string => (root ? stableHash(root) : 'none');

export const ratesByKey = (catalog: (Rates & PricedModel)[]): RatesFor => {
  const byKey = new Map(catalog.map(m => [modelKey(m.id), m] as const));
  return (model, at) => { const m = byKey.get(modelKey(model)); return m && priceAt(m, at); };
};
