import * as fs from 'fs';
import * as path from 'path';
import { StringDecoder } from 'string_decoder';
import * as vscode from 'vscode';
import { getActiveCatalog } from './catalogStore';
import { modelKey, priceAt, type UsageRates } from './claudeCodeUsage.pure';
import { claudeProjectsDir, encodeProjectDir } from './claudePaths';
import { HarnessSessionCollector, approxTokens } from './harness/session.pure';
import { RotCollector, type RotScore } from './harness/rot.pure';
import { buildInsights, mainThreadEffort, type Insights } from './insights.pure';
import { extractTurns } from './advisor/features.pure';
import { emptyState, learn, SETTLE_MS, type AdvisorState } from './advisor/learn.pure';
import { canonModel, priceTokens, recommend, weeklyDigest, WEEK_MS, type RateEntry, type Recommendation } from './advisor/recommend.pure';
import { TokenizerService } from './tokenizerService';
import { CoachCollector, dismiss, harnessCommand, lookupEffort, markCopied, nextCommand, RULE_IDS, emptyCoachState, type CoachState, type SessionFacts, type Suggestion, type WindowFacts } from './coach/coach.pure';
import type { ClaudeCodeSources } from './coach/sourcesCache';
import { UsageProfileCollector, updatesReport, type UpdatesReport } from './coach/updates.pure';

const DAYS = 14;
const DEBOUNCE_MS = 2500;
const ADVISOR_EVERY_MS = 60 * 60_000;
const CHUNK = 4 * 1024 * 1024;
const STATE_KEY = 'tokalator.advisor';
const DIGEST_KEY = 'tokalator.advisorDigest';
const DISMISSED_KEY = 'tokalator.advisorDismissed';
const COACH_KEY = 'tokalator.coach';
const UPDATE_SEEN_KEY = 'tokalator.updateSeen';

interface Cursor { offset: number; partial: string }
interface Digest { at: number; items: Recommendation[] }

const tick = () => new Promise<void>(r => setImmediate(r));

export class InsightsService implements vscode.Disposable {
  private collector = new HarnessSessionCollector(approxTokens);
  private rotCollector = new RotCollector();
  private profile = new UsageProfileCollector();
  private coachCollector = new CoachCollector();
  private facts: { session: SessionFacts | null; window: WindowFacts } | null = null;
  private updatesData: UpdatesReport | null = null;
  private efforts = new Map<string, string>();
  private cursors = new Map<string, Cursor>();
  private insights: Insights | null = null;
  private serialized = 'null';
  private timer?: ReturnType<typeof setTimeout>;
  private running: Promise<void> | null = null;
  private advisorAt = 0;
  private readonly tokenizer = new TokenizerService();
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;
  version = 0;

  constructor(private readonly state?: vscode.Memento, private readonly sources?: ClaudeCodeSources) {}

  get(): Insights | null { return this.insights; }

  rot(sessionId: string, fill: number): RotScore | null { return this.rotCollector.score(sessionId, fill, this.rates()); }

  updates(): (UpdatesReport & { seen: boolean }) | null {
    if (!this.updatesData || !updatesEnabled()) return null;
    return { ...this.updatesData, seen: !!this.updatesData.latest && this.state?.get<string>(UPDATE_SEEN_KEY) === this.updatesData.latest };
  }

  async markUpdateSeen(): Promise<void> {
    if (this.updatesData?.latest) await this.state?.update(UPDATE_SEEN_KEY, this.updatesData.latest);
  }

  /** The one command worth trying next; context numbers from the live session meter when given. */
  nextCommand(context?: { tokens: number; window: number; growthPerTurn: number } | null): Suggestion | null {
    if (!this.facts || !this.sources) return null;
    return nextCommand({
      now: Date.now(),
      installed: this.profile.profile.installed,
      commands: this.sources.commands(),
      session: this.facts.session,
      context,
      window: this.facts.window,
      unusedMcp: this.insights?.coach.unusedMcp ?? [],
      memoryTokens: this.insights?.coach.memoryTokens ?? 0,
      lookup: lookupEffort(this.state?.get<AdvisorState>(STATE_KEY)),
    }, this.coachState());
  }

