import { describe, it, expect, vi } from 'vitest';
import { withDefaults } from '../settings.js';
import { mayWrite, messagesTo, nextTrialDay, ruleDue, ruleSubject, ruleWriteId, trialDayFor } from '../standing.js';
import { addDays, dayStart } from '../time.js';

const NOUR = '770002';
const TRIAL = '2026-12-01'; // long ago
const on = { on: true };

/** `more` is laid over a rule set with every rule on. */
function settings({ rules = {}, ...more } = {}) {
  return withDefaults({
    people: { [NOUR]: { show: true, nameAr: 'نور', form: 'f' } },
    rules: { on: true, seen: on, unexplained: on, behind: on, stuck: on, reminder: on, ...rules },
    ...more,
  });
}

// 2026-12-20 is a Sunday. Cairo is at +02:00 in winter and +03:00 in summer.
const at = (time, day = '2026-12-20', zone = '+02:00') => Date.parse(`${day}T${time}${zone}`);
const seenAt = (minutes) => settings({ rules: { seen: { on: true, at: minutes } } });

describe('ruleDue', () => {
  it('is due from its time to 45 minutes after', () => {
    const due = (time) => ruleDue('seen', at(time), settings(), TRIAL);
    expect(['10:20', '10:30', '11:14', '11:16'].map(due)).toEqual(['no', 'due', 'due', 'missed']);
    expect(['10:29:59', '11:15', '23:59'].map(due)).toEqual(['no', 'due', 'missed']);
  });

  it('is never due after 15:00', () => {
    expect(ruleDue('seen', at('15:00'), seenAt(900), TRIAL)).toBe('due');
    expect(ruleDue('seen', at('15:10'), seenAt(900), TRIAL)).toBe('missed');
    expect(ruleDue('seen', at('15:00'), seenAt(870), TRIAL)).toBe('due');
    expect(ruleDue('seen', at('15:01'), seenAt(870), TRIAL)).toBe('missed');
  });

  it('is not due on Friday, on a holiday, or with a switch off', () => {
    expect(ruleDue('seen', at('10:30', '2026-12-25'), settings(), TRIAL)).toBe('no');
    expect(ruleDue('seen', at('10:30'), settings({ holidays: [{ day: '2026-12-20', name: 'Invented' }] }), TRIAL)).toBe('no');
    expect(ruleDue('seen', at('10:30'), settings({ rules: { on: false } }), TRIAL)).toBe('no');
    expect(ruleDue('seen', at('10:30'), settings({ rules: { seen: { on: false } } }), TRIAL)).toBe('no');
  });

  it('is not due before its trial day, nor without one', () => {
    const due = (trialDay) => ruleDue('seen', at('10:30'), settings(), trialDay);
    expect(['2026-12-21', '2026-12-20', '2026-12-19', null, undefined].map(due)).toEqual(['no', 'due', 'due', 'no', 'no']);
  });

  it('behind is due on its weekday only', () => {
    const due = (day) => ruleDue('behind', at('11:00', day), settings(), TRIAL);
    expect(['2026-12-22', '2026-12-23', '2026-12-24'].map(due)).toEqual(['no', 'due', 'no']);
  });

  it('follows the Cairo clock through both clock changes', () => {
    const s = settings({ hours: { workDays: [0, 1, 2, 3, 4, 5] } }); // the clock goes forward on a Friday
    const times = ['10:20', '10:30', '11:14', '11:16'];
    const days = [
      ['2027-04-29', '+02:00'], ['2027-04-30', '+03:00'], ['2027-05-02', '+03:00'],
      ['2027-10-28', '+03:00'], ['2027-10-29', '+02:00'], ['2027-10-31', '+02:00'],
    ];
    for (const [day, zone] of days) {
      const got = times.map((time) => ruleDue('seen', at(time, day, zone), s, TRIAL));
      expect(got, day).toEqual(['no', 'due', 'due', 'missed']);
    }
    expect(ruleDue('seen', at('10:30', '2027-04-30', '+03:00'), settings(), TRIAL)).toBe('no');
  });
});

