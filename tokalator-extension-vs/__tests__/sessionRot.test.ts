import { sessionList } from '../src/core/agents/sessionList.pure';
import { ClaudeCodeUsageCollector } from '../src/core/claudeCodeUsage.pure';
import { RotCollector } from '../src/core/harness/rot.pure';

const RATES = { id: 'claude-opus-5-6', label: 'Claude Opus 5.6', contextWindow: 1_000_000, inputCostPerMTok: 4, outputCostPerMTok: 20, cachedInputCostPerMTok: 0.2, cacheWriteCostPerMTok: 5 };
const ts = (min: number) => new Date(Date.UTC(2026, 11, 26, 8, min)).toISOString();
const reply = (id: string, min: number, usage: object, content: object[] = []) => JSON.stringify({ type: 'assistant', uuid: id, timestamp: ts(min), sessionId: 's', cwd: '/work/app', message: { id, model: 'claude-opus-5-6', content, usage: { input_tokens: 0, output_tokens: 10, cache_read_input_tokens: 0, ...usage } } });
const prompt = (i: number) => JSON.stringify({ type: 'user', uuid: `p${i}`, timestamp: ts(0), sessionId: 's', origin: { kind: 'human' }, message: { role: 'user', content: 'go' } });
const tool = (id: string, name: string, input: object) => reply(`m${id}`, 1, {}, [{ type: 'tool_use', id, name, input }]);
const result = (id: string, error: boolean) => JSON.stringify({ type: 'user', uuid: `r${id}`, timestamp: ts(1), sessionId: 's', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error: error, content: 'x' }] } });
const score = (lines: string[], fill = 0) => { const c = new RotCollector(); lines.forEach(l => c.addLine(l)); return c.score('s', fill, () => RATES)!; };

describe('session list', () => {
  const rows = (write: object) => {
    const c = new ClaudeCodeUsageCollector();
    c.addText([reply('a', 0, { cache_creation: write, cache_creation_input_tokens: 28_000 }), reply('b', 10, { cache_read_input_tokens: 500_000 })].join('\n'));
    return sessionList(c.records, c.turns, [RATES]);
  };

  test('uses the TTL and write price of the session itself', () => {
    const [hour] = rows({ ephemeral_1h_input_tokens: 28_000, ephemeral_5m_input_tokens: 0 });
    expect(hour.cacheExpiresAt).toBe(Date.parse(ts(70)));
    expect(hour.resumeCost).toBeCloseTo(4);
    expect(hour.freshCost).toBeCloseTo(0.24);
    const [five] = rows({ ephemeral_1h_input_tokens: 0, ephemeral_5m_input_tokens: 28_000 });
    expect(five.cacheExpiresAt).toBe(Date.parse(ts(15)));
    expect(five.resumeCost).toBeCloseTo(2.5);
    expect(five.project).toBe('app');
  });
});

describe('context rot', () => {
  test('a fresh session scores 0 and an unknown one has no score', () => {
    expect(score([prompt(1), tool('1', 'Read', { file_path: 'a' })])).toMatchObject({ score: 0, level: 'fresh' });
    expect(new RotCollector().score('s', 0.9, () => RATES)).toBeNull();
  });

  test('counts a repeated read, but not after an edit or a compaction', () => {
    const read = (id: string) => tool(id, 'Read', { file_path: 'a' });
    expect(score([prompt(1), read('1'), read('2')]).rereads).toBe(1);
    expect(score([prompt(1), read('1'), read('1')]).rereads).toBe(0);
    expect(score([prompt(1), read('1'), tool('2', 'Edit', { file_path: 'a' }), read('3')]).rereads).toBe(0);
    const compact = JSON.stringify({ type: 'system', subtype: 'compact_boundary', uuid: 'c', timestamp: ts(1), sessionId: 's', compactMetadata: { trigger: 'auto', preTokens: 9, postTokens: 1 } });
    expect(score([prompt(1), read('1'), compact, prompt(2), read('2')])).toMatchObject({ rereads: 0, turnsSinceCompact: 1 });
  });

  test('a full, looping, failing session passes the hand-off line', () => {
    const lines = Array.from({ length: 60 }, (_, i) => [prompt(i), tool(`t${i}`, 'Read', { file_path: 'a' }), result(`t${i}`, i >= 40)]).flat();
    const s = score(lines, 0.85);
    expect(s).toMatchObject({ level: 'act', rereads: 10, errorRate: 1 });
    expect(s.score).toBeGreaterThanOrEqual(65);
    expect(s.score).toBeLessThanOrEqual(100);
  });

  describe('each part adds exactly its share', () => {
    const prompts = (n: number) => Array.from({ length: n }, (_, i) => prompt(i));
    const priced = (id: string, input: number) => reply(id, 1, { input_tokens: input, output_tokens: 0 });

    test('fill: nothing at 40%, all 35 points from 80%', () => {
      expect([0.4, 0.7, 0.8, 1].map(f => score([prompt(1)], f).score)).toEqual([0, 26, 35, 35]);
      expect([0.79, 0.8].map(f => score([prompt(1)], f).level)).toEqual(['fresh', 'watch']);
    });

    test('turns since the last compaction: from 20 to 80', () => {
      expect([20, 50, 80, 120].map(n => score(prompts(n)).score)).toEqual([0, 8, 15, 15]);
      expect(score(prompts(80), 0.8)).toMatchObject({ score: 50, level: 'act' });
    });

    test('rereads and reverts count for 10 turns', () => {
      const read = (id: string) => tool(id, 'Read', { file_path: 'a' });
      const looped = [prompt(1), read('0'), read('1'), read('2')];
      expect(score(looped)).toMatchObject({ rereads: 2, score: 6 });
      expect(score([...looped, ...prompts(9)]).rereads).toBe(2);
      expect(score([...looped, ...prompts(10)]).rereads).toBe(0);
      const revert = (id: string, command: string) => tool(id, 'Bash', { command });
      expect(score([prompt(1), revert('a', 'git reset --hard')])).toMatchObject({ reverts: 1, score: 5 });
      expect(score([prompt(1), revert('a', 'git -C x revert HEAD'), revert('b', 'git checkout -- .'), revert('c', 'git checkout main')])).toMatchObject({ reverts: 2, score: 10 });
    });

    test('errors score only when they rise, call cost only past 2x', () => {
      const results = (n: number, bad: (i: number) => boolean) => Array.from({ length: n }, (_, i) => result(`r${i}`, bad(i)));
      expect(score([prompt(1), ...results(40, () => true)])).toMatchObject({ errorRate: 1, score: 0 });
      expect(score([prompt(1), ...results(40, i => i >= 36)])).toMatchObject({ errorRate: 0.2, score: 6 });
      const calls = (late: number, n = 20) => Array.from({ length: n }, (_, i) => priced(`c${i}`, i < 10 ? 1000 : late));
      expect(score([prompt(1), ...calls(5000)])).toMatchObject({ callGrowth: 5, score: 5 });
      expect(score([prompt(1), ...calls(2000)])).toMatchObject({ callGrowth: 2, score: 0 });
      expect(score([prompt(1), ...calls(5000, 19)]).callGrowth).toBeNull();
    });

    test('subagent work is left out', () => {
      const side = (l: string) => JSON.stringify({ ...JSON.parse(l), isSidechain: true });
      const read = (id: string) => side(tool(id, 'Read', { file_path: 'a' }));
      expect(score([prompt(1), read('1'), read('2'), side(result('1', true))])).toMatchObject({ rereads: 0, errorRate: 0 });
    });
  });
});
