// Copied from tokalator-extension-vs/src/core/claudeCodeUsage.pure.ts by scripts/sync.mjs. Do not edit.
/**
 * Token usage from Claude Code session logs (~/.claude/projects/<project>/<session>.jsonl
 * and <session>/subagents/*.jsonl), written by both the CLI and the VS Code extension.
 * Shared by the extension and the website, so it must stay free of Node and vscode imports.
 */

export interface ClaudeCodeUsageRecord {
  id: string;
  timestamp: string;
  sessionId: string;
  cwd: string;
  model: string;
  entrypoint: string;
  sidechain: boolean;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWrite5mTokens: number;
  cacheWrite1hTokens: number;
  fast: boolean;
  contextTokens?: number;
  effort?: string;
  thinkingTokens?: number;
  gitBranch?: string;
}

export interface ClaudeCodePrLink {
  sessionId: string;
  prNumber: number;
  prRepository: string;
  timestamp: string;
}

export interface ClaudeCodeTurn {
  id: string;
  timestamp: string;
  sessionId: string;
  queued?: true;
}

/** A context compaction: the conversation was summarized from preTokens down to postTokens. */
export interface ClaudeCodeCompaction {
  id: string;
  timestamp: string;
  sessionId: string;
  trigger: string;
  preTokens: number;
  postTokens: number;
}

export interface TurnStats {
  turn: number;
  timestamp: string;
  requests: number;
  contextTokens: number;
  outputTokens: number;
  cost: number;
}

export interface UsageRates {
  inputCostPerMTok: number;
  outputCostPerMTok: number;
  cachedInputCostPerMTok?: number;
  cacheWriteCostPerMTok?: number;
  fastMultiplier?: number;
  longContext?: { threshold: number; inputMultiplier: number; outputMultiplier: number };
}

/** A dated price from the catalog: in effect from effectiveFrom (00:00 UTC) until the next change. */
export interface PriceChange {
  effectiveFrom: string;
  input: number;
  output: number;
  cacheRead?: number;
  cacheWrite?: number;
  longContext?: UsageRates['longContext'] | null;
  source: string;
  note?: string;
}

export type PricedModel = UsageRates & { priceChanges?: PriceChange[]; basePrice?: UsageRates };

export type RatesAt = (model: string, at?: string) => UsageRates | undefined;

const changeStart = (c: PriceChange) => Date.parse(`${c.effectiveFrom}T00:00:00Z`);

function timeOf(at: string | number | Date): number {
  const t = at instanceof Date ? at.getTime() : typeof at === 'number' ? at : Date.parse(at);
  return Number.isFinite(t) ? t : Date.now();
}

/**
 * The model's rates in effect at a moment: the catalog's own fields before its first priceChanges entry,
 * then each change from its effectiveFrom date. A missing or unreadable time means now.
 */
export function priceAt<T extends PricedModel>(model: T, at: string | number | Date = Date.now()): T {
  if (!model.priceChanges?.length) return model;
  const base: UsageRates = model.basePrice ?? {
    inputCostPerMTok: model.inputCostPerMTok,
    outputCostPerMTok: model.outputCostPerMTok,
    cachedInputCostPerMTok: model.cachedInputCostPerMTok,
    cacheWriteCostPerMTok: model.cacheWriteCostPerMTok,
    longContext: model.longContext,
  };
  const t = timeOf(at);
  const change = model.priceChanges.filter(c => changeStart(c) <= t).sort((a, b) => changeStart(b) - changeStart(a))[0];
  const rates: UsageRates = change
    ? {
      inputCostPerMTok: change.input,
      outputCostPerMTok: change.output,
      cachedInputCostPerMTok: change.cacheRead,
      cacheWriteCostPerMTok: change.cacheWrite,
      longContext: change.longContext === null ? undefined : change.longContext ?? base.longContext,
    }
    : base;
  return { ...model, ...rates, basePrice: base };
}

/** The first price change after a moment, for "changes on <date>" notes. */
export function nextPriceChange(model: PricedModel, at: string | number | Date = Date.now()): PriceChange | undefined {
  const t = timeOf(at);
  return (model.priceChanges ?? []).filter(c => changeStart(c) > t).sort((a, b) => changeStart(a) - changeStart(b))[0];
}

export interface UsageTotals {
  messages: number;
  sessions: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  cost: number;
  unpricedMessages: number;
  unpricedModels: string[];
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);

