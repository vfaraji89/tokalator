import { applyRemotePayload, findModel, resetToBundled } from '../src/core/catalogStore';

describe('remote catalog payload', () => {
  afterEach(() => resetToBundled());
  const payload = (models: object[]) => ({ schemaVersion: 2, updatedAt: '2099-01-01T00:00:00Z', models }) as any;

  it('does not price a new model that arrives without a price or window', () => {
    applyRemotePayload(payload([{ id: 'claude-zeta-9', label: 'Claude Zeta 9' }]));
    expect(findModel('claude-zeta-9')).toBeUndefined();
  });

  it('adds a complete new model and overrides a known one', () => {
    applyRemotePayload(payload([
      { id: 'claude-zeta-9', provider: 'anthropic', contextWindow: 500000, inputCostPerMTok: 1, outputCostPerMTok: 2 },
      { id: 'claude-opus-5-5', inputCostPerMTok: 3 },
    ]));
    expect(findModel('claude-zeta-9')).toMatchObject({ contextWindow: 500000, inputCostPerMTok: 1, outputCostPerMTok: 2 });
    expect(findModel('claude-opus-5-5')).toMatchObject({ inputCostPerMTok: 3, outputCostPerMTok: 20, contextWindow: 1000000 });
  });

  it('ignores models of other providers', () => {
    applyRemotePayload(payload([{ id: 'other-1', provider: 'openai', contextWindow: 500000, inputCostPerMTok: 1, outputCostPerMTok: 2 }]));
    expect(findModel('other-1')).toBeUndefined();
  });

  it('ignores non-numeric or negative values on a known model', () => {
    applyRemotePayload(payload([{ id: 'claude-opus-5-5', inputCostPerMTok: 'free', contextWindow: -1, outputCostPerMTok: Number.NaN }]));
    expect(findModel('claude-opus-5-5')).toMatchObject({ inputCostPerMTok: 4, outputCostPerMTok: 20, contextWindow: 1000000 });
  });

  it('ignores a price list older than the bundled one', () => {
    const before = findModel('claude-opus-5-5')!.inputCostPerMTok;
    applyRemotePayload({ ...payload([{ id: 'claude-opus-5-5', inputCostPerMTok: before + 1 }]), updatedAt: '2026-10-10T00:00:00Z' });
    expect(findModel('claude-opus-5-5')!.inputCostPerMTok).toBe(before);
  });
});
