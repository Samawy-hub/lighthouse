import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { DEFAULT_SETTINGS } from '../rules/settings.js';
import { teamModel } from '../model/team.js';
import { booksModel } from '../model/books.js';
import { useData } from './useData.js';

const ModelContext = createContext(null);

export function ModelProvider({ children }) {
  const { data, status, signedOut, retry } = useData();
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const tick = () => setNow(Date.now());
    const id = window.setInterval(tick, 60_000);
    const onVis = () => {
      if (document.visibilityState !== 'hidden') tick();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);

  // Keep `now` fresh whenever new data arrives.
  const currentNow = useMemo(() => Math.max(now, Date.now()), [now, data]);
  const settings = data?.store?.settings ?? DEFAULT_SETTINGS;

  const team = useMemo(() => teamModel(data, settings, currentNow), [data, settings, currentNow]);
  const books = useMemo(() => booksModel(data, settings, currentNow), [data, settings, currentNow]);

  const value = useMemo(
    () => ({
      now: currentNow,
      data,
      status,
      settings,
      team,
      books,
      signedOut,
      retry,
    }),
    [currentNow, data, status, settings, team, books, signedOut, retry],
  );

  return React.createElement(ModelContext.Provider, { value }, children);
}

export function useModel() {
  const ctx = useContext(ModelContext);
  if (!ctx) {
    throw new Error('useModel must be used inside ModelProvider');
  }
  return ctx;
}