describe('trialDayFor', () => {
  it('is today only while the time is still ahead on a working day', () => {
    const day = (...when) => trialDayFor('seen', at(...when), settings());
    expect(day('10:29')).toBe('2026-12-20');
    expect(day('10:30')).toBe('2026-12-21');
    expect(day('11:00')).toBe('2026-12-21');
    expect(day('11:00', '2026-12-24')).toBe('2026-12-27'); // Thursday to Sunday
    expect(day('08:00', '2026-12-25')).toBe('2026-12-27');
  });

  it('passes over a holiday', () => {
    const s = settings({ holidays: [{ day: '2026-12-21', name: 'Invented' }] });
    expect(trialDayFor('seen', at('11:00'), s)).toBe('2026-12-22');
  });

  it('for behind is the next day on which it runs, or it would never have a trial', () => {
    expect(trialDayFor('behind', at('09:00'), settings())).toBe('2026-12-23');
    expect(trialDayFor('behind', at('11:00', '2026-12-23'), settings())).toBe('2026-12-30');
    const s = settings({ rules: { behind: { on: true, weekday: 5 } } });
    expect(trialDayFor('behind', at('09:00'), s)).toBe(null); // a Friday is never a working day
  });

  it('follows the Cairo clock on both clock changes', () => {
    expect(trialDayFor('seen', at('10:29', '2027-04-29', '+02:00'), settings())).toBe('2027-04-29');
    expect(trialDayFor('seen', at('10:30', '2027-04-29', '+02:00'), settings())).toBe('2027-05-02');
    expect(trialDayFor('seen', at('10:29', '2027-05-02', '+03:00'), settings())).toBe('2027-05-02');
    expect(trialDayFor('seen', at('10:29', '2027-10-28', '+03:00'), settings())).toBe('2027-10-28');
    expect(trialDayFor('seen', at('10:30', '2027-10-28', '+03:00'), settings())).toBe('2027-10-31');
  });
});

describe('nextTrialDay', () => {
  it('is today until the 45 minutes are over, then the next day the rule runs', () => {
    const day = (...when) => nextTrialDay('seen', at(...when), settings());
    expect(['10:00', '10:30', '11:15'].map((time) => day(time))).toEqual(Array(3).fill('2026-12-20'));
    expect(day('11:16')).toBe('2026-12-21');
    expect(day('11:16', '2026-12-24')).toBe('2026-12-27');
    expect(day('10:30', '2026-12-25')).toBe('2026-12-27');
  });

  it('for behind is on its weekday', () => {
    expect(nextTrialDay('behind', at('11:00'), settings())).toBe('2026-12-23');
    expect(nextTrialDay('behind', at('11:45', '2026-12-23'), settings())).toBe('2026-12-23');
    expect(nextTrialDay('behind', at('11:46', '2026-12-23'), settings())).toBe('2026-12-30');
  });
});

