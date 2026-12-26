import * as vscode from 'vscode';
import { ContextMonitor, refreshIntervalMs } from '../src/core/contextMonitor';

test('refresh interval: 15 s by default, never under 5 s', () => {
  expect(refreshIntervalMs(undefined)).toBe(15_000);
  expect(refreshIntervalMs(0)).toBe(5_000);
  expect(refreshIntervalMs(2000)).toBe(5_000);
  expect(refreshIntervalMs(30_000)).toBe(30_000);
  expect(refreshIntervalMs(Number.NaN)).toBe(15_000);
});

describe('ContextMonitor cost', () => {
  let monitor: ContextMonitor;
  beforeEach(() => { monitor = new ContextMonitor(); });
  afterEach(() => monitor.dispose());

  it('prices input without the output reserve', async () => {
    await monitor.refresh();
    const s = monitor.getLatestSnapshot()!;
    expect(s.budgetBreakdown.outputReservation).toBe(4000);
    expect(s.costEstimate.inputTokens).toBe(s.totalEstimatedTokens - 4000);
  });
});

describe('ContextMonitor instruction file count', () => {
  const vscode = require('vscode');
  const settle = () => new Promise(r => setTimeout(r, 20));

  it('searches once, and again only after a watched file is created or deleted', async () => {
    vscode.workspace.findFiles.mockClear();
    vscode.workspace.createFileSystemWatcher.mockClear();
    const monitor = new ContextMonitor();
    await settle();
    const afterStart = vscode.workspace.findFiles.mock.calls.length;
    await monitor.refresh();
    await monitor.refresh();
    expect(vscode.workspace.findFiles).toHaveBeenCalledTimes(afterStart);
    vscode.workspace.createFileSystemWatcher.mock.results[0].value.fire('create');
    await monitor.refresh();
    expect(vscode.workspace.findFiles).toHaveBeenCalledTimes(afterStart + 2);
    monitor.dispose();
  });
});

describe('ContextMonitor model at startup', () => {
  const memento = (saved?: string) => ({
    get: (key: string, fallback: unknown) => (key === 'tokalator.selectedModel' && saved ? saved : fallback),
    update: async () => undefined,
    keys: () => [],
  });
  const withSetting = (model: string) => (vscode.workspace.getConfiguration as jest.Mock).mockImplementation(() => ({
    get: (key: string, fallback?: unknown) => (key === 'model' ? model : fallback),
    update: async () => undefined,
  }));
  afterEach(() => (vscode.workspace.getConfiguration as jest.Mock).mockImplementation(() => ({ get: (_k: string, d?: unknown) => d, update: async () => undefined })));

  it('uses the tokalator.model setting in a workspace with no saved model', () => {
    withSetting('claude-haiku-5-5');
    const m = new ContextMonitor(memento() as any);
    expect(m.getActiveModel()).toMatchObject({ id: 'claude-haiku-5-5', provider: 'anthropic' });
    m.dispose();
  });

  it('shows a model the catalog does not have as unknown, never as the default', async () => {
    withSetting('claude-opus-9');
    const m = new ContextMonitor(memento() as any);
    try {
      expect(m.getActiveModel()).toMatchObject({ id: 'claude-opus-9', label: 'Unknown model (claude-opus-9)', contextWindow: 0, inputCostPerMTok: 0 });
      for (let i = 0; i < 50 && !m.getLatestSnapshot(); i++) await new Promise(r => setTimeout(r, 10));
      const snap = m.getLatestSnapshot()!;
      expect(snap.windowCapacity).toBe(0);
      expect(snap.usagePercent).toBe(0);
    } finally {
      m.dispose();
    }
  });

  it('keeps the model saved for this workspace', () => {
    withSetting('claude-haiku-5-5');
    const m = new ContextMonitor(memento('claude-haiku-4.5') as any);
    expect(m.getActiveModel().id).toBe('claude-haiku-4.5');
    m.dispose();
  });
});

test('refresh() waits for a snapshot even when another refresh is already running', async () => {
  const m = new ContextMonitor();
  try {
    await m.refresh();
    expect(m.getLatestSnapshot()).not.toBeNull();
    const before = m.getLatestSnapshot()!.timestamp;
    await new Promise(r => setTimeout(r, 5));
    const first = m.refresh();
    await m.refresh();
    await first;
    expect(m.getLatestSnapshot()!.timestamp).toBeGreaterThan(before);
  } finally {
    m.dispose();
  }
});
