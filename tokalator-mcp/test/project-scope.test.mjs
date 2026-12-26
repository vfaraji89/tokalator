import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { assistant, makeHome } from './fixtures.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const home = makeHome('/w/app', { 's1.jsonl': [assistant('m1', 5)] });
const cli = (args, dir = home) => {
  const env = { ...process.env, CLAUDE_CONFIG_DIR: dir, NO_COLOR: '1' };
  delete env.CLAUDE_PROJECT_DIR;
  return spawnSync('node', [join(root, 'build', 'cli.js'), ...args], { encoding: 'utf8', env }).stdout;
};

test('a subfolder without logs uses the nearest parent that has them, and says so', () => {
  assert.match(cli(['usage', '--project', '/w/app/packages/core']), /Claude Code usage  \/w\/app  /);
  assert.match(cli(['usage', '--by', 'day', '--project', '/w/app/packages/core']), /1 requests/);
  assert.doesNotMatch(cli(['harness', '--project', '/w/app/packages/core']), /No Claude Code/);
});

test('a subfolder with its own logs keeps them', () => {
  const own = makeHome('/w/app/web', { 's1.jsonl': [assistant('m1', 5)] });
  mkdirSync(join(own, 'projects', '-w-app'));
  assert.match(cli(['usage', '--project', '/w/app/web'], own), /usage  \/w\/app\/web  /);
});

test('sibling folders and the home folder never stand in for a project', () => {
  assert.match(cli(['usage', '--project', '/w/other']), /No Claude Code activity in the last 7 days for \/w\/other\./);
  const atHome = makeHome(homedir(), { 's1.jsonl': [assistant('m1', 5)] });
  assert.match(cli(['usage', '--project', join(homedir(), 'nope', 'x')], atHome), /No Claude Code activity/);
});

test('empty reports name the folder searched and folders with recent logs', () => {
  for (const args of [['usage'], ['usage', '--by', 'day'], ['harness'], ['doctor']]) {
    const out = cli([...args, '--project', '/w/other']);
    assert.match(out, /for \/w\/other\./, args.join(' '));
    assert.match(out, /Folders with recent logs:\n\s+\/w\/app\n/, args.join(' '));
  }
  const empty = mkdtempSync(join(tmpdir(), 'none-'));
  assert.match(cli(['usage', '--project', '/w/other'], empty), /Logs are read from/);
});
