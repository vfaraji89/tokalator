// Copied from tokalator-extension-vs/src/core/trends/outcomes.pure.ts by scripts/sync.mjs. Do not edit.
/**
 * ROI proxies. A commit or merged PR is not proof of value; these are labeled proxies.
 * Commits come from `git log` on the workspace repo, merged PRs from `gh pr list`. Branch names are used in memory only.
 */
import { localDay } from '../claudeCodeUsage.pure.js';
export const PROXY_NOTE = 'Proxies: commits and merged PRs stand in for delivered work.';
export function gitLogArgs(since, author) {
    return ['log', '--all', '--source', '--no-merges', `--since=${since.toISOString()}`, ...(author ? [`--author=${author}`] : []), '--format=%ct%x09%S'];
}
export const GH_ARGS = ['pr', 'list', '--state', 'merged', '--author', '@me', '--limit', '500', '--json', 'number,mergedAt'];
export function parseGitLog(output) {
    const out = [];
    for (const line of output.split('\n')) {
        const [ts, ref = ''] = line.split('\t');
        const secs = Number(ts);
        if (!ts || !Number.isFinite(secs))
            continue;
        out.push({ day: localDay(new Date(secs * 1000).toISOString()), branch: ref.replace(/^refs\/(heads|remotes\/[^/]+|tags)\//, '') });
    }
    return out;
}
export function parseMergedPrs(json) {
    let list;
    try {
        list = JSON.parse(json);
    }
    catch {
        return [];
    }
    if (!Array.isArray(list))
        return [];
    return list
        .map(p => (p && typeof p.mergedAt === 'string' ? localDay(p.mergedAt) : 'unknown'))
        .filter(d => d !== 'unknown')
        .sort();
}
const per = (cost, n) => (n ? cost / n : null);
export function outcomes(t, commits, mergedPrDays, inPeriod) {
    const c = commits?.filter(x => inPeriod(x.day)) ?? null;
    const prs = mergedPrDays?.filter(inPeriod).length ?? null;
    return {
        commits: c ? c.length : null,
        branches: c ? new Set(c.map(x => x.branch)).size : null,
        mergedPrs: prs,
        costPerCommit: per(t.cost, c ? c.length : null),
        costPerMergedPr: per(t.cost, prs),
        completedTasks: t.completedSessions,
        costPerCompletedTask: per(t.cost, t.completedSessions),
        reworkShare: t.turns ? t.reworkTurns / t.turns : null,
        reworkCost: t.reworkCost,
    };
}
