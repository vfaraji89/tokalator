import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  ACTIVE_MS, AUTOCOMPACT_MIN_COMPACTIONS, BRANCH_MIN_ROLLBACKS, BTW_MIN_SIDE_QUESTIONS, COOLDOWN_MS, DISMISS_MS, FORK_MIN_QUEUED,
  LOOKUP_MIN_TURNS, MEMORY_MIN_TOKENS, PROMPTS_MIN, CLEAR_MIN_TURNS,
  CoachCollector, coachRules, dismiss, emptyCoachState, evidenceText, focusText, harnessCommand, lookupEffort, markCopied, nextCommand,
  type CoachInput, type SessionFacts, type WindowFacts,
} from '../src/core/coach/coach.pure';
import { fetchIfStale, FETCH_EVERY_MS, type FetchFn } from '../src/core/coach/fetch.pure';
import { ClaudeCodeSources } from '../src/core/coach/sourcesCache';
import { parseCommands, CHANGELOG_URL, COMMANDS_URL } from '../src/core/coach/sources.pure';
import { emptyState, pairKey } from '../src/core/advisor/learn.pure';
import { parseDashboardMessage } from '../src/webview/messages.pure';

const ALL = parseCommands(`
| Command | Purpose |
| :- | :- |
| \`/compact [instructions]\` | Free up context. |
| \`/autocompact [auto\\|<tokens>]\` | Set the window. Requires Claude Code v2.1.221 or later |
| \`/clear [name]\` | Start a new conversation. Aliases: \`/reset\`, \`/new\` |
| \`/mcp [reconnect (<server>\\|all)\\|enable\\|disable [<server>\\|all]]\` | Manage MCP. |
| \`/memory\` | Edit CLAUDE.md files. |
| \`/fewer-permission-prompts\` | Scan your transcripts. |
| \`/effort [level\\|auto]\` | Set the effort level. |
| \`/branch [name]\` | Branch the conversation. |
| \`/btw [question]\` | Ask a side question. |
| \`/fork [prompt]\` | Copy the conversation. |
| \`/recap\` | One-line summary. |
`);

const NOW = Date.parse('2026-11-20T12:00:00Z');
const quietWindow: WindowFacts = { sessions: 12, compactionsNearWindow: 0, nearWindowPreTokens: 0, rollbacks: 0, permissionPrompts: 0, repeatedPrompts: 0 };
const session = (over: Partial<SessionFacts> = {}): SessionFacts => ({
  sessionId: 's1', model: 'claude-opus-5-5', start: NOW - 30 * 60_000, end: NOW - 60_000, turns: 8, contextTokens: 100_000, growthPerTurn: 5_000,
  sideQuestions: 0, queuedPrompts: 0, lastTurnNewFolders: false, title: '', ...over,
});
const input = (over: Partial<CoachInput> = {}): CoachInput => ({
  now: NOW, installed: '2.1.300', commands: ALL, session: session(), context: null, window: quietWindow, unusedMcp: [], memoryTokens: 0, lookup: null, ...over,
});
const ids = (i: CoachInput) => coachRules(i).map(s => s.id);

