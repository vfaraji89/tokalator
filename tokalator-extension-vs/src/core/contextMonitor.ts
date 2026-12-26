import * as vscode from 'vscode';
import type { AgentId } from './agents/types';
import { TabInfo, ContextSnapshot, CostEstimate } from './types';
import { TokenBudgetEstimator } from './tokenBudgetEstimator';
import { TokenizerService } from './tokenizerService';
import type { ModelProfile } from './modelProfiles';
import {
  DEFAULT_MODEL_ID,
  modelOrUnknown,
  findModel,
  getActiveCatalog,
  onDidChangeCatalog,
} from './catalogStore';

const SELECTED_MODEL_KEY = 'tokalator.selectedModel';
const MODEL_USAGE_LOG_KEY = 'tokalator.modelUsageLog';
const MAX_MODEL_LOG_ENTRIES = 200;

/** Where a model switch originated. */
export type ModelSwitchSource = 'available-lms' | 'manual' | AgentId;

/** One entry in the chronological model-switch log. */
export interface ModelUsageEntry {
  modelId: string;
  label: string;
  timestamp: number;
  source: ModelSwitchSource;
}

/**
 * Core engine that tracks all editor state and produces real-time ContextSnapshots.
 *
 * Subscribes to:
 *  - Active editor changes
 *  - Tab open/close events
 *  - Text document changes
 *
 * Emits:
 *  - onDidUpdateSnapshot: fires with a fresh ContextSnapshot after each state change
 */
export const MIN_REFRESH_MS = 5_000;
export const DEFAULT_REFRESH_MS = 15_000;
export const refreshIntervalMs = (v: unknown): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(MIN_REFRESH_MS, v) : DEFAULT_REFRESH_MS;

const INSTRUCTION_GLOBS = [
  '**/{CLAUDE.md,CLAUDE.local.md,AGENTS.md}',
  '**/.claude/rules/*.md',
];

export class ContextMonitor implements vscode.Disposable {

  private readonly _onDidUpdateSnapshot = new vscode.EventEmitter<ContextSnapshot>();
  readonly onDidUpdateSnapshot = this._onDidUpdateSnapshot.event;

  private modelUsageLog: ModelUsageEntry[] = [];
  private detectedModels: string[] = [];

  private readonly tokenizer = new TokenizerService();
  private readonly estimator = new TokenBudgetEstimator(this.tokenizer);

  private disposables: vscode.Disposable[] = [];
  private refreshTimer: ReturnType<typeof setInterval> | undefined;
  private instructionCount: Promise<number> | undefined;
  private settleTimer: ReturnType<typeof setTimeout> | undefined;

  private latestSnapshot: ContextSnapshot | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | undefined;
  private refreshing: Promise<void> | null = null;
  private queued: Promise<void> | null = null;

  private activeModel: ModelProfile;

