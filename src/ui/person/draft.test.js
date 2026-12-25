import { describe, it, expect } from 'vitest';
import { readDraft, saveDraft, dropDraft } from './draft.js';
import { createDevice } from '../../data/device.js';

function createFakeStorage() {
  const map = new Map();
  return {
    getItem(k) {
      return map.has(String(k)) ? map.get(String(k)) : null;
    },
    setItem(k, v) {
      map.set(String(k), String(v));
    },
    removeItem(k) {
      map.delete(String(k));
    },
    clear() {
      map.clear();
    },
    keys() {
      return [...map.keys()];
    },
  };
}

describe('draft storage', () => {
  it('saves and reads drafts per person under lh-draft-<id>', () => {
    const storage = createFakeStorage();

    expect(readDraft('101', storage)).toBeNull();

    saveDraft('101', 'Half written message', storage);
    saveDraft('102', 'Different note', storage);

    expect(storage.keys()).toEqual(['lh-draft-101', 'lh-draft-102']);
    expect(readDraft('101', storage)).toBe('Half written message');
    expect(readDraft('102', storage)).toBe('Different note');
  });

  it('drops a single person draft without touching others', () => {
    const storage = createFakeStorage();

    saveDraft('101', 'Note A', storage);
    saveDraft('102', 'Note B', storage);

    dropDraft('101', storage);

    expect(readDraft('101', storage)).toBeNull();
    expect(readDraft('102', storage)).toBe('Note B');
  });

  it('drops the key when saving empty or null text', () => {
    const storage = createFakeStorage();

    saveDraft('101', 'Some text', storage);
    saveDraft('101', '', storage);
    expect(readDraft('101', storage)).toBeNull();
    expect(storage.keys()).toEqual([]);

    saveDraft('101', 'Again', storage);
    saveDraft('101', null, storage);
    expect(readDraft('101', storage)).toBeNull();
  });

  it('ignores empty or null ids and swallows storage errors', () => {
    const broken = {
      getItem() {
        throw new Error('blocked');
      },
      setItem() {
        throw new Error('quota');
      },
      removeItem() {
        throw new Error('blocked');
      },
    };

    expect(readDraft('', createFakeStorage())).toBeNull();
    expect(readDraft(null, createFakeStorage())).toBeNull();
    expect(readDraft('101', broken)).toBeNull();
    expect(() => saveDraft('101', 'hi', broken)).not.toThrow();
    expect(() => dropDraft('101', broken)).not.toThrow();
  });

  it('is cleared by device wipe()', async () => {
    const storage = createFakeStorage();
    const fakeDb = {
      sources: { async put() {}, async toArray() { return []; } },
      close() {},
      async delete() {},
    };
    const dev = createDevice(fakeDb, storage);

    saveDraft('101', 'Unfinished note', storage);
    expect(readDraft('101', storage)).toBe('Unfinished note');

    await dev.wipe();
    expect(readDraft('101', storage)).toBeNull();
  });
});
