import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { makeHome } from './fixtures.mjs';
import { PROJECT, claudeLines } from './switch-fixture.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const home = makeHome(PROJECT, { 'switch.jsonl': claudeLines() });
const TOOLS = ['count_tokens', 'estimate_budget', 'preview_turn', 'list_models', 'claude_code_usage', 'harness_report', 'session_waste', 'claude_code_updates', 'next_command', 'usage_report', 'usage_limits'];
const STACK = /\n\s+at .+:\d+:\d+|node:internal|\.js:\d+:\d+/;

let child, buf = '', id = 0;
const waiting = new Map();
const rpc = (method, params) => new Promise(res => { waiting.set(++id, res); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
const call = (name, args) => rpc('tools/call', { name, arguments: args });

before(async () => {
  child = spawn('node', [join(root, 'build', 'index.js')], { env: { ...process.env, CLAUDE_CONFIG_DIR: home, NO_COLOR: '1' }, stdio: ['pipe', 'pipe', 'ignore'] });
  child.stdout.on('data', d => {
    buf += d;
    for (let i; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) { const m = JSON.parse(buf.slice(0, i)); waiting.get(m.id)?.(m); }
  });
  const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } });
  assert.equal(init.result.serverInfo.name, 'tokalator');
  assert.equal(init.result.serverInfo.version, '4.26.0');
});
after(() => child.kill());

test('tools/list is the 11 documented tools, each with an object schema', async () => {
  const { tools } = (await rpc('tools/list', {})).result;
  assert.deepEqual(tools.map(t => t.name).sort(), [...TOOLS].sort());
  for (const t of tools) { assert.equal(t.inputSchema.type, 'object'); assert.ok(t.description.length > 20); assert.ok(t.title); assert.equal(t.annotations.readOnlyHint, true); assert.equal(t.annotations.destructiveHint, false); }
  const required = Object.fromEntries(tools.map(t => [t.name, t.inputSchema.required ?? []]));
  assert.deepEqual(required.estimate_budget, ['files']);
  assert.deepEqual(required.preview_turn, ['current_tokens']);
});

test('valid calls return text and no stack trace', async () => {
  const valid = [
    ['count_tokens', { text: 'Hello, world!' }], ['estimate_budget', { files: [join(root, 'package.json')], chat_turns: 2 }], ['preview_turn', { current_tokens: 42000 }],
    ['list_models', {}], ['claude_code_usage', { project: PROJECT }], ['harness_report', { project: PROJECT }], ['session_waste', { project: PROJECT }],
  ];
  for (const [name, args] of valid) {
    const r = (await call(name, args)).result;
    assert.ok(!r.isError && r.content[0].type === 'text' && r.content[0].text.length > 0, name);
    assert.ok(!STACK.test(r.content[0].text), name);
  }
  assert.match((await call('count_tokens', { text: 'x '.repeat(1_000_000) })).result.content[0].text, /Tokens:\s+1,000,001/);
});

test('wrong types, missing fields and out-of-range values are rejected with isError and no stack trace', async () => {
  const bad = [
    ['count_tokens', { text: 123 }], ['estimate_budget', {}], ['estimate_budget', { files: 'a' }], ['estimate_budget', { files: [], chat_turns: -1 }],
    ['preview_turn', {}], ['preview_turn', { current_tokens: '1' }], ['preview_turn', { current_tokens: -1 }], ['preview_turn', { current_tokens: 1.5 }],
    ['claude_code_usage', { days: 0 }], ['claude_code_usage', { days: 91 }], ['claude_code_usage', { all: 'yes' }],
    ['harness_report', { days: 'x' }], ['harness_report', { project: 5 }], ['session_waste', { session: 42 }],
    ['claude_code_updates', { days: 0 }], ['claude_code_updates', { project: [] }], ['next_command', { project: 1 }],
    ['usage_report', { period: 'year' }], ['usage_report', { offset: -1 }], ['usage_report', { offset: 25 }], ['usage_report', { all: 'yes' }],
    ['no_such_tool', {}],
  ];
  for (const [name, args] of bad) {
    const m = await call(name, args);
    assert.equal(m.result?.isError, true, `${name} ${JSON.stringify(args)}`);
    assert.match(m.result.content[0].text, /-32602/);
    assert.ok(!STACK.test(m.result.content[0].text));
  }
  assert.equal((await rpc('nope/nope', {})).error.code, -32601);
});

test('unknown model and unreadable file are reported as errors', async () => {
  assert.equal((await call('count_tokens', { text: 'x', model: 'nope' })).result.isError, true);
  assert.equal((await call('count_tokens', { file: '/nonexistent/x' })).result.isError, true);
});
