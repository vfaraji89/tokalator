import { extractTurns, thinkingShare, type TurnFeatures } from '../src/core/advisor/features.pure';
import {
  classifyTurn, AUTONOMOUS_MIN_TOOLS, DESIGN_MIN_THINKING_SHARE, LOOKUP_MAX_TOOLS, MECHANICAL_MAX_EDIT_CHARS,
} from '../src/core/advisor/classify.pure';
import {
  learn, emptyState, smoothedSuccess, classRate, pairKey, parsePairKey, SETTLE_MS, COUNTED_TTL_MS, type PairStats,
} from '../src/core/advisor/learn.pure';
import {
  recommend, weeklyDigest, priceTokens, canonModel, MAX_LINE, MIN_CLASS_TURNS, WEEK_MS, type RateEntry,
} from '../src/core/advisor/recommend.pure';

const T0 = Date.parse('2026-11-01T10:00:00Z');
const at = (min: number) => new Date(T0 + min * 60_000).toISOString();

const human = (min: number, text: string, extra: Record<string, unknown> = {}) => JSON.stringify({
  type: 'user', sessionId: 's1', timestamp: at(min), origin: { kind: 'human' }, message: { role: 'user', content: text }, ...extra,
});
const assistant = (min: number, id: string, opts: {
  model?: string; effort?: string; input?: number; output?: number; cacheRead?: number; cacheWrite?: number; thinking?: number;
  tools?: { name: string; input?: Record<string, unknown> }[]; sidechain?: boolean;
} = {}) => JSON.stringify({
  type: 'assistant', sessionId: 's1', timestamp: at(min), isSidechain: opts.sidechain ?? false,
  requestedModel: opts.model ?? 'claude-opus-5-5', effort: opts.effort ?? 'high', perTurnEffort: opts.effort ?? 'high',
  message: {
    id, model: opts.model ?? 'claude-opus-5-5',
    usage: {
      input_tokens: opts.input ?? 10, output_tokens: opts.output ?? 100,
      cache_read_input_tokens: opts.cacheRead ?? 0, cache_creation_input_tokens: opts.cacheWrite ?? 0,
      output_tokens_details: { thinking_tokens: opts.thinking ?? 0 },
    },
    content: (opts.tools ?? []).map((t, i) => ({ type: 'tool_use', id: `${id}-t${i}`, name: t.name, input: t.input ?? {} })),
  },
});
const result = (min: number, isError = false, toolUseResult?: Record<string, unknown>) => JSON.stringify({
  type: 'user', sessionId: 's1', timestamp: at(min),
  message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'x', is_error: isError, content: '' }] },
  ...(toolUseResult ? { toolUseResult } : {}),
});

function turn(over: Partial<TurnFeatures> = {}): TurnFeatures {
  return {
    sessionId: 's1', start: T0, end: T0 + 60_000, model: 'claude-opus-5-5', effort: 'high',
    tokens: { inputTokens: 1000, outputTokens: 1000, cacheReadTokens: 0, cacheWriteTokens: 0 },
    thinkingTokens: 200, requests: 1, tools: { edit: 0, read: 1, search: 0, bash: 0, agent: 0, other: 0, total: 1 },
    editChars: 0, toolErrors: 0, maxErrorStreak: 0, planMode: false, interrupted: false, retried: false,
    subagentModels: [], promptKey: 'k', ...over,
  };
}

