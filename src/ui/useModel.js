import React, { createContext, useContext, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { clock } from '../data/clock.js';
import { DEFAULT_SETTINGS } from '../rules/settings.js';
import { teamModel } from '../model/team.js';
import { booksModel } from '../model/books.js';
import { useData } from './useData.js';

const MINUTE_MS = 60_000;
const LIVELY_STEP_MS = 10_000;

/** Someone's state may change any moment, or their minutes go up. */
const isLively = (team) => team?.some((person) => person.alsoTimer || ['working', 'stopped', 'break'].includes(person.state)) ?? false;

const ModelContext = createContext(null);

export function ModelProvider({ children }) {
  const { data, status, signedOut, retry } = useData();
  const [step, setStep] = useState(0);

  const offset = useSyncExternalStore(clock.subscribe, clock.offset, clock.offset);

  // New data, every step and a corrected clock move the time. Nothing else does, so an answer without news computes nothing.
  const now = useMemo(() => clock.now(), [step, data, offset]);
  const settings = data?.store?.settings ?? DEFAULT_SETTINGS;

  const team = useMemo(() => teamModel(data, settings, now), [data, settings, now]);
  const minute = Math.floor(now / MINUTE_MS) * MINUTE_MS; // the books only need the day
  const books = useMemo(() => booksModel(data, settings, minute), [data, settings, minute]);

  const stepMs = isLively(team) ? LIVELY_STEP_MS : MINUTE_MS;
  useEffect(() => {
    const next = () => setStep((count) => count + 1);
    let timer = null;
    const run = () => {
      window.clearInterval(timer);
      timer = document.visibilityState === 'hidden' ? null : window.setInterval(next, stepMs);
    };
    const onVisibility = () => {
      run();
      if (document.visibilityState !== 'hidden') next();
    };
    run();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [stepMs]);

  const value = useMemo(
    () => ({
      now,
      data,
      status,
      settings,
      team,
      books,
      signedOut,
      retry,
    }),
    [now, data, status, settings, team, books, signedOut, retry],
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
