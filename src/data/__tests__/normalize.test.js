import { describe, it, expect } from 'vitest';
import { toEntry, toTask, toLeave, toMember } from '../normalize.js';

const FIELDS = {
  action: 'fld_action',
  project: 'fld_project',
  bookTitle: 'fld_book_title',
  leaveStart: 'fld_leave_start',
  leaveEnd: 'fld_leave_end',
  homeDate: 'fld_home_date',
  leaveType: 'fld_leave_type',
};

describe('normalize', () => {
  describe('toEntry', () => {
    it('normalizes a finished entry and stringifies IDs', () => {
      const start = Date.parse('2026-12-20T08:00:00Z');
      const end = Date.parse('2026-12-20T09:30:00Z');
      const entry = toEntry({
        id: 9001,
        user: { id: 101, email: 'hidden@example.test' },
        start: String(start),
        end: String(end),
        duration: String(end - start),
        description: 'private note',
        task: { id: 't1', name: 'The Quiet Port', status: { status: 'in progress' } },
        task_location: { list_name: 'Digitization' },
      });

      expect(entry).toEqual({
        id: '9001',
        user: '101',
        start,
        end,
        task: { id: 't1', name: 'The Quiet Port', listName: 'Digitization', status: 'in progress' },
      });
    });

    it('marks negative duration as running (end: null) and task "0" as null', () => {
      const start = Date.parse('2026-12-20T08:00:00Z');
      const entry = toEntry({
        id: '9002',
        user: { id: 102 },
        start: String(start),
        duration: String(-start),
        task: '0',
        task_location: {},
      });

      expect(entry).toEqual({
        id: '9002',
        user: '102',
        start,
        end: null,
        task: null,
      });
    });
  });

  describe('toTask', () => {
    it('extracts Task fields, Cairo due day, dropdown by id or orderindex 0, relationship projectId, and drops raw extras', () => {
      // 2026-12-19T22:30:00Z is 2026-12-20 00:30 in Africa/Cairo (UTC+2)
      const dueMs = Date.parse('2026-12-19T22:30:00Z');
      const updatedMs = Date.parse('2026-12-20T10:00:00Z');

      const rawProject = {
        id: 'proj-1',
        name: 'The Quiet Port — Adam Zaki',
        url: 'https://app.clickup.com/t/proj-1',
        status: { status: 'in progress', type: 'custom' },
        assignees: [{ id: 101, email: 'member@example.test' }],
        due_date: String(dueMs),
        priority: { priority: 'high' },
        tags: [{ name: 'urgent' }],
        date_updated: String(updatedMs),
        list: { id: 'list-proj' },
        description: 'Client phone +201000000000, email client@example.test, price 4500 EGP',
        text_content: 'client@example.test',
        custom_fields: [
          {
            id: FIELDS.action,
            type: 'drop_down',
            type_config: {
              options: [
                { id: 'opt-0', name: 'Working on it', orderindex: 0 },
                { id: 'opt-1', name: 'Ready for Client', orderindex: 1 },
              ],
            },
            value: 0,
          },
          {
            id: FIELDS.project,
            type: 'list_relationship',
            value: [
              { id: 'proj-parent', name: 'The Quiet Port — Adam Zaki' },
              { id: 'proj-second', name: 'Other' },
            ],
          },
          { id: FIELDS.bookTitle, type: 'short_text', value: 'The Quiet Port' },
          { id: 'fld_email', type: 'email', value: 'client@example.test' },
          { id: 'fld_phone', type: 'phone', value: '+201000000000' },
          { id: 'fld_price', type: 'currency', value: '4500' },
        ],
      };

      const task = toTask(rawProject, 'projects', FIELDS, 'projects');
      expect(task).toEqual({
        id: 'proj-1',
        name: 'The Quiet Port — Adam Zaki',
        url: 'https://app.clickup.com/t/proj-1',
        listKey: 'projects',
        listKind: 'projects',
        status: 'in progress',
        statusType: 'custom',
        assignees: ['101'],
        due: '2026-12-20',
        priority: 'high',
        tags: ['urgent'],
        action: 'Working on it',
        projectId: 'proj-parent',
        bookTitle: 'The Quiet Port',
        updatedAt: updatedMs,
      });

      const serialized = JSON.stringify(task);
      expect(serialized).not.toContain('client@example.test');
      expect(serialized).not.toContain('+201000000000');
      expect(serialized).not.toContain('4500');
    });

    it('reads dropdown action stored as option ID string', () => {
      const task = toTask(
        {
          id: 'svc-1',
          name: 'Cover – The Quiet Port',
          url: 'https://app.clickup.com/t/svc-1',
          status: { status: 'in progress', type: 'custom' },
          assignees: [],
          due_date: null,
          priority: null,
          tags: [],
          date_updated: '1700000000000',
          custom_fields: [
            {
              id: FIELDS.action,
              type: 'drop_down',
              type_config: {
                options: [
                  { id: 'opt-0', name: 'Working on it', orderindex: 0 },
                  { id: 'opt-1', name: 'Ready for Client', orderindex: 1 },
                ],
              },
              value: 'opt-1',
            },
          ],
        },
        'covers',
        FIELDS,
        'services',
      );
      expect(task.action).toBe('Ready for Client');
    });
  });

  describe('toLeave', () => {
    const startMs = Date.parse('2026-12-20T04:00:00Z');
    const endMs = Date.parse('2026-12-22T04:00:00Z');
    const createdMs = Date.parse('2026-12-18T09:00:00Z');

    const typeField = (value) => ({
      id: FIELDS.leaveType,
      type: 'drop_down',
      type_config: {
        options: [
          { id: 'opt-sick', name: 'Sick', orderindex: 0 },
          { id: 'opt-fam', name: 'Family Affairs', orderindex: 1 },
          { id: 'opt-other', name: 'Other', orderindex: 2 },
        ],
      },
      value,
    });

    const baseLeave = (overrides = {}) => ({
      id: 'lv-1',
      url: 'https://app.clickup.com/t/lv-1',
      status: { status: 'new request', type: 'open' },
      assignees: [{ id: 101 }],
      date_created: String(createdMs),
      custom_fields: [
        { id: FIELDS.leaveStart, type: 'date', value: String(startMs) },
        { id: FIELDS.leaveEnd, type: 'date', value: String(endMs) },
        typeField(0),
      ],
      ...overrides,
    });

    it('resolves leave type stored as a position (including 0) or as an option ID', () => {
      const [byPos0] = toLeave(baseLeave(), { fields: FIELDS, home: false, loggedHere: false });
      expect(byPos0.type).toBe('Sick');

      const [byPos1] = toLeave(
        baseLeave({
          custom_fields: [
            { id: FIELDS.leaveStart, type: 'date', value: String(startMs) },
            { id: FIELDS.leaveEnd, type: 'date', value: String(endMs) },
            typeField(1),
          ],
        }),
        { fields: FIELDS, home: false, loggedHere: false },
      );
      expect(byPos1.type).toBe('Family Affairs');

      const [byId] = toLeave(
        baseLeave({
          custom_fields: [
            { id: FIELDS.leaveStart, type: 'date', value: String(startMs) },
            { id: FIELDS.leaveEnd, type: 'date', value: String(endMs) },
            typeField('opt-other'),
          ],
        }),
        { fields: FIELDS, home: false, loggedHere: false },
      );
      expect(byId.type).toBe('Other');
    });

    it('maps leave statuses per Shapes used everywhere and sets filedAt, home, loggedHere', () => {
      const cases = [
        ['new request', 'waiting'],
        ['in review', 'waiting'],
        ['Approved', 'approved'],
        ['rejected', 'rejected'],
        ['custom pending', 'waiting'],
      ];
      for (const [rawStatus, expected] of cases) {
        const [lv] = toLeave(baseLeave({ status: { status: rawStatus, type: 'custom' } }), {
          fields: FIELDS,
          home: true,
          loggedHere: true,
        });
        expect(lv.state).toBe(expected);
        expect(lv.filedAt).toBe(createdMs);
        expect(lv.home).toBe(true);
        expect(lv.loggedHere).toBe(true);
        expect(lv.problem).toBeNull();
      }
    });

    it('sets problem on leave with no assignee, no start, or end before start', () => {
      const [noAssignee] = toLeave(baseLeave({ assignees: [] }), {
        fields: FIELDS,
        home: false,
        loggedHere: false,
      });
      expect(noAssignee.user).toBeNull();
      expect(noAssignee.problem).toBe('person');

      const [noStart] = toLeave(
        baseLeave({
          custom_fields: [
            { id: FIELDS.leaveStart, type: 'date', value: null },
            { id: FIELDS.leaveEnd, type: 'date', value: String(endMs) },
            typeField('opt-sick'),
          ],
        }),
        { fields: FIELDS, home: false, loggedHere: false },
      );
      expect(noStart.from).toBeNull();
      expect(noStart.problem).toBe('dates');

      const [endBeforeStart] = toLeave(
        baseLeave({
          custom_fields: [
            { id: FIELDS.leaveStart, type: 'date', value: String(endMs) },
            { id: FIELDS.leaveEnd, type: 'date', value: String(startMs) },
            typeField('opt-sick'),
          ],
        }),
        { fields: FIELDS, home: false, loggedHere: false },
      );
      expect(endBeforeStart.from).toBe('2026-12-22');
      expect(endBeforeStart.to).toBe('2026-12-20');
      expect(endBeforeStart.problem).toBe('dates');
    });

    it('produces one Leave for each assignee when a request has two assignees', () => {
      const leaves = toLeave(baseLeave({ assignees: [{ id: 101 }, { id: 102 }] }), {
        fields: FIELDS,
        home: false,
        loggedHere: false,
      });

      expect(leaves).toHaveLength(2);
      expect(leaves.map((l) => l.user)).toEqual(['101', '102']);
      expect(leaves[0].id).toBe('lv-1');
      expect(leaves[1].id).toBe('lv-1');
      expect(leaves[0].from).toBe('2026-12-20');
      expect(leaves[1].to).toBe('2026-12-22');
    });

    it('reads from and to from homeDate on home requests, falling back to leaveStart/leaveEnd when empty or missing', () => {
      const homeMs = Date.parse('2026-12-25T01:00:00Z'); // 03:00 Cairo
      const homeField = (value) => ({ id: FIELDS.homeDate, type: 'date', value });

      const [onlyHome] = toLeave(
        baseLeave({ custom_fields: [homeField(String(homeMs))] }),
        { fields: FIELDS, home: true, loggedHere: false },
      );
      expect(onlyHome.from).toBe('2026-12-25');
      expect(onlyHome.to).toBe('2026-12-25');
      expect(onlyHome.problem).toBeNull();

      const [homeWins] = toLeave(
        baseLeave({
          custom_fields: [
            { id: FIELDS.leaveStart, type: 'date', value: String(startMs) },
            { id: FIELDS.leaveEnd, type: 'date', value: String(endMs) },
            homeField(String(homeMs)),
          ],
        }),
        { fields: FIELDS, home: true, loggedHere: false },
      );
      expect(homeWins.from).toBe('2026-12-25');
      expect(homeWins.to).toBe('2026-12-25');
      expect(homeWins.problem).toBeNull();

      const [onlyStartEnd] = toLeave(baseLeave(), { fields: FIELDS, home: true, loggedHere: false });
      expect(onlyStartEnd.from).toBe('2026-12-20');
      expect(onlyStartEnd.to).toBe('2026-12-22');
      expect(onlyStartEnd.problem).toBeNull();

      const [emptyHome] = toLeave(
        baseLeave({
          custom_fields: [
            { id: FIELDS.leaveStart, type: 'date', value: String(startMs) },
            { id: FIELDS.leaveEnd, type: 'date', value: String(endMs) },
            homeField(''),
          ],
        }),
        { fields: FIELDS, home: true, loggedHere: false },
      );
      expect(emptyHome.from).toBe('2026-12-20');
      expect(emptyHome.to).toBe('2026-12-22');

      const [neither] = toLeave(
        baseLeave({ custom_fields: [homeField(null)] }),
        { fields: FIELDS, home: true, loggedHere: false },
      );
      expect(neither.from).toBeNull();
      expect(neither.to).toBeNull();
      expect(neither.problem).toBe('dates');
    });

    it('ignores homeDate when home is false', () => {
      const homeMs = Date.parse('2026-12-25T01:00:00Z');
      const [withLeaveDates] = toLeave(
        baseLeave({
          custom_fields: [
            { id: FIELDS.leaveStart, type: 'date', value: String(startMs) },
            { id: FIELDS.leaveEnd, type: 'date', value: String(endMs) },
            { id: FIELDS.homeDate, type: 'date', value: String(homeMs) },
          ],
        }),
        { fields: FIELDS, home: false, loggedHere: false },
      );
      expect(withLeaveDates.from).toBe('2026-12-20');
      expect(withLeaveDates.to).toBe('2026-12-22');

      const [onlyHomeField] = toLeave(
        baseLeave({
          custom_fields: [{ id: FIELDS.homeDate, type: 'date', value: String(homeMs) }],
        }),
        { fields: FIELDS, home: false, loggedHere: false },
      );
      expect(onlyHomeField.from).toBeNull();
      expect(onlyHomeField.to).toBeNull();
      expect(onlyHomeField.problem).toBe('dates');
    });

    it('converts homeDate ms to the Cairo day (at 03:00 and 00:00 Cairo time)', () => {
      for (const iso of ['2026-12-21T01:00:00Z', '2026-12-20T22:00:00Z']) {
        const [lv] = toLeave(
          baseLeave({
            custom_fields: [{ id: FIELDS.homeDate, type: 'date', value: String(Date.parse(iso)) }],
          }),
          { fields: FIELDS, home: true, loggedHere: false },
        );
        expect(lv.from).toBe('2026-12-21');
        expect(lv.to).toBe('2026-12-21');
        expect(lv.problem).toBeNull();
      }
    });
  });

  describe('toMember', () => {
    it('extracts id, name, first, photo and drops email', () => {
      const member = toMember({
        user: {
          id: 205,
          username: 'Salma Tarek',
          email: 'salma@example.test',
          profilePicture: 'https://img.example.test/salma.png',
        },
      });
      expect(member).toEqual({
        id: '205',
        name: 'Salma Tarek',
        first: 'Salma',
        photo: 'https://img.example.test/salma.png',
      });
      expect(JSON.stringify(member)).not.toContain('salma@example.test');
    });
  });
});
