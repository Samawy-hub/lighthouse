import { describe, it, expect } from 'vitest';
import { personItems } from './personItems.js';
import { withDefaults } from '../../rules/settings.js';

const NOW = Date.parse('2026-12-24T11:30:00Z'); // Thu 2026-12-24 13:30 Cairo
const cairoMs = (day, hhmm = '09:00') => Date.parse(`${day}T${hhmm}:00+02:00`);

const SETTINGS = withDefaults({
  people: {
    '101': { show: true },
    '107': { show: true },
    '109': { show: true },
  },
});

const CONFIG_LISTS = [
  { key: 'digitization', id: 'lst_dig', name: 'Digitization Queue', kind: 'books', waiting: ['backlog'] },
  { key: 'typesetting', id: 'lst_ts', name: 'Typesetting', kind: 'services', waiting: [] },
];

describe('personItems', () => {
  it('returns null parts when sources have not loaded', () => {
    const res = personItems('101', { store: null, tasks: null, since: null }, { stuck: null, services: null }, SETTINGS, NOW);
    expect(res.booksInHand).toBeNull();
    expect(res.services).toBeNull();
  });

  it('lists open books assigned to the person with working days waiting and stuck info', () => {
    const t1 = {
      id: 'b1',
      name: 'Book One',
      url: 'https://app.clickup.com/t/b1',
      listKey: 'digitization',
      listKind: 'books',
      status: 'help',
      statusType: 'custom',
      assignees: ['101'],
      due: '2026-12-23',
      priority: 'high',
      tags: ['publisher upload'],
      action: null,
    };
    const t2 = {
      id: 'b2',
      name: 'Book Fresh',
      url: 'https://app.clickup.com/t/b2',
      listKey: 'digitization',
      listKind: 'books',
      status: 'in progress',
      statusType: 'custom',
      assignees: ['101'],
      due: '2026-12-29',
      priority: 'normal',
      tags: [],
      action: null,
    };
    const tNoSince = {
      id: 'b3',
      name: 'Book Unknown Wait',
      url: 'https://app.clickup.com/t/b3',
      listKey: 'digitization',
      listKind: 'books',
      status: 'in progress',
      statusType: 'custom',
      assignees: ['101'],
      due: null,
      priority: null,
      tags: [],
      action: null,
    };
    const tHold = {
      id: 'b4',
      name: 'Held Book',
      url: 'https://app.clickup.com/t/b4',
      listKey: 'digitization',
      listKind: 'books',
      status: 'hold',
      statusType: 'custom',
      assignees: ['101'],
      due: null,
      priority: null,
      tags: [],
      action: null,
    };

    const data = {
      store: { config: { lists: CONFIG_LISTS } },
      tasks: { digitization: [t1, t2, tNoSince, tHold] },
      since: {
        b1: cairoMs('2026-12-21', '10:00'), // Mon -> Tue, Wed, Thu = 3 working days
        b2: cairoMs('2026-12-24', '09:00'), // Thu (today) = 0 working days
      },
    };
    const books = {
      stuck: [
        {
          task: t1,
          list: { key: 'digitization', name: 'Digitization Queue', kind: 'books' },
          info: { why: 'step', stuckSince: '2026-12-22', days: 3, limit: 1 },
          people: [{ id: '101', name: 'Nour', shown: true }],
          status: 'help',
          action: null,
          since: data.since.b1,
          exact: true,
          nobody: false,
        },
      ],
      services: { work: [], send: [], client: [], reply: [], none: [], notStarted: 0, hold: 0 },
    };

    const res = personItems('101', data, books, SETTINGS, NOW);
    expect(res.booksInHand).toHaveLength(3);
    expect(res.booksInHand.map((x) => x.task.id)).toEqual(['b1', 'b2', 'b3']);
    expect(res.booksInHand[0].days).toBe(3);
    expect(res.booksInHand[0].stuck).toBe(true);
    expect(res.booksInHand[1].days).toBe(0);
    expect(res.booksInHand[1].stuck).toBe(false);
    expect(res.booksInHand[2].since).toBeNull();
    expect(res.booksInHand[2].days).toBeNull();
    expect(res.services).toEqual([]);
  });

  it('collects open services of the person preserving exact flag and unknown wait', () => {
    const svc1 = {
      task: { id: 's1', name: 'Typesetting – Blue Ferry', url: 'https://app.clickup.com/t/s1', due: '2026-12-30' },
      list: { key: 'typesetting', name: 'Typesetting', kind: 'services' },
      info: { why: 'step', stuckSince: '2026-12-22', days: 9, limit: 7 },
      people: [{ id: '107', name: 'Mina', shown: true }],
      status: 'author review',
      action: 'Awaiting Client',
      since: cairoMs('2026-12-13', '10:00'),
      exact: false,
      days: 9,
      stage: 'client',
      kindName: 'Typesetting',
    };
    const svc2 = {
      task: { id: 's2', name: 'Typesetting – Lantern Notes', url: 'https://app.clickup.com/t/s2', due: null },
      list: { key: 'typesetting', name: 'Typesetting', kind: 'services' },
      info: null,
      people: [{ id: '107', name: 'Mina', shown: true }],
      status: 'author review',
      action: null,
      since: null,
      exact: false,
      days: null,
      stage: 'none',
      kindName: 'Typesetting',
    };
    const data = { store: { config: { lists: CONFIG_LISTS } }, tasks: { digitization: [] }, since: {} };
    const books = {
      stuck: [],
      services: { work: [], send: [], client: [svc1], reply: [], none: [svc2], notStarted: 0, hold: 0 },
    };

    const res = personItems('107', data, books, SETTINGS, NOW);
    expect(res.booksInHand).toEqual([]);
    expect(res.services).toHaveLength(2);
    expect(res.services[0].task.id).toBe('s1');
    expect(res.services[0].exact).toBe(false);
    expect(res.services[0].days).toBe(9);
    expect(res.services[1].task.id).toBe('s2');
    expect(res.services[1].since).toBeNull();
    expect(res.services[1].days).toBeNull();
  });
});
