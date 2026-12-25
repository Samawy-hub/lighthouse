import { describe, it, expect } from 'vitest';
import { screenForPath, pathForScreen, panelFromSearch } from './route.js';

describe('route helpers', () => {
  it('maps known paths to their screen names', () => {
    expect(screenForPath('/')).toBe('today');
    expect(screenForPath('/week')).toBe('week');
    expect(screenForPath('/week/')).toBe('week');
    expect(screenForPath('/leaves')).toBe('leaves');
    expect(screenForPath('/settings')).toBe('settings');
  });

  it('falls back to today for unknown or empty paths', () => {
    expect(screenForPath('')).toBe('today');
    expect(screenForPath('/unknown')).toBe('today');
    expect(screenForPath('/week/extra')).toBe('today');
    expect(screenForPath('/signin')).toBe('today');
  });

  it('maps screen names to canonical paths', () => {
    expect(pathForScreen('today')).toBe('/');
    expect(pathForScreen('week')).toBe('/week');
    expect(pathForScreen('leaves')).toBe('/leaves');
    expect(pathForScreen('settings')).toBe('/settings');
  });

  it('reads open panel state from URL search params', () => {
    expect(panelFromSearch('')).toBeNull();
    expect(panelFromSearch('?person=104')).toEqual({ kind: 'person', id: '104' });
    expect(panelFromSearch('?list=stuck')).toEqual({ kind: 'list', name: 'stuck' });
    expect(panelFromSearch('?list=not-started')).toEqual({ kind: 'list', name: 'not-started' });
    expect(panelFromSearch('?person=101&list=stuck')).toEqual({ kind: 'person', id: '101' });
  });
});
