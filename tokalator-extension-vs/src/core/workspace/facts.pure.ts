import * as path from 'path';

export type PackageManager = 'pnpm' | 'yarn' | 'bun' | 'npm';
export interface PackageFacts { dir: string; name: string; description: string; scripts: Record<string, string>; entry: string[]; deps: string[] }
export interface CommandFact { label: string; cmd: string; dir: string }
export interface CountFact { name: string; files: number }
export interface InstructionFact { path: string; tokens: number }

export interface WorkspaceFacts {
  name: string;
  description: string;
  languages: CountFact[];
  packageManager: PackageManager | null;
  packages: PackageFacts[];
  commands: CommandFact[];
  makeTargets: string[];
  tools: string[];
  tsStrict: boolean;
  dirs: CountFact[];
  entryPoints: string[];
  instructionFiles: InstructionFact[];
  ignoreFiles: string[];
  secretPaths: string[];
  fileCount: number;
}

export const SKIP_DIRS = new Set(['.git', 'node_modules', '.venv', 'venv', '__pycache__', '.next', 'dist', 'build', 'out', 'coverage', 'target', '.turbo', '.tox', '.mypy_cache', 'vendor']);
const LANGUAGES: Record<string, string> = {
  '.ts': 'TypeScript', '.tsx': 'TypeScript', '.mts': 'TypeScript', '.cts': 'TypeScript', '.js': 'JavaScript', '.jsx': 'JavaScript', '.mjs': 'JavaScript', '.cjs': 'JavaScript',
  '.py': 'Python', '.go': 'Go', '.rs': 'Rust', '.java': 'Java', '.kt': 'Kotlin', '.swift': 'Swift', '.rb': 'Ruby', '.php': 'PHP', '.cs': 'C#',
  '.c': 'C', '.h': 'C', '.cpp': 'C++', '.cc': 'C++', '.hpp': 'C++', '.sh': 'Shell', '.dart': 'Dart', '.scala': 'Scala', '.ex': 'Elixir', '.exs': 'Elixir',
};
const LABELS: [RegExp, string][] = [[/^(dev|start|serve)$/, 'Dev'], [/^build$/, 'Build'], [/^test$/, 'Test'], [/^(lint|lint:check)$/, 'Lint'], [/^(typecheck|type-check|check-types|tsc|check)$/, 'Type check'], [/^(format|fmt)$/, 'Format']];
const TOOLS: [string, string][] = [['eslint', 'ESLint'], ['prettier', 'Prettier'], ['@biomejs/biome', 'Biome'], ['jest', 'Jest'], ['vitest', 'Vitest'], ['@playwright/test', 'Playwright'], ['mocha', 'Mocha'], ['next', 'Next.js'], ['react', 'React'], ['vue', 'Vue'], ['svelte', 'Svelte'], ['express', 'Express'], ['prisma', 'Prisma'], ['esbuild', 'esbuild'], ['vite', 'Vite'], ['typescript', 'TypeScript']];
const INSTRUCTION = /(^|\/)(CLAUDE\.md|CLAUDE\.local\.md|AGENTS\.md)$|^\.claude\/rules\/.+\.md$|^\.claude\/skills\/[^/]+\/SKILL\.md$/;
export const IGNORE_FILES = ['.gitignore', '.claudeignore', '.cursorignore', '.copilotignore', '.aiexclude', '.geminiignore', '.dockerignore', '.npmignore', '.vscodeignore', '.vercelignore', '.prettierignore', '.eslintignore'];
const ENTRY_NAMES = /^(src\/)?(index|main|cli|server|app|extension)\.(ts|tsx|js|mjs|cjs|py|go|rs)$|(^|\/)__main__\.py$|^manage\.py$|^cmd\/[^/]+\/main\.go$|^src\/lib\.rs$|^app\/(layout|page)\.(tsx|jsx|ts|js)$|^pages\/_app\.(tsx|jsx|ts|js)$/;

/** JSON with comments and trailing commas, as tsconfig and VS Code settings allow. Comment markers inside strings are kept. */
export function parseJsonc(text: string): Record<string, any> | null {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      const start = i;
      for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === '\\') i++;
      out += text.slice(start, i + 1);
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      out += '\n';
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 1;
    } else {
      out += c;
    }
  }
  try { return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1')); } catch { return null; }
}

export function packageManagerOf(files: Set<string>, rootPkg: Record<string, any> | null): PackageManager | null {
  if (files.has('pnpm-lock.yaml')) return 'pnpm';
  if (files.has('yarn.lock')) return 'yarn';
  if (files.has('bun.lock') || files.has('bun.lockb')) return 'bun';
  if (files.has('package-lock.json')) return 'npm';
  const declared = /^(pnpm|yarn|bun|npm)@/.exec(String(rootPkg?.packageManager ?? ''))?.[1] as PackageManager | undefined;
  return declared ?? (rootPkg ? 'npm' : null);
}

export function runScript(pm: PackageManager, script: string): string {
  if (pm === 'npm') return script === 'test' || script === 'start' ? `npm ${script}` : `npm run ${script}`;
  if (pm === 'bun') return `bun run ${script}`;
  return `${pm} ${script}`;
}

const execTool = (pm: PackageManager, tool: string) => (pm === 'npm' ? `npx ${tool}` : pm === 'bun' ? `bunx ${tool}` : `${pm} exec ${tool}`);

export interface FactsInput { rootName: string; files: string[]; read: (rel: string) => string; exists: (rel: string) => boolean; secretPaths: string[]; count: (text: string) => number }

