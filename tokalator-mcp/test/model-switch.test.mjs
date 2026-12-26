import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { makeHome } from './fixtures.mjs';
import { LAST, PROJECT, REQUESTS, TOTAL_COST, claudeLines } from './switch-fixture.mjs';

const build = join(dirname(fileURLToPath(import.meta.url)), '..', 'build');
const home = makeHome(PROJECT, { 'switch.jsonl': claudeLines() });
const env = { ...process.env, CLAUDE_CONFIG_DIR: home, NO_COLOR: '1' };
const cli = (...args) => execFileSync('node', [join(build, 'cli.js'), ...args], { env, encoding: 'utf8' });
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);
const label = { 'claude-opus-5-5': 'Claude Opus 5.5', 'claude-sonnet-5-5': 'Claude Sonnet 5.5', 'claude-haiku-5-5': 'Claude Haiku 5.5', 'claude-zeta-9': 'claude-zeta-9', 'claude-opus-4-7[1m]': 'Claude Opus 4.7' };

test('CLI prices each request of a model-switching session at its own model', () => {
  for (const r of [JSON.parse(cli('usage', '--project', PROJECT, '--json')).byModel.map(g => [g.model, g.totals]), JSON.parse(cli('usage', '--project', PROJECT, '--by', 'model', '--json')).groups.map(g => [g.key, g.totals])]) {
    const by = new Map(r);
    for (const q of REQUESTS) near(by.get(label[q.model]).cost, q.cost ?? 0);
    assert.equal(by.get('claude-zeta-9').unpricedMessages, 1);
  }
  const u = JSON.parse(cli('usage', '--project', PROJECT, '--json'));
  near(u.total.cost, TOTAL_COST);
  assert.deepEqual(u.total.unpricedModels, ['claude-zeta-9']);
  assert.match(cli('harness', '--project', PROJECT), new RegExp(`^Harness  ${LAST.label}`));
});

test('MCP claude_code_usage and harness_report agree with the CLI on the same session', async () => {
  const child = spawn('node', [join(build, 'index.js')], { env, stdio: ['pipe', 'pipe', 'ignore'] });
  let buf = '';
  const waiting = new Map();
  child.stdout.on('data', d => {
    buf += d;
    for (let i; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) { const m = JSON.parse(buf.slice(0, i)); waiting.get(m.id)?.(m); }
  });
  let id = 0;
  const rpc = (method, params) => new Promise(res => { waiting.set(++id, res); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
  await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } });
  const text = async (name, args) => (await rpc('tools/call', { name, arguments: args })).result.content[0].text;
  assert.equal(await text('claude_code_usage', { project: PROJECT }), cli('usage', '--project', PROJECT).trimEnd());
  assert.equal(await text('harness_report', { project: PROJECT }), cli('harness', '--project', PROJECT).trimEnd());
  child.kill();
});

test('statusline shows the window and cost Claude Code sends for a [1m] model', () => {
  const input = JSON.stringify({ model: { id: 'claude-opus-4-7[1m]' }, context_window: { context_window_size: LAST.contextWindow, used_percentage: 0.3, total_input_tokens: LAST.contextTokens }, cost: { total_cost_usd: TOTAL_COST } });
  assert.equal(execFileSync('node', [join(build, 'cli.js'), 'statusline'], { env, encoding: 'utf8', input }).trim(), '● 3K/1M ░░░░░░░░░░ 0% · $0.11');
});
