// Copied from tokalator-extension-vs/src/core/trends/sources.ts by scripts/sync.mjs. Do not edit.
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { StringDecoder } from 'string_decoder';
import { idHash } from './rollup.pure.js';
const CHUNK = 4 * 1024 * 1024;
const list = (dir) => fs.promises.readdir(dir).catch(() => []);
const stat = (file) => fs.promises.stat(file).catch(() => null);
const keyOf = (file) => idHash(path.resolve(file));
const sigOf = (stats) => 'v2,' + stats.map(s => `${s.size}:${Math.round(s.mtimeMs)}`).join(',');
export function claudeProjectsRoot() {
    return path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');
}
export function limitsCachePath() {
    return path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'tokalator', 'limits.json');
}
/** One source per Claude Code session: the main log plus its subagent logs. */
export async function claudeSources(dirs, since = 0) {
    const out = [];
    for (const dir of dirs) {
        const names = await list(dir);
        for (const name of names.filter(n => n.endsWith('.jsonl'))) {
            const main = path.join(dir, name);
            const sub = path.join(dir, name.slice(0, -6), 'subagents');
            const subs = (await list(sub)).filter(n => n.endsWith('.jsonl')).sort().map(n => path.join(sub, n));
            const files = [main, ...subs];
            const stats = (await Promise.all(files.map(stat))).filter((s) => !!s);
            if (!stats.length || Math.max(...stats.map(s => s.mtimeMs)) < since)
                continue;
            out.push({
                key: keyOf(main), agent: 'claude-code', sig: sigOf(stats), order: stats[0].birthtimeMs || stats[0].mtimeMs,
                files: files.map((p, i) => ({ path: p, sidechain: i > 0 })),
            });
        }
    }
    return out;
}
const tick = () => new Promise(r => setImmediate(r));
export const nodeIO = {
    async lines(file, onLine) {
        const handle = await fs.promises.open(file, 'r');
        try {
            const decoder = new StringDecoder('utf8');
            const buffer = Buffer.alloc(CHUNK);
            let partial = '';
            for (;;) {
                const { bytesRead } = await handle.read(buffer, 0, CHUNK, null);
                if (!bytesRead)
                    break;
                const lines = (partial + decoder.write(buffer.subarray(0, bytesRead))).split('\n');
                partial = lines.pop() ?? '';
                for (const line of lines)
                    onLine(line);
                await tick();
            }
            partial += decoder.end();
            if (partial)
                onLine(partial);
        }
        finally {
            await handle.close();
        }
    },
    pause: tick,
};
const repoRoots = new Map();
/** The repository a directory belongs to: the nearest folder with .git, and a linked worktree's main repository. Falls back to the directory itself. */
export function repoRootOf(dir) {
    if (!dir)
        return '';
    const start = path.resolve(dir);
    const hit = repoRoots.get(start);
    if (hit !== undefined)
        return hit;
    let found = start;
    for (let cur = start;; cur = path.dirname(cur)) {
        const git = path.join(cur, '.git');
        const st = (() => { try {
            return fs.statSync(git);
        }
        catch {
            return null;
        } })();
        if (st?.isDirectory()) {
            found = cur;
            break;
        }
        if (st?.isFile()) {
            const gitdir = (() => { try {
                return /gitdir:\s*(.+)/.exec(fs.readFileSync(git, 'utf8'))?.[1].trim();
            }
            catch {
                return undefined;
            } })();
            const full = gitdir ? path.resolve(cur, gitdir).split(path.sep).join('/') : '';
            const at = full.lastIndexOf('/.git/worktrees/');
            found = at >= 0 ? path.resolve(full.slice(0, at)) : cur;
            break;
        }
        if (path.dirname(cur) === cur)
            break;
    }
    repoRoots.set(start, found);
    return found;
}
