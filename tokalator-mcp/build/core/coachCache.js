import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
export function cacheDir() {
    return join(process.env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'tokalator', 'claude-code');
}
export const readJson = (file) => { try {
    return JSON.parse(readFileSync(file, 'utf8'));
}
catch {
    return undefined;
} };
/** The newest Claude Code version from the last download, without touching the network. */
export function cachedLatest() {
    const v = readJson(join(cacheDir(), 'latest.json'))?.version;
    return typeof v === 'string' ? v : null;
}
