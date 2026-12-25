const DRAFT_PREFIX = 'lh-draft-';

function getStorage(storage) {
  if (storage !== undefined) return storage;
  return typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : null;
}

function draftKey(id) {
  if (id == null || id === '') return null;
  return `${DRAFT_PREFIX}${String(id)}`;
}

export function readDraft(id, storage) {
  const key = draftKey(id);
  if (!key) return null;
  const store = getStorage(storage);
  if (!store || typeof store.getItem !== 'function') return null;
  try {
    const val = store.getItem(key);
    return typeof val === 'string' && val.length > 0 ? val : null;
  } catch {
    return null;
  }
}

export function saveDraft(id, text, storage) {
  const key = draftKey(id);
  if (!key) return;
  const store = getStorage(storage);
  if (!store) return;
  const value = text == null ? '' : String(text);
  try {
    if (value.length === 0) {
      if (typeof store.removeItem === 'function') store.removeItem(key);
    } else if (typeof store.setItem === 'function') {
      store.setItem(key, value);
    }
  } catch {
    // Ignore storage quota or privacy-mode errors.
  }
}

export function dropDraft(id, storage) {
  const key = draftKey(id);
  if (!key) return;
  const store = getStorage(storage);
  if (!store || typeof store.removeItem !== 'function') return;
  try {
    store.removeItem(key);
  } catch {
    // Ignore storage errors.
  }
}
