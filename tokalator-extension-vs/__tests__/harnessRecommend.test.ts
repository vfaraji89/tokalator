import { ComponentCost } from '../src/core/harness/economics.pure';
import { recommendations, LIMITS } from '../src/core/harness/recommend.pure';
import { ComponentUsage, HarnessUsage } from '../src/core/harness/usage.pure';
import { sessionWaste } from '../src/core/harness/waste.pure';
import { parseSessions } from '../src/core/harness/session.pure';
import { assistant, count, deferredDelta, mcpDelta, toolResult, toolUse } from './harnessFixtures';

const cost = (kind: ComponentCost['kind'], name: string, tokens: number, weeklyCost = 1): ComponentCost =>
  ({ kind, name, tokens, sessions: 12, requests: 100, cost: weeklyCost * 2, weeklyCost, priced: true });
const use = (uses: number, sessionsLoaded: number, sessionsUsed: number): ComponentUsage => ({ uses, sessionsLoaded, sessionsUsed });
const usage = (over: Partial<HarnessUsage> = {}): HarnessUsage =>
  ({ sessions: 12, days: 14, skills: new Map(), mcp: new Map(), tools: new Map(), needsAuth: new Map(), ...over });
const ids = (u: HarnessUsage, costs: ComponentCost[]) => recommendations(u, costs).map(r => `${r.id}:${r.name}`);

describe('recommendations', () => {
  it('returns nothing below the minimum session count', () => {
    expect(recommendations(usage({ sessions: 9 }), [cost('mcp', 'docs', 5000)])).toEqual([]);
  });

  it('suggests disabling a plugin whose skills are never used', () => {
    const u = usage({ skills: new Map([['p:a', use(0, 12, 0)], ['p:b', use(0, 12, 0)]]) });
    const recs = recommendations(u, [cost('skill', 'p:a', 200), cost('skill', 'p:b', 200)]);
    expect(recs.map(r => r.id)).toEqual(['unused-plugin']);
    expect(recs[0]).toMatchObject({ name: 'p', tokens: 400, action: { type: 'setting', key: 'enabledPlugins', target: 'p' } });
  });

  it('keeps a plugin when any of its skills is used', () => {
    const u = usage({ skills: new Map([['p:a', use(3, 12, 2)], ['p:b', use(0, 12, 0)]]) });
    expect(ids(u, [cost('skill', 'p:a', 200), cost('skill', 'p:b', 200)])).toEqual([]);
  });

  it('flags an unused standalone skill above the token limit, and a long description', () => {
    const u = usage({ skills: new Map([['big', use(0, 12, 0)]]) });
    expect(ids(u, [cost('skill', 'big', LIMITS.unusedTokens + 1)])).toEqual(expect.arrayContaining(['unused-skill:big', 'long-skill-description:big']));
    expect(ids(usage({ skills: new Map([['small', use(0, 12, 0)]]) }), [cost('skill', 'small', 100)])).toEqual([]);
  });

  it('suggests disabling an MCP server that is never used', () => {
    const recs = recommendations(usage({ mcp: new Map([['docs', use(0, 12, 0)]]) }), [cost('mcp', 'docs', 4000)]);
    expect(recs[0]).toMatchObject({ id: 'unused-mcp', action: { key: 'disabledMcpjsonServers', target: 'docs' } });
  });

  it('suggests project scope for an MCP server used in under 10 percent of sessions', () => {
    expect(ids(usage({ mcp: new Map([['docs', use(4, 20, 1)]]) }), [cost('mcp', 'docs', 4000)])).toEqual(['mcp-project-scope:docs']);
    expect(ids(usage({ mcp: new Map([['docs', use(4, 20, 5)]]) }), [cost('mcp', 'docs', 4000)])).toEqual([]);
  });

  it('suggests splitting always-loaded instructions above 5K tokens', () => {
    const recs = recommendations(usage(), [cost('instructions', '/a/CLAUDE.md', 4000), cost('memory', '/m/MEMORY.md', 1500)]);
    expect(recs[0]).toMatchObject({ id: 'large-instructions', tokens: 5500, name: '/a/CLAUDE.md' });
  });

  it('sizes always-loaded instructions per project, never across projects', () => {
    const inA = { ...cost('instructions', '/a/CLAUDE.md', 3000), projects: ['/a'] };
    const inB = { ...cost('instructions', '/b/CLAUDE.md', 3000), projects: ['/b'] };
    const user = { ...cost('instructions', '/home/CLAUDE.md', 1000), projects: ['/a', '/b'] };
    expect(recommendations(usage(), [inA, inB, user]).filter(r => r.id === 'large-instructions')).toEqual([]);
    const big = { ...cost('memory', '/a/MEMORY.md', 1500), projects: ['/a'] };
    const [rec] = recommendations(usage(), [inA, inB, user, big]).filter(r => r.id === 'large-instructions');
    expect(rec).toMatchObject({ tokens: 5500, name: '/a/CLAUDE.md' });
  });

  it('flags servers stuck waiting for sign-in', () => {
    expect(ids(usage({ needsAuth: new Map([['vault', 3], ['once', 1]]) }), [])).toEqual(['mcp-needs-auth:vault']);
  });

  it('keeps every line short', () => {
    const u = usage({ skills: new Map([['big', use(0, 12, 0)], ['p:a', use(0, 12, 0)]]), mcp: new Map([['x', use(0, 12, 0)], ['y', use(1, 20, 1)]]), needsAuth: new Map([['v', 5]]) });
    const recs = recommendations(u, [cost('skill', 'big', 400), cost('skill', 'p:a', 400), cost('mcp', 'x', 900), cost('mcp', 'y', 900), cost('instructions', 'c', 6000)]);
    expect(recs.length).toBe(7);
    for (const r of recs) expect(r.line.length).toBeLessThan(60);
  });
});

