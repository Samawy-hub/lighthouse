import { describe, it, expect } from 'vitest';
import { DEFAULT_SETTINGS, withDefaults, validateSettings } from '../settings.js';

describe('settings rules', () => {
  describe('DEFAULT_SETTINGS', () => {
    it('defines all plan defaults including the ten service Current Action limits', () => {
      expect(DEFAULT_SETTINGS.hours).toEqual({
        weekly: 30,
        workDays: [0, 1, 2, 3, 4],
        from: 480,
        to: 1080,
      });
      expect(DEFAULT_SETTINGS.ramadan).toEqual({
        on: false,
        from: '',
        to: '',
        weekly: 25,
      });
      expect(DEFAULT_SETTINGS.live).toEqual({ breakAfter: 5, finishedAfter: 60 });
      expect(DEFAULT_SETTINGS.limits.digitization).toEqual({
        'in progress': 3,
        qc: 2,
        help: 1,
      });
      expect(DEFAULT_SETTINGS.limits.audiobooks).toEqual({
        'in progress': 2,
        'pending review': 2,
        qc: 2,
      });
      expect(DEFAULT_SETTINGS.limits.services).toEqual({
        'Working on it': 3,
        'Ready for Review': 2,
        'Ready for Client': 1,
        'Client Feedback Received': 1,
        'Awaiting Client': 7,
        'Revisions Required': 1,
        'Applying Revisions': 1,
        'Applying Client Feedback': 1,
        Approved: 1,
        'Ready To Package': 1,
      });
      expect(Object.keys(DEFAULT_SETTINGS.limits.services)).toHaveLength(10);
      expect(DEFAULT_SETTINGS.holidays).toEqual([]);
      expect(DEFAULT_SETTINGS.leave).toEqual({ carryMax: 10, formUrl: '' });
      expect(DEFAULT_SETTINGS.people).toEqual({});
      expect(DEFAULT_SETTINGS.hiddenLists).toEqual([]);
      expect(DEFAULT_SETTINGS.texts).toEqual({});
      expect(DEFAULT_SETTINGS.rules).toEqual({
        on: false,
        seen: { on: false, at: 630, mode: 'auto' },
        unexplained: { on: false, at: 660, mode: 'auto' },
        behind: { on: false, at: 660, mode: 'prepared', weekday: 3, over: 180 },
        stuck: { on: false, at: 660, mode: 'prepared' },
        reminder: { on: false, at: 720 },
      });
    });
  });

  describe('withDefaults', () => {
    it('returns a fresh object each time without sharing nested objects with DEFAULT_SETTINGS', () => {
      const a = withDefaults();
      const b = withDefaults({});
      expect(a).toEqual(DEFAULT_SETTINGS);
      expect(a).not.toBe(DEFAULT_SETTINGS);
      expect(a).not.toBe(b);
      expect(a.hours).not.toBe(DEFAULT_SETTINGS.hours);
      expect(a.hours.workDays).not.toBe(DEFAULT_SETTINGS.hours.workDays);
      expect(a.limits).not.toBe(DEFAULT_SETTINGS.limits);
      expect(a.limits.services).not.toBe(DEFAULT_SETTINGS.limits.services);
      expect(a.holidays).not.toBe(DEFAULT_SETTINGS.holidays);
      expect(a.rules.behind).not.toBe(DEFAULT_SETTINGS.rules.behind);

      a.hours.workDays.push(5);
      a.limits.services['Working on it'] = 99;
      a.holidays.push({ day: '2027-01-07', name: 'Test' });
      expect(DEFAULT_SETTINGS.hours.workDays).toEqual([0, 1, 2, 3, 4]);
      expect(DEFAULT_SETTINGS.limits.services['Working on it']).toBe(3);
      expect(DEFAULT_SETTINGS.holidays).toEqual([]);
      expect(b.hours.workDays).toEqual([0, 1, 2, 3, 4]);
    });

    it('is safe with null, arrays, primitives, and __proto__', () => {
      expect(withDefaults(null)).toEqual(DEFAULT_SETTINGS);
      expect(withDefaults([])).toEqual(DEFAULT_SETTINGS);
      expect(withDefaults('bad')).toEqual(DEFAULT_SETTINGS);

      const malicious = JSON.parse(
        '{"__proto__":{"polluted":true},"people":{"__proto__":{"show":true},"101":{"show":true}},"limits":{"__proto__":{"x":1},"services":{"__proto__":5,"Working on it":4}},"texts":{"__proto__":{"f":"x"}}}',
      );
      const merged = withDefaults(malicious);
      expect(({}).polluted).toBeUndefined();
      expect(Object.prototype.hasOwnProperty.call(merged.people, '__proto__')).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(merged.limits, '__proto__')).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(merged.limits.services, '__proto__')).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(merged.texts, '__proto__')).toBe(false);
      expect(merged.people['101'].show).toBe(true);
      expect(merged.limits.services['Working on it']).toBe(4);
    });

    it('drops unknown keys and ignores values of the wrong type', () => {
      const merged = withDefaults({
        extraTop: 123,
        hours: { weekly: '30', workDays: 'sun-thu', from: 540, extraNested: true },
        ramadan: { on: 'yes', weekly: 24, from: 123 },
        live: { breakAfter: null, finishedAfter: 45 },
        leave: { carryMax: 'ten', formUrl: 42 },
        hiddenLists: ['listA', 123, null],
        rules: { on: true, seen: { on: true, at: '630', mode: 'auto', nope: 1 }, unknownRule: {} },
      });
      expect('extraTop' in merged).toBe(false);
      expect('extraNested' in merged.hours).toBe(false);
      expect(merged.hours).toEqual({ weekly: 30, workDays: [0, 1, 2, 3, 4], from: 540, to: 1080 });
      expect(merged.ramadan).toEqual({ on: false, from: '', to: '', weekly: 24 });
      expect(merged.live).toEqual({ breakAfter: 5, finishedAfter: 45 });
      expect(merged.leave).toEqual({ carryMax: 10, formUrl: '' });
      expect(merged.hiddenLists).toEqual(['listA']);
      expect(merged.rules.on).toBe(true);
      expect(merged.rules.seen).toEqual({ on: true, at: 630, mode: 'auto' });
      expect('unknownRule' in merged.rules).toBe(false);
    });

    it('keeps free keys in people, limits.*, and texts, filling person defaults (show false)', () => {
      const merged = withDefaults({
        people: {
          '101': { nameAr: 'نور', form: 'f', extra: 'drop' },
          '102': { show: true, annual: 21 },
        },
        limits: {
          digitization: { 'in progress': 4, 'custom step': 2 },
          customBooks: { drafting: 5 },
          services: { 'Working on it': 4, 'New Action': 2 },
        },
        texts: {
          seenA: { f: 'custom f', extra: 'drop' },
          behind: { f: 'bf', m: 'bm' },
        },
      });
      expect(merged.people['101']).toEqual({
        show: false,
        nameAr: 'نور',
        form: 'f',
        annual: 30,
        home: 2,
      });
      expect(merged.people['102']).toEqual({
        show: true,
        nameAr: '',
        form: '',
        annual: 21,
        home: 2,
      });
      expect(merged.limits.digitization).toEqual({
        'in progress': 4,
        qc: 2,
        help: 1,
        'custom step': 2,
      });
      expect(merged.limits.customBooks).toEqual({ drafting: 5 });
      expect(merged.limits.services['Working on it']).toBe(4);
      expect(merged.limits.services['New Action']).toBe(2);
      expect(merged.limits.services['Awaiting Client']).toBe(7);
      expect(merged.texts).toEqual({
        seenA: { f: 'custom f' },
        behind: { f: 'bf', m: 'bm' },
      });
    });
  });

  describe('validateSettings', () => {
    const paths = (result) => result.errors.map((e) => e.path);

    it('returns normalised full settings on valid input', () => {
      const res = validateSettings({
        hours: { weekly: 35 },
        ramadan: { on: true, from: '2027-02-09', to: '2027-03-10', weekly: 25 },
        holidays: [{ day: '2027-01-07', name: 'Winter Holiday' }],
        leave: { carryMax: 10, formUrl: 'https://forms.clickup.com/1000/f/sample' },
        people: { '123': { show: true, nameAr: 'نور', form: 'f' } },
        texts: { seenA: { f: 'a'.repeat(2000), m: 'b'.repeat(2000) } },
        rules: { seen: { on: true, at: 600, mode: 'auto' }, reminder: { on: true, at: 900 } },
      });
      expect(res.ok).toBe(true);
      expect(res.value.hours).toEqual({ weekly: 35, workDays: [0, 1, 2, 3, 4], from: 480, to: 1080 });
      expect(res.value.people['123']).toEqual({
        show: true,
        nameAr: 'نور',
        form: 'f',
        annual: 30,
        home: 2,
      });
      expect(res.value.limits.services['Awaiting Client']).toBe(7);
    });

    it('accepts the old sick number, checks it as before, and drops it and nothing else', () => {
      const old = {
        hours: { weekly: 35 },
        leave: { carryMax: 4 },
        people: { '123': { show: true, nameAr: 'نور', form: 'f', annual: 40, sick: 0, home: 3 } },
        texts: { seenA: { f: 'a' } },
      };
      const { sick: _sick, ...kept } = old.people['123'];
      const res = validateSettings(old);
      expect(res.ok).toBe(true);
      expect(res.value).toEqual(withDefaults({ ...old, people: { '123': kept } }));
      expect(res.value.people['123']).toEqual(kept);
      expect(res.value.hours.weekly).toBe(35);

      for (const sick of [-1, 366, 1.5, '7']) {
        const r = validateSettings({ people: { '123': { sick } } });
        expect(r.ok).toBe(false);
        expect(paths(r)).toEqual(['people.123.sick']);
      }
    });

    it('rejects every invalid case from the plan test table with its dotted path', () => {
      // weekly 0 or 200
      let r = validateSettings({ hours: { weekly: 0 } });
      expect(r.ok).toBe(false);
      expect(paths(r)).toContain('hours.weekly');

      r = validateSettings({ hours: { weekly: 200 } });
      expect(r.ok).toBe(false);
      expect(paths(r)).toContain('hours.weekly');

      // to before from
      r = validateSettings({ hours: { from: 900, to: 600 } });
      expect(r.ok).toBe(false);
      expect(paths(r)).toContain('hours.to');

      // no working days
      r = validateSettings({ hours: { workDays: [] } });
      expect(r.ok).toBe(false);
      expect(paths(r)).toContain('hours.workDays');

      // limit 0
      r = validateSettings({ limits: { digitization: { qc: 0 } } });
      expect(r.ok).toBe(false);
      expect(paths(r)).toContain('limits.digitization.qc');

      r = validateSettings({ limits: { services: { 'Ready for Client': 0 } } });
      expect(r.ok).toBe(false);
      expect(paths(r)).toContain('limits.services.Ready for Client');

      // unknown form letter
      r = validateSettings({ people: { '123': { form: 'x' } } });
      expect(r.ok).toBe(false);
      expect(paths(r)).toContain('people.123.form');

      // holiday 2026-02-30
      r = validateSettings({ holidays: [{ day: '2026-02-30', name: 'Invalid Day' }] });
      expect(r.ok).toBe(false);
      expect(paths(r)).toContain('holidays.0.day');

      // form link not starting https://forms.clickup.com/
      r = validateSettings({ leave: { formUrl: 'https://example.com/leave' } });
      expect(r.ok).toBe(false);
      expect(paths(r)).toContain('leave.formUrl');

      r = validateSettings({ leave: { formUrl: 'https://forms.clickup.com.evil.test/f' } });
      expect(r.ok).toBe(false);
      expect(paths(r)).toContain('leave.formUrl');

      // empty form link is allowed
      expect(validateSettings({ leave: { formUrl: '' } }).ok).toBe(true);

      // rule time 09:59 (599) or 15:01 (901)
      r = validateSettings({ rules: { seen: { at: 599 } } });
      expect(r.ok).toBe(false);
      expect(paths(r)).toContain('rules.seen.at');

      r = validateSettings({ rules: { reminder: { at: 901 } } });
      expect(r.ok).toBe(false);
      expect(paths(r)).toContain('rules.reminder.at');

      // text over 2,000
      r = validateSettings({ texts: { seenA: { f: 'x'.repeat(2001) } } });
      expect(r.ok).toBe(false);
      expect(paths(r)).toContain('texts.seenA.f');

      r = validateSettings({ texts: { seenA: { m: 'x'.repeat(2001) } } });
      expect(r.ok).toBe(false);
      expect(paths(r)).toContain('texts.seenA.m');
    });

    it('requires valid Ramadan from/to with from <= to when Ramadan is on', () => {
      let r = validateSettings({ ramadan: { on: true, from: '', to: '' } });
      expect(r.ok).toBe(false);
      expect(paths(r)).toContain('ramadan.from');
      expect(paths(r)).toContain('ramadan.to');

      r = validateSettings({ ramadan: { on: true, from: '2027-03-10', to: '2027-02-09' } });
      expect(r.ok).toBe(false);
      expect(paths(r)).toContain('ramadan.to');

      r = validateSettings({ ramadan: { on: true, from: '2027-02-09', to: '2027-02-09', weekly: 25 } });
      expect(r.ok).toBe(true);
    });

    it('accepts live.breakAfter from 0 to 1439, whole numbers only', () => {
      const check = (breakAfter, finishedAfter = 1440) => validateSettings({ live: { breakAfter, finishedAfter } });
      for (const good of [0, 5, 1439]) {
        expect(check(good).ok).toBe(true);
        expect(check(good).value.live.breakAfter).toBe(good);
      }
      for (const bad of [-1, 0.5, 1440, '0', null]) {
        expect(check(bad).errors).toEqual([{ path: 'live.breakAfter', reason: 'must be an integer between 0 and 1439' }]);
      }
    });

    it('keeps live.finishedAfter at 1 or more, and greater than breakAfter, also when that is 0', () => {
      const check = (breakAfter, finishedAfter) => validateSettings({ live: { breakAfter, finishedAfter } });
      expect(check(0, 1).ok).toBe(true);
      expect(paths(check(0, 0))).toEqual(['live.finishedAfter']);
      expect(paths(check(5, 5))).toEqual(['live.finishedAfter']);
    });

    it('withDefaults keeps a saved breakAfter of 0', () => {
      expect(withDefaults({ live: { breakAfter: 0 } }).live).toEqual({ breakAfter: 0, finishedAfter: 60 });
    });

    it('collects all errors across multiple fields in one call', () => {
      const r = validateSettings({
        hours: { weekly: 0, workDays: [], from: 700, to: 600 },
        live: { breakAfter: 60, finishedAfter: 30 },
        people: { '123': { form: 'z', annual: -1, home: 40 } },
        holidays: [{ day: '2026-02-30', name: '' }],
        leave: { carryMax: -5, formUrl: 'http://forms.clickup.com/x' },
        rules: {
          seen: { at: 599, mode: 'magic' },
          behind: { at: 901, weekday: 9, over: 10 },
        },
        hiddenLists: [42],
        texts: { behind: { f: 'a'.repeat(2001) } },
      });
      expect(r.ok).toBe(false);
      const p = paths(r);
      expect(p).toContain('hours.weekly');
      expect(p).toContain('hours.workDays');
      expect(p).toContain('hours.to');
      expect(p).toContain('live.finishedAfter');
      expect(p).toContain('people.123.form');
      expect(p).toContain('people.123.annual');
      expect(p).toContain('people.123.home');
      expect(p).toContain('holidays.0.day');
      expect(p).toContain('holidays.0.name');
      expect(p).toContain('leave.carryMax');
      expect(p).toContain('leave.formUrl');
      expect(p).toContain('rules.seen.at');
      expect(p).toContain('rules.seen.mode');
      expect(p).toContain('rules.behind.at');
      expect(p).toContain('rules.behind.weekday');
      expect(p).toContain('rules.behind.over');
      expect(p).toContain('hiddenLists.0');
      expect(p).toContain('texts.behind.f');
      for (const err of r.errors) {
        expect(typeof err.reason).toBe('string');
        expect(err.reason.length).toBeGreaterThan(0);
      }
    });

    it('rejects non-object root values', () => {
      expect(validateSettings(null).ok).toBe(false);
      expect(validateSettings([]).ok).toBe(false);
      expect(validateSettings('nope').ok).toBe(false);
    });
  });
});
