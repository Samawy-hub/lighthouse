import { describe, it, expect } from 'vitest';
import { isOurTurn, serviceStage, cleanTitle, findProject } from '../services.js';

const svc = (overrides = {}) => ({
  id: 's1',
  name: 'Cover – The Quiet Port',
  url: 'https://app.clickup.com/t/s1',
  listKey: 'covers',
  listKind: 'services',
  status: 'in progress',
  statusType: 'custom',
  assignees: [],
  due: null,
  priority: null,
  tags: [],
  action: null,
  projectId: null,
  bookTitle: null,
  updatedAt: 0,
  ...overrides,
});

const proj = (overrides = {}) => ({
  id: 'p1',
  name: 'The Quiet Port — Adam Zaki',
  url: 'https://app.clickup.com/t/p1',
  listKey: 'projects',
  listKind: 'projects',
  status: 'in progress',
  statusType: 'custom',
  assignees: [],
  due: '2026-12-30',
  priority: null,
  tags: [],
  action: null,
  projectId: null,
  bookTitle: null,
  updatedAt: 0,
  ...overrides,
});

describe('serviceStage', () => {
  it('maps every Current Action in §6 to its stage', () => {
    const expected = [
      ['Working on it', 'work'],
      ['Ready for Review', 'work'],
      ['Revisions Required', 'work'],
      ['Applying Revisions', 'work'],
      ['Applying Client Feedback', 'work'],
      ['Ready To Package', 'work'],
      ['Ready for Client', 'send'],
      ['Awaiting Client', 'client'],
      ['Client Feedback Received', 'reply'],
      ['Approved', 'reply'],
      ['On Hold', 'hold'],
    ];
    for (const [action, stage] of expected) {
      expect(serviceStage(svc({ action })), action).toBe(stage);
      expect(serviceStage(svc({ action: ` ${action.toLowerCase()} ` })), `${action} trimmed/lower`).toBe(stage);
    }
  });

  it('status final or delivered -> finished, whatever the action says', () => {
    expect(serviceStage(svc({ status: 'final', action: 'Ready for Client' }))).toBe('finished');
    expect(serviceStage(svc({ status: 'Delivered', action: 'Working on it' }))).toBe('finished');
    expect(serviceStage(svc({ status: 'complete', statusType: 'closed', action: 'Working on it' }))).toBe('finished');
  });

  it('status blocked -> notStarted, whatever the action says', () => {
    expect(serviceStage(svc({ status: 'blocked', action: 'Working on it' }))).toBe('notStarted');
  });

  it('status hold or action On Hold -> hold', () => {
    expect(serviceStage(svc({ status: 'hold', action: 'Awaiting Client' }))).toBe('hold');
    expect(serviceStage(svc({ status: 'in progress', action: 'On Hold' }))).toBe('hold');
  });

  it('no action: in progress, sample, qc -> work; author review -> none (even with statusType done)', () => {
    expect(serviceStage(svc({ status: 'in progress', action: null }))).toBe('work');
    expect(serviceStage(svc({ status: 'sample', action: null }))).toBe('work');
    expect(serviceStage(svc({ status: 'qc', statusType: 'done', action: null }))).toBe('work');
    expect(serviceStage(svc({ status: 'author review', statusType: 'done', action: null }))).toBe('none');
  });

  it('unknown action or unknown status -> none, without altering the task action name', () => {
    const task = svc({ status: 'in progress', action: 'Printing' });
    expect(serviceStage(task)).toBe('none');
    expect(task.action).toBe('Printing');

    expect(serviceStage(svc({ status: 'custom stage', action: null }))).toBe('none');
  });
});

describe('isOurTurn', () => {
  it('is for a service to send or to answer', () => {
    for (const action of ['Ready for Client', 'Client Feedback Received', 'Approved']) {
      expect(isOurTurn(svc({ action })), action).toBe(true);
      for (const status of ['qc', 'author review']) expect(isOurTurn(svc({ action, status, statusType: 'done' })), status).toBe(true);
      for (const more of [{ status: 'hold' }, { status: 'blocked' }, { status: 'complete' }, { status: 'printed', statusType: 'done' }]) {
        expect(isOurTurn(svc({ action, ...more })), more.status).toBe(false);
      }
    }
    expect(isOurTurn(svc({ action: 'Awaiting Client' }))).toBe(false);
    expect(isOurTurn(svc({ action: null }))).toBe(false);
  });
});

