import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api.js';
import { createOutbox, OUTBOX_KEY } from '../outbox.js';

const START = Date.parse('2026-12-24T11:30:00Z');

const message = (user = '101', text = 'Hello') => ({
  kind: 'message',
  route: 'message',
  body: { user, text },
  label: `Person ${user}`,
});

const leaveAnswer = {
  kind: 'leave_answer',
  route: 'leave/answer',
  body: { taskId: 'lv_1', answer: 'approved' },
  label: 'Person 103',
};

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
  };
}

/** One open page. `crash` stops its timers without a word, as a killed page does. */
function openTab(storage, send = vi.fn(async () => ({ state: 'sent', at: Date.now() })), serverNow) {
  const timers = new Set();
  let dead = false;
  const onChange = vi.fn();
  const outbox = createOutbox({
    send,
    storage,
    now: () => Date.now(),
    serverNow,
    setTimer: (fn, ms) => {
      const timer = setTimeout(() => {
        timers.delete(timer);
        if (!dead) fn();
      }, ms);
      timers.add(timer);
      return timer;
    },
    clearTimer: (timer) => {
      clearTimeout(timer);
      timers.delete(timer);
    },
    newId: () => crypto.randomUUID(),
    onChange,
  });
  return {
    outbox,
    send,
    onChange,
    crash() {
      dead = true;
      timers.forEach(clearTimeout);
    },
  };
}

const saved = (storage) => JSON.parse(storage.getItem(OUTBOX_KEY) ?? '[]');
const pass = (ms) => vi.advanceTimersByTimeAsync(ms);

