import type { UsageRates } from './claudeCodeUsage.pure';
import { harnessCosts, memoCounter } from './harness/economics.pure';
import { ComponentKind, harnessInventory } from './harness/inventory.pure';
import { recommendations, type HarnessAction, type RuleId } from './harness/recommend.pure';
import { HarnessSession, TokenCounter, mcpServerOf } from './harness/session.pure';
import { DEFAULT_DAYS, MIN_SESSIONS, harnessUsage, inWindow } from './harness/usage.pure';
import { sessionWaste, type WasteRule } from './harness/waste.pure';

export const TOOL_ROWS = 6;
export const TABLE_ROWS = 8;
export const SUGGESTION_ROWS = 5;
export const WASTE_ROWS = 3;

export interface ToolRow { name: string; count: number; tokens: number; latest: boolean }

export interface SessionTools {
  total: number;
  resultTokens: number;
  rows: ToolRow[];
}

export interface HarnessRow {
  kind: ComponentKind;
  name: string;
  tokens: number;
  uses: number | null;
  sessions: number;
  weeklyCost: number | null;
}

export interface HarnessSuggestion {
  id: RuleId;
  line: string;
  name: string;
  tokens: number;
  weeklyCost: number;
  sessionsUsed: number;
  sessions: number;
  action: HarnessAction;
  command?: string;
}

export interface WasteRow { rule: WasteRule; line: string; count: number; tokens: number }

export interface Insights {
  sessionId: string;
  model: string;
  effort: string | null;
  harness: {
    total: number;
    share: number | null;
    byKind: Record<ComponentKind, number>;
    sessions: number;
    minSessions: number;
    days: number;
    rows: HarnessRow[];
    suggestions: HarnessSuggestion[];
  };
  waste: WasteRow[];
  tools: SessionTools;
  coach: { unusedMcp: { name: string; tokens: number; sessions: number }[]; memoryTokens: number };
}

export const toolGroup = (name: string): string => (mcpServerOf(name) ? 'MCP' : name === 'Agent' || name === 'Task' ? 'Agent' : name);

export function mainThreadEffort(line: string): { sessionId: string; effort: string } | null {
  if (!line.includes('ffort"') || !line.includes('"assistant"')) return null;
  try {
    const j = JSON.parse(line) as Record<string, unknown>;
    const e = typeof j.perTurnEffort === 'string' ? j.perTurnEffort : typeof j.effort === 'string' ? j.effort : null;
    return j.type === 'assistant' && j.isSidechain !== true && e && typeof j.sessionId === 'string' ? { sessionId: j.sessionId, effort: e } : null;
  } catch {
    return null;
  }
}

export function sessionTools(s: HarnessSession): SessionTools {
  const seen = new Set<string>();
  const uses = s.toolUses.filter(t => (t.id && seen.has(t.id) ? false : (seen.add(t.id), true))).sort((a, b) => a.index - b.index);
  const counts = new Map<string, { count: number; tokens: number }>();
  let resultTokens = 0;
  for (const t of uses) {
    const tokens = s.toolResults.get(t.id)?.tokens ?? 0;
    const g = counts.get(toolGroup(t.name)) ?? { count: 0, tokens: 0 };
    g.count++;
    g.tokens += tokens;
    counts.set(toolGroup(t.name), g);
    resultTokens += tokens;
  }
  const latest = uses.length ? toolGroup(uses[uses.length - 1].name) : null;
  const sorted = Array.from(counts.entries()).sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0]));
  const head = sorted.slice(0, TOOL_ROWS - (sorted.length > TOOL_ROWS ? 1 : 0));
  const rest = sorted.slice(head.length);
  const rows: ToolRow[] = head.map(([name, g]) => ({ name, count: g.count, tokens: g.tokens, latest: name === latest }));
  if (rest.length) rows.push({ name: 'Other', count: rest.reduce((n, r) => n + r[1].count, 0), tokens: rest.reduce((n, r) => n + r[1].tokens, 0), latest: rest.some(r => r[0] === latest) });
  return { total: uses.length, resultTokens, rows };
}

export function buildInsights(
  sessions: HarnessSession[],
  count: TokenCounter,
  rates: (model: string, at?: string) => (UsageRates & { contextWindow?: number }) | undefined,
  opts: { now?: number; days?: number; effort?: (sessionId: string) => string | null } = {},
): Insights | null {
  const now = opts.now ?? Date.now();
  const days = opts.days ?? DEFAULT_DAYS;
  const recent = inWindow(sessions, days, now).filter(s => s.requests > 0).sort((a, b) => a.end.localeCompare(b.end));
  const last = recent[recent.length - 1];
  if (!last) return null;
  const counter = memoCounter(count);
  const window = rates(last.model)?.contextWindow || undefined;
  const inv = harnessInventory(last, counter, window);
  const costs = harnessCosts(recent, counter, rates, { days, now, contextWindow: window });
  const usage = harnessUsage(recent, days, now);
  const recs = recommendations(usage, costs);
  const usesOf = (kind: ComponentKind, name: string): number | null =>
    kind === 'skill' ? usage.skills.get(name)?.uses ?? 0
      : kind === 'mcp' ? usage.mcp.get(name)?.uses ?? 0
        : kind === 'tool' ? usage.tools.get(name) ?? 0
          : null;
  return {
    sessionId: last.sessionId,
    model: last.model,
    effort: opts.effort?.(last.sessionId) ?? null,
    harness: {
      total: inv.total,
      share: inv.share ?? null,
      byKind: inv.byKind,
      sessions: usage.sessions,
      minSessions: MIN_SESSIONS,
      days,
      rows: costs.slice(0, TABLE_ROWS).map(c => ({
        kind: c.kind, name: c.name, tokens: c.tokens, uses: usesOf(c.kind, c.name), sessions: c.sessions,
        weeklyCost: c.priced ? c.weeklyCost : null,
      })),
      suggestions: recs.slice(0, SUGGESTION_ROWS).map(r => ({
        id: r.id, line: r.line, name: r.name, tokens: r.tokens, weeklyCost: r.weeklyCost,
        sessionsUsed: r.sessionsUsed, sessions: r.sessions, action: r.action,
      })),
    },
    waste: sessionWaste(last, counter)
      .sort((a, b) => b.tokens - a.tokens)
      .slice(0, WASTE_ROWS)
      .map(f => ({ rule: f.rule, line: f.line, count: f.count, tokens: f.tokens })),
    tools: sessionTools(last),
    coach: {
      unusedMcp: recs.filter(r => r.id === 'unused-mcp').map(r => ({ name: r.name, tokens: r.tokens, sessions: r.sessions })),
      memoryTokens: inv.byKind.instructions + inv.byKind.memory,
    },
  };
}
