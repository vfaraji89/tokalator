/**
 * Tests for ContextDashboardProvider
 * Covers: close message handling, event delegation HTML, fmtTokens, URI round-trip
 */

import * as vscode from 'vscode';

jest.mock('../src/core/agentMemory', () => ({ scanAgentMemory: jest.fn(async () => []), countMcpServers: jest.fn(async () => 0) }));
jest.mock('../src/core/claudeHooks', () => ({ ...jest.requireActual('../src/core/claudeHooks'), readHooks: jest.fn(() => null) }));
jest.mock('../src/core/workspaceSecurityScanner', () => ({ WorkspaceSecurityScanner: jest.fn(() => ({ audit: async () => ({ foundSecrets: [], uncovered: 0, level: 'ok' }) })) }));
jest.mock('../src/core/securityChecklist', () => ({ securityChecks: jest.fn(async () => []) }));

import { ContextDashboardProvider } from '../src/webview/contextDashboardProvider';
import { ContextMonitor } from '../src/core/contextMonitor';
import { parseDashboardMessage } from '../src/webview/messages.pure';

// ── Helpers ──────────────────────────────────────────

function createMockMonitor() {
  const monitor: any = {
    refresh: jest.fn(),
    setModel: jest.fn(async () => {}),
    getLatestSnapshot: jest.fn(() => null),
    getModels: jest.fn(() => []),
    getDetectedModels: jest.fn(() => []),
    getModelUsageLog: jest.fn(() => []),
    onDidUpdateSnapshot: jest.fn(() => ({ dispose: () => {} })),
  };
  return monitor as jest.Mocked<ContextMonitor>;
}

function createMockWebviewView() {
  let messageHandler: ((msg: any) => void) | null = null;
  const webview = {
    options: {} as any,
    html: '',
    onDidReceiveMessage: jest.fn((handler: any) => {
      messageHandler = handler;
      return { dispose: () => {} };
    }),
    postMessage: jest.fn(async () => true),
    cspSource: 'test-csp',
    asWebviewUri: jest.fn((uri: vscode.Uri) => uri),
  };

  const view: any = {
    webview,
    visible: true,
    onDidChangeVisibility: jest.fn(() => ({ dispose: () => {} })),
    onDidDispose: jest.fn(() => ({ dispose: () => {} })),
  };

  return {
    view,
    webview,
    simulateMessage: (msg: any) => messageHandler?.(msg),
  };
}

// ── Tests ────────────────────────────────────────────

