import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { WorkspaceSecurityScanner } from '../src/core/workspaceSecurityScanner';
import { anchoredGlob, claudeReadDenyGlobs, deniedBy, denyRuleLimits, globToRegExp, isSecretFile, matchesAny } from '../src/core/secretFiles';

describe('secret file detection', () => {
  it('flags real secret files and skips templates', () => {
    expect(isSecretFile('.env')).toBe(true);
    expect(isSecretFile('.env.local')).toBe(true);
    expect(isSecretFile('server.pem')).toBe(true);
    expect(isSecretFile('.env.example')).toBe(false);
    expect(isSecretFile('README.md')).toBe(false);
  });
});

describe('coverage matching', () => {
  it('follows gitignore-style globs', () => {
    expect(globToRegExp('**/.env').test('.env')).toBe(true);
    expect(globToRegExp('**/.env').test('apps/web/.env')).toBe(true);
    expect(globToRegExp('**/.env.*').test('apps/web/.env.production')).toBe(true);
    expect(globToRegExp('*.pem').test('certs/server.pem')).toBe(true);
    expect(globToRegExp('./secrets/**').test('secrets/a/b.json')).toBe(true);
    expect(globToRegExp('**/.env').test('.envrc')).toBe(false);
  });

  it('reads only Read(...) deny rules, which also cover Grep and Glob in Claude Code', () => {
    expect(claudeReadDenyGlobs(['Read(**/.env)', 'Bash(rm:*)', 'Grep(**/.env)', 'Read(./secrets/**)'])).toEqual(['**/.env', './secrets/**']);
    expect(claudeReadDenyGlobs(undefined)).toEqual([]);
  });

  it('checks a file against any of several rules', () => {
    expect(matchesAny('config/.env.local', ['**/*.pem', '**/.env.*'])).toBe(true);
    expect(matchesAny('config/.env.local', ['**/*.pem'])).toBe(false);
  });
});

describe('Claude Code rule anchoring', () => {
  const cwd = '/work/app', home = '/home/u', user = '/home/u/.claude';
  const covered = (rule: string, file: string, source: string | undefined = cwd) => { const g = anchoredGlob(rule, cwd, source, home); return !!g && deniedBy([g], file); };

  it('matches bare names and name/** at any depth, ./name only at the top', () => {
    expect(covered('.env', '/work/app/apps/web/.env')).toBe(true);
    expect(covered('**/.env', '/work/app/apps/web/.env')).toBe(true);
    expect(covered('**/.env.*', '/work/app/.env.local')).toBe(true);
    expect(covered('./.env', '/work/app/.env')).toBe(true);
    expect(covered('./.env', '/work/app/apps/web/.env')).toBe(false);
    expect(covered('./.env.*', '/work/app/apps/web/.env.local')).toBe(false);
    expect(covered('secrets/**', '/work/app/pkg/secrets/a.json')).toBe(true);
    expect(covered('config/secrets/**', '/work/app/pkg/config/secrets/a.json')).toBe(false);
    expect(covered('.env', '/elsewhere/.env')).toBe(false);
  });

  it('anchors a single leading slash at the settings source, so in user settings it points into ~/.claude', () => {
    expect(covered('/secrets/**', '/work/app/secrets/a.json')).toBe(true);
    expect(covered('/secrets/**', '/work/app/secrets/a.json', user)).toBe(false);
    expect(covered('/secrets/**', '/home/u/.claude/secrets/a.json', user)).toBe(true);
    expect(anchoredGlob('/secrets/**', cwd, undefined, home)).toBeUndefined();
    expect(covered('//**/.env', '/work/app/apps/.env', user)).toBe(true);
    expect(covered('~/work/**/.env', '/home/u/work/x/.env', user)).toBe(true);
    expect(covered('!.env.example', '/work/app/.env.example')).toBe(false);
  });

  it('normalizes Windows paths to /c/... as Claude Code does', () => {
    expect(deniedBy([anchoredGlob('**/.env', 'C:\\work\\app', 'C:\\work\\app', 'C:\\Users\\u')!], 'C:\\work\\app\\apps\\web\\.env')).toBe(true);
    expect(deniedBy([anchoredGlob('//c/**/.env', 'C:\\work\\app', undefined)!], 'C:\\other\\.env')).toBe(true);
    expect(deniedBy([anchoredGlob('//c/**/.env', 'C:\\work\\app', undefined)!], 'D:\\other\\.env')).toBe(false);
    expect(deniedBy([anchoredGlob('~/proj/.env', 'C:\\work\\app', undefined, 'C:\\Users\\u')!], 'C:\\Users\\u\\proj\\.env')).toBe(true);
  });
});

