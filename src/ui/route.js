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

function notify() {
  for (const fn of listeners) fn();
}

export function screenForPath(rawPath) {
  const pathOnly = String(rawPath || '/').split(/[?#]/)[0];
  const normalized = pathOnly.replace(/\/+$/, '') || '/';
  return PATH_SCREENS[normalized] || 'today';
}

export function pathForScreen(screen) {
  return SCREEN_PATHS[screen] || '/';
}

export function panelFromSearch(rawSearch) {
  const params = new URLSearchParams(rawSearch || '');
  const person = params.get('person');
  if (person) return { kind: 'person', id: person };
  const list = params.get('list');
  if (list) return { kind: 'list', name: list };
  return null;
}

export function navigate(path) {
  const target = path || '/';
  const current = window.location.pathname + window.location.search + window.location.hash;
  if (current !== target) {
    window.history.pushState(null, '', target);
    window.scrollTo(0, 0);
  }
  notify();
}

function pushSearch(params) {
  const query = params.toString();
  const target = `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`;
  const current = window.location.pathname + window.location.search + window.location.hash;
  if (current !== target) {
    window.history.pushState(null, '', target);
  }
  notify();
}

export function openPerson(id) {
  if (id == null || id === '') return;
  const params = new URLSearchParams(window.location.search);
  params.delete('list');
  params.set('person', String(id));
  pushSearch(params);
}

export function openList(name) {
  if (!name) return;
  const params = new URLSearchParams(window.location.search);
  params.delete('person');
  params.set('list', String(name));
  pushSearch(params);
}

export function closePanel() {
  const params = new URLSearchParams(window.location.search);
  if (!params.has('person') && !params.has('list')) return;
  params.delete('person');
  params.delete('list');
  pushSearch(params);
}

function subscribe(callback) {
  listeners.add(callback);
  window.addEventListener('popstate', callback);
  return () => {
    listeners.delete(callback);
    window.removeEventListener('popstate', callback);
  };
}

function getPathSnapshot() {
  return window.location.pathname;
}

function getSearchSnapshot() {
  return window.location.search;
}

export function usePath() {
  return useSyncExternalStore(subscribe, getPathSnapshot, () => '/');
}

export function usePanel() {
  const search = useSyncExternalStore(subscribe, getSearchSnapshot, () => '');
  return panelFromSearch(search);
}
