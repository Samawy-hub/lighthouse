const NO_RETRY_CODES = new Set(['key_refused', 'not_set_up', 'refused', 'signed_out']);

export function canOfferRetry(status, signedOut) {
  if (signedOut) return false;
  for (const entry of Object.values(status || {})) {
    if (NO_RETRY_CODES.has(entry?.code)) return false;
  }
  return true;
}

export function buildListStatusColors(lists) {
  const map = new Map();
  for (const [listKey, meta] of Object.entries(lists || {})) {
    for (const s of meta?.statuses || []) {
      if (s?.status && s?.color) {
        map.set(`${listKey}\0${s.status.toLowerCase()}`, s.color);
      }
    }
  }
  return map;
}
