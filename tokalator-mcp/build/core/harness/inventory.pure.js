// Copied from tokalator-extension-vs/src/core/harness/inventory.pure.ts by scripts/sync.mjs. Do not edit.
import { mcpKey, mcpServerOf } from './session.pure.js';
const KINDS = ['system', 'tool', 'skill', 'mcp', 'instructions', 'memory'];
export function harnessInventory(s, count, contextWindow) {
    const components = [];
    const add = (kind, name, text, source) => {
        const tokens = text ? count(text) : 0;
        if (tokens > 0)
            components.push({ kind, name, tokens, source });
    };
    if (s.system.length)
        add('system', 'System prompt', s.system.join('\n'), 'api-request-shape');
    for (const t of s.tools)
        if (!mcpServerOf(t.name))
            add('tool', t.name, t.text, 'api-request-shape');
    for (const [name, entry] of s.skills)
        add('skill', name, entry, 'skill_listing');
    const servers = new Map();
    const part = (server, text) => {
        if (!servers.has(server))
            servers.set(server, []);
        if (text)
            servers.get(server).push(text);
    };
    for (const [server, block] of s.mcpBlocks)
        part(mcpKey(server), block);
    for (const [tool, line] of s.deferredLines) {
        const server = mcpServerOf(tool);
        if (server)
            part(server, s.surfacedDefinitions.get(tool) ?? line);
    }
    for (const t of s.tools) {
        const server = mcpServerOf(t.name);
        if (server)
            part(server, t.text);
    }
    for (const [server, texts] of servers)
        add('mcp', server, texts.join('\n'), 'mcp');
    for (const [path, f] of s.instructionFiles) {
        add(f.type === 'AutoMem' ? 'memory' : 'instructions', path, f.content, f.type);
    }
    components.sort((a, b) => b.tokens - a.tokens);
    const byKind = Object.fromEntries(KINDS.map(k => [k, 0]));
    for (const c of components)
        byKind[c.kind] += c.tokens;
    const total = components.reduce((n, c) => n + c.tokens, 0);
    return { components, total, byKind, ...(contextWindow ? { share: total / contextWindow } : {}) };
}
export function stableHash(text) {
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
        h ^= text.charCodeAt(i);
        h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h.toString(16).padStart(8, '0');
}
export function redact(inv) {
    return {
        ...inv,
        components: inv.components.map(c => ({
            ...c,
            name: c.kind === 'system' || c.kind === 'tool' ? c.name : stableHash(c.name),
            source: c.kind === 'instructions' || c.kind === 'memory' ? c.kind : c.source,
        })),
    };
}