describe('extractTurns', () => {
  it('splits at human prompts and ignores lines before the first one', () => {
    const turns = extractTurns([
      assistant(-1, 'm0'),
      human(0, 'first'), assistant(1, 'm1'),
      human(5, 'second'), assistant(6, 'm2'),
    ]);
    expect(turns).toHaveLength(2);
    expect(turns[0].start).toBe(T0);
    expect(turns[1].requests).toBe(1);
  });

  it('keeps the largest streamed output per message id', () => {
    const [t] = extractTurns([human(0, 'q'), assistant(1, 'm1', { output: 3 }), assistant(1, 'm1', { output: 900, thinking: 300 })]);
    expect(t.tokens.outputTokens).toBe(900);
    expect(t.thinkingTokens).toBe(300);
    expect(t.requests).toBe(1);
    expect(thinkingShare(t)).toBeCloseTo(1 / 3);
  });

  it('counts tool mix, edit size, error streaks and subagent models', () => {
    const [t] = extractTurns([
      human(0, 'q'),
      assistant(1, 'm1', { tools: [{ name: 'Edit' }, { name: 'Read' }, { name: 'Grep' }, { name: 'Bash' }, { name: 'Agent', input: { model: 'claude-haiku-5-5' } }, { name: 'mcp__x__y' }] }),
      result(2, false, { oldString: 'a'.repeat(40), newString: 'b'.repeat(120) }),
      result(2, false, { type: 'create', content: 'c'.repeat(50) }),
      result(3, true), result(3, true), result(4, false), result(4, true),
    ]);
    expect(t.tools).toEqual({ edit: 1, read: 1, search: 1, bash: 1, agent: 1, other: 1, total: 6 });
    expect(t.editChars).toBe(170);
    expect(t.toolErrors).toBe(3);
    expect(t.maxErrorStreak).toBe(2);
    expect(t.subagentModels).toEqual(['claude-haiku-5-5']);
  });

  it('detects interrupts, plan mode and retries of the same prompt', () => {
    const turns = extractTurns([
      human(0, 'Fix the build', { permissionMode: 'plan' }), assistant(1, 'm1'),
      JSON.stringify({ type: 'user', sessionId: 's1', timestamp: at(2), message: { content: [{ type: 'text', text: '[Request interrupted by user]' }] } }),
      human(3, '  fix the   build '), assistant(4, 'm2'),
      human(30, 'fix the build'), assistant(31, 'm3'),
    ]);
    expect(turns[0].planMode).toBe(true);
    expect(turns[0].interrupted).toBe(true);
    expect(turns[0].retried).toBe(true);
    expect(turns[1].retried).toBe(false);
  });

  it('skips sidechain and synthetic lines', () => {
    const turns = extractTurns([
      human(0, 'q'), assistant(1, 'm1', { sidechain: true, output: 5000 }),
      assistant(1, 'm2', { model: '<synthetic>', output: 7000 }),
    ]);
    expect(turns).toHaveLength(0);
  });
});

describe('classifyTurn', () => {
  it('reads plan mode and high thinking as design', () => {
    expect(classifyTurn(turn({ planMode: true }))).toBe('design');
    expect(classifyTurn(turn({ thinkingTokens: DESIGN_MIN_THINKING_SHARE * 1000 }))).toBe('design');
  });
  it('reads error streaks as a debug loop', () => {
    expect(classifyTurn(turn({ maxErrorStreak: 2 }))).toBe('debug');
    expect(classifyTurn(turn({ toolErrors: 3 }))).toBe('debug');
  });
  it('reads many tools or a long run as autonomous', () => {
    expect(classifyTurn(turn({ tools: { edit: 3, read: 20, search: 10, bash: 7, agent: 0, other: 0, total: AUTONOMOUS_MIN_TOOLS } }))).toBe('autonomous');
    expect(classifyTurn(turn({ end: T0 + 25 * 60_000 }))).toBe('autonomous');
  });
  it('reads few tools and no edits as a lookup', () => {
    expect(classifyTurn(turn({ tools: { edit: 0, read: LOOKUP_MAX_TOOLS, search: 0, bash: 0, agent: 0, other: 0, total: LOOKUP_MAX_TOOLS } }))).toBe('lookup');
  });
  it('reads small edits with little thinking as mechanical, large edits as other', () => {
    const tools = { edit: 2, read: 2, search: 0, bash: 0, agent: 0, other: 0, total: 4 };
    expect(classifyTurn(turn({ tools, editChars: 400 }))).toBe('mechanical');
    expect(classifyTurn(turn({ tools, editChars: MECHANICAL_MAX_EDIT_CHARS + 1 }))).toBe('other');
  });
});

