import { execFile } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { SECRET, hookFiles } from './claudeHooks';
import { anchoredGlob, deniedBy } from './secretFiles';

export interface SecurityItem { ok: boolean; level: 'error' | 'warn' | 'info'; title: string; detail: string }
type Scope = 'managed' | 'user' | 'project' | 'local';
type SettingsInput = { scope: Scope; file: string; json: Record<string, any> | null };

const SECRET_ENV = ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GITHUB_TOKEN', 'GH_TOKEN', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN', 'NPM_TOKEN'];
const SCRUB_KEEPS = ['GITHUB_TOKEN', 'GH_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN'];
const RUNNERS = ['git', 'npx', 'bunx', 'pnpm dlx', 'uvx', 'docker exec', 'direnv exec', 'devbox run', 'mise exec', 'sh', 'bash', 'zsh', 'node', 'python', 'python3'];
const PRECEDENCE: Scope[] = ['managed', 'local', 'project', 'user'];
const ENV_SAMPLES = ['.env', 'apps/web/.env'];
const VARIANT_SAMPLES = ['.env.local', 'apps/web/.env.production'];
const LOCAL = '.claude/settings.local.json';

const list = (v: unknown): any[] => Array.isArray(v) ? v : [];
const rules = (f: SettingsInput, kind: 'allow' | 'ask' | 'deny'): string[] => list(f.json?.permissions?.[kind]).filter((r): r is string => typeof r === 'string').map(r => r.trim());
const code = (s: string) => '`' + s.replace(/`/g, "'") + '`';
const names = (xs: string[]) => xs.slice(0, 5).map(code).join(', ') + (xs.length > 5 ? ` and ${xs.length - 5} more` : '');
const commandSpec = (rule: string) => { const m = /^(?:Bash|PowerShell)(?:\((.*)\))?$/.exec(rule); if (!m) return undefined; const s = (m[1] ?? '*').replace(/:\*$/, ' *').trim(); return /^\*+$/.test(s) ? '*' : s; };
const runner = (s: string) => s.startsWith('*') || RUNNERS.some(r => s === `${r} *` || s === `${r}*`);
const strings = (v: unknown, key = ''): [string, string][] => typeof v === 'string' ? [[key, v]] : v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => strings(x, Array.isArray(v) ? key : key ? `${key}.${k}` : k)) : [];
const git = (root: string, args: string[]): Promise<boolean | undefined> => new Promise(resolve => {
  execFile('git', args, { cwd: root, timeout: 5000 }, (err: any) => resolve(!err ? true : err.code === 1 ? false : undefined));
});

