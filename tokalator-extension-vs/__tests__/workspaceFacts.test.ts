import { buildFacts, packageManagerOf, parseJsonc, runScript } from '../src/core/workspace/facts.pure';

const facts = (files: Record<string, string>, extra: { secretPaths?: string[]; exists?: string[] } = {}) => buildFacts({
  rootName: 'repo',
  files: Object.keys(files).sort(),
  read: rel => files[rel] ?? '',
  exists: rel => rel in files || (extra.exists ?? []).includes(rel),
  secretPaths: extra.secretPaths ?? [],
  count: text => text.length,
});

describe('parseJsonc', () => {
  test('keeps comment markers inside strings, as in tsconfig path aliases', () => {
    expect(parseJsonc('{ "compilerOptions": { "strict": true, "paths": { "@/*": ["./*"] } } }')?.compilerOptions.strict).toBe(true);
  });
  test('drops line and block comments and trailing commas', () => {
    expect(parseJsonc('{\n // note\n "a": 1, /* b */ "url": "https://x.dev",\n}')).toEqual({ a: 1, url: 'https://x.dev' });
  });
  test('returns null for invalid JSON', () => {
    expect(parseJsonc('{ a: 1 }')).toBeNull();
  });
});

describe('package manager', () => {
  test('lockfile wins, then the packageManager field, then npm when there is a package.json', () => {
    expect(packageManagerOf(new Set(['pnpm-lock.yaml']), {})).toBe('pnpm');
    expect(packageManagerOf(new Set(['bun.lockb']), {})).toBe('bun');
    expect(packageManagerOf(new Set([]), { packageManager: 'yarn@4.1.0' })).toBe('yarn');
    expect(packageManagerOf(new Set([]), {})).toBe('npm');
    expect(packageManagerOf(new Set([]), null)).toBeNull();
  });
  test('npm needs run for scripts other than test and start', () => {
    expect(runScript('npm', 'test')).toBe('npm test');
    expect(runScript('npm', 'lint')).toBe('npm run lint');
    expect(runScript('pnpm', 'lint')).toBe('pnpm lint');
    expect(runScript('bun', 'build')).toBe('bun run build');
  });
});

describe('buildFacts', () => {
  const monorepo = {
    'package.json': JSON.stringify({ name: 'site', description: 'Docs site', scripts: { dev: 'next dev', build: 'next build', test: 'jest', deploy: 'x' }, dependencies: { next: '16', react: '19' }, devDependencies: { typescript: '5', jest: '30' } }),
    'pnpm-lock.yaml': '',
    'tsconfig.json': '{ "compilerOptions": { "strict": true, "paths": { "@/*": ["./*"] } } }',
    'app/page.tsx': '',
    'app/layout.tsx': '',
    'lib/a.ts': '',
    'ext/package.json': JSON.stringify({ name: 'ext', main: './dist/extension.js', scripts: { test: 'jest', lint: 'eslint src' }, devDependencies: { typescript: '5' } }),
    'ext/tsconfig.json': '{}',
    'ext/src/extension.ts': '',
    'ext/dist/package.json': JSON.stringify({ name: 'bundled' }),
    'fixtures/demo/package.json': JSON.stringify({ name: 'demo', scripts: { test: 'x' } }),
    'CLAUDE.md': '@AGENTS.md\n',
    'AGENTS.md': '# repo\n',
    '.github/copilot-instructions.md': 'x',
    '.claude/skills/checks/SKILL.md': 'skill',
    'README.md': 'not an instruction file',
    'scripts/run.py': '',
  };

  test('reads every package, skipping build output and fixtures', () => {
    const f = facts(monorepo);
    expect(f.packages.map(p => p.dir)).toEqual(['.', 'ext']);
    expect(f.name).toBe('site');
    expect(f.description).toBe('Docs site');
    expect(f.packageManager).toBe('pnpm');
  });

  test('labels real scripts per package and adds a tsc type check where TypeScript is set up', () => {
    expect(facts(monorepo).commands).toEqual([
      { label: 'Dev', cmd: 'pnpm dev', dir: '.' },
      { label: 'Build', cmd: 'pnpm build', dir: '.' },
      { label: 'Test', cmd: 'pnpm test', dir: '.' },
      { label: 'Type check', cmd: 'pnpm exec tsc --noEmit', dir: '.' },
      { label: 'Test', cmd: 'pnpm test', dir: 'ext' },
      { label: 'Lint', cmd: 'pnpm lint', dir: 'ext' },
      { label: 'Type check', cmd: 'pnpm exec tsc --noEmit', dir: 'ext' },
    ]);
  });

  test('tsconfig with path aliases still reports strict mode', () => {
    expect(facts(monorepo).tsStrict).toBe(true);
  });

  test('counts languages and top-level folders by file', () => {
    const f = facts(monorepo);
    expect(f.languages).toEqual([{ name: 'TypeScript', files: 4 }, { name: 'Python', files: 1 }]);
    expect(f.dirs).toEqual([{ name: '.github', files: 1 }, { name: 'app', files: 2 }, { name: 'ext', files: 4 }, { name: 'fixtures', files: 1 }, { name: 'lib', files: 1 }, { name: 'scripts', files: 1 }]);
  });

  test('lists entry points from manifests and file conventions that exist', () => {
    expect(facts(monorepo).entryPoints).toEqual(['app/layout.tsx', 'app/page.tsx', 'ext/src/extension.ts']);
  });

  test('lists instruction files with their size from the counter', () => {
    expect(facts(monorepo).instructionFiles).toEqual([
      { path: '.claude/skills/checks/SKILL.md', tokens: 5 },
      { path: 'AGENTS.md', tokens: 7 },
      { path: 'CLAUDE.md', tokens: 11 },
    ]);
  });

  test('finds an untracked CLAUDE.local.md, ignore files and secret paths by name', () => {
    const f = facts({ ...monorepo, '.gitignore': '', '.vercelignore': '' }, { exists: ['CLAUDE.local.md', '.claudeignore'], secretPaths: ['ext/.env.local', '.env'] });
    expect(f.instructionFiles.map(i => i.path)).toContain('CLAUDE.local.md');
    expect(f.ignoreFiles).toEqual(['.gitignore', '.claudeignore', '.vercelignore']);
    expect(f.secretPaths).toEqual(['.env', 'ext/.env.local']);
  });

  test('Python, Go, Rust and Makefile commands', () => {
    expect(facts({ 'pyproject.toml': '[tool.ruff]\ndependencies=["pytest","mypy"]', 'uv.lock': '' }).commands.map(c => c.cmd)).toEqual(['uv run pytest', 'uv run ruff check .', 'uv run mypy .']);
    expect(facts({ 'go.mod': 'module x' }).commands.map(c => c.cmd)).toEqual(['go build ./...', 'go test ./...', 'go vet ./...']);
    const make = facts({ Makefile: 'build:\n\tgo build\ntest: build\n\tgo test\nVAR := 1\n.PHONY: build\n' });
    expect(make.makeTargets).toEqual(['build', 'test']);
    expect(make.commands.map(c => c.cmd)).toEqual(['make build', 'make test']);
  });
});
