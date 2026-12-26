import {
  burnPerHour, claudeLimits, effortCosts, forecastWindow, limitsSnapshot, newAlerts,
  statuslineInstalled, stretchOptions, type Profile, type WindowInput,
} from '../src/core/trends/limits.pure';
import { mergeLimitSnapshot } from '../src/core/trends/plans.pure';

const NOW = Date.UTC(2026, 10, 20, 14, 0);
const min = (m: number) => NOW + m * 60_000;
const win = (over: Partial<WindowInput>): WindowInput => ({ agent: 'claude-code', window: '5h', samples: [], resetsAt: min(120), ...over });

describe('burn rate', () => {
  it('is the percentage points per hour across the last 30 minutes', () => {
    expect(burnPerHour([{ at: min(-20), used: 40 }, { at: min(-10), used: 50 }, { at: NOW, used: 60 }], NOW)).toBe(60);
    expect(burnPerHour([{ at: min(-45), used: 0 }, { at: min(-20), used: 40 }, { at: NOW, used: 60 }], NOW)).toBe(60);
  });

  it('needs at least 15 minutes of samples', () => {
    expect(burnPerHour([{ at: min(-10), used: 40 }, { at: NOW, used: 60 }], NOW)).toBeNull();
    expect(burnPerHour([{ at: NOW, used: 60 }], NOW)).toBeNull();
  });

  it('starts over after a reset inside the window', () => {
    const s = [{ at: min(-28), used: 90 }, { at: min(-25), used: 95 }, { at: min(-20), used: 2 }, { at: NOW, used: 12 }];
    expect(burnPerHour(s, NOW)).toBe(30);
  });
});

describe('window forecast', () => {
  const turns = [min(-18), min(-12), min(-6), min(-1)];

  it('watch: 60% used at 60 points an hour hits in 40 minutes, before the reset in 2 hours', () => {
    const f = forecastWindow(win({ samples: [{ at: min(-20), used: 40 }, { at: NOW, used: 60 }] }), NOW, turns);
    expect(f).toEqual({
      agent: 'claude-code', window: '5h', usedPercent: 60, resetsAt: min(120), resetInMinutes: 120,
      recorded: { usedPercent: true, resetsAt: true },
      burnPerHour: 60, hitAt: min(40), hitsBeforeReset: true, minutesLeft: 40, turnsLeft: 8, estimated: true, level: 'watch',
    });
  });

  it('wrap up: 85% at 60 points an hour leaves 15 minutes', () => {
    const f = forecastWindow(win({ samples: [{ at: min(-20), used: 65 }, { at: NOW, used: 85 }] }), NOW, turns);
    expect(f.minutesLeft).toBe(15);
    expect(f.turnsLeft).toBe(3);
    expect(f.level).toBe('wrap-up');
  });

  it('wrap up on turns: 5 or fewer turns left even with time to spare', () => {
    const f = forecastWindow(win({ samples: [{ at: min(-20), used: 50 }, { at: NOW, used: 60 }] }), NOW, [min(-1)]);
    expect(f.burnPerHour).toBe(30);
    expect(f.minutesLeft).toBe(80);
    expect(f.turnsLeft).toBe(4);
    expect(f.level).toBe('wrap-up');
  });

  it('warns at exactly 20 minutes or 5 turns, not one past', () => {
    const at = (used: number, turnTimes: number[] = []) => forecastWindow(win({ samples: [{ at: min(-20), used: used - 20 }, { at: NOW, used }] }), NOW, turnTimes);
    expect([at(80).minutesLeft, at(80).level]).toEqual([20, 'wrap-up']);
    expect([at(79).minutesLeft, at(79).level]).toEqual([21, 'watch']);
    expect([at(50, turns.slice(0, 2)).turnsLeft, at(50, turns.slice(0, 2)).level]).toEqual([5, 'wrap-up']);
    expect([at(40, turns.slice(0, 2)).turnsLeft, at(40, turns.slice(0, 2)).level]).toEqual([6, 'watch']);
  });

  it('ok when the reset comes first', () => {
    const f = forecastWindow(win({ samples: [{ at: min(-20), used: 40 }, { at: NOW, used: 60 }], resetsAt: min(30) }), NOW, turns);
    expect(f.hitsBeforeReset).toBe(false);
    expect(f.level).toBe('ok');
  });

  it('hit at 100% with the reset countdown', () => {
    const f = forecastWindow(win({ samples: [{ at: NOW, used: 100 }], resetsAt: min(95) }), NOW);
    expect(f).toMatchObject({ level: 'hit', usedPercent: 100, resetInMinutes: 95, burnPerHour: null, minutesLeft: null });
    expect(forecastWindow(win({ samples: [{ at: NOW, used: 40 }], reached: true }), NOW).level).toBe('hit');
  });

  it('a passed reset means the window starts empty', () => {
    const f = forecastWindow(win({ samples: [{ at: min(-60), used: 97 }], resetsAt: min(-5) }), NOW);
    expect(f).toMatchObject({ usedPercent: 0, resetsAt: null, level: 'ok' });
  });

  it('no burn: nothing projected', () => {
    const f = forecastWindow(win({ samples: [{ at: min(-20), used: 60 }, { at: NOW, used: 60 }] }), NOW, turns);
    expect(f).toMatchObject({ burnPerHour: 0, minutesLeft: null, hitAt: null, hitsBeforeReset: false, turnsLeft: null, level: 'ok' });
  });
});