  constructor(private readonly workspaceState?: vscode.Memento) {
    // Load persisted model selection
    const savedModelId = workspaceState?.get<string>(SELECTED_MODEL_KEY, '')
      || vscode.workspace.getConfiguration('tokalator').get<string>('model', DEFAULT_MODEL_ID)
      || DEFAULT_MODEL_ID;
    this.activeModel = modelOrUnknown(savedModelId);
    this.estimator.setProvider(this.activeModel.provider);

    if (workspaceState) {
      this.modelUsageLog = workspaceState.get<ModelUsageEntry[]>(MODEL_USAGE_LOG_KEY, []);
    }

    // Debounced refresh to avoid perf issues from rapid event firing
    const debouncedRefresh = () => {
      if (this.debounceTimer) { clearTimeout(this.debounceTimer); }
      this.debounceTimer = setTimeout(() => this.refresh(), 300);
    };

    // Subscribe to VS Code events
    this.disposables.push(
      vscode.window.onDidChangeActiveTextEditor(() => debouncedRefresh()),
      vscode.window.tabGroups.onDidChangeTabs(() => debouncedRefresh()),
      vscode.workspace.onDidChangeTextDocument(() => debouncedRefresh()),
      vscode.workspace.onDidOpenTextDocument(() => debouncedRefresh()),
      // Clean up caches when documents close (memory leak fix)
      vscode.workspace.onDidCloseTextDocument(doc => {
        this.estimator.clearCacheFor(doc.uri.toString());
        debouncedRefresh();
      }),
      // Sync model when settings change (skip if already on that model to avoid loop)
      vscode.workspace.onDidChangeConfiguration(e => {
        if (e.affectsConfiguration('tokalator.model')) {
          const cfg = vscode.workspace.getConfiguration('tokalator');
          const modelId = cfg.get<string>('model', DEFAULT_MODEL_ID);
          if (modelId !== this.activeModel.id) {
            this.setModel(modelId);
          }
        }
      }),
      // Sync when VS Code's available chat model set changes (e.g. provider rollout,
      // deprecation, or a new model extension)
      vscode.lm.onDidChangeChatModels(() => {
        void this.syncModelFromAvailableLMs();
      }),
      // Refresh when the remote pricing catalog updates
      onDidChangeCatalog(() => {
        this.activeModel = modelOrUnknown(this.activeModel.id);
        this.refresh();
      }),
    );

    for (const glob of INSTRUCTION_GLOBS) {
      const watcher = vscode.workspace.createFileSystemWatcher(glob, false, true, false);
      const invalidate = () => { this.instructionCount = undefined; };
      this.disposables.push(watcher, watcher.onDidCreate(invalidate), watcher.onDidDelete(invalidate));
    }

    this.applyRuntimeSettings();
    this.disposables.push(vscode.workspace.onDidChangeConfiguration(e => {
      if (e.affectsConfiguration('tokalator.autoRefreshInterval')) {
        this.applyRuntimeSettings();
      }
    }));

    // Initial snapshot
    this.refresh();
  }

  /** Periodic refresh, re-read when the setting changes. */
  private applyRuntimeSettings(): void {
    const config = vscode.workspace.getConfiguration('tokalator');
    if (this.refreshTimer) clearInterval(this.refreshTimer);
    this.refreshTimer = setInterval(() => this.refresh(), refreshIntervalMs(config.get<number>('autoRefreshInterval')));
  }

  /**
   * Build a fresh snapshot and emit it.
   */
  refresh(): Promise<void> {
    if (!this.refreshing) {
      this.refreshing = this.buildSnapshot().then(snapshot => {
        this.latestSnapshot = snapshot;
        this._onDidUpdateSnapshot.fire(snapshot);
      }).finally(() => { this.refreshing = null; });
      return this.refreshing;
    }
    const again = () => { this.queued = null; return this.refresh(); };
    this.queued ??= this.refreshing.then(again, again);
    return this.queued;
  }

  /**
   * Get the most recent snapshot without triggering a refresh.
   */
  getLatestSnapshot(): ContextSnapshot | null {
    return this.latestSnapshot;
  }