describe('coach rules', () => {
  it('fires nothing on a quiet session', () => {
    expect(ids(input())).toEqual([]);
  });

  it('compact: over 60% with the window filling within 20 turns', () => {
    const hot = input({ context: { tokens: 700_000, window: 1_000_000, growthPerTurn: 20_000 }, session: session({ title: 'Build the command coach' }) });
    const [s] = coachRules(hot);
    expect(s.id).toBe('compact');
    expect(s.command).toBe('/compact focus on build the command coach');
    expect(s.evidence.map(evidenceText)).toEqual(['ctx 70%', '+20K / turn', '~15 turns left']);
    expect(ids(input({ context: { tokens: 500_000, window: 1_000_000, growthPerTurn: 20_000 } }))).toEqual([]);
    expect(ids(input({ context: { tokens: 700_000, window: 1_000_000, growthPerTurn: 5_000 } }))).toEqual([]);
    expect(coachRules(input({ context: { tokens: 700_000, window: 1_000_000, growthPerTurn: 20_000 } }))[0]).toMatchObject({ command: '/compact', reason: 'Context is filling fast, add a focus' });
  });

  it('session rules stay quiet once the session is idle', () => {
    expect(ids(input({ context: { tokens: 700_000, window: 1_000_000, growthPerTurn: 20_000 }, session: session({ end: NOW - ACTIVE_MS - 1 }) }))).toEqual([]);
  });

  it('autocompact: repeated compactions near a 1M window', () => {
    const w = { ...quietWindow, compactionsNearWindow: AUTOCOMPACT_MIN_COMPACTIONS, nearWindowPreTokens: 950_000 };
    expect(coachRules(input({ window: w }))[0].command).toBe('/autocompact 500k');
    expect(ids(input({ window: { ...w, compactionsNearWindow: 1 } }))).toEqual([]);
    expect(ids(input({ window: w, installed: '2.1.220' }))).toEqual([]);
  });

  it('clear: long session whose last turn works in new folders', () => {
    const s = session({ turns: CLEAR_MIN_TURNS, lastTurnNewFolders: true, title: 'Fix the billing page!' });
    expect(coachRules(input({ session: s }))[0].command).toBe('/clear fix-the-billing-page');
    expect(ids(input({ session: { ...s, turns: CLEAR_MIN_TURNS - 1 } }))).toEqual([]);
    expect(ids(input({ session: { ...s, lastTurnNewFolders: false } }))).toEqual([]);
  });

  it('mcp-disable: an unused server from the harness', () => {
    const [s] = coachRules(input({ unusedMcp: [{ name: 'browser', tokens: 4200, sessions: 14 }, { name: 'small', tokens: 400, sessions: 14 }] }));
    expect(s.command).toBe('/mcp disable browser');
    expect(s.evidence.map(evidenceText)).toEqual(['0 uses', '14 sessions', '4.2K / turn']);
    expect(ids(input({ unusedMcp: [{ name: 'has space', tokens: 4200, sessions: 14 }] }))).toEqual([]);
  });

  it('memory: always-loaded memory over 5K tokens', () => {
    expect(ids(input({ memoryTokens: MEMORY_MIN_TOKENS + 1 }))).toEqual(['memory']);
    expect(ids(input({ memoryTokens: MEMORY_MIN_TOKENS }))).toEqual([]);
  });

  it('fewer-prompts: many or repeated permission prompts', () => {
    expect(ids(input({ window: { ...quietWindow, permissionPrompts: PROMPTS_MIN } }))).toEqual(['fewer-prompts']);
    expect(ids(input({ window: { ...quietWindow, permissionPrompts: 4, repeatedPrompts: 3 } }))).toEqual(['fewer-prompts']);
    expect(ids(input({ window: { ...quietWindow, permissionPrompts: 4, repeatedPrompts: 2 } }))).toEqual([]);
  });

  it('effort-low: most lookups at high effort', () => {
    expect(ids(input({ lookup: { turns: LOOKUP_MIN_TURNS, high: 6 } }))).toEqual(['effort-low']);
    expect(ids(input({ lookup: { turns: LOOKUP_MIN_TURNS, high: 4 } }))).toEqual([]);
    expect(ids(input({ lookup: { turns: LOOKUP_MIN_TURNS - 1, high: 9 } }))).toEqual([]);
  });

  it('branch: git rollbacks across recent sessions', () => {
    expect(ids(input({ window: { ...quietWindow, rollbacks: BRANCH_MIN_ROLLBACKS } }))).toEqual(['branch']);
    expect(ids(input({ window: { ...quietWindow, rollbacks: BRANCH_MIN_ROLLBACKS - 1 } }))).toEqual([]);
  });

  it('btw, fork and recap from the live session', () => {
    expect(ids(input({ session: session({ sideQuestions: BTW_MIN_SIDE_QUESTIONS }) }))).toEqual(['btw']);
    expect(ids(input({ session: session({ sideQuestions: BTW_MIN_SIDE_QUESTIONS - 1 }) }))).toEqual([]);
    expect(ids(input({ session: session({ queuedPrompts: FORK_MIN_QUEUED }) }))).toEqual(['fork']);
    expect(ids(input({ session: session({ queuedPrompts: FORK_MIN_QUEUED - 1 }) }))).toEqual([]);
    expect(ids(input({ session: session({ start: NOW - 3 * 3_600_000, turns: 12 }) }))).toEqual(['recap']);
    expect(ids(input({ session: session({ start: NOW - 3 * 3_600_000, turns: 5 }) }))).toEqual([]);
  });

  it('only suggests commands the installed version has', () => {
    const busy = input({ memoryTokens: 9000, window: { ...quietWindow, rollbacks: 5 } });
    expect(ids(busy)).toEqual(['memory', 'branch']);
    expect(ids({ ...busy, commands: ALL.filter(c => c.name !== '/memory') })).toEqual(['branch']);
    expect(ids({ ...busy, commands: [] })).toEqual([]);
    const removed = parseCommands('| `/branch` | Removed in v2.1.200. Gone. |\n| `/memory` | Edit. Requires Claude Code v2.1.400 or later |');
    expect(ids({ ...busy, commands: removed })).toEqual([]);
  });

  it('shows one suggestion at a time, highest value first, with dismiss and cooldown', () => {
    const busy = input({ memoryTokens: 9000, window: { ...quietWindow, rollbacks: 5 } });
    expect(nextCommand(busy)?.id).toBe('memory');
    let st = dismiss(emptyCoachState(), 'memory', NOW);
    expect(nextCommand(busy, st)?.id).toBe('branch');
    expect(nextCommand({ ...busy, now: NOW + DISMISS_MS }, st)?.id).toBe('memory');
    st = markCopied(emptyCoachState(), 'memory', NOW);
    expect(nextCommand(busy, st)?.id).toBe('branch');
    expect(nextCommand({ ...busy, now: NOW + COOLDOWN_MS }, st)?.id).toBe('memory');
    st = markCopied(dismiss(emptyCoachState(), 'memory', NOW), 'branch', NOW);
    expect(nextCommand(busy, st)).toBeNull();
  });

  it('keeps titles, reasons and commands on one short line', () => {
    const all = coachRules(input({
      context: { tokens: 900_000, window: 1_000_000, growthPerTurn: 30_000 },
      session: session({ turns: 40, lastTurnNewFolders: true, sideQuestions: 5, queuedPrompts: 5, start: NOW - 5 * 3_600_000, title: 'A title that is long enough to need cutting at a word' }),
      window: { sessions: 20, compactionsNearWindow: 3, nearWindowPreTokens: 990_000, rollbacks: 4, permissionPrompts: 30, repeatedPrompts: 9 },
      unusedMcp: [{ name: 'browser', tokens: 4000, sessions: 10 }], memoryTokens: 8000, lookup: { turns: 40, high: 30 },
    }));
    expect(all).toHaveLength(11);
    for (const s of all) {
      expect(s.title.length).toBeLessThan(60);
      expect(s.reason.length).toBeLessThan(60);
      expect(s.command.length).toBeLessThan(60);
    }
  });

  it('maps harness findings to commands only when available', () => {
    expect(harnessCommand('unused-mcp', 'browser', ALL, '2.1.1')).toBe('/mcp disable browser');
    expect(harnessCommand('large-instructions', '/x/CLAUDE.md', ALL, '2.1.1')).toBe('/memory');
    expect(harnessCommand('unused-skill', 'x', ALL, '2.1.1')).toBeNull();
    expect(harnessCommand('unused-mcp', 'browser', [], '2.1.1')).toBeNull();
  });

  it('focus text is short and plain', () => {
    expect(focusText('Fix "auth" refactor 🙂')).toBe('fix auth refactor');
    expect(focusText('x'.repeat(30) + ' ' + 'y'.repeat(30)).length).toBeLessThanOrEqual(40);
  });

  it('reads lookup effort from the advisor state', () => {
    const st = emptyState();
    const stats = (turns: number) => ({ turns, successes: turns, errorLoops: 0, durationMs: 0, pricedTurns: 0, costUsd: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, thinkingTokens: 0 });
    st.classes.lookup = { [pairKey({ model: 'm', effort: 'xhigh' })]: stats(7), [pairKey({ model: 'm', effort: 'low' })]: stats(3), [pairKey({ model: 'm' })]: stats(2) };
    expect(lookupEffort(st)).toEqual({ turns: 12, high: 7 });
    expect(lookupEffort(null)).toBeNull();
  });
});

