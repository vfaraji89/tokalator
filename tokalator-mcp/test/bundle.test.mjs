import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

test('the bundles shipped in the plugin start on their own', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tokalator-bundle-'));
  try {
    execFileSync('node', [join(root, 'scripts', 'bundle.mjs'), dir], { stdio: 'ignore' });
    const messages = [
      { id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } } },
      { method: 'notifications/initialized' },
      { id: 2, method: 'tools/call', params: { name: 'count_tokens', arguments: { text: 'hello world' } } },
    ];
    const server = spawnSync('node', [join(dir, 'server.mjs')], { input: messages.map(m => JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n').join(''), encoding: 'utf8', timeout: 20_000, killSignal: 'SIGKILL' });
    assert.match(server.stdout, /"name":"tokalator"/, server.stderr.slice(-600));
    assert.match(server.stdout, /Tokens:\s+2/);
    for (const cli of ['cli.mjs', 'tokalog.mjs']) assert.equal(spawnSync('node', [join(dir, cli), '--help'], { encoding: 'utf8' }).status, 0, cli);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
