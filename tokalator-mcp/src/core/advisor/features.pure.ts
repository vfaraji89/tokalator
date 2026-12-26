// Copied from tokalator-extension-vs/src/core/advisor/features.pure.ts by scripts/sync.mjs. Do not edit.
export interface TokenCounts {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  /** The part of cacheWriteTokens with a 1-hour lifetime, billed at twice the input price. */
  cacheWrite1hTokens?: number;
}

export interface ToolMix {
  edit: number;
  read: number;
  search: number;
  bash: number;
  agent: number;
  other: number;
  total: number;
}

export interface TurnFeatures {
  sessionId: string;
  start: number;
  end: number;
  model: string;
  requestedModel?: string;
  effort?: string;
  tokens: TokenCounts;
  thinkingTokens: number;
  requests: number;
  tools: ToolMix;
  editChars: number;
  toolErrors: number;
  maxErrorStreak: number;
  planMode: boolean;
  interrupted: boolean;
  retried: boolean;
  subagentModels: string[];
  promptKey: string;
}

const RETRY_WINDOW_MS = 10 * 60_000;
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const READ_TOOLS = new Set(['Read', 'NotebookRead']);
const SEARCH_TOOLS = new Set(['Grep', 'Glob', 'WebSearch', 'WebFetch', 'ToolSearch']);
const AGENT_TOOLS = new Set(['Agent', 'Task']);

type Json = Record<string, unknown>;
const obj = (v: unknown): Json | undefined => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : undefined);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const time = (v: unknown): number => {
  const t = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isFinite(t) ? t : 0;
};

function promptText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map(b => (obj(b)?.type === 'text' ? str(obj(b)?.text) ?? '' : '')).join('\n');
}

