import { randomBytes } from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { getActiveCatalog } from '../catalogStore';
import type { PricedModel } from '../claudeCodeUsage.pure';
import { ratesByKey, type Rates } from '../trends/rollup.pure';
import type { Ledger } from './ledger.pure';
import { readLedger, syncLedger } from './ledgerIO';
import { recapSvg } from './recap.pure';
import { recapFile, recapHtml } from '../../webview/recapPanel.pure';
import { tokalogView, yearView, type TokalogView } from './view.pure';

const FIRST_MS = 3_000;
const EVERY_MS = 60_000;

/** Keeps the Tokalog ledger up to date while VS Code is open and serves the Insights tab from it. */
export class TokalogService implements vscode.Disposable {
  private ledger: Ledger | null = null;
  private timer?: ReturnType<typeof setTimeout>;
  private running: Promise<void> | null = null;
  private lastError: string | null = null;
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;

  private recap?: vscode.WebviewPanel;

  constructor(private readonly storageDir: string, private readonly extensionDir: string) {}

  start(): void {
    this.schedule(FIRST_MS);
  }

  schedule(ms = EVERY_MS): void {
    if (this.timer) return;
    this.timer = setTimeout(() => { this.timer = undefined; void this.sync(); }, ms);
  }

  sync(): Promise<void> {
    if (!vscode.workspace.getConfiguration('tokalator').get<boolean>('claudeCode.enabled', true)) return Promise.resolve();
    this.running ??= syncLedger(ratesByKey(getActiveCatalog() as (Rates & PricedModel)[]), { importFrom: path.join(this.storageDir, 'trends.json') })
      .then(l => { this.ledger = l; this.lastError = null; }, e => { this.lastError = e instanceof Error ? e.message : String(e); })
      .finally(() => { this.running = null; this.changed.fire(); });
    return this.running;
  }

  view(): TokalogView | null {
    return this.ledger ? tokalogView(this.ledger) : null;
  }

  error(): string | null {
    return this.lastError;
  }

  /** Opens the year recap in a tab, where it can be saved as PNG or SVG. */
  async showRecap(): Promise<void> {
    const year = yearView(this.ledger ?? await readLedger());
    if (!year.stats.requests) { void vscode.window.showInformationMessage('Tokalog: no Claude Code usage recorded this year yet.'); return; }
    const face = (family: string, weight: string, file: string) =>
      `@font-face{font-family:'${family}';font-weight:${weight};src:url(data:font/woff2;base64,${fs.readFileSync(path.join(this.extensionDir, 'media', 'fonts', file)).toString('base64')}) format('woff2')}`;
    const svg = recapSvg(year, face('Vahid Sora', '800', 'VahidSora-ExtraBold.woff2') + face('Geist Mono', '100 900', 'GeistMono-Variable.woff2'));
    this.recap?.dispose();
    const panel = vscode.window.createWebviewPanel('tokalator.recap', `Tokalog ${year.label}`, vscode.ViewColumn.Active, { enableScripts: true, localResourceRoots: [] });
    this.recap = panel;
    panel.onDidDispose(() => { if (this.recap === panel) this.recap = undefined; });
    panel.webview.onDidReceiveMessage(m => this.saveRecap(m, svg, year.label).catch(e => { void vscode.window.showWarningMessage(`Tokalog: the image was not saved. ${e instanceof Error ? e.message : String(e)}`); }));
    panel.webview.html = recapHtml(svg, randomBytes(16).toString('hex'));
  }

  private async saveRecap(message: unknown, svg: string, label: string): Promise<void> {
    const file = recapFile(message, svg);
    if (!file) return;
    const folder = vscode.workspace.workspaceFolders?.[0]?.uri ?? vscode.Uri.file(os.homedir());
    const uri = await vscode.window.showSaveDialog({ title: 'Save year recap', filters: { [`${file.type.toUpperCase()} image`]: [file.type] }, defaultUri: vscode.Uri.joinPath(folder, `tokalog-${label}.${file.type}`) });
    if (!uri) return;
    await vscode.workspace.fs.writeFile(uri, file.data);
    const pick = await vscode.window.showInformationMessage(`Tokalog: saved ${path.basename(uri.fsPath)}`, 'Show in folder');
    if (pick) await vscode.commands.executeCommand('revealFileInOS', uri);
  }

  dispose(): void {
    clearTimeout(this.timer);
    this.recap?.dispose();
    this.changed.dispose();
  }
}
