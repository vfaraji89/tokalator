import { buildInsights, mainThreadEffort, sessionTools, toolGroup, TOOL_ROWS } from '../src/core/insights.pure';
import { parseSessions } from '../src/core/harness/session.pure';
import { parseDashboardMessage } from '../src/webview/messages.pure';
import { NOW, assistant, count, shape, skillListing, toolResult, toolUse } from './harnessFixtures';

const opus = { inputCostPerMTok: 4, outputCostPerMTok: 20, cachedInputCostPerMTok: 0.2, cacheWriteCostPerMTok: 5, contextWindow: 1_000_000 };
const rates = (m: string) => (m === 'claude-opus-5-5' ? opus : undefined);

function session(sid: string, tools: [string, string][]): string {
  return [
    skillListing(sid, ['review', 'deploy']),
    shape(sid, [{ name: 'Read', description: 'Reads a file from disk.' }], ['You are a coding agent.']),
    ...tools.map(([id, name], i) => assistant(sid, `m${sid}${i}`, [toolUse(id, name, { file_path: `/work/app/f${i}.ts` })])),
    ...tools.map(([id]) => toolResult(sid, id, 'x'.repeat(400))),
  ].join('\n');
}

describe('sessionTools', () => {
  it('counts calls per tool, groups MCP, marks the latest and dedupes ids', () => {
    const [s] = parseSessions(session('a', [['t1', 'Read'], ['t2', 'Read'], ['t3', 'mcp__docs__search'], ['t4', 'Edit']]) + '\n' + assistant('a', 'dup', [toolUse('t1', 'Read')]), count);
    const tools = sessionTools(s);
    expect(tools.total).toBe(4);
    expect(tools.rows).toEqual([
      { name: 'Read', count: 2, tokens: 200, latest: false },
      { name: 'Edit', count: 1, tokens: 100, latest: true },
      { name: 'MCP', count: 1, tokens: 100, latest: false },
    ]);
    expect(tools.resultTokens).toBe(400);
  });

  it('caps rows and folds the rest into Other', () => {
    const names = ['Read', 'Edit', 'Bash', 'Grep', 'Glob', 'Write', 'WebFetch', 'TodoWrite'];
    const [s] = parseSessions(session('b', names.map((n, i) => [`x${i}`, n])), count);
    const rows = sessionTools(s).rows;
    expect(rows).toHaveLength(TOOL_ROWS);
    expect(rows[rows.length - 1]).toMatchObject({ name: 'Other', count: 3, latest: true });
  });

  it('labels subagent tools as Agent', () => {
    expect(toolGroup('Task')).toBe('Agent');
    expect(toolGroup('mcp__github__create_pr')).toBe('MCP');
  });
});

describe('buildInsights', () => {
  it('returns null without sessions in the window', () => {
    expect(buildInsights([], count, rates, { now: NOW })).toBeNull();
  });

  it('measures the harness of the latest session and prices it from the catalog', () => {
    const sessions = parseSessions(session('c', [['c1', 'Read']]), count);
    const ins = buildInsights(sessions, count, rates, { now: NOW })!;
    expect(ins.sessionId).toBe('c');
    expect(ins.harness.total).toBeGreaterThan(0);
    expect(ins.harness.share).toBeCloseTo(ins.harness.total / 1_000_000, 8);
    expect(ins.harness.rows.length).toBeGreaterThan(0);
    expect(ins.harness.rows.every(r => r.weeklyCost !== null && r.weeklyCost > 0)).toBe(true);
    expect(ins.harness.suggestions).toEqual([]);
    expect(ins.tools.total).toBe(1);
  });

  it('leaves weekly cost empty for an unknown model instead of guessing', () => {
    const sessions = parseSessions(session('d', [['d1', 'Read']]), count);
    const ins = buildInsights(sessions, count, () => undefined, { now: NOW })!;
    expect(ins.harness.share).toBeNull();
    expect(ins.harness.rows.every(r => r.weeklyCost === null)).toBe(true);
  });
});

describe('parseDashboardMessage', () => {
  it('accepts known commands with valid fields', () => {
    expect(parseDashboardMessage({ command: 'openFile', uri: 'file:///work/app/a.ts' })).toEqual({ command: 'openFile', uri: 'file:///work/app/a.ts' });
    expect(parseDashboardMessage({ command: 'openHook', i: '3' })).toEqual({ command: 'openHook', i: 3 });
    expect(parseDashboardMessage({ command: 'setCostDisplay', mode: 'tokens' })).toEqual({ command: 'setCostDisplay', mode: 'tokens' });
    expect(parseDashboardMessage({ command: 'refresh' })).toEqual({ command: 'refresh' });
  });

  it('rejects unknown commands, bad schemes and malformed fields', () => {
    expect(parseDashboardMessage(null)).toBeNull();
    expect(parseDashboardMessage({ command: 'runShell', text: 'rm -rf /' })).toBeNull();
    expect(parseDashboardMessage({ command: 'openFile', uri: 'https://evil.example/x' })).toBeNull();
    expect(parseDashboardMessage({ command: 'openFile', uri: 'command:workbench.action.terminal.new' })).toBeNull();
    expect(parseDashboardMessage({ command: 'openHook', i: '-1' })).toBeNull();
    expect(parseDashboardMessage({ command: 'openHook', i: '1e3' })).toBeNull();
    expect(parseDashboardMessage({ command: 'setCostDisplay', mode: 'free' })).toBeNull();
    expect(parseDashboardMessage({ command: 'switchModel', modelId: '<script>' })).toBeNull();
    expect(parseDashboardMessage({ command: 'agentModel', agent: '../../x' })).toBeNull();
    expect(parseDashboardMessage({ command: 'adviceDismiss', id: 'a b' })).toBeNull();
  });
});

describe('mainThreadEffort', () => {
  const line = (effort: string, isSidechain: boolean) =>
    JSON.stringify({ type: 'assistant', sessionId: 's1', isSidechain, perTurnEffort: effort, effort, message: { id: 'm', model: 'claude-opus-5-5' } });

  it('follows an effort change on the main thread', () => {
    expect(mainThreadEffort(line('high', false))).toEqual({ sessionId: 's1', effort: 'high' });
    expect(mainThreadEffort(line('low', false))).toEqual({ sessionId: 's1', effort: 'low' });
  });

  it('ignores a subagent running at another effort in the same session', () => {
    expect(mainThreadEffort(line('medium', true))).toBeNull();
  });
});