const price = (model: string, t: { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number }) => {
  const r = CATALOG.find(c => canonModel(c.id) === canonModel(model));
  return r ? priceTokens(r, t) : undefined;
};
const CATALOG: RateEntry[] = [
  { id: 'claude-big-1', label: 'Big 1', inputCostPerMTok: 10, outputCostPerMTok: 50, cachedInputCostPerMTok: 1 },
  { id: 'claude-small-1', label: 'Small 1', inputCostPerMTok: 1, outputCostPerMTok: 5, cachedInputCostPerMTok: 0.1 },
];

function lookups(n: number, model: string, effort: string, opts: { fail?: number; loops?: number; debug?: boolean; session?: string; startMin?: number } = {}): TurnFeatures[] {
  return Array.from({ length: n }, (_, i) => {
    const start = T0 + ((opts.startMin ?? 0) + i * 30) * 60_000;
    return turn({
      sessionId: opts.session ?? `${model}-${effort}`, start, end: start + 60_000, model, effort,
      tokens: { inputTokens: 20_000, outputTokens: 2_000, cacheReadTokens: 0, cacheWriteTokens: 0 },
      interrupted: i < (opts.fail ?? 0),
      maxErrorStreak: i < (opts.loops ?? 0) ? 3 : opts.debug ? 2 : 0,
      toolErrors: i < (opts.loops ?? 0) ? 3 : opts.debug ? 2 : 0,
    });
  });
}
const NOW = T0 + 60 * 24 * 3600_000;

describe('learn', () => {
  it('keeps small samples near the class prior', () => {
    const s: PairStats = { turns: 1, successes: 0, errorLoops: 0, durationMs: 0, pricedTurns: 0, costUsd: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, thinkingTokens: 0 };
    expect(smoothedSuccess(s, 0.9)).toBeCloseTo(9 / 11);
    expect(smoothedSuccess({ ...s, turns: 200, successes: 100 }, 0.9)).toBeLessThan(0.55);
  });

  it('counts each settled turn once and skips turns still in progress', () => {
    const turns = lookups(5, 'claude-big-1', 'high');
    const once = learn(emptyState(), turns, price, NOW);
    const twice = learn(once, turns, price, NOW);
    expect(twice.classes.lookup?.[pairKey({ model: 'claude-big-1', effort: 'high' })]?.turns).toBe(5);
    const live = learn(emptyState(), [turn({ start: NOW - 60_000, end: NOW - 1000 })], price, NOW);
    expect(Object.keys(live.classes)).toHaveLength(0);
    expect(SETTLE_MS).toBeGreaterThan(0);
  });

  it('stores aggregates only and prunes old session markers', () => {
    const s = learn(emptyState(), lookups(3, 'claude-big-1', 'high'), price, NOW);
    expect(JSON.stringify(s)).not.toContain('promptKey');
    const later = learn(s, [], price, NOW + COUNTED_TTL_MS + 1);
    expect(Object.keys(later.counted)).toHaveLength(0);
  });

  it('round-trips pair keys', () => {
    expect(parsePairKey(pairKey({ model: 'm', effort: 'low' }))).toEqual({ model: 'm', effort: 'low' });
    expect(parsePairKey(pairKey({ model: 'm' }))).toEqual({ model: 'm' });
  });
});