describe('sessionWaste', () => {
  const rules = (lines: string[]) => sessionWaste(parseSessions(lines.join('\n'), count)[0], count);
  const big = 'x'.repeat(2000);

  it('finds an unchanged file read twice, but not after an edit', () => {
    const twice = rules([
      assistant('s', 'm1', [toolUse('r1', 'Read', { file_path: '/a.ts' })]), toolResult('s', 'r1', big),
      assistant('s', 'm2', [toolUse('r2', 'Read', { file_path: '/a.ts', offset: 10, limit: 20 })]), toolResult('s', 'r2', big),
    ]);
    expect(twice[0]).toMatchObject({ rule: 'repeated-read', count: 1, tokens: 500, evidence: ['r2'] });
    const edited = rules([
      assistant('s', 'm1', [toolUse('r1', 'Read', { file_path: '/a.ts' })]), toolResult('s', 'r1', big),
      assistant('s', 'm2', [toolUse('e1', 'Edit', { file_path: '/a.ts' })]), toolResult('s', 'e1', 'ok'),
      assistant('s', 'm3', [toolUse('r2', 'Read', { file_path: '/a.ts' })]), toolResult('s', 'r2', big),
    ]);
    expect(edited.map(f => f.rule)).not.toContain('repeated-read');
  });

  it('ignores non-overlapping ranges and tiny unchanged-file stubs', () => {
    const out = rules([
      assistant('s', 'm1', [toolUse('r1', 'Read', { file_path: '/a.ts', offset: 1, limit: 50 })]), toolResult('s', 'r1', big),
      assistant('s', 'm2', [toolUse('r2', 'Read', { file_path: '/a.ts', offset: 51, limit: 50 })]), toolResult('s', 'r2', big),
      assistant('s', 'm3', [toolUse('r3', 'Read', { file_path: '/a.ts', offset: 1, limit: 10 })]), toolResult('s', 'r3', 'File unchanged since last read'),
    ]);
    expect(out).toEqual([]);
  });

  it('finds very large tool results by tokens or persisted size', () => {
    const out = rules([
      assistant('s', 'm1', [toolUse('b1', 'Bash'), toolUse('b2', 'Bash')]),
      toolResult('s', 'b1', 'y'.repeat(40_000)),
      toolResult('s', 'b2', 'short', false, { persistedOutputSize: 50_000 }),
    ]);
    expect(out[0]).toMatchObject({ rule: 'large-result', count: 2, evidence: ['b1', 'b2'] });
  });

  it('finds three or more failing tool calls in a row', () => {
    const calls = ['e1', 'e2', 'e3'].flatMap((id, i) => [assistant('s', `m${i}`, [toolUse(id, 'Bash')]), toolResult('s', id, 'error', true)]);
    expect(rules(calls)[0]).toMatchObject({ rule: 'error-loop', count: 1, evidence: ['e1', 'e2', 'e3'] });
    expect(rules(calls.slice(0, 4))).toEqual([]);
  });

  it('finds the same search repeated', () => {
    const out = rules([
      assistant('s', 'm1', [toolUse('g1', 'Grep', { pattern: 'foo', path: 'src' })]), toolResult('s', 'g1', 'hits'),
      assistant('s', 'm2', [toolUse('g2', 'Grep', { path: 'src', pattern: 'foo' })]), toolResult('s', 'g2', 'hits'),
      assistant('s', 'm3', [toolUse('g3', 'Grep', { pattern: 'bar', path: 'src' })]), toolResult('s', 'g3', 'hits'),
    ]);
    expect(out[0]).toMatchObject({ rule: 'repeated-search', count: 1, evidence: ['g2'] });
  });

  it('finds MCP servers loaded but not used in the session', () => {
    const out = rules([
      mcpDelta('s', ['docs', 'chrome'], ['## docs', '## chrome']),
      deferredDelta('s', ['mcp__chrome__navigate']),
      assistant('s', 'm1', [toolUse('c1', 'mcp__chrome__navigate')]), toolResult('s', 'c1', 'ok'),
    ]);
    expect(out[0]).toMatchObject({ rule: 'unused-mcp-loaded', count: 1, evidence: ['docs'] });
  });

  it('keeps every line short', () => {
    const out = rules([
      mcpDelta('s', ['docs'], ['## docs']),
      ...['e1', 'e2', 'e3'].flatMap((id, i) => [assistant('s', `m${i}`, [toolUse(id, 'Read', { file_path: '/a' })]), toolResult('s', id, big, true)]),
    ]);
    expect(out.length).toBeGreaterThan(1);
    for (const f of out) expect(f.line.length).toBeLessThan(60);
  });
});
