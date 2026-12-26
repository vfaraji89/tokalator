import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeHome } from './fixtures.mjs';
import { formatStatusline, statusline } from '../build/tools/statusline.js';
import { loadSources, formatUpdates, formatNext } from '../build/tools/coach.js';

const PROJECT = '/w/app';
const cli = join(import.meta.dirname, '..', 'build', 'cli.js');
const iso = (minsAgo) => new Date(Date.now() - minsAgo * 60_000).toISOString();

const CHANGELOG = '# Changelog\n\n## 2.1.327\n- Added `/goal` history\n- Fixed a typo\n\n## 2.1.326\n- Fixed `github` MCP reconnects\n- Windows: Fixed paths\n\n## 2.1.325\n- Added old thing\n';
const COMMANDS = '| Command | Purpose |\n| :- | :- |\n| `/branch [name]` | Branch the conversation. |\n| `/goal [text]` | Set a goal. |\n| `/vim` | Removed in v2.1.92. Use `/config`. |\n';

function seededCache() {
  const cache = mkdtempSync(join(tmpdir(), 'tokalator-cache-'));
  const dir = join(cache, 'tokalator', 'claude-code');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'changelog.md'), CHANGELOG);
  writeFileSync(join(dir, 'commands.md'), COMMANDS);
  writeFileSync(join(dir, 'meta.json'), JSON.stringify({ changelog: { checkedAt: Date.now() }, commands: { checkedAt: Date.now() } }));
  return cache;
}

const line = (o) => JSON.stringify({ sessionId: 's1', cwd: PROJECT, version: '2.1.325', entrypoint: 'cli', ...o });
let n = 0;
const bash = (minsAgo, command) => line({ type: 'assistant', timestamp: iso(minsAgo), message: { id: `m${++n}`, model: 'claude-opus-5-5', usage: { input_tokens: 10, cache_read_input_tokens: 1000 }, content: [{ type: 'tool_use', id: `t${n}`, name: 'Bash', input: { command } }] } });
const mcp = (minsAgo) => line({ type: 'assistant', timestamp: iso(minsAgo), message: { id: `m${++n}`, model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: `t${n}`, name: 'mcp__github__get_issue', input: {} }] } });
const human = (minsAgo, text) => line({ type: 'user', timestamp: iso(minsAgo), origin: { kind: 'human' }, message: { content: text } });

test('statusline adds the update segment only when the cache has a newer version', () => {
  assert.equal(formatStatusline({ version: '2.1.325' }, 0, false, '2.1.329'), '↑ 2.1.329');
  assert.equal(formatStatusline({ version: '2.1.329' }, 0, false, '2.1.329'), '');
  assert.equal(formatStatusline({}, 0, false, '2.1.329'), '');
  const cache = seededCache();
  writeFileSync(join(cache, 'tokalator', 'claude-code', 'latest.json'), JSON.stringify({ version: '2.1.330' }));
  process.env.XDG_CACHE_HOME = cache;
  assert.equal(statusline(JSON.stringify({ version: '2.1.325', cost: { total_cost_usd: 1 } }), false), '$1.00 · ↑ 2.1.330');
  process.env.XDG_CACHE_HOME = mkdtempSync(join(tmpdir(), 'tokalator-empty-'));
  assert.equal(statusline(JSON.stringify({ version: '2.1.325' }), false), '');
});

