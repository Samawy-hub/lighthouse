import { describe, expect, it } from 'vitest';
import { isRuleDataRecent, isTextKnown, ruleTrouble } from '../writing.js';

const NOW = Date.parse('2026-12-23T09:00:00Z');
const SECOND = 1000;
const MINUTE = 60 * SECOND;

// How old each source may be: its own reading interval and 3 minutes. The page hears of a newer live time every 30 s.
// The earlier hours are read once an hour, and before a rule is sent once more.
const LIMITS = {
  behind: {
    store: 4 * MINUTE, members: 63 * MINUTE, today: 3.5 * MINUTE, older: 5 * MINUTE, timers: 3.5 * MINUTE, leave: 3.5 * MINUTE,
  },
  stuck: { store: 4 * MINUTE, members: 63 * MINUTE, books: 3.5 * MINUTE, services: 3.5 * MINUTE, projects: 3.5 * MINUTE, leave: 3.5 * MINUTE },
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


describe('ruleTrouble', () => {
  it('names the projects for Stuck, because the due dates of services come from them', () => {
    const failed = { at: NOW, state: 'failed', code: 'clickup_down' };
    expect(ruleTrouble('stuck', statusOf('stuck', { projects: failed }), NOW)).toBe("Projects didn't load.");
    expect(ruleTrouble('stuck', statusOf('stuck'), NOW)).toBeNull();
  });
});

describe('isTextKnown', () => {
  const person = { id: '101', state: 'working', week: { behind: 0 } };
  const status = statusOf('behind');

  it('is true when the state, the hours behind and all they come from are known', () => {
    expect(isTextKnown(person, status)).toBe(true);
  });

  it('is false when the state or the hours behind are not known', () => {
    expect(isTextKnown({ ...person, state: null }, status)).toBe(false);
    expect(isTextKnown({ ...person, week: null }, status)).toBe(false);
    expect(isTextKnown({ ...person, week: { behind: null } }, status)).toBe(false);
  });

  for (const name of ['leave', 'timers', 'today', 'older']) {
    it(`is false when ${name} failed or is still being read, whatever is on the screen`, () => {
      expect(isTextKnown(person, { ...status, [name]: { at: NOW, state: 'failed', code: 'clickup_down' } })).toBe(false);
      expect(isTextKnown(person, { ...status, [name]: { at: NOW, state: 'loading', code: null } })).toBe(false);
    });
  }
});