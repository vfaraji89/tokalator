import * as vscode from 'vscode';
import type { AdvisorState } from '../advisor/learn.pure';
import type { AgentSummary } from '../agents/summary.pure';
import { getActiveCatalog } from '../catalogStore';
import { modelKey } from '../claudeCodeUsage.pure';
import { claudeLimits, effortCosts, limitsSnapshot, newAlerts, type LimitsSnapshot, type WindowForecast } from './limits.pure';
import { claudeLimitInputs, sessionProfile } from './limitsIO';

export const HANDOFF_COMMAND = 'tokalator.writeHandoff';
const EVERY_MS = 60_000;
const ALERTS_KEY = 'tokalator.limitAlerts';

export interface LimitInputs {
  claudeSession: () => AgentSummary['session'] | null;
  effort: () => string | null;
}

/** Claude Code usage limits from the status line cache, with one alert per window and reset period. */
export class LimitsService implements vscode.Disposable {
  private latest: LimitsSnapshot | null = null;
  private timer?: ReturnType<typeof setInterval>;
  private readonly changed = new vscode.EventEmitter<LimitsSnapshot>();
  readonly onDidChange = this.changed.event;

  constructor(private readonly memento: vscode.Memento, private readonly inputs: LimitInputs) {}

  start(): void {
    this.timer = setInterval(() => void this.check().catch(() => undefined), EVERY_MS);
    void this.refresh().catch(() => undefined);
  }

  get(): LimitsSnapshot | null {
    return this.latest;
  }

  async refresh(): Promise<LimitsSnapshot> {
    const now = Date.now();
    const claude = await claudeLimitInputs();
    const session = this.inputs.claudeSession();
    const catalog = getActiveCatalog();
    const byKey = new Map(catalog.map(m => [modelKey(m.id), m] as const));
    const effort = this.inputs.effort() ?? undefined;
    const costs = effortCosts(this.memento.get<AdvisorState>('tokalator.advisor'), session ? session.modelId ?? session.model : '');
    const profile = sessionProfile(session, catalog, m => byKey.get(modelKey(m)), effort, costs);
    this.latest = limitsSnapshot([claudeLimits(claude.snapshot, claude.installed, now, session?.turns.map(t => Date.parse(t.timestamp)) ?? [], profile)], now);
    this.changed.fire(this.latest);
    return this.latest;
  }

  private async check(): Promise<void> {
    const snapshot = await this.refresh();
    const seen = new Set(this.memento.get<string[]>(ALERTS_KEY, []));
    const alerts = newAlerts(snapshot, seen);
    if (!alerts.length) return;
    await this.memento.update(ALERTS_KEY, [...seen].slice(-50));
    for (const w of alerts) void this.alert(w, snapshot);
  }

  private async alert(w: WindowForecast, snapshot: LimitsSnapshot): Promise<void> {
    const cheaper = snapshot.agents[0]?.stretch.find(s => s.kind === 'model');
    const left = w.level === 'hit'
      ? `limit reached${w.resetInMinutes !== null ? `, resets in ${Math.ceil(w.resetInMinutes)} min` : ''}`
      : [w.minutesLeft !== null ? `about ${Math.round(w.minutesLeft)} min` : '', w.turnsLeft !== null ? `${w.turnsLeft} turns` : ''].filter(Boolean).join(' or ') + ' left';
    const choice = await vscode.window.showWarningMessage(`Tokalator: Claude Code ${w.window} limit, ${left}.`, 'Write handoff now', ...(cheaper ? ['Switch to cheaper model'] : []));
    if (choice === 'Write handoff now') await vscode.commands.executeCommand(HANDOFF_COMMAND);
    if (choice === 'Switch to cheaper model' && cheaper) {
      await vscode.env.clipboard.writeText(cheaper.command);
      void vscode.window.showInformationMessage(`Copied ${cheaper.command}: about ${cheaper.moreTurns} more turns. Paste it in Claude Code.`);
    }
  }

  dispose(): void {
    clearInterval(this.timer);
    this.changed.dispose();
  }
}