describe('stretch', () => {
  const profile: Profile = {
    model: 'claude-opus-5-5', effort: 'high',
    perTurn: { inputTokens: 2000, outputTokens: 1500, cacheReadTokens: 80000, cacheWriteTokens: 4000 },
    rates: { inputCostPerMTok: 5, outputCostPerMTok: 25, cachedInputCostPerMTok: 0.5, cacheWriteCostPerMTok: 6.25 },
    alternatives: [
      { id: 'claude-sonnet-5-5', rates: { inputCostPerMTok: 3, outputCostPerMTok: 15, cachedInputCostPerMTok: 0.3, cacheWriteCostPerMTok: 3.75 } },
      { id: 'claude-fable-5-2', rates: { inputCostPerMTok: 8, outputCostPerMTok: 40, cachedInputCostPerMTok: 0.2, cacheWriteCostPerMTok: 10 } },
    ],
    effortCost: { high: 0.5, medium: 0.25, max: 2 },
  };

  it('prices the session profile: Sonnet at 0.6x and medium effort at half cost', () => {
    expect(stretchOptions(8, profile)).toEqual([
      { kind: 'effort', to: 'medium', turnsLeft: 16, moreTurns: 8, command: '"effortLevel": "medium"', basis: 'estimated' },
      { kind: 'model', to: 'claude-sonnet-5-5', turnsLeft: 13, moreTurns: 5, command: '/model claude-sonnet-5-5', basis: 'estimated' },
    ]);
  });

  it('needs turns left and current rates', () => {
    expect(stretchOptions(null, profile)).toEqual([]);
    expect(stretchOptions(8, { ...profile, rates: undefined })).toEqual([]);
  });

  it('measures effort cost per priced turn from the advisor aggregates', () => {
    const pair = (costUsd: number, pricedTurns: number) => ({ turns: pricedTurns, successes: 0, errorLoops: 0, durationMs: 0, pricedTurns, costUsd, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, thinkingTokens: 0 });
    const state = { version: 1 as const, firstTurnAt: 0, lastTurnAt: 0, counted: {}, classes: {
      lookup: { 'claude-opus-5-5|high': pair(10, 20), 'claude-opus-5-5|medium': pair(3, 10), 'claude-sonnet-5-5|low': pair(1, 10) },
      debug: { 'claude-opus-5-5|high': pair(20, 20) },
    } };
    expect(effortCosts(state, 'claude-opus-5-5')).toEqual({ high: 0.75, medium: 0.3 });
    expect(effortCosts(null, 'x')).toEqual({});
  });
});

describe('agent sources', () => {
  it('Claude Code: says when the statusline is not installed or sends no rate_limits', () => {
    expect(claudeLimits(null, false, NOW)).toEqual({ agent: 'claude-code', source: 'statusline', status: 'not-installed', windows: [], stretch: [] });
    expect(claudeLimits(null, true, NOW).status).toBe('no-data');
    expect(statuslineInstalled(JSON.stringify({ statusLine: { type: 'command', command: 'tokalator statusline' } }))).toBe(true);
    expect(statuslineInstalled(JSON.stringify({ statusLine: { type: 'command', command: '~/bin/line.sh' } }))).toBe(false);
    expect(statuslineInstalled('nope')).toBe(false);
  });

  it('Claude Code: forecasts from the statusline rate_limits history', () => {
    const resets = Math.floor(min(100) / 1000);
    const input = (used: number) => ({ rate_limits: { five_hour: { used_percentage: used, resets_at: resets }, seven_day: { used_percentage: 20, resets_at: resets + 86_400 } } });
    let snap = mergeLimitSnapshot(null, input(40), new Date(min(-20)), '2026-11-20');
    snap = mergeLimitSnapshot(snap, input(50), new Date(min(-10)), '2026-11-20');
    snap = mergeLimitSnapshot(snap, input(60), new Date(NOW), '2026-11-20');
    expect(snap!.history).toEqual([{ at: min(-20), fiveHour: 40, sevenDay: 20 }, { at: min(-10), fiveHour: 50, sevenDay: 20 }, { at: NOW, fiveHour: 60, sevenDay: 20 }]);
    const c = claudeLimits(snap, true, NOW, [min(-15), min(-5)]);
    expect(c.status).toBe('ok');
    expect(c.windows.map(w => [w.window, w.usedPercent, w.burnPerHour, w.minutesLeft, w.turnsLeft, w.level])).toEqual([
      ['5h', 60, 60, 40, 4, 'wrap-up'],
      ['7d', 20, 0, null, null, 'ok'],
    ]);
    expect(c.windows[0].resetsAt).toBe(resets * 1000);
  });
  it('snapshot takes the worst level and alerts once per window and reset', () => {
    const snap = mergeLimitSnapshot(null, { rate_limits: { five_hour: { used_percentage: 100, resets_at: Math.floor(min(30) / 1000) }, seven_day: { used_percentage: 20, resets_at: Math.floor(min(5000) / 1000) } } }, new Date(NOW), '2026-11-20');
    const s = limitsSnapshot([claudeLimits(snap, true, NOW)], NOW);
    expect(s).toMatchObject({ version: 1, level: 'hit', generatedAt: new Date(NOW).toISOString() });
    const seen = new Set<string>();
    expect(newAlerts(s, seen).map(w => `${w.agent}:${w.window}`)).toEqual(['claude-code:5h']);
    expect(newAlerts(s, seen)).toEqual([]);
  });
});
