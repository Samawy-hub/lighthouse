import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { useData } from '../../ui/useData.js';

describe('useData', () => {
  it('returns the expected shape without throwing on render', () => {
    let observed = null;
    function Probe() {
      observed = useData();
      return React.createElement('span', null, String(observed.signedOut));
    }
    const html = renderToString(React.createElement(Probe));
    expect(html).toContain('false');
    expect(observed).toBeTruthy();
    expect(typeof observed.retry).toBe('function');
    expect(observed.signedOut).toBe(false);
    expect(observed.data.members).toBeNull();
    expect(observed.data.running).toBeNull();
    expect(observed.data.entries).toBeNull();
    expect(observed.data.leaves).toBeNull();
    expect(observed.data.store).toBeNull();
    expect(observed.data.tasks).toEqual({});
    expect(observed.data.lists).toEqual({});
    expect(Object.keys(observed.data).sort()).toEqual([
      'entries',
      'hoursFor',
      'leaves',
      'lists',
      'members',
      'running',
      'since',
      'store',
      'tasks',
    ]);
    expect(Object.keys(observed.status).sort()).toEqual([
      'books',
      'home',
      'leave',
      'members',
      'older',
      'projects',
      'services',
      'store',
      'timers',
      'today',
    ]);
  });
});
