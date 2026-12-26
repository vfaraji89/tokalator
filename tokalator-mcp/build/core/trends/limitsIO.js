// Copied from tokalator-extension-vs/src/core/trends/limitsIO.ts by scripts/sync.mjs. Do not edit.
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { statuslineInstalled } from './limits.pure.js';
import { limitsCachePath } from './sources.js';
export async function claudeLimitInputs() {
    const read = (file) => fs.promises.readFile(file, 'utf8').catch(() => '');
    const config = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
    const [cache, settings] = await Promise.all([read(limitsCachePath()), read(path.join(config, 'settings.json'))]);
    let snapshot = null;
    try {
        snapshot = JSON.parse(cache);
    }
    catch { /* no statusline data yet */ }
    return { snapshot: snapshot?.days ? snapshot : null, installed: statuslineInstalled(settings) };
}
/** The session's own token profile per turn, priced at its model and at the newest Sonnet and Haiku in the catalog. */
export function sessionProfile(session, catalog, find, effort, effortCost) {
    if (!session || session.turnCount < 1)
        return undefined;
    const n = session.turnCount;
    const perTurn = {
        inputTokens: session.inputTokens / n, outputTokens: session.outputTokens / n,
        cacheReadTokens: session.cacheReadTokens / n, cacheWriteTokens: session.cacheWriteTokens / n,
    };
    const current = find(session.modelId ?? session.model);
    const pick = (family) => catalog.find(m => (m.provider ?? 'anthropic') === 'anthropic' && m.id.includes(family));
    const alternatives = ['sonnet', 'haiku'].map(pick).filter((m) => !!m && m.id !== current?.id).map(m => ({ id: m.id, rates: m }));
    return { model: current?.id ?? session.model, ...(effort ? { effort } : {}), perTurn, alternatives, ...(current ? { rates: current } : {}), ...(effortCost ? { effortCost } : {}) };
}
