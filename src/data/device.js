import Dexie from 'dexie';

export const DB_NAME = 'lighthouse-3';

/** The shape of what is saved. Raise it whenever a saved field changes: a copy with another number is never read. */
export const SHAPE = 1;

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
    await getDb().sources.put({ name, data, at, shape: SHAPE });
  }

  async function loadAll() {
    const rows = await getDb().sources.toArray();
    const out = {};
    for (const row of rows) {
      if (row && row.shape === SHAPE && typeof row.name === 'string') {
        out[row.name] = { data: row.data, at: row.at };
      }
    }
    return out;
  }

  /** Only the saved copy of what the server has. The storage holds what is not sent yet and typed texts, and stays. */
  async function drop() {
    await getDb().sources.clear();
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

  return { saveSource, loadAll, drop, wipe };
}

const defaultDevice = createDevice();

export const device = defaultDevice;
export const saveSource = (name, data, at) => defaultDevice.saveSource(name, data, at);
export const loadAll = () => defaultDevice.loadAll();
export const drop = () => defaultDevice.drop();
export const wipe = () => defaultDevice.wipe();
