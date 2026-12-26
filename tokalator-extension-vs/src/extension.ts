import * as path from 'path';
import * as vscode from 'vscode';
import { ContextMonitor } from './core/contextMonitor';
import { ContextDashboardProvider, type CompanionBadge } from './webview/contextDashboardProvider';
import { InsightsService } from './core/insightsService';
import { ClaudeCodeSources } from './core/coach/sourcesCache';
import { HIGH_FILL, sessionInsights, statusFill, statusText, statusTooltip, type StatusInput } from './core/statusBar.pure';
import { getActiveCatalog } from './core/catalogStore';
import { modelKey } from './core/claudeCodeUsage.pure';
import type { ContextSnapshot } from './core/types';
import { loadPricingCatalog, refreshPricingCatalog } from './core/pricingCatalog';
import { applyRemotePayload } from './core/catalogStore';
import { WorkspaceSecurityScanner } from './core/workspaceSecurityScanner';
import { securityChecks, type SecurityItem } from './core/securityChecklist';
import { ClaudeCodeTracker } from './core/claudeCodeTracker';
import { WorkspaceTools, type SendOptions } from './core/workspace/workspaceTools';
import { hooksReportMarkdown, readHooks, removeHook, scopeLabel, setHooksPaused, type HookEntry } from './core/claudeHooks';
import { askForImprovement, maybeAskForFeedback, maybeAskUseCase } from './core/feedback';
import { Telemetry } from './core/telemetry';
import { TokalogService } from './core/tokalog/tokalogService';
import { HANDOFF_COMMAND, LimitsService } from './core/trends/limitsService';

const USAGE_POLL_MS = 15_000;

const log = vscode.window.createOutputChannel('Tokalator');

export interface TokalatorApi {
  monitor: ContextMonitor;
  dashboard: ContextDashboardProvider;
  claudeCode: ClaudeCodeTracker;
  telemetry: Telemetry;
  applyCatalog: typeof applyRemotePayload;
  setCompanionBadge: (badge: CompanionBadge | null) => void;
  securityChecks: (root?: string) => Promise<SecurityItem[]>;
  limits: LimitsService;
  tokalog: TokalogService;
}