/** Facts from file names, manifests, tsconfig, the Makefile and instruction file sizes. Nothing else is read. */
export function buildFacts({ rootName, files, read, exists, secretPaths, count }: FactsInput): WorkspaceFacts {
  const set = new Set(files);
  const skipped = (f: string) => f.split('/').some(part => SKIP_DIRS.has(part));
  const rootPkg = set.has('package.json') ? parseJsonc(read('package.json')) : null;
  const pm = packageManagerOf(set, rootPkg);
  const commands: CommandFact[] = [];
  const add = (label: string, cmd: string, dir: string) => { if (!commands.some(c => c.label === label && c.dir === dir)) commands.push({ label, cmd, dir }); };

  const packages: PackageFacts[] = files
    .filter(f => /(^|\/)package\.json$/.test(f) && f.split('/').length <= 3 && !skipped(f) && !/(^|\/)(fixtures?|__fixtures__|testdata|examples?|templates?)\//.test(f))
    .flatMap(f => {
      const j = parseJsonc(read(f));
      if (!j) return [];
      const dir = path.posix.dirname(f);
      const entry = [j.main, j.module, typeof j.bin === 'string' ? j.bin : undefined, ...Object.values(typeof j.bin === 'object' && j.bin ? j.bin : {}), typeof j.exports === 'string' ? j.exports : undefined]
        .filter((e): e is string => typeof e === 'string')
        .map(e => path.posix.normalize(path.posix.join(dir, e)));
      return [{ dir, name: String(j.name ?? (dir === '.' ? rootName : dir)), description: typeof j.description === 'string' ? j.description : '', scripts: j.scripts && typeof j.scripts === 'object' ? j.scripts : {}, entry, deps: Object.keys({ ...j.dependencies, ...j.devDependencies }) }];
    })
    .sort((a, b) => (a.dir === '.' ? -1 : b.dir === '.' ? 1 : a.dir.localeCompare(b.dir)));

  const tools = new Set<string>();
  for (const p of packages) {
    const scripts = Object.keys(p.scripts);
    for (const [re, label] of LABELS) { const s = scripts.find(k => re.test(k)); if (s && pm) add(label, runScript(pm, s), p.dir); }
    const tsconfig = set.has(p.dir === '.' ? 'tsconfig.json' : `${p.dir}/tsconfig.json`);
    if (pm && tsconfig && p.deps.includes('typescript') && !commands.some(c => c.label === 'Type check' && c.dir === p.dir)) add('Type check', `${execTool(pm, 'tsc')} --noEmit`, p.dir);
    for (const [dep, tool] of TOOLS) if (p.deps.includes(dep)) tools.add(tool);
  }

  if (['pyproject.toml', 'requirements.txt', 'setup.py'].some(f => set.has(f))) {
    const py = read('pyproject.toml') + read('requirements.txt') + read('requirements-dev.txt');
    const runner = set.has('uv.lock') ? 'uv run ' : set.has('poetry.lock') ? 'poetry run ' : '';
    if (/pytest/.test(py)) { tools.add('pytest'); add('Test', `${runner}pytest`, '.'); }
    if (/ruff/.test(py) || set.has('ruff.toml')) { tools.add('Ruff'); add('Lint', `${runner}ruff check .`, '.'); }
    if (/mypy/.test(py)) { tools.add('mypy'); add('Type check', `${runner}mypy .`, '.'); }
  }
  if (set.has('go.mod')) { add('Build', 'go build ./...', '.'); add('Test', 'go test ./...', '.'); add('Lint', 'go vet ./...', '.'); }
  if (set.has('Cargo.toml')) { add('Build', 'cargo build', '.'); add('Test', 'cargo test', '.'); add('Lint', 'cargo clippy', '.'); }
  const makeTargets = [...read('Makefile').matchAll(/^([a-zA-Z][\w.-]*):(?!=)/gm)].map(m => m[1]);
  for (const t of makeTargets) { const label = LABELS.find(([re]) => re.test(t))?.[1]; if (label) add(label, `make ${t}`, '.'); }

  const langs = new Map<string, number>();
  const dirs = new Map<string, number>();
  for (const f of files) {
    const lang = LANGUAGES[path.posix.extname(f)];
    if (lang) langs.set(lang, (langs.get(lang) ?? 0) + 1);
    const top = f.split('/');
    if (top.length > 1) dirs.set(top[0], (dirs.get(top[0]) ?? 0) + 1);
  }
  const byCount = (m: Map<string, number>) => [...m].map(([name, n]) => ({ name, files: n })).sort((a, b) => b.files - a.files || a.name.localeCompare(b.name));
  const entryPoints = [...new Set([...packages.flatMap(p => p.entry), ...files.filter(f => ENTRY_NAMES.test(f) || /^[^/]+\/src\/(extension|index|cli|main)\.(ts|js)$/.test(f))])].filter(f => set.has(f) && !skipped(f)).slice(0, 20);
  const instructionFiles = files.filter(f => INSTRUCTION.test(f) && !skipped(f))
    .concat(['CLAUDE.local.md'].filter(f => !set.has(f) && exists(f)))
    .map(f => ({ path: f, tokens: count(read(f)) }));
  const tsconfig = parseJsonc(read('tsconfig.json'));

  return {
    name: String(rootPkg?.name ?? rootName),
    description: typeof rootPkg?.description === 'string' ? rootPkg.description : '',
    languages: byCount(langs).slice(0, 6),
    packageManager: pm,
    packages,
    commands,
    makeTargets,
    tools: [...tools],
    tsStrict: tsconfig?.compilerOptions?.strict === true,
    dirs: byCount(dirs).filter(d => !d.name.startsWith('.') || d.name === '.github').slice(0, 20).sort((a, b) => a.name.localeCompare(b.name)),
    entryPoints,
    instructionFiles,
    ignoreFiles: IGNORE_FILES.filter(exists),
    secretPaths: [...secretPaths].sort(),
    fileCount: files.length,
  };
}
