// Runs inside a real VS Code extension host. Launched by e2e/run.js.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vscode = require('vscode');

const results = [];
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function test(name, fn) {
  const t0 = Date.now();
  try {
    await fn();
    results.push({ name, ok: true, ms: Date.now() - t0 });
  } catch (e) {
    results.push({ name, ok: false, ms: Date.now() - t0, error: String((e && e.stack) || e) });
  }
}

async function until(fn, ms = 15000, step = 250) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error('timed out waiting for condition');
    await sleep(step);
  }
}

async function snapshot(api) {
  await api.monitor.refresh();
  return api.monitor.getLatestSnapshot();
}

function settle(api, cond, ms) {
  return until(async () => {
    const s = await snapshot(api);
    return s && cond(s) ? s : null;
  }, ms);
}

exports.run = async function run() {
  const ext = vscode.extensions.getExtension('vfaraji89.tokalator');
  const api = await ext.activate();
  const root = vscode.workspace.workspaceFolders[0].uri.fsPath;
  const file = rel => vscode.Uri.file(path.join(root, rel));
  const open = async rel => vscode.window.showTextDocument(await vscode.workspace.openTextDocument(file(rel)), { preview: false });
  const pkg = ext.packageJSON;
  const { defaultModelId } = JSON.parse(fs.readFileSync(path.join(ext.extensionPath, 'models.json'), 'utf8'));

  await test('activates and returns its API', async () => {
    assert.ok(api && api.monitor && api.dashboard && api.claudeCode && api.limits);
  });

  await test('registers every contributed command', async () => {
    const all = await vscode.commands.getCommands(true);
    for (const c of pkg.contributes.commands) assert.ok(all.includes(c.command), c.command);
  });

  await test('counts tokens for open files, largest first', async () => {
    await open('src/budget.ts');
    await open('src/util.ts');
    await open('notes/unrelated.txt');
    await open('src/main.ts');
    const s = await until(async () => {
      const snap = await snapshot(api);
      return snap && snap.tabs.length >= 4 ? snap : null;
    });
    assert.ok(s.tabs.find(t => t.label === 'main.ts').isActive, 'the open editor is marked active');
    assert.ok(s.tabs.every((t, i) => i === 0 || t.estimatedTokens <= s.tabs[i - 1].estimatedTokens), 'largest file first');
    assert.ok(s.tabs.every(t => t.estimatedTokens > 0), 'every tab has a token estimate');
    assert.ok(s.totalEstimatedTokens > 0);
  });

  await test('switching models updates window and input rate', async () => {
    await api.monitor.setModel('claude-haiku-4.5');
    let s = await settle(api, x => x.modelId === 'claude-haiku-4.5');
    assert.strictEqual(s.windowCapacity, 200000);
    assert.strictEqual(s.costEstimate.inputCostPerMTok, 1);
    await api.monitor.setModel('claude-opus-5-5');
    s = await settle(api, x => x.modelId === 'claude-opus-5-5');
    assert.strictEqual(s.windowCapacity, 1000000);
    assert.strictEqual(s.costEstimate.inputCostPerMTok, 4);
  });

  await test('Haiku 5.5 long-context rate applies above 100K input tokens', async () => {
    await api.monitor.setModel('claude-haiku-5-5');
    await open('big/corpus.txt');
    const s = await settle(api, x => x.modelId === 'claude-haiku-5-5' && x.totalEstimatedTokens > 100000);
    assert.strictEqual(s.costEstimate.inputCostPerMTok, 0.5, 'input rate is 5x the 0.10 base');
    await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
    await api.monitor.setModel('claude-opus-5-5');
    await settle(api, x => x.modelId === 'claude-opus-5-5');
  });

  const posted = [];
  await test('dashboard webview resolves and receives snapshots', async () => {
    await vscode.commands.executeCommand('tokalator.dashboard.focus');
    const view = await until(() => api.dashboard.view);
    const original = view.webview.postMessage.bind(view.webview);
    view.webview.postMessage = msg => { posted.push(msg); return original(msg); };
    await api.monitor.refresh();
    const msg = await until(() => posted.find(m => m.type === 'snapshot'));
    assert.ok(msg.data.tabs.length > 0);
    assert.ok(msg.data.models.some(m => m.id === defaultModelId), 'featured models include the default model');
    assert.ok(msg.data.costEstimate.inputCostPerMTok > 0);
    assert.ok(msg.data.catalogMeta && msg.data.catalogMeta.updatedAt);
  });

  await test('reads Claude Code turns, tokens and API-equivalent cost for this workspace', async () => {
    const s = await api.claudeCode.refresh(true);
    assert.ok(s, 'summary exists');
    assert.strictEqual(s.session.turnCount, 2);
    assert.strictEqual(s.week.messages, 3);
    assert.strictEqual(s.todayTurns, 2);
    assert.ok(s.week.cost > 0 && s.week.unpricedMessages === 0);
    assert.strictEqual(s.session.contextWindow, 1000000);
    assert.strictEqual(s.byEntrypoint[0].label, 'VS Code extension');
  });

  await test('dashboard picks up new Claude Code activity without any chat mention', async () => {
    const log = process.env.TOKALATOR_E2E_SESSION_LOG;
    const now = Date.now();
    fs.appendFileSync(log, [
      JSON.stringify({ type: 'user', uuid: 'u3', timestamp: new Date(now - 2000).toISOString(), sessionId: 'e2e', isSidechain: false, origin: { kind: 'human' }, message: { role: 'user', content: 'third prompt' } }),
      JSON.stringify({ type: 'assistant', uuid: 'a4', timestamp: new Date(now - 1000).toISOString(), sessionId: 'e2e', cwd: root, entrypoint: 'claude-vscode', isSidechain: false, message: { id: 'msg_4', model: 'claude-opus-5-5', usage: { input_tokens: 3, output_tokens: 120, cache_read_input_tokens: 30000, cache_creation_input_tokens: 0 } } }),
    ].join('\n') + '\n');
    posted.length = 0;
    const msg = await until(() => posted.find(m => m.data && m.data.claudeCode && m.data.claudeCode.session && m.data.claudeCode.session.turnCount === 3), 40000);
    assert.strictEqual(msg.data.claudeCode.week.messages, 4);
  });

  await test('dashboard shows tool calls and harness for the Claude Code session', async () => {
    const log = process.env.TOKALATOR_E2E_SESSION_LOG;
    const now = Date.now();
    fs.appendFileSync(log, [
      JSON.stringify({ type: 'assistant', uuid: 'a5', timestamp: new Date(now - 800).toISOString(), sessionId: 'e2e', cwd: root, entrypoint: 'claude-vscode', isSidechain: false, message: { id: 'msg_5', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: 't5', name: 'Read', input: { file_path: path.join(root, 'src', 'main.ts') } }], usage: { input_tokens: 2, output_tokens: 40, cache_read_input_tokens: 30100, cache_creation_input_tokens: 0 } } }),
      JSON.stringify({ type: 'user', uuid: 'r5', timestamp: new Date(now - 600).toISOString(), sessionId: 'e2e', cwd: root, isSidechain: false, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't5', content: 'export const x = 1;' }] } }),
    ].join('\n') + '\n');
    const msg = await until(() => posted.slice().reverse().find(m => m.data && m.data.insights && m.data.insights.tools.total >= 1), 40000);
    assert.ok(msg.data.insights.tools.rows.some(r => r.name === 'Read' && r.latest), JSON.stringify(msg.data.insights.tools));
    assert.ok(Array.isArray(msg.data.advice));
    const html = api.dashboard.view.webview.html;
    for (const label of ['Session', 'Harness', 'Tokalog', 'Before you type']) assert.ok(html.includes(label), label);
  });

  await test('the Tokalog ledger syncs and reaches the dashboard', async () => {
    const msg = await until(() => posted.slice().reverse().find(m => m.data && m.data.tokalog), 40000);
    assert.strictEqual(msg.data.tokalogError, null);
    assert.ok(fs.existsSync(process.env.TOKALOG_HOME), 'ledger written to TOKALOG_HOME');
  });

  await test('a companion extension can show and clear a header chip', async () => {
    posted.length = 0;
    api.setCompanionBadge({ label: 'TEAM', detail: 'Example team, sharing', tone: 'active', command: 'workbench.action.showCommands' });
    const shown = await until(() => posted.slice().reverse().find(m => m.data && m.data.companion));
    assert.strictEqual(shown.data.companion.label, 'TEAM');
    assert.strictEqual(shown.data.companion.tone, 'active');
    posted.length = 0;
    api.setCompanionBadge({ label: '<img src=x>', detail: 'bad' });
    const rejected = await until(() => posted.slice().reverse().find(m => m.data && 'companion' in m.data));
    assert.strictEqual(rejected.data.companion, null);
    api.setCompanionBadge(null);
  });

  await test('Secure Workspace detects uncovered secrets, applies, and verifies coverage', async () => {
    const before = await until(() => posted.slice().reverse().find(m => m.data && m.data.security));
    assert.ok(before.data.security.found >= 1 && before.data.security.uncovered >= 1, 'the .env fixture starts uncovered');
    const original = vscode.window.showWarningMessage;
    vscode.window.showWarningMessage = async (...args) => (args.includes('Apply All') ? 'Apply All' : undefined);
    posted.length = 0;
    try {
      await vscode.commands.executeCommand('tokalator.secure');
    } finally {
      vscode.window.showWarningMessage = original;
    }
    const after = await until(() => posted.slice().reverse().find(m => m.data && m.data.security && m.data.security.uncovered === 0), 10000);
    assert.strictEqual(after.data.security.level, 'protected');
    const claude = JSON.parse(fs.readFileSync(path.join(root, '.claude/settings.json'), 'utf8'));
    assert.ok(claude.permissions.deny.includes('Read(**/.env)'));
    assert.ok(!claude.permissions.deny.some(r => r.startsWith('Grep(')), 'no undocumented Grep rules');
    const vs = JSON.parse(fs.readFileSync(path.join(root, '.vscode/settings.json'), 'utf8'));
    assert.strictEqual(vs['search.exclude']['**/.env'], true);
    assert.ok(!('chat.excludeFilePatterns' in vs), 'no undocumented settings');
    assert.ok(fs.readFileSync(path.join(root, '.gitignore'), 'utf8').includes('.env*'));
  });

  await test('telemetry is off by default and records nothing', async () => {
    assert.strictEqual(api.telemetry.enabled, false);
    api.telemetry.count('cmd:e2e');
    assert.deepStrictEqual(api.telemetry.pending(), []);
  });

  await test('telemetry stays off when VS Code telemetry is off, even if the setting is on', async () => {
    assert.strictEqual(vscode.env.isTelemetryEnabled, false, 'launched with --disable-telemetry');
    await vscode.workspace.getConfiguration('tokalator').update('telemetry.enabled', true, vscode.ConfigurationTarget.Global);
    try {
      assert.strictEqual(api.telemetry.enabled, false);
      api.telemetry.count('cmd:e2e');
      assert.deepStrictEqual(api.telemetry.pending(), []);
    } finally {
      await vscode.workspace.getConfiguration('tokalator').update('telemetry.enabled', undefined, vscode.ConfigurationTarget.Global);
    }
  });

  await test('Show Telemetry Data opens exactly what would be sent', async () => {
    await vscode.commands.executeCommand('tokalator.telemetryShow');
    const doc = vscode.window.activeTextEditor.document;
    const shown = JSON.parse(doc.getText());
    assert.strictEqual(doc.languageId, 'json');
    assert.strictEqual(shown.enabled, false);
    assert.deepStrictEqual(shown.pending, []);
    assert.ok(shown.privacy.startsWith('https://tokalator.ai/privacy'));
    await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
  });

  await test('Export My Telemetry Data shows an empty export when nothing was ever sent', async () => {
    await vscode.commands.executeCommand('tokalator.telemetryExport');
    const doc = vscode.window.activeTextEditor.document;
    assert.deepStrictEqual(JSON.parse(doc.getText()), { installId: null, stored: [] });
    await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
  });

  await test('Delete My Telemetry Data confirms deletion without contacting the server', async () => {
    const original = vscode.window.showInformationMessage;
    let shown = '';
    vscode.window.showInformationMessage = async msg => { shown = msg; return undefined; };
    try {
      await vscode.commands.executeCommand('tokalator.telemetryDelete');
    } finally {
      vscode.window.showInformationMessage = original;
    }
    assert.ok(shown.includes('was deleted'), shown);
  });

  await test('Open in Editor and Get Started commands run', async () => {
    await vscode.commands.executeCommand('tokalator.openInEditor');
    const opened = () => vscode.window.tabGroups.all.some(g => g.tabs.some(t => t.input instanceof vscode.TabInputWebview && t.label === 'Tokalator'));
    for (let i = 0; i < 20 && !opened(); i++) await new Promise(r => setTimeout(r, 100));
    assert.ok(opened(), 'dashboard opened in an editor tab');
    await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
    await vscode.commands.executeCommand('tokalator.gettingStarted');
    await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
    const walk = pkg.contributes.walkthroughs[0];
    assert.strictEqual(walk.id, 'gettingStarted');
    const root = vscode.extensions.getExtension('vfaraji89.tokalator').extensionPath;
    for (const step of walk.steps) assert.ok(fs.existsSync(path.join(root, step.media.image || step.media.svg)), 'walkthrough image for ' + step.id);
  });

  await test('Send Feedback offers topics and sends nothing when dismissed', async () => {
    const original = vscode.window.showQuickPick;
    let offered = [];
    vscode.window.showQuickPick = async items => { offered = items; return undefined; };
    try {
      await vscode.commands.executeCommand('tokalator.feedback');
    } finally {
      vscode.window.showQuickPick = original;
    }
    assert.ok(offered.length >= 4 && offered.some(i => i.label === 'Claude Code tracking'));
  });

  await test('a remote catalog update reaches the dashboard model rates', async () => {
    posted.length = 0;
    api.applyCatalog({ schemaVersion: 2, updatedAt: '2099-01-01T00:00:00Z', models: [{ id: defaultModelId, inputCostPerMTok: 3.2 }] });
    await api.monitor.refresh();
    const msg = await until(() => posted.find(m => m.data && m.data.models && m.data.models.some(x => x.id === defaultModelId && x.inputCostPerMTok === 3.2)));
    assert.ok(msg.data.catalogMeta.updatedAt.startsWith('2099-01-01'), JSON.stringify(msg.data.catalogMeta));
    api.applyCatalog({ schemaVersion: 2, updatedAt: '2099-01-01T00:00:01Z', models: [] });
  });

  const withAgent = async (fn) => {
    const sent = [];
    const { createTerminal, showInformationMessage, showWarningMessage } = vscode.window;
    vscode.window.createTerminal = o => { sent.push(o); return { show() {}, dispose() {} }; };
    vscode.window.showInformationMessage = async () => undefined;
    vscode.window.showWarningMessage = async () => undefined;
    try { await fn(sent); } finally { Object.assign(vscode.window, { createTerminal, showInformationMessage, showWarningMessage }); }
  };

  await test('workspace tools send a prompt with project facts to the agent and write nothing themselves', async () => {
    await withAgent(async sent => {
      const r = await vscode.commands.executeCommand('tokalator.generateAgentFiles', { target: 'claude', files: ['AGENTS.md', 'CLAUDE.md'] });
      assert.deepStrictEqual(r.files, ['AGENTS.md', 'CLAUDE.md']);
      assert.strictEqual(sent.length, 1);
      assert.strictEqual(sent[0].cwd, root);
      const prompt = sent[0].shellArgs[0];
      assert.ok(prompt.includes('e2e-app') && prompt.includes('npm run lint') && prompt.includes('@AGENTS.md'), prompt);
      assert.ok(!prompt.includes('placeholder'), 'secret values never reach the prompt');
      assert.ok(!fs.existsSync(path.join(root, 'AGENTS.md')));
      const skill = await vscode.commands.executeCommand('tokalator.generateSkill', { target: 'claude' });
      assert.deepStrictEqual(skill.files, ['.claude/skills/e2e-app-checks/SKILL.md']);
    });
  });

  await test('Write Handoff Note opens the facts of the last session', async () => {
    await vscode.commands.executeCommand('tokalator.writeHandoff', { open: true });
    const text = vscode.window.activeTextEditor.document.getText();
    assert.ok(text.startsWith('# Handoff') && text.includes('first prompt') && text.includes('Last ask: third prompt'), text);
    await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
  });

  await test('Check Agent Instructions reports a stale path', async () => {
    fs.writeFileSync(path.join(root, 'CLAUDE.md'), '# App\n\nSee `src/gone.ts`.\n');
    await withAgent(async () => {
      const r = await vscode.commands.executeCommand('tokalator.instructionsDoctor');
      assert.ok(r.findings.some(f => f.kind === 'stale-path' && f.text.includes('src/gone.ts')), JSON.stringify(r.findings));
    });
    await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
  });

  await test('Hide Large Files from Agents adds the picked rules and keeps the rest', async () => {
    const settings = path.join(root, '.claude/settings.json');
    const before = JSON.parse(fs.readFileSync(settings, 'utf8')).permissions.deny;
    const original = vscode.window.showQuickPick;
    vscode.window.showQuickPick = async items => items.filter(i => i.path === 'big/corpus.txt');
    try {
      await withAgent(() => vscode.commands.executeCommand('tokalator.contextIgnore'));
    } finally { vscode.window.showQuickPick = original; }
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(settings, 'utf8')).permissions.deny, [...before, 'Read(./big/corpus.txt)']);
  });

  await test('Claude Code hooks: pause, resume and report from the settings files', async () => {
    fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
    const settings = path.join(root, '.claude', 'settings.json');
    const before = fs.existsSync(settings) ? JSON.parse(fs.readFileSync(settings, 'utf8')) : {};
    fs.writeFileSync(settings, JSON.stringify({ ...before, hooks: { PostTooluse: [{ hooks: [{ type: 'command', command: 'echo hi' }] }] } }, null, 2));
    const info = vscode.window.showInformationMessage;
    vscode.window.showInformationMessage = async () => undefined;
    try {
      await vscode.commands.executeCommand('tokalator.toggleHooksPause');
      assert.strictEqual(JSON.parse(fs.readFileSync(path.join(root, '.claude', 'settings.local.json'), 'utf8')).disableAllHooks, true);
      await vscode.commands.executeCommand('tokalator.toggleHooksPause');
      assert.strictEqual(JSON.parse(fs.readFileSync(path.join(root, '.claude', 'settings.local.json'), 'utf8')).disableAllHooks, undefined);
    } finally {
      vscode.window.showInformationMessage = info;
    }
    await vscode.commands.executeCommand('tokalator.hooksReport');
    const doc = await until(() => vscode.workspace.textDocuments.find(d => d.languageId === 'markdown' && d.getText().startsWith('# Claude Code hooks')));
    assert.ok(/"PostTooluse" is not a Claude Code hook event/.test(doc.getText()), doc.getText().slice(0, 500));
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(settings, 'utf8')).permissions, before.permissions, 'other settings untouched');
  });

  await test('refresh pricing command completes', async () => {
    await vscode.commands.executeCommand('tokalator.refreshPricing');
  });

  const cfg = () => vscode.workspace.getConfiguration('tokalator');
  const dash = cond => until(() => posted.slice().reverse().find(m => m.type === 'snapshot' && cond(m.data)), 20000);

  await test('tokalator.model setting switches the model the dashboard shows', async () => {
    await cfg().update('model', 'claude-haiku-4.5', vscode.ConfigurationTarget.Global);
    const s = await settle(api, x => x.modelId === 'claude-haiku-4.5');
    assert.strictEqual(s.windowCapacity, 200000);
    assert.strictEqual(s.costEstimate.inputCostPerMTok, 1);
    const d = await dash(x => x.modelId === 'claude-haiku-4.5');
    assert.strictEqual(d.data.modelLabel, 'Claude Haiku 4.5');
    assert.strictEqual(d.data.windowCapacity, 200000);
  });

  await test('tokalator.windowSize overrides the window and 0 restores the model window', async () => {
    await cfg().update('windowSize', 50000, vscode.ConfigurationTarget.Global);
    await settle(api, x => x.windowCapacity === 50000);
    await dash(x => x.windowCapacity === 50000 && x.modelId === 'claude-haiku-4.5');
    await cfg().update('windowSize', 0, vscode.ConfigurationTarget.Global);
    await settle(api, x => x.windowCapacity === 200000);
  });

  await test('dashboard switchModel changes the model and the setting; unknown ids are ignored', async () => {
    await api.dashboard.handleMessage({ command: 'switchModel', modelId: 'claude-sonnet-5-5' });
    const s = await settle(api, x => x.modelId === 'claude-sonnet-5-5');
    assert.strictEqual(s.windowCapacity, 1000000);
    assert.strictEqual(s.costEstimate.inputCostPerMTok, 2);
    assert.strictEqual(cfg().get('model'), 'claude-sonnet-5-5');
    await api.dashboard.handleMessage({ command: 'switchModel', modelId: 'no-such-model' });
    assert.strictEqual(api.monitor.getActiveModel().id, 'claude-sonnet-5-5');
  });

  await test('a Claude Code session that switches model mid-session shows that model for the session and keeps the hand-picked budget model', async () => {
    const now = Date.now();
    fs.appendFileSync(process.env.TOKALATOR_E2E_SESSION_LOG, [
      JSON.stringify({ type: 'user', uuid: 'u9', timestamp: new Date(now - 500).toISOString(), sessionId: 'e2e', isSidechain: false, origin: { kind: 'human' }, message: { role: 'user', content: 'switch' } }),
      JSON.stringify({ type: 'assistant', uuid: 'a9', timestamp: new Date(now).toISOString(), sessionId: 'e2e', cwd: root, entrypoint: 'claude-vscode', isSidechain: false, perTurnEffort: 'low', effort: 'low', message: { id: 'msg_9', model: 'claude-haiku-4-5-20251001', usage: { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 40000, cache_creation_input_tokens: 0 } } }),
    ].join('\n') + '\n');
    const d = await until(() => posted.slice().reverse().find(m => m.data && m.data.claudeCode && m.data.claudeCode.session && m.data.claudeCode.session.modelId === 'claude-haiku-4.5'), 40000);
    const ses = d.data.claudeCode.session;
    assert.strictEqual(ses.model, 'Claude Haiku 4.5');
    assert.strictEqual(ses.contextWindow, 200000);
    assert.strictEqual(ses.contextTokens, 41000);
    const last = ses.turns[ses.turns.length - 1];
    assert.ok(Math.abs(last.cost - (1000 * 1 + 40000 * 0.1 + 100 * 5) / 1e6) < 1e-9, 'last turn is priced at Haiku 4.5: ' + last.cost);
    assert.strictEqual(d.data.modelChosenByYou, true, 'the model picked by hand in the previous test is still held');
    assert.strictEqual(api.monitor.getActiveModel().id, 'claude-sonnet-5-5', 'a hand-picked budget model holds for 30 minutes');
    assert.strictEqual(cfg().get('model'), 'claude-sonnet-5-5', 'an automatic switch leaves the setting alone');
    const ins = await until(() => posted.slice().reverse().find(m => m.data && m.data.insights && m.data.insights.effort === 'low'), 40000);
    assert.strictEqual(ins.data.insights.model, 'claude-haiku-4-5-20251001');
  });

  fs.writeFileSync(process.env.TOKALATOR_E2E_REPORT, JSON.stringify(results, null, 2));
  const failed = results.filter(r => !r.ok);
  if (failed.length) throw new Error(`${failed.length} e2e test(s) failed: ${failed.map(f => f.name).join('; ')}`);
};
