// Copied from tokalator-extension-vs/src/core/harness/recommend.pure.ts by scripts/sync.mjs. Do not edit.
import { ComponentCost } from './economics.pure.js';
import { ComponentKind } from './inventory.pure.js';
import { HarnessUsage, MIN_SESSIONS } from './usage.pure.js';

export type RuleId =
  | 'unused-plugin'
  | 'unused-skill'
  | 'unused-mcp'
  | 'mcp-project-scope'
  | 'long-skill-description'
  | 'large-instructions'
  | 'mcp-needs-auth';

export interface HarnessAction {
  type: 'setting' | 'file' | 'scope' | 'auth';
  key?: string;
  target: string;
}

export interface Recommendation {
  id: RuleId;
  kind: ComponentKind;
  name: string;
  line: string;
  tokens: number;
  uses: number;
  sessions: number;
  sessionsUsed: number;
  weeklyCost: number;
  action: HarnessAction;
}

export const LIMITS = { unusedTokens: 300, skillTokens: 150, instructionTokens: 5000, scopeShare: 0.1, authSessions: 3 };

const pluginOf = (skill: string): string | null => (skill.includes(':') ? skill.split(':')[0] : null);

export function recommendations(usage: HarnessUsage, costs: ComponentCost[]): Recommendation[] {
  if (usage.sessions < MIN_SESSIONS) return [];
  const out: Recommendation[] = [];
  const sessions = usage.sessions;

  const plugins = new Map<string, { tokens: number; weeklyCost: number; uses: number; used: number; loaded: number }>();
  for (const c of costs.filter(x => x.kind === 'skill')) {
    const u = usage.skills.get(c.name);
    const plugin = pluginOf(c.name);
    if (plugin) {
      const p = plugins.get(plugin) ?? { tokens: 0, weeklyCost: 0, uses: 0, used: 0, loaded: 0 };
      p.tokens += c.tokens; p.weeklyCost += c.weeklyCost; p.uses += u?.uses ?? 0;
      p.used += u?.sessionsUsed ?? 0; p.loaded = Math.max(p.loaded, u?.sessionsLoaded ?? 0);
      plugins.set(plugin, p);
    } else if (!u?.sessionsUsed && c.tokens > LIMITS.unusedTokens) {
      out.push({ id: 'unused-skill', kind: 'skill', name: c.name, line: 'Skill unused in every session', tokens: c.tokens, uses: 0, sessions: u?.sessionsLoaded ?? c.sessions, sessionsUsed: 0, weeklyCost: c.weeklyCost, action: { type: 'file', target: c.name } });
    }
    if (!plugin && c.tokens > LIMITS.skillTokens) {
      out.push({ id: 'long-skill-description', kind: 'skill', name: c.name, line: 'Skill description is long, trim it', tokens: c.tokens, uses: u?.uses ?? 0, sessions: u?.sessionsLoaded ?? c.sessions, sessionsUsed: u?.sessionsUsed ?? 0, weeklyCost: c.weeklyCost, action: { type: 'file', target: c.name } });
    }
  }
  for (const [plugin, p] of plugins) {
    if (p.used === 0 && p.tokens > LIMITS.unusedTokens) {
      out.push({ id: 'unused-plugin', kind: 'skill', name: plugin, line: 'Plugin skills unused, disable the plugin', tokens: p.tokens, uses: 0, sessions: p.loaded, sessionsUsed: 0, weeklyCost: p.weeklyCost, action: { type: 'setting', key: 'enabledPlugins', target: plugin } });
    }
  }

  for (const c of costs.filter(x => x.kind === 'mcp')) {
    const u = usage.mcp.get(c.name);
    const loaded = u?.sessionsLoaded ?? c.sessions;
    const used = u?.sessionsUsed ?? 0;
    if (used === 0 && c.tokens > LIMITS.unusedTokens) {
      out.push({ id: 'unused-mcp', kind: 'mcp', name: c.name, line: 'MCP server never used, disable it', tokens: c.tokens, uses: 0, sessions: loaded, sessionsUsed: 0, weeklyCost: c.weeklyCost, action: { type: 'setting', key: 'disabledMcpjsonServers', target: c.name } });
    } else if (used > 0 && loaded > 0 && used / loaded < LIMITS.scopeShare) {
      out.push({ id: 'mcp-project-scope', kind: 'mcp', name: c.name, line: 'Rarely used MCP, move to project scope', tokens: c.tokens, uses: u?.uses ?? 0, sessions: loaded, sessionsUsed: used, weeklyCost: c.weeklyCost, action: { type: 'scope', key: '.mcp.json', target: c.name } });
    }
  }

  const allInstructions = costs.filter(x => x.kind === 'instructions' || x.kind === 'memory');
  const projects = Array.from(new Set(allInstructions.flatMap(c => c.projects ?? [])));
  const scopes = projects.length ? projects.map(p => allInstructions.filter(c => !c.projects || c.projects.includes(p))) : [allInstructions];
  const total = (list: ComponentCost[]) => list.reduce((n, c) => n + c.tokens, 0);
  const instructions = scopes.reduce((a, b) => (total(b) > total(a) ? b : a));
  const instructionTokens = total(instructions);
  if (instructionTokens > LIMITS.instructionTokens) {
    const largest = instructions.reduce((a, b) => (b.tokens > a.tokens ? b : a));
    out.push({ id: 'large-instructions', kind: largest.kind, name: largest.name, line: 'Always-loaded instructions are large, split', tokens: instructionTokens, uses: 0, sessions, sessionsUsed: 0, weeklyCost: instructions.reduce((n, c) => n + c.weeklyCost, 0), action: { type: 'file', target: largest.name } });
  }

  for (const [server, n] of usage.needsAuth) {
    if (n >= LIMITS.authSessions) {
      out.push({ id: 'mcp-needs-auth', kind: 'mcp', name: server, line: 'MCP server waits for sign-in', tokens: 0, uses: 0, sessions: n, sessionsUsed: 0, weeklyCost: 0, action: { type: 'auth', target: server } });
    }
  }

  return out.sort((a, b) => b.weeklyCost - a.weeklyCost || b.tokens - a.tokens);
}