  /**
   * Build the full context snapshot.
   */
  private async buildSnapshot(): Promise<ContextSnapshot> {
    const config = vscode.workspace.getConfiguration('tokalator');
    const configWindowSize = config.get<number>('windowSize', 0);
    const windowCapacity = configWindowSize > 0 ? configWindowSize : this.activeModel.contextWindow;

    let tabs = this.gatherTabs();

    tabs = await this.estimator.estimateAllTabs(tabs);
    const due = this.estimator.nextDue();
    if (this.settleTimer) clearTimeout(this.settleTimer);
    this.settleTimer = due === undefined ? undefined : setTimeout(() => this.refresh(), Math.max(0, due - Date.now()) + 20);

    tabs.sort((a, b) => b.estimatedTokens - a.estimatedTokens);

    // Count instruction files in workspace
    const instructionFiles = await this.countInstructionFiles();

    const budget = this.estimator.computeBudget(
      tabs,
      instructionFiles,
      windowCapacity
    );

    const activeFile = tabs.find(t => t.isActive) || null;

    // Estimate cost (input only: output tokens and cache hits are not observable from the editor)
    const inputTokens = budget.used - budget.breakdown.outputReservation;
    const lc = this.activeModel.longContext;
    const longRequest = lc !== undefined && inputTokens > lc.threshold;
    const inputRate = this.activeModel.inputCostPerMTok * (longRequest ? lc.inputMultiplier : 1);
    const outputRate = this.activeModel.outputCostPerMTok * (longRequest ? lc.outputMultiplier : 1);
    const cachedRate = (this.activeModel.cachedInputCostPerMTok ?? this.activeModel.inputCostPerMTok) * (longRequest ? lc.inputMultiplier : 1);
    const inputCost = (inputTokens / 1_000_000) * inputRate;
    const costEstimate: CostEstimate = {
      inputTokens,
      outputTokens: 0,
      inputCost,
      outputCost: 0,
      totalCost: inputCost,
      effectiveCost: inputCost,
      inputCostPerMTok: inputRate,
      outputCostPerMTok: outputRate,
      cachedInputCostPerMTok: cachedRate,
    };

    return {
      timestamp: Date.now(),
      activeFile,
      tabs,
      totalEstimatedTokens: budget.used,
      ...(tabs.some(t => t.tokensSampled) ? { tokensSampled: true } : {}),
      windowCapacity,
      usagePercent: budget.percent,
      modelId: this.activeModel.id,
      modelLabel: this.activeModel.label,
      tokenizerType: this.tokenizer.getTokenizerType(this.activeModel.provider),
      tokenizerLabel: this.tokenizer.getTokenizerLabel(this.activeModel.provider),
      budgetBreakdown: budget.breakdown,
      costEstimate,
    };
  }

  /**
   * Gather TabInfo from all open tab groups.
   */
  private gatherTabs(): TabInfo[] {
    const tabs: TabInfo[] = [];
    const seenUris = new Set<string>();
    const workspaceFolders = vscode.workspace.workspaceFolders || [];

    for (const group of vscode.window.tabGroups.all) {
      for (const tab of group.tabs) {
        if (!(tab.input instanceof vscode.TabInputText)) { continue; }

        const uri = tab.input.uri;
        const uriKey = uri.toString();

        // Skip duplicate URIs (same file open in split panes)
        if (seenUris.has(uriKey)) { continue; }
        seenUris.add(uriKey);

        const fsPath = uri.fsPath;

        // Find the matching workspace folder for correct relative path in multi-root workspaces
        const matchingFolder = workspaceFolders.find(f => fsPath.startsWith(f.uri.fsPath));
        const relativePath = matchingFolder
          ? fsPath.replace(matchingFolder.uri.fsPath, '').replace(/^[/\\]/, '')
          : fsPath;

        // Get language ID from open documents
        const openDoc = vscode.workspace.textDocuments.find(
          d => d.uri.toString() === uri.toString()
        );
        const languageId = openDoc?.languageId || this.guessLanguage(fsPath);

        tabs.push({
          uri,
          label: tab.label,
          languageId,
          relativePath,
          estimatedTokens: 0,   // filled later by estimator
          isActive: tab.isActive,
          isDirty: tab.isDirty,
        });
      }
    }

    return tabs;
  }

  /**
   * Count instruction files Claude Code reads in the workspace (they consume context budget).
   */
  private countInstructionFiles(): Promise<number> {
    this.instructionCount ??= this.findInstructionFiles();
    return this.instructionCount;
  }

  private async findInstructionFiles(): Promise<number> {
    try {
      const exclude = '**/node_modules/**';
      const counts = await Promise.all([
        vscode.workspace.findFiles('**/{CLAUDE,CLAUDE.local,AGENTS}.md', exclude, 10),
        vscode.workspace.findFiles('**/.claude/rules/*.md', exclude, 10),
      ]);
      return counts.reduce((n, files) => n + files.length, 0);
    } catch {
      return 0;
    }
  }

