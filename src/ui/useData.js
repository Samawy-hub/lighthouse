import { useSyncExternalStore } from 'react';
import { api } from '../data/api.js';
import { device } from '../data/device.js';
import { createSources } from '../data/sources.js';

let shared = null;
const listeners = new Set();

function notify() {
  for (const fn of listeners) fn();
}

function getShared() {
  if (!shared) {
    shared = createSources({
      api,
      device,
      onChange: notify,
    });
  }
  return shared;
}

function onVisibilityChange() {
  if (typeof document === 'undefined' || !shared) return;
  shared.visibility(document.visibilityState !== 'hidden');
}

function subscribe(listener) {
  const instance = getShared();
  const wasEmpty = listeners.size === 0;
  listeners.add(listener);
  if (wasEmpty) {
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }
    instance.start();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
      instance.stop();
    }
  };
}

function getSnapshot() {
  return getShared().snapshot();
}

function retry() {
  getShared().retry();
}

export function useData() {
  const snap = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return {
    data: snap.data,
    status: snap.status,
    signedOut: snap.signedOut,
    retry,
  };
}
