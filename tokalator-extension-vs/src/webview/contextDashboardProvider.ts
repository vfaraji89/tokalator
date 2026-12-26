import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import { claudeCodeModelToSync, manualHold } from '../core/modelSync.pure';
import { cacheHitRate } from '../core/claudeCodeUsage.pure';
import { sessionSignals } from '../core/sessionSignals.pure';
import { countMcpServers, scanAgentMemory, type MemoryFile } from '../core/agentMemory';
import { readHooks, type HooksState } from '../core/claudeHooks';
import { claudeProjectsDir, encodeProjectDir } from '../core/claudeCodeTracker';

export interface CompanionBadge {
  label: string;
  detail?: string;
  tone?: 'neutral' | 'active' | 'warn';
  glyph?: 'people';
  command?: string;
}
import { randomBytes } from 'crypto';
import * as vscode from 'vscode';
import { ContextMonitor } from '../core/contextMonitor';
import type { ContextSnapshot } from '../core/types';
import { getCatalogMeta, onDidChangeCatalog } from '../core/catalogStore';
import { getFeaturedModels } from '../core/modelProfiles';
import type { ClaudeCodeTracker } from '../core/claudeCodeTracker';
import type { Telemetry } from '../core/telemetry';
import { WorkspaceSecurityScanner, type SecurityAuditResult } from '../core/workspaceSecurityScanner';
import { securityChecks, type SecurityItem } from '../core/securityChecklist';
import type { InsightsService } from '../core/insightsService';
import type { TokalogService } from '../core/tokalog/tokalogService';
import type { LimitsSnapshot } from '../core/trends/limits.pure';
import type { WorkspaceTools } from '../core/workspace/workspaceTools';
import { dashboardHtml } from './dashboardHtml';
import { parseDashboardMessage, type DashboardMessage } from './messages.pure';
import { CHANGELOG_PAGE } from '../core/coach/sources.pure';

/**
 * WebviewViewProvider for the Tokalator sidebar panel.
 * Shows a simplified token budget dashboard.
 */
const KARIYER_URL = 'https://www.kariyer.net';
const SITE_URL = 'https://tokalator.ai';
const APPLIED_AI_URL = 'https://vfaraji89.github.io/applied-ai-simplified/';

export class ContextDashboardProvider implements vscode.WebviewViewProvider, vscode.Disposable {

  public static readonly viewType = 'tokalator.dashboard';