const T0 = Date.parse('2026-11-20T10:00:00Z');
const at = (min: number) => new Date(T0 + min * 60_000).toISOString();
const rec = (o: Record<string, unknown>) => JSON.stringify({ sessionId: 's1', cwd: '/w', ...o });
const human = (min: number, text: string) => rec({ type: 'user', timestamp: at(min), origin: { kind: 'human' }, message: { content: text } });
let n = 0;
const ai = (min: number, ctx: number, tools: { name: string; input?: Record<string, unknown> }[] = []) => rec({
  type: 'assistant', timestamp: at(min), message: { id: `m${++n}`, model: 'claude-opus-5-5', usage: { input_tokens: 10, cache_read_input_tokens: ctx - 10, cache_creation_input_tokens: 0 },
    content: tools.map((t, i) => ({ type: 'tool_use', id: `t${n}-${i}`, name: t.name, input: t.input ?? {} })) },
});
const approved = (min: number, toolId: string) => rec({ type: 'user', timestamp: at(min), permissionDecision: { decision: 'accept', source: 'user_temporary' }, message: { content: [{ type: 'tool_result', tool_use_id: toolId, content: '' }] } });

describe('CoachCollector', () => {
  it('derives session facts and window aggregates without prompt text', () => {
    n = 0;
    const c = new CoachCollector();
    const lines = [
      rec({ type: 'ai-title', aiTitle: 'Coach work' }),
      human(0, 'Build the coach in src'),
      ai(1, 100_000, [{ name: 'Read', input: { file_path: '/w/src/a/x.ts' } }, { name: 'Bash', input: { command: 'git reset --hard HEAD~1' } }]),
      approved(1, 't1-1'),
      human(2, 'why is this slow?'),
      ai(3, 110_000),
      human(4, 'continue please'),
      ai(5, 130_000, [{ name: 'Edit', input: { file_path: '/w/src/a/y.ts' } }, { name: 'Bash', input: { command: 'git revert abc' } }]),
      approved(5, 't3-1'),
      rec({ type: 'attachment', timestamp: at(5), attachment: { type: 'queued_command', humanTurn: true, origin: { kind: 'human' } } }),
      rec({ type: 'system', subtype: 'compact_boundary', timestamp: at(6), compactMetadata: { preTokens: 900_000, postTokens: 40_000 } }),
      human(7, 'now the docs site'),
      ai(8, 60_000, [{ name: 'Read', input: { file_path: '/w/docs/p/a.md' } }, { name: 'Grep', input: { path: '/w/docs/p' } }, { name: 'Bash', input: { command: 'git checkout -- .' } }]),
      approved(8, 't4-2'),
      'garbage',
    ];
    c.addText(lines.join('\n'));
    const { session: s, window: w } = c.facts(() => 1_000_000);
    expect(s).toMatchObject({ sessionId: 's1', turns: 4, contextTokens: 60_000, sideQuestions: 1, queuedPrompts: 1, title: 'Coach work', model: 'claude-opus-5-5' });
    expect(s!.lastTurnNewFolders).toBe(true);
    expect(w).toMatchObject({ sessions: 1, rollbacks: 3, compactionsNearWindow: 1, nearWindowPreTokens: 900_000, permissionPrompts: 3, repeatedPrompts: 1 });
    expect(JSON.stringify(s)).not.toMatch(/Build the coach|slow|docs site/);
    expect(c.facts(() => 200_000).window.compactionsNearWindow).toBe(0);
    expect(c.facts(() => 1_000_000, T0 + 3_600_000).session).toBeNull();
  });

  it('measures growth per turn from the turns since the last compaction', () => {
    n = 0;
    const c = new CoachCollector();
    c.addText([human(0, 'a'), ai(1, 100_000), human(2, 'b'), ai(3, 120_000), human(4, 'c'), ai(5, 140_000), human(6, 'd'), ai(7, 160_000)].join('\n'));
    expect(c.facts(() => 1_000_000).session!.growthPerTurn).toBe(20_000);
  });
});