function hashKey(text: string): string {
  const t = text.trim().replace(/\s+/g, ' ').toLowerCase();
  let h = 0x811c9dc5;
  for (let i = 0; i < t.length; i++) {
    h ^= t.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `${t.length}:${h.toString(36)}`;
}

const isInterruptText = (text: string) => text.startsWith('[Request interrupted');

interface Building extends TurnFeatures {
  usage: Map<string, { tokens: TokenCounts; thinking: number }>;
  errorStreak: number;
}

function startTurn(sessionId: string, start: number, planMode: boolean, promptKey: string): Building {
  return {
    sessionId, start, end: start, model: '', tokens: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
    thinkingTokens: 0, requests: 0, tools: { edit: 0, read: 0, search: 0, bash: 0, agent: 0, other: 0, total: 0 },
    editChars: 0, toolErrors: 0, maxErrorStreak: 0, planMode, interrupted: false, retried: false, subagentModels: [],
    promptKey, usage: new Map(), errorStreak: 0,
  };
}

function finish(b: Building): TurnFeatures {
  const tokens: TokenCounts = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
  let thinking = 0;
  for (const u of b.usage.values()) {
    tokens.inputTokens += u.tokens.inputTokens;
    tokens.outputTokens += u.tokens.outputTokens;
    tokens.cacheReadTokens += u.tokens.cacheReadTokens;
    tokens.cacheWriteTokens += u.tokens.cacheWriteTokens;
    if (u.tokens.cacheWrite1hTokens) tokens.cacheWrite1hTokens = (tokens.cacheWrite1hTokens ?? 0) + u.tokens.cacheWrite1hTokens;
    thinking += u.thinking;
  }
  const { usage: _u, errorStreak: _e, ...rest } = b;
  return { ...rest, tokens, thinkingTokens: thinking, requests: b.usage.size };
}

function addAssistant(b: Building, o: Json): void {
  const m = obj(o.message);
  if (!m) return;
  const model = str(m.model);
  if (model && model !== '<synthetic>') b.model = model;
  const requested = str(o.requestedModel);
  if (requested) b.requestedModel = requested;
  const effort = str(o.perTurnEffort) ?? str(o.effort);
  if (effort) b.effort = effort;
  const usage = obj(m.usage);
  const id = str(m.id) ?? str(o.requestId) ?? str(o.uuid);
  if (usage && id && model !== '<synthetic>') {
    const out = num(usage.output_tokens);
    const prev = b.usage.get(id);
    if (!prev || out >= prev.tokens.outputTokens) {
      b.usage.set(id, {
        tokens: {
          inputTokens: num(usage.input_tokens),
          outputTokens: out,
          cacheReadTokens: num(usage.cache_read_input_tokens),
          cacheWriteTokens: num(usage.cache_creation_input_tokens),
          cacheWrite1hTokens: num(obj(usage.cache_creation)?.ephemeral_1h_input_tokens),
        },
        thinking: num(obj(usage.output_tokens_details)?.thinking_tokens),
      });
    }
  }
  if (!Array.isArray(m.content)) return;
  for (const raw of m.content) {
    const block = obj(raw);
    if (block?.type !== 'tool_use') continue;
    const name = str(block.name) ?? '';
    b.tools.total++;
    if (EDIT_TOOLS.has(name)) b.tools.edit++;
    else if (READ_TOOLS.has(name)) b.tools.read++;
    else if (SEARCH_TOOLS.has(name)) b.tools.search++;
    else if (name === 'Bash') b.tools.bash++;
    else if (AGENT_TOOLS.has(name)) {
      b.tools.agent++;
      const sub = str(obj(block.input)?.model);
      if (sub && !b.subagentModels.includes(sub)) b.subagentModels.push(sub);
    } else b.tools.other++;
  }
}

function addToolResults(b: Building, o: Json): void {
  const result = obj(o.toolUseResult);
  if (result) {
    if (result.interrupted === true) b.interrupted = true;
    const oldS = str(result.oldString);
    const newS = str(result.newString);
    if (oldS !== undefined || newS !== undefined) b.editChars += Math.max(oldS?.length ?? 0, newS?.length ?? 0);
    else if (result.type === 'create' && typeof result.content === 'string') b.editChars += result.content.length;
  }
  const content = obj(o.message)?.content;
  if (!Array.isArray(content)) {
    if (typeof content === 'string' && isInterruptText(content)) b.interrupted = true;
    return;
  }
  for (const raw of content) {
    const block = obj(raw);
    if (!block) continue;
    if (block.type === 'text' && isInterruptText(str(block.text) ?? '')) b.interrupted = true;
    if (block.type !== 'tool_result') continue;
    if (block.is_error === true) {
      b.toolErrors++;
      b.errorStreak++;
      b.maxErrorStreak = Math.max(b.maxErrorStreak, b.errorStreak);
    } else b.errorStreak = 0;
  }
}

/** Splits one Claude Code transcript into user turns: a human prompt up to the next human prompt. */
export function extractTurns(lines: Iterable<string>): TurnFeatures[] {
  const turns: TurnFeatures[] = [];
  let cur: Building | undefined;
  for (const line of lines) {
    if (!line) continue;
    let o: Json;
    try {
      const parsed = obj(JSON.parse(line));
      if (!parsed) continue;
      o = parsed;
    } catch {
      continue;
    }
    if (o.isSidechain === true) continue;
    const t = time(o.timestamp);
    if (o.type === 'user' && obj(o.origin)?.kind === 'human' && o.isMeta !== true) {
      if (cur) turns.push(finish(cur));
      const content = obj(o.message)?.content;
      cur = startTurn(str(o.sessionId) ?? '', t, o.permissionMode === 'plan', hashKey(promptText(content)));
      continue;
    }
    if (!cur) continue;
    if (t > cur.end && (o.type === 'assistant' || o.type === 'user')) cur.end = t;
    if (o.type === 'assistant') addAssistant(cur, o);
    else if (o.type === 'user') addToolResults(cur, o);
  }
  if (cur) turns.push(finish(cur));
  for (let i = 0; i + 1 < turns.length; i++) {
    const a = turns[i];
    const b = turns[i + 1];
    if (a.promptKey === b.promptKey && b.start - a.end <= RETRY_WINDOW_MS) a.retried = true;
  }
  return turns.filter(t => t.model);
}

export function thinkingShare(t: TurnFeatures): number {
  return t.tokens.outputTokens > 0 ? Math.min(1, t.thinkingTokens / t.tokens.outputTokens) : 0;
}
