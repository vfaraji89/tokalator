import { harnessInventory, redact, stableHash } from '../src/core/harness/inventory.pure';
import { harnessUsage } from '../src/core/harness/usage.pure';
import { carryCost, harnessCosts, memoCounter } from '../src/core/harness/economics.pure';
import { reconcile } from '../src/core/harness/reconcile.pure';
import { parseSessions } from '../src/core/harness/session.pure';
import { NOW, assistant, count, deferredDelta, instructions, line, mcpDelta, shape, skillListing, toolUse } from './harnessFixtures';

const session = (sid: string, extra: string[] = []) => [
  skillListing(sid, ['alpha', 'plug:beta']),
  mcpDelta(sid, ['docs'], ['## docs\n' + 'd'.repeat(396)]),
  deferredDelta(sid, ['mcp__docs__search', 'mcp__docs__fetch', 'WebFetch']),
  instructions(sid, [{ path: '/work/app/CLAUDE.md', type: 'Project', content: 'r'.repeat(800) }, { path: '/m/MEMORY.md', type: 'AutoMem', content: 'm'.repeat(40) }]),
  shape(sid, [{ name: 'Read', description: 'read' }, { name: 'mcp__docs__search', description: 'search docs' }], ['s'.repeat(4000)]),
  assistant(sid, `${sid}-m1`),
  assistant(sid, `${sid}-m2`),
  ...extra,
].join('\n');

describe('harnessInventory', () => {
  it('splits always-loaded context into components by kind', () => {
    const [s] = parseSessions(session('s1'));
    const inv = harnessInventory(s, count, 1_000_000);
    const kinds = inv.components.map(c => `${c.kind}:${c.name}`);
    expect(kinds).toEqual(expect.arrayContaining(['system:System prompt', 'tool:Read', 'skill:alpha', 'skill:plug:beta', 'mcp:docs', 'instructions:/work/app/CLAUDE.md', 'memory:/m/MEMORY.md']));
    expect(kinds).not.toContain('tool:mcp__docs__search');
    expect(inv.byKind.system).toBe(1000);
    expect(inv.total).toBe(inv.components.reduce((n, c) => n + c.tokens, 0));
    expect(inv.share).toBeCloseTo(inv.total / 1_000_000);
  });

  it('counts an MCP server as its block, its deferred name lines and any loaded definitions', () => {
    const [s] = parseSessions(session('s1'));
    const docs = harnessInventory(s, count).components.find(c => c.kind === 'mcp')!;
    const parts = ['## docs\n' + 'd'.repeat(396), 'mcp__docs__search', 'mcp__docs__fetch', s.tools[1].text].join('\n');
    expect(docs.tokens).toBe(count(parts));
  });

  it('redacts names to stable hashes but keeps built-in tool names', () => {
    const [s] = parseSessions(session('s1'));
    const r = redact(harnessInventory(s, count));
    expect(r.components.find(c => c.kind === 'tool')!.name).toBe('Read');
    expect(r.components.find(c => c.kind === 'mcp')!.name).toBe(stableHash('docs'));
    expect(JSON.stringify(r)).not.toContain('/work/app');
    expect(stableHash('docs')).toBe(stableHash('docs'));
    expect(stableHash('docs')).not.toBe(stableHash('docz'));
  });
});

describe('harnessUsage', () => {
  it('counts loads, uses and sessions within the window', () => {
    const sessions = parseSessions([
      session('s1', [assistant('s1', 's1-m3', [toolUse('t1', 'Skill', { skill: 'alpha' }), toolUse('t2', 'mcp__docs__search'), toolUse('t3', 'Read')])]),
      session('s2'),
      session('old', [assistant('old', 'old-m9', [], {}, 60 * 24 * 30)]).replace(/"timestamp":"[^"]+"/g, `"timestamp":"${new Date(NOW - 30 * 86_400_000).toISOString()}"`),
    ].join('\n'));
    const u = harnessUsage(sessions, 14, NOW);
    expect(u.sessions).toBe(2);
    expect(u.skills.get('alpha')).toEqual({ uses: 1, sessionsLoaded: 2, sessionsUsed: 1 });
    expect(u.skills.get('plug:beta')).toEqual({ uses: 0, sessionsLoaded: 2, sessionsUsed: 0 });
    expect(u.mcp.get('docs')).toEqual({ uses: 1, sessionsLoaded: 2, sessionsUsed: 1 });
    expect(u.tools.get('Read')).toBe(1);
  });
});

describe('one MCP server under two spellings', () => {
  const text = [
    mcpDelta('d1', ['claude.ai Claude Docs'], ['Docs server instructions. '.repeat(20)]),
    deferredDelta('d1', ['mcp__claude_ai_Claude_Docs__batch', 'mcp__claude_ai_Claude_Docs__update']),
    assistant('d1', 'a1', [toolUse('t1', 'mcp__claude_ai_Claude_Docs__batch')]),
  ].join('\n');

  it('is one inventory row', () => {
    const [s] = parseSessions(text);
    const mcp = harnessInventory(s, count).components.filter(c => c.kind === 'mcp');
    expect(mcp.map(c => c.name)).toEqual(['claude_ai_Claude_Docs']);
  });

  it('is loaded once and counted as used', () => {
    const u = harnessUsage(parseSessions(text), 14, NOW);
    expect(Array.from(u.mcp.keys())).toEqual(['claude_ai_Claude_Docs']);
    expect(u.mcp.get('claude_ai_Claude_Docs')).toEqual({ uses: 1, sessionsLoaded: 1, sessionsUsed: 1 });
  });
});

