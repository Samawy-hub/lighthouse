import { describe, it, expect } from 'vitest';
import { screenForPath, pathForScreen } from './route.js';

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
});