describe('mayWrite', () => {
  const TUESDAY = '2026-12-22';
  const ask = (more) => mayWrite({ user: NOUR, now: at('10:30', TUESDAY), rule: 'seen', writes: [], skips: [], s: settings(), ...more });
  const write = (more) => ({
    id: 'w1', kind: 'message', user: NOUR, taskId: null, rule: 'seen', trial: false, state: 'sent', at: at('10:30', TUESDAY), ...more,
  });
  const yesterday = at('10:30', '2026-12-21');
  const sunday = at('10:30');

  it('says yes when nothing is against it', () => {
    expect(ask()).toEqual({ ok: true });
  });

  it('skipped: every rule or this one, today', () => {
    const skip = (more) => ({ user: NOUR, day: TUESDAY, rule: '', ...more });
    expect(ask({ skips: [skip()] })).toEqual({ ok: false, why: 'skipped' });
    expect(ask({ skips: [skip({ rule: 'seen' })] })).toEqual({ ok: false, why: 'skipped' });
    for (const other of [{ rule: 'stuck' }, { day: '2026-12-21' }, { user: '770003' }]) {
      expect(ask({ skips: [skip(other)] })).toEqual({ ok: true });
    }
  });

  it('today: any message of today, by the lead or a rule', () => {
    for (const rule of [null, 'seen', 'stuck']) {
      expect(ask({ writes: [write({ rule })] })).toEqual({ ok: false, why: 'today' });
    }
    expect(ask({ writes: [write({ at: at('00:00', TUESDAY) })] }).why).toBe('today');
    expect(ask({ writes: [write({ at: at('23:59', '2026-12-21') })] })).toEqual({ ok: true });
  });

  it('week: two rule messages since Sunday; those of the lead do not count', () => {
    const two = (more) => [write({ at: sunday }), write({ at: yesterday, rule: 'unexplained', ...more })];
    expect(ask({ writes: two() })).toEqual({ ok: false, why: 'week' });
    expect(ask({ writes: two({ rule: null }) })).toEqual({ ok: true });
    expect(ask({ writes: two({ at: at('10:30', '2026-12-19') }) })).toEqual({ ok: true }); // a Saturday, last week
  });

  it('unknown and pending count, failed and trial messages do not', () => {
    const results = ['pending', 'sent', 'unknown', 'failed'].map((state) => ask({ writes: [write({ state })] }).ok);
    expect(results).toEqual([false, false, false, true]);
    expect(ask({ writes: [write({ trial: true })] })).toEqual({ ok: true });
    expect(ask({ writes: [write({ at: sunday, state: 'unknown' }), write({ at: yesterday, state: 'pending' })] }).why).toBe('week');
    expect(ask({ writes: [write({ at: sunday, trial: true }), write({ at: yesterday })] })).toEqual({ ok: true });
  });

  it('the reminder does not count', () => {
    const reminder = (when) => write({ rule: 'reminder', at: when });
    expect(ask({ writes: [reminder(sunday), reminder(yesterday), reminder(at('10:00', TUESDAY))] })).toEqual({ ok: true });
    expect(messagesTo(NOUR, [reminder(sunday), write()])).toEqual([write()]);
  });

  it('counts from the exact start of the day and of the week, on both clock changes too', () => {
    for (const day of [TUESDAY, '2027-04-29', '2027-05-02', '2027-10-28', '2027-10-31']) {
      const now = dayStart(day) + 12 * 3600_000;
      const start = dayStart(day);
      expect(ask({ now, writes: [write({ at: start })] }).why, day).toBe('today');
      expect(ask({ now, writes: [write({ at: start - 1 })] }), day).toEqual({ ok: true });
    }
    for (const [sundayBefore, day] of [['2027-04-25', '2027-04-29'], ['2027-10-24', '2027-10-28']]) {
      const now = dayStart(day) + 12 * 3600_000;
      const start = dayStart(sundayBefore);
      const second = write({ at: dayStart(addDays(sundayBefore, 1)) });
      expect(ask({ now, writes: [write({ at: start }), second] }).why, day).toBe('week');
      expect(ask({ now, writes: [write({ at: start - 1 }), second] }), day).toEqual({ ok: true });
    }
  });

  it('works the clock out no more often for many messages than for one', () => {
    const spy = vi.spyOn(Intl.DateTimeFormat.prototype, 'formatToParts');
    const callsFor = (count) => {
      spy.mockClear();
      ask({ writes: Array.from({ length: count }, (_, i) => write({ at: at('10:30', '2026-12-10') - i * 86_400_000 })) });
      return spy.mock.calls.length;
    };
    const one = callsFor(1);
    expect(one).toBeGreaterThan(0);
    expect(callsFor(200)).toBeLessThanOrEqual(one);
    spy.mockRestore();
  });

  it('leave writes and messages to others do not count', () => {
    expect(ask({ writes: [write({ kind: 'leave_log', rule: null }), write({ user: '770003' })] })).toEqual({ ok: true });
  });

  it('form: no Arabic name, no form, or a person Settings does not know', () => {
    for (const person of [{ nameAr: 'نور' }, { form: 'f' }, { nameAr: '  ', form: 'f' }]) {
      const s = settings({ people: { [NOUR]: { show: true, ...person } } });
      expect(ask({ s })).toEqual({ ok: false, why: 'form' });
    }
    expect(ask({ user: '770009' })).toEqual({ ok: false, why: 'form' });
  });

  it('hours: 10:00 to 15:00 on a working day', () => {
    const why = (...when) => ask({ now: at(...when) }).why;
    expect(['09:59', '10:00', '15:00', '15:01'].map((time) => why(time))).toEqual(['hours', undefined, undefined, 'hours']);
    expect(why('12:00', '2026-12-25')).toBe('hours');
    const s = settings({ holidays: [{ day: TUESDAY, name: 'Invented' }] });
    expect(ask({ s })).toEqual({ ok: false, why: 'hours' });
    expect(['06:59', '07:00', '12:00', '12:01'].map((time) => ask({ now: at(time, '2027-10-28', 'Z') }).why))
      .toEqual(['hours', undefined, undefined, 'hours']);
    expect(['07:59', '08:00', '13:00', '13:01'].map((time) => ask({ now: at(time, '2027-10-31', 'Z') }).why))
      .toEqual(['hours', undefined, undefined, 'hours']);
    expect(['07:59', '08:00', '13:00', '13:01'].map((time) => ask({ now: at(time, '2027-04-29', 'Z') }).why))
      .toEqual(['hours', undefined, undefined, 'hours']);
    expect(['06:59', '07:00', '12:00', '12:01'].map((time) => ask({ now: at(time, '2027-05-02', 'Z') }).why))
      .toEqual(['hours', undefined, undefined, 'hours']);
  });
});

describe('ruleSubject and ruleWriteId', () => {
  it('the subject is the day, the missed day, or the first day of the week', () => {
    const subject = (rule, day) => ruleSubject(rule, day, settings());
    for (const rule of ['seen', 'stuck', 'reminder']) expect(subject(rule, '2026-12-23')).toBe('2026-12-23');
    expect(subject('behind', '2026-12-23')).toBe('2026-12-20');
    expect(subject('unexplained', '2026-12-23')).toBe('2026-12-22');
    expect(subject('unexplained', '2026-12-20')).toBe('2026-12-17'); // Sunday looks at Thursday
    const s = settings({ holidays: [{ day: '2026-12-17', name: 'Invented' }] });
    expect(ruleSubject('unexplained', '2026-12-20', s)).toBe('2026-12-16');
  });

  it('the ID names rule, person, day and subject, in the characters and length a write ID allows', () => {
    expect(ruleWriteId('unexplained', NOUR, '2026-12-20', '2026-12-17')).toBe('rule-unexplained-770002-2026-12-20-2026-12-17');
    const longest = `trial-${ruleWriteId('unexplained', '9'.repeat(20), '2026-12-20', '2026-12-17')}`;
    expect(longest).toMatch(/^[A-Za-z0-9_-]{8,80}$/);
  });
});