describe('deny rule limits message', () => {
  it('names what deny rules miss and the fix for each platform', () => {
    for (const p of ['darwin', 'linux', 'win32'] as const) {
      expect(denyRuleLimits(p)).toMatch(/environment variables.*grep -r/);
      expect(denyRuleLimits(p)).not.toMatch(/\u2014|--/);
    }
    expect(denyRuleLimits('darwin')).toMatch(/Run \/sandbox/);
    expect(denyRuleLimits('darwin')).not.toMatch(/WSL2|bubblewrap/);
    expect(denyRuleLimits('linux')).toMatch(/bubblewrap and socat/);
    expect(denyRuleLimits('win32')).toMatch(/Native Windows has no sandbox: run Claude Code in WSL2/);
  });
});

describe('Secure Workspace', () => {
  const env = { ...process.env };
  let root: string;
  const write = (p: string, v: string) => { fs.mkdirSync(path.dirname(path.join(root, p)), { recursive: true }); fs.writeFileSync(path.join(root, p), v); };
  const scanner = () => { const s = new WorkspaceSecurityScanner(); (s as any).root = root; return s; };
  const nested = path.join('apps', 'web', '.env');

  beforeEach(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tk-secure-')));
    process.env.CLAUDE_CONFIG_DIR = path.join(root, 'home', '.claude');
    write('.env', 'X=1');
    write(nested, 'X=1');
  });
  afterEach(() => { process.env = { ...env }; fs.rmSync(root, { recursive: true, force: true }); });

  it('does not count Read(./.env) as covering a nested .env, and merges rules without dropping settings', async () => {
    write('.claude/settings.json', JSON.stringify({ model: 'claude-sonnet-5', permissions: { allow: ['Bash(npm test)'], deny: ['Read(./.env)', 'Grep(**/.env)'] }, env: { FOO: 'bar' } }));
    const audit = await scanner().audit();
    expect(audit.coverage.find(c => c.file === '.env')!.claude).toBe(true);
    expect(audit.coverage.find(c => c.file === nested)!.claude).toBe(false);
    const out = JSON.parse(scanner().generateClaudeSettings());
    expect(out.model).toBe('claude-sonnet-5');
    expect(out.env).toEqual({ FOO: 'bar' });
    expect(out.permissions.allow).toEqual(['Bash(npm test)']);
    expect(out.permissions.deny).toEqual(expect.arrayContaining(['Read(./.env)', 'Read(**/.env)', 'Read(**/.env.*)']));
    expect(out.permissions.deny).not.toContain('Grep(**/.env)');
    expect(out.permissions.deny.every((r: string) => !r.includes('\\'))).toBe(true);
  });

  it('ignores single-slash user rules for project files and honors // rules', async () => {
    write('home/.claude/settings.json', JSON.stringify({ permissions: { deny: ['Read(/.env)', 'Read(/**/.env)'] } }));
    expect((await scanner().audit()).coverage.every(c => !c.claude)).toBe(true);
    write('home/.claude/settings.json', JSON.stringify({ permissions: { deny: ['Read(//**/.env)'] } }));
    expect((await scanner().audit()).coverage.every(c => c.claude)).toBe(true);
  });

  it('leaves settings that are not strict JSON unchanged', () => {
    write('.claude/settings.json', '{ // comment\n "permissions": {} }');
    expect(() => scanner().generateClaudeSettings()).toThrow(/left unchanged/);
  });

  it('adds .env* to .gitignore even when .env*.local is present, and keeps the template negation after it', () => {
    write('.gitignore', '!.env.example\n.env*.local\n*.keystore\n');
    const patch = scanner().generateGitignorePatch()!;
    expect(patch.split('\n')).toEqual(expect.arrayContaining(['.env*', '!.env.example', '*.key', '.netrc', 'secrets.yml', '*.jks']));
    expect(patch.indexOf('.env*')).toBeLessThan(patch.indexOf('!.env.example'));
    expect(patch.split('\n')).not.toContain('*.keystore');
    write('.gitignore', '.env*\n!.env.example\n*.pem\n*.key\nid_rsa*\n*.p12\n*.pfx\ncredentials.json\nservice-account*.json\n.npmrc\n.pypirc\n*.keystore\n.htpasswd\n.netrc\nsecrets.yml\nsecrets.yaml\n*.jks\ntoken.json\n');
    expect(scanner().generateGitignorePatch()).toBeNull();
  });

  it('asks git which nested secret files are ignored', async () => {
    Object.assign(process.env, { GIT_CONFIG_GLOBAL: path.join(root, 'none'), GIT_CONFIG_NOSYSTEM: '1', XDG_CONFIG_HOME: path.join(root, 'xdg') });
    execFileSync('git', ['init', '-q'], { cwd: root });
    write('.gitignore', 'apps/\n');
    const audit = await scanner().audit();
    expect(audit.coverage.find(c => c.file === nested)!.gitignored).toBe(true);
    expect(audit.coverage.find(c => c.file === '.env')!.gitignored).toBe(false);
  });
});