/** Critical security checks for Claude Code that can be verified from settings files, the workspace and environment variable names. Never shows a value. */
export function securityChecklist(input: { root?: string; platform: NodeJS.Platform; files: SettingsInput[]; envNames: string[]; exists?: (p: string) => boolean; readFile?: (p: string) => string | undefined; isIgnored?: (rel: string) => boolean | undefined; isTracked?: (rel: string) => boolean | undefined }): SecurityItem[] {
  const { root, platform, files } = input;
  const exists = input.exists ?? fs.existsSync;
  const readFile = input.readFile ?? ((p: string) => { try { return fs.readFileSync(p, 'utf8'); } catch { return undefined; } });
  const isIgnored = input.isIgnored ?? (() => undefined);
  const isTracked = input.isTracked ?? (() => undefined);
  const items: SecurityItem[] = [];
  const add = (ok: boolean, level: SecurityItem['level'], title: string, detail: string) => items.push({ ok, level: ok ? 'info' : level, title, detail });
  const effective = (...key: string[]): unknown => { for (const s of PRECEDENCE) for (const f of files.filter(x => x.scope === s)) { const v = key.reduce<any>((o, k) => o?.[k], f.json); if (v !== undefined) return v; } return undefined; };
  const cwd = root ?? os.homedir();
  const denyGlobs = (tool: string) => files.flatMap(f => rules(f, 'deny').flatMap(r => { const m = new RegExp(`^${tool}\\((.+)\\)$`).exec(r); return m ? anchoredGlob(m[1], cwd, f.scope === 'user' ? path.dirname(f.file) : f.scope === 'managed' ? undefined : cwd) ?? [] : []; }));
  const covers = (globs: string[], samples: string[]) => samples.every(s => deniedBy(globs, path.join(cwd, s)));
  const sandboxOn = effective('sandbox', 'enabled') === true;

  const read = denyGlobs('Read');
  const envOk = covers(read, ENV_SAMPLES), variantsOk = covers(read, VARIANT_SAMPLES);
  const missing = [envOk ? '' : 'Read(**/.env)', variantsOk ? '' : 'Read(**/.env.*)'].filter(Boolean);
  add(!missing.length, 'error', 'Read deny rules cover `.env` and `.env.*`', missing.length ? `Add ${missing.map(code).join(' and ')} to \`permissions.deny\` in \`.claude/settings.json\`, or run **Tokalator: Secure Workspace**. A bare name such as \`Read(.env)\` matches at any depth; \`Read(./.env)\` matches only the top folder. Deny rules apply before workspace trust and win over allow rules in every scope.` : 'Claude Code blocks its file tools and Bash commands that name these files, at any depth.');

  const projectFile = files.find(f => f.scope === 'project');
  const project = projectFile?.json;
  if (project) {
    const keys = [...new Set(strings(project).filter(([, s]) => SECRET.test(s)).map(([k]) => k))];
    add(!keys.length, 'error', 'No secrets in `.claude/settings.json`', keys.length ? `${names(keys)} ${keys.length === 1 ? 'looks' : 'look'} like a secret, and this file is committed with the repository. Move ${keys.length === 1 ? 'it' : 'them'} to \`.claude/settings.local.json\` or the shell environment, and rotate ${keys.length === 1 ? 'it' : 'them'}.` : 'No secret-looking values, `env` included.');
  } else if (projectFile) {
    const raw = readFile(projectFile.file);
    if (raw !== undefined) add(!SECRET.test(raw), 'error', 'No secrets in `.claude/settings.json`', SECRET.test(raw) ? '`.claude/settings.json` contains what looks like a secret, and this file is committed with the repository. Move it to `.claude/settings.local.json` or the shell environment, and rotate it.' : 'No secret-looking values, `env` included.');
  }

  const mcp = root ? readFile(path.join(root, '.mcp.json')) : undefined;
  if (mcp !== undefined) add(!SECRET.test(mcp), 'error', 'No secrets in `.mcp.json`', SECRET.test(mcp) ? '`.mcp.json` contains what looks like a token. Replace it with environment variable expansion such as `"${GITHUB_TOKEN}"` and rotate the token, since the file is usually committed.' : 'No token-like values. Keep using `${VAR}` expansion for credentials.');

  const ignored = root ? [isIgnored('.env'), isIgnored('.env.local')] : [undefined];
  if (!ignored.includes(undefined)) {
    const ok = ignored.every(Boolean);
    add(ok, 'error', '`.gitignore` covers `.env` files', ok ? 'git ignores `.env` and `.env.local`, so `git add -A` leaves them out.' : 'Add `.env*` to `.gitignore`, and `!.env.example` if you commit a template. If a `.env` file is already tracked, run `git rm --cached` on it and rotate every key it held.');
  }

  if (root && exists(path.join(root, LOCAL))) {
    const tracked = isTracked(LOCAL);
    add(!tracked, 'error', '`.claude/settings.local.json` is not tracked by git', tracked ? `git tracks it, so your personal settings reach everyone who clones the repository. Run \`git rm --cached ${LOCAL}\` and add it to \`.gitignore\`.` : 'git does not track it, so it stays personal.');
  }

  const bypass = files.filter(f => f.json?.permissions?.defaultMode === 'bypassPermissions').map(f => f.scope);
  if (bypass.length) add(false, 'warn', '`bypassPermissions` is not the default mode', `Set in ${bypass.join(', ')} settings. It skips permission prompts, including writes to \`.git\` and \`.claude\`, so use it only in an isolated container or VM.${bypass.some(s => s === 'project' || s === 'local') ? ' Claude Code 2.1.257 and later ignore it in project and local settings.' : ''} To lock it out, set \`permissions.disableBypassPermissionsMode\` to \`"disable"\`.`);

  const allow = [...new Set(files.flatMap(f => rules(f, 'allow')))];
  const any = allow.filter(r => commandSpec(r) === '*');
  if (any.length) add(false, 'error', 'No allow rule runs every command', `${names(any)} in \`permissions.allow\` ${any.length === 1 ? 'lets' : 'let'} Claude run any command without asking. Remove ${any.length === 1 ? 'it' : 'them'} and allow commands by name and subcommand, such as \`Bash(npm run test *)\`.`);
  const wide = allow.filter(r => { const s = commandSpec(r); return s !== undefined && s !== '*' && runner(s); });
  if (wide.length) add(false, 'warn', 'Allow rules name the subcommand', `${names(wide)} ${wide.length === 1 ? 'runs' : 'run'} without asking. \`git -c\` can run any program, and runners such as \`npx\` or \`docker exec\` run whatever follows them. Put the subcommand in the rule, such as \`Bash(git log *)\` or \`Bash(npm run test *)\`.`);

  const secrets = [...new Set(input.envNames.filter(n => SECRET_ENV.includes(n) || /_(TOKEN|SECRET|API_KEY)$/.test(n)))].sort();
  if (secrets.length) {
    const scrub = input.envNames.includes('CLAUDE_CODE_SUBPROCESS_ENV_SCRUB');
    const hidden = new Set(platform === 'win32' ? [] : files.flatMap(f => list(f.json?.sandbox?.credentials?.envVars).filter(e => e?.mode === 'deny' || (e?.mode === 'mask' && (f.scope === 'user' || f.scope === 'managed'))).map(e => e.name)));
    const open = secrets.filter(n => !hidden.has(n) && (!scrub || SCRUB_KEEPS.includes(n)));
    const how = platform === 'win32' ? (scrub ? 'Native Windows has no sandbox, and `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB` keeps GitHub tokens, so run Claude Code in WSL2 and list them under `sandbox.credentials.envVars`.' : 'Native Windows has no sandbox, so set `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1` to strip credentials from every subprocess (it keeps `GITHUB_TOKEN` and `GH_TOKEN`), or run Claude Code in WSL2.') : `List each under \`sandbox.credentials.envVars\`, such as \`{ "name": "${open[0] ?? secrets[0]}", "mode": "deny" }\`${scrub ? ', since `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB` keeps GitHub tokens.' : ', or set `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1` to strip credentials from every subprocess.'}`;
    const needsSandbox = platform !== 'win32' && !sandboxOn && secrets.some(n => hidden.has(n) || open.includes(n)) ? ' These entries apply only to sandboxed commands, so turn on the sandbox too.' : '';
    add(!open.length, 'warn', 'Secret environment variables are hidden from Bash', open.length ? `${names(open)} ${open.length === 1 ? 'is' : 'are'} set, and any Bash command can print ${open.length === 1 ? 'it' : 'them'} with \`env\` or \`printenv\`; deny rules do not apply to variables. ${how}${needsSandbox}` : `${names(secrets)} ${secrets.length === 1 ? 'is' : 'are'} ${[secrets.some(n => hidden.has(n)) ? 'listed under `sandbox.credentials.envVars`' : '', scrub ? 'stripped by `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB`' : ''].filter(Boolean).join(' or ')}.${needsSandbox}`);
  }

  if (platform === 'win32') add(false, 'info', 'Sandbox is on', 'Native Windows has no sandbox, so Bash and PowerShell commands run unsandboxed and inherit every environment variable. Run Claude Code in WSL2 to use `/sandbox`.');
  else if (!sandboxOn) add(false, 'warn', 'Sandbox is on', `It is off. Deny rules do not stop commands that read files without naming them, such as \`grep -r\` or a script. Run \`/sandbox\` in Claude Code to restrict Bash file and network access at the OS level.${platform === 'linux' ? ' On Linux and WSL2, install `bubblewrap` and `socat` first.' : ''}`);
  else add(true, 'info', 'Sandbox is on', 'Bash commands and their child processes run inside the OS sandbox. Hooks, MCP servers and helper commands still run outside it.');

  if (root && exists(path.join(root, '.claudeignore'))) add(false, 'warn', 'No `.claudeignore`', 'Claude Code ignores `.claudeignore`. Move its entries into `Read(...)` rules in `permissions.deny`.');

  const anchored = files.filter(f => f.scope === 'user').flatMap(f => [...rules(f, 'allow'), ...rules(f, 'ask'), ...rules(f, 'deny')]).filter(r => /^(Read|Edit)\(\/(?!\/)/.test(r));
  if (anchored.length) add(false, 'warn', 'User path rules use `//` or `~/`', `${names(anchored)} in user settings ${anchored.length === 1 ? 'anchors' : 'anchor'} at \`~/.claude/\`, not at your project. Use \`//\` for an absolute path or \`~/\` for your home folder.`);

  const mcpAll = files.filter(f => f.json?.enableAllProjectMcpServers === true).map(f => f.scope);
  if (mcpAll.length) add(false, 'warn', 'Project MCP servers need approval', `\`enableAllProjectMcpServers\` is true in ${mcpAll.join(', ')} settings, so every server in a project \`.mcp.json\` connects without asking, including servers a cloned repository adds. MCP servers run outside the sandbox with your access. Approve servers by name with \`enabledMcpjsonServers\` instead.`);

  const allSockets = files.some(f => f.json?.sandbox?.network?.allowAllUnixSockets === true);
  const docker = files.some(f => list(f.json?.sandbox?.network?.allowUnixSockets).some(s => typeof s === 'string' && /docker\.sock$/.test(s)));
  if (allSockets || docker) add(false, 'warn', 'Sandbox cannot reach host sockets', `${allSockets ? '`sandbox.network.allowAllUnixSockets` opens every Unix socket to sandboxed commands. ' : ''}Access to \`docker.sock\` gives a sandboxed command control of the Docker daemon, and through it the host. Allow only the sockets a tool needs.`);
  return items;
}

/** The critical checks for a workspace folder, from the settings files on disk and the names of the current environment variables. */
export async function securityChecks(root: string | undefined, platform: NodeJS.Platform = process.platform): Promise<SecurityItem[]> {
  const files = hookFiles(root).map(({ scope, file }) => { try { return { scope, file, json: JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch { return { scope, file, json: null }; } });
  const answers = new Map<string, boolean | undefined>();
  if (root) {
    const [env, envLocal, tracked] = await Promise.all([
      git(root, ['check-ignore', '-q', '.env']),
      git(root, ['check-ignore', '-q', '.env.local']),
      fs.existsSync(path.join(root, LOCAL)) ? git(root, ['ls-files', '--error-unmatch', LOCAL]) : Promise.resolve(undefined),
    ]);
    answers.set('ignored:.env', env).set('ignored:.env.local', envLocal).set(`tracked:${LOCAL}`, tracked);
  }
  return securityChecklist({
    root, platform, files, envNames: Object.keys(process.env),
    isIgnored: rel => answers.get(`ignored:${rel}`),
    isTracked: rel => answers.get(`tracked:${rel}`),
  });
}
