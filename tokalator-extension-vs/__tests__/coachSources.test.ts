import {
  commandAvailable, compareVersions, findCommand, latestVersion, parseChangelog, parseCommands, parseItem,
} from '../src/core/coach/sources.pure';
import {
  itemTitle, modelLabel, relevantItems, skippedVersions, updatesReport, usageProfile, hasUpdate, RELEVANT_ITEMS, TITLE_MAX,
} from '../src/core/coach/updates.pure';

export const CHANGELOG = `# Changelog

## 2.1.12

- Added \`/goal\` progress to the footer
- [VSCode] Fixed the diff view losing focus after a permission prompt
- Windows: Fixed path quoting in Bash commands
- Fixed \`github\` MCP tools timing out on reconnect; the limit is now 60 s
- Improved Opus 5.5 thinking budget handling
- Hooks: Added a \`PostToolUse\` matcher
  that also matches MCP tools

## 2.1.11
* Removed \`/vim\`; use \`/config\` instead
- Self-hosted runner: Fixed setup failing on large repositories
- Fixed a typo in the welcome screen

## [2.1.10] - 2026-01-01
- Added support for PDFs in the Read tool
- Something without a kind word

### 2.1.9
- Fixed an old bug
`;

export const COMMANDS = `# Commands

Intro text with \`/clear\` that is not a table row.

| Command | Purpose |
| :- | :- |
| \`/autocompact [auto\\|<tokens>]\` | Set the auto-compact window. Pass a size such as \`500k\`. Requires Claude Code v2.1.221 or later |
| \`/clear [name]\` | Start a new conversation with empty context. Pass a name to label it. Aliases: \`/reset\`, \`/new\` |
| \`/mcp [reconnect (<server>\\|all)\\|enable\\|disable [<server>\\|all]]\` | Manage [MCP server](https://example.com/mcp) connections and OAuth authentication. Run with no argument |
| \`/vim\` | Removed in v2.1.92. To toggle Vim mode, use \`/config\` |
| \`/design consent\`, \`/design revoke\` | Grant access to Claude Design, or withdraw it |
| \`/auto-mode-setup\` | Draft entries. On a Pro plan, requires Claude Code v2.1.228 or later, or v2.1.233 or later on native Windows |
| \`/fewer-permission-prompts\` | **[Skill](https://example.com/skills).** Scan your transcripts for common read-only calls. Then add an allowlist |
`;

describe('compareVersions', () => {
  it('orders numerically, not lexically', () => {
    expect(compareVersions('2.1.10', '2.1.9')).toBe(1);
    expect(compareVersions('2.1.9', '2.1.10')).toBe(-1);
    expect(compareVersions('v2.1.9', '2.1.9')).toBe(0);
    expect(compareVersions('2.2', '2.1.99')).toBe(1);
  });

  it('puts a prerelease before its release', () => {
    expect(compareVersions('2.1.9-beta.1', '2.1.9')).toBe(-1);
    expect(compareVersions('2.1.9', '2.1.9-beta.1')).toBe(1);
  });
});

describe('parseChangelog', () => {
  const entries = parseChangelog(CHANGELOG);

  it('reads every version heading, bracketed or not, and ignores the title', () => {
    expect(entries.map(e => e.version)).toEqual(['2.1.12', '2.1.11', '2.1.10', '2.1.9']);
    expect(latestVersion(entries)).toBe('2.1.12');
  });

  it('classifies items and splits off scope prefixes', () => {
    const items = entries[0].items;
    expect(items.map(i => i.kind)).toEqual(['added', 'fixed', 'fixed', 'fixed', 'improved', 'added']);
    expect(items[1]).toEqual({ kind: 'fixed', scope: 'VSCode', text: 'Fixed the diff view losing focus after a permission prompt' });
    expect(items[2].scope).toBe('Windows');
    expect(entries[1].items[1].scope).toBe('Self-hosted runner');
    expect(entries[1].items[0].kind).toBe('removed');
    expect(entries[2].items[1].kind).toBe('other');
  });

  it('joins indented continuation lines and accepts * bullets', () => {
    expect(entries[0].items[5].text).toBe('Added a `PostToolUse` matcher that also matches MCP tools');
    expect(entries[1].items).toHaveLength(3);
  });

  it('does not take a sentence-case word followed by a colon in the text for a scope', () => {
    expect(parseItem('Fixed the thing: it works').scope).toBeUndefined();
  });
});