const res = (status: number, body = '', headers: Record<string, string> = {}) => ({
  status, headers: { get: (k: string) => headers[k.toLowerCase()] ?? null }, text: async () => body,
});

describe('fetchIfStale', () => {
  it('skips the network within a day when a copy exists', async () => {
    const fetch = jest.fn() as unknown as FetchFn;
    const r = await fetchIfStale('u', { checkedAt: NOW - 1000 }, { fetch, now: NOW, hasBody: true });
    expect(r.status).toBe('fresh');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('sends only cache validators and handles 304', async () => {
    const fetch = jest.fn(async () => res(304)) as unknown as jest.Mock & FetchFn;
    const r = await fetchIfStale('u', { etag: '"e1"', lastModified: 'Fri', checkedAt: NOW - FETCH_EVERY_MS }, { fetch, now: NOW, hasBody: true });
    expect(r).toEqual({ status: 'unchanged', meta: { etag: '"e1"', lastModified: 'Fri', checkedAt: NOW } });
    const [, init] = fetch.mock.calls[0];
    expect(init.headers).toEqual({ 'If-None-Match': '"e1"', 'If-Modified-Since': 'Fri' });
    expect(init.signal).toBeDefined();
  });

  it('downloads without validators when nothing is cached', async () => {
    const fetch = jest.fn(async () => res(200, 'body', { etag: '"e2"' })) as unknown as jest.Mock & FetchFn;
    const r = await fetchIfStale('u', { etag: '"old"', checkedAt: NOW - 10 }, { fetch, now: NOW, hasBody: false });
    expect(r).toEqual({ status: 'updated', body: 'body', meta: { etag: '"e2"', checkedAt: NOW } });
    expect(fetch.mock.calls[0][1].headers).toEqual({});
  });

  it('reports failures and errors without throwing', async () => {
    expect((await fetchIfStale('u', undefined, { fetch: async () => res(500), now: NOW, hasBody: false })).status).toBe('failed');
    expect(await fetchIfStale('u', undefined, { fetch: async () => { throw new Error('offline'); }, now: NOW, hasBody: false })).toEqual({ status: 'failed', meta: { checkedAt: NOW }, error: 'offline' });
  });
});

describe('ClaudeCodeSources', () => {
  const store = () => {
    const m = new Map<string, unknown>();
    return { get: <T>(k: string) => m.get(k) as T | undefined, update: async (k: string, v: unknown) => { m.set(k, v); } };
  };

  it('caches both pages on disk, refreshes once a day and works offline', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tk-sources-'));
    const state = store();
    const bodies: Record<string, string> = { [CHANGELOG_URL]: '## 2.1.5\n- Added x\n', [COMMANDS_URL]: '| `/btw [q]` | Ask. |\n' };
    const fetch = jest.fn(async (url: string) => res(200, bodies[url], { etag: '"1"' })) as unknown as jest.Mock & FetchFn;
    const s = new ClaudeCodeSources(dir, state, fetch);
    expect(s.changelog()).toEqual([]);
    expect(await s.refresh(NOW)).toBe(true);
    expect(s.changelog()[0].version).toBe('2.1.5');
    expect(s.commands()[0].name).toBe('/btw');
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(await s.refresh(NOW + 1000)).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(2);
    const offline = new ClaudeCodeSources(dir, state, async () => { throw new Error('offline'); });
    expect(await offline.refresh(NOW + FETCH_EVERY_MS)).toBe(false);
    expect(offline.changelog()[0].version).toBe('2.1.5');
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('coach webview messages', () => {
  it('accepts known rule ids and indexes only', () => {
    expect(parseDashboardMessage({ command: 'coachCopy', id: 'compact' })).toEqual({ command: 'coachCopy', id: 'compact' });
    expect(parseDashboardMessage({ command: 'coachDismiss', id: 'branch' })).toEqual({ command: 'coachDismiss', id: 'branch' });
    expect(parseDashboardMessage({ command: 'coachCopy', id: 'rm -rf' })).toBeNull();
    expect(parseDashboardMessage({ command: 'coachDismiss' })).toBeNull();
    expect(parseDashboardMessage({ command: 'harnessCopy', i: 2 })).toEqual({ command: 'harnessCopy', i: 2 });
    expect(parseDashboardMessage({ command: 'harnessCopy', i: -1 })).toBeNull();
    expect(parseDashboardMessage({ command: 'updateCopy', extra: 'x' })).toEqual({ command: 'updateCopy' });
    expect(parseDashboardMessage({ command: 'updateOpen' })).toEqual({ command: 'updateOpen' });
  });
});
