import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export function cacheDir(): string {
  return join(process.env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'tokalator', 'claude-code');
}

export const readJson = <T>(file: string): T | undefined => { try { return JSON.parse(readFileSync(file, 'utf8')) as T; } catch { return undefined; } };

/** The newest Claude Code version from the last download, without touching the network. */
export function cachedLatest(): string | null {
  const v = readJson<{ version?: unknown }>(join(cacheDir(), 'latest.json'))?.version;
  return typeof v === 'string' ? v : null;
}
