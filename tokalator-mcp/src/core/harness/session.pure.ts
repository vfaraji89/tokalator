// Copied from tokalator-extension-vs/src/core/harness/session.pure.ts by scripts/sync.mjs. Do not edit.
/**
 * Harness facts from one Claude Code session log (~/.claude/projects/<project>/<session>.jsonl).
 * Pure: no Node or vscode imports, shared with the MCP server and CLI.
 * Account and email fields (session-owner, session_context) are never read.
 */

export interface ToolUse {
  id: string;
  name: string;
  input: Record<string, unknown>;
  index: number;
  sidechain: boolean;
}

export interface ToolResult {
  id: string;
  isError: boolean;
  chars: number;
  tokens: number;
  persistedSize: number;
  index: number;
}

export interface CostState {
  totalCostUSD: number;
  modelUsage: Record<string, { costUSD: number }>;
  at?: string;
}

export interface HarnessSession {
  sessionId: string;
  cwd: string;
  start: string;
  end: string;
  model: string;
  requests: number;
  requestsByModel: Map<string, number>;
  skills: Map<string, string>;
  instructionFiles: Map<string, { type: string; content: string }>;
  mcpBlocks: Map<string, string>;
  deferredLines: Map<string, string>;
  surfacedDefinitions: Map<string, string>;
  needsAuth: Set<string>;
  tools: { name: string; text: string }[];
  system: string[];
  toolUses: ToolUse[];
  toolResults: Map<string, ToolResult>;
  skillUses: Map<string, number>;
  mcpUses: Map<string, number>;
  attributedSkills: Set<string>;
  attributedMcp: Set<string>;
  costState: CostState | null;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);

export function mcpServerOf(toolName: string): string | null {
  const m = /^mcp__(.+?)__/.exec(toolName);
  return m ? m[1] : null;
}

/** The server name as tool names spell it: "claude.ai Claude Docs" and mcp__claude_ai_Claude_Docs__* are one server. */
export function mcpKey(server: string): string {
  return server.replace(/[^a-zA-Z0-9_-]/g, '_');
}

export function splitSkillListing(content: string, names: string[]): Map<string, string> {
  const entries: string[] = [];
  for (const line of content.split('\n')) {
    if (line.startsWith('- ') || entries.length === 0) entries.push(line);
    else entries[entries.length - 1] += '\n' + line;
  }
  const out = new Map<string, string>();
  const unmatched: string[] = [];
  for (const entry of entries) {
    if (!entry.trim()) continue;
    const name = names.find(n => !out.has(n) && (entry.startsWith(`- ${n}:`) || entry.startsWith(`- ${n} `) || entry === `- ${n}`));
    if (name) out.set(name, entry);
    else unmatched.push(entry);
  }
  const rest = names.filter(n => !out.has(n));
  rest.forEach((n, i) => { if (unmatched[i] !== undefined) out.set(n, unmatched[i]); });
  return out;
}

function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  return arr(content).map(b => str(obj(b).text)).join('\n');
}

function blank(sessionId: string): HarnessSession {
  return {
    sessionId, cwd: '', start: '', end: '', model: '', requests: 0, requestsByModel: new Map(),
    skills: new Map(), instructionFiles: new Map(), mcpBlocks: new Map(), deferredLines: new Map(),
    surfacedDefinitions: new Map(), needsAuth: new Set(), tools: [], system: [],
    toolUses: [], toolResults: new Map(), skillUses: new Map(), mcpUses: new Map(),
    attributedSkills: new Set(), attributedMcp: new Set(), costState: null,
  };
}

export type TokenCounter = (text: string) => number;

export const approxTokens: TokenCounter = text => Math.ceil(text.length / 4);

export class HarnessSessionCollector {
  constructor(private readonly count: TokenCounter = approxTokens) {}

  private sessions = new Map<string, HarnessSession>();
  private requestIds = new Map<string, Set<string>>();
  private seenTools = new Set<string>();
  private index = 0;
  private lastTs = '';

  /** Pass sidechain for a subagent's log: its own tools, instructions and system prompt are not what the main session loads. */
  addLine(line: string, sidechain = false): void {
    if (!line) return;
    let j: Record<string, unknown>;
    try { j = JSON.parse(line); } catch { return; }
    const type = str(j.type);
    const sessionId = str(j.sessionId);
    if (!sessionId || type === 'session-owner' || type === 'attachment' && str(obj(j.attachment).type) === 'session_context') return;
    let s = this.sessions.get(sessionId);
    if (!s) { s = blank(sessionId); this.sessions.set(sessionId, s); }
    const ts = str(j.timestamp);
    if (ts) { this.lastTs = ts; if (!s.start || ts < s.start) s.start = ts; if (ts > s.end) s.end = ts; }
    if (!s.cwd && str(j.cwd)) s.cwd = str(j.cwd);
    this.index++;

    if (sidechain || j.isSidechain === true) {
      if (type === 'attachment' && str(obj(j.attachment).type) !== 'invoked_skills' || type === 'api-request-shape' || type === 'cost-state') return;
    }

    if (type === 'attachment') this.attachment(s, obj(j.attachment));
    else if (type === 'api-request-shape') this.shape(s, obj(j.shape));
    else if (type === 'cost-state') {
      const usage: CostState['modelUsage'] = {};
      for (const [m, u] of Object.entries(obj(j.modelUsage))) usage[m] = { costUSD: num(obj(u).costUSD) };
      s.costState = { totalCostUSD: num(j.totalCostUSD), modelUsage: usage, at: this.lastTs };
    } else if (type === 'assistant') this.assistant(s, j);
    else if (type === 'user') this.user(s, j);
  }