describe('recommend', () => {
  const both = (big: number, small: number, opts: { smallFail?: number } = {}) => learn(emptyState(), [
    ...lookups(big, 'claude-big-1', 'high'),
    ...lookups(small, 'claude-small-1', 'high', { fail: opts.smallFail }),
  ], price, NOW);

  it('needs 30 turns in a class before it says anything', () => {
    expect(recommend(both(MIN_CLASS_TURNS - 11, 10), CATALOG).items).toHaveLength(0);
    expect(recommend(both(MIN_CLASS_TURNS - 10, 10), CATALOG).items).toHaveLength(1);
  });

  it('suggests the cheaper pair with a positive saving range, a short line and a copy line', () => {
    const [r] = recommend(both(40, 15), CATALOG).items;
    expect(r.kind).toBe('cheaper');
    expect(r.to.model).toBe('claude-small-1');
    expect(r.savingPerWeek!.unit).toBe('usd');
    expect(r.savingPerWeek!.lo).toBeGreaterThan(0);
    expect(r.savingPerWeek!.hi).toBeGreaterThan(r.savingPerWeek!.lo);
    expect(r.line.length).toBeLessThanOrEqual(MAX_LINE);
    expect(r.copy).toEqual(['/model claude-small-1']);
    expect(r.turns).toEqual({ cls: 55, from: 40, to: 15 });
    expect(r.note).toMatch(/not measured/);
  });

  it('stays quiet when the cheaper pair succeeds clearly less', () => {
    expect(recommend(both(40, 15, { smallFail: 6 }), CATALOG).items).toHaveLength(0);
  });

  it('frames savings as a share of usage for subscription users', () => {
    const [r] = recommend(both(40, 15), CATALOG, { subscription: true }).items;
    expect(r.savingPerWeek!.unit).toBe('share');
    expect(r.savingPerWeek!.hi).toBeLessThanOrEqual(1);
    expect(r.line).toMatch(/usage/);
  });

  it('reports unknown models and never recommends them', () => {
    const s = learn(emptyState(), [...lookups(40, 'claude-big-1', 'high'), ...lookups(15, 'mystery-9', 'high')], price, NOW);
    const res = recommend(s, CATALOG);
    expect(res.items).toHaveLength(0);
    expect(res.unknownModels).toEqual(['mystery-9']);
  });

  it('suggests a stronger pair when the cheaper default keeps looping', () => {
    const s = learn(emptyState(), [
      ...lookups(40, 'claude-small-1', 'high', { loops: 15, debug: true }),
      ...lookups(15, 'claude-big-1', 'high', { debug: true }),
    ], price, NOW);
    const r = recommend(s, CATALOG).items.find(i => i.kind === 'stronger')!;
    expect(r.cls).toBe('debug');
    expect(r.to.model).toBe('claude-big-1');
    expect(r.extraPerWeek!.hi).toBeGreaterThanOrEqual(r.extraPerWeek!.lo);
    expect(r.line).toMatch(/error loops/);
  });

  it('uses a settings line for an effort change on the same model', () => {
    const s = learn(emptyState(), [
      ...lookups(40, 'claude-big-1', 'high').map(t => ({ ...t, tokens: { ...t.tokens, outputTokens: 20_000 } })),
      ...lookups(15, 'claude-big-1', 'low').map(t => ({ ...t, tokens: { ...t.tokens, outputTokens: 2_000 } })),
    ], price, NOW);
    const [r] = recommend(s, CATALOG).items;
    expect(r.copy).toEqual(['"effortLevel": "low"']);
    expect(r.line).toMatch(/low effort/);
  });
});

describe('weeklyDigest', () => {
  const res = () => recommend(learn(emptyState(), [...lookups(40, 'claude-big-1', 'high'), ...lookups(15, 'claude-small-1', 'high')], price, NOW), CATALOG);
  it('waits a week between digests', () => {
    expect(weeklyDigest(res(), { dismissed: [], lastShownAt: NOW - WEEK_MS + 1, now: NOW })).toHaveLength(0);
    expect(weeklyDigest(res(), { dismissed: [], lastShownAt: NOW - WEEK_MS, now: NOW })).toHaveLength(1);
    expect(weeklyDigest(res(), { dismissed: [], now: NOW })).toHaveLength(1);
  });
  it('never shows a dismissed rule again', () => {
    const r = res();
    expect(weeklyDigest(r, { dismissed: [r.items[0].id], now: NOW })).toHaveLength(0);
  });
});

describe('classRate', () => {
  it('uses a Laplace estimate of the class', () => {
    const s = learn(emptyState(), lookups(8, 'claude-big-1', 'high', { fail: 4 }), price, NOW);
    expect(classRate(s, 'lookup')).toBeCloseTo(5 / 10);
  });
});
