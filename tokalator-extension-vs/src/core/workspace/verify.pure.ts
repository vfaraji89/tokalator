import * as path from 'path';

export interface VerifyFacts { packages: { dir: string; name: string; scripts: string[] }[]; makeTargets: string[]; exists: (rel: string) => boolean }
export interface CheckItem { text: string; ok: boolean; why?: string }
export interface Verification { file: string; exists: boolean; tokens: number; budget: number; commands: CheckItem[]; paths: CheckItem[]; pass: boolean; fixes: string[] }

export const BUDGETS = { instructions: 2_000, skill: 1_000, siteMap: 3_000, glossary: 2_000, handoff: 1_500 };

export function budgetFor(file: string): number {
  const base = path.posix.basename(file);
  if (base === 'SKILL.md') return BUDGETS.skill;
  if (base === 'SITE-MAP.md') return BUDGETS.siteMap;
  if (base === 'GLOSSARY.md') return BUDGETS.glossary;
  if (base === 'HANDOFF.md') return BUDGETS.handoff;
  return BUDGETS.instructions;
}

const PMS = new Set(['npm', 'pnpm', 'yarn', 'bun']);
const PM_BUILTINS = new Set(['install', 'i', 'add', 'remove', 'rm', 'uninstall', 'update', 'up', 'upgrade', 'exec', 'dlx', 'x', 'ci', 'init', 'create', 'link', 'unlink', 'publish', 'pack', 'audit', 'outdated', 'why', 'list', 'ls', 'config', 'store', 'patch', 'approve-builds', 'import', 'rebuild', 'prune', 'dedupe', 'fetch', 'info', 'view', 'version', 'login', 'logout', 'whoami', 'help', 'env', 'setup', 'self-update', 'cache', 'set', 'pm', 'workspaces']);
const NPM_SHORT = new Set(['test', 't', 'start', 'stop', 'restart']);
const SHELL_FENCE = /^```(?:bash|sh|shell|zsh|console|powershell|ps1|cmd)?\s*$/;
const FILE_EXT = /\.(md|mdc|json|jsonc|ts|tsx|mts|cts|js|jsx|mjs|cjs|py|go|rs|toml|ya?ml|sh|txt|css|scss|html|sql|prisma|lock|xml|ini|cfg|gradle|kt|java|rb|php|cs|swift|dart)$/;

/** Commands from inline code and shell code blocks that start with a package manager or a build tool. */
export function extractCommands(md: string): string[] {
  const out: string[] = [];
  let fence: boolean | null = null;
  for (const line of md.split('\n')) {
    const t = line.trim();
    if (t.startsWith('```')) { fence = fence === null ? SHELL_FENCE.test(t) : null; continue; }
    if (fence === true) { const cmd = t.replace(/^\$\s+/, '').replace(/\s+#.*$/, ''); if (cmd) out.push(cmd); continue; }
    if (fence === false) continue;
    for (const m of line.matchAll(/`([^`\n]+)`/g)) out.push(m[1].trim());
  }
  return [...new Set(out.filter(c => /^(?:[A-Z_]+=\S+\s+)*(cd|npm|pnpm|yarn|bun|make|go|cargo)\s/.test(c)))];
}

function packageAt(f: VerifyFacts, dir: string) { return f.packages.find(p => p.dir === dir); }

function checkPm(tokens: string[], dir: string, f: VerifyFacts): Omit<CheckItem, 'text'> | null {
  const pm = tokens[0];
  let i = 1, target: { dir: string; name: string; scripts: string[] }[] | undefined;
  while (i < tokens.length && tokens[i].startsWith('-')) {
    const flag = tokens[i];
    if (['--filter', '-F', '--workspace', '-w'].includes(flag)) {
      const sel = tokens[i + 1] ?? '';
      target = f.packages.filter(p => p.name === sel || p.dir === sel.replace(/^\.\//, '').replace(/\/$/, '') || (sel.endsWith('*') && p.name.startsWith(sel.slice(0, -1))));
      if (!target.length) return { ok: false, why: `no package matches ${sel}` };
      i += 2;
    } else if (['-C', '--dir', '--prefix', '--cwd'].includes(flag)) {
      dir = path.posix.normalize(path.posix.join(dir, tokens[i + 1] ?? '.'));
      i += 2;
    } else if (['-r', '--recursive', '-ws', '--workspaces'].includes(flag)) {
      target = f.packages;
      i += 1;
    } else {
      i += 1;
    }
  }
  let sub = tokens[i];
  if (!sub) return null;
  if (pm === 'yarn' && sub === 'workspace') {
    target = f.packages.filter(p => p.name === tokens[i + 1]);
    if (!target.length) return { ok: false, why: `no workspace named ${tokens[i + 1]}` };
    i += 2;
    sub = tokens[i];
    if (!sub) return null;
  }
  let script = sub;
  if (sub === 'run' || sub === 'run-script') script = tokens[i + 1] ?? '';
  else if (PM_BUILTINS.has(sub)) return null;
  else if (pm === 'npm' && !NPM_SHORT.has(sub)) return { ok: false, why: `npm runs "${sub}" only as \`npm run ${sub}\`` };
  if (!script || script.startsWith('-')) return null;
  if (script === 't') script = 'test';
  const pkgs = target ?? [packageAt(f, dir)].filter((p): p is NonNullable<typeof p> => !!p);
  if (!pkgs.length) return { ok: false, why: `no package.json in ${dir === '.' ? 'the repository root' : dir}` };
  return pkgs.some(p => p.scripts.includes(script)) ? { ok: true } : { ok: false, why: `no "${script}" script in ${pkgs.length === 1 ? (pkgs[0].dir === '.' ? '' : pkgs[0].dir + '/') + 'package.json' : 'any package'}` };
}

