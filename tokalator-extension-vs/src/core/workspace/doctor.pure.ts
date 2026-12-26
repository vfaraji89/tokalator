import type { PackageManager } from './facts.pure';
import { BUDGETS, extractCommands, verifyText, type VerifyFacts } from './verify.pure';

export type DoctorAgent = 'Claude Code';
export interface DoctorFile { path: string; label: string; rel: string | null; agents: DoctorAgent[]; load: 'always' | 'on demand'; text: string; tokens: number }
export type FindingKind = 'stale-path' | 'stale-command' | 'stale-import' | 'bloat' | 'duplicate' | 'contradiction' | 'missing';
export interface DoctorFinding { kind: FindingKind; level: 'error' | 'warn' | 'info'; file: string; text: string; tokens?: number }
export interface DoctorAgentCost { agent: DoctorAgent; tokens: number; files: string[] }
export interface DoctorResult { files: { label: string; agents: DoctorAgent[]; load: 'always' | 'on demand'; tokens: number }[]; perAgent: DoctorAgentCost[]; findings: DoctorFinding[] }
export interface DoctorInput { files: DoctorFile[]; facts: VerifyFacts; packageManager: PackageManager | null; count: (t: string) => number; resolveImport: (from: string, target: string) => { path: string; text: string } | null }

export const AGENT_SESSION_BUDGET = 5_000;
const MIN_DUP_CHARS = 30;
const n = (x: number) => x.toLocaleString('en-US');