describe('economics', () => {
  const rates = { inputCostPerMTok: 4, outputCostPerMTok: 20, cachedInputCostPerMTok: 0.2, cacheWriteCostPerMTok: 5 };

  it('prices carry as tokens x requests x cache read plus one cache write', () => {
    expect(carryCost(1_000_000, 10, rates)).toBeCloseTo(10 * 0.2 + 5);
    expect(carryCost(1_000_000, 1, { inputCostPerMTok: 2, outputCostPerMTok: 8 })).toBeCloseTo(4);
  });

  it('sums per component over sessions and scales to a week', () => {
    const sessions = parseSessions([session('s1'), session('s2')].join('\n'));
    const rows = harnessCosts(sessions, count, () => rates, { days: 14, now: NOW, contextWindow: 1_000_000 });
    const system = rows.find(r => r.kind === 'system')!;
    expect(system).toMatchObject({ tokens: 1000, sessions: 2, requests: 4, priced: true });
    expect(system.cost).toBeCloseTo(2 * carryCost(1000, 2, rates));
    expect(system.weeklyCost).toBeCloseTo(system.cost / 2);
    expect(system.share).toBeCloseTo(0.001);
  });

  it('prices each request at its own model after a mid-session model switch', () => {
    const haiku = { inputCostPerMTok: 0.1, outputCostPerMTok: 0.5, cachedInputCostPerMTok: 0.01, cacheWriteCostPerMTok: 0.125 };
    const on = (id: string, model: string) => line({ type: 'assistant', sessionId: 'sw', cwd: '/work/app', timestamp: new Date(NOW - 60_000).toISOString(), uuid: id, message: { id, model, content: [] } });
    const text = [shape('sw', [], ['x'.repeat(4000)]), on('a1', 'claude-opus-5-5'), on('a2', 'claude-opus-5-5'), on('a3', 'claude-opus-5-5'), on('a4', 'claude-haiku-5-5')].join('\n');
    const [s] = parseSessions(text);
    expect(s.model).toBe('claude-haiku-5-5');
    const rows = harnessCosts([s], count, m => (m === 'claude-opus-5-5' ? rates : m === 'claude-haiku-5-5' ? haiku : undefined), { days: 14, now: NOW });
    const system = rows.find(r => r.kind === 'system')!;
    expect(system.requests).toBe(4);
    expect(system.cost).toBeCloseTo(carryCost(1000, 3, rates) + carryCost(1000, 1, haiku));
  });

  it('records the projects each component loaded in', () => {
    const at = (sid: string, cwd: string) => [
      line({ type: 'attachment', sessionId: sid, cwd, timestamp: new Date(NOW - 60_000).toISOString(), uuid: `i-${sid}`, attachment: { type: 'instructions', files: [{ path: `${cwd}/CLAUDE.md`, type: 'Project', content: 'x'.repeat(400) }, { path: '/home/CLAUDE.md', type: 'User', content: 'y'.repeat(400) }] } }),
      line({ type: 'assistant', sessionId: sid, cwd, timestamp: new Date(NOW - 50_000).toISOString(), uuid: `a-${sid}`, message: { id: `m-${sid}`, model: 'claude-opus-5-5', content: [] } }),
    ];
    const rows = harnessCosts(parseSessions([...at('p1', '/a'), ...at('p2', '/b')].join('\n')), count, () => rates, { now: NOW });
    expect(rows.find(r => r.name === '/a/CLAUDE.md')!.projects).toEqual(['/a']);
    expect(rows.find(r => r.name === '/home/CLAUDE.md')!.projects).toEqual(['/a', '/b']);
  });

  it('marks components unpriced when the model has no rates', () => {
    const rows = harnessCosts(parseSessions(session('s1')), count, () => undefined, { now: NOW });
    expect(rows.every(r => !r.priced && r.cost === 0)).toBe(true);
  });

  it('memoizes the counter by text', () => {
    const calls: string[] = [];
    const c = memoCounter(t => { calls.push(t); return t.length; });
    c('abc'); c('abc'); c('de');
    expect(calls).toEqual(['abc', 'de']);
  });
});

describe('reconcile', () => {
  it('compares computed cost with cost-state and flags more than 5 percent', () => {
    const state = { totalCostUSD: 10, modelUsage: { a: { costUSD: 8 }, b: { costUSD: 2 } } };
    expect(reconcile(state, { a: 8.1, b: 2 })).toMatchObject({ reported: 10, exceeds: false });
    const off = reconcile(state, { a: 9, b: 2 })!;
    expect(off.exceeds).toBe(true);
    expect(off.delta).toBeCloseTo(1);
    expect(off.models[0]).toMatchObject({ model: 'a', delta: 1 });
  });

  it('returns null without a cost-state record', () => {
    expect(reconcile(null, { a: 1 })).toBeNull();
  });
});
