import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { scanAgentMemory } from '../agentMemory';
import { hookFiles } from '../claudeHooks';
import { claudeProjectsDir, encodeProjectDir } from '../claudePaths';
import { codeMapFacts, renderModuleFacts } from '../codeMaps';
import { anchoredGlob, claudeReadDenyGlobs, deniedBy, matchesAny } from '../secretFiles';
import { TokenizerService } from '../tokenizerService';
import { BINARY, LARGE_FILE_TOKENS, classify, contextIgnoreResult, mergeDenyRules, mergeSearchExclude, preselected, type ContextIgnoreResult, type Coverage, type FileSize } from './contextIgnore.pure';
import { TARGET_LABELS, availableTargets, deliveryPlan, findOnPath, type AgentTarget, type DeliveryPlan, type Installed } from './delivery.pure';
import { diagnoseInstructions, doctorMarkdown, fixList, type DoctorFile, type DoctorResult } from './doctor.pure';
import { gatherFacts, listFiles } from './facts';
import { parseJsonc, type WorkspaceFacts } from './facts.pure';
import { HANDOFF_FILE, handoffFacts, handoffPrompt, renderHandoff, type HandoffFacts } from './handoff.pure';
import { CODE_MAP_FILES, INSTRUCTION_TARGETS, codeMapsPrompt, fixPrompt, instructionsPrompt, skillPaths, skillPrompt, type GenerateTask } from './prompts.pure';
import { verifyText, type Verification, type VerifyFacts } from './verify.pure';

export type SendTool = GenerateTask | 'fix' | 'handoff';
export interface GenerateResult { tool: SendTool; target: AgentTarget; files: string[]; promptTokens: number; plan: DeliveryPlan; sentAt: string; verification: Verification[] | null; pass: boolean | null }
export interface WorkspaceToolResults { generate: GenerateResult | null; doctor: DoctorResult | null; contextIgnore: ContextIgnoreResult | null; handoff: HandoffFacts | null }
export interface SendOptions { target?: AgentTarget; files?: string[] }

const WATCH_MS = 30 * 60_000;
const SETTLE_MS = 5_000;
const EXACT_COUNT_LIMIT = 300;
const EXACT_BYTES = 512 * 1024;
const MAX_SCAN = 30_000;
const SKIP_SCAN = new Set(['.git', 'node_modules']);
const EXTRA_BIN_DIRS = ['.local/bin', '.claude/local', '.npm-global/bin', '.bun/bin'];

const isFile = (p: string) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
const readMaybe = (p: string) => { try { return fs.readFileSync(p, 'utf8'); } catch { return undefined; } };

function writeJson(file: string, json: Record<string, unknown>): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(json, null, 2) + '\n', 'utf8');
}

function readSettings(file: string): Record<string, any> {
  const text = readMaybe(file);
  if (text === undefined) return {};
  const json = parseJsonc(text);
  if (!json) throw new Error(`${path.basename(path.dirname(file))}/${path.basename(file)} could not be parsed, so it was left unchanged`);
  return json;
}

export class WorkspaceTools implements vscode.Disposable {
  private results: WorkspaceToolResults = { generate: null, doctor: null, contextIgnore: null, handoff: null };
  private readonly changed = new vscode.EventEmitter<WorkspaceToolResults>();
  readonly onDidChange = this.changed.event;
  private readonly tokenizer = new TokenizerService();
  private watchers: vscode.Disposable[] = [];

  get(): WorkspaceToolResults { return this.results; }

  private set<K extends keyof WorkspaceToolResults>(key: K, value: WorkspaceToolResults[K]): void {
    this.results = { ...this.results, [key]: value };
    this.changed.fire(this.results);
  }

  private count = (text: string) => this.tokenizer.countTokens(text, 'anthropic');