describe('parseCommands', () => {
  const cmds = parseCommands(COMMANDS);

  it('reads table rows only, with escaped pipes in arguments', () => {
    expect(cmds.map(c => c.name)).toEqual(['/autocompact', '/clear', '/mcp', '/vim', '/design', '/auto-mode-setup', '/fewer-permission-prompts']);
    expect(cmds[0].args).toBe('[auto|<tokens>]');
    expect(cmds[2].args).toContain('disable [<server>|all]');
  });

  it('reads removal, minimum version and aliases', () => {
    expect(cmds[0].addedIn).toBe('2.1.221');
    expect(cmds[3].removedIn).toBe('2.1.92');
    expect(cmds[5].addedIn).toBe('2.1.228');
    expect(cmds[1].aliases).toEqual(['/reset', '/new']);
    expect(findCommand(cmds, '/reset')?.name).toBe('/clear');
  });

  it('keeps a plain first sentence as the summary', () => {
    expect(cmds[2].summary).toBe('Manage MCP server connections and OAuth authentication.');
    expect(cmds[3].summary).toBe('To toggle Vim mode, use `/config`');
    expect(cmds[6].summary).toBe('Scan your transcripts for common read-only calls.');
  });

  it('gates a command by the installed version', () => {
    expect(commandAvailable(cmds, '/autocompact', '2.1.221')).toBe(true);
    expect(commandAvailable(cmds, '/autocompact', '2.1.220')).toBe(false);
    expect(commandAvailable(cmds, '/autocompact', null)).toBe(false);
    expect(commandAvailable(cmds, '/vim', '2.1.91')).toBe(true);
    expect(commandAvailable(cmds, '/vim', '2.1.92')).toBe(false);
    expect(commandAvailable(cmds, '/clear', null)).toBe(true);
    expect(commandAvailable(cmds, '/btw', '9.9.9')).toBe(false);
    expect(commandAvailable(cmds, '/mcp', '2.1.1', /disable/)).toBe(true);
    expect(commandAvailable(cmds, '/clear', '2.1.1', /disable/)).toBe(false);
  });

  it('survives drift: empty input, no table, odd rows', () => {
    expect(parseCommands('')).toEqual([]);
    expect(parseCommands('| `notacommand` | x |\n| `/ok` |')).toEqual([{ name: '/ok', args: '', summary: '', aliases: [] }]);
    expect(parseChangelog('no headings\n- stray bullet')).toEqual([]);
  });
});

const line = (o: Record<string, unknown>) => JSON.stringify({ sessionId: 's1', cwd: '/Users/me/app', ...o });

export const PROFILE_LINES = [
  line({ type: 'user', timestamp: '2026-11-01T10:00:00Z', version: '2.1.10', message: { content: '<command-name>/goal</command-name>' }, origin: { kind: 'human' } }),
  line({ type: 'user', timestamp: '2026-11-01T10:01:00Z', version: '2.1.10', message: { content: [{ type: 'text', text: '<command-name>/vim</command-name>' }] } }),
  line({ type: 'assistant', timestamp: '2026-11-02T10:00:00Z', version: '2.1.11', entrypoint: 'claude-vscode', message: { id: 'm1', model: 'claude-opus-5-5', content: [
    { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } },
    { type: 'tool_use', id: 't2', name: 'mcp__github__get_issue', input: {} },
    { type: 'tool_use', id: 't3', name: 'Skill', input: { skill: 'vercel:deploy' } },
    { type: 'tool_use', id: 't4', name: 'Read', input: {} },
  ] } }),
  line({ type: 'assistant', timestamp: '2026-11-02T10:00:00Z', version: '2.1.11', message: { id: 'm1', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: {} }] } }),
  line({ type: 'attachment', timestamp: '2026-11-02T10:00:01Z', attachment: { type: 'hook_success', hookEvent: 'PostToolUse', content: 'secret output' } }),
  line({ type: 'attachment', timestamp: '2026-11-02T10:00:01Z', attachment: { type: 'mcp_instructions_delta', addedNames: ['linear'], addedBlocks: ['x'] } }),
  line({ type: 'assistant', timestamp: '2026-10-30T10:00:00Z', version: '2.0.1', message: { id: 'm0', model: '<synthetic>', content: [] } }),
  'not json',
];

describe('usageProfile', () => {
  const p = usageProfile(PROFILE_LINES);

  it('takes the installed version from the newest line', () => {
    expect(p.installed).toBe('2.1.11');
  });

  it('counts tools, MCP servers, skills, plugins, hooks, commands, models and clients without duplicates', () => {
    expect(p.tools).toEqual({ Bash: 1, Skill: 1, Read: 1 });
    expect(p.mcpServers).toEqual({ github: 1, linear: 0 });
    expect(p.skills).toEqual({ 'vercel:deploy': 1 });
    expect(p.plugins).toEqual({ vercel: 1 });
    expect(p.hooks).toEqual({ PostToolUse: 1 });
    expect(p.commands).toEqual({ '/goal': 1, '/vim': 1 });
    expect(p.models).toEqual({ 'claude-opus-5-5': 1 });
    expect(p.entrypoints).toEqual({ 'claude-vscode': 1 });
    expect(p.windows).toBe(false);
  });

  it('keeps no prompt or tool output text', () => {
    expect(JSON.stringify(p)).not.toMatch(/secret|"ls"/);
  });
});

