import { describe, expect, it } from 'vitest';
import { isRuleDataRecent } from '../writing.js';

const NOW = Date.parse('2026-12-23T09:00:00Z');
const SECOND = 1000;
const MINUTE = 60 * SECOND;

// How old each source may be: its own reading interval and 3 minutes. The page hears of a newer live time every 30 s.
const LIMITS = {
  behind: {
    store: 4 * MINUTE, members: 63 * MINUTE, today: 3.5 * MINUTE, older: 63 * MINUTE, timers: 3.5 * MINUTE, leave: 3.5 * MINUTE,
  },
  stuck: { store: 4 * MINUTE, members: 63 * MINUTE, books: 3.5 * MINUTE, services: 3.5 * MINUTE, leave: 3.5 * MINUTE },
};

const statusOf = (rule, own = {}) => ({
  ...Object.fromEntries(Object.keys(LIMITS[rule]).map((name) => [name, { at: NOW, state: 'ok', code: null }])),
  ...own,
});

describe('isRuleDataRecent', () => {
  for (const [rule, limits] of Object.entries(LIMITS)) {
    for (const [name, limit] of Object.entries(limits)) {
      it(`${rule}: ${name} at its limit, past it, in the future, and not read`, () => {
        const check = (at, state = 'ok') => isRuleDataRecent(rule, statusOf(rule, { [name]: { at, state, code: null } }), NOW);
        expect(check(NOW)).toBe(true);
        expect(check(NOW - limit)).toBe(true);
        expect(check(NOW - limit - 1)).toBe(false);
        expect(check(NOW + 1)).toBe(false);
        expect(check(NOW, 'failed')).toBe(false);
        expect(check(NOW, 'loading')).toBe(false);
        expect(check(null)).toBe(false);
      });
    }
  }

  it('does not ask for what the rule does not rest on', () => {
    const old = { at: NOW - 24 * 60 * MINUTE, state: 'failed', code: 'offline' };
    expect(isRuleDataRecent('behind', statusOf('behind', { books: old, services: old, projects: old }), NOW)).toBe(true);
    expect(isRuleDataRecent('stuck', statusOf('stuck', { older: old, today: old, timers: old }), NOW)).toBe(true);
  });
});
