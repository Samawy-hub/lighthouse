/**
 * A tiny in-memory cache so several open screens share one ClickUp answer for a few seconds
 * (AUDIT A-031). It lives in one Worker instance; a cold instance simply asks ClickUp again.
 */
export function createMicroCache({ maxEntries = 200 } = {}) {
  const entries = new Map();
  return {
    get(key, now = Date.now()) {
      const e = entries.get(key);
      if (!e) return null;
      if (e.expires <= now) { entries.delete(key); return null; }
      return e.value;
    },
    set(key, value, ttlMs, now = Date.now()) {
      entries.delete(key);
      entries.set(key, { value, expires: now + ttlMs });
      while (entries.size > maxEntries) entries.delete(entries.keys().next().value);
    },
    clear() { entries.clear(); },
    get size() { return entries.size; },
  };
}
