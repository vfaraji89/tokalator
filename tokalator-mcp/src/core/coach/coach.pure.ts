// Copied from tokalator-extension-vs/src/core/coach/coach.pure.ts by scripts/sync.mjs. Do not edit.
/**
 * The next Claude Code command to try, from evidence in the user's own transcripts.
 * Pure: no Node or vscode imports, shared with the MCP server and CLI.
 * Prompt text is never kept: only lengths, counts, folders touched and the session's ai-title (in memory).
 */
import { parsePairKey, type AdvisorState } from '../advisor/learn.pure.js';
import { commandAvailable, type CommandInfo } from './sources.pure.js';

export const ACTIVE_MS = 30 * 60_000;
export const COMPACT_MIN_SHARE = 0.6;
export const COMPACT_MAX_TURNS_LEFT = 20;
export const AUTOCOMPACT_MIN_WINDOW = 1_000_000;
export const AUTOCOMPACT_NEAR_SHARE = 0.8;
export const AUTOCOMPACT_MIN_COMPACTIONS = 2;
export const CLEAR_MIN_TURNS = 30;
export const CLEAR_MIN_FILE_CALLS = 3;
export const SIDE_QUESTION_MAX_CHARS = 160;
export const BTW_MIN_SIDE_QUESTIONS = 3;
export const BRANCH_MIN_ROLLBACKS = 3;
export const MEMORY_MIN_TOKENS = 5000;
export const PROMPTS_MIN = 10;
export const PROMPTS_REPEAT_MIN = 3;
export const LOOKUP_MIN_TURNS = 10;
export const LOOKUP_HIGH_SHARE = 0.5;
export const HIGH_EFFORTS = new Set(['high', 'xhigh', 'max']);
export const RECAP_MIN_HOURS = 2;
export const RECAP_MIN_TURNS = 10;
export const FORK_MIN_QUEUED = 3;
export const DISMISS_MS = 30 * 86_400_000;
export const COOLDOWN_MS = 86_400_000;
export const FOCUS_MAX = 40;

export const RULE_IDS = ['compact', 'autocompact', 'clear', 'mcp-disable', 'memory', 'fewer-prompts', 'effort-low', 'branch', 'btw', 'fork', 'recap'] as const;

export type RuleId = typeof RULE_IDS[number];

export interface Evidence {
  value: number;
  unit: 'pct' | 'tokens' | 'count' | 'hours';
  prefix?: string;
  suffix?: string;
}

export interface Suggestion {
  id: RuleId;
  title: string;
  command: string;
  reason: string;
  evidence: Evidence[];
  value: number;
}

export interface SessionFacts {
  sessionId: string;
  model: string;
  start: number;
  end: number;
  turns: number;
  contextTokens: number;
  growthPerTurn: number;
  sideQuestions: number;
  queuedPrompts: number;
  lastTurnNewFolders: boolean;
  title: string;
}

export interface WindowFacts {
  sessions: number;
  compactionsNearWindow: number;
  nearWindowPreTokens: number;
  rollbacks: number;
  permissionPrompts: number;
  repeatedPrompts: number;
}

export interface CoachInput {
  now: number;
  installed: string | null;
  commands: CommandInfo[];
  session: SessionFacts | null;
  context?: { tokens: number; window: number; growthPerTurn: number } | null;
  window: WindowFacts;
  unusedMcp: { name: string; tokens: number; sessions: number }[];
  memoryTokens: number;
  lookup: { turns: number; high: number } | null;
}

export interface CoachState {
  dismissed: Record<string, number>;
  copied: Record<string, number>;
}

export const emptyCoachState = (): CoachState => ({ dismissed: {}, copied: {} });

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {});
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);
const time = (v: unknown): number => { const t = Date.parse(str(v)); return Number.isFinite(t) ? t : 0; };

