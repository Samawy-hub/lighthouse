import { useSyncExternalStore } from 'react';
import { api } from '../data/api.js';
import { clock, pageNow } from '../data/clock.js';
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
      clock,
      pageNow,
      onChange: notify,
    });
  }
  return shared;
}

function onVisibilityChange() {
  if (typeof document === 'undefined' || !shared) return;
  shared.visibility(document.visibilityState !== 'hidden');
}

/** Back from the browser's own cache; the first showing is no news. */
function onPageShow(event) {
  if (event.persisted) shared?.comeBack();
}

function onOnline() {
  shared?.comeBack();
}

function subscribe(listener) {
  const instance = getShared();
  const wasEmpty = listeners.size === 0;
  listeners.add(listener);
  if (wasEmpty) {
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange);
      window.addEventListener('pageshow', onPageShow);
      window.addEventListener('online', onOnline);
    }
    instance.start();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
        window.removeEventListener('pageshow', onPageShow);
        window.removeEventListener('online', onOnline);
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
