import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

process.env.TOKALOG_HOME = mkdtempSync(join(tmpdir(), 'tokalog-test-'));

const now = Date.now();
const iso = (minsAgo) => new Date(now - minsAgo * 60_000).toISOString();

export const assistant = (id, minsAgo, extra = {}) => JSON.stringify({
  type: 'assistant', timestamp: iso(minsAgo), sessionId: extra.sessionId ?? 's1', cwd: '/w/app', entrypoint: 'cli', isSidechain: false,
  gitBranch: extra.gitBranch ?? 'main', version: '2.1.325',
  message: { id, model: extra.model ?? 'claude-opus-5-5', usage: { input_tokens: 1000, output_tokens: 200, cache_read_input_tokens: 5000 } },
});
export const prLink = (sessionId, n) => JSON.stringify({ type: 'pr-link', sessionId, prNumber: n, prUrl: `https://github.com/o/r/pull/${n}`, prRepository: 'o/r', timestamp: iso(1) });
export const compact = (minsAgo) => JSON.stringify({ type: 'system', subtype: 'compact_boundary', timestamp: iso(minsAgo), sessionId: 's1', compactMetadata: { trigger: 'auto', preTokens: 180000, postTokens: 40000 } });

export function makeHome(project, files) {
  const home = mkdtempSync(join(tmpdir(), 'tokalator-test-'));
  const dir = join(home, 'projects', resolve(project).replace(/[^a-zA-Z0-9]/g, '-'));
  mkdirSync(dir, { recursive: true });
  for (const [name, lines] of Object.entries(files)) writeFileSync(join(dir, name), lines.join('\n') + '\n');
  return home;
}
