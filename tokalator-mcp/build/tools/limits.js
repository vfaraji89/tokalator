import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { RATE_CATALOG } from '../core/catalog.generated.js';
import { ClaudeCodeUsageCollector, modelKey, priceAt } from '../core/claudeCodeUsage.pure.js';
import { AGENT_LABELS } from '../core/agents/types.js';
import { isStore, storeRows } from '../core/trends/rollup.pure.js';
import { advisorState } from '../core/trends/report.pure.js';
import { claudeLimits, effortCosts, limitsSnapshot } from '../core/trends/limits.pure.js';
import { claudeLimitInputs, sessionProfile } from '../core/trends/limitsIO.js';
import { limitsCachePath } from '../core/trends/sources.js';
import { logFiles, projectDirs } from './claudeCodeUsage.js';
const CATALOG = RATE_CATALOG.map(m => priceAt({ ...m }));
const BY_KEY = new Map(CATALOG.map(m => [modelKey(m.id), m]));
async function latestClaudeSession(now) {
    let newest = null;
    for (const dir of await projectDirs({ all: true })) {
        for (const file of await logFiles(dir, now - 6 * 3_600_000)) {
            if (file.includes('/subagents/'))
                continue;
            const s = await stat(file).catch(() => null);
            if (s && (!newest || s.mtimeMs > newest.at))
                newest = { file, at: s.mtimeMs };
        }
    }
    if (!newest)
        return null;
    const c = new ClaudeCodeUsageCollector();
    let effort;
    for await (const line of createInterface({ input: createReadStream(newest.file, 'utf8'), crlfDelay: Infinity })) {
        c.addLine(line);
        if (line.includes('ffort"') && line.includes('"assistant"')) {
            try {
                const j = JSON.parse(line);
                effort = typeof j.perTurnEffort === 'string' ? j.perTurnEffort : typeof j.effort === 'string' ? j.effort : effort;
            }
            catch { /* not JSON */ }
        }
    }
    const counts = new Map();
    for (const r of c.records)
        if (!r.sidechain)
            counts.set(r.model, (counts.get(r.model) ?? 0) + 1);
    const model = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (!model)
        return null;
    const sum = (k) => c.records.reduce((n, r) => n + r[k], 0);
    return {
        session: {
            model, modelId: BY_KEY.get(modelKey(model))?.id ?? null, turnCount: c.turns.length,
            inputTokens: sum('inputTokens'), outputTokens: sum('outputTokens'), cacheReadTokens: sum('cacheReadTokens'),
            cacheWriteTokens: c.records.reduce((n, r) => n + r.cacheWrite5mTokens + r.cacheWrite1hTokens, 0),
        },
        turnTimes: c.turns.map(t => Date.parse(t.timestamp)),
        effort,
    };
}
export async function usageLimits(now = Date.now()) {
    const [claude, latest] = await Promise.all([
        claudeLimitInputs(),
        latestClaudeSession(now),
    ]);
    let store = null;
    try {
        store = JSON.parse(await readFile(join(dirname(limitsCachePath()), 'trends.json'), 'utf8'));
    }
    catch { /* run tokalator report once to build it */ }
    const advisor = isStore(store) ? advisorState(storeRows(store), new Date(now)) : undefined;
    const profile = sessionProfile(latest?.session, CATALOG, m => BY_KEY.get(modelKey(m)), latest?.effort, effortCosts(advisor, latest?.session.modelId ?? latest?.session.model ?? ''));
    return limitsSnapshot([
        claudeLimits(claude.snapshot, claude.installed, now, latest?.turnTimes ?? [], profile),
    ], now);
}
const RUST = '38;5;160';
const BEAD = '38;5;173';
const LEVEL_TEXT = { ok: 'ok', watch: 'watch', 'wrap-up': 'wrap up', hit: 'limit hit' };
const duration = (minutes) => {
    const m = Math.max(0, Math.round(minutes));
    return m >= 1440 ? `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h` : m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
};
export function formatLimits(s, color) {
    const paint = (code, t) => (color ? `\x1b[${code}m${t}\x1b[0m` : t);
    const dim = (t) => paint('2', t);
    const level = (w) => (w.level === 'hit' || w.level === 'wrap-up' ? paint(RUST, LEVEL_TEXT[w.level]) : w.level === 'watch' ? paint('1', LEVEL_TEXT[w.level]) : dim(LEVEL_TEXT[w.level]));
    const rod = (pct) => {
        const n = Math.round(Math.min(Math.max(pct, 0), 100) / 100 * 14);
        return paint(pct >= 90 ? RUST : '0', '█'.repeat(n)) + dim('░'.repeat(14 - n));
    };
    const out = [paint('1', 'Usage limits') + dim('  used and resets are recorded; burn, time and turns left are estimated'), ''];
    for (const a of s.agents) {
        const name = `${paint(BEAD, '●')} ${AGENT_LABELS[a.agent].padEnd(12)}`;
        if (!a.windows.length) {
            const why = a.status === 'not-installed' ? 'needs the Tokalator status line: run /tokalator:statusline in Claude Code for the settings.json snippet'
                : 'no rate_limits yet (sent for Pro and Max after the first response)';
            out.push(`  ${name} ${dim(why)}`);
            continue;
        }
        a.windows.forEach((w, i) => {
            const parts = [
                `${String(Math.round(w.usedPercent)).padStart(3)}%`,
                w.resetInMinutes !== null ? `resets in ${duration(w.resetInMinutes)}` : '',
                w.burnPerHour !== null ? `${w.burnPerHour.toFixed(1)}%/h` : '',
                w.minutesLeft !== null ? `limit in ${duration(w.minutesLeft)}` : '',
                w.turnsLeft !== null ? `~${w.turnsLeft} turns` : '',
            ].filter(Boolean);
            out.push(`  ${i === 0 ? name : ' '.repeat(14)} ${w.window.padEnd(5)} ${rod(w.usedPercent)} ${parts.join('  ')}  ${level(w)}`);
        });
        if (a.stretch.length)
            out.push(`  ${' '.repeat(14)} ${dim('stretch')} ${a.stretch.map(x => `${x.command} ${paint('1', `+${x.moreTurns} turns`)}`).join(dim('  ·  '))}`);
    }
    return out.join('\n');
}
