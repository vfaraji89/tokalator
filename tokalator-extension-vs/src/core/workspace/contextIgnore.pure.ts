export type SinkKind = 'lockfile' | 'build' | 'generated' | 'fixtures' | 'data' | 'large';
export interface FileSize { path: string; tokens: number; estimated: boolean; tracked: boolean }
export interface Coverage { claude: boolean; search: boolean }
export interface Sink { path: string; dir: boolean; kind: SinkKind; tokens: number; files: number; estimated: boolean; tracked: boolean; claudeRule: string; searchGlob: string; covered: Coverage }
export interface ContextIgnoreResult { sinks: Sink[]; uncoveredTokens: number; scannedFiles: number; truncated: boolean }

export const MIN_SINK_TOKENS = 5_000;
export const LARGE_FILE_TOKENS = 20_000;

const LOCKFILES = new Set(['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'Cargo.lock', 'poetry.lock', 'uv.lock', 'Gemfile.lock', 'composer.lock', 'go.sum', 'Pipfile.lock', 'flake.lock', 'mix.lock', 'pubspec.lock', 'packages.lock.json', 'Podfile.lock']);
const BUILD_DIRS = new Set(['dist', 'build', 'out', '.next', 'coverage', 'target', '.turbo', '.vercel', '.output', 'storybook-static', '.svelte-kit', '.nuxt', '.parcel-cache', '.cache', '__pycache__', '.pytest_cache', '.mypy_cache', '.gradle', 'generated']);
const FIXTURE_DIRS = new Set(['fixtures', '__fixtures__', 'testdata', '__snapshots__']);
export const BINARY = /\.(png|jpe?g|gif|webp|ico|icns|bmp|tiff?|woff2?|ttf|otf|eot|zip|gz|tgz|bz2|xz|7z|vsix|pdf|mp4|mov|webm|mp3|wav|ogg|wasm|node|so|dylib|dll|exe|bin|jar|class|pyc|lockb|psd|sketch|fig)$/i;

/** Which kind of token sink a path is, and the folder or file a rule should cover. */
export function classify(rel: string): { kind: SinkKind; group: string; dir: boolean } | null {
  const parts = rel.split('/');
  const base = parts[parts.length - 1];
  if (LOCKFILES.has(base)) return { kind: 'lockfile', group: rel, dir: false };
  const b = parts.findIndex((p, i) => i < parts.length - 1 && BUILD_DIRS.has(p));
  if (b >= 0) return { kind: parts[b] === 'generated' ? 'generated' : 'build', group: parts.slice(0, b + 1).join('/'), dir: true };
  const fx = parts.findIndex((p, i) => i < parts.length - 1 && FIXTURE_DIRS.has(p));
  if (fx >= 0) return { kind: 'fixtures', group: parts.slice(0, fx + 1).join('/'), dir: true };
  if (/\.(min\.js|min\.css|map|snap)$|\.generated\.|_pb2\.py$|\.pb\.go$/.test(base)) return { kind: 'generated', group: rel, dir: false };
  if (/\.(csv|tsv|jsonl|ndjson|parquet|sqlite3?|db|log|sql|har)$/i.test(base)) return { kind: 'data', group: rel, dir: false };
  return null;
}

/** Files and folders an agent may read that cost the most tokens, with the deny rule and search exclusion that would cover each. */
export function findSinks(files: FileSize[], covered: (rel: string, dir: boolean) => Coverage, limit = 25): Sink[] {
  const groups = new Map<string, Sink>();
  for (const f of files) {
    const c = classify(f.path) ?? (f.tokens >= LARGE_FILE_TOKENS ? { kind: 'large' as const, group: f.path, dir: false } : null);
    if (!c) continue;
    const g = groups.get(c.group) ?? { path: c.group, dir: c.dir, kind: c.kind, tokens: 0, files: 0, estimated: false, tracked: false, claudeRule: c.dir ? `Read(./${c.group}/**)` : `Read(./${c.group})`, searchGlob: c.dir ? `${c.group}/**` : c.group, covered: covered(c.group, c.dir) };
    g.tokens += f.tokens;
    g.files += 1;
    g.estimated ||= f.estimated;
    g.tracked ||= f.tracked;
    groups.set(c.group, g);
  }
  return [...groups.values()].filter(s => s.tokens >= MIN_SINK_TOKENS).sort((a, b) => b.tokens - a.tokens || a.path.localeCompare(b.path)).slice(0, limit);
}

/** Whether a sink starts ticked in the Context Ignore picker. */
export function preselected(sink: Sink): boolean {
  return sink.kind === 'lockfile' || sink.kind === 'build' || sink.kind === 'generated';
}

export function contextIgnoreResult(files: FileSize[], covered: (rel: string, dir: boolean) => Coverage, truncated: boolean): ContextIgnoreResult {
  const sinks = findSinks(files, covered);
  return {
    sinks,
    uncoveredTokens: sinks.filter(s => !s.covered.claude).reduce((n, s) => n + s.tokens, 0),
    scannedFiles: files.length,
    truncated,
  };
}

/** Adds deny rules to Claude Code settings, keeping every other key and rule. */
export function mergeDenyRules(settings: Record<string, any>, rules: string[]): { json: Record<string, any>; added: string[] } {
  const deny: string[] = Array.isArray(settings.permissions?.deny) ? settings.permissions.deny : [];
  const added = rules.filter(r => !deny.includes(r));
  return { json: { ...settings, permissions: { ...settings.permissions, deny: [...deny, ...added] } }, added };
}

/** Adds search.exclude globs to VS Code settings, keeping every other key. */
export function mergeSearchExclude(settings: Record<string, any>, globs: string[]): { json: Record<string, any>; added: string[] } {
  const current: Record<string, boolean> = settings['search.exclude'] && typeof settings['search.exclude'] === 'object' ? settings['search.exclude'] : {};
  const added = globs.filter(g => current[g] !== true);
  return { json: { ...settings, 'search.exclude': { ...current, ...Object.fromEntries(added.map(g => [g, true])) } }, added };
}