  private coachState(): CoachState {
    return this.state?.get<CoachState>(COACH_KEY) ?? emptyCoachState();
  }

  async coachAction(id: string, action: 'copy' | 'dismiss'): Promise<void> {
    if (!(RULE_IDS as readonly string[]).includes(id)) return;
    const s = this.coachState();
    await this.state?.update(COACH_KEY, action === 'copy' ? markCopied(s, id, Date.now()) : dismiss(s, id, Date.now()));
    if (action === 'dismiss') { this.version++; this.changed.fire(); }
  }

  async refreshSources(): Promise<void> {
    if (!this.sources || !updatesEnabled()) return;
    if (await this.sources.refresh().catch(() => false)) { this.serialized = ''; await this.refresh(); }
  }

  advice(): Recommendation[] {
    const digest = this.state?.get<Digest>(DIGEST_KEY);
    const dismissed = new Set(this.state?.get<string[]>(DISMISSED_KEY, []) ?? []);
    return (digest?.items ?? []).filter(r => !dismissed.has(r.id));
  }

  async dismiss(id: string): Promise<void> {
    const list = this.state?.get<string[]>(DISMISSED_KEY, []) ?? [];
    if (!list.includes(id)) await this.state?.update(DISMISSED_KEY, [...list, id].slice(-200));
    this.version++;
    this.changed.fire();
  }

