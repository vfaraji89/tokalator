import { classify, findSinks, mergeDenyRules, mergeSearchExclude } from '../src/core/workspace/contextIgnore.pure';
import { AGENT_TARGETS, availableTargets, deliveryPlan, findOnPath } from '../src/core/workspace/delivery.pure';
import { claudeImports, diagnoseInstructions, doctorMarkdown, fixList, type DoctorFile } from '../src/core/workspace/doctor.pure';
import { handoffFacts, redact, renderHandoff } from '../src/core/workspace/handoff.pure';
import { fixPrompt } from '../src/core/workspace/prompts.pure';
import * as pkg from '../package.json';

const words = (t: string) => t.split(/\s+/).filter(Boolean).length;

describe('delivery', () => {
  const ctx = { root: '/w', claudeCli: '/bin/claude', uriScheme: 'vscode' };
  test('the setting offers every target', () => {
    expect((pkg as any).contributes.configuration.properties['tokalator.agent'].enum).toEqual(['ask', ...AGENT_TARGETS]);
  });
  test('the CLI gets the prompt as one argument, the panel gets it encoded', () => {
    const prompt = 'a "b" $(c)\n&d';
    expect(deliveryPlan('claude', prompt, ctx)).toMatchObject({ kind: 'terminal', shellPath: '/bin/claude', shellArgs: [prompt], cwd: '/w' });
    const plan = deliveryPlan('claude-vscode', prompt, ctx);
    expect(plan.kind === 'uri' && new URL(plan.uri).searchParams.get('prompt')).toBe(prompt);
  });
  test('only installed targets are offered', () => {
    expect(availableTargets({ claudeCli: null, claudeExtension: true })).toEqual(['claude-vscode']);
    expect(findOnPath('claude', '/a:/b', 'darwin', p => p === '/b/claude')).toBe('/b/claude');
    expect(findOnPath('claude', 'C:\\x', 'win32', p => p === 'C:\\x\\claude.cmd')).toBe('C:\\x\\claude.cmd');
  });
});

describe('doctor', () => {
  const file = (rel: string, text: string, agents: DoctorFile['agents']): DoctorFile => ({ path: '/w/' + rel, label: rel, rel, agents, load: 'always', text, tokens: words(text) });
  const run = (files: DoctorFile[]) => diagnoseInstructions({
    files, count: words, packageManager: 'pnpm',
    facts: { packages: [{ dir: '.', name: 'x', scripts: ['test'] }], makeTargets: [], exists: r => r === 'src/a.ts' },
    resolveImport: (_f, t) => { const hit = files.find(x => x.rel === t); return hit ? { path: hit.path, text: hit.text } : null; },
  });
  test('finds stale references and a second package manager, and groups them per file', () => {
    const r = run([file('AGENTS.md', 'See `src/a.ts` and `src/gone.ts`. Run `npm run nope`.', ['Claude Code'])]);
    expect(r.findings.map(f => f.kind).sort()).toEqual(['contradiction', 'stale-command', 'stale-path']);
    expect(fixList(r)).toHaveLength(1);
    expect(doctorMarkdown(r)).toContain('- **error** AGENTS.md: `src/gone.ts` does not exist');
  });
  test('an import counts toward Claude Code once, and shared lines are flagged for the agent that loads both', () => {
    const line = 'Always run the type check before you say the work is done.';
    const r = run([file('CLAUDE.md', `@AGENTS.md\n${line}`, ['Claude Code']), file('AGENTS.md', line, ['Claude Code'])]);
    expect(r.perAgent.find(a => a.agent === 'Claude Code')!.files).toEqual(['CLAUDE.md', 'AGENTS.md']);
    expect(r.findings.find(f => f.kind === 'duplicate')).toMatchObject({ level: 'warn' });
  });
  test('a missing import is an error and code is not an import', () => {
    expect(run([file('CLAUDE.md', '@docs/none.md', ['Claude Code'])]).findings.some(f => f.kind === 'stale-import')).toBe(true);
    expect(claudeImports('`@a/b.md`\n```\n@c/d.md\n```\n@e/f.md')).toEqual(['e/f.md']);
  });
});

