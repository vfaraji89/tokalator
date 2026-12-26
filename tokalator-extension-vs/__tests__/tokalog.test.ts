import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { emptyLedger, importTrends, parseLedger, type Ledger } from '../src/core/tokalog/ledger.pure';
import { ledgerPath, readLedger, readSegment, syncLedger } from '../src/core/tokalog/ledgerIO';
import { recapSvg } from '../src/core/tokalog/recap.pure';
import { recapFile } from '../src/webview/recapPanel.pure';
import { pickInsight, segmentText, streakOf, tokalogView, yearView } from '../src/core/tokalog/view.pure';
import { emptyRow, type RollupRow } from '../src/core/trends/rollup.pure';
import { parseDashboardMessage } from '../src/webview/messages.pure';

const NOW = new Date(2026, 11, 26, 12);
const row = (day: string, over: Partial<RollupRow> = {}): RollupRow =>
  Object.assign(emptyRow(day, 'claude-code', 'claude-opus-5-6', 'p1'), { requests: 10, turns: 5, cacheReadTokens: 900, inputTokens: 100, cost: 1, sessions: 1 }, over);
const ledgerOf = (rows: RollupRow[]): Ledger => { const l = emptyLedger(); l.store.files.a = { sig: 'x', rows }; l.names.p1 = 'app'; return l; };

describe('ledger', () => {
  test('imports Claude Code history once and leaves known sessions alone', () => {
    const l = ledgerOf([row('2026-12-20')]);
    const from = { files: { a: { sig: 's', rows: [row('2026-12-20', { cacheReadTokens: 5 })] }, b: { sig: 's', rows: [row('2026-10-03')] }, c: { sig: 's', rows: [Object.assign(row('2026-10-04'), { agent: 'codex' as const })] } }, months: [row('2026-08'), Object.assign(row('2026-08'), { agent: 'codex' as const })] };
    expect(importTrends(l, from)).toBe(1);
    expect(importTrends(l, from)).toBe(0);
    expect(l.store.files.a.rows[0].cacheReadTokens).toBe(900);
    expect(l.store.files.c).toBeUndefined();
    expect(l.store.months).toHaveLength(1);
    expect(tokalogView(l, NOW).since).toBe('2026-10-03');
  });

  test('refuses a newer schema and rejects other files', () => {
    expect(() => parseLedger('{"schema":2,"store":{}}')).toThrow(/newer version/);
    expect(() => parseLedger('{"schema":2,"store":{}}')).not.toThrow(SyntaxError);
    expect(() => parseLedger('{"a":1}')).toThrow(SyntaxError);
  });
});

describe('ledger files', () => {
  let dir: string;
  const saved = { ...process.env };
  const session = path.join('projects', '-work-app', 's1.jsonl');
  const line = (id: string, at: string, read: number) => JSON.stringify({ type: 'assistant', uuid: 'u' + id, timestamp: at, sessionId: 's1', cwd: path.join(dir, 'app'), message: { id, model: 'claude-opus-5-6', usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: read, cache_creation_input_tokens: 0 } } });
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'tokalog-'));
    process.env.TOKALOG_HOME = path.join(dir, 'home');
    process.env.CLAUDE_CONFIG_DIR = dir;
    fs.mkdirSync(path.join(dir, 'projects', '-work-app'), { recursive: true });
  });
  afterEach(() => { process.env = { ...saved }; fs.rmSync(dir, { recursive: true, force: true }); });

  test('keeps usage after the transcript is deleted and counts a repeated message once', async () => {
    const at = NOW.toISOString();
    fs.writeFileSync(path.join(dir, session), [line('m1', at, 100), line('m1', at, 100), line('m2', at, 200)].join('\n') + '\n');
    await syncLedger(() => undefined, { now: NOW });
    expect(readSegment()?.tokens).toBe(330);
    fs.rmSync(path.join(dir, session));
    const later = await syncLedger(() => undefined, { now: NOW });
    const v = tokalogView(later, NOW);
    expect(v.ranges.today).toMatchObject({ tokens: 330, requests: 2, unpriced: 2 });
    expect(v.projects[0].name).toBe('app');
    expect(fs.statSync(ledgerPath()).mode & 0o077).toBe(0);
  });

  test('moves an unreadable ledger aside and never touches a newer one', async () => {
    fs.mkdirSync(path.dirname(ledgerPath()), { recursive: true });
    fs.writeFileSync(ledgerPath(), '{broken');
    expect((await readLedger()).syncedAt).toBeNull();
    expect(fs.readdirSync(path.dirname(ledgerPath())).some(f => f.startsWith('ledger.unreadable-'))).toBe(true);
    fs.writeFileSync(ledgerPath(), '{"schema":9}');
    await expect(syncLedger(() => undefined, { now: NOW })).rejects.toThrow(/newer version/);
    expect(fs.readFileSync(ledgerPath(), 'utf8')).toBe('{"schema":9}');
  });
});

