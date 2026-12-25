import { useSyncExternalStore } from 'react';

const SCREEN_PATHS = {
  today: '/',
  week: '/week',
  leaves: '/leaves',
  settings: '/settings',
};

const PATH_SCREENS = {
  '/': 'today',
  '/week': 'week',
  '/leaves': 'leaves',
  '/settings': 'settings',
};

const listeners = new Set();

export function screenForPath(rawPath) {
  const pathOnly = String(rawPath || '/').split(/[?#]/)[0];
  const normalized = pathOnly.replace(/\/+$/, '') || '/';
  return PATH_SCREENS[normalized] || 'today';
}

export function pathForScreen(screen) {
  return SCREEN_PATHS[screen] || '/';
}

export function navigate(path) {
  const target = path || '/';
  const current = window.location.pathname + window.location.search + window.location.hash;
  if (current !== target) {
    window.history.pushState(null, '', target);
    window.scrollTo(0, 0);
  }
  for (const fn of listeners) fn();
}

function subscribe(callback) {
  listeners.add(callback);
  window.addEventListener('popstate', callback);
  return () => {
    listeners.delete(callback);
    window.removeEventListener('popstate', callback);
  };
}

function getSnapshot() {
  return window.location.pathname;
}

export function usePath() {
  return useSyncExternalStore(subscribe, getSnapshot, () => '/');
}