  schedule(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.refresh(), DEBOUNCE_MS);
  }

  refresh(): Promise<void> {
    if (!this.running) this.running = this.run().catch(() => undefined).finally(() => { this.running = null; });
    return this.running;
  }

  dispose(): void {
    clearTimeout(this.timer);
    this.changed.dispose();
  }

  private effort(line: string): void {
    const e = mainThreadEffort(line);
    if (e) this.efforts.set(e.sessionId, e.effort);
  }

  private logDirs(): string[] {
    const root = claudeProjectsDir();
    return (vscode.workspace.workspaceFolders ?? []).map(f => path.join(root, encodeProjectDir(f.uri.fsPath)));
  }

  private rates(): (model: string, at?: string) => (UsageRates & { contextWindow: number }) | undefined {
    const byKey = new Map(getActiveCatalog().map(m => [modelKey(m.id), m] as const));
    return (model, at) => { const m = byKey.get(modelKey(model)); return m && priceAt(m, at); };
  }

  private async run(): Promise<void> {
    if (!vscode.workspace.getConfiguration('tokalator').get<boolean>('claudeCode.enabled', true)) return;
    const since = Date.now() - DAYS * 86_400_000;
    const files = await listFiles(this.logDirs(), since);
    for (const file of files) await this.read(file.path, file.size, line => { this.collector.addLine(line, file.path.includes(`${path.sep}subagents${path.sep}`)); this.rotCollector.addLine(line); this.effort(line); this.profile.addLine(line); this.coachCollector.addLine(line); });
    const roots = (vscode.workspace.workspaceFolders ?? []).map(f => path.resolve(f.uri.fsPath));
    const inWorkspace = (cwd: string) => !cwd || roots.some(r => { const c = path.resolve(cwd); return c === r || c.startsWith(r + path.sep); });
    const sessions = this.collector.all.filter(s => inWorkspace(s.cwd));
    const count = (text: string) => this.tokenizer.countTokens(text, 'anthropic');
    const rates = this.rates();
    const next = buildInsights(sessions, count, rates, { effort: id => this.efforts.get(id) ?? null });
    if (Date.now() - this.advisorAt > ADVISOR_EVERY_MS) await this.updateAdvisor(files);
    const commands = this.sources?.commands() ?? [];
    for (const s of next?.harness.suggestions ?? []) {
      const command = harnessCommand(s.id, s.name, commands, this.profile.profile.installed);
      if (command) s.command = command;
    }
    const facts = this.coachCollector.facts(model => rates(model)?.contextWindow, since);
    const updates = this.sources && updatesEnabled() ? updatesReport(this.sources.changelog(), commands, this.profile.profile) : null;
    const serialized = JSON.stringify([next, this.advice(), facts, updates]);
    if (serialized === this.serialized) return;
    this.serialized = serialized;
    this.facts = facts;
    this.updatesData = updates;
    this.insights = next;
    this.version++;
    this.changed.fire();
  }

  private async updateAdvisor(files: { path: string; mtimeMs: number }[]): Promise<void> {
    if (!this.state) return;
    const previous = this.advisorAt;
    this.advisorAt = Date.now();
    const catalog: RateEntry[] = getActiveCatalog().map(m => ({
      id: m.id, label: m.label, inputCostPerMTok: m.inputCostPerMTok, outputCostPerMTok: m.outputCostPerMTok,
      cachedInputCostPerMTok: m.cachedInputCostPerMTok, cacheWriteCostPerMTok: m.cacheWriteCostPerMTok,
    }));
    const byCanon = new Map(getActiveCatalog().map(r => [canonModel(r.id), r] as const));
    const price = (model: string, t: Parameters<typeof priceTokens>[1], at: number) => {
      const r = byCanon.get(canonModel(model));
      return r ? priceTokens({ ...priceAt(r, at), label: r.label }, t) : undefined;
    };
    let state = this.state.get<AdvisorState>(STATE_KEY) ?? emptyState();
    const cutoff = previous ? previous - SETTLE_MS - ADVISOR_EVERY_MS : 0;
    for (const f of files.filter(x => x.mtimeMs >= cutoff)) {
      const lines: string[] = [];
      await this.read(f.path, Infinity, line => lines.push(line), true);
      state = learn(state, extractTurns(lines), price, Date.now());
      await tick();
    }
    await this.state.update(STATE_KEY, state);
    const digest = this.state.get<Digest>(DIGEST_KEY);
    const subscription = vscode.workspace.getConfiguration('tokalator').get<string>('costDisplay', 'dollars') === 'tokens';
    if (!digest || Date.now() - digest.at >= WEEK_MS) {
      const items = weeklyDigest(recommend(state, catalog, { subscription }), { dismissed: this.state.get<string[]>(DISMISSED_KEY, []), now: Date.now() });
      await this.state.update(DIGEST_KEY, { at: Date.now(), items });
    }
  }

  private async read(file: string, size: number, onLine: (line: string) => void, whole = false): Promise<void> {
    const handle = await fs.promises.open(file, 'r').catch(() => null);
    if (!handle) { this.cursors.delete(file); return; }
    try {
      const end = whole ? (await handle.stat()).size : size;
      let cursor = whole ? { offset: 0, partial: '' } : this.cursors.get(file) ?? { offset: 0, partial: '' };
      if (end < cursor.offset) cursor = { offset: 0, partial: '' };
      if (end === cursor.offset) return;
      let { offset, partial } = cursor;
      const decoder = new StringDecoder('utf8');
      const buffer = Buffer.alloc(Math.min(CHUNK, end - offset));
      while (offset < end) {
        const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, end - offset), offset);
        if (bytesRead === 0) break;
        offset += bytesRead;
        const lines = (partial + decoder.write(buffer.subarray(0, bytesRead))).split('\n');
        partial = lines.pop() ?? '';
        for (const line of lines) onLine(line);
        await tick();
      }
      if (whole) { if (partial) onLine(partial); } else this.cursors.set(file, { offset, partial });
    } finally {
      await handle.close();
    }
  }
}

function updatesEnabled(): boolean {
  return vscode.workspace.getConfiguration('tokalator').get<boolean>('claudeCodeUpdates', true);
}

async function listFiles(dirs: string[], since: number): Promise<{ path: string; size: number; mtimeMs: number }[]> {
  const out: { path: string; size: number; mtimeMs: number }[] = [];
  const add = async (full: string) => {
    const st = await fs.promises.stat(full).catch(() => null);
    if (st && st.mtimeMs >= since) out.push({ path: full, size: st.size, mtimeMs: st.mtimeMs });
  };
  for (const dir of dirs) {
    for (const name of await fs.promises.readdir(dir).catch(() => [] as string[])) {
      const full = path.join(dir, name);
      if (name.endsWith('.jsonl')) { await add(full); continue; }
      for (const sub of await fs.promises.readdir(path.join(full, 'subagents')).catch(() => [] as string[])) {
        if (sub.endsWith('.jsonl')) await add(path.join(full, 'subagents', sub));
      }
    }
  }
  return out;
}