describe('view', () => {
  test('separates recorded empty days from days before recording and in the future', () => {
    const days = tokalogView(ledgerOf([row('2026-12-21'), row('2026-12-24', { cacheReadTokens: 9000 })]), NOW).heat.flat();
    const level = (d: string) => days.find(x => x.day === d)!.level;
    expect(days).toHaveLength(140);
    expect([level('2026-12-20'), level('2026-12-21'), level('2026-12-22'), level('2026-12-24'), level('2026-12-27')]).toEqual([null, 2, 0, 4, null]);
  });

  test('streak counts back from today, or from yesterday while today is empty', () => {
    const by = new Map([['2026-12-23', 1], ['2026-12-24', 1], ['2026-12-25', 1]]);
    expect(streakOf(by, NOW)).toBe(3);
    expect(streakOf(new Map([...by, ['2026-12-26', 1]]), NOW)).toBe(4);
    expect(streakOf(new Map([['2026-12-24', 1]]), NOW)).toBe(0);
  });

  test('year totals include compacted months; the week does not', () => {
    const l = ledgerOf([row('2026-12-25')]);
    l.store.months = [row('2026-08', { cacheReadTokens: 9900 })];
    const v = tokalogView(l, NOW);
    expect(v.ranges.year.tokens).toBe(11_000);
    expect(v.ranges.week.tokens).toBe(1_000);
    expect(v.months[7].tokens).toBe(10_000);
  });

  test('insights need enough prompts and name a command only when there is something to do', () => {
    const before = Array.from({ length: 8 }, () => row('2026-12-01'));
    const week = (over: Partial<RollupRow>) => Array.from({ length: 3 }, () => row('2026-12-25', over));
    expect(pickInsight([row('2026-12-25')], before)).toBeNull();
    expect(pickInsight(week({}), before)).toBeNull();
    expect(pickInsight(week({ cacheReadTokens: 700, inputTokens: 300 }), before)).toMatchObject({ command: '/compact' });
    expect(pickInsight(week({ cacheReadTokens: 1800, inputTokens: 200 }), before)).toMatchObject({ command: '/clear' });
    expect(pickInsight(week({ cacheReadTokens: 450, inputTokens: 50 }), before)?.command).toBeUndefined();
  });

  test('every total comes from its own column', () => {
    const l = ledgerOf([
      row('2026-12-26', { inputTokens: 1, outputTokens: 20, cacheReadTokens: 300, cacheWriteTokens: 4000, tools: { Read: 2, Bash: 3 }, unpricedRequests: 1 }),
      Object.assign(row('2026-12-20', { inputTokens: 0, outputTokens: 0, cacheReadTokens: 679 }), { model: 'claude-haiku-5-5', project: 'p2' }),
      row('2026-12-19'),
    ]);
    const v = tokalogView(l, NOW);
    expect(v.ranges.today).toEqual({ tokens: 4321, prompts: 5, requests: 10, tools: 5, sessions: 1, projects: 1, cacheHit: 300 / 4301, cost: 1, unpriced: 1 });
    expect(v.ranges.week).toMatchObject({ tokens: 5000, projects: 2 });
    expect(v.projects).toEqual([{ name: 'app', tokens: 4321, share: 4321 / 5000 }, { name: 'unnamed project', tokens: 679, share: 679 / 5000 }]);
    expect(v.mix.map(m => m.family)).toEqual(['Opus', 'Haiku']);
    expect(v.mix.reduce((n, m) => n + m.share, 0)).toBeCloseTo(1);
    expect(v.since).toBe('2026-12-19');
    expect(v.months).toHaveLength(12);
    expect(v.months[11]).toEqual({ month: '2026-12', tokens: 6000, prompts: 15 });
    expect(tokalogView(emptyLedger(), NOW)).toMatchObject({ since: null, streak: 0, projects: [], mix: [], perPrompt: null, insight: null });
  });

  test('tokens per prompt compares the median of the first and last three weeks', () => {
    const week = (day: string, perPrompt: number, turns = 25) => row(day, { turns, inputTokens: 0, cacheReadTokens: perPrompt * turns });
    const days = ['2026-11-16', '2026-11-23', '2026-11-30', '2026-12-07', '2026-12-14', '2026-12-21'];
    const p = tokalogView(ledgerOf(days.map((d, i) => week(d, [100, 900, 200, 5, 300, 100][i]))), NOW).perPrompt!;
    expect(p.points).toHaveLength(20);
    expect(p.points.slice(-6).map(x => [x.start, x.value])).toEqual(days.map((d, i) => [d, [100, 900, 200, 5, 300, 100][i]]));
    expect(p).toMatchObject({ first: 200, last: 100, change: -0.5 });
    expect(tokalogView(ledgerOf(days.slice(0, 3).map(d => week(d, 100))), NOW).perPrompt).toBeNull();
    expect(tokalogView(ledgerOf(days.map(d => week(d, 100, 1))), NOW).perPrompt).toBeNull();
  });

  test('each insight states its own number', () => {
    const before = Array.from({ length: 8 }, () => row('2026-12-01'));
    const week = (over: Partial<RollupRow>) => pickInsight(Array.from({ length: 3 }, () => row('2026-12-25', over)), before)?.text;
    expect(week({ cacheReadTokens: 860, inputTokens: 140 })).toMatch(/fell from 90% to 86%/);
    expect(week({ cacheReadTokens: 870, inputTokens: 130 })).toBeUndefined();
    expect(week({ reworkCost: 0.1 })).toMatch(/^10% of this week's cost/);
    expect(week({ reworkCost: 0.09 })).toBeUndefined();
    expect(week({ cacheReadTokens: 1800, inputTokens: 200 })).toMatch(/rose 100% against/);
    expect(week({ cacheReadTokens: 765, inputTokens: 85 })).toMatch(/fell 15% against/);
    expect(week({ cacheReadTokens: 810, inputTokens: 90 })).toBeUndefined();
    expect(week({ compactions: 1 })).toMatch(/compact 1\.0 times on average, up from 0\.0/);
  });

  test('status line text', () => {
    const s = { day: '2026-12-26', prompts: 1, tokens: 1500, cacheHit: 0.7, streak: 3, syncedAt: '' };
    expect(segmentText(s, s.day)).toEqual({ text: '⟳ 1 prompt · Σ 1.5K today · ⇄ 70% cache · ● 3-day streak', alert: false });
    expect(segmentText({ ...s, prompts: 2, cacheHit: 0.69 }, s.day)).toEqual({ text: '⟳ 2 prompts · Σ 1.5K today · ⇄ 69% cache, low · ● 3-day streak', alert: true });
    expect(segmentText({ ...s, cacheHit: 0.1 }, '2026-12-27')).toEqual({ text: '● 3-day streak', alert: false });
    expect(segmentText({ ...s, cacheHit: null, streak: 0 }, s.day, true)).toEqual({ text: '⟳1 Σ1.5K', alert: false });
    expect(segmentText({ ...s, tokens: 0, streak: 0 }, s.day)).toEqual({ text: '', alert: false });
  });

  test('the recap card has no project names, and the tree is there only in December', () => {
    const l = ledgerOf([row('2026-12-25')]);
    const svg = recapSvg(yearView(l, NOW));
    expect(svg).toContain('My 2026 in Claude Code');
    expect(svg).toContain('recorded since Dec');
    expect(svg).not.toContain('>app<');
    expect(svg).toContain('#2f8f5b');
    expect(recapSvg(yearView(ledgerOf([row('2026-07-01')]), new Date(2026, 6, 2)))).not.toContain('#2f8f5b');
  });

  test('the year finds the longest streak, the busiest day and the main model', () => {
    const l = ledgerOf([row('2026-03-01'), row('2026-03-02'), row('2026-03-03', { model: 'claude-sonnet-5-6' }), row('2026-05-09', { cacheReadTokens: 9900 }), row('2025-12-31')]);
    l.store.months = [row('2026-01')];
    const y = yearView(l, NOW);
    expect(y.days).toHaveLength(365);
    expect(y.activeDays).toBe(4);
    expect(y.streak).toEqual({ days: 3, from: '2026-03-01', to: '2026-03-03' });
    expect(y.busiest).toMatchObject({ day: '2026-05-09', tokens: 10_000 });
    expect(y.months[0].tokens).toBe(1000);
    expect(y.stats.tokens).toBe(14_000);
    expect(y.topModel).toEqual({ family: 'Opus', share: 13 / 14 });
  });

  test('the recap page saves only its own image', () => {
    expect(recapFile({ type: 'svg', data: 'x' }, '<svg/>')).toEqual({ type: 'svg', data: Buffer.from('<svg/>') });
    expect(recapFile({ type: 'png', data: 'data:image/png;base64,iVBORw==' }, '')?.data).toEqual(Buffer.from('iVBORw==', 'base64'));
    expect(recapFile({ type: 'png', data: 'data:text/html;base64,AAAA' }, '')).toBeNull();
    expect(recapFile(null, '')).toBeNull();
  });
});

test('dashboard messages for sessions and questions are validated', () => {
  expect(parseDashboardMessage({ command: 'sessionResume', sessionId: 'a1-b2' })).toEqual({ command: 'sessionResume', sessionId: 'a1-b2' });
  expect(parseDashboardMessage({ command: 'sessionHandoff', sessionId: '../../etc/passwd' })).toBeNull();
  expect(parseDashboardMessage({ command: 'ask', text: '  why  ' })).toEqual({ command: 'ask', text: 'why' });
  expect(parseDashboardMessage({ command: 'ask', text: '   ' })).toBeNull();
  expect(parseDashboardMessage({ command: 'ask', text: 'x'.repeat(501) })).toBeNull();
});