export async function activate(context: vscode.ExtensionContext): Promise<TokalatorApi | undefined> {
  try {

  void loadPricingCatalog(context);

  const version: string = context.extension.packageJSON.version;
  const telemetry = new Telemetry(context.globalState, version);
  const register = (id: string, fn: (...args: any[]) => unknown) =>
    vscode.commands.registerCommand(id, (...args: any[]) => {
      telemetry.count('cmd:' + id.replace('tokalator.', ''));
      return fn(...args);
    });

  const registerTool = (id: string, fn: (...args: any[]) => Promise<unknown>) =>
    register(id, (...args: any[]) => fn(...args).catch(err => { void vscode.window.showWarningMessage(`Tokalator: ${err instanceof Error ? err.message : String(err)}`); }));

  const monitor = new ContextMonitor(context.workspaceState);
  context.subscriptions.push(monitor);

  const claudeCode = new ClaudeCodeTracker();
  const dashboardProvider = new ContextDashboardProvider(context.extensionUri, monitor, claudeCode);
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(
      ContextDashboardProvider.viewType,
      dashboardProvider,
    ),
  );

  const workspaceTools = new WorkspaceTools();
  const insights = new InsightsService(context.globalState, new ClaudeCodeSources(path.join(context.globalStorageUri.fsPath, 'claude-code'), context.globalState));
  context.subscriptions.push(insights);
  dashboardProvider.setInsights(insights);

  const limits = new LimitsService(context.globalState, { claudeSession: () => claudeCode.getSummary()?.session ?? null, effort: () => insights.get()?.effort ?? null });
  context.subscriptions.push(limits);
  limits.start();
  const tokalog = new TokalogService(context.globalStorageUri.fsPath, context.extensionUri.fsPath);
  dashboardProvider.setTokalog(tokalog, workspaceTools, limits);
  context.subscriptions.push(tokalog, insights.onDidChange(() => tokalog.schedule()), registerTool('tokalator.recap', () => tokalog.showRecap()));
  tokalog.start();
  context.subscriptions.push(
    register('tokalator.refresh', () => {
      monitor.refresh();
    }),
  );

  context.subscriptions.push(
    workspaceTools,
    registerTool('tokalator.generateAgentFiles', (opts?: SendOptions) => workspaceTools.generate('instructions', opts)),
    registerTool('tokalator.generateSkill', (opts?: SendOptions) => workspaceTools.generate('skill', opts)),
    registerTool('tokalator.codeMaps', (opts?: SendOptions) => workspaceTools.generate('codeMaps', opts)),
    registerTool(HANDOFF_COMMAND, (opts?: SendOptions & { open?: boolean; sessionId?: string }) => workspaceTools.writeHandoff(opts)),
    registerTool('tokalator.instructionsDoctor', () => workspaceTools.showDoctor()),
    registerTool('tokalator.contextIgnore', () => workspaceTools.pickContextIgnore()),
    registerTool('tokalator.chooseAgent', () => workspaceTools.chooseTarget({ ask: true })),
    register('tokalator.hooksReport', async () => {
      const state = readHooks(vscode.workspace.workspaceFolders?.[0]?.uri.fsPath);
      const doc = await vscode.workspace.openTextDocument({ language: 'markdown', content: hooksReportMarkdown(state, claudeCode.getToolUsage()?.hookRuns ?? []) });
      await vscode.commands.executeCommand('markdown.showPreview', doc.uri).then(undefined, () => vscode.window.showTextDocument(doc));
    }),
    register('tokalator.toggleHooksPause', async () => {
      const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
      if (!root) return;
      const paused = readHooks(root).files.some(f => f.scope === 'local' && f.disableAllHooks);
      try {
        const file = setHooksPaused(root, !paused);
        dashboardProvider.refreshHooks();
        vscode.window.showInformationMessage(paused ? 'Tokalator: hooks resumed for you in this project.' : `Tokalator: all Claude Code hooks paused for you in this project (disableAllHooks in ${path.relative(root, file)}). New Claude Code sessions pick this up.`);
      } catch (err) {
        vscode.window.showWarningMessage(`Tokalator: nothing was changed. ${err instanceof Error ? err.message : String(err)}`);
      }
    }),
    register('tokalator.removeHook', async (entry?: HookEntry) => {
      if (!entry) return;
      const ok = await vscode.window.showWarningMessage(`Remove this ${entry.event} hook?`, { modal: true, detail: `${entry.matcher ? `Matcher: ${entry.matcher}\n` : ''}${entry.command}\n\nFrom ${scopeLabel(entry.scope)}: ${entry.file}\nOther settings in the file are kept.` }, 'Remove');
      if (ok !== 'Remove') return;
      try {
        removeHook(entry);
        dashboardProvider.refreshHooks();
      } catch (err) {
        vscode.window.showWarningMessage(`Tokalator: nothing was changed. ${err instanceof Error ? err.message : String(err)}`);
      }
    }),
  );

  context.subscriptions.push(
    register('tokalator.refreshPricing', async () => {
      await refreshPricingCatalog(context);
      vscode.window.showInformationMessage('Tokalator pricing catalog refreshed');
    }),
  );

  context.subscriptions.push(
    register('tokalator.secure', async () => {
      const scanner = new WorkspaceSecurityScanner();
      const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
      const audit = await scanner.audit();
      const checks = await securityChecks(root);
      const failing = checks.filter(c => !c.ok);
      const problems = failing.filter(c => c.level !== 'info');
      dashboardProvider.setSecurity(audit, checks);
      if (audit.level === 'protected' && !problems.length) {
        vscode.window.showInformationMessage(audit.foundSecrets.length
          ? `Tokalator: all ${audit.foundSecrets.length} secret file(s) are covered for Claude Code, VS Code search, and git.`
          : 'Tokalator: no secret files found in this workspace.');
        return;
      }
      const gaps = audit.coverage.filter(c => !(c.claude && c.search && c.gitignored));
      const detail = [
        ...(audit.level === 'protected' ? [] : [
          `${gaps.length} of ${audit.foundSecrets.length} secret file(s) are not fully protected:`,
          '',
          ...gaps.slice(0, 6).map(c => `•  ${c.file}  (missing: ${[!c.claude && 'Claude Code deny rule', !c.search && 'search exclusion', !c.gitignored && 'git ignore'].filter(Boolean).join(', ')})`),
          ...(gaps.length > 6 ? [`•  and ${gaps.length - 6} more`] : []),
          '',
        ]),
        ...(problems.length ? ['Critical checks to fix:', '', ...problems.map(c => `•  ${c.title.replace(/`/g, '')}`), ''] : []),
        'Apply All adds Claude Code Read deny rules, VS Code search exclusions, and .gitignore entries, then checks again. Existing settings are merged, never replaced.',
      ].join('\n');
      const choice = await vscode.window.showWarningMessage(
        `Secure Workspace: ${audit.score}/100`,
        { modal: true, detail },
        'Apply All',
        'Show Details',
      );
      if (choice === 'Apply All') {
        try {
          const applied = await scanner.applyAll();
          await new Promise(r => setTimeout(r, 800));
          const after = await new WorkspaceSecurityScanner().audit();
          const afterChecks = await securityChecks(root);
          dashboardProvider.setSecurity(after, afterChecks);
          const gaps = after.coverage.filter(c => !(c.claude && c.search && c.gitignored)).map(c => c.file);
          const left = afterChecks.filter(c => !c.ok && c.level !== 'info').length;
          const still = left ? `${left} critical check(s) still fail. ` : '';
          vscode.window.showInformationMessage(gaps.length === 0
            ? `Tokalator: updated ${applied.join(', ')}. Verified: all ${after.foundSecrets.length} secret file(s) are now covered.${left ? ` ${still}Run Secure Workspace again for details.` : ''}`
            : `Tokalator: updated ${applied.join(', ')}. Still not fully covered: ${gaps.slice(0, 3).join(', ')}${gaps.length > 3 ? '…' : ''}. ${still}Run Secure Workspace again for details.`);
        } catch (err) {
          vscode.window.showWarningMessage(`Tokalator: nothing was written. ${err instanceof Error ? err.message : String(err)}.`);
        }
      } else if (choice === 'Show Details') {
        const mark = (ok: boolean) => (ok ? 'Yes' : '**No**');
        const content = [
          `# Secure Workspace: ${audit.score}/100`, '',
          '| Secret file | Claude Code deny rule | VS Code search exclusion | Git ignored |', '|---|---|---|---|',
          ...audit.coverage.map(c => `| \`${c.file}\` | ${mark(c.claude)} | ${mark(c.search)} | ${mark(c.gitignored)} |`), '',
          '- Claude Code: `Read(...)` deny rules in `.claude/settings.json` block the file.',
          '- VS Code search: `search.exclude` keeps them out of text search and agent grep.', '',
          ...(failing.length ? ['## Critical checks', '', ...failing.map(c => `- [ ] **${c.title}**: ${c.detail}`), ''] : []),
          'Apply All merges these settings without replacing existing ones, then checks again.',
        ].join('\n');
        const doc = await vscode.workspace.openTextDocument({ language: 'markdown', content });
        await vscode.commands.executeCommand('markdown.showPreview', doc.uri).then(undefined, () => vscode.window.showTextDocument(doc));
      }
    }),
  );

  const statusBar = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Right,
    100,
  );
  statusBar.command = 'tokalator.dashboard.focus';
  statusBar.text = '$(tokalator-mark) Tokalator';
  statusBar.tooltip = 'Tokalator: initializing';
  statusBar.show();
  context.subscriptions.push(statusBar);

  const updateStatus = (snapshot: ContextSnapshot | null) => {
    if (!snapshot) return;
    const summary = claudeCode.getSummary();
    const session = summary?.session && summary.session.contextTokens > 0 && Date.now() - Date.parse(summary.lastActivityAt ?? '') < 30 * 60_000 ? summary.session : null;
    const profile = session ? getActiveCatalog().find(m => modelKey(m.id) === modelKey(session.modelId ?? session.model)) : undefined;
    const ins = sessionInsights(session, insights.get());
    const input: StatusInput = {
      session,
      modelLabel: session ? profile?.label ?? session.model : null,
      rates: profile ?? null,
      tools: ins?.tools ?? null,
      effort: session?.effort ?? ins?.effort ?? null,
      estimate: { tokens: snapshot.totalEstimatedTokens, window: snapshot.windowCapacity },
    };
    const fill = statusFill(input);
    statusBar.text = statusText(input);
    statusBar.backgroundColor = fill !== null && fill >= HIGH_FILL ? new vscode.ThemeColor('statusBarItem.warningBackground') : undefined;
    const tooltip = new vscode.MarkdownString(statusTooltip(input));
    tooltip.supportHtml = true;
    statusBar.tooltip = tooltip;
    statusBar.show();
  };
  monitor.onDidUpdateSnapshot(updateStatus);
  context.subscriptions.push(insights.onDidChange(() => updateStatus(monitor.getLatestSnapshot())));

  let claudeVersion = -1;
  const usagePoll = setInterval(() => {
    void claudeCode.refresh().then(() => {
      const snapshot = monitor.getLatestSnapshot();
      if (claudeCode.version === claudeVersion || !snapshot) return;
      claudeVersion = claudeCode.version;
      updateStatus(snapshot);
    }).catch(() => undefined);
  }, USAGE_POLL_MS);
  context.subscriptions.push({ dispose: () => clearInterval(usagePoll) });

  await monitor.refresh();
  log.appendLine('Tokalator activated');

  setTimeout(() => {
    (async () => {
      const scanner = new WorkspaceSecurityScanner();
      const audit = await scanner.audit();
      if (audit.uncovered > 0 && !audit.coverage.some(c => c.claude || c.search)) {
        const example = audit.coverage.find(c => !c.claude)?.file ?? audit.foundSecrets[0];
        const choice = await vscode.window.showWarningMessage(
          `Tokalator: AI agents can read ${audit.uncovered} secret file(s) here, including ${example}.`,
          'Review and protect',
          'Not now',
        );
        if (choice === 'Review and protect') {
          vscode.commands.executeCommand('tokalator.secure');
        }
      }
    })().catch(err => log.appendLine('[security-scan] failed: ' + String(err)));
  }, 5000);

  dashboardProvider.setTelemetry(telemetry);
  telemetry.count('activate');
  telemetry.count('model:' + (monitor.getModels().some(m => m.id === monitor.getActiveModel().id) ? monitor.getActiveModel().id : 'unknown'));

  context.subscriptions.push(
    register('tokalator.feedback', () => askForImprovement(version, telemetry)),
    register('tokalator.openInEditor', () => dashboardProvider.openInEditor()),
    register('tokalator.gettingStarted', () => vscode.commands.executeCommand('workbench.action.openWalkthrough', `${context.extension.id}#gettingStarted`, false)),
    register('tokalator.telemetryShow', async () => {
      const doc = await vscode.workspace.openTextDocument({
        language: 'json',
        content: JSON.stringify({ enabled: telemetry.enabled, privacy: 'https://tokalator.ai/privacy#telemetry', pending: telemetry.pending() }, null, 2),
      });
      await vscode.window.showTextDocument(doc, { preview: true });
    }),
    register('tokalator.telemetryExport', async () => {
      try {
        const doc = await vscode.workspace.openTextDocument({ language: 'json', content: JSON.stringify(await telemetry.exportData(), null, 2) });
        await vscode.window.showTextDocument(doc, { preview: true });
      } catch (err) {
        vscode.window.showWarningMessage(`Tokalator: could not export telemetry data (${err instanceof Error ? err.message : String(err)}).`);
      }
    }),
    register('tokalator.telemetryDelete', async () => {
      const ok = await telemetry.deleteData();
      vscode.window.showInformationMessage(ok
        ? 'Tokalator: your telemetry data was deleted and a new anonymous ID will be used.'
        : 'Tokalator: local telemetry data was deleted. The server could not be reached; run this command again later to delete server data.');
    }),
    vscode.workspace.onDidChangeConfiguration(e => {
      if (e.affectsConfiguration('tokalator.telemetry.enabled') && !telemetry.enabled) void telemetry.clearLocal();
      if (e.affectsConfiguration('tokalator.claudeCodeUpdates')) void insights.refreshSources();
    }),
    vscode.env.onDidChangeTelemetryEnabled(enabled => {
      if (!enabled) void telemetry.clearLocal();
    }),
  );

  if (context.extensionMode === vscode.ExtensionMode.Production) {
    const later = (ms: number, fn: () => Promise<void>) => setTimeout(() => void fn().catch(() => undefined), ms);
    later(120_000, () => telemetry.maybeAskConsent());
    later(60_000, () => maybeAskForFeedback(context.globalState, version, telemetry));
    later(300_000, () => maybeAskUseCase(context.globalState, telemetry));
    later(15_000, () => telemetry.flush());
    later(45_000, () => insights.refreshSources());
    const sourcesTimer = setInterval(() => void insights.refreshSources(), 6 * 3_600_000);
    sourcesTimer.unref?.();
    context.subscriptions.push({ dispose: () => clearInterval(sourcesTimer) });
    const flushTimer = setInterval(() => void telemetry.flush().catch(() => undefined), 6 * 3_600_000);
    flushTimer.unref?.();
    context.subscriptions.push({ dispose: () => clearInterval(flushTimer) });
  }

  return { monitor, dashboard: dashboardProvider, claudeCode, telemetry, applyCatalog: applyRemotePayload, setCompanionBadge: badge => dashboardProvider.setCompanionBadge(badge), securityChecks: root => securityChecks(root ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath), limits, tokalog };
  } catch (err) {
    log.appendLine('[activate] FATAL: ' + String(err));
    log.show();
    return undefined;
  }
}

export function deactivate(): void {
}