  addText(text: string): void {
    for (const line of text.split('\n')) this.addLine(line);
  }

  get all(): HarnessSession[] {
    return Array.from(this.sessions.values());
  }

  private attachment(s: HarnessSession, a: Record<string, unknown>): void {
    switch (str(a.type)) {
      case 'skill_listing': {
        const names = arr(a.names).map(str).filter(Boolean);
        for (const [n, entry] of splitSkillListing(str(a.content), names)) s.skills.set(n, entry);
        break;
      }
      case 'instructions':
        for (const f of arr(a.files)) {
          const file = obj(f);
          if (str(file.content)) s.instructionFiles.set(str(file.path) || str(file.type), { type: str(file.type) || 'Project', content: str(file.content) });
        }
        break;
      case 'nested_memory': {
        const c = obj(a.content);
        const content = str(c.content);
        if (content) s.instructionFiles.set(str(c.path) || str(a.path), { type: str(c.type) || 'Project', content });
        break;
      }
      case 'mcp_instructions_delta': {
        const blocks = arr(a.addedBlocks).map(str);
        arr(a.addedNames).map(str).forEach((n, i) => { if (n) s.mcpBlocks.set(n, blocks[i] ?? ''); });
        for (const n of arr(a.removedNames).map(str)) s.mcpBlocks.delete(n);
        break;
      }
      case 'deferred_tools_delta': {
        const lines = arr(a.addedLines).map(str);
        arr(a.addedNames).map(str).forEach((n, i) => { if (n) s.deferredLines.set(n, lines[i] || n); });
        for (const n of arr(a.removedNames).map(str)) s.deferredLines.delete(n);
        for (const d of arr(a.surfacedDefinitions)) {
          const def = obj(d);
          if (str(def.name)) s.surfacedDefinitions.set(str(def.name), JSON.stringify(def.definition ?? def.listing ?? ''));
        }
        s.needsAuth = new Set(arr(a.needsAuthMcpServers).map(str).filter(Boolean));
        break;
      }
      case 'invoked_skills':
        for (const k of arr(a.skills)) {
          const name = str(obj(k).name);
          if (name) s.skillUses.set(name, (s.skillUses.get(name) ?? 0) + 1);
        }
        break;
    }
  }

  private shape(s: HarnessSession, shape: Record<string, unknown>): void {
    const tools = arr(shape.tools).map(t => {
      const tool = obj(t);
      return { name: str(tool.name), text: JSON.stringify({ name: tool.name, description: tool.description, input_schema: tool.input_schema }) };
    }).filter(t => t.name);
    if (tools.length) s.tools = tools;
    const system = arr(shape.system).map(b => str(obj(b).text)).filter(Boolean);
    if (system.length) s.system = system;
  }

  private assistant(s: HarnessSession, j: Record<string, unknown>): void {
    const msg = obj(j.message);
    const sidechain = j.isSidechain === true;
    const id = str(msg.id);
    if (str(j.attributionSkill)) s.attributedSkills.add(str(j.attributionSkill));
    if (str(j.attributionMcpServer)) s.attributedMcp.add(str(j.attributionMcpServer));
    if (id && !sidechain) {
      let ids = this.requestIds.get(s.sessionId);
      if (!ids) { ids = new Set(); this.requestIds.set(s.sessionId, ids); }
      const model = str(msg.model) && !str(msg.model).startsWith('<') ? str(msg.model) : '';
      if (!ids.has(id)) {
        ids.add(id);
        s.requests++;
        if (model) s.requestsByModel.set(model, (s.requestsByModel.get(model) ?? 0) + 1);
      }
      if (model) s.model = model;
    }
    for (const b of arr(msg.content)) {
      const block = obj(b);
      if (block.type !== 'tool_use') continue;
      const toolId = str(block.id);
      if (!toolId || this.seenTools.has(toolId)) continue;
      this.seenTools.add(toolId);
      const name = str(block.name);
      const input = obj(block.input);
      s.toolUses.push({ id: toolId, name, input, index: this.index, sidechain });
      if (name === 'Skill' && str(input.skill)) s.skillUses.set(str(input.skill), (s.skillUses.get(str(input.skill)) ?? 0) + 1);
      const server = mcpServerOf(name);
      if (server) s.mcpUses.set(server, (s.mcpUses.get(server) ?? 0) + 1);
    }
  }

  private user(s: HarnessSession, j: Record<string, unknown>): void {
    const tur = obj(j.toolUseResult);
    for (const b of arr(obj(j.message).content)) {
      const block = obj(b);
      if (block.type !== 'tool_result') continue;
      const id = str(block.tool_use_id);
      if (!id || s.toolResults.has(id)) continue;
      const text = resultText(block.content);
      s.toolResults.set(id, { id, isError: block.is_error === true, chars: text.length, tokens: text ? this.count(text) : 0, persistedSize: num(tur.persistedOutputSize), index: this.index });
    }
  }
}

export function parseSessions(text: string, count: TokenCounter = approxTokens): HarnessSession[] {
  const c = new HarnessSessionCollector(count);
  c.addText(text);
  return c.all;
}