describe('context ignore', () => {
  test('groups build folders and drops small files', () => {
    const f = (path: string, tokens: number) => ({ path, tokens, estimated: false, tracked: true });
    const sinks = findSinks([f('app/dist/a.js', 4000), f('app/dist/b.js', 3000), f('pnpm-lock.yaml', 9000), f('src/a.ts', 100), f('big.txt', 30000)], () => ({ claude: false, search: false }));
    expect(sinks.map(s => [s.path, s.kind, s.tokens, s.claudeRule])).toEqual([
      ['big.txt', 'large', 30000, 'Read(./big.txt)'], ['pnpm-lock.yaml', 'lockfile', 9000, 'Read(./pnpm-lock.yaml)'], ['app/dist', 'build', 7000, 'Read(./app/dist/**)'],
    ]);
    expect(classify('src/a.ts')).toBeNull();
  });
  test('merging keeps existing settings and adds nothing twice', () => {
    const r = mergeDenyRules({ env: { A: '1' }, permissions: { allow: ['x'], deny: ['Read(a)'] } }, ['Read(a)', 'Read(b)']);
    expect(r).toEqual({ json: { env: { A: '1' }, permissions: { allow: ['x'], deny: ['Read(a)', 'Read(b)'] } }, added: ['Read(b)'] });
    expect(mergeSearchExclude({ 'search.exclude': { a: true, b: false } }, ['a', 'b']).added).toEqual(['b']);
  });
});

describe('handoff', () => {
  const user = (content: unknown) => ({ type: 'user', sessionId: 's', cwd: '/w', gitBranch: 'main', timestamp: '2026-12-01T10:00:00Z', message: { content } });
  const tool = (id: string, name: string, input: unknown) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } });
  const result = (id: string, content: string, is_error = false) => user([{ type: 'tool_result', tool_use_id: id, content, is_error }]);
  const log = (...rows: unknown[]) => rows.map(r => JSON.stringify(r)).join('\n') + '\n{broken';

  test('reads goal, files, todos and failed commands', () => {
    const long = 'echo ' + 'x'.repeat(300);
    const f = handoffFacts(log(user('Fix the bug'), tool('1', 'Edit', { file_path: '/w/src/a.ts' }), tool('2', 'Write', { file_path: '/w/new.ts' }), tool('3', 'Bash', { command: long }), result('3', 'no', true),
      tool('4', 'Bash', { command: 'pnpm test' }), result('4', 'no', true), tool('5', 'Bash', { command: 'pnpm test' }), result('5', 'ok'),
      tool('6', 'TodoWrite', { todos: [{ content: 'ship', status: 'pending' }, { content: 'done', status: 'completed' }] }), user('Now ship it')));
    expect(f).toMatchObject({ goal: 'Fix the bug', lastAsk: 'Now ship it', turns: 2, branch: 'main', todos: [{ text: 'ship', status: 'pending' }] });
    expect(f.files).toEqual([{ path: 'new.ts', edits: 1, reads: 0, created: true }, { path: 'src/a.ts', edits: 1, reads: 0, created: false }]);
    expect(f.lastCommands.map(c => c.failed)).toEqual([true, true, false]);
  });

  test('secrets never reach the note', () => {
    const f = handoffFacts(log(user('use password: hunter22'), tool('1', 'Bash', { command: 'curl -H "Authorization: Bearer abcdefghijkl" https://me:pw123@x.io' }), tool('2', 'Bash', { command: 'API_KEY=zzz9 deploy --token qqq8' })));
    const note = renderHandoff(f);
    for (const s of ['hunter22', 'abcdefghijkl', 'pw123', 'zzz9', 'qqq8']) expect(note).not.toContain(s);
    expect(redact('max_tokens: 1000, pnpm test')).toBe('max_tokens: 1000, pnpm test');
  });
});

describe('prompts', () => {
  test('a fix prompt names each file once', () => {
    expect(fixPrompt([{ file: 'AGENTS.md', fixes: ['`x` does not exist'] }])).toContain('## AGENTS.md\n\n- `x` does not exist');
  });
});
