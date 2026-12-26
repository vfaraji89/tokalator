import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { assistant, makeHome } from './fixtures.mjs';

const cli = join(import.meta.dirname, '..', 'build', 'cli.js');
const home = makeHome('/w/app', { 's1.jsonl': [assistant('m1', 5)] });
const dir = mkdtempSync(join(tmpdir(), 'tokalator-args-'));
const file = join(dir, 'a.txt');
writeFileSync(file, 'hello world');
const run = (...args) => spawnSync('node', [cli, ...args], { encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', CLAUDE_CONFIG_DIR: home } });

const USAGE = [
  ['budget', '--turns', 'abc', file],
  ['budget', '--instructions', '-1', file],
  ['budget', '--model', 'claude-zeta-9', file],
  ['budget'],
  ['usage', '--days', 'abc'],
  ['usage', '--days', '0'],
  ['usage', '--days', '1.5'],
  ['usage', '--by'],
  ['usage', '--by', 'nope'],
  ['usage', '--bogus'],
  ['harness', '--days', 'abc'],
  ['doctor', '--days', '0'],
  ['count', '--model', 'claude-zeta-9', file],
  ['count', '--text', 'hi', '--model', 'nope'],
  ['count'],
  ['preview', 'abc'],
  ['preview', '100', '--model', 'nope'],
  ['report', '--offset', 'abc', '--no-git', '--no-detect'],
  ['report', '--budget', 'abc', '--no-git', '--no-detect'],
  ['report', '--plan', 'nope', '--no-git', '--no-detect'],
  ['report', '--plan', 'nope=max', '--no-git', '--no-detect'],
  ['frobnicate'],
];

for (const args of USAGE) {
  test(`usage error exits 2: ${args.map(a => (a === file ? '<file>' : a)).join(' ')}`, () => {
    const r = run(...args);
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.equal(r.stdout, '');
    assert.match(r.stderr, /^Error: .+\n$/);
    assert.equal(r.stderr.trim().split('\n').length, 1);
    assert.doesNotMatch(r.stdout + r.stderr, /NaN/);
  });
}

for (const args of [['count', join(dir, 'missing.txt')], ['count', dir], ['budget', join(dir, 'missing.txt')]]) {
  test(`runtime error exits 1: ${args[0]} ${args[1] === dir ? '<dir>' : '<missing>'}`, () => {
    const r = run(...args);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.doesNotMatch(r.stdout + r.stderr, /NaN/);
  });
}

test('good input still exits 0', () => {
  for (const args of [['count', file], ['budget', '--turns', '3', file], ['preview', '42000'], ['usage', '--days', '7', '--project', '/w/app'], ['usage', '--by', 'model', '--project', '/w/app'], ['models'], ['--help']]) {
    const r = run(...args);
    assert.equal(r.status, 0, args.join(' ') + r.stderr);
    assert.doesNotMatch(r.stdout, /NaN/);
  }
});