  /**
   * Guess language from file extension.
   */
  private guessLanguage(fsPath: string): string {
    const ext = fsPath.split('.').pop()?.toLowerCase() || '';
    const map: Record<string, string> = {
      ts: 'typescript', tsx: 'typescriptreact', js: 'javascript', jsx: 'javascriptreact',
      py: 'python', go: 'go', rs: 'rust', java: 'java', rb: 'ruby',
      md: 'markdown', json: 'json', yml: 'yaml', yaml: 'yaml',
      css: 'css', html: 'html', sh: 'shellscript', sql: 'sql',
    };
    return map[ext] || ext;
  }

  /**
   * Called when vscode.lm.onDidChangeChatModels fires.
   * If the current model is no longer available, switches to the best known
   * alternative and notifies the user.
   */
  async syncModelFromAvailableLMs(): Promise<void> {
    const available = await vscode.lm.selectChatModels();
    if (!available.length) { return; }

    this.detectedModels = Array.from(new Set(
      available
        .map(lm => (findModel(lm.family) ?? findModel(lm.id) ?? findModel(lm.name))?.id)
        .filter((id): id is string => Boolean(id)),
    ));

    const current = this.activeModel;

    // Check if any available model maps to our current profile — still good
    const stillPresent = available.some(lm =>
      (findModel(lm.family) ?? findModel(lm.id) ?? findModel(lm.name))?.id === current.id
    );
    if (stillPresent) { return; }

    // Current model gone — find the best available substitute
    for (const lm of available) {
      const match = findModel(lm.family) ?? findModel(lm.id) ?? findModel(lm.name);
      if (match) {
        await this.setModel(match.id, 'available-lms');
        vscode.window.showInformationMessage(
          `Tokalator: "${current.label}" is no longer available. Switched to "${match.label}".`
        );
        return;
      }
    }
  }

  /**
   * Set the active model and persist it.
   */
  async setModel(modelId: string, source: ModelSwitchSource = 'manual'): Promise<void> {
    const previousId = this.activeModel.id;
    this.activeModel = modelOrUnknown(modelId || DEFAULT_MODEL_ID);
    this.estimator.setProvider(this.activeModel.provider);
    if (previousId !== this.activeModel.id) {
      this.recordModelUsage(source);
    }
    if (this.workspaceState) {
      this.workspaceState.update(SELECTED_MODEL_KEY, modelId);
    }
    // Only a user's own choice updates the global setting; automatic syncs stay in this window.
    const cfg = vscode.workspace.getConfiguration('tokalator');
    const currentSetting = cfg.get<string>('model');
    if (source === 'manual' && currentSetting !== modelId) {
      await cfg.update('model', modelId, vscode.ConfigurationTarget.Global);
    }
    await this.refresh();
  }

  /**
   * Get the current active model.
   */
  getActiveModel(): ModelProfile {
    return this.activeModel;
  }

  /**
   * Get all available models from the active (possibly remote-overlaid) catalog.
   */
  getModels(): ModelProfile[] {
    return getActiveCatalog();
  }

  /**
   * Model IDs the host currently offers, resolved to our catalog.
   */
  getDetectedModels(): string[] {
    return [...this.detectedModels];
  }

  /**
   * Chronological log of model switches, oldest first.
   */
  getModelUsageLog(): ModelUsageEntry[] {
    return [...this.modelUsageLog];
  }

  private recordModelUsage(source: ModelSwitchSource): void {
    this.modelUsageLog.push({
      modelId: this.activeModel.id,
      label: this.activeModel.label,
      timestamp: Date.now(),
      source,
    });
    if (this.modelUsageLog.length > MAX_MODEL_LOG_ENTRIES) {
      this.modelUsageLog.splice(0, this.modelUsageLog.length - MAX_MODEL_LOG_ENTRIES);
    }
    this.workspaceState?.update(MODEL_USAGE_LOG_KEY, this.modelUsageLog);
  }

  dispose(): void {
    if (this.refreshTimer) { clearInterval(this.refreshTimer); }
    if (this.debounceTimer) { clearTimeout(this.debounceTimer); }
    if (this.settleTimer) { clearTimeout(this.settleTimer); }
    this._onDidUpdateSnapshot.dispose();
    this.tokenizer.dispose();
    this.disposables.forEach(d => d.dispose());
  }
}
