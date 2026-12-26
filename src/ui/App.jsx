import React, { useEffect, useMemo, useState } from 'react';
import Header from './Header.jsx';
import { headerLive } from './headerLive.js';
import { usePath, screenForPath } from './route.js';
import { ModelProvider, useModel } from './useModel.js';
import Notes from './parts/Notes.jsx';
import Toast from './parts/Toast.jsx';
import { focusPressed } from './parts/pressFocus.js';
import Today from './today/Today.jsx';
import Week from './week/Week.jsx';
import Leaves from './leaves/Leaves.jsx';
import Settings from './settings/Settings.jsx';
import Person from './person/Person.jsx';

const MODE_KEY = 'lh-mode';

export function readMode() {
  try {
    const saved = window.localStorage.getItem(MODE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // Ignore storage errors and fall back to dark.
  }
  return 'dark';
}

export function applyMode(mode) {
  const value = mode === 'light' ? 'light' : 'dark';
  document.documentElement.dataset.mode = value;
  try {
    window.localStorage.setItem(MODE_KEY, value);
  } catch {
    // Ignore storage errors.
  }
  return value;
}

function Shell({ mode, onModeChange }) {
  const path = usePath();
  const screen = screenForPath(path);
  const { data, status, team, signedOut } = useModel();

  const leaveCount = useMemo(() => {
    if (!Array.isArray(data?.leaves)) return 0;
    const shownIds = Array.isArray(team) ? new Set(team.map((p) => p.id)) : null;
    const seen = new Set();
    let count = 0;
    for (const lv of data.leaves) {
      if (!lv || lv.home || lv.problem || lv.state !== 'waiting') continue;
      if (shownIds && lv.user != null && !shownIds.has(lv.user)) continue;
      const key = lv.id ? `${lv.id}:${lv.user}` : `${lv.user}:${lv.from}`;
      if (seen.has(key)) continue;
      seen.add(key);
      count += 1;
    }
    return count;
  }, [data?.leaves, team]);

  const live = useMemo(() => headerLive(status, signedOut), [status, signedOut]);

  return (
    <>
      <Header
        screen={screen}
        mode={mode}
        onModeChange={onModeChange}
        leaveCount={leaveCount}
        live={live}
      />
      <main className="in" id="app" tabIndex={-1}>
        <Notes />
        {screen === 'week' ? (
          <Week />
        ) : screen === 'leaves' ? (
          <Leaves />
        ) : screen === 'settings' ? (
          <Settings />
        ) : (
          <Today />
        )}
      </main>
      <Person />
      <Toast />
    </>
  );
}

export default function App() {
  const [mode, setMode] = useState(readMode);

  useEffect(() => {
    document.addEventListener('click', focusPressed, true);
    return () => document.removeEventListener('click', focusPressed, true);
  }, []);

  const handleModeChange = (next) => {
    setMode(applyMode(next));
  };

  return (
    <ModelProvider>
      <Shell mode={mode} onModeChange={handleModeChange} />
    </ModelProvider>
  );
}
