import { HarnessSessionCollector, parseSessions, splitSkillListing, mcpServerOf } from '../src/core/harness/session.pure';
import { assistant, costState, count, deferredDelta, instructions, line, mcpDelta, nestedMemory, shape, skillListing, toolResult, toolUse } from './harnessFixtures';

describe('splitSkillListing', () => {
  it('keeps continuation lines with their skill', () => {
    const map = splitSkillListing('- alpha: one\n  more about alpha\n- beta: two', ['alpha', 'beta']);
    expect(map.get('alpha')).toBe('- alpha: one\n  more about alpha');
    expect(map.get('beta')).toBe('- beta: two');
  });

  it('assigns entries whose prefix does not match the name in order', () => {
    const map = splitSkillListing('- alpha: one\n- odd entry text', ['alpha', 'gamma']);
    expect(map.get('gamma')).toBe('- odd entry text');
  });
});

describe('HarnessSessionCollector', () => {
  it('reads skills, MCP blocks, deferred tools, instructions, memory and the request shape', () => {
    const [s] = parseSessions([
      skillListing('s1', ['alpha', 'plug:beta']),
      mcpDelta('s1', ['docs', 'browser'], ['## docs\nuse docs', '## browser\nuse browser']),
      deferredDelta('s1', ['mcp__docs__search', 'WebFetch'], { needsAuthMcpServers: ['vault'], surfacedDefinitions: [{ name: 'mcp__docs__search', listing: 'x', definition: { d: 1 } }] }),
      instructions('s1', [{ path: '/work/app/CLAUDE.md', type: 'Project', content: 'rules' }, { path: '/mem/MEMORY.md', type: 'AutoMem', content: 'notes' }]),
      nestedMemory('s1', '/work/app/sub/CLAUDE.md', 'nested'),
      shape('s1', [{ name: 'Read', description: 'read files' }], ['system text']),
    ].join('\n'));
    expect([...s.skills.keys()]).toEqual(['alpha', 'plug:beta']);
    expect(s.mcpBlocks.get('browser')).toContain('use browser');
    expect(s.deferredLines.has('WebFetch')).toBe(true);
    expect(s.surfacedDefinitions.get('mcp__docs__search')).toBe('{"d":1}');
    expect([...s.needsAuth]).toEqual(['vault']);
    expect([...s.instructionFiles.values()].map(f => f.type)).toEqual(['Project', 'AutoMem', 'Project']);
    expect(s.tools[0].name).toBe('Read');
    expect(s.system).toEqual(['system text']);
  });

  it('keeps one copy of an instruction file that is attached again', () => {
    const file = { path: '/work/app/CLAUDE.md', type: 'Project', content: 'old' };
    const [s] = parseSessions([instructions('s1', [file]), instructions('s1', [{ ...file, content: 'new' }])].join('\n'));
    expect([...s.instructionFiles.values()]).toEqual([{ type: 'Project', content: 'new' }]);
  });

  it('drops MCP servers listed in removedNames', () => {
    const [s] = parseSessions([mcpDelta('s1', ['docs'], ['## docs']), mcpDelta('s1', [], [], ['docs'])].join('\n'));
    expect(s.mcpBlocks.size).toBe(0);
  });

  it('counts main-chain requests once per message id and dedupes tool uses', () => {
    const use = toolUse('t1', 'Skill', { skill: 'alpha' });
    const [s] = parseSessions([
      assistant('s1', 'm1', [use]),
      assistant('s1', 'm1', [use]),
      assistant('s1', 'm2', [toolUse('t2', 'mcp__docs__search')], { attributionSkill: 'alpha', attributionMcpServer: 'docs' }),
      assistant('s1', 'm3', [], { isSidechain: true }),
    ].join('\n'));
    expect(s.requests).toBe(2);
    expect(s.toolUses.map(t => t.id)).toEqual(['t1', 't2']);
    expect(s.skillUses.get('alpha')).toBe(1);
    expect(s.mcpUses.get('docs')).toBe(1);
    expect([...s.attributedSkills]).toEqual(['alpha']);
  });

  it('records tool result tokens, errors and persisted size without keeping the text', () => {
    const c = new HarnessSessionCollector(count);
    c.addLine(toolResult('s1', 't1', 'x'.repeat(400), true, { persistedOutputSize: 90000 }));
    const r = c.all[0].toolResults.get('t1')!;
    expect(r).toMatchObject({ isError: true, chars: 400, tokens: 100, persistedSize: 90000 });
    expect(JSON.stringify(r)).not.toContain('xxxx');
  });

  it('reads cost-state', () => {
    const [s] = parseSessions(costState('s1', 1.5, { 'claude-opus-5-5': 1.5 }));
    expect(s.costState).toEqual({ totalCostUSD: 1.5, modelUsage: { 'claude-opus-5-5': { costUSD: 1.5 } }, at: '' });
  });

  it('ignores unknown records, bad JSON, missing fields and account records', () => {
    const [s] = parseSessions([
      'not json',
      line({ type: 'brand-new-record', sessionId: 's1' }),
      line({ type: 'attachment', sessionId: 's1', attachment: { type: 'skill_listing' } }),
      line({ type: 'session-owner', sessionId: 's1', accountUuid: 'acct-123', organizationUuid: 'org-456' }),
      line({ type: 'attachment', sessionId: 's1', attachment: { type: 'session_context', userEmail: 'person@example.com' } }),
      line({ type: 'assistant', sessionId: 's1' }),
    ].join('\n'));
    expect(s.skills.size).toBe(0);
    expect(s.requests).toBe(0);
    const dump = JSON.stringify(s, (_k, v) => (v instanceof Map ? [...v] : v instanceof Set ? [...v] : v));
    expect(dump).not.toMatch(/acct-123|org-456|person@example.com/);
  });

  it('maps MCP tool names to servers', () => {
    expect(mcpServerOf('mcp__claude-in-chrome__navigate')).toBe('claude-in-chrome');
    expect(mcpServerOf('Read')).toBeNull();
  });
});
