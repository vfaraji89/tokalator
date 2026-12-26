import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { securityChecklist, securityChecks, type SecurityItem } from '../src/core/securityChecklist';

type Scope = 'managed' | 'user' | 'project' | 'local';
const root = '/work/app';
const paths: Record<Scope, string> = { managed: '/etc/claude-code/managed-settings.json', user: '/home/u/.claude/settings.json', project: `${root}/.claude/settings.json`, local: `${root}/.claude/settings.local.json` };
const f = (scope: Scope, json: Record<string, any>) => ({ scope, file: paths[scope], json });
const run = (platform: NodeJS.Platform, files: ReturnType<typeof f>[], extra: Partial<Parameters<typeof securityChecklist>[0]> = {}) => securityChecklist({ root, platform, files, envNames: [], exists: () => false, readFile: () => undefined, isIgnored: () => true, isTracked: () => false, ...extra });
const find = (items: SecurityItem[], title: RegExp) => items.find(i => title.test(i.title));
const all = ['darwin', 'linux', 'win32'] as const;

describe('securityChecklist', () => {
  describe.each(all)('on %s', platform => {
    test('Read deny rules must cover .env and .env.* at any depth, merged across files', () => {
      const none = find(run(platform, []), /Read deny rules cover/)!;
      expect(none).toMatchObject({ ok: false, level: 'error' });
      expect(none.detail).toContain('`Read(**/.env)` and `Read(**/.env.*)`');
      expect(find(run(platform, [f('project', { permissions: { deny: ['Read(./.env)', 'Read(./.env.*)'] } })]), /Read deny rules cover/)!.ok).toBe(false);
      expect(find(run(platform, [f('project', { permissions: { deny: ['Read(.env)'] } }), f('local', { permissions: { deny: ['Read(**/.env.*)'] } })]), /Read deny rules cover/)).toMatchObject({ ok: true, level: 'info' });
      expect(find(run(platform, [f('user', { permissions: { deny: ['Read(//**/.env)', 'Read(**/.env.*)'] } })]), /Read deny rules cover/)!.ok).toBe(true);
      expect(find(run(platform, [f('user', { permissions: { deny: ['Read(/.env)', 'Read(/.env.*)'] } })]), /Read deny rules cover/)!.ok).toBe(false);
    });

    test('a secret anywhere in .claude/settings.json is an error that names the key, never the value', () => {
      const token = 'sk-' + 'a'.repeat(30);
      const bad = find(run(platform, [f('project', { env: { API_TOKEN: token, MODE: 'dev' }, permissions: { allow: [`Bash(curl -H "Bearer ${'b'.repeat(24)}" *)`] } })]), /settings\.json/)!;
      expect(bad).toMatchObject({ ok: false, level: 'error' });
      expect(bad.detail).toContain('`env.API_TOKEN`');
      expect(bad.detail).toContain('`permissions.allow`');
      expect(bad.detail).not.toContain('MODE');
      expect(bad.detail).toMatch(/settings\.local\.json.*rotate/);
      expect(JSON.stringify(bad)).not.toContain(token);
      expect(find(run(platform, [f('project', { env: { MODE: 'dev' } })]), /settings\.json/)).toMatchObject({ ok: true, level: 'info' });
      expect(find(run(platform, [f('user', { env: { API_TOKEN: token } }), f('local', { env: { API_TOKEN: token } })]), /settings\.json/)).toBeUndefined();
    });

    test('a token literal in .mcp.json is an error and its value is never shown', () => {
      const token = 'ghp_' + 'a'.repeat(36);
      const bad = find(run(platform, [], { readFile: p => p === `${root}/.mcp.json` ? JSON.stringify({ mcpServers: { gh: { env: { GITHUB_TOKEN: token } } } }) : undefined }), /mcp\.json/)!;
      expect(bad).toMatchObject({ ok: false, level: 'error' });
      expect(bad.detail).toContain('"${GITHUB_TOKEN}"');
      expect(JSON.stringify(bad)).not.toContain(token);
      expect(find(run(platform, [], { readFile: () => JSON.stringify({ mcpServers: { gh: { env: { GITHUB_TOKEN: '${GITHUB_TOKEN}' } } } }) }), /mcp\.json/)!.ok).toBe(true);
      expect(find(run(platform, []), /mcp\.json/)).toBeUndefined();
    });

    test('.gitignore must cover .env and .env.local', () => {
      const asked: string[] = [];
      expect(find(run(platform, [], { isIgnored: rel => { asked.push(rel); return rel === '.env'; } }), /gitignore/)).toMatchObject({ ok: false, level: 'error', detail: expect.stringContaining('git rm --cached') });
      expect(asked).toEqual(['.env', '.env.local']);
      expect(find(run(platform, []), /gitignore/)!.ok).toBe(true);
      expect(find(run(platform, [], { isIgnored: rel => rel === '.env' ? true : undefined }), /gitignore/)).toBeUndefined();
      expect(find(securityChecklist({ platform, files: [], envNames: [] }), /gitignore/)).toBeUndefined();
    });

    test('a tracked .claude/settings.local.json is an error with the git rm --cached fix', () => {
      const local = (p: string) => p === `${root}/.claude/settings.local.json`;
      const asked: string[] = [];
      const bad = find(run(platform, [], { exists: local, isTracked: rel => { asked.push(rel); return true; } }), /not tracked/)!;
      expect(bad).toMatchObject({ ok: false, level: 'error' });
      expect(bad.detail).toContain('`git rm --cached .claude/settings.local.json`');
      expect(asked).toEqual(['.claude/settings.local.json']);
      expect(find(run(platform, [], { exists: local }), /not tracked/)).toMatchObject({ ok: true, level: 'info' });
      expect(find(run(platform, [], { isTracked: () => { throw new Error('not called'); } }), /not tracked/)).toBeUndefined();
    });

    test('bypassPermissions as the default mode is flagged in any scope', () => {
      expect(find(run(platform, []), /bypassPermissions/)).toBeUndefined();
      const user = find(run(platform, [f('user', { permissions: { defaultMode: 'bypassPermissions' } })]), /bypassPermissions/)!;
      expect(user).toMatchObject({ ok: false, level: 'warn' });
      expect(user.detail).toMatch(/isolated container or VM/);
      expect(user.detail).not.toMatch(/ignore it in project/);
      expect(find(run(platform, [f('project', { permissions: { defaultMode: 'bypassPermissions' } })]), /bypassPermissions/)!.detail).toMatch(/ignore it in project and local settings/);
    });

    test('an allow rule for every command is an error; runners without a subcommand are a warning', () => {
      const items = run(platform, [f('project', { permissions: { allow: ['Bash', 'Bash(*)', 'Bash(**)', 'Bash(git *)', 'Bash(npx:*)', 'Bash(docker exec *)', 'Bash(* --version)', 'Bash(git log *)', 'Bash(npm run test *)'] } })]);
      const any = find(items, /every command/)!;
      expect(any).toMatchObject({ ok: false, level: 'error' });
      expect(any.detail).toContain('`Bash`, `Bash(*)`, `Bash(**)`');
      expect(any.detail).not.toMatch(/git|npx|docker/);
      const wide = find(items, /subcommand/)!;
      expect(wide).toMatchObject({ ok: false, level: 'warn' });
      for (const r of ['`Bash(git *)`', '`Bash(npx:*)`', '`Bash(docker exec *)`', '`Bash(* --version)`']) expect(wide.detail).toContain(r);
      expect(wide.detail).not.toContain('`Bash`,');
      expect(wide.detail).not.toContain('Bash(**)');
      expect(wide.detail.split(' run without asking')[0]).not.toMatch(/git log|npm run/);
      expect(wide.detail).toContain('`Bash(git log *)`');
      const narrow = run(platform, [f('project', { permissions: { allow: ['Bash(npm run test *)'] } })]);
      expect(find(narrow, /every command|subcommand/)).toBeUndefined();
    });

    test('.claudeignore is flagged only when it exists', () => {
      expect(find(run(platform, []), /claudeignore/)).toBeUndefined();
      expect(find(run(platform, [], { exists: p => p === `${root}/.claudeignore` }), /claudeignore/)).toMatchObject({ ok: false, level: 'warn', detail: expect.stringContaining('Move its entries into `Read(...)` rules') });
    });

    test('single-slash path rules in user settings point into ~/.claude', () => {
      const user = find(run(platform, [f('user', { permissions: { deny: ['Read(/secrets/**)', 'Read(//secrets/**)', 'Read(~/secrets/**)'] } })]), /User path rules/)!;
      expect(user).toMatchObject({ ok: false, level: 'warn' });
      expect(user.detail).toContain('`Read(/secrets/**)`');
      expect(user.detail).not.toContain('//secrets');
      expect(find(run(platform, [f('project', { permissions: { deny: ['Read(/secrets/**)'] } })]), /User path rules/)).toBeUndefined();
    });

    test('enableAllProjectMcpServers is flagged', () => {
      expect(find(run(platform, [f('local', { enableAllProjectMcpServers: true })]), /MCP servers need approval/)).toMatchObject({ ok: false, level: 'warn', detail: expect.stringContaining('enabledMcpjsonServers') });
      expect(find(run(platform, [f('local', { enableAllProjectMcpServers: false })]), /MCP servers need approval/)).toBeUndefined();
    });

    test('all Unix sockets or docker.sock give host access', () => {
      expect(find(run(platform, [f('project', { sandbox: { network: { allowAllUnixSockets: true } } })]), /host sockets/)).toMatchObject({ ok: false, level: 'warn' });
      expect(find(run(platform, [f('project', { sandbox: { network: { allowUnixSockets: ['/var/run/docker.sock'] } } })]), /host sockets/)!.detail).toContain('docker.sock');
      expect(find(run(platform, [f('project', { sandbox: { network: { allowUnixSockets: ['~/.ssh/agent-socket'] } } })]), /host sockets/)).toBeUndefined();
    });

    test('only critical items are reported', () => {
      const items = run(platform, [f('user', { permissions: { deny: ['Read(**/.env)', 'Read(**/.env.*)'], additionalDirectories: ['\\\\fileserver\\share'] }, sandbox: { enabled: true, enableWeakerNestedSandbox: true, allowAppleEvents: true, filesystem: { allowWrite: ['~/.bashrc'] } } })]);
      for (const i of items) expect(i.title).not.toMatch(/Edit deny|git add|unsandboxed fallback|not weakened|allowWrite|network paths/);
      for (const i of items) expect(i.detail).not.toMatch(/NotebookEdit|failIfUnavailable|allowUnsandboxedCommands|WebDAV/);
    });

    test('prose outside code spans has no em dashes or double hyphens', () => {
      const items = run(platform, [f('user', { permissions: { defaultMode: 'bypassPermissions', allow: ['Bash', 'Bash(git *)'], deny: ['Read(/x)'] }, enableAllProjectMcpServers: true, sandbox: { network: { allowAllUnixSockets: true } } }), f('project', { env: { K: 'sk-' + 'x'.repeat(30) } })], { envNames: ['NPM_TOKEN'], exists: () => true, isIgnored: () => false, isTracked: () => true, readFile: () => 'sk-' + 'x'.repeat(30) });
      expect(items).toHaveLength(14);
      for (const i of items) expect(`${i.title} ${i.detail}`.replace(/`[^`]*`/g, '')).not.toMatch(/—|--/);
    });
  });

  test('sandbox: macOS and Linux warn when it is off and suggest /sandbox, honoring precedence', () => {
    for (const platform of ['darwin', 'linux'] as const) {
      const off = find(run(platform, []), /^Sandbox is on/)!;
      expect(off).toMatchObject({ ok: false, level: 'warn' });
      expect(off.detail).toContain('`/sandbox`');
      expect(find(run(platform, [f('user', { sandbox: { enabled: true } })]), /^Sandbox is on/)).toMatchObject({ ok: true, level: 'info' });
      expect(find(run(platform, [f('user', { sandbox: { enabled: true } }), f('local', { sandbox: { enabled: false } })]), /^Sandbox is on/)!.ok).toBe(false);
    }
    expect(find(run('darwin', []), /^Sandbox is on/)!.detail).not.toMatch(/bubblewrap/);
    expect(find(run('linux', []), /^Sandbox is on/)!.detail).toMatch(/bubblewrap.*socat/);
  });

  test('sandbox: native Windows has none and should use WSL2', () => {
    for (const files of [[], [f('user', { sandbox: { enabled: true, failIfUnavailable: true } })]]) {
      const win = find(run('win32', files), /^Sandbox is on/)!;
      expect(win).toMatchObject({ ok: false, level: 'info' });
      expect(win.detail).toMatch(/Native Windows has no sandbox.*WSL2/);
      expect(win.detail).not.toMatch(/exits at startup|bubblewrap/);
    }
  });

  test('secret environment variables: names only, deny or user mask hides them', () => {
    process.env.TK_TEST_API_KEY = 'sk-' + 'v'.repeat(30);
    const envNames = ['ANTHROPIC_API_KEY', 'TK_TEST_API_KEY', 'MY_SERVICE_TOKEN', 'PATH', 'HOME', 'TOKEN_URL'];
    for (const platform of ['darwin', 'linux'] as const) {
      const unix = find(run(platform, [], { envNames }), /environment variables/)!;
      expect(unix).toMatchObject({ ok: false, level: 'warn' });
      for (const n of ['ANTHROPIC_API_KEY', 'TK_TEST_API_KEY', 'MY_SERVICE_TOKEN']) expect(unix.detail).toContain(n);
      for (const n of ['`PATH`', '`HOME`', 'TOKEN_URL', process.env.TK_TEST_API_KEY]) expect(unix.detail).not.toContain(n);
      expect(unix.detail).toContain('{ "name": "ANTHROPIC_API_KEY", "mode": "deny" }');
      expect(unix.detail).toMatch(/turn on the sandbox too/);
    }
    const envVars = [{ name: 'ANTHROPIC_API_KEY', mode: 'deny' }, { name: 'TK_TEST_API_KEY', mode: 'deny' }];
    expect(find(run('darwin', [f('project', { sandbox: { enabled: true, credentials: { envVars: [...envVars, { name: 'MY_SERVICE_TOKEN', mode: 'mask' }] } } })], { envNames }), /environment variables/)!.detail).toMatch(/`MY_SERVICE_TOKEN` is set/);
    expect(find(run('darwin', [f('project', { sandbox: { enabled: true, credentials: { envVars } } }), f('user', { sandbox: { credentials: { envVars: [{ name: 'MY_SERVICE_TOKEN', mode: 'mask' }] } } })], { envNames }), /environment variables/)).toMatchObject({ ok: true, level: 'info' });
    const win = find(run('win32', [], { envNames }), /environment variables/)!;
    expect(win).toMatchObject({ ok: false, level: 'warn' });
    expect(win.detail).toMatch(/Native Windows has no sandbox, so set `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1`/);
    expect(win.detail).not.toMatch(/turn on the sandbox/);
    expect(find(run('win32', [f('user', { sandbox: { credentials: { envVars: [{ name: 'NPM_TOKEN', mode: 'deny' }, { name: 'GITHUB_TOKEN', mode: 'deny' }] } } })], { envNames: ['NPM_TOKEN', 'GITHUB_TOKEN'] }), /environment variables/)!.ok).toBe(false);
    for (const platform of all) {
      expect(find(run(platform, [f('user', { sandbox: { enabled: true } })], { envNames: ['NPM_TOKEN', 'CLAUDE_CODE_SUBPROCESS_ENV_SCRUB'] }), /environment variables/)).toMatchObject({ ok: true, level: 'info', detail: expect.stringContaining('stripped by `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB`') });
      const kept = find(run(platform, [], { envNames: ['NPM_TOKEN', 'GITHUB_TOKEN', 'CLAUDE_CODE_SUBPROCESS_ENV_SCRUB'] }), /environment variables/)!;
      expect(kept.ok).toBe(false);
      expect(kept.detail).toMatch(/^`GITHUB_TOKEN` is set/);
      expect(kept.detail).not.toContain('CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1');
    }
    expect(find(run('darwin', [], { envNames: ['PATH'] }), /environment variables/)).toBeUndefined();
    delete process.env.TK_TEST_API_KEY;
  });
});

describe('securityChecks', () => {
  const env = { ...process.env };
  let dir: string;
  beforeEach(() => {
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tk-checks-')));
    process.env.CLAUDE_CONFIG_DIR = path.join(dir, 'home', '.claude');
  });
  afterEach(() => { process.env = { ...env }; fs.rmSync(dir, { recursive: true, force: true }); });

  test('reads the settings files and asks git about the workspace', async () => {
    const root = path.join(dir, 'app');
    fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(root, '.claude', 'settings.json'), JSON.stringify({ permissions: { deny: ['Read(**/.env)', 'Read(**/.env.*)'] } }));
    fs.writeFileSync(path.join(root, '.claude', 'settings.local.json'), '{}');
    fs.writeFileSync(path.join(root, '.gitignore'), '.env*\n');
    execFileSync('git', ['init', '-q'], { cwd: root });
    execFileSync('git', ['add', '-f', '.claude/settings.local.json'], { cwd: root });
    const items = await securityChecks(root, 'darwin');
    expect(find(items, /Read deny rules cover/)!.ok).toBe(true);
    expect(find(items, /gitignore/)!.ok).toBe(true);
    expect(find(items, /not tracked/)).toMatchObject({ ok: false, level: 'error' });
    execFileSync('git', ['rm', '-q', '--cached', '.claude/settings.local.json'], { cwd: root });
    expect(find(await securityChecks(root, 'darwin'), /not tracked/)!.ok).toBe(true);
  });

  test('git runs off the calling thread', async () => {
    const root = path.join(dir, 'app');
    fs.mkdirSync(root, { recursive: true });
    execFileSync('git', ['init', '-q'], { cwd: root });
    let ticked = false;
    setImmediate(() => { ticked = true; });
    const pending = securityChecks(root, 'darwin');
    expect(ticked).toBe(false);
    await pending;
    expect(ticked).toBe(true);
  });

  test('a project file that is not strict JSON is checked for secrets on its raw text', async () => {
    const root = path.join(dir, 'app');
    const token = 'sk-' + 'x'.repeat(30);
    fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(root, '.claude', 'settings.json'), '{ // team\n "env": { "K": "' + token + '" }, }');
    const bad = find(await securityChecks(root, 'linux'), /settings\.json/)!;
    expect(bad).toMatchObject({ ok: false, level: 'error' });
    expect(JSON.stringify(bad)).not.toContain(token);
    fs.writeFileSync(path.join(root, '.claude', 'settings.json'), '{ "env": { "K": "dev" }, }');
    expect(find(await securityChecks(root, 'linux'), /settings\.json/)!.ok).toBe(true);
  });

  test('the .gitignore item is skipped when git cannot answer, such as outside a repository', async () => {
    const root = path.join(dir, 'app');
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(path.join(root, '.gitignore'), '.env*\n');
    expect(find(await securityChecks(root, 'darwin'), /gitignore/)).toBeUndefined();
  });
});
