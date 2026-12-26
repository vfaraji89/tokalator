import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const build = join(dirname(fileURLToPath(import.meta.url)), '..', 'build');
const child = spawn('node', [join(build, 'index.js')], { env: { ...process.env, NO_COLOR: '1' }, stdio: ['pipe', 'pipe', 'ignore'] });
let buf = '';
const waiting = new Map();
child.stdout.on('data', d => {
  buf += d;
  for (let i; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) { const m = JSON.parse(buf.slice(0, i)); waiting.get(m.id)?.(m); }
});
let id = 0;
const rpc = (method, params) => new Promise(res => { waiting.set(++id, res); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
const ready = rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } });
const call = async (name, args) => { await ready; return rpc('tools/call', { name, arguments: args }); };
after(() => child.kill());

test('handler errors are flagged with isError', async () => {
  const unknown = (await call('count_tokens', { text: 'hello', model: 'claude-zeta-9' })).result;
  assert.equal(unknown.isError, true);
  assert.match(unknown.content[0].text, /^Unknown model "claude-zeta-9"/);
  const missing = (await call('count_tokens', { file: '/nonexistent/tokalator-test-file.txt' })).result;
  assert.equal(missing.isError, true);
  assert.equal((await call('count_tokens', {})).result.isError, true);
  assert.equal((await call('preview_turn', { current_tokens: 10, model: 'nope' })).result.isError, true);
  assert.equal((await call('estimate_budget', { files: [], model: 'nope' })).result.isError, true);
  const ok = (await call('count_tokens', { text: 'hello' })).result;
  assert.equal(ok.isError, undefined);
});

test('tools/call without a name is an invalid-params error, not an internal one', async () => {
  await ready;
  const r = await rpc('tools/call', { arguments: {} });
  assert.equal(r.error.code, -32602);
  assert.ok(r.error.message.length < 200, r.error.message);
  assert.doesNotMatch(r.error.message, /invalid_type|"path"/);
});

test('oversized inputs are rejected or clipped, never echoed back in full', async () => {
  const big = 'x'.repeat(200_000);
  for (const r of [
    await call('count_tokens', { text: 'hi', model: big }),
    await call('count_tokens', { file: big }),
    await call('preview_turn', { current_tokens: 1, model: big }),
    await call('estimate_budget', { files: [big] }),
    await call('session_waste', { session: big }),
  ]) {
    const out = JSON.stringify(r);
    assert.ok(out.length < 5000, `response of ${out.length} bytes`);
    assert.equal(r.result.isError, true);
  }
});