  private view?: vscode.WebviewView;
  private readonly _snapshotListener: vscode.Disposable;
  private readonly _catalogListener: vscode.Disposable;
  private readonly _configListener: vscode.Disposable;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly monitor: ContextMonitor,
    private readonly claudeCode?: ClaudeCodeTracker,
  ) {
    this._snapshotListener = this.monitor.onDidUpdateSnapshot(snapshot => {
      this.postSnapshot(snapshot);
    });
    this._catalogListener = onDidChangeCatalog(() => {
      const snapshot = this.monitor.getLatestSnapshot();
      if (snapshot) { this.postSnapshot(snapshot); }
    });
    this._configListener = vscode.workspace.onDidChangeConfiguration(e => {
      if (!e.affectsConfiguration('tokalator.costDisplay') && !e.affectsConfiguration('tokalator.claudeCode') && !e.affectsConfiguration('tokalator.claudeCodeUpdates')) { return; }
      const snapshot = this.monitor.getLatestSnapshot();
      if (snapshot) { this.postSnapshot(snapshot); }
    });
  }

  private companionBadge: CompanionBadge | null = null;

  /** Lets a companion extension show one small labelled chip in the dashboard header. */
  setCompanionBadge(badge: CompanionBadge | null): void {
    this.companionBadge = badge && /^[A-Za-z0-9 .-]{1,16}$/.test(badge.label)
      ? { label: badge.label, detail: String(badge.detail ?? '').slice(0, 160), tone: badge.tone ?? 'neutral', glyph: badge.glyph === 'people' ? 'people' : undefined, command: badge.command && /^[A-Za-z][\w-]*\.[\w.-]+$/.test(badge.command) ? badge.command : undefined }
      : null;
    const snapshot = this.monitor.getLatestSnapshot();
    if (snapshot) this.postSnapshot(snapshot);
  }
  private memory: MemoryFile[] = [];
  private mcp = 0;
  private memoryAt = 0;
  private hooks: HooksState | null = null;

  refreshHooks(): void {
    this.hooks = readHooks(vscode.workspace.workspaceFolders?.[0]?.uri.fsPath);
    const snapshot = this.monitor.getLatestSnapshot();
    if (snapshot && this.targets().length) this.postSnapshot(snapshot);
  }

  getHooks(): HooksState | null {
    return this.hooks;
  }

  private async refreshMemory(force = false): Promise<void> {
    if (!force && Date.now() - this.memoryAt < 30_000) return;
    this.memoryAt = Date.now();
    const roots = (vscode.workspace.workspaceFolders ?? []).map(f => f.uri.fsPath);
    const next = await scanAgentMemory(roots).catch(() => this.memory);
    const mcp = await countMcpServers(roots).catch(() => this.mcp);
    const hooks = readHooks(roots[0]);
    if (JSON.stringify([next, mcp, hooks]) === JSON.stringify([this.memory, this.mcp, this.hooks])) return;
    this.memory = next;
    this.mcp = mcp;
    this.hooks = hooks;
    const snapshot = this.monitor.getLatestSnapshot();
    if (snapshot && this.targets().length) this.postSnapshot(snapshot);
  }

  private watchers: fs.FSWatcher[] = [];
  private watchTimer?: ReturnType<typeof setTimeout>;
  private readonly _watchListeners: vscode.Disposable[] = [
    vscode.workspace.onDidChangeWorkspaceFolders(() => this.rebuildWatchers()),
    vscode.workspace.onDidChangeConfiguration(e => { if (e.affectsConfiguration('tokalator.claudeCode')) this.rebuildWatchers(); }),
  ];

  private claudeCodeEnabled(): boolean {
    return vscode.workspace.getConfiguration('tokalator').get<boolean>('claudeCode.enabled', true);
  }

  /** Re-reads usage shortly after Claude Code writes to its logs, instead of waiting for the 15-second poll. */
  private startWatchers(): void {
    this.stopWatchers();
    const claudeDirs = (vscode.workspace.workspaceFolders ?? []).map(f => path.join(claudeProjectsDir(), encodeProjectDir(f.uri.fsPath)));
    for (const dir of claudeDirs) {
      try {
        this.watchers.push(fs.watch(dir, { recursive: true, persistent: false }, () => {
          clearTimeout(this.watchTimer);
          this.watchTimer = setTimeout(() => this.syncClaudeCode(true), 700);
          this.insights?.schedule();
        }));
      } catch { /* folder does not exist yet */ }
    }
  }

  private rebuildWatchers(): void {
    if (!this.targets().length) return;
    this.startWatchers();
    this.syncClaudeCode(true);
  }

  private stopWatchers(): void {
    for (const w of this.watchers) w.close();
    this.watchers = [];
    clearTimeout(this.watchTimer);
  }

  dispose(): void {
    this._watchListeners.forEach(d => d.dispose());
    this._tokalogListeners.forEach(d => d.dispose());
    this.stopWatchers();
    this._snapshotListener.dispose();
    this._catalogListener.dispose();
    this._configListener.dispose();
    clearInterval(this.claudeCodeTimer);
    this.insightsListener?.dispose();
  }

  private claudeCodeTimer?: ReturnType<typeof setInterval>;

  private syncClaudeCode(force = false): void {
    const tracker = this.claudeCode;
    if (!tracker || !this.isVisible()) { return; }
    const version = tracker.version;
    void tracker.refresh(force).then(async () => {
      const last = this.monitor.getModelUsageLog().at(-1);
      const session = tracker.getSummary()?.session;
      const sync = session ? claudeCodeModelToSync(session, this.monitor.getActiveModel().id, last?.timestamp, Date.now(), manualHold(last, Date.now())) : null;
      if (sync) { await this.monitor.setModel(sync, 'claude-code'); }
      void this.refreshMemory();
      const snapshot = this.monitor.getLatestSnapshot();
      if (tracker.version === version && !sync) { return; }
      const cc = tracker.getSummary();
      if (cc) {
        this.telemetry?.recordClaudeCode({
          turns: cc.todayTurns,
          requests: cc.today.messages,
          sessions: cc.today.sessions,
          cacheHitRate: cacheHitRate(cc.today),
          clients: Object.fromEntries(cc.todayByEntrypoint.map(e => [e.label, e.messages])),
        });
      }
      if (snapshot) { this.postSnapshot(snapshot); }
    });
  }

  private insights: InsightsService | null = null;
  private insightsListener?: vscode.Disposable;
  setInsights(svc: InsightsService): void {
    this.insights = svc;
    this.insightsListener?.dispose();
    this.insightsListener = svc.onDidChange(() => {
      const snapshot = this.monitor.getLatestSnapshot();
      if (snapshot && this.targets().length) this.postSnapshot(snapshot);
    });
    if (this.targets().length) svc.schedule();
  }

  private tokalog: TokalogService | null = null;
  private tools: WorkspaceTools | null = null;
  private limits: () => LimitsSnapshot | null = () => null;
  private readonly _tokalogListeners: vscode.Disposable[] = [];
  setTokalog(tokalog: TokalogService, tools: WorkspaceTools, limits: { get: () => LimitsSnapshot | null; onDidChange: vscode.Event<unknown> }): void {
    this.tokalog = tokalog;
    this.tools = tools;
    this.limits = limits.get;
    const post = () => {
      const snapshot = this.monitor.getLatestSnapshot();
      if (snapshot && this.targets().length) this.postSnapshot(snapshot);
    };
    this._tokalogListeners.push(tokalog.onDidChange(post), limits.onDidChange(post));
  }

  private telemetry: Telemetry | null = null;
  setTelemetry(t: Telemetry): void { this.telemetry = t; }

  private security: { found: number; uncovered: number; level: string; problems: number } | null = null;
  setSecurity(audit: SecurityAuditResult, checks: SecurityItem[]): void {
    this.security = { found: audit.foundSecrets.length, uncovered: audit.uncovered, level: audit.level, problems: checks.filter(c => !c.ok && c.level !== 'info').length };
    const snapshot = this.monitor.getLatestSnapshot();
    if (snapshot) { this.postSnapshot(snapshot); }
  }

  private panel?: vscode.WebviewPanel;

  private targets(): vscode.Webview[] {
    return [this.view?.webview, this.panel?.webview].filter((w): w is vscode.Webview => !!w);
  }

  private isVisible(): boolean {
    return !!this.view?.visible || !!this.panel?.visible;
  }

  private startLive(): void {
    void Promise.all([new WorkspaceSecurityScanner().audit(), securityChecks(vscode.workspace.workspaceFolders?.[0]?.uri.fsPath)]).then(([a, checks]) => this.setSecurity(a, checks)).catch(() => undefined);
    clearInterval(this.claudeCodeTimer);
    this.claudeCodeTimer = setInterval(() => this.syncClaudeCode(), 15_000);
    this.claudeCodeTimer.unref?.();
    this.startWatchers();
    void this.refreshMemory(true);
    this.insights?.schedule();
  }

  private stopLiveIfIdle(): void {
    if (this.view || this.panel) return;
    clearInterval(this.claudeCodeTimer);
    this.stopWatchers();
  }

  /** The same dashboard in an editor tab, which can be pinned, split beside code, or moved to its own window. */
  openInEditor(): void {
    if (this.panel) { this.panel.reveal(); return; }
    const panel = vscode.window.createWebviewPanel('tokalator.dashboardPanel', 'Tokalator', { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true }, {
      enableScripts: true,
      localResourceRoots: [this.extensionUri],
      retainContextWhenHidden: true,
    });
    panel.iconPath = vscode.Uri.file(path.join(this.extensionUri.fsPath, 'media', 'icon.png'));
    this.panel = panel;
    panel.webview.html = this.getHtml(panel.webview);
    panel.webview.onDidReceiveMessage(m => this.handleMessage(m));
    panel.onDidChangeViewState(() => {
      const snapshot = this.monitor.getLatestSnapshot();
      if (panel.visible && snapshot) this.postSnapshot(snapshot);
    });
    panel.onDidDispose(() => {
      this.panel = undefined;
      this.stopLiveIfIdle();
    });
    this.startLive();
    const snapshot = this.monitor.getLatestSnapshot();
    if (snapshot) this.postSnapshot(snapshot);
    this.monitor.refresh();
  }

  private isKnownUri(raw: string): vscode.Uri | null {
    let uri: vscode.Uri;
    try { uri = vscode.Uri.parse(raw, true); } catch { return null; }
    const snapshot = this.monitor.getLatestSnapshot();
    const known = new Set((snapshot?.tabs ?? []).map(t => t.uri.toString()));
    return known.has(uri.toString()) || vscode.workspace.getWorkspaceFolder(uri) ? uri : null;
  }

  private async handleMessage(raw: unknown): Promise<void> {
    const message = parseDashboardMessage(raw);
    if (!message) return;
    this.telemetry?.count('dash:' + message.command);
    try {
      await this.dispatch(message);
    } catch (err) {
      console.error('Tokalator: dashboard action failed', err);
    }
  }

  private async dispatch(message: DashboardMessage): Promise<void> {
    switch (message.command) {
      case 'closeTab': {
        const target = vscode.window.tabGroups.all.flatMap(g => g.tabs)
          .find(t => t.input instanceof vscode.TabInputText && t.input.uri.toString() === message.uri);
        if (target) await vscode.window.tabGroups.close(target);
        this.monitor.refresh();
        break;
      }
      case 'openFile': {
        const uri = this.isKnownUri(message.uri);
        if (uri) await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uri));
        break;
      }
      case 'refresh': this.monitor.refresh(); this.syncClaudeCode(true); this.insights?.schedule(); break;
      case 'openSettings': await vscode.commands.executeCommand('workbench.action.openSettings', '@ext:vfaraji89.tokalator'); break;
      case 'openKariyer': await vscode.env.openExternal(vscode.Uri.parse(KARIYER_URL)); break;
      case 'openSite': await vscode.env.openExternal(vscode.Uri.parse(SITE_URL)); break;
      case 'openAppliedAi': await vscode.env.openExternal(vscode.Uri.parse(APPLIED_AI_URL)); break;
      case 'refreshPricing': await vscode.commands.executeCommand('tokalator.refreshPricing'); break;
      case 'secure': await vscode.commands.executeCommand('tokalator.secure'); break;
      case 'skillGen': await vscode.commands.executeCommand('tokalator.generateSkill'); break;
      case 'settingsGen': await vscode.commands.executeCommand('tokalator.generateAgentFiles'); break;
      case 'codeMaps': await vscode.commands.executeCommand('tokalator.codeMaps'); break;
      case 'hooksReport': await vscode.commands.executeCommand('tokalator.hooksReport'); break;
      case 'hooksPause': await vscode.commands.executeCommand('tokalator.toggleHooksPause'); break;
      case 'instructionsDoctor': await vscode.commands.executeCommand('tokalator.instructionsDoctor'); break;
      case 'contextIgnore': await vscode.commands.executeCommand('tokalator.contextIgnore'); break;
      case 'recap': await vscode.commands.executeCommand('tokalator.recap'); break;
      case 'limitsHelp': {
        await vscode.env.clipboard.writeText('/tokalator:statusline');
        const pick = await vscode.window.showInformationMessage('Usage limits come from the Claude Code status line. Install the Tokalator plugin, then paste /tokalator:statusline in Claude Code. The command was copied.', 'Plugin setup');
        if (pick) await vscode.env.openExternal(vscode.Uri.parse('https://github.com/vfaraji89/tokalator/tree/main/claude-plugin'));
        break;
      }
      case 'sessionHandoff': await vscode.commands.executeCommand('tokalator.writeHandoff', { sessionId: message.sessionId }); break;
      case 'sessionResume': await this.tools?.resumeSession(message.sessionId); break;
      case 'insightCopy': {
        const command = this.tokalog?.view()?.insight?.command;
        if (command) await vscode.env.clipboard.writeText(command);
        break;
      }
      case 'ask': {
        const view = this.tokalog?.view();
        if (view) await this.tools?.askUsage(message.text, view);
        break;
      }
      case 'openMemory': {
        const file = this.memory.find(f => f.path === message.path);
        if (file) await vscode.window.showTextDocument(vscode.Uri.file(file.path), { preview: false });
        break;
      }
      case 'companionCommand': {
        if (this.companionBadge?.command) await vscode.commands.executeCommand(this.companionBadge.command);
        break;
      }
      case 'setCostDisplay': {
        await vscode.workspace.getConfiguration('tokalator').update('costDisplay', message.mode, vscode.ConfigurationTarget.Global);
        break;
      }
      case 'switchModel': {
        if (this.monitor.getModels().some(m => m.id === message.modelId)) await this.monitor.setModel(message.modelId, 'manual');
        break;
      }
      case 'openHook': {
        const entry = this.hooks?.entries[message.i];
        if (!entry) break;
        const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(entry.file));
        const at = doc.getText().indexOf(JSON.stringify(entry.command).slice(1, -1));
        const range = at >= 0 ? new vscode.Range(doc.positionAt(at), doc.positionAt(at + JSON.stringify(entry.command).length - 2)) : undefined;
        await vscode.window.showTextDocument(doc, { preview: false, selection: range });
        break;
      }
      case 'removeHook': {
        const entry = this.hooks?.entries[message.i];
        if (entry) await vscode.commands.executeCommand('tokalator.removeHook', entry);
        break;
      }
      case 'harnessAction': {
        const suggestion = this.insights?.get()?.harness.suggestions[message.i];
        if (suggestion) await openHarnessAction(suggestion.action, suggestion.name);
        break;
      }
      case 'adviceCopy': {
        const item = this.insights?.advice().find(r => r.id === message.id);
        if (item?.copy.length) await vscode.env.clipboard.writeText(item.copy.join('\n'));
        break;
      }
      case 'adviceDismiss': {
        await this.insights?.dismiss(message.id);
        break;
      }
      case 'harnessCopy': {
        const command = this.insights?.get()?.harness.suggestions[message.i]?.command;
        if (command) await vscode.env.clipboard.writeText(command);
        break;
      }
      case 'coachCopy': {
        const next = this.coachSuggestion();
        if (next?.id !== message.id) break;
        await vscode.env.clipboard.writeText(next.command);
        await this.insights?.coachAction(next.id, 'copy');
        break;
      }
      case 'coachDismiss': await this.insights?.coachAction(message.id, 'dismiss'); break;
      case 'updateCopy':
        await vscode.env.clipboard.writeText('claude update');
        await this.insights?.markUpdateSeen();
        break;
      case 'updateOpen':
        await vscode.env.openExternal(vscode.Uri.parse(CHANGELOG_PAGE));
        await this.insights?.markUpdateSeen();
        break;
    }
  }

  private coachSuggestion() {
    const ses = this.claudeCode?.getSummary()?.session;
    return this.insights?.nextCommand(ses && ses.contextWindow > 0 ? { tokens: ses.contextTokens, window: ses.contextWindow, growthPerTurn: ses.avgGrowthPerTurn } : null) ?? null;
  }

  resolveWebviewView(
    webviewView: vscode.WebviewView,
    _context: vscode.WebviewViewResolveContext,
    _token: vscode.CancellationToken,
  ): void {
    this.view = webviewView;

    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [this.extensionUri],
    };

    // Keep webview alive when the sidebar is collapsed / user switches panels
    webviewView.onDidChangeVisibility(() => {
      if (webviewView.visible) {
        const snapshot = this.monitor.getLatestSnapshot();
        if (snapshot) {
          this.postSnapshot(snapshot);
        }
      }
    });

    this.startLive();

    // Clear reference when the webview is disposed (panel closed completely)
    webviewView.onDidDispose(() => {
      this.view = undefined;
      this.stopLiveIfIdle();
    });

    webviewView.webview.html = this.getHtml(webviewView.webview);

    webviewView.webview.onDidReceiveMessage(m => this.handleMessage(m));

    // Post existing snapshot immediately, then force a fresh refresh
    const snapshot = this.monitor.getLatestSnapshot();
    if (snapshot) {
      this.postSnapshot(snapshot);
    }
    // Trigger a fresh snapshot in case data changed while panel was hidden
    this.monitor.refresh();
  }

  private postSnapshot(snapshot: ContextSnapshot): void {
    const targets = this.targets();
    if (!targets.length) { return; }
    try {

    const serialized = {
      ...snapshot,
      tabs: snapshot.tabs.map(t => ({
        ...t,
        uri: t.uri.toString(),
      })),
      activeFile: snapshot.activeFile
        ? { ...snapshot.activeFile, uri: snapshot.activeFile.uri.toString() }
        : null,
      models: getFeaturedModels(this.monitor.getModels()).map(m => ({ id: m.id, label: m.label, provider: m.provider, contextWindow: m.contextWindow, inputCostPerMTok: m.inputCostPerMTok, outputCostPerMTok: m.outputCostPerMTok })),
      detectedModels: this.monitor.getDetectedModels(),
      tokenizerType: snapshot.tokenizerType,
      tokenizerLabel: snapshot.tokenizerLabel,
      budgetBreakdown: snapshot.budgetBreakdown,
      costEstimate: snapshot.costEstimate,
    };

    const catalogMeta = getCatalogMeta();

    const modelUsageLog = this.monitor.getModelUsageLog();
    const claudeCode = this.claudeCode?.getSummary() ?? null;
    const usageTokens = (u?: { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number }) => u ? u.inputTokens + u.outputTokens + u.cacheReadTokens + u.cacheWriteTokens : 0;
    const signals = sessionSignals(claudeCode?.session ?? null, usageTokens(claudeCode?.last5h), usageTokens(claudeCode?.prev5h));
    const security = this.security;
    const live = claudeCode?.session;
    const rot = live && live.contextWindow > 0 ? this.insights?.rot(live.sessionId, live.contextTokens / live.contextWindow) ?? null : null;
    const limits = this.limits()?.agents.find(a => a.agent === 'claude-code') ?? null;
    const costDisplay = vscode.workspace.getConfiguration('tokalator').get<string>('costDisplay', 'dollars');
    const message = { type: 'snapshot', data: { ...serialized, modelChosenByYou: manualHold(modelUsageLog.at(-1), Date.now()), catalogMeta, modelUsageLog, claudeCode, claudeCodeEnabled: this.claudeCodeEnabled(), companion: this.companionBadge, security, hooks: this.hooks, insights: this.insights?.get() ?? null, advice: this.insights?.advice() ?? [], coach: this.coachSuggestion(), updates: this.insights?.updates() ?? null, toolUsage: this.claudeCode?.getToolUsage() ?? null, sessions: this.claudeCode?.getSessions() ?? [], rot, limits, tokalog: this.tokalog?.view() ?? null, tokalogError: this.tokalog?.error() ?? null, costDisplay, signals, memory: this.memory, mcp: this.mcp } };
    for (const w of targets) void w.postMessage(message);
    this.syncClaudeCode();
    } catch (err) {
      console.error('Tokalator: postSnapshot failed', err);
    }
  }

  getHtml(webview: vscode.Webview): string {
    const root = this.extensionUri?.fsPath ? this.extensionUri.fsPath : path.join(__dirname, '..', '..');
    let kariyerLogo = '';
    try { kariyerLogo = 'data:image/png;base64,' + fs.readFileSync(path.join(root, 'media', 'kariyer-net.png')).toString('base64'); } catch { /* logo is optional */ }
    const asset = (...parts: string[]) => typeof webview?.asWebviewUri === 'function'
      ? webview.asWebviewUri(vscode.Uri.file(path.join(root, ...parts))).toString()
      : path.join('..', ...parts);
    return dashboardHtml({
      nonce: getNonce(),
      cspSource: webview?.cspSource ?? '',
      fonts: { sora600: asset('media', 'fonts', 'VahidSora-SemiBold.woff2'), sora800: asset('media', 'fonts', 'VahidSora-ExtraBold.woff2'), mono: asset('media', 'fonts', 'GeistMono-Variable.woff2') },
      kariyerLogo,
      version: (() => { try { return String(JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version ?? ''); } catch { return ''; } })(),
      agentLogos: {},
    });
  }
}

