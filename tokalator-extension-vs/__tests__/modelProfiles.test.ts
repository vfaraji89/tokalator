/**
 * Unit tests for extension: core/modelProfiles.ts
 * Tests: model lookup, profile data integrity, provider coverage
 */
import {
  MODEL_PROFILES,
  DEFAULT_MODEL_ID,
  findModel,
  getModel,
  ModelProfile,
} from '../src/core/modelProfiles';

// ============================================
// MODEL_PROFILES data integrity
// ============================================

describe('MODEL_PROFILES', () => {
  it('is non-empty', () => {
    expect(MODEL_PROFILES.length).toBeGreaterThan(0);
  });

  it('covers Anthropic only', () => {
    expect(new Set(MODEL_PROFILES.map((m: ModelProfile) => m.provider))).toEqual(new Set(['anthropic']));
  });

  it('every model has a non-negative cache-read rate at or below its input rate', () => {
    MODEL_PROFILES.forEach((m: ModelProfile) => {
      if (m.cachedInputCostPerMTok === undefined) { return; }
      expect(m.cachedInputCostPerMTok).toBeGreaterThanOrEqual(0);
      expect(m.cachedInputCostPerMTok).toBeLessThanOrEqual(m.inputCostPerMTok);
    });
  });

  it('at least one model is featured', () => {
    expect(MODEL_PROFILES.some((m: ModelProfile) => m.featured)).toBe(true);
  });

  it('all models have positive context window', () => {
    MODEL_PROFILES.forEach((m: ModelProfile) => {
      expect(m.contextWindow).toBeGreaterThan(0);
    });
  });

  it('all models have positive max output', () => {
    MODEL_PROFILES.forEach((m: ModelProfile) => {
      expect(m.maxOutput).toBeGreaterThan(0);
    });
  });

  it('maxOutput < contextWindow for all models', () => {
    MODEL_PROFILES.forEach((m: ModelProfile) => {
      expect(m.maxOutput).toBeLessThanOrEqual(m.contextWindow);
    });
  });

  it('all model IDs are unique', () => {
    const ids = MODEL_PROFILES.map((m: ModelProfile) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('all model labels are unique', () => {
    const labels = MODEL_PROFILES.map((m: ModelProfile) => m.label);
    expect(new Set(labels).size).toBe(labels.length);
  });
});

// ============================================
// DEFAULT_MODEL_ID
// ============================================

describe('DEFAULT_MODEL_ID', () => {
  it('exists in MODEL_PROFILES', () => {
    const found = MODEL_PROFILES.find((m: ModelProfile) => m.id === DEFAULT_MODEL_ID);
    expect(found).toBeDefined();
  });

  it('points at a current Claude model', () => {
    expect(DEFAULT_MODEL_ID).toMatch(/^claude-/);
  });
});

// ============================================
// findModel
// ============================================

describe('findModel', () => {
  it('exact ID match', () => {
    const result = findModel('claude-opus-4.8');
    expect(result?.id).toBe('claude-opus-4.8');
  });

  it('exact label match', () => {
    const result = findModel('Claude Opus 4.8');
    expect(result?.id).toBe('claude-opus-4.8');
  });

  it('case-insensitive match', () => {
    const result = findModel('CLAUDE-OPUS-4.8');
    expect(result?.id).toBe('claude-opus-4.8');
  });

  it('never guesses from a partial name', () => {
    expect(findModel('opus')).toBeUndefined();
    expect(findModel('claude-sonnet-4')).toBeUndefined();
    expect(findModel('claude-opus-4')).toBeUndefined();
  });

  it('matches dashed Claude API ids, dated ids and vendor prefixes', () => {
    expect(findModel('claude-opus-4-6')?.id).toBe('claude-opus-4.6');
    expect(findModel('claude-sonnet-4-6')?.id).toBe('claude-sonnet-4.6');
    expect(findModel('claude-haiku-4-5-20251001')?.id).toBe('claude-haiku-4.5');
    expect(findModel('claude-opus-4-5')?.id).toBe('claude-opus-4.5');
    expect(findModel('anthropic/claude-opus-5-5')?.id).toBe('claude-opus-5-5');
    expect(findModel('us.anthropic.claude-haiku-4-5-20251001-v1:0')?.id).toBe('claude-haiku-4.5');
    expect(findModel('global.anthropic.claude-haiku-4-5-20251001-v1:0')?.id).toBe('claude-haiku-4.5');
    expect(findModel('us-gov.anthropic.claude-haiku-4-5-20251001-v1:0')?.id).toBe('claude-haiku-4.5');
    expect(findModel('claude-opus-4-5@20251101')?.id).toBe('claude-opus-4.5');
    expect(findModel('claude-opus-5-5[1m]')?.id).toBe('claude-opus-5-5');
  });

  it('does not map a newer Claude onto an older one', () => {
    expect(findModel('claude-fable-5-2')?.id).not.toBe('claude-fable-5');
    expect(findModel('claude-mythos-5-2')?.id).not.toBe('claude-mythos-5');
  });

  it('gives every catalog model a distinct key', () => {
    const keys = MODEL_PROFILES.map(m => findModel(m.id)?.id);
    expect(keys).toEqual(MODEL_PROFILES.map(m => m.id));
  });

  it('returns undefined for empty string', () => {
    expect(findModel('')).toBeUndefined();
  });

  it('returns undefined for nonsense', () => {
    expect(findModel('xyzzy')).toBeUndefined();
  });

  it('matches Claude 5.5 by API id and by dotted name', () => {
    expect(findModel('claude-opus-5-5')?.id).toBe('claude-opus-5-5');
    expect(findModel('claude-opus-5.5')?.id).toBe('claude-opus-5-5');
    expect(findModel('Claude Sonnet 5.5')?.id).toBe('claude-sonnet-5-5');
    expect(findModel('claude-opus-5')?.id).toBe('claude-opus-5');
  });

  it('finds Claude Sonnet 4.6', () => {
    expect(findModel('claude-sonnet-4.6')?.provider).toBe('anthropic');
  });

  it('prices the models released since 4.2', () => {
    const fable = findModel('claude-fable-5-2');
    expect([fable?.inputCostPerMTok, fable?.outputCostPerMTok, fable?.cachedInputCostPerMTok]).toEqual([8, 40, 0.2]);
    expect(fable?.contextWindow).toBe(1_000_000);
    expect(findModel('claude-mythos-5-2')?.id).toBe('claude-mythos-5-2');
    expect(findModel('claude-sonnet-4-5-20250929')?.contextWindow).toBe(200_000);
  });
});

// ============================================
// getModel
// ============================================

describe('getModel', () => {
  it('returns exact model for valid ID', () => {
    const model = getModel('claude-sonnet-4.6');
    expect(model.id).toBe('claude-sonnet-4.6');
    expect(model.provider).toBe('anthropic');
  });

  it('falls back to default for unknown ID', () => {
    const model = getModel('nonexistent');
    expect(model.id).toBe(DEFAULT_MODEL_ID);
  });

  it('returns correct context window', () => {
    const opus = getModel('claude-opus-4.8');
    expect(opus.contextWindow).toBe(1_000_000);

    const sonnet = getModel('claude-sonnet-4.6');
    expect(sonnet.contextWindow).toBe(1_000_000);
  });
});