/** Checks one command line against package scripts, Makefile targets and build manifests. Null when it cannot be checked from files. */
export function checkCommand(cmd: string, f: VerifyFacts, base = '.'): CheckItem | null {
  let dir = base;
  let checked: Omit<CheckItem, 'text'> | null = null;
  for (const segment of cmd.split(/\s*(?:&&|\|\||;)\s*/)) {
    const tokens = segment.trim().split(/\s+/).filter(t => !/^[A-Z_][A-Z0-9_]*=/.test(t));
    if (!tokens.length) continue;
    const [bin, arg] = tokens;
    let r: Omit<CheckItem, 'text'> | null = null;
    if (bin === 'cd' && arg) {
      dir = path.posix.normalize(path.posix.join(dir, arg));
      r = f.exists(dir) ? null : { ok: false, why: `folder ${dir} does not exist` };
    } else if (PMS.has(bin)) {
      r = checkPm(tokens, dir, f);
    } else if (bin === 'make') {
      const target = tokens.slice(1).find(t => !t.startsWith('-') && !t.includes('='));
      r = dir !== '.' || !target ? null : f.makeTargets.includes(target) ? { ok: true } : { ok: false, why: `no "${target}" target in Makefile` };
    } else if (bin === 'go' || bin === 'cargo') {
      const manifest = path.posix.join(dir, bin === 'go' ? 'go.mod' : 'Cargo.toml');
      r = f.exists(manifest) ? { ok: true } : { ok: false, why: `no ${manifest}` };
    }
    if (r && !r.ok) return { text: cmd, ...r };
    if (r) checked = r;
  }
  return checked ? { text: cmd, ...checked } : null;
}

/** Relative paths an instruction file names: inline code with a file extension or a trailing slash, link targets, and @imports. */
export function extractPaths(md: string): string[] {
  const out: string[] = [];
  const text = md.replace(/^```[\s\S]*?^```/gm, '');
  const looksLike = (s: string) => !/[\s*?<>{}$|`'"]|^[a-z]+:|^-|^~|^#/.test(s) && (/^\.\.?\//.test(s) || s.endsWith('/') ? s.length > 2 : FILE_EXT.test(s)) && /^[\w./()[\]+@-]+$/.test(s);
  const clean = (s: string) => s.replace(/#.*$/, '').replace(/:\d+(:\d+)?$/, '').replace(/^\.\//, '');
  for (const m of text.matchAll(/`([^`\n]+)`/g)) if (!m[1].startsWith('@') && looksLike(clean(m[1]))) out.push(clean(m[1]));
  for (const m of text.matchAll(/\]\(([^)\s]+)\)/g)) if (!/^(https?|mailto):|^#/.test(m[1]) && looksLike(clean(m[1]))) out.push(clean(decodeURIComponent(m[1])));
  for (const m of text.matchAll(/(?:^|\s)@((?:\.{1,2}\/)?[\w.\-/]+\.[A-Za-z]+)\b/gm)) out.push(clean(m[1]));
  return [...new Set(out.filter(Boolean))];
}

export function verifyText(file: string, text: string | undefined, f: VerifyFacts, count: (t: string) => number, budget = budgetFor(file)): Verification {
  if (text === undefined) return { file, exists: false, tokens: 0, budget, commands: [], paths: [], pass: false, fixes: [`${file} was not written`] };
  const fileDir = path.posix.dirname(file);
  let base = fileDir;
  while (base !== '.' && !packageAt(f, base)) base = path.posix.dirname(base);
  const tokens = count(text);
  const commands = extractCommands(text).map(c => checkCommand(c, f, base)).filter((c): c is CheckItem => !!c);
  const paths = extractPaths(text).map(p => ({ text: p, ok: [fileDir, base, '.'].some(d => f.exists(path.posix.normalize(path.posix.join(d, p)))) }));
  const fixes = [
    ...(tokens > budget ? [`${tokens.toLocaleString('en-US')} tokens, over the ${budget.toLocaleString('en-US')} budget`] : []),
    ...commands.filter(c => !c.ok).map(c => `\`${c.text}\`: ${c.why}`),
    ...paths.filter(p => !p.ok).map(p => `\`${p.text}\` does not exist`),
  ];
  return { file, exists: true, tokens, budget, commands, paths, pass: fixes.length === 0, fixes };
}