export function parseClaudeCodeLine(line: string): ClaudeCodeUsageRecord | null {
  if (!line.includes('"usage"') || !line.includes('"assistant"')) return null;
  let entry: any;
  try {
    entry = JSON.parse(line);
  } catch {
    return null;
  }
  const message = entry?.message;
  const usage = message?.usage;
  if (entry?.type !== 'assistant' || !usage || typeof message.model !== 'string' || message.model === '<synthetic>') {
    return null;
  }
  const split = usage.cache_creation;
  return {
    id: String(message.id ?? entry.requestId ?? entry.uuid ?? ''),
    timestamp: String(entry.timestamp ?? ''),
    sessionId: String(entry.sessionId ?? ''),
    cwd: String(entry.cwd ?? ''),
    model: message.model,
    entrypoint: String(entry.entrypoint ?? 'unknown'),
    sidechain: entry.isSidechain === true,
    inputTokens: num(usage.input_tokens),
    outputTokens: num(usage.output_tokens),
    cacheReadTokens: num(usage.cache_read_input_tokens),
    cacheWrite5mTokens: split ? num(split.ephemeral_5m_input_tokens) : num(usage.cache_creation_input_tokens),
    cacheWrite1hTokens: split ? num(split.ephemeral_1h_input_tokens) : 0,
    fast: usage.speed === 'fast',
    ...(typeof usage.output_tokens_details?.thinking_tokens === 'number' && { thinkingTokens: num(usage.output_tokens_details.thinking_tokens) }),
    ...(typeof entry.gitBranch === 'string' && entry.gitBranch && { gitBranch: entry.gitBranch }),
    ...(typeof (entry.perTurnEffort ?? entry.effort) === 'string' && (entry.perTurnEffort ?? entry.effort) && { effort: String(entry.perTurnEffort ?? entry.effort).slice(0, 16) }),
  };
}

export function parseClaudeCodePrLink(line: string): ClaudeCodePrLink | null {
  if (!line.includes('"pr-link"')) return null;
  let entry: any;
  try {
    entry = JSON.parse(line);
  } catch {
    return null;
  }
  if (entry?.type !== 'pr-link' || typeof entry.prNumber !== 'number' || typeof entry.sessionId !== 'string') return null;
  return {
    sessionId: entry.sessionId,
    prNumber: entry.prNumber,
    prRepository: typeof entry.prRepository === 'string' ? entry.prRepository : '',
    timestamp: String(entry.timestamp ?? ''),
  };
}

export function parseClaudeCodeCompaction(line: string): ClaudeCodeCompaction | null {
  if (!line.includes('"compact_boundary"')) return null;
  let entry: any;
  try {
    entry = JSON.parse(line);
  } catch {
    return null;
  }
  const meta = entry?.compactMetadata;
  if (entry?.subtype !== 'compact_boundary' || entry.isSidechain === true || !meta || !entry.uuid) return null;
  return {
    id: String(entry.uuid),
    timestamp: String(entry.timestamp ?? ''),
    sessionId: String(entry.sessionId ?? ''),
    trigger: typeof meta.trigger === 'string' ? meta.trigger : 'unknown',
    preTokens: num(meta.preTokens),
    postTokens: num(meta.postTokens),
  };
}

