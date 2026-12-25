import { describe, it, expect, vi } from 'vitest';
import { withDefaults } from '../../rules/settings.js';
import { ApiError } from '../../data/api.js';
import { createSaver } from './saver.js';

const STORE = { settings: withDefaults({ people: { 101: { show: true } } }), version: 3 };
const weekly = (hours) => (s) => ({ ...s, hours: { ...s.hours, weekly: hours } });
const flush = () => new Promise((resolve) => setImmediate(resolve));

function setUp() {
  const calls = [];
  const send = vi.fn(
    (body) =>
      new Promise((resolve, reject) => {
        calls.push({ body, resolve, reject });
      }),
  );
  const apply = vi.fn();
  return { calls, apply, saver: createSaver({ send, apply }) };
}

describe('saver', () => {
  it('saves a change at once and hands the answer on', async () => {
    const { calls, apply, saver } = setUp();
    expect(saver.change(weekly(35), STORE)).toEqual([]);
    expect(calls[0].body.version).toBe(3);
    expect(calls[0].body.settings.hours.weekly).toBe(35);
    expect(saver.snapshot()).toMatchObject({ state: 'saving', draft: { hours: { weekly: 35 } } });
    calls[0].resolve({ version: 4 });
    await flush();
    expect(apply).toHaveBeenCalledWith(calls[0].body.settings, 4);
    expect(saver.snapshot()).toMatchObject({ state: 'saved', draft: null });
  });

  it('has one request in flight, then sends only the last change, with the version of the answer', async () => {
    const { calls, apply, saver } = setUp();
    saver.change(weekly(31), STORE);
    saver.change(weekly(32), STORE);
    saver.change(weekly(33), STORE);
    expect(calls).toHaveLength(1);
    calls[0].resolve({ version: 9 });
    await flush();
    expect(calls).toHaveLength(2);
    expect(calls[1].body).toMatchObject({ version: 9, settings: { hours: { weekly: 33 } } });
    expect(saver.snapshot().draft.hours.weekly).toBe(33);
    calls[1].resolve({ version: 10 });
    await flush();
    expect(calls).toHaveLength(2);
    expect(apply.mock.calls.map(([, version]) => version)).toEqual([9, 10]);
  });

  it('refuses a wrong value with its reason and keeps it out of later saves', async () => {
    const { calls, saver } = setUp();
    expect(saver.change(weekly(200), STORE)).toEqual([{ path: 'hours.weekly', reason: expect.any(String) }]);
    expect(calls).toHaveLength(0);
    saver.change((s) => ({ ...s, leave: { ...s.leave, carryMax: 5 } }), STORE);
    expect(calls[0].body.settings).toMatchObject({ hours: { weekly: 30 }, leave: { carryMax: 5 } });
  });

  it('sends nothing when nothing changed', () => {
    const { calls, saver } = setUp();
    expect(saver.change(weekly(30), STORE)).toEqual([]);
    expect(calls).toHaveLength(0);
  });

  it('keeps nothing of a refused change on a conflict, waiting changes included', async () => {
    const { calls, apply, saver } = setUp();
    const theirs = withDefaults({ hours: { weekly: 20 } });
    saver.change(weekly(35), STORE);
    saver.change(weekly(36), STORE);
    calls[0].reject(new ApiError('conflict', { status: 409, body: { error: { code: 'conflict', settings: theirs, version: 8 } } }));
    await flush();
    expect(calls).toHaveLength(1);
    expect(apply).toHaveBeenCalledWith(theirs, 8);
    expect(saver.snapshot()).toMatchObject({ state: 'conflict', draft: null });
  });

  it('a conflict with the very settings it sent is a save whose answer was lost', async () => {
    const { calls, apply, saver } = setUp();
    saver.change(weekly(35), STORE);
    calls[0].reject(new ApiError('offline'));
    await flush();
    saver.retry();
    const { settings } = calls[1].body;
    calls[1].reject(new ApiError('conflict', { body: { error: { code: 'conflict', settings, version: 4 } } }));
    await flush();
    expect(saver.snapshot()).toMatchObject({ state: 'saved', draft: null });
    expect(apply).toHaveBeenCalledWith(settings, 4);
  });

  it('keeps the change when no answer came, and sends it again with the version it was made on', async () => {
    const { calls, saver } = setUp();
    saver.change(weekly(35), STORE);
    calls[0].reject(new ApiError('offline'));
    await flush();
    expect(saver.snapshot()).toMatchObject({ state: 'failed', code: 'offline', draft: { hours: { weekly: 35 } } });
    // Another device saved meanwhile: the old version must go out, or its change would be lost.
    saver.change((s) => ({ ...s, leave: { ...s.leave, carryMax: 5 } }), { ...STORE, version: 7 });
    expect(calls[1].body).toMatchObject({ version: 3, settings: { hours: { weekly: 35 }, leave: { carryMax: 5 } } });
  });

  it('drops a change the server calls wrong, so it does not block the next one', async () => {
    const { calls, saver } = setUp();
    saver.change((s) => ({ ...s, people: { ...s.people, 999: { show: true } } }), STORE);
    const errors = [{ path: 'people.999', reason: 'is not in the workspace' }];
    calls[0].reject(new ApiError('bad_request', { status: 400, body: { error: { code: 'bad_request', errors } } }));
    await flush();
    expect(saver.snapshot()).toMatchObject({ state: 'failed', code: 'bad_request', errors, draft: null });
  });
});