describe('updates', () => {
  const changelog = parseChangelog(CHANGELOG);
  const commands = parseCommands(COMMANDS);
  const p = usageProfile(PROFILE_LINES);

  it('lists the versions after the installed one, newest first', () => {
    expect(skippedVersions(changelog, '2.1.10').map(e => e.version)).toEqual(['2.1.12', '2.1.11']);
    expect(skippedVersions(changelog, '2.1.12')).toEqual([]);
    expect(skippedVersions(changelog, null)).toEqual([]);
  });

  it('ranks items by what the user uses and drops other platforms and surfaces', () => {
    const items = relevantItems(skippedVersions(changelog, '2.1.10'), p);
    const texts = items.map(i => i.text);
    expect(texts).not.toContain('Fixed path quoting in Bash commands');
    expect(texts).not.toContain('Fixed setup failing on large repositories');
    expect(texts).not.toContain('Fixed a typo in the welcome screen');
    expect(items[0]).toMatchObject({ kind: 'removed', reason: { kind: 'command', name: '/vim', count: 1 } });
    expect(items[1]).toMatchObject({ kind: 'added', reason: { kind: 'command', name: '/goal', count: 1 } });
    expect(items.find(i => i.text.startsWith('Fixed `github`'))?.reason).toEqual({ kind: 'mcp', name: 'github', count: 1 });
    expect(items.find(i => i.text.startsWith('Improved Opus'))?.reason).toEqual({ kind: 'model', name: 'Opus 5.5', count: 1 });
    expect(items.find(i => i.text.includes('PostToolUse'))?.reason).toEqual({ kind: 'hooks', name: 'PostToolUse', count: 1 });
    expect(texts).not.toContain('Fixed the diff view losing focus after a permission prompt');
    expect(relevantItems(parseChangelog('## 9.9.9\n- [VSCode] Added a diff toolbar\n'), p)[0].reason).toEqual({ kind: 'client', name: 'VSCode', count: 1 });
  });

  it('returns at most three items, the relevant count and the rest', () => {
    const r = updatesReport(changelog, commands, { ...p, installed: '2.1.10' });
    expect(r.latest).toBe('2.1.12');
    expect(r.versions).toEqual(['2.1.12', '2.1.11']);
    expect(r.items).toHaveLength(RELEVANT_ITEMS);
    expect(r.totalItems).toBe(9);
    expect(r.rest).toBe(6);
    expect(r.relevantCount).toBeGreaterThan(RELEVANT_ITEMS);
    expect(hasUpdate(r)).toBe(true);
  });

  it('shows one item per reason before repeating a reason', () => {
    const entries = parseChangelog('## 9.9.9\n- Added `/goal` A\n- Added `/goal` B\n- Added `github` C\n- Fixed `/goal` D\n');
    const r = updatesReport(entries, [], { ...p, installed: '9.9.8' });
    expect(r.items.map(i => i.text)).toEqual(['Added `/goal` A', 'Added `github` C', 'Added `/goal` B']);
    expect(r.relevantCount).toBe(4);
  });

  it('reports no update when current', () => {
    const r = updatesReport(changelog, commands, { ...p, installed: '2.1.12' });
    expect(hasUpdate(r)).toBe(false);
    expect(r.items).toEqual([]);
  });

  it('flags commands the user typed that the page marks removed', () => {
    expect(updatesReport(changelog, commands, p).removed).toEqual([{ name: '/vim', removedIn: '2.1.92', uses: 1, gone: false }]);
  });

  it('matches broad topics only in the subject of an item, specific names anywhere', () => {
    const entries = parseChangelog('## 9.9.9\n- Changed the footer background in dark themes and narrow terminals, which also lines up rows of MCP tools in the list\n- Fixed a crash on start when the `github` server sent an empty list of tools back\n');
    const items = relevantItems(entries, p);
    expect(items).toHaveLength(1);
    expect(items[0].reason).toEqual({ kind: 'mcp', name: 'github', count: 1 });
  });

  it('keeps Windows items for Windows users', () => {
    const items = relevantItems(parseChangelog('## 9.9.9\n- Windows: Changed path quoting in Bash commands\n'), { ...p, windows: true, tools: { Bash: 4 } });
    expect(items.some(i => i.text === 'Changed path quoting in Bash commands')).toBe(true);
  });

  it('shortens titles to one line', () => {
    const long = 'Fixed a very long description of a problem that keeps going well past the limit of the line';
    expect(itemTitle(long).length).toBeLessThanOrEqual(TITLE_MAX);
    expect(itemTitle(long).endsWith('…')).toBe(true);
    expect(itemTitle('Fixed `/mcp` login on retired clients; it now says why (anthropics/claude-code#123)')).toBe('Fixed `/mcp` login on retired clients');
  });

  it('labels Claude model ids', () => {
    expect(modelLabel('claude-opus-5-5')).toBe('Opus 5.5');
    expect(modelLabel('claude-sonnet-5')).toBe('Sonnet 5');
    expect(modelLabel('claude-opus-4.8')).toBe('Opus 4.8');
    expect(modelLabel('gpt-5')).toBeNull();
  });
});