  private root(): string | undefined {
    const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!root) void vscode.window.showWarningMessage('Tokalator: open a folder first.');
    return root;
  }

  facts(root: string): WorkspaceFacts { return gatherFacts(root, this.count); }

  private verifyFacts(root: string, f: WorkspaceFacts): VerifyFacts {
    return { packages: f.packages.map(p => ({ dir: p.dir, name: p.name, scripts: Object.keys(p.scripts) })), makeTargets: f.makeTargets, exists: rel => fs.existsSync(path.join(root, rel)) };
  }

  async installed(): Promise<Installed> {
    const extra = EXTRA_BIN_DIRS.map(d => path.join(os.homedir(), d)).concat(process.platform === 'darwin' ? ['/opt/homebrew/bin', '/usr/local/bin'] : []).join(path.delimiter);
    const envPath = [process.env.PATH, extra].filter(Boolean).join(path.delimiter);
    return {
      claudeCli: findOnPath('claude', envPath, process.platform, isFile),
      claudeExtension: !!vscode.extensions.getExtension('anthropic.claude-code'),
    };
  }

  /** The agent prompts go to: the saved choice, or one picked from the agents installed here and saved for next time. */
  async chooseTarget(opts: { ask?: boolean } = {}): Promise<AgentTarget | undefined> {
    const config = vscode.workspace.getConfiguration('tokalator');
    const saved = config.get<string>('agent', 'ask') as AgentTarget | 'ask';
    const available = availableTargets(await this.installed());
    if (!opts.ask && saved !== 'ask' && available.includes(saved)) return saved;
    if (!available.length) {
      void vscode.window.showWarningMessage('Tokalator: Claude Code was not found. Install the CLI or the VS Code extension, then try again.');
      return undefined;
    }
    const pick = await vscode.window.showQuickPick(available.map(t => ({ label: TARGET_LABELS[t], description: t === saved ? 'current' : undefined, target: t })), { title: 'Where should Claude Code write workspace files?', placeHolder: 'Saved in the tokalator.agent setting; change it any time' });
    if (!pick) return undefined;
    await config.update('agent', pick.target, vscode.ConfigurationTarget.Global);
    return pick.target;
  }

  /** Sends a prompt to the agent, then verifies the files it names once the agent writes them. */
  async send(tool: SendTool, root: string, prompt: string, files: string[], opts: SendOptions = {}): Promise<GenerateResult | undefined> {
    const target = opts.target ?? await this.chooseTarget();
    if (!target) return undefined;
    const installed = await this.installed();
    const plan = deliveryPlan(target, prompt, { root, claudeCli: installed.claudeCli, uriScheme: vscode.env.uriScheme });
    const result: GenerateResult = { tool, target, files, promptTokens: this.count(prompt), plan, sentAt: new Date().toISOString(), verification: null, pass: null };
    this.set('generate', result);
    if (plan.kind === 'terminal') {
      vscode.window.createTerminal({ name: plan.name, shellPath: plan.shellPath, shellArgs: plan.shellArgs, cwd: plan.cwd }).show();
    } else {
      await vscode.env.openExternal(vscode.Uri.parse(plan.uri, true));
    }
    this.watch(root, result);
    void vscode.window.showInformationMessage(`Tokalator: sent to ${TARGET_LABELS[target].split(' (')[0]}. Tokalator checks ${files.join(', ')} when it is written.`);
    return result;
  }

  private watch(root: string, result: GenerateResult): void {
    this.watchers.forEach(w => w.dispose());
    this.watchers = [];
    let timer: NodeJS.Timeout | undefined;
    const run = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (!result.files.every(f => isFile(path.join(root, f)))) return;
        void this.verify(root, result).then(v => { if (v?.pass) this.stopWatching(); });
      }, SETTLE_MS);
    };
    for (const file of result.files) {
      const w = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(root, file));
      this.watchers.push(w, w.onDidCreate(run), w.onDidChange(run));
    }
    const stop = setTimeout(() => this.stopWatching(), WATCH_MS);
    this.watchers.push({ dispose: () => { clearTimeout(stop); clearTimeout(timer); } });
  }

  private stopWatching(): void {
    this.watchers.forEach(w => w.dispose());
    this.watchers = [];
  }

  /** Token cost, commands, paths and size budget of each file the agent was asked to write. */
  async verify(root: string, result: GenerateResult): Promise<GenerateResult | undefined> {
    if (this.results.generate?.sentAt !== result.sentAt) return undefined;
    const facts = this.verifyFacts(root, this.facts(root));
    const verification = result.files.map(f => verifyText(f, readMaybe(path.join(root, f)), facts, this.count));
    const done = { ...result, verification, pass: verification.every(v => v.pass) };
    this.set('generate', done);
    const written = verification.filter(v => v.exists);
    if (!written.length) return done;
    const fixes = verification.flatMap(v => v.fixes.map(x => `${v.file}: ${x}`));
    const size = written.map(v => `${v.file} ${v.tokens.toLocaleString('en-US')} tokens`).join(', ');
    const checked = written.reduce((n, v) => n + v.commands.length + v.paths.length, 0);
    if (done.pass) {
      void vscode.window.showInformationMessage(`Tokalator: passed. ${size}; ${checked} commands and paths checked.`);
    } else {
      void vscode.window.showWarningMessage(`Tokalator: ${fixes.length} to fix. ${fixes.slice(0, 3).join(' · ')}${fixes.length > 3 ? ' …' : ''}`, 'Ask AI to fix').then(choice => {
        if (choice) void this.send('fix', root, fixPrompt(verification.filter(v => !v.pass).map(v => ({ file: v.file, fixes: v.fixes }))), result.files, { target: result.target });
      });
    }
    return done;
  }

  async generate(task: GenerateTask, opts: SendOptions = {}): Promise<GenerateResult | undefined> {
    const root = this.root();
    if (!root) return undefined;
    const facts = this.facts(root);
    if (task === 'instructions') {
      let files = opts.files;
      if (!files) {
        const existing = new Set(facts.instructionFiles.map(i => i.path));
        const missing = INSTRUCTION_TARGETS.filter(t => !existing.has(t.path));
        const picks = await vscode.window.showQuickPick(INSTRUCTION_TARGETS.map(t => ({ label: t.path, description: `${t.readBy}${existing.has(t.path) ? ' · exists, the agent edits it' : ''}`, picked: missing.length ? missing.includes(t) : existing.has(t.path), path: t.path })), { canPickMany: true, title: 'Agent instructions: files your agent should write or fix' });
        if (!picks?.length) return undefined;
        files = picks.map(p => p.path);
      }
      return this.send('instructions', root, instructionsPrompt(facts, files), files, opts);
    }
    if (task === 'skill') {
      if (!facts.commands.length) {
        void vscode.window.showInformationMessage('Tokalator: no build, test, lint or type check commands found (package.json scripts, pyproject.toml, go.mod, Cargo.toml or Makefile). Add them, then generate the checks skill.');
        return undefined;
      }
      return this.send('skill', root, skillPrompt(facts), skillPaths(facts), opts);
    }
    const modules = renderModuleFacts(codeMapFacts(root, listFiles(root)));
    return this.send('codeMaps', root, codeMapsPrompt(facts, modules), CODE_MAP_FILES, opts);
  }

  private async doctorFiles(root: string): Promise<DoctorFile[]> {
    const memory = await scanAgentMemory([root]);
    return memory.filter(m => ['instructions', 'memory index', 'skill'].includes(m.kind)).map(m => ({
      path: m.path,
      label: m.label,
      rel: m.scope === 'project' && m.path.startsWith(root + path.sep) ? path.relative(root, m.path).split(path.sep).join('/') : null,
      agents: [m.agent],
      load: m.load === 'always' ? 'always' as const : 'on demand' as const,
      text: readMaybe(m.path) ?? '',
      tokens: m.tokens,
    }));
  }

  /** Audits every instruction and memory file the agents load for this workspace. */
  async doctor(): Promise<DoctorResult | undefined> {
    const root = this.root();
    if (!root) return undefined;
    const facts = this.facts(root);
    const result = diagnoseInstructions({
      files: await this.doctorFiles(root),
      facts: this.verifyFacts(root, facts),
      packageManager: facts.packageManager,
      count: this.count,
      resolveImport: (from, target) => {
        const p = target.startsWith('~/') ? path.join(os.homedir(), target.slice(2)) : path.resolve(path.dirname(from), target);
        const text = readMaybe(p);
        return text === undefined ? null : { path: p, text };
      },
    });
    this.set('doctor', result);
    return result;
  }

  /** Asks the agent to fix what the doctor found, in the project files it found it in. */
  async fixInstructions(opts: SendOptions = {}): Promise<GenerateResult | undefined> {
    const root = this.root();
    if (!root) return undefined;
    const result = this.results.doctor ?? await this.doctor();
    const problems = fixList(result!).filter(p => !p.file.startsWith('~') && !path.isAbsolute(p.file));
    if (!problems.length) { void vscode.window.showInformationMessage('Tokalator: nothing to fix in this project\'s instruction files.'); return undefined; }
    return this.send('fix', root, fixPrompt(problems), problems.map(p => p.file), opts);
  }

  async showDoctor(): Promise<DoctorResult | undefined> {
    const result = await this.doctor();
    if (!result) return undefined;
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument({ language: 'markdown', content: doctorMarkdown(result) }), { preview: true });
    const errors = result.findings.filter(f => f.level === 'error').length;
    if (result.findings.some(f => f.kind !== 'missing')) {
      void vscode.window.showInformationMessage(`Tokalator: ${result.findings.length} findings in your instruction files, ${errors} stale.`, 'Ask AI to fix').then(choice => { if (choice) void this.fixInstructions(); });
    }
    return result;
  }

  private coverage(root: string): (rel: string, dir: boolean) => Coverage {
    const claude = hookFiles(root).flatMap(({ scope, file }) => {
      try {
        const source = scope === 'user' ? path.dirname(file) : scope === 'managed' ? undefined : root;
        return claudeReadDenyGlobs(parseJsonc(fs.readFileSync(file, 'utf8'))?.permissions?.deny).flatMap(g => anchoredGlob(g, root, source) ?? []);
      } catch { return []; }
    });
    const config = vscode.workspace.getConfiguration(undefined, vscode.Uri.file(root));
    const on = (o: Record<string, unknown> | undefined) => Object.entries(o ?? {}).filter(([, v]) => v === true).map(([k]) => k);
    const search = [...on(config.get('search.exclude')), ...on(readSettings(path.join(root, '.vscode', 'settings.json'))['search.exclude'])];
    return (rel, dir) => {
      const sample = dir ? `${rel}/tokalator-sample.txt` : rel;
      return { claude: deniedBy(claude, path.join(root, sample)), search: matchesAny(sample, search) };
    };
  }

  private measure(root: string): { files: FileSize[]; truncated: boolean } {
    const tracked = new Set(listFiles(root));
    const files: FileSize[] = [];
    let seen = 0, exact = 0;
    const walk = (dir: string) => {
      let entries: fs.Dirent[];
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        if (seen >= MAX_SCAN || e.isSymbolicLink()) continue;
        const full = path.join(dir, e.name);
        if (e.isDirectory()) { if (!SKIP_SCAN.has(e.name)) walk(full); continue; }
        seen++;
        if (BINARY.test(e.name)) continue;
        const rel = path.relative(root, full).split(path.sep).join('/');
        let bytes: number;
        try { bytes = fs.statSync(full).size; } catch { continue; }
        if (!classify(rel) && bytes < LARGE_FILE_TOKENS * 3) continue;
        const countIt = bytes <= EXACT_BYTES && exact < EXACT_COUNT_LIMIT;
        if (countIt) exact++;
        files.push({ path: rel, tokens: countIt ? this.count(readMaybe(full) ?? '') : Math.round(bytes / 4), estimated: !countIt, tracked: tracked.has(rel) });
      }
    };
    walk(root);
    return { files, truncated: seen >= MAX_SCAN };
  }

  /** Measures the largest token sinks an agent may read and, for the paths given, adds Claude Code deny rules and VS Code search exclusions. */
  async contextIgnore(opts: { apply?: string[] } = {}): Promise<ContextIgnoreResult | undefined> {
    const root = this.root();
    if (!root) return undefined;
    let result = this.scanSinks(root);
    if (opts.apply?.length) {
      const chosen = result.sinks.filter(s => opts.apply!.includes(s.path));
      const claudeFile = path.join(root, '.claude', 'settings.json');
      const vsFile = path.join(root, '.vscode', 'settings.json');
      const claude = mergeDenyRules(readSettings(claudeFile), chosen.filter(s => !s.covered.claude).map(s => s.claudeRule));
      const search = mergeSearchExclude(readSettings(vsFile), chosen.filter(s => !s.covered.search).map(s => s.searchGlob));
      if (claude.added.length) writeJson(claudeFile, claude.json);
      if (search.added.length) writeJson(vsFile, search.json);
      result = this.scanSinks(root);
    }
    this.set('contextIgnore', result);
    return result;
  }

  async pickContextIgnore(): Promise<ContextIgnoreResult | undefined> {
    const result = await this.contextIgnore();
    if (!result) return undefined;
    const open = result.sinks.filter(s => !s.covered.claude || !s.covered.search);
    if (!open.length) { void vscode.window.showInformationMessage('Tokalator: no large files left to hide from agents.'); return result; }
    const picks = await vscode.window.showQuickPick(open.map(s => ({ label: s.path, description: `${s.estimated ? '~' : ''}${s.tokens.toLocaleString('en-US')} tokens · ${s.kind}`, picked: preselected(s), path: s.path })), {
      canPickMany: true,
      title: 'Context Ignore: files agents should not read',
      placeHolder: 'Adds Read deny rules to .claude/settings.json and search.exclude to .vscode/settings.json',
    });
    if (!picks?.length) return result;
    const applied = await this.contextIgnore({ apply: picks.map(p => p.path) });
    void vscode.window.showInformationMessage(`Tokalator: ${picks.length} hidden from Claude Code and VS Code search.`);
    return applied;
  }

  private scanSinks(root: string): ContextIgnoreResult {
    const { files, truncated } = this.measure(root);
    return contextIgnoreResult(files, this.coverage(root), truncated);
  }

  /** Facts from one Claude Code session, or from the newest session log of this workspace. */
  handoffFacts(root: string, sessionId?: string): HandoffFacts | null {
    if (sessionId) {
      const file = findSessionLog(sessionId);
      if (!file) return null;
      const picked = handoffFacts(readMaybe(file) ?? '');
      this.set('handoff', picked);
      return picked;
    }
    const dir = path.join(claudeProjectsDir(), encodeProjectDir(root));
    let newest: { file: string; at: number } | null = null;
    for (const name of (() => { try { return fs.readdirSync(dir); } catch { return [] as string[]; } })()) {
      if (!name.endsWith('.jsonl')) continue;
      const at = fs.statSync(path.join(dir, name)).mtimeMs;
      if (!newest || at > newest.at) newest = { file: path.join(dir, name), at };
    }
    if (!newest) return null;
    const facts = handoffFacts(readMaybe(newest.file) ?? '');
    this.set('handoff', facts);
    return facts;
  }

  /** Builds the handoff note from the last session and sends it to the agent, or opens it when no agent is picked. */
  async writeHandoff(opts: SendOptions & { open?: boolean; sessionId?: string } = {}): Promise<GenerateResult | vscode.TextDocument | undefined> {
    const root = this.root();
    if (!root) return undefined;
    const facts = this.handoffFacts(root, opts.sessionId);
    if (!facts) { void vscode.window.showInformationMessage('Tokalator: no Claude Code session found for this workspace.'); return undefined; }
    const target = opts.open ? undefined : opts.target ?? await this.chooseTarget();
    if (target) return this.send('handoff', root, handoffPrompt(facts), [HANDOFF_FILE], { target });
    const doc = await vscode.workspace.openTextDocument({ language: 'markdown', content: renderHandoff(facts) });
    await vscode.window.showTextDocument(doc, { preview: false });
    return doc;
  }

  async resumeSession(sessionId: string): Promise<void> {
    const root = this.root();
    const { claudeCli } = await this.installed();
    if (!root || !findSessionLog(sessionId)) return;
    if (!claudeCli) {
      await vscode.env.clipboard.writeText(`claude --resume ${sessionId}`);
      void vscode.window.showInformationMessage('Tokalator: the claude command was not found, so the resume command was copied.');
      return;
    }
    vscode.window.createTerminal({ name: 'Claude Code', shellPath: claudeCli, shellArgs: ['--resume', sessionId], cwd: handoffFacts(readMaybe(findSessionLog(sessionId)!) ?? '').cwd ?? root }).show();
  }

  /** Opens Claude Code with a question about usage and the Tokalog numbers it needs to answer. */
  async askUsage(question: string, view: unknown): Promise<void> {
    const root = this.root();
    if (!root) return;
    const installed = await this.installed();
    const target: AgentTarget | null = installed.claudeCli ? 'claude' : installed.claudeExtension ? 'claude-vscode' : null;
    if (!target) { void vscode.window.showWarningMessage('Tokalator: install Claude Code to ask about your usage.'); return; }
    const prompt = `Answer this question about my Claude Code usage, using only the data below. If the data cannot answer it, say what is missing. Do not edit files.\n\nQuestion: ${question}\n\nTokalog data (local, daily totals; cost is API list price):\n${JSON.stringify(view)}`;
    const plan = deliveryPlan(target, prompt, { root, claudeCli: installed.claudeCli, uriScheme: vscode.env.uriScheme });
    if (plan.kind === 'terminal') vscode.window.createTerminal({ name: 'Tokalog: ask', shellPath: plan.shellPath, shellArgs: plan.shellArgs, cwd: plan.cwd }).show();
    else if (plan.kind === 'uri') await vscode.env.openExternal(vscode.Uri.parse(plan.uri, true));
  }

  dispose(): void {
    this.stopWatching();
    this.changed.dispose();
  }
}

/** The transcript of one session id, in any Claude Code project folder. */
function findSessionLog(sessionId: string): string | null {
  if (!/^[\w-]{1,64}$/.test(sessionId)) return null;
  const base = claudeProjectsDir();
  for (const name of (() => { try { return fs.readdirSync(base); } catch { return [] as string[]; } })()) {
    const file = path.join(base, name, `${sessionId}.jsonl`);
    if (isFile(file)) return file;
  }
  return null;
}
