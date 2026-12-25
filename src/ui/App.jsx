import React, { useState } from 'react';
import Header from './Header.jsx';
import { usePath, screenForPath } from './route.js';

const MODE_KEY = 'lh-mode';

const TITLES = {
  today: 'Today',
  week: 'Week',
  leaves: 'Leaves',
  settings: 'Settings',
};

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

export default function App() {
  const path = usePath();
  const screen = screenForPath(path);
  const [mode, setMode] = useState(readMode);

  const handleModeChange = (next) => {
    setMode(applyMode(next));
  };

  return (
    <>
      <Header screen={screen} mode={mode} onModeChange={handleModeChange} />
      <main className="in" id="app" tabIndex={-1}>
        <h2>{TITLES[screen]}</h2>
      </main>
    </>
  );
}