test('sources download once a day with validators and work offline', async () => {
  process.env.XDG_CACHE_HOME = mkdtempSync(join(tmpdir(), 'tokalator-cache-'));
  const calls = [];
  const fetchFn = async (url, init) => {
    calls.push([url, init.headers]);
    return { status: 200, headers: { get: k => (k === 'etag' ? '"v1"' : null) }, text: async () => (url.endsWith('CHANGELOG.md') ? CHANGELOG : COMMANDS) };
  };
  const now = Date.now();
  const first = await loadSources(now, fetchFn);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0][1], {});
  assert.equal(first.changelog[0].version, '2.1.327');
  assert.equal(first.commands.length, 3);
  assert.deepEqual(JSON.parse(readFileSync(join(process.env.XDG_CACHE_HOME, 'tokalator', 'claude-code', 'latest.json'), 'utf8')), { version: '2.1.327' });
  await loadSources(now + 1000, fetchFn);
  assert.equal(calls.length, 2);
  const offline = await loadSources(now + 2 * 86_400_000, async () => { throw new Error('offline'); });
  assert.equal(offline.changelog[0].version, '2.1.327');
  assert.deepEqual(offline.errors, ['changelog: offline', 'commands: offline']);
  const revalidate = [];
  await loadSources(now + 4 * 86_400_000, async (url, init) => { revalidate.push(init.headers); return { status: 304, headers: { get: () => null }, text: async () => '' }; });
  assert.deepEqual(revalidate[0], { 'If-None-Match': '"v1"' });
});

test('updates and next run end to end from the cache', () => {
  const home = makeHome(PROJECT, {
    's1.jsonl': [
      human(50, '<command-name>/goal</command-name>'),
      human(49, '<command-name>/vim</command-name>'),
      human(48, 'fix it'),
      mcp(47),
      bash(46, 'git reset --hard HEAD~1'),
      bash(45, 'git revert abc'),
      bash(44, 'git checkout -- .'),
    ],
  });
  const env = { ...process.env, NO_COLOR: '1', CLAUDE_CONFIG_DIR: home, XDG_CACHE_HOME: seededCache() };
  const run = (args) => execFileSync('node', [cli, ...args], { encoding: 'utf8', env });

  const u = JSON.parse(run(['updates', '--project', PROJECT, '--json']));
  assert.equal(u.installed, '2.1.325');
  assert.equal(u.latest, '2.1.327');
  assert.deepEqual(u.versions, ['2.1.327', '2.1.326']);
  assert.deepEqual(u.items.map(i => i.reason.kind), ['command', 'mcp']);
  assert.equal(u.rest, 2);
  assert.deepEqual(u.removed, [{ name: '/vim', removedIn: '2.1.92', uses: 1, gone: true }]);
  const text = run(['updates', '--project', PROJECT]);
  assert.match(text, /^Claude Code 2\.1\.325 → 2\.1\.327 {2}2 versions · 2 for you/);
  assert.match(text, /\/vim removed in 2\.1\.92/);
  assert.match(text, /claude update {2}\+2 more in the changelog/);
  for (const l of text.split('\n')) assert.ok(l.length <= 90, l);

  const next = JSON.parse(run(['next', '--project', PROJECT, '--json']));
  assert.equal(next.suggestion.id, 'branch');
  assert.match(run(['next', '--project', PROJECT]), /^● Branch before a risky direction\n {2}\/branch\n {2}3 rollbacks$/m);
});

test('formatters say plainly when there is nothing', () => {
  assert.equal(formatNext({ suggestion: null, commandsKnown: true, errors: [] }), 'Nothing to suggest right now.');
  assert.match(formatNext({ suggestion: null, commandsKnown: false, errors: ['commands: offline'] }), /unavailable \(commands: offline\)/);
  assert.match(formatUpdates({ installed: '2.1.3', latest: '2.1.3', versions: [], totalItems: 0, relevantCount: 0, items: [], rest: 0, removed: [], errors: [] }), /2\.1\.3, up to date/);
});

test('updates still work when the cache folder cannot be written', async () => {
  const prev = process.env.XDG_CACHE_HOME;
  const file = join(mkdtempSync(join(tmpdir(), 'tokalator-ro-')), 'not-a-folder');
  writeFileSync(file, '');
  process.env.XDG_CACHE_HOME = file;
  try {
    const src = await loadSources(Date.now(), async (url) => new Response(String(url).includes('commands') ? COMMANDS : CHANGELOG));
    assert.equal(src.changelog[0].version, '2.1.327');
    assert.ok(src.commands.length > 0);
  } finally {
    process.env.XDG_CACHE_HOME = prev;
  }
});