const NOT_A_PROMPT = /^(\[Request interrupted|<local-command-|<command-stdout|<bash-stdout|<bash-stderr)/;

/** A prompt the person typed: origin.kind "human" on current Claude Code, text content on older versions. One typed while Claude works is logged as a queued_command attachment. */
export function parseClaudeCodeTurn(line: string): ClaudeCodeTurn | null {
  const maybeQueued = line.includes('"queued_command"');
  if (!maybeQueued && (!line.includes('"user"') || line.includes('"tool_result"'))) return null;
  let entry: any;
  try {
    entry = JSON.parse(line);
  } catch {
    return null;
  }
  if (!entry?.uuid || entry.isSidechain === true) return null;
  if (entry.type === 'attachment') {
    const a = entry.attachment;
    if (a?.type !== 'queued_command' || a.humanTurn !== true || a.origin?.kind !== 'human') return null;
    return { id: String(entry.uuid), timestamp: String(entry.timestamp ?? ''), sessionId: String(entry.sessionId ?? ''), queued: true };
  }
  if (entry.type !== 'user' || entry.isMeta === true || entry.isCompactSummary === true || line.includes('"tool_result"')) return null;
  if (entry.origin) {
    if (entry.origin.kind !== 'human') return null;
  } else {
    const content = entry.message?.content;
    const text = typeof content === 'string'
      ? content
      : Array.isArray(content) ? content.find((b: any) => b?.type === 'text')?.text : undefined;
    if (typeof text !== 'string' || !text.trim() || NOT_A_PROMPT.test(text)) return null;
  }
  return { id: String(entry.uuid), timestamp: String(entry.timestamp ?? ''), sessionId: String(entry.sessionId ?? '') };
}

/** Collects records, keeping one per API message (Claude Code writes one line per content block). */
export class ClaudeCodeUsageCollector {
  private readonly byId = new Map<string, ClaudeCodeUsageRecord>();
  private readonly turnsById = new Map<string, ClaudeCodeTurn>();
  private readonly compactionsById = new Map<string, ClaudeCodeCompaction>();

  addLine(line: string): void {
    const record = parseClaudeCodeLine(line);
    if (record) {
      const prev = record.id ? this.byId.get(record.id) : undefined;
      if (record.id && (!prev || record.outputTokens > prev.outputTokens)) this.byId.set(record.id, record);
      return;
    }
    const turn = parseClaudeCodeTurn(line);
    if (turn) {
      if (!this.turnsById.has(turn.id)) this.turnsById.set(turn.id, turn);
      return;
    }
    const compaction = parseClaudeCodeCompaction(line);
    if (compaction) this.compactionsById.set(compaction.id, compaction);
  }

  get compactions(): ClaudeCodeCompaction[] {
    return Array.from(this.compactionsById.values());
  }

  get turns(): ClaudeCodeTurn[] {
    return Array.from(this.turnsById.values());
  }

  addText(text: string): void {
    for (const line of text.split('\n')) this.addLine(line);
  }

  get records(): ClaudeCodeUsageRecord[] {
    return Array.from(this.byId.values());
  }

  get size(): number {
    return this.byId.size;
  }

  /** Drops entries older than cutoffMs; entries without a timestamp are kept. */
  prune(cutoffMs: number): void {
    for (const map of [this.byId, this.turnsById, this.compactionsById] as Map<string, { timestamp: string }>[]) {
      for (const [id, v] of map) if (Date.parse(v.timestamp) < cutoffMs) map.delete(id);
    }
  }
}

/**
 * One key per model across providers and log formats: claude-haiku-4-5-20251001, claude-haiku-4.5,
 * anthropic/claude-haiku-4-5, us.anthropic.claude-haiku-4-5-20251001-v1:0 and claude-haiku-4-5@20251001
 * share a key, as do gpt-5.4-mini and gpt-5.4-mini-2026-03-17.
 */
export function modelKey(id: string): string {
  return id.trim().toLowerCase()
    .replace(/^.*\//, '')
    .replace(/^(?:[a-z][a-z-]{1,9}\.)?anthropic\./, '')
    .replace(/-v\d+(?::\d+)?$/, '')
    .replace(/\[[^\]]*\]$/, '')
    .replace(/[-_@](?:\d{8}|\d{4}-\d{2}-\d{2})$/, '')
    .replace(/[^a-z0-9]/g, '');
}

export const LONG_WINDOW = 1_000_000;

/** The window for an id as logged: a [1m] suffix selects the 1M window on models whose catalog window is smaller. */
export function windowFor(id: string, catalogWindow: number): number {
  return /\[1m\]\s*$/i.test(id) ? Math.max(catalogWindow, LONG_WINDOW) : catalogWindow;
}

export function recordCost(r: ClaudeCodeUsageRecord, rates: UsageRates): number {
  const prompt = r.inputTokens + r.cacheReadTokens + r.cacheWrite5mTokens + r.cacheWrite1hTokens;
  const lc = rates.longContext && prompt > rates.longContext.threshold ? rates.longContext : undefined;
  const speed = r.fast ? rates.fastMultiplier ?? 1 : 1;
  const inMul = (lc?.inputMultiplier ?? 1) * speed;
  const outMul = (lc?.outputMultiplier ?? 1) * speed;
  const input = rates.inputCostPerMTok;
  return (
    r.inputTokens * input * inMul +
    r.cacheReadTokens * (rates.cachedInputCostPerMTok ?? input) * inMul +
    r.cacheWrite5mTokens * (rates.cacheWriteCostPerMTok ?? input) * inMul +
    r.cacheWrite1hTokens * input * 2 * inMul +
    r.outputTokens * rates.outputCostPerMTok * outMul
  ) / 1_000_000;
}

/** What the record's cache reads would have cost at the input price, minus what they cost. */
export function recordCacheSavings(r: ClaudeCodeUsageRecord, rates: UsageRates): number {
  if (rates.cachedInputCostPerMTok === undefined || !r.cacheReadTokens) return 0;
  const prompt = r.inputTokens + r.cacheReadTokens + r.cacheWrite5mTokens + r.cacheWrite1hTokens;
  const lc = rates.longContext && prompt > rates.longContext.threshold ? rates.longContext.inputMultiplier : 1;
  return Math.max(0, r.cacheReadTokens * (rates.inputCostPerMTok - rates.cachedInputCostPerMTok) * lc * (r.fast ? rates.fastMultiplier ?? 1 : 1) / 1_000_000);
}

export function summarizeUsage(
  records: ClaudeCodeUsageRecord[],
  ratesFor: RatesAt,
): UsageTotals {
  const totals: UsageTotals = {
    messages: 0, sessions: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0,
    cacheWriteTokens: 0, cost: 0, unpricedMessages: 0, unpricedModels: [],
  };
  const sessions = new Set<string>();
  const unpriced = new Set<string>();
  for (const r of records) {
    totals.messages++;
    sessions.add(r.sessionId);
    totals.inputTokens += r.inputTokens;
    totals.outputTokens += r.outputTokens;
    totals.cacheReadTokens += r.cacheReadTokens;
    totals.cacheWriteTokens += r.cacheWrite5mTokens + r.cacheWrite1hTokens;
    const rates = ratesFor(r.model, r.timestamp);
    if (rates) {
      totals.cost += recordCost(r, rates);
    } else {
      totals.unpricedMessages++;
      unpriced.add(r.model);
    }
  }
  totals.sessions = sessions.size;
  totals.unpricedModels = Array.from(unpriced);
  return totals;
}

export function groupUsage(
  records: ClaudeCodeUsageRecord[],
  key: (r: ClaudeCodeUsageRecord) => string,
  ratesFor: RatesAt,
): { key: string; totals: UsageTotals }[] {
  const groups = new Map<string, ClaudeCodeUsageRecord[]>();
  for (const r of records) {
    const k = key(r);
    const list = groups.get(k);
    if (list) list.push(r); else groups.set(k, [r]);
  }
  return Array.from(groups, ([k, list]) => ({ key: k, totals: summarizeUsage(list, ratesFor) }))
    .sort((a, b) => b.totals.cost - a.totals.cost);
}

/**
 * Per-turn stats for one session. contextTokens is the prompt size of the turn's last
 * main-thread request, which is what the conversation occupies in the context window.
 */
export function sessionTurnStats(
  turns: ClaudeCodeTurn[],
  records: ClaudeCodeUsageRecord[],
  ratesFor: RatesAt,
): TurnStats[] {
  const ordered = [...turns].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  const stats: TurnStats[] = ordered.map((t, i) => ({
    turn: i + 1, timestamp: t.timestamp, requests: 0, contextTokens: 0, outputTokens: 0, cost: 0,
  }));
  if (!stats.length) return stats;
  const sorted = [...records].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  let i = 0;
  for (const r of sorted) {
    while (i + 1 < ordered.length && ordered[i + 1].timestamp <= r.timestamp) i++;
    if (r.timestamp < ordered[0].timestamp) continue;
    const s = stats[i];
    s.requests++;
    s.outputTokens += r.outputTokens;
    const rates = ratesFor(r.model, r.timestamp);
    if (rates) s.cost += recordCost(r, rates);
    if (!r.sidechain) s.contextTokens = r.contextTokens ?? r.inputTokens + r.cacheReadTokens + r.cacheWrite5mTokens + r.cacheWrite1hTokens;
  }
  return stats;
}

/** Share of prompt tokens served from cache. */
export function cacheHitRate(t: Pick<UsageTotals, 'inputTokens' | 'cacheReadTokens' | 'cacheWriteTokens'>): number {
  const prompt = t.inputTokens + t.cacheReadTokens + t.cacheWriteTokens;
  return prompt > 0 ? t.cacheReadTokens / prompt : 0;
}

export function localDay(timestamp: string): string {
  const d = new Date(timestamp);
  if (Number.isNaN(d.getTime())) return 'unknown';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function projectName(cwd: string): string {
  return cwd.split(/[\\/]/).filter(Boolean).pop() ?? (cwd || 'unknown');
}

export function entrypointLabel(entrypoint: string): string {
  if (entrypoint === 'claude-vscode') return 'VS Code extension';
  if (entrypoint === 'cli') return 'CLI';
  return entrypoint;
}
