/**
 * Mock of the vscode module for unit testing.
 * Stubs the interfaces used by modelProfiles, contextMonitor, and contextDashboardProvider.
 */

// ── Uri ──────────────────────────────────────────────
export class Uri {
  static file(path: string): Uri {
    return new Uri('file', '', path, '', '');
  }
  static parse(raw: string): Uri {
    // Very simple parser for file:// URIs
    if (raw.startsWith('file://')) {
      return new Uri('file', '', raw.slice(7), '', '');
    }
    return new Uri('file', '', raw, '', '');
  }

  readonly scheme: string;
  readonly authority: string;
  readonly path: string;
  readonly query: string;
  readonly fragment: string;
  readonly fsPath: string;

  constructor(scheme: string, authority: string, path: string, query: string, fragment: string) {
    this.scheme = scheme;
    this.authority = authority;
    this.path = path;
    this.query = query;
    this.fragment = fragment;
    this.fsPath = path;
  }

  toString(): string {
    return `file://${this.fsPath}`;
  }

  with(change: { scheme?: string; authority?: string; path?: string; query?: string; fragment?: string }): Uri {
    return new Uri(
      change.scheme ?? this.scheme,
      change.authority ?? this.authority,
      change.path ?? this.path,
      change.query ?? this.query,
      change.fragment ?? this.fragment,
    );
  }
}

// ── EventEmitter ─────────────────────────────────────
export class EventEmitter<T = any> {
  private listeners: Array<(e: T) => void> = [];

  event = (listener: (e: T) => void) => {
    this.listeners.push(listener);
    return { dispose: () => { this.listeners = this.listeners.filter(l => l !== listener); } };
  };

  fire(data: T) {
    for (const l of this.listeners) { l(data); }
  }

  dispose() { this.listeners = []; }
}

// ── ConfigurationTarget ──────────────────────────────
export enum ConfigurationTarget {
  Global = 1,
  Workspace = 2,
  WorkspaceFolder = 3,
}

// ── TabInputText ─────────────────────────────────────
export class TabInputText {
  constructor(public readonly uri: Uri) {}
}

// ── ThemeIcon ────────────────────────────────────────
export class ThemeIcon {
  constructor(public readonly id: string) {}
}

// ── RelativePattern ──────────────────────────────────
export class RelativePattern {
  constructor(public readonly base: any, public readonly pattern: string) {}
}

// ── workspace ────────────────────────────────────────
export const workspace = {
  textDocuments: [] as any[],
  getWorkspaceFolder: jest.fn(() => undefined),
  workspaceFolders: [{ uri: Uri.file('/workspace'), name: 'workspace', index: 0 }],
  getConfiguration: jest.fn(() => ({
    get: jest.fn((key: string, defaultVal?: any) => defaultVal),
    update: jest.fn(async () => {}),
  })),
  openTextDocument: jest.fn(async (uri: Uri) => ({ uri, languageId: 'typescript', getText: () => '' })),
  onDidChangeTextDocument: jest.fn(() => ({ dispose: () => {} })),
  onDidOpenTextDocument: jest.fn(() => ({ dispose: () => {} })),
  onDidCloseTextDocument: jest.fn(() => ({ dispose: () => {} })),
  onDidChangeConfiguration: jest.fn(() => ({ dispose: () => {} })),
  onDidChangeWorkspaceFolders: jest.fn(() => ({ dispose: () => {} })),
  findFiles: jest.fn(async () => []),
  createFileSystemWatcher: jest.fn(() => {
    const handlers: Record<string, Array<(u: any) => void>> = { create: [], change: [], delete: [] };
    const on = (k: string) => (fn: (u: any) => void) => { handlers[k].push(fn); return { dispose: () => {} }; };
    return { onDidCreate: on('create'), onDidChange: on('change'), onDidDelete: on('delete'), fire: (k: string, u?: any) => handlers[k].forEach(f => f(u)), dispose: () => {} };
  }),
  asRelativePath: jest.fn((uri: any) => (typeof uri === 'string' ? uri : uri.fsPath ?? uri.path)),
  fs: { readFile: jest.fn(async () => new Uint8Array()) },
};

// ── window ───────────────────────────────────────────
export const window = {
  activeTextEditor: undefined as any,
  tabGroups: {
    all: [] as any[],
    onDidChangeTabs: jest.fn(() => ({ dispose: () => {} })),
    onDidChangeTabGroups: jest.fn(() => ({ dispose: () => {} })),
    activeTabGroup: { activeTab: undefined as any },
    close: jest.fn(async () => {}),
  },
  activeTerminal: undefined as any,
  onDidChangeActiveTerminal: jest.fn(() => ({ dispose: () => {} })),
  onDidStartTerminalShellExecution: jest.fn(() => ({ dispose: () => {} })),
  onDidChangeActiveTextEditor: jest.fn(() => ({ dispose: () => {} })),
  onDidChangeTextEditorSelection: jest.fn(() => ({ dispose: () => {} })),
  showInformationMessage: jest.fn(async () => undefined),
  setStatusBarMessage: jest.fn(),
  showTextDocument: jest.fn(async () => {}),
};

// ── commands ─────────────────────────────────────────
export const commands = {
  executeCommand: jest.fn(async () => undefined),
  getCommands: jest.fn(async () => [] as string[]),
};

// ── env ──────────────────────────────────────────────
export const env = {
  openExternal: jest.fn(async () => true),
  clipboard: { writeText: jest.fn(async () => undefined) },
};

// ── languages ────────────────────────────────────────
export const languages = {
  getDiagnostics: jest.fn(() => []),
  onDidChangeDiagnostics: jest.fn(() => ({ dispose: () => {} })),
};

// ── Diagnostic severity ──────────────────────────────
export enum DiagnosticSeverity {
  Error = 0,
  Warning = 1,
  Information = 2,
  Hint = 3,
}

export const extensions = {
  all: [],
  getExtension: () => undefined,
  onDidChange: () => ({ dispose: () => {} }),
};

export class Selection { constructor(public anchor: any, public active: any) {} }
export class TabInputWebview { constructor(public viewType: string) {} }
export class TabInputTerminal {}

export const lm = {
  onDidChangeChatModels: jest.fn(() => ({ dispose: () => {} })),
  selectChatModels: jest.fn(async () => []),
};
