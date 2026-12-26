import { describe, it, expect } from 'vitest';
import { START, makeMembers, makeMemoryDevice, makeRawTask, makeSources, makeStore } from './fakes.js';

const LIMIT = 3000;
const never = () => new Promise(() => {});

const server = () => ({
  storeData: makeStore({ peopleIds: ['101'] }),
  membersData: makeMembers(['101']),
  handlers: {
    tasks: ({ key }) => ({ tasks: key === 'digitization' ? [makeRawTask('t-1', 'L-dig')] : [], last_page: true }),
    since: () => ({ 't-1': { current_status: { total_time: { since: String(START - 5000) } } } }),
  },
});

const oldCopy = () => ({
  store: { data: makeStore({ peopleIds: ['9'] }), at: START - 1000 },
  members: { data: [{ id: '9', name: 'Old Person', first: 'Old', photo: null }], at: START - 1000 },
  books: { data: { digitization: [] }, at: START - 1000 },
});

/** Every load waits in `loads` until the test ends it. */
function openStuck() {
  const loads = [];
  const device = { ...makeMemoryDevice(), loadAll: () => new Promise((resolve, reject) => { loads.push({ resolve, reject }); }) };
  return { ...makeSources({ device, ...server() }), loads };
}

function expectAllRead(sources) {
  const { data, status } = sources.snapshot();
  for (const name of Object.keys(status)) expect(status[name].state, name).toBe('ok');
  expect(data.members.map(({ id }) => id)).toEqual(['101']);
  expect(data.tasks.digitization.map(({ id }) => id)).toEqual(['t-1']);
  expect(data.since).toEqual({ 't-1': START - 5000 });
}

describe('a storage that never answers', () => {
  it('the page waits for the saved copy up to the limit, then reads everything and goes on reading', async () => {
    const { clock, api, sources } = makeSources({ device: { loadAll: never, saveSource: never }, ...server() });
    sources.start();
    await clock.advance(LIMIT - 1);
    expect(api.calls).toEqual([]);
    await clock.advance(1);
    expectAllRead(sources);
    const before = api.calls.length;
    await clock.advance(61_000);
    expect(api.calls.slice(before).map(({ source }) => source)).toEqual(expect.arrayContaining(['store', 'live']));
    sources.stop();
    expect(clock.pending()).toBe(0);
  });

  it('nothing that is read waits for a save', async () => {
    const { clock, api, sources } = makeSources({ device: { ...makeMemoryDevice(), saveSource: never }, ...server() });
    sources.start();
    await clock.flush();
    expectAllRead(sources);
    await clock.advance(61_000);
    expect(api.calls.filter(({ source }) => source === 'store')).toHaveLength(2);
    sources.stop();
  });

  it('a copy that comes after the limit changes nothing', async () => {
    const { clock, sources, loads } = openStuck();
    sources.start();
    await clock.advance(LIMIT);
    expectAllRead(sources);
    const before = sources.snapshot();
    loads[0].resolve(oldCopy());
    await clock.flush();
    expect(sources.snapshot()).toBe(before);
    sources.stop();
  });

  it('a failure that comes after the limit is no unhandled rejection', async () => {
    const unhandled = [];
    const note = (reason) => unhandled.push(reason);
    process.on('unhandledRejection', note);
    try {
      const { clock, sources, loads } = openStuck();
      sources.start();
      await clock.advance(LIMIT);
      loads[0].reject(new Error('Invented'));
      await clock.flush();
      expect(unhandled).toEqual([]);
      expectAllRead(sources);
      sources.stop();
    } finally {
      process.off('unhandledRejection', note);
    }
  });

  it('a stop while it hangs leaves no timer, and a new start has its own limit', async () => {
    const { clock, api, sources, loads } = openStuck();
    sources.start();
    await clock.advance(2000);
    expect(clock.pending()).toBe(1);
    sources.stop();
    expect(clock.pending()).toBe(0);
    sources.start();
    loads[0].resolve(oldCopy()); // of the first start: it must not end the wait of the second
    await clock.advance(LIMIT - 1);
    expect(api.calls).toEqual([]);
    expect(sources.snapshot().data.members).toBeNull();
    await clock.advance(1);
    expectAllRead(sources);
    sources.stop();
    expect(clock.pending()).toBe(0);
  });

  it.each([
    ['loads', async () => ({})],
    ['fails', async () => { throw new Error('Invented'); }],
  ])('a storage that %s leaves no timer of the limit behind', async (_name, loadAll) => {
    const pendingWith = async (device) => {
      const { clock, sources } = makeSources({ device, ...server() });
      sources.start();
      await clock.flush();
      expectAllRead(sources);
      const count = clock.pending();
      sources.stop();
      return count;
    };
    expect(await pendingWith({ ...makeMemoryDevice(), loadAll })).toBe(await pendingWith(null));
  });
});
