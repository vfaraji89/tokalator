import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

export interface SecretPattern {
  glob: string;
  description: string;
  severity: 'critical' | 'high' | 'medium';
}

export const SECRET_FILE_PATTERNS: SecretPattern[] = [
  { glob: '**/.env', description: 'Environment variables', severity: 'critical' },
  { glob: '**/.env.*', description: 'Environment variants', severity: 'critical' },
  { glob: '**/.env.local', description: 'Local environment', severity: 'critical' },
  { glob: '**/.env.production', description: 'Production environment', severity: 'critical' },
  { glob: '**/*.pem', description: 'PEM certificates/keys', severity: 'critical' },
  { glob: '**/*.key', description: 'Private key files', severity: 'critical' },
  { glob: '**/id_rsa*', description: 'SSH private keys', severity: 'critical' },
  { glob: '**/*.p12', description: 'PKCS#12 keystore', severity: 'high' },
  { glob: '**/*.pfx', description: 'PFX certificate', severity: 'high' },
  { glob: '**/credentials.json', description: 'GCP credentials', severity: 'critical' },
  { glob: '**/service-account*.json', description: 'Service account keys', severity: 'critical' },
  { glob: '**/.npmrc', description: 'npm auth tokens', severity: 'high' },
  { glob: '**/.pypirc', description: 'PyPI auth tokens', severity: 'high' },
  { glob: '**/*.keystore', description: 'Java keystore', severity: 'high' },
  { glob: '**/.htpasswd', description: 'Apache passwords', severity: 'high' },
  { glob: '**/.netrc', description: 'Network credentials', severity: 'high' },
  { glob: '**/secrets.yml', description: 'Ansible secrets', severity: 'high' },
  { glob: '**/secrets.yaml', description: 'Kubernetes secrets', severity: 'high' },
  { glob: '**/*.jks', description: 'Java keystore (JKS)', severity: 'high' },
  { glob: '**/token.json', description: 'OAuth token cache', severity: 'high' },
];

const BLOCKED_FILENAMES = ['.env', '.pem', '.key', 'id_rsa', '.p12', '.pfx',
  'credentials.json', 'service-account', '.npmrc', '.pypirc', '.keystore',
  '.htpasswd', '.netrc', 'secrets.yml', 'secrets.yaml', '.jks', 'token.json'];

export function isSecretFile(filename: string): boolean {
  if (filename === '.env.example' || filename === '.env.sample' || filename === '.env.template') return false;
  return BLOCKED_FILENAMES.some(p => filename === p || filename.startsWith(p) || filename.endsWith(p));
}

/** Gitignore-style glob to RegExp: a pattern without a slash matches the name at any depth. */
export function globToRegExp(glob: string): RegExp {
  let g = glob.trim().replace(/^\.\//, '');
  if (!g.includes('/')) g = '**/' + g;
  if (g.startsWith('/')) g = g.slice(1);
  let re = '';
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*' && g[i + 1] === '*') {
      if (g[i + 2] === '/') { re += '(?:.*/)?'; i += 2; } else { re += '.*'; i += 1; }
    } else if (c === '*') {
      re += '[^/]*';
    } else if (c === '?') {
      re += '[^/]';
    } else {
      re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp('^' + re + '$');
}

export const slash = (file: string) => file.split(path.sep).join('/');
const posix = (p: string) => p.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_, d: string) => '/' + d.toLowerCase());

export function matchesAny(file: string, globs: string[]): boolean {
  const rel = slash(file);
  return globs.some(g => globToRegExp(g).test(rel));
}

/** Absolute POSIX glob for a Read or Edit rule path, anchored as Claude Code does: // filesystem root, ~/ home, / the settings source, otherwise the working directory. Bare names and name/** match at any depth, ./name only at the top. */
export function anchoredGlob(rule: string, cwd: string, source: string | undefined, home = os.homedir()): string | undefined {
  if (rule.startsWith('!')) return undefined;
  if (rule.startsWith('//')) return rule.slice(1);
  if (rule.startsWith('~/')) return posix(home) + rule.slice(1);
  if (rule.startsWith('/')) return source === undefined ? undefined : posix(source) + rule;
  if (rule.startsWith('./')) return posix(cwd) + rule.slice(1);
  return posix(cwd) + (/^[^/]+(\/\*\*)?$/.test(rule) ? '/**/' : '/') + rule;
}

export function deniedBy(globs: string[], absFile: string): boolean {
  const p = posix(absFile).slice(1);
  return globs.some(g => globToRegExp(g).test(p));
}

/** What deny rules leave open, and how to close it on this platform. */
export function denyRuleLimits(platform: NodeJS.Platform = process.platform): string {
  const fix = platform === 'win32'
    ? 'Native Windows has no sandbox: run Claude Code in WSL2 and turn it on there with /sandbox. Until then, set CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1 to strip credentials from the commands Claude runs.'
    : `Run /sandbox in Claude Code to restrict Bash at the OS level${platform === 'linux' ? ' (install bubblewrap and socat first)' : ''}, and list secret variables under sandbox.credentials.envVars with "mode": "deny".`;
  return `Deny rules stop Claude's file tools and Bash commands that name a file, such as cat or a redirect. They do not cover environment variables (env, printenv) or commands that read files without naming them, such as grep -r or a script. ${fix}`;
}

/** Paths from Read(...) deny rules, e.g. Read(**\/.env) or Read(./secrets/**). */
export function claudeReadDenyGlobs(deny: unknown): string[] {
  if (!Array.isArray(deny)) return [];
  return deny
    .map(r => (typeof r === 'string' ? /^Read\((.+)\)$/.exec(r.trim())?.[1] : undefined))
    .filter((g): g is string => !!g);
}

/** Secret files by name, up to four folders deep, skipping dependency and build folders. Contents are never read. */
export function findSecretFiles(root: string): string[] {
  const found: string[] = [];
  const skip = new Set(['node_modules', '.git', '.next', 'dist', 'build', '.vercel']);
  const walk = (dir: string, depth: number) => {
    if (depth > 4) return;
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (entry.isDirectory()) { if (!skip.has(entry.name)) walk(path.join(dir, entry.name), depth + 1); }
      else if (isSecretFile(entry.name)) found.push(path.relative(root, path.join(dir, entry.name)));
    }
  };
  walk(root, 0);
  return found;
}
