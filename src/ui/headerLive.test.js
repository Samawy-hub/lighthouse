import { describe, expect, it } from 'vitest';
import { headerLive } from './headerLive.js';

const NAMES = ['timers', 'today', 'older', 'books', 'services', 'projects', 'leave', 'home', 'members', 'store'];

/** Every source is `rest`, except those in `own`. A state other than ok may come with its code: 'failed:offline'. */
const statusOf = (rest, own = {}) =>
  Object.fromEntries(
    NAMES.map((name) => {
      const [state, code = null] = (own[name] ?? rest).split(':');
      return [name, { at: null, state, code }];
    }),
  );
const words = (...args) => headerLive(...args).text;

describe('headerLive', () => {
  it('says Connecting only while nothing failed', () => {
    expect(headerLive(statusOf('loading'), false)).toMatchObject({ text: 'Connecting to ClickUp', short: 'Connecting' });
  });

  it('nothing ok and something failed is not connected, also while the rest is still loading', () => {
    const status = statusOf('loading', { store: 'failed:offline', members: 'failed:offline' });
    expect(headerLive(status, false)).toMatchObject({ text: 'Not connected', short: 'Offline', tone: 'none' });
  });

  it('nothing ok is not connected, whether or not saved data is shown', () => {
    expect(words(statusOf('failed:clickup_down'), false, { members: [] })).toBe('Not connected');
    expect(words(statusOf('failed:clickup_down'), false, { members: null })).toBe('Not connected');
  });

  it('says Live as soon as one source is ok, with what is missing', () => {
    expect(words(statusOf('ok'), false)).toBe('Live from ClickUp');
    expect(words(statusOf('loading', { leave: 'ok' }), false)).toBe('Live from ClickUp');
    expect(words(statusOf('ok', { books: 'failed:clickup_down' }), false)).toBe('Live, some data missing');
    expect(words(statusOf('ok', { store: 'failed:clickup_down' }), false)).toBe('Live, some data missing');
  });

  it('the store alone says nothing about ClickUp', () => {
    expect(words(statusOf('loading', { store: 'ok' }), false)).toBe('Connecting to ClickUp');
    expect(words(statusOf('failed:clickup_down', { store: 'ok' }), false)).toBe('Not connected');
  });

  it('signed out and a refused key come first', () => {
    expect(words(statusOf('failed:signed_out'), true)).toBe('Signed out');
    expect(words(statusOf('ok', { timers: 'failed:key_refused' }), false)).toBe('ClickUp key needed');
  });
});