const FILE_TOOLS = new Set(['Read', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Glob', 'Grep']);
const ROLLBACK = /\bgit\s+(?:reset\s+(?:[^|;&]*\s)?--hard\b|revert\b|checkout\s+(?:--\s|\.(?:\s|$))|restore\s+(?!--staged)\S|stash\s+drop\b|clean\s+-\w*f)/;

interface Turn { tools: number; question: boolean; folders: Set<string> }

interface Building {
  id: string;
  cwd: string;
  model: string;
  start: number;
  end: number;
  title: string;
  turns: Turn[];
  context: number;
  turnContexts: number[];
  queued: number;
  compactions: { preTokens: number; model: string }[];
  rollbacks: number;
}

function promptOf(content: unknown): string {
  if (typeof content === 'string') return content;
  return Array.isArray(content) ? content.map(b => (obj(b).type === 'text' ? str(obj(b).text) : '')).join('\n') : '';
}

function folderOf(input: Json, cwd: string): string | null {
  const p = str(input.file_path) || str(input.notebook_path) || str(input.path);
  if (!p) return null;
  const rel = cwd && p.startsWith(cwd.replace(/\/$/, '') + '/') ? p.slice(cwd.replace(/\/$/, '').length + 1) : p.replace(/^\/+/, '');
  const parts = rel.split(/[\\/]/).filter(Boolean);
  parts.pop();
  return parts.slice(0, 2).join('/') || '.';
}

export class CoachCollector {
  private sessions = new Map<string, Building>();
  private pending = new Map<string, string>();
  private prompts = new Map<string, { at: number; count: number }>();
  private seen = new Set<string>();

  addLine(line: string): void {
    if (!line || line[0] !== '{') return;
    let j: Json;
    try { j = JSON.parse(line); } catch { return; }
    const id = str(j.sessionId);
    const type = str(j.type);
    if (!id || type === 'session-owner') return;
    let s = this.sessions.get(id);
    if (!s) {
      s = { id, cwd: '', model: '', start: 0, end: 0, title: '', turns: [], context: 0, turnContexts: [], queued: 0, compactions: [], rollbacks: 0 };
      this.sessions.set(id, s);
    }
    const t = time(j.timestamp);
    if (t) { if (!s.start || t < s.start) s.start = t; if (t > s.end) s.end = t; }
    if (!s.cwd && str(j.cwd)) s.cwd = str(j.cwd);
    if (type === 'ai-title' && str(j.aiTitle)) s.title = str(j.aiTitle);
    else if (type === 'assistant') this.assistant(s, j);
    else if (type === 'user') this.user(s, j, t);
    else if (type === 'system' && j.subtype === 'compact_boundary') this.compaction(s, obj(j.compactMetadata));
    else if (type === 'attachment') {
      const a = obj(j.attachment);
      if (a.type === 'queued_command' && a.humanTurn === true && obj(a.origin).kind === 'human' && j.isSidechain !== true) s.queued++;
    }
  }

  addText(text: string): void {
    for (const line of text.split('\n')) this.addLine(line);
  }

  private closeTurn(s: Building): void {
    if (s.turns.length && s.context) s.turnContexts.push(s.context);
  }

  private user(s: Building, j: Json, t: number): void {
    if (j.isSidechain === true) return;
    const decision = obj(j.permissionDecision);
    if (str(decision.source).startsWith('user')) {
      for (const b of Array.isArray(obj(j.message).content) ? obj(j.message).content as unknown[] : []) {
        const key = this.pending.get(str(obj(b).tool_use_id));
        if (!key) continue;
        const p = this.prompts.get(key) ?? { at: 0, count: 0 };
        p.count++;
        p.at = Math.max(p.at, t);
        this.prompts.set(key, p);
      }
    }
    for (const b of Array.isArray(obj(j.message).content) ? obj(j.message).content as unknown[] : []) this.pending.delete(str(obj(b).tool_use_id));
    if (obj(j.origin).kind !== 'human' || j.isMeta === true) return;
    const text = promptOf(obj(j.message).content).trim();
    if (!text || text.startsWith('<command-') || text.startsWith('<local-command')) return;
    this.closeTurn(s);
    s.turns.push({ tools: 0, question: text.length <= SIDE_QUESTION_MAX_CHARS && text.includes('?'), folders: new Set() });
  }

  private assistant(s: Building, j: Json): void {
    if (j.isSidechain === true) return;
    const msg = obj(j.message);
    const model = str(msg.model);
    if (model && !model.startsWith('<')) s.model = model;
    const u = obj(msg.usage);
    const ctx = num(u.input_tokens) + num(u.cache_read_input_tokens) + num(u.cache_creation_input_tokens);
    if (ctx && model && !model.startsWith('<')) s.context = ctx;
    const turn = s.turns[s.turns.length - 1];
    for (const b of Array.isArray(msg.content) ? msg.content : []) {
      const block = obj(b);
      const tid = str(block.id);
      if (block.type !== 'tool_use' || !tid || this.seen.has(tid)) continue;
      this.seen.add(tid);
      const name = str(block.name);
      const input = obj(block.input);
      if (turn) {
        turn.tools++;
        if (FILE_TOOLS.has(name)) { const f = folderOf(input, s.cwd); if (f) turn.folders.add(f); }
      }
      const cmd = name === 'Bash' ? str(input.command) : '';
      if (cmd && ROLLBACK.test(cmd)) s.rollbacks++;
      this.pending.set(tid, name === 'Bash' ? 'Bash ' + cmd.trim().split(/\s+/).slice(0, 2).join(' ') : name);
    }
  }

  private compaction(s: Building, meta: Json): void {
    this.closeTurn(s);
    s.compactions.push({ preTokens: num(meta.preTokens), model: s.model });
    s.turnContexts = [];
    s.context = num(meta.postTokens);
  }

  /** The latest session and aggregates over sessions that ended after `since`. */
  facts(windowOf: (model: string) => number | undefined, since = 0): { session: SessionFacts | null; window: WindowFacts } {
    const recent = Array.from(this.sessions.values()).filter(s => s.end >= since && s.turns.length > 0);
    const last = recent.reduce<Building | null>((a, s) => (!a || s.end > a.end ? s : a), null);
    const window: WindowFacts = { sessions: recent.length, compactionsNearWindow: 0, nearWindowPreTokens: 0, rollbacks: 0, permissionPrompts: 0, repeatedPrompts: 0 };
    for (const s of recent) {
      window.rollbacks += s.rollbacks;
      for (const c of s.compactions) {
        const w = windowOf(c.model) ?? 0;
        if (w >= AUTOCOMPACT_MIN_WINDOW && c.preTokens >= w * AUTOCOMPACT_NEAR_SHARE) {
          window.compactionsNearWindow++;
          window.nearWindowPreTokens = Math.max(window.nearWindowPreTokens, c.preTokens);
        }
      }
    }
    for (const p of this.prompts.values()) {
      if (p.at < since) continue;
      window.permissionPrompts += p.count;
      window.repeatedPrompts = Math.max(window.repeatedPrompts, p.count);
    }
    return { session: last ? sessionFacts(last) : null, window };
  }
}

function sessionFacts(s: Building): SessionFacts {
  const ctxs = s.context ? [...s.turnContexts, s.context] : s.turnContexts;
  const growth = ctxs.length >= 3 ? Math.max(0, Math.round((ctxs[ctxs.length - 1] - ctxs[0]) / (ctxs.length - 1))) : 0;
  let side = 0;
  for (let i = 1; i + 1 < s.turns.length; i++) {
    const t = s.turns[i];
    if (t.question && t.tools === 0 && s.turns[i - 1].tools > 0 && s.turns[i + 1].tools > 0) side++;
  }
  const lastTurn = s.turns[s.turns.length - 1];
  const earlier = new Set<string>();
  for (const t of s.turns.slice(0, -1)) for (const f of t.folders) earlier.add(f);
  const newFolders = !!lastTurn && lastTurn.folders.size > 0 && earlier.size > 0 && Array.from(lastTurn.folders).every(f => !earlier.has(f));
  return {
    sessionId: s.id, model: s.model, start: s.start, end: s.end, turns: s.turns.length, contextTokens: s.context, growthPerTurn: growth,
    sideQuestions: side, queuedPrompts: s.queued, lastTurnNewFolders: newFolders && lastTurn.tools >= CLEAR_MIN_FILE_CALLS, title: s.title,
  };
}

export function lookupEffort(state: AdvisorState | null | undefined): { turns: number; high: number } | null {
  const bucket = state?.classes.lookup;
  if (!bucket) return null;
  let turns = 0;
  let high = 0;
  for (const [key, s] of Object.entries(bucket)) {
    turns += s.turns;
    if (HIGH_EFFORTS.has(parsePairKey(key).effort ?? '')) high += s.turns;
  }
  return { turns, high };
}

export function focusText(title: string): string {
  const t = title.replace(/[^\p{L}\p{N} .,'/-]+/gu, ' ').replace(/\s+/g, ' ').trim();
  if (t.length <= FOCUS_MAX) return t.toLowerCase();
  const head = t.slice(0, FOCUS_MAX);
  return head.slice(0, Math.max(head.lastIndexOf(' '), 20)).toLowerCase();
}

const slug = (title: string) => focusText(title).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32).replace(/-$/, '');

const MCP_NAME = /^[\w.@-]{1,64}$/;

export function harnessCommand(id: string, name: string, commands: CommandInfo[], installed: string | null): string | null {
  if (id === 'unused-mcp' && MCP_NAME.test(name) && commandAvailable(commands, '/mcp', installed, /disable/)) return `/mcp disable ${name}`;
  if (id === 'large-instructions' && commandAvailable(commands, '/memory', installed)) return '/memory';
  return null;
}

export function coachRules(i: CoachInput): Suggestion[] {
  const out: Suggestion[] = [];
  const has = (name: string, arg?: RegExp) => commandAvailable(i.commands, name, i.installed, arg);
  const s = i.session;
  const active = !!s && i.now - s.end <= ACTIVE_MS;
  const ctx = i.context ?? (s ? { tokens: s.contextTokens, window: 0, growthPerTurn: s.growthPerTurn } : null);

  if (active && ctx && ctx.window > 0 && ctx.growthPerTurn > 0 && has('/compact')) {
    const share = ctx.tokens / ctx.window;
    const left = Math.max(0, Math.floor((ctx.window - ctx.tokens) / ctx.growthPerTurn));
    if (share >= COMPACT_MIN_SHARE && left <= COMPACT_MAX_TURNS_LEFT) {
      const focus = s!.title ? focusText(s!.title) : '';
      out.push({
        id: 'compact', value: 100, title: 'Compact before the window fills',
        command: focus ? `/compact focus on ${focus}` : '/compact',
        reason: focus ? 'Context is filling fast' : 'Context is filling fast, add a focus',
        evidence: [{ value: share, unit: 'pct', prefix: 'ctx ' }, { value: ctx.growthPerTurn, unit: 'tokens', prefix: '+', suffix: ' / turn' }, { value: left, unit: 'count', prefix: '~', suffix: ' turns left' }],
      });
    }
  }

  if (i.window.compactionsNearWindow >= AUTOCOMPACT_MIN_COMPACTIONS && has('/autocompact')) {
    out.push({
      id: 'autocompact', value: 90, title: 'Compact earlier on the 1M window', command: '/autocompact 500k',
      reason: 'Compactions run close to the 1M limit',
      evidence: [{ value: i.window.compactionsNearWindow, unit: 'count', suffix: ' compactions' }, { value: i.window.nearWindowPreTokens, unit: 'tokens', suffix: ' before' }],
    });
  }

  if (active && s!.turns >= CLEAR_MIN_TURNS && s!.lastTurnNewFolders && has('/clear')) {
    const name = s!.title ? slug(s!.title) : '';
    out.push({
      id: 'clear', value: 80, title: 'Start the new task fresh',
      command: name && has('/clear', /name/) ? `/clear ${name}` : '/clear',
      reason: 'Long session, new work in other folders',
      evidence: [{ value: s!.turns, unit: 'count', suffix: ' turns' }, ...(ctx && ctx.window ? [{ value: ctx.tokens / ctx.window, unit: 'pct' as const, prefix: 'ctx ' }] : [])],
    });
  }

  const mcp = i.unusedMcp.filter(m => MCP_NAME.test(m.name)).sort((a, b) => b.tokens - a.tokens)[0];
  if (mcp && has('/mcp', /disable/)) {
    out.push({
      id: 'mcp-disable', value: 70, title: 'MCP server never used', command: `/mcp disable ${mcp.name}`,
      reason: 'Loaded in every session, never called',
      evidence: [{ value: 0, unit: 'count', suffix: ' uses' }, { value: mcp.sessions, unit: 'count', suffix: ' sessions' }, { value: mcp.tokens, unit: 'tokens', suffix: ' / turn' }],
    });
  }

  if (i.memoryTokens > MEMORY_MIN_TOKENS && has('/memory')) {
    out.push({
      id: 'memory', value: 60, title: 'Trim always-loaded memory', command: '/memory',
      reason: 'CLAUDE.md and memory load on every request',
      evidence: [{ value: i.memoryTokens, unit: 'tokens', suffix: ' / turn' }],
    });
  }

  if ((i.window.permissionPrompts >= PROMPTS_MIN || i.window.repeatedPrompts >= PROMPTS_REPEAT_MIN) && has('/fewer-permission-prompts')) {
    out.push({
      id: 'fewer-prompts', value: 50, title: 'Allow the calls you approve each time', command: '/fewer-permission-prompts',
      reason: 'You approve the same tool calls again',
      evidence: [{ value: i.window.permissionPrompts, unit: 'count', suffix: ' prompts' }, { value: i.window.repeatedPrompts, unit: 'count', suffix: '× same call' }],
    });
  }

  if (i.lookup && i.lookup.turns >= LOOKUP_MIN_TURNS && i.lookup.high / i.lookup.turns >= LOOKUP_HIGH_SHARE && has('/effort', /level|low/)) {
    out.push({
      id: 'effort-low', value: 45, title: 'Use low effort for quick lookups', command: '/effort low',
      reason: 'Lookup turns run at high effort',
      evidence: [{ value: i.lookup.high, unit: 'count', suffix: ' lookups' }, { value: i.lookup.high / i.lookup.turns, unit: 'pct', suffix: ' at high' }],
    });
  }

  if (i.window.rollbacks >= BRANCH_MIN_ROLLBACKS && has('/branch')) {
    out.push({
      id: 'branch', value: 40, title: 'Branch before a risky direction', command: '/branch',
      reason: 'Recent work was rolled back with git',
      evidence: [{ value: i.window.rollbacks, unit: 'count', suffix: ' rollbacks' }],
    });
  }

  if (active && s!.sideQuestions >= BTW_MIN_SIDE_QUESTIONS && has('/btw')) {
    out.push({
      id: 'btw', value: 30, title: 'Ask side questions with /btw', command: '/btw',
      reason: 'Side questions mid-task stay in context',
      evidence: [{ value: s!.sideQuestions, unit: 'count', suffix: ' side questions' }],
    });
  }

  if (active && s!.queuedPrompts >= FORK_MIN_QUEUED && has('/fork')) {
    out.push({
      id: 'fork', value: 25, title: 'Fork the next task to run alongside', command: '/fork',
      reason: 'You queued prompts while Claude worked',
      evidence: [{ value: s!.queuedPrompts, unit: 'count', suffix: ' queued' }],
    });
  }

  const hours = s ? (s.end - s.start) / 3_600_000 : 0;
  if (active && hours >= RECAP_MIN_HOURS && s!.turns >= RECAP_MIN_TURNS && has('/recap')) {
    out.push({
      id: 'recap', value: 10, title: 'Recap this long session', command: '/recap',
      reason: 'Session has run for hours',
      evidence: [{ value: hours, unit: 'hours' }, { value: s!.turns, unit: 'count', suffix: ' turns' }],
    });
  }

  return out.sort((a, b) => b.value - a.value);
}

export function eligible(s: Suggestion, state: CoachState, now: number): boolean {
  const d = state.dismissed[s.id];
  const c = state.copied[s.id];
  return !(d && now - d < DISMISS_MS) && !(c && now - c < COOLDOWN_MS);
}

export function nextCommand(input: CoachInput, state: CoachState = emptyCoachState()): Suggestion | null {
  return coachRules(input).find(s => eligible(s, state, input.now)) ?? null;
}

export function dismiss(state: CoachState, id: string, now: number): CoachState {
  return { ...state, dismissed: { ...state.dismissed, [id]: now } };
}

export function markCopied(state: CoachState, id: string, now: number): CoachState {
  return { ...state, copied: { ...state.copied, [id]: now } };
}

const tok = (n: number) => (n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${+(n / 1e3).toFixed(1)}K` : String(Math.round(n)));

export function evidenceText(e: Evidence): string {
  const v = e.unit === 'pct' ? `${Math.round(e.value * 100)}%` : e.unit === 'tokens' ? tok(e.value) : e.unit === 'hours' ? `${e.value.toFixed(1)}h` : String(Math.round(e.value));
  return `${e.prefix ?? ''}${v}${e.suffix ?? ''}`;
}