const SETTINGS_FILES = (key?: string): vscode.Uri[] => {
  const home = os.homedir();
  const ws = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  const files = [path.join(home, '.claude', 'settings.json')];
  if (ws) files.unshift(path.join(ws, '.claude', 'settings.local.json'), path.join(ws, '.claude', 'settings.json'));
  if (key === 'disabledMcpjsonServers' || key === '.mcp.json') {
    files.push(path.join(home, '.claude.json'));
    if (ws) files.unshift(path.join(ws, '.mcp.json'));
  }
  return files.map(f => vscode.Uri.file(f));
};

async function openAt(uri: vscode.Uri, needle: string): Promise<boolean> {
  try {
    const doc = await vscode.workspace.openTextDocument(uri);
    const at = needle ? doc.getText().indexOf(needle) : -1;
    const selection = at >= 0 ? new vscode.Range(doc.positionAt(at), doc.positionAt(at + needle.length)) : undefined;
    await vscode.window.showTextDocument(doc, { preview: false, selection });
    return true;
  } catch {
    return false;
  }
}

async function harnessFiles(target: string): Promise<string[]> {
  const home = os.homedir();
  const ws = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  const allowed = (f: string) => (ws && (f === ws || f.startsWith(ws + path.sep))) || f.startsWith(path.join(home, '.claude') + path.sep) || f === path.join(home, 'CLAUDE.md');
  if (path.isAbsolute(target)) return allowed(path.resolve(target)) ? [path.resolve(target)] : [];
  const [plugin, skill] = target.includes(':') ? target.split(':', 2) : [null, target];
  if (!/^[\w.-]{1,80}$/.test(skill) || (plugin && !/^[\w.@-]{1,80}$/.test(plugin))) return [];
  const direct = [ws && path.join(ws, '.claude', 'skills', skill, 'SKILL.md'), path.join(home, '.claude', 'skills', skill, 'SKILL.md')].filter((f): f is string => !!f);
  const found = direct.filter(f => fs.existsSync(f));
  if (found.length || !plugin) return found;
  const out: string[] = [];
  const walk = (dir: string, depth: number) => {
    if (depth > 6 || out.length) return;
    for (const e of (() => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } })()) {
      if (!e.isDirectory() || e.name === 'node_modules' || e.name.startsWith('.')) continue;
      const full = path.join(dir, e.name);
      const file = path.join(full, 'SKILL.md');
      if (e.name === skill && path.basename(dir) === 'skills' && full.includes(path.sep + plugin + path.sep) && fs.existsSync(file)) { out.push(file); return; }
      walk(full, depth + 1);
    }
  };
  walk(path.join(home, '.claude', 'plugins'), 0);
  return out;
}

async function openHarnessAction(action: { type: string; key?: string; target: string }, name: string): Promise<void> {
  if (action.type === 'auth') {
    await vscode.env.clipboard.writeText('/mcp');
    void vscode.window.showInformationMessage(`Run /mcp in Claude Code to sign in to ${name}, or remove it. Copied /mcp.`);
    return;
  }
  if (action.type === 'file') {
    for (const file of await harnessFiles(action.target)) if (await openAt(vscode.Uri.file(file), '')) return;
  }
  const needle = action.key ? `"${action.key}"` : `"${action.target}"`;
  let fallback: vscode.Uri | null = null;
  for (const uri of SETTINGS_FILES(action.key)) {
    const text = await vscode.workspace.fs.readFile(uri).then(b => Buffer.from(b).toString('utf8'), () => null);
    if (text === null) continue;
    fallback ??= uri;
    if (text.includes(needle) && await openAt(uri, needle)) return;
  }
  if (fallback && await openAt(fallback, '')) return;
  void vscode.window.showInformationMessage(`Add ${action.target} under "${action.key ?? 'settings'}" in your Claude Code settings.`);
}

function getNonce(): string {
  return randomBytes(16).toString('hex');
}
