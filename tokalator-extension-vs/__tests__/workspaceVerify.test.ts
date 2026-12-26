import { budgetFor, checkCommand, extractCommands, extractPaths, verifyText, type VerifyFacts } from '../src/core/workspace/verify.pure';

const existing = new Set(['.', 'src', 'src/index.ts', 'ext', 'ext/src/extension.ts', 'AGENTS.md', 'docs/guide.md', 'go.mod']);
const f: VerifyFacts = {
  packages: [
    { dir: '.', name: 'site', scripts: ['dev', 'build', 'test', 'lint'] },
    { dir: 'ext', name: '@acme/ext', scripts: ['test', 'compile'] },
  ],
  makeTargets: ['release'],
  exists: rel => existing.has(rel),
};
const words = (t: string) => t.split(/\s+/).filter(Boolean).length;

describe('extractCommands', () => {
  test('takes inline code and shell blocks that start with a package manager or build tool', () => {
    const md = 'Run `pnpm test` and `cd ext && pnpm compile`. Not `src/index.ts`.\n\n```bash\n$ make release\npnpm lint # fix first\n```\n\n```ts\nnpm run nothing\n```\n';
    expect(extractCommands(md)).toEqual(['pnpm test', 'cd ext && pnpm compile', 'make release', 'pnpm lint']);
  });
});

describe('checkCommand', () => {
  const check = (cmd: string, base = '.') => checkCommand(cmd, f, base);
  test('finds scripts in the package of the folder it runs from', () => {
    expect(check('pnpm test')).toEqual({ text: 'pnpm test', ok: true });
    expect(check('cd ext && pnpm compile')?.ok).toBe(true);
    expect(check('pnpm compile')).toEqual({ text: 'pnpm compile', ok: false, why: 'no "compile" script in package.json' });
    expect(check('pnpm --filter @acme/ext compile')?.ok).toBe(true);
    expect(check('pnpm -C ext test')?.ok).toBe(true);
    expect(check('pnpm test', 'ext')?.ok).toBe(true);
  });
  test('npm runs scripts other than test and start only through run', () => {
    expect(check('npm run lint')?.ok).toBe(true);
    expect(check('npm lint')).toEqual({ text: 'npm lint', ok: false, why: 'npm runs "lint" only as `npm run lint`' });
    expect(check('npm test')?.ok).toBe(true);
  });
  test('built-in package manager commands are not checked', () => {
    expect(check('pnpm install')).toBeNull();
    expect(check('pnpm exec tsc --noEmit')).toBeNull();
    expect(check('npx tsc')).toBeNull();
  });
  test('reports missing folders, packages, Makefile targets and manifests', () => {
    expect(check('cd web && pnpm test')).toEqual({ text: 'cd web && pnpm test', ok: false, why: 'folder web does not exist' });
    expect(check('pnpm --filter web test')?.why).toBe('no package matches web');
    expect(check('make release')?.ok).toBe(true);
    expect(check('make deploy')?.why).toBe('no "deploy" target in Makefile');
    expect(check('go test ./...')?.ok).toBe(true);
    expect(check('cargo test')?.why).toBe('no Cargo.toml');
  });
});

describe('extractPaths', () => {
  test('takes file paths, folders with a slash, links and @imports, and skips globs, URLs and package names', () => {
    const md = '@AGENTS.md\nSee `src/index.ts:12`, `ext/`, [guide](docs/guide.md#setup), `*.pem`, `@types/node`, [site](https://x.dev), `.env*` and `pnpm test`.\n```\nnot/inside.md\n```\n';
    expect(extractPaths(md)).toEqual(['src/index.ts', 'ext/', 'docs/guide.md', 'AGENTS.md']);
  });
});

describe('verifyText', () => {
  test('passes a file whose commands and paths exist and that fits its budget', () => {
    const v = verifyText('CLAUDE.md', '@AGENTS.md\nRun `pnpm test`.\n', f, words);
    expect(v).toEqual({ file: 'CLAUDE.md', exists: true, tokens: 4, budget: 2000, commands: [{ text: 'pnpm test', ok: true }], paths: [{ text: 'AGENTS.md', ok: true }], pass: true, fixes: [] });
  });
  test('lists each fix: budget, wrong command, missing path', () => {
    const v = verifyText('AGENTS.md', 'Run `npm lint` then read `docs/old.md`.', f, () => 2500);
    expect(v.pass).toBe(false);
    expect(v.fixes).toEqual(['2,500 tokens, over the 2,000 budget', '`npm lint`: npm runs "lint" only as `npm run lint`', '`docs/old.md` does not exist']);
  });
  test('resolves commands and paths from the package an instruction file sits in', () => {
    const v = verifyText('ext/CLAUDE.md', 'Run `pnpm compile`. Entry: `src/extension.ts`.', f, words);
    expect(v.pass).toBe(true);
  });
  test('a file that was never written fails', () => {
    expect(verifyText('SITE-MAP.md', undefined, f, words)).toMatchObject({ exists: false, pass: false, budget: 3000, fixes: ['SITE-MAP.md was not written'] });
  });
  test('budgets per kind of file', () => {
    expect(budgetFor('.claude/skills/x/SKILL.md')).toBe(1000);
    expect(budgetFor('GLOSSARY.md')).toBe(2000);
    expect(budgetFor('.github/copilot-instructions.md')).toBe(2000);
  });
});
