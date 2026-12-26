import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ClaudeCodeTracker, encodeProjectDir } from '../src/core/claudeCodeTracker';

const vscode = require('vscode');

describe('ClaudeCodeTracker workspace folders', () => {
  const env = { ...process.env };
  const folders = vscode.workspace.workspaceFolders;
  let dir: string;

  beforeEach(() => {
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tk-cc-')));
    process.env.CLAUDE_CONFIG_DIR = path.join(dir, 'claude');
  });
  afterEach(() => {
    process.env = { ...env };
    vscode.workspace.workspaceFolders = folders;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const session = (cwd: string, id: string) => {
    const project = path.join(dir, 'claude', 'projects', encodeProjectDir(cwd));
    fs.mkdirSync(project, { recursive: true });
    const line = JSON.stringify({
      type: 'assistant', timestamp: new Date().toISOString(), sessionId: id, cwd, entrypoint: 'cli', isSidechain: false,
      message: { id: `msg-${id}`, model: 'claude-opus-5-5', usage: { input_tokens: 100, output_tokens: 10 } },
    });
    fs.writeFileSync(path.join(project, `${id}.jsonl`), line + '\n');
  };

  test('reads the workspace and its subfolders, not a sibling whose name shares the prefix', async () => {
    const ws = path.join(dir, 'tok');
    vscode.workspace.workspaceFolders = [{ uri: vscode.Uri.file(ws), name: 'tok', index: 0 }];
    session(ws, 'a');
    session(path.join(ws, 'sub'), 'b');
    session(path.join(dir, 'tok-team'), 'c');
    const tracker = new ClaudeCodeTracker();
    const summary = await tracker.refresh(true);
    expect(summary?.today.messages).toBe(2);
    const read = [...(tracker as any).cursors.keys()].map((f: string) => path.basename(f)).sort();
    expect(read).toEqual(['a.jsonl', 'b.jsonl']);
  });
});
