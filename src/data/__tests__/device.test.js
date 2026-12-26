import { describe, it, expect } from 'vitest';
import { createDevice, DB_NAME, SHAPE } from '../device.js';

function createFakeDb(kept = []) {
  const rows = new Map(kept.map((row) => [row.name, row]));
  let closed = false;
  let deleted = false;
  return {
    get closed() {
      return closed;
    },
    get deleted() {
      return deleted;
    },
    sources: {
      async put(row) {
        rows.set(row.name, structuredClone(row));
      },
      async toArray() {
        return [...rows.values()].map((r) => structuredClone(r));
      },
      async clear() {
        rows.clear();
      },
    },
    close() {
      closed = true;
    },
    async delete() {
      deleted = true;
      rows.clear();
    },
  };
}

function createFakeStorage() {
  const map = new Map();
  return {
    setItem(k, v) {
      map.set(String(k), String(v));
    },
    getItem(k) {
      return map.has(String(k)) ? map.get(String(k)) : null;
    },
    clear() {
      map.clear();
    },
    get length() {
      return map.size;
    },
  };
}

describe('device', () => {
  it('uses database name lighthouse-3', () => {
    expect(DB_NAME).toBe('lighthouse-3');
  });

  it('saves and loads normalised sources with timestamps', async () => {
    const db = createFakeDb();
    const storage = createFakeStorage();
    const device = createDevice(db, storage);

    await device.saveSource('members', [{ id: '101', name: 'Nour Adel', first: 'Nour', photo: null }], 1000);
    await device.saveSource('store', { version: 2 }, 2000);
    await device.saveSource('store', { version: 3 }, 3000);

    const loaded = await device.loadAll();
    expect(loaded).toEqual({
      members: { data: [{ id: '101', name: 'Nour Adel', first: 'Nour', photo: null }], at: 1000 },
      store: { data: { version: 3 }, at: 3000 },
    });
  });

  it('never reads what was saved in another shape, or before shapes had a number', async () => {
    const db = createFakeDb([
      { name: 'store', data: { version: 1 }, at: 1000 },
      { name: 'members', data: [], at: 1000, shape: SHAPE - 1 },
      { name: 'leave', data: [], at: 1000, shape: SHAPE + 1 },
      { name: 'home', data: [], at: 1000, shape: SHAPE },
    ]);
    expect(await createDevice(db, createFakeStorage()).loadAll()).toEqual({ home: { data: [], at: 1000 } });
  });

  it('drop() removes the saved copy and leaves the storage alone', async () => {
    const storage = createFakeStorage();
    storage.setItem('lh-outbox', '[]');
    const device = createDevice(createFakeDb(), storage);
    await device.saveSource('store', { version: 2 }, 2000);
    await device.drop();
    expect(await device.loadAll()).toEqual({});
    expect(storage.length).toBe(1);
  });

  it('wipe() closes and deletes the database and clears localStorage', async () => {
    const db = createFakeDb();
    const storage = createFakeStorage();
    storage.setItem('theme', 'light');
    storage.setItem('draft:101', 'hello');
    const device = createDevice(db, storage);

    await device.saveSource('timers', { '101': null }, 5000);
    expect(Object.keys(await device.loadAll())).toEqual(['timers']);

    await device.wipe();

    expect(db.closed).toBe(true);
    expect(db.deleted).toBe(true);
    expect(storage.length).toBe(0);
    expect(await device.loadAll()).toEqual({});
  });

  it('wipe() clears the storage even when the database cannot be deleted, and still rejects', async () => {
    const db = createFakeDb();
    db.delete = async () => { throw new Error('Invented'); };
    const storage = createFakeStorage();
    storage.setItem('draft:101', 'hello');
    await expect(createDevice(db, storage).wipe()).rejects.toThrow('Invented');
    expect(storage.length).toBe(0);
  });

  it('wipe() deletes the database even when the storage cannot be cleared, and still rejects', async () => {
    const db = createFakeDb();
    const storage = { clear() { throw new Error('Invented'); } };
    await expect(createDevice(db, storage).wipe()).rejects.toThrow('Invented');
    expect(db.deleted).toBe(true);
  });
});
