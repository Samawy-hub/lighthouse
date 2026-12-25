import { describe, it, expect } from 'vitest';
import { optionName } from '../option.js';

const OPTIONS = [
  { id: 'opt-a', name: 'Awaiting Client', orderindex: 2 },
  { id: 'opt-w', name: 'Working on it', orderindex: 0 },
  { id: '7', name: 'Approved', orderindex: 3 },
];
const named = (value, options = OPTIONS) => optionName({ value, type_config: { options } });

describe('optionName', () => {
  it('finds the option by its ID', () => {
    expect(named('opt-a')).toBe('Awaiting Client');
  });

  it('finds the option by orderindex, a number or a string of digits, in any order', () => {
    expect(named(0)).toBe('Working on it');
    expect(named(2)).toBe('Awaiting Client');
    expect(named('2')).toBe('Awaiting Client');
    expect(named(2, [{ id: 'opt-a', name: 'Awaiting Client', orderindex: '2' }])).toBe('Awaiting Client');
  });

  it('looks at the ID before the orderindex', () => {
    expect(named('7', [{ id: 'opt-x', name: 'Other', orderindex: 7 }, ...OPTIONS])).toBe('Approved');
  });

  it('never uses the place in the list', () => {
    expect(named(1)).toBeNull();
    expect(named('1')).toBeNull();
    expect(named(1, OPTIONS.map(({ id, name }) => ({ id, name })))).toBeNull();
  });

  it('gives null when there is no value, no option or no name', () => {
    for (const value of [undefined, null, '', 'opt-gone', '-1', 1.5, {}, true]) expect(named(value), String(value)).toBeNull();
    for (const field of [undefined, null, {}, { value: 0 }, { value: 0, type_config: {} }]) expect(optionName(field)).toBeNull();
    expect(named(0, [null, { id: 'opt-w', orderindex: 0 }])).toBeNull();
  });
});
