// Copied from tokalator-extension-vs/src/core/harness/usage.pure.ts by scripts/sync.mjs. Do not edit.
import { HarnessSession, mcpKey, mcpServerOf } from './session.pure.js';

export interface ComponentUsage {
  uses: number;
  sessionsLoaded: number;
  sessionsUsed: number;
}

export interface HarnessUsage {
  sessions: number;
  days: number;
  skills: Map<string, ComponentUsage>;
  mcp: Map<string, ComponentUsage>;
  tools: Map<string, number>;
  needsAuth: Map<string, number>;
}

export const MIN_SESSIONS = 10;
export const DEFAULT_DAYS = 14;

const entry = (m: Map<string, ComponentUsage>, key: string): ComponentUsage => {
  let u = m.get(key);
  if (!u) { u = { uses: 0, sessionsLoaded: 0, sessionsUsed: 0 }; m.set(key, u); }
  return u;
};

export function inWindow(sessions: HarnessSession[], days = DEFAULT_DAYS, now = Date.now()): HarnessSession[] {
  const since = now - days * 86_400_000;
  return sessions.filter(s => s.end && Date.parse(s.end) >= since);
}

export function harnessUsage(sessions: HarnessSession[], days = DEFAULT_DAYS, now = Date.now()): HarnessUsage {
  const recent = inWindow(sessions, days, now).filter(s => s.requests > 0);
  const skills = new Map<string, ComponentUsage>();
  const mcp = new Map<string, ComponentUsage>();
  const tools = new Map<string, number>();
  const needsAuth = new Map<string, number>();

  for (const s of recent) {
    const loadedServers = new Set<string>(Array.from(s.mcpBlocks.keys(), mcpKey));
    for (const t of s.deferredLines.keys()) { const v = mcpServerOf(t); if (v) loadedServers.add(v); }
    for (const t of s.tools) { const v = mcpServerOf(t.name); if (v) loadedServers.add(v); }

    for (const name of s.skills.keys()) entry(skills, name).sessionsLoaded++;
    for (const server of loadedServers) entry(mcp, server).sessionsLoaded++;

    const usedSkills = new Set([...s.skillUses.keys(), ...s.attributedSkills]);
    for (const name of usedSkills) {
      const u = entry(skills, name);
      u.uses += s.skillUses.get(name) ?? 0;
      u.sessionsUsed++;
    }
    const usedServers = new Set([...s.mcpUses.keys(), ...Array.from(s.attributedMcp, mcpKey)]);
    for (const server of usedServers) {
      const u = entry(mcp, server);
      u.uses += s.mcpUses.get(server) ?? 0;
      u.sessionsUsed++;
    }
    for (const t of s.toolUses) if (!mcpServerOf(t.name)) tools.set(t.name, (tools.get(t.name) ?? 0) + 1);
    for (const server of new Set(Array.from(s.needsAuth, mcpKey))) needsAuth.set(server, (needsAuth.get(server) ?? 0) + 1);
  }
  return { sessions: recent.length, days, skills, mcp, tools, needsAuth };
}