describe('outbox', () => {
  let storage;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(START);
    storage = memoryStorage();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('the five seconds', () => {
    it('sends nothing before 5 seconds, then sends once with its ID', async () => {
      const { outbox, send } = openTab(storage);
      const id = outbox.queue(message());
      await pass(4999);
      expect(send).not.toHaveBeenCalled();
      expect(outbox.snapshot().waiting).toMatchObject([{ id, state: 'waiting' }]);
      await pass(1);
      expect(send).toHaveBeenCalledTimes(1);
      expect(send).toHaveBeenCalledWith('message', { user: '101', text: 'Hello', id });
      await pass(60_000);
      expect(send).toHaveBeenCalledTimes(1);
    });

    it('neither sends early nor waits for ever when the time of the server jumps', async () => {
      for (const jump of [3_600_000, -3_600_000]) {
        let offset = 0;
        const { outbox, send } = openTab(memoryStorage(), vi.fn(async () => ({ state: 'failed' })), () => Date.now() + offset);
        outbox.queue(message());
        await pass(2000);
        offset = jump;
        await pass(2999);
        expect(send).not.toHaveBeenCalled();
        outbox.hold();
        outbox.resume(); // its last second or so begins again
        await pass(900);
        expect(send).toHaveBeenCalledTimes(1);
        expect(outbox.snapshot().unsent).toEqual([]);
        expect(outbox.snapshot().results[0].at).toBe(Date.now() + jump);
      }
    });

    it('gives back why the server refused a rule message', async () => {
      const refused = new ApiError('refused', { status: 400, body: { error: { code: 'refused', why: 'not_needed' } } });
      const { outbox } = openTab(storage, vi.fn(async () => { throw refused; }));
      outbox.sendNow(outbox.queue(message()));
      await pass(0);
      expect(outbox.snapshot().results).toMatchObject([{ state: 'failed', code: 'refused', why: 'not_needed' }]);
    });

    it('gives an ID the server accepts', () => {
      const id = openTab(storage).outbox.queue(message());
      expect(id).toMatch(/^[A-Za-z0-9_-]{8,80}$/);
      expect(id.startsWith('rule')).toBe(false);
    });

    it('sends nothing after an undo at 4.9 seconds', async () => {
      const { outbox, send } = openTab(storage);
      const id = outbox.queue(message());
      await pass(4900);
      expect(outbox.undo(id)).toBe(true);
      await pass(60_000);
      expect(send).not.toHaveBeenCalled();
      expect(outbox.snapshot()).toEqual({ waiting: [], unsent: [], results: [] });
      expect(saved(storage)).toEqual([]);
    });

    it('cannot undo what has already left', async () => {
      const { outbox, send } = openTab(storage, vi.fn(() => new Promise(() => {})));
      const id = outbox.queue(message());
      await pass(5000);
      expect(outbox.undo(id)).toBe(false);
      expect(send).toHaveBeenCalledTimes(1);
      expect(outbox.snapshot().waiting).toMatchObject([{ id, state: 'calling' }]);
    });

    it('stops the clock while held and goes on with the rest of the time', async () => {
      const { outbox, send } = openTab(storage);
      outbox.queue(message());
      await pass(1000);
      outbox.hold();
      await pass(60_000);
      expect(send).not.toHaveBeenCalled();
      outbox.resume();
      await pass(3999);
      expect(send).not.toHaveBeenCalled();
      await pass(1);
      expect(send).toHaveBeenCalledTimes(1);
    });

    it('leaves at least 900 ms after a hold', async () => {
      const { outbox, send } = openTab(storage);
      outbox.queue(message());
      await pass(4900);
      outbox.hold();
      outbox.resume();
      await pass(899);
      expect(send).not.toHaveBeenCalled();
      await pass(1);
      expect(send).toHaveBeenCalledTimes(1);
    });

    it('keeps five seconds for each of several actions, of any kind', async () => {
      const { outbox, send } = openTab(storage);
      const first = outbox.queue(message('101'));
      await pass(2000);
      const second = outbox.queue(leaveAnswer);
      expect(outbox.snapshot().waiting.map((item) => item.id)).toEqual([first, second]);
      await pass(3000);
      expect(send.mock.calls.map(([route]) => route)).toEqual(['message']);
      await pass(2000);
      expect(send.mock.calls.map(([route]) => route)).toEqual(['message', 'leave/answer']);
      expect(send.mock.calls[1][1]).toEqual({ taskId: 'lv_1', answer: 'approved', id: second });
    });

    it('queues a double press once, also while it is being sent', async () => {
      const { outbox, send } = openTab(storage, vi.fn(() => new Promise(() => {})));
      const id = outbox.queue(message());
      expect(outbox.queue(message())).toBe(id);
      expect(outbox.queue(message('102'))).not.toBe(id);
      await pass(5000);
      expect(outbox.queue(message())).toBe(id);
      await pass(60_000);
      expect(send).toHaveBeenCalledTimes(2);
    });

    it('sends now with the same ID, and only once', async () => {
      const { outbox, send } = openTab(storage);
      const id = outbox.queue(message());
      outbox.sendNow(id);
      outbox.sendNow(id);
      await pass(60_000);
      expect(send).toHaveBeenCalledTimes(1);
      expect(send.mock.calls[0][1].id).toBe(id);
    });
  });

  describe('a page that was asleep', () => {
    // The clock on the wall goes on, the timers of a frozen page do not.
    const sleep = (ms) => vi.setSystemTime(Date.now() + ms);

    it('does not send hours after the press: it is listed as unsent, and can still be sent by hand', async () => {
      const { outbox, send } = openTab(storage);
      const id = outbox.queue(message());
      await pass(2000);
      sleep(8 * 3_600_000);
      await pass(60_000);
      expect(send).not.toHaveBeenCalled();
      expect(outbox.snapshot()).toMatchObject({ waiting: [], unsent: [{ id, state: 'unsent' }], results: [] });
      outbox.sendNow(id);
      await pass(0);
      expect(send.mock.calls).toEqual([['message', { user: '101', text: 'Hello', id }]]);
    });

    it('sends when it is 30 seconds late, and not when it is later', async () => {
      const onTime = openTab(storage);
      onTime.outbox.queue(message());
      sleep(30_000);
      await pass(5000);
      expect(onTime.send).toHaveBeenCalledTimes(1);
      const late = openTab(storage);
      late.outbox.queue(message());
      sleep(30_001);
      await pass(5000);
      expect(late.send).not.toHaveBeenCalled();
    });

    it('a pointer that reaches the toast first does not give it new time', async () => {
      const { outbox, send } = openTab(storage);
      const id = outbox.queue(message());
      await pass(2000);
      sleep(8 * 3_600_000);
      outbox.hold();
      expect(outbox.snapshot()).toMatchObject({ waiting: [], unsent: [{ id }] });
      outbox.resume();
      await pass(60_000);
      expect(send).not.toHaveBeenCalled();
    });

    it('time held is not late', async () => {
      const { outbox, send } = openTab(storage);
      outbox.queue(message());
      await pass(1000);
      outbox.hold();
      await pass(2 * 60_000);
      outbox.resume();
      await pass(4000);
      expect(send).toHaveBeenCalledTimes(1);
    });

    it.each(['held from the start', 'pressed while held'])('is not sent after more than two minutes under the pointer: %s', async (when) => {
      const { outbox, send } = openTab(storage);
      if (when === 'pressed while held') outbox.hold();
      const id = outbox.queue(message());
      outbox.hold();
      sleep(2 * 60_000 + 1);
      expect(outbox.snapshot().waiting).toHaveLength(1);
      outbox.resume();
      expect(outbox.snapshot()).toMatchObject({ waiting: [], unsent: [{ id, state: 'unsent' }], results: [] });
      await pass(60_000);
      expect(send).not.toHaveBeenCalled();
    });

    it('sends by hand after a long hold', async () => {
      const { outbox, send } = openTab(storage);
      const id = outbox.queue(message());
      outbox.hold();
      await pass(10 * 60_000);
      outbox.sendNow(id);
      expect(send).toHaveBeenCalledTimes(1);
    });

    it.each(['timer', 'pointer'])('does not bring back what another tab discarded meanwhile: %s first', async (first) => {
      const asleep = openTab(storage);
      asleep.outbox.queue(message());
      sleep(3_600_000);
      storage.removeItem(OUTBOX_KEY);
      if (first === 'pointer') asleep.outbox.hold();
      await pass(5000);
      expect(asleep.send).not.toHaveBeenCalled();
      expect(asleep.outbox.snapshot()).toEqual({ waiting: [], unsent: [], results: [] });
    });

    it('says it failed when the device keeps nothing, so that it does not vanish', async () => {
      const { outbox, send } = openTab(null);
      const id = outbox.queue(message());
      sleep(3_600_000);
      await pass(5000);
      expect(send).not.toHaveBeenCalled();
      expect(outbox.snapshot()).toMatchObject({ waiting: [], results: [{ id, state: 'failed' }] });
    });
  });

  describe('results', () => {
    async function resultOf(answer) {
      const { outbox } = openTab(storage, vi.fn(answer));
      outbox.queue(message());
      await pass(5000);
      const { waiting, results } = outbox.snapshot();
      expect(waiting).toEqual([]);
      expect(saved(storage)).toEqual([]);
      expect(results).toHaveLength(1);
      return results[0];
    }

    it('says sent only after the server does', async () => {
      let answer;
      const { outbox } = openTab(storage, vi.fn(() => new Promise((resolve) => { answer = resolve; })));
      const id = outbox.queue(message());
      await pass(9000);
      expect(outbox.snapshot().results).toEqual([]);
      answer({ state: 'sent', at: START + 9000, link: 'https://app.clickup.com/1/chat/r/c' });
      await pass(0);
      expect(outbox.snapshot().results).toMatchObject([
        { id, state: 'sent', at: START + 9000, link: 'https://app.clickup.com/1/chat/r/c', body: { text: 'Hello' } },
      ]);
    });

    it('keeps the reason of a failure', async () => {
      expect(await resultOf(async () => ({ state: 'failed', code: 'not_monitored', at: START }))).toMatchObject({
        state: 'failed',
        code: 'not_monitored',
      });
    });

    it.each(['signed_out', 'key_refused', 'refused', 'bad_request', 'slow_down'])(
      'says failed when the server refused it: %s',
      async (code) => {
        expect(await resultOf(async () => { throw new ApiError(code); })).toMatchObject({ state: 'failed', code });
      },
    );

    it('says unknown when the answer of the server is not clear', async () => {
      expect(await resultOf(async () => { throw new ApiError('clickup_down'); })).toMatchObject({ state: 'unknown', code: 'clickup_down' });
    });

    it('says unknown for an answer it cannot read', async () => {
      expect(await resultOf(async () => ({ ok: true }))).toMatchObject({ state: 'unknown' });
    });

    it('never sends an unknown one again', async () => {
      const first = openTab(storage, vi.fn(async () => ({ state: 'unknown', at: START })));
      const id = first.outbox.queue(message());
      await pass(5000);
      first.outbox.sendNow(id);
      await pass(60_000);
      expect(first.send).toHaveBeenCalledTimes(1);
      first.outbox.close();
      const next = openTab(storage);
      await pass(60_000);
      expect(next.send).not.toHaveBeenCalled();
      expect(next.outbox.snapshot().unsent).toEqual([]);
    });

    it('uses a new ID when a failed one is queued again', async () => {
      const { outbox, send } = openTab(storage, vi.fn(async () => ({ state: 'failed', code: 'refused', at: START })));
      const id = outbox.queue(message());
      await pass(5000);
      const again = outbox.queue(outbox.snapshot().results[0]);
      expect(again).not.toBe(id);
      await pass(5000);
      expect(send.mock.calls[1][1]).toEqual({ user: '101', text: 'Hello', id: again });
    });
  });

  describe('a closed page', () => {
    it('is saved from the first moment', () => {
      const id = openTab(storage).outbox.queue({ ...message(), after: { person: '101' } });
      expect(saved(storage)).toMatchObject([{ id, state: 'waiting', label: 'Person 101', after: { person: '101' } }]);
    });

    it('closed at 3 seconds: the next opening lists it as unsent and does not send it', async () => {
      const first = openTab(storage);
      const id = first.outbox.queue(message());
      await pass(3000);
      first.outbox.close();
      const next = openTab(storage);
      expect(next.outbox.snapshot().unsent).toMatchObject([{ id, label: 'Person 101', body: { text: 'Hello' } }]);
      await pass(60_000);
      expect(first.send).not.toHaveBeenCalled();
      expect(next.send).not.toHaveBeenCalled();
    });

    it('killed at 3 seconds: it is listed as soon as the page is known to be gone', async () => {
      const first = openTab(storage);
      const id = first.outbox.queue(message());
      await pass(3000);
      first.crash();
      const next = openTab(storage);
      await pass(4000);
      expect(next.outbox.snapshot().unsent).toMatchObject([{ id }]);
      await pass(60_000);
      expect(next.send).not.toHaveBeenCalled();
    });

    it('sends an unsent one with the same ID, or drops it', async () => {
      const first = openTab(storage);
      const kept = first.outbox.queue(message('101'));
      const dropped = first.outbox.queue(message('102'));
      first.outbox.close();
      const next = openTab(storage);
      next.outbox.discard(dropped);
      expect(next.outbox.snapshot().unsent.map((item) => item.id)).toEqual([kept]);
      next.outbox.sendNow(kept);
      await pass(0);
      expect(next.send.mock.calls).toEqual([['message', { user: '101', text: 'Hello', id: kept }]]);
      expect(next.outbox.snapshot()).toMatchObject({ waiting: [], unsent: [], results: [{ id: kept, state: 'sent' }] });
      expect(saved(storage)).toEqual([]);
    });

    it('marks it as calling before the request goes, and asks again with the same ID', async () => {
      let atRequest;
      const first = openTab(storage, vi.fn(() => {
        atRequest = saved(storage);
        return new Promise(() => {});
      }));
      const id = first.outbox.queue(message());
      await pass(5000);
      expect(atRequest).toMatchObject([{ id, state: 'calling' }]);
      first.outbox.close();
      const next = openTab(storage);
      await pass(0);
      expect(next.send.mock.calls).toEqual([['message', { user: '101', text: 'Hello', id }]]);
      expect(next.outbox.snapshot()).toMatchObject({ unsent: [], results: [{ id, state: 'sent' }] });
    });

    it.each(['waiting', 'calling'])('does not save again what signing out wiped: %s', async (state) => {
      const { outbox } = openTab(storage, vi.fn(() => new Promise(() => {})));
      outbox.queue(message());
      if (state === 'calling') await pass(5000);
      expect(outbox.snapshot().waiting).toMatchObject([{ state }]);
      storage.removeItem(OUTBOX_KEY);
      outbox.close();
      expect(saved(storage)).toEqual([]);
    });
    describe('while it was being sent', () => {
      const never = () => vi.fn(() => new Promise(() => {}));

      async function closedWhileCalling() {
        const first = openTab(storage, never());
        const id = first.outbox.queue(message());
        await pass(5000);
        first.outbox.close();
        first.crash();
        return id; // the request began at START + 5000
      }

      it('is asked again when the request began less than two minutes ago', async () => {
        const id = await closedWhileCalling();
        await pass(119_999);
        const next = openTab(storage);
        await pass(0);
        expect(next.send.mock.calls).toEqual([['message', { user: '101', text: 'Hello', id }]]);
      });

      it('is not sure when it began two minutes ago or more, and nothing is sent', async () => {
        const id = await closedWhileCalling();
        await pass(120_000);
        const next = openTab(storage);
        await pass(60_000);
        expect(next.send).not.toHaveBeenCalled();
        expect(next.outbox.snapshot()).toMatchObject({
          waiting: [],
          unsent: [],
          results: [{ id, state: 'unknown', at: START + 5000, label: 'Person 101' }],
        });
        expect(saved(storage)).toEqual([]);
      });

      it('counts from the first request, however often the page is opened', async () => {
        await closedWhileCalling();
        await pass(90_000);
        const second = openTab(storage, never());
        expect(second.send).toHaveBeenCalledTimes(1);
        second.outbox.close();
        second.crash();
        await pass(40_000);
        const third = openTab(storage);
        expect(third.send).not.toHaveBeenCalled();
        expect(third.outbox.snapshot().results).toMatchObject([{ state: 'unknown' }]);
      });

      it('is not sure when the time it began is missing or in the future', async () => {
        await closedWhileCalling();
        const [item] = saved(storage);
        for (const began of [undefined, Date.now() + 3_600_000]) {
          storage.setItem(OUTBOX_KEY, JSON.stringify([{ ...item, began }]));
          const next = openTab(storage);
          expect(next.send).not.toHaveBeenCalled();
          expect(next.outbox.snapshot().results).toMatchObject([{ state: 'unknown' }]);
        }
      });
    });

    it('works when the device keeps nothing or keeps rubbish', async () => {
      storage.setItem(OUTBOX_KEY, '{not json');
      const broken = openTab(storage);
      expect(broken.outbox.snapshot().unsent).toEqual([]);
      const refusing = {
        getItem: () => { throw new Error('blocked'); },
        setItem: () => { throw new Error('blocked'); },
        removeItem: () => { throw new Error('blocked'); },
      };
      for (const none of [null, refusing]) {
        const { outbox, send } = openTab(none);
        outbox.queue(message());
        await pass(5000);
        expect(send).toHaveBeenCalledTimes(1);
      }
    });
  });

  describe('two tabs', () => {
    it('only the tab that queued it sends it, and the other does not call it unsent', async () => {
      const first = openTab(storage);
      const second = openTab(storage);
      first.outbox.queue(message());
      first.outbox.hold();
      await pass(2000);
      const third = openTab(storage);
      await pass(10_000);
      expect(third.outbox.snapshot().unsent).toEqual([]);
      first.outbox.resume();
      await pass(10_000);
      expect(first.send).toHaveBeenCalledTimes(1);
      expect(second.send).not.toHaveBeenCalled();
      expect(third.send).not.toHaveBeenCalled();
    });

    it('keeps what the other tab saved', async () => {
      const first = openTab(storage);
      const second = openTab(storage);
      const a = first.outbox.queue(message('101'));
      const b = second.outbox.queue(message('102'));
      expect(saved(storage).map((item) => item.id)).toEqual([a, b]);
      first.outbox.undo(a);
      expect(saved(storage).map((item) => item.id)).toEqual([b]);
    });

    it('does not send what another tab has taken over', async () => {
      const first = openTab(storage);
      const id = first.outbox.queue(message());
      storage.setItem(OUTBOX_KEY, JSON.stringify(saved(storage).map((item) => ({ ...item, state: 'unsent' }))));
      await pass(5000);
      expect(first.send).not.toHaveBeenCalled();
      expect(first.outbox.snapshot()).toMatchObject({ waiting: [], unsent: [{ id }] });
    });

    it('shows a change made in the other tab', () => {
      const closed = openTab(storage);
      const id = closed.outbox.queue(message());
      closed.outbox.close();
      const first = openTab(storage);
      const second = openTab(storage);
      first.outbox.discard(id);
      second.outbox.refresh();
      expect(second.outbox.snapshot().unsent).toEqual([]);
      second.outbox.sendNow(id);
      expect(second.send).not.toHaveBeenCalled();
    });
  });

  describe('a message that follows a leave action', () => {
    const declined = {
      ...leaveAnswer,
      body: { taskId: 'lv_1', answer: 'rejected' },
      after: { person: '103', next: message('103', 'Sorry') },
    };

    it('goes at once, with its own ID, only after the server said yes', async () => {
      let answer;
      const send = vi.fn((route) => (route === 'message'
        ? Promise.resolve({ state: 'sent', at: START })
        : new Promise((resolve) => { answer = resolve; })));
      const { outbox } = openTab(storage, send);
      const id = outbox.queue(declined);
      await pass(9000);
      expect(send.mock.calls.map(([route]) => route)).toEqual(['leave/answer']);
      answer({ state: 'sent', at: START });
      await pass(0);
      expect(send.mock.calls[1]).toEqual(['message', { user: '103', text: 'Sorry', id: expect.any(String) }]);
      expect(send.mock.calls[1][1].id).not.toBe(id);
      expect(outbox.snapshot().results).toMatchObject([{ kind: 'leave_answer', state: 'sent' }, { kind: 'message', state: 'sent' }]);
      expect(saved(storage)).toEqual([]);
    });

    it.each(['failed', 'unknown'])('does not go when the first is %s', async (state) => {
      const { outbox, send } = openTab(storage, vi.fn(async () => ({ state, code: 'clickup_down', at: START })));
      outbox.queue(declined);
      await pass(60_000);
      expect(send).toHaveBeenCalledTimes(1);
    });

    it('stays behind when an unsent action is sent alone', async () => {
      const first = openTab(storage);
      first.outbox.queue(declined);
      first.outbox.close();
      const { outbox, send } = openTab(storage);
      outbox.sendNow(outbox.snapshot().unsent[0].id, { alone: true });
      await pass(60_000);
      expect(send.mock.calls.map(([route]) => route)).toEqual(['leave/answer']);
      expect(outbox.snapshot().results).toMatchObject([{ kind: 'leave_answer', state: 'sent' }]);
    });

    it('does not go after an undo', async () => {
      const { outbox, send } = openTab(storage);
      outbox.undo(outbox.queue(declined));
      await pass(60_000);
      expect(send).not.toHaveBeenCalled();
    });

    it('keeps its ID when the page closed while the first was sent, so it can never go twice', async () => {
      const first = openTab(storage, vi.fn(() => new Promise(() => {})));
      first.outbox.queue(declined);
      await pass(5000);
      const { id } = saved(storage)[0].after.next;
      first.outbox.close();
      const next = openTab(storage);
      await pass(0);
      expect(next.send.mock.calls.map(([route, body]) => [route, body.id])).toEqual([
        ['leave/answer', next.outbox.snapshot().results[0].id],
        ['message', id],
      ]);
    });

    it('does not go when signing out wiped the device meanwhile', async () => {
      let answer;
      const { outbox, send } = openTab(storage, vi.fn(() => new Promise((resolve) => { answer = resolve; })));
      outbox.queue(declined);
      await pass(5000);
      storage.removeItem(OUTBOX_KEY);
      answer({ state: 'sent', at: START });
      await pass(0);
      expect(send).toHaveBeenCalledTimes(1);
      expect(saved(storage)).toEqual([]);
    });
  });

  describe('a write that is still under way', () => {
    const PENDING = { state: 'pending', at: START };
    const SENT = { state: 'sent', at: START };
    const lost = () => { throw new ApiError('offline'); };
    /** Answers in turn, the last one for ever. A function is called. */
    const answers = (...list) => vi.fn(async () => {
      const answer = list.length > 1 ? list.shift() : list[0];
      return typeof answer === 'function' ? answer() : answer;
    });
    const declined = { ...leaveAnswer, after: { person: '103', next: message('103', 'Sorry') } };
    const routes = (send) => send.mock.calls.map(([route]) => route);

    it('is asked again every 3 seconds with the same ID, and is calling until there is an answer', async () => {
      const { outbox, send } = openTab(storage, answers(PENDING, PENDING, SENT));
      const id = outbox.queue(message());
      await pass(5000);
      expect(outbox.snapshot()).toMatchObject({ waiting: [{ id, state: 'calling' }], results: [] });
      await pass(2999);
      expect(send).toHaveBeenCalledTimes(1);
      await pass(1);
      expect(send).toHaveBeenCalledTimes(2);
      expect(saved(storage)).toMatchObject([{ id, state: 'calling', began: START + 5000 }]);
      await pass(3000);
      expect(outbox.snapshot()).toMatchObject({ waiting: [], results: [{ id, state: 'sent' }] });
      expect(saved(storage)).toEqual([]);
      await pass(60_000);
      expect(send.mock.calls).toEqual(Array(3).fill(['message', { user: '101', text: 'Hello', id }]));
    });

    it('is unknown when the server says so, and is not asked again', async () => {
      const { outbox, send } = openTab(storage, answers(PENDING, { state: 'unknown', at: START }));
      outbox.queue(message());
      await pass(60_000);
      expect(send).toHaveBeenCalledTimes(2);
      expect(outbox.snapshot()).toMatchObject({ waiting: [], results: [{ state: 'unknown' }] });
    });

    it('a lost answer is asked about with the same ID, instead of saying unknown at once', async () => {
      const { outbox, send } = openTab(storage, answers(lost, lost, SENT));
      const id = outbox.queue(message());
      await pass(5000);
      expect(outbox.snapshot()).toMatchObject({ waiting: [{ id, state: 'calling' }], results: [] });
      await pass(6000);
      expect(outbox.snapshot().results).toMatchObject([{ id, state: 'sent' }]);
      expect(send.mock.calls.every(([, body]) => body.id === id)).toBe(true);
    });

    it('without an answer it is unknown two minutes after its first request, and nothing goes after that', async () => {
      const { outbox, send } = openTab(storage, answers(lost));
      outbox.queue(message());
      await pass(5000 + 119_999);
      expect(outbox.snapshot().results).toEqual([]);
      const { length } = send.mock.calls;
      await pass(60_000);
      expect(send).toHaveBeenCalledTimes(length);
      expect(outbox.snapshot()).toMatchObject({ waiting: [], results: [{ state: 'unknown' }] });
      expect(saved(storage)).toEqual([]);
    });

    it('while the server itself says pending it is asked on, also after two minutes', async () => {
      const send = vi.fn(async () => (Date.now() < START + 180_000 ? PENDING : SENT));
      const { outbox } = openTab(storage, send);
      outbox.queue(message());
      await pass(179_000);
      expect(outbox.snapshot()).toMatchObject({ waiting: [{ state: 'calling' }], results: [] });
      await pass(5000);
      expect(outbox.snapshot()).toMatchObject({ waiting: [], results: [{ state: 'sent' }] });
    });

    it('a message that went to the lead as a trial says so, also when the page did not know', async () => {
      const { outbox } = openTab(storage, answers({ ...SENT, trial: true }, SENT));
      outbox.queue({ ...message(), after: { person: '101', trial: false } });
      await pass(5000);
      outbox.queue({ ...message('102'), after: { person: '102', trial: false } });
      await pass(5000);
      expect(outbox.snapshot().results.map(({ after }) => after)).toEqual([{ person: '101', trial: true }, { person: '102', trial: false }]);
    });

    it.each(['taken over', 'wiped'])('an answer that comes after the item was %s gives no result here', async (how) => {
      let answer;
      const { outbox } = openTab(storage, vi.fn(() => new Promise((resolve) => { answer = resolve; })));
      outbox.queue(message());
      await pass(5000);
      const other = saved(storage).map((item) => ({ ...item, owner: 'another-tab' }));
      if (how === 'wiped') storage.removeItem(OUTBOX_KEY);
      else storage.setItem(OUTBOX_KEY, JSON.stringify(other));
      answer(SENT);
      await pass(0);
      expect(outbox.snapshot()).toMatchObject({ waiting: [], results: [] });
      expect(saved(storage)).toEqual(how === 'wiped' ? [] : other);
    });

    it('a page that slept in between sends nothing and is not sure', async () => {
      const { outbox, send } = openTab(storage, answers(lost, SENT));
      outbox.queue(message());
      await pass(5000);
      vi.setSystemTime(Date.now() + 3_600_000);
      await pass(60_000);
      expect(send).toHaveBeenCalledTimes(1);
      expect(outbox.snapshot()).toMatchObject({ waiting: [], results: [{ state: 'unknown' }] });
    });

    it('holding the toast does not stop the asking', async () => {
      const { outbox, send } = openTab(storage, answers(PENDING, SENT));
      outbox.queue(message());
      await pass(5000);
      outbox.hold();
      await pass(3000);
      expect(send).toHaveBeenCalledTimes(2);
      outbox.resume();
      expect(outbox.snapshot().results).toMatchObject([{ state: 'sent' }]);
    });

    it('the message that follows goes only after "sent", once', async () => {
      const send = vi.fn(async (route) => (route === 'message' || send.mock.calls.length > 2 ? SENT : PENDING));
      const { outbox } = openTab(storage, send);
      outbox.queue(declined);
      await pass(5000 + 3000 - 1);
      expect(routes(send)).toEqual(['leave/answer']);
      await pass(60_000);
      expect(routes(send)).toEqual(['leave/answer', 'leave/answer', 'leave/answer', 'message']);
      expect(outbox.snapshot().results).toMatchObject([{ kind: 'leave_answer', state: 'sent' }, { kind: 'message', state: 'sent' }]);
    });

    it('the message that follows survives a reload while the leave is still pending, with its own ID', async () => {
      const first = openTab(storage, answers(PENDING));
      first.outbox.queue(declined);
      await pass(5000);
      const { id, after } = saved(storage)[0];
      first.outbox.close();
      first.crash();
      const second = openTab(storage, answers(PENDING));
      await pass(1000);
      second.outbox.close();
      second.crash();
      const third = openTab(storage, answers(PENDING, SENT));
      await pass(60_000);
      expect(third.send.mock.calls.map(([route, body]) => [route, body.id])).toEqual([
        ['leave/answer', id], ['leave/answer', id], ['message', after.next.id],
      ]);
      expect(saved(storage)).toEqual([]);
    });

    it('when another tab took it over, only that tab asks on and sends what follows', async () => {
      const first = openTab(storage, answers(PENDING, SENT));
      first.outbox.queue(declined);
      await pass(5000);
      storage.setItem(OUTBOX_KEY, JSON.stringify(saved(storage).map((item) => ({ ...item, beat: 0 })))); // its beats stood still
      const second = openTab(storage, answers(PENDING, SENT));
      await pass(60_000);
      expect(routes(first.send)).toEqual(['leave/answer']);
      expect(first.outbox.snapshot()).toMatchObject({ waiting: [], results: [] });
      expect(routes(second.send)).toEqual(['leave/answer', 'leave/answer', 'message']);
    });

    it('stops when signing out wiped the device', async () => {
      const { outbox, send } = openTab(storage, answers(PENDING, SENT));
      outbox.queue(declined);
      await pass(5000);
      storage.removeItem(OUTBOX_KEY);
      await pass(60_000);
      expect(send).toHaveBeenCalledTimes(1);
      expect(outbox.snapshot().waiting).toEqual([]);
      expect(saved(storage)).toEqual([]);
    });

    it.each(['signed_out', 'refused', 'slow_down'])('a later question refused with %s says nothing about the first: unknown, and no more questions', async (code) => {
      const { outbox, send } = openTab(storage, answers(PENDING, () => { throw new ApiError(code); }));
      outbox.queue(declined);
      await pass(60_000);
      expect(send).toHaveBeenCalledTimes(2);
      expect(outbox.snapshot().results).toMatchObject([{ state: 'unknown', code }]);
    });

    it('so it is after a reload, unless the server knows the end or another message of today counts', async () => {
      const refused = (why) => () => { throw new ApiError('refused', { status: 400, body: { error: { code: 'refused', why } } }); };
      const failed = { state: 'failed', code: 'clickup_down', at: START };
      const cases = [
        [() => { throw new ApiError('signed_out'); }, 'unknown'], [refused('not_needed'), 'unknown'], [refused('today'), 'failed'],
        [failed, 'failed'], [{ ...failed, isUnsaved: true }, 'unknown'], // the first request may still go
      ];
      for (const [answer, state] of cases) {
        const first = openTab(storage, vi.fn(() => new Promise(() => {})));
        first.outbox.queue(message());
        await pass(5000);
        first.outbox.close();
        first.crash();
        const next = openTab(storage, answers(answer));
        await pass(0);
        expect(next.outbox.snapshot().results).toMatchObject([{ state }]);
      }
    });
  });

  it('keeps the days the server refused', async () => {
    const { outbox } = openTab(storage, vi.fn(async () => ({ state: 'failed', code: 'already_logged', days: ['2026-12-20'], at: START })));
    outbox.queue(message());
    await pass(5000);
    expect(outbox.snapshot().results).toMatchObject([{ code: 'already_logged', days: ['2026-12-20'] }]);
  });

  it('tells about each change, with a new snapshot', async () => {
    const { outbox, onChange } = openTab(storage);
    const before = outbox.snapshot();
    expect(outbox.snapshot()).toBe(before);
    outbox.queue(message());
    expect(onChange).toHaveBeenCalled();
    expect(outbox.snapshot()).not.toBe(before);
  });
});

describe('when a result came to this page', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(START);
  });
  afterEach(() => vi.useRealTimers());

  const slow = (answer) => vi.fn(() => new Promise((resolve) => { setTimeout(() => resolve(answer), 40_000); }));

  it('is after a slow write ended, by the clock of the device, while `at` stays when it began', async () => {
    const began = START + 3_600_000;
    const { outbox } = openTab(memoryStorage(), slow({ state: 'sent', at: began }), () => Date.now() + 3_600_000);
    outbox.queue(leaveAnswer);
    await pass(45_000);
    expect(outbox.snapshot().results).toMatchObject([{ state: 'sent', at: began, cameAt: START + 45_000 }]);
  });

  it('is now for what a closed page left, whether it is asked about again or too old for that', async () => {
    for (const [away, state] of [[10_000, 'sent'], [3_600_000, 'unknown']]) {
      const storage = memoryStorage();
      const first = openTab(storage, vi.fn(() => new Promise(() => {})));
      first.outbox.queue(leaveAnswer);
      await pass(5000);
      first.crash();
      await pass(away);
      const second = openTab(storage);
      await pass(0);
      expect(second.outbox.snapshot().results).toMatchObject([{ state, cameAt: Date.now() }]);
    }
  });
});