/** Claude Code @imports in a memory file, outside code blocks and inline code. */
export function claudeImports(text: string): string[] {
  const plain = text.replace(/^```[\s\S]*?^```/gm, '').replace(/`[^`\n]*`/g, '');
  return [...new Set([...plain.matchAll(/(?:^|\s)@((?:~|\.{1,2})?\/?[\w.\-/]+)/gm)].map(m => m[1]).filter(p => /\.[A-Za-z]+$/.test(p) || p.includes('/')))];
}

const norm = (line: string) => line.trim().replace(/^[-*>#\d.)\s]+/, '').replace(/\s+/g, ' ').toLowerCase();

/** Audits the instruction and memory files every agent loads: cost per session, stale references, duplication, contradictions and bloat. */
export function diagnoseInstructions({ files, facts, packageManager, count, resolveImport }: DoctorInput): DoctorResult {
  const findings: DoctorFinding[] = [];
  const loaded = new Map<DoctorAgent, Map<string, number>>();
  const load = (agent: DoctorAgent, label: string, tokens: number) => { if (!loaded.has(agent)) loaded.set(agent, new Map()); loaded.get(agent)!.set(label, tokens); };
  const texts = new Map<string, { text: string; agents: Set<DoctorAgent> }>();

  for (const f of files.filter(x => x.load === 'always')) {
    for (const a of f.agents) load(a, f.label, f.tokens);
    texts.set(f.label, { text: f.text, agents: new Set([...f.agents, ...(texts.get(f.label)?.agents ?? [])]) });
    if (!f.agents.includes('Claude Code')) continue;
    const seen = new Set<string>([f.path]);
    const walk = (from: string, text: string, depth: number) => {
      for (const target of claudeImports(text)) {
        const hit = resolveImport(from, target);
        if (!hit) { findings.push({ kind: 'stale-import', level: 'error', file: f.label, text: `\`@${target}\` does not exist, so Claude Code imports nothing` }); continue; }
        if (seen.has(hit.path) || depth >= 5) continue;
        seen.add(hit.path);
        const label = files.find(x => x.path === hit.path)?.label ?? hit.path;
        load('Claude Code', label, count(hit.text));
        const entry = texts.get(label) ?? { text: hit.text, agents: new Set<DoctorAgent>() };
        entry.agents.add('Claude Code');
        texts.set(label, entry);
        walk(hit.path, hit.text, depth + 1);
      }
    };
    walk(f.path, f.text, 0);
  }

  for (const f of files) {
    if (f.rel === null) continue;
    const v = verifyText(f.rel, f.text, facts, () => f.tokens);
    for (const c of v.commands.filter(c => !c.ok)) findings.push({ kind: 'stale-command', level: 'error', file: f.label, text: `\`${c.text}\`: ${c.why}` });
    for (const p of v.paths.filter(p => !p.ok)) findings.push({ kind: 'stale-path', level: 'error', file: f.label, text: `\`${p.text}\` does not exist` });
    if (f.load === 'always' && f.tokens > BUDGETS.instructions) findings.push({ kind: 'bloat', level: 'warn', file: f.label, text: `${n(f.tokens)} tokens load every session, over the ${n(BUDGETS.instructions)} budget`, tokens: f.tokens - BUDGETS.instructions });
    if (packageManager) {
      const other = [...new Set(extractCommands(f.text).map(c => /^(npm|pnpm|yarn|bun)\s/.exec(c)?.[1]).filter((pm): pm is string => !!pm && pm !== packageManager))];
      for (const pm of other) findings.push({ kind: 'contradiction', level: 'warn', file: f.label, text: `Uses ${pm}, but this repository uses ${packageManager}` });
    }
  }

  const labels = [...texts.keys()];
  for (let i = 0; i < labels.length; i++) for (let j = i + 1; j < labels.length; j++) {
    const a = texts.get(labels[i])!, b = texts.get(labels[j])!;
    const lines = new Set(a.text.split('\n').map(norm).filter(l => l.length >= MIN_DUP_CHARS));
    const shared = [...new Set(b.text.split('\n').map(norm).filter(l => lines.has(l)))];
    if (!shared.length) continue;
    const both = [...a.agents].filter(x => b.agents.has(x));
    const tokens = count(shared.join('\n'));
    findings.push({ kind: 'duplicate', level: both.length ? 'warn' : 'info', file: labels[j], tokens, text: both.length
      ? `${shared.length} line${shared.length === 1 ? '' : 's'} (${n(tokens)} tokens) repeat ${labels[i]}, and ${both.join(' and ')} load${both.length === 1 ? 's' : ''} both`
      : `${shared.length} line${shared.length === 1 ? '' : 's'} (${n(tokens)} tokens) repeat ${labels[i]}; keep one copy so they cannot drift` });
  }

  const perAgent: DoctorAgentCost[] = [...loaded].map(([agent, m]) => ({ agent, tokens: [...m.values()].reduce((x, y) => x + y, 0), files: [...m.keys()] })).sort((x, y) => y.tokens - x.tokens);
  for (const a of perAgent.filter(x => x.tokens > AGENT_SESSION_BUDGET)) findings.push({ kind: 'bloat', level: 'warn', file: a.files[0], text: `${a.agent} loads ${n(a.tokens)} tokens of instructions every session, over ${n(AGENT_SESSION_BUDGET)}`, tokens: a.tokens - AGENT_SESSION_BUDGET });
  if (!files.some(f => f.rel !== null && f.load === 'always')) findings.push({ kind: 'missing', level: 'info', file: '', text: 'No project instructions. Run Create Agent Instructions so agents get your real commands.' });

  const order = { error: 0, warn: 1, info: 2 };
  findings.sort((x, y) => order[x.level] - order[y.level]);
  return { files: files.map(f => ({ label: f.label, agents: f.agents, load: f.load, tokens: f.tokens })), perAgent, findings };
}

/** Findings grouped per project file, ready for the fix prompt. */
export function fixList(r: DoctorResult): { file: string; fixes: string[] }[] {
  const by = new Map<string, string[]>();
  for (const f of r.findings) if (f.file && f.kind !== 'missing') by.set(f.file, [...(by.get(f.file) ?? []), f.text]);
  return [...by].map(([file, fixes]) => ({ file, fixes }));
}

export function doctorMarkdown(r: DoctorResult): string {
  return [
    '# Instructions doctor',
    '',
    '| Agent | Tokens per session | Files |',
    '| --- | ---: | --- |',
    ...r.perAgent.map(a => `| ${a.agent} | ${n(a.tokens)} | ${a.files.join(', ')} |`),
    '',
    '## Findings',
    '',
    ...(r.findings.length ? r.findings.map(f => `- **${f.level}** ${f.file ? `${f.file}: ` : ''}${f.text}`) : ['None.']),
    '',
  ].join('\n');
}
