import { BUDGETS } from './verify.pure';

export interface HandoffFile { path: string; edits: number; reads: number; created: boolean }
export interface HandoffDecision { source: 'plan' | 'answer' | 'statement'; text: string }
export interface HandoffTodo { text: string; status: 'pending' | 'in_progress' }
export interface HandoffCommand { command: string; failed: boolean }
export interface HandoffFacts {
  sessionId: string | null;
  cwd: string | null;
  branch: string | null;
  startedAt: string | null;
  endedAt: string | null;
  turns: number;
  goal: string | null;
  lastAsk: string | null;
  files: HandoffFile[];
  decisions: HandoffDecision[];
  todos: HandoffTodo[];
  lastCommands: HandoffCommand[];
}

const EDIT_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit']);
const STATEMENT = /^(?:decision:|decided\b|we decided\b|i decided\b|going with\b|i'll go with\b|chose\b|we chose\b|i chose\b)/i;
const SECRETS: [RegExp, string][] = [
  [/\b(bearer|basic)\s+[\w.~+/=-]{8,}/gi, '$1 [redacted]'],
  [/(:\/\/[^\s:/@]+:)[^\s@/]+@/g, '$1[redacted]@'],
  [/\b([\w-]*(?:api[_-]?key|token(?!s)|secret|passw(?:or)?d|credential)[\w-]*["']?\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s"',;]+)/gi, '$1[redacted]'],
  [/(--?(?:api-key|token|secret|password)\s+)("[^"]*"|'[^']*'|[^\s"']+)/gi, '$1[redacted]'],
  [/\b(?:sk-[\w-]{16,}|gh[pousr]_\w{20,}|github_pat_\w{20,}|xox[abprs]-[\w-]{10,}|AKIA[A-Z0-9]{16}|AIza[\w-]{30,}|eyJ[\w-]{10,}\.[\w-]+\.[\w-]+)/g, '[redacted]'],
];

/** Text with token, key and password values removed, since the note is written into the repository. */
export function redact(text: string): string {
  return SECRETS.reduce((t, [re, to]) => t.replace(re, to), text);
}

const clip = (raw: string, max: number) => { const s = redact(raw); return cut(s, max); };
const cut = (s: string, max: number) => (s.length > max ? s.slice(0, max - 1).trimEnd() + '…' : s);
const textOf = (content: unknown): string => typeof content === 'string' ? content : Array.isArray(content) ? content.map(b => (b && typeof b === 'object' && (b as any).type === 'text' ? String((b as any).text ?? '') : '')).join('\n') : '';

/** Facts for a handoff note from one Claude Code session log: the goal, files touched, decisions, open todos and the last commands. Only the transcript is read. */
export function handoffFacts(jsonl: string, maxDecisions = 12): HandoffFacts {
  const out: HandoffFacts = { sessionId: null, cwd: null, branch: null, startedAt: null, endedAt: null, turns: 0, goal: null, lastAsk: null, files: [], decisions: [], todos: [], lastCommands: [] };
  const files = new Map<string, HandoffFile>();
  const uses = new Map<string, { name: string; input: any }>();
  const tasks = new Map<string, HandoffTodo & { done: boolean }>();
  let todoList: HandoffTodo[] | null = null;
  const commands = new Map<string, HandoffCommand>();
  const rel = (p: string) => (out.cwd && p.startsWith(out.cwd + '/') ? p.slice(out.cwd.length + 1) : p);
  const file = (p: string) => { const k = rel(p); const f = files.get(k) ?? { path: k, edits: 0, reads: 0, created: false }; files.set(k, f); return f; };

  for (const line of jsonl.split('\n')) {
    if (!line.trim()) continue;
    let o: any;
    try { o = JSON.parse(line); } catch { continue; }
    if (o.isSidechain) continue;
    out.sessionId ??= o.sessionId ?? null;
    out.cwd ??= o.cwd ?? null;
    if (o.gitBranch) out.branch = o.gitBranch;
    if (o.timestamp) { out.startedAt ??= o.timestamp; out.endedAt = o.timestamp; }
    const content = o.message?.content;
    if (o.type === 'user' && !o.isMeta) {
      const results = Array.isArray(content) ? content.filter((b: any) => b?.type === 'tool_result') : [];
      for (const r of results) {
        const use = uses.get(r.tool_use_id);
        if (!use) continue;
        const failed = r.is_error === true;
        if (use.name === 'Bash') { const c = commands.get(r.tool_use_id); if (c) c.failed = failed; }
        if (use.name === 'TaskCreate' && !failed) { const id = /#(\d+)/.exec(textOf(r.content))?.[1]; if (id) tasks.set(id, { text: clip(String(use.input?.subject ?? ''), 300), status: 'pending', done: false }); }
        if (use.name === 'AskUserQuestion' && !failed) out.decisions.push({ source: 'answer', text: clip(textOf(r.content).replace(/\s+/g, ' ').trim(), 300) });
        if (use.name === 'ExitPlanMode' && !failed && typeof use.input?.plan === 'string') out.decisions.push({ source: 'plan', text: clip(use.input.plan.trim(), 600) });
      }
      const text = textOf(content).trim();
      if (!results.length && text && !text.startsWith('<')) {
        out.turns++;
        out.goal ??= clip(text, 400);
        out.lastAsk = clip(text, 400);
      }
    }
    if (o.type === 'assistant' && Array.isArray(content)) {
      for (const b of content) {
        if (b?.type === 'text') for (const l of String(b.text).split('\n')) { const t = l.trim().replace(/^[-*]\s+/, ''); if (STATEMENT.test(t)) out.decisions.push({ source: 'statement', text: clip(t, 300) }); }
        if (b?.type !== 'tool_use') continue;
        uses.set(b.id, { name: b.name, input: b.input });
        const p = b.input?.file_path ?? b.input?.notebook_path;
        if (typeof p === 'string') {
          if (EDIT_TOOLS.has(b.name)) { const f = file(p); f.edits++; if (b.name === 'Write' && f.edits === 1 && f.reads === 0) f.created = true; }
          else if (b.name === 'Read') file(p).reads++;
        }
        if (b.name === 'Bash' && typeof b.input?.command === 'string') commands.set(b.id, { command: clip(b.input.command, 200), failed: false });
        if (b.name === 'TodoWrite' && Array.isArray(b.input?.todos)) todoList = b.input.todos.filter((t: any) => t?.status !== 'completed').map((t: any) => ({ text: clip(String(t.content ?? ''), 300), status: t.status === 'in_progress' ? 'in_progress' : 'pending' }));
        if (b.name === 'TaskUpdate' && b.input?.taskId) {
          const t = tasks.get(String(b.input.taskId));
          if (t && b.input.status) { t.done = b.input.status === 'completed' || b.input.status === 'deleted'; t.status = b.input.status === 'in_progress' ? 'in_progress' : 'pending'; }
        }
      }
    }
  }
  out.files = [...files.values()].filter(f => f.edits > 0).sort((a, b) => b.edits - a.edits || a.path.localeCompare(b.path));
  out.todos = todoList ?? [...tasks.values()].filter(t => !t.done).map(({ text, status }) => ({ text, status }));
  out.decisions = out.decisions.slice(-maxDecisions);
  out.lastCommands = [...commands.values()].slice(-5);
  return out;
}

/** A plain handoff note from the facts, used when no agent writes it. */
export function renderHandoff(f: HandoffFacts): string {
  const list = (xs: string[]) => (xs.length ? xs : ['None recorded.']);
  return [
    '# Handoff',
    '',
    `Session ${f.sessionId ?? 'unknown'}${f.branch ? ` on \`${f.branch}\`` : ''}, ${f.turns} prompt${f.turns === 1 ? '' : 's'}${f.startedAt ? `, ${f.startedAt.slice(0, 16).replace('T', ' ')} to ${String(f.endedAt).slice(11, 16)} UTC` : ''}.`,
    '',
    '## Goal',
    '',
    f.goal ?? 'Not recorded.',
    ...(f.lastAsk && f.lastAsk !== f.goal ? ['', `Last ask: ${f.lastAsk}`] : []),
    '',
    '## Files changed',
    '',
    ...list(f.files.map(x => `- \`${x.path}\`${x.created ? ' (new)' : ''}, ${x.edits} edit${x.edits === 1 ? '' : 's'}`)),
    '',
    '## Decisions',
    '',
    ...list(f.decisions.map(d => `- ${d.source === 'plan' ? 'Plan: ' : d.source === 'answer' ? 'Answer: ' : ''}${d.text.replace(/\n+/g, ' ')}`)),
    '',
    '## Open todos',
    '',
    ...list(f.todos.map(t => `- [ ] ${t.text}${t.status === 'in_progress' ? ' (in progress)' : ''}`)),
    '',
    '## Last commands',
    '',
    ...list(f.lastCommands.map(c => `- \`${c.command.replace(/`/g, "'")}\`${c.failed ? ' failed' : ''}`)),
    '',
  ].join('\n');
}

export const HANDOFF_FILE = 'HANDOFF.md';

export function handoffPrompt(f: HandoffFacts, file = HANDOFF_FILE): string {
  return [
    `Write ${file}: a handoff note so the next agent session can continue this work without the transcript. Tokalator read these facts from the last Claude Code session log. Check the files and the git diff to confirm the state before you write.`,
    '',
    renderHandoff(f).replace(/^# Handoff\n\n/, '## Facts\n\n'),
    '## Rules',
    '',
    `- ${file} under ${BUDGETS.handoff.toLocaleString('en-US')} tokens: goal, current state, what is done, what is left in order, decisions and their reason, and how to verify.`,
    '- Name only paths that exist and commands that exist. Tokalator checks both after you write.',
    '- Do not open secret files. Write only that file.',
    '- When done, reply with one line: the file you wrote.',
  ].join('\n');
}