describe('cleanTitle', () => {
  it('strips direction marks, collapses spaces, trims, and drops service prefixes', () => {
    expect(cleanTitle('\u200fCover \u2013 The Quiet Port ')).toBe('The Quiet Port');
    expect(cleanTitle('Cover: The Quiet Port')).toBe('The Quiet Port');
    expect(cleanTitle('Notes - from the Delta')).toBe('Notes - from the Delta');
  });

  it('handles all four service prefixes and dash separators while stripping bidi/BOM marks', () => {
    expect(cleanTitle('\u200eTypesetting \u2014  The   Quiet Port\ufeff')).toBe('The Quiet Port');
    expect(cleanTitle('\u2066Editorial - The Quiet Port\u2069')).toBe('The Quiet Port');
    expect(cleanTitle('\u202aProofreading: The Quiet Port\u202c')).toBe('The Quiet Port');
  });
});

describe('findProject', () => {
  it('matches by projectId even when names and book titles differ', () => {
    const p1 = proj({ id: 'p-1', name: 'Completely Different — Author', bookTitle: 'Other Book' });
    const p2 = proj({ id: 'p-2', name: 'The Quiet Port — Adam Zaki', bookTitle: 'The Quiet Port' });
    const s = svc({ projectId: 'p-1', bookTitle: 'The Quiet Port', name: 'Cover – The Quiet Port' });
    expect(findProject(s, [p1, p2])).toBe(p1);
  });

  it('matches by equal Book Title on both sides after cleaning marks and spaces (case-sensitive)', () => {
    const p1 = proj({ id: 'p-1', name: 'Unrelated Name', bookTitle: '\u200fThe  Quiet Port ' });
    const p2 = proj({ id: 'p-2', name: 'The Quiet Port', bookTitle: 'the quiet port' });
    const s = svc({ bookTitle: 'The Quiet Port', name: 'Cover – Something Else' });
    expect(findProject(s, [p1, p2])).toBe(p1);

    // Case mismatch does not match
    const sLower = svc({ bookTitle: 'the quiet port', name: 'Cover – No Match' });
    expect(findProject(sLower, [p1])).toBeNull();
  });

  it('matches cleaned service name against project with em dash or en dash author suffix', () => {
    const s = svc({ name: 'Typesetting \u2013 The Quiet Port' });
    const withEm = proj({ id: 'p-em', name: 'The Quiet Port \u2014 Adam Zaki' });
    const withEn = proj({ id: 'p-en', name: 'The Quiet Port \u2013 Adam Zaki' });

    expect(findProject(s, [withEm])).toBe(withEm);
    expect(findProject(s, [withEn])).toBe(withEn);
  });

  it('prefers whole project name match before dropping the last dash suffix', () => {
    const whole = proj({ id: 'p-whole', name: 'The Quiet Port \u2013 Part Two' });
    const withAuthor = proj({
      id: 'p-author',
      name: 'The Quiet Port \u2013 Part Two \u2014 Adam Zaki',
    });
    const s = svc({ name: 'Cover \u2013 The Quiet Port \u2013 Part Two' });

    expect(findProject(s, [whole, withAuthor])).toBe(whole);
    expect(findProject(s, [withAuthor])).toBe(withAuthor);
  });

  it('returns null without falling through when a step finds more than one project', () => {
    // Ambiguous Book Title must NOT fall through to unique cleaned name
    const p1 = proj({ id: 'p-1', name: 'The Quiet Port — Adam Zaki', bookTitle: 'Shared Title' });
    const p2 = proj({ id: 'p-2', name: 'Other Project — Sara Ali', bookTitle: 'Shared Title' });
    const s = svc({ bookTitle: 'Shared Title', name: 'Cover – The Quiet Port' });
    expect(findProject(s, [p1, p2])).toBeNull();

    // Two projects with one cleaned title -> null
    const dup1 = proj({ id: 'p-3', name: 'The Quiet Port \u2014 Adam Zaki' });
    const dup2 = proj({ id: 'p-4', name: 'The Quiet Port \u2014 Sara Ali' });
    expect(findProject(svc({ name: 'Cover \u2013 The Quiet Port' }), [dup1, dup2])).toBeNull();
  });

  it('returns null when no project matches', () => {
    const p1 = proj({ id: 'p-1', name: 'Another Book \u2014 Adam Zaki' });
    expect(findProject(svc({ name: 'Cover \u2013 The Quiet Port' }), [p1])).toBeNull();
    expect(findProject(svc({ name: 'Cover \u2013 The Quiet Port' }), [])).toBeNull();
  });
});
