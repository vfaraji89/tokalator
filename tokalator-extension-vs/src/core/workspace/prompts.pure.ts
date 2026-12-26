import type { WorkspaceFacts } from './facts.pure';
import { budgetFor } from './verify.pure';

export type GenerateTask = 'instructions' | 'skill' | 'codeMaps';

export const INSTRUCTION_TARGETS: { path: string; readBy: string }[] = [
  { path: 'AGENTS.md', readBy: 'Claude Code, through the CLAUDE.md import' },
  { path: 'CLAUDE.md', readBy: 'Claude Code' },
];
export const SKILL_DIRS = ['.claude/skills'];
export const CODE_MAP_FILES = ['SITE-MAP.md', 'GLOSSARY.md'];

export function slug(name: string): string {
  return name.toLowerCase().replace(/^@/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'project';
}

export const skillPaths = (f: WorkspaceFacts) => SKILL_DIRS.map(d => `${d}/${slug(f.name)}-checks/SKILL.md`);

const n = (x: number) => x.toLocaleString('en-US');
const where = (dir: string) => (dir === '.' ? 'root' : dir);

/** The facts block every prompt starts with. Names, paths, scripts and counts only. */
export function renderFacts(f: WorkspaceFacts): string {
  const byDir = new Map<string, string[]>();
  for (const c of f.commands) byDir.set(c.dir, [...(byDir.get(c.dir) ?? []), `${c.label.toLowerCase()} \`${c.cmd}\``]);
  const other = f.packages.map(p => [p, Object.keys(p.scripts).filter(s => !f.commands.some(c => c.dir === p.dir && c.cmd.endsWith(' ' + s)))] as const).filter(([, s]) => s.length);
  return [
    `- Name: ${f.name}${f.description ? `. ${f.description}` : ''}`,
    `- Files: ${n(f.fileCount)}. Languages: ${f.languages.map(l => `${l.name} (${l.files})`).join(', ') || 'none detected'}`,
    ...(f.packageManager ? [`- Package manager: ${f.packageManager}`] : []),
    ...(f.tools.length ? [`- Tools: ${f.tools.join(', ')}${f.tsStrict ? '. TypeScript strict mode is on' : ''}`] : []),
    ...(byDir.size ? ['- Commands, by the folder they run from:', ...[...byDir].map(([d, cs]) => `  - ${where(d)}: ${cs.join(', ')}`)] : ['- Commands: none found in package.json, pyproject.toml, go.mod, Cargo.toml or Makefile']),
    ...(other.length ? ['- Other scripts:', ...other.map(([p, s]) => `  - ${where(p.dir)}: ${s.join(', ')}`)] : []),
    ...(f.makeTargets.length ? [`- Makefile targets: ${f.makeTargets.join(', ')}`] : []),
    `- Top-level folders: ${f.dirs.map(d => `${d.name}/ (${d.files})`).join(', ') || 'none'}`,
    ...(f.entryPoints.length ? [`- Entry points: ${f.entryPoints.join(', ')}`] : []),
    `- Instruction files: ${f.instructionFiles.map(i => `${i.path} (${n(i.tokens)} tokens)`).join(', ') || 'none'}`,
    ...(f.ignoreFiles.length ? [`- Ignore files: ${f.ignoreFiles.join(', ')}`] : []),
    ...(f.secretPaths.length ? [`- Secret files (never open, print or quote them): ${f.secretPaths.join(', ')}`] : []),
  ].join('\n');
}

const RULES = (files: string[]) => [
  '## Rules',
  '',
  `- Size: ${files.map(p => `${p} under ${n(budgetFor(p))} tokens`).join(', ')}. Every line must change what an agent does. No generic advice such as "write clean code" or "add tests".`,
  '- Name only paths that exist and commands that exist in a package.json script, a Makefile or the Facts. Tokalator checks every path, every command and the token count after you write.',
  '- Do not open secret files. Write only the files named above.',
  '- When done, reply with one line: the files you wrote.',
].join('\n');

const header = (what: string) => `${what} Tokalator gathered the facts below from the repository. Trust them, and read the code to confirm anything else before you write it.\n\n## Facts\n\n`;

export function instructionsPrompt(f: WorkspaceFacts, targets: string[]): string {
  const has = (p: string) => f.instructionFiles.some(i => i.path === p);
  const both = targets.includes('AGENTS.md') || has('AGENTS.md');
  const roles: Record<string, string> = {
    'AGENTS.md': 'AGENTS.md is the shared file that CLAUDE.md imports.',
    'CLAUDE.md': both ? 'CLAUDE.md is for Claude Code. Start it with the line `@AGENTS.md` so Claude Code loads AGENTS.md, then add only what is specific to Claude Code (often nothing).' : 'CLAUDE.md is for Claude Code.',
  };
  return [
    header(`Write ${targets.join(' and ')} for this repository.`) + renderFacts(f),
    '',
    '## Task',
    '',
    ...targets.map(t => `- ${roles[t] ?? t}${has(t) ? ' It exists: edit it in place, keep what is right, fix what is stale, cut what is filler.' : ''}`),
    '- Never repeat a line that another instruction file already gives the same agent.',
    '',
    '## Include',
    '',
    '- Exact install, build, test, lint and type check commands with the folder each runs from.',
    '- One line per top-level folder that is not self-explanatory, saying what it holds, read from the code.',
    '- Gotchas a new contributor gets wrong, found in configs, CI or the code: generated files not to edit, steps that must run first, commands that pass on broken code.',
    '- That secret files exist and must not be read.',
    '',
    RULES(targets),
  ].join('\n');
}

export function skillPrompt(f: WorkspaceFacts): string {
  const [first, ...copies] = skillPaths(f);
  return [
    header(`Write an Agent Skill at ${first} that runs this repository's checks before an agent says its work is done${copies.length ? `, and copy it byte for byte to ${copies.join(' and ')}` : ''}.`) + renderFacts(f),
    '',
    '## Task',
    '',
    `- Frontmatter: \`name: ${slug(f.name)}-checks\` and a \`description\` that says when to use it (after changing code, before reporting done).`,
    '- Steps in order: type check, lint, test, build. Give each command with the folder it runs from. Leave out steps this repository does not have.',
    '- If you can run commands, run each one once to confirm it exists and finishes. Mark steps that need a database, network or secrets.',
    '- Say how to read a failure and to fix the cause, never skip or delete a check.',
    '',
    RULES([first]),
  ].join('\n');
}

export function codeMapsPrompt(f: WorkspaceFacts, modules: string): string {
  return [
    header('Write SITE-MAP.md and GLOSSARY.md at the repository root so agents find the right files before they search.') + renderFacts(f),
    '',
    '## Modules',
    '',
    modules,
    '',
    '## Task',
    '',
    '- SITE-MAP.md: one section per area of the code. For each, what it does, its entry points and key modules as relative links, and where to change common things ("to add a command, edit ..."). Read the modules you describe.',
    '- GLOSSARY.md: the domain terms an agent will meet in this code, one line each: the term, what it means here, and a link to the file that defines it. Skip general programming terms.',
    '- Start both files with one line saying they were written for agents and checked by Tokalator, with today\'s date.',
    '',
    RULES(CODE_MAP_FILES),
  ].join('\n');
}

/** A follow-up prompt that asks the agent to fix what verification or the doctor found. */
export function fixPrompt(problems: { file: string; fixes: string[] }[]): string {
  return [
    'Fix these problems that Tokalator found in agent instruction files. Edit only the files named, and keep everything else as it is.',
    '',
    ...problems.flatMap(p => [`## ${p.file}`, '', ...p.fixes.map(x => `- ${x}`), '']),
    '## Rules',
    '',
    '- Remove or correct a missing path or command; do not create files to make a reference true.',
    '- To cut tokens, delete filler and anything another file the same agent loads already says. Do not drop commands or gotchas.',
    '- Do not open secret files.',
    '- When done, reply with one line: the files you changed.',
  ].join('\n');
}