describe('ContextDashboardProvider', () => {
  let monitor: jest.Mocked<ContextMonitor>;
  let provider: ContextDashboardProvider;
  let mockView: ReturnType<typeof createMockWebviewView>;
  let errors: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    errors = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    monitor = createMockMonitor();
    const extensionUri = vscode.Uri.file('/ext');
    provider = new ContextDashboardProvider(extensionUri, monitor as any);
    mockView = createMockWebviewView();
    provider.resolveWebviewView(
      mockView.view as any,
      {} as any,
      {} as any,
    );
  });

  afterEach(async () => {
    await new Promise(setImmediate);
    provider.dispose();
    const logged = errors.mock.calls;
    errors.mockRestore();
    expect(logged).toEqual([]);
  });

  test('posts the latest snapshot to the webview', async () => {
    const uri = vscode.Uri.parse('file:///Users/test/foo.ts');
    monitor.getLatestSnapshot.mockReturnValue({ tabs: [{ uri }], activeFile: null } as any);
    provider.setSecurity({ foundSecrets: [], uncovered: 0, level: 'ok' } as any, []);
    expect(mockView.webview.postMessage).toHaveBeenCalledWith(expect.objectContaining({
      type: 'snapshot',
      data: expect.objectContaining({ tabs: [{ uri: uri.toString() }], detectedModels: [] }),
    }));
  });

  describe('Message handling', () => {
    const openTab = (uri: string) => monitor.getLatestSnapshot.mockReturnValue({ tabs: [{ uri: vscode.Uri.parse(uri) }] } as any);

    test('ignores files that are not open or in the workspace', async () => {
      openTab('file:///Users/test/foo.ts');
      await mockView.simulateMessage({ command: 'openFile', uri: 'file:///etc/passwd' });
      expect(vscode.workspace.openTextDocument).not.toHaveBeenCalled();
    });

    test('drops malformed and unknown messages without throwing', async () => {
      await expect(mockView.simulateMessage({ command: 'runShell', text: 'ls' })).resolves.toBeUndefined();
      await expect(mockView.simulateMessage({ command: 'openHook', i: 'x' })).resolves.toBeUndefined();
      await expect(mockView.simulateMessage({ command: 'harnessAction', i: 0 })).resolves.toBeUndefined();
      await expect(mockView.simulateMessage('not an object')).resolves.toBeUndefined();
      for (const command of ['pin', 'unpin', 'optimize', 'resetTurns']) expect(parseDashboardMessage({ command, uri: 'file:///a.ts' })).toBeNull();
    });

    test.each([['openSite', 'https://tokalator.ai'], ['openAppliedAi', 'https://vfaraji89.github.io/applied-ai-simplified/']])('%s opens its own page and ignores a url in the message', async (command, page) => {
      (vscode.env.openExternal as jest.Mock).mockClear();
      await mockView.simulateMessage({ command, url: 'https://evil.example' });
      expect(vscode.env.openExternal).toHaveBeenCalledTimes(1);
      expect(String((vscode.env.openExternal as jest.Mock).mock.calls[0][0])).toContain(new URL(page).host);
    });

    test('the support credit opens kariyer.net and nothing else', async () => {
      (vscode.env.openExternal as jest.Mock).mockClear();
      await mockView.simulateMessage({ command: 'openKariyer', url: 'https://evil.example' });
      expect(vscode.env.openExternal).toHaveBeenCalledTimes(1);
      expect(String((vscode.env.openExternal as jest.Mock).mock.calls[0][0])).toContain('kariyer.net');
    });

    test('header buttons refresh and open the extension settings', async () => {
      const exec = vscode.commands.executeCommand as jest.Mock;
      exec.mockClear();
      await mockView.simulateMessage({ command: 'refresh' });
      expect(monitor.refresh).toHaveBeenCalled();
      await mockView.simulateMessage({ command: 'openSettings' });
      expect(exec).toHaveBeenCalledWith('workbench.action.openSettings', '@ext:vfaraji89.tokalator');
    });

    test('switchModel only accepts catalog models', async () => {
      monitor.getModels.mockReturnValue([{ id: 'claude-opus-5-5' }] as any);
      await mockView.simulateMessage({ command: 'switchModel', modelId: 'made-up-model' });
      expect(monitor.setModel).not.toHaveBeenCalled();
      await mockView.simulateMessage({ command: 'switchModel', modelId: 'claude-opus-5-5' });
      expect(monitor.setModel).toHaveBeenCalledWith('claude-opus-5-5', 'manual');
    });

    test('a hand-picked model is labelled Chosen by you', () => {
      const html = provider.getHtml(undefined as any);
      expect(html).toContain('Chosen by you');
    });

    test('closeTab command finds and closes the matching tab', async () => {
      const uri = 'file:///Users/test/bar.ts';
      const tab = { input: new vscode.TabInputText(vscode.Uri.parse(uri)) };
      (vscode.window.tabGroups as any).all = [{ tabs: [tab] }];

      await mockView.simulateMessage({ command: 'closeTab', uri });
      expect(vscode.window.tabGroups.close).toHaveBeenCalledWith(tab);
      expect(monitor.refresh).toHaveBeenCalled();
    });

    test('closeTab does nothing when tab not found', async () => {
      (vscode.window.tabGroups as any).all = [{ tabs: [] }];
      await mockView.simulateMessage({ command: 'closeTab', uri: 'file:///nope.ts' });
      expect(vscode.window.tabGroups.close).not.toHaveBeenCalled();
      expect(monitor.refresh).toHaveBeenCalled();
    });

    test('secure command opens the workspace security scan', async () => {
      const exec = vscode.commands.executeCommand as jest.Mock;
      exec.mockClear();
      await mockView.simulateMessage({ command: 'secure' });
      expect(exec).toHaveBeenCalled();
    });

    test('update actions copy the update command and open only the changelog', async () => {
      const write = vscode.env.clipboard.writeText as jest.Mock;
      const open = vscode.env.openExternal as jest.Mock;
      write.mockClear(); open.mockClear();
      await mockView.simulateMessage({ command: 'updateCopy', text: 'rm -rf ~' });
      expect(write).toHaveBeenCalledWith('claude update');
      await mockView.simulateMessage({ command: 'updateOpen', url: 'https://evil.example' });
      expect(String(open.mock.calls[0][0])).toContain('github.com/anthropics/claude-code');
    });

    test('coach copy needs a live suggestion with the same id', async () => {
      const write = vscode.env.clipboard.writeText as jest.Mock;
      write.mockClear();
      await mockView.simulateMessage({ command: 'coachCopy', id: 'compact' });
      await mockView.simulateMessage({ command: 'harnessCopy', i: 0 });
      expect(write).not.toHaveBeenCalled();
    });
  });

  describe('HTML output', () => {
    test('contains data-action attributes (not onclick)', () => {
      const html = mockView.webview.html;
      expect(html).not.toContain('onclick=');
      expect(html).not.toContain('ondblclick=');
      expect(html).not.toContain('onchange=');
      expect(html).toContain('data-action="openFile"');
      expect(html).toContain("['skillGen'");
      expect(html).toContain("['secure'");
    });

    test('contains event delegation listeners', () => {
      const html = mockView.webview.html;
      expect(html).toContain("document.addEventListener('click'");
      expect(html).toContain("document.addEventListener('keydown'");
    });

    test('switches model by delegated action, never an inline handler', () => {
      const html = mockView.webview.html;
      expect(html).not.toContain("addEventListener('change'");
      expect(html).toContain('data-action="switchModel"');
      expect(html).toContain("dataset.model");
    });

    test('renders the three tabs, harness, tool calls and the open-files estimate', () => {
      const html = mockView.webview.html;
      for (const label of ['Session', 'Harness', 'Tokalog', 'Sessions, last 7 days', 'Last 20 weeks', 'Tokens per prompt', 'Top projects, last 7 days', 'Before you type', 'Carry cost', 'Tool calls, this session', 'Open files, estimated', 'Model advice, this week']) {
        expect(html).toContain(label);
      }
      expect(html).not.toContain('Cache savings');
      expect(html).not.toContain('codicon');
    });

    test('loads the brand fonts through the webview and allows them in the CSP', () => {
      const html = mockView.webview.html;
      expect(html).toMatch(/font-src test-csp/);
      expect(html).toContain('VahidSora-ExtraBold.woff2');
      expect(html).toContain('GeistMono-Variable.woff2');
    });

    test('renders the workspace tools panel and the open-source badge', () => {
      const html = mockView.webview.html;
      expect(html).toContain('Workspace tools');
      expect(html).toContain('Secure Workspace');
      for (const tool of ['Agent instructions', 'Checks skill', 'Code maps']) expect(html).toContain(tool);
      expect(html).not.toContain('Package domain expertise');
      expect(html).toContain('Tokalat<i class="bo"></i>r');
      expect(html).not.toContain('OPEN SOURCE');
      expect(html).toContain('data-action="openKariyer"');
      expect(html).toContain('data-action="openSettings"');
      for (const gone of ['Generate Glossary', 'GitHub AI Credits', 'Enterprise', '>PRO<']) {
        expect(html).not.toContain(gone);
      }
    });

    test('the inline dashboard script is valid JavaScript', () => {
      const scripts = [...mockView.webview.html.matchAll(/<script[^>]*>([\s\S]*?)<\/script[^>]*>/gi)].map(m => m[1]);
      expect(scripts.length).toBeGreaterThan(0);
      for (const code of scripts) expect(() => new Function(code)).not.toThrow();
    });

    test('contains CSP with nonce', () => {
      const html = mockView.webview.html;
      expect(html).toContain('Content-Security-Policy');
      expect(html).toMatch(/script-src 'nonce-[A-Za-z0-9]+'/);
      expect(html).toMatch(/<script nonce="[A-Za-z0-9]+">/);
    });

    test('token formatting handles M and K', () => {
      const scripts = [...mockView.webview.html.matchAll(/<script[^>]*>([\s\S]*?)<\/script[^>]*>/gi)].map(m => m[1]).join('\n');
      const tok = new Function(scripts.match(/function tok\(n\) \{[^\n]*\}/)![0] + '; return tok;')();
      expect(tok(1_250_000)).toBe('1.3M');
      expect(tok(1_000_000)).toBe('1M');
      expect(tok(41_000)).toBe('41K');
      expect(tok(212_400)).toBe('212K');
      expect(tok(9_400)).toBe('9.4K');
      expect(tok(640_000)).toBe('640K');
      expect(tok(100_000)).toBe('100K');
      expect(tok(83)).toBe('83');
    });

    test('coach chips and the update frame escape every value and never wrap the command', () => {
      const html = mockView.webview.html;
      const script = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script[^>]*>/gi)].map(m => m[1]).join('\n');
      const fn = (name: string) => script.match(new RegExp(`    function ${name}\\([^)]*\\) \\{[^\\n]*\\}(?=\\n)|    function ${name}\\([^)]*\\) \\{\\n[\\s\\S]*?\\n    \\}\\n`))![0];
      const api = new Function(['esc', 'tok', 'bead', 'tick', 'cmdChip', 'evText', 'tags', 'times', 'reasonText', 'updateFrame'].map(fn).join('\n') + '; var prefs = {}; return { cmdChip: cmdChip, updateFrame: updateFrame, evText: evText };')();
      const chip = api.cmdChip('/mcp disable <img src=x onerror=alert(1)>', 'coachCopy', { id: '"x' });
      expect(chip).not.toContain('<img');
      expect(chip).toContain('data-id="&quot;x"');
      const frame = api.updateFrame({
        installed: '2.1.1', latest: '2.1.3<b>', versions: ['2.1.3', '2.1.2'], relevantCount: 1, rest: 4, seen: false,
        removed: [{ name: '/vim<i>', removedIn: '2.1.2', uses: 2, gone: false }],
        items: [{ title: '<script>x</script>', text: '"quoted"', reason: { kind: 'mcp', name: '<svg>', count: 3 } }],
      });
      expect(frame).not.toMatch(/<script|<svg>|2\.1\.3<b>|\/vim<i>/i);
      expect(frame).toContain('/vim&lt;i&gt; goes away in 2.1.2');
      expect(frame).toContain('+4 more in the changelog');
      expect(frame).toContain(' open data-fold="update:2.1.3&lt;b&gt;"');
      expect(api.updateFrame({ installed: '2.1.3', latest: '2.1.3', versions: [], items: [], removed: [], rest: 0, relevantCount: 0 })).toBe('');
      expect(api.evText({ value: 0.64, unit: 'pct', prefix: 'ctx ' })).toBe('ctx 64%');
      expect(html).toMatch(/\.cmd code \{[^}]*white-space: nowrap/);
      expect(html).toMatch(/\.cmd button \{[^}]*flex: none/);
    });
  });

  describe('URI round-trip', () => {
    test('encodeURIComponent → decodeURIComponent preserves file URIs', () => {
      const uri = 'file:///Users/test/my file.ts';
      const encoded = encodeURIComponent(uri);
      const decoded = decodeURIComponent(encoded);
      expect(decoded).toBe(uri);
    });

    test('URIs with special characters survive round-trip', () => {
      const uri = "file:///Users/test/foo'bar.ts";
      const encoded = encodeURIComponent(uri);
      const decoded = decodeURIComponent(encoded);
      expect(decoded).toBe(uri);
    });

    test('vscode.Uri.parse round-trip is stable', () => {
      const raw = 'file:///Users/test/foo.ts';
      const parsed = vscode.Uri.parse(raw);
      expect(parsed.toString()).toBe(raw);
    });
  });
});
