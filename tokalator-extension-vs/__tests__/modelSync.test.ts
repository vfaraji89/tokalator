import { CLAUDE_CODE_LIVE_MS, MANUAL_HOLD_MS, claudeCodeModelToSync, manualHold } from '../src/core/modelSync.pure';

const now = Date.parse('2026-10-10T12:00:00Z');
const live = { modelId: 'claude-opus-5-5', lastAt: '2026-10-10T11:58:00Z' };

describe('claudeCodeModelToSync', () => {
  test('syncs to the live Claude Code model', () => {
    expect(claudeCodeModelToSync(live, 'claude-fable-5-1', undefined, now)).toBe('claude-opus-5-5');
  });
  test('does nothing when already active', () => {
    expect(claudeCodeModelToSync(live, 'claude-opus-5-5', undefined, now)).toBeNull();
  });
  test('ignores stale sessions', () => {
    const stale = { ...live, lastAt: new Date(now - CLAUDE_CODE_LIVE_MS - 1000).toISOString() };
    expect(claudeCodeModelToSync(stale, 'claude-fable-5-1', undefined, now)).toBeNull();
  });
  test('respects a newer manual or chat switch', () => {
    expect(claudeCodeModelToSync(live, 'gpt-6-luna', Date.parse('2026-10-10T11:59:00Z'), now)).toBeNull();
  });
  test('overrides an older switch', () => {
    expect(claudeCodeModelToSync(live, 'claude-fable-5-1', Date.parse('2026-10-10T09:00:00Z'), now)).toBe('claude-opus-5-5');
  });
  test('ignores models missing from the catalog', () => {
    expect(claudeCodeModelToSync({ ...live, modelId: null }, 'claude-fable-5-1', undefined, now)).toBeNull();
  });
});

describe('a model picked by hand', () => {
  const picked = now - 10 * 60_000;
  const newer = { modelId: 'claude-opus-5-5', lastAt: new Date(now - 60_000).toISOString() };

  test('is held for 30 minutes', () => {
    expect(manualHold({ source: 'manual', timestamp: picked }, now)).toBe(true);
    expect(manualHold({ source: 'manual', timestamp: now - MANUAL_HOLD_MS - 1 }, now)).toBe(false);
    expect(manualHold({ source: 'claude-code', timestamp: picked }, now)).toBe(false);
    expect(manualHold(undefined, now)).toBe(false);
  });

  test('is not replaced by a newer agent message while held', () => {
    expect(claudeCodeModelToSync(newer, 'gpt-6-luna', picked, now, true)).toBeNull();
    expect(claudeCodeModelToSync(newer, 'gpt-6-luna', picked, now, false)).toBe('claude-opus-5-5');
  });
});
