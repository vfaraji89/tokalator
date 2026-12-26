// A Claude Code session that switches model and effort mid-session, with each request's cost worked out by hand
// from tokalator-extension-vs/models.json (per MTok: input, cache read, 5m cache write, output; 1h write = 2x input).
const now = Date.now();
const iso = (minsAgo) => new Date(now - minsAgo * 60_000).toISOString();

export const PROJECT = '/w/switch';

export const REQUESTS = [
  // Opus 5.5: 1000*4 + 100000*0.2 + 2000*5 + 500*20 = 44000 micro-dollars
  { model: 'claude-opus-5-5', effort: 'xhigh', usage: { input_tokens: 1000, output_tokens: 500, cache_read_input_tokens: 100000, cache_creation_input_tokens: 2000 }, cost: 0.044 },
  // Sonnet 5.5, 1h cache write: 2000*2 + 50000*0.1 + 4000*2*2 + 1000*10 = 35000
  { model: 'claude-sonnet-5-5', effort: 'high', usage: { input_tokens: 2000, output_tokens: 1000, cache_read_input_tokens: 50000, cache_creation_input_tokens: 4000, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 4000 } }, cost: 0.035 },
  // Haiku 5.5 above its 100K long-context threshold (5x): 1000*0.5 + 150000*0.05 + 2000*2.5 = 13000
  { model: 'claude-haiku-5-5', effort: 'medium', usage: { input_tokens: 1000, output_tokens: 2000, cache_read_input_tokens: 150000 }, cost: 0.013 },
  // Not in the catalog: never priced
  { model: 'claude-zeta-9', effort: 'medium', usage: { input_tokens: 500, output_tokens: 500 }, cost: null },
  // Opus 4.7 with the [1m] suffix: 3000*5 + 100*25 = 17500
  { model: 'claude-opus-4-7[1m]', effort: 'low', usage: { input_tokens: 3000, output_tokens: 100 }, cost: 0.0175 },
];

export const TOTAL_COST = 0.1095;
export const LAST = { modelId: 'claude-opus-4.7', label: 'Claude Opus 4.7', effort: 'low', contextTokens: 3000, contextWindow: 1_000_000 };

export function claudeLines() {
  const base = { sessionId: 'switch', cwd: PROJECT, entrypoint: 'cli', isSidechain: false, gitBranch: 'main', version: '2.1.325' };
  return REQUESTS.flatMap((r, i) => {
    const at = 50 - i * 10;
    return [
      JSON.stringify({ ...base, type: 'user', uuid: `u${i}`, timestamp: iso(at), origin: { kind: 'human' }, message: { role: 'user', content: `prompt ${i}` } }),
      JSON.stringify({ ...base, type: 'assistant', uuid: `a${i}`, timestamp: iso(at - 1), perTurnEffort: r.effort, effort: r.effort, message: { id: `msg_${i}`, model: r.model, usage: r.usage } }),
    ];
  });
}
