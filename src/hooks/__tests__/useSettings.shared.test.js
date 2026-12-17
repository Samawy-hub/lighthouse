import { describe, it, expect, beforeEach, vi } from 'vitest';

const store = new Map();
vi.stubGlobal('localStorage', {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
});

const {
  applySettingsUpdate,
  getCurrentSettings,
  subscribeSettings,
  __resetSettingsStoreForTests,
} = await import('../useSettings');
const { SETTINGS_STORAGE_KEY } = await import('../../constants/defaults');

describe('shared settings store', () => {
  beforeEach(() => {
    store.clear();
    __resetSettingsStoreForTests();
  });

  it('one update reaches every reader and every listener', () => {
    const seen = [];
    const off1 = subscribeSettings(() => seen.push('a'));
    const off2 = subscribeSettings(() => seen.push('b'));
    applySettingsUpdate({ score: { mode: 'v2' } });
    expect(getCurrentSettings().score.mode).toBe('v2');
    expect(seen).toEqual(['a', 'b']);
    off1(); off2();
  });

  it('keeps the rest of a section when one key changes', () => {
    applySettingsUpdate({ score: { mode: 'indicators' } });
    expect(getCurrentSettings().score.weights.trackedTime).toBe(0.4);
  });

  it('saves to localStorage so the sync code reads the same values', () => {
    applySettingsUpdate({ schedule: { maxDailyHours: 7 } });
    const saved = JSON.parse(store.get(SETTINGS_STORAGE_KEY));
    expect(saved.schedule.maxDailyHours).toBe(7);
  });
});
