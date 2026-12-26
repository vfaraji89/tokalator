import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { localDay } from '../core/claudeCodeUsage.pure.js';
import { readSegment, tokalogHome } from '../core/tokalog/ledgerIO.js';
import { segmentText } from '../core/tokalog/view.pure.js';
const STALE_MS = 5 * 60_000;
const RETRY_MS = 60_000;
const here = dirname(fileURLToPath(import.meta.url));
const entry = () => [join(here, 'tokalog.mjs'), join(here, '..', 'tokalog.js'), join(here, 'tokalog.js')].find(existsSync);
/** Starts one background sync, at most once a minute, and returns at once. */
export function syncInBackground(now = Date.now()) {
    const script = entry();
    if (!script)
        return false;
    const stamp = join(tokalogHome(), 'sync.stamp');
    try {
        if (now - statSync(stamp).mtimeMs < RETRY_MS)
            return false;
    }
    catch { /* first sync */ }
    try {
        mkdirSync(tokalogHome(), { recursive: true, mode: 0o700 });
        writeFileSync(stamp, '');
        const child = spawn(process.execPath, [script, 'sync', '--quiet'], { detached: true, stdio: 'ignore' });
        child.on('error', () => { });
        child.unref();
        return true;
    }
    catch {
        return false;
    }
}
/** Today's Tokalog counts for the status line. Empty until the ledger exists. */
export function tokalogSegment(compact, color) {
    const s = readSegment();
    if (!s)
        return '';
    if (Date.now() - Date.parse(s.syncedAt) > STALE_MS)
        syncInBackground();
    const { text, alert } = segmentText(s, localDay(new Date().toISOString()), compact);
    if (!color)
        return text;
    return alert ? `\x1b[33m${text}\x1b[0m` : text.replace('●', '\x1b[91m●\x1b[0m');
}
