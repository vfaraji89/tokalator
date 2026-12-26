#!/usr/bin/env node
import { mkdirSync, openSync, closeSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const FILE = join(process.env.CLAUDE_PROJECT_DIR || process.cwd(), '.claude', 'tokalator-route.json');
const MODELS = ['haiku', 'sonnet', 'opus', 'fable', 'main'];
const GENERAL = ['', 'Explore', 'Plan', 'general-purpose', 'claude', 'fork'];
const DEFAULTS = {
  enabled: false,
  maxAgents: 3,
  routes: {
    search: { when: 'find or read across many files, logs or pages', model: 'haiku' },
    mechanical: { when: 'renames, formatting, repeated edits with a known pattern', model: 'haiku' },
    build: { when: 'write or change code, fix a bug', model: 'main' },
    review: { when: 'check finished work without your own bias', model: 'opus' },
    decide: { when: 'plans, design, anything that needs the user', model: 'main' },
  },
};

function load() {
  let text;
  try { text = readFileSync(FILE, 'utf8'); } catch { return null; }
  let config;
  try { config = JSON.parse(text); } catch { /* reported below */ }
  if (!config?.routes || !Number.isInteger(config.maxAgents)) throw new Error(`${FILE} is damaged, so task routing is not applied. Fix or delete it, then run /tokalator:route on.`);
  return config;
}

function policy({ routes, maxAgents }) {
  const lines = Object.entries(routes).map(([name, r]) =>
    `- ${name}: ${r.when} -> ${r.model === 'main' ? 'do it in this conversation' : `Agent tool, model "${r.model}"`}`);
  return [
    'Task routing is on for this project (Tokalator, set by the user). Split a request into parts by nature:',
    ...lines,
    `Small parts (a few tool calls) stay in this conversation whatever their nature. Start an Agent description with its nature in brackets, for example "[search] find callers", and ask it for a short conclusion, not file contents. At most ${maxAgents} agents per user prompt.`,
  ].join('\n');
}

function claimSlot(promptId, max) {
  const dir = join(tmpdir(), 'tokalator-route', promptId.replace(/[^\w-]/g, '_'));
  mkdirSync(dir, { recursive: true });
  for (let i = 0; i < max; i++) {
    try { closeSync(openSync(join(dir, String(i)), 'wx')); return true; } catch (e) { if (e.code !== 'EEXIST') throw e; }
  }
  return false;
}

function refusal(config, { tool_input: input, prompt_id: promptId }) {
  const type = input.subagent_type ?? '';
  if (GENERAL.includes(type)) {
    const nature = /^\[([\w-]+)\]/.exec(input.description ?? '')?.[1];
    const route = Object.hasOwn(config.routes, nature ?? '') ? config.routes[nature] : null;
    if (!route) return `Start the description with the nature of the task: ${Object.keys(config.routes).map((n) => `[${n}]`).join(' ')}.`;
    if (route.model === 'main') return `"${nature}" work stays in this conversation. Do it here.`;
    if (type === 'fork') return `A fork copies this whole conversation and ignores the model. Use a fresh agent with model "${route.model}".`;
    if (input.model !== route.model) return `"${nature}" agents run on ${route.model}. Call again with model "${route.model}".`;
  }
  if (promptId && !claimSlot(promptId, config.maxAgents)) return `The limit of ${config.maxAgents} agents for this prompt is reached. Continue here, or ask the user.`;
  return null;
}

function hook() {
  const event = JSON.parse(readFileSync(0, 'utf8'));
  const config = load();
  if (!config?.enabled) return;
  const hookEventName = event.hook_event_name;
  if (hookEventName === 'SessionStart') {
    console.log(JSON.stringify({ hookSpecificOutput: { hookEventName, additionalContext: policy(config) } }));
    return;
  }
  const reason = refusal(config, event);
  if (reason) console.log(JSON.stringify({ hookSpecificOutput: { hookEventName, permissionDecision: 'deny', permissionDecisionReason: `Tokalator routing: ${reason}` } }));
}

function command([action = 'status', value, model]) {
  const saved = load();
  const config = saved ?? DEFAULTS;
  if (action === 'status') {
    console.log(saved?.enabled ? policy(saved) : 'Task routing is off for this project.');
    return;
  }
  if (action === 'on' || action === 'off') config.enabled = action === 'on';
  else if (action === 'max' && /^\d+$/.test(value ?? '')) config.maxAgents = Number(value);
  else if (action === 'set' && Object.hasOwn(config.routes, value ?? '') && MODELS.includes(model)) config.routes[value].model = model;
  else {
    console.error(`Usage: status | on | off | max <number> | set <${Object.keys(config.routes).join('|')}> <${MODELS.join('|')}>`);
    process.exitCode = 1;
    return;
  }
  mkdirSync(join(FILE, '..'), { recursive: true });
  writeFileSync(FILE, JSON.stringify(config, null, 2) + '\n');
  console.log(`Saved ${FILE}\n${config.enabled ? policy(config) : 'Task routing is off for this project.'}`);
}

const isHook = process.argv[2] === '--hook';
try {
  if (isHook) hook();
  else command(process.argv.slice(2));
} catch (e) {
  if (isHook) console.log(JSON.stringify({ systemMessage: `Tokalator: ${e.message}` }));
  else {
    console.error(e.message);
    process.exitCode = 1;
  }
}
