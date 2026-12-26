export const NOW = Date.parse('2026-11-20T12:00:00Z');

let n = 0;
const iso = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString();
const base = (sessionId: string, minutesAgo = 10) => ({ sessionId, cwd: '/work/app', timestamp: iso(minutesAgo), uuid: `u${++n}` });

export const line = (o: object) => JSON.stringify(o);

export const skillListing = (sid: string, names: string[], extra = '') => line({
  ...base(sid), type: 'attachment',
  attachment: { type: 'skill_listing', isInitial: true, names, skillCount: names.length, content: names.map(x => `- ${x}: does ${x} things${extra}`).join('\n') },
});

export const mcpDelta = (sid: string, names: string[], blocks: string[], removed: string[] = []) => line({
  ...base(sid), type: 'attachment', attachment: { type: 'mcp_instructions_delta', addedNames: names, addedBlocks: blocks, removedNames: removed },
});

export const deferredDelta = (sid: string, names: string[], extra: Record<string, unknown> = {}) => line({
  ...base(sid), type: 'attachment', attachment: { type: 'deferred_tools_delta', addedNames: names, addedLines: names, removedNames: [], ...extra },
});

export const instructions = (sid: string, files: { path: string; type: string; content: string }[]) => line({
  ...base(sid), type: 'attachment', attachment: { type: 'instructions', files },
});

export const nestedMemory = (sid: string, path: string, content: string) => line({
  ...base(sid), type: 'attachment', attachment: { type: 'nested_memory', path, content: { path, type: 'Project', content } },
});

export const shape = (sid: string, tools: { name: string; description: string }[], system: string[]) => line({
  type: 'api-request-shape', sessionId: sid, timestamp: iso(10),
  shape: { tools: tools.map(t => ({ ...t, input_schema: { type: 'object' } })), system: system.map(text => ({ type: 'text', text })) },
});

export const assistant = (sid: string, id: string, blocks: object[] = [], extra: Record<string, unknown> = {}, minutesAgo = 10) => line({
  ...base(sid, minutesAgo), type: 'assistant', model: undefined,
  message: { id, model: 'claude-opus-5-5', content: blocks, usage: { input_tokens: 10, output_tokens: 5 } },
  ...extra,
});

export const toolUse = (id: string, name: string, input: Record<string, unknown> = {}) => ({ type: 'tool_use', id, name, input });

export const toolResult = (sid: string, id: string, content: string, isError = false, tur: Record<string, unknown> = {}) => line({
  ...base(sid), type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }] },
  toolUseResult: tur,
});

export const costState = (sid: string, total: number, models: Record<string, number>) => line({
  type: 'cost-state', sessionId: sid, totalCostUSD: total,
  modelUsage: Object.fromEntries(Object.entries(models).map(([m, c]) => [m, { inputTokens: 1, costUSD: c }])),
});

export const count = (text: string) => Math.ceil(text.length / 4);
