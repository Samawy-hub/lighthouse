import Dexie from 'dexie';

export const DB_NAME = 'lighthouse-3';

function openDefaultDb() {
  const db = new Dexie(DB_NAME);
  db.version(1).stores({
    sources: 'name',
  });
  return db;
}

export function createDevice(db, storage) {
  let instance = db || null;

  function getDb() {
    if (!instance) instance = openDefaultDb();
    return instance;
  }

  function getStorage() {
    if (storage !== undefined) return storage;
    return typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : null;
  }

  async function saveSource(name, data, at) {
    await getDb().sources.put({ name, data, at });
  }

  async function loadAll() {
    const rows = await getDb().sources.toArray();
    const out = {};
    for (const row of rows) {
      if (row && typeof row.name === 'string') {
        out[row.name] = { data: row.data, at: row.at };
      }
    }
    return out;
  }

  async function wipe() {
    const current = instance || openDefaultDb();
    if (typeof current.close === 'function') current.close();
    // Each is removed even when the other can't be; the storage first, a delete can wait for another tab.
    try {
      const store = getStorage();
      if (store && typeof store.clear === 'function') store.clear();
    } finally {
      if (typeof current.delete === 'function') await current.delete();
      if (!db) instance = null;
    }
  }

  return { saveSource, loadAll, wipe };
}

const defaultDevice = createDevice();

export const device = defaultDevice;
export const saveSource = (name, data, at) => defaultDevice.saveSource(name, data, at);
export const loadAll = () => defaultDevice.loadAll();
export const wipe = () => defaultDevice.wipe();